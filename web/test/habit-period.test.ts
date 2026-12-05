import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { monthTally } from "../src/habitpanel.ts";
import { monthStarts, parseRange, rangeQuery, rangeTitle, rangeWindow, rangeWord, snapEnd, stepEnd } from "../src/habitperiod.ts";

// Период сетки «Привычки» (05.12.2026): «Месяц · 3 месяца · Год · Всё»; окно кончается показанным месяцем, ‹ › — на весь период.

test("период: сохранённое значение, мусор — «Месяц»", () => {
  assert.equal(parseRange("year"), "year");
  assert.equal(parseRange("3m"), "3m");
  assert.equal(parseRange("all"), "all");
  assert.equal(parseRange(null), "month");
  assert.equal(parseRange("week"), "month");
});

test("окно и запрос: месяц — ?month=, 3 месяца и год — календарные месяцы, кончая показанным; «Всё» — from=all", () => {
  assert.equal(rangeQuery("month", "2026-11", "2026-12"), "/api/habits?month=2026-11");
  assert.deepEqual(rangeWindow("3m", "2026-11", "2026-12"), { from: "2026-09-01", to: "2026-11-30" });
  assert.equal(rangeQuery("3m", "2026-02", "2026-12"), "/api/habits?from=2025-12-01&to=2026-02-28");
  assert.deepEqual(rangeWindow("year", "2026-11", "2026-12"), { from: "2025-12-01", to: "2026-11-30" });
  assert.equal(rangeQuery("year", "2024-12", "2026-12"), "/api/habits?from=2024-01-01&to=2024-12-31");
  // «Всё» — до конца текущего месяца, показанный месяц не важен.
  assert.equal(rangeQuery("all", "2026-03", "2026-12"), "/api/habits?from=all&to=2026-12-31");
});

test("‹ › листают на весь период; «Всё» не листается", () => {
  assert.equal(stepEnd("month", "2026-01", -1), "2025-12");
  assert.equal(stepEnd("3m", "2026-11", -1), "2026-08");
  assert.equal(stepEnd("3m", "2026-11", 1), "2027-02");
  assert.equal(stepEnd("year", "2026-11", -1), "2025-11");
  assert.equal(stepEnd("all", "2026-11", -1), "2026-11");
});

test("› не уводит 3 месяца и год за текущий месяц: конец окна встаёт на него (сегодня 2026-12-05)", () => {
  const now = "2026-12";
  // С /habits/2026-11 выбрали «Год» — экран уходит на /habits, окно кончается декабрём.
  assert.equal(rangeWindow("year", now, now).to, "2026-12-31");
  // › из окна, кончавшегося ноябрём: декабрь 2026, а не ноябрь 2027.
  assert.equal(stepEnd("year", "2026-11", 1, now), "2026-12");
  assert.equal(stepEnd("3m", "2026-11", 1, now), "2026-12");
  // Не перескакивает — шаг на весь период; назад — как раньше.
  assert.equal(stepEnd("3m", "2026-08", 1, now), "2026-11");
  assert.equal(stepEnd("year", "2026-12", -1, now), "2025-12");
  // Уже на текущем — › никуда не ведёт.
  assert.equal(stepEnd("year", now, 1, now), now);
  // Месяц листается в будущее как раньше; «Всё» не листается.
  assert.equal(stepEnd("month", now, 1, now), "2027-01");
  assert.equal(snapEnd("all", "2026-11", "2027-11", now), "2027-11");
});

test("заголовок окна", () => {
  assert.equal(rangeTitle("month", "2026-11"), "Ноябрь 2026");
  assert.equal(rangeTitle("3m", "2026-11"), "Сентябрь – ноябрь 2026");
  assert.equal(rangeTitle("3m", "2027-01"), "Ноябрь 2026 – январь 2027");
  assert.equal(rangeTitle("year", "2026-11"), "Декабрь 2025 – ноябрь 2026");
  assert.equal(rangeTitle("year", "2026-12"), "Январь – декабрь 2026");
  assert.equal(rangeTitle("all", "2026-11"), "Всё время");
  assert.equal(rangeWord("year"), "за год");
});

test("начала месяцев в шапке: только у окна длиннее месяца", () => {
  assert.equal(monthStarts(["2026-11-01", "2026-11-02"]).size, 0);
  const m = monthStarts(["2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02", "2026-12-01"]);
  assert.deepEqual([...m], [["2026-10-30", "окт"], ["2026-11-01", "ноя"], ["2026-12-01", "дек"]]);
  assert.equal(monthStarts([]).size, 0);
});

test("итог «N из M» — за всё окно до сегодня", () => {
  const days = [
    { day: "2026-10-31", due: true, status: "done" },
    { day: "2026-11-15", due: true, status: null },
    { day: "2026-12-04", due: true, status: "skipped" },
    { day: "2026-12-05", due: true, status: null },
    { day: "2026-12-06", due: true, status: "done" },
  ];
  // Сегодня без отметки не считается, завтрашнее — тоже.
  assert.deepEqual(monthTally(days, "2026-12-05"), { done: 1, due: 3 });
});

test("страница привычек: период, длинное окно, прокрутка к сегодня", () => {
  const src = readFileSync(new URL("../src/screens/Habits.tsx", import.meta.url), "utf8");
  assert.match(src, /<Segment value=\{range\} options=\{RANGES\} onChange=\{pickRange\} \/>/);
  assert.match(src, /localStorage\.getItem\(RANGE_KEY\)/);
  assert.match(src, /get<HabitMonth>\(rangeQuery\(range, current, now\)\)/);
  // «Всё» — без ‹ ›.
  assert.match(src, /range !== "all" && <button className="ghost" onClick=\{\(\) => go\(stepEnd\(range, current, -1, now\)\)\}/);
  assert.match(src, /go\(stepEnd\(range, current, 1, now\)\)/);
  // Сменили период — снова текущий месяц.
  assert.match(src, /function pickRange\(v: HabitRange\) \{\s*setRange\(v\);\s*saveRange\(v\);\s*navigate\("\/habits"\);/);
  // Окно сменилось — сетка снова открывается на сегодняшнем дне.
  assert.match(src, /seenToday\.current === key/);
  assert.match(src, /long \? "22px" : "minmax\(18px, 1fr\)"/);
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(css, /\.habit-grid:has\(\.hg-m1\) \{ width: max-content; \}/);
});

test("сбой загрузки окна не запирает экран: шапка с ‹ › и периодом остаётся, плашка с «Повторить»", () => {
  const src = readFileSync(new URL("../src/screens/Habits.tsx", import.meta.url), "utf8");
  assert.match(src, /if \(error\) return <div className="screen habits">\{head\}<LoadError error=\{error\} onRetry=\{retry\} \/><\/div>;/);
  // В шапке — и стрелки, и выбор периода.
  const head = /const head = \(([\s\S]*?)\n  \);/.exec(src)?.[1] ?? "";
  assert.match(head, /stepEnd\(range, current, -1, now\)/);
  assert.match(head, /<Segment value=\{range\} options=\{RANGES\} onChange=\{pickRange\} \/>/);
  assert.match(src, /const retry = \(\) => \{ setError\(""\); setAgain\(\(n\) => n \+ 1\); \};/);
  assert.match(src, /\}, \[range, current, now, version, again\]\);/);
  assert.doesNotMatch(src, /<Empty>Не загрузилось/);
});
