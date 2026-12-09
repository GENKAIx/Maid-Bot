import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { exportJson } from "../src/backup.ts";
import { Store, WIPED_LABEL } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { RANGE_MAX_DAYS } from "../src/habits.ts";
import { Pipeline, TRASH_DAYS } from "../src/pipeline.ts";
import { addDays, dayKey } from "../src/time.ts";

// Привычки в корзине (шаг 58, 05.12.2026): удалённая (stopped) лежит в корзине TRASH_DAYS дней (deleted_at), «Вернуть» — со всеми
// отметками, «Удалить навсегда» и ночная уборка стирают название (purged); стёртую не вернуть и не отметить (409), в копию удалённая
// не идёт. И сетка за промежуток (GET /api/habits from/to/all), created_at у завершённых.

const TZ = "Europe/Moscow";
const DAY = 86_400_000;
const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

async function api(store: Store) {
  const u0 = await store.ensureUser("100", "Тест", TZ);
  await store.updateUser(u0.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  const pipeline = new Pipeline(store, async () => "{}");
  const server = createApi({ store, pipeline }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let token = "";
  const call = async <T = Record<string, unknown>>(method: "GET" | "POST", path: string, body?: unknown) => {
    const r = await fetch(base + path, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, json: (await r.json()) as T };
  };
  token = (await call<{ token: string }>("POST", "/api/login", { login: "owner", password: "secret-pass-1", label: "test" })).json.token;
  return { u: (await store.user(u0.id))!, pipeline, call, close: () => new Promise<void>((ok) => server.close(() => ok())) };
}

interface TrashHabit { id: number; title: string; start_date: string; end_date: string | null; finished_at: string | null; deleted_at: string }
interface Grid { month: string; habits: { id: number; days: { day: string; status: string | null }[] }[]; finished: { id: number; created_at: string }[] }

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: удалённая привычка — в корзине; «Вернуть» и отмена — со всеми отметками, из корзины уходит`, async () => {
    const store = await open();
    const { u, pipeline, call, close } = await api(store);
    const today = dayKey(new Date(), TZ);
    try {
      const id = await store.addHabit({ user_id: u.id, title: "Бег", days: "1234567", times: "[]", start_date: addDays(today, -5), end_date: null, message_id: null });
      for (const n of [-3, -2, -1]) await store.markHabit(id, addDays(today, n), "done", null);
      const marks = async () => (await store.marksOf(u.id, addDays(today, -10), today)).filter((m) => m.habit_id === id).length;
      const trash = async () => (await call<{ habits: TrashHabit[] }>("GET", "/api/trash")).json.habits;
      const before = Date.now();

      const del = await call<{ status: string; deleted_at: string; undo: number }>("POST", `/api/habits/${id}`, { status: "stopped" });
      assert.equal(del.status, 200);
      assert.equal(del.json.status, "stopped");
      assert.ok(Date.parse(del.json.deleted_at) >= before - 1000, "deleted_at — сейчас");
      let bin = await trash();
      assert.deepEqual(bin.map((h) => [h.id, h.title, h.start_date, h.end_date, h.finished_at]), [[id, "Бег", addDays(today, -5), null, null]]);
      assert.equal(bin[0].deleted_at, del.json.deleted_at);
      // Удалённую (в корзине) не отметить и в копию не взять — ни её, ни отметок.
      assert.equal((await call("POST", `/api/habits/${id}/mark`, {})).status, 409);
      const copy = await exportJson(store, u.id);
      assert.ok(!copy.habits.some((h) => h.id === id) && !copy.habit_marks.some((m) => Number(m.habit_id) === id), "в копии нет удалённой");

      // Отмена удаления («Отменить» под заметкой) — снова идёт, deleted_at пуст, из корзины ушла.
      await pipeline.undo(u, del.json.undo);
      assert.deepEqual([(await store.habit(id))!.status, (await store.habit(id))!.deleted_at ?? null], ["active", null]);
      assert.equal((await trash()).length, 0);

      // Снова удалить и «Вернуть» из корзины (status active) — отметки на месте.
      await call("POST", `/api/habits/${id}`, { status: "stopped" });
      assert.equal((await trash()).length, 1);
      const back = await call<{ status: string; deleted_at: string | null }>("POST", `/api/habits/${id}`, { status: "active" });
      assert.deepEqual([back.status, back.json.status, back.json.deleted_at], [200, "active", null]);
      assert.equal(await marks(), 3);
      assert.equal((await trash()).length, 0);
      assert.ok((await exportJson(store, u.id)).habits.some((h) => h.id === id), "вернули — снова в копии");
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: «Удалить навсегда» — purged, название и подписи стёрты; стёртую не вернуть, не отметить, не отложить (409)`, async () => {
    const store = await open();
    const { u, pipeline, call, close } = await api(store);
    const today = dayKey(new Date(), TZ);
    try {
      const id = await store.addHabit({ user_id: u.id, title: "Тайная привычка", days: "1234567", times: "[]", start_date: addDays(today, -5), end_date: null, message_id: null });
      const keep = await store.addHabit({ user_id: u.id, title: "Другая", days: "1234567", times: "[]", start_date: addDays(today, -5), end_date: null, message_id: null });
      await call("POST", `/api/habits/${id}/mark`, { day: addDays(today, -1) });
      const unmark = await call<{ undo: number }>("POST", `/api/habits/${id}/unmark`, { day: addDays(today, -1) });
      await call("POST", `/api/habits/${id}/mark`, { day: addDays(today, -2) });
      await store.addReminder(u.id, "habit", id, new Date(Date.now() + DAY), "Тайная привычка?");
      const del = await call<{ undo: number }>("POST", `/api/habits/${id}`, { status: "stopped" });
      await call("POST", `/api/habits/${keep}`, { status: "stopped" });

      assert.equal((await call("POST", "/api/trash/purge", {})).status, 400);
      const r = await call<Record<string, number>>("POST", "/api/trash/purge", { habits: [id] });
      assert.equal(r.status, 200);
      assert.deepEqual(r.json, { tasks: 0, events: 0, notes: 0, dates: 0, habits: 1, habit_groups: 0 });
      const h = (await store.habit(id))!;
      assert.deepEqual([h.status, h.title], ["purged", ""]);
      assert.deepEqual((await call<{ habits: TrashHabit[] }>("GET", "/api/trash")).json.habits.map((x) => x.id), [keep], "в корзине — невыбранная");
      assert.equal((await store.message(del.json.undo))!.text, WIPED_LABEL, "подпись удаления стёрта");
      assert.equal((await store.message(unmark.json.undo))!.text, WIPED_LABEL, "подпись снятой отметки стёрта");
      assert.ok(!JSON.stringify(await exportJson(store, u.id)).includes("Тайная"));
      assert.equal((await store.pendingReminders("habit", id)).length, 0, "отложенный вопрос снят");
      assert.equal((await store.driver.all<{ text: string }>("SELECT text FROM reminders WHERE ref_kind = 'habit' AND ref_id = ?", [id]))[0].text, "");

      // Старые кнопки и «Отменить» не воскрешают.
      for (const [path, body] of [[`/api/habits/${id}`, { status: "active" }], [`/api/habits/${id}`, { reopen: true }], [`/api/habits/${id}`, { title: "Снова" }],
        [`/api/habits/${id}/mark`, {}], [`/api/habits/${id}/unmark`, { day: addDays(today, -2) }], [`/api/habits/${id}/snooze`, { in: 30 }]] as const) {
        const res = await call<{ error?: string }>("POST", path, body);
        assert.equal(res.status, 409, path);
      }
      assert.equal((await call("GET", `/api/habits/${id}/snooze`)).status, 409);
      assert.equal((await call("GET", `/api/habits/${id}/stats`)).status, 404);
      assert.equal(await pipeline.markHabit(u, id, today, "done"), "Этой привычки больше нет.", "кнопка в Telegram и push");
      assert.equal(await pipeline.undo(u, del.json.undo), "Нечего отменять.");
      assert.deepEqual([(await store.habit(id))!.status, (await store.habit(id))!.title], ["purged", ""]);
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: ночная уборка стирает привычку, пролежавшую в корзине дольше ${TRASH_DAYS} дней`, async () => {
    const store = await open();
    const u = await store.ensureUser("1", "А", TZ);
    const add = (title: string) => store.addHabit({ user_id: u.id, title, days: "1234567", times: "[]", start_date: "2026-11-01", end_date: null, message_id: null });
    const old = await add("Давняя"), fresh = await add("Свежая"), live = await add("Живая");
    await store.updateHabit(old, { status: "stopped" });
    await store.updateHabit(fresh, { status: "stopped" });
    // Повтор удаления срок не сдвигает: deleted_at остаётся первым.
    const first = (await store.habit(fresh))!.deleted_at;
    await store.updateHabit(fresh, { status: "stopped", title: "Свежая" });
    assert.equal((await store.habit(fresh))!.deleted_at, first);
    await store.driver.run("UPDATE habits SET deleted_at = ? WHERE id = ?", [new Date(Date.now() - 20 * DAY).toISOString(), old]);

    const r = await store.wipeOldTrash(new Date(Date.now() - TRASH_DAYS * DAY).toISOString());
    assert.equal(r.habits, 1);
    const rows = (await store.allHabits(u.id)).map((h) => [h.title, h.status]);
    assert.deepEqual(rows, [["", "purged"], ["Свежая", "stopped"], ["Живая", "active"]]);
    assert.deepEqual((await store.trashHabits(u.id, new Date(Date.now() - TRASH_DAYS * DAY).toISOString())).map((h) => h.id), [fresh]);
    assert.ok(live);
    await store.close();
  });

  test(`${kind}: сетка за промежуток (from/to, from=all), проверка ввода; created_at у завершённых`, async () => {
    const store = await open();
    const { u, call, close } = await api(store);
    const today = dayKey(new Date(), TZ);
    try {
      const a = await store.addHabit({ user_id: u.id, title: "А", days: "1234567", times: "[]", start_date: addDays(today, -100), end_date: null, message_id: null });
      await store.addHabit({ user_id: u.id, title: "Б", days: "1234567", times: "[]", start_date: addDays(today, -10), end_date: null, message_id: null });
      // Завершённая с самым ранним началом в «Всё» не считается.
      const fin = await store.addHabit({ user_id: u.id, title: "Курс", days: "1234567", times: "[]", start_date: addDays(today, -400), end_date: addDays(today, -300), message_id: null });
      await store.markHabit(a, addDays(today, -50), "done", null);

      const from = addDays(today, -89);
      const g = await call<Grid>("GET", `/api/habits?from=${from}&to=${today}`);
      assert.equal(g.status, 200);
      assert.equal(g.json.month, today.slice(0, 7));
      assert.equal(g.json.habits.length, 2);
      for (const h of g.json.habits) assert.equal(h.days.length, 90);
      assert.equal(g.json.habits[0].days[0].day, from);
      assert.equal(g.json.habits.find((h) => h.id === a)!.days.find((d) => d.day === addDays(today, -50))!.status, "done");

      const all = await call<Grid>("GET", `/api/habits?from=all&to=${today}`);
      assert.equal(all.status, 200);
      assert.equal(all.json.habits[0].days[0].day, addDays(today, -100), "с начала самой ранней идущей");
      assert.equal(all.json.habits[0].days.length, 101);

      const created = (await store.habit(fin))!.created_at!;
      assert.deepEqual(all.json.finished.map((f) => [f.id, f.created_at]), [[fin, created]]);
      assert.ok(created);

      // Месяц — как раньше.
      const mo = await call<Grid>("GET", `/api/habits?month=${today.slice(0, 7)}`);
      assert.equal(mo.json.habits[0].days[0].day, `${today.slice(0, 7)}-01`);

      for (const q of [`from=${today}`, `to=${today}`, `from=${today}&to=${addDays(today, -1)}`, `from=x&to=${today}`, `from=${from}&to=2026-13-01`,
        `from=${addDays(today, -RANGE_MAX_DAYS - 1)}&to=${today}`]) {
        const r = await call<{ error: string }>("GET", `/api/habits?${q}`);
        assert.equal(r.status, 400, q);
      }
      assert.equal((await call("GET", `/api/habits?from=${addDays(today, -RANGE_MAX_DAYS)}&to=${today}`)).status, 200, "ровно предел — можно");
    } finally {
      await close();
      await store.close();
    }
  });
}

test("шаг 58 базы: удалённые раньше привычки получают deleted_at «сейчас» — в корзине, а не стёрты первой же ночью", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "maid-ht-")), "maid.sqlite");
  const old = await Store.open(file, { upTo: 57 }); // база до шага 58 (шаг 59 — tasks.kept_at, шаг 60 — группы привычек)
  const u = await old.ensureUser("1", "А", TZ);
  // Строки — прямо в базу: addHabit нынешнего кода пишет столбцы шага 60, которых в старой базе ещё нет.
  const put = async (title: string) => Number((await old.driver.all<{ id: number }>(
    "INSERT INTO habits (user_id, title, days, times, start_date, status, created_at) VALUES (?, ?, '1234567', '[]', '2026-01-01', 'active', ?) RETURNING id", [u.id, title, new Date().toISOString()]))[0].id);
  const gone = await put("Старая удалённая");
  const live = await put("Живая");
  await old.driver.run("UPDATE habits SET status = 'stopped' WHERE id = ?", [gone]);
  await old.close();
  const store = await Store.open(file);
  assert.ok((await store.habit(gone))!.deleted_at, "удалённая — в корзине");
  assert.equal((await store.habit(live))!.deleted_at ?? null, null);
  assert.equal((await store.wipeOldTrash(new Date(Date.now() - TRASH_DAYS * DAY).toISOString())).habits, 0);
  assert.deepEqual((await store.trashHabits(u.id, new Date(Date.now() - TRASH_DAYS * DAY).toISOString())).map((h) => h.title), ["Старая удалённая"]);
  await store.close();
});
