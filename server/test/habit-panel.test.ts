import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { Pipeline } from "../src/pipeline.ts";
import type { Panel } from "../src/panel.ts";
import { addDays, dayKey } from "../src/time.ts";

// Привычка в левой панели виджета (вариант В ревью docs/review/ревью-привычка-в-левой-панели-2026-12-07.html):
// GET /api/habits/:id/panel — спокойный вид (без серии и «было → стало»), точки с пропуском, «2 из 3» и «ещё не отмечено»,
// поле habit для ряда «Сегодня» и строк «Напоминания», «Дни и срок»; чужая, в корзине и завершённая — 404.
// Старая кнопка (каталог 01): отметка и снятие с seen — отказ без записи, если день уже не такой, каким его видели.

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
  return { u: (await store.user(u0.id))!, call, close: () => new Promise<void>((ok) => server.close(() => ok())) };
}

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: панель привычки по щелчку — спокойный вид, точки, ряд «Сегодня»; чужая, в корзине, завершённая — 404`, async () => {
    const store = await open();
    const { u, call, close } = await api(store);
    const today = dayKey(new Date(), TZ);
    try {
      const add = (o: Record<string, unknown> = {}) => store.addHabit({ user_id: u.id, title: "Зарядка", days: "1234567", times: JSON.stringify(["08:00"]), start_date: addDays(today, -20), end_date: null, message_id: null, ...o });
      const id = await add();
      for (let i = 1; i <= 4; i++) await call("POST", `/api/habits/${id}/mark`, { day: addDays(today, -i), status: "done" });
      await call("POST", `/api/habits/${id}/mark`, { day: addDays(today, -5), status: "skipped" });
      const r = await call<{ panel: Panel }>("GET", `/api/habits/${id}/panel`);
      assert.equal(r.status, 200);
      const p = r.json.panel;
      assert.equal(p.mode, "habit");
      assert.equal(p.streak, undefined, "серии «N подряд» нет (решение владельца 07.12.2026)");
      assert.equal(p.chart?.todayFrom, null, "ничего не «бежит» и не вспыхивает");
      assert.equal(p.chart?.points.length, 14);
      assert.deepEqual(p.chart?.points.at(-1), { day: today, v: 0, k: "today", seen: { status: null, count: 0 } }, "сегодня — «ещё не отмечено», не «нет»");
      assert.deepEqual(p.chart?.points.at(-6), { day: addDays(today, -5), v: 0, k: "skip", seen: { status: "skipped", count: 0 } }, "пропуск — свой вид");
      assert.deepEqual(p.numbers.map((x) => x.label), ["Рекорд", "За 30 дней"]);
      assert.deepEqual(p.habit, {
        id, due: true, next: addDays(today, 1), status: null, count: 0, need: 1, days: "1234567", every: 1, every_from: null, start_date: addDays(today, -20), end_date: null,
        times: ["08:00"], quiet: false, ask: u.habit_first,
        yesterday: { day: addDays(today, -1), status: "done", count: 1, need: 1, auto: false },
      });

      const oldest = p.chart!.points[0];
      assert.deepEqual(oldest.seen, { status: null, count: 0 });
      const body = { day: oldest.day, status: "done", seen: oldest.seen };
      assert.equal((await call("POST", `/api/habits/${id}/mark`, body)).status, 200);
      assert.equal((await call("POST", `/api/habits/${id}/mark`, { ...body, status: "skipped" })).status, 409);
      const refreshed = (await call<{ panel: Panel }>("GET", `/api/habits/${id}/panel`)).json.panel;
      assert.deepEqual(refreshed.chart!.points[0].seen, { status: "done", count: 1 });
      assert.equal(refreshed.habit?.status, null);
      assert.equal((await call("POST", `/api/habits/${id}/unmark`, { day: oldest.day, seen: refreshed.chart!.points[0].seen })).status, 200);

      // ×N: «2 из 3» — доля в точке и счёт в habit.
      const multi = await add({ title: "Вода", per_day: 3 });
      await call("POST", `/api/habits/${multi}/mark`, { day: addDays(today, -1), step: 1 });
      await call("POST", `/api/habits/${multi}/mark`, { day: addDays(today, -1), step: 1 });
      await call("POST", `/api/habits/${multi}/mark`, { step: 1 });
      const m = (await call<{ panel: Panel }>("GET", `/api/habits/${multi}/panel`)).json.panel;
      assert.deepEqual(m.chart?.points.at(-2), { day: addDays(today, -1), v: 0, k: "part", p: 0.67, seen: { status: null, count: 2 } });
      assert.deepEqual([m.habit?.count, m.habit?.need, m.habit?.status], [1, 3, null]);

      // Цикл «каждые 3 дня» с началом сегодня: сегодня её день, следующий — через 3 дня.
      const cyc = await add({ title: "Растяжка", every: 3, start_date: today });
      const cycle = (await call<{ panel: Panel }>("GET", `/api/habits/${cyc}/panel`)).json.panel;
      assert.equal(cycle.chart!.points.filter(pt => pt.seen).length, 1, "дни до начала без кнопок");
      const c = cycle.habit!;
      assert.deepEqual([c.due, c.next, c.every, c.every_from], [true, addDays(today, 3), 3, today]);

      // Ряд «Вчера» (решение 80): пусто вчера — status null; минус полуночи — skipped и auto; отметили (здесь — сайтом) — done; началась сегодня — null.
      const yq = await add({ title: "Чтение" });
      const yOf = async () => (await call<{ panel: Panel }>("GET", `/api/habits/${yq}/panel`)).json.panel.habit!.yesterday;
      assert.deepEqual(await yOf(), { day: addDays(today, -1), status: null, count: 0, need: 1, auto: false });
      await store.markHabit(yq, addDays(today, -1), "skipped", null);
      assert.deepEqual(await yOf(), { day: addDays(today, -1), status: "skipped", count: 0, need: 1, auto: true });
      await call("POST", `/api/habits/${yq}/mark`, { day: addDays(today, -1), status: "done", seen: { status: "skipped", count: 0 } });
      assert.deepEqual(await yOf(), { day: addDays(today, -1), status: "done", count: 1, need: 1, auto: false });
      assert.equal(c.yesterday, null, "началась сегодня — ряда «Вчера» нет");

      // Привычка после отметки словами (не calm) — как раньше: серия и вспышка, поля habit нет.
      const { habitPanel } = await import("../src/panel.ts");
      const loud = (await habitPanel(store, u, id, today))!;
      assert.ok(loud.streak && !loud.habit);

      // Чужая, в корзине, завершённая — 404.
      const other = await store.ensureUser("200", "Другой", TZ);
      const foreign = await store.addHabit({ user_id: other.id, title: "Чужая", days: "1234567", times: "[]", start_date: today, end_date: null, message_id: null });
      assert.equal((await call("GET", `/api/habits/${foreign}/panel`)).status, 404);
      const ended = await add({ title: "Курс", start_date: addDays(today, -10), end_date: addDays(today, -1) });
      assert.equal((await call("GET", `/api/habits/${ended}/panel`)).status, 404, "завершённая — в виджете её нет");
      await call("POST", `/api/habits/${id}`, { status: "stopped" });
      assert.equal((await call("GET", `/api/habits/${id}/panel`)).status, 404, "в корзине — 404, хоть сервер её и помнит");
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: отметили в другом месте — кнопка панели с seen ничего не переписывает`, async () => {
    const store = await open();
    const { u, call, close } = await api(store);
    const today = dayKey(new Date(), TZ);
    try {
      const id = await store.addHabit({ user_id: u.id, title: "Бег", days: "1234567", times: "[]", start_date: addDays(today, -3), end_date: null, message_id: null });
      const status = async () => (await store.marksOf(u.id, today, today)).find((x) => x.habit_id === id)?.status ?? null;
      // С телефона отметили «сделано», а в панели виджета ещё пусто — «Пропустить» отказывает и не затирает.
      await call("POST", `/api/habits/${id}/mark`, { status: "done" });
      const old = await call<{ error: string }>("POST", `/api/habits/${id}/mark`, { day: today, status: "skipped", seen: { status: null, count: 0 } });
      assert.equal(old.status, 409);
      assert.match(old.json.error, /в другом месте/);
      assert.equal(await status(), "done", "отметка, сделанная где-то ещё, осталась");
      // Снять отметку по старой панели (видели «пропуск») — тоже отказ.
      assert.equal((await call("POST", `/api/habits/${id}/unmark`, { day: today, seen: { status: "skipped", count: 0 } })).status, 409);
      assert.equal(await status(), "done");
      // Видели как есть — проходит.
      assert.equal((await call("POST", `/api/habits/${id}/unmark`, { day: today, seen: { status: "done", count: 1 } })).status, 200);
      assert.equal(await status(), null);
      assert.equal((await call("POST", `/api/habits/${id}/mark`, { day: today, status: "done", seen: { status: null, count: 0 } })).status, 200);
      assert.equal(await status(), "done");
      // Без seen (сайт, старые виджеты) — как раньше.
      assert.equal((await call("POST", `/api/habits/${id}/mark`, { status: "skipped" })).status, 200);
    } finally {
      await close();
      await store.close();
    }
  });
}
