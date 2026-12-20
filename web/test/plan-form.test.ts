import assert from "node:assert/strict";
import { test } from "node:test";
import { seriesDates as srvSeriesDates } from "../../server/src/repeat.ts";
import { blankPlan, planBody, planOf, planProblem, repeatChanged, scopeOf, seriesBody } from "../src/planform.ts";
import { type RepeatSpec, howOften, remindFlip, remindName, remindTokens, repeatSummary, sameSpec, seriesDates, specFrom, specOfForm } from "../src/planrepeat.ts";

// Лист «План» на сайте (Д-15): проверка формы и тело запроса (правка — только изменённое и if_active).

const E = { title: "Врач", date_iso: "2026-12-05", time: "15:00", end_time: "16:00" };

test("группа плана на доске сохраняет часы, напоминание и не переезжает вместе с чужой правкой", () => {
  const f = planOf({ ...E, group_id: 8, remind: "60,0" });
  assert.deepEqual(planBody(f), { title: E.title, date: E.date_iso, time: E.time, end_time: E.end_time, group_id: 8, remind: "60,0" });
  assert.deepEqual(planBody({ ...f, groupId: 3 }, f), { group_id: 3, if_group: 8, if_active: true });
  assert.deepEqual(planBody({ ...f, groupId: null, end: "" }, f), { time: E.time, end_time: null, group_id: null, if_group: 8, if_active: true });
  assert.deepEqual(planBody({ ...f, title: "Врач в центре" }, f), { title: "Врач в центре", if_active: true });
  assert.deepEqual(planBody(f, { ...f, groupId: null }), { group_id: 8, if_group: null, if_active: true });
  assert.deepEqual(scopeOf({ ...f, groupId: 4 }, f, true), { kind: "one" });
});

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

// Решение 66 (05.12.2026): повтор и своё напоминание в листе, «Только это занятие / Вся серия».

test("напоминание: правка — только изменённое; новый — только если не по общей настройке", () => {
  const f = planOf({ ...E, remind: "" });
  assert.deepEqual(planBody({ ...f, remind: "15" }, f), { remind: "15", if_active: true });
  assert.deepEqual(planBody({ ...f, remind: "off" }, f), { remind: "off", if_active: true });
  const n = { ...blankPlan("2026-12-05"), title: "Врач", time: "10:00" };
  assert.deepEqual(planBody(n), { title: "Врач", date: "2026-12-05", time: "10:00", end_time: null });
  assert.deepEqual(planBody({ ...n, remind: "60,0" }), { title: "Врач", date: "2026-12-05", time: "10:00", end_time: null, remind: "60,0" });
});

test("напоминание: выбор вариантов как у общей настройки — порядок, «не напоминать», свои минуты", () => {
  assert.equal(remindFlip("", "60"), "60", "из «как в настройках» — только выбранный");
  assert.equal(remindFlip("60", "0"), "60,0");
  assert.equal(remindFlip("0", "day"), "day,0");
  assert.equal(remindFlip("60", "60"), "off", "убрали последний — не напоминать");
  assert.equal(remindFlip("off", "15"), "15");
  assert.deepEqual(remindTokens("day,90,0"), ["day", "90", "0"]);
  assert.deepEqual([remindName("90"), remindName("1440"), remindName("120"), remindName("day")], ["За 1 ч 30 мин", "За день", "За 2 ч", "В начале дня"]);
});

test("повтор: новый план — с настройкой; виды и концы — как у сервера", () => {
  const n = { ...blankPlan("2026-12-07"), title: "Бассейн" };
  assert.equal(n.rep.kind, "none");
  assert.deepEqual(n.rep.days, [1], "по умолчанию — день недели плана");
  const week = { ...n, rep: { ...n.rep, kind: "week" as const, days: [3, 1] } };
  assert.deepEqual(planBody(week), { title: "Бассейн", date: "2026-12-07", repeat: { kind: "week", every: 1, days: [1, 3], count: null, until: null } });
  assert.deepEqual(specOfForm({ ...n.rep, kind: "day", every: 2, end: "count", count: 5 }), { kind: "day", every: 2, count: 5, until: null });
  assert.deepEqual(specOfForm({ ...n.rep, kind: "month", end: "until", until: "2027-03-01" }), { kind: "month", every: 1, count: null, until: "2027-03-01" });
  // Ошибки словами.
  assert.equal(planProblem({ ...week, rep: { ...week.rep, days: [] } }), "Повтор: выберите дни недели");
  assert.equal(planProblem({ ...week, rep: { ...week.rep, every: 0 } }), "Повтор: каждые 1–12");
  assert.equal(planProblem({ ...week, rep: { ...week.rep, end: "until", until: "2026-12-07" } }), "Повтор: последний день — позже первого");
  assert.equal(planProblem({ ...week, rep: { ...week.rep, end: "count", count: 1 } }), "Повтор: от 2 до 100 раз");
  assert.equal(planProblem({ ...week, rep: { ...week.rep, days: [1], end: "until", until: "2026-12-10" } }), "Повторов не будет — поменяйте дни или срок");
  assert.equal(planProblem(week), null);
});

test("повтор: подписи и даты — как в виджете и на сервере", () => {
  assert.equal(howOften({ kind: "day", every: 1 }, "2026-12-07"), "каждый день");
  assert.equal(howOften({ kind: "day", every: 3 }, "2026-12-07"), "каждые 3 дня");
  assert.equal(howOften({ kind: "week", every: 1, days: [5, 1, 3] }, "2026-12-07"), "по пн, ср, пт");
  assert.equal(howOften({ kind: "week", every: 2, days: [1, 2, 3, 4, 5] }, "2026-12-07"), "по будням, раз в 2 недели");
  assert.equal(howOften({ kind: "week", every: 1, days: [0, 6] }, "2026-12-07"), "по выходным");
  assert.equal(howOften({ kind: "month", every: 1 }, "2026-12-07"), "каждый месяц, 7-го");
  const specs: RepeatSpec[] = [
    { kind: "day", every: 1, count: 10 }, { kind: "day", every: 4, until: "2027-02-01" }, { kind: "week", every: 1, days: [1, 3, 5] },
    { kind: "week", every: 2, days: [0, 6], count: 7 }, { kind: "month", every: 1, count: 13 }, { kind: "month", every: 2 },
  ];
  for (const start of ["2026-12-07", "2027-01-31", "2026-12-06"]) {
    for (const s of specs) assert.deepEqual(seriesDates(start, s, "2027-06-01"), srvSeriesDates(start, { every: 1, ...s }, "2027-06-01"), `${start} ${JSON.stringify(s)}`);
  }
  const sum = repeatSummary({ ...blankPlan("2026-12-07").rep, kind: "week", days: [1, 3], end: "count", count: 4 }, "2026-12-07");
  assert.deepEqual(sum, { head: "по пн, ср · 4 раза", next: "Дальше: ср 9 дек, пн 14 дек, ср 16 дек" });
  // Повтор, пришедший старой строкой сервера, равен тому же из листа: правки нет.
  assert.ok(sameSpec({ kind: "week", every: 1, days: [3, 1] }, { kind: "week", every: 1, days: [1, 3], count: null, until: null }, "2026-12-07"));
  assert.ok(!sameSpec({ kind: "week", every: 1, days: [1] }, null, "2026-12-07"));
});

test("«Только это занятие / Вся серия»: когда спрашивать и что уходит серии", () => {
  const was = planOf({ ...E, remind: "" }, { kind: "week", every: 1, days: [6] });
  // Не серия — без вопроса; серия — спросить; день меняли — «Вся серия» нельзя; сменили повтор — без вопроса, с этого занятия.
  assert.deepEqual(scopeOf({ ...was, title: "Бассейн" }, was, false), { kind: "one" });
  assert.deepEqual(scopeOf({ ...was, title: "Бассейн" }, was, true), { kind: "ask", seriesOk: true });
  assert.deepEqual(scopeOf({ ...was, date: "2026-12-06" }, was, true), { kind: "ask", seriesOk: false });
  assert.deepEqual(scopeOf({ ...was, rep: { ...was.rep, days: [6, 0] } }, was, true), { kind: "repeat" });
  assert.ok(repeatChanged({ ...was, rep: { ...was.rep, kind: "none" } }, was));
  assert.ok(!repeatChanged({ ...was, title: "x" }, was));
  // Серии — то же тело без дня.
  assert.deepEqual(seriesBody(planBody({ ...was, title: "Бассейн", time: "16:00", remind: "60" }, was)), { title: "Бассейн", time: "16:00", end_time: "16:00", remind: "60", if_active: true });
});

test("копия серии с «N раз»: лист считает остаток с этого занятия, а не всю серию с него (ревью 05.12.2026)", () => {
  const spec: RepeatSpec = { kind: "week", every: 1, days: [6], count: 3 };
  const start = "2026-12-05"; // сб; занятия 5, 12, 19 декабря
  assert.deepEqual(specFrom(spec, start, start), spec, "первое занятие — вся серия");
  assert.deepEqual(specFrom(spec, start, "2026-12-12"), { ...spec, count: 2 });
  const last = specFrom(spec, start, "2026-12-19")!;
  assert.deepEqual([last.count, last.until], [null, "2026-12-19"], "последнее — серия на нём кончается");
  const f = planOf({ ...E, date_iso: "2026-12-19" }, last);
  const sum = repeatSummary(f.rep, f.date)!;
  assert.match(sum.head, /1 раз/);
  assert.equal(sum.next, "", "дат после конца серии нет");
  // Второе занятие: «2 раза вместе с этим», дальше — только 19-е.
  const g = planOf({ ...E, date_iso: "2026-12-12" }, specFrom(spec, start, "2026-12-12"));
  assert.equal(repeatSummary(g.rep, g.date)!.next, "Дальше: сб 19 дек");
  // Без конца и «до даты» не пересчитываются.
  assert.deepEqual(specFrom({ kind: "day", every: 1 }, start, "2026-12-20"), { kind: "day", every: 1 });
  assert.deepEqual(specFrom({ kind: "day", every: 1, until: "2026-12-31" }, start, "2026-12-20"), { kind: "day", every: 1, until: "2026-12-31" });
  // Последнее занятие правят (название) — повтор «до этого дня» не мешает: его не меняли; поменяли — проверяется.
  assert.equal(planProblem({ ...f, title: "Другое" }, f), null);
  assert.ok(planProblem({ ...f, rep: { ...f.rep, kind: "day" } }, f));
});
