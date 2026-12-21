// Время привычки справа — напоминание, у ×N это час следующей доли.
// В другой день показываем дату и время одной плашкой, без отметки.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, "renderer", f), "utf8").replace(/\r\n/g, "\n");
const widget = widgetSrc(), clock = read("clock.js"), css = read("style.css");

const pick = (re, src = widget) => src.match(re)?.[0] ?? "";
try {
  const ctx = { data: { day: "2026-12-03" }, esc: (s) => String(s) };
  vm.createContext(ctx);
  const code = [
    pick(/\nconst habitNeed = .*/), pick(/\nconst habitCount = .*/),
    pick(/\nfunction habitTime\([^]*?\n\}/), pick(/\nfunction habitTimeOrder\([^]*?\n\}/),
    pick(/\nconst HABIT_SOON = .*/), pick(/\nfunction habitTimeState\([^]*?\n\}/), pick(/\nfunction habitTmHtml\([^]*?\n\}/),
    pick(/\nfunction habitLaterHtml\([^]*?\n\}/), pick(/\nfunction hgLaterWhen\([^]*?\n\}/, read("habitgroup.js")),
    pick(/\nconst hgColorClass = .*/, read("habitgroup.js")), pick(/\nconst LP_MON_SHORT = .*/, read("leftpanel.js")),
    pick(/\nfunction daysFrom\([^]*?\n\}/, clock), pick(/\nconst WD_SHORT = .*/, clock), pick(/\nconst wdOf = .*/, clock),
    "function humanDay(d) { return d; }",
    "let NOW = 18 * 60 + 50; function minutesUntil(e) { return e.time ? Number(e.time.slice(0, 2)) * 60 + Number(e.time.slice(3)) - NOW : null; }",
    "this.api = { habitTime, habitTimeOrder, habitTimeState, habitTmHtml, habitLaterHtml };",
  ].join("\n");
  vm.runInContext(code, ctx);
  const A = ctx.api;
  const water = { id: 3, times: ["09:00", "13:00", "17:00", "21:00"], need: 4, count: 2, status: null };
  check(A.habitTime(water) === "17:00", `×N 2/4 — час следующей доли: ${A.habitTime(water)}`);
  check(A.habitTime({ ...water, count: 4, need: 8 }) === null, "норма больше напоминаний и все прошли — час должен пропасть");
  check(A.habitTime({ ...water, status: "done", count: 4 }) === "09:00", "у отмеченной — первый час");
  check(A.habitTime({ times: [] }) === null && A.habitTime({}) === null, "без напоминаний — без часа");
  const list = [{ id: 1, times: [] }, { id: 2, times: ["19:00"] }, { id: 3, times: ["08:00"] }, { id: 4, times: [] }];
  check(list.sort(A.habitTimeOrder).map((h) => h.id).join(",") === "3,2,1,4", "по часу сверху, без времени ниже в прежнем порядке");
  check(A.habitTimeState("17:00") === "past" && A.habitTimeState("19:10") === "soon" && A.habitTimeState("21:00") === "", "прошло / скоро / позже");
  check(/class="h-tm past"/.test(A.habitTmHtml(water)), "прошедший час не помечен");
  check(/\.h-tm\.past, \.w \.list li\.habit\.did \.h-tm \{ color: var\(--muted\); font-weight: 490; \}/.test(css), "прошедшее и выполненное время одинаково читаются без дополнительной прозрачности");
  check(!/past|soon/.test(A.habitTmHtml({ ...water, status: "done", count: 4 })), "у отмеченной час без состояния");
  check(/title="09:00 · 13:00 · 17:00 · 21:00"/.test(A.habitTmHtml(water)), "все часы ×N — не в подсказке");
  const later = (next, times = []) => A.habitLaterHtml({ id: 7, title: "Бег", times, next });
  check(/>Завтра 07:30<\/span>/.test(later("2026-12-04", ["07:30"])) && !/h-tm/.test(later("2026-12-04", ["07:30"])), "завтра и час в одной плашке");
  check(/>Пн, 7 дек<\/span>/.test(later("2026-12-07")), "день недели рядом с датой");
  check(/>Сб, 12 дек<\/span>/.test(later("2026-12-12")), "дальше недели — дата с днём недели");
  check(/class="future-dot"/.test(later("2026-12-04")) && !/data-habit=/.test(later("2026-12-04")), "будущая привычка без отметки");
  check(A.habitTmHtml({ group_id: 1, times: [] }) === "", "у привычки без времени нет прочерка");
} catch (e) {
  check(false, `оборвалось: ${e?.stack ?? e}`);
}

const render = pick(/\nfunction render\(\) \{[^]*?\n\}\n/);
check(/const todo = daily\.filter\(\(h\) => !h\.status\)\.sort\(habitTimeOrder\)/.test(render), "неотмеченные не по часу");
check(render.includes("hgLayout(daily, groups, {") && render.includes("later: sec.habits ? data.habits_later ?? [] : []"), "только включённый раздел получает привычки на другие дни");
check(render.includes("sectionCount(habitsDone, daily.length)") && render.includes('daily.filter((h) => h.status === "done").length'), "счёт «Привычки N/M» только из привычек сегодняшнего дня");
// С 04.12.2026 (ревью Д-08) кружок — кнопка tickBtn с подписью «Сделано: …».
check(/tickBtn\(\x60mark \$\{habitMarkClass\(h\)\}.*?tip\)\}\$\{name\}.*?\$\{habitTmHtml\(h\)\}<\/li>/.test(render), "час не справа от названия");
check(/\.w \.list li \.h-tm \{[^}]*text-align: right/.test(css), "час не прижат к правому краю");
check(/\.future-dot::before \{[^}]*background: var\(--muted\)/.test(css), "точка не своего дня не серая");
check(!/at_time/.test(pick(/\nfunction habitTmHtml\([^]*?\n\}/)), "время отметки вернулось (убрано 27.11.2026)");

// Щелчок по привычке не своего дня — то же, что по названию обычной: с 07.12.2026 её панель слева в виджете (habitside.js,
// widget-habit-side.test.cjs), раньше — страница «Привычки» на сайте.
const side = require("fs").readFileSync(require("path").join(__dirname, "../renderer/habitside.js"), "utf8");
check(/closest\("li\.habit\.later"\)[^]{0,200}later\?\.dataset\.later[^]{0,200}hsOpen\(id\)/.test(side), "строка не своего дня не открывает привычку слева");

// «Изменить…» в меню привычки — окно на сайте (решение 61); main пропускает «&edit=1».
check(/item\("edit", "⚙ Изменить…/.test(widget) && /act === "edit"\) return maid\.openSection\(`\/habits\?h=\$\{h\.id\}&edit=1`\)/.test(widget), "нет «Изменить…» в меню привычки");
check(require("fs").readFileSync(require("path").join(__dirname, "../src/main.js"), "utf8").includes("(&edit=1)?)?$/.test(String(p))"), "main.js не пропускает /habits?h=…&edit=1");

console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
