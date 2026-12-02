// Дела дня без времени в ленте планов (решение 51, 02.12.2026): план на сегодня без часа и задача со сроком «сегодня» висят
// в конце планов дня до конца дня, вне лимита «Сколько планов видно»; задача из «Задачи» в этот день уходит.
// Решение 52 (ревью ленты v2, Л1): без галочки, подписи и подложки — пустая точка-колечко; решение 53 — и без ✓ при наведении.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const js = fs.readFileSync(path.join(__dirname, "..", "renderer", "widget.js"), "utf8");
const clock = fs.readFileSync(path.join(__dirname, "..", "renderer", "clock.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "..", "renderer", "style.css"), "utf8");
const fn = (name) => js.match(new RegExp(`\\nfunction ${name}\\([^]*?\\n\\}\\r?\\n`))?.[0] ?? "";

check(fn("dayLoose"), "в widget.js нет dayLoose");
const ctx = {};
vm.createContext(ctx);
vm.runInContext(`${fn("dayLoose")}\nthis.dayLoose = dayLoose;`, ctx);
const day = "2026-12-02";
const events = [
  { id: 1, date_iso: day, time: "10:00", title: "Со временем", status: "active" },
  { id: 2, date_iso: day, time: null, title: "Без времени", status: "active" },
  { id: 3, date_iso: day, time: null, title: "Сделанный", status: "done" },
  { id: 4, date_iso: day, time: null, title: "Отменённый", status: "cancelled" },
];
const tasks = [
  { id: 10, title: "Сегодня", due_date: day },
  { id: 11, title: "Вчера", due_date: "2026-12-01" },
  { id: 12, title: "Завтра", due_date: "2026-12-03" },
  { id: 13, title: "Без срока", due_date: null },
  { id: 14, title: "Только что отмечена", due_date: day },
];
const r = ctx.dayLoose(events, tasks, day, new Map([[14, {}]]));
check(r.plans.map((e) => e.id).join() === "2", `планы без времени — только активный: ${r.plans.map((e) => e.id)}`);
check(r.tasks.map((t) => t.id).join() === "10", `задачи — только со сроком «сегодня» и не отмеченные: ${r.tasks.map((t) => t.id)}`);
check(ctx.dayLoose(null, null, day, new Map()).tasks.length === 0, "пустые данные не ломают");
// Синхронизация: отметили или перенесли в другом месте — сервер больше не отдаёт задачу открытой на сегодня, строка уходит.
const elsewhere = ctx.dayLoose(events, tasks.filter((t) => t.id !== 10).concat({ id: 10, title: "Сегодня", due_date: "2026-12-05" }), day, new Map([[14, {}]]));
check(elsewhere.tasks.length === 0, "перенесённая или отмеченная в другом месте задача осталась в ленте");
check(/const loose = dayLoose\(data\.events, sec\.next \? data\.tasks : \[\], data\.day, doneNow\)/.test(js), "лента берёт задачи из свежего снимка data.tasks");

// Лента: планы без времени больше не попадают в лимит, задачи дня — строками с галочкой, «Задачи» их не показывают.
check(/const today = data\.events\.filter\(\(e\) => e\.time && minutesUntil\(e\) > -30\)/.test(js), "в лимит cfg.nextCount идут только планы со временем");
check(/const todayEnd = feed\.filter\(\(x\) => x\.day === data\.day\)\.length;\s*feed\.splice\(todayEnd, 0, \.\.\.looseRows/.test(js), "дела дня — сразу за сегодняшними планами, перед чертой «Завтра»");
// Решение 52: без галочки и подложки — пустая точка-колечко, ✓ справа только при наведении.
check(/nx-loose nx-task[^`]*`\s*\+ `<i class="nx-dot nx-ring"><\/i>/.test(js) && !/nx-check/.test(js), "задача дня — не колечком или осталась галочка-квадратик");
// Решение 53: кнопок у дел без времени нет — отметить через ПКМ (меню задачи / плана) или в панели планов.
check(!/nx-ok/.test(js) && !/nx-ok/.test(css), "у дел без времени снова кнопка ✓");
check(/const listed = awake\.filter\(\(t\) => !inPlans\(t\)\)/.test(js) && /const tasks = \[\.\.\.listed\]\.sort\(taskOrder\)/.test(js), "задача дня не убрана из списка «Задачи»");
check(/renderMini\(\[\.\.\.awake\]\.sort\(taskOrder\)/.test(js), "свёрнутая карточка должна считать и задачи дня");
check(/!shown\.length && !looseRows\.length/.test(js), "панель с делами дня не должна считаться пустой");
check(/if \(rows\.length\) nextHtml = [^\n]*\n\s*else nextHtml = laterHtml \|\| `<div class="nx-none">/.test(js), "«Планов нет» — только когда строк нет совсем");
// Отметка, меню, панель дня.
check(/openTaskMenu\([^]*?\(\) => doneDayTask\(t\.id, null\)\)/.test(js), "«Сделано» в меню задачи дня не отмечает её");
check(/nx\.dataset\.task[^]*?openTaskMenu\(/.test(js), "ПКМ по задаче дня — не меню задачи");
check(/function doneDayTask[^]*?POST", `\/api\/tasks\/\$\{id\}`, \{ status: "done" \}[^]*?forgetDone\(id\)/.test(js), "doneDayTask: сервер и откат при ошибке");
check(!/hero-act/.test(clock), "в clock.js осталась проверка кнопки ✓ ленты (кнопок там больше нет)");
check(/nx\?\.dataset\.task \? `\[data-task=/.test(clock), "щелчок по строке задачи — её карточка в панели дня");
check(/\.w \.next \.nx-ring \{/.test(css), "нет стиля колечка .nx-ring");

console.log(`${n - bad}/${n} проверок`);
if (bad) process.exit(1);
