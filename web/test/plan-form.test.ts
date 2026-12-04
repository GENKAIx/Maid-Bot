import assert from "node:assert/strict";
import { test } from "node:test";
import { blankPlan, planBody, planOf, planProblem } from "../src/planform.ts";

// Лист «План» на сайте (Д-15): проверка формы и тело запроса (правка — только изменённое и if_active).

const E = { title: "Врач", date_iso: "2026-12-05", time: "15:00", end_time: "16:00" };

test("правка: без изменений — пустое тело; изменённое — с if_active", () => {
  const f = planOf(E);
  assert.deepEqual(planBody(f, f), {});
  assert.deepEqual(planBody({ ...f, title: " Стоматолог " }, f), { title: "Стоматолог", if_active: true });
  assert.deepEqual(planBody({ ...f, date: "2026-12-06" }, f), { date: "2026-12-06", if_active: true });
  // Время и конец уходят вместе: сервер принимает end_time только с time.
  assert.deepEqual(planBody({ ...f, end: "16:30" }, f), { time: "15:00", end_time: "16:30", if_active: true });
  assert.deepEqual(planBody({ ...f, end: "" }, f), { time: "15:00", end_time: null, if_active: true });
  assert.deepEqual(planBody({ ...f, time: "", end: "" }, f), { time: null, if_active: true });
});

test("план без времени: конец не выдумывается", () => {
  const f = planOf({ ...E, time: null, end_time: null });
  assert.deepEqual([f.time, f.end], ["", ""]);
  assert.deepEqual(planBody({ ...f, time: "10:00" }, f), { time: "10:00", end_time: null, if_active: true });
});

test("новый: всё целиком; без времени — без time; ошибки словами", () => {
  const f = { ...blankPlan("2026-12-05"), title: " Позвонить маме " };
  assert.deepEqual(planBody(f), { title: "Позвонить маме", date: "2026-12-05" });
  assert.deepEqual(planBody({ ...f, time: "18:00", end: "18:30" }), { title: "Позвонить маме", date: "2026-12-05", time: "18:00", end_time: "18:30" });
  assert.equal(planProblem(f), null);
  assert.equal(planProblem({ ...f, title: " " }), "Как назвать план?");
  assert.equal(planProblem({ ...f, date: "" }), "Какой день?");
  assert.equal(planProblem({ ...f, end: "18:00" }), "Конец — только вместе с началом");
  assert.equal(planProblem({ ...f, time: "18:00", end: "17:00" }), "Конец раньше начала");
  assert.equal(planProblem({ ...f, time: "18:00", end: "18:00" }), "Конец раньше начала");
});
