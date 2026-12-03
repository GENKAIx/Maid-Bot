import assert from "node:assert/strict";
import { test } from "node:test";
import { Store } from "../src/db.ts";
import type { LlmCall } from "../src/llm.ts";
import { Pipeline, farNote } from "../src/pipeline.ts";
import { eventCard, taskCard } from "../src/cards.ts";
import { zonedToUtc } from "../src/time.ts";

// Решение 57: записанное с датой дальше 7 дней виджет прячет до срока — горничная сразу говорит, что оно появится в списке
// за 7 дней («⏳ …»), чтобы не казалось, что запись пропала. Ближе недели и без даты — без этой строки.

const TZ = "Europe/Moscow";
const AT = zonedToUtc("2026-12-03", "10:00", TZ); // сегодня 3 декабря

async function setup(answers: unknown[]) {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  const llm: LlmCall = async () => JSON.stringify(answers.shift() ?? {});
  return { store, u, pipe: new Pipeline(store, llm) };
}
const msg = (id: string) => ({ source: "telegram", sourceId: id, text: "запиши", at: AT });

test("задача со сроком через 3 недели — «⏳ В списке появится за 7 дней до срока — с 17 декабря»", async () => {
  const { store, u, pipe } = await setup([{ tasks: [{ title: "Купить маме фен", due_date: "2026-12-24" }], summary: "s" }]);
  const r = await pipe.handle({ user: u, ...msg("1") });
  assert.match(r.text, /\n⏳ В списке появится за 7 дней до срока — с 17 декабря, чтобы не засорять его\./);
  assert.equal((await store.openTasks(u.id)).length, 1, "задача записана");
});

test("план без времени через 10 дней — та же строка; план через 5 дней и задача без срока — без неё", async () => {
  const far = await setup([{ events: [{ title: "Тест", date_iso: "2026-12-13", time: null }], summary: "s" }]);
  assert.match((await far.pipe.handle({ user: far.u, ...msg("1") })).text, /⏳ В списке появится за 7 дней до срока — с 6 декабря/);
  const near = await setup([{ events: [{ title: "Тест", date_iso: "2026-12-08", time: null }], tasks: [{ title: "Позвонить" }], summary: "s" }]);
  assert.doesNotMatch((await near.pipe.handle({ user: near.u, ...msg("1") })).text, /⏳/);
  // Ровно 7 дней — уже в списке.
  const edge = await setup([{ tasks: [{ title: "Отчёт", due_date: "2026-12-10" }], summary: "s" }]);
  assert.doesNotMatch((await edge.pipe.handle({ user: edge.u, ...msg("1") })).text, /⏳/);
});

test("farNote: две дальние записи — одна общая строка; повтор, отменённое и сделанное — не в счёт", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  const ev = (date_iso: string) => store.addEvent({ user_id: u.id, title: "П", date_iso, time: null, end_time: null, details: "", domain: "life", message_id: null });
  const tk = (due_date: string) => store.addTask({ user_id: u.id, title: "З", priority: "normal", category: "", due_date, notes: "", message_id: null });
  const a = await ev("2026-12-20"), b = await tk("2026-12-30");
  const two = await farNote(store, [eventCard({ id: a, title: "П", date_iso: "2026-12-20", time: null }), taskCard({ id: b, title: "З", due_date: "2026-12-30" })], "2026-12-03");
  assert.match(two, /^⏳ В список они встанут за 7 дней до своего дня/);
  // Отметили в другом месте (план отменён, задача сделана) до ответа — строки нет: дату и статус берём из базы.
  await store.updateEvent(a, { status: "cancelled" });
  await store.updateTask(b, { status: "done" });
  assert.equal(await farNote(store, [eventCard({ id: a, title: "П", date_iso: "2026-12-20", time: null }), taskCard({ id: b, title: "З", due_date: "2026-12-30" })], "2026-12-03"), "");
  const r = await ev("2026-12-21");
  await store.updateEvent(r, { repeat: "weekly" });
  assert.equal(await farNote(store, [eventCard({ id: r, title: "П", date_iso: "2026-12-21", time: null })], "2026-12-03"), "");
});
