import assert from "node:assert/strict";
import { test } from "node:test";
import type { DateRow, HabitRow, TaskRow } from "../src/db.ts";
import { dueOn, habitStatsOf } from "../src/habits.ts";
import { dateLine, taskLine, upcomingDates } from "../src/report.ts";
import { addDays, daysBetween } from "../src/time.ts";

// Решение 70 (05.12.2026): time.ts daysBetween считал месяц без «- 1» и на стыке месяцев разной длины ошибался
// (5 дек → 1 фев: 55 вместо 58). Владелец: «чини».

const ref = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
const pad = (n: number) => String(n).padStart(2, "0");

test("daysBetween: стыки всех месяцев (обычный и високосный год), через Новый год, назад", () => {
  for (const y of [2026, 2027, 2028]) {
    for (let m = 1; m <= 12; m++) {
      const first = `${y}-${pad(m)}-01`;
      const next = m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`;
      const last = addDays(next, -1);
      assert.equal(daysBetween(last, next), 1, `${last} → ${next}`);
      assert.equal(daysBetween(first, next), Number(last.slice(8)), `длина месяца ${y}-${m}`);
      assert.equal(daysBetween(next, last), -1);
      for (const d of [first, addDays(first, 14), last]) assert.equal(daysBetween(d, addDays(next, 9)), ref(d, addDays(next, 9)), `${d}`);
    }
  }
  assert.equal(daysBetween("2026-12-05", "2027-02-01"), 58);
  assert.equal(daysBetween("2028-02-28", "2028-03-01"), 2, "29 февраля високосного");
  assert.equal(daysBetween("2027-02-28", "2027-03-01"), 1);
  assert.equal(daysBetween("2026-12-31", "2027-01-01"), 1);
  assert.equal(daysBetween("2026-01-01", "2027-01-01"), 365);
  assert.equal(daysBetween("2028-01-01", "2029-01-01"), 366);
  assert.equal(daysBetween("2026-12-05", "2026-12-05"), 0);
});

test("«через N дней» и «просрочено» на стыке месяцев", () => {
  const date = { id: 1, user_id: 1, title: "День рождения", date_iso: "2027-02-01", yearly: 0, status: "active", created_at: "2026-12-01" } as unknown as DateRow;
  const [u] = upcomingDates([date], "2026-12-05");
  assert.equal(u.inDays, 58);
  assert.match(dateLine(u), /через 58 дн\./);
  const task = (due: string) => ({ id: 1, title: "Счёт", priority: "normal", due_date: due }) as unknown as TaskRow;
  assert.match(taskLine(task("2027-02-27"), "2027-03-01"), /просрочено 2 дн\./);
  assert.match(taskLine(task("2027-03-01"), "2027-02-27"), /до /);
});

const habit = (p: Partial<HabitRow>): HabitRow =>
  ({ id: 1, user_id: 1, title: "x", days: "1234567", times: "[]", start_date: "2026-11-29", end_date: null, status: "active", message_id: null, every: 3, ...p });
/** Как сайт (web/src/habitpanel.ts dueByCycle) — он всегда считал верно. */
const siteDue = (every: number, from: string, day: string) =>
  ((Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 864e5) % every) + every) % every === 0;
const daysFrom = (from: string, n: number) => Array.from({ length: n }, (_, i) => addDays(from, i));

test("привычка по циклу: якорь не переставляется — дни сервера совпадают с сайтом, история не переписана", () => {
  // Все отметки «каждые 3 дня» с 2 ноября, сделанные в ноябре: внутри месяца якоря старый счёт совпадал с верным.
  const h = habit({ start_date: "2026-11-02" });
  const nov = daysFrom("2026-11-02", 29).filter((d) => (Number(d.slice(8)) - 2) % 3 === 0);
  const marks = new Map(nov.map((d) => [d, "done" as const]));
  const stats = habitStatsOf(h, marks, "2026-11-30");
  assert.equal(stats.streak, nov.length, "серия цела");
  assert.equal(stats.total.done, nov.length);
  assert.equal(stats.total.planned, nov.length, "ни одна отметка не попала на день отдыха");
  // Дальше — как на сайте, и через стыки месяцев.
  for (const d of daysFrom("2026-11-01", 120)) assert.equal(dueOn(h, d), d >= h.start_date && siteDue(3, h.start_date, d), d);
});

test("новая привычка после починки: каждые 3 дня ровно через стыки месяцев и февраль", () => {
  const h = habit({ start_date: "2027-01-30" });
  assert.deepEqual(daysFrom("2027-01-30", 31).filter((d) => dueOn(h, d)),
    ["2027-01-30", "2027-02-02", "2027-02-05", "2027-02-08", "2027-02-11", "2027-02-14", "2027-02-17", "2027-02-20", "2027-02-23", "2027-02-26", "2027-03-01"]);
  const every2 = habit({ start_date: "2026-12-31", every: 2 });
  assert.deepEqual(daysFrom("2026-12-30", 5).map((d) => dueOn(every2, d)), [false, true, false, true, false]);
});
