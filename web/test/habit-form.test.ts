import assert from "node:assert/strict";
import { test } from "node:test";
import { blankForm, everyHint, formBody, formOf, formProblem, toggleDay } from "../src/habitform.ts";

// Окно «Изменить привычку» (решение 61): проверка формы и тело запроса (правка — только изменённое).

const H = { title: "Пылесосить", week: "1357", every: 1, start_date: "2026-12-01", end_date: null, times: ["15:00"], quiet: 0, per_day: 1 };

test("форма из привычки и обратно: без изменений — пустое тело", () => {
  const f = formOf(H);
  assert.equal(f.mode, "week");
  assert.equal(f.days, "1357");
  assert.deepEqual(formBody(f, f), {});
});

test("правка: цикл «через день» — every 2 без days; дни — every 1 и days; срок и название", () => {
  const f = formOf(H);
  assert.deepEqual(formBody({ ...f, mode: "cycle", every: "2" }, f), { every: 2 });
  assert.deepEqual(formBody({ ...f, days: "14" }, f), { days: "14", every: 1 });
  assert.deepEqual(formBody({ ...f, end: "2026-12-31", title: " Уборка " }, f), { title: "Уборка", end_date: "2026-12-31" });
  assert.deepEqual(formBody({ ...f, remind: false }, f), { times: [], quiet: true });
});

test("новая: всё целиком; ошибки словами", () => {
  const f = { ...blankForm("2026-12-03"), title: "Зарядка" };
  assert.deepEqual(formBody(f), { title: "Зарядка", every: 1, days: "1234567", start_date: "2026-12-03", end_date: null, times: [], quiet: false, per_day: 1 });
  assert.equal(formProblem(f), null);
  assert.equal(formProblem({ ...f, title: " " }), "Как назвать привычку?");
  assert.equal(formProblem({ ...f, mode: "cycle", every: "1" }), "Цикл — от 2 до 30 дней");
  assert.equal(formProblem({ ...f, end: "2026-12-01" }), "Срок раньше начала");
  assert.equal(formProblem({ ...f, perDay: "13" }), "Раз в день — от 1 до 12");
});

test("дни: щёлк включает и убирает, последний не убрать; подсказка цикла", () => {
  assert.equal(toggleDay("135", 2), "1235");
  assert.equal(toggleDay("135", 3), "15");
  assert.equal(toggleDay("3", 3), "3");
  assert.equal(everyHint("2"), "через день");
  assert.equal(everyHint("3"), "каждые 3 дня");
  assert.equal(everyHint("1"), "");
});
