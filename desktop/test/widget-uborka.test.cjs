// Уборка списка (решение 87, вариант А ревью docs/review/ревью-свайп-и-новые-функции-виджета-2026-12-08.html): uborka.js в vm
// с подставными maid.api, moveAsk, load, say и маленьким DOM. Проверяет: строку возраста и цвет (и полночь), порядок колоды,
// тела запросов с if_status, «Оставить» = kept, жест (6 px, 35 %, бросок, наклон, «меньше движения»), очередь одного нажатия,
// 409 тихо и ошибку с «ой», «↩» по каждому виду, «Вернуть всё» 5 с, закрытие через 12 с, «отметили в другом месте» (верхняя
// гаснет с подписью, нижняя уходит тихо, hold после «↩»), молчание Рины во время разбора и одну реплику при закрытии, нет связи,
// предложение (12–20 ч, 7 дней, «Позже», «Не надо» 30 дней) и запреты в тексте (style=, опыт, «на сайте»).
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { rinaSrc } = require("./rina-env.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");
const src = read("renderer/uborka.js"), lines = read("renderer/lines.js"), common = read("renderer/common.js");
const html = read("renderer/widget.html"), panel = read("renderer/panel.js"), widget = read("renderer/widget.js"), state = read("renderer/state.js");
const css = read("renderer/style.css");

// --- исходники ---
const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
check(scripts.indexOf("uborka.js") === scripts.indexOf("tour.js") + 1 && scripts.indexOf("uborka.js") < scripts.indexOf("tails.js"), "uborka.js не после tour.js и до tails.js");
check(/<div class="uborka" id="uborka" hidden><\/div>/.test(html), "нет #uborka в widget.html");
check(/^let ubOn = \(\) => false;$/m.test(state) && /^let ubOpen = /m.test(state) && /^let ubOnFold = /m.test(state), "крючки ubOn/ubOpen/ubOnFold не в state.js");
// Код без комментариев: тексты и разметка. Про опыт и «на сайте» в колоде не пишем (решение 87).
const code = src.replace(/\/\*[^]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/ \/\/ .*$/gm, "");
check(!code.includes('style="'), "в uborka.js есть style=\"\" (CSP)");
for (const w of ["✦", "опыт", "на сайте", "+10", "Корзина хранит"]) check(!code.toLowerCase().includes(w.toLowerCase()), `в uborka.js есть «${w}»`);
check(!/\bsay\(/.test(src.slice(src.indexOf("function ubAct("), src.indexOf("// --- итог и закрытие ---"))), "в действиях уборки Рина говорит");
check(!/\breact(Ev)?\(/.test(src), "уборка зовёт react / reactEv");
// Кнопка «Разобрать» в заголовке «Задач»: щелчок ловится раньше сворачивания.
const body = widget.slice(widget.indexOf('$("#body").addEventListener("click"'));
check(body.indexOf('closest("[data-ub]")') > 0 && body.indexOf('closest("[data-ub]")') < body.indexOf('closest("h4[data-fold]")'), "щелчок по «Разобрать» сворачивает «Задачи»");
check(/e\.stopPropagation\(\); return ubOpen\("button"\);/.test(body), "кнопка «Разобрать» не открывает уборку");
check(/staleN >= UB_ENTRY_MIN && ubListBig\(data\) && !ubOn\(\)/.test(panel) && /^const UB_ENTRY_MIN = 5;$/m.test(state)
  && /^const UB_LIST_MIN = 15;$/m.test(state) && /const ubListBig = \(d\) => \(d\?\.tasks \?\? \[\]\)\.length > UB_LIST_MIN;/.test(state) && /\$\{ubEntry\}\$\{endCount\}<\/h4>/.test(panel) && /"data-ub"\]/.test(panel), "кнопка «Разобрать» перед счётчиком в panel.js");
check(/const endCount = counter \|\| \(ubEntry \? taskCount : ""\);/.test(panel) && /<span>Разобрать<\/span> · \$\{staleN\}/.test(panel),
  "при уборке оба числа видны отдельно, счётчик выполненного сохраняет свою кнопку");
check(/#w\.ub-on > :not\(#uborka\)/.test(css) && /prefers-reduced-motion: reduce\) \{\n  \.uborka \*/.test(css), "нет стилей колоды или «меньше движения»");
check(/if \(ubOn\(\)\) return;/.test(read("renderer/rowleave.js")) && /ubOnFold\(on\);/.test(read("renderer/fold.js")) && !/ubOnFold/.test(read("renderer/nap.js")), "уборка закрывается при свёртке, после отбоя остаётся открытой");
check(/if \(!manual && ubOn\(\)\) return false;/.test(read("renderer/leftpanel.js")) && /if \(ubOn\(\)\) return true;/.test(read("renderer/alarmside.js"))
  && /function hsOpen\(id\) \{\n  if \(ubOn\(\)\) return;/.test(read("renderer/habitside.js")) && /function askTail\(t\) \{\n  if \(ubOn\(\)\) return;/.test(read("renderer/tails.js")), "панели и хвосты не ждут уборку");

// --- vm ---
const T = "2026-12-08";
let clock = Date.parse("2026-12-08T11:20:00Z");
class FakeDate extends Date { static now() { return clock; } }
let timers = [], timerSeq = 0;
const advance = (ms) => {
  const to = clock + ms;
  for (;;) {
    const due = timers.filter((t) => t.at <= to).sort((a, b) => a.at - b.at)[0];
    if (!due) break;
    timers = timers.filter((t) => t !== due);
    clock = Math.max(clock, due.at);
    due.fn();
  }
  clock = to;
};
const flush = () => new Promise((r) => setImmediate(r));
const settle = async (ms = 300) => { await flush(); advance(ms); for (let i = 0; i < 4; i++) await flush(); };

const mk = (name) => {
  const e = {
    name, innerHTML: "", textContent: "", hidden: false, style: {}, dataset: {}, cls: new Set(), on: {}, offsetWidth: 296, parentNode: null,
    classList: { add: (...c) => c.forEach((x) => e.cls.add(x)), remove: (...c) => c.forEach((x) => e.cls.delete(x)), toggle: (c, on) => ((on ?? !e.cls.has(c)) ? e.cls.add(c) : e.cls.delete(c)), contains: (c) => e.cls.has(c) },
    querySelector: () => null, querySelectorAll: () => [], contains: () => false, focus() { focused = e; }, blur() {},
    addEventListener(t, fn) { (e.on[t] ??= []).push(fn); }, remove() {}, setPointerCapture() {},
  };
  return e;
};
let focused = null;
const view = mk("view"), live = mk("live"), box = mk("box"), bar = mk("bar"), timer = mk("timer"), head = mk("head"), card = mk("card"), face = mk("face"), w = mk("w"), fin = mk("fin");
const bubble = mk("bubble");
let bubbleHidden = true;
bubble.classList.contains = (c) => (c === "hidden" ? bubbleHidden : false);
box.querySelector = (q) => (q === ".ub-view" ? view : q === ".ub-live" ? live : null);
box.contains = (el) => el === card || el === fin;
view.querySelector = (q) => (q === ".ub-bar i" && view.innerHTML.includes("ub-bar") ? bar : q === ".ub-timer" && view.innerHTML.includes("ub-timer") ? timer
  : q === ".ub-head" ? head : q === ".ub-sum .ub-b.main" && view.innerHTML.includes("ub-sum") ? fin : null);
const doc = { on: {}, activeElement: null, addEventListener(t, fn) { doc.on[t] = fn; } };
const said = [], calls = [], plays = [], cnt = { react: 0, load: 0, render: 0, hide: 0, xpGain: 0, xpTake: 0, focusIn: [], sections: [] };
let asked = null, intervals = [], reply = () => ({}), rm = false;
const store = {};
const s = {
  widgetPranks: { active: false },
  console, Math, JSON, Map, Set, Number, String, Promise, Object, Array, Boolean, RegExp, Error, Date: FakeDate,
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } },
  document: doc,
  $: (q) => (q === "#uborka" ? box : q === "#w" ? w : q === "#bubble" ? bubble : q === "#face" ? face : q === "#uborka .ub-live" ? live
    : q === "#uborka .ub-card.top" ? (view.innerHTML.includes('class="ub-card top') ? card : null) : null),
  // id — свой у каждого таймера (не место в массиве: массив сжимается, и clearTimeout снимал бы чужой).
  setTimeout: (fn, ms = 0) => { const id = ++timerSeq; timers.push({ fn, at: clock + ms, id }); return id; }, clearTimeout: (id) => { timers = timers.filter((t) => t.id !== id); },
  setInterval: (fn, ms) => { intervals.push([fn, ms]); return intervals.length; },
  matchMedia: () => ({ matches: rm }),
  cfg: { fx: "normal" }, data: null, online: true, napping: false, touring: false, collapsed: false, lp: null, rinaHush: false, lastJson: "a", daySyncSeen: "1",
  lpKeep: false, autoOpened: false, grabbed: false, UB_ENTRY_MIN: 5, UB_LIST_MIN: 15, ubListBig: (d) => (d?.tasks ?? []).length > 15, ubOn: null, ubOpen: null, ubOnFold: null,
  lpHabitOpenId: () => null, ibAlarmOn: () => false, groupItems: () => [], lpClose() { s.lp = null; },
  foldAnimated: (on) => { s.collapsed = on; }, draggable() {}, render: () => { cnt.render++; }, load: async () => { cnt.load++; },
  say: (t, o) => { said.push([t, o ?? {}]); if (t) bubbleHidden = false; }, react() { cnt.react++; }, hideBubble: () => { cnt.hide++; bubbleHidden = true; },
  moveAsk: (o) => { asked = o; bubbleHidden = false; return {}; }, moveWord: (d) => d,
  play: (x) => plays.push(x), popTone() {}, xpGain() { cnt.xpGain++; }, xpSent() {}, xpTake() { cnt.xpTake++; },
  errText: (e) => String(e?.message ?? e),
  maid: { track() {}, changed() {}, focusInput: (on) => cnt.focusIn.push(on), openSection: (p) => cnt.sections.push(p),
    api: async (m, url, body) => { calls.push([m, url, body]); return reply(m, url, body); } },
};
vm.createContext(s);
vm.runInContext(`${rinaSrc}\n${lines}\n${common.match(/\nconst esc = .*/)[0]}\n${common.match(/\nconst plural = .*/)[0]}\n${src}\n
globalThis.U = { get ub() { return ub; }, ubAge, ubBody, ubUndoBody, ubFling, ubTilt, ubOfferOk, ubOfferTick, ubLine, ubAct, ubMove, ubUndo, ubFinish, ubClose, ubTick,
  ubKey, ubClick, ubDown, ubPointerUp, ubStore, ubTomorrowNoon, UB_UNDO_ALL_MS, UB_AUTO_MS, UB_HOLD_MS };`, s);
const U = s.U;
const RINA = { phrases: vm.runInContext("RINA.phrases", s) };
const tick = intervals.find((x) => x[1] === 1000)?.[0];
check(typeof tick === "function" && intervals.some((x) => x[1] === 60_000), "нет сверки раз в секунду или предложения раз в минуту");
check(view !== null && box.on.click && box.on.keydown && box.on.pointerdown && doc.on.pointermove && doc.on.pointerup, "колода не ловит щелчки, клавиши и жест");

// Карточки сервера (GET /api/tasks/stale): уже в порядке колоды.
const card0 = (id, title, added, due = null) => ({ id, title, due_date: due, added_day: added, why: due ? "over" : "old", hang: "add", hang_days: 0, level: "" });
const DECK = [
  card0(1, "Закрыть репозиторий", "2026-10-02"), // 67 дней — красная
  card0(2, "Страховка машины", "2026-10-28", "2026-11-01"), // просрочена на 37 — красная
  card0(3, "Продать монитор", "2026-10-17"), // 52 — жёлтая
  card0(4, "Подарки", "2026-11-23"), // 15 — обычная
];
const LIM = { over: [14, 30], add: [30, 60] };
const tasks = () => DECK.map((c) => ({ id: c.id, title: c.title, due_date: c.due_date, kept_at: null }));
function fresh({ deck = DECK } = {}) {
  if (U.ub) U.ubClose("quiet");
  timers = [];
  calls.length = 0; said.length = 0; plays.length = 0; cnt.react = 0; cnt.hide = 0; cnt.xpGain = 0; cnt.xpTake = 0;
  s.data = { day: T, tasks: tasks(), stale_n: 11 };
  s.online = true; s.collapsed = false; s.lp = null; bubbleHidden = true; asked = null; rm = false;
  store["maid.uborka"] = JSON.stringify({ tipSeen: true });
  reply = (m, url) => (m === "GET" ? { today: T, total: deck.length, lim: LIM, tasks: deck.map((c) => ({ ...c })) } : { ok: true });
}
const posts = () => calls.filter((c) => c[0] === "POST");
const open = async () => { s.ubOpen("button"); await settle(0); };
const key = (k, o = {}) => U.ubKey({ key: k, code: o.code ?? "", ctrlKey: !!o.ctrl, metaKey: false, preventDefault() {}, stopPropagation() {} });
const btn = (a) => U.ubClick({ target: { closest: (q) => (q === "[data-ub-a]" ? { dataset: { ubA: a }, disabled: false } : null) }, stopPropagation() {} });

async function sim() {
  // 1. Строка возраста и цвет; полночь меняет строку, а не порядок.
  const age = (c, day = T) => U.ubAge(c, day, LIM);
  check(age(DECK[0]).text === "Добавлена 67 дней назад" && age(DECK[0]).level === "old", `возраст 1: ${age(DECK[0]).text}`);
  check(age(DECK[1]).text === "Просрочена на 37 дней" && age(DECK[1]).level === "old", `возраст 2: ${age(DECK[1]).text}`);
  check(age(DECK[2]).level === "mid" && age(DECK[3]).level === "" && age(DECK[3]).text === "Добавлена 15 дней назад", "жёлтая и обычная");
  check(age(card0(9, "x", T)).text === "Добавлена сегодня" && age(card0(9, "x", "2026-12-07")).text === "Добавлена вчера"
    && age(card0(9, "x", "2026-12-06")).text === "Добавлена 2 дня назад" && age(card0(9, "x", "2026-11-17", "2026-12-07")).text === "Просрочена на 1 день", "склонение возраста");
  check(age(DECK[3], "2026-12-09").text === "Добавлена 16 дней назад", "после полуночи строка не пересчиталась");
  check(age(card0(9, "x", "2026-11-08")).level === "mid" && age(card0(9, "x", "2026-11-09")).level === "" && age(card0(9, "x", "2026-10-09")).level === "old"
    && age(card0(9, "x", "2026-10-10")).level === "mid", "пороги «Добавлена»: 29 / 30 / 59 / 60");
  check(age(card0(9, "x", "2026-01-01", "2026-11-24")).level === "mid" && age(card0(9, "x", "2026-01-01", "2026-11-25")).level === ""
    && age(card0(9, "x", "2026-01-01", "2026-11-08")).level === "old" && age(card0(9, "x", "2026-01-01", "2026-11-09")).level === "mid", "пороги «Просрочена»: 13 / 14 / 29 / 30");

  // 2. Открытие: колода вместо списка, Рина молчит, фокус на карточке.
  fresh();
  await open();
  check(U.ub && w.cls.has("ub-on") && s.rinaHush === true && calls[0][1] === "/api/tasks/stale?limit=10", "уборка не открылась");
  check(U.ub.q.map((c) => c.id).join() === "1,2,3,4" && /1 из 4/.test(view.innerHTML) && /lv-old/.test(view.innerHTML) && /Добавлена 67 дней назад/.test(view.innerHTML), "колода, счёт или цвет");
  check(/aria-roledescription="карточка"/.test(view.innerHTML) && /aria-label="Закрыть репозиторий, добавлена 67 дней назад, 1 из 4"/.test(view.innerHTML), "подпись карточки для чтения с экрана");
  check(!/style=/.test(view.innerHTML) && focused === card && cnt.focusIn.at(-1) === true, "style= в разметке или фокус не на карточке");
  check(bar.style.width === "0%", "полоса прогресса");
  // Полночь посреди захода: строка новая, порядок тот же.
  s.data = { ...s.data, day: "2026-12-09" };
  tick();
  check(/Добавлена 68 дней назад/.test(view.innerHTML) && U.ub.q.map((c) => c.id).join() === "1,2,3,4", "полночь поменяла порядок или не обновила строку");
  s.data = { ...s.data, day: T };
  tick();

  // 3. Действия: тела запросов; «Оставить» = kept; опыт за «Сделано» молча.
  U.ubAct("trash");
  await settle();
  check(JSON.stringify(posts()[0]) === JSON.stringify(["POST", "/api/tasks/1", { status: "deleted", if_status: "open" }]), `корзина: ${JSON.stringify(posts()[0])}`);
  check(U.ub.hist.length === 1 && U.ub.q[0].id === 2 && /2 из 4/.test(view.innerHTML) && bar.style.width === "25%", "после корзины колода не сдвинулась");
  check(/в корзине\. Отменить — Ctrl\+Z\./.test(await (async () => { advance(100); return live.textContent; })()), `aria-live: ${live.textContent}`);
  key("ArrowRight");
  await settle();
  check(JSON.stringify(posts()[1][2]) === JSON.stringify({ kept: true, if_status: "open" }), "«Оставить» не kept");
  btn("done");
  await settle();
  check(JSON.stringify(posts()[2][2]) === JSON.stringify({ status: "done", if_status: "open" }) && cnt.xpGain === 1, "«Сделано» или опыт");
  key("ArrowDown");
  check(asked && asked.from === "" && asked.day === T && U.ub.mv === 4 && /disabled/.test(view.innerHTML), "перенос: форма дня не открылась или кнопки живые");
  key("ArrowLeft"); // пока форма открыта — стрелки не работают
  check(posts().length === 3, "стрелка при открытой форме переноса");
  asked.go("2026-12-12");
  await settle();
  check(JSON.stringify(posts()[3][2]) === JSON.stringify({ due_date: "2026-12-12", kept: true, if_status: "open" }), "перенос: тело (с kept — далёкий срок не возвращает в уборку)");
  // Колода кончилась — итог: строки по видам, «Корзина», без опыта; Рина молчит до закрытия.
  check(U.ub.end && /Разобрано 4/.test(view.innerHTML) && /data-ub-a="bin">Корзина</.test(view.innerHTML) && !/✦|опыт|на сайте/i.test(view.innerHTML), "итог");
  check(/В корзину<\/span><b>1/.test(view.innerHTML) && /Оставлено<\/span><b>1/.test(view.innerHTML) && /Перенесено<\/span><b>1/.test(view.innerHTML) && /Сделано<\/span><b>1/.test(view.innerHTML), "строки итога");
  check(said.length === 0, "во время разбора Рина говорила");
  btn("bin");
  check(cnt.sections.at(-1) === "/trash", "«Корзина» не открывает корзину");
  check(/↩ Вернуть всё/.test(view.innerHTML), "нет «Вернуть всё»");
  await settle(0);
  check(/Ещё 11/.test(view.innerHTML), "нет «Ещё N» по свежему stale_n");
  advance(U.UB_UNDO_ALL_MS + 1);
  check(!/↩ Вернуть всё/.test(view.innerHTML) && U.ub, "«Вернуть всё» висит дольше 5 с");
  const before = said.length;
  advance(U.UB_AUTO_MS);
  check(!U.ub && !w.cls.has("ub-on") && s.rinaHush === false && cnt.focusIn.at(-1) === false, "итог не закрылся сам через 12 с");
  check(said.length === before + 1 && RINA.phrases.uborkaDone.some((p) => p.t === said.at(-1)[0]), `одна реплика при закрытии: ${said.at(-1)?.[0]}`);
  check(said.at(-1)[1].mood === "proud", `поза: ${said.at(-1)[1].mood}`);

  // 4. Очередь одного нажатия: пока карточка улетает, одно следующее ждёт, остальные не берутся.
  fresh();
  await open();
  U.ubAct("trash"); U.ubAct("keep"); U.ubAct("done");
  await settle();
  await settle();
  check(posts().length === 2 && posts()[1][2].kept === true, `очередь: ${posts().length}`);

  // 5. 409 — карточка тихо уходит, без «ой», в итог не идёт; ошибка связи — красная строка и «ой», в итог не идёт.
  fresh();
  await open();
  reply = (m) => { if (m === "POST") throw Object.assign(new Error("задачу уже изменили в другом месте"), { status: 409 }); return {}; };
  U.ubAct("keep");
  await settle();
  check(U.ub.total === 3 && U.ub.hist.length === 0 && U.ub.q[0].id === 2 && !plays.includes("oops") && !/ub-err/.test(view.innerHTML), "409 — не тихо");
  reply = (m) => { if (m === "POST") throw new Error("нет связи с сервером"); return {}; };
  U.ubAct("trash");
  await settle();
  check(plays.includes("oops") && /Не получилось\. Карточка вернулась\./.test(view.innerHTML) && U.ub.q[0].id === 2 && U.ub.hist.length === 0, "ошибка — без «ой» или карточка не вернулась");
  key("Escape"); // ничего не разобрано — закрывается молча
  check(!U.ub && said.length === 0 && s.rinaHush === false, "закрыли, ничего не сделав, — Рина заговорила");

  // 6. «↩» по каждому виду: прямой POST с if_status; карточка влетает обратно.
  fresh();
  await open();
  const undoOf = async (a) => {
    if (a === "move") { key("ArrowDown"); asked.go("2026-12-12"); s.data.tasks = s.data.tasks.map((t) => (t.id === U.ub.q[0].id ? { ...t, due_date: "2026-12-12" } : t)); }
    else U.ubAct(a);
    await settle();
    key("z", { ctrl: true, code: "KeyZ" });
    await settle(0);
    return posts().at(-1)[2];
  };
  check(JSON.stringify(await undoOf("trash")) === JSON.stringify({ status: "open", if_status: "deleted" }) && /back-trash/.test(view.innerHTML) && U.ub.q[0].id === 1, "↩ корзины");
  check(JSON.stringify(await undoOf("done")) === JSON.stringify({ status: "open", if_status: "done" }) && cnt.xpTake === 1, "↩ «Сделано»");
  check(JSON.stringify(await undoOf("keep")) === JSON.stringify({ kept: false, if_status: "open" }), "↩ «Оставить»");
  check(JSON.stringify(await undoOf("move")) === JSON.stringify({ due_date: null, kept: false, if_status: "open" }), "↩ переноса");
  // Вернули уже в другом месте — тихая строка, запись снимается.
  U.ubAct("trash");
  await settle();
  reply = (m) => { if (m === "POST") throw Object.assign(new Error("задачу уже изменили в другом месте"), { status: 409 }); return {}; };
  key("Backspace");
  await settle(0);
  check(/Эту задачу уже изменили в другом месте/.test(view.innerHTML) && U.ub.hist.length === 0 && !plays.includes("oops"), "отмена, а задачу уже вернули");
  // Удалили навсегда (404 «нет задачи»): отмена — тихая строка, запись снимается, не «ой».
  reply = () => ({});
  U.ubAct("trash");
  await settle();
  reply = (m) => { if (m === "POST") throw Object.assign(new Error("нет задачи"), { status: 404 }); return {}; };
  key("Backspace");
  await settle(0);
  check(/Этой задачи уже нет/.test(view.innerHTML) && U.ub.hist.length === 0 && !plays.includes("oops"), "404 при отмене — ошибка связи");
  U.ubAct("keep");
  await settle();
  check(!plays.includes("oops") && !/ub-err/.test(view.innerHTML) && U.ub.hist.length === 0, "404 при действии — ошибка связи");

  // 7. Отметили в другом месте: верхняя гаснет с подписью, нижняя уходит тихо, «из N» меньше; «↩» (hold) не гасит.
  fresh();
  await open();
  s.data.tasks = s.data.tasks.filter((t) => t.id !== 3);
  s.lastJson = "b";
  tick();
  check(U.ub.total === 3 && U.ub.q.map((c) => c.id).join() === "1,2,4" && !/ub-gone/.test(view.innerHTML), "нижняя не ушла тихо");
  s.data.tasks = s.data.tasks.filter((t) => t.id !== 1);
  s.lastJson = "c";
  tick();
  check(/Эту уже изменили в другом месте/.test(view.innerHTML) && U.ub.gone === 1, "верхняя не погасла с подписью");
  U.ubAct("trash");
  check(posts().length === 0, "по погасшей карточке ушёл запрос");
  advance(1500);
  check(U.ub.q[0].id === 2 && U.ub.total === 2 && U.ub.hist.length === 0 && /1 из 2/.test(view.innerHTML), "погасшая не ушла или ушла в итог");
  // Оставили на телефоне — тоже «изменили».
  s.data.tasks = s.data.tasks.map((t) => (t.id === 4 ? { ...t, kept_at: new Date(clock).toISOString() } : t));
  s.lastJson = "d";
  tick();
  check(U.ub.q.map((c) => c.id).join() === "2", "«Оставили» в другом месте — карточка осталась");
  // «↩» вернула карточку, данные ещё старые (задачи нет в data.tasks) — hold её не гасит.
  U.ubAct("trash");
  await settle();
  s.data.tasks = s.data.tasks.filter((t) => t.id !== 2);
  // колода кончилась — итог; начнём заново для hold
  fresh();
  await open();
  U.ubAct("trash");
  await settle();
  s.data.tasks = s.data.tasks.filter((t) => t.id !== 1);
  key("z", { ctrl: true, code: "KeyZ" });
  await settle(0);
  s.lastJson = "e";
  tick();
  check(U.ub.q[0].id === 1 && !U.ub.gone, "карточку после «↩» погасила сверка");
  advance(U.UB_HOLD_MS + 10);
  s.lastJson = "f";
  tick();
  check(U.ub.gone === 1, "после hold сверка не работает");

  // 8. Нет связи — кнопки выключены, запросов нет, строка «Нет связи».
  fresh();
  await open();
  s.online = false;
  tick();
  U.ubAct("trash");
  key("ArrowRight");
  await settle();
  check(posts().length === 0 && /Нет связи — уборка подождёт\./.test(view.innerHTML) && /data-ub-a="trash" title="В корзину \(←\)" disabled/.test(view.innerHTML), "без связи уборка шлёт запросы");
  s.online = true;
  tick();

  // 9. Реплика при закрытии: только «Оставить» — uborkaKept; ✕ посреди колоды — итог «из», потом одна реплика; свернули — молча.
  fresh();
  await open();
  U.ubAct("keep");
  await settle();
  key("Escape");
  check(U.ub?.end?.early && /Разобрано 1 из 4/.test(view.innerHTML) && /Неразобранные \(3\) придут в следующий раз/.test(view.innerHTML) && !/Ещё/.test(view.innerHTML), "ранний итог");
  btn("fin");
  check(said.length === 1 && RINA.phrases.uborkaKept.some((p) => p.t === said[0][0]), `только «Оставить» — не uborkaKept: ${said[0]?.[0]}`);
  fresh();
  await open();
  U.ubAct("trash");
  await settle();
  s.ubOnFold(true);
  check(!U.ub && said.length === 0 && s.rinaHush === false, "свернули — Рина заговорила или уборка осталась");
  // Корзина больше половины — clean; ранний выход без корзины — bow.
  fresh();
  await open();
  U.ubAct("trash"); await settle(); U.ubAct("trash"); await settle(); U.ubAct("keep"); await settle();
  key("Escape"); key("Escape");
  check(said.at(-1)?.[1].mood === "clean", `поза при корзине: ${said.at(-1)?.[1].mood}`);
  fresh();
  await open();
  key("ArrowDown"); asked.go("2026-12-20"); await settle();
  key("Escape"); key("Escape");
  check(said.at(-1)?.[1].mood === "bow", `поза раннего выхода: ${said.at(-1)?.[1].mood}`);
  // «Вернуть всё» — весь заход назад в обратном порядке, реплики нет.
  fresh();
  await open();
  U.ubAct("trash"); await settle(); U.ubAct("done"); await settle();
  key("Escape");
  calls.length = 0;
  btn("undoall");
  await settle(0);
  check(!U.ub && said.length === 0 && JSON.stringify(posts().map((c) => c[2])) === JSON.stringify([{ status: "open", if_status: "done" }, { status: "open", if_status: "deleted" }]), "«Вернуть всё»");
  // Развернули ради уборки — закрытие сворачивает обратно.
  fresh();
  s.collapsed = true;
  await open();
  check(U.ub && U.ub.foldBack && s.collapsed === false, "свёрнутый виджет не развернулся");
  U.ubAct("keep"); await settle();
  key("Escape"); btn("fin");
  check(s.collapsed === true && !U.ub, "не свернулся обратно");
  advance(1200);
  check(said.length === 1, "реплика после свёртки");
  // Пусто — uborkaEmpty, режим не открывается.
  fresh({ deck: [] });
  await open();
  check(!U.ub && said.length === 1 && RINA.phrases.uborkaEmpty.some((p) => p.t === said[0][0]) && s.rinaHush === false, "пусто — не uborkaEmpty");

  // 10. Жест: порог 6 px, 35 % ширины, бросок, наклон ≤ 12°, «меньше движения» — без наклона.
  const d = (dx, pts = []) => ({ dx, w: 296, pts });
  check(U.ubFling(d(-103)) === 0 && U.ubFling(d(-104)) === -1 && U.ubFling(d(104)) === 1, "35 % ширины");
  check(U.ubFling(d(-30, [[0, 0], [20, -30]])) === -1 && U.ubFling(d(-20, [[0, 0], [10, -20]])) === 0 && U.ubFling(d(30, [[0, 60], [20, 30]])) === 0, "бросок");
  check(U.ubTilt(400, false) === 12 && U.ubTilt(-400, false) === -12 && U.ubTilt(100, false) === 5 && U.ubTilt(400, true) === 0, "наклон");
  fresh();
  await open();
  const target = (el) => ({ closest: (q) => (q === "[data-drag]" ? el : null) });
  U.ubDown({ button: 0, target: target(card), clientX: 100, clientY: 50, pointerId: 1 });
  doc.on.pointermove({ clientX: 95, clientY: 50, timeStamp: 1, preventDefault() {} });
  check(!card.cls.has("dragging"), "жест начался раньше 6 px");
  doc.on.pointermove({ clientX: 40, clientY: 52, timeStamp: 40, preventDefault() {} });
  check(card.cls.has("dragging") && /rotate\(-3deg\)/.test(card.style.transform), `жест не тянет карточку: ${card.style.transform}`);
  doc.on.pointermove({ clientX: -20, clientY: 52, timeStamp: 400, preventDefault() {} });
  doc.on.pointerup();
  await settle();
  check(posts().length === 1 && posts()[0][2].status === "deleted", "жест влево не отправил в корзину");
  card.cls.clear();
  rm = true;
  U.ubDown({ button: 0, target: target(card), clientX: 100, clientY: 50, pointerId: 1 });
  doc.on.pointermove({ clientX: 150, clientY: 50, timeStamp: 1, preventDefault() {} });
  check(/rotate\(0deg\)/.test(card.style.transform), "«меньше движения» — карточка наклоняется");
  doc.on.pointerup();
  check(posts().length === 1 && card.style.transform === "", "короткий жест не вернул карточку");

  // 12. Выход, пока запрос в пути: ждёт ответа — итог считает действие, первое действие не закрывает молча.
  fresh();
  await open();
  U.ubAct("trash");
  key("Escape");
  check(U.ub && !U.ub.end, "Esc при запросе в пути закрыл или показал итог раньше ответа");
  U.ubAct("keep");
  await settle();
  check(U.ub?.end?.early && U.ub.end.d === 1 && U.ub.end.c.trash === 1 && posts().length === 1, `итог без действия в пути: ${JSON.stringify(U.ub?.end)}`);
  // Ошибка связи при отложенном выходе: колода не закрывается, ошибка видна; отложенное нажатие сброшено (не на ту карточку).
  fresh();
  await open();
  reply = (m) => { if (m === "POST") throw new Error("нет связи с сервером"); return {}; };
  U.ubAct("trash"); U.ubAct("keep");
  await settle(); await settle();
  check(posts().length === 1 && /Не получилось/.test(view.innerHTML) && U.ub.hist.length === 0, `после ошибки сработало отложенное: ${posts().length}`);
  U.ubAct("trash");
  key("Escape");
  await settle(); await settle();
  check(U.ub && !U.ub.end && /Не получилось/.test(view.innerHTML), "ошибка при отложенном выходе — колода закрылась молча");
  // Свернули, пока запрос в пути, и он упал — «ой» и облачко ошибки.
  U.ubAct("trash");
  s.ubOnFold(true);
  plays.length = 0; said.length = 0;
  await settle(); await settle();
  check(plays.includes("oops") && said.some((x) => x[1].kind === "error"), "ошибка после закрытия проглочена");
  // «Готово» во время «Вернуть всё» — без реплики «молодец» (закрывает сама «Вернуть всё»).
  fresh();
  await open();
  U.ubAct("trash"); await settle();
  key("Escape");
  let rel = null;
  reply = (m) => (m === "POST" ? new Promise((res) => { rel = res; }) : {});
  btn("undoall");
  btn("fin");
  check(U.ub, "«Готово» закрыло при «Вернуть всё» в пути");
  rel({ ok: true });
  await settle(0);
  check(!U.ub && said.length === 0, "после «Вернуть всё» Рина заговорила");

  // 13. Перерисовка, пока карточка летит: не возвращает её; после ответа рисуется.
  fresh();
  await open();
  U.ubAct("trash");
  const was = view.innerHTML;
  s.data.tasks = s.data.tasks.filter((t) => t.id !== 3);
  s.lastJson = "x1";
  tick();
  check(view.innerHTML === was && U.ub.dirty && U.ub.q.length === 3, "сверка перерисовала колоду во время полёта");
  await settle();
  check(!U.ub.dirty && U.ub.q.map((c) => c.id).join() === "2,4", "после полёта колода не перерисована");
  // Во время «↩» верхняя (другая) карточка сверяется; правка, пропущенная из-за hold, догоняется потом.
  fresh();
  await open();
  U.ubAct("trash"); await settle();
  let rel2 = null;
  reply = (m) => (m === "POST" ? new Promise((res) => { rel2 = res; }) : {});
  key("Backspace");
  s.data.tasks = s.data.tasks.map((t) => (t.id === 2 ? { ...t, due_date: "2027-01-05" } : t));
  s.lastJson = "x2";
  tick();
  check(U.ub.gone === 2, "во время «↩» сверка пропустила верхнюю карточку");
  rel2({ ok: true });
  await settle(0);
  advance(1600);
  fresh();
  await open();
  U.ubAct("trash"); await settle();
  key("Backspace"); await settle(0);
  s.data.tasks = s.data.tasks.map((t) => (t.id === 1 ? { ...t, due_date: "2027-01-05" } : t));
  s.lastJson = "x3";
  tick();
  check(U.ub.q[0].id === 1 && !U.ub.gone && U.ub.resync, "hold не отложил сверку");
  advance(U.UB_HOLD_MS + 10);
  tick();
  check(U.ub.gone === 1, "правка во время hold потерялась");
  // Фокус ушёл из колоды — окно снова пропускает щелчки.
  box.on.focusout[0]({ relatedTarget: null });
  check(cnt.focusIn.at(-1) === false, "focusout не снял focusInput");

  // 14. Итог без корзины — не «отпустили ненужное».
  fresh();
  await open();
  btn("done"); await settle();
  key("Escape"); key("Escape");
  check(RINA.phrases.uborkaMoved.some((p) => p.t === said.at(-1)?.[0]), `без корзины — не uborkaMoved: ${said.at(-1)?.[0]}`);

  // 10а. Обучение — только в самый первый заход (на этом ПК): tipSeen пишется при показе подсказки.
  const tipOn = () => /class="ub-tip"/.test(view.innerHTML) && /Понятно/.test(view.innerHTML);
  fresh();
  store["maid.uborka"] = "{}";
  await open();
  check(tipOn() && U.ubStore().tipSeen === true, "первый заход: нет подсказки или не запомнилось, что её показали");
  U.ubClose("quiet");
  await open();
  check(U.ub && !tipOn(), "закрыли, ничего не нажав, — подсказка вернулась на втором заходе");
  fresh();
  store["maid.uborka"] = "{}";
  await open();
  btn("tip");
  check(!tipOn() && U.ub.tip === false, "«Понятно» не убрал подсказку");
  s.online = false;
  tick();
  s.online = true;
  tick();
  check(!tipOn(), "перерисовка вернула подсказку после «Понятно»");
  fresh();
  store["maid.uborka"] = "{}";
  await open();
  U.ubAct("trash");
  await settle();
  check(!tipOn() && U.ub.hist.length === 1, "первое действие не убрало подсказку");
  U.ubClose("more");
  await open();
  check(U.ub && !tipOn(), "«Ещё N» — подсказка снова");
  fresh();
  await open();
  check(!tipOn(), "уже видели — подсказка всё равно");
  // Нет связи в первый заход: подсказки нет (ей не на чем учить), и «видели» не пишется — покажется, когда связь вернётся.
  fresh();
  store["maid.uborka"] = "{}";
  s.online = false;
  await open();
  check(!tipOn() && !U.ubStore().tipSeen, "без связи подсказка запомнилась как показанная");
  s.online = true;
  tick();
  check(tipOn() && U.ubStore().tipSeen === true, "связь вернулась — подсказки нет");

  // 10б. Вход — раздача колоды (#uborka.ub-in на первой отрисовке, кивок на 400 мс, снятие на 700 мс); выход — список снизу (#w.ub-back).
  check(/#uborka\.ub-in \.ub-card \{ animation: ubDeal/.test(css) && /@keyframes ubDeal \{ from \{ transform: translateY\(-64px\)/.test(css)
    && /@keyframes ubBump1 /.test(css) && /\.ub-tip \{[^}]*rgba\(29, 24, 48, \.97\)/.test(css)
    && /#w\.ub-back > \* \{ animation: none !important/.test(css.replace(/\.uborka \*, \.maid \.face\.ub-nod, /, "")), "нет стилей раздачи, возврата списка или их «меньше движения»");
  check(!/ub-in[^{]*\{[^}]*(height|width|top|left|margin)\s*:/.test(css), "раздача двигает не только transform и opacity");
  fresh();
  face.cls.clear();
  await open();
  check(box.cls.has("ub-in") && U.ub.enter === false, "раздача не началась");
  advance(399);
  check(!face.cls.has("ub-nod"), "Рина кивнула раньше, чем легла верхняя карточка");
  advance(1);
  check(face.cls.has("ub-nod") && said.length === 0, "Рина не кивнула на раздаче или заговорила");
  advance(300);
  check(!box.cls.has("ub-in"), "раздача не кончилась через 700 мс");
  // Любое нажатие ставит колоду на место сразу (жест, клавиша, кнопка).
  fresh();
  await open();
  key("Shift");
  check(!box.cls.has("ub-in"), "клавиша не остановила раздачу");
  fresh();
  await open();
  U.ubDown({ button: 0, target: { closest: () => null }, clientX: 0, clientY: 0, pointerId: 1 });
  check(!box.cls.has("ub-in"), "нажатие мышью не остановило раздачу");
  fresh();
  await open();
  btn("keep");
  check(!box.cls.has("ub-in"), "кнопка не остановила раздачу");
  await settle();
  // Действие в первые 400 мс уже кивнуло — кивок раздачи на 400 мс не повторяет его.
  check(U.ub.hist.length === 1, "действие во время раздачи не записалось");
  face.cls.clear();
  advance(110); // 300 + 110: таймер раздачи (400) уже сработал, а снятие первого кивка (≈630) ещё нет
  check(!face.cls.has("ub-nod"), "Рина кивнула дважды: на действие и ещё раз по таймеру раздачи");
  // Перерисовка (сверка, связь) не начинает раздачу заново.
  fresh();
  await open();
  s.online = false;
  tick();
  check(!box.cls.has("ub-in"), "перерисовка проиграла раздачу снова");
  s.online = true;
  // Меньше движения (системное и «Эффекты: тихо») — сразу конечный вид; свёрнутый виджет — движение даёт развёртка.
  fresh();
  face.cls.clear();
  rm = true;
  await open();
  check(!box.cls.has("ub-in") && box.cls.has("rm"), "«меньше движения» — раздача");
  advance(800);
  check(!face.cls.has("ub-nod"), "«меньше движения» — кивок на входе");
  fresh();
  s.cfg.fx = "quiet";
  await open();
  check(!box.cls.has("ub-in"), "«Эффекты: тихо» — раздача");
  U.ubClose("x");
  check(!w.cls.has("ub-back"), "«Эффекты: тихо» — список возвращается с движением");
  s.cfg.fx = "normal";
  fresh();
  s.collapsed = true;
  await open();
  check(U.ub && !box.cls.has("ub-in"), "развернули ради уборки — и раздача поверх развёртки");
  U.ubClose("x");
  check(!w.cls.has("ub-back") && s.collapsed === true, "свернулось обратно — и список возвращается с движением");
  // Закрыли посреди раздачи: класса нет, кивка нет; список возвращается снизу и через 320 мс стоит.
  fresh();
  face.cls.clear();
  await open();
  U.ubClose("x");
  check(!box.cls.has("ub-in") && w.cls.has("ub-back") && !w.cls.has("ub-on"), "выход: колода не ушла или список не возвращается");
  advance(320);
  check(!w.cls.has("ub-back") && !face.cls.has("ub-nod"), "выход: класс возврата остался или кивнула уже закрытая колода");
  for (const how of ["more", "fold"]) {
    fresh();
    await open();
    U.ubClose(how);
    check(!w.cls.has("ub-back"), `выход «${how}» — список возвращается с движением`);
  }
  fresh();
  await open();
  U.ubClose("x");
  await open();
  check(!w.cls.has("ub-back") && w.cls.has("ub-on"), "вход посреди выхода оставил класс возврата");
  U.ubClose("quiet");
  timers = [];

  // 11. Предложение: 12–20 ч, раз в 7 дней, «Позже» — завтра в 12:00, «Не надо» — 30 дней; не поверх облачка, ⏰, уборки.
  const st = (o) => ({ n: 11, hour: 14, now: clock, day: T, busy: false, modeDay: null, store: {}, ...o });
  check(U.ubOfferOk(st()) && !U.ubOfferOk(st({ hour: 11 })) && !U.ubOfferOk(st({ hour: 20 })) && U.ubOfferOk(st({ hour: 19 })), "окно 12–20");
  check(!U.ubOfferOk(st({ n: 4 })) && !U.ubOfferOk(st({ busy: true })) && !U.ubOfferOk(st({ modeDay: T })), "мало давних, занято или сегодня уже предлагали");
  check(!U.ubOfferOk(st({ store: { offerAt: clock - 6 * 864e5 } })) && U.ubOfferOk(st({ store: { offerAt: clock - 7 * 864e5 } })), "7 дней");
  check(!U.ubOfferOk(st({ store: { nopeUntil: clock + 1 } })) && !U.ubOfferOk(st({ store: { laterUntil: clock + 1 } })), "«Не надо» и «Позже»");
  fresh();
  delete store["maid.modeOffer"];
  store["maid.uborka"] = "{}";
  const at14 = new Date(2026, 11, 8, 14, 0);
  // Список короткий (15 задач и меньше) — уборку не предлагает (владелец 09.12.2026: «только если больше 15 задач»).
  const pad = (n) => Array.from({ length: n }, (_, i) => ({ id: 900 + i, title: `з${i}`, due_date: null, kept_at: null }));
  s.data.tasks = pad(15);
  check(U.ubOfferTick(at14) === false && !said.length, "предложила при 15 задачах");
  s.data.tasks = pad(16);
  s.widgetPranks.active = true;
  check(U.ubOfferTick(at14) === false && !said.length, "предложение уборки прервало проделку");
  s.widgetPranks.active = false;
  check(U.ubOfferTick(at14) === true && said[0][1].label === "Уборка" && /11 давних задач/.test(said[0][0]), `предложение: ${said[0]?.[0]}`);
  check(RINA.phrases.uborkaOffer.some((p) => p.t.replace("{n}", "11 давних задач") === said[0][0]) && !/[—–]/.test(said[0][0]) && !/(^|\s)(ты|вы)(\s|[,.?!])/i.test(said[0][0]), "фраза предложения");
  check(U.ubStore().offerAt === at14.getTime() && store["maid.modeOffer"] === T, "предложение не запомнилось");
  bubbleHidden = true;
  check(U.ubOfferTick(new Date(2026, 11, 8, 15, 0)) === false, "предложила второй раз за день");
  const [go, later, nope] = said[0][1].buttons;
  check(go.text === "Давай" && later.text === "Позже" && nope.text === "Не надо" && nope.less === true, "кнопки предложения");
  nope.run();
  check(U.ubStore().nopeUntil === clock + 30 * 864e5, "«Не надо» — не 30 дней");
  later.run();
  check(U.ubStore().laterUntil === U.ubTomorrowNoon(clock) && U.ubStore().offerAt === 0, "«Позже» — не завтра в 12:00");
  go.run();
  await settle(0);
  check(U.ub && U.ub.src === "offer", "«Давай» не открыл уборку");
  U.ubClose("quiet");
  // Рина молчит во время разбора; ни одного react.
  check(cnt.react === 0, "уборка двигала Рину через react");
}

sim().catch((e) => check(false, `vm: ${e?.stack ?? e}`)).finally(() => {
  console.log(bad ? `${bad} из ${n} не прошло` : `ok ${n}`);
  process.exit(bad ? 1 : 0);
});
