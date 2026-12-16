import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { isoWeekday } from "../src/habits.ts";
import { Pipeline } from "../src/pipeline.ts";
import { addDays, dayKey } from "../src/time.ts";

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
