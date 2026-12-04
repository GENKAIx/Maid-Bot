import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { test } from "node:test";
import { todayJson } from "../src/api.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { DAY_MARKS_DAYS, habitsLater, habitsOfDay, streak, STREAK_MAX_DAYS } from "../src/habits.ts";
import { xpOf } from "../src/profile.ts";
import { ONCE_RECHECK_MS, Scheduler } from "../src/scheduler.ts";
import { addDays, zonedToUtc } from "../src/time.ts";

// Пачка 7 ревью, зона S1 (С-05, С-06, С-07): оглавления шага 54, опыт одним запросом, список дня по окну отметок,
// планировщик — люди раз в минуту, отметки только при окне вопроса, ключи once без базы на каждый такт.

const TZ = "Europe/Moscow";
const DAY = "2026-12-04";
const at = (t: string, day = DAY) => zonedToUtc(day, t, TZ);

const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: шаг 54 — оглавления задач, привычек, дат и памяти по владельцу; опыт одним запросом`, async () => {
    const store = await open();
    try {
      const names = kind === "sqlite"
        ? await store.driver.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index'")
        : await store.driver.all<{ name: string }>("SELECT indexname AS name FROM pg_indexes");
      for (const n of ["tasks_user", "habits_user", "dates_user", "memory_user"]) assert.ok(names.some((x) => x.name === n), n);

      const u = await store.ensureUser("100", "Тест", TZ);
      const other = await store.ensureUser("200", "Чужой", TZ);
      for (const [who, status] of [[u.id, "done"], [u.id, "done"], [u.id, "open"], [other.id, "done"]] as const) {
        await store.addTask({ user_id: who, title: "Задача", priority: "normal", category: "", due_date: null, notes: "", message_id: null, status, done_at: status === "done" ? at("10:00").toISOString() : null });
      }
      const h = await store.addHabit({ user_id: u.id, title: "Зарядка", days: "1234567", times: "[]", start_date: "2026-11-01", end_date: null, message_id: null });
      const ho = await store.addHabit({ user_id: other.id, title: "Чужая", days: "1234567", times: "[]", start_date: "2026-11-01", end_date: null, message_id: null });
      for (const d of ["2026-11-01", "2026-11-02", "2026-11-03"]) await store.markHabit(h, d, "done", null);
      await store.markHabit(h, "2026-11-04", "skipped", null);
      await store.markHabit(ho, "2026-11-01", "done", null);
      await store.addDiary(u.id, "2026-11-01", "day", "раз", null);
      await store.addDiary(u.id, "2026-11-01", "day", "два", null);
      await store.addDiary(u.id, "2026-11-02", "day", "три", null);
      let q = 0;
      const all = store.driver.all.bind(store.driver);
      store.driver.all = ((sql: string, args?: unknown[]) => (q++, all(sql, args))) as typeof store.driver.all;
      assert.deepEqual(await store.xpCounts(u.id), { tasks: 2, habits: 3, days: 2 });
      assert.equal(q, 1, "один запрос вместо трёх");
      assert.equal((await xpOf(store, u.id)).xp, 2 * 10 + 3 * 5 + 2 * 3);
    } finally {
      await store.close();
    }
  });
}

test("sqlite: открытые задачи, привычки дня и даты ищутся по оглавлению, а не перебором таблицы", async () => {
  const store = await Store.open(":memory:");
  try {
    const plan = async (sql: string) => (await store.driver.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, [1, 1])).map((r) => r.detail).join(" | ");
    assert.match(await plan("SELECT * FROM tasks WHERE user_id = ? AND status = 'open' AND ? = 1"), /USING INDEX tasks_user/);
    assert.match(await plan("SELECT * FROM habits WHERE user_id = ? AND status = 'active' AND ? = 1"), /USING INDEX habits_user/);
    assert.match(await plan("SELECT * FROM dates WHERE user_id = ? AND status = 'active' AND ? = 1"), /USING INDEX dates_user/);
    assert.doesNotMatch(await plan("SELECT COUNT(*) FROM habit_marks m JOIN habits h ON h.id = m.habit_id WHERE h.user_id = ? AND m.status = 'done' AND ? = 1"), /SCAN h\b/);
  } finally {
    await store.close();
  }
});

test("список дня читает отметки окном: серия длиннее окна дочитывается, курс — с начала срока; итог тот же, что по всей истории", async () => {
  const store = await Store.open(":memory:");
  try {
    const u = await store.ensureUser("100", "Тест", TZ);
    const add = (title: string, start: string, end: string | null = null, days = "1234567") =>
      store.addHabit({ user_id: u.id, title, days, times: "[]", start_date: start, end_date: end, message_id: null });
    // Давняя, серия 10 дней; давняя, серия 100 дней (за окно); 1000 дней подряд (серия смотрит не дальше STREAK_MAX_DAYS);
    // курс со сроком, начатый 200 дней назад.
    const short = await add("Короткая", "2024-01-01");
    const long = await add("Длинная", "2024-01-01");
    const huge = await add("Огромная", "2023-01-01");
    const course = await add("Курс", addDays(DAY, -200), addDays(DAY, 20), "135");
    const marks: [number, string][] = [];
    for (let i = 1; i <= 10; i++) marks.push([short, addDays(DAY, -i)]);
    marks.push([short, addDays(DAY, -12)], [short, addDays(DAY, -400)]);
    for (let i = 1; i <= 100; i++) marks.push([long, addDays(DAY, -i)]);
    for (let i = 0; i <= 1000; i++) marks.push([huge, addDays(DAY, -i)]);
    for (let i = 1; i <= 200; i += 3) marks.push([course, addDays(DAY, -i)]);
    for (const [h, d] of marks) await store.markHabit(h, d, "done", null);

    const ranges: [string, string][] = [];
    const marksOf = store.marksOf.bind(store);
    store.marksOf = (id, from, to) => (ranges.push([from, to]), marksOf(id, from, to));
    const list = await habitsOfDay(store, u, DAY, DAY);
    const by = (id: number) => list.find((d) => d.habit.id === id)!;
    const all = await marksOf(u.id, "2000-01-01", DAY);
    const full = (id: number) => streak(by(id).habit, new Set(all.filter((m) => m.habit_id === id && m.status === "done").map((m) => m.day_key)), DAY);
    assert.equal(by(short).streak, 10);
    assert.equal(by(long).streak, 100);
    assert.equal(by(huge).streak, full(huge));
    assert.ok(by(huge).streak >= STREAK_MAX_DAYS - 1);
    assert.equal(by(course).streak, full(course));
    assert.equal(by(course).doneDays, all.filter((m) => m.habit_id === course).length, "курс: сделанное за весь срок");
    assert.equal(by(short).doneDays, 11, "без срока — за 30 дней (отметка 400 дней назад не в счёт)");
    // Первое чтение — от начала курса (раньше окна), второе — дочитка серий (не дальше STREAK_MAX_DAYS назад).
    assert.equal(ranges.length, 2);
    assert.equal(ranges[0][0], addDays(DAY, -200));
    assert.ok(ranges[1][0] >= addDays(DAY, -STREAK_MAX_DAYS - 1), "не вся жизнь привычки");

    // Без курса и длинных серий — одно чтение за окно, а не с 2024 года.
    const v = await store.ensureUser("300", "Второй", TZ);
    const h = await store.addHabit({ user_id: v.id, title: "Давняя", days: "1234567", times: "[]", start_date: "2024-01-01", end_date: null, message_id: null });
    await store.markHabit(h, addDays(DAY, -1), "done", null);
    await store.markHabit(h, "2024-05-01", "done", null);
    ranges.length = 0;
    const [d] = await habitsOfDay(store, v, DAY, DAY);
    assert.equal(d.streak, 1);
    assert.deepEqual(ranges, [[addDays(DAY, -DAY_MARKS_DAYS), DAY]]);
  } finally {
    await store.close();
  }
});

test("/api/today: привычки дня и «не сегодня» из одного чтения — те же, что по отдельности; опыт на месте", async () => {
  const store = await Store.open(":memory:");
  try {
    const u = await store.ensureUser("100", "Тест", TZ);
    await store.addHabit({ user_id: u.id, title: "Каждый день", days: "1234567", times: "[]", start_date: "2026-11-01", end_date: null, message_id: null });
    await store.addHabit({ user_id: u.id, title: "Не в пятницу", days: "1234", times: "[]", start_date: "2026-11-01", end_date: null, message_id: null });
    await store.addHabit({ user_id: u.id, title: "Ещё не началась", days: "1234567", times: "[]", start_date: "2026-12-10", end_date: null, message_id: null });
    await store.addHabit({ user_id: u.id, title: "Кончилась", days: "1234567", times: "[]", start_date: "2026-11-01", end_date: "2026-11-30", message_id: null });
    const j = await todayJson(store, u, at("12:00"));
    assert.deepEqual(j.habits.map((h) => h.title), (await habitsOfDay(store, u, DAY)).map((d) => d.habit.title));
    assert.deepEqual(j.habits.map((h) => h.title), ["Каждый день"]);
    assert.deepEqual(j.habits_later, await habitsLater(store, u, DAY));
    assert.deepEqual(j.habits_later.map((h) => h.title), ["Не в пятницу", "Ещё не началась"]);
    assert.deepEqual(j.xp, await xpOf(store, u.id));
  } finally {
    await store.close();
  }
});

async function withScheduler() {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  await store.updateUser(u.id, { morning_time: "09:00", tomorrow_time: "20:00", evening_time: "22:00" });
  const sent: string[] = [];
  const sch = new Scheduler(store, null, async (_u, text) => void sent.push(text));
  return { store, u, sent, sch };
}

test("планировщик: такт без обхода людей шлёт «Пора», но не утро; обычный такт — всё", async () => {
  const { store, u, sent, sch } = await withScheduler();
  try {
    const ev = await store.addEvent({ user_id: u.id, title: "Врач", date_iso: DAY, time: "09:30", end_time: null, details: "", domain: "life", message_id: null });
    await store.addReminder(u.id, "event", ev, at("08:59"), "⏰ Пора: врач", "");
    await sch.tick(at("09:01"), { users: false });
    assert.deepEqual(sent, ["⏰ Пора: врач"]);
    await sch.tick(at("09:01"));
    assert.equal(sent.length, 2, "утро пришло следующим тактом с людьми");
  } finally {
    await store.close();
  }
});

test("планировщик: start обходит людей через такт, напоминания — каждый", async (t) => {
  const { store, sch } = await withScheduler();
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: at("09:00").getTime() });
  const users: boolean[] = [];
  (sch as unknown as { tick: (n: Date, o: { users?: boolean }) => Promise<void> }).tick = async (_n, o) => {
    users.push(o.users !== false);
    if (o.users !== false) (sch as unknown as { usersAt: number }).usersAt = Date.now();
  };
  try {
    sch.start(30_000, 60_000);
    for (let i = 0; i < 4; i++) t.mock.timers.tick(30_000);
    assert.deepEqual(users, [true, false, true, false, true]);
  } finally {
    await sch.stop();
    t.mock.timers.reset();
    await store.close();
  }
});

test("планировщик: вне окна вопроса отметки не читаются; вопрос — один раз, повтор такта не ходит в базу за ключом", async () => {
  const { store, u, sent, sch } = await withScheduler();
  try {
    await store.updateUser(u.id, { habit_first: "12:00", habit_last: "23:00" });
    const h = await store.addHabit({ user_id: u.id, title: "Зарядка", days: "1234567", times: '["15:00"]', start_date: "2026-11-01", end_date: null, message_id: null });
    let marks = 0;
    let onceHabit = 0;
    const marksOf = store.marksOf.bind(store);
    store.marksOf = (id, from, to) => (marks++, marksOf(id, from, to));
    const once = store.once.bind(store);
    store.once = (key) => (key.startsWith("habit:") && onceHabit++, once(key));
    await sch.tick(at("13:59")); // первый такт дня: минусы за вчера (читают вчерашние отметки) и серии
    marks = 0;
    await sch.tick(at("14:00"));
    assert.equal(marks, 0, "в 14:00 спрашивать не о чем — отметки не читаются");
    await sch.tick(at("15:01"));
    assert.equal(sent.filter((x) => x.includes("Зарядка")).length, 1);
    assert.equal(onceHabit, 1);
    marks = 0;
    await sch.tick(at("15:02"));
    await sch.tick(at("15:30"));
    assert.equal(sent.filter((x) => x.includes("Зарядка")).length, 1, "второй раз не спрашивает");
    assert.equal(onceHabit, 1, "заданный отсюда вопрос не проверяется в базе каждый такт");
    assert.equal(marks, 0);
    void h;
  } finally {
    await store.close();
  }
});

test("планировщик: отмеченную в другом месте привычку в окне вопроса не спрашивает", async () => {
  const { store, u, sent, sch } = await withScheduler();
  try {
    const h = await store.addHabit({ user_id: u.id, title: "Зарядка", days: "1234567", times: '["15:00"]', start_date: "2026-11-01", end_date: null, message_id: null });
    await store.markHabit(h, DAY, "done", null);
    await sch.tick(at("15:01"));
    assert.equal(sent.filter((x) => x.includes("Зарядка")).length, 0);
  } finally {
    await store.close();
  }
});

test("планировщик: письмо, чей ключ занял другой сервер и снял, приходит после перепроверки (ONCE_RECHECK_MS)", async (t) => {
  const { store, u, sent, sch } = await withScheduler();
  let clock = 1_000_000;
  t.mock.method(Date, "now", () => clock);
  try {
    const key = `morning:${u.id}:${DAY}`;
    await store.once(key); // другой сервер начал собирать утро
    await sch.tick(at("09:01"));
    assert.equal(sent.length, 0);
    await store.kvDel(key); // не собрал и снял ключ (onceTry, abandon)
    clock += 60_000;
    await sch.tick(at("09:02"));
    assert.equal(sent.length, 0, "пока помнит занятым");
    clock += ONCE_RECHECK_MS;
    await sch.tick(at("09:08"));
    assert.equal(sent.length, 1, "перепроверил — утро пришло отсюда");
    await sch.tick(at("09:09"));
    assert.equal(sent.length, 1, "и только раз");
  } finally {
    await store.close();
  }
});
