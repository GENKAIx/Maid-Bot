// Состояния и доступность виджета (ревью 03.12.2026, пачка 6: Д-03, Д-04, Д-24, Д-05, Д-08, Д-09) без Electron и браузера.
// Д-03: пока сервер не ответил — «--:--» и пустая панель; теперь часы и дата сразу по часам ПК, в панели «Загружаю планы…» с кружком.
// Д-24: без данных — «Нет связи с сервером / сервер 502»; теперь причина словами, «Новая попытка через N с» и «Повторить», код — в подсказке.
// Д-04: связь пропала при данных — ни слова; теперь «Нет связи · данные на 22:05» под датой и под часами свёрнутой карточки.
// Д-05: «Войти» белым на светлом акценте, подсказка про «бота»; теперь тёмный вариант акцента, сохранённый адрес — без поля.
// Д-08: кружок, квадратик и заголовки сворачивания — не кнопки; теперь <button> с подписью «Сделано: …».
// Д-09: белое на светлом акценте (1,6–2,3:1) — тёмный вариант акцента, как .main облачка; контраст для всех пяти акцентов.
// Живая проверка — стенд виджета (test/stress/serve.cjs, {"fault":{"mode":"502"}} и {"fault":{"mode":"hang"}}).
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const dir = path.join(__dirname, "..", "renderer");
const read = (f) => fs.readFileSync(path.join(dir, f), "utf8").replace(/\r\n/g, "\n");
const widget = widgetSrc(), css = read("style.css"), html = read("widget.html"), common = read("common.js");
const fn = (name) => widget.match(new RegExp(`\\n(?:async )?function ${name}\\([^]*?\\n\\}\\n`))?.[0] ?? "";
const line = (start) => widget.match(new RegExp(`\\n(${start}[^\\n]*)`))?.[1] ?? "";
const esc = common.match(/\n(const esc = [^\n]*|function esc\([^]*?\n\})/)?.[1] ?? "";
const months = common.match(/\nconst MONTHS = [^\n]*/)?.[0] ?? "";
check(esc && months, "нет esc или MONTHS в common.js");

// --- Д-03, Д-24: панель без данных ---
const ctx = { Math, Date, online: true, data: null, lastOkAt: 0, loadFail: "", loadNextAt: 0 };
vm.createContext(ctx);
try {
  vm.runInContext(`${esc}\n${months}\n${line("const localDay")}\n${line("const clockHM")}\n${line("const failKind")}\n${line("const loadFailHead")}
    ${line("const loadWaitSec")}\n${line("const loadWhenText")}\n${fn("loadStateHtml")}\n${fn("netParts")}
    this.A = { loadStateHtml, netParts, loadWaitSec, loadFailHead };
    Object.defineProperty(this, "st", { set: (v) => ({ online, data, lastOkAt, loadFail, loadNextAt } = { online, data, lastOkAt, loadFail, loadNextAt, ...v }) });`, ctx);
} catch (e) { check(false, `код не разобрался: ${e.message}`); }
const A = ctx.A ?? {};
const text = (h) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
if (A.loadStateHtml) {
  const wait = A.loadStateHtml("", 0);
  check(/Загружаю планы…/.test(wait) && /class="w-spin"/.test(wait) && /role="status"/.test(wait), `загрузка — «Загружаю планы…» с кружком: ${wait}`);
  const s502 = A.loadStateHtml("сервер 502", 7);
  check(!/502/.test(text(s502)) && /title="сервер 502"/.test(s502), `код 502 — только в подсказке: ${text(s502)}`);
  check(/Сервер не отвечает/.test(s502) && /Новая попытка через 7 с/.test(s502), `5xx — словами и когда снова: ${text(s502)}`);
  check(/<button type="button" class="w-retry" id="loadRetry">Повторить<\/button>/.test(s502) && /role="alert"/.test(s502), "у сбоя нет «Повторить»");
  check(/Нет связи с сервером/.test(A.loadStateHtml("нет связи с сервером", 5)), "нет связи — «Нет связи с сервером»");
  check(/Сервер не ответил вовремя/.test(A.loadStateHtml("сервер не ответил", 0)) && /Новая попытка…/.test(A.loadStateHtml("сервер не ответил", 0)), "сервер не ответил — словами");
  check(/data-fail="сервер 502"/.test(s502) && /data-fail=""/.test(wait), "состояние помечено — render не пересобирает его каждые 15 с");
  check(!/[тТ]ы\b|[вВ]ы\b/.test(text(s502) + text(wait)), "подписи панели безлично (ты/вы — открыто, глава 9)");
  ctx.st = { loadNextAt: Date.now() + 9_400 };
  check(A.loadWaitSec() === 10, `секунд до попытки: ${A.loadWaitSec()}`);
  ctx.st = { loadNextAt: Date.now() - 1 };
  check(A.loadWaitSec() === 0, "попытка уже идёт — 0");
}
// Часы и «Загружаю…» — сразу: render рисует часы до проверки данных, первый render — до опроса сервера.
const render = fn("render");
check(render.indexOf("drawClock(now)") > 0 && render.indexOf("drawClock(now)") < render.indexOf("if (!data)"), "часы рисуются только после данных");
check(/if \(data\) return;\n\s+\$\("#day"\)\.textContent = wxDay\(localDay\(now\)\)/.test(fn("drawClock")), "дата без данных — не по часам ПК");
check(/\nrender\(\); \/\/ часы, дата и «Загружаю планы…»[^\n]*\n[^]*\nconst dayPoll = poller\(\(\) => dayCheck\(\), \(at\) => \{ loadNextAt = at; \}\)/.test(widget), "первый render не до опроса или опрос не сообщает время попытки");
check(/onWait\(Date\.now\(\) \+ wait\)/.test(fn("poller")), "poller не сообщает, когда попробует снова");
check(/loadFail = "";\n\s+render\(\);[^\n]*\n\s+dayPoll\.run\(\);/.test(widget), "«Повторить» не показывает загрузку и не опрашивает сразу");
check(/\.replace\(\/\^\[\\u2063\\u2064\]\+\/, ""\)/.test(fn("load")), "метки main.js (KEEP_MARK) остаются в причине");
check(!/Нет связи с сервером\$\{loadFail/.test(widget), "осталась старая строка «Нет связи с сервером / сервер 502»");
check(/\$\("#next"\)\.addEventListener\("click", \(ev\) => \{\n[^\n]*\n\s+if \(!data \|\| ev\.target\.closest\("\.w-state, #reloginForm"\)\) return;/.test(read("clock.js")),
  "щелчок по «Повторить» или форме входа открывает панель планов без данных (TypeError в loadFar)");
check(/if \(!data\) \{ miniLines = \["Вход устарел — войдите снова"\]/.test(render), "вход устарел без данных — карточка пишет «Загружаю планы…»");
check(/\.w \.w-spin \{[^}]*animation: reloginSpin/.test(css) && /prefers-reduced-motion[^\n]*\.w \.w-spin/.test(css), "кружок загрузки или его спокойный вариант");

// --- Д-04: нет связи при данных ---
if (A.netParts) {
  const at = new Date(2026, 11, 4, 22, 5);
  ctx.st = { online: false, data: { day: "2026-12-04" }, lastOkAt: at.getTime(), loadFail: "нет связи с сервером" };
  const p = A.netParts(new Date(2026, 11, 4, 22, 30));
  check(p?.head === "Нет связи" && p?.at === "22:05", `нет связи: ${JSON.stringify(p)}`);
  check(A.netParts(new Date(2026, 11, 5, 8, 0))?.at === "4 дек 22:05", `данные вчерашние — с датой: ${JSON.stringify(A.netParts(new Date(2026, 11, 5, 8, 0)))}`);
  ctx.st = { loadFail: "сервер 502" };
  check(A.netParts(at)?.head === "Сервер не отвечает", "5xx при данных — «Сервер не отвечает»");
  ctx.st = { loadFail: "вход устарел — войдите снова" };
  check(A.netParts(at) === null, "вход устарел — это не «нет связи»");
  ctx.st = { online: true, loadFail: "" };
  check(A.netParts(at) === null, "связь есть — строки нет");
  ctx.st = { online: false, data: null, loadFail: "нет связи с сервером" };
  check(A.netParts(at) === null, "данных нет — строка не нужна (в панели своё состояние)");
}
check(/<span class="net-off hidden" id="netOff" role="status"><\/span>/.test(html), "в шапке нет строки «Нет связи»");
check(/netDraw\(\); \/\/ «Нет связи · данные на …» уходит/.test(fn("load")) && /netDraw\(\); \/\/ данные на экране/.test(fn("load")), "load не рисует и не убирает строку");
check(/lastOkAt = (dayFullAt = )?Date\.now\(\);/.test(fn("load")), "load не запоминает время данных");
check(/const net = netParts\(\);/.test(fn("fitMiniSub")), "свёрнутая карточка не говорит, что нет связи");
check(/\.w \.net-off\.hidden \{ display: none; \}/.test(css) && /\.mini-sub\.net \{ color: var\(--warn\); \}/.test(css), "стили строки «Нет связи»");

// --- Д-05: вход ---
const relogin = widget.match(/const reloginHtml = `([^`]+)`/)?.[1] ?? "";
check(!/бот/i.test(relogin), `в форме входа слово «бот»: ${relogin.match(/placeholder="[^"]*"/)?.[0]}`);
check(/id="rlServer" class="hidden"/.test(relogin) && /id="rlSrvChange">Сменить</.test(relogin), "поле адреса не прячется / нет «Сменить»");
const bind = widget.match(/\nfunction bindRelogin\(\) \{[^]*?\n\}/)?.[0] ?? "";
const els = {};
const el = (id) => (els[id] ??= { id, value: "", textContent: "", classes: new Set(["hidden"]), classList: { toggle(c, on) { on ? els[id].classes.add(c) : els[id].classes.delete(c); } }, addEventListener() {}, focus() {} });
const rctx = { $: (q) => el(q.slice(1)), setTimeout, Date, maid: { settings: async () => ({ server: rctx.server }), focusInput() {} } };
vm.createContext(rctx);
vm.runInContext(`${line("const RELOGIN_DEV")}\n${bind}\nthis.bind = bindRelogin;`, rctx);
(async () => {
  rctx.server = "https://maid.example/";
  rctx.bind(); await new Promise((r) => setTimeout(r, 0));
  check(els.rlServer.classes.has("hidden") && !els.rlSrv.classes.has("hidden") && els.rlSrvName.textContent === "Сервер: maid.example", `адрес сохранён — поля нет: ${els.rlSrvName.textContent}`);
  els.rlSrvChange.onclick();
  check(!els.rlServer.classes.has("hidden") && els.rlSrv.classes.has("hidden"), "«Сменить» — поле снова видно");
  for (const k of Object.keys(els)) delete els[k];
  rctx.server = "http://localhost:3000";
  rctx.bind(); await new Promise((r) => setTimeout(r, 0));
  check(!els.rlServer.classes.has("hidden") && els.rlServer.value === "", "адреса нет — поле видно");

  // --- Д-08: кнопки в списке ---
  check(!/<span class="check" data-(done|plan|reopen)|<span class="mark[^"]*" data-habit/.test(widget), "в списке остались span-галочки с действием");
  const tctx = {};
  vm.createContext(tctx);
  const tickSrc = widget.match(/\nconst tickBtn = [^]*?<\/button>`;\n/)?.[0] ?? "";
  vm.runInContext(`${esc}\nconst folded = { tasks: true };\n${tickSrc}\n${line("const FOLD_ICON =")}\n${line("const foldBtn =")}\nthis.tickBtn = tickBtn; this.foldBtn = foldBtn;`, tctx);
  const b = tctx.tickBtn("check", 'data-done="5"', "Сделано: Купить <хлеб>");
  check(b === '<button type="button" class="check" data-done="5" aria-label="Сделано: Купить &lt;хлеб&gt;"></button>', `квадратик задачи: ${b}`);
  check(/title="Состоялось"/.test(tctx.tickBtn("check", 'data-plan="1"', "Состоялось: X", "", "Состоялось")), "подсказка кнопки потерялась");
  check(/^<button type="button" class="fold-t" data-fold-btn="tasks" aria-expanded="false" aria-controls="section-tasks"><svg class="fold-icon" aria-hidden="true"[^]*?<\/svg><span>Задачи<\/span><\/button>$/.test(tctx.foldBtn("tasks", "Задачи")), `заголовок: ${tctx.foldBtn("tasks", "Задачи")}`);
  check(/aria-expanded="true"/.test(tctx.foldBtn("habits", "Привычки")), "развёрнутый заголовок без aria-expanded=true");
  check(/Сделано: \$\{h\.title\}/.test(render) && /Сделано: \$\{t\.title\}/.test(render) && /Состоялось: \$\{e\.title\}/.test(render), "подписи «Сделано: …» у кружка и квадратика");
  check(tctx.foldBtn("habits", "Привычки", '<span class="section-count">2/5</span>').endsWith('<span>Привычки</span><span class="section-count">2/5</span></button>'), "счётчик отделён от названия, у правого края кнопки");
  check(/data-fold="habits">\$\{foldBtn\("habits"/.test(render) && /data-fold="tasks">\$\{foldBtn\("tasks", "Задачи", endCount \? "" : taskCount, tasksClosed\)\}\$\{ubEntry\}\$\{endCount\}/.test(render), "у «Задач» отдельная кнопка счёта идёт после «Разобрать»");
  check(/let focusWas = focusKeyIn\(\$\("#body"\)\);/.test(render) && /focusKeyBack\(\$\("#body"\), focusWas\);/.test(render), "после пересборки списка фокус с клавиатуры теряется");
  check(/\.w button\.check, \.w button\.mark \{ padding: 0; background: transparent; \}/.test(css) && /\.w h4 \.fold-t \{/.test(css), "у кнопок списка вид кнопки по умолчанию");

  // --- Д-09 и Д-05: белое на акценте — только на тёмном варианте; контраст для всех пяти акцентов ---
  const DEEP = "color-mix(in oklab, var(--accent, #b79cff) 52%, #1d1830)";
  for (const sel of [".mini-mic {", ".relogin button {", ".rp-box .tm-save {", ".w .w-retry {"]) {
    const r = css.slice(css.indexOf(`\n${sel}`), css.indexOf("}", css.indexOf(`\n${sel}`)));
    check(r.includes(DEEP) && /color: #fff/.test(r), `${sel} — не тёмный вариант акцента: ${r.trim().slice(0, 120)}`);
  }
  for (const sel of [".mini-mic:hover", ".relogin button:hover", ".bubble-actions button.main:hover", ".w .w-retry:hover"])
    check(css.includes(`\n${sel} { background: color-mix(in oklab, var(--accent, #b79cff) 44%, #1d1830)`), `${sel}: наведение светлее или не тем цветом`);
  for (const r of css.match(/[^}\n]*\{[^}]*\}/g)) {
    if (/background: var\(--accent(, [^)]*)?\)/.test(r) && /(^|[ ;{])color: #fff/.test(r)) check(false, `белый на светлом акценте: ${r.slice(0, 100)}`);
  }
  const accents = Function(`${widget.match(/\nconst ACCENTS = [^\n]*/)[0]}; return ACCENTS;`)();
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const gam = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const toLab = ([r, g, b]) => {
    [r, g, b] = [r, g, b].map(lin);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const fromLab = ([L, a, b]) => {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((c) => gam(Math.min(1, Math.max(0, c))));
  };
  const lum = (rgb) => { const [r, g, b] = rgb.map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (x, y) => { const [a, b] = [lum(x), lum(y)].sort((p, q) => q - p); return (a + 0.05) / (b + 0.05); };
  const mix = (a, b, p) => { const [x, y] = [toLab(hex(a)), toLab(hex(b))]; return fromLab(x.map((v, i) => v * p + y[i] * (1 - p))); };
  for (const [name, [accent]] of Object.entries(accents)) {
    const white = [1, 1, 1];
    const plain = ratio(white, hex(accent));
    const deep = ratio(white, mix(accent, "#1d1830", 0.52));
    const hover = ratio(white, mix(accent, "#1d1830", 0.44)); // наведение — темнее, не светлее (62 % давало 3,7 у янтарного)
    check(plain < 3, `${name}: белый на светлом акценте ${plain.toFixed(2)} — расчёт сломан`);
    check(deep >= 4.5, `${name}: белый на тёмном акценте ${deep.toFixed(2)} < 4,5`);
    check(hover >= 4.5, `${name}: белый на тёмном акценте при наведении ${hover.toFixed(2)} < 4,5`);
    check(ratio(hex("#1d1830"), hex("#f0a46b")) >= 4.5, "«Вернуться в свой аккаунт»: тёмный на оранжевом");
  }
  check(/\.relogin \.relogin-back \{[^}]*color: var\(--ink\)/.test(css), "«Вернуться в свой аккаунт» — белым на оранжевом");

  // Форма входа и панель без данных стоят в ленте (#next), которая не выше половины панели (Д-01): с «Вернуться в свой аккаунт»
  // «Войти» уходила за край ленты над пустым списком (стенд: 197 из 177 px). Для них предел снят, пустой список места не держит.
  check(/\n\.w \.next:has\(#reloginForm, \.w-state\) \{[^}]*max-height: none;/.test(css), "форма входа зажата половиной панели");
  check(/\n\.w:has\(#next #reloginForm, #next \.w-state\) \.scroll \{[^}]*min-height: 0;/.test(css), "пустой список под формой держит место");
  check(/\$\("#next"\)\.innerHTML = reloginHtml/.test(widget) && /\$\("#next"\)\.innerHTML = loadStateHtml/.test(widget), "форма или состояние переехали из #next — поправьте CSS");
  // Рамка фокуса (outline 2 + offset 2) у кнопок у левого края списка: прокрутка #body её не срезает — поле 4 px слева.
  check(/\n\.w \.scroll \{ padding-left: 4px; margin-left: -4px; \}/.test(css), "рамку фокуса слева срезает прокрутка списка");
  check(/:focus-visible \{ outline: 2px solid var\(--accent\); outline-offset: 2px; \}/.test(css), "рамка фокуса стала шире — проверьте поле списка");

  console.log(`${n - bad}/${n} проверок`);
  if (bad) process.exit(1);
})().catch((e) => { console.log("FAIL", e.stack); process.exit(1); });
