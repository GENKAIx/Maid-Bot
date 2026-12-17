import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import * as webpush from "web-push";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { Pipeline } from "../src/pipeline.ts";
import { Push } from "../src/push.ts";
import { leadText, planEventReminders, remindPlan, remindText, Scheduler } from "../src/scheduler.ts";
import { addDays, dayKey } from "../src/time.ts";

// «Когда напоминать о событиях»: несколько напоминаний о плане — в начале дня, за N минут, в момент начала.

async function setup() {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "UTC" });
  return { store, u };
}
const pending = async (store: Store, id: number) =>
  (await store.pendingReminders("event", id)).map((r) => [r.due_at.slice(11, 16), r.text]).sort();

test("remind: разбор и запись настройки", () => {
  assert.deepEqual(remindPlan({ event_reminders: "", event_lead_min: 30 }), [30, 0]); // старые пользователи — как было + в момент
  assert.deepEqual(remindPlan({ event_reminders: "day,60,5,0", event_lead_min: 60 }), ["day", 60, 5, 0]);
  assert.deepEqual(remindPlan({ event_reminders: "off", event_lead_min: 60 }), []);
  assert.equal(remindText("0,5,day,5,60,99999,x"), "day,60,5,0");
  assert.equal(remindText("off"), "off");
  assert.equal(leadText(5), "5 мин");
  assert.equal(leadText(60), "1 ч");
  assert.equal(leadText(150), "2 ч 30 мин");
  assert.equal(leadText(2880), "2 дн.");
});

test("remind: в начале дня, за час, за 5 минут и в момент события; прошедшие пропускаются", async () => {
  const { store, u } = await setup();
  const day = "2030-05-10";
  const me = { ...(await store.user(u.id))!, event_reminders: "day,60,5,0", morning_time: "07:00" };
  const id = await store.addEvent({ user_id: u.id, title: "Позвонить", date_iso: day, time: "12:00", end_time: null, details: "", domain: "", message_id: null });
  await planEventReminders(store, me, (await store.event(id))!, new Date(`${day}T11:30:00Z`));
  assert.deepEqual(await pending(store, id), [["11:55", "⏰ Через 5 мин: 12:00 — Позвонить"], ["12:00", "⏰ Пора: 12:00 — Позвонить"]]);
  const id2 = await store.addEvent({ user_id: u.id, title: "Обед", date_iso: day, time: "13:00", end_time: null, details: "", domain: "", message_id: null });
  await planEventReminders(store, me, (await store.event(id2))!, new Date(`${day}T00:00:00Z`));
  assert.deepEqual((await pending(store, id2)).map((x) => x[0]), ["07:00", "12:00", "12:55", "13:00"]);
  assert.match((await pending(store, id2))[0][1], /^📅 Сегодня: 13:00 — Обед/);
  // План раньше начала дня — «в начале дня» не ставится.
  const id3 = await store.addEvent({ user_id: u.id, title: "Рано", date_iso: day, time: "06:00", end_time: null, details: "", domain: "", message_id: null });
  await planEventReminders(store, me, (await store.event(id3))!, new Date(`${day}T00:00:00Z`));
  assert.deepEqual((await pending(store, id3)).map((x) => x[0]), ["05:00", "05:55", "06:00"]);
});

test("remind: смена настройки перекладывает напоминания будущих планов (и туда-обратно)", async () => {
  const { store, u } = await setup();
  const keys = { ...webpush.generateVAPIDKeys(), subject: "mailto:test@example.com" };
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}"), push: new Push(store, keys) }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, body: unknown, token?: string) => {
    const r = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
  };
  try {
    const { json: { token } } = await call("/api/login", { login: "owner", password: "secret-pass-1" });
    const day = addDays(dayKey(new Date(), "UTC"), 3);
    const id = await store.addEvent({ user_id: u.id, title: "Врач", date_iso: day, time: "15:00", end_time: null, details: "", domain: "", message_id: null });
    await planEventReminders(store, (await store.user(u.id))!, (await store.event(id))!, new Date());
    assert.deepEqual((await pending(store, id)).map((x) => x[0]), ["14:00", "15:00"]); // по умолчанию: за час и в момент

    const me = (await call("/api/settings", { event_reminders: "5,day" }, token)).json;
    assert.equal(me.event_reminders, "day,5");
    assert.deepEqual((await pending(store, id)).map((x) => x[0]), [me.morning_time, "14:55"]);

    await call("/api/settings", { event_reminders: "off" }, token);
    assert.deepEqual(await pending(store, id), []);
    await call("/api/settings", { event_reminders: "60,0" }, token); // отменённые на те же моменты оживают
    assert.deepEqual((await pending(store, id)).map((x) => x[0]), ["14:00", "15:00"]);

    assert.equal((await call("/api/settings", { event_reminders: "завтра" }, token)).status, 400);

    // Вечерний итог — только до полуночи: после 00:00 был бы итог только что наступившего дня.
    assert.equal((await call("/api/settings", { evening_time: "00:15" }, token)).status, 400);
    assert.equal((await call("/api/settings", { evening_time: "11:59" }, token)).status, 400);
    assert.equal((await call("/api/settings", { evening_time: "23:55" }, token)).json.evening_time, "23:55");
    // Когда спрашивать про привычки: по умолчанию 12:00 и 23:00, второй — позже первого.
    const h0 = (await call("/api/settings", {}, token)).json;
    assert.deepEqual([h0.habit_first, h0.habit_last], ["12:00", "23:00"]);
    const h1 = (await call("/api/settings", { habit_first: "10:30", habit_last: "22:15" }, token)).json;
    assert.deepEqual([h1.habit_first, h1.habit_last], ["10:30", "22:15"]);
    assert.equal((await call("/api/settings", { habit_last: "10:00" }, token)).status, 400);
    assert.equal((await call("/api/settings", { habit_first: "25:00" }, token)).status, 400);
  } finally {
    server.close();
  }
});

test("шаг 12 базы: ночное время вечернего итога переводится на 23:55, вечернее не трогается", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "maid-eve-")), "db.sqlite");
  let store = await Store.open(file);
  const a = await store.ensureUser("1", "А", "Europe/Moscow");
  const b = await store.ensureUser("2", "Б", "Europe/Moscow");
  await store.updateUser(a.id, { evening_time: "00:15" });
  await store.updateUser(b.id, { evening_time: "21:30" });
  // Как до шага 12: и столбцов шагов 13, 15, 16, 18 и 19 ещё нет.
  await store.driver.exec("ALTER TABLE users DROP COLUMN habit_first; ALTER TABLE users DROP COLUMN habit_last; ALTER TABLE notices DROP COLUMN kind; ALTER TABLE habit_marks DROP COLUMN amount; ALTER TABLE habit_marks DROP COLUMN unit; ALTER TABLE dates DROP COLUMN closed_at; " +
    "ALTER TABLE users DROP COLUMN maid_hair; ALTER TABLE users DROP COLUMN maid_eyes; " +
    "ALTER TABLE users DROP COLUMN address; ALTER TABLE users DROP COLUMN city; ALTER TABLE users DROP COLUMN wake; ALTER TABLE users DROP COLUMN bed; ALTER TABLE users DROP COLUMN ask; ALTER TABLE users DROP COLUMN weather_rain; " +
    "ALTER TABLE sessions DROP COLUMN client; ALTER TABLE sessions DROP COLUMN version; ALTER TABLE messages DROP COLUMN llm_calls; ALTER TABLE messages DROP COLUMN route;" +
    " ALTER TABLE users DROP COLUMN plan; ALTER TABLE users DROP COLUMN access_until; ALTER TABLE users DROP COLUMN tg_user_id; ALTER TABLE users DROP COLUMN sub_charge_id; ALTER TABLE users DROP COLUMN sub_canceled; ALTER TABLE users DROP COLUMN trial_len_days; ALTER TABLE users DROP COLUMN frozen_at; ALTER TABLE admin_log DROP COLUMN reason;");
  // Шаг 39 (habits.finished_at) — миграция добавит снова.
  await store.driver.exec("ALTER TABLE habits DROP COLUMN finished_at; ALTER TABLE users DROP COLUMN is_test; ALTER TABLE users DROP COLUMN quiet_hours; ALTER TABLE users DROP COLUMN steps_goal; ALTER TABLE users DROP COLUMN weight_goal; ALTER TABLE users DROP COLUMN app_kinds; ALTER TABLE activity DROP COLUMN hours_json; ALTER TABLE users DROP COLUMN tour_seen; ALTER TABLE habits DROP COLUMN every; ALTER TABLE habits DROP COLUMN every_from; ALTER TABLE diary DROP COLUMN deleted_at; ALTER TABLE tasks DROP COLUMN pos; ALTER TABLE habits DROP COLUMN per_day; ALTER TABLE habit_marks DROP COLUMN count; ALTER TABLE habit_marks DROP COLUMN stamps; ALTER TABLE users DROP COLUMN backup_every; ALTER TABLE users DROP COLUMN delete_at; ALTER TABLE drawings DROP COLUMN file; ALTER TABLE users DROP COLUMN letters; ALTER TABLE users DROP COLUMN weather_morning; ALTER TABLE events DROP COLUMN remind; ALTER TABLE habits DROP COLUMN deleted_at; ALTER TABLE tasks DROP COLUMN kept_at; ALTER TABLE habits DROP COLUMN group_id; ALTER TABLE habits DROP COLUMN group_pos; ALTER TABLE habits DROP COLUMN own_days; ALTER TABLE habits DROP COLUMN own_remind;");
  await store.driver.exec("ALTER TABLE notices DROP COLUMN event_id; ALTER TABLE notices DROP COLUMN event_date;");
  await store.kvSet("schema_version", "11");
  await store.close();
  store = await Store.open(file);
  assert.equal((await store.user(a.id))!.evening_time, "23:55");
  assert.equal((await store.user(b.id))!.evening_time, "21:30");
  // Шаг 13: у старых пользователей привычки спрашиваются в 12:00 и 23:00.
  assert.deepEqual([(await store.user(a.id))!.habit_first, (await store.user(a.id))!.habit_last], ["12:00", "23:00"]);
  await store.close();
});

// 01.12.2026: «Купить крем для рук» отметили вручную, а «⏰ Пора» о нём всё равно висело. Отметка снимает ждущие напоминания,
// но и при отправке планировщик сверяет план: закрытый (сделан, отменён, удалён, стал задачей) — напоминание не уходит.
test("remind: «⏰ Пора» о плане, который уже отметили, не отправляется", async () => {
  const { store, u } = await setup();
  const day = "2030-05-10";
  const sent: string[] = [];
  const sch = new Scheduler(store, null, async (_u, text) => void sent.push(text));
  const add = (title: string) => store.addEvent({ user_id: u.id, title, date_iso: day, time: "17:00", end_time: null, details: "", domain: "", message_id: null });
  const open = await add("Открытый");
  const ids: number[] = [];
  for (const [title, status] of [["Крем", "done"], ["Кино", "cancelled"], ["Удалён", "deleted"], ["Задачей", "tasked"]] as const) {
    const id = await add(title);
    await store.updateEvent(id, { status });
    ids.push(id);
  }
  // Напоминания остались ждать (путь без cancelReminders) — как будто отметку не сняла.
  for (const id of [open, ...ids]) await store.addReminder(u.id, "event", id, new Date(`${day}T17:00:00Z`), `⏰ Пора: 17:00 — ${(await store.event(id))!.title}`);
  await store.addReminder(u.id, "event", 999_999, new Date(`${day}T17:00:00Z`), "⏰ Пора: 17:00 — Нет такого");
  await sch.tick(new Date(`${day}T17:00:30Z`));
  assert.deepEqual(sent.filter((t) => t.startsWith("⏰")), ["⏰ Пора: 17:00 — Открытый"]);
  for (const id of ids) assert.deepEqual(await store.pendingReminders("event", id), [], "закрытый план: напоминание снято, а не ждёт");
  await store.close();
});
