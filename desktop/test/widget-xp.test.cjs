// Опыт в шапке виджета (renderer/xp.js): уровень считается как на сервере, опрос не дёргает полосу, пока отметка едет,
// ошибка или отмена возвращают свой опыт, настройка «Опыт и уровень в шапке» (xpBar: always | event | off) доходит от сайта до виджета.
// «Нет» (29.11.2026): ни полосы, ни «ур. N», ни искр, ни звона, ни прыжка нового уровня; опыт при этом считается дальше.
// Запуск: node desktop/test/widget-xp.test.cjs
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const root = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const xpSrc = read("desktop/renderer/xp.js");
const widget = widgetSrc();
const clock = read("desktop/renderer/clock.js");
const html = read("desktop/renderer/widget.html");
const main = read("desktop/src/main.js");
const site = read("web/src/screens/Widget.tsx");
const server = read("server/src/profile.ts");

// --- 1. xpLevel — та же формула, что levelOf на сервере ---
const els = {};
const timers = [], tracked = [];
let reduced = true, chimes = 0;
const el = (id) => (els[id] ??= { id, textContent: "", title: "", style: {}, offsetWidth: 1, isConnected: true,
  classList: { s: new Set(), add(...c) { c.forEach((x) => this.s.add(x)); }, remove(...c) { c.forEach((x) => this.s.delete(x)); },
    toggle(c, on) { if (on ?? !this.s.has(c)) this.s.add(c); else this.s.delete(c); }, contains(c) { return this.s.has(c); } } });
const ctx = vm.createContext({ $: (sel) => el(sel.replace("#", "")), cfg: { mute: true, xpBar: "always" }, Date, Math, Number, leavingRows: new Map(),
  setTimeout: (f) => timers.push(f), clearTimeout: () => {}, matchMedia: () => ({ matches: reduced }), maid: { track: (k) => tracked.push(k) }, AudioContext: function () { chimes++; throw new Error("звук в проверке не нужен"); }, actx: null, document: { createElement: () => el("tmp"), body: { append() {} } } });
vm.runInContext(xpSrc + "\nthis.api = { xpLevel, xpSync, xpGain, xpTake, xpUndo, xpSent, xpHold, xpApplyCfg, xpPlusEnd, xpComboEnd, get combo() { return xpCombo; }, get shown() { return xpShown; },"
  + " setHold(v) { xpHoldUntil = v; }, setAir(v) { xpAirSum = v; }, get void() { return xpVoid; }, get plus() { return xpPlusSum; } };", ctx);
const x = ctx.api;
const levelOf = (xp) => { let level = 1, left = xp; while (left >= 100 + 25 * (level - 1)) { left -= 100 + 25 * (level - 1); level++; } return { level, into: left, need: 100 + 25 * (level - 1) }; };
check(/100 \+ 25 \* \(level - 1\)/.test(server), "формула уровня на сервере изменилась — поправить xpLevel в xp.js и этот тест");
for (const v of [0, 99, 100, 230, 549, 550, 740, 750, 1224, 1225, 6175]) {
  const a = x.xpLevel(v), b = levelOf(v);
  check(a.level === b.level && a.into === b.into && a.need === b.need && a.xp === v, `xpLevel(${v}) = ${JSON.stringify(a)}, сервер ${JSON.stringify(b)}`);
}
check(/XP = \{ task: 10, habit: 5/.test(server) && /XP_GAIN = \{ task: 10, habit: 5 \}/.test(xpSrc), "искра берёт те же числа, что сервер (задача 10, привычка 5)");

// --- 2. Опрос, галочки, отмены, ошибки ---
x.xpSync({ xp: 740, level: 5, into: 190, need: 200 });
check(x.shown.xp === 740 && els.xpLvl.textContent === "ур. 5" && els.xpFill.style.width === "95%", `первый опрос рисует без анимации: ${els.xpLvl.textContent} ${els.xpFill.style.width}`);
check(els.head.classList.contains("has-xp"), "у шапки появился класс has-xp — полоса видна");
x.xpGain(null, "task");
check(x.shown.xp === 750 && x.shown.level === 6, `галочка задачи: сразу +10 и новый уровень (${JSON.stringify(x.shown)})`);
check(els.xpFill.style.width === "100%", `новый уровень: полоса сначала дозаполняется до конца, а не отъезжает назад (${els.xpFill.style.width})`);
check(x.plus === 10 && els.xpLvl.textContent === "+10 ✦", `метка уровня на время серии — «+10 ✦» (${els.xpLvl.textContent})`);
x.xpSync({ xp: 740 });
check(x.shown.xp === 750, "старый ответ опроса, пока галочка едет на сервер, полосу не откатывает");
x.xpTake("task");
check(x.shown.xp === 740 && x.shown.level === 5, "отмена галочки убирает прибавку");
check(x.plus === 0, "отменили после того, как искра села, — «+10 ✦» в метке тоже уходит");
x.xpGain(null, "habit");
check(x.shown.xp === 745, "привычка — +5");
x.xpUndo("habit");
check(x.shown.xp === 740, "отметка не прошла — своя прибавка уходит назад");
x.xpUndo("habit", 1);
check(x.shown.xp === 745, "не прошло снятие отметки — опыт возвращается");
x.xpUndo("habit");
ctx.leavingRows.set("t9", { sent: false });
x.setHold(0);
x.xpSync({ xp: 700 });
check(x.shown.xp === 740, "режим «улетают»: пока строка ждёт отправки (курсор держит её сколько угодно), опрос полосу не трогает");
ctx.leavingRows.clear();
x.setAir(5);
x.xpTake("habit");
check(x.void === 5, "галочку сняли, пока искра летит, — искра сядет молча (без «+5 ✦» и звона)");
x.setAir(0);
x.setHold(0);
x.xpSync({ xp: 900 });
check(x.shown.xp === 900 && els.w.classList.contains("xp-show"), "прибавка не из виджета (телефон, Telegram, облачко) — полоса показывается сама");
x.xpSync({ bad: 1 });
check(x.shown.xp === 900, "ответ без опыта (старый сервер) ничего не ломает");

// --- 3. Места вызова ---
const gains = (widget.match(/xpGain\(/g) ?? []).length + (clock.match(/xpGain\(/g) ?? []).length;
// 28.11.2026: пятое место — ×N набрал норму (stepHabit, щелчок по кольцу); неполная отметка опыта не даёт.
// 02.12.2026: шестое — галочка задачи дня в ленте планов (doneDayTask, решение 51).
check(gains === 6, `искра — у галочки задачи и привычки в списке, «улетают», панели планов, ×N с набранной нормой и задачи дня в ленте планов (облачко и меню привычки — через опрос): ${gains}`);
check(/const again = e\.target\.classList\.contains\("done"\)[^]*?if \(!again\) \{ xpGain/.test(widget), "второй щелчок по уже отмеченной задаче опыт не даёт");
check(!/xpForget/.test(widget + clock + xpSrc), "общего сброса удержания нет — ошибка одной отметки не трогает другие");
check((widget.match(/xpUndo\(/g) ?? []).length >= 4 && (clock.match(/xpUndo\(/g) ?? []).length === 2, "ошибка отметки или снятия возвращает свой опыт (xpUndo)");
check(/xpHold\(\);\s*try \{\s*await maid\.api\("POST", task \?/.test(widget), "rowCommit держит полосу, пока отметка из «улетают» едет на сервер");
check(/!bar\.offsetParent\) return false/.test(xpSrc), "свёрнутая панель — искра не летит в угол окна");

// --- 4. Настройка «Всегда / По событию» по всей цепочке ---
ctx.cfg.xpBar = "event"; x.xpApplyCfg();
check(els.w.classList.contains("xp-event"), "xpBar: event → класс xp-event у панели");
ctx.cfg.xpBar = "always"; x.xpApplyCfg();
check(!els.w.classList.contains("xp-event"), "xpBar: always → класса нет");
check(/xpBar: oneOf\("always", "event", "off"\)/.test(main), "main.js WIDGET_PREFS пропускает xpBar (иначе сайт не сохранит)");
check(/xpBar: \["event", "off"\]\.includes\(w\.xpBar\) \? w\.xpBar : "always"/.test(widget), "widget.js loadCfg читает xpBar, по умолчанию «always»");
check(/xpApplyCfg\(\)/.test(widget.match(/function applyCfg\(\)[^]*?\n\}/)?.[0] ?? ""), "applyCfg зовёт xpApplyCfg");
check(/xpBar\?: "always" \| "event" \| "off"/.test(site) && /xpBar: "always"/.test(site) && /\["always", "Всегда"\], \["event", "По событию"\], \["off", "Нет"\]/.test(site), "сайт: тип, значение по умолчанию и выбор «Всегда / По событию / Нет»");
check(/xpSync\(data\.xp\)/.test(widget.match(/async function load\([^)]*\)[^]*?\n\}/)?.[0] ?? ""), "load() отдаёт опыт из /api/today в xpSync");
check(html.indexOf('src="xp.js"') > 0 && html.indexOf('src="xp.js"') < html.indexOf('src="widget.js"'), "xp.js подключён в widget.html до widget.js");
for (const id of ["xpLvl", "xpBar", "xpFill"]) check(html.includes(`id="${id}"`), `в шапке есть #${id}`);

// --- 5. «Нет»: уровня и полосы в шапке нет, прибавки не показываются, опыт считается дальше ---
x.setHold(0); x.setAir(0);
x.xpSync({ xp: 1180 }); // 7-й уровень, у самого порога 8-го (1225)
x.xpPlusEnd(); // метка снова «ур. 7»
ctx.cfg.xpBar = "off"; x.xpApplyCfg();
check(!els.head.classList.contains("has-xp"), "xpBar: off → у шапки нет has-xp: полосы и «ур. N» не видно, места под них нет");
check(!els.w.classList.contains("xp-event") && !els.w.classList.contains("xp-show"), "off: ни xp-event, ни xp-show");
els.w.classList.remove("xp-show"); els.xpBar.classList.remove("glow"); els.xpLvl.classList.remove("up", "gain");
timers.length = 0; tracked.length = 0; chimes = 0; reduced = false; ctx.cfg.mute = false;
const lvlText = els.xpLvl.textContent;
let flew = 0;
const mark = { isConnected: true, getBoundingClientRect: () => { flew++; return { left: 0, top: 0, width: 10, height: 10 }; } };
for (let i = 0; i < 5; i++) x.xpGain(mark, "task"); // +50: через порог уровня
check(x.shown.xp === 1230 && x.shown.level === 8, `off: опыт считается дальше (${JSON.stringify(x.shown)})`);
check(flew === 0 && x.plus === 0 && !x.combo && els.xpLvl.textContent === lvlText, `off: искра не летит, «+N ✦» нет, серии нет (метка «${els.xpLvl.textContent}»)`);
for (const f of timers.splice(0)) f();
x.xpPlusEnd(); x.xpComboEnd();
check(!els.xpLvl.classList.contains("up") && !els.xpLvl.classList.contains("gain") && !els.xpBar.classList.contains("glow") && !els.w.classList.contains("xp-show"),
  "off: новый уровень не празднуется, полоса не вспыхивает и не показывается");
check(chimes === 0 && !tracked.includes("maid.party.level"), `off: звона нет, праздник уровня в счётчик не идёт (${chimes}, ${tracked})`);
x.setHold(0);
x.xpSync({ xp: 1300 });
check(x.shown.xp === 1300 && x.plus === 0 && !els.w.classList.contains("xp-show") && !els.head.classList.contains("has-xp"), "off: прибавка не из виджета тоже молча");
x.xpTake("task"); x.xpUndo("task", 1); x.xpGain(null, "habit"); x.xpUndo("habit");
check(x.shown.xp === 1300, "off: снятие, ошибка и возврат считаются как обычно");
// Выключили посреди серии — серия обрывается молча.
ctx.cfg.xpBar = "always"; x.xpApplyCfg();
check(els.head.classList.contains("has-xp") && els.xpLvl.textContent === "ур. 8" && els.xpFill.style.width === "27.3%", `снова «Всегда»: полоса и уровень сразу верные (${els.xpLvl.textContent}, ${els.xpFill.style.width})`);
x.setHold(0); timers.length = 0; reduced = true;
x.xpGain(null, "task");
check(x.plus === 10 && x.combo && els.w.classList.contains("xp-show"), "включено: галочка снова показывает «+10 ✦»");
ctx.cfg.xpBar = "off"; x.xpApplyCfg();
check(x.plus === 0 && !x.combo && !els.w.classList.contains("xp-show") && !els.xpLvl.classList.contains("gain") && !els.head.classList.contains("has-xp"), "выключили посреди серии — всё гаснет сразу");
check(x.shown.xp === 1310, "…а опыт на месте");
ctx.cfg.xpBar = "always"; x.xpApplyCfg();
check(/\.w \.head:not\(\.has-xp\) \.xp-tag, \.w \.head:not\(\.has-xp\) \.xp-bar \{ display: none; \}/.test(read("desktop/renderer/style.css")), "без has-xp полоса и метка скрыты");

console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
