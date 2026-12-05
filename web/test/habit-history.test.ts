import assert from "node:assert/strict";
import { test } from "node:test";
import { todayKey } from "../src/format.ts";
import { createdDay, DEFAULT_SORT, dayWithYear, habitParam, historyDates, historyTally, readSort, sortHistory } from "../src/habithistory.ts";
import type { HabitFinished } from "../src/types.ts";

// «История привычек» (/habits/history, 05.12.2026): даты создания и завершения, итог за срок, порядок, «?h=».

const f = (id: number, end: string, created: string | undefined, extra: Partial<HabitFinished> = {}): HabitFinished =>
  ({ id, title: `п${id}`, start_date: "2026-01-01", end_date: end, finished_at: null, created_at: created, done: 1, planned: 2, best: 1, ...extra });

test("день создания — в поясе человека; SQLite без «T» — тоже UTC; мусор — null", () => {
  assert.equal(createdDay("2026-10-03T12:00:00Z"), "2026-10-03");
  assert.equal(createdDay("2026-10-03T23:30:00Z"), todayKey(new Date("2026-10-03T23:30:00Z")));
  assert.equal(createdDay("2026-10-03 23:30:00"), todayKey(new Date("2026-10-03T23:30:00Z")));
  assert.equal(createdDay(""), null);
  assert.equal(createdDay(undefined), null);
  assert.equal(createdDay("вчера"), null);
});

test("строка дат и итог", () => {
  assert.equal(dayWithYear("2026-10-03"), "3 окт 2026");
  assert.equal(historyDates({ end_date: "2026-11-25", created_at: "2026-10-03T12:00:00Z" }), "создана 3 окт 2026 · завершена 25 ноя 2026");
  assert.equal(historyDates({ end_date: "2026-11-25" }), "завершена 25 ноя 2026", "старый сервер без created_at");
  assert.equal(historyTally({ done: 42, planned: 50 }), "42 из 50 (84 %)");
  assert.equal(historyTally({ done: 0, planned: 0 }), "0 из 0");
});

test("порядок: по завершению и по созданию, новые или старые; при равных — по номеру; исходный список не трогается", () => {
  const list = [
    f(1, "2026-11-10", "2026-09-01T12:00:00Z"),
    f(2, "2026-11-25", "2026-08-01T12:00:00Z"),
    f(3, "2026-11-10", "2026-10-01T12:00:00Z"),
    f(4, "2026-10-01", undefined, { start_date: "2026-09-15" }),
  ];
  const ids = (s: Parameters<typeof sortHistory>[1]) => sortHistory(list, s).map((x) => x.id);
  assert.deepEqual(ids({ by: "end", newest: true }), [2, 3, 1, 4]);
  assert.deepEqual(ids({ by: "end", newest: false }), [4, 1, 3, 2]);
  // Без created_at — по началу срока.
  assert.deepEqual(ids({ by: "created", newest: true }), [3, 4, 1, 2]);
  assert.deepEqual(ids({ by: "created", newest: false }), [2, 1, 4, 3]);
  assert.deepEqual(list.map((x) => x.id), [1, 2, 3, 4]);
});

test("запомненный порядок: мусор — по умолчанию", () => {
  assert.deepEqual(readSort(null), DEFAULT_SORT);
  assert.deepEqual(readSort("{"), DEFAULT_SORT);
  assert.deepEqual(readSort('{"by":"x","newest":true}'), DEFAULT_SORT);
  assert.deepEqual(readSort('{"by":"created","newest":false}'), { by: "created", newest: false });
  assert.deepEqual(DEFAULT_SORT, { by: "end", newest: true });
});

test("«?h=12» — номер привычки; мусор — null", () => {
  assert.equal(habitParam("?h=12"), 12);
  assert.equal(habitParam("?h=12x"), null);
  assert.equal(habitParam(""), null);
});
