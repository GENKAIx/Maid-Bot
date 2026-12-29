// ⏰ — панель дел слева «Вчера · Сегодня» (решение 80, вариант В ревью docs/review/ревью-входящие-вопросы-привычек-2026-12-07.html).
// Без Electron и браузера: inbox.js, alarmside.js и startButtons из notices.js в vm с подставными maid.api, lpOpen / lpDraw / lpClose,
// moveAsk, load и данными дня. Проверяет: вкладки и счётчики, что лежит в рядах, значок = сделано с верным seen / if_status /
// if_active, «Пропустить» и ✕, перенос без повторного вопроса, «↩», отметку в другом месте (тихо, «с телефона»), 409 и ошибку
// связи, busy, полночь, итоговую реплику (alSummary), молчание Рины, пока панель открыта, значок ⏰ при нуле и «Позже» за вчера.
// Решение 82 (блок 18): какой ряд раскрыт — при открытии, после действия, при смене вкладки, после свёртки щелчком, при сверке
// (отметили в другом месте), новых письмах, полуночи, «↩» и выборе дня переноса (и когда выбор дня остался на другой вкладке);
// неудавшаяся «↩» раскрытие не двигает; на вкладке было нечего разбирать и появился ряд — раскрыт первый, после свёртки — нет.
// Решения 83, 97 и 133 (блок 19): «Прочитать все» — когда видна, что убирает (ничего не отмечая), число у ⏰, «Вернуть» и «Закрыть» 3 с,
// порядок и раскрытие после «Вернуть», сверка и новые письма убранное не возвращают, отметили в другом месте за 3 с — ряд
// возвращается с итогом, итог при закрытии, полночь, вторая вкладка, занятый ряд, повторное открытие;
// перенос не прячет завтрашний хвост и не входит в «Вернуть» другой вкладки; убранное, отмеченное в
// другом месте после 3 с, — разобрано (сверка и закрытие); свёртка щелчком и смена вкладки за 3 с до «Вернуть».
// Блок 20: всё разобрано — панель закрывается сама (AL_DONE_MS) с итогом; «↩» за это время отменяет закрытие.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { rinaSrc } = require("./rina-env.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");
const inboxSrc = read("renderer/inbox.js"), alarm = read("renderer/alarmside.js"), notices = read("renderer/notices.js");
const side = read("renderer/habitside.js"), html = read("renderer/widget.html"), lines = read("renderer/lines.js"), party = read("renderer/habitparty.js");

// --- исходники ---
const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
check(scripts.at(-1) === "alarmside.js" && scripts.indexOf("tails.js") === scripts.length - 2, "alarmside.js не последним, после tails.js");
for (const bad of ["reactEv(", "answeredInList(", "planMoveTo(", "setPlanStatus(", "markHabitDay(", "stepHabit(", 'style="']) check(!alarm.includes(bad), `в alarmside.js есть ${bad}`);
const hsMark = side.slice(side.indexOf("async function hsMark"), side.indexOf("function hsKeep"));
check(hsMark && !/reactEv|answeredInList|say\(/.test(hsMark), "в hsMark панели привычки Рина говорит");
check(/if \(!hpParty \|\| ibAlarmOn\(\)\) return;/.test(party), "салют привычек не ждёт закрытия панели дел");
check(/if \(ibAlarmOn\(\)\) continue;/.test(notices), "новое письмо при открытой панели всплывает облачком");
// Пока панель открыта, Рина молчит и вне alarmside.js: реплики дня, поза «всё сделано» списка, праздник уровня.
check(/rinaHush \|\|/.test(read("renderer/fun.js")) && /&& !rinaHush\) \{ reactEv\("task_all_done_list"\)/.test(read("renderer/panel.js"))
  && /rinaHush\)[^\n]*lpHabitOpenId\(\) != null\)\) return;/.test(read("renderer/xp.js")) && /^let rinaHush = false;$/m.test(read("renderer/state.js")), "Рина говорит при открытой панели дел (fun.js, panel.js, xp.js)");

// --- vm ---
const T = "2026-12-07", Y = "2026-12-06";
const cnt = { say: 0, react: 0, answered: 0, load: 0, hide: 0, fold: 0 };
const said = [], calls = [];
let lp = null, page = "", head = "", tick = null, click = null, asked = null;
const store = {};
// Маленький #inbox: значки как объекты, порядок — массив.
const box = {
  kids: [], hidden: false,
  classList: { toggle: (c, on) => { if (c === "hidden") box.hidden = on; } },
  get children() { return box.kids; },
  get firstChild() { return box.kids[0] ?? null; },
  querySelector: (q) => box.kids.find((k) => k.dataset.group === /data-group="(\w+)"/.exec(q)?.[1]) ?? null,
  insertBefore(b, ref) { box.kids = box.kids.filter((k) => k !== b); const i = ref ? box.kids.indexOf(ref) : -1; box.kids.splice(i < 0 ? box.kids.length : i, 0, b); },
};
const button = () => {
  const badge = { textContent: "", hidden: true };
  const b = { dataset: {}, type: "", className: "", title: "", innerHTML: "", classList: { toggle() {}, remove() {}, add() {} },
    querySelector: (q) => (q === ".ib-n" ? badge : null), append() {}, remove: () => { box.kids = box.kids.filter((k) => k !== b); }, badge };
  Object.defineProperty(b, "nextSibling", { get: () => box.kids[box.kids.indexOf(b) + 1] ?? null });
  return b;
};
let bubbleHidden = true; // облачко выбора дня: false — ещё открыто (блок 18)
let ringDuration = null;
const bubble = { dataset: {}, classList: { contains: () => bubbleHidden } };
const s = {
  console, Math, JSON, Map, Set, Number, String, Date, Promise, Object, Array, Boolean, RegExp, Error,
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
  document: { createElement: () => button() },
  $: (q) => q === "#stage" ? { classList: { toggle(c, on) { if (c === "alarm-open") s.alarmOpen = on; } } }
    : q === ".al-countdown circle" ? { animate(_frames, timing) { ringDuration = timing.duration; } }
    : (q === "#inbox" ? box : q === "#bubble" ? bubble : q === "#modePanel" ? { addEventListener: (_e, fn) => { click = fn; } } : null),
  setInterval: (fn) => { tick = fn; return 1; }, setTimeout: (fn) => { fn(); return 1; }, clearTimeout() {},
  matchMedia: () => ({ matches: false }),
  cfg: { clock: "on" }, rinaHush: false, ubOn: () => false, napping: false, collapsed: false, lpKeep: false, autoOpened: false, lpFoldBack: false,
  foldAnimated(on) { cnt.fold++; s.collapsed = on; },
  lastJson: "a", daySyncSeen: "1", data: null,
  farPlans: new Map(), plansOf: (d) => (s.farPlans.has(d) ? s.farPlans.get(d) : [...(s.data.events ?? []), ...(s.data.upcoming ?? [])].filter((e) => e.date_iso === d)),
  loadRange: async (from) => { s.farPlans.set(from, s.yPlans.filter((e) => e.date_iso === from)); }, yPlans: [],
  minutesUntil: (e) => (e.time ? e._min ?? -1 : null), minutesOf: (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(t ?? ""); return m ? Number(m[1]) * 60 + Number(m[2]) : null; },
  hhmm: (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`,
  dayAfter: (d, k) => new Date(Date.parse(`${d}T12:00:00Z`) + k * 864e5).toISOString().slice(0, 10),
  moveWord: (d) => (d === s.data.day ? "сегодня" : d === s.dayAfter(s.data.day, 1) ? "завтра" : d),
  humanDay: (d) => d, esc: (x) => String(x).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;"),
  errText: (e) => String(e?.message ?? e), play() {}, popTone() {}, xpGain() {}, xpSent() {}, xpTake() {}, xpUndo() {},
  habitNeed: (h) => (h?.need > 1 ? h.need : 1), habitCount: (h) => (h?.status === "done" ? (h.need > 1 ? h.need : 1) : h?.status === "skipped" ? 0 : h?.count ?? 0),
  habitRing: (c, k) => `<svg class="mk" data-ring="${c}/${k}"></svg>`,
  habitPost: (id, p, body) => s.maid.api("POST", `/api/habits/${id}/${p}`, body),
  LP_ICON_X: "x", say: (t, o) => { cnt.say++; said.push([t, o]); }, react() { cnt.react++; }, answeredInList() { cnt.answered++; },
  hideBubble() { cnt.hide++; }, settle() {}, load: async () => { cnt.load++; }, startButtonsHook: null, lpWeekday: () => "пн", lpSummaryFetch() {},
  moveAsk: (o) => { asked = o; return {}; },
  lpOpen: (r, o) => { if (s.lp && s.lp.steps[0].onClose) s.lp.steps[0].onClose({ quiet: true }); s.lp = { steps: [r.panel], folded: s.collapsed, manual: o?.manual }; s.lpDraw(0); return true; },
  lpDraw: () => { const p = s.lp.steps[0]; head = p.head(s.lp.folded); page = p.html(s.lp.folded); },
  lpClose: (o) => { const was = s.lp; s.lp = null; was?.steps[0].onClose?.(o); },
  maid: { track() {}, changed() {}, api: async (m, url, body) => { calls.push([m, url, body]); return s.reply(m, url, body); } },
  reply: () => ({}),
};
const realSet0 = s.setTimeout, realClear0 = s.clearTimeout;
Object.defineProperty(s, "lp", { get: () => lp, set: (v) => { lp = v; }, enumerable: true });
vm.createContext(s);
const startButtons = notices.match(/\nfunction startButtons\(n\) \{[^]*?\n\}/)[0];
const due = read("renderer/fun.js").match(/let dueMood = [^]*?function tickDue\(\) \{[^]*?\n\}/)[0];
vm.runInContext(`${rinaSrc}\n${lines}\n${due}\n${read("renderer/habitgroup.js")}\n${inboxSrc}\n${startButtons}\n${alarm}\n
reactEv = () => { globalThis.__reactEv = (globalThis.__reactEv ?? 0) + 1; };
globalThis.A = { open: () => ibAlarmOpen(), get al() { return al; }, alSummary, alAct, alRefresh, startButtons, drawInbox, inboxAdd, get inbox() { return inbox; }, get hidden() { return ibHidden; }, alarmN: () => groupItems("alarm").length, tails: () => tailsOf().map((t) => t.id).join() };`, s);
const A = s.A;
const readLine = (text, rest = false) => s.RINA_DEFAULT.phrases[rest ? "alarmReadLeft" : "alarmRead"].some((v) => v.t === text);
const flush = () => new Promise((r) => setImmediate(r));
const at = (d, h) => new Date(`${d}T${String(h).padStart(2, "0")}:00:00`).getTime();
const q = (id, day, h) => ({ id, text: `🔁 Привычка — сегодня сделали?`, buttons: [{ text: "✅", data: `habit:${h}:${day}:done` }, { text: "⏰ Позже", data: `habit:${h}:${day}:later` }], kind: "habit" });
// Письмо, пришедшее в when (вчерашнее напоминание о плане inboxAdd «сейчас» не примет — его клали вчера): прямо в ящик.
const addN = (x, when) => { vm.runInContext(`inbox.push(${JSON.stringify({ emotion: "neutral", ...x, at: when })});`, s); A.inbox.find((y) => y.id === x.id).at = when; };
const row = (key) => A.al.rows.find((r) => r.key === key);
const tap = (key, act) => click({ stopPropagation() {}, target: { closest: (sel) => (sel === "[data-altab]" ? null : sel === "[data-alrow]" ? { dataset: { alrow: key } } : sel === "[data-al]" ? (act ? { dataset: { al: act }, disabled: false } : null) : null) } });
const tab = (k) => click({ target: { closest: (sel) => (sel === "[data-altab]" ? { dataset: { altab: k } } : null) } });
const tabN = (k) => Number(new RegExp(`data-altab="${k}"[^>]*>[^<]*<i[^>]*>(\\d+)<`).exec(head)?.[1]);

function setup() {
  if (s.lp) s.lpClose({ quiet: true }); // прошлая панель закрывается раньше, чем в ящик лягут новые письма
  s.data = {
    day: T,
    habits: [{ id: 1, title: "Зарядка", status: null, count: 0, need: 1 }, { id: 2, title: "Вода", status: null, count: 1, need: 3 }],
    habits_yesterday: [{ id: 1, title: "Зарядка", need: 1, status: "skipped", count: 0, auto: true }, { id: 3, title: "Чтение", need: 1, status: null, count: 0, auto: false }],
    tasks: [{ id: 10, title: "Отчёт", due_date: "2026-12-05" }, { id: 11, title: "Позвонить", due_date: T }],
    events: [{ id: 20, title: "Врач", time: "23:30", end_time: null, date_iso: T, status: "active", _min: 90 }], upcoming: [], done_today: [],
  };
  s.yPlans = [{ id: 21, title: "Встреча", time: "10:00", end_time: "11:30", date_iso: Y, status: "active" }];
  s.farPlans.clear();
  for (const k of Object.keys(store)) delete store[k];
  vm.runInContext("inbox = []; ibHidden = [];", s);
  addN(q(1, Y, 1), at(Y, 21)); addN(q(2, Y, 1), at(Y, 22)); addN(q(3, Y, 3), at(Y, 21)); addN(q(4, T, 2), at(T, 9));
  addN({ id: 5, text: "⏰ Пора: 10:00–11:30 — Встреча", buttons: [], kind: "plan" }, at(Y, 10));
  addN({ id: 6, text: "📅 Сегодня: 23:30 — Врач", buttons: [], kind: "plan" }, at(T, 8));
  calls.length = 0; said.length = 0; cnt.say = 0; cnt.load = 0; s.__reactEv = 0; cnt.answered = 0;
}

async function sim() {
  setup();
  // 1–2. ⏰ открывает панель; первая вкладка — «Вчера»; два вопроса одной привычки — один ряд; задача на сегодня не попадает.
  check(A.open() === true, "⏰ не открывает панель");
  check(s.alarmOpen === true, "чат не скрыт на время загрузки вчерашних дел");
  await flush();
  check(s.lp?.steps[0].alarm && s.lp.manual === true, "панель не открыта руками");
  check(A.al.tab === "y", "первая вкладка не «Вчера»");
  check(tabN("y") === 4 && tabN("t") === 2, `счётчики вкладок: ${tabN("y")} / ${tabN("t")}`);
  check(row("h:1:2026-12-06").noticeIds.length === 2 && A.al.rows.filter((r) => r.id === 1 && r.k === "h").length === 1, "два вопроса одной привычки — два ряда");
  check(!A.al.rows.some((r) => r.id === 11), "задача со сроком сегодня попала под ⏰");
  check(row("t:10").tab === "y" && row("t:10").when === "срок позавчера", "хвост не во «Вчера» или без срока");
  check(row("p:21").k === "p" && row("p:20").k === "f" && row("h:2:2026-12-07").k === "n", "виды рядов: прошлый план, будущий, ×N");
  check(/data-ring="1\/3"/.test((tab("t"), page)) && !/style=/.test(page), "кольцо ×N не нарисовано или есть style=");
  tab("y");
  check(/al-ki al-h/.test(page) && /al-ki al-t/.test(page) && /al-ki al-p/.test(page), "значки вида: круг, квадрат, план");

  // Решение 99. Время, срок, счёт или итог слева. Название справа, отметка под крестиком закрытия.
  const rowTop = (key) => page.split('data-alrow="' + key + '"><div class="al-top">')[1]?.split("</div>")[0] ?? "";
  check(/^<span class="al-wh">10:00<\/span><span class="al-nm">Встреча<\/span><button [^>]*data-al="mark"[^>]*><\/button>$/.test(rowTop("p:21")), "у плана время и название должны стоять перед отметкой");
  check(/^<span class="al-wh">срок [^<]+<\/span><span class="al-nm">Отчёт<\/span><button [^>]*class="al-ki al-t"/.test(rowTop("t:10")), "у задачи срок и название должны стоять перед квадратом");
  const alarmCss = read("renderer/style.css");
  check(/\.al-nm\s*\{[^}]*text-align:\s*right\b/.test(alarmCss), "название должно быть выровнено справа");
  check(/\.al-btns\s*\{[^}]*justify-content:\s*flex-end\b/.test(alarmCss), "кнопки раскрытого ряда должны быть справа");
  check(/\.lp\.alarm \.lp-page\.hab\s*\{[^}]*scrollbar-gutter:\s*stable\b/.test(alarmCss), "полоса прокрутки не должна сдвигать отметки");

  // 3. Значок на нераскрытом ряду — сделано: привычка с минусом полуночи шлёт seen { skipped, 0 }.
  s.reply = (_m, url) => (/habits\/1\/mark/.test(url) ? { status: "done", count: 1, need: 1, undo: 101 } : /habits\/2\/mark/.test(url) ? { status: null, count: 2, need: 3, undo: 102 } : { undo: 201 });
  check(A.al.focus === "h:3:2026-12-06", "при открытии не раскрыт первый неразобранный ряд");
  await tap("h:1:2026-12-06", "mark");
  const m1 = calls.find((c) => c[1] === "/api/habits/1/mark");
  check(/^<span class="al-rs al-d">сделано<\/span><span class="al-nm">Зарядка<\/span><button [^>]*data-al="undo"[^>]*>↩<\/button><span class="al-ki al-h al-d"/.test(rowTop("h:1:2026-12-06")), "итог и отмена должны появляться слева от галочки");
  check(m1 && m1[2].day === Y && m1[2].status === "done" && JSON.stringify(m1[2].seen) === JSON.stringify({ status: "skipped", count: 0 }), "значок привычки: не day вчера или seen минуса");
  check(row("h:1:2026-12-06").res?.s === "done" && /сделано/.test(page) && /data-al="undo"/.test(page), "отмеченный ряд без итога и «↩»");
  await tap("t:10", "mark");
  check(JSON.stringify(calls.at(-1)) === JSON.stringify(["POST", "/api/tasks/10", { status: "done", if_status: "open" }]), "задача: не status done c if_status open");
  await tap("p:21", "mark");
  check(JSON.stringify(calls.at(-1)) === JSON.stringify(["POST", "/api/events/21", { status: "done", if_active: true }]), "план: не if_active");
  check(/состоялся/.test(page), "прошлый план — не «состоялся»");
  tab("t");
  await tap("h:2:2026-12-07", "mark");
  check(calls.at(-1)[2].step === 1 && JSON.stringify(calls.at(-1)[2].seen) === JSON.stringify({ status: null, count: 1 }), "×N: не step 1 с seen");
  check(!row("h:2:2026-12-07").res && row("h:2:2026-12-07").count === 2 && /2 из 3/.test(page), "×N: не обновился счёт или ряд закрылся раньше нормы");
  check(/^<span class="al-wh">2 из 3<\/span><span class="al-nm">Вода<\/span><button [^>]*data-al="undo"[^>]*>↩<\/button><button [^>]*class="al-ki al-n"/.test(rowTop("h:2:2026-12-07")), "у ×N отмена должна появляться слева от кольца");
  // Будущий план — «понятно», без запроса.
  const before = calls.length;
  await tap("p:20", "mark");
  check(calls.length === before && row("p:20").res?.s === "seen" && /понятно/.test(page), "будущий план: не «понятно» или ушёл запрос");

  // 4–5. «Пропустить» у задачи — failed; у плана — без запроса; ✕ → «удалено ↩» → «↩» — open, if_status deleted.
  setup();
  A.open(); A.open(); await flush(); // повторный щелчок, пока собирается, ничего не ломает
  await tap("t:10"); // раскрыть
  check(A.al.focus === "t:10" && /Перенести[^]*Пропустить[^]*al-del/.test(page), "раскрытая задача: нет [Перенести][Пропустить] … [✕]");
  check(!/Сделано<\/button>/.test(page), "под рядом есть кнопка «Сделано»");
  s.reply = () => ({ undo: 301 });
  await tap("t:10", "skip");
  check(JSON.stringify(calls.at(-1)[2]) === JSON.stringify({ status: "failed", if_status: "open" }) && /пропуск/.test(page), "«Пропустить» у задачи — не failed");
  await tap("t:10", "undo");
  check(JSON.stringify(calls.at(-1)[2]) === JSON.stringify({ status: "open", if_status: "failed" }) && !row("t:10").res, "«↩» после пропуска — не open с if_status failed");
  const c0 = calls.length;
  await tap("p:21", "skip");
  check(calls.length === c0 && row("p:21").res?.s === "nothad" && /пропуск/.test(page), "«Пропустить» у плана ушло на сервер или не «пропуск»");
  await tap("t:10", "del");
  check(JSON.stringify(calls.at(-1)[2]) === JSON.stringify({ status: "deleted", if_status: "open" }) && /удалено/.test(page) && /title="Вернуть"/.test(page), "✕ у задачи — не deleted или нет «удалено ↩»");
  await tap("t:10", "undo");
  check(JSON.stringify(calls.at(-1)[2]) === JSON.stringify({ status: "open", if_status: "deleted" }), "«↩» удаления — не open с if_status deleted");
  check(A.al.focus === "h:3:2026-12-06", `после ✕ у последнего ряда раскрыт не первый сверху: ${A.al.focus}`);
  check(/data-al="skip"/.test(page) && !/data-al="move"|al-del/.test(page.slice(page.indexOf('data-alrow="h:3')))?.valueOf(), "у привычки есть перенос или ✕");

  // 6. Перенос вчера → сегодня: один результат с «↩» во «Вчера», число вопросов на сегодня не растёт.
  setup();
  A.open(); await flush();
  s.reply = () => ({ undo: 401 });
  await tap("p:21", "move");
  check(asked && asked.day === T && asked.from === Y && asked.time === "10:00" && asked.label === "Перенос" && asked.mood === null, "перенос: не выбор дня решения 46 с сегодня по умолчанию");
  check(/День выбирается в облачке/.test(page), "пока выбирается день — нет подписи в ряду");
  await asked.go(T, "12:00");
  check(JSON.stringify(calls.at(-1)) === JSON.stringify(["POST", "/api/events/21", { date: T, time: "12:00", end_time: "13:30", if_active: true }]), "перенос плана: не та длительность или нет if_active");
  check(row("p:21").res?.s === "moved" && /→ сегодня/.test(page), "ряд во «Вчера» без «→ сегодня»");
  check(tabN("t") === 2 && A.al.rows.filter((r) => r.id === 21).length === 1, "после переноса план спросили повторно");
  check(s.farPlans.size === 0, "перенесённый план остался в farPlans (карточка справа)");
  s.data.events.push({ id: 21, title: "Встреча", time: "12:00", end_time: "13:30", date_iso: T, status: "active" }); // план уже на сегодня
  await tap("p:21", "undo");
  check(JSON.stringify(calls.at(-1)) === JSON.stringify(["POST", "/api/undo", { messageId: 401 }]) && tabN("t") === 2 && !row("p:21").res, "«↩» переноса не вернула исходный план");
  // Задача: перенос с сегодня по умолчанию, «↩» — прежний срок с if_status open.
  await tap("t:10", "move");
  check(asked.day === T && asked.time === undefined, "перенос задачи: не сегодня или с полем времени");
  await asked.go(T);
  check(JSON.stringify(calls.at(-1)[2]) === JSON.stringify({ due_date: T, if_status: "open" }) && row("t:10").res?.s === "moved" && tabN("t") === 2, "перенос задачи: не due_date с if_status, либо вырос счётчик");
  s.data.tasks[0].due_date = T;
  await tap("t:10", "undo");
  check(JSON.stringify(calls.at(-1)[2]) === JSON.stringify({ due_date: "2026-12-05", if_status: "open" }) && !row("t:10").res && tabN("t") === 2, "«↩» переноса задачи не вернул срок");
  s.data.tasks[0].due_date = "2026-12-05";

  // 11 (часть). Перенос единственного дела завершает разбор.
  const ses = (ids, acts, mv = [], del = []) => ({ ids, acts, mv: new Set(mv), del: new Set(del) });
  const R = (key, res = null) => ({ key, res });
  check(A.alSummary(ses(["a", "b"], 2), [R("a", { s: "done" }), R("b", { s: "done", ext: true })]) === "Отлично, всё разобрано ✓", "всё разобрано — не та фраза");
  check(A.alSummary(ses(["a", "b", "c"], 2, ["a"], ["b"]), [R("a", { s: "moved" }), R("b", { s: "deleted" }), R("c")]) === "Разобрали 2 из 3. Остальное подождёт под ⏰.\nПеренесли 1 · Удалили 1", "N из M и факты");
  check(A.alSummary(ses(["a"], 1, ["a"]), [R("a", { s: "moved" })]) === "Отлично, всё разобрано ✓\nПеренесли 1", "перенос не засчитан как разбор");
  check(A.alSummary(ses(["a", "b"], 0), [R("a", { s: "done", ext: true }), R("b")]) === null, "ничего не нажимали — Рина говорит");
  check(A.alSummary(ses(["a", "b"], 1), [R("a"), R("b")]) === null, "нажимали, но ничего не вышло — Рина говорит");

  // 7. Отметили в другом месте: ряд «с телефона», без реплики, считается в N.
  setup();
  A.open(); await flush();
  s.data = { ...s.data, habits_yesterday: [{ id: 1, title: "Зарядка", need: 1, status: "done", count: 1, auto: false }, s.data.habits_yesterday[1]],
    tasks: [s.data.tasks[1]], done_today: [{ id: 10, title: "Отчёт" }] };
  s.lastJson = "b"; tick(); await flush();
  check(row("h:1:2026-12-06").res?.ext && row("h:1:2026-12-06").res.s === "done" && row("t:10").res?.ext && row("t:10").res.s === "done", "отметка в другом месте не дошла до рядов");
  check(/с телефона/.test(page) && !/data-al="undo"[^]*h:1/.test(page) && cnt.say === 0, "ряд не «с телефона», есть «↩» или Рина заговорила");
  check(tabN("y") === 2, "отмеченное в другом месте всё ещё в счётчике");

  // 8. 409 — перечитать и показать, как сейчас; без say. Нет связи — «Не получилось», ряд открыт.
  s.reply = () => { throw Object.assign(new Error("Эту привычку уже поменяли в другом месте — показываю, как сейчас."), { status: 409 }); };
  const loads = cnt.load;
  s.data.habits_yesterday[1] = { ...s.data.habits_yesterday[1], status: "skipped", count: 0 };
  await tap("h:3:2026-12-06", "mark");
  check(cnt.load > loads && row("h:3:2026-12-06").res?.ext && row("h:3:2026-12-06").res.s === "skipped" && !row("h:3:2026-12-06").err && cnt.say === 0, "409: не перечитано или Рина заговорила");
  s.reply = () => { throw new Error("нет связи с сервером"); };
  await tap("p:21", "mark");
  check(row("p:21").err && !row("p:21").res && /Не получилось/.test(page) && cnt.say === 0, "нет связи: не «Не получилось» или ряд закрылся");

  // 9. busy: второй щелчок, пока запрос в пути, ничего не шлёт.
  let release;
  s.reply = () => new Promise((ok) => { release = () => ok({ undo: 9 }); });
  const n0 = calls.length;
  const first = tap("p:21", "mark");
  await tap("p:21", "mark");
  check(calls.length === n0 + 1 && /al-row busy|class="al-row[^"]*busy/.test(page), "busy: второй щелчок ушёл или ряд не занят");
  release(); await first;
  check(!row("p:21").busy && row("p:21").res?.s === "done", "после ответа ряд остался занят");

  // 12. Пока панель открыта — ни одной реплики и позы; закрытие ✕ — одна реплика, тихое — ни одной.
  check(cnt.say === 0 && !s.__reactEv && cnt.answered === 0, "пока панель открыта, Рина говорила");
  s.lpClose({ user: true });
  check(cnt.say === 1 && said[0][1].mood === null && /Разобрали|разобрано/.test(said[0][0]), "закрытие: не одна итоговая реплика без позы");
  check(!A.al && !s.lp, "панель не закрылась");
  setup();
  A.open(); await flush();
  s.reply = () => ({ undo: 1, status: "done", count: 1 });
  await tap("t:10", "mark");
  s.lpClose({ quiet: true });
  check(cnt.say === 0, "тихое закрытие (щелчок по задаче, свёртка) — Рина заговорила");
  setup();
  A.open(); await flush();
  A.open();
  check(cnt.say === 0 && !s.lp, "ничего не нажимали — Рина говорит, или ⏰ ещё раз не закрыл");

  // 10. Полночь: «Сегодня» стала «Вчера», старое «Вчера» ушло, хвосты остались.
  setup();
  A.open(); await flush();
  s.data = { ...s.data, day: "2026-12-08", habits: [], habits_yesterday: [{ id: 2, title: "Вода", need: 3, status: null, count: 1, auto: false }], events: [] };
  s.yPlans = [{ id: 20, title: "Врач", time: "23:30", date_iso: T, status: "active" }];
  s.lastJson = "m"; tick(); await flush(); await flush();
  check(!row("h:1:2026-12-06") && !row("h:3:2026-12-06") && !row("p:21"), "полночь: старое «Вчера» осталось");
  check(row("h:2:2026-12-07")?.tab === "y" && row("p:20")?.tab === "y" && row("p:20").k === "p", "полночь: «Сегодня» не стало «Вчера»");
  check(row("t:10")?.tab === "y" && A.al.tab === "y" && !A.al.ses.ids.includes("h:1:2026-12-06"), "полночь: хвост ушёл, вкладка не «Вчера» или старое осталось в итоге");
  s.lpClose({ quiet: true });

  // 13. Значок ⏰ держится при открытой панели и нуле записей; повторный ⏰ закрывает.
  setup();
  vm.runInContext("inbox = [];", s);
  s.data.tasks = [];
  box.kids = [];
  A.drawInbox();
  check(!box.kids.some((k) => k.dataset.group === "alarm"), "пусто и панели нет — значок ⏰ висит");
  A.open(); await flush();
  A.drawInbox();
  const alarmBtn = box.kids.find((k) => k.dataset.group === "alarm");
  check(alarmBtn && alarmBtn.badge.hidden, "панель открыта, записей нет — значка ⏰ нет или с числом");
  check(/Здесь всё разобрано/.test(page), "пустая вкладка без «Здесь всё разобрано»");
  vm.runInContext('openGroup("alarm")', s);
  check(!s.lp && !A.al, "повторный ⏰ при нуле не закрыл панель");
  A.drawInbox();
  check(!box.kids.some((k) => k.dataset.group === "alarm"), "панель закрыта, пусто — значок ⏰ остался");

  // Запасной путь: часы планов выключены — ⏰ не открывает панель (старый список в облачке).
  s.cfg.clock = "off";
  check(A.open() === false && !A.al, "часы выключены — панель всё равно открылась");
  s.cfg.clock = "on";

  // 15. Ревью 07.12: вчерашний план отметили — второй вчерашний не становится «с телефона», письмо отмеченного не даёт ряд-призрак.
  setup();
  s.yPlans.push({ id: 22, title: "Обед", time: "15:00", end_time: null, date_iso: Y, status: "active" });
  addN({ id: 7, text: "⏰ Пора: 15:00 — Обед", buttons: [], kind: "plan" }, at(Y, 15));
  A.open(); await flush();
  check(s.rinaHush === true, "панель открыта, а rinaHush не поднят");
  check(s.alarmOpen === true, "при открытом будильнике доступен ввод по наведению");
  s.reply = () => ({ undo: 501 });
  await tap("p:21", "mark");
  check(s.farPlans.size === 0, "после отметки плана farPlans не сброшен (карточка справа)");
  s.yPlans[0].status = "done";
  s.lastJson = "g1"; tick(); await flush(); await flush();
  check(!row("p:22").res, `второй вчерашний план стал «${row("p:22").res?.s}» без правки где-то ещё`);
  check(!A.al.rows.some((r) => /^p:n/.test(r.key)) && A.al.rows.filter((r) => r.tab === "y" && (r.k === "p" || r.k === "f")).length === 2, "письмо отмеченного плана дало ряд-призрак");
  await tap("p:22", "del");
  s.yPlans[1].status = "cancelled";
  s.lastJson = "g2"; tick(); await flush(); await flush();
  check(!A.al.rows.some((r) => /^p:n/.test(r.key)), "письмо удалённого плана дало ряд-призрак");
  // Перенос плана, потом его перенесли где-то ещё: «↩» не шлёт /api/undo (вернул бы правку телефона), ряд перечитан.
  setup();
  A.open(); await flush();
  s.reply = () => ({ undo: 601 });
  await tap("p:21", "move");
  await asked.go(T, "12:00");
  s.data.events.push({ id: 21, title: "Встреча", time: "18:00", end_time: null, date_iso: s.dayAfter(T, 1), status: "active" });
  s.yPlans = [];
  const u0 = calls.length;
  await tap("p:21", "undo");
  check(!calls.slice(u0).some((c) => c[1] === "/api/undo"), "«↩» переноса плана, перенесённого где-то ещё, ушёл на сервер");
  check(row("p:21").res?.s !== "moved" || row("p:21").res.ext, "после отказа «↩» ряд показывает старый перенос");
  s.lastJson = "g3"; tick(); await flush(); await flush(); // вчерашние планы перечитаны (alLoadY) — теперь ряд сверяется
  check(row("p:21").res?.ext, "перенесённый где-то ещё план не перечитан");
  s.lpClose({ quiet: true });

  // 16. «↩» отказан (409): свой итог и «↩» уходят, ряд — как в базе. У снятой отметки «↩» предлагает вернуть её.
  setup();
  A.open(); await flush();
  s.reply = (_m, url) => (/habits\/1\/mark/.test(url) ? { status: "done", count: 1, need: 1, undo: 701 } : { status: null, count: 0, need: 3, undo: 702 });
  await tap("h:1:2026-12-06", "mark");
  tab("t");
  await tap("h:2:2026-12-07", "minus");
  check(row("h:2:2026-12-07").undo && /Вернуть снятую отметку/.test(page) && calls.at(-1)[2].step === -1, "×N: отметка не снята или «↩» не предлагает её вернуть");
  s.data.habits_yesterday[0] = { id: 1, title: "Зарядка", need: 1, status: "skipped", count: 0, auto: false };
  s.reply = () => { throw Object.assign(new Error("Нечего отменять."), { status: 409 }); };
  await tap("h:2:2026-12-07", "undo");
  check(!row("h:2:2026-12-07").undo && !/Вернуть снятую отметку/.test(page), "×N: после 409 «↩» висит");
  s.reply = () => { throw Object.assign(new Error("Эту привычку уже поменяли в другом месте — показываю, как сейчас."), { status: 409 }); };
  await tap("h:1:2026-12-06", "undo");
  check(row("h:1:2026-12-06").res?.ext && row("h:1:2026-12-06").res.s === "skipped", `409 на «↩»: ряд не перечитан (${JSON.stringify(row("h:1:2026-12-06").res)})`);
  // Ошибка связи на «↩» удаления — в «Удалили» остаётся.
  s.reply = () => ({ undo: 703 });
  await tap("t:10", "del");
  s.reply = () => { throw new Error("нет связи с сервером"); };
  await tap("t:10", "undo");
  check(A.al.ses.del.has("t:10") && row("t:10").res?.s === "deleted" && row("t:10").err, "«↩» не прошла — удаление выпало из итога");
  s.lpClose({ quiet: true });

  // 17. Пустая «Сегодня» не прыгает на «Вчера»; новое письмо при открытой панели — в M итога.
  setup();
  s.data.habits.push({ id: 4, title: "Растяжка", status: null, count: 0, need: 1 });
  A.open(); await flush();
  tab("t");
  s.reply = () => ({ status: "done", count: 3, need: 3, undo: 801 });
  await tap("p:20", "mark");
  await tap("h:2:2026-12-07", "mark");
  await tap("h:2:2026-12-07", "mark");
  s.lastJson = "e1"; tick(); await flush();
  check(A.al.tab === "t" && /Здесь всё разобрано/.test(page), "пустая «Сегодня» сама ушла на «Вчера»");
  const m0 = A.al.ses.ids.length;
  vm.runInContext(`inbox.push(${JSON.stringify({ ...q(8, T, 4), emotion: "neutral", at: at(T, 10) })});`, s);
  s.lastJson = "e2"; tick(); await flush();
  check(row("h:4:2026-12-07") && A.al.ses.ids.length === m0 + 1, "новое письмо не вошло в M итога");
  check(A.alSummary(A.al.ses, A.al.rows) === `Разобрали 2 из ${m0 + 1}. Остальное подождёт под ⏰.`, `итог с новым письмом: ${A.alSummary(A.al.ses, A.al.rows)}`);
  // Развернули ради панели: итог — после свёртки (свёртка прячет облачко), над свёрнутой карточкой.
  const delays = [];
  const st = s.setTimeout;
  s.setTimeout = (fn, ms) => { delays.push(ms); s.collapsed = true; fn(); return 1; };
  s.lpFoldBack = true;
  said.length = 0;
  s.lpClose({ user: true });
  s.setTimeout = st; s.lpFoldBack = false;
  check(delays.includes(1150) && said.length === 1 && said[0][1].stay === true, "итог при свёртке назад сказан до неё или не над карточкой");
  check(s.rinaHush === false, "панель закрыта, а rinaHush остался");
  check(s.alarmOpen === false, "после закрытия будильника чат остался заблокирован");
  s.collapsed = false;

  // 18. Решение 82: раскрытие ведёт разбор сверху вниз. «Вчера»: h:3 (21:00), h:1 (22:00), p:21, t:10; «Сегодня»: h:2 (×N), p:20.
  const H3 = "h:3:2026-12-06", H1 = "h:1:2026-12-06", H2 = "h:2:2026-12-07";
  const onRow = () => /class="al-row on[^"]*" data-alrow="([^"]+)"/.exec(page)?.[1] ?? null;
  const sync = async (j) => { s.lastJson = j; tick(); await flush(); await flush(); };
  const habitY = (id, status) => { s.data = { ...s.data, habits_yesterday: s.data.habits_yesterday.map((h) => (h.id === id ? { ...h, status, count: status === "done" ? 1 : 0, auto: false } : h)) }; };
  // 18.1. Открытие: раскрыт первый неразобранный ряд, под ним кнопки; остальные свёрнуты.
  setup();
  A.open(); await flush();
  s.reply = (_m, url) => (/habits\/\d+\/mark/.test(url) ? { status: /habits\/3/.test(url) ? "skipped" : "done", count: 1, need: 1, undo: 901 } : { undo: 902 });
  check(A.al.focus === H3 && onRow() === H3 && (page.match(/class="al-btns"/g) ?? []).length === 1 && /data-al="skip"/.test(page), `открытие: раскрыт ${onRow()}, а не первый ряд`);
  // 18.2. Действие над раскрытым: нет ниже — первый сверху; есть ниже — он; значок на нераскрытом — раскрытый остаётся.
  tap("t:10");
  check(A.al.focus === "t:10" && onRow() === "t:10", "щелчок по ряду не раскрыл его");
  await tap("t:10", "del");
  check(A.al.focus === H3 && onRow() === H3, `✕ у нижнего ряда: раскрыт ${A.al.focus}, а не первый сверху`);
  await tap(H3, "skip");
  check(A.al.focus === H1 && onRow() === H1, `«Пропустить»: раскрыт ${A.al.focus}, а не следующий ниже`);
  await tap("p:21", "mark");
  check(A.al.focus === H1 && onRow() === H1, `значок на нераскрытом ряду увёл раскрытие: ${A.al.focus}`);
  await tap(H1, "mark");
  check(A.al.focus === null && onRow() === null && /Здесь всё разобрано/.test(page), `всё разобрано, а раскрыт ${A.al.focus}`);
  // «↩» ничего не раскрывает и не перескакивает.
  await tap(H1, "undo");
  check(!row(H1).res && A.al.focus === null && onRow() === null, `«↩» раскрыла ряд: ${A.al.focus}`);
  await sync("u1");
  check(!row(H1).res && A.al.focus === null && onRow() === null, `сверка после «↩» раскрыла возвращённый ряд: ${A.al.focus}`);
  check(cnt.say === 0 && !s.__reactEv, "раскрытие рядов — Рина заговорила");
  s.lpClose({ quiet: true });
  // Значок на нераскрытом ряду при нескольких неразобранных: раскрытый остаётся (иначе ушло бы на p:21).
  setup();
  A.open(); await flush();
  s.reply = () => ({ status: "done", count: 1, need: 1, undo: 904 });
  await tap(H1, "mark");
  check(row(H1).res?.s === "done" && A.al.focus === H3 && onRow() === H3, `значок на нераскрытом ряду увёл раскрытие: ${A.al.focus}`);
  // Свернули щелчком, «↩» не прошла (нет связи; отказ 409) — ряд этим нажатием не разобран, ничего само не раскрывается.
  tap(H3);
  check(A.al.focus === null && A.al.shut === true, "свёртка щелчком не запомнена");
  s.reply = () => { throw new Error("нет связи с сервером"); };
  await tap(H1, "undo");
  check(row(H1).err && row(H1).res?.s === "done" && /Не получилось/.test(page) && /data-al="undo"/.test(page) && A.al.focus === null && onRow() === null, `«↩» с ошибкой связи раскрыла ряд: ${A.al.focus}`);
  habitY(1, "skipped");
  s.reply = () => { throw Object.assign(new Error("Эту привычку уже поменяли в другом месте — показываю, как сейчас."), { status: 409 }); };
  await tap(H1, "undo");
  check(row(H1).res?.ext && A.al.focus === null && onRow() === null, `отказ «↩» (409) раскрыл ряд: ${A.al.focus}`);
  s.lpClose({ quiet: true });
  // 18.3. Перенос состоялся — раскрыт следующий; пока выбирают день — ничего не двигается; отменили — ряд остаётся раскрытым.
  setup();
  A.open(); await flush();
  s.reply = () => ({ undo: 903 });
  bubbleHidden = false;
  tap("p:21");
  await tap("p:21", "move");
  check(A.al.pick === "p:21" && A.al.focus === "p:21" && /День выбирается в облачке/.test(page), "выбор дня: ряд не раскрыт с подписью");
  s.data = { ...s.data, tasks: [s.data.tasks[1]], done_today: [{ id: 10, title: "Отчёт" }] }; // другой ряд отметили с телефона
  await sync("p1");
  check(row("t:10").res?.ext && A.al.pick === "p:21" && A.al.focus === "p:21", "сверка во время выбора дня сдвинула раскрытие");
  asked.back();
  check(A.al.pick === null && A.al.focus === "p:21" && onRow() === "p:21" && /data-al="move"/.test(page), "отменили выбор дня — ряд не остался раскрытым");
  await tap("p:21", "move");
  bubbleHidden = true; // облачко закрыли не кнопкой
  await sync("p2");
  check(A.al.pick === null && A.al.focus === "p:21" && onRow() === "p:21", "облачко закрыли мимо — раскрытие ушло с ряда");
  await tap("p:21", "move");
  await asked.go(T, "12:00");
  check(row("p:21").res?.s === "moved" && A.al.focus === H3 && onRow() === H3, `перенос состоялся: раскрыт ${A.al.focus}, а не следующий неразобранный`);
  s.lpClose({ quiet: true });
  // Во время выбора дня задачу закрыли с телефона. Старый выбор уже не может повторно перенести её.
  setup();
  A.open(); await flush();
  bubbleHidden = false;
  tap(H1);
  tap("t:10");
  await tap("t:10", "move");
  s.data = { ...s.data, tasks: [s.data.tasks[1]], done_today: [{ id: 10, title: "Отчёт" }] };
  await sync("p3");
  check(row("t:10").res?.ext && A.al.pick === null && A.al.focus === H3 && onRow() === H3, "в панели остался выбор срока закрытой задачи");
  await asked.go(T);
  check(!calls.length, "после отметки с телефона ушёл повторный перенос");
  bubbleHidden = true;
  s.lpClose({ quiet: true });
  // Выбор дня остался на «Вчера», перешли в «Сегодня»: там раскрытие живёт — после действия и отметки с телефона раскрыт
  // следующий, ряд можно свернуть и раскрыть; вернулись — ряд выбора дня раскрыт с подписью.
  setup();
  s.data.habits.push({ id: 4, title: "Растяжка", status: null, count: 0, need: 1 });
  addN(q(8, T, 4), at(T, 10));
  A.open(); await flush();
  bubbleHidden = false;
  tap("p:21");
  await tap("p:21", "move");
  tab("t");
  check(A.al.pick === "p:21" && A.al.focus === H2 && onRow() === H2, `выбор дня на «Вчера», «Сегодня»: раскрыт ${A.al.focus}`);
  s.reply = () => ({ status: "skipped", count: 0, need: 3, undo: 906 });
  await tap(H2, "skip");
  check(row(H2).res?.s === "skipped" && A.al.pick === "p:21" && A.al.focus === "h:4:2026-12-07" && onRow() === "h:4:2026-12-07", `выбор дня на другой вкладке, действие: раскрыт ${A.al.focus}, а не следующий`);
  s.data = { ...s.data, habits: s.data.habits.map((h) => (h.id === 4 ? { ...h, status: "done", count: 1 } : h)) };
  await sync("p5");
  check(row("h:4:2026-12-07").res?.ext && A.al.pick === "p:21" && A.al.focus === "p:20" && onRow() === "p:20", `выбор дня на другой вкладке, отметка с телефона: раскрыт ${A.al.focus}`);
  tap("p:20");
  check(A.al.focus === null && onRow() === null, "выбор дня на другой вкладке не дал свернуть ряд");
  tap("p:20");
  check(A.al.focus === "p:20", "выбор дня на другой вкладке не дал раскрыть ряд");
  tab("y");
  check(A.al.pick === "p:21" && A.al.focus === "p:21" && onRow() === "p:21" && /День выбирается в облачке/.test(page), `вернулись к выбору дня: раскрыт ${A.al.focus}`);
  tap(H3);
  check(A.al.focus === "p:21", "щелчок по ряду во время выбора дня на этой вкладке сдвинул раскрытие");
  bubbleHidden = true;
  s.lpClose({ quiet: true });
  // 18.4. Вкладки: первый неразобранный; вкладка помнит свой ряд; свернули щелчком и ушли — по возвращении снова первый.
  setup();
  A.open(); await flush();
  tap(H1);
  tab("t");
  check(A.al.tab === "t" && A.al.focus === H2 && onRow() === H2, `«Сегодня»: раскрыт ${A.al.focus}, а не первый ряд`);
  tap("p:20");
  tab("y");
  check(A.al.focus === H1 && onRow() === H1, `вернулись во «Вчера»: раскрыт ${A.al.focus}, а не свой ряд`);
  tab("y");
  check(A.al.focus === H1, "щелчок по открытой вкладке сдвинул раскрытие");
  tab("t");
  check(A.al.focus === "p:20" && onRow() === "p:20", `вернулись в «Сегодня»: раскрыт ${A.al.focus}, а не свой ряд`);
  tap("p:20");
  check(A.al.focus === null && onRow() === null, "щелчок по раскрытому ряду не свернул его");
  tab("t");
  check(A.al.focus === null && onRow() === null, "щелчок по открытой вкладке раскрыл свёрнутый ряд");
  // Пока на «Сегодня», запомненный ряд «Вчера» отметили с телефона — по возвращении раскрыт следующий ниже него.
  habitY(1, "done");
  await sync("v1");
  check(A.al.focus === null, "сверка раскрыла ряд после свёртки щелчком");
  tab("y");
  check(row(H1).res?.ext && A.al.focus === "p:21" && onRow() === "p:21", `запомненный ряд разобран с телефона: раскрыт ${A.al.focus}`);
  tab("t");
  check(A.al.focus === H2 && onRow() === H2, `после свёртки щелчком и смены вкладки раскрыт ${A.al.focus}, а не первый`);
  s.lpClose({ quiet: true });
  // Ответ пришёл, когда уже ушли на другую вкладку и свернули там ряд: её раскрытие не трогается; вернулись — следующий ниже.
  setup();
  A.open(); await flush();
  s.reply = () => ({ status: "skipped", count: 0, need: 1, undo: 905 });
  const late = tap(H3, "skip"); // запрос в пути
  tab("t");
  check(A.al.focus === H2, "«Сегодня» во время запроса: раскрыт не первый ряд");
  tap(H2); // свернули щелчком
  await late; await flush();
  check(row(H3).res && A.al.tab === "t" && A.al.focus === null && onRow() === null, `ответ после смены вкладки раскрыл ряд: ${A.al.focus}`);
  tab("y");
  check(A.al.focus === H1 && onRow() === H1, `вернулись во «Вчера» после действия: раскрыт ${A.al.focus}, а не следующий ниже`);
  s.lpClose({ quiet: true });
  // 18.5. Свернули щелчком: сверка, новое письмо и отметка с телефона не раскрывают; своё действие — раскрывает следующий.
  setup();
  s.yPlans.push({ id: 22, title: "Обед", time: "15:00", end_time: null, date_iso: Y, status: "active" });
  A.open(); await flush();
  s.reply = () => ({ status: "done", count: 1, need: 1, undo: 904 });
  tap(H3);
  check(A.al.focus === null && onRow() === null, "свёртка щелчком не сработала");
  await sync("c1");
  addN({ id: 7, text: "⏰ Пора: 15:00 — Обед", buttons: [], kind: "plan" }, at(Y, 15));
  await sync("c2");
  check(row("p:22") && A.al.focus === null, "новое письмо раскрыло ряд после свёртки щелчком");
  habitY(3, "done");
  await sync("c3");
  check(row(H3).res?.ext && A.al.focus === null && onRow() === null, "отметка с телефона раскрыла ряд после свёртки щелчком");
  await tap(H1, "mark");
  check(A.al.focus === "p:21" && onRow() === "p:21", `действие после свёртки: раскрыт ${A.al.focus}, а не следующий ниже`);
  s.lpClose({ quiet: true });
  // 18.6. Отметили в другом месте: раскрытый ряд стал «с телефона» — раскрыт следующий ниже; чужой ряд и новое письмо — не двигают.
  setup();
  s.yPlans.push({ id: 22, title: "Обед", time: "09:00", end_time: null, date_iso: Y, status: "active" });
  A.open(); await flush();
  habitY(3, "done");
  await sync("s1");
  check(row(H3).res?.ext && A.al.focus === H1 && onRow() === H1 && /с телефона/.test(page), `раскрытый ряд отметили с телефона: раскрыт ${A.al.focus}`);
  s.data = { ...s.data, tasks: [s.data.tasks[1]], done_today: [{ id: 10, title: "Отчёт" }] };
  await sync("s2");
  check(row("t:10").res?.ext && A.al.focus === H1, "отметка чужого ряда с телефона сдвинула раскрытие");
  addN({ id: 7, text: "⏰ Пора: 09:00 — Обед", buttons: [], kind: "plan" }, at(Y, 9));
  await sync("s3");
  check(row("p:22") && A.al.focus === H1 && onRow() === H1, "новое письмо сдвинуло раскрытие");
  await sync("s4");
  check(A.al.focus === H1 && cnt.say === 0, "повторная сверка сдвинула раскрытие или Рина заговорила");
  // 409: раскрытый ряд уже поменяли в другом месте — он перечитан, раскрыт следующий.
  habitY(1, "skipped");
  s.reply = () => { throw Object.assign(new Error("Эту привычку уже поменяли в другом месте — показываю, как сейчас."), { status: 409 }); };
  await tap(H1, "mark");
  check(row(H1).res?.ext && A.al.focus === "p:22" && onRow() === "p:22", `409 на раскрытом ряду: раскрыт ${A.al.focus}`);
  // Нет связи — ряд остаётся раскрытым.
  s.reply = () => { throw new Error("нет связи с сервером"); };
  await tap("p:22", "mark");
  check(row("p:22").err && A.al.focus === "p:22" && onRow() === "p:22", "ошибка связи увела раскрытие с ряда");
  s.lpClose({ quiet: true });
  // 18.7. Полночь: раскрытый ряд «Сегодня» уезжает во «Вчера» раскрытым; раскрытый ряд старого «Вчера» ушёл — первый неразобранный.
  const midnight = async (j) => {
    s.data = { ...s.data, day: "2026-12-08", habits: [], habits_yesterday: [{ id: 2, title: "Вода", need: 3, status: null, count: 1, auto: false }], events: [] };
    s.yPlans = [{ id: 20, title: "Врач", time: "23:30", date_iso: T, status: "active" }];
    await sync(j);
  };
  setup();
  A.open(); await flush();
  tab("t");
  tap("p:20");
  await midnight("n1");
  check(A.al.tab === "y" && row("p:20")?.tab === "y" && A.al.focus === "p:20" && onRow() === "p:20", `полночь: раскрытие ушло с ряда (${A.al.focus})`);
  s.lpClose({ quiet: true });
  setup();
  A.open(); await flush();
  check(A.al.focus === H3, "перед полуночью раскрыт не первый ряд");
  await midnight("n2");
  check(!row(H3) && A.al.focus === H2 && onRow() === H2, `полночь: раскрытый ряд ушёл, раскрыт ${A.al.focus}, а не первый неразобранный`);
  s.lpClose({ quiet: true });
  setup();
  A.open(); await flush();
  tap("t:10");
  await midnight("n3");
  check(row("t:10")?.tab === "y" && A.al.focus === "t:10" && onRow() === "t:10", `полночь: раскрытый хвост свернулся (${A.al.focus})`);
  s.lpClose({ quiet: true });
  // 18.8. На вкладке было нечего разбирать, появился неразобранный ряд — раскрыт первый; после свёртки щелчком — нет.
  const allY = async () => {
    s.reply = (_m, url) => (/habits\/\d+\/mark/.test(url) ? { status: "done", count: 1, need: 1, undo: 907 } : { undo: 908 });
    for (const k of [H3, H1, "p:21", "t:10"]) await tap(k, "mark");
  };
  // Новое письмо.
  setup();
  s.yPlans.push({ id: 22, title: "Обед", time: "15:00", end_time: null, date_iso: Y, status: "active" });
  A.open(); await flush();
  await allY();
  check(A.al.focus === null && A.al.shut === false && /Здесь всё разобрано/.test(page), "«Вчера» не разобрана целиком");
  await sync("i0");
  check(A.al.focus === null, "сверка без новых рядов что-то раскрыла");
  addN({ id: 7, text: "⏰ Пора: 15:00 — Обед", buttons: [], kind: "plan" }, at(Y, 15));
  await sync("i1");
  check(row("p:22") && A.al.focus === "p:22" && onRow() === "p:22", `всё было разобрано, пришло письмо: раскрыт ${A.al.focus}`);
  s.lpClose({ quiet: true });
  // Полночь: на «Вчера» всё разобрано — раскрыт первый неразобранный из бывшего «Сегодня».
  setup();
  A.open(); await flush();
  await allY();
  await midnight("i2");
  check(A.al.tab === "y" && A.al.focus === H2 && onRow() === H2, `полночь после полного разбора «Вчера»: раскрыт ${A.al.focus}`);
  s.lpClose({ quiet: true });
  setup();
  // Свернули щелчком на «Вчера», полночь сменила её целиком — свёртка снята, раскрыт первый; на «Сегодня» те же ряды
  // переезжают — свёртка остаётся.
  A.open(); await flush();
  tap(H3);
  await midnight("i3");
  check(A.al.shut === false && A.al.focus === H2 && onRow() === H2, `полночь после свёртки на «Вчера»: раскрыт ${A.al.focus}`);
  s.lpClose({ quiet: true });
  setup();
  A.open(); await flush();
  tab("t");
  tap(H2);
  await midnight("i4");
  check(A.al.tab === "y" && A.al.shut === true && A.al.focus === null && onRow() === null, `полночь после свёртки на «Сегодня» раскрыла ряд: ${A.al.focus}`);
  s.lpClose({ quiet: true });
  setup();
  // Свернули щелчком, всё отметили с телефона, пришло новое письмо — не раскрыто.
  s.yPlans.push({ id: 22, title: "Обед", time: "15:00", end_time: null, date_iso: Y, status: "active" });
  A.open(); await flush();
  tap(H3);
  habitY(3, "done"); habitY(1, "done");
  s.data = { ...s.data, tasks: [s.data.tasks[1]], done_today: [{ id: 10, title: "Отчёт" }] };
  s.yPlans[0].status = "done";
  s.farPlans.clear();
  await sync("i5");
  check(!A.al.rows.some((r) => r.tab === "y" && !r.res) && A.al.focus === null, "с телефона разобрано не всё «Вчера»");
  addN({ id: 7, text: "⏰ Пора: 15:00 — Обед", buttons: [], kind: "plan" }, at(Y, 15));
  await sync("i6");
  check(row("p:22") && !row("p:22").res && A.al.focus === null && onRow() === null, `после свёртки щелчком новое письмо раскрыло ряд: ${A.al.focus}`);
  s.lpClose({ quiet: true });
  setup(); // день снова 7 декабря

  // 19. Решения 83 и 97: «Прочитать все» внизу панели справа.
  check(/\.al-foot\s*\{[^}]*justify-content:\s*flex-end\b/.test(read("renderer/style.css")), "«Прочитать все» должна быть справа");
  const timers = [];
  const realSet = s.setTimeout, realClear = s.clearTimeout;
  s.setTimeout = (fn, ms) => { timers.push({ fn, ms, off: false }); return timers.length; };
  s.clearTimeout = (id) => { if (timers[id - 1]) timers[id - 1].off = true; };
  const live = () => timers.filter((t) => !t.off);
  const fire = () => { const t = live()[0]; t.off = true; t.fn(); };
  const only = (sel) => click({ target: { closest: (q2) => (q2 === sel ? {} : null) } });
  const sweep = () => only("[data-alall]"), back = () => only("[data-alback]");
  const keysOf = (k) => A.al.rows.filter((r) => r.tab === k).map((r) => r.key).join(" ");
  const mail = () => A.inbox.map((x) => x.id).join(",");
  const badge = () => { A.drawInbox(); const b = box.kids.find((k) => k.dataset.group === "alarm"); return b ? b.badge.textContent : null; };
  const hasAll = () => /data-alall/.test(page), hasBack = () => /data-alback/.test(page);
  const topClose = () => head.includes("lp-x") && !page.includes("al-close");
  const footClose = () => !head.includes("lp-x") && /data-alback[^>]*>↩ Вернуть<\/button><button[^>]*lp-x al-close[^>]*>Закрыть<svg class="al-countdown"/.test(page);
  const alOpenAny = () => A.al.rows.some((r) => !r.res);
  box.kids = [];
  A.open(); await flush();
  // Видна при двух и больше неразобранных; подсказка честная; на «Сегодня» с одним неразобранным — нет.
  check(hasAll() && !hasBack() && /class="al-foot"><button type="button" class="al-all" data-alall title="Прочитать все напоминания на этой вкладке без отметки задач и привычек" aria-label="Прочитать все напоминания на этой вкладке без отметки задач и привычек">Прочитать все<\/button>/.test(page), "«Прочитать все» нет внизу панели или подсказка не та");
  check(page.indexOf("al-foot") > page.lastIndexOf("data-alrow"), "«Прочитать все» не под рядами");
  tab("t");
  check(hasAll(), "на «Сегодня» с двумя неразобранными нет «Прочитать все»");
  await tap("p:20", "mark");
  check(!hasAll() && tabN("t") === 1, "при одном неразобранном ряде «Прочитать все» видна");
  tab("y");
  // Пока выбирается день переноса ряда этой вкладки — кнопки нет, и щелчок по ней (старая разметка) ничего не убирает.
  bubbleHidden = false;
  await tap("t:10", "move");
  check(!hasAll(), "при выборе дня переноса «Прочитать все» видна");
  sweep();
  check(keysOf("y").split(" ").length === 4 && !A.al.swept, "при выборе дня переноса «Прочитать все» сработала");
  tab("t"); tab("y");
  asked.back(); bubbleHidden = true;
  check(hasAll(), "после «← Назад» «Прочитать все» не вернулась");
  // Ряд с итогом остаётся; убираются только неразобранные; в базу ничего не уходит.
  s.reply = (_m, url) => (/habits\/1\/mark/.test(url) ? { status: "done", count: 1, need: 1, undo: 901 } : { undo: 902 });
  await tap(H1, "mark");
  const order0 = keysOf("y"), mail0 = mail(), focus0 = A.al.focus, calls0 = calls.length, say0 = cnt.say;
  check(A.alarmN() === 7 && badge() === 7, `до «Прочитать все» под ⏰ не 7: ${A.alarmN()} / ${badge()}`);
  check(focus0 === "t:10", `перед «Прочитать все» раскрыт не ряд, у которого выбирали день: ${focus0}`);
  sweep();
  check(keysOf("y") === H1 && row(H1).res?.s === "done", `после «Прочитать все» во «Вчера» не один ряд с итогом: ${keysOf("y")}`);
  check(calls.length === calls0 && cnt.say === say0 && !s.__reactEv, "«Прочитать все» что-то отметила в базе или Рина заговорила");
  check(mail() === "1,2,4,6" && JSON.stringify(A.hidden) === '["10:2026-12-05"]', `письма или хвост не погашены: ${mail()} ${JSON.stringify(A.hidden)}`);
  check(JSON.parse(store["maid.tailsHidden"]).length === 1 && JSON.parse(store["maid.inbox"]).length === 4, "погашенное не сохранено (после перезапуска всплывёт)");
  check(A.alarmN() === 4 && badge() === 4 && tabN("y") === 0 && tabN("t") === 1, `число у ⏰ или счётчик вкладки не упали: ${A.alarmN()} / ${tabN("y")}`);
  check(/Прочитано: 3/.test(page) && footClose() && !hasAll(), "после чтения нет счётчика, возврата слева и закрытия с кольцом справа");
  check(!/Здесь пусто|Здесь всё разобрано/.test(page), "после «Прочитать все» у вкладки два сообщения об итоге");
  check(A.al.focus === null && onRow() === null, "после «Прочитать все» что-то раскрыто");
  check(live().length === 1 && live()[0].ms === 3000, "«Вернуть» живёт не 3 секунды");
  check(A.al.ses.gone.size === 3 && A.al.ses.ids.length === 6, "убранное не записано в сессию как неразобранное");
  // Сверка, отметка с телефона на другой вкладке и смена вкладки убранное не возвращают; на другой вкладке «Прочитано» нет.
  await sync("s1");
  check(footClose(), "при сверке на той же вкладке потеряли кнопку закрытия");
  tab("t");
  check(topClose() && !hasBack() && !hasAll(), "на «Сегодня» (один ряд) нужна только кнопка закрытия в шапке");
  tab("y");
  check(keysOf("y") === H1 && hasBack() && A.alarmN() === 4, "сверка или смена вкладки вернули убранное либо сломали «Вернуть»");
  // «↩ Вернуть»: прежние места, письма в прежнем порядке, хвост снова виден, раскрыт прежний ряд, Рина молчит.
  back();
  check(keysOf("y") === order0 && mail() === mail0 && A.hidden.length === 0, `«Вернуть»: не те места: ${keysOf("y")} | ${mail()}`);
  check(A.alarmN() === 7 && badge() === 7 && tabN("y") === 3, "«Вернуть» не вернула число у ⏰");
  check(A.al.focus === focus0 && onRow() === focus0 && hasAll() && !hasBack() && !A.al.swept, `после «Вернуть» раскрыт не прежний ряд или кнопка не вернулась: ${A.al.focus}`);
  check(A.al.ses.gone.size === 0 && live().length === 0 && cnt.say === say0 && calls.length === calls0, "«Вернуть»: убранное осталось в сессии, таймер жив или ушёл запрос");
  check(JSON.parse(store["maid.tailsHidden"]).length === 0 && JSON.parse(store["maid.inbox"]).length === 6, "возвращённое не сохранено");
  check(topClose() && !/Здесь пусто/.test(page), "после «Вернуть» не восстановились шапка и список");
  // Переключение вкладок отменяет закрытие. Через 3 с «Прочитано» уходит, старая «Вернуть» ничего не делает.
  sweep();
  check(footClose(), "нет отсчёта у кнопки «Закрыть»");
  tab("t"); tab("y");
  check(topClose() && hasBack() && !/al-countdown/.test(head + page), "переход к другим делам не остановил закрытие");
  fire();
  check(!A.al.swept && !hasBack() && !hasAll() && /Здесь пусто/.test(page), "через 3 с «Прочитано · Вернуть» не ушла");
  back();
  check(keysOf("y") === H1 && A.alarmN() === 4, "«Вернуть» сработала после 3 секунд");
  s.yPlans.push({ id: 22, title: "Обед", time: "15:00", end_time: null, date_iso: Y, status: "active" });
  addN({ id: 7, text: "⏰ Пора: 15:00 — Обед", buttons: [], kind: "plan" }, at(Y, 15));
  s.farPlans.clear();
  await sync("s2");
  check(keysOf("y") === `${H1} p:22` && A.al.focus === "p:22", `новое письмо после «Прочитать все» не встало одно или не раскрыто: ${keysOf("y")} / ${A.al.focus}`);
  // Итог смешанного разбора с прочтением не отправляет к уже скрытым напоминаниям.
  s.yPlans[1].status = "done"; s.farPlans.clear();
  await sync("s3");
  check(row("p:22").res?.ext, "новый план, отмеченный с телефона, не сверился");
  tab("t");
  s.reply = () => ({ status: "skipped", count: 0, need: 3, undo: 905 });
  await tap(H2, "skip");
  check(!alOpenAny(), "к закрытию остались неразобранные ряды");
  said.length = 0; cnt.say = 0;
  s.lpClose({ user: true });
  check(cnt.say === 1 && readLine(said[0][0]), `убранное посчитано разобранным: ${said[0]?.[0]}`);
  // Повторное открытие и запасной список: убранного нет.
  A.open(); await flush();
  check(!A.al.rows.some((r) => !r.res) && A.alarmN() === 0, `после повторного открытия убранное всплыло: ${A.al.rows.map((r) => r.key)}`);
  s.lpClose({ quiet: true });
  // Нажимали только «Прочитать все» — при закрытии Рина подтверждает прочтение.
  setup();
  A.open(); await flush();
  sweep(); tab("t"); sweep();
  check(!alOpenAny() && A.al.ses.gone.size === 6 && A.al.swept?.tab === "t" && live().length === 1, "вторая вкладка: «Прочитать все» не убрала или прежняя «Вернуть» жива");
  tab("y");
  check(!hasBack(), "после «Прочитать все» на другой вкладке прежнюю ещё можно вернуть");
  tab("t"); back();
  check(keysOf("t") === `${H2} p:20` && keysOf("y") === "" && A.al.ses.gone.size === 4, "«Вернуть» вернула не свою вкладку");
  sweep();
  said.length = 0; cnt.say = 0;
  s.lpClose({ user: true });
  check(cnt.say === 1 && readLine(said[0][0]), `только «Прочитать все» — нет подтверждения: ${said[0]?.[0]}`);
  check(live().length === 0, "панель закрыли — таймер «Вернуть» жив");
  // alSummary напрямую: после прочтения учитывает, остались ли другие напоминания.
  const sesG = (ids, acts, gone) => ({ ids, acts, mv: new Set(), del: new Set(), gone: new Map(gone.map((k) => [k, { tab: "y", k: "h", day: Y }])) });
  check(readLine(A.alSummary(sesG(["a", "b"], 1, ["b"]), [{ key: "a", res: { s: "done" } }])), "убранное: сказано «всё разобрано»");
  check(readLine(A.alSummary(sesG(["a", "b"], 0, ["a", "b"]), [])), "не подтвердила прочтение");
  check(readLine(A.alSummary(sesG(["a", "b"], 0, ["b"]), [{ key: "a" }]), true), "не упомянула другие напоминания");
  // Одна запись — много копий: за 3 секунды привычку и задачу отметили в другом месте — возвращаются с итогом «с телефона».
  setup();
  A.open(); await flush();
  sweep();
  habitY(3, "done");
  s.data = { ...s.data, tasks: [s.data.tasks[1]], done_today: [{ id: 10, title: "Отчёт" }] };
  await sync("s4");
  check(keysOf("y") === "" && hasBack(), "отметка в другом месте вернула убранное или сняла «Вернуть»");
  const callsX = calls.length;
  back();
  check(row(H3)?.res?.ext && row(H3).res.s === "done" && row("t:10")?.res?.ext && !row(H1).res && !row("p:21").res, "отмеченное в другом месте вернулось неразобранным");
  check(/с телефона/.test(page) && tabN("y") === 2 && A.al.focus === H1 && calls.length === callsX, `после «Вернуть» счётчик, раскрытие или запросы не те: ${tabN("y")} / ${A.al.focus}`);
  check(A.hidden.length === 0, "хвост, которого уже нет, остался скрытым");
  s.lpClose({ quiet: true });
  check(!A.inbox.some((x) => x.id === 3), "письмо привычки, отмеченной в другом месте, вернулось в ящик насовсем");
  // За 3 секунды пришло новое письмо о той же привычке — после «Вернуть» ряд один.
  setup();
  A.open(); await flush();
  sweep();
  addN(q(8, Y, 3), at(Y, 23));
  await sync("s5");
  check(keysOf("y") === H3 && A.al.ses.gone.size === 3 && A.al.focus === H3, `новое письмо о убранной привычке не встало рядом: ${keysOf("y")}`);
  back();
  check(A.al.rows.filter((r) => r.key === H3).length === 1 && row(H3).noticeIds.join() === "8,3" && keysOf("y").split(" ").length === 4, `после «Вернуть» ряд привычки двоится: ${keysOf("y")}`);
  check(A.al.ses.ids.filter((k) => k === H3).length === 1 && A.al.ses.gone.size === 0, "ряд посчитан в итоге дважды");
  // Свернули щелчком — «Вернуть» возвращает свёрнутым; ряд, занятый запросом, не убирается.
  tap(A.al.focus);
  check(A.al.focus === null && A.al.shut === true, "ряд не свернулся");
  sweep(); back();
  check(A.al.focus === null && A.al.shut === true && onRow() === null, "«Вернуть» раскрыла свёрнутое щелчком");
  let free;
  s.reply = () => new Promise((ok) => { free = () => ok({ undo: 903 }); });
  const slow = tap("t:10", "mark");
  sweep();
  check(keysOf("y") === "t:10" && A.al.swept.rows.length === 3 && /Прочитано: 3/.test(page), "занятый запросом ряд убран");
  free(); await slow;
  check(row("t:10").res?.s === "done" && hasBack(), "ответ на запрос после «Прочитать все» потерялся");
  back();
  check(keysOf("y").split(" ").length === 4 && tabN("y") === 3, "«Вернуть» после ответа запроса вернула не всё");
  s.lpClose({ quiet: true });
  // Полночь за 3 секунды: «Вернуть» уходит (вкладки сменились), убранное со старого «Вчера» — из итога, сегодняшнее — остаётся.
  setup();
  A.open(); await flush();
  sweep(); tab("t"); sweep();
  await midnight("s6");
  check(!A.al.swept && !hasBack() && live().length === 0, "после полуночи «Вернуть» осталась");
  check([...A.al.ses.gone.keys()].sort().join(" ") === `${H2} p:20 t:10` && [...A.al.ses.gone.values()].every((g) => g.tab === "y") && A.al.ses.ids.length === 4, `полночь: убранное в итоге не то: ${[...A.al.ses.gone.keys()]}`);
  check(A.al.rows.map((r) => r.key).join() === "t:11", `полночь вернула убранное (должен быть один новый хвост): ${A.al.rows.map((r) => r.key)}`);
  s.lpClose({ quiet: true });
  setup();
  // Задача после переноса и сверки остаётся только в исходной вкладке с итогом.
  A.open(); await flush();
  s.reply = () => ({ undo: 904 });
  await tap("t:10", "move");
  await asked.go(T);
  s.data.tasks[0].due_date = T;
  await sync("s7");
  tab("t");
  check(keysOf("t") === `${H2} p:20` && row("t:10").res?.s === "moved" && !/Отчёт/.test(page), "повторный вопрос о задаче после переноса");
  sweep();
  check(A.al.ses.gone.size === 2 && A.hidden.join() === H2, "перенос попал в «Прочитать все» вкладки «Сегодня»");
  tab("y");
  await tap("t:10", "undo");
  s.data.tasks[0].due_date = "2026-12-05";
  tab("t"); back();
  check(keysOf("t") === `${H2} p:20` && !row("t:10").res && tabN("y") === 4, "отмены изменили состав вкладок");
  tab("y");
  await tap("t:10", "move");
  await asked.go(T);
  s.data.tasks[0].due_date = T;
  s.lpClose({ quiet: true });
  A.open(); await flush();
  check(!row("t:10") && tabN("t") === 2, "задача со сроком сегодня вернулась в напоминания");
  s.lpClose({ quiet: true });
  s.data = { ...s.data, day: "2026-12-08", habits: [], habits_yesterday: [], events: [] };
  check(A.tails() === "10,11", "на следующий день просроченную задачу не показали");
  A.open(); await flush();
  check(row("t:10")?.tab === "y" && !row("t:10").res, "назавтра задачи нет в панели");
  s.lpClose({ quiet: true });

  // При открытии не спрашиваем отмеченные и пропущенные вручную, даже если сегодня другой набор.
  setup();
  habitY(3, "done");
  s.yPlans[0].status = "done";
  s.data.habits[1].status = "skipped";
  A.open(); await flush();
  check(keysOf("y") === `${H1} t:10` && keysOf("t") === "p:20", "вернулись уже разобранные вопросы или потерян автоматический пропуск");
  check(mail() === "1,2,6" && A.al.ses.ids.length === 3, "устаревшие вопросы остались в ящике или в итоге");
  s.data.habits[0].status = "done";
  await sync("answered-today");
  check(!row(H1).res && tabN("y") === 2, "сегодняшняя отметка закрыла вчерашний вопрос");
  s.lpClose({ quiet: true });

  // Сегодня достаточно отметить текущий повтор. Следующий приходит отдельным письмом в свой час.
  setup();
  const timed = (id, repeat) => ({ ...q(id, T, 2), buttons: [{ data: `habit:2:${T}:done:r${repeat}` }] });
  A.inbox.find((n) => n.id === 4).buttons = timed(4, 2).buttons;
  A.open(); await flush(); tab("t");
  s.reply = () => ({ status: null, count: 2, need: 3, undo: 102 });
  await tap(H2, "mark");
  check(row(H2).res?.s === "partial" && tabN("t") === 1 && /2 из 3/.test(rowTop(H2)), "второй повтор не закрыл свой вопрос");
  s.reply = () => ({ status: null, count: 1, need: 3 });
  await tap(H2, "undo");
  check(!row(H2).res && row(H2).count === 1, "отмену повтора потеряли");
  row(H2).hold = 0;
  s.data.habits[1].count = 2;
  await sync("second-elsewhere");
  check(row(H2).res?.ext && tabN("t") === 1, "отметка 2/3 с телефона не убрала вопрос");
  addN(timed(400, 3), at(T, 21));
  await sync("third-time");
  check(!row(H2).res && row(H2).repeat === 3 && tabN("t") === 2, "следующее письмо не открыло строку");
  s.lpClose({ quiet: true });

  // В частично разобранном письме скрываются только получившие ответ и перешедшие на своё время.
  setup();
  s.data.habit_groups = [{ id: 8, remind: "together", due: true, members: [4, 5, 6, 7], left: [5, 6, 7] }];
  for (const id of [4, 5, 6, 7]) s.data.habits.push({ id, title: `Шаг ${id}`, status: id === 4 ? "done" : null, group_id: 8, in_letter: id !== 5 });
  addN({ id: 8, kind: "habit", text: "Утро", buttons: [
    { data: `hgroup:8:${T}:done` }, ...[4, 5, 6, 7].map((id) => q(8, T, id).buttons[0]),
  ] }, at(T, 9));
  A.open(); await flush();
  const groupRows = () => A.al.rows.filter((r) => r.noticeIds.includes(8) && !r.res);
  check(groupRows().map((r) => r.id).sort().join() === "6,7", "письмо снова спросило про отмеченную или отдельную привычку");
  s.data.habit_groups[0].over = true;
  await sync("group-closed");
  check(!groupRows().length && tabN("t") === 2, "после зачёта группы остались вопросы из общего письма");
  s.lpClose({ quiet: true });

  // Поменялся только вчерашний план, сегодняшняя сводка осталась прежней.
  setup();
  A.open(); await flush();
  s.yPlans = [];
  s.daySyncSeen = "plan-closed";
  tick(); await flush();
  check(row("p:21")?.res?.ext && tabN("y") === 3, "вчерашний план не сверился после отметки с другого устройства");
  s.lpClose({ quiet: true });

  // Одна запись — много копий после 3 с: убранное отметили, удалили, перенесли в другом месте — в итоге оно разобрано.
  setup();
  A.open(); await flush();
  s.reply = (_m, url) => (/habits\/1\/mark/.test(url) ? { status: "done", count: 1, need: 1, undo: 901 } : /habits\/2/.test(url) ? { status: "skipped", count: 0, need: 3, undo: 905 } : { undo: 902 });
  await tap(H1, "mark");
  sweep(); tab("t"); tab("y"); fire();
  check(A.al.ses.gone.size === 3 && /Здесь пусто/.test(page), "три ряда не убраны");
  habitY(3, "done");
  await sync("s10");
  check(A.al.ses.gone.size === 2 && !A.al.ses.gone.has(H3) && keysOf("y") === H1 && /Здесь пусто/.test(page), "убранная привычка, отмеченная в другом месте, осталась неразобранной (или вернулась в панель)");
  s.data = { ...s.data, tasks: [s.data.tasks[1]], done_today: [{ id: 10, title: "Отчёт" }] };
  s.yPlans[0].status = "cancelled"; s.farPlans.clear();
  await sync("s11");
  check(A.al.ses.gone.size === 0 && keysOf("y") === H1 && A.al.ses.ids.length === 6, `убранные задача и план, закрытые в другом месте, остались в остатке: ${[...A.al.ses.gone.keys()]}`);
  check(/Здесь всё разобрано/.test(page) && !/Здесь пусто/.test(page), "всё убранное отмечено, а вкладка говорит «Здесь пусто»");
  tab("t");
  await tap(H2, "skip"); await tap("p:20", "mark");
  said.length = 0; cnt.say = 0;
  s.lpClose({ user: true });
  check(cnt.say === 1 && /^Отлично, всё разобрано/.test(said[0][0]), `убранное, отмеченное в другом месте, не посчитано разобранным: ${said[0]?.[0]}`);
  // То же без сверки: отметили прямо перед закрытием (задачу перенесли, привычку отметили; план не трогали — он в остатке).
  setup();
  A.open(); await flush();
  await tap(H1, "mark");
  sweep(); tab("t"); tab("y"); fire();
  habitY(3, "skipped");
  s.data = { ...s.data, tasks: [{ ...s.data.tasks[0], due_date: "2026-12-20" }, s.data.tasks[1]] };
  said.length = 0; cnt.say = 0;
  s.lpClose({ user: true });
  check(readLine(said[0]?.[0], true), `закрытие не сверило убранное: ${said[0]?.[0]}`);

  // Свёртка щелчком и «Вернуть» (решение 82): за 3 с сменили вкладку — свёртка снята, раскрыт первый неразобранный.
  setup();
  A.open(); await flush();
  const firstY = keysOf("y").split(" ")[0];
  tap(A.al.focus);
  check(A.al.shut === true, "ряд не свернулся");
  sweep(); tab("t"); tab("y"); back();
  check(A.al.shut === false && A.al.focus === firstY && onRow() === firstY, `«Вернуть» после смены вкладки вернула свёртку: ${A.al.focus}`);
  // За 3 с пришёл ряд, его свернули щелчком — «Вернуть» его не раскрывает; раскрыли руками другой — он и остаётся.
  sweep();
  addN(q(8, Y, 3), at(Y, 23));
  await sync("s12");
  check(A.al.focus === H3, "новое письмо после «Прочитать все» не раскрыто");
  tap(H3);
  check(A.al.focus === null && A.al.shut === true, "пришедший ряд не свернулся");
  back();
  check(A.al.focus === null && A.al.shut === true && onRow() === null, `«Вернуть» раскрыла свёрнутое за 3 с щелчком: ${A.al.focus}`);
  tap("t:10");
  sweep();
  addN(q(9, Y, 3), at(Y, 23));
  await sync("s13");
  tap(H3); tap(H3);
  check(A.al.focus === H3 && A.al.shut === false, "ряд не раскрылся щелчком");
  back();
  check(A.al.focus === H3 && onRow() === H3, `«Вернуть» увела раскрытие с ряда, раскрытого руками: ${A.al.focus}`);
  // Свернули, «Прочитать все» при занятом ряду, ответ пришёл (ряд разобран своим нажатием) — «Вернуть» раскрывает первый.
  tap(H3);
  let free2;
  s.reply = () => new Promise((ok) => { free2 = () => ok({ undo: 910 }); });
  const slow5 = tap("t:10", "mark");
  sweep();
  free2(); await slow5;
  back();
  check(A.al.shut === false && A.al.focus === keysOf("y").split(" ")[0] && onRow() === A.al.focus, `после своего нажатия «Вернуть» вернула свёртку: ${A.al.focus}`);
  s.lpClose({ quiet: true });

  // Прочтение работает и под свёрнутой карточкой. Отмена возвращает ту же просрочку и её позу.
  setup();
  s.collapsed = true;
  const mood = () => vm.runInContext("dueMood", s);
  vm.runInContext("tickDue()", s);
  check(mood() === "angry", "просрочка ещё не прочитана, а Рина уже спокойна");
  A.open(); await flush();
  ringDuration = null;
  sweep();
  const oldSweep = live()[0];
  check(ringDuration === oldSweep.ms, "круг у крестика не совпал с таймером «Вернуть»");
  check(oldSweep.ms === 3000 && mood() === "" && A.al.swept.close && !cnt.say, "чтение не убрало злость сразу или не оставило 3 секунды на отмену");
  back(); oldSweep.fn();
  check(mood() === "angry" && s.lp && !cnt.say && !live().length, "после возврата просрочки поза или таймер не восстановились");
  sweep(); fire();
  check(!s.lp && !A.al && cnt.say === 1 && readLine(said[0]?.[0], true) && said[0]?.[1].stay, "в свёрнутом виде нет автозакрытия и реплики об оставшейся вкладке");
  check(!calls.length && mood() === "" && badge() === 2 && A.alarmN() === 2, "прочитали одну вкладку, а пропала другая, изменилась база или вернулась злость");
  A.open(); await flush();
  check(A.al.tab === "t" && tabN("t") === 2 && !tabN("y"), "оставшиеся напоминания недоступны под ⏰");
  sweep(); fire();
  check(!s.lp && !A.al && cnt.say === 2 && readLine(said[1]?.[0]) && !A.alarmN(), "после прочтения последней вкладки нет автозакрытия или неверный итог");
  vm.runInContext("inboxTidy(); tickDue();", s);
  check(!mood() && !A.alarmN(), "прочитанная просрочка вернулась после обновления");
  s.data.tasks[0].due_date = Y;
  vm.runInContext("inboxTidy(); tickDue();", s);
  check(mood() === "angry" && A.alarmN() === 1, "новый просроченный срок не вернул напоминание и позу");
  s.collapsed = false;

  setup();
  A.open(); await flush();
  sweep();
  check(A.inboxAdd(q(78, T, 1)) && topClose() && hasBack() && !/al-countdown/.test(head + page), "новое письмо на другой вкладке не остановило закрытие");
  fire();
  check(s.lp && !cnt.say && tabN("t") === 3 && !hasBack(), "после нового письма старая отмена осталась или панель закрылась");
  s.lpClose({ quiet: true });

  // Магний 1/2 без исходного письма. День, норма и seen берутся из вчерашнего снимка, а не из сегодняшнего.
  setup();
  vm.runInContext("inbox = []", s);
  s.data.tasks = [];
  s.data.habits = [{ id: 2, title: "Магний", need: 2, count: 0, status: null }];
  const partial = { id: 2, title: "Магний", need: 2, count: 1, status: null, auto: false };
  const yesterdayKey = `h:2:${Y}`;
  s.data.habits_yesterday = [partial, { ...partial, id: 3, count: 0 }, { ...partial, id: 4, count: 2, status: "done" },
    { ...partial, id: 5, quiet: 1 }, { ...partial, id: 6, status: "skipped" },
    { ...partial, id: 7, in_letter: true, group_id: 8 }, { ...partial, id: 8, count: 2, status: "done" }];
  s.data.habit_groups = [{ id: 8, members: [7, 8], need: 1, remind: "together" }];
  check(A.alarmN() === 1 && !A.inbox.length, "вчерашнее 1/2 не даёт значка без письма или включило тихие, пустые, закрытые");
  A.open(); await flush();
  check(A.al.tab === "y" && keysOf("y") === yesterdayKey && !tabN("t") && /1 из 2/.test(page) && /data-ring="1\/2"/.test(page), "вчерашний 1/2 не попал в панель");
  check(/data-al="minus" title="Останется 0 из 2">Снять одну отметку/.test(page), "у снятия повтора нет понятной подписи и результата");
  check(A.inboxAdd(q(93, Y, 2)) && A.alarmN() === 1 && keysOf("y") === yesterdayKey && row(yesterdayKey).noticeIds.join() === "93", "позднее письмо создало дубль или не связано с рядом");
  s.reply = () => ({ status: "done", count: 2, undo: 915 });
  await tap(yesterdayKey, "mark");
  check(calls[0]?.[2].day === Y && calls[0]?.[2].step === 1 && calls[0]?.[2].seen.count === 1 && calls[0]?.[2].seen.status === null && !s.data.habits[0].count, "отметили не тот день или не передали вчерашний счёт");
  partial.status = "done"; partial.count = 2;
  s.lpClose({ quiet: true });
  check(!A.alarmN(), "после добора нормы остался лишний будильник");
  partial.status = null; partial.count = 1;
  s.data.tasks = [{ id: 10, title: "Отчёт", due_date: Y }];
  A.open(); await flush();
  sweep();
  vm.runInContext("inboxTidy()", s);
  A.alRefresh();
  check(!A.alarmN() && !tabN("y") && A.hidden.includes(yesterdayKey), "прочитанное 1/2 вернулось из снимка");
  back();
  check(A.alarmN() === 2 && !A.hidden.length && row(yesterdayKey).count === 1, "отмена прочтения не вернула частичный повтор");
  partial.status = "done"; partial.count = 2;
  await sync("partial-phone");
  check(row(yesterdayKey).res?.ext && A.alarmN() === 1 && tabN("y") === 1, "добор с телефона не погасил вчерашний повтор");
  s.lpClose({ quiet: true });
  s.setTimeout = realSet; s.clearTimeout = realClear;
  setup(); // день снова 7 декабря

  // 20. Всё разобрано — панель закрывается сама через AL_DONE_MS с итогом; «↩» за это время — не закрывается.
  {
    setup();
    A.open(); await flush();
    const tq = [];
    s.setTimeout = (fn, ms) => { tq.push({ fn, ms, off: false }); return tq.length; };
    s.clearTimeout = (id) => { if (tq[id - 1]) tq[id - 1].off = true; };
    const doneT = () => tq.filter((t) => !t.off && t.ms === 2000);
    s.reply = (_m, url) => (/\/mark$/.test(url) ? { status: "skipped", count: 0, undo: 1 } : { undo: 2 });
    const keys = A.al.rows.filter((r) => !r.res).map((r) => r.key);
    for (const k of keys.slice(0, -1)) await tap(k, "skip");
    check(s.lp?.steps[0].alarm && !doneT().length, "панель собралась закрыться, пока есть неразобранное");
    await tap(keys.at(-1), "skip");
    const ring = () => /class="lp-btn lp-x"[^>]*>x<svg class="al-countdown"[^>]*><circle/.test(head);
    check(s.lp?.steps[0].alarm && doneT().length === 1 && ring(), "нет двухсекундного кольца вокруг крестика");
    const first = doneT()[0];
    tab("t"); tab("y"); A.alRefresh();
    check(doneT()[0] === first && ring(), "смена вкладки сбросила обратный отсчёт");
    await tap(keys.at(-1), "undo");
    check(first.off && !doneT().length && !ring() && s.lp, "«↩» не остановила закрытие");
    said.length = 0;
    await tap(keys.at(-1), "skip");
    first.fn();
    check(doneT().length === 1 && s.lp, "устаревший таймер закрыл панель");
    check(A.inboxAdd(q(77, T, 1)) && tabN("t") === 1 && !ring() && !doneT().length, "новое письмо без смены снимка не остановило отсчёт");
    tab("t");
    await tap(`h:1:${T}`, "skip");
    const t = doneT();
    check(t.length === 1, "после повторной отметки нет отложенного закрытия");
    t[0].off = true; t[0].fn();
    check(!s.lp && !A.al && said[0]?.[0] === "Отлично, всё разобрано ✓", `не закрылась сама с итогом: ${said[0]?.[0]}`);

    // Как в свёрнутой карточке после полуночи: последнюю задачу перенесли на сегодня.
    setup();
    vm.runInContext("inbox = [];", s);
    s.data.tasks = [{ id: 10, title: "Купить подарок маме", due_date: Y }];
    s.collapsed = true;
    A.open(); await flush();
    await tap("t:10", "move");
    const moving = asked.go(T);
    check(!ring() && !doneT().length, "закрываемся до подтверждения переноса");
    await moving;
    s.data.tasks[0].due_date = T;
    A.alRefresh();
    check(calls.length === 1 && tabN("y") === 0 && tabN("t") === 0 && A.al.rows.length === 1, "последняя задача снова появилась в будильнике");
    check(ring() && doneT().length === 1 && /→ сегодня/.test(page), "нет итога переноса или кольца у крестика");
    doneT()[0].fn();
    check(!s.lp && said[0]?.[0] === "Отлично, всё разобрано ✓\nПеренесли 1", "перенос последней задачи не закрыл панель с итогом");
    s.collapsed = false;
    s.setTimeout = realSet0; s.clearTimeout = realClear0;
    setup();
  }

  // 14. «⏰ Позже» у вопроса за прошлый день не показываем.
  const yb = A.startButtons(q(9, Y, 1)).map((b) => b.data);
  const tb = A.startButtons(q(9, T, 1)).map((b) => b.data);
  check(!yb.some((d) => /:later$/.test(d)) && yb.length === 1, "вчерашний вопрос с «⏰ Позже»");
  check(tb.some((d) => /:later$/.test(d)), "у сегодняшнего вопроса пропала «⏰ Позже»");

  // 21. Свёрнутая карточка: та же панель в нижнем ящике, со вкладками и действиями.
  setup();
  s.collapsed = true;
  const folds = cnt.fold;
  A.open(); await flush();
  check(s.collapsed && s.lp?.folded && s.lp.manual && cnt.fold === folds, "⏰ развернул свёрнутый виджет");
  check(/class="lp-btn lp-x"/.test(head) && tabN("y") === 4, "в ящике пропали крестик или вкладки");
  tab("t");
  check(A.al.tab === "t" && /Врач/.test(page) && !/Встреча/.test(page), "вкладки под свёрнутой карточкой не перерисовались");
  tab("y"); tap("t:10", "move");
  check(asked?.stay === true && /День выбирается в облачке/.test(page), "перенос из ящика должен оставить карточку свёрнутой");
  asked?.back();
  s.reply = () => ({ status: "skipped", undo: 1 });
  await tap(H3, "skip");
  check(row(H3).res?.s === "skipped" && /Пропущено|пропуск/i.test(page), "отметка в ящике не показала итог");
  A.open();
  check(!s.lp && !A.al && s.collapsed && cnt.fold === folds && said.at(-1)?.[1].stay === true, "второй щелчок по ⏰ меняет свёрнутость");
}

sim().catch((e) => check(false, `vm: ${e?.stack ?? e}`)).finally(() => {
  console.log(bad ? `${bad} из ${n} не прошло` : `ok ${n}`);
  process.exit(bad ? 1 : 0);
});
