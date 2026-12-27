import { PGlite } from "@electric-sql/pglite";
import { DROP_AFTER_61, DROP_AFTER_63 } from "./schema-rollback.ts";
import ExcelJS from "exceljs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi, searchDiary, todayJson } from "../src/api.ts";
import { hashPassword, issueToken, tokenHash } from "../src/auth.ts";
import { SCHEMA_VERSION, Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { habitsOfDay } from "../src/habits.ts";
import { importWorkbook, parseGames, parsePc } from "../src/import.ts";
import type { LlmCall } from "../src/llm.ts";
import { Pipeline, UNDO_STALE } from "../src/pipeline.ts";
import { featureOfApi } from "../src/feature-list.ts";
import { extendSeries } from "../src/repeat.ts";
import { Scheduler, type Button } from "../src/scheduler.ts";
import { syncOf } from "../src/sync.ts";
import { addDays, dayKey, zonedToUtc } from "../src/time.ts";

// Разделы этапа «Данные» — на SQLite и на Postgres (PGlite в памяти, тот же SQL, что на Render).

const TZ = "Europe/Moscow";
const AT = zonedToUtc("2026-11-08", "14:30", TZ);
/** Столбцы шага 24 — убрать, когда база возвращается к более раннему шагу (иначе шаг 24 добавит их второй раз). */
const STEP24_DROP = " ALTER TABLE sessions DROP COLUMN client; ALTER TABLE sessions DROP COLUMN version; ALTER TABLE messages DROP COLUMN llm_calls; ALTER TABLE messages DROP COLUMN route;" +
  // и столбцы шагов 27 (платный доступ, access.ts) и 31 (вид бесплатного срока) — они идут после.
  " ALTER TABLE users DROP COLUMN plan; ALTER TABLE users DROP COLUMN access_until; ALTER TABLE users DROP COLUMN tg_user_id; ALTER TABLE users DROP COLUMN sub_charge_id; ALTER TABLE users DROP COLUMN sub_canceled; ALTER TABLE users DROP COLUMN trial_len_days; ALTER TABLE users DROP COLUMN frozen_at; ALTER TABLE admin_log DROP COLUMN reason;";

const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

async function setup(open: () => Promise<Store>, answers: unknown[] = []) {
  const store = await open();
  const u = await store.ensureUser("100", "Тест", TZ);
  const llm: LlmCall = async () => JSON.stringify(answers.shift() ?? {});
  return { store, u, pipe: new Pipeline(store, llm) };
}
const msg = (text: string, id: string) => ({ source: "telegram", sourceId: id, text, at: AT });

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: статус обновления ПК — только для своего входа, без текстов и следов в присутствии`, async () => {
    const { store, u, pipe } = await setup(open);
    const token = await issueToken(store, u.id, "desktop", { client: "desktop", version: "0.1.162" });
    const web = await issueToken(store, u.id, "web");
    const old = await issueToken(store, u.id, "Программа на ПК");
    const testUser = await store.createUser({ login: "demo", passwordHash: "", isTest: true, tz: TZ });
    await issueToken(store, testUser.id, "desktop");
    const server = createApi({ store, pipeline: pipe }).listen(0);
    const send = async (body: unknown, key = token, client = "desktop", version = "0.1.162") => {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/desktop/update-status`, {
        method: "POST", headers: { authorization: `Bearer ${key}`, "x-maid-client": client, "x-maid-version": version },
        body: JSON.stringify(body),
      });
      await res.json();
      return res.status;
    };
    const report = { status: "downloading", next: "0.1.163", percent: 42, auto: true };
    try {
      const seen = new Date(Date.now() - 3 * 60_000).toISOString();
      await store.driver.run("UPDATE sessions SET last_seen = ? WHERE token_hash = ?", [seen, tokenHash(token)]);
      const sync = syncOf(u.id);
      assert.equal(await send(report, "bad"), 401);
      assert.equal(await send(report, web), 403);
      assert.equal(await send(report, token, "web"), 400);
      assert.equal(await send(report, token, "desktop", "bad"), 400);
      for (const patch of [{ status: "bogus" }, { auto: 1 }, { next: undefined }, { next: "bad" }, { percent: 101 }, { percent: -1 },
        { percent: 1.5 }, { status: "error", error: "C:/users/secret" }, { user_id: 2 }, { message: "текст" }]) {
        assert.equal(await send({ ...report, ...patch }), 400);
      }
      assert.equal(await send("x".repeat(2000)), 413);
      assert.equal(await send(report, token, "widget"), 200);
      const rows = await store.desktopUpdates("2000");
      assert.equal(rows.length, 2, "два входа с ПК, без сайта и тестового аккаунта");
      const pc = rows.find((r) => r.status === "downloading")!;
      assert.ok(Date.parse(pc.reported_at!) > Date.parse(seen));
      assert.deepEqual(pc, { user_id: u.id, version: "0.1.162", last_seen: seen, reported_at: pc.reported_at, ...report, error: null });
      assert.equal(rows.find((r) => !r.version)!.auto, null, "старая версия не сообщала о режиме обновления");
      assert.equal(await send({ status: "error", auto: false, error: "network" }), 200);
      const again = (await store.desktopUpdates("2000")).find((r) => r.status === "error")!;
      assert.deepEqual([again.auto, again.error, again.next, again.percent], [false, "network", null, null]);
      assert.equal(syncOf(u.id), sync, "статус не обновляет данные дня");
      await store.touchSession(tokenHash(token), "desktop", "0.1.163");
      assert.ok((await store.desktopUpdates("2000")).every((r) => r.status === null), "ошибка предыдущей версии погашена");
      assert.equal(await send({ status: "latest", auto: true }, token, "desktop", "0.1.163"), 200);
      await store.dropSession(tokenHash(token));
      assert.deepEqual(await store.driver.all("SELECT status FROM desktop_updates"), [], "отчёт ушёл вместе со входом");
      assert.equal(await send(report), 401);
      assert.equal(await send(report, old), 200, "старый вход с ПК тоже обновляется");
      assert.equal((await store.desktopUpdates("9999")).length, 0);
    } finally { server.close(); await store.close(); }
  });

  test(`${kind}: /api/trash/restore — общий возврат и отмена со старыми сроками, защита от устаревшего списка`, async () => {
    const { store, u, pipe } = await setup(open);
    const token = await issueToken(store, u.id, "web");
    const server = createApi({ store, pipeline: pipe }).listen(0);
    const call = async (path: string, body?: unknown, expected = 200) => {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/${path}`, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      const json = await res.json() as Record<string, any>;
      assert.equal(res.status, expected, JSON.stringify(json));
      return json;
    };
    try {
      const task = await call("tasks", { title: "Билеты" });
      const event = await call("events", { title: "Созвон", date: "2099-12-10", time: "15:00", remind: "30" });
      const date = await call("dates", { title: "День", type: "birthday", day: 1, month: 4, year: null, yearly: true });
      const note = await call("notes", { title: "Книга" });
      const habit = await store.addHabit({ user_id: u.id, title: "Бег", days: "1234567", times: "[]", start_date: "2025-01-01", end_date: null, message_id: null });
      const group = await call("habit-groups", { title: "Утро", habits: [habit] });
      await store.markHabit(habit, "2025-01-03", "done", null);
      await call(`habit-groups/${group.id}`, { status: "deleted" });
      await call(`habits/${habit}`, { status: "stopped" });
      await call(`events/${event.id}`, { status: "cancelled" });
      await call(`dates/${date.id}`, { status: "deleted" });
      await call(`notes/${note.id}`, { status: "deleted" });
      const at = new Date(Date.now() - 12 * 86_400_000);
      await store.updateTask(task.id, { status: "cancelled" }, at);
      const list = async () => {
        const bin = await call("trash");
        return Object.entries({ task: "tasks", event: "events", date: "dates", note: "notes", habit: "habits", habitGroup: "habit_groups" })
          .flatMap(([kind, field]) => bin[field].map((x: Record<string, any>) => ({ kind, id: x.id, at: x.closed_at ?? x.deleted_at ?? x.updated_at })));
      };
      const items = await list();
      assert.equal(items.length, 6);
      await call("trash/restore", { items: [] }, 400);
      await call("trash/restore", { items: [items[0], items[0]] }, 400);
      const restored = await call("trash/restore", { items });
      assert.equal(restored.restored.length, 6);
      assert.deepEqual(await list(), []);
      assert.equal((await store.habit(habit))?.group_id, group.id);
      assert.equal((await store.dayMark(habit, "2025-01-03"))?.status, "done");
      assert.equal((await store.pendingReminders("event", event.id)).length, 1);
      const twice = await call("trash/restore", { items });
      assert.deepEqual([twice.undo, twice.stale], [null, 6]);
      await call("undo", { messageId: restored.undo });
      assert.deepEqual(await list(), items, "исходные сроки, все шесть видов записей");
      assert.equal((await store.task(task.id))?.status, "cancelled");
      assert.equal((await store.pendingReminders("event", event.id)).length, 0);

      const other = await store.ensureUser("333", "Другой", TZ);
      const foreign = await store.addTask({ user_id: other.id, title: "Не моя", priority: "normal", category: "", due_date: null, notes: "", message_id: null });
      await store.updateTask(foreign, { status: "deleted" }, at);
      await store.updateTask(task.id, { status: "deleted" }); // тот же id, другой момент
      await call("trash/purge", { dates: [date.id] });
      const partial = await call("trash/restore", { items: [...items, { kind: "task", id: foreign, at: at.toISOString() }] });
      assert.deepEqual([partial.restored.length, partial.stale], [4, 3]);
      assert.equal((await store.task(foreign))?.status, "deleted");
      assert.equal((await store.task(task.id))?.status, "deleted");
      await call(`notes/${note.id}`, { title: "Уже другая" });
      await store.updateEvent(event.id, { status: "done" });
      await call("undo", { messageId: partial.undo });
      assert.equal((await store.note(note.id))?.status, "open");
      assert.equal((await store.event(event.id))?.status, "done");
      assert.equal((await store.habit(habit))?.status, "stopped");
      const again = await call("trash/restore", { items: items.filter(x => x.kind === "habit") });
      await call(`habits/${habit}/mark`, { day: "2025-01-04" });
      await call("undo", { messageId: again.undo });
      assert.equal((await store.habit(habit))?.status, "active", "свежая отметка в другой копии защищает от старой отмены");
      assert.equal((await store.dayMark(habit, "2025-01-04"))?.status, "done");
    } finally {
      await new Promise<void>(ok => server.close(() => ok()));
      await store.close();
    }
  });

  test(`${kind}: /api/today plan_progress — планы той же даты, даже если давно отмечены`, async () => {
    const { store, u } = await setup(open);
    try {
      const day = "2026-11-09";
      const now = zonedToUtc(day, "00:05", TZ);
      const addPlan = (title: string, date_iso: string, status = "active") => store.addEvent({
        user_id: u.id, title, date_iso, time: null, end_time: null, details: "", domain: "", message_id: null, status,
      });
      const active = await addPlan("Сегодня без времени", day);
      const completed = await addPlan("Сделан заранее", day, "done");
      await store.raw("UPDATE events SET updated_at = ? WHERE id = ?", "2026-11-08T10:00:00.000Z", completed);
      await addPlan("Отменён", day, "cancelled");
      await addPlan("Удалён", day, "deleted");
      await addPlan("Вчера", "2026-11-08", "done");
      await addPlan("Завтра", "2026-11-10", "done");
      const night = await store.addEvent({ user_id: u.id, title: "Ночной поезд", date_iso: "2026-11-08",
        time: "22:30", end_time: "01:00", details: "", domain: "", message_id: null, status: "active" });

      const before = await todayJson(store, u, now);
      assert.equal(before.day, day);
      assert.equal(before.tz, u.tz);
      assert.deepEqual(before.overnight.map((e) => e.id), [night]);
      assert.deepEqual(before.events.map((e) => e.id), [active]);
      assert.deepEqual(before.plan_progress, { done: 1, total: 2 });
      assert.ok(!before.done_fresh.some((e) => e.id === completed));

      await store.updateEvent(active, { status: "done" });
      await store.updateEvent(night, { status: "cancelled" });
      const after = await todayJson(store, u, now);
      assert.deepEqual(after.events, []);
      assert.deepEqual(after.overnight, []);
      assert.deepEqual(after.plan_progress, { done: 2, total: 2 });
      await store.updateEvent(completed, { status: "active", date_iso: "2026-11-10" });
      assert.deepEqual((await todayJson(store, u, now)).plan_progress, { done: 1, total: 1 });
    } finally {
      await store.close();
    }
  });

  test(`${kind}: привычка — утреннее напоминание с кнопками один раз, отметка кнопкой и её отмена`, async () => {
    const { store, u, pipe } = await setup(open, [
      { habits: [{ title: "Зарядка", days: "1234567", times: ["08:00"], duration_days: 30 }], summary: "s" },
      { habit_marks: [{ habit_id: 1, status: "done", day_iso: null }], summary: "s" },
    ]);
    await pipe.handle({ user: u, ...msg("каждый день в 8 зарядка, месяц", "1") });
    const [h] = await store.activeHabits(u.id);
    assert.equal(h.title, "Зарядка");
    assert.equal(h.end_date, "2026-12-07");

    const sent: { text: string; buttons?: Button[] }[] = [];
    const sch = new Scheduler(store, null, async (_u, text, _e, buttons) => void sent.push({ text, buttons }));
    await sch.tick(zonedToUtc("2026-11-09", "08:05", TZ));
    await sch.tick(zonedToUtc("2026-11-09", "08:06", TZ));
    const pings = sent.filter((s) => s.text.includes("Зарядка — сегодня сделали?"));
    assert.equal(pings.length, 1);
    assert.deepEqual(pings[0].buttons?.map((b) => b.data), [`habit:${h.id}:2026-11-09:done`, `habit:${h.id}:2026-11-09:later`, `habit:${h.id}:2026-11-09:skipped`]);

    const answer = await pipe.markHabit(u, h.id, "2026-11-09", "done", "telegram");
    assert.match(answer, /Зарядка/);
    assert.equal((await habitsOfDay(store, u, "2026-11-09"))[0].status, "done");
    await pipe.undo(u);
    assert.equal((await habitsOfDay(store, u, "2026-11-09"))[0].status, null);

    // Отметка текстом «сделал зарядку» — сегодня (08.11), серия 1.
    await pipe.handle({ user: u, ...msg("сделал зарядку", "2") });
    const today = (await habitsOfDay(store, u, "2026-11-08"))[0];
    assert.equal(today.status, "done");
    assert.equal(today.streak, 1);

    // Курс на месяц: дни срока, прошедший без отметки — крестик, «нет» — крестик, сегодня и дальше — ждут.
    const c = (await habitsOfDay(store, u, "2026-11-11"))[0].course!;
    assert.equal(c.length, 30);
    assert.deepEqual(c.slice(0, 5).map((x) => x.s), ["done", "miss", "miss", "today", "wait"]);
    await pipe.markHabit(u, h.id, "2026-11-11", "skipped", "telegram");
    assert.equal((await habitsOfDay(store, u, "2026-11-11"))[0].course![3].s, "miss");

    // Пропуск вчера можно спасти задним числом: «вчера» видно, отметка вчерашнего дня не рвёт серию.
    assert.equal((await habitsOfDay(store, u, "2026-11-08"))[0].yesterday, null);
    assert.equal((await habitsOfDay(store, u, "2026-11-09"))[0].yesterday, "done");
    await pipe.markHabit(u, h.id, "2026-11-12", "done", "telegram");
    const before = (await habitsOfDay(store, u, "2026-11-13"))[0];
    assert.equal(before.yesterday, "done");
    assert.equal((await habitsOfDay(store, u, "2026-11-14"))[0].yesterday, "none");
    assert.equal((await habitsOfDay(store, u, "2026-11-14"))[0].streak, 0);
    await pipe.markHabit(u, h.id, "2026-11-13", "done", "web");
    const after = (await habitsOfDay(store, u, "2026-11-14"))[0];
    assert.equal(after.yesterday, "done");
    assert.equal(after.streak, 2);
    await store.close();
  });

  test(`${kind}: привычку без времени горничная спрашивает в 12:00 и ещё раз в 23:00, отмеченную — нет`, async () => {
    const { store, u, pipe } = await setup(open, [
      { habits: [{ title: "Аевит", days: "1234567", times: [], duration_days: 30 }], summary: "s" },
    ]);
    await pipe.handle({ user: u, ...msg("пить аевит каждый день месяц", "1") });
    const [h] = await store.activeHabits(u.id);
    const sent: { text: string; buttons?: Button[] }[] = [];
    const sch = new Scheduler(store, null, async (_u, text, _e, buttons) => void sent.push({ text, buttons }));
    const asks = () => sent.filter((s) => s.text.includes("Аевит — сегодня сделали?"));
    await sch.tick(zonedToUtc("2026-11-09", "11:59", TZ));
    assert.equal(asks().length, 0);
    await sch.tick(zonedToUtc("2026-11-09", "12:00", TZ));
    await sch.tick(zonedToUtc("2026-11-09", "12:30", TZ));
    assert.equal(asks().length, 1);
    assert.deepEqual(asks()[0].buttons?.map((b) => b.text), ["✅ Да", "⏰ Позже", "✖ Нет"]);
    await sch.tick(zonedToUtc("2026-11-09", "22:59", TZ));
    assert.equal(asks().length, 1);
    await sch.tick(zonedToUtc("2026-11-09", "23:00", TZ));
    await sch.tick(zonedToUtc("2026-11-09", "23:30", TZ));
    assert.equal(asks().length, 2);
    // Отмеченную днём — вечером уже не спрашивает.
    await sch.tick(zonedToUtc("2026-11-10", "12:05", TZ));
    await pipe.markHabit(u, h.id, "2026-11-10", "done", "telegram");
    await sch.tick(zonedToUtc("2026-11-10", "23:05", TZ));
    assert.equal(asks().length, 3);
    // Своё время в настройках.
    await store.updateUser(u.id, { habit_first: "15:00", habit_last: "21:00" });
    const u2 = (await store.user(u.id))!;
    await sch.tick(zonedToUtc("2026-11-11", "12:05", TZ));
    assert.equal(asks().length, 3);
    await sch.tick(zonedToUtc("2026-11-11", "15:05", TZ));
    await sch.tick(zonedToUtc("2026-11-11", "21:05", TZ));
    assert.equal(asks().length, 5);
    assert.match(await pipe.habitLater(u2, h.id, "2026-11-11", zonedToUtc("2026-11-11", "15:06", TZ)), /спрошу ещё раз в 21:00/);
    await store.close();
  });

  test(`${kind}: деньги и новый показатель из текста, отмена убирает их`, async () => {
    const { store, u, pipe } = await setup(open, [{
      money: [
        { kind: "expense", amount: 450, currency: "RUB", category: "кафе", note: "кофе" },
        { kind: "income", amount: 300, currency: "USD", category: "заказ", note: "иллюстрация" },
      ],
      metrics: [{ key: "coffee_cups", label: "Кофе", value: 3, unit: "чашки" }, { key: "weight", value: 85.3 }],
      summary: "s",
    }]);
    const r = await pipe.handle({ user: u, ...msg("кофе 450 р, 3 чашки за день, вес 85.3, пришло 300$ за иллюстрацию", "1") });
    const money = await store.moneyRange(u.id, "2026-11-08", "2026-11-08");
    assert.deepEqual(money.map((m) => [m.kind, m.amount, m.currency]), [["expense", 450, "RUB"], ["income", 300, "USD"]]);
    const keys = (await store.metricKeys(u.id)).map((k) => k.key).sort();
    assert.deepEqual(keys, ["coffee_cups", "weight"]);
    const w = await store.metricsRange(u.id, "2026-11-08", "2026-11-08", "weight");
    assert.equal(w[0].label, "Вес");
    assert.equal(w[0].unit, "кг");
    await pipe.undo(u, r.messageId);
    assert.equal((await store.moneyRange(u.id, "2026-11-08", "2026-11-08")).length, 0);
    assert.equal((await store.metricsRange(u.id, "2026-11-08", "2026-11-08")).length, 0);
    await store.close();
  });

  test(`${kind}: вход по паролю, шаги с айфона, поиск по здоровью, отметка привычки из приложения`, async () => {
    const { store, u, pipe } = await setup(open);
    await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
    await store.addDiary(u.id, "2026-11-01", "health", "Болела голова после экрана", null, "head");
    await store.addDiary(u.id, "2026-11-02", "health", "Пломба в зубе", null, "teeth");
    await store.addDiary(u.id, "2026-11-03", "notes", "голова свежая", null);
    const hid = await store.addHabit({
      user_id: u.id, title: "Витамины", days: "1234567", times: "[]", start_date: "2026-11-01", end_date: null, message_id: null,
    });

    const server = createApi({ store, pipeline: pipe }).listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const call = async (path: string, body?: unknown, token?: string) => {
      const r = await fetch(base + path, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, json: (await r.json()) as any };
    };
    try {
      assert.equal((await call("/api/today")).status, 401);
      assert.equal((await call("/api/login", { login: "owner", password: "wrong" })).status, 401);
      const { json: { token } } = await call("/api/login", { login: "Owner", password: "secret-pass-1", label: "test" });
      assert.ok(token);
      assert.equal((await call("/api/me", undefined, token)).json.login, "owner");
      assert.equal((await call("/api/me", undefined, token)).json.password_hash, undefined);

      await call("/api/steps", { steps: 4200, day: "2026-11-05" }, token);
      await call("/api/steps", { steps: 6100, day: "2026-11-05" }, token); // повтор за день заменяет
      const steps = (await call("/api/metrics?from=2026-11-05&to=2026-11-05&key=steps", undefined, token)).json.rows;
      assert.deepEqual(steps.map((s: any) => [s.value, s.source]), [[6100, "iphone"]]);

      const head = (await call("/api/diary?section=health&topic=head", undefined, token)).json;
      assert.deepEqual(head.map((d: any) => d.text), ["Болела голова после экрана"]);
      const found = await searchDiary(store, u, { text: "ГОЛОВА" });
      assert.equal(found.length, 2);
      const topics = (await call("/api/health/topics", undefined, token)).json;
      assert.deepEqual(topics.map((t: any) => t.name).sort(), ["Голова", "Зубы"]);

      const day = "2026-11-06";
      assert.equal((await call(`/api/habits/${hid}/mark`, { status: "done", day }, token)).status, 200);
      const month = (await call("/api/habits?month=2026-11", undefined, token)).json;
      assert.ok(JSON.stringify(month.habits).includes(day));
      assert.equal((await habitsOfDay(store, u, day))[0].status, "done");

      // Статистика и даты для приложения.
      await store.upsertActivity({ user_id: u.id, day_key: "2026-11-02", source: "aw", active_sec: 3600, afk_sec: 0, apps: [{ name: "chrome.exe", sec: 3600 }], games: [] });
      const act = (await call("/api/activity?from=2026-11-01&to=2026-11-03", undefined, token)).json;
      // Иконки: ключ без .exe и знаков, повтор заменяет.
      assert.equal((await call("/api/icons", { icons: [{ name: "Counter-Strike 2", png: "AAAA" }, { name: "chrome.exe", png: "BBBB" }] }, token)).json.saved, 2);
      await call("/api/icons", { icons: [{ name: "Chrome", png: "CCCC" }] }, token);
      const icons = (await call("/api/icons", undefined, token)).json;
      assert.equal(icons.counterstrike2, "data:image/png;base64,AAAA");
      assert.equal(icons.chrome, "data:image/png;base64,CCCC");
      assert.equal((await call("/api/icons", { icons: [{ name: "x", png: "<script>" }] }, token)).status, 400);
      // Пустой png — своего значка нет: прежний (серый стандартный) стирается, на сайте — буква.
      await call("/api/icons", { icons: [{ name: "chrome.exe", png: "" }] }, token);
      const left = (await call("/api/icons", undefined, token)).json;
      assert.equal(left.chrome, undefined);
      assert.equal(left.counterstrike2, "data:image/png;base64,AAAA");
      assert.deepEqual(act.map((a: any) => [a.day_key, a.active_sec]), [["2026-11-02", 3600]]);
      await store.addDate({ user_id: u.id, title: "ДР Васи", date_iso: "1990-03-15", type: "birthday", person: "Вася", notes: "", yearly: 1, message_id: null });
      assert.equal((await call("/api/dates?all=1", undefined, token)).json.length, 1);

      // Веб-приложение: любой день, список дней, удаление записи.
      const d1 = (await call("/api/day?day=2026-11-01", undefined, token)).json;
      assert.deepEqual(d1.diary.map((r: any) => r.text), ["Болела голова после экрана"]);
      assert.equal((await call("/api/day?day=2026-13-01", undefined, token)).status, 400);
      const days = (await call("/api/diary/days", undefined, token)).json;
      assert.deepEqual(days, [{ day: "2026-11-01", n: 1 }, { day: "2026-11-02", n: 1 }, { day: "2026-11-03", n: 1 }]);
      const del = await fetch(`${base}/api/diary/${d1.diary[0].id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
      assert.equal(del.status, 200);
      assert.equal((await call("/api/day?day=2026-11-01", undefined, token)).json.diary.length, 0);
      assert.equal((await fetch(`${base}/api/diary/999999`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } })).status, 404);

      await call("/api/logout", {}, token);
      assert.equal((await call("/api/today", undefined, token)).status, 401);
    } finally {
      server.close();
      await store.close();
    }
  });

  // «Перекрасить Рину» (шаг 19 базы, look.ts): у новых и у старых пользователей — свои цвета, выбранный цвет сохраняется.
  test(`${kind}: цвет волос и глаз Рины — свои у новых и старых пользователей, выбранный сохраняется`, async () => {
    const { store, u } = await setup(open);
    assert.deepEqual([u.maid_hair, u.maid_eyes], ["red", "violet"]);
    await store.updateUser(u.id, { maid_hair: "gold", maid_eyes: "green" });
    const me = (await store.user(u.id))!;
    assert.deepEqual([me.maid_hair, me.maid_eyes], ["gold", "green"]);
    // Как до шага 19: столбцов ещё нет (и столбцов шага 20), пользователи уже есть — после миграции у них свои цвета, остальное на месте.
    await store.driver.exec("ALTER TABLE users DROP COLUMN maid_hair; ALTER TABLE users DROP COLUMN maid_eyes;" +
      " ALTER TABLE users DROP COLUMN address; ALTER TABLE users DROP COLUMN city; ALTER TABLE users DROP COLUMN wake; ALTER TABLE users DROP COLUMN bed; ALTER TABLE users DROP COLUMN ask; ALTER TABLE users DROP COLUMN weather_rain;" + STEP24_DROP);
    // Шаг 39 (habits.finished_at) — миграция добавит снова.
    await store.driver.exec("ALTER TABLE habits DROP COLUMN finished_at; ALTER TABLE users DROP COLUMN is_test; ALTER TABLE users DROP COLUMN quiet_hours; ALTER TABLE users DROP COLUMN steps_goal; ALTER TABLE users DROP COLUMN weight_goal; ALTER TABLE users DROP COLUMN app_kinds; ALTER TABLE activity DROP COLUMN hours_json; ALTER TABLE users DROP COLUMN tour_seen; ALTER TABLE tasks DROP COLUMN pos; ALTER TABLE habits DROP COLUMN per_day; ALTER TABLE habit_marks DROP COLUMN count; ALTER TABLE habit_marks DROP COLUMN stamps; ALTER TABLE habits DROP COLUMN every; ALTER TABLE habits DROP COLUMN every_from; ALTER TABLE diary DROP COLUMN deleted_at; ALTER TABLE users DROP COLUMN backup_every; ALTER TABLE users DROP COLUMN delete_at; ALTER TABLE drawings DROP COLUMN file; ALTER TABLE users DROP COLUMN letters; ALTER TABLE users DROP COLUMN weather_morning; ALTER TABLE events DROP COLUMN remind; ALTER TABLE habits DROP COLUMN deleted_at; ALTER TABLE tasks DROP COLUMN kept_at; ALTER TABLE habits DROP COLUMN group_id; ALTER TABLE habits DROP COLUMN group_pos; ALTER TABLE habits DROP COLUMN own_days; ALTER TABLE habits DROP COLUMN own_remind;");
    await store.driver.exec(DROP_AFTER_61);
    await store.kvSet("schema_version", "18");
    const again = await Store.over(store.driver);
    const old = (await again.user(u.id))!;
    assert.deepEqual([old.maid_hair, old.maid_eyes, old.name, old.persona], ["red", "violet", "Тест", "strict"]);
    await again.updateUser(u.id, { maid_eyes: "amber" });
    assert.deepEqual([(await again.user(u.id))!.maid_hair, (await again.user(u.id))!.maid_eyes], ["red", "amber"]);
    await again.close();
  });

  test(`${kind}: «О вас» — у старых пользователей «хозяин», подъём 7, отбой сам, города нет; записанное читается`, async () => {
    const { store, u } = await setup(open);
    assert.deepEqual([u.address, u.city, u.wake, u.bed, u.ask], ["master", "", 7, "auto", ""]);
    await store.driver.exec("ALTER TABLE users DROP COLUMN address; ALTER TABLE users DROP COLUMN city; ALTER TABLE users DROP COLUMN wake; ALTER TABLE users DROP COLUMN bed; ALTER TABLE users DROP COLUMN ask; ALTER TABLE users DROP COLUMN weather_rain;" + STEP24_DROP);
    // Шаг 39 (habits.finished_at) — миграция добавит снова.
    await store.driver.exec("ALTER TABLE habits DROP COLUMN finished_at; ALTER TABLE users DROP COLUMN is_test; ALTER TABLE users DROP COLUMN quiet_hours; ALTER TABLE users DROP COLUMN steps_goal; ALTER TABLE users DROP COLUMN weight_goal; ALTER TABLE users DROP COLUMN app_kinds; ALTER TABLE activity DROP COLUMN hours_json; ALTER TABLE users DROP COLUMN tour_seen; ALTER TABLE tasks DROP COLUMN pos; ALTER TABLE habits DROP COLUMN per_day; ALTER TABLE habit_marks DROP COLUMN count; ALTER TABLE habit_marks DROP COLUMN stamps; ALTER TABLE habits DROP COLUMN every; ALTER TABLE habits DROP COLUMN every_from; ALTER TABLE diary DROP COLUMN deleted_at; ALTER TABLE users DROP COLUMN backup_every; ALTER TABLE users DROP COLUMN delete_at; ALTER TABLE drawings DROP COLUMN file; ALTER TABLE users DROP COLUMN letters; ALTER TABLE users DROP COLUMN weather_morning; ALTER TABLE events DROP COLUMN remind; ALTER TABLE habits DROP COLUMN deleted_at; ALTER TABLE tasks DROP COLUMN kept_at; ALTER TABLE habits DROP COLUMN group_id; ALTER TABLE habits DROP COLUMN group_pos; ALTER TABLE habits DROP COLUMN own_days; ALTER TABLE habits DROP COLUMN own_remind;");
    await store.driver.exec(DROP_AFTER_61);
    await store.kvSet("schema_version", "19");
    const again = await Store.over(store.driver);
    const old = (await again.user(u.id))!;
    assert.deepEqual([old.address, old.city, old.wake, old.bed, old.name], ["master", "", 7, "auto", "Тест"]);
    await again.updateUser(u.id, { address: "name", wake: 8, bed: "23:00", city: '{"name":"Казань"}' });
    const now = (await again.user(u.id))!;
    assert.deepEqual([now.address, now.wake, now.bed, now.city], ["name", 8, "23:00", '{"name":"Казань"}']);
    await again.close();
  });

  test(`${kind}: импорт Excel — обе разметки, другие листы, повторный запуск ничего не дублирует`, async () => {
    const { store, u } = await setup(open);
    const wb = sampleWorkbook();
    const r1 = await importWorkbook(store, u, wb);
    assert.equal(r1.days, 2);
    assert.deepEqual(r1.byMonth, { Январь: 1, Май: 1 });
    assert.equal(r1.events, 1);
    assert.equal(r1.tasks, 2);
    assert.equal(r1.dates, 1);
    assert.equal(r1.money, 2);

    // Старая разметка: оценки, шаги, часы сна, игры.
    const jan = await store.metricsRange(u.id, "2026-01-08", "2026-01-08");
    const val = (rows: typeof jan, k: string) => rows.find((m) => m.key === k)?.value;
    assert.equal(val(jan, "sleep_hours"), 8);
    assert.equal(val(jan, "rating_day"), 5);
    assert.equal(val(jan, "steps"), 500);
    assert.equal((await store.activityOf(u.id, "2026-01-08"))[0].games[0].sec, 6 * 3600);
    assert.ok((await store.diaryOf(u.id, "2026-01-08")).some((d) => d.section === "notes" && d.text.includes("ветеринарку")));

    // Новая разметка: ПК, игры, шаги и вес из «Здоровья», сон, спорт.
    const may = await store.metricsRange(u.id, "2026-05-19", "2026-05-19");
    assert.equal(val(may, "steps"), 2407);
    assert.equal(val(may, "weight"), 85.3);
    assert.equal(val(may, "sleep_hours"), 6);
    assert.equal(val(may, "sport_min"), 30);
    const act = (await store.activityOf(u.id, "2026-05-19"))[0];
    assert.equal(act.active_sec, 9 * 3600 + 37 * 60);
    assert.equal(act.apps[0].name, "chrome.exe");
    assert.deepEqual(act.games.map((g) => g.name), ["Hearthstone", "Counter-Strike 2"]);
    const health = (await store.diaryOf(u.id, "2026-05-19")).filter((d) => d.section === "health");
    assert.deepEqual(health.map((d) => d.text), ["Болел живот."]);

    const goals = (await store.activeMemory(u.id)).filter((m) => m.kind === "goal");
    assert.equal(goals.length, 1);
    assert.equal(goals[0].subject, "План на январь 2026");
    const tasks = await store.allTasks(u.id);
    assert.deepEqual(tasks.map((t) => t.status).sort(), ["done", "open"]);
    const money = await store.moneyRange(u.id, "2026-03-01", "2026-03-31");
    assert.deepEqual(money.map((m) => [m.amount, m.currency]), [[3402, "USD"], [264106, "RUB"]]);

    const r2 = await importWorkbook(store, u, sampleWorkbook());
    assert.equal(r2.days + r2.events + r2.tasks + r2.dates + r2.money + r2.memory + r2.diary + r2.metrics, 0);
    assert.ok(r2.skipped > 0);
    assert.equal((await store.metricsRange(u.id, "2026-01-01", "2026-12-31")).length, r1.metrics);
    await store.close();
  });
}

test("разбор текста ПК и игр из старого трекера", () => {
  const pc = parsePc("Активность ПК: 6 ч 4 мин активно, 8 ч 22 мин AFK.\n\nПриложения:\nchrome.exe : 2 ч 6 мин\nFigma.exe : 50 мин");
  assert.deepEqual(pc, { active: 6 * 3600 + 4 * 60, afk: 8 * 3600 + 22 * 60, apps: [{ name: "chrome.exe", sec: 7560 }, { name: "Figma.exe", sec: 3000 }] });
  assert.deepEqual(parseGames("Общее время: 2 ч 6 мин\nHearthstone - 2 ч 6 мин"), [{ name: "Hearthstone", sec: 7560 }]);
  assert.equal(parsePc("Лег в 3\nПроснулся в 12"), null);
});

function sampleWorkbook(): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  const main = wb.addWorksheet("2026");
  main.addRow(["Дата", "День", "ISO-неделя", "Месяц", "План месяца (глобальный)", "Заметки", "Теги", "Хобби", "Сон ",
    "Компьютерная активность", "Игры (часы)", "Спорт", "Еда", "Здоровье", "Саммари дня AI"]);
  const d = (s: string) => new Date(`${s}T00:00:00Z`);
  const old: unknown[] = [d("2026-01-08"), "Чт", 2, "Январь", "1. Выучить термины\n2. Комиксы", "Отвозил кота в ветеринарку."];
  old[8] = "Смотрел уроки";
  old[10] = 8;
  old[11] = 6;
  Object.assign(old, { 14: 4, 15: 8, 16: 5, 17: 5, 18: 7, 19: 500, 20: "Апатия" });
  main.addRow(old);
  main.addRow([d("2026-01-09"), "Пт", 2, "Январь", "1. Выучить термины\n2. Комиксы"]); // пустой день, тот же план
  main.addRow([
    d("2026-05-19"), "Вт", 21, "Май", null, "Сходил на ТО.", "баня, еда", null, "6 ч, плохо спал",
    "Активность ПК: 9 ч 37 мин активно, 13 ч 58 мин AFK.\n\nПриложения:\nchrome.exe : 2 ч 47 мин\nFigma.exe : 1 ч 47 мин",
    "Общее время: 37 мин\nHearthstone - 22 мин\nCounter-Strike 2 - 15 мин",
    "30 мин, бег", "Котлеты", "Болел живот. Шаги: 2407. Вес 85.3", "[23:30] Хороший день",
  ]);

  const plans = wb.addWorksheet("Планы");
  plans.addRow(["ID", "Дата", "Время", "Событие", "Детали", "Исходный текст", "Напомнить за день", "Напомнить в день", "Статус", "Создано"]);
  plans.addRow(["p1", d("2026-05-19"), new Date("1899-12-30T10:00:00Z"), "Автомастер", "ТО машины", "19 мая 10.00 автомастер", "yes", "yes", "active", d("2026-05-02")]);

  const tasks = wb.addWorksheet("Задачи");
  tasks.addRow(["ID", "Задача", "Категория", "Приоритет", "Срок", "Заметки", "Исходный текст", "Статус", "Создано", "Завершено"]);
  tasks.addRow(["t1", "Помыть окна", "дом", "normal", null, null, "Помыть окна", "done", d("2026-05-05"), d("2026-05-05")]);
  tasks.addRow(["t2", "Научиться спорить", "другое", "normal", null, null, "Научиться спорить", "active", d("2026-05-16"), null]);

  const dates = wb.addWorksheet("Даты");
  dates.addRow(["ID", "Дата", "Название", "Тип", "Кого касается", "Заметки", "Повторять каждый год", "Статус", "Создано"]);
  dates.addRow(["d1", d("2026-12-18"), "День рождения мамы", "birthday", "Мама", null, "yes", "active", d("2026-05-02")]);

  const inc = wb.addWorksheet("Доходы");
  inc.addRow(["Месяц", "Доллар", "Руб", null, "Дата"]);
  inc.addRow(["Январь", null, null, null, "Должники", "Даник", "1к"]);
  inc.addRow(["Март", 3402, 264106]);
  return wb;
}

test("сервер отдаёт собранное веб-приложение: файл по пути, иначе index.html; наружу из папки не выйти", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maid-web-"));
  fs.mkdirSync(path.join(dir, "assets"));
  fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>Горничная</title>");
  fs.writeFileSync(path.join(dir, "assets", "app-abc.js"), "console.log(1)");
  const store = await Store.open(":memory:");
  const pipe = new Pipeline(store, async () => "{}");
  const server = createApi({ store, pipeline: pipe, webDir: dir }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const index = await fetch(`${base}/`);
    assert.equal(index.status, 200);
    assert.match(index.headers.get("content-type") ?? "", /text\/html/);
    assert.match(await index.text(), /Горничная/);
    const deep = await fetch(`${base}/diary/2026-11-01`);
    assert.equal(deep.status, 200);
    assert.match(await deep.text(), /Горничная/);
    const js = await fetch(`${base}/assets/app-abc.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get("cache-control") ?? "", /immutable/);
    assert.equal((await fetch(`${base}/assets/missing.js`)).status, 404);
    assert.equal((await fetch(`${base}/api/nothing`)).status, 401); // API — только со входом
    assert.equal((await fetch(`${base}/..%2F..%2Fpackage.json`)).status, 404); // не выше папки
  } finally {
    server.close();
    await store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("/api/today: xp — опыт и уровень для шапки виджета ПК, как в профиле", async () => {
  const { todayJson } = await import("../src/api.ts");
  const { profileView } = await import("../src/profile.ts");
  const { dayKey } = await import("../src/time.ts");
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("903", "Т", "Europe/Moscow");
  const now = new Date();
  assert.deepEqual((await todayJson(store, u, now)).xp, { xp: 0, level: 1, into: 0, need: 100 });
  for (let i = 0; i < 11; i++) await store.updateTask(await store.addTask({ user_id: u.id, title: `Дело ${i}`, priority: "normal", category: "", due_date: null, notes: "", message_id: null }), { status: "done" });
  const j = await todayJson(store, u, now);
  assert.deepEqual(j.xp, { xp: 110, level: 2, into: 10, need: 125 });
  const p = await profileView(store, u, dayKey(now, u.tz));
  assert.deepEqual({ xp: p.xp, level: p.level, into: p.into, need: p.need }, j.xp);
});

test("/api/today: far_fresh — далёкие планы, записанные недавно", async () => {
  const { todayJson } = await import("../src/api.ts");
  const { addDays, dayKey } = await import("../src/time.ts");
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("901", "Т", "Europe/Moscow");
  const now = new Date();
  const today = dayKey(now, u.tz);
  const ev = (title: string, date: string) => store.addEvent({ user_id: u.id, title, date_iso: date, time: null, end_time: null, details: "", domain: "", message_id: null });
  const far = await ev("Через месяц", addDays(today, 30));
  await ev("Через неделю", addDays(today, 7));
  const old = await ev("Давно записан", addDays(today, 40));
  await store.raw("UPDATE events SET updated_at = ? WHERE id = ?", new Date(now.getTime() - 20 * 60_000).toISOString(), old);
  const j = await todayJson(store, u, now);
  assert.deepEqual(j.far_fresh.map((e) => e.id), [far]);
});

test("/api/today: gone_fresh — планы, отменённые или удалённые недавно", async () => {
  const { todayJson } = await import("../src/api.ts");
  const { addDays, dayKey } = await import("../src/time.ts");
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("902", "Т", "Europe/Moscow");
  const now = new Date();
  const today = dayKey(now, u.tz);
  const ev = (title: string, date: string) => store.addEvent({ user_id: u.id, title, date_iso: date, time: null, end_time: null, details: "", domain: "", message_id: null });
  const cancelled = await ev("Отменили", addDays(today, 3));
  const deleted = await ev("Удалили", addDays(today, 40));
  const done = await ev("Сделали", addDays(today, 2));
  const past = await ev("Вчера", addDays(today, -1));
  const old = await ev("Давно отменили", addDays(today, 5));
  await ev("Стоит", addDays(today, 4));
  await store.updateEvent(cancelled, { status: "cancelled" });
  await store.updateEvent(deleted, { status: "deleted" });
  await store.updateEvent(done, { status: "done" });
  await store.updateEvent(past, { status: "cancelled" });
  await store.updateEvent(old, { status: "cancelled" });
  await store.raw("UPDATE events SET updated_at = ? WHERE id = ?", new Date(now.getTime() - 20 * 60_000).toISOString(), old);
  const j = await todayJson(store, u, now);
  assert.deepEqual(j.gone_fresh.map((e) => e.id).sort(), [cancelled, deleted].sort());
  assert.deepEqual(j.done_fresh.map((e) => e.id), [done]);
});

test("/api/today: done_today — задачи, закрытые сегодня по часам пользователя", async () => {
  const { todayJson } = await import("../src/api.ts");
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("900", "Т", "Europe/Moscow");
  const a = await store.addTask({ user_id: u.id, title: "Сегодня", priority: "normal", category: "", due_date: null, notes: "", message_id: null, status: "done", done_at: "2026-11-09T21:30:00.000Z" });
  await store.addTask({ user_id: u.id, title: "Вчера", priority: "normal", category: "", due_date: null, notes: "", message_id: null, status: "done", done_at: "2026-11-09T20:30:00.000Z" });
  await store.addTask({ user_id: u.id, title: "Открыта", priority: "normal", category: "", due_date: null, notes: "", message_id: null });
  const j = await todayJson(store, u, new Date("2026-11-10T09:00:00.000Z"));
  assert.deepEqual(j.done_today.map((t) => [t.id, t.title]), [[a, "Сегодня"]]);
});

// «Редактор Рины» (шаг 43, rina.ts): версии набора и общий черновик — на обеих базах.
for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: набор Рины — версии MAX+1 без тел в списке, поиск по hash, черновик по rev`, async () => {
    const store = await open();
    try {
      assert.equal(await store.rinaLatest(), undefined);
      assert.deepEqual(await store.rinaVersions(), []);
      assert.equal(await store.rinaVersionByHash("h1"), undefined);
      const v1 = await store.addRinaVersion({ body: '{"a":1}', hash: "h1", at: "2026-11-30T10:00:00.000Z", by: 7, reason: "первая", source: "publish", from_version: null });
      const v2 = await store.addRinaVersion({ body: '{"a":2}', hash: "h2", at: "2026-11-30T11:00:00.000Z", by: 7, reason: "вторая", source: "publish", from_version: null });
      const v3 = await store.addRinaVersion({ body: '{"a":1}', hash: "h1", at: "2026-11-30T12:00:00.000Z", by: 7, reason: "назад", source: "restore", from_version: 1 });
      assert.deepEqual([v1, v2, v3], [1, 2, 3]);
      const list = await store.rinaVersions();
      assert.deepEqual(list.map((v) => [v.version, v.source, v.from_version, v.reason]), [[3, "restore", 1, "назад"], [2, "publish", null, "вторая"], [1, "publish", null, "первая"]]);
      assert.ok(list.every((v) => !("body" in v)), "в списке нет тел");
      assert.deepEqual([(await store.rinaLatest())?.version, (await store.rinaLatest())?.body], [3, '{"a":1}']);
      assert.equal((await store.rinaVersion(2))?.body, '{"a":2}');
      assert.equal(await store.rinaVersion(9), undefined);
      assert.equal(await store.rinaVersionByHash("h1"), 3, "самая новая с этим hash");

      assert.equal(await store.rinaDraft(), undefined);
      await store.createRinaDraft('{"d":1}', 3, "2026-11-30T12:00:00.000Z", 7);
      await store.createRinaDraft('{"d":"другой"}', 0, "2026-11-30T12:00:00.000Z", 8);
      assert.deepEqual(await store.rinaDraft(), { body: '{"d":1}', base_version: 3, rev: 1, updated_at: "2026-11-30T12:00:00.000Z", updated_by: 7 }, "второй create не трогает");
      assert.equal(await store.saveRinaDraft('{"d":2}', 3, 1, "2026-11-30T12:01:00.000Z", 8), 2);
      assert.equal(await store.saveRinaDraft('{"d":3}', 3, 1, "2026-11-30T12:02:00.000Z", 8), null, "чужой rev");
      assert.deepEqual([(await store.rinaDraft())?.body, (await store.rinaDraft())?.rev, (await store.rinaDraft())?.updated_by], ['{"d":2}', 2, 8]);
    } finally {
      await store.close();
    }
  });
}

// Свой порядок задач (шаг 46, tasks.pos): перетащили строку в списке «Задачи» виджета — POST /api/tasks/order. На обеих базах:
// порядок пишется и читается после «перезапуска» (новый Store над той же базой), чужие и закрытые не трогаются.
for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: свой порядок задач — pos по ids сверху вниз, новые без pos, чужие и закрытые не трогаются`, async () => {
    const { store, u } = await setup(open);
    const add = (title: string, user = u.id) => store.addTask({ user_id: user, title, priority: "normal", category: "", due_date: null, notes: "", message_id: null });
    const [a, b, c] = [await add("А"), await add("Б"), await add("В")];
    const other = await add("Чужая", (await store.ensureUser("200", "Чужой", TZ)).id);
    const closed = await add("Сделана");
    await store.updateTask(closed, { status: "done" });
    assert.equal((await store.task(a))!.pos, null, "до перетаскивания pos пуст");
    assert.equal(await store.orderTasks(u.id, [c, a, b, other, closed]), 3);
    const again = await Store.over(store.driver);
    const pos = async (id: number) => (await again.task(id))!.pos;
    assert.deepEqual([await pos(c), await pos(a), await pos(b)], [0, 1, 2]);
    assert.equal(await pos(other), null, "чужую не трогаем");
    assert.equal(await pos(closed), null, "закрытую не трогаем");
    assert.equal((await again.task(await add("Новая")))!.pos, null, "новая — без места, встанет сверху");
    await again.orderTasks(u.id, [b, c]);
    assert.deepEqual([await pos(b), await pos(c), await pos(a)], [0, 1, 1], "второй раз — только переданные");
    await again.close();
  });
}

test("Переносы, создание, правки и порядок групп задач в счётчиках функций", () => {
  assert.equal(featureOfApi("POST", "/api/events/12/group"), "event.group");
  for (const [part, action] of [["", "add"], ["/12", "edit"], ["/move", "move"], ["/order", "order"]]) {
    assert.equal(featureOfApi("POST", "/api/task-groups" + part), "tgroup." + action);
  }
});

for (const [kind, open] of Object.entries(BACKENDS)) {
  type J = Record<string, any>;
  async function groupApi() {
    const { store, u, pipe } = await setup(open);
    const token = await issueToken(store, u.id, "web");
    const server = createApi({ store, pipeline: pipe }).listen(0);
    const call = async (path: string, body?: unknown, expected = 200) => {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/${path}`, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      const json = await res.json() as J;
      assert.equal(res.status, expected, JSON.stringify(json));
      return json;
    };
    const undo = async ({ undo: messageId }: J) => {
      assert.ok(messageId > 0);
      return (await call("undo", { messageId })).text;
    };
    return { store, u, server, call, undo };
  }

  test(`${kind}: значки групп — сайт, виджет, «Без группы», старые клиенты и отмена`, async () => {
    const { store, u, server, call, undo } = await groupApi();
    try {
      const { id } = await call("task-groups", { title: "Дела", icon: "gift" });
      const habits = await call("habit-groups", { title: "Сон", icon: "moon" });
      const taskPath = "task-groups/" + id, habitPath = "habit-groups/" + habits.id;
      assert.equal(habits.icon, "moon");
      const rev = syncOf(u.id);
      const loose = await call("task-groups/0", { icon: "star", if_icon: "folder" });
      assert.notEqual(syncOf(u.id), rev);
      assert.equal((await store.ensureUser("200", "Другой", TZ)).ungrouped_icon, "folder");
      await call("task-groups/0", { title: "Группа", icon: "home" }, 400);
      await call("task-groups/0", { icon: "home", if_icon: "folder" }, 409);
      for (const path of [taskPath, habitPath, "task-groups/0"]) await call(path, { icon: "unknown" }, 400);

      // Прежняя версия присылает оформление без значка — это не сброс.
      const look = { title: "Дела", color: 0, style: "tint" };
      await call(taskPath, { color: 2, if_group: look });
      await call(habitPath, { color: 3 });
      for (const path of ["today", "tasks/all", "task-groups", "habits"]) {
        const view = await call(path);
        assert.equal(view.group_icons, true, path);
        if (path !== "habits") {
          assert.equal(view.task_groups.length, 1);
          assert.equal(view.task_groups[0].icon, "gift", path);
          assert.equal(view.ungrouped_tasks.icon, "star", path);
        }
        if (path === "today" || path === "habits") assert.equal((view.habit_groups ?? view.groups)[0].icon, "moon", path);
      }

      const if_group = { ...look, color: 2, icon: "gift" };
      const changed = await call(taskPath, { icon: "book", if_group });
      await call(taskPath, { icon: "leaf", if_group }, 409);
      assert.equal((await call("task-groups")).task_groups[0].icon, "book");
      const reset = await call(habitPath, { icon: "folder", if_status: "active", if_icon: "moon" });
      assert.equal(reset.icon, "folder");
      await call(habitPath, { icon: "leaf", if_icon: "moon" }, 409);
      await undo(changed);
      await undo(reset);
      await undo(loose);
      const restored = await call("today");
      assert.equal(restored.task_groups[0].icon, "gift");
      assert.equal(restored.habit_groups[0].icon, "moon");
      assert.deepEqual(restored.ungrouped_tasks, { open: 0, done: 0 });
    } finally { server.close(); await store.close(); }
  });

  test(`${kind}: группы задач — перенос, оформление, порядок и отмена на сайте и в виджете`, async () => {
    const { store, u, server, call, undo } = await groupApi();
    const board = "task-groups";
    const move = board + "/move";
    const groupOf = async (id: number) => (await store.task(id))!.group_id;
    const list = async (gid: number | null) => ((await call("today")).tasks as J[])
      .filter((t) => t.group_id === gid).sort((a, b) => a.rank - b.rank).map((t) => t.id);
    try {
      const a = (await call("tasks", { title: "Бумага", category: "дом" })).id;
      const b = (await call("tasks", { title: "Краски" })).id;
      const c = (await call("tasks", { title: "Кисть" })).id;
      const d = (await call("tasks", { title: "Хлеб" })).id;
      const start = syncOf(u.id);
      const draft = await call(board, { title: " Эскиз ", color: 2, style: "outline", ids: [a, b] });
      const g = draft.id;
      assert.notEqual(syncOf(u.id), start);
      const empty = await call(board, { title: "Дом" });
      const h = empty.id;
      const first = { id: g, title: "Эскиз", color: 2, style: "outline", pos: 0, open: 2, done: 0 };
      for (const path of [board, "today", "tasks/all"]) {
        const view = await call(path);
        assert.deepEqual(view.task_groups, [first, { id: h, title: "Дом", color: 0, style: "tint", pos: 1, open: 0, done: 0 }]);
        assert.deepEqual(view.ungrouped_tasks, { open: 2, done: 0 });
        if (view.tasks) assert.equal(view.tasks.find((t: J) => t.id === a).group_id, g);
      }
      assert.deepEqual(await list(g), [a, b]);
      assert.deepEqual(await list(null), [d, c]);
      await call(board, { title: "  БЕЗ  группы " }, 400);
      await call(board, { title: "дом" }, 409);
      await call(board, { title: "Группа", ids: [a, a] }, 400);
      await call(board + "/" + g, { color: 6 }, 400);
      await call(board + "/" + g, { style: "custom" }, 400);

      const order = await call(board + "/order", { ids: [h, g], if_ids: [g, h] });
      assert.equal((await call(board)).task_groups[0].id, h);
      await call(board + "/order", { ids: [g, h], if_ids: [g, h] }, 409);
      await call(board + "/order", { ids: [g] }, 409);
      await undo(order);

      // Перемещение «Без группы» меняет местоположение разделителя даже при том же порядке настоящих групп.
      const positions = async (path = board) => (await call(path)).task_groups.map((x: J) => [x.id, x.pos]);
      const revision = syncOf(u.id);
      const middle = await call(board + "/order", { ids: [g, 0, h], if_ids: [0, g, h] });
      assert.notEqual(syncOf(u.id), revision);
      for (const path of [board, "today", "tasks/all"]) assert.deepEqual(await positions(path), [[g, -1], [h, 0]]);
      assert.deepEqual(await list(null), [d, c]);
      await call(board + "/order", { ids: [h, g, 0], if_ids: [0, g, h] }, 409);
      await call(board + "/order", { ids: [h, g, 0], if_ids: [g, h] }, 409);
      await call(board + "/order", { ids: [g, 0, 0] }, 400);
      await call(board + "/order", { ids: [0, g, h], if_ids: [g, 0, 0] }, 400);
      await call(board + "/order", { ids: [g, g, 0] }, 400);
      await call(board + "/order", { ids: [g, 0] }, 409);
      const legacy = await call(board + "/order", { ids: [h, g], if_ids: [g, h] });
      assert.deepEqual(await positions(), [[h, -1], [g, 0]]);
      await undo(legacy);
      assert.deepEqual(await positions(), [[g, -1], [h, 0]]);
      const end = await call(board + "/order", { ids: [g, h, 0], if_ids: [g, 0, h] });
      assert.deepEqual(await positions(), [[g, -2], [h, -1]]);
      const removed = await call(board + "/" + h, { dissolve: true });
      const addedLast = await call(board, { title: "Спорт" });
      assert.deepEqual(await positions(), [[g, -2], [addedLast.id, 0]], "новая группа после «Без группы» даже при разрыве позиций");
      await undo(addedLast);
      await undo(removed);
      await undo(end);
      await undo(middle);
      assert.deepEqual(await positions(), [[g, 0], [h, 1]]);

      const updated = await call(board + "/" + g, { title: "Пейзаж", color: 4, style: "plain", if_group: first });
      assert.deepEqual((await call(board)).task_groups[0], { ...first, title: "Пейзаж", color: 4, style: "plain" });
      await call(board + "/" + g, { dissolve: true, if_group: first }, 409);
      await undo(updated);
      assert.deepEqual((await call(board)).task_groups[0], first);

      await call(move, { ids: [c], group_id: g, before_id: d }, 409);
      const drop = await call(move, { ids: [c], group_id: g, before_id: b, if_groups: [{ id: c, group_id: null }] });
      assert.deepEqual(await list(g), [a, c, b]);
      await call(move, { ids: [c], group_id: h, if_groups: [{ id: c, group_id: null }] }, 409);
      await call("tasks/" + c, { title: "Кисточка" });
      await undo(drop);
      assert.deepEqual(await list(g), [a, b]);
      assert.deepEqual(await list(null), [d, c]);
      assert.equal((await store.task(c))!.title, "Кисточка");
      assert.equal((await store.task(c))!.pos, null);
      const again = await call(move, { ids: [b], group_id: g, before_id: a });
      assert.deepEqual(await list(g), [b, a]);
      await undo(again);
      const out = await call(move, { ids: [a, b], group_id: null });
      assert.deepEqual(await list(null), [d, c, a, b]);
      await undo(out);
      await undo(empty);
      await undo(draft);
      assert.deepEqual(await list(null), [d, c, b, a]);
      assert.deepEqual((await call(board)).task_groups, []);
      await call(board + "/order", { ids: [0] }, 400);

      // Перенос в чужую группу, перенос чужой задачи, уже закрытая задача в выборе: без частичной записи.
      const other = await store.ensureUser("200", "Другой", TZ);
      const theirs = await store.addTaskGroup(other.id, { title: "Их группа", color: 3, style: "tint", pos: 0 });
      const foreign = await store.addTask({ user_id: other.id, title: "Их задача", priority: "normal", category: "", due_date: null, notes: "", message_id: null });
      await call(move, { ids: [a], group_id: theirs }, 404);
      await call(board + "/" + theirs, { dissolve: true }, 404);
      await call("tasks", { title: "Лишняя", group_id: theirs }, 404);
      await call(board, { title: "Группа", ids: [a, foreign] }, 409);
      assert.deepEqual(await list(null), [d, c, b, a]);
      assert.deepEqual((await call(board)).task_groups, []);
      assert.equal(await groupOf(foreign), null);
      const group = await call(board, { title: "Эскиз", ids: [a] });
      const id = group.id;
      await call(board + "/order", { ids: [theirs, 0], if_ids: [0, id] }, 404);
      const only = await call(board + "/order", { ids: [id, 0], if_ids: [0, id] });
      assert.deepEqual(await positions(), [[id, -1]]);
      await undo(only);
      assert.deepEqual(await positions(), [[id, 0]]);
      const added = await call("tasks", { title: "Ластик", group_id: id });
      assert.equal(added.group_id, id);
      assert.equal(await undo(group), UNDO_STALE, "после добавления другой задачи группа не должна исчезнуть");
      const taken = await call(move, { ids: [added.id], group_id: null });
      assert.equal(await undo(added), UNDO_STALE, "отмена добавления не удаляет перенесённую задачу");
      await undo(taken);
      assert.equal(await groupOf(added.id), id);
      const sent = await call(move, { ids: [b], group_id: id });
      await call("tasks/" + b, { status: "done" });
      assert.equal(await undo(sent), UNDO_STALE, "нельзя затронуть последующую отметку");
      await call(move, { ids: [c, b], group_id: id }, 409);
      assert.equal(await groupOf(c), null);
      assert.equal((await call("today")).done_today.find((t: J) => t.id === b).group_id, id);
      const copy = await call("tasks/" + a + "/copy", { date: "2027-01-03" });
      assert.equal(copy.group_id, id);
      await call("tasks/" + copy.id, { status: "deleted" });
      const show = await call("tasks/all?status=open");
      assert.deepEqual(show.task_groups.map((x: J) => [x.id, x.open, x.done]), [[id, 2, 1]]);
      const remove = await call(board + "/" + id, { dissolve: true });
      assert.deepEqual((await call(board)).ungrouped_tasks, { open: 4, done: 1 });
      assert.equal(await groupOf(copy.id), null);
      await call(move, { ids: [a], group_id: id }, 404);
      await undo(remove);
      assert.equal(await groupOf(copy.id), id);
      assert.equal(await groupOf(b), id);
      assert.equal((await store.task(b))!.status, "done");
      assert.equal((await store.task(a))!.category, "дом");
      await call("tasks/order", { ids: [added.id, c, a, d] });
      assert.deepEqual(await list(id), [added.id, a]);
      const backup = await call("backup");
      assert.deepEqual(backup.task_groups.map((x: J) => x.id), [id]);
      assert.equal(backup.tasks.find((t: J) => t.id === a).group_id, id);
      await store.deleteAccount(u.id);
      assert.equal((await store.taskGroups(u.id)).length, 0);
      assert.equal((await store.taskGroups(other.id))[0].id, theirs);
    } finally { server.close(); await store.close(); }
  });

  test(`${kind}: группы дел — переход со схемы 63 не приписывает старые планы к группам`, async () => {
    const { store, u } = await setup(open);
    try {
      const id = await store.addEvent({ user_id: u.id, title: "Звонок", date_iso: "2027-01-03", time: "15:00",
        end_time: "15:45", details: "", domain: "life", message_id: null, remind: "15,0" });
      const group = await store.addTaskGroup(u.id, { title: "Работа", color: 2, pos: 0, style: "plain" });
      const habitGroup = await store.addHabitGroup({ user_id: u.id, title: "Утро" });
      await store.driver.exec(DROP_AFTER_63);
      await store.kvSet("schema_version", "63");
      const upgraded = await Store.over(store.driver);
      assert.equal(await upgraded.kvGet("schema_version"), String(SCHEMA_VERSION));
      const e = (await upgraded.event(id))!;
      assert.deepEqual([e.title, e.time, e.end_time, e.remind, e.group_id], ["Звонок", "15:00", "15:45", "15,0", null]);
      assert.equal((await upgraded.taskGroups(u.id))[0].id, group);
      assert.equal((await upgraded.taskGroups(u.id))[0].icon, "folder");
      assert.equal((await upgraded.habitGroup(habitGroup))!.icon, "folder");
      assert.equal((await upgraded.user(u.id))!.ungrouped_icon, "folder");
    } finally { await store.close(); }
  });

  test(`${kind}: группы дел — добавление из виджета, общий счёт на доске и превращение задачи в план и обратно`, async () => {
    const { store, u, server, call, undo } = await groupApi();
    try {
      const today = dayKey(new Date(), TZ), tomorrow = addDays(today, 1), yesterday = addDays(today, -1);
      const group_id = (await call("task-groups", { title: "Поездка" })).id;
      const loose = await call("tasks", { title: "Зайти за книгой" });
      const dated = await call("tasks", { title: "Вернуть книгу", due_date: tomorrow });
      const bag = await call("tasks", { title: "Собрать вещи", group_id });
      const ticket = await call("tasks", { title: "Купить билет", due_date: tomorrow, group_id });
      assert.deepEqual([loose, dated, bag, ticket].map(t => [t.group_id, t.due_date]),
        [[null, null], [null, tomorrow], [group_id, null], [group_id, tomorrow]]);
      const train = await call("events", { title: "Поезд", date: today, time: "09:30", group_id });
      const plain = await call("events", { title: "Плавание", date: tomorrow, time: "19:00" });
      assert.equal(plain.group_id, null);
      const done = await call("events", { title: "Съездить в кассу", date: yesterday, time: "16:00", group_id });
      await call(`events/${done.id}`, { status: "done" });
      const late = await call("events", { title: "Вчерашний", date: yesterday, time: "17:00", group_id });
      const gone = await call("events", { title: "Экскурсия", date: tomorrow, group_id });
      await call(`events/${gone.id}`, { status: "cancelled" });
      const counts = async (path: string) => {
        const view = await call(path);
        assert.deepEqual(view.ungrouped_tasks, { open: 2, done: 0 }, "план без группы не участвует в счёте задач");
        assert.deepEqual(view.task_groups.map((g: J) => [g.id, g.open, g.done]), [[group_id, 4, 1]], path);
        return view;
      };
      await counts("task-groups");
      const widget = await counts("today");
      assert.equal(widget.event_groups, true);
      assert.deepEqual(widget.grouped_overdue.map((e: J) => e.id), [late.id]);
      assert.equal(widget.events.find((e: J) => e.id === train.id).group_id, group_id);
      const board = await counts("tasks/all");
      assert.equal(board.event_groups, true);
      assert.equal(board.grouped_events_more, false);
      assert.deepEqual(board.grouped_events.map((e: J) => [e.id, e.group_id, e.status, e.time]),
        [[late.id, group_id, "active", "17:00"], [train.id, group_id, "active", "09:30"], [done.id, group_id, "done", "16:00"]]);
      assert.deepEqual((await call("tasks/all?status=closed")).grouped_events, board.grouped_events);
      await call(`events/${train.id}`, { status: "done", if_active: true });
      assert.deepEqual((await call("today")).grouped_events_done.map((e: J) => e.id), [train.id]);
      await call(`events/${train.id}`, { status: "active", if_done: true });
      await call(`events/${train.id}`, { status: "active", if_done: true }, 409);
      assert.deepEqual((await call("today")).grouped_events_done, []);
      const planned = await call(`tasks/${ticket.id}/plan`, { time: "16:00", end_time: "16:45" });
      assert.deepEqual([planned.group_id, planned.date_iso, planned.time], [group_id, tomorrow, "16:00"]);
      assert.equal((await store.task(ticket.id))!.status, "planned");
      const withPlan = await counts("tasks/all");
      assert.ok(withPlan.grouped_events.some((e: J) => e.id === planned.id));
      assert.equal(withPlan.planned_count, 1);
      const slot = { date_iso: tomorrow, time: "16:00", end_time: "16:45" };
      await call(`events/${planned.id}/task`, { if_slot: { ...slot, time: "15:30" } }, 409);
      assert.equal((await store.event(planned.id))!.status, "active");
      const back = await call(`events/${planned.id}/task`, { if_slot: slot });
      assert.deepEqual([back.group_id, back.due_date, back.status], [group_id, tomorrow, "open"]);
      assert.deepEqual((await counts("tasks/all")).grouped_events.map((e: J) => e.id), [late.id, train.id, done.id]);
      assert.deepEqual(await store.pendingReminders("event", planned.id), []);
      const untimed = { due_date: null, if_status: "open", if_due: tomorrow };
      await call(`tasks/${back.id}`, { ...untimed, if_due: today }, 409);
      const undated = await call(`tasks/${back.id}`, untimed);
      const saved = (await store.task(back.id))!;
      assert.deepEqual([saved.group_id, saved.due_date, saved.status], [group_id, null, "open"]);
      await undo(undated);
      assert.equal((await store.task(back.id))!.due_date, tomorrow);
      await undo(back);
      const restored = (await store.event(planned.id))!;
      assert.deepEqual([restored.status, restored.group_id, restored.time, restored.end_time], ["active", group_id, "16:00", "16:45"]);
      await counts("task-groups");
    } finally { server.close(); await store.close(); }
  });

  test(`${kind}: просроченные дела — обе записи, день выполнения, отмена и устаревшие кнопки`, async () => {
    const { store, server, call, undo } = await groupApi();
    try {
      const today = dayKey(new Date(), TZ), due = addDays(today, -80), day = addDays(today, -1);
      const group_id = (await call("task-groups", { title: "Поездка" })).id;
      const e = await call("events", { title: "Билет", date: due, time: "09:00", group_id });
      const t = await call("tasks", { title: "Рюкзак", due_date: due });
      const other = await store.ensureUser("333", "Другой", TZ);
      await store.addEvent({ user_id: other.id, title: "Чужой", date_iso: due, time: null, end_time: null, details: "", domain: "", message_id: null });
      const ep = `events/${e.id}`, tp = `tasks/${t.id}`;
      const mark = { status: "done", done_day: day, if_stamp: null };
      assert.equal((await call("tasks/ledger")).rows.length, 2);
      assert.deepEqual((await call("today")).grouped_overdue.map((p: J) => p.id), [e.id]);
      await call(ep, { ...mark, done_day: addDays(today, 1) }, 400);
      await call(tp, { ...mark, if_due: today }, 409);
      const plan = await call(ep, { ...mark, if_active: true });
      const task = await call(tp, { ...mark, if_due: due, if_status: "open" });
      assert.deepEqual((await call("today")).grouped_overdue, []);
      for (const row of (await call("tasks/ledger")).rows)
        assert.deepEqual([row.status, row.due, row.done_day], ["done", due, day]);
      assert.equal((await call(`tasks/stats?from=${day}&to=${day}`)).days[0].done, 1);
      const all = await call("tasks/stats?from=all");
      assert.deepEqual([all.from, all.range.done, all.range.added], [day, 1, 1]);
      assert.deepEqual(all.dayparts, { morning: 0, day: 0, evening: 0, night: 0 });
      await call(ep, { ...mark, if_active: true }, 409);
      const edit = await call(ep, { ...mark, if_done: true, if_stamp: plan.done_at, done_day: due });
      await undo(edit);
      assert.equal((await store.event(e.id))?.done_at, plan.done_at);
      assert.equal((await store.event(e.id))?.done_day, day);
      await undo(plan);
      await undo(task);
      assert.equal((await store.event(e.id))?.done_at, null);
      assert.equal((await store.task(t.id))?.done_at, null);
      assert.equal((await call("today")).grouped_overdue[0].time, "09:00");
      await call(ep, { date: today, if_active: true });
      assert.deepEqual((await call("today")).grouped_overdue, []);
      await call(ep, { ...mark, if_slot: { date_iso: due, time: "09:00", end_time: null } }, 409);
    } finally { server.close(); await store.close(); }
  });

  test(`${kind}: группы дел — перенос плана и отмена берегут время и напоминания, проверки владельца и старого меню`, async () => {
    const { store, u, server, call, undo } = await groupApi();
    try {
      const date = addDays(dayKey(new Date(), TZ), 2);
      const g = (await call("task-groups", { title: "Работа" })).id;
      const second = await call("task-groups", { title: "Уроки" }), h = second.id;
      const other = await store.ensureUser("200", "Другой", TZ);
      const theirs = await store.addTaskGroup(other.id, { title: "Своя", color: 3, pos: 0, style: "tint" });
      const foreign = await store.addEvent({ user_id: other.id, title: "Встреча", date_iso: date, time: "12:00",
        end_time: null, details: "", domain: "life", message_id: null, group_id: theirs });
      const params = { title: "Созвон", date, time: "14:30", end_time: "15:00", remind: "15,0" };
      await call("events", { ...params, group_id: theirs }, 404);
      await call(`events/${foreign}/group`, { group_id: g, if_group: theirs }, 404);
      assert.equal((await store.event(foreign))!.group_id, theirs);
      assert.deepEqual(await store.allEvents(u.id), []);
      const plan = await call("events", { ...params, group_id: g });
      const path = `events/${plan.id}`, move = path + "/group";
      const pending = async () => (await store.pendingReminders("event", plan.id)).map(r => r.due_at).sort();
      const times = ["14:15", "14:30"].map(t => zonedToUtc(date, t, TZ).toISOString());
      const unchanged = async (group: number | null) => {
        const e = (await store.event(plan.id))!;
        assert.deepEqual([e.group_id, e.status, e.date_iso, e.time, e.end_time, e.remind], [group, "active", date, "14:30", "15:00", "15,0"]);
        assert.deepEqual(await pending(), times);
      };
      await unchanged(g);
      await call(move, { group_id: theirs, if_group: g }, 404);
      const revision = syncOf(u.id);
      const moved = await call(move, { group_id: h, if_group: g });
      assert.notEqual(syncOf(u.id), revision);
      assert.deepEqual([moved.id, moved.group_id], [plan.id, h]);
      await call(move, { group_id: null, if_group: g }, 409);
      await call(path, { time: "13:45", group_id: null, if_group: g }, 409);
      assert.equal(await undo(second), UNDO_STALE, "после добавления плана группа остаётся");
      assert.equal(await undo(plan), UNDO_STALE, "старая отмена создания не удаляет перенесённый план");
      await unchanged(h);
      await undo(moved);
      await unchanged(g);
      const snooze = zonedToUtc(date, "14:25", TZ);
      await store.addReminder(u.id, "event", plan.id, snooze, "Повторить через 10 минут");
      const withSnooze = [...times, snooze.toISOString()].sort();
      const detached = await call(move, { group_id: null, if_group: g });
      assert.equal((await store.event(plan.id))!.group_id, null);
      assert.deepEqual(await pending(), withSnooze, "перенос не сбросил отложенный сигнал");
      assert.deepEqual((await call("tasks/all")).grouped_events, []);
      await undo(detached);
      assert.deepEqual(await pending(), withSnooze, "отмена переноса не сбросила отложенный сигнал");
      const edited = await call(path, { time: "12:00", group_id: h, if_group: g, remind: "5" });
      assert.deepEqual(await pending(), [zonedToUtc(date, "11:55", TZ).toISOString()]);
      assert.equal((await store.event(plan.id))!.group_id, h);
      await undo(edited);
      await unchanged(g);
      const copy = await call(path + "/copy", { date: addDays(date, 1) });
      assert.deepEqual([copy.group_id, copy.time, copy.end_time, copy.remind], [g, "14:30", "15:00", "15,0"]);
      await call(`events/${copy.id}`, { status: "done" });
      await call(`events/${copy.id}/group`, { group_id: h, if_group: g }, 409);
      const dissolved = await call(`task-groups/${g}`, { dissolve: true });
      await unchanged(null);
      assert.equal((await store.event(copy.id))!.group_id, null);
      await undo(dissolved);
      await unchanged(g);
      assert.equal((await store.event(copy.id))!.group_id, g);
      const backup = await call("backup");
      assert.equal(backup.events.find((e: J) => e.id === plan.id).group_id, g);
    } finally { server.close(); await store.close(); }
  });

  test(`${kind}: группы дел — перенос первого занятия не меняет группу остальных повторов`, async () => {
    const { store, u, server, call } = await groupApi();
    try {
      const date = addDays(dayKey(new Date(), TZ), 2);
      const a = (await call("task-groups", { title: "Спорт" })).id;
      const b = (await call("task-groups", { title: "Выходные" })).id;
      const head = await call("events", { title: "Бассейн", date, time: "16:00", group_id: a, remind: "15",
        repeat: { kind: "week", every: 4 } });
      const copies = async () => (await store.allEvents(u.id)).filter(e => e.series === head.id).map(e => e.group_id);
      assert.deepEqual(await copies(), [a]);
      await call(`events/${head.id}/group`, { group_id: b, if_group: a });
      const moved = (await store.event(head.id))!;
      assert.equal(moved.group_id, b);
      await extendSeries(store, u, moved, date);
      assert.deepEqual(await copies(), [a, a], "новые копии следуют шаблону серии");
      await call(`task-groups/${a}`, { dissolve: true });
      await extendSeries(store, u, moved, addDays(date, 28));
      assert.deepEqual(await copies(), [null, null, null], "новая копия не возвращает расформированную группу");
      assert.equal((await store.event(head.id))!.group_id, b);
    } finally { server.close(); await store.close(); }
  });
}

// Страница «Задачи» сайта (06.12.2026): таблица «Все задачи» (tasksTable, taskCounts, taskCategories), строки итогов
// (taskStatRows) и правка категории и прежних моментов отметки (updateTask) — на обеих базах.
for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: «Все задачи» — открытые, закрытые без корзины, счёт и категории; строки итогов; правка категории и отметки`, async () => {
    const { store, u } = await setup(open);
    const add = async (title: string, status: string | null, created_at: string, category = "", user = u.id) => {
      const id = await store.addTask({ user_id: user, title, priority: "normal", category, due_date: null, notes: "", message_id: null, created_at });
      if (status) await store.updateTask(id, { status });
      return id;
    };
    const a = await add("Открытая", null, "2026-11-01T10:00:00Z", "Дом");
    const b = await add("Новая открытая", null, "2026-11-05T10:00:00Z", "Покупки");
    const c = await add("Сделана", "done", "2026-11-03T10:00:00Z", "Дом");
    const d = await add("Стала планом", "planned", "2026-11-04T10:00:00Z");
    const f = await add("Не буду", "failed", "2026-11-02T10:00:00Z", "Работа");
    const g = await add("Сбежал", "dodged", "2026-11-02T11:00:00Z");
    const e = await add("Удалена", "deleted", "2026-11-06T10:00:00Z", "Мусор");
    const x = await add("Отменена", "cancelled", "2026-11-06T11:00:00Z", "Мусор");
    const p = await add("Стёрта", "purged", "2026-11-06T12:00:00Z");
    await add("Чужая", null, "2026-11-07T10:00:00Z", "Дом", (await store.ensureUser("200", "Чужой", TZ)).id);
    await store.orderTasks(u.id, [a]);

    const ids = async (w: "open" | "closed" | "all", limit = 100) => (await store.tasksTable(u.id, w, limit)).map((t) => t.id);
    assert.deepEqual(await ids("open"), [b, a], "свежие по записи первыми");
    assert.deepEqual(await ids("closed"), [d, c, g, f]);
    assert.deepEqual(await ids("all"), [b, d, c, g, f, a]);
    assert.deepEqual(await ids("all", 2), [b, d], "не больше limit");
    const row = (await store.tasksTable(u.id, "open", 10)).find((t) => t.id === a)!;
    assert.deepEqual([row.title, row.category, row.status, row.pos, row.created_at], ["Открытая", "Дом", "open", 0, "2026-11-01T10:00:00Z"]);
    assert.deepEqual(await store.taskCounts(u.id), { open: 2, closed: 4, planned: 1 });
    assert.deepEqual(await store.taskCategories(u.id), [{ name: "Дом", n: 2 }, { name: "Покупки", n: 1 }, { name: "Работа", n: 1 }]);
    const stat = await store.taskStatRows(u.id);
    assert.deepEqual(stat.map((r) => r.id), [a, b, c, d, f, g, e, x, p], "итоги видят всё записанное — и корзину, и стёртые");
    assert.deepEqual(Object.keys(stat[0]).sort(), ["category", "created_at", "done_at", "done_day", "due_date", "id", "status"]);
    assert.ok(stat.find((r) => r.id === c)!.done_at);

    // Категория правится; done_at/closed_at вместе со статусом — прежние моменты (отмена «Вернуть»), без них — «сейчас».
    await store.updateTask(a, { category: "Ремонт", notes: "мастер" });
    assert.deepEqual([(await store.task(a))!.category, (await store.task(a))!.notes], ["Ремонт", "мастер"]);
    assert.equal(await store.setOpenTaskDue(u.id, a, null, "2026-11-18"), true);
    assert.equal(await store.setOpenTaskDue(u.id + 1, a, "2026-11-18", null), false, "чужая");
    assert.equal(await store.setOpenTaskDue(u.id, a, null, "2026-11-19"), false, "другой срок");
    assert.equal((await store.task(a))!.due_date, "2026-11-18");
    assert.equal(await store.setOpenTaskDue(u.id, a, "2026-11-18", null), true);
    assert.equal((await store.task(a))!.due_date, null);
    for (const id of [c, d, e, f, g, x, p]) assert.equal(await store.setOpenTaskDue(u.id, id, null, "2026-11-18"), false, "закрыта");
    await store.updateTask(a, { status: "done", done_at: "2026-11-02T08:00:00Z", closed_at: "2026-11-02T08:00:00Z" });
    assert.deepEqual([(await store.task(a))!.done_at, (await store.task(a))!.closed_at], ["2026-11-02T08:00:00Z", "2026-11-02T08:00:00Z"]);
    await store.updateTask(a, { status: "open", done_at: "2026-11-02T08:00:00Z" });
    assert.deepEqual([(await store.task(a))!.done_at, (await store.task(a))!.closed_at], [null, null], "открытая — без отметки");
    await store.updateTask(a, { status: "done" }, AT);
    assert.equal((await store.task(a))!.done_at, AT.toISOString());
    await assert.rejects(store.updateTask(a, { user_id: 5 } as never), /bad field/, "чужие поля не пишутся");
    await store.close();
  });
}

// «Выйти на всех остальных» (dropOtherSessions): на обеих базах закрывает входы человека, кроме своего; чужие не трогает.
for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: выйти на всех остальных — свой вход и чужие входы остаются`, async () => {
    const { store, u } = await setup(open);
    const other = await store.ensureUser("201", "Чужой", TZ);
    for (const k of ["here", "a", "b"]) await store.addSession(`h-${k}`, u.id, k);
    await store.addSession("h-x", other.id, "x");
    assert.equal(await store.dropOtherSessions(u.id, "h-here"), 2);
    assert.deepEqual((await store.sessionsOf(u.id)).map((s) => s.label), ["here"]);
    assert.equal((await store.sessionsOf(other.id)).length, 1);
    assert.equal(await store.dropOtherSessions(u.id, "h-here"), 0);
    await store.close();
  });
}

test("POST /api/tasks/order: ставит порядок своим открытым задачам; пусто, повтор и не числа — 400", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  const add = (title: string) => store.addTask({ user_id: u.id, title, priority: "normal", category: "", due_date: null, notes: "", message_id: null });
  const [a, b] = [await add("А"), await add("Б")];
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}") }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (p: string, body: unknown, token?: string) => {
    const r = await fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, json: (await r.json()) as Record<string, unknown> };
  };
  try {
    const token = (await call("/api/login", { login: "owner", password: "secret-pass-1", label: "test" })).json.token as string;
    assert.equal((await call("/api/tasks/order", { ids: [b, a] })).status, 401);
    const r = await call("/api/tasks/order", { ids: [b, a, 999] }, token);
    assert.equal(r.status, 200);
    assert.equal(r.json.ordered, 2);
    assert.deepEqual([(await store.task(b))!.pos, (await store.task(a))!.pos], [0, 1]);
    const list = (await (await fetch(`${base}/api/tasks`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { id: number; pos: number | null }[];
    assert.deepEqual(list.sort((x, y) => x.id - y.id).map((t) => [t.id, t.pos]), [[a, 1], [b, 0]], "pos уходит клиентам в списке задач");
    assert.equal((await call("/api/tasks/order", { ids: [] }, token)).status, 400);
    assert.equal((await call("/api/tasks/order", { ids: [a, a] }, token)).status, 400);
    assert.equal((await call("/api/tasks/order", { ids: ["x"] }, token)).status, 400);
  } finally {
    server.close();
    await store.close();
  }
});

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: messagesAfter — свои сообщения после id и не позже срока, без импорта`, async () => {
    const store = await open();
    const u = await store.ensureUser("100", "Тест", TZ);
    const other = await store.ensureUser("200", "Другой", TZ);
    const t = (min: number) => new Date(AT.getTime() + min * 60_000);
    const save = (userId: number, source: string, id: string, min: number) =>
      store.saveMessage({ userId, source, sourceId: id, text: id, dayKey: "2026-11-08", at: t(min) }).then((r) => r.message);
    const a = await save(u.id, "telegram", "a", 0);
    const b = await save(u.id, "web", "b", 5);
    await save(other.id, "telegram", "c", 6);
    await save(u.id, "import", "d", 7);
    await save(u.id, "telegram", "e", 40);
    assert.deepEqual((await store.messagesAfter(u.id, a.id, t(30))).map((m) => m.id), [b.id]);
    assert.deepEqual(await store.messagesAfter(u.id, b.id, t(30)), []);
    await store.close();
  });
}

// Несколько отрезков сна за день (07.12.2026): ночь и дневной сон — отдельными сообщениями, сон за сутки — сумма
// (sleepday.ts: GET /api/sleep, metricsWithSleep для итогов и ответов). Отмена сообщения убирает его отрезок.
for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: сон отрезками — ночь и дневной сон складываются, повтор ночи — нет, отмена убирает отрезок`, async () => {
    const { store, u, pipe } = await setup(open, [
      { diary: [{ section: "sleep", text: "Лёг в 1:00, встал в 9:00" }], metrics: [{ key: "sleep_hours", value: 8 }], summary: "s" },
      { diary: [{ section: "sleep", text: "Поспал днём 2 часа" }], metrics: [{ key: "sleep_hours", value: 2 }], summary: "s" },
      { diary: [{ section: "sleep", text: "Вздремнул с 14 до 15:30" }], summary: "s" },
    ]);
    const { sleepRange, metricsWithSleep } = await import("../src/sleepday.ts");
    const day = "2026-11-08";
    await pipe.handle({ user: u, ...msg("лёг в час, встал в 9", "1") });
    const nap = await pipe.handle({ user: u, ...msg("поспал днём 2 часа", "2") });
    await pipe.handle({ user: u, ...msg("вздремнул с 14 до 15:30", "3") });
    let [d] = await sleepRange(store, u.id, day, day);
    assert.equal(d.hours, 11.5, "8 + 2 + 1,5");
    assert.deepEqual(d.segs.map((s) => s.hours).sort((a, b) => a - b), [1.5, 2, 8]);
    const metric = await metricsWithSleep(store, u.id, day, day);
    assert.deepEqual(metric.filter((m) => m.key === "sleep_hours").map((m) => m.value), [11.5], "итогам — одна строка дня, сумма");
    // Ручной отрезок (POST /api/sleep add) и правка одного: другие не трогаются.
    const night = d.segs.find((s) => s.hours === 8)!;
    await store.setDiaryDeleted(night.id!, true);
    await store.addDiary(u.id, day, "sleep", "лёг в 23:00, встал в 7:00", null);
    [d] = await sleepRange(store, u.id, day, day);
    assert.equal(d.hours, 11.5, "8 ч прежней ночи (показатель без записи) равны новой ночи — это она же, не складывается");
    await pipe.undo(u, nap.messageId);
    [d] = await sleepRange(store, u.id, day, day);
    assert.equal(d.hours, 9.5, "дневной сон отменён — 8 + 1,5");
    await store.close();
  });
}

// Уборка списка (шаг 59, решение 87): «Оставить» пишет tasks.kept_at, openTasks его отдаёт, отмена (before) возвращает null.
for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: задача — kept_at (шаг 59) пишется, читается и снимается`, async () => {
    const { store, u } = await setup(open);
    assert.equal(await store.kvGet("schema_version"), String(SCHEMA_VERSION));
    const id = await store.addTask({ user_id: u.id, title: "Давняя", priority: "normal", category: "", due_date: null, notes: "", message_id: null });
    assert.equal((await store.task(id))!.kept_at ?? null, null);
    const at = "2026-12-08T11:20:00.000Z";
    await store.updateTask(id, { kept_at: at });
    assert.equal((await store.task(id))!.kept_at, at);
    assert.equal((await store.openTasks(u.id)).find((t) => t.id === id)!.kept_at, at);
    assert.equal((await store.task(id))!.status, "open", "«Оставить» задачу не закрывает");
    await store.updateTask(id, { kept_at: null });
    assert.equal((await store.task(id))!.kept_at ?? null, null);
    await store.close();
  });
}

// Журнал отмены (группы привычек, шаг 60): laterStatusAction — после сообщения статус строки меняла неотменённая правка (в её
// журнале поле status); if_status — не status; отменённая и более ранняя правка не считаются.
for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: laterStatusAction — только поздние неотменённые правки со статусом`, async () => {
    const { store, u } = await setup(open);
    const msg = async (n: number) => (await store.saveMessage({ userId: u.id, source: "panel", sourceId: `s${n}`, text: "x", dayKey: "2026-12-09", at: AT })).message.id;
    const [m1, m2, m3] = [await msg(1), await msg(2), await msg(3)];
    await store.logAction(u.id, m1, "edit", "habit_groups", 7, { if_status: "deleted", status: "active", members: null });
    assert.equal(await store.laterStatusAction("habit_groups", 7, m1), false, "своя правка — не поздняя");
    await store.logAction(u.id, m2, "edit", "habit_groups", 7, { if_status: "active", title: "Утро" });
    assert.equal(await store.laterStatusAction("habit_groups", 7, m1), false, "if_status — не status");
    await store.logAction(u.id, m3, "edit", "habit_groups", 8, { status: "deleted" });
    assert.equal(await store.laterStatusAction("habit_groups", 7, m1), false, "другая строка");
    await store.logAction(u.id, m3, "edit", "habit_groups", 7, { if_status: "active", status: "deleted", members: "[]" });
    assert.equal(await store.laterStatusAction("habit_groups", 7, m1), true);
    assert.equal(await store.laterStatusAction("habits", 7, m1), false, "другая таблица");
    for (const a of await store.actionsOf(m3)) await store.markUndone(a.id);
    assert.equal(await store.laterStatusAction("habit_groups", 7, m1), false, "отменённая правка не считается");
    await store.close();
  });
}

// Журнал отмены (отметки-следствия, каталог 08): laterMarkAction — после сообщения отметку этой привычки за этот день трогала
// неотменённая правка, сверка по привычке и дню, не по номеру строки (снятая строка — по записи журнала); dayMark — строка дня.
for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: laterMarkAction и dayMark — отметка дня по привычке и дню, не по номеру строки`, async () => {
    const { store, u } = await setup(open);
    const msg = async (n: number) => (await store.saveMessage({ userId: u.id, source: "panel", sourceId: `m${n}`, text: "x", dayKey: "2026-12-09", at: AT })).message.id;
    const h = await store.addHabit({ user_id: u.id, title: "Вода", days: "1234567", times: "[]", start_date: "2026-12-01", end_date: null, message_id: null });
    const h2 = await store.addHabit({ user_id: u.id, title: "Сок", days: "1234567", times: "[]", start_date: "2026-12-01", end_date: null, message_id: null });
    const [m1, m2, m3] = [await msg(1), await msg(2), await msg(3)];
    const day = "2026-12-08";
    await store.markHabit(h, day, "done", m1);
    const row = (await store.dayMark(h, day))!;
    assert.equal(row.status, "done");
    assert.equal(await store.dayMark(h, "2026-12-07"), undefined);
    await store.logAction(u.id, m1, "mark", "habit_marks", row.id, null);
    assert.equal(await store.laterMarkAction(h, day, m1), false, "своя правка — не поздняя");
    // Позже: сняли (строки нет, журнал помнит её), поставили заново — новая строка.
    await store.deleteMark(row.id);
    await store.logAction(u.id, m2, "mark", "habit_marks", row.id, row);
    assert.equal(await store.laterMarkAction(h, day, m1), true, "снятая строка — по записи журнала");
    assert.equal(await store.laterMarkAction(h, "2026-12-07", m1), false, "другой день");
    assert.equal(await store.laterMarkAction(h2, day, m1), false, "другая привычка");
    for (const a of await store.actionsOf(m2)) await store.markUndone(a.id);
    assert.equal(await store.laterMarkAction(h, day, m1), false, "отменённая правка не считается");
    await store.markHabit(h, day, "skipped", m3);
    await store.logAction(u.id, m3, "mark", "habit_marks", (await store.dayMark(h, day))!.id, null);
    assert.equal(await store.laterMarkAction(h, day, m1), true, "новая строка дня");
    assert.equal(await store.laterMarkAction(h, day, m3), false);
    await store.close();
  });
}
