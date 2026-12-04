import assert from "node:assert/strict";
import { test } from "node:test";
import { Store } from "../src/db.ts";
import type { LlmCall } from "../src/llm.ts";
import { PERSONAS } from "../src/personas.ts";
import { CHAT_FAILED, Pipeline } from "../src/pipeline.ts";
import { zonedToUtc } from "../src/time.ts";

// Разговор (/ask) или ответ на вопрос не получился: фоновый повтор такие сообщения не повторяет (retryFailed пропускает
// CHAT_FAILED), поэтому Рина не обещает «попробую ещё раз — сообщение я сохранила», а честно просит спросить снова
// (persona.chatFailed). Без сети: LLM подставная.

const TZ = "Europe/Moscow";
const AT = zonedToUtc("2026-12-04", "14:30", TZ);
const PROMISE = /попробую|сохранила|дожму|сообщение у меня|не потеряла/i;

test("у каждого характера chatFailed — без обещания повторить", () => {
  for (const p of Object.values(PERSONAS)) {
    assert.ok(p.chatFailed, `${p.id}: нет chatFailed`);
    assert.doesNotMatch(p.chatFailed, PROMISE, `${p.id}: обещает то, чего не будет`);
    assert.doesNotMatch(p.chatFailed, /записал/i, `${p.id}: говорит о записи`);
  }
});

test("/ask: модель не ответила — честный ответ, фоновый повтор его не трогает и ничего не присылает", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  const calls: string[] = [];
  const llm: LlmCall = async (_m, o) => { calls.push(String(o?.kind)); throw Object.assign(new Error("timeout"), { status: 504 }); };
  const pipe = new Pipeline(store, llm);
  const r = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "как думаешь, стоит ли идти?", at: AT, chatOnly: true });
  assert.equal(r.text, PERSONAS.strict.chatFailed);
  assert.doesNotMatch(r.text, PROMISE);
  assert.equal(r.failed, undefined, "кнопки «Повторить разбор» у разговора нет");
  const m = await store.message(r.messageId);
  assert.equal(m?.state, "failed");
  assert.ok(m?.reply?.startsWith(CHAT_FAILED));

  const sent: string[] = [];
  const n = calls.length;
  for (const min of [3, 11, 31, 60]) await pipe.retryFailed(async (_u, text) => { sent.push(text); }, new Date(AT.getTime() + min * 60_000));
  assert.deepEqual(sent, [], "повтор прислал что-то по разговору");
  assert.equal(calls.length, n, "повтор спрашивал модель");
  await store.close();
});

test("вопрос по записям: модель не ответила — честный ответ без «попробую ещё раз»", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  await store.updateUser(u.id, { persona: "kind" });
  const llm: LlmCall = async (_m, o) => {
    if (o?.kind === "parse") return JSON.stringify({ question: "сколько я спал на этой неделе?", summary: "" });
    throw new Error("upstream 502");
  };
  const pipe = new Pipeline(store, llm);
  const me = (await store.user(u.id))!;
  const r = await pipe.handle({ user: me, source: "telegram", sourceId: "1", text: "сколько я спал на этой неделе?", at: AT });
  assert.equal(r.text, PERSONAS.kind.chatFailed);
  assert.doesNotMatch(r.text, PROMISE);
  await store.close();
});
