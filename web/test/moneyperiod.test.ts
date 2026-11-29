import assert from "node:assert/strict";
import { test } from "node:test";
import { catTotals, moneyWindow, spendBars, spendTitle } from "../src/moneyview.ts";
import { statBuckets, STAT_RANGES } from "../src/pcday.ts";
import type { MoneyRow } from "../src/types.ts";

// «Обзор → Деньги» (29.11.2026): у денег общий период статистики (День · Неделя · Месяц · 3 месяца · Год) и общие ‹ ›.
// День — записи и итог дня, без столбиков; Неделя и Месяц — по дням; 3 месяца — по неделям; Год — по месяцам. Дни — строки
// «ГГГГ-ММ-ДД» по местному календарю (как todayKey и addDays в format.ts): неделя с понедельника в любом поясе. Пояс
// нарочно западнее Гринвича — там «new Date("2026-11-30")» — ещё воскресенье, 29-е.
process.env.TZ = "America/Los_Angeles";

let id = 0;
const row = (day_key: string, amount: number, category = "продукты", kind: MoneyRow["kind"] = "expense"): MoneyRow =>
  ({ id: ++id, day_key, kind, amount, currency: "RUB", category, note: "" });
const win = (range: string, end: string, today = end) => moneyWindow(STAT_RANGES.find((r) => r.id === range)!.id, end, today);
const sum = (b: { parts: { value: number }[] }) => b.parts.reduce((s, p) => s + p.value, 0);

test("окно периода: от и до — как у статистики; день — один день", () => {
  assert.deepEqual(win("day", "2026-11-29"), { from: "2026-11-29", to: "2026-11-29", load: "2026-11-29", month: null });
  assert.deepEqual(win("week", "2026-11-29"), { from: "2026-11-23", to: "2026-11-29", load: "2026-11-23", month: null });
  assert.equal(win("month", "2026-11-29").from, "2026-10-31");
  assert.equal(win("quarter", "2026-11-29").from, "2026-08-31");
  assert.equal(win("year", "2026-11-29").from, "2025-11-30");
});

test("прогноз до конца месяца — только у «Месяца», который кончается сегодня; грузится и начало месяца", () => {
  assert.deepEqual(win("month", "2026-11-29"), { from: "2026-10-31", to: "2026-11-29", load: "2026-10-31", month: "2026-11" });
  // 31-е: 30 дней назад — уже 2-е, но для прогноза нужен весь месяц с 1-го.
  assert.deepEqual(win("month", "2026-12-31"), { from: "2026-12-02", to: "2026-12-31", load: "2026-12-01", month: "2026-12" });
  assert.equal(win("month", "2026-10-15", "2026-11-29").month, null, "прошлый период — без прогноза");
  assert.equal(win("week", "2026-11-29").month, null);
  assert.equal(win("year", "2026-11-29").month, null);
});

test("неделя и месяц — столбик на день; сегодня подписано, траты попадают в свой день через границу месяца", () => {
  const w = win("week", "2026-11-29");
  const week = spendBars([row("2026-11-23", 100), row("2026-11-29", 50), row("2026-11-29", 25, "кафе")], w.from, w.to, "day", "2026-11-29");
  assert.equal(week.length, 7);
  assert.deepEqual(week.map((b) => b.label), ["23", "24", "25", "26", "27", "28", "сегодня, 29"]);
  assert.deepEqual(week.map(sum), [100, 0, 0, 0, 0, 0, 75]);
  assert.ok(week[6].mark && !week[5].mark);
  assert.deepEqual(week[6].parts.map((p) => p.key), ["продукты", "кафе"], "части — по категориям, крупные первыми");
  const m = win("month", "2026-11-29");
  const month = spendBars([row("2026-10-31", 300), row("2026-11-01", 200), row("2026-10-30", 999)], m.from, m.to, "day", "2026-11-29");
  assert.equal(month.length, 30);
  assert.equal(month[0].title, "31 октября, суббота");
  assert.deepEqual([sum(month[0]), sum(month[1])], [300, 200]);
  assert.equal(month.reduce((s, b) => s + sum(b), 0), 500, "трата до начала периода не считается");
});

test("3 месяца — по неделям с понедельника (в любом поясе), первая неделя неполная", () => {
  const q = win("quarter", "2026-11-29");
  const bars = spendBars([row("2026-08-31", 10), row("2026-11-29", 7), row("2026-11-23", 3), row("2026-11-22", 1)], q.from, q.to, "week", "2026-11-29");
  const b = statBuckets(q.from, q.to, "week");
  assert.equal(b[0].key, "2026-08-31", "31 августа 2026 — понедельник");
  assert.ok(b.every((x) => x.days.length === 7), "91 день с понедельника — ровно 13 недель");
  assert.equal(b.length, 13);
  assert.equal(b.at(-1)!.key, "2026-11-23");
  assert.deepEqual(b.at(-1)!.days, ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29"]);
  assert.deepEqual([sum(bars[0]), sum(bars.at(-2)!), sum(bars.at(-1)!)], [10, 1, 10]);
  assert.equal(bars.at(-1)!.title, "неделя с 23 ноя");
  // Период со среды: первая неделя — со среды до воскресенья, дальше с понедельника.
  const odd = statBuckets("2026-11-25", "2026-12-08", "week");
  assert.deepEqual(odd.map((x) => [x.key, x.days.length]), [["2026-11-23", 5], ["2026-11-30", 7], ["2026-12-07", 2]]);
});

test("год — по месяцам: граница месяца, неполные крайние месяцы", () => {
  const y = win("year", "2026-11-29");
  const bars = spendBars([row("2026-01-31", 40), row("2026-02-01", 60), row("2025-11-30", 5), row("2026-11-29", 1)], y.from, y.to, "month", "2026-11-29");
  assert.equal(bars.length, 13, "365 дней с 30 ноября — 13 месяцев, крайние неполные");
  assert.deepEqual(bars.map((b) => b.label), ["Ноя", "Дек", "Янв", "Фев", "Мар", "Апр", "Май", "Июн", "Июл", "Авг", "Сен", "Окт", "Ноя"]);
  assert.equal(bars[0].title, "Ноябрь 2025");
  assert.deepEqual([sum(bars[0]), sum(bars[2]), sum(bars[3]), sum(bars[12])], [5, 40, 60, 1]);
  assert.ok(bars.every((b) => !b.mark), "у месяцев «сегодня» не подписано");
});

test("доходы в столбики расходов не идут; пустой период — столбики есть, все нулевые", () => {
  const w = win("week", "2026-11-29");
  const bars = spendBars([row("2026-11-25", 90_000, "зарплата", "income")], w.from, w.to, "day", "2026-11-29");
  assert.equal(bars.length, 7);
  assert.ok(bars.every((b) => sum(b) === 0));
  assert.deepEqual(spendBars([], w.from, w.to, "day", "2026-11-29").map(sum), [0, 0, 0, 0, 0, 0, 0]);
});

test("категории: итог по каждой, крупные первыми, регистр и пустая — как catKey", () => {
  assert.deepEqual(catTotals([row("2026-11-01", 100, "Кафе"), row("2026-11-02", 300, "продукты"), row("2026-11-03", 50, "кафе "), row("2026-11-03", 7, ""),
    row("2026-11-04", 1000, "зарплата", "income")]), [["продукты", 300], ["кафе", 150], ["другое", 7]]);
});

test("заголовок столбиков по группе периода", () => {
  assert.equal(spendTitle("day"), "Расходы по дням");
  assert.equal(spendTitle("week"), "Расходы по неделям");
  assert.equal(spendTitle("month"), "Расходы по месяцам");
});
