import assert from "node:assert/strict";
import { test } from "node:test";
import type { DayEmoji } from "../src/dayEmoji.ts";
import { daysWord, EMOJI_MONTHS, monthCounts, monthName, yearMonths } from "../src/emojistats.ts";

// Статистика значка дня в «Дневнике»: дни с ним по 12 месяцам (по выбранный), «за год», подписи.

const e = (emoji: string): DayEmoji => ({ emoji, what: "", why: [] });

test("yearMonths: 12 месяцев, последний — выбранный, через границу года", () => {
  const m = yearMonths("2026-03");
  assert.equal(m.length, EMOJI_MONTHS);
  assert.equal(m[0], "2025-04");
  assert.equal(m.at(-1), "2026-03");
});

test("monthCounts: считает дни со значком по месяцам, чужие месяцы и значки — мимо", () => {
  const map = new Map<string, DayEmoji[]>([
    ["2026-12-02", [e("💼"), e("🎮")]],
    ["2026-12-04", [e("💼")]],
    ["2026-11-10", [e("💼")]],
    ["2026-11-11", [e("🎮")]],
    ["2025-12-01", [e("💼")]], // 13-й месяц назад — не входит
  ]);
  const c = monthCounts(map, "💼", yearMonths("2026-12"));
  assert.deepEqual(c.slice(-2), [{ month: "2026-11", n: 1 }, { month: "2026-12", n: 2 }]);
  assert.equal(c.reduce((s, x) => s + x.n, 0), 3);
  assert.equal(c[0].month, "2026-01");
});

test("monthCounts: с today дни впереди (запланированное, решение 86) не считаются", () => {
  const map = new Map<string, DayEmoji[]>([["2026-12-02", [e("👨‍👩‍👧")]], ["2026-12-07", [e("👨‍👩‍👧")]], ["2026-12-14", [e("👨‍👩‍👧")]]]);
  assert.equal(monthCounts(map, "👨‍👩‍👧", yearMonths("2026-12"), "2026-12-07").at(-1)!.n, 2);
  assert.equal(monthCounts(map, "👨‍👩‍👧", yearMonths("2026-12")).at(-1)!.n, 3);
});

test("подписи: месяц с годом только у прошлого года, дни по-русски", () => {
  assert.equal(monthName("2026-03", "2026"), "Март");
  assert.equal(monthName("2025-11", "2026"), "Ноябрь 2025");
  assert.deepEqual([0, 1, 2, 5, 11, 21, 22, 112].map(daysWord), ["0 дней", "1 день", "2 дня", "5 дней", "11 дней", "21 день", "22 дня", "112 дней"]);
});
