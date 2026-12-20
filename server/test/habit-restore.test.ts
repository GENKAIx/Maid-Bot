import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { todayJson } from "../src/api/today.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { isoWeekday } from "../src/habits.ts";
import { Pipeline } from "../src/pipeline.ts";
import { Scheduler } from "../src/scheduler.ts";
import { addDays, dayKey, zonedToUtc } from "../src/time.ts";

// Панель дел ⏰ и ряд «Вчера» панели привычки (решение 80, вариант В ревью docs/review/ревью-входящие-вопросы-привычек-2026-12-07.html):
// /mark отдаёт undo; POST /api/habits/:id/restore {day, undo, seen} — «↩» своей отметки: возвращает прежнюю строку дня (и минус
// полуночи), а если день с тех пор поменяли в другом месте — 409 без записи (каталог 01). /api/today — habits_yesterday.

const TZ = "Europe/Moscow";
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

type Marked = { text: string; count: number; need: number; status: "done" | "skipped" | null; undo: number | null };
type YRow = { id: number; title: string; need: number; status: string | null; count: number; auto: boolean };

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: «↩» вчерашней отметки возвращает минус полуночи; habits_yesterday видит его как auto`, async () => {
    const store = await open();
    const { u, call, close } = await api(store);
    const today = dayKey(new Date(), TZ);
    const Y = addDays(today, -1);
    try {
      const id = await store.addHabit({ user_id: u.id, title: "Зарядка", days: "1234567", times: "[]", start_date: addDays(today, -10), end_date: null, message_id: null });
      await store.markHabit(id, Y, "skipped", null); // минус, поставленный в полночь
      const yOf = async () => (await call<{ habits_yesterday: YRow[]; habits: { id: number; yesterday: string }[] }>("GET", "/api/today")).json;
      assert.deepEqual((await yOf()).habits_yesterday, [{ id, title: "Зарядка", need: 1, status: "skipped", count: 0, auto: true }]);
      // seen с минусом: «не отмечено» — отказ, «пропуск, 0» — то, что видел человек, проходит.
      assert.equal((await call("POST", `/api/habits/${id}/mark`, { day: Y, status: "done", seen: { status: null, count: 0 } })).status, 409);
      const r = await call<Marked>("POST", `/api/habits/${id}/mark`, { day: Y, status: "done", seen: { status: "skipped", count: 0 } });
      assert.equal(r.status, 200);
      assert.ok(r.json.undo, "отметка записана — есть номер для «↩»");
      assert.equal((await yOf()).habits_yesterday[0].status, "done");
      const back = await call<{ status: string | null; count: number; auto: boolean }>("POST", `/api/habits/${id}/restore`, { day: Y, undo: r.json.undo, seen: { status: r.json.status, count: r.json.count } });
      assert.equal(back.status, 200);
      assert.deepEqual([back.json.status, back.json.count, back.json.auto], ["skipped", 0, true]);
      const row = (await store.marksOf(u.id, Y, Y)).find((x) => x.habit_id === id)!;
      assert.deepEqual([row.status, row.message_id], ["skipped", null], "вернулся именно минус полуночи");
      const t = await yOf();
      assert.equal(t.habits_yesterday[0].auto, true);
      assert.equal(t.habits.find((h) => h.id === id)?.yesterday, "none", "вчера снова можно спасти");
      // Тот же номер второй раз — отменять нечего.
      assert.equal((await call("POST", `/api/habits/${id}/restore`, { day: Y, undo: r.json.undo, seen: { status: "skipped", count: 0 } })).status, 409);
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: вчерашние 1/2 доступны при отбое до и после полуночи, «↩» возвращает этот шаг за тот же день`, async () => {
    const store = await open();
    const { u, call, close } = await api(store);
    const today = dayKey(new Date(), TZ), y = addDays(today, -1), older = addDays(today, -2);
    try {
      const late = await store.ensureUser("200", "Поздний отбой", TZ);
      const setup = async (user_id: number, bed: string) => {
        await store.updateUser(user_id, { quiet_hours: 1, bed, wake: 7 * 60 });
        const id = await store.addHabit({ user_id, title: "Вода", days: "1234567", times: '["23:30"]', start_date: older, end_date: null, message_id: null, per_day: 2 });
        await store.stepMark(id, older, 1, 2, null);
        await store.stepMark(id, y, 1, 2, null);
        return id;
      };
      const id = await setup(u.id, "23:00"), other = await setup(late.id, "01:00");
      const sent: number[] = [];
      const sch = new Scheduler(store, null, async (user, _text, _emotion, _buttons, kind) => {
        if (kind === "habit") sent.push(user.id);
      });
      await sch.tick(zonedToUtc(y, "23:30", TZ));
      await sch.tick(zonedToUtc(today, "00:01", TZ));
      await sch.tick(zonedToUtc(today, "07:00", TZ));
      assert.deepEqual(sent, [late.id], "в тихие часы письма нет, утром вчерашний вопрос уже не рассылается");
      const read = async () => (await call<{ habits_yesterday: YRow[]; habits: { id: number; count: number }[] }>("GET", "/api/today")).json;
      const partial = { id, title: "Вода", need: 2, status: null, count: 1, auto: false };
      assert.deepEqual((await read()).habits_yesterday, [partial]);
      assert.deepEqual((await todayJson(store, (await store.user(late.id))!)).habits_yesterday, [{ ...partial, id: other }]);

      const next = await call<Marked>("POST", `/api/habits/${id}/mark`, { day: y, step: 1, seen: { status: null, count: 1 } });
      assert.ok(next.json.undo);
      assert.deepEqual((await read()).habits_yesterday, [{ ...partial, status: "done", count: 2 }]);
      const back = await call("POST", `/api/habits/${id}/restore`, { day: y, undo: next.json.undo, seen: { status: "done", count: 2 } });
      assert.equal(back.status, 200);
      const day = await read();
      assert.deepEqual(day.habits_yesterday, [partial]);
      assert.equal(day.habits[0].count, 0, "сегодняшние повторы отдельно");
      const history = (await call<{ habits: YRow[] }>("GET", `/api/day?day=${older}`)).json.habits[0];
      assert.deepEqual([history.status, history.count, history.need], [null, 1, 2], "позавчерашние 1/2 остались в истории");
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: habits_yesterday передаёт настройки вопросов, даже если сегодня у группы выходной`, async () => {
    const store = await open();
    const { u, call, close } = await api(store);
    const y = addDays(dayKey(new Date(), TZ), -1), days = String(isoWeekday(y));
    try {
      const g = await store.addHabitGroup({ user_id: u.id, title: "Утро", days, remind: "together" });
      const base = { user_id: u.id, days, times: "[]", start_date: y, end_date: null, message_id: null, per_day: 2 };
      const together = await store.addHabit({ ...base, title: "Вода", group_id: g });
      const quiet = await store.addHabit({ ...base, title: "Чай", quiet: 1 });
      const own = await store.addHabit({ ...base, title: "Кофе", group_id: g, own_remind: 1 });
      for (const id of [together, quiet, own]) await store.stepMark(id, y, 1, 2, null);
      const read = async () => (await call<{ habits_yesterday: (YRow & { quiet?: number; in_letter?: boolean; group_id?: number })[] }>("GET", "/api/today")).json.habits_yesterday;
      const rows = await read();
      assert.deepEqual(rows.map(h => [h.id, h.count, h.quiet, h.in_letter, h.group_id]), [
        [together, 1, undefined, true, g], [quiet, 1, 1, undefined, undefined], [own, 1, undefined, undefined, undefined],
      ]);
      await store.updateUser(u.id, { letters: "habit:off" });
      assert.deepEqual((await read()).map(h => h.quiet), [1, 1, 1]);
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: «↩» после отметки в другом месте — 409, чужая отметка на месте; ×N — откат одного шага; чужой номер — 409`, async () => {
    const store = await open();
    const { u, pipeline, call, close } = await api(store);
    const today = dayKey(new Date(), TZ);
    const Y = addDays(today, -1);
    const statusOf = async (id: number, day: string) => (await store.marksOf(u.id, day, day)).find((x) => x.habit_id === id)?.status ?? null;
    try {
      const id = await store.addHabit({ user_id: u.id, title: "Бег", days: "1234567", times: "[]", start_date: addDays(today, -10), end_date: null, message_id: null });
      const r = await call<Marked>("POST", `/api/habits/${id}/mark`, { day: Y, status: "done", seen: { status: null, count: 0 } });
      // Потом на телефоне (сайт) поменяли на «пропуск» — старый «↩» в панели не переписывает.
      await pipeline.markHabit(u, id, Y, "skipped", "web");
      const old = await call<{ error: string }>("POST", `/api/habits/${id}/restore`, { day: Y, undo: r.json.undo, seen: { status: "done", count: 1 } });
      assert.equal(old.status, 409);
      assert.match(old.json.error, /в другом месте/);
      assert.equal(await statusOf(id, Y), "skipped", "отметка, сделанная где-то ещё, осталась");

      // ×N: два шага, «↩» второго — снова 1 из 3.
      const water = await store.addHabit({ user_id: u.id, title: "Вода", days: "1234567", times: "[]", start_date: addDays(today, -10), end_date: null, message_id: null, per_day: 3 });
      await call("POST", `/api/habits/${water}/mark`, { day: today, step: 1, seen: { status: null, count: 0 } });
      const two = await call<Marked>("POST", `/api/habits/${water}/mark`, { day: today, step: 1, seen: { status: null, count: 1 } });
      assert.equal(two.json.count, 2);
      const b = await call<{ count: number; status: string | null }>("POST", `/api/habits/${water}/restore`, { day: today, undo: two.json.undo, seen: { status: null, count: 2 } });
      assert.equal(b.status, 200);
      assert.deepEqual([b.json.count, b.json.status], [1, null]);

      // Номер не от этой отметки: от другой привычки и от правки задачи — 409, ничего не трогается.
      const other = await call<Marked>("POST", `/api/habits/${id}/mark`, { day: today, status: "done" });
      assert.equal((await call("POST", `/api/habits/${water}/restore`, { day: today, undo: other.json.undo, seen: { status: null, count: 1 } })).status, 409);
      const task = await store.addTask({ user_id: u.id, title: "Хлеб", priority: "", category: "", due_date: null, notes: "", message_id: null });
      const tm = await pipeline.manual(u, "правка", async (log) => {
        await store.updateTask(task, { title: "Хлеб и молоко" });
        await log("tasks", task, { title: "Хлеб" });
      });
      assert.equal((await call("POST", `/api/habits/${water}/restore`, { day: today, undo: tm, seen: { status: null, count: 1 } })).status, 409);
      assert.equal((await store.task(task))?.title, "Хлеб и молоко", "чужая правка не отменилась");
      assert.equal((await store.marksOf(u.id, today, today)).find((x) => x.habit_id === water)?.count, 1);
      // Чужая привычка — 404.
      const stranger = await store.ensureUser("200", "Другой", TZ);
      const foreign = await store.addHabit({ user_id: stranger.id, title: "Чужая", days: "1234567", times: "[]", start_date: today, end_date: null, message_id: null });
      assert.equal((await call("POST", `/api/habits/${foreign}/restore`, { day: today, undo: two.json.undo, seen: { status: null, count: 0 } })).status, 404);
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: ×N «−1» до нуля — «↩» возвращает отметку; правка того же дня в другом месте тем же итогом — 409`, async () => {
    const store = await open();
    const { u, pipeline, call, close } = await api(store);
    const today = dayKey(new Date(), TZ);
    const Y = addDays(today, -1);
    const markOf = async (id: number, day: string) => (await store.marksOf(u.id, day, day)).find((x) => x.habit_id === id);
    try {
      // «Вода» 1 из 3 → «−1» (строка дня удаляется) → «↩» — снова 1 из 3.
      const water = await store.addHabit({ user_id: u.id, title: "Вода", days: "1234567", times: "[]", start_date: addDays(today, -10), end_date: null, message_id: null, per_day: 3 });
      await call("POST", `/api/habits/${water}/mark`, { day: today, step: 1, seen: { status: null, count: 0 } });
      const minus = await call<Marked>("POST", `/api/habits/${water}/mark`, { day: today, step: -1, seen: { status: null, count: 1 } });
      assert.equal(minus.json.count, 0);
      assert.equal(await markOf(water, today), undefined, "строка дня удалена");
      assert.ok(minus.json.undo);
      const back = await call<{ count: number; status: string | null }>("POST", `/api/habits/${water}/restore`, { day: today, undo: minus.json.undo, seen: { status: null, count: 0 } });
      assert.equal(back.status, 200);
      assert.deepEqual([back.json.count, back.json.status], [1, null]);
      assert.equal((await markOf(water, today))?.count, 1);
      // Тот же номер — уже отменён.
      assert.equal((await call("POST", `/api/habits/${water}/restore`, { day: today, undo: minus.json.undo, seen: { status: null, count: 1 } })).status, 409);
      // Чужой день той же привычки (строки нет) — номер не от него: 409.
      const m2 = await call<Marked>("POST", `/api/habits/${water}/mark`, { day: today, step: -1, seen: { status: null, count: 1 } });
      assert.equal((await call("POST", `/api/habits/${water}/restore`, { day: Y, undo: m2.json.undo, seen: { status: null, count: 0 } })).status, 409);

      // Вчера «сделано» в панели; на телефоне — «пропуск», потом снова «сделано»: итог тот же, но старая «↩» его не стирает.
      const run = await store.addHabit({ user_id: u.id, title: "Бег", days: "1234567", times: "[]", start_date: addDays(today, -10), end_date: null, message_id: null });
      const r = await call<Marked>("POST", `/api/habits/${run}/mark`, { day: Y, status: "done", seen: { status: null, count: 0 } });
      await pipeline.markHabit(u, run, Y, "skipped", "web");
      await pipeline.markHabit(u, run, Y, "done", "web");
      const old = await call<{ error: string }>("POST", `/api/habits/${run}/restore`, { day: Y, undo: r.json.undo, seen: { status: r.json.status, count: r.json.count } });
      assert.equal(old.status, 409);
      assert.equal((await markOf(run, Y))?.status, "done", "отметка с телефона осталась");
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: habits_yesterday показывает вчерашнюю отметку с другого устройства, даже если сегодня у привычки выходной`, async () => {
    const store = await open();
    const { u, call, close } = await api(store);
    const today = dayKey(new Date(), TZ);
    const Y = addDays(today, -1);
    try {
      const only = await store.addHabit({ user_id: u.id, title: "Бассейн", days: String(isoWeekday(Y)), times: "[]", start_date: addDays(today, -30), end_date: null, message_id: null });
      const fresh = await store.addHabit({ user_id: u.id, title: "Новая", days: "1234567", times: "[]", start_date: today, end_date: null, message_id: null });
      const readDay = async () => (await call<{ habits_yesterday: YRow[]; habits: { id: number }[] }>("GET", "/api/today")).json;
      const t = await readDay();
      assert.deepEqual(t.habits_yesterday.map((h) => h.id), [only], "вчерашний день есть, а начатой сегодня — нет");
      assert.equal(t.habits_yesterday[0].status, null);
      assert.ok(!t.habits.some((h) => h.id === only), "в сегодняшнем списке её нет");
      assert.ok(t.habits.some((h) => h.id === fresh));
      // Пока на ПК висит вчерашний вопрос, на телефоне поставили галочку. Обновлённый день виджета
      // должен дать ответ по habits_yesterday, даже когда в сегодняшнем списке этой привычки нет.
      const marked = await call<Marked>("POST", `/api/habits/${only}/mark`, { day: Y, status: "done" });
      assert.equal(marked.status, 200);
      const updated = await readDay();
      assert.deepEqual(updated.habits_yesterday, [{ id: only, title: "Бассейн", need: 1, status: "done", count: 1, auto: false }]);
      assert.ok(!updated.habits.some((h) => h.id === only));
    } finally {
      await close();
      await store.close();
    }
  });
}
