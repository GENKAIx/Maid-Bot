// Команды через «/» в строке чата виджета (renderer/commands.js, решение 88; владелец 08.12.2026: «чтобы в чат можно было отправить
// команду по типу "/уборка" и запускался этот режим… при написании "/" сразу выводятся варианты команд»). Без Electron и браузера:
// правила — в vm, список над строкой — на маленьком подобии DOM. Ещё: chat.js и мини-строка не шлют команду на сервер,
// метки и «не та раскладка» над командой не встают, наведение на «Разобрать» не подсвечивает «Задачи», колода уборки одной высоты.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetScripts } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const dir = path.join(__dirname, "..", "renderer");
const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");
const src = read("commands.js"), layout = read("layout.js"), chat = read("chat.js"), widget = read("widget.js"), state = read("state.js");
const html = read("widget.html"), css = read("style.css");

// --- порядок загрузки и крючки ---
const order = widgetScripts();
check(order.indexOf("commands.js") === order.indexOf("uborka.js") + 1, "commands.js не сразу за uborka.js");
check(order.indexOf("layout.js") < order.indexOf("commands.js") && order.indexOf("chat.js") < order.indexOf("commands.js"), "commands.js раньше того, что зовёт");
check(/let cmdLike = \(_text\) => false;/.test(state) && /let cmdTry = \(_text\) => "";/.test(state), "нет крючков cmdLike / cmdTry в state.js");
check(/<div class="cmds hidden" id="chatCmds" role="listbox" aria-label="Команды"><\/div>/.test(html), "нет списка #chatCmds (listbox)");
// chat.js: команда на сервер не уходит; незнакомая — «ой», строка остаётся.
const send = chat.slice(chat.indexOf("function sendChat()"), chat.indexOf("function enqueue("));
check(/const cmd = pictures\.length \? "" : cmdTry\(text\);\n\s*if \(cmd === "bad"\) return void play\("oops"\);/.test(send)
  && send.indexOf("cmdTry(text)") < send.indexOf("enqueue("), "sendChat шлёт команду на сервер");
check(/function syncMarks\(\) \{\n\s*if \(cmdLike\(chatInput\.value\)\)/.test(chat), "над командой встают метки или «не та раскладка»");
const mini = widget.slice(widget.indexOf('$("#miniAsk").onsubmit'), widget.indexOf('$("#miniInput").addEventListener("keydown"'));
check(/const cmd = cmdTry\(text\);/.test(mini) && mini.indexOf("cmdTry(text)") < mini.indexOf("enqueue("), "мини-строка шлёт команду на сервер");

// --- правила и список: vm с подобием DOM ---
const mk = (tag = "div") => {
  const e = {
    tag, id: "", className: "", textContent: "", value: "", dataset: {}, attrs: {}, children: [], on: {}, cap: {}, cls: new Set(),
    classList: { add: (...c) => c.forEach((x) => e.cls.add(x)), remove: (...c) => c.forEach((x) => e.cls.delete(x)), contains: (c) => e.cls.has(c) },
    setAttribute(k, v) { e.attrs[k] = String(v); }, removeAttribute(k) { delete e.attrs[k]; }, getAttribute: (k) => e.attrs[k] ?? null,
    append(...c) { e.children.push(...c); }, replaceChildren(...c) { e.children = c; },
    addEventListener(t, fn, capture) { ((capture ? e.cap : e.on)[t] ??= []).push(fn); },
    closest(q) { return q === "[data-cmd]" && e.dataset.cmd ? e : null; },
    setSelectionRange() {}, focus() { doc.activeElement = e; },
  };
  return e;
};
const input = mk("textarea"), form = mk("form"), box = mk("div");
box.cls.add("hidden");
const doc = { activeElement: null, createElement: (t) => mk(t) };
const ran = [], sections = [], said = [], sounds = [];
let timers = [];
const s = {
  console, Math, JSON, Map, Set, Number, String, Object, Array, Boolean, RegExp,
  document: doc, chatInput: input, pictures: [], Voice: { on: false }, collapsed: false,
  $: (q) => (q === "#chatCmds" ? box : q === "#chat" ? form : null),
  setTimeout: (fn) => { timers.push(fn); return timers.length; },
  fitChat() {}, syncSend() {}, ubOn: () => false, ubOpen: (src) => ran.push(src), cmdTry: null, cmdLike: null,
  maid: { openSection: (p) => sections.push(p) },
  data: {}, napping: false, woke: 0, canOpen: true,
  say: (t) => said.push(t), play: (n) => sounds.push(n),
};
s.ubCanOpen = () => s.canOpen;
s.wakeUp = () => { s.napping = false; s.woke++; };
vm.createContext(s);
vm.runInContext(`${layout}\n${src}\nglobalThis.C = { CMDS, cmdWord, cmdFind, cmdExact };`, s);
const C = s.C;
const ids = (q) => C.cmdFind(q).map((c) => c.id);

check(new Set(C.CMDS.map((c) => c.id)).size === C.CMDS.length && C.CMDS.every((c) => /^[а-я]+$/.test(c.name) && c.hint.length > 5 && typeof c.run === "function"), "у команды нет имени, подсказки или действия");
check(C.CMDS[0].id === "uborka", "первая команда — уборка (режим)");
// Слово команды: одно слово после «/», пробелы по краям не мешают; «/ привет», «/уборка сейчас», «//», текст — не команды.
check(C.cmdWord("/уборка") === "уборка" && C.cmdWord("  /Уборка  ") === "Уборка" && C.cmdWord("/") === "", "слово команды");
for (const t of ["уборка", "/ привет", "/уборка сейчас", "//", "a/b", "", "купить хлеб /"]) check(C.cmdWord(t) === null, `«${t}» — не команда`);
// Поиск: по началу имени и другого имени, без регистра, «ё» = «е», английская раскладка.
check(ids("").length === C.CMDS.length, "«/» — все команды");
check(ids("у")[0] === "uborka" && ids("УБО").join() === "uborka" && ids("раз").join() === "uborka", "уборка — по имени и по «разобрать»");
check(ids("e,jh").join() === "uborka" && C.cmdExact("e,jhrf")?.id === "uborka", "«/e,jhrf» (английская раскладка) — уборка");
check(ids("кор").join() === "trash" && ids("щщщ").length === 0, "поиск по началу");
check(C.cmdExact("Уборка")?.id === "uborka" && C.cmdExact("разобрать")?.id === "uborka" && C.cmdExact("убор") === null, "точное совпадение");

// cmdTry: известная выполняется, незнакомая не уходит, текст — не команда.
check(s.cmdTry("/уборка ") === "run" && ran.join() === "cmd", "«/уборка » не запустила уборку (ubOpen(\"cmd\"))");
check(s.cmdTry("/УБОРКА") === "run" && ran.length === 2, "регистр");
check(s.cmdTry("/нетакой") === "bad" && ran.length === 2, "незнакомая команда — не «bad»");
check(s.cmdTry("купить хлеб") === "" && s.cmdTry("/уборка завтра") === "", "обычный текст считается командой");
check(s.cmdTry("/корзина") === "run" && sections.join() === "/trash", "/корзина");
check(s.cmdLike("/уб") && !s.cmdLike("уборка"), "cmdLike");
// Уборку сейчас открыть нельзя (ручная левая панель, ⏰, данных нет) — «bad»: строка остаётся, ubOpen не зван, Рина говорит почему.
ran.length = 0;
s.canOpen = false;
check(s.cmdTry("/уборка") === "bad" && ran.length === 0 && said.at(-1)?.includes("панель"), "нельзя открыть уборку — а команда «выполнилась» молча");
s.data = null;
check(s.cmdTry("/уборка") === "bad" && said.at(-1)?.includes("загружается"), "без данных — не та фраза");
s.data = {}; s.canOpen = true;
// Спит — команда будит её (Enter, пойманный списком, до nap.js не доходит).
s.napping = true;
check(s.cmdTry("/уборка") === "run" && s.woke === 1 && !s.napping && ran.join() === "cmd", "команда не разбудила Рину");

// Список над строкой.
const fire = (el, t, ev = {}) => { for (const fn of el.on[t] ?? []) fn(ev); };
const key = (k, more = {}) => {
  const ev = { key: k, target: input, shiftKey: false, isComposing: false, prevented: false, stopped: false, preventDefault() { ev.prevented = true; }, stopPropagation() { ev.stopped = true; }, ...more };
  for (const fn of form.cap.keydown ?? []) fn(ev);
  return ev;
};
const opts = () => box.children.filter((o) => o.attrs.role === "option");
const type = (v) => { input.value = v; fire(input, "input"); };
check(input.attrs["aria-controls"] === "chatCmds" && !("aria-expanded" in input.attrs), "строка не связана со списком (aria-expanded у textarea не поддерживается)");
input.focus();
type("/");
check(!box.cls.has("hidden") && opts().length === C.CMDS.length, "«/» не показал все команды");
check(opts()[0].children[0].textContent === "/уборка" && opts()[0].attrs["aria-selected"] === "true" && input.attrs["aria-activedescendant"] === "cmd-uborka",
  "первая не выбрана или нет aria-activedescendant");
let ev = key("ArrowDown");
check(ev.prevented && ev.stopped && input.attrs["aria-activedescendant"] === `cmd-${C.CMDS[1].id}`, "↓ не выбрал следующую");
key("ArrowUp"); key("ArrowUp");
check(input.attrs["aria-activedescendant"] === `cmd-${C.CMDS.at(-1).id}`, "↑ с первой — на последнюю");
type("/уб");
check(opts().length === 1 && input.attrs["aria-activedescendant"] === "cmd-uborka", "список не сузился");
ev = key("Tab");
check(ev.prevented && input.value === "/уборка" && !box.cls.has("hidden"), "Tab не дописал команду");
check(!key("Tab").prevented, "Tab по дописанной команде держит фокус в строке");
ran.length = 0;
ev = key("Enter");
check(ev.prevented && ev.stopped && ran.join() === "cmd" && input.value === "" && box.cls.has("hidden"), "Enter не выполнил команду или строка не очистилась");
// Нельзя открыть — Enter в списке строку не стирает, «ой».
type("/уб");
ran.length = 0; s.canOpen = false; sounds.length = 0;
ev = key("Enter");
check(ev.prevented && ran.length === 0 && input.value === "/уб" && sounds.join() === "oops", "Enter при «нельзя» стёр строку или промолчал");
s.canOpen = true;
// Выполнили через cmdTry (кнопка «Отправить») — список уходит сразу, не по таймеру после blur.
type("/уб");
check(!box.cls.has("hidden") && s.cmdTry("/уборка") === "run" && box.cls.has("hidden"), "после cmdTry список висит");
type("/уб");
check(key("Enter", { shiftKey: true }).prevented === false, "Shift+Enter перехвачен");
ev = key("Escape");
check(ev.prevented && ev.stopped && box.cls.has("hidden") && input.value === "/уб", "Esc не закрыл список (или стёр строку, или ушёл в chat.js)");
check(!key("ArrowDown").prevented, "закрытый список ловит клавиши");
type("/уборк");
check(!box.cls.has("hidden"), "после Esc правка строки не вернула список");
// Щелчок: mousedown не уводит фокус, click выполняет.
ran.length = 0;
const md = { prevented: false, preventDefault() { md.prevented = true; } };
fire(box, "mousedown", md);
const opt = opts()[0];
fire(box, "click", { target: opt, preventDefault() {}, stopPropagation() {} });
check(md.prevented && ran.join() === "cmd" && input.value === "", "щелчок по команде не выполнил её");
// Незнакомая — «Нет такой команды», Enter уходит в chat.js (там cmdTry → «bad», на сервер не шлёт).
type("/щщ");
check(box.children.length === 1 && box.children[0].textContent === "Нет такой команды" && !("aria-activedescendant" in input.attrs)
  && box.children[0].attrs.role === "option" && box.children[0].attrs["aria-disabled"] === "true", "нет «Нет такой команды» (или это не неактивный пункт списка)");
check(!key("Enter").prevented, "Enter при «Нет такой команды» перехвачен списком");
// Не команда, картинки, запись голоса, свёрнут, нет фокуса — списка нет.
type("купить хлеб");
check(box.cls.has("hidden"), "список над обычным текстом");
s.pictures = [{}]; type("/"); check(box.cls.has("hidden"), "список при картинках"); s.pictures = [];
s.Voice.on = true; type("/"); check(box.cls.has("hidden"), "список при записи голоса"); s.Voice.on = false;
doc.activeElement = null; type("/"); check(box.cls.has("hidden"), "список без фокуса в строке");

// --- CSS: «Разобрать» не подсвечивает «Задачи»; колода одной высоты; название по центру ---
check(!/\.w h4\.fold-h:hover (?:\.fold-icon )?\{/.test(css) && /\.w h4\.fold-h:hover:not\(:has\(\.ub-entry:hover, \.done-count:hover\)\) \{ color: var\(--text\); background:/.test(css),
  "наведение на «Разобрать» подсвечивает «Задачи»");
check(/\.w h4 \.ub-entry \{[^}]*color: var\(--accent\)/.test(css), "у «Разобрать» нет своего цвета (унаследовал бы подсветку заголовка)");
check(/\n\.ub-deck \{ position: relative; flex: 0 1 200px; min-height: 150px; \}/.test(css) && !/\n\.ub-deck \{[^}]*flex: 1[;\s]/.test(css), "колода тянется по высоте виджета");
check(/\.uborka \.ub-deck \{ margin-top: auto; \}/.test(css) && /\.uborka \.ub-view > \.ub-acts2:last-child \{ margin-bottom: auto; \}/.test(css), "лишняя высота не делится над колодой и под кнопками");
check(/\n\.ub-title \{ margin-block: auto;[^}]*-webkit-line-clamp: 4;/.test(css) && /\n\.ub-age \{ flex: none;/.test(css) && !/\n\.ub-age \{[^}]*margin-top: auto/.test(css),
  "название не по центру карточки или длинное не обрезается");
check(/\.ub-card:has\(\.ub-mid\) \.ub-title \{ -webkit-line-clamp: 3; \}/.test(css) && /\.ub-card:has\(\.ub-mid > :nth-child\(2\)\) \.ub-title \{ -webkit-line-clamp: 2; \}/.test(css),
  "со служебной строкой длинное название режется посередине строки");
check(/\.chat \.cmds\.hidden, \.recording > \.cmds \{ display: none; \}/.test(css) && /prefers-reduced-motion: reduce\) \{ \.chat \.cmds \{ animation: none; \} \}/.test(css), "нет стилей списка команд");

console.log(bad ? `${bad} из ${n} проверок не прошли` : `OK: ${n} проверок команд через «/»`);
if (bad) process.exitCode = 1;
