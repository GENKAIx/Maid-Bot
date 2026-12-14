import assert from "node:assert/strict";
import { test } from "node:test";
import { ageText, dateGroups, formOf } from "../src/dates.ts";
import { dateChanged, datesCalendar } from "../src/datesCalendar.ts";
import type { DateItem } from "../src/types.ts";

// Вкладка «Даты» в «Планах» (screens/Dates.tsx), 19.11.2026: даты не простынёй, а «Скоро» (30 дней) и по месяцам;
// возраст — «исполнится 30», только если год известен; форма правки открывается с днём, месяцем и годом даты.

let id = 0;
const item = (on: string, inDays: number, extra: Partial<DateItem> = {}): DateItem =>
  ({ id: ++id, title: "x", date_iso: on, type: "birthday", person: "", yearly: 1, on, inDays, age: null, year_known: false, ...extra });

test("скоро — 30 дней, остальное по месяцам по порядку, через Новый год", () => {
  const list = [item("2026-11-25", 6), item("2026-12-18", 29), item("2026-12-20", 31), item("2027-01-14", 56), item("2027-01-03", 45), item("2026-12-30", 41)];
  const g = dateGroups(list, 2026);
  assert.deepEqual(g.soon.map((x) => x.on), ["2026-11-25", "2026-12-18"]);
  assert.deepEqual(g.months.map((m) => [m.title, m.items.map((x) => x.on)]), [
    ["Декабрь", ["2026-12-20", "2026-12-30"]],
    ["Январь 2027", ["2027-01-03", "2027-01-14"]],
  ]);
});

test("возраст словами: только когда год известен", () => {
  assert.equal(ageText(item("2026-12-03", 14, { age: 30, year_known: true })), "исполнится 30");
  assert.equal(ageText(item("2026-12-03", 14, { age: 1, year_known: true })), "исполнится 1");
  assert.equal(ageText(item("2026-12-03", 14, { age: 5, year_known: true, type: "anniversary" })), "5 лет");
  assert.equal(ageText(item("2026-12-03", 14, { age: 22, year_known: true, type: "other" })), "22 года");
  assert.equal(ageText(item("2026-12-03", 14, { age: 1, year_known: false })), "");
  assert.equal(ageText(item("2026-12-03", 14, { age: 0, year_known: true })), "");
});

test("форма правки: день, месяц и год (год — только известный)", () => {
  assert.deepEqual(formOf(item("2026-12-03", 14, { date_iso: "1996-12-03", year_known: true, title: "ДР Ивана" })),
    { title: "ДР Ивана", day: 3, month: 12, year: "1996", type: "birthday", yearly: true });
  assert.deepEqual(formOf(item("2026-12-03", 14, { date_iso: "2026-12-03", year_known: false, type: "other", yearly: 0 })),
    { title: "x", day: 3, month: 12, year: "", type: "other", yearly: false });
  assert.deepEqual(formOf(null), { title: "", day: 1, month: 1, year: "", type: "birthday", yearly: true });
});

test("календарь ставит ежегодное событие на ближайшее наступление и собирает все даты дня", () => {
  const birthday = item("2027-01-02", 2, { date_iso: "1998-01-02", year_known: true, age: 29 });
  const holiday = item("2027-01-02", 2, { type: "holiday", yearly: 0 });
  const today = item("2026-12-31", 0);
  const list = [holiday, today, birthday];
  const cal = datesCalendar(list, null);
  assert.equal(cal.today, "2026-12-31");
  assert.equal(cal.selected, cal.today);
  assert.equal(cal.month, "2026-12");
  assert.equal(cal.lastMonth, "2027-01");
  assert.deepEqual(cal.byDay.get("2027-01-02"), [birthday, holiday]);
  assert.equal(cal.byDay.has(birthday.date_iso), false);
  const selected = datesCalendar(list, { id: holiday.id });
  assert.equal(selected.month, "2027-01");
  assert.equal(selected.selected, birthday.on);
});

test("календарь различает январь по году и при перелистывании не подменяет пустой месяц соседним", () => {
  const start = item("2027-01-01", 0);
  const end = item("2028-01-02", 366, { yearly: 0 });
  const dates = [start, end];
  const cal = datesCalendar(dates, { month: "2028-01" });
  assert.equal(cal.firstMonth, "2027-01");
  assert.equal(cal.lastMonth, "2028-01");
  assert.equal(cal.months[0].title, "Январь 2028");
  assert.equal(cal.selected, end.on);
  assert.equal(cal.byDay.get(end.on)?.length, 1);
  const empty = datesCalendar(dates, { month: "2027-06" });
  assert.equal(empty.month, "2027-06");
  assert.equal(empty.selected, undefined);
  assert.equal(datesCalendar([], null).byDay.size, 0);
});

test("новый список обновляет выбор при переносе и убирает удалённую дату", () => {
  const birthday = item("2028-02-29", 1, { date_iso: "1996-02-29" });
  const changed = { ...birthday, on: "2028-03-01", date_iso: "1996-03-01", inDays: 2 };
  const later = item("2028-04-04", 36);
  const focus = { id: birthday.id };
  assert.equal(datesCalendar([birthday, later], focus).today, "2028-02-28");
  const cal = datesCalendar([changed, later], focus);
  assert.equal(cal.month, "2028-03");
  assert.equal(cal.byDay.has(birthday.on), false);
  assert.equal(cal.selected, changed.on);
  assert.equal(datesCalendar([later], focus).selected, later.on);
  assert.equal(dateChanged(birthday, changed), true);
  assert.equal(dateChanged(birthday, { ...birthday, inDays: 0 }), false);
  assert.equal(dateChanged(birthday, { ...birthday, title: "Другое" }), true);
  assert.equal(dateChanged(birthday, undefined), true);
});
