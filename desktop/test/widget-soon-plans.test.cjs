// Решение 57 (03.12.2026): одна запись — где её показать, решает виджет. План на ближайшие 7 дней, которого нет в ленте сверху
// (без часа или со временем дальше суток), стоит первыми строками «Задач» с меткой «завтра 15:00» / «пт»; дальше 7 дней —
// нигде (появится сам за неделю); повторы сюда не идут. Строки «Дальше: …» под лентой больше нет. Горничная в облачке
// держит строку «⏳ В списке появится за 7 дней …».
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const root = path.join(__dirname, "..");
const widget = widgetSrc();
const clock = fs.readFileSync(path.join(root, "renderer", "clock.js"), "utf8");
const css = fs.readFileSync(path.join(root, "renderer", "style.css"), "utf8");

const src = widget.match(/\nfunction soonPlans\([^]*?\n\}\r?\n/)?.[0];
check(src, "в widget.js нет soonPlans");
try {
  const ctx = {};
  vm.createContext(ctx);
  const helpers = clock.match(/\nfunction daysFrom\([^]*?\n\}/)?.[0] ?? "";
  vm.runInContext(`const TASK_WAKE = 7;\n${helpers}\n${src ?? ""}\nthis.f = soonPlans;`, ctx);
  const day = "2026-12-03";
  const ev = (id, date_iso, time = null, more = {}) => ({ id, title: `п${id}`, date_iso, time, status: "active", ...more });
  const assigned = [ev(11, day, "12:00", { group_id: 2 }), ev(12, day, "13:00"),
    ev(13, day, "14:00", { group_id: 2, status: "done" }), ev(14, "2026-12-11", "15:00", { group_id: 2 })];
  const grouped = ctx.f(assigned, day, () => true, () => true, e => e.group_id === 2);
  check(grouped.length === 1 && grouped[0].id === 11, "в группе остаётся ближайший активный план даже при показе в расписании");
  const old = [ev(20, "2024-12-01", "09:00", { group_id: 2 }), ev(21, "2026-12-02", "09:00")];
  check(ctx.f(old, day, () => false, () => true, e => e.group_id === 2).map(x => x.id).join() === "20", "из прошлых дней остаются только планы в группе");
  const up = [
    ev(1, "2026-12-04", null), // завтра без часа — в «Задачах»
    ev(2, "2026-12-04", "09:00"), // завтра в 9 — в ленте (inFeed)
    ev(3, "2026-12-05", "15:00"), // послезавтра со временем — в «Задачах»
    ev(4, "2026-12-10", null), // ровно 7 дней — в «Задачах»
    ev(5, "2026-12-11", null), // 8 дней — нигде
    ev(6, "2026-12-06", null, { repeat: "weekly" }), // начало серии — нет
    ev(7, "2026-12-07", null, { series: 6 }), // копия серии — нет
    ev(8, "2026-12-06", null, { status: "done" }), // отметили в другом месте — нет
  ];
  const ids = ctx.f(up, day, (e) => e.id === 2).map((e) => e.id).join(",");
  check(ids === "1,3,4", `какие планы в «Задачах»: ${ids}`);
  // Не влезли в ленту («Сколько планов»): сегодняшний в 18:00 и завтрашний в 9:00 (тоже серия) — в «Задачах», раз до них сутки.
  const cut = [ev(10, "2026-12-03", "18:00"), ev(11, "2026-12-04", "09:00", { series: 6 }), ev(12, "2026-12-03", null)];
  const ids2 = ctx.f(cut, day, (e) => e.id === 12, (e) => e.id !== 12).map((e) => e.id).join(",");
  check(ids2 === "10,11", `не влезшие в ленту: ${ids2}`);
  // Отметили или удалили где-то ещё: в новом снимке с сервера плана нет — и в «Задачах» его нет.
  check(ctx.f(up.filter((e) => e.id !== 3), day, () => false).every((e) => e.id !== 3), "убранный в другом месте план остался в «Задачах»");
  check(ctx.f(undefined, day, () => false).length === 0, "без upcoming оборвался");
} catch (e) {
  check(false, `soonPlans оборвался: ${e?.stack ?? e}`);
}

const render = widget.match(/\nfunction render\(\) \{[^]*?\n\}\r?\n/)?.[0] ?? "";
check(/const inFeed = new Set\(sec\.next \? \[\.\.\.shown, \.\.\.loose\.plans, \.\.\.\(missed \? \[missed\] : \[\]\)\]/.test(render)
  && render.includes("soonPlans([...data.events, ...data.upcoming, ...(data.grouped_overdue ?? [])], data.day, (e) => inFeed.has(e.id), near, grouped)"),
  "в «Задачи» идёт не всё, чего нет в ленте сверху");
// Проснулся план (был дальше недели) — блик и горничная говорит.
check(/function notePlanWakes\(soon, upcoming\)[^]*?maid\.planSleeping[^]*?Уже скоро «/.test(widget) && /notePlanWakes\(soon, data\.upcoming\)/.test(render), "проснувшийся план приходит молча");
check(/\.filter\(\(e\) => !planDone\.has\(e\.id\)\)/.test(render), "отмеченный здесь план не уходит из «Задач» сразу");
check(render.includes("soon.filter(e => !grouped(e)).map(planItem)") && render.includes("plans: soon.filter(grouped)") && render.indexOf("const items = soon") < render.indexOf("...(sec.tasks ? shownTasks"), "план недели должен быть либо в группе, либо перед списком задач");
check(!/data-done="\$\{e\.id\}"/.test(render) && /data-plan="\$\{e\.id\}"/.test(render), "у плана галочка задачи (уйдёт в /api/tasks)");
check(render.includes("openTasks.length + finishedTasks.length + soon.length") && render.includes("sectionCount(tasksDone, taskTotal)"), "числовой прогресс «Задач» учитывает планы недели в этом разделе");
check(!/laterHtml|nx-later/.test(widget) && !/nx-later/.test(css), "строка «Дальше: …» осталась");
// Щелчки: квадратик — «Состоялось» в /api/events, ПКМ — меню плана, строка — день в панели.
check(/closest\("li\.soon-plan"\)[^]*?await setPlanStatus\(e2\.id, "done", e2\);[^]*?togglePlansOn\(e2\.date_iso, `\[data-id="\$\{e2\.id\}"\]`\)/.test(widget), "щелчок по плану недели не отмечает план или не открывает его день");
check(/closest\("li\.soon-plan"\);[^]*?openPlanMenu\(ev, li, e\.clientX, e\.clientY\)/.test(widget), "ПКМ по плану недели без меню плана");
// Облачко держит строку «⏳ …», даже когда под ответом карточки.
check(/const wait = ls\.slice\(1\)\.find\(\(l\) => l\.startsWith\("⏳ "\)\);/.test(widget), "облачко обрезает строку «⏳ появится за 7 дней»");

console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
