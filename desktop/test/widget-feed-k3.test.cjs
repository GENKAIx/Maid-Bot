// Лента планов по ревью v4 (решение 55, 02.12.2026; docs/review/ревью-ленты-планов-v4-2026-12-02.html, К3 + З1 + У1):
// одна сетка «точка · час 54 px · название» и одна линия для всех строк; у ближайшего — крупный час слева, название и «через 3 мин»;
// перед первым планом следующего дня — черта «Завтра, чт 3»; дела дня без времени — над ней; «горения» у строки нет.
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
const site = fs.readFileSync(path.join(root, "..", "web", "src", "screens", "Widget.tsx"), "utf8");
const siteCss = fs.readFileSync(path.join(root, "..", "web", "src", "styles.css"), "utf8");

// Подпись черты дня.
const src = widget.match(/\nfunction daySep\([^]*?\n\}\r?\n/)?.[0];
check(src, "в widget.js нет daySep");
try {
  const ctx = {};
  vm.createContext(ctx);
  const helpers = [/\nfunction daysFrom\([^]*?\n\}/, /\nconst WD_SHORT = .*/, /\nconst wdOf = .*/].map((r) => clock.match(r)?.[0] ?? "").join("\n");
  vm.runInContext(`${helpers}\n${src ?? ""}\nthis.f = daySep;`, ctx);
  check(ctx.f("2026-12-03", "2026-12-02") === "Завтра, чт 3", `завтра: ${ctx.f("2026-12-03", "2026-12-02")}`);
  check(ctx.f("2026-12-04", "2026-12-02") === "пт 4", `послезавтра: ${ctx.f("2026-12-04", "2026-12-02")}`);
} catch (e) {
  check(false, `daySep оборвался: ${e?.stack ?? e}`);
}

const render = widget.match(/\nfunction render\(\) \{[^]*?\n\}\r?\n/)?.[0] ?? "";
// Порядок: прошедший → ближайший → планы дня → дела без времени → черта → планы завтра; всё в одном .nx-rows.
check(/feed\.unshift\(\{ day: data\.day, html: `<div class="nx nx-row nx-missed"/.test(render), "прошедший план не первой строкой общей ленты");
check(/if \(x\.day !== lastDay\) rows\.push\(`<div class="nx-row nx-day"[^`]*daySep\(x\.day, data\.day\)/.test(render), "нет черты дня перед планами следующего дня");
check(/if \(rows\.length\) nextHtml = `<div class="nx-rows">\$\{rows\.join\(""\)\}<\/div>/.test(render) && (render.match(/class="nx-rows"/g) ?? []).length === 1, "лента собрана не одним списком");
// Ближайший (К3): крупный час в колонке часа, справа название и «через»; без полоски; «через 2 ч» — тихо (far).
check(/<i class="nx-dot hero-dot"[^`]*?<\/i><b class="hero-tm">/.test(render) && /<span class="hero-tx"><span class="hero-txt">/.test(render), "у ближайшего час не слева от названия");
check(/const far = m > 60;/.test(render) && /\.nx-hero\.far \.hero-when \{ color: var\(--muted\)/.test(css), "«через 2 ч» не тихим цветом");
check(/\.w \.next \.hero-tm \{ font-size: 18px;/.test(css), "час ближайшего не крупный");
// Дела без времени — название с колонки часа (без пустой колонки).
check(/\.w \.next \.nx-loose \{ grid-template-columns: 20px minmax\(0, 1fr\); \}/.test(css) && !/nx-ring"><\/i><b class="nx-t"><\/b>/.test(render), "у дел без времени снова пустая колонка часа");
// Без «горения»: идущий и начавшийся без ответа выглядят одинаково (тёплая точка и «сейчас»); горничная всё так же волнуется.
check(!/heat \$\{heat\.level\}|lit \?/.test(render) && /reactEv\("plan_burn"\)/.test(render), "строка снова «горит» или пропала реакция горничной");
check(/\.w \.next \.nx-hero\.live \.hero-dot \{ background: #ff9a4d/.test(css), "идущий план не тёплый");
// Линия под ближайшим кончается за 7 px до края — там начинается ::before следующей строки; наложение полупрозрачных кусков
// было видно пятном на линии (03.12.2026).
check(/\.nx-hero:not\(:last-child\)::after \{[^}]*top: 20px; bottom: 7px;/.test(css) && /\.nx-row \+ \.nx-row::before \{[^}]*top: -7px;/.test(css), "линия под ближайшим снова заходит на линию следующей строки");
// Копия на сайте — тоже К3.
check(/className="wv-row wv-hero"><i \/><b>11:30<\/b><span><span>Врач<\/span><em>через 50 мин<\/em><\/span>/.test(site), "копия на сайте не в виде К3");
check(/\.wv-row \{[^}]*grid-template-columns: 20px 54px minmax\(0, 1fr\);/.test(siteCss), "копия на сайте не в колонке часа 54 px");

console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
