import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { catTotals, moneyWindow, monthForecast, signed, spendBars, spendTitle } from "../src/moneyview.ts";
import { statBuckets, STAT_RANGES } from "../src/pcday.ts";
import { MoneyRecords } from "../src/screens/Money.tsx";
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
const TODAY = "2026-11-29";
const sum = (b: { parts: { value: number }[] }) => b.parts.reduce((s, p) => s + p.value, 0);

test("окно периода: от и до — как у статистики; день — один день", () => {
  assert.deepEqual(win("day", "2026-11-29"), { from: "2026-11-29", to: "2026-11-29", last: "2026-11-29", month: null });
  assert.deepEqual(win("week", "2026-11-29"), { from: "2026-11-23", to: "2026-11-29", last: "2026-11-29", month: null });
  // С 30.11.2026 «Месяц» — календарный: данные грузятся за весь месяц.
  assert.deepEqual(win("month", "2026-11-29"), { from: "2026-11-01", to: "2026-11-30", last: "2026-11-29", month: "2026-11" });
  assert.equal(win("quarter", "2026-11-29").from, "2026-08-31");
  assert.equal(win("year", "2026-11-29").from, "2025-11-30");
});

test("прогноз до конца месяца — у текущего календарного месяца всегда, у прошлого — нет (там итог)", () => {
  assert.equal(win("month", "2026-11-29").month, "2026-11");
  assert.equal(win("month", "2026-11-30").month, "2026-11", "последнее число");
  assert.equal(win("month", "2026-12-01").month, "2026-12", "1-е число");
  assert.equal(win("month", "2026-12-14").month, "2026-12", "середина месяца");
  assert.equal(win("month", "2026-11-30", "2026-12-14").month, null, "прошлый месяц — без прогноза, он кончился");
  assert.equal(win("month", "2025-12-31", "2026-12-14").month, null);
  assert.equal(win("week", "2026-11-29").month, null);
  assert.equal(win("year", "2026-11-29").month, null);
  // Трат в месяце ещё нет — прогноз всё равно есть, ноль.
  assert.deepEqual(monthForecast([], "2026-12", "2026-12-14"), { today: 14, perDay: 0, total: 0 });
  const f = monthForecast([row("2026-12-01", 1400), row("2026-11-30", 999)], "2026-12", "2026-12-14")!;
  assert.deepEqual([f.perDay, f.total], [100, 3100], "темп — по дням до сегодня, прогноз — на 31 день");
  assert.equal(monthForecast([], "2026-11", "2026-12-14"), null, "прошлый месяц — без прогноза");
});

test("неделя и месяц — столбик на день, подпись — число дня, сегодня выделено; траты попадают в свой день через границу месяца", () => {
  const w = win("week", "2026-11-29");
  const week = spendBars([row("2026-11-23", 100), row("2026-11-29", 50), row("2026-11-29", 25, "кафе")], w.from, w.to, "day", TODAY);
  assert.equal(week.length, 7);
  // Подпись — число, как у остальных разделов («сегодня, 29» вылезало за рамку карточки); сегодня — выделено (mark).
  assert.deepEqual(week.map((b) => b.label), ["23", "24", "25", "26", "27", "28", "29"]);
  assert.deepEqual(week.map((b) => b.mark), [false, false, false, false, false, false, true]);
  assert.deepEqual(week.map(sum), [100, 0, 0, 0, 0, 0, 75]);
  assert.deepEqual(week[6].parts.map((p) => p.key), ["продукты", "кафе"], "части — по категориям, крупные первыми");
  const m = win("month", "2026-11-29");
  const month = spendBars([row("2026-10-31", 300), row("2026-11-01", 200), row("2026-11-02", 50)], m.from, m.to, "day", TODAY, m.last);
  assert.equal(month.length, 30, "весь ноябрь");
  assert.equal(month[0].title, "1 ноября, воскресенье");
  assert.deepEqual([sum(month[0]), sum(month[1])], [200, 50]);
  assert.equal(month.reduce((s, b) => s + sum(b), 0), 250, "трата прошлого месяца не считается");
  // Дни после сегодня — пустые будущие места.
  assert.deepEqual(month.map((b) => b.future), [...Array(29).fill(false), true]);
});

test("3 месяца — по неделям с понедельника (в любом поясе), первая неделя неполная", () => {
  const q = win("quarter", "2026-11-29");
  const bars = spendBars([row("2026-08-31", 10), row("2026-11-29", 7), row("2026-11-23", 3), row("2026-11-22", 1)], q.from, q.to, "week", TODAY);
  const b = statBuckets(q.from, q.to, "week");
  assert.equal(b[0].key, "2026-08-31", "31 августа 2026 — понедельник");
  assert.ok(b.every((x) => x.days.length === 7), "91 день с понедельника — ровно 13 недель");
  assert.equal(b.length, 13);
  assert.equal(b.at(-1)!.key, "2026-11-23");
  assert.deepEqual(b.at(-1)!.days, ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29"]);
  assert.deepEqual([sum(bars[0]), sum(bars.at(-2)!), sum(bars.at(-1)!)], [10, 1, 10]);
  assert.equal(bars.at(-1)!.title, "неделя с 23 ноя");
  assert.equal(bars[0].title, "неделя с 31 авг", "полная неделя — без пометки");
  // Период со среды: первая неделя — со среды до воскресенья, дальше с понедельника.
  const odd = statBuckets("2026-11-25", "2026-12-08", "week");
  assert.deepEqual(odd.map((x) => [x.key, x.days.length]), [["2026-11-23", 5], ["2026-11-30", 7], ["2026-12-07", 2]]);
});

test("год — по месяцам: граница месяца, неполные крайние месяцы", () => {
  const y = win("year", "2026-11-29");
  const bars = spendBars([row("2026-01-31", 40), row("2026-02-01", 60), row("2025-11-30", 5), row("2026-11-29", 1)], y.from, y.to, "month", TODAY);
  assert.equal(bars.length, 13, "365 дней с 30 ноября — 13 месяцев, крайние неполные");
  assert.deepEqual(bars.map((b) => b.label), ["Ноя", "Дек", "Янв", "Фев", "Мар", "Апр", "Май", "Июн", "Июл", "Авг", "Сен", "Окт", "Ноя"]);
  // Деньги в столбике — сумма, неполный крайний месяц занижен: в подсказке — сколько в нём дней.
  assert.equal(bars[0].title, "Ноябрь 2025 · 1 день из 30");
  assert.equal(bars[1].title, "Декабрь 2025", "полный месяц — без пометки");
  assert.equal(bars[12].title, "Ноябрь 2026 · 29 дней из 30");
  assert.deepEqual([sum(bars[0]), sum(bars[2]), sum(bars[3]), sum(bars[12])], [5, 40, 60, 1]);
  assert.ok(bars.every((b) => !b.mark), "у месяцев сегодня не выделено");
});

test("доходы в столбики расходов не идут; пустой период — столбики есть, все нулевые", () => {
  const w = win("week", "2026-11-29");
  const bars = spendBars([row("2026-11-25", 90_000, "зарплата", "income")], w.from, w.to, "day", TODAY);
  assert.equal(bars.length, 7);
  assert.ok(bars.every((b) => sum(b) === 0));
  assert.deepEqual(spendBars([], w.from, w.to, "day", TODAY).map(sum), [0, 0, 0, 0, 0, 0, 0]);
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

test("неполная неделя в подсказке столбика: сколько дней из 7", () => {
  const bars = spendBars([], "2026-11-25", "2026-12-08", "week", TODAY);
  assert.deepEqual(bars.map((b) => b.title), ["неделя с 23 ноя · 5 дней из 7", "неделя с 30 ноя", "неделя с 7 дек · 2 дня из 7"]);
});

test("итог со знаком: ноль — без знака", () => {
  const f = (v: number) => `${v} ₽`;
  assert.equal(signed(0, f), "0 ₽");
  assert.equal(signed(-0, f), "0 ₽");
  assert.equal(signed(1500, f), "+1500 ₽");
  assert.equal(signed(-2808, f), "−2808 ₽");
});

test("записи: у «Дня» строки-заголовка дня нет (день — в заголовке периода, сумма — в плитках), у периода — по дням", () => {
  const rows = [row("2026-11-30", 2000, "кафе"), row("2026-11-30", 808), row("2026-11-29", 0, "зарплата", "income")];
  const html = (oneDay: boolean) => renderToStaticMarkup(createElement(MoneyRecords, { rows: oneDay ? rows.slice(0, 2) : rows, oneDay, fmt: (v: number) => `${v} ₽`, today: "2026-11-30" }));
  const day = html(true);
  assert.ok(!day.includes("money-day"), day);
  assert.ok(!day.includes("Сегодня"));
  assert.equal((day.match(/<li/g) ?? []).length, 2);
  const period = html(false);
  assert.equal((period.match(/money-day/g) ?? []).length, 2);
  assert.ok(period.includes("Сегодня") && period.includes("Вчера"));
  assert.ok(period.includes("−2808 ₽"));
  assert.ok(period.includes(">0 ₽<"), "день с нулём — без знака");
});
