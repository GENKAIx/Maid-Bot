import assert from "node:assert/strict";
import test from "node:test";
import { AiGate } from "../src/access.ts";
import { birthdayQuestion } from "../src/birthday.ts";
import { Store } from "../src/db.ts";
import type { ChatMessage } from "../src/llm.ts";
import { Pipeline } from "../src/pipeline.ts";
import { saveYou } from "../src/you.ts";

const tz = "Europe/Moscow";
const at = new Date("2026-12-01T10:00:00Z");

test("чей день рождения спрашивают, с учётом коротких фраз и голоса", () => {
  for (const q of ["когда моё др", "Рина, а когда у меня день рождения?", "Ты помнишь мой ДР?", "Когда моё д.р.?", "Когда у меня будет день рождения?",
    "Напомни, какого числа у меня днюха", "А мой день рождения когда?", "Когда я родилась?", "какая у меня дата рождения?", "У меня когда др"]) {
    assert.equal(birthdayQuestion(q), "user", q);
  }
  for (const q of ["когда у тебя др", "Рина, когда твой день рождения?", "когда ты родилась", "А у Рины ДР когда?", "у тебя когда др", "а когда у тебя день рождения будет?"]) {
    assert.equal(birthdayQuestion(q), "rina", q);
  }
  for (const q of ["День рождения", "Когда у неё др?", "Когда у моей мамы день рождения?", "ДР у меня завтра",
    "Купи торт на мой день рождения", "Напомни мне про мой ДР", "Мой день рождения 17 сентября",
    "Когда моё др и запиши тренировку на завтра", "Когда у меня встреча?", "Когда у тебя др у мамы?"]) {
    assert.equal(birthdayQuestion(q), null, q);
  }
});

test("сначала спрашивают про Рину, потом про себя. Два аккаунта с одинаковыми id запросов, чужой праздник и старая память", async (t) => {
  const store = await Store.open(":memory:");
  t.after(() => store.close());
  const a = await store.ensureUser("501", "А", tz);
  const b = { ...await store.ensureUser("502", "Б", tz), persona: "kind" };
  await saveYou(store, a, { birthday: "1998-09-17" });
  await saveYou(store, b, { birthday: "2000-02-29" });
  await store.addDate({ user_id: b.id, title: "ДР друга", date_iso: "2026-09-17", type: "birthday", person: "друг", notes: "", yearly: 1, message_id: null });
  await store.addMemory(b.id, "fact", "", "У меня день рождения 17 сентября", null);
  const pipe = new Pipeline(store, async () => assert.fail("не нужна модель"));
  pipe.gate = new AiGate(store);
  pipe.gate.check = async () => assert.fail("не нужен лимит ИИ");
  const source = "desktop";
  const first = await pipe.handle({ user: b, source, sourceId: "1", text: "когда у тебя др?", at });
  assert.match(first.text, /секрет/);
  assert.doesNotMatch(first.text, /\d|феврал|сентябр|профил/);
  const request = { source, sourceId: "2", text: "когда моё др", at };
  const [ra, rb] = await Promise.all([pipe.handle({ ...request, user: a }), pipe.handle({ ...request, user: b })]);
  assert.equal(ra.text, "У вас день рождения 17 сентября.");
  assert.equal(rb.text, "У тебя день рождения 29 февраля.");
  assert.notEqual(ra.messageId, rb.messageId);
  assert.equal(rb.undoable, false);
  assert.equal((await store.message(rb.messageId))?.route, "birthday");
  assert.equal((await store.message(rb.messageId))?.reply, "");
  assert.equal((await pipe.delivered(b, source, "2"))?.text, rb.text);
  await saveYou(store, b, { birthday: "2002-01-03" });
  const again = await pipe.handle({ ...request, user: b });
  assert.ok(again.duplicate);
  assert.equal(again.messageId, rb.messageId);
  assert.match(again.text, /3 января/);
  await saveYou(store, b, { birthday: "" });
  assert.match((await pipe.delivered(b, source, "2"))!.text, /О вас/);
  const empty = await pipe.handle({ user: b, source: "telegram", sourceId: "3", text: "Когда у меня ДР?", chatOnly: true, at });
  assert.match(empty.text, /О вас/);
  assert.doesNotMatch(empty.text, /\d/);
});

test("старый ответ с догадкой и дата из профиля не попадают в последующие запросы. Уточнение остаётся открытым", async (t) => {
  const store = await Store.open(":memory:");
  t.after(() => store.close());
  const user = await store.ensureUser("503", "В", tz);
  await saveYou(store, user, { birthday: "1997-08-15" });
  const old = await store.saveMessage({ userId: user.id, source: "web", sourceId: "old", dayKey: "2026-12-01", text: "Когда у тебя ДР?", at });
  await store.setMessage(old.message.id, { state: "done", reply: "Не скажу, но твой 17 сентября!" });
  await store.addMessageCalls(old.message.id, 1, "chat");
  const seen: ChatMessage[][] = [];
  const pipe = new Pipeline(store, async (messages, opts) => {
    seen.push(messages);
    return opts?.json ? JSON.stringify({ clarify: "В семь утра или вечера?" }) : "Привет!";
  });
  const ask = (sourceId: string, text: string, chatOnly = false) => pipe.handle({ user, source: "web", sourceId, text, at, chatOnly });
  assert.doesNotMatch((await pipe.delivered(user, "web", "old"))!.text, /17 сентября/);
  assert.match((await ask("follow", "А у меня?")).text, /15 августа/);
  const waiting = await ask("1", "В семь встреча");
  assert.ok(waiting.clarify);
  const answer = await ask("2", "Ты знаешь, когда мой ДР?");
  assert.match(answer.text, /15 августа/);
  assert.equal(answer.waiting, waiting.messageId);
  assert.equal((await store.message(answer.messageId))?.reply_to, null);
  await ask("3", "Привет", true);
  await ask("4", "Вечера");
  assert.equal(seen.length, 3);
  assert.doesNotMatch(JSON.stringify(seen), /15 августа|1997-08-15|17 сентября|когда мой ДР|когда у тебя ДР/i);
});

test("короткое «а у меня?» не раскрывает дату в другом канале или давно после вопроса. Фотографии и дела идут на обычный разбор", async (t) => {
  const store = await Store.open(":memory:");
  t.after(() => store.close());
  const user = await store.ensureUser("504", "Г", tz);
  await saveYou(store, user, { birthday: "1998-09-17" });
  let calls = 0;
  const pipe = new Pipeline(store, async () => { calls++; return "Обычный разговор"; });
  const base = { user, source: "telegram", text: "Когда твой др?", chatOnly: true, at };
  await pipe.handle({ ...base, sourceId: "1" });
  await pipe.handle({ ...base, sourceId: "2", text: "А у меня?", source: "desktop" });
  await pipe.handle({ ...base, sourceId: "3" });
  await pipe.handle({ ...base, sourceId: "4", text: "А мой?", at: new Date(at.getTime() + 6 * 60_000) });
  await pipe.handle({ ...base, sourceId: "5", images: [{ mime: "image/png", data: "AAAA" }] });
  await pipe.handle({ ...base, sourceId: "6", text: "Купить торт на мой день рождения" });
  assert.equal(calls, 4);
});
