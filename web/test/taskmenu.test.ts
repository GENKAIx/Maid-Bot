import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { copyDay, TASK_MENU, timeOf } from "../src/taskmenu.ts";

// Меню задачи на сайте (Планы → Неделя): пункты как ПКМ по задаче в виджете, копия — на завтра, время — проверка полей.

test("пункты — те же и в том же порядке, что в меню задачи виджета; «Сделано» — кнопкой сверху", () => {
  const widget = readFileSync(new URL("../../desktop/renderer/clock.js", import.meta.url), "utf8");
  const fn = widget.slice(widget.indexOf("function openTaskMenu("), widget.indexOf("showPlanMenu(menu, x, y);", widget.indexOf("function openTaskMenu(")));
  const theirs = [...fn.matchAll(/item\("(\w+)", "([^"]+)"\)/g)].map((m) => `${m[1]}:${m[2]}`);
  const ours = TASK_MENU.filter((x) => x !== null).map((x) => `${x!.act}:${x!.text}`);
  assert.deepEqual(ours, theirs.filter((x) => !x.startsWith("done:")));
  assert.ok(theirs.includes("done:✓ Сделано"));
  const menu = readFileSync(new URL("../src/screens/TaskMenu.tsx", import.meta.url), "utf8");
  assert.match(menu, /tm-head">\{name\}<\/div>\s*<button [^\n]*tm-done[^\n]*act\("done"\)/, "«Сделано» — первая кнопка под названием");
});

test("копия: на день после срока; просроченная и без срока — на завтра от сегодня", () => {
  assert.equal(copyDay("2026-12-10", "2026-12-07"), "2026-12-11");
  assert.equal(copyDay("2026-12-01", "2026-12-07"), "2026-12-08");
  assert.equal(copyDay(null, "2026-12-07"), "2026-12-08");
});

test("время: начало обязательно, конец позже начала, пустой конец — null", () => {
  assert.deepEqual(timeOf("", ""), { error: "Укажите время начала" });
  assert.deepEqual(timeOf("15:00", "14:00"), { error: "Конец должен быть позже начала" });
  assert.deepEqual(timeOf("15:00", ""), { time: "15:00", end_time: null });
  assert.deepEqual(timeOf("15:00", "16:30"), { time: "15:00", end_time: "16:30" });
});
