import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { Bot, GrammyError, HttpError } from "grammy";
import { exportJson } from "../src/backup.ts";
import { Billing, signPayload, type StarsApi } from "../src/billing.ts";
import { createBot } from "../src/bot.ts";
import { config } from "../src/config.ts";
import { Store, WIPED_LABEL } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import type { LlmCall } from "../src/llm.ts";
import { Pipeline, TRASH_DAYS } from "../src/pipeline.ts";
import { extendSeries } from "../src/repeat.ts";
import { planEventReminders, Scheduler } from "../src/scheduler.ts";
import { keepTrying, retryDelay, SEND_TRIES, tgRetry } from "../src/tg-net.ts";
import { humanDay, zonedToUtc } from "../src/time.ts";
import { botWebhook, trackUpdates, webhookSecret } from "../src/webhook.ts";

// Пачка 1 ревью 03.12.2026 «Сервер не падает, напоминания не теряются»: Н-01, Н-02, Н-03, Н-06, Н-07, Н-09, Н-10, Н-11, Н-12,
// Н-27, Н-29, Н-37. Сети нет: Telegram и модель подменены.

const TZ = "Europe/Moscow";
const DAY = 86_400_000;
const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};
const quiet = async <T>(fn: () => Promise<T>): Promise<T> => {
  const err = console.error;
  console.error = () => undefined;
  try { return await fn(); } finally { console.error = err; }
};

// --- Н-01: сбой у одного человека ---

test("Н-01: сбой сборки утра у одного — остальные получают своё, такт не падает, а утро первого приходит следующим тактом", async () => {
  const store = await Store.open(":memory:");
  const a = await store.ensureUser("1", "А", TZ);
  const b = await store.ensureUser("2", "Б", TZ);
  const real = store.eventsBetween.bind(store);
  let broke = 0;
  store.eventsBetween = async (userId, from, to) => {
    if (userId === a.id && !broke++) throw new Error("сбой базы");
    return real(userId, from, to);
  };
  const sent: [number, string][] = [];
  const sch = new Scheduler(store, null, async (u, text) => void sent.push([u.id, text]));
  const morning = (id: number) => sent.filter(([u, t]) => u === id && /утр/i.test(t)).length;
  await quiet(() => sch.tick(zonedToUtc("2026-12-04", "09:00", TZ)));
  assert.equal(broke, 1, "сбой случился");
  assert.equal(morning(b.id), 1, "второй получил утро в тот же такт");
  assert.equal(morning(a.id), 0);
  await sch.tick(zonedToUtc("2026-12-04", "09:01", TZ));
  assert.equal(morning(a.id), 1, "отметка снята — утро первого пришло следующим тактом");
  await sch.tick(zonedToUtc("2026-12-04", "09:02", TZ));
  assert.equal(morning(a.id) + morning(b.id), 2, "и больше не повторяется");
});

test("Н-01: ошибка такта из start() не роняет процесс, stop() ждёт идущий такт", async () => {
  const store = await Store.open(":memory:");
  await store.ensureUser("1", "А", TZ);
  store.dueReminders = async () => { throw new Error("база не ответила"); };
  const sch = new Scheduler(store, null, async () => undefined);
  const logged: unknown[] = [];
  const err = console.error;
  console.error = (...x: unknown[]) => void logged.push(x);
  try {
    sch.start(60_000);
    await sch.stop();
    await new Promise((r) => setTimeout(r, 20));
  } finally { console.error = err; }
  assert.equal(String((logged[0] as unknown[])[0]), "[tick]");

  // Такт с медленной отправкой: stop() возвращается только после неё.
  const s2 = await Store.open(":memory:");
  const u = await s2.ensureUser("1", "А", TZ);
  await s2.addReminder(u.id, "snooze", 1, new Date(Date.now() - 60_000), "Пора", "");
  let finished = false;
  let begin!: () => void;
  const begun = new Promise<void>((r) => (begin = r));
  const slow = new Scheduler(s2, null, async () => { begin(); await new Promise((r) => setTimeout(r, 150)); finished = true; });
  slow.start(60_000);
  await begun;
  await slow.stop();
  assert.equal(finished, true);
  assert.equal((await s2.pendingReminders("snooze", 1)).length, 0);
});

// --- Н-02: опоздавшие напоминания о планах ---

test("Н-02: опоздавшие о плане — одно письмо на человека; прошедший день и закрытый план — молча", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("1", "А", TZ);
  const at = zonedToUtc("2026-12-04", "08:00", TZ);
  const add = async (title: string, date: string, time: string) => {
    const id = await store.addEvent({ user_id: u.id, title, date_iso: date, time, end_time: null, details: "", domain: "", message_id: null });
    await planEventReminders(store, u, (await store.event(id))!, new Date(at.getTime() - 3 * DAY));
    return id;
  };
  await add("Врач", "2026-12-04", "12:00");
  await add("Звонок", "2026-12-04", "12:30");
  const closed = await add("Кино", "2026-12-04", "11:00");
  await store.updateEvent(closed, { status: "done" });
  await add("Вчера", "2026-12-03", "20:00");
  // Напоминание «за сутки» о завтрашнем плане тоже опоздало — строка с днём, чтобы не принять за сегодняшний.
  const tmr = await store.addEvent({ user_id: u.id, title: "Завтрак", date_iso: "2026-12-05", time: "10:00", end_time: null, details: "", domain: "", message_id: null });
  await planEventReminders(store, { ...u, event_reminders: "1440" }, (await store.event(tmr))!, new Date(at.getTime() - 3 * DAY));
  const sent: { text: string; kind?: string }[] = [];
  const sch = new Scheduler(store, null, async (_u, text, _e, _b, kind) => void sent.push({ text, kind }));
  // Сервер спал до 14:00: «за час» и «в момент» у обоих планов опоздали больше чем на час.
  await sch.tick(zonedToUtc("2026-12-04", "14:00", TZ));
  const late = sent.filter((s) => s.text.startsWith("⏰ Не успела"));
  assert.equal(late.length, 1);
  assert.equal(late[0].kind, "plan");
  assert.deepEqual(late[0].text.split("\n"), ["⏰ Не успела напомнить вовремя:", "12:00 — Врач", "12:30 — Звонок", `${humanDay("2026-12-05")}, 10:00 — Завтрак`]);
  assert.equal(sent.length, 1, "ни «Через …», ни «Пора» отдельными письмами");
  await sch.tick(zonedToUtc("2026-12-04", "14:01", TZ));
  assert.equal(sent.filter((s) => s.text.startsWith("⏰ Не успела")).length, 1, "один раз");
});

// --- Н-29: одно напоминание — одно письмо ---

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: Н-29 — claimReminder забирает ждущее один раз; два такта разом шлют напоминание один раз`, async () => {
    const store = await open();
    const u = await store.ensureUser("1", "А", TZ);
    await store.addReminder(u.id, "snooze", 7, new Date(Date.now() - 60_000), "Пора", "");
    const [r] = await store.pendingReminders("snooze", 7);
    assert.equal(await store.claimReminder(r.id, "sent"), true);
    assert.equal(await store.claimReminder(r.id, "sent"), false);
    assert.equal(await store.claimReminder(r.id, "cancelled"), false);

    await store.addReminder(u.id, "snooze", 8, new Date(Date.now() - 60_000), "Ещё раз", "");
    const sent: string[] = [];
    const send = async (_u: unknown, text: string) => void sent.push(text);
    const now = new Date();
    await Promise.all([new Scheduler(store, null, send).tick(now), new Scheduler(store, null, send).tick(now)]);
    assert.deepEqual(sent.filter((t) => t === "Ещё раз"), ["Ещё раз"]);
    await store.close();
  });

  // --- Н-06: серия не ложится дважды ---

  test(`${kind}: Н-06 — уборка отметок не трогает series:<id>:laid`, async () => {
    const store = await open();
    await store.kvSet("series:5:laid", "2020-01-01");
    await store.kvSet("series:1:2020-01-01", "2020-01-01T00:00:00.000Z");
    await store.pruneOnce(new Date());
    assert.equal(await store.kvGet("series:5:laid"), "2020-01-01");
    assert.equal(await store.kvGet("series:1:2020-01-01"), undefined);
    await store.close();
  });
}

test("Н-06: сбой посреди раскладки серии — повтор продолжает с места, копии не двоятся", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("1", "А", TZ);
  const today = "2026-11-09";
  const id = await store.addEvent({ user_id: u.id, title: "Спортзал", date_iso: today, time: "19:00", end_time: null, details: "", domain: "", message_id: null });
  await store.updateEvent(id, { repeat: JSON.stringify({ kind: "week", every: 1, days: [1] }) });
  const real = store.addEvent.bind(store);
  let calls = 0;
  store.addEvent = async (e) => {
    if (++calls === 3) throw new Error("сбой базы");
    return real(e);
  };
  const now = new Date("2026-11-09T08:00:00Z");
  await assert.rejects(extendSeries(store, u, (await store.event(id))!, today, now));
  store.addEvent = real;
  await extendSeries(store, u, (await store.event(id))!, today, now);
  const dates = (await store.allEvents(u.id)).filter((e) => e.series === id).map((e) => e.date_iso);
  assert.equal(dates.length, new Set(dates).size, "ни одного дня дважды");
  assert.equal(dates.length, 8);
});

// --- Н-03: повтор отправки в Telegram ---

const grammy = (code: number, retryAfter?: number) =>
  new GrammyError("сбой", { ok: false, error_code: code, description: "x", ...(retryAfter !== undefined ? { parameters: { retry_after: retryAfter } } : {}) }, "sendMessage", {});

test("Н-03: повтор только при временном сбое — сеть, 5xx, 429 с недолгим ожиданием; не дольше SEND_TRIES попыток", async () => {
  assert.equal(retryDelay(new HttpError("сеть", new Error("ETIMEDOUT")), 0), 1000);
  assert.equal(retryDelay(grammy(502), 1), 3000);
  assert.equal(retryDelay(grammy(429, 2), 0), 2000);
  assert.equal(retryDelay(grammy(429, 600), 0), null, "ждать 10 минут не станем");
  assert.equal(retryDelay(grammy(403), 0), null, "бот заблокирован — окончательно");
  assert.equal(retryDelay(new Error("другое"), 0), null);

  const waits: number[] = [];
  const sleep = async (ms: number) => void waits.push(ms);
  let n = 0;
  assert.equal(await tgRetry(async () => { if (++n < 3) throw new HttpError("сеть", new Error("x")); return "ушло"; }, sleep), "ушло");
  assert.deepEqual(waits, [1000, 3000]);

  n = 0;
  await assert.rejects(tgRetry(async () => { n++; throw grammy(403); }, sleep));
  assert.equal(n, 1, "окончательная ошибка — без повтора");

  n = 0;
  await assert.rejects(tgRetry(async () => { n++; throw grammy(500); }, sleep));
  assert.equal(n, SEND_TRIES);
});

test("Н-03: send бота повторяет письмо после «слишком часто» (429) и отправляет его один раз", async () => {
  config.telegramToken = "123456:test-token";
  const store = await Store.open(":memory:");
  const tg = createBot(store, new Pipeline(store, async () => "{}"), () => null);
  const calls: string[] = [];
  tg.bot.api.config.use(async (_prev, method) => {
    calls.push(method);
    if (calls.length === 1) return { ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: 1 } } as never;
    return { ok: true, result: { message_id: 1, date: 0, chat: { id: 55, type: "private" }, text: "" } } as never;
  });
  const u = await store.createUser({ login: "a", passwordHash: "x", tz: TZ, chatId: "55" });
  await tg.send(u, "Письмо", "neutral");
  assert.equal(calls.filter((m) => m.startsWith("send")).length, 2, "первая попытка — 429, вторая прошла");
  await store.close();
});

// --- Н-11: запуск без Telegram ---

test("Н-11: keepTrying — Telegram недоступен: ошибка в журнал и ещё раз с растущей паузой; остановка — бросить", async () => {
  const waits: number[] = [];
  let n = 0;
  const ok = await quiet(() => keepTrying("webhook", async () => { if (++n < 3) throw new Error("ETIMEDOUT"); }, { sleep: async (ms) => void waits.push(ms) }));
  assert.equal(ok, true);
  assert.equal(n, 3);
  assert.deepEqual(waits, [5000, 10000]);
  let called = false;
  assert.equal(await keepTrying("webhook", async () => void (called = true), { alive: () => false }), false);
  assert.equal(called, false);
});

// --- Н-12: долгий разбор не превращается в 500 ---

test("Н-12: /webhook — обработка дольше ожидания: Telegram получает 200, разбор доделывается", async () => {
  const token = "123:test-token";
  const bot = new Bot(token, { botInfo: { id: 123, is_bot: true, first_name: "Maid", username: "maid_test_bot", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false } as never });
  let finished = false;
  bot.on("message:text", async () => { await new Promise((r) => setTimeout(r, 300)); finished = true; });
  const handle = botWebhook(bot, token, 50);
  const server = http.createServer((req, res) => void handle(req, res)).listen(0);
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const body = JSON.stringify({ update_id: 1, message: { message_id: 1, date: 0, chat: { id: 42, type: "private" }, from: { id: 42, is_bot: false, first_name: "X" }, text: "голосовое" } });
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": webhookSecret(token) }, body });
    assert.equal(r.status, 200);
    assert.equal(finished, false, "ответ ушёл раньше конца разбора");
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(finished, true);
  } finally {
    server.close();
  }
});

// --- Н-09: занятая база ---

test("Н-09: SQLite занята другим процессом — запись ждёт, а не падает «database is locked»", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maid-busy-"));
  const file = path.join(dir, "db.sqlite");
  const store = await Store.open(file);
  const worker = new Worker(`
    const { DatabaseSync } = require("node:sqlite");
    const { parentPort, workerData } = require("node:worker_threads");
    const db = new DatabaseSync(workerData);
    db.exec("BEGIN IMMEDIATE; INSERT INTO kv (key, value) VALUES ('hold', '1');");
    parentPort.postMessage("locked");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
    db.exec("COMMIT");
    db.close();
  `, { eval: true, workerData: file });
  try {
    await new Promise((ok) => worker.once("message", ok));
    const t = Date.now();
    await store.kvSet("mine", "1");
    assert.ok(Date.now() - t >= 200, "подождала, пока база освободится");
    assert.equal(await store.kvGet("mine"), "1");
  } finally {
    await new Promise((ok) => worker.once("exit", ok));
    await store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// --- Н-10: оплата и доступ вместе ---

test("Н-10: сбой посреди оплаты — ни записи оплаты, ни доступа; повтор того же платежа открывает доступ, а не считается дублем", async () => {
  const store = await Store.open(":memory:");
  const noop = async () => true as never;
  const api: StarsApi = { createInvoiceLink: async () => "https://t.me/$x", answerPreCheckoutQuery: noop, refundStarPayment: noop, editUserStarSubscription: noop, sendMessage: async () => ({}) };
  const billing = new Billing(store, api, { secret: "s", price: 150, owners: [], clock: () => new Date("2026-12-03T12:00:00Z") });
  const u = await store.createUser({ login: "a", passwordHash: "x", tz: TZ, chatId: "11", plan: "trial", accessUntil: "2026-12-04T00:00:00Z" });
  const pay = { currency: "XTR", total_amount: 150, invoice_payload: signPayload("s", u.id), telegram_payment_charge_id: "ch-1", is_first_recurring: true as const, is_recurring: true as const };
  const real = store.updateUser.bind(store);
  store.updateUser = async () => { throw new Error("сбой базы"); };
  await assert.rejects(billing.paid({ id: 11 }, pay));
  store.updateUser = real;
  assert.equal(await store.payment("ch-1"), undefined, "оплата откатилась вместе с доступом");
  const r = await billing.paid({ id: 11 }, pay);
  assert.equal(r?.duplicate, false);
  assert.equal((await store.user(u.id))!.plan, "paid");
  await store.close();
});

// --- Н-07 и Н-37: «разобрано» вместе с записью ---

async function pipe(answers: unknown[]) {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("1", "А", TZ);
  const llm: LlmCall = async () => {
    const a = answers.shift();
    if (a instanceof Error) throw a;
    return JSON.stringify(a ?? {});
  };
  return { store, u, p: new Pipeline(store, llm) };
}
const AT = zonedToUtc("2026-12-03", "14:30", TZ);

test("Н-07: сервер упал после записи, но до ответа — повтор того же сообщения не записывает второй раз", async () => {
  const { store, u, p } = await pipe([{ tasks: [{ title: "Купить хлеб" }], summary: "s" }, { tasks: [{ title: "Купить хлеб" }], summary: "s" }]);
  const real = store.setMessage.bind(store);
  let done = 0;
  store.setMessage = async (id, patch) => {
    if (patch.state === "done" && ++done === 2) throw new Error("упал до ответа");
    return real(id, patch);
  };
  await assert.rejects(p.handle({ user: u, source: "telegram", sourceId: "7", text: "купить хлеб", at: AT }));
  store.setMessage = real;
  const again = await p.handle({ user: u, source: "telegram", sourceId: "7", text: "купить хлеб", at: AT });
  assert.equal(again.duplicate, true);
  assert.match(again.text, /задач: 1/, "короткий ответ с записанным");
  assert.equal((await store.allTasks(u.id)).length, 1);
});

test("Н-37: «Это просто заметка» — заметка не записалась, сообщение не помечено записанным", async () => {
  const { store, u, p } = await pipe([new Error("модель молчит")]);
  const r = await quiet(() => p.handle({ user: u, source: "telegram", sourceId: "8", text: "мысль на потом", at: AT }));
  assert.equal((await store.message(r.messageId))!.state, "failed");
  const real = store.addDiary.bind(store);
  store.addDiary = async () => { throw new Error("сбой базы"); };
  await assert.rejects(p.asNote(u, r.messageId, AT));
  store.addDiary = real;
  assert.equal((await store.message(r.messageId))!.state, "failed", "фон ещё повторит разбор");
  assert.equal(await p.asNote(u, r.messageId, AT), "Записала целиком в заметки.");
  assert.equal((await store.message(r.messageId))!.state, "done");
});

// --- Н-27: «Удалить навсегда» стирает ---

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: Н-27 — «Удалить навсегда» стирает текст, подпись в журнале и не попадает в копию; отмена не возвращает`, async () => {
    const store = await open();
    const u = await store.ensureUser("1", "А", TZ);
    const p = new Pipeline(store, async () => "{}");
    const since = new Date(Date.now() - TRASH_DAYS * DAY).toISOString();
    const t = await store.addTask({ user_id: u.id, title: "Секретная задача", priority: "normal", category: "лично", due_date: null, notes: "пометка", message_id: null });
    const undo = await p.manual(u, "✕ Секретная задача", async (log) => {
      await log("tasks", t, { status: "open" });
      await store.updateTask(t, { status: "deleted" });
    });
    const e = await store.addEvent({ user_id: u.id, title: "Тайная встреча", date_iso: "2026-12-10", time: null, end_time: null, details: "адрес", domain: "life", message_id: null });
    await store.updateEvent(e, { status: "deleted" });
    const n = await store.addNote({ user_id: u.id, shelf: "other", title: "Тайная заметка", note: "текст", message_id: null });
    await store.updateNote(n, { status: "deleted" });
    const d = await store.addDate({ user_id: u.id, title: "Тайная дата", date_iso: "2026-05-01", type: "other", person: "Имя", notes: "", yearly: 1, message_id: null });
    await store.updateDate(d, { status: "deleted" });
    const keep = await store.addTask({ user_id: u.id, title: "В корзине", priority: "normal", category: "", due_date: null, notes: "", message_id: null });
    await store.updateTask(keep, { status: "deleted" });

    // Удалённое (ещё в корзине) — в копию не идёт.
    assert.ok(!JSON.stringify(await exportJson(store, u.id)).includes("В корзине"));

    // Выбрана только задача (остальные списки пустые, как шлёт сайт) — на Postgres тоже работает.
    assert.deepEqual(await store.purgeTrash(u.id, since, { tasks: [t], events: [], notes: [], dates: [] }), { tasks: 1, events: 0, notes: 0, dates: 0, habits: 0, habit_groups: 0 });
    assert.deepEqual(await store.purgeTrash(u.id, since, { tasks: [], events: [e], notes: [n], dates: [d] }), { tasks: 0, events: 1, notes: 1, dates: 1, habits: 0, habit_groups: 0 });
    const copy = JSON.stringify(await exportJson(store, u.id));
    for (const secret of ["Секретная", "пометка", "Тайная", "адрес", "Имя"]) assert.ok(!copy.includes(secret), secret);
    const task = (await store.allTasks(u.id)).find((x) => x.id === t)!;
    assert.deepEqual([task.status, task.title, task.notes], ["purged", "", ""]);
    const ev = (await store.event(e))!;
    assert.deepEqual([ev.status, ev.title, ev.details], ["purged", "", ""]);
    const nn = (await store.note(n))!;
    assert.deepEqual([nn.status, nn.title, nn.note], ["purged", "", ""]);
    const dd = (await store.date(d))!;
    assert.deepEqual([dd.status, dd.title, dd.person, dd.notes], ["purged", "", "", ""]);
    assert.equal((await store.message(undo))!.text, WIPED_LABEL, "подпись правки в журнале стёрта");
    assert.equal((await store.trashTasks(u.id, since)).map((x) => x.id).join(), String(keep), "в корзине осталось невыбранное");

    assert.equal(await p.undo(u, undo), "Нечего отменять.", "не говорит, что вернула");
    assert.equal((await store.allTasks(u.id)).find((x) => x.id === t)!.status, "purged", "отмена не вернула пустую строку");
    await store.close();
  });

  test(`${kind}: Н-27 — ночная уборка стирает пролежавшее в корзине дольше срока и удалённые записи дневника`, async () => {
    const store = await open();
    const u = await store.ensureUser("1", "А", TZ);
    // Отменённое начало повторяющейся серии ещё раскладывает её — ночная уборка его не трогает.
    const head = await store.addEvent({ user_id: u.id, title: "Спортзал", date_iso: "2026-11-02", time: "19:00", end_time: null, details: "", domain: "", message_id: null });
    await store.updateEvent(head, { repeat: JSON.stringify({ kind: "week", every: 1, days: [1] }), status: "cancelled" });
    const old = await store.addTask({ user_id: u.id, title: "Давняя", priority: "normal", category: "", due_date: null, notes: "", message_id: null });
    await store.updateTask(old, { status: "deleted" }, new Date(Date.now() - 20 * DAY));
    const fresh = await store.addTask({ user_id: u.id, title: "Свежая", priority: "normal", category: "", due_date: null, notes: "", message_id: null });
    await store.updateTask(fresh, { status: "deleted" });
    const live = await store.addDiary(u.id, "2026-12-01", "notes", "живая запись", null);
    const gone = await store.addDiary(u.id, "2026-12-01", "notes", "личное", null);
    await store.setDiaryDeleted(gone, true);

    const before = new Date(Date.now() - TRASH_DAYS * DAY).toISOString();
    assert.equal((await store.wipeOldTrash(before)).tasks, 1);
    const titles = (await store.allTasks(u.id)).map((x) => [x.title, x.status]);
    assert.deepEqual(titles, [["", "purged"], ["Свежая", "deleted"]]);
    assert.equal((await store.diaryRow(gone))!.text, "личное", "удалена только что — ещё можно отменить");

    const r = await store.wipeOldTrash(new Date(Date.now() + DAY).toISOString());
    assert.equal(r.diary, 1);
    assert.equal((await store.diaryRow(gone))!.text, "");
    assert.equal((await store.diaryRow(live))!.text, "живая запись");
    assert.equal((await store.event(head))!.title, "Спортзал");
    await store.close();
  });
}

// --- Повторная проверка 04.12.2026 ---

test("Н-02: после простоя одно напоминание опоздало, другое — нет: приходит только «⏰ Пора», без «Не успела»", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("1", "А", TZ);
  const id = await store.addEvent({ user_id: u.id, title: "Врач", date_iso: "2026-12-04", time: "10:00", end_time: null, details: "", domain: "", message_id: null });
  await planEventReminders(store, u, (await store.event(id))!, zonedToUtc("2026-12-04", "07:00", TZ)); // за час и в момент
  const sent: string[] = [];
  const sch = new Scheduler(store, null, async (_u, text) => void sent.push(text));
  await sch.tick(zonedToUtc("2026-12-04", "10:05", TZ)); // «за час» (09:00) опоздало на 65 мин, «Пора» (10:00) — на 5
  assert.deepEqual(sent.filter((t) => t.startsWith("⏰")), ["⏰ Пора: 10:00 — Врач"], "утреннее письмо не в счёт");
});

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: Н-29 — два такта разом: письмо «Не успела» одно`, async () => {
    const store = await open();
    const u = await store.ensureUser("1", "А", TZ);
    const id = await store.addEvent({ user_id: u.id, title: "Врач", date_iso: "2026-12-04", time: "12:00", end_time: null, details: "", domain: "", message_id: null });
    await planEventReminders(store, u, (await store.event(id))!, zonedToUtc("2026-12-04", "07:00", TZ));
    const sent: string[] = [];
    const send = async (_u: unknown, text: string) => void sent.push(text);
    const at = zonedToUtc("2026-12-04", "14:00", TZ);
    await Promise.all([new Scheduler(store, null, send).tick(at), new Scheduler(store, null, send).tick(at)]);
    assert.equal(sent.filter((t) => t.startsWith("⏰ Не успела")).length, 1);
    assert.equal((await store.pendingReminders("event", id)).length, 0);
    await store.close();
  });

  test(`${kind}: Н-27 — стёрли задачу, бывшую планом, — стёрт и план-«тень»; старые purged с текстом дочищаются ночью`, async () => {
    const store = await open();
    const u = await store.ensureUser("1", "А", TZ);
    const p = new Pipeline(store, async () => "{}");
    const e = await store.addEvent({ user_id: u.id, title: "Тайный план", date_iso: "2026-12-10", time: null, end_time: null, details: "детали", domain: "life", message_id: null });
    let t = 0;
    await p.manual(u, "↪ Тайный план", async (log) => {
      t = await store.addTask({ user_id: u.id, title: "Тайный план", priority: "normal", category: "", due_date: null, notes: "детали", message_id: null });
      await log("tasks", t, { status: "deleted" });
      await log("events", e, { status: "active" });
      await store.updateEvent(e, { status: "tasked" });
    });
    await store.updateTask(t, { status: "deleted" });
    await store.purgeTrash(u.id, new Date(Date.now() - TRASH_DAYS * DAY).toISOString(), { tasks: [t], events: [], notes: [], dates: [] });
    const ev = (await store.event(e))!;
    assert.deepEqual([ev.status, ev.title, ev.details], ["purged", "", ""]);
    assert.ok(!JSON.stringify(await exportJson(store, u.id)).includes("Тайный"));

    // «Удалено навсегда» до этого выпуска: статус purged, а текст на месте.
    const legacy = await store.addTask({ user_id: u.id, title: "Старое", priority: "normal", category: "", due_date: null, notes: "", message_id: null });
    await store.updateTask(legacy, { status: "purged" as never });
    await store.wipeOldTrash(new Date(Date.now() - TRASH_DAYS * DAY).toISOString());
    assert.equal((await store.allTasks(u.id)).find((x) => x.id === legacy)!.title, "");
    await store.close();
  });

  test(`${kind}: Н-27 — «Отменить» на стёртом не залипает: действие уходит из журнала`, async () => {
    const store = await open();
    const u = await store.ensureUser("1", "А", TZ);
    const p = new Pipeline(store, async () => "{}");
    const t = await store.addTask({ user_id: u.id, title: "Задача", priority: "normal", category: "", due_date: null, notes: "", message_id: null });
    const msg = await p.manual(u, "✕ Задача", async (log) => {
      await log("tasks", t, { status: "open" });
      await store.updateTask(t, { status: "deleted" });
    });
    // Стёрта в обход wipe (как до этого выпуска): строка purged, действие в журнале осталось.
    await store.updateTask(t, { status: "purged" as never });
    assert.equal((await store.lastDoneMessage(u.id))?.id, msg);
    assert.equal(await p.undo(u), "Нечего отменять.");
    assert.equal(await store.lastDoneMessage(u.id), undefined, "второй раз то же сообщение не выбирается");
    await store.close();
  });
}

test("Н-12: ранняя ошибка разбора — 500 (Telegram пришлёт снова), поздняя — 200 и только в журнал; drain ждёт идущие разборы", async () => {
  const token = "123:test-token";
  const bot = new Bot(token, { botInfo: { id: 123, is_bot: true, first_name: "Maid", username: "maid_test_bot", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false } as never });
  bot.on("message:text", async (ctx) => {
    if (ctx.message.text === "сразу") throw new Error("сбой сразу");
    await new Promise((r) => setTimeout(r, 300));
    throw new Error("сбой потом");
  });
  const updates = trackUpdates(bot, { waitMs: 100 });
  const handle = botWebhook(bot, token, 100);
  const server = http.createServer((req, res) => void handle(req, res).catch(() => { res.statusCode = 500; res.end(); })).listen(0);
  const unhandled: unknown[] = [];
  const onUnhandled = (e: unknown) => void unhandled.push(e);
  process.on("unhandledRejection", onUnhandled);
  const logged: unknown[] = [];
  const err = console.error;
  console.error = (...x: unknown[]) => void logged.push(x);
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const post = (text: string, id: number) => fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": webhookSecret(token) },
      body: JSON.stringify({ update_id: id, message: { message_id: id, date: 0, chat: { id: 42, type: "private" }, from: { id: 42, is_bot: false, first_name: "X" }, text } }) });
    assert.equal((await post("сразу", 1)).status, 500);
    assert.equal((await post("потом", 2)).status, 200);
    assert.equal(updates.size, 1, "разбор ещё идёт");
    await updates.drain(2000);
    assert.equal(updates.size, 0);
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(unhandled, []);
    assert.ok(logged.some((x) => String((x as unknown[])[0]).includes("после ответа Telegram")));
  } finally {
    console.error = err;
    process.off("unhandledRejection", onUnhandled);
    server.close();
  }
});

test("Н-11: keepTrying — неверный токен (401) или бот занят другим сервером (409): одна попытка, без повторов", async () => {
  const fatal = (e: unknown) => e instanceof GrammyError && (e.error_code === 401 || e.error_code === 409);
  let n = 0;
  const ok = await quiet(() => keepTrying("long polling", async () => { n++; throw grammy(409); }, { fatal, sleep: async () => undefined }));
  assert.equal(ok, false);
  assert.equal(n, 1);
});

test("Н-06: сбой после копии (в напоминаниях) — копия откатывается вместе с ним, повтор не двоит", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("1", "А", TZ);
  const today = "2026-11-09";
  const id = await store.addEvent({ user_id: u.id, title: "Спортзал", date_iso: today, time: "19:00", end_time: null, details: "", domain: "", message_id: null });
  await store.updateEvent(id, { repeat: JSON.stringify({ kind: "week", every: 1, days: [1] }) });
  const real = store.addReminder.bind(store);
  let calls = 0;
  store.addReminder = async (...a: Parameters<Store["addReminder"]>) => {
    if (++calls === 3) throw new Error("сбой базы");
    return real(...a);
  };
  const now = new Date("2026-11-09T08:00:00Z");
  await assert.rejects(extendSeries(store, u, (await store.event(id))!, today, now));
  store.addReminder = real;
  await extendSeries(store, u, (await store.event(id))!, today, now);
  const dates = (await store.allEvents(u.id)).filter((e) => e.series === id).map((e) => e.date_iso);
  assert.equal(dates.length, new Set(dates).size);
  assert.equal(dates.length, 8);
});

test("Н-07: сбой на самой пометке «разобрано» — откатываются и записи; повтор записывает один раз", async () => {
  const { store, u, p } = await pipe([{ tasks: [{ title: "Купить хлеб" }], summary: "s" }, { tasks: [{ title: "Купить хлеб" }], summary: "s" }]);
  const real = store.setMessage.bind(store);
  let done = 0;
  store.setMessage = async (id, patch) => {
    if (patch.state === "done" && ++done === 1) throw new Error("сбой в транзакции");
    return real(id, patch);
  };
  await assert.rejects(p.handle({ user: u, source: "telegram", sourceId: "9", text: "купить хлеб", at: AT }));
  store.setMessage = real;
  assert.equal((await store.allTasks(u.id)).length, 0, "запись откатилась вместе с пометкой");
  const r = await p.handle({ user: u, source: "telegram", sourceId: "9", text: "купить хлеб", at: AT });
  assert.equal(r.duplicate ?? false, false);
  assert.equal((await store.allTasks(u.id)).length, 1);
});

test("Н-01: остановка не дождалась такта — abandon снимает отметку письма, что ещё собирается", async () => {
  const store = await Store.open(":memory:");
  await store.ensureUser("1", "А", TZ);
  let release!: () => void;
  const hold = new Promise<void>((r) => (release = r));
  let entered!: () => void;
  const inside = new Promise<void>((r) => (entered = r));
  const real = store.eventsBetween.bind(store);
  store.eventsBetween = async (...a: Parameters<Store["eventsBetween"]>) => { entered(); await hold; return real(...a); };
  const sch = new Scheduler(store, null, async () => undefined);
  const tick = sch.tick(zonedToUtc("2026-12-04", "09:00", TZ));
  await inside;
  const key = (await store.kvGet("morning:1:2026-12-04")) !== undefined;
  assert.ok(key, "отметка стоит, письмо собирается");
  await sch.abandon();
  assert.equal(await store.kvGet("morning:1:2026-12-04"), undefined);
  release();
  await tick;
});
