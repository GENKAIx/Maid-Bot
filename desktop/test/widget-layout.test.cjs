// Не та раскладка (layout.js, 30.11.2026): «[jxe gjcvjnhtnm fybvt» → плашка «хочу посмотреть аниме» над строкой чата панели
// и в быстрой записи; щелчок заменяет текст строки. Английское, ссылки, почта, короткое — без плашки: строка сама не меняется.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const dir = path.join(__dirname, "..", "renderer");
const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");

// --- подключение: после marks.js и перед тем, кто зовёт (widget.js, quick.js) ---
for (const [page, user] of [["widget.html", "widget.js"], ["quick.html", "quick.js"]]) {
  const html = read(page);
  const order = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  check(order.includes("layout.js") && order.indexOf("layout.js") < order.indexOf(user), `${page}: layout.js перед ${user}`);
}
check(/id="chatLayout"/.test(read("widget.html")) && /id="layout"/.test(read("quick.html")), "место плашки есть в обоих окнах");
check(/layoutShow\(\$\("#chatLayout"\), chatInput/.test(widgetSrc()), "виджет: syncMarks спрашивает раскладку");
check(/layoutShow\(\$\("#layout"\), t,/.test(read("quick.js")), "быстрая запись: syncMarks спрашивает раскладку");

// --- маленький мир ---
const ctx = { console };
vm.createContext(ctx);
vm.runInContext(read("layout.js"), ctx);
const guess = (t) => vm.runInContext(`layoutGuess(${JSON.stringify(t)})`, ctx);

const yes = {
  "[jxe gjcvjnhtnm fybvt": "хочу посмотреть аниме",
  "ghbdtn": "привет",
  "Ghbdtn rfr ltkf&": "Привет как дела?",
  "vjkjrj": "молоко",
  "xbnfnm rybue": "читать книгу",
  "pfdnhf d 10:30 r dhfxe": "завтра в 10:30 к врачу", // знак между цифрами — как набран
  "rfrfz-nj abuyz": "какая-то фигня",
  "Vfrcbv": "Максим",
};
for (const [t, want] of Object.entries(yes)) check(guess(t) === want, `«${t}» → «${want}», а не «${guess(t)}»`);

const no = ["hello world", "ok", "lol", "youtube", "Steam", "Netflix", "Hearthstone", "github pull request", "Docker compose up",
  "watch anime", "thanks", "iPhone 15", "https://ya.ru/[jxe", "www.gjcvjnhtnm.ru", "fybvt@mail.ru", "хочу посмотреть аниме",
  "купить [kt,", "", "   ", "12:30", "ytn"];
for (const t of no) check(guess(t) === null, `«${t}» — без плашки, а не «${guess(t)}»`);

// --- плашка и щелчок ---
function el(tag) {
  const cls = new Set(["hidden"]);
  const e = {
    tag, children: [], dataset: {}, attrs: {}, listeners: {}, textContent: "", innerHTML: "",
    classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c), toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) },
    replaceChildren: (...k) => { e.children = k; },
    append: (...k) => { e.children.push(...k); },
    setAttribute: (k, v) => { e.attrs[k] = v; },
    addEventListener: (k, f) => { e.listeners[k] = f; },
  };
  return e;
}
const log = [];
ctx.document = {
  createElement: el,
  execCommand: (cmd, _ui, text) => { log.push(cmd); input.value = text; input.listeners.input?.(); return true; },
};
ctx.Event = class { constructor(type) { this.type = type; } };
const input = {
  value: "[jxe gjcvjnhtnm fybvt", listeners: {},
  focus: () => log.push("focus"), select: () => log.push("select"),
  setSelectionRange: (a, b) => log.push(`caret ${a}-${b}`),
  addEventListener(k, f) { this.listeners[k] = f; }, dispatchEvent: () => log.push("event"),
};
input.listeners.input = () => log.push("input");
const box = el("div");
ctx.box = box; ctx.input = input;
let applied = null;
ctx.done = (t) => { applied = t; };

check(vm.runInContext("layoutShow(box, input, done)", ctx) === true && !box.classList.contains("hidden"), "плашка показана");
const btn = box.children[0];
check(btn?.className === "lfix" && btn.type === "button", "в плашке — кнопка");
check(btn.children.some((c) => c.textContent === "хочу посмотреть аниме"), "на кнопке — русский текст");
check(btn.attrs["aria-label"] === "Заменить на: хочу посмотреть аниме", "подпись для чтеца");
vm.runInContext("layoutShow(box, input, done)", ctx);
check(box.children[0] === btn, "тот же текст — плашка не перерисовывается");
let prevented = false;
btn.listeners.mousedown({ preventDefault: () => { prevented = true; } });
check(prevented, "нажатие не уводит фокус из строки");
btn.listeners.click();
check(input.value === "хочу посмотреть аниме", "щелчок заменил текст строки");
check(log.join(",") === "focus,select,insertText,input,caret 21-21", `замена через insertText (Ctrl+Z вернёт), курсор в конце: ${log}`);
check(applied === "хочу посмотреть аниме", "окно узнало о замене");
check(vm.runInContext("layoutShow(box, input, done)", ctx) === false && box.classList.contains("hidden") && !box.children.length, "после замены плашки нет");

// Нет execCommand — значение ставится напрямую, событие input уходит.
log.length = 0;
ctx.document.execCommand = undefined;
input.value = "ghbdtn";
vm.runInContext("layoutShow(box, input, done)", ctx);
box.children[0].listeners.click();
check(input.value === "привет" && log.includes("event"), "без execCommand — тоже заменяет и шлёт input");

// --- вид: одна строка, многоточие, сжимается; прячется при записи голоса и открытой истории ---
const css = read("style.css");
const rule = (sel) => (new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`).exec(css) ?? [])[1] ?? "";
check(/text-overflow: ellipsis/.test(rule(".layout-fix .lfix-t")) && /white-space: nowrap/.test(rule(".layout-fix .lfix-t")), "длинный текст — многоточием");
check(/width: auto/.test(rule(".layout-fix button.lfix")), "кнопка не 38 px, как кнопки строки");
check(/\.recording > \.layout-fix/.test(css) && /#w\.hist-open \.layout-fix/.test(css), "при записи голоса и в истории плашки нет");

console.log(bad ? `${bad} из ${n} не прошли` : `OK: ${n} проверок раскладки`);
process.exit(bad ? 1 : 0);
