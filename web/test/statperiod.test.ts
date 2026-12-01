import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays } from "../src/format.ts";
import { dayFacts } from "../src/dayrate.ts";
import { kindStats } from "../src/pckinds.ts";
import { barLabels, metricBars, statBuckets, statDays, statRows, statStep, statSwitch, statWindow, type Range } from "../src/pcday.ts";

// «Обзор»: с 30.11.2026 «Месяц» — календарный месяц (с 1-го по последнее число) во всех разделах, а не последние 30 дней.
// ‹ › листают целыми месяцами; у текущего месяца ось — весь месяц, дни после сегодня — пустые (будущие) места; последний
// показанный день (last) — сегодня или последнее число прошлого месяца. Остальные периоды — как были. Дни — строки
// «ГГГГ-ММ-ДД» по местному календарю; пояс нарочно западнее Гринвича.
process.env.TZ = "America/Los_Angeles";

const TODAY = "2026-12-14";

test("месяц — календарный: с 1-го по последнее число; у текущего последний показанный день — сегодня", () => {
  assert.deepEqual(statWindow("month", TODAY, TODAY), { from: "2026-12-01", to: "2026-12-31", last: "2026-12-14" });
  assert.deepEqual(statWindow("month", "2026-11-30", TODAY), { from: "2026-11-01", to: "2026-11-30", last: "2026-11-30" });
  assert.deepEqual(statWindow("month", "2026-11-30", "2026-11-30"), { from: "2026-11-01", to: "2026-11-30", last: "2026-11-30" }, "сегодня — последнее число");
  assert.deepEqual(statWindow("month", "2026-12-01", "2026-12-01"), { from: "2026-12-01", to: "2026-12-31", last: "2026-12-01" }, "сегодня — 1-е");
  // Любой день внутри месяца — тот же месяц.
  assert.deepEqual(statWindow("month", "2026-11-07", TODAY), { from: "2026-11-01", to: "2026-11-30", last: "2026-11-30" });
});

test("длина месяца: 31, 30, 28 и 29 дней (високосный февраль)", () => {
  const len = (end: string) => statBuckets(statWindow("month", end, "2030-01-01").from, statWindow("month", end, "2030-01-01").to, "day").length;
  assert.equal(len("2027-01-31"), 31);
  assert.equal(len("2027-04-30"), 30);
  assert.equal(len("2027-02-28"), 28);
  assert.equal(len("2028-02-29"), 29);
  assert.equal(statWindow("month", "2028-02-10", "2030-01-01").to, "2028-02-29");
  assert.equal(statWindow("month", "2100-02-10", "2200-01-01").to, "2100-02-28", "2100 — не високосный");
});

test("‹ › у месяца — целыми месяцами; вперёд не дальше сегодня; через Новый год", () => {
  assert.equal(statStep("month", TODAY, -1, TODAY), "2026-11-30");
  assert.equal(statStep("month", "2026-11-30", -1, TODAY), "2026-10-31");
  assert.equal(statStep("month", "2026-11-30", 1, TODAY), TODAY, "вперёд в текущий месяц — до сегодня");
  assert.equal(statStep("month", "2026-10-31", 1, TODAY), "2026-11-30");
  assert.equal(statStep("month", "2027-01-31", -1, "2027-03-10"), "2026-12-31");
  assert.equal(statStep("month", "2026-12-31", 1, "2027-03-10"), "2027-01-31");
  assert.equal(statStep("month", "2028-03-31", -1, "2029-01-01"), "2028-02-29");
  assert.equal(statStep("month", "2027-03-31", -1, "2029-01-01"), "2027-02-28");
  assert.equal(statStep("month", "2026-01-31", -1, TODAY), "2025-12-31");
});

test("остальные периоды — как были: окно кончается днём end, ‹ › — на длину периода", () => {
  assert.deepEqual(statWindow("day", "2026-11-29", TODAY), { from: "2026-11-29", to: "2026-11-29", last: "2026-11-29" });
  assert.deepEqual(statWindow("week", "2026-11-29", TODAY), { from: "2026-11-23", to: "2026-11-29", last: "2026-11-29" });
  assert.equal(statWindow("quarter", "2026-11-29", TODAY).from, "2026-08-31");
  assert.equal(statWindow("year", "2026-11-29", TODAY).from, "2025-11-30");
  const steps: [Range, number][] = [["day", 1], ["week", 7], ["quarter", 91], ["year", 365]];
  for (const [r, n] of steps) {
    assert.equal(statStep(r, "2026-11-29", -1, TODAY), addDays("2026-11-29", -n), r);
    assert.equal(statStep(r, "2026-11-29", 1, TODAY), addDays("2026-11-29", n), r);
  }
});

test("смена периода держит место: в «Месяц» — месяц показанного дня, из «Месяца» — его последний показанный день", () => {
  // Неделя или день в прошлом месяце → этот месяц.
  assert.equal(statSwitch("week", "month", "2026-10-07", TODAY), "2026-10-31");
  assert.equal(statSwitch("week", "month", "2026-11-03", TODAY), "2026-11-30");
  // День в текущем месяце → текущий месяц, до сегодня.
  assert.equal(statSwitch("week", "month", "2026-12-03", TODAY), TODAY);
  // Из «Месяца» → неделя, кончающаяся последним показанным днём месяца.
  assert.equal(statSwitch("month", "week", "2026-10-31", TODAY), "2026-10-31");
  assert.deepEqual(statWindow("week", statSwitch("month", "week", "2026-10-31", TODAY), TODAY), { from: "2026-10-25", to: "2026-10-31", last: "2026-10-31" });
  assert.equal(statSwitch("month", "week", TODAY, TODAY), TODAY);
  assert.equal(statSwitch("week", "day", "2026-02-28", TODAY), "2026-02-28");
  // Будущего дня не бывает.
  assert.equal(statSwitch("week", "day", "2026-12-20", TODAY), TODAY);
});

test("текущий месяц: ось — весь месяц, дни после сегодня — будущие места", () => {
  const w = statWindow("month", TODAY, TODAY);
  const b = statBuckets(w.from, w.to, "day", w.last);
  assert.equal(b.length, 31);
  assert.deepEqual(b.map((x) => x.label), Array.from({ length: 31 }, (_, i) => String(i + 1)));
  assert.equal(b.filter((x) => x.future).length, 17, "15–31 декабря");
  assert.equal(b.findIndex((x) => x.future), 14);
  assert.ok(!b[13].future, "сегодня — не будущее");
  // Прошлый месяц и другие периоды — без будущих мест.
  const p = statWindow("month", "2026-11-30", TODAY);
  assert.ok(statBuckets(p.from, p.to, "day", p.last).every((x) => !x.future));
  assert.ok(statBuckets("2026-11-23", "2026-11-29", "day").every((x) => !x.future), "без last — будущих нет");
});

test("щелчок по уже выбранному периоду — к сегодня, как раньше", () => {
  for (const r of ["day", "week", "month", "quarter", "year"] as Range[]) assert.equal(statSwitch(r, r, "2026-10-07", TODAY), TODAY, r);
});

test("через полночь внутри текущего месяца: последний показанный день — сегодня, › и «до сегодня» по нему", () => {
  // Страница открыта 14.12, после полуночи end остался 14.12, а сегодня уже 15.12.
  const w = statWindow("month", "2026-12-14", "2026-12-15");
  assert.equal(w.last, "2026-12-15", "показан текущий месяц до сегодня: › выключена, «до сегодня» нет");
  assert.equal(statStep("month", w.last, -1, "2026-12-15"), "2026-11-30");
  assert.equal(statSwitch("month", "week", w.last, "2026-12-15"), "2026-12-15", "неделя — до сегодня, а не до вчера");
  // Другие периоды: последний показанный день — сам end (вчера остаётся вчера).
  assert.equal(statWindow("week", "2026-12-14", "2026-12-15").last, "2026-12-14");
});

test("дни периода — только до последнего показанного дня: будущее с данными не попадает в средние и оценки", () => {
  const w = statWindow("month", TODAY, TODAY);
  const bs = statBuckets(w.from, w.to, "day", w.last);
  const days = statDays(bs, w.last);
  assert.equal(days.length, 14);
  assert.equal(days[days.length - 1], TODAY);
  assert.deepEqual(statDays([bs[20]], w.last), [], "будущий столбик — без дней");
  assert.deepEqual(statDays([bs[3]], w.last), ["2026-12-04"]);
  // Строка показателей с будущей датой (например, после импорта) не попадает в «Оценку дня».
  const metrics = [{ day_key: "2026-12-20", key: "rating_day", value: 9 }, { day_key: "2026-12-02", key: "rating_day", value: 6 }] as never[];
  const facts = dayFacts(days, { activity: [], metrics, sleep: new Map(), notes: [] });
  assert.deepEqual(facts.filter((f) => f.rating !== undefined).map((f) => f.day), ["2026-12-02"]);
});

test("подписи оси: обычный шаг всегда с первого дня, сегодняшний — всегда, соседняя с ним обычная прячется", () => {
  const month = Array.from({ length: 31 }, (_, i) => String(i + 1));
  const shown = (mark: number) => barLabels(month, mark).filter(Boolean);
  assert.deepEqual(shown(-1), ["1", "5", "9", "13", "17", "21", "25", "29"], "без сегодня — как было");
  assert.deepEqual(shown(2), ["1", "3", "5", "9", "13", "17", "21", "25", "29"], "3 декабря: «1» и «5» на месте");
  assert.deepEqual(shown(13), ["1", "5", "9", "14", "17", "21", "25", "29"], "14 декабря: «13» вплотную к «14» — прячется");
  assert.deepEqual(shown(1), ["1", "2", "5", "9", "13", "17", "21", "25", "29"], "2-е: первое число не прячется");
  assert.deepEqual(shown(0), ["1", "5", "9", "13", "17", "21", "25", "29"], "1-е — сегодня");
  assert.deepEqual(shown(30), ["1", "5", "9", "13", "17", "21", "25", "29", "31"], "31-е: «29» через день — не прячется");
  const week = ["23", "24", "25", "26", "27", "28", "29"];
  assert.deepEqual(barLabels(week, 6), week, "неделя — все подписи");
});

test("строки с будущей датой не попадают никуда: statRows — то же правило, что statDays", () => {
  const rows = [{ day_key: "2026-12-01" }, { day_key: "2026-12-14" }, { day_key: "2026-12-15" }, { day_key: "2026-12-24" }];
  assert.deepEqual(statRows(rows, "2026-12-14").map((r) => r.day_key), ["2026-12-01", "2026-12-14"]);
  const w = statWindow("month", TODAY, TODAY);
  const days = new Set(statDays(statBuckets(w.from, w.to, "day", w.last), w.last));
  assert.ok(rows.every((r) => days.has(r.day_key) === statRows([r], w.last).length > 0));
});

test("«Компьютер»: списки программ по видам — без будущих дней, как «в день» и «дн. с данными»", () => {
  const act = (day_key: string, app: number, game: number) =>
    ({ day_key, source: "pc", active_sec: app + game, afk_sec: 0, apps: [{ name: "chrome.exe", sec: app }], games: [{ name: "cs2", sec: game }] });
  const w = statWindow("month", TODAY, TODAY);
  const days = statDays(statBuckets(w.from, w.to, "day", w.last), w.last);
  const { apps, n } = kindStats([act("2026-12-10", 3600, 1800), act("2026-12-20", 7200, 9000)], days, w.last, {});
  assert.deepEqual(apps.map((a) => [a.name, a.sec, a.kind]), [["chrome", 3600, "other"], ["cs2", 1800, "game"]]);
  assert.equal(n, 1);
});

test("«Другие показатели»: среднее столбика — только по дням до сегодня", () => {
  const w = statWindow("month", TODAY, TODAY);
  const bs = statBuckets(w.from, w.to, "day", w.last);
  const m = (day_key: string, value: number) => ({ day_key, key: "pulse", value }) as never;
  const metrics = [m("2026-12-03", 60), m("2026-12-20", 90)];
  const bars = metricBars(metrics, "pulse", bs, w.last);
  assert.equal(bars[2].value, 60);
  assert.equal(bars[19].value, 0, "20 декабря — будущее, значения нет");
  assert.ok(bars[19].future);
  // Неделя «3 месяцев», где часть дней — после сегодня: среднее только по прошедшим.
  const wb = statBuckets("2026-12-14", "2026-12-20", "week", TODAY);
  assert.equal(metricBars([m("2026-12-14", 50), m("2026-12-16", 100)], "pulse", wb, TODAY)[0].value, 50);
});
