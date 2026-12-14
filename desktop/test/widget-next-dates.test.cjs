// Важные даты и ближайший план в виджете (widget.js) без Electron и браузера.
// 16.11.2026: даты на неделю вперёд стояли разделом «Скоро» под задачами — их перенесли строками в ленту «Дальше».
// 02.12.2026 (решение 52, ревью docs/review/ревью-ленты-планов-v2-2026-12-02.html, Ш1 + Б1): в ленте только дела дня. Даты
// впереди — значком 🎂 в шапке под датой рядом с погодой (holChip): ближайшая в срок «Важные даты» (cfg.dateLead) —
// значок яркий и пишет «завтра» / «через 3 дн.», иначе — сколько дат на 2 недели; наведение — список, щелчок — панель её дня.
// В сам день дата — плашкой над планами. Ближайший план — без плашки: крупная первая строка с часом, «через N мин» и полоской.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const root = path.join(__dirname, "..");
const widget = widgetSrc();
const clock = fs.readFileSync(path.join(root, "renderer", "clock.js"), "utf8");
const html = fs.readFileSync(path.join(root, "renderer", "widget.html"), "utf8");
const css = fs.readFileSync(path.join(root, "renderer", "style.css"), "utf8");
const main = fs.readFileSync(path.join(root, "src", "main.js"), "utf8");
const site = fs.readFileSync(path.join(root, "..", "web", "src", "screens", "Widget.tsx"), "utf8");

// Какие даты у значка: с завтра на HOL_DAYS дней, не убранные, ближайшие первыми; яркий — в срок lead.
const src = widget.match(/\nfunction holChip\([^]*?\n\}\r?\n/)?.[0];
check(src, "в widget.js нет holChip");
try {
  const ctx = {};
  vm.createContext(ctx);
  const helpers = `${clock.match(/\nfunction daysFrom\([^]*?\n\}/)?.[0] ?? ""}\n${clock.match(/\nconst dateKey = .*/)?.[0] ?? ""}\n${clock.match(/\nconst DATE_ICON = .*/)?.[0] ?? ""}`;
  vm.runInContext(`${widget.match(/\nconst HOL_DAYS = .*/)?.[0] ?? ""}\n${helpers}\n${src ?? ""}\nthis.f = holChip;`, ctx);
  const d = (id, on, type = "birthday") => ({ id, on, type, title: `д${id}` });
  const day = "2026-12-02";
  const all = [d(1, "2026-12-02"), d(2, "2026-12-03"), d(3, "2026-12-09", "anniversary"), d(4, "2026-12-16"), d(5, "2026-12-17"), d(6, "2026-12-01")];
  const ids = (r) => r?.list.map((x) => x.id).join(",");
  const r = ctx.f(all, day, 1, new Set());
  const r1 = ctx.f(all, day, 1, new Set(["1:2026-12-02"]));
  check(ids(r) === "1,2,3,4", `с сегодня на 14 дней, без прошедших: ${ids(r)}`);
  check(r.hot && r.text === "сегодня", `сегодня — яркий «🎂 сегодня»: ${JSON.stringify([r.hot, r.text])}`);
  check(r1.hot && r1.text === "завтра" && r1.icon === "🎂", `завтра — яркий «🎂 завтра»: ${JSON.stringify([r1.hot, r1.text, r1.icon])}`);
  const far = ctx.f(all, day, 1, new Set(["1:2026-12-02", "2:2026-12-03"]));
  check(ids(far) === "3,4" && !far.hot && far.text === "2" && far.icon === "💍", `убрали завтрашнюю — тихий значок со счётом: ${JSON.stringify(far)}`);
  const lead = ctx.f(all, day, 7, new Set(["1:2026-12-02", "2:2026-12-03"]));
  check(lead.hot && lead.text === "через 7 дн.", `срок «Важные даты» 7 дней — ярко за неделю: ${lead.text}`);
  check(ctx.f(all, day, 0, new Set(["1:2026-12-02"])).hot === false, "срок «В тот день» — значок заранее не зажигается");
  check(ctx.f([d(1, "2026-12-02")], day, 0, new Set())?.text === "сегодня", "в сам день значок пишет «сегодня» и при сроке «В тот день»");
} catch (e) {
  check(false, `holChip оборвался: ${e?.stack ?? e}`);
}

const render = widget.match(/\nfunction render\(\) \{[^]*?\n\}\r?\n/)?.[0] ?? "";
check(!/nx-row nx-date/.test(render) && !/feedDates/.test(widget), "важные даты всё ещё строками в ленте");
check(/holChip\(data\.dates \?\? \[\], data\.day, Number\(cfg\.dateLead \?\? 1\), hiddenDates\)/.test(render) && /drawHolChip\(hol\)/.test(render), "render не рисует значок праздников");
check(!/class="pin"/.test(render), "в сам день снова плашка над планами (решение 56: только значок в шапке)");
check(!/Скоро/.test(render) && !/sec\.soon/.test(render), "раздел «Скоро» всё ещё рисуется");
check(!/["']?soon["']?: true/.test(widget.match(/\nlet cfg = .*/)?.[0] ?? ""), "выключатель «Скоро» в настройках виджета");
check(!/"soon"/.test(main.match(/sections: \(v\) =>.*/)?.[0] ?? "") && !/soon: true/.test(main), "main.js всё ещё знает раздел «Скоро»");
check(!/soon/.test(site), "на сайте остался выключатель «Скоро»");
// Шапка: дата сверху, значки (погода, праздники) под ней.
check(/<span class="hd-date"><span class="muted small" id="day"><\/span>(<span class="net-off hidden" id="netOff" role="status"><\/span>)?<span class="hd-chips" id="hdChips"><button type="button" class="hol-chip hidden" id="holChip"><\/button><\/span><\/span>/.test(html), "в шапке нет колонки «дата + значки»");
check(/\.w \.head\.wx-on \.hd-date, \.w \.head\.hol-on \.hd-date \{ align-self: center; \}/.test(css), "колонка даты не по центру часов, когда есть значки");
check(/\.w \.head \.hol-chip:hover \.hol-pop/.test(css), "наведение на значок не показывает список");
check(/\$\("#holChip"\)\?\.addEventListener\("click"[^]*?togglePlansOn\(el\.dataset\.day, `\[data-date=/.test(widget), "щелчок по значку не открывает панель дня даты");
check(/if \(el\.dataset\.sig === sig\) return;/.test(widget), "опрос раз в 5 с пересобирает открытый список праздников");
// Ближайший план — крупная строка без плашки, час справа и «через N мин» под названием.
check(/<b class="hero-tm">\$\{esc\(h\.time\)\}<\/b>/.test(render) && /<span class="hero-when">/.test(render) && !/hero-bar/.test(widget), "у ближайшего плана нет крупного часа или «через», или вернулась полоска (К3 — без неё)");
// Решение 53: кнопок ✓ и ⏰ у ближайшего нет и когда он горит — действия в панели планов по щелчку; линия — от его точки.
check(!/hero-acts|data-act="snooze"/.test(render), "у ближайшего плана снова ✓ и ⏰");
check(/\.w \.next \.nx-row:not\(:last-child\)::after \{[^}]*top: calc\(var\(--dot-y\) \+ var\(--dot-r\)\); bottom: 0;/.test(css), "линия от точки ближайшего не доходит до строк");
// Шапка без подсказки «Тащите, чтобы передвинуть» (она всплывала над значком праздников); список праздников — во всю ширину.
check(!/Тащите, чтобы передвинуть/.test(html), "у шапки снова подсказка «Тащите…»");
check(/\.w \.head \.hol-pop \{[^}]*left: 8px; right: 8px;/.test(css), "список праздников узкий — имена обрезаются");
// Сворачивание «Привычки» и «Задачи» щелчком по заголовку.
check(/data-fold="habits"/.test(render) && /data-fold="tasks"/.test(render) && /closest\("h4\[data-fold\]"\)[^]*?toggleFold\(/.test(widget), "заголовки не сворачивают списки");
check(/localStorage\.setItem\("maid\.folded"/.test(widget) && /\.w h4\.folded \+ \.fold-body:not\(\.moving\) \{ display: none;/.test(css), "свёрнутое не запоминается или список не прячется");
check(/\.w h4 \.fold-icon \{ width: 16px; height: 16px;/.test(css) && /\.w h4 \.fold-t \{[^}]*gap: 10px/.test(css) && !/\.w h4\.fold-h::after/.test(css), "шеврон должен стоять слева на оси отметок, без прежней стрелки справа");
check(!/\.w \.next \.nx-hero \{[^}]*background:/.test(css), "у ближайшего плана снова подложка");
// Решение 55: «горения» у строки нет — ни искр, ни колец, ни цвета углей; начался без ответа — как идущий.
check(!/heatSparks|emberRing|emberDot|nx-hero\.heat|nx-hero\.burn/.test(css) && !/heat \$\{heat\.level\}/.test(render), "у ближайшего снова «горение»");
check(/class="nx nx-row nx-hero[^]*?class="hero-txt"[^]*?class="hero-when"[^]*?class="hero-tm"/.test(render), "час ближайшего должен идти после названия с отсчётом");

console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
