import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import type { LlmCall } from "../src/llm.ts";
import { PERSONAS } from "../src/personas.ts";
import { ANSWER_FAILED, ASKED_AGAIN, Pipeline } from "../src/pipeline.ts";
import { syncOf } from "../src/sync.ts";
import { zonedToUtc } from "../src/time.ts";

// Обещание «попробую ещё раз — сообщение я сохранила» (persona.failed, сбой разбора) — правда: фон повторяет такое сообщение,
// ответ приходит тем же send, запись одна; окончательная неудача — честное сообщение; разобранное в другом месте фон не трогает;
// тот же текст, написанный ещё раз и разобранный, закрывает старое тихо (решение 67); два такта подряд не повторяют дважды; ответ приходит один раз, кто бы ни
// начал разбор первым (фон или «Повторить»). Без сети: LLM подставная.

const TZ = "Europe/Moscow";
const AT = zonedToUtc("2026-12-04", "14:30", TZ);
const at = (min: number) => new Date(AT.getTime() + min * 60_000);
const fail = () => Object.assign(new Error("timeout"), { status: 504 });

/** Модель по сценарию: kind → очередь ответов (Error — бросить). Пусто — бросает. */
function scripted(plan: Record<string, (string | Error)[]>) {
  const calls: string[] = [];
  const llm: LlmCall = async (_m, o) => {
    const kind = String(o?.kind);
    calls.push(kind);
    const next = plan[kind]?.shift();
    if (next === undefined || next instanceof Error) throw next ?? fail();
    return next;
  };
  return { llm, calls };
}

async function setup(plan: Record<string, (string | Error)[]>) {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  const { llm, calls } = scripted(plan);
  const pipe = new Pipeline(store, llm);
  const sent: string[] = [];
  const send = async (_u: unknown, text: string) => void sent.push(text);
  return { store, u, pipe, calls, sent, send };
}

const NOTE = JSON.stringify({ reply: "Записала.", diary: [{ section: "notes", text: "Купила молоко" }] });
const QUESTION = JSON.stringify({ question: "сколько я спал на этой неделе?", summary: "" });

test("сбой разбора → фоновый повтор → ответ пришёл, запись одна", async () => {
  const { store, u, pipe, sent, send } = await setup({ parse: [fail(), NOTE] });
  const r = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "Купила молоко", at: AT });
  assert.equal(r.failed, true);
  assert.equal(r.text, PERSONAS.strict.failed, "человеку обещан повтор");
  await pipe.retryFailed(send, at(3));
  assert.equal((await store.message(r.messageId))?.state, "done");
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Разобрала «Купила молоко»/);
  // Следующие такты молчат, запись не дублируется.
  for (const m of [11, 31, 60]) await pipe.retryFailed(send, at(m));
  assert.equal(sent.length, 1);
  const notes = (await store.diaryOf(u.id, "2026-12-04")).filter((d) => d.section === "notes");
  assert.equal(notes.length, 1);
  await store.close();
});

test("два такта в одно время (и одновременно) — повтор идёт один раз", async () => {
  const { store, u, pipe, calls, sent, send } = await setup({ parse: [fail(), NOTE, NOTE] });
  const r = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "Купила молоко", at: AT });
  const before = calls.length;
  await Promise.all([pipe.retryFailed(send, at(3)), pipe.retryFailed(send, at(3))]);
  await pipe.retryFailed(send, at(3));
  assert.equal(calls.length - before, 1, "модель спросили один раз");
  assert.equal(sent.length, 1);
  assert.equal((await store.message(r.messageId))?.state, "done");
  assert.equal((await store.diaryOf(u.id, "2026-12-04")).filter((d) => d.section === "notes").length, 1);
  await store.close();
});

test("повтор дошёл до ответа на вопрос, а ответ не сложился — фон пробует дальше, потом честно просит спросить снова", async () => {
  const { store, u, pipe, calls, sent, send } = await setup({ parse: [fail(), QUESTION, QUESTION, QUESTION] });
  const r = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "сколько я спал на этой неделе?", at: AT });
  assert.equal(r.failed, true);
  await pipe.retryFailed(send, at(3));
  const m1 = await store.message(r.messageId);
  assert.equal(m1?.state, "failed", "после неудачного ответа сообщение ждёт следующего повтора");
  assert.ok(m1?.reply?.startsWith(ANSWER_FAILED));
  assert.deepEqual(sent, [], "промежуточная неудача ничего не присылает");
  await pipe.retryFailed(send, at(11));
  await pipe.retryFailed(send, at(31));
  assert.equal(calls.filter((k) => k === "answer").length, 3, "три попытки ответа");
  assert.equal(sent.length, 1);
  assert.equal(sent[0], `«сколько я спал на этой неделе?»
${PERSONAS.strict.chatFailed}`);
  assert.doesNotMatch(sent[0], /записал|сохранил/i, "вопрос не в заметках — «записала» было бы неправдой");
  const gaveUp = await store.message(r.messageId);
  assert.deepEqual([gaveUp?.state, gaveUp?.reply], ["done", PERSONAS.strict.chatFailed], "в reply — то, что человек получил, не служебный код");
  assert.equal((await store.diaryOf(u.id, "2026-12-04")).filter((d) => d.section === "notes").length, 0);
  await pipe.retryFailed(send, at(90));
  assert.equal(sent.length, 1, "больше не повторяет");
  await store.close();
});

test("повтор дошёл до ответа на вопрос, и ответ сложился — пришёл ответ", async () => {
  const { store, u, pipe, sent, send } = await setup({ parse: [fail(), QUESTION], answer: ["Спали в среднем по 7 часов."] });
  const r = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "сколько я спал на этой неделе?", at: AT });
  await pipe.retryFailed(send, at(3));
  assert.equal(sent.length, 1);
  assert.match(sent[0], /7 часов/);
  assert.equal((await store.message(r.messageId))?.state, "done");
  await store.close();
});

test("разбор не удался ни разу — заметкой, «записала» только после записи", async () => {
  const { store, u, pipe, sent, send } = await setup({ parse: [] });
  const r = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "Странный текст", at: AT });
  for (const m of [3, 11, 31]) await pipe.retryFailed(send, at(m));
  assert.equal(sent.length, 1);
  assert.match(sent[0], /записала целиком в заметки/);
  assert.equal((await store.message(r.messageId))?.state, "done");
  assert.ok((await store.diaryOf(u.id, "2026-12-04")).some((d) => d.section === "notes" && d.text === "Странный текст"));
  await store.close();
});

test("сообщение разобрали в другом месте («Повторить», «Оставить заметкой») — фон его не трогает", async () => {
  const { store, u, pipe, calls, sent, send } = await setup({ parse: [fail(), fail(), NOTE] });
  const a = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "Купила молоко", at: AT });
  const b = await pipe.handle({ user: u, source: "telegram", sourceId: "2", text: "Странный текст", at: AT });
  await pipe.retry(u, a.messageId, at(1), "web"); // «Повторить» на сайте — разобрано
  await pipe.asNote(u, b.messageId, at(1)); // «Оставить заметкой»
  const before = calls.length;
  for (const m of [3, 11, 31]) await pipe.retryFailed(send, at(m));
  assert.equal(calls.length, before, "фон спрашивал модель");
  assert.deepEqual(sent, []);
  await store.close();
});

test("переспросил тем же текстом, новое разобрано — старое закрыто тихо, запись одна, модель по старому не звали", async () => {
  const MILK = JSON.stringify({ reply: "Записала.", diary: [{ section: "notes", text: "Купила молоко" }] });
  const { store, u, pipe, calls, sent, send } = await setup({ parse: [fail(), MILK, MILK] });
  const old = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "Купила молоко", at: AT });
  assert.equal(old.failed, true);
  const again = await pipe.handle({ user: u, source: "web", sourceId: "2", text: "  купила   МОЛОКО!", at: at(1) });
  assert.equal(again.failed, undefined);
  const before = calls.length;
  const v0 = syncOf(u.id);
  for (const m of [3, 11, 31, 60]) await pipe.retryFailed(send, at(m));
  assert.equal(calls.length, before, "модель по старому не звали");
  assert.deepEqual(sent, [], "тихо: ответ на новое человек уже получил");
  assert.notEqual(syncOf(u.id), v0, "сайт и виджет перечитают");
  const closed = await store.message(old.messageId);
  assert.equal(closed?.state, "done");
  assert.ok(closed?.reply?.startsWith(ASKED_AGAIN), "в reply — понятный служебный текст");
  assert.match(closed?.reply ?? "", new RegExp(`#${again.messageId}`));
  assert.equal((await store.diaryOf(u.id, "2026-12-04")).filter((d) => d.section === "notes").length, 1, "запись одна");
  // Старая кнопка «Повторить» на закрытом не воскрешает его и записи не создаёт.
  const btn = await pipe.retry(u, old.messageId, at(61), "web");
  assert.match(btn.text, /уже разобрано/);
  assert.equal(calls.length, before);
  assert.equal((await store.diaryOf(u.id, "2026-12-04")).filter((d) => d.section === "notes").length, 1);
  await store.close();
});

test("одинаковая отметка дважды в окне повтора — по решению 67 вторая не ложится (старое закрыто как переспрос)", async () => {
  // Осознанная цена решения «Закрывать старое»: «выпила стакан воды» дважды подряд, первая упала — запись одна.
  const WATER = JSON.stringify({ reply: "Записала.", diary: [{ section: "notes", text: "Стакан воды" }] });
  const { store, u, pipe, sent, send } = await setup({ parse: [fail(), WATER, WATER] });
  const first = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "выпила стакан воды", at: AT });
  await pipe.handle({ user: u, source: "telegram", sourceId: "2", text: "выпила стакан воды", at: at(1) });
  for (const m of [3, 11, 31]) await pipe.retryFailed(send, at(m));
  assert.deepEqual(sent, []);
  assert.ok((await store.message(first.messageId))?.reply?.startsWith(ASKED_AGAIN));
  assert.equal((await store.diaryOf(u.id, "2026-12-04")).filter((d) => d.section === "notes").length, 1);
  await store.close();
});

test("новое с тем же текстом отменили («Отменить») — образцом не служит, старое повторяется и записывается", async () => {
  const PILL = JSON.stringify({ reply: "Записала.", diary: [{ section: "notes", text: "Таблетка" }] });
  const { store, u, pipe, sent, send } = await setup({ parse: [fail(), PILL, PILL] });
  const old = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "выпила таблетку", at: AT });
  const nw = await pipe.handle({ user: u, source: "telegram", sourceId: "2", text: "выпила таблетку", at: at(1) });
  await pipe.undo(u, nw.messageId);
  for (const m of [3, 11, 31]) await pipe.retryFailed(send, at(m));
  const msg = await store.message(old.messageId);
  assert.ok(!msg?.reply?.startsWith(ASKED_AGAIN), "не закрыто как переспрос");
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Разобрала «выпила таблетку»/);
  assert.equal((await store.diaryOf(u.id, "2026-12-04")).filter((d) => d.section === "notes").length, 1, "обещанная запись легла");
  await store.close();
});

test("вопрос тем же текстом («выпила таблетку?») — не переспрос: старая отметка повторяется и записывается", async () => {
  const PILL = JSON.stringify({ reply: "Записала.", diary: [{ section: "notes", text: "Таблетка" }] });
  const ASK = JSON.stringify({ question: "выпила ли я таблетку сегодня?", summary: "" });
  const { store, u, pipe, sent, send } = await setup({ parse: [fail(), ASK, PILL], answer: ["Сегодня таблетки нет."] });
  const old = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "выпила таблетку", at: AT });
  const q = await pipe.handle({ user: u, source: "telegram", sourceId: "2", text: "выпила таблетку?", at: at(1) });
  assert.equal((await store.message(q.messageId))?.state, "done");
  for (const m of [3, 11, 31]) await pipe.retryFailed(send, at(m));
  assert.ok(!(await store.message(old.messageId))?.reply?.startsWith(ASKED_AGAIN));
  assert.equal((await store.diaryOf(u.id, "2026-12-04")).filter((d) => d.section === "notes").length, 1);
  assert.equal(sent.length, 1);
  await store.close();
});

test("то же самое написано уже после последней попытки — окно закрыто, старое разбирается как обычно", async () => {
  const MILK = JSON.stringify({ reply: "Записала.", diary: [{ section: "notes", text: "Купила молоко" }] });
  // Первые две фоновые попытки падают; новое сообщение — через 40 минут (после окна в 30), третья попытка — после него.
  const { store, u, pipe, sent, send } = await setup({ parse: [fail(), fail(), fail(), MILK, MILK] });
  const old = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "Купила молоко", at: AT });
  await pipe.retryFailed(send, at(3));
  await pipe.retryFailed(send, at(11));
  await pipe.handle({ user: u, source: "telegram", sourceId: "2", text: "Купила молоко", at: at(40) });
  await pipe.retryFailed(send, at(41));
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Разобрала «Купила молоко»/);
  assert.doesNotMatch((await store.message(old.messageId))?.reply ?? "", new RegExp(ASKED_AGAIN));
  await store.close();
});

test("новое сообщение с тем же текстом тоже упало — старое не закрывается, оба повторяются", async () => {
  const MILK = JSON.stringify({ reply: "Записала.", diary: [{ section: "notes", text: "Купила молоко" }] });
  const { store, u, pipe, sent, send } = await setup({ parse: [fail(), fail(), MILK, MILK] });
  const a = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "Купила молоко", at: AT });
  const b = await pipe.handle({ user: u, source: "telegram", sourceId: "2", text: "Купила молоко", at: at(1) });
  assert.equal(b.failed, true);
  await pipe.retryFailed(send, at(3));
  // Закрывать нечем: новое не разобрано. Оба повторяются, как раньше (правило смотрит только вперёд — на более новые).
  for (const id of [a.messageId, b.messageId]) {
    const m = await store.message(id);
    assert.equal(m?.state, "done");
    assert.doesNotMatch(m?.reply ?? "", new RegExp(ASKED_AGAIN), "не закрыто как переспрос — разобрано");
  }
  assert.equal(sent.length, 2);
  await store.close();
});

test("две разные картинки без подписи упали — фон не закрывает одну как «переспросили», о каждой сказано", async () => {
  const { store, u, pipe, sent, send } = await setup({ parse: [] });
  const pic = (data: string) => [{ mime: "image/png", data }];
  const a = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "", images: pic("AAAA"), at: AT });
  const b = await pipe.handle({ user: u, source: "telegram", sourceId: "2", text: "", images: pic("BBBB"), at: at(1) });
  assert.equal((await store.message(a.messageId))?.text, (await store.message(b.messageId))?.text, "текст у обеих одинаковый");
  for (const m of [3, 11, 31, 60]) await pipe.retryFailed(send, at(m));
  assert.equal(sent.length, 2);
  for (const t of sent) assert.match(t, /Картинку так и не разобрала/);
  for (const id of [a.messageId, b.messageId]) assert.match((await store.message(id))?.reply ?? "", /Картинку так и не разобрала/);
  await store.close();
});

/** Модель, чей ответ на разбор держится, пока не отпустят: можно начать второй разбор, пока идёт первый. */
function held() {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let n = 0;
  const llm: LlmCall = async (_m, o) => {
    if (String(o?.kind) !== "parse") throw fail();
    if (n++ === 0) throw fail(); // первое обращение человека упало
    await gate;
    return NOTE;
  };
  return { llm, release };
}

for (const [who, character] of [["web", "strict"], ["telegram", "kind"], ["web", "sassy"], ["telegram", "chill"]] as const) {
  test(`фон начал повтор первым, человек нажал «Повторить» (${who}, ${character}) — на кнопку реплика характера, полный ответ один раз`, async () => {
    const store = await Store.open(":memory:");
    const u0 = await store.ensureUser("100", "Тест", TZ);
    await store.updateUser(u0.id, { persona: character });
    const u = (await store.user(u0.id))!;
    const { llm, release } = held();
    const pipe = new Pipeline(store, llm);
    const sent: string[] = [];
    const r = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "Купила молоко", at: AT });
    const bg = pipe.retryFailed(async (_u, t) => void sent.push(t), at(3));
    await new Promise((res) => setTimeout(res, 20));
    const btn = pipe.retry(u, r.messageId, at(3), who);
    release();
    const [human] = await Promise.all([btn, bg]);
    assert.equal(sent.length, 1, "фон прислал ответ");
    assert.match(sent[0], /Разобрала «Купила молоко»/);
    assert.doesNotMatch(human.text, /Записала/, "на кнопку — не тот же ответ второй раз");
    assert.equal(human.text, PERSONAS[character].busy, "решение 69: фраза своего характера");
    assert.equal(human.failed, undefined);
    assert.equal(human.duplicate, undefined, "бот и сайт показывают эту короткую строку");
    assert.equal((await store.diaryOf(u.id, "2026-12-04")).filter((d) => d.section === "notes").length, 1);
    await store.close();
  });
}

test("у каждого характера busy — без «записала», с обещанием ответа отдельно (решение 69)", () => {
  for (const p of Object.values(PERSONAS)) {
    assert.ok(p.busy, `${p.id}: нет busy`);
    assert.doesNotMatch(p.busy, /записал|сохранил/i, `${p.id}: итог ещё не сказан`);
    assert.match(p.busy, /отдельно/, `${p.id}: не сказано, что ответ придёт`);
  }
  // ты/вы по характеру (решение 4): у строгой нет «ты»-форм, у остальных нет «вы».
  assert.doesNotMatch(PERSONAS.strict.busy, /(?<![а-яё])(ты|тебе|торопи)(?![а-яё])/i);
  for (const id of ["kind", "sassy", "chill"]) assert.doesNotMatch(PERSONAS[id].busy, /(?<![а-яё])(вы|вам|вас)(?![а-яё])/i);
});

test("сайт: «Повторить» (POST /api/messages/:id/retry) во время фонового разбора — фраза характера, ответ один раз уведомлением", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1"), persona: "kind" });
  const { llm, release } = held();
  const pipeline = new Pipeline(store, llm);
  const server = createApi({ store, pipeline }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (path: string, body: unknown, token?: string) => {
    const r = await fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    return JSON.parse(await r.text());
  };
  const quiet = console.error;
  console.error = () => {};
  try {
    const { token } = await post("/api/login", { login: "owner", password: "secret-pass-1" });
    const first = await post("/api/input", { text: "Купила молоко", id: "m1" }, token);
    assert.equal(first.failed, true);
    const sent: string[] = [];
    const bg = pipeline.retryFailed(async (_u, t) => void sent.push(t), new Date(Date.now() + 3 * 60_000));
    await new Promise((res) => setTimeout(res, 20));
    const btn = post(`/api/messages/${first.messageId}/retry`, {}, token);
    await new Promise((res) => setTimeout(res, 20));
    release();
    const [human] = await Promise.all([btn, bg]);
    assert.equal(human.text, PERSONAS.kind.busy);
    assert.equal(sent.length, 1, "полный ответ — один раз, уведомлением");
    assert.match(sent[0], /Разобрала «Купила молоко»/);
    assert.equal((await store.message(first.messageId))?.state, "done");
  } finally {
    console.error = quiet;
    server.close();
    await store.close();
  }
});

test("человек нажал «Повторить» первым, фон пришёл во время разбора — ответ один, на кнопку", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  const { llm, release } = held();
  const pipe = new Pipeline(store, llm);
  const sent: string[] = [];
  const r = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "Купила молоко", at: AT });
  const btn = pipe.retry(u, r.messageId, at(3), "web");
  await new Promise((res) => setTimeout(res, 20));
  const bg = pipe.retryFailed(async (_u, t) => void sent.push(t), at(3));
  release();
  const [human] = await Promise.all([btn, bg]);
  assert.match(human.text, /Записала/);
  assert.deepEqual(sent, []);
  await store.close();
});

test("«Оставить заметкой» в другом месте, потом «Повторить» — без «пришлю отдельно», запись одна (и при гонке)", async () => {
  for (let delay = 0; delay < 16; delay++) {
    const { store, u, pipe, sent, send } = await setup({ parse: [fail(), NOTE] });
    const r = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "Купила молоко", at: AT });
    // Сначала заметка, кнопка — через delay микрошагов (в том числе пока заметка ещё пишется).
    const note = pipe.asNote(u, r.messageId);
    for (let i = 0; i < delay; i++) await Promise.resolve();
    const btn = await pipe.retry(u, r.messageId, at(1), "web");
    const noted = await note;
    assert.doesNotMatch(btn.text, /отдельно/, `delay ${delay}: ответа отдельно не будет`);
    assert.match(btn.text, /уже (разобрано|записано заметкой)/, `delay ${delay}`);
    assert.equal(noted, "Записала целиком в заметки.");
    await pipe.retryFailed(send, at(60));
    assert.deepEqual(sent, []);
    assert.equal((await store.diaryOf(u.id, "2026-12-04")).filter((d) => d.section === "notes").length, 1, `delay ${delay}: запись одна`);
    await store.close();
  }
});

test("«Повторить» и «Оставить заметкой» почти одновременно (два устройства) — сообщение ложится один раз", async () => {
  for (let delay = 0; delay < 16; delay++) {
    const { store, u, pipe } = await setup({ parse: [fail(), NOTE] });
    const r = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "Купила молоко", at: AT });
    const btn = pipe.retry(u, r.messageId, at(1), "web");
    for (let i = 0; i < delay; i++) await Promise.resolve();
    const [b, noted] = await Promise.all([btn, pipe.asNote(u, r.messageId)]);
    const notes = (await store.diaryOf(u.id, "2026-12-04")).filter((d) => d.section === "notes").length;
    assert.equal(notes, 1, `delay ${delay}: ${b.text} / ${noted}`);
    // Кто не записал — не говорит «записала».
    assert.ok(!(/Записала/.test(b.text) && /Записала/.test(noted)), `delay ${delay}: оба сказали «записала»`);
    await store.close();
  }
});

test("последняя попытка фона упала, а «Повторить» в это время разобрала — заметкой не ложится, «записала в заметки» не приходит", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  let n = 0;
  // Первый разбор и три попытки фона падают, разбор по кнопке удаётся (не сразу).
  const pipe = new Pipeline(store, async () => {
    if (++n <= 4) throw fail();
    await new Promise((ok) => setTimeout(ok, 20));
    return NOTE;
  });
  const sent: string[] = [];
  const send = async (_u: unknown, text: string) => void sent.push(text);
  const r = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "Купила молоко", at: AT });
  await pipe.retryFailed(send, at(3));
  await pipe.retryFailed(send, at(11));
  // Третья попытка фона падает; сразу после неё (до заметки) человек жмёт «Повторить», и её разбор удаётся.
  const own = pipe.retry.bind(pipe);
  let btn: Promise<unknown> | undefined;
  pipe.retry = async (...a: Parameters<Pipeline["retry"]>) => {
    const res = await own(...a);
    if (a[4] && !btn) {
      btn = own(u, r.messageId, at(31), "web");
      while (!pipe.inWork) await new Promise((ok) => setImmediate(ok));
    }
    return res;
  };
  await pipe.retryFailed(send, at(31));
  await btn;
  assert.equal((await store.message(r.messageId))?.state, "done");
  assert.equal((await store.diaryOf(u.id, "2026-12-04")).filter((d) => d.section === "notes").length, 1, "одна запись — от кнопки");
  assert.deepEqual(sent, [], "«записала целиком в заметки» не сказано");
  await store.close();
});

test("старое сообщение не становится ответом на вопрос, заданный уже после него", async () => {
  const CLARIFY = JSON.stringify({ clarify: "Во сколько?" });
  const { store, u, pipe, sent, send } = await setup({ parse: [fail(), CLARIFY, NOTE] });
  const old = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "Купила молоко", at: AT });
  const asked = await pipe.handle({ user: u, source: "telegram", sourceId: "2", text: "Встреча завтра", at: at(1) });
  assert.equal(asked.clarify, true);
  await pipe.retryFailed(send, at(3));
  assert.equal(sent.length, 1);
  assert.equal((await store.message(asked.messageId))?.state, "clarify", "вопрос всё ещё ждёт ответа");
  assert.equal((await store.message(old.messageId))?.state, "done");
  await store.close();
});

test("служебные коды сбоя в reply не попадают в разговор модели как реплики Рины", async () => {
  const seen: string[] = [];
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  const llm: LlmCall = async (m, o) => {
    if (String(o?.kind) === "chat") { seen.push(...m.filter((x) => x.role === "assistant").map((x) => String(x.content))); return "Привет."; }
    throw fail();
  };
  const pipe = new Pipeline(store, llm);
  const old = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "старый вопрос", chatOnly: true, at: AT });
  await store.setMessage(old.messageId, { state: "done", reply: `${ANSWER_FAILED}timeout` });
  const ok = await pipe.handle({ user: u, source: "telegram", sourceId: "2", text: "как дела?", chatOnly: true, at: at(1) });
  assert.equal(ok.text, "Привет.");
  const third = await pipe.handle({ user: u, source: "telegram", sourceId: "3", text: "ещё", chatOnly: true, at: at(2) });
  assert.equal(third.text, "Привет.");
  assert.ok(seen.includes("Привет."), "обычные реплики Рины в разговоре есть");
  assert.ok(!seen.some((t) => t.startsWith(ANSWER_FAILED)), `модель видела служебный код: ${JSON.stringify(seen)}`);
  await store.close();
});
