import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays } from "../src/format.ts";
import { statBuckets, statStep, statSwitch, statWindow, type Range } from "../src/pcday.ts";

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
  assert.equal(statSwitch("month", "2026-10-07", TODAY), "2026-10-31");
  assert.equal(statSwitch("month", "2026-11-03", TODAY), "2026-11-30");
  // День в текущем месяце → текущий месяц, до сегодня.
  assert.equal(statSwitch("month", "2026-12-03", TODAY), TODAY);
  // Из «Месяца» → неделя, кончающаяся последним показанным днём месяца.
  assert.equal(statSwitch("week", "2026-10-31", TODAY), "2026-10-31");
  assert.deepEqual(statWindow("week", statSwitch("week", "2026-10-31", TODAY), TODAY), { from: "2026-10-25", to: "2026-10-31", last: "2026-10-31" });
  assert.equal(statSwitch("week", TODAY, TODAY), TODAY);
  assert.equal(statSwitch("day", "2026-02-28", TODAY), "2026-02-28");
  // Будущего дня не бывает.
  assert.equal(statSwitch("day", "2026-12-20", TODAY), TODAY);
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
