import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addDays } from "../src/format.ts";
import type { EventRow } from "../src/types.ts";
import { dueChange, dueChoices, liveSelection } from "../src/tasksdue.ts";
import {
  CAT_TOKENS, DEFAULT_SORT, type TaskItem, type TaskStatsData, agoText, ariaSort, canEdit, canReopen, catChips, catColor, catRows, catText, countScale, dayBins,
  binTip, dayChartText, doneText, heatText, heatTip, heatWeeks, kpiTiles, matchTask, monthBars, monthsText, nextSort, overviewPath, soleMax, sortTasks, staleTask, statusChips,
  boardPlans, planWhen, type TasksAll, taskBody, taskFormOf, taskProblem, whenView,
} from "../src/tasksview.ts";

// «Планы → Задачи» и «Подробная статистика» задач (решение 77, 06.12.2026; web/src/tasksview.ts): подписи таблицы, сортировка
// и отбор, лист задачи, модели графиков и выводы словами, синхронизация листа («отметили в другом месте»).

const TODAY = "2026-12-06"; // воскресенье
let id = 0;
function task(p: Partial<TaskItem> = {}): TaskItem {
  id++;
  return {
    id, title: `Задача ${id}`, category: "", priority: "normal", due_date: null, notes: "", status: "open", pos: null,
    created_at: `2026-12-0${(id % 5) + 1}T10:00:00.000Z`, done_at: null, closed_at: null,
    added_day: "2026-12-01", age_days: 5, added_text: "", added_date_text: "1 дек", done_day: null, closed_day: null, due_text: null, overdue: false, ...p,
  };
}

test("Планы в группах живут отдельно от одноимённых задач с тем же номером и подчиняются фильтрам доски", () => {
  const event: EventRow = { id: 8, title: "Бассейн", group_id: 3, date_iso: TODAY, time: "14:00", end_time: "14:45", status: "active", details: "Утёнок" };
  const done = { ...event, id: 9, title: "Массаж", status: "done", date_iso: "2026-12-03" };
  const list: TasksAll = { status: "open", today: TODAY, counts: { open: 1, closed: 0 }, more: false, limit: 5000, categories: [],
    tasks: [task({ id: 8, title: event.title, group_id: 3 })],
    task_groups: [{ id: 3, title: "Спорт", color: 2, pos: 0, style: "tint", done: 1, open: 2 }],
    grouped_events: [event, done, { ...event, id: 10, date_iso: "2026-12-05" }, { ...event, id: 11, group_id: null },
      { ...event, id: 12, group_id: 18 }, { ...event, id: 13, status: "cancelled" }] };
  const open = boardPlans(list, null, "УТЕНОК басс");
  const late = list.grouped_events![2];
  assert.deepEqual(open.counts, { open: 2, closed: 1 });
  assert.deepEqual(open.cards.get(3), { active: [event, late], done: [] });
  assert.deepEqual(boardPlans({ ...list, status: "closed" }, null, "").cards.get(3), { active: [], done: [done] });
  assert.deepEqual(boardPlans({ ...list, status: "all" }, null, "").cards.get(3), { active: [event, late], done: [done] });
  assert.equal(boardPlans(list, "Дом", "").cards.size, 0);
  assert.equal(boardPlans(list, null, "иной текст").cards.size, 0);
  // Отметили в другом месте — с доски открытых план исчез, задача с тем же id по-прежнему открыта.
  list.grouped_events = [{ ...event, status: "done" }];
  assert.equal(boardPlans(list, null, "").cards.size, 0);
  assert.equal(list.tasks[0].status, "open");
  assert.deepEqual(planWhen(event, TODAY), { day: "сегодня", time: "14:00–14:45" });
  assert.deepEqual(planWhen({ ...event, date_iso: "2026-12-07", end_time: null }, TODAY), { day: "завтра", time: "14:00" });
  assert.deepEqual(planWhen({ ...event, date_iso: "2027-01-03", time: null, end_time: null }, TODAY), { day: "3 янв 2027", time: "" });
});

test("«Добавлена»: сколько дней прошло — с правильным склонением", () => {
  assert.equal(agoText(0), "сегодня");
  assert.equal(agoText(1), "вчера");
  assert.equal(agoText(2), "2 дня назад");
  assert.equal(agoText(5), "5 дней назад");
  assert.equal(agoText(8), "8 дней назад");
  assert.equal(agoText(11), "11 дней назад");
  assert.equal(agoText(21), "21 день назад");
  assert.equal(agoText(22), "22 дня назад");
  assert.equal(agoText(370), "370 дней назад");
});

test("общий срок: в выборе остаются только видимые открытые строки с исходным сроком", () => {
  const rows = [task(), task({ due_date: TODAY }), task(), task(), task(), task()];
  const picked = new Map(rows.map((t) => [t.id, t.due_date]));
  assert.equal(liveSelection(picked, rows), picked);
  const [a, b, closed, moved, planned] = rows;
  const fresh = liveSelection(picked, [a, b, { ...closed, status: "done" }, { ...moved, due_date: "2027-01-02" }, { ...planned, status: "planned" }, task()]);
  assert.deepEqual([...fresh], [[a.id, null], [b.id, TODAY]], "отметили, перенесли, превратили в план или убрали в другой копии");
  assert.deepEqual(dueChange(fresh, TODAY), { due_date: TODAY, tasks: [{ id: a.id, if_due: null }] });
  assert.deepEqual(dueChange(fresh, null), { due_date: null, tasks: [{ id: b.id, if_due: TODAY }] });
  assert.deepEqual(dueChange(fresh, "2027-01-01").tasks, [{ id: a.id, if_due: null }, { id: b.id, if_due: TODAY }]);
  assert.equal(liveSelection(fresh, rows).size, 2, "повторное появление строки не возвращает её в выбор");
});

test("общий срок: от сегодня по серверу, без повтора пятницы и со сменой года", () => {
  assert.deepEqual(dueChoices("2026-12-14").map((x) => x.title), ["Сегодня", "Завтра", "Пт, 18 дек", "Без срока"]);
  assert.deepEqual(dueChoices("2026-12-31").map((x) => x.date), ["2026-12-31", "2027-01-01", null]);
  assert.deepEqual(dueChoices("2027-01-01").map((x) => x.date), ["2027-01-01", "2027-01-02", "2027-01-08", null]);
});

test("сортировка: по умолчанию «Добавлена», новые сверху; щелчок по той же колонке — наоборот; пустое — всегда внизу", () => {
  assert.deepEqual(DEFAULT_SORT, { key: "added", dir: -1 });
  const a = task({ title: "Бэ", created_at: "2026-12-01T09:00:00Z", category: "Дом", due_date: "2026-12-10" });
  const b = task({ title: "аа", created_at: "2026-12-03T09:00:00Z", category: "", due_date: null });
  const c = task({ title: "Ве", created_at: "2026-12-05T09:00:00Z", category: "Авто", due_date: "2026-12-07" });
  const ids = (s: Parameters<typeof sortTasks>[1]) => sortTasks([a, b, c], s).map((t) => t.title);
  assert.deepEqual(ids(DEFAULT_SORT), ["Ве", "аа", "Бэ"]);
  assert.deepEqual(ids({ key: "added", dir: 1 }), ["Бэ", "аа", "Ве"]);
  assert.deepEqual(ids({ key: "title", dir: 1 }), ["аа", "Бэ", "Ве"], "по алфавиту без учёта регистра");
  assert.deepEqual(ids({ key: "due", dir: 1 }), ["Ве", "Бэ", "аа"]);
  assert.deepEqual(ids({ key: "due", dir: -1 }), ["Бэ", "Ве", "аа"], "без срока — внизу и в обратном порядке");
  assert.deepEqual(ids({ key: "cat", dir: 1 }), ["Ве", "Бэ", "аа"]);
  assert.deepEqual(ids({ key: "cat", dir: -1 }), ["Бэ", "Ве", "аа"], "без категории — внизу");
  assert.deepEqual(nextSort(DEFAULT_SORT, "added"), { key: "added", dir: 1 });
  assert.deepEqual(nextSort(DEFAULT_SORT, "title"), { key: "title", dir: 1 });
  assert.deepEqual(nextSort({ key: "title", dir: 1 }, "added"), { key: "added", dir: -1 }, "дата записи начинается с новых");
  assert.equal(ariaSort(DEFAULT_SORT, "added"), "descending");
  // «Срок и статус» в «Закрытых» и «Всех»: у закрытой срок не виден — она внизу, по показанному дню («сделана 5 дек»), свежие сверху.
  const o1 = task({ title: "просрочена", due_date: "2026-12-02" });
  const o2 = task({ title: "без срока" });
  const d1 = task({ title: "сделана 5 дек", status: "done", due_date: "2026-12-01", done_day: "2026-12-05", closed_day: "2026-12-05" });
  const d2 = task({ title: "сделана 6 дек", status: "done", done_day: "2026-12-06", closed_day: "2026-12-06" });
  const f1 = task({ title: "не буду 4 дек", status: "failed", due_date: "2026-11-20", closed_day: "2026-12-04" });
  const mixed = (dir: 1 | -1) => sortTasks([d1, f1, o2, d2, o1], { key: "due", dir }).map((t) => t.title);
  assert.deepEqual(mixed(1), ["просрочена", "без срока", "сделана 6 дек", "сделана 5 дек", "не буду 4 дек"]);
  assert.deepEqual(mixed(-1), ["просрочена", "без срока", "сделана 6 дек", "сделана 5 дек", "не буду 4 дек"], "закрытые — внизу в любом направлении");
  assert.equal(ariaSort(DEFAULT_SORT, "title"), "none");
});

test("отбор: категория и поиск по словам в названии и заметке (без регистра и «ё»)", () => {
  const t = task({ title: "Купить ёлку", notes: "на балкон", category: "Дом" });
  assert.ok(matchTask(t, null, ""));
  assert.ok(matchTask(t, "Дом", "елку"));
  assert.ok(matchTask(t, null, "КУПИТЬ балкон"));
  assert.ok(!matchTask(t, null, "купить шар"));
  assert.ok(!matchTask(t, "Работа", ""));
});

test("чипы категорий: порядок сервера, число — в показанном списке; пустая категория чипа не даёт", () => {
  const rows = [task({ category: "Дом" }), task({ category: "Дом" }), task({ category: "" }), task({ category: "Хобби" })];
  assert.deepEqual(catChips(rows, [{ name: "Работа" }, { name: "Дом" }]), [{ name: "Работа", n: 0 }, { name: "Дом", n: 2 }, { name: "Хобби", n: 1 }]);
  assert.equal(catColor("Дом"), catColor("дом"), "цвет категории не зависит от регистра");
  assert.equal(catColor(""), "var(--grey)");
  assert.equal(new Set(["Дом", "Покупки", "Здоровье", "Работа", "Личное"].map(catColor)).size, 5, "частые категории — разными цветами");
  assert.match(catColor("Работа"), /^var\(--tcat-[1-5]\)$/, "только свои токены категорий");
  // Не статусные (--green «сделано», --red, --orange) и не чужие сущности (--c-work «Работа за ПК», --c-game «Игры»…).
  assert.ok(CAT_TOKENS.every((t) => /^--tcat-\d$/.test(t)));
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  for (const t of CAT_TOKENS) assert.equal(css.split(`${t}:`).length - 1, 2, `${t} — в светлой и тёмной теме`);
});

test("«Срок и статус»: срок, просрочка, «важно»; у закрытой — что с ней стало", () => {
  const t = (p: Partial<TaskItem>) => statusChips(task(p), TODAY).map((c) => `${c.text}|${c.tone}`);
  assert.deepEqual(t({ due_date: "2026-12-01" }), ["просрочено, до 1 дек|bad"]);
  assert.deepEqual(t({ due_date: TODAY }), ["сегодня|accent"]);
  assert.deepEqual(t({ due_date: "2026-12-07" }), ["завтра|"]);
  assert.deepEqual(t({ due_date: "2026-12-20", priority: "high" }), ["до 20 дек|", "важно|fire"]);
  assert.deepEqual(t({ due_date: "2027-01-05" }), ["до 5 янв 2027|"]);
  assert.deepEqual(t({}), [], "без срока — пусто");
  // День — с сервера, в поясе человека (done_day), а не из done_at в поясе браузера.
  const done = task({ status: "done", done_at: "2026-12-04T23:30:00Z", done_day: "2026-12-04", closed_day: "2026-12-04", due_date: "2026-12-01" });
  assert.deepEqual(statusChips(done, TODAY).map((c) => c.text), ["сделана 4 дек"], "у закрытой срок не показывается");
  assert.deepEqual(t({ status: "planned" }), ["стала планом|"]);
  assert.deepEqual(t({ status: "failed", closed_at: "2026-12-02T22:00:00Z", closed_day: "2026-12-03" }), ["не буду · 3 дек|"]);
  assert.deepEqual(t({ status: "dodged", closed_day: "2026-12-02" }), ["пропущена · 2 дек|"]);
  assert.deepEqual(t({ status: "done", done_day: null, closed_day: null }), ["сделана|good"], "старый импорт без дня — без даты");
  assert.ok(canReopen(task({ status: "done" })) && canReopen(task({ status: "failed" })) && canReopen(task({ status: "dodged" })));
  assert.ok(!canReopen(task({ status: "planned" })) && !canReopen(task({ status: "open" })));
  assert.ok(!canEdit(task({ status: "planned" })), "ставшую планом лист не правит (сервер — 409)");
});

test("лист задачи: отметили, вернули или убрали в другом месте — лист это видит и не сохраняет", () => {
  const open = task();
  assert.equal(staleTask(open, { ...open }), null);
  assert.equal(staleTask(open, { ...open, status: "done" }), "задачу уже отметили сделанной в другом месте");
  assert.equal(staleTask(open, undefined), "задачу уже отметили или убрали в другом месте");
  assert.equal(staleTask({ status: "done" }, { status: "open" }), "задачу уже вернули в другом месте");
  assert.equal(staleTask({ status: "open" }, { status: "deleted" }), "задачу уже изменили в другом месте");
  const src = readFileSync(new URL("../src/screens/TaskEdit.tsx", import.meta.url), "utf8");
  assert.match(src, /if_status: task\.status/, "правка и удаление — с if_status: сервер отвечает 409, а не переписывает чужую правку");
  // Квадрат «Сделано» (общий useTaskDone: «Задачи», «Сегодня», «Неделя») — тоже копия: шлёт if_status: open, при 409 экран перечитывается.
  const done = readFileSync(new URL("../src/taskdone.tsx", import.meta.url), "utf8");
  assert.match(done, /\{ status: "done", if_status: "open" \}/);
  assert.match(done, /failNote\([^\n]+\n\s+onChanged\(\);/, "сбой — список перечитывается");
});

test("лист задачи: новая — все поля, правка — только изменённые; ошибки словами", () => {
  const f = taskFormOf(undefined, { title: "  Купить корм ", category: "Дом" });
  assert.deepEqual(taskBody({ ...f, due: "2026-12-10", high: true, notes: " сухой " }),
    { title: "Купить корм", category: "Дом", due_date: "2026-12-10", priority: "high", notes: "сухой" });
  const orig = task({ title: "Корм", category: "Дом", due_date: "2026-12-10", priority: "low", notes: "" });
  const e = taskFormOf(orig);
  assert.deepEqual(taskBody(e, orig), {}, "ничего не меняли — пусто, «Сохранить» серая");
  assert.deepEqual(taskBody({ ...e, due: "" }, orig), { due_date: null }, "«× без срока» снимает срок");
  assert.deepEqual(taskBody({ ...e, high: true }, orig), { priority: "high" });
  assert.deepEqual(taskBody({ ...e, title: "Корм коту" }, orig), { title: "Корм коту" }, "«неважная» (low) остаётся, пока «важно» не трогали");
  assert.deepEqual(taskBody({ ...taskFormOf({ ...orig, priority: "high" }), high: false }, { ...orig, priority: "high" }), { priority: "normal" });
  assert.equal(taskProblem({ ...e, title: "  " }), "Напишите, что нужно сделать");
  assert.equal(taskProblem({ ...e, category: "к".repeat(41) }), "Категория — не длиннее 40 знаков");
  assert.equal(taskProblem(e), null);
});

const months = (vals: [number, number][], cur = "2026-12") =>
  vals.map(([done, added], i) => ({ month: addMonthsKey(cur, i - vals.length + 1), done, added }));
function addMonthsKey(m: string, n: number) {
  const [y, mo] = m.split("-").map(Number), t = y * 12 + mo - 1 + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

test("«Добавлено и сделано по месяцам»: 6 или 12 месяцев, до первой записи — «записей ещё не было»; вывод словами", () => {
  const twelve = months(Array.from({ length: 12 }, (_, i) => (i === 11 ? [5, 7] : [0, 0]) as [number, number]));
  const one = monthBars(twelve, "2026-12-01", 6);
  assert.equal(one.length, 6);
  assert.deepEqual(one.map((m) => m.none), [true, true, true, true, true, false]);
  assert.equal(one.at(-1)!.cur, true);
  assert.equal(one.at(-1)!.short, "дек");
  assert.equal(monthsText(one), "Пока виден один месяц: в декабре сделано 5 задач. Сравнение появится в январе.");
  assert.equal(monthBars(twelve, "2026-12-01", 12).length, 12);
  const first = months(Array.from({ length: 12 }, (_, i) => (i === 11 ? [1, 1] : [0, 0]) as [number, number]));
  assert.equal(monthsText(monthBars(first, "2026-12-01", 6)), "Пока виден один месяц: в декабре сделана 1 задача. Сравнение появится в январе.");
  assert.equal(monthsText(monthBars(months(Array(12).fill([0, 0])), null, 6)), "Задач пока нет. Столбики появятся после первой записи.");

  const many = months([[0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [12, 10], [4, 9], [8, 10], [3, 6]]);
  const bars = monthBars(many, "2026-09-03", 6);
  assert.equal(monthsText(bars), "В декабре пока 3, в ноябре было 8. Больше всего — в сентябре: 12. За 3 месяца добавили на 10 больше, чем сделали, — список растёт.");
  const calm = monthBars(months([[5, 2], [6, 3]]), "2026-11-01", 6);
  assert.equal(monthsText(calm), "В декабре пока 6, в ноябре было 5.");
});

test("«Когда закрываете»: единственный максимум выделяется; поровну или мало — честно", () => {
  assert.equal(soleMax([0, 0, 0]), -1);
  assert.equal(soleMax([1, 3, 3]), -1);
  assert.equal(soleMax([1, 3, 2]), 1);
  const w = whenView([1, 0, 0, 4, 1, 0, 0], { morning: 4, day: 1, evening: 1, night: 0 });
  assert.equal(w.text, "Чаще всего — по четвергам и утром.");
  assert.equal(w.wd, 3);
  assert.equal(w.dp, 0);
  assert.equal(whenView([1, 1, 0, 0, 0, 0, 0], { morning: 1, day: 1, evening: 0, night: 0 }).enough, false, "две сделанные — мало");
  assert.equal(whenView([2, 2, 0, 0, 0, 0, 0], { morning: 1, day: 0, evening: 3, night: 0 }).text, "Чаще всего — вечером.");
  assert.equal(whenView([2, 2, 0, 0, 0, 0, 0], { morning: 2, day: 2, evening: 0, night: 0 }).text, "Явного любимого дня и времени пока нет: поровну.");
});

const days = (n: number, done: (k: number) => number, from = "2026-11-01") =>
  Array.from({ length: n }, (_, k) => ({ day: addDays(from, k), done: done(k), added: 0 }));

test("«Динамика по дням»: до 120 дней — столбик в день, длиннее — неделя с понедельника; вывод с прошлым отрезком", () => {
  const d = days(36, (k) => (k === 33 ? 3 : k >= 30 ? 1 : k === 2 ? 2 : 0)); // 1 ноя … 6 дек
  assert.equal(dayBins(d, 0, 35).length, 36);
  assert.equal(dayChartText(d, 29, 35, 2026), "В среднем 1,1 в день. Больше всего — 3, пт 4 дек. На 8 больше, чем за столько же дней до этого.");
  assert.equal(dayChartText(d, 3, 9, 2026), "На этом отрезке сделанных задач нет. Выберите отрезок длиннее или протяните рамку.");
  const long = days(200, (k) => k % 7, "2026-05-20"); // 20 мая — среда
  const bins = dayBins(long, 0, 199);
  assert.deepEqual([bins[0].a, bins[0].b], [0, 4], "первая неделя неполная: ср–вс");
  assert.equal(bins[1].b - bins[1].a, 6);
  assert.equal(bins.reduce((s, x) => s + x.done, 0), long.reduce((s, x) => s + x.done, 0));
  assert.match(dayChartText(long, 0, 199, 2026), /здесь столбик это неделя\.$/);
  assert.deepEqual(countScale(0), { step: 1, top: 2 });
  assert.deepEqual(countScale(7), { step: 2, top: 8 });
  assert.deepEqual(countScale(23), { step: 5, top: 25 });
  assert.equal(overviewPath(days(3, () => 0)), "", "без сделанных — пустая полоса");
  assert.match(overviewPath(days(3, (k) => k)), /^M[\d.]+ 42v-[\d.]+h[\d.]+V42Z/);
});

const kpis = (p: Partial<TaskStatsData["kpis"]> = {}): TaskStatsData["kpis"] => ({
  open: 12, overdue: 2, month: "2026-12", doneThisMonth: 5, prevMonth: "2026-11", donePrevMonth: 9, avgDays: 2.5, medianDays: 1.5, n: 7,
  weekStreak: 3, weekCounted: true, ...p,
});

test("плитки: открыто и просрочено, сделано в месяце, от записи до дела, неделя за неделей", () => {
  const t = kpiTiles(kpis(), "2026-09-15");
  assert.deepEqual(t.map((k) => [k.label, k.big, k.sub]), [
    ["Открыто", "12", "просрочено 2"],
    ["Сделано в декабре", "5", "в ноябре — 9"],
    ["От записи до дела", "2,5 дн.", "в среднем, обычно 1,5"],
    ["Неделя за неделей", "3", "недели подряд с закрытой задачей"],
  ]);
  assert.equal(t[0].bad, true);
  assert.equal(kpiTiles(kpis({ overdue: 0 }), null)[0].sub, "просроченных нет");
  assert.deepEqual([kpiTiles(kpis({ n: 2 }), null)[2].big, kpiTiles(kpis({ n: 2 }), null)[2].sub], ["—", "нужно хотя бы 3 сделанные задачи"]);
  assert.equal(kpiTiles(kpis({ weekStreak: 1, weekCounted: false }), null)[3].sub, "неделя подряд с закрытой задачей; эта неделя ещё идёт",
    "текущая неделя без сделанных серию не рвёт");
  assert.equal(kpiTiles(kpis({ weekStreak: 0, weekCounted: false }), "2026-09-15")[3].sub, "серия начнётся с первой закрытой задачи");
  // Первая задача в этом месяце: прошлого месяца ещё не было — «первый месяц», а не «в ноябре — 0».
  assert.equal(kpiTiles(kpis({ donePrevMonth: 0 }), "2026-12-02")[1].sub, "первый месяц");
  assert.equal(kpiTiles(kpis({ donePrevMonth: 0 }), "2026-11-30")[1].sub, "в ноябре — 0");
  assert.equal(kpiTiles(kpis(), null)[1].sub, "первый месяц");
});

test("календарь закрытий: 26 недель с понедельника, будущего нет, до первой записи — пунктир, месяцы над неделями", () => {
  const from = "2026-06-08"; // понедельник, 25 недель до недели 30 ноября
  const calDays = [];
  for (let d = from; d <= TODAY; d = addDays(d, 1)) calDays.push({ day: d, done: d === "2026-12-03" ? 5 : d === "2026-12-01" ? 1 : d === "2026-11-20" ? 2 : 0 });
  const h = heatWeeks({ from, to: TODAY, days: calDays }, "2026-09-15");
  assert.equal(h.weeks.length, 26);
  assert.equal(h.total, 8);
  assert.equal(h.active, 3);
  assert.equal(h.weeks[0].month, "июн");
  assert.equal(h.weeks.filter((w) => w.month).length, 7, "июнь … декабрь");
  const last = h.weeks.at(-1)!.cells;
  assert.equal(last.filter(Boolean).length, 7, "неделя 30 ноября — 6 декабря целиком (сегодня воскресенье)");
  const cell = (day: string) => h.weeks.flatMap((w) => w.cells).find((c) => c?.day === day)!;
  assert.equal(cell("2026-12-03").level, 3);
  assert.equal(cell("2026-11-20").level, 2);
  assert.equal(cell("2026-12-01").level, 1);
  assert.equal(cell("2026-09-14").none, true);
  assert.equal(cell("2026-09-15").none, false);
  const mid = heatWeeks({ from, to: "2026-12-02", days: calDays.filter((d) => d.day <= "2026-12-02") }, null);
  assert.equal(mid.weeks.at(-1)!.cells.filter(Boolean).length, 3, "после сегодня клеток нет");
  assert.equal(heatText(8, 3), "За полгода сделано 8 задач. Дней, когда что-то сделано: 3.");
  assert.equal(heatText(21, 3), "За полгода сделана 21 задача. Дней, когда что-то сделано: 3.");
  assert.equal(heatTip(cell("2026-12-01"), 2026), "вт 1 декабря: сделана 1 задача");
  assert.equal(heatTip(cell("2026-11-20"), 2026), "пт 20 ноября: сделаны 2 задачи");
  assert.match(heatText(0, 0), /сделанных задач нет/);
});

test("«сделано» согласовано с числом: 1, 2, 5, 11, 21", () => {
  assert.deepEqual([1, 2, 5, 11, 21, 22].map(doneText),
    ["сделана 1 задача", "сделаны 2 задачи", "сделано 5 задач", "сделано 11 задач", "сделана 21 задача", "сделаны 22 задачи"]);
  const d = days(3, (k) => k);
  assert.equal(binTip(d, { a: 1, b: 1, done: 1, added: 0 }, 2026), "пн 2 ноября · сделана 1 задача");
  assert.equal(binTip(d, { a: 0, b: 0, done: 0, added: 0 }, 2026), "вс 1 ноября · ничего не сделано");
  const stats = readFileSync(new URL("../src/screens/TaskStats.tsx", import.meta.url), "utf8");
  assert.match(stats, /· \{doneText\(sum\)\}/, "строка отрезка — тоже doneText");
});

test("по категориям: доля от самой большой, пустая — «Без категории»; вывод словами", () => {
  const r = catRows([{ name: "Дом", done: 4 }, { name: "", done: 2 }, { name: "Хобби", done: 0 }]);
  assert.deepEqual(r.map((x) => [x.name, x.pct]), [["Дом", 100], ["Без категории", 50]]);
  assert.equal(catText(r), "Больше всего — «Дом»: 4 из 6.");
  assert.equal(catText([]), "На этом отрезке сделанных задач нет.");
});

test("страница «Задачи»: отметка общая, задача руками без горничной, «Неделя» без карточки «Задачи», маршрут статистики", () => {
  const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
  const tasks = src("screens/Tasks.tsx");
  assert.match(tasks, /useTaskDone\(open, onChanged\)/, "квадрат — тот же useTaskDone, что на «Сегодня»");
  assert.match(tasks, /<TaskBox /);
  assert.match(tasks, /post<[^>]+>\("\/api\/tasks", \{ title/, "строка «Новая задача» пишет название как есть (POST /api/tasks), без модели");
  assert.match(tasks, /\/api\/tasks\/all\?status=\$\{filter\}/);
  assert.match(tasks, /\[filter, version, retry\]/, "перечитывается при смене версии синхронизации");
  assert.match(tasks, /\/api\/tasks\/stats\?view=summary/, "главной — итоги без каждого дня и календаря");
  // Новая задача из листа «Параметры» видна сразу: поиск сброшен, чип другой категории снят.
  assert.match(tasks, /onDone=\{\(n, category\) => \{[\s\S]{0,300}setQ\(""\);[\s\S]{0,120}setCat\(null\)/);
  // Телефон: шапки таблицы нет — порядок сегментом над списком, тот же sort.
  assert.match(tasks, /className="segment tk-psort"/);
  assert.match(tasks, /Подробная статистика/);
  assert.match(tasks, /aria-expanded=\{expanded\} aria-controls="tk-charts"/);
  assert.match(tasks, /id="tk-charts" hidden=\{!expanded\}/);
  assert.match(tasks, /\{month.added\} добавлено · \{month.done\} сделано/);
  assert.match(tasks, /"\/api\/tasks\/due", body/);
  assert.ok(!/Задачи · \$\{tasks\.length\}/.test(src("screens/WeekGrid.tsx")), "под шкалой недели карточки «Задачи» больше нет");
  assert.match(src("screens/Plans.tsx"), /sub === "stats" \? <TaskStats/);
  assert.match(src("App.tsx"), /sub=\{path\.split\("\/"\)\[3\]/);
  const stats = src("screens/TaskStats.tsx");
  assert.match(stats, /<RangeBrush /, "полоса обзора — та же, что у привычки");
  assert.match(stats, /PRESETS\.map/, "отрезки «7 дней · 30 дней · 3 месяца · Год · Всё» — как у привычки");
  assert.match(src("screens/HabitMarkChart.tsx"), /return <RangeBrush path=\{d\}/, "привычка рисует полосу тем же RangeBrush");
});
