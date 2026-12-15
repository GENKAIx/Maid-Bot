import assert from "node:assert/strict";
import { test } from "node:test";
import { BED_AUTO, bounds, fromScale, MARKS, place, quietText, span, toScale } from "../src/rinaday.ts";

// «День Рины» (web/src/rinaday.ts, экран RinaDay.tsx, 30.11.2026): шкала суток от 04:00, метки не перескакивают друг через друга,
// у каждой — свои пределы, как у сервера; подпись тихих часов.

const day = (...times: string[]) => times.map(toScale);

test("шкала начинается в 04:00, отбой после полуночи — правее итога", () => {
  assert.equal(toScale("04:00"), 0);
  assert.equal(toScale("03:59"), 1439);
  assert.equal(fromScale(toScale("00:15")), "00:15");
  assert.ok(toScale("00:15") > toScale("22:45"));
  assert.deepEqual(MARKS.map((m) => m.key), ["wake", "morning_time", "habit_first", "tomorrow_time", "evening_time", "bed"]);
});

test("пределы: свои (подъём 04:00–11:59, итог до 23:59, отбой 18:00–03:59) и соседи на шаг", () => {
  const t = day("06:00", "08:00", "19:00", "20:30", "22:45", "00:15");
  assert.deepEqual(bounds(0, t).map(fromScale), ["04:00", "07:45"]); // подъём: не раньше 04:00, не позже списка − 15
  assert.deepEqual(bounds(4, t).map(fromScale), ["20:45", "23:59"]); // итог: после «что завтра», до полуночи
  assert.deepEqual(bounds(5, t).map(fromScale), ["23:00", "03:59"]); // отбой: после итога, до 03:59
  // Привычки: и раньше второго вопроса (extraHi).
  assert.deepEqual(bounds(2, t, toScale("20:00") - 15).map(fromScale), ["08:15", "19:45"]);
  // Шаг и пределы.
  assert.equal(fromScale(place(toScale("23:58"), bounds(5, t))), "00:00");
  assert.equal(fromScale(place(1500, bounds(5, t))), "03:59"); // утащили за правый край
});

test("пределы: сосед, сохранённый не по порядку, не держит метку", () => {
  // «Что завтра» 23:30 позже итога 22:00 (так было сохранено до шкалы): итог можно двигать в своих пределах.
  const t = day("07:00", "09:00", "12:00", "23:30", "22:00", "23:45");
  const [lo, hi] = bounds(4, t);
  assert.ok(lo <= t[4] && t[4] <= hi);
  assert.equal(fromScale(hi), "23:30");
});

test("без своего отбоя Рина спит с 23:00, а тихие часы не действуют", () => {
  assert.equal(BED_AUTO, "23:00");
  assert.match(quietText(true, "07:00", "auto"), /нужен свой отбой/);
});

test("тихие часы: подпись", () => {
  assert.equal(quietText(true, "06:00", "00:15"), "00:15–06:00, 5 ч 45 мин, молчу");
  assert.equal(quietText(true, "07:00", "23:00"), "23:00–07:00, 8 ч, молчу");
  assert.equal(quietText(false, "07:00", "23:00"), "выключены");
  assert.equal(span(345), "5 ч 45 мин");
});
