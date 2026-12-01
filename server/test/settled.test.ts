import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import * as webpush from "web-push";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { createBot } from "../src/bot.ts";
import { config } from "../src/config.ts";
import { Store } from "../src/db.ts";
import { Pipeline } from "../src/pipeline.ts";
import { Push } from "../src/push.ts";
import { habitButtons, Scheduler } from "../src/scheduler.ts";
import { traitCategory } from "../src/profile.ts";
import { copyKey, copySettled } from "../src/settled.ts";
import { syncOf } from "../src/sync.ts";
import { dayKey } from "../src/time.ts";

// Копии письма вне ленты (01.12.2026, синхронизация): уведомление push и сообщение Telegram с кнопками. Решили где-то ещё —
// push сайт закрывает (метка maid-<ключ>, POST /api/push/settled), у Telegram снимаются кнопки; отложенное письмо с уже
// принятым решением не приходит; правки планировщика и кнопок Telegram меняют версию данных.

const ev = (store: Store, userId: number, title: string, date: string, time = "17:00") =>
  store.addEvent({ user_id: userId, title, date_iso: date, time, end_time: null, details: "", domain: "", message_id: null });

test("settled: ключ письма и решено ли оно — привычка, закономерность, план", async () => {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "o", passwordHash: "x", tz: "UTC" });
  const day = dayKey(new Date(), "UTC");
  const hid = await store.addHabit({ user_id: u.id, title: "Зарядка", days: "1234567", times: "[]", start_date: "2026-01-01", end_date: null, message_id: null });
  assert.equal(copyKey("🔁 Зарядка — сегодня сделали?", habitButtons(hid, day)), `habit:${hid}:${day}`);
  assert.equal(copyKey("⏰ Пора: 17:00 — Крем"), "plan:17:00 — Крем");
  assert.equal(copyKey("⏰ Через 1 ч: 17:00 — Крем"), "plan:17:00 — Крем", "«Через» и «Пора» об одном плане — один ключ (уведомление заменяется)");
  assert.equal(copyKey("☀️ Доброе утро"), "");

  assert.equal(await copySettled(store, u, `habit:${hid}:${day}`), false);
  await store.markHabit(hid, day, "done", null);
  assert.equal(await copySettled(store, u, `habit:${hid}:${day}`), true, "отмеченная привычка не решена");

  const id = await ev(store, u.id, "Крем", day);
  assert.equal(await copySettled(store, u, "plan:17:00 — Крем"), false);
  await store.updateEvent(id, { time: "18:00" });
  assert.equal(await copySettled(store, u, "plan:17:00 — Крем"), true, "перенесённый план не решён");
  await store.updateEvent(id, { time: "17:00", status: "done" });
  assert.equal(await copySettled(store, u, "plan:17:00 — Крем"), true, "отмеченный план не решён");
  assert.equal(await copySettled(store, u, "что-то ещё"), false);
  await store.close();
});

test("settled: метка push — о чём письмо; сайт узнаёт, какие уведомления уже решены", async () => {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "UTC" });
  const keys = { ...webpush.generateVAPIDKeys(), subject: "mailto:test@example.com" };
  const push = new Push(store, keys);
  const day = dayKey(new Date(), "UTC");
  assert.equal(push.payload(u, "⏰ Пора: 17:00 — Крем").tag, "maid-plan:17:00 — Крем");
  assert.match(push.payload(u, "☀️ Доброе утро").tag, /^maid-\d+$/);

  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}"), push }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (path: string, body: unknown, token = "") => (await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })).json() as Promise<any>;
  try {
    const { token } = await post("/api/login", { login: "owner", password: "secret-pass-1" });
    const id = await ev(store, u.id, "Крем", day);
    const tags = ["maid-plan:17:00 — Крем", "maid-plan:09:00 — Нет такого", "maid-123", "чужое"];
    assert.deepEqual((await post("/api/push/settled", { tags }, token)).settled, ["maid-plan:09:00 — Нет такого"]);
    await store.updateEvent(id, { status: "done" });
    assert.deepEqual((await post("/api/push/settled", { tags }, token)).settled, ["maid-plan:17:00 — Крем", "maid-plan:09:00 — Нет такого"]);
  } finally {
    server.close();
    await store.close();
  }
});

test("settled: у вопроса в Telegram снимаются кнопки, когда привычку отметили где-то ещё", async () => {
  config.telegramToken = "123456:test-token";
  config.allowedChatIds.splice(0, Infinity, "55");
  config.adminChatIds.splice(0, Infinity);
  const store = await Store.open(":memory:");
  const pipeline = new Pipeline(store, async () => "{}");
  const tg = createBot(store, pipeline, () => null);
  const calls: { method: string; payload: Record<string, any> }[] = [];
  tg.bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, any> });
    const result: unknown = method.startsWith("send") ? { message_id: 700 + calls.length, date: 0, chat: { id: 55, type: "private" }, text: "" } : true;
    return { ok: true, result } as never;
  });
  const u = await store.createUser({ login: "a", passwordHash: "x", tz: "UTC", chatId: "55" });
  const day = dayKey(new Date(), "UTC");
  const hid = await store.addHabit({ user_id: u.id, title: "Зарядка", days: "1234567", times: "[]", start_date: "2026-01-01", end_date: null, message_id: null });
  await tg.send(u, "🔁 Зарядка — сегодня сделали?", "neutral", habitButtons(hid, day));
  const msg = calls.find((c) => c.method.startsWith("send"))!;
  // Отметили на сайте (или в виджете) — правка идёт через pipeline, бот через секунду чистит вопросы.
  await pipeline.markHabit(u, hid, day, "done", "web");
  await new Promise((r) => setTimeout(r, 1500));
  const edit = calls.find((c) => c.method === "editMessageReplyMarkup");
  assert.ok(edit, "кнопки у вопроса не сняты");
  assert.equal(edit!.payload.message_id, 701);
  assert.deepEqual(edit!.payload.reply_markup, { inline_keyboard: [] });
  assert.ok(msg);
  // Второй раз не трогает: копия забыта.
  pipeline.changed(u);
  await new Promise((r) => setTimeout(r, 1300));
  assert.equal(calls.filter((c) => c.method === "editMessageReplyMarkup").length, 1);
  await store.close();
});

test("settled: отложенная закономерность, по которой уже решили, не приходит; полночный минус меняет версию данных", async () => {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "o", passwordHash: "x", tz: "UTC", chatId: "7" });
  const sent: string[] = [];
  const sch = new Scheduler(store, null, async (_u, text) => void sent.push(text));
  const tid = await store.addTrait({ user_id: u.id, kind: "debuff", category: traitCategory("health"), title: "Голова после кофе", note: "", source: "pattern", status: "suggested", evidence: "[]", message_id: null });
  const at = new Date("2030-05-10T12:00:00Z");
  await store.addReminder(u.id, "snooze", 1, at, "🔍 Заметила закономерность", JSON.stringify([{ text: "✅ Добавить", data: `trait:${tid}:yes` }]));
  await store.updateTrait(tid, { status: "declined" });
  const v0 = syncOf(u.id);
  await sch.tick(new Date("2030-05-10T12:00:30Z"));
  assert.ok(!sent.some((t) => t.includes("закономерность")), "решённая закономерность пришла снова");
  assert.notEqual(syncOf(u.id), v0, "планировщик (минус за вчера, повторы) не сменил версию данных");
  await store.close();
});
