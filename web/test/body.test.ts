import assert from "node:assert/strict";
import { test } from "node:test";
import { bucketPoints, dayMap, kg, lastDay, stepsLine, weightLine, weightReached, weightScale } from "../src/body.ts";
import { statBuckets } from "../src/pcday.ts";
import type { MetricRow } from "../src/types.ts";

// «Обзор → Шаги и вес» (web/src/body.ts, экран BodyCards.tsx, 30.11.2026): значение дня — последнее записанное, точки по
// столбикам периода, строки под крупным числом, шкала веса не от нуля.

const m = (id: number, day: string, key: string, value: number) => ({ id, day_key: day, key, value } as MetricRow);

test("значение дня — последняя запись; дни после last не берутся", () => {
  const rows = [m(1, "2026-11-20", "weight", 73), m(5, "2026-11-20", "weight", 72.4), m(3, "2026-11-21", "weight", 72.8), m(4, "2026-11-22", "weight", 72), m(6, "2026-11-20", "steps", 100)];
  const w = dayMap(rows, "weight", "2026-11-21");
  assert.deepEqual([...w], [["2026-11-20", 72.4], ["2026-11-21", 72.8]]);
  assert.deepEqual(lastDay(w), ["2026-11-21", 72.8]);
  assert.equal(lastDay(new Map()), null);
});

test("точки по столбикам: неделями — среднее, будущее — без точки", () => {
  const bs = statBuckets("2026-11-02", "2026-11-15", "week", "2026-11-10");
  const days = new Map([["2026-11-02", 74], ["2026-11-04", 73], ["2026-11-10", 72]]);
  const pts = bucketPoints(bs, days);
  assert.deepEqual(pts.map((p) => [p.i, p.value]), [[0, 73.5], [1, 72]]);
  const month = statBuckets("2026-11-01", "2026-11-30", "day", "2026-11-27");
  assert.equal(bucketPoints(month, new Map([["2026-11-28", 70]])).length, 0); // 28-е — будущее
});

test("строка веса: изменение за период и до цели, в обе стороны", () => {
  const pts = [{ i: 0, value: 73.7, title: "" }, { i: 29, value: 72.4, title: "" }];
  assert.equal(weightLine(pts, 72.4, 71.5, "за месяц"), "−1,3 кг за месяц · до цели 0,9 кг");
  assert.equal(weightLine(pts, 72.4, null, "за месяц"), "−1,3 кг за месяц");
  assert.equal(weightLine(pts, 72.4, 72.5, "за месяц"), "−1,3 кг за месяц · ✓ цель достигнута");
  assert.equal(weightLine([pts[1]], 72.4, 75, "за месяц"), "до цели 2,6 кг"); // набирают вес, одна точка
  assert.equal(weightReached(60, 62, 61), true);
  assert.equal(weightReached(60, 60.5, 61), false);
  assert.equal(kg(72), "72,0");
});

test("строка шагов: дни с целью и остаток сегодня", () => {
  const days = new Map([["2026-11-25", 9000], ["2026-11-26", 5000], ["2026-11-27", 6840]]);
  const shown = ["2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"];
  assert.equal(stepsLine(days, shown, 8000, "2026-11-27"), "цель выполнена 1 из 3 дней · сегодня осталось 1 160");
  assert.equal(stepsLine(days, shown, 5000, "2026-11-27"), "цель выполнена 3 из 3 дней · ✓ сегодня есть");
  assert.equal(stepsLine(new Map([["2026-11-25", 9000]]), shown, 8000, "2026-12-01"), "цель выполнена 1 из 1 дня");
  assert.equal(stepsLine(new Map(), shown, 8000, "2026-11-27"), "");
});

test("шкала веса: не от нуля, цель внутри, не больше ~5 делений", () => {
  const s = weightScale([73.7, 72.4], 71.5);
  assert.deepEqual([s.lo, s.hi], [71, 74]);
  assert.ok(s.ticks.length <= 6);
  const wide = weightScale([95, 70], null);
  assert.ok(wide.ticks.length <= 6 && wide.lo <= 70 && wide.hi >= 95, JSON.stringify(wide));
});
