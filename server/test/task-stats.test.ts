import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { Pipeline } from "../src/pipeline.ts";
import {
  TASK_CALENDAR_WEEKS, TASK_RANGE_MAX_DAYS, addMonths, addedLabel, daypartOf, median, taskStatsOf, weekStart,
} from "../src/taskstats.ts";
import { addDays, dayKey, shortDay, zonedToUtc } from "../src/time.ts";

// Страница «Задачи» сайта (решения владельца 06.12.2026): таблица «Все задачи» (GET /api/tasks/all), итоги
// (GET /api/tasks/stats, taskstats.ts) и задача вручную со всеми полями (POST /api/tasks, POST /api/tasks/:id) — без модели.

const TZ = "Europe/Moscow"; // UTC+3 круглый год

test("части суток, неделя, медиана, месяцы, подпись «Добавлена»", () => {
  assert.deepEqual([0, 4, 5, 11, 12, 16, 17, 22, 23].map(daypartOf),
    ["night", "night", "morning", "morning", "day", "day", "evening", "evening", "night"]);
  assert.equal(weekStart("2026-12-06"), "2026-11-30", "воскресенье — в неделе с понедельника");
  assert.equal(weekStart("2026-11-30"), "2026-11-30");
  assert.equal(median([]), null);
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([47, 0, 13, 3]), 8);
  assert.deepEqual([addMonths("2026-12", 1), addMonths("2026-01", -1), addMonths("2026-12", -11)], ["2027-01", "2025-12", "2026-01"]);
  const today = "2026-12-06";
  assert.deepEqual(addedLabel(today, today), { age_days: 0, added_text: "сегодня", added_date_text: "6 дек" });
  assert.equal(addedLabel("2026-12-05", today).added_text, "вчера");
  assert.equal(addedLabel("2026-12-04", today).added_text, "4 дек · 2 дня назад");
  assert.equal(addedLabel("2026-11-28", today).added_text, "28 ноя · 8 дней назад");
  assert.equal(addedLabel("2026-11-15", today).added_text, "15 ноя · 21 день назад");
  assert.equal(addedLabel("2026-10-27", today).added_text, "27 окт · 40 дней назад");
  assert.deepEqual(addedLabel("2025-12-01", today), { age_days: 370, added_text: "1 дек 2025 · 370 дней назад", added_date_text: "1 дек 2025" });
  // Стык месяцев разной длины — календарные дни (решение 70).
  assert.equal(addedLabel("2026-01-30", "2026-03-01").age_days, 30);
});

type R = { id: number; status: string; category: string; due_date: string | null; created_at: string; done_at: string | null };
const row = (id: number, status: string, created_at: string, done_at: string | null = null, category = "", due_date: string | null = null): R =>
  ({ id, status, category, due_date, created_at, done_at });
const ROWS: R[] = [
  row(1, "done", "2026-12-01T06:00:00Z", "2026-12-03T21:30:00Z", "Дом"), // в Москве — пт 4 дек 00:30, ночь
  row(2, "done", "2026-11-20T10:00:00Z", "2026-12-03T05:00:00Z"), // чт 3 дек 08:00, утро
  row(3, "done", "2026-11-26T10:00:00Z", "2026-11-26T19:59:00Z", "Дом"), // чт 26 нояб 22:59, вечер
  row(4, "planned", "2026-12-02T10:00:00Z"), // стала планом — не сделана и не в «добавлено» (живёт планом)
  row(5, "deleted", "2026-12-05T10:00:00Z", null, "Мусор"), // корзина (и отменённый ответ горничной) — не в «добавлено»
  row(6, "open", "2026-12-06T08:00:00Z", null, "", "2026-12-05"), // просрочена
  row(7, "open", "2026-10-01T10:00:00Z"),
  row(8, "done", "2026-10-01T09:00:00Z", "2026-11-17T12:00:00Z", "Работа"), // вт 17 нояб 15:00, день
  row(9, "done", "2026-09-15T10:00:00Z", null), // старый импорт: сделана без отметки времени
  row(10, "failed", "2026-12-03T10:00:00Z"),
];

test("итоги задач: дни и часы — в поясе человека; ставшие планом и корзина не сделаны и не добавлены", () => {
  const s = taskStatsOf(ROWS, TZ, "2026-12-06", "2026-11-26", "2026-12-06");
  assert.equal(s.first, "2026-09-15");
  assert.deepEqual([s.from, s.to, s.days.length], ["2026-11-26", "2026-12-06", 11]);
  const day = (d: string) => s.days.find((x) => x.day === d)!;
  assert.deepEqual(day("2026-12-04"), { day: "2026-12-04", done: 1, added: 0 }, "21:30 UTC 3 дек — в Москве уже 4 дек");
  assert.deepEqual(day("2026-12-03"), { day: "2026-12-03", done: 1, added: 1 });
  assert.deepEqual(day("2026-11-26"), { day: "2026-11-26", done: 1, added: 1 });
  assert.deepEqual(s.range, { done: 3, added: 4, addedOpen: 1 }, "добавлены 1, 3, 6, 10 (4 — план, 5 — корзина); открыта из них 6");
  assert.deepEqual(s.weekdays, [0, 0, 0, 2, 1, 0, 0], "пн…вс: два четверга и пятница");
  assert.deepEqual(s.dayparts, { morning: 1, day: 0, evening: 1, night: 1 });
  assert.deepEqual(s.categories, [{ name: "Дом", done: 2 }, { name: "", done: 1 }]);

  assert.equal(s.months.length, 12);
  assert.deepEqual([s.months[0].month, s.months[11].month], ["2026-01", "2026-12"]);
  const mon = (m: string) => s.months.find((x) => x.month === m)!;
  assert.deepEqual([mon("2026-12"), mon("2026-11"), mon("2026-10"), mon("2026-09"), mon("2026-08")], [
    { month: "2026-12", done: 2, added: 3 }, { month: "2026-11", done: 2, added: 2 }, { month: "2026-10", done: 0, added: 2 },
    { month: "2026-09", done: 0, added: 1 }, { month: "2026-08", done: 0, added: 0 },
  ], "месяц без задач — нули");

  assert.deepEqual(s.kpis, {
    open: 2, overdue: 1, month: "2026-12", doneThisMonth: 2, prevMonth: "2026-11", donePrevMonth: 2,
    avgDays: 15.8, medianDays: 8, n: 4, weekStreak: 3, weekCounted: true,
  }, "от записи до дела: 3, 13, 0, 47 дней; недели 30 нояб, 23 нояб, 16 нояб");

  assert.equal(s.calendar.from, weekStart(s.calendar.from));
  assert.equal(s.calendar.from, addDays("2026-11-30", -7 * (TASK_CALENDAR_WEEKS - 1)));
  assert.equal(s.calendar.days.length, 7 * (TASK_CALENDAR_WEEKS - 1) + 7, "по сегодняшнее воскресенье");
  assert.equal(s.calendar.days.at(-1)!.day, "2026-12-06");
  assert.equal(s.calendar.days.filter((d) => d.done).length, 4);

  // В UTC та же отметка — ещё 3 декабря, вечер.
  const utc = taskStatsOf(ROWS, "UTC", "2026-12-06", "2026-12-03", "2026-12-04");
  assert.deepEqual(utc.days.map((d) => d.done), [2, 0]);
  assert.deepEqual(utc.dayparts, { morning: 1, day: 0, evening: 1, night: 0 });
});

test("«Неделя за неделей»: текущая неделя без сделанных серию не обрывает; две пустые — серия 0", () => {
  const nextWeek = taskStatsOf(ROWS, TZ, "2026-12-08", "all", "2026-12-08");
  assert.deepEqual([nextWeek.kpis.weekStreak, nextWeek.kpis.weekCounted], [3, false]);
  assert.deepEqual([nextWeek.kpis.month, nextWeek.kpis.doneThisMonth], ["2026-12", 2]);
  const later = taskStatsOf(ROWS, TZ, "2026-12-15", "all", "2026-12-15");
  assert.deepEqual([later.kpis.weekStreak, later.kpis.weekCounted], [0, false]);
  // Дыра в неделе 23 нояб — серия только 30 нояб.
  const gap = taskStatsOf(ROWS.filter((r) => r.id !== 3), TZ, "2026-12-06", "all", "2026-12-06");
  assert.equal(gap.kpis.weekStreak, 1);
});

test("отрезок: from=all — с первой задачи, длиннее предела — обрезан; задач нет — пусто и нули", () => {
  const all = taskStatsOf(ROWS, TZ, "2026-12-06", "all", "2026-12-06");
  assert.equal(all.from, "2026-09-15");
  assert.equal(all.range.done, 4);
  assert.equal(all.range.added, 8, "все, кроме ставшей планом и корзины");
  const far = taskStatsOf([row(1, "open", "2000-01-01T10:00:00Z")], TZ, "2026-12-06", "all", "2026-12-06");
  assert.equal(far.from, addDays("2026-12-06", -TASK_RANGE_MAX_DAYS));
  const none = taskStatsOf([], TZ, "2026-12-06", "all", "2026-12-06");
  assert.deepEqual([none.first, none.from, none.days.length, none.kpis.avgDays, none.kpis.medianDays, none.kpis.n, none.kpis.weekStreak],
    [null, "2026-12-06", 1, null, null, 0, 0]);
  assert.ok(none.months.every((m) => m.done === 0 && m.added === 0));
});

test("«добавлено»: отменённый ответ горничной и переделка задача → план → задача не считаются лишний раз", () => {
  const today = "2026-12-06";
  const rows = [
    row(1, "deleted", "2026-12-06T07:00:00Z"), // ответ горничной разобрали задачей, сразу «Отменить»
    row(2, "planned", "2026-12-04T07:00:00Z"), // «купить корм» стала планом…
    row(3, "open", "2026-12-05T07:00:00Z"), // …а план снова задачей (POST /api/events/:id/task) — новая строка
    row(4, "purged", "2026-12-01T07:00:00Z"), // стёрта из корзины
    row(5, "cancelled", "2026-12-02T07:00:00Z"),
  ];
  const s = taskStatsOf(rows, TZ, today, "all", today);
  assert.equal(s.first, "2026-12-05", "первая — первая из считаемых");
  assert.deepEqual(s.range, { done: 0, added: 1, addedOpen: 1 });
  assert.equal(s.months.at(-1)!.added, 1);
  assert.equal(taskStatsOf(rows.filter((r) => r.id !== 3), TZ, today, "all", today).first, null, "только корзина и план — задач нет");
});

const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

for (const [name, open] of Object.entries(BACKENDS)) {
  test(`/api/tasks/all, /api/tasks/stats и задача вручную со всеми полями (${name})`, async () => {
    const store = await open();
    const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: TZ });
    const other = await store.createUser({ login: "other", passwordHash: await hashPassword("secret-pass-2"), tz: TZ });
    const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}") }).listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    let token = "";
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(base + path, {
        method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: r.status, sync: r.headers.get("x-maid-sync"), json: (await r.json().catch(() => ({}))) as any };
    };
    try {
      token = (await call("POST", "/api/login", { login: "owner", password: "secret-pass-1" })).json.token;
      const today = dayKey(new Date(), TZ);
      const at = (daysAgo: number) => zonedToUtc(addDays(today, -daysAgo), "12:00", TZ).toISOString();
      const add = (title: string, daysAgo: number, f: { category?: string; due_date?: string | null; user?: number } = {}) => store.addTask({
        user_id: f.user ?? u.id, title, priority: "normal", category: f.category ?? "", due_date: f.due_date ?? null, notes: "", message_id: null,
        created_at: at(daysAgo),
      });
      const a = await add("Купить корм", 0, { category: "Покупки" });
      const b = await add("Починить кран", 8, { category: "Дом", due_date: addDays(today, -1) });
      const c = await add("Помыть окна", 2, { category: "Дом" });
      await store.updateTask(c, { status: "done" });
      const d = await add("Встреча", 1);
      assert.equal((await call("POST", `/api/tasks/${d}/plan`, {})).status, 200);
      const e = await add("Удалённая", 1, { category: "Мусор" });
      await store.updateTask(e, { status: "deleted" });
      const f = await add("Не буду", 3);
      await store.updateTask(f, { status: "failed" });
      const stranger = await add("Чужая", 0, { user: other.id, category: "Чужое" });

      // Таблица: открытые по умолчанию, свежие первыми, с готовыми подписями; корзины нет ни в одном фильтре.
      const v0 = (await call("GET", "/api/sync")).json.v;
      const list = await call("GET", "/api/tasks/all");
      assert.equal(list.status, 200);
      assert.equal(list.sync, v0, "чтение версию не меняет");
      assert.deepEqual([list.json.status, list.json.today, list.json.more, list.json.limit], ["open", today, false, 5000]);
      assert.deepEqual(list.json.tasks.map((t: any) => t.id), [a, b]);
      const [ta, tb] = list.json.tasks;
      assert.deepEqual([ta.added_day, ta.age_days, ta.added_text, ta.due_text, ta.overdue, ta.category, ta.pos], [today, 0, "сегодня", null, false, "Покупки", null]);
      assert.deepEqual([tb.age_days, tb.added_text, tb.due_text, tb.overdue], [8, `${shortDay(addDays(today, -8))}${addDays(today, -8).slice(0, 4) !== today.slice(0, 4) ? ` ${addDays(today, -8).slice(0, 4)}` : ""} · 8 дней назад`, "вчера", true]);
      for (const k of ["id", "title", "category", "priority", "due_date", "notes", "status", "pos", "created_at", "done_at", "closed_at"]) assert.ok(k in ta, k);
      assert.deepEqual(list.json.counts, { open: 2, closed: 3 });
      assert.deepEqual(list.json.categories, [{ name: "Дом", n: 2 }, { name: "Покупки", n: 1 }], "корзина и чужие — не в списке категорий");
      const closed = await call("GET", "/api/tasks/all?status=closed");
      assert.deepEqual(closed.json.tasks.map((t: any) => [t.id, t.status]).sort((x: any, y: any) => x[0] - y[0]), [[c, "done"], [d, "planned"], [f, "failed"]]);
      assert.equal(closed.json.tasks.find((t: any) => t.id === c).due_text, null, "у закрытой — без метки срока");
      // День отметки и закрытия — в поясе человека, как added_day (у открытой — null).
      const cRow = (await store.task(c))!;
      assert.deepEqual([closed.json.tasks.find((t: any) => t.id === c).done_day, closed.json.tasks.find((t: any) => t.id === c).closed_day],
        [dayKey(new Date(cRow.done_at!), TZ), dayKey(new Date(cRow.closed_at!), TZ)]);
      assert.deepEqual([closed.json.tasks.find((t: any) => t.id === f).done_day, closed.json.tasks.find((t: any) => t.id === f).closed_day.length], [null, 10]);
      assert.deepEqual([ta.done_day, ta.closed_day], [null, null]);
      const all = await call("GET", "/api/tasks/all?status=all");
      assert.equal(all.json.tasks.length, 5);
      assert.ok(!all.json.tasks.some((t: any) => t.id === e), "удалённой нет");
      assert.equal((await call("GET", "/api/tasks/all?status=deleted")).status, 400);

      // Итоги: сделана одна (c, сегодня, через 2 дня после записи); ставшая планом и «не буду» не сделаны; добавлены четыре —
      // a, b, c и «не буду» (ставшая планом и корзина — нет).
      const st = await call("GET", "/api/tasks/stats");
      assert.equal(st.status, 200);
      assert.equal(st.sync, v0);
      assert.deepEqual([st.json.today, st.json.first, st.json.from, st.json.to], [today, addDays(today, -8), addDays(today, -8), today]);
      assert.deepEqual(st.json.range, { done: 1, added: 4, addedOpen: 2 });
      assert.deepEqual(st.json.days.at(-1), { day: today, done: 1, added: 1 });
      assert.deepEqual([st.json.kpis.open, st.json.kpis.overdue, st.json.kpis.doneThisMonth, st.json.kpis.avgDays, st.json.kpis.medianDays, st.json.kpis.n, st.json.kpis.weekStreak, st.json.kpis.weekCounted],
        [2, 1, 1, 2, 2, 1, 1, true]);
      assert.equal(st.json.weekdays.reduce((s: number, n: number) => s + n, 0), 1);
      assert.equal(Object.values(st.json.dayparts as Record<string, number>).reduce((s, n) => s + n, 0), 1);
      assert.deepEqual(st.json.categories, [{ name: "Дом", done: 1 }]);
      const week = await call("GET", `/api/tasks/stats?from=${addDays(today, -6)}&to=${today}`);
      assert.deepEqual([week.json.from, week.json.days.length, week.json.range.added], [addDays(today, -6), 7, 3]);
      // Главной «Задач» — без дней и календаря: месяцы, дни недели и части суток те же.
      const sum = await call("GET", "/api/tasks/stats?view=summary");
      assert.equal(sum.status, 200);
      assert.deepEqual([sum.json.days.length, sum.json.calendar.days.length], [0, 0]);
      assert.deepEqual([sum.json.months, sum.json.weekdays, sum.json.dayparts, sum.json.first], [st.json.months, st.json.weekdays, st.json.dayparts, st.json.first]);
      assert.equal((await call("GET", "/api/tasks/stats?view=big")).status, 400);
      assert.equal((await call("GET", `/api/tasks/stats?from=${today}&to=${addDays(today, -1)}`)).status, 400, "from позже to");
      assert.equal((await call("GET", "/api/tasks/stats?from=вчера")).status, 400);
      assert.equal((await call("GET", "/api/tasks/stats?to=2026-02-30")).status, 400);
      assert.equal((await call("GET", `/api/tasks/stats?from=2000-01-01&to=${today}`)).status, 400, "длиннее предела");

      // Общий срок: обновить только видимые открытые строки, при одном конфликте откатить весь выбор.
      const due = (tasks: { id: number; if_due: string | null }[], due_date: string | null = today) =>
        call("POST", "/api/tasks/due", { tasks, due_date });
      const one = { id: a, if_due: null }, two = { id: b, if_due: addDays(today, -1) };
      assert.equal((await due([])).status, 400);
      assert.equal((await due([one, one])).status, 400, "повтор");
      assert.equal((await due([one], "2026-02-30")).status, 400);
      assert.equal((await due([one], null)).status, 400, "нет изменений");
      for (const id of [b, c, d, e, stranger]) {
        assert.equal((await due([one, { id, if_due: null }])).status, 409, "перенесена, закрыта, в плане, удалена или чужая");
        assert.equal((await store.task(a))!.due_date, null, "первая тоже осталась");
      }
      const moved = await due([two, one]);
      assert.equal(moved.status, 200);
      assert.equal(moved.json.changed, 2);
      assert.notEqual(moved.sync, v0);
      assert.deepEqual([(await store.task(a))!.due_date, (await store.task(b))!.due_date], [today, today]);
      await call("POST", "/api/undo", { messageId: moved.json.undo });
      assert.deepEqual([(await store.task(a))!.due_date, (await store.task(b))!.due_date], [null, two.if_due]);
      const cleared = await due([two], null);
      assert.equal((await store.task(b))!.due_date, null);
      await call("POST", "/api/undo", { messageId: cleared.json.undo });
      assert.equal((await store.task(b))!.due_date, two.if_due);
      const again = await due([one, two]);
      await store.updateTask(a, { due_date: addDays(today, 3) });
      await call("POST", "/api/undo", { messageId: again.json.undo });
      assert.deepEqual([(await store.task(a))!.due_date, (await store.task(b))!.due_date], [addDays(today, 3), two.if_due], "новый срок другой копии сохранён");
      const clean = await due([{ id: a, if_due: addDays(today, 3) }], null);
      await store.updateTask(a, { status: "done" });
      await call("POST", "/api/undo", { messageId: clean.json.undo });
      assert.deepEqual([(await store.task(a))!.status, (await store.task(a))!.due_date], ["done", null], "отмеченную в другой копии не трогаем");
      await store.updateTask(a, { status: "open" });

      // Новая задача вручную со всеми полями — без модели (llm отдаёт «{}»); версия данных меняется; «Отменить» убирает.
      const made = await call("POST", "/api/tasks", { title: " купить корм завтра ", category: " Покупки ", priority: "high", due_date: addDays(today, 1), notes: "сухой, 2 кг" });
      assert.equal(made.status, 200);
      assert.notEqual(made.sync, v0, "новая задача сменила версию");
      assert.deepEqual([made.json.title, made.json.category, made.json.priority, made.json.due_date, made.json.notes, made.json.status],
        ["купить корм завтра", "Покупки", "high", addDays(today, 1), "сухой, 2 кг", "open"]);
      assert.equal(typeof made.json.undo, "number");
      const bare = await call("POST", "/api/tasks", { title: "Просто" });
      assert.deepEqual([bare.json.category, bare.json.priority, bare.json.due_date, bare.json.notes], ["", "normal", null, ""]);
      await call("POST", "/api/undo", { messageId: bare.json.undo });
      assert.equal((await store.task(bare.json.id))!.status, "deleted");
      assert.equal((await call("POST", "/api/tasks", { title: "x", category: "к".repeat(41) })).status, 400);
      assert.equal((await call("POST", "/api/tasks", { title: "x", priority: "urgent" })).status, 400);
      assert.equal((await call("POST", "/api/tasks", { title: "x", notes: "н".repeat(2001) })).status, 400);

      // Правка листом: категория, важность, заметка, срок снят; «Отменить» возвращает прежнее.
      const v1 = (await call("GET", "/api/sync")).json.v;
      const ed = await call("POST", `/api/tasks/${b}`, { category: "Ремонт", priority: "high", notes: "вызвать мастера", due_date: null, if_status: "open" });
      assert.equal(ed.status, 200);
      assert.notEqual(ed.sync, v1, "правка сменила версию");
      assert.deepEqual([ed.json.category, ed.json.priority, ed.json.notes, ed.json.due_date, ed.json.status], ["Ремонт", "high", "вызвать мастера", null, "open"]);
      await call("POST", "/api/undo", { messageId: ed.json.undo });
      const back = (await store.task(b))!;
      assert.deepEqual([back.category, back.priority, back.notes, back.due_date, back.status], ["Дом", "normal", "", addDays(today, -1), "open"]);
      assert.equal((await call("POST", `/api/tasks/${b}`, {})).status, 400);
      assert.equal((await call("POST", `/api/tasks/${b}`, { priority: "x" })).status, 400);

      // Отметили в другом месте, пока лист был открыт: if_status не совпал — 409, отметка не переписана.
      await store.updateTask(a, { status: "done" });
      const stale = await call("POST", `/api/tasks/${a}`, { title: "Купить корм коту", if_status: "open" });
      assert.equal(stale.status, 409);
      assert.equal((await store.task(a))!.title, "Купить корм");
      // Квадрат «Сделано» в таблице (и на «Сегодня», в «Неделе» — общий useTaskDone) шлёт if_status: open. Задачу уже отметили
      // где-то ещё — 409, момент отметки не переезжает на «сейчас»; «не буду» не становится «сделано».
      const doneBefore = (await store.task(a))!.done_at;
      const twice = await call("POST", `/api/tasks/${a}`, { status: "done", if_status: "open" });
      assert.equal(twice.status, 409);
      assert.equal((await store.task(a))!.done_at, doneBefore);
      const g = await add("Позвонить", 2);
      await store.updateTask(g, { status: "failed" });
      assert.equal((await call("POST", `/api/tasks/${g}`, { status: "done", if_status: "open" })).status, 409);
      assert.equal((await store.task(g))!.status, "failed");
      // Отмена переименования не открывает задачу, отмеченную после него где-то ещё.
      const rn = await call("POST", `/api/tasks/${f}`, { title: "Не буду точно" });
      await store.updateTask(f, { status: "done" });
      await call("POST", "/api/undo", { messageId: rn.json.undo });
      assert.deepEqual([(await store.task(f))!.title, (await store.task(f))!.status], ["Не буду", "done"]);

      // «Вернуть» сделанную и отменить это — прежний момент отметки, итоги не переезжают на «сейчас».
      await store.updateTask(c, { status: "done" }, new Date(at(1)));
      const doneAt = (await store.task(c))!.done_at;
      const re = await call("POST", `/api/tasks/${c}`, { status: "open" });
      assert.equal(re.json.done_at, null);
      await call("POST", "/api/undo", { messageId: re.json.undo });
      assert.deepEqual([(await store.task(c))!.status, (await store.task(c))!.done_at, (await store.task(c))!.closed_at], ["done", doneAt, doneAt]);

      // Чужую не видно и не править.
      assert.equal((await call("GET", "/api/tasks/all?status=all")).json.tasks.some((t: any) => t.title === "Чужая"), false);
    } finally {
      server.close();
      await store.close();
    }
  });
}
