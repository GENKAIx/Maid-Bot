import assert from "node:assert/strict";
import { test } from "node:test";
import { Store } from "../src/db.ts";
import type { LlmCall } from "../src/llm.ts";
import { PERSONAS } from "../src/personas.ts";
import { ANSWER_FAILED, Pipeline } from "../src/pipeline.ts";
import { zonedToUtc } from "../src/time.ts";

// Обещание «попробую ещё раз — сообщение я сохранила» (persona.failed, сбой разбора) — правда: фон повторяет такое сообщение,
// ответ приходит тем же send, запись одна; окончательная неудача — честное сообщение; разобранное в другом месте фон не трогает;
// одинаковый текст, написанный дважды, — две записи; два такта подряд не повторяют дважды; ответ приходит один раз, кто бы ни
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

test("одинаковая отметка дважды (первая упала) — две записи, о первой сказано", async () => {
  const WATER = JSON.stringify({ reply: "Записала.", diary: [{ section: "notes", text: "Стакан воды" }] });
  const { store, u, pipe, sent, send } = await setup({ parse: [fail(), WATER, WATER] });
  const first = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "выпила стакан воды", at: AT });
  assert.equal(first.failed, true);
  assert.equal(first.text, PERSONAS.strict.failed, "обещано «сообщение я сохранила»");
  const second = await pipe.handle({ user: u, source: "telegram", sourceId: "2", text: "выпила стакан воды", at: at(1) });
  assert.equal(second.failed, undefined);
  for (const m of [3, 11, 31]) await pipe.retryFailed(send, at(m));
  assert.equal(sent.length, 1, "о первой отметке — уведомление");
  assert.match(sent[0], /Разобрала «выпила стакан воды»/);
  assert.equal((await store.message(first.messageId))?.state, "done");
  assert.equal((await store.diaryOf(u.id, "2026-12-04")).filter((d) => d.section === "notes").length, 2, "две отметки — две записи");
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

for (const who of ["web", "telegram"]) {
  test(`фон начал повтор первым, человек нажал «Повторить» (${who}) — полный ответ приходит один раз`, async () => {
    const store = await Store.open(":memory:");
    const u = await store.ensureUser("100", "Тест", TZ);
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
    assert.match(human.text, /придёт отдельно/);
    assert.equal(human.duplicate, undefined, "бот и сайт показывают эту короткую строку");
    assert.equal((await store.diaryOf(u.id, "2026-12-04")).filter((d) => d.section === "notes").length, 1);
    await store.close();
  });
}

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
