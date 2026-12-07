// ⏰ — панель дел слева «Вчера · Сегодня» (решение 80, вариант В ревью docs/review/ревью-входящие-вопросы-привычек-2026-12-07.html).
// Без Electron и браузера: inbox.js, alarmside.js и startButtons из notices.js в vm с подставными maid.api, lpOpen / lpDraw / lpClose,
// moveAsk, load и данными дня. Проверяет: вкладки и счётчики, что лежит в рядах, значок = сделано с верным seen / if_status /
// if_active, «Пропустить» и ✕, перенос с копией во «Сегодня», «↩», отметку в другом месте (тихо, «с телефона»), 409 и ошибку
// связи, busy, полночь, итоговую реплику (alSummary), молчание Рины, пока панель открыта, значок ⏰ при нуле и «Позже» за вчера.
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
const cnt = { say: 0, react: 0, answered: 0, load: 0, hide: 0 };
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
const bubble = { dataset: {}, classList: { contains: () => true } };
const s = {
  console, Math, JSON, Map, Set, Number, String, Date, Promise, Object, Array, Boolean, RegExp, Error,
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
  document: { createElement: () => button() },
  $: (q) => (q === "#inbox" ? box : q === "#bubble" ? bubble : q === "#modePanel" ? { addEventListener: (_e, fn) => { click = fn; } } : null),
  setInterval: (fn) => { tick = fn; return 1; }, setTimeout: (fn) => { fn(); return 1; }, clearTimeout() {},
  matchMedia: () => ({ matches: false }),
  cfg: { clock: "on" }, rinaHush: false, napping: false, collapsed: false, lpKeep: false, autoOpened: false, lpFoldBack: false, foldAnimated() {},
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
  hideBubble() { cnt.hide++; }, load: async () => { cnt.load++; }, startButtonsHook: null, lpWeekday: () => "пн", lpSummaryFetch() {},
  moveAsk: (o) => { asked = o; return {}; },
  lpOpen: (r, o) => { if (s.lp && s.lp.steps[0].onClose) s.lp.steps[0].onClose({ quiet: true }); s.lp = { steps: [r.panel], folded: false, manual: o?.manual }; s.lpDraw(0); return true; },
  lpDraw: () => { const p = s.lp.steps[0]; head = p.head(false); page = p.html(false); },
  lpClose: (o) => { const was = s.lp; s.lp = null; was?.steps[0].onClose?.(o); },
  maid: { track() {}, changed() {}, api: async (m, url, body) => { calls.push([m, url, body]); return s.reply(m, url, body); } },
  reply: () => ({}),
};
Object.defineProperty(s, "lp", { get: () => lp, set: (v) => { lp = v; }, enumerable: true });
vm.createContext(s);
const startButtons = notices.match(/\nfunction startButtons\(n\) \{[^]*?\n\}/)[0];
vm.runInContext(`${rinaSrc}\n${lines}\n${inboxSrc}\n${startButtons}\n${alarm}\n
reactEv = () => { globalThis.__reactEv = (globalThis.__reactEv ?? 0) + 1; };
globalThis.A = { open: () => ibAlarmOpen(), get al() { return al; }, alSummary, alAct, alRefresh, startButtons, drawInbox, inboxAdd, get inbox() { return inbox; } };`, s);
const A = s.A;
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

  // 3. Значок на нераскрытом ряду — сделано: привычка с минусом полуночи шлёт seen { skipped, 0 }.
  s.reply = (_m, url) => (/habits\/1\/mark/.test(url) ? { status: "done", count: 1, need: 1, undo: 101 } : /habits\/2\/mark/.test(url) ? { status: null, count: 2, need: 3, undo: 102 } : { undo: 201 });
  check(A.al.focus === null, "ряд раскрыт сам");
  await tap("h:1:2026-12-06", "mark");
  const m1 = calls.find((c) => c[1] === "/api/habits/1/mark");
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
  await tap("h:3:2026-12-06");
  check(/data-al="skip"/.test(page) && !/data-al="move"|al-del/.test(page.slice(page.indexOf('data-alrow="h:3')))?.valueOf(), "у привычки есть перенос или ✕");

  // 6. Перенос вчера → сегодня: «→ сегодня», копия во «Сегодня»; «↩» убирает копию.
  setup();
  A.open(); await flush();
  s.reply = () => ({ undo: 401 });
  await tap("p:21", "move");
  check(asked && asked.day === T && asked.from === Y && asked.time === "10:00" && asked.label === "Перенос" && asked.mood === null, "перенос: не выбор дня решения 46 с сегодня по умолчанию");
  check(/День выбирается в облачке/.test(page), "пока выбирается день — нет подписи в ряду");
  await asked.go(T, "12:00");
  check(JSON.stringify(calls.at(-1)) === JSON.stringify(["POST", "/api/events/21", { date: T, time: "12:00", end_time: "13:30", if_active: true }]), "перенос плана: не та длительность или нет if_active");
  check(row("p:21").res?.s === "moved" && /→ сегодня/.test(page), "ряд во «Вчера» без «→ сегодня»");
  check(row("p:21>")?.tab === "t" && !row("p:21>").res, "копии во «Сегодня» нет");
  check(s.farPlans.size === 0, "перенесённый план остался в farPlans (карточка справа)");
  s.data.events.push({ id: 21, title: "Встреча", time: "12:00", end_time: "13:30", date_iso: T, status: "active" }); // план уже на сегодня
  await tap("p:21", "undo");
  check(JSON.stringify(calls.at(-1)) === JSON.stringify(["POST", "/api/undo", { messageId: 401 }]) && !row("p:21>") && !row("p:21").res, "«↩» переноса не убрал копию");
  // Задача: перенос с сегодня по умолчанию, «↩» — прежний срок с if_status open.
  await tap("t:10", "move");
  check(asked.day === T && asked.time === undefined, "перенос задачи: не сегодня или с полем времени");
  await asked.go(T);
  check(JSON.stringify(calls.at(-1)[2]) === JSON.stringify({ due_date: T, if_status: "open" }) && row("t:10>")?.tab === "t", "перенос задачи: не due_date с if_status, нет копии");
  s.data.tasks[0].due_date = T;
  await tap("t:10", "undo");
  check(JSON.stringify(calls.at(-1)[2]) === JSON.stringify({ due_date: "2026-12-05", if_status: "open" }) && !row("t:10>"), "«↩» переноса задачи не вернул срок или копию");
  s.data.tasks[0].due_date = "2026-12-05";

  // 11 (часть). Итог: перенос на сегодня оставляет копию в остатке — «Разобрали 0 из 1» не говорит, «Перенесли 1» говорит.
  const ses = (ids, acts, mv = [], del = []) => ({ ids, acts, mv: new Set(mv), del: new Set(del) });
  const R = (key, res = null) => ({ key, res });
  check(A.alSummary(ses(["a", "b"], 2), [R("a", { s: "done" }), R("b", { s: "done", ext: true })]) === "Отлично, всё разобрано ✓", "всё разобрано — не та фраза");
  check(A.alSummary(ses(["a", "b", "c"], 2, ["a"], ["b"]), [R("a", { s: "moved" }), R("b", { s: "deleted" }), R("c")]) === "Разобрали 2 из 3. Остальное подождёт под ⏰.\nПеренесли 1 · Удалили 1", "N из M и факты");
  check(A.alSummary(ses(["a"], 1, ["a"]), [R("a", { s: "moved" }), R("a>")]) === "Перенесли 1", "только перенос на сегодня — не одна строка «Перенесли 1»");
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

  // 16. «↩» отказан (409): свой итог и «↩» уходят, ряд — как в базе. ×N после «−1» до нуля — «↩» не висит.
  setup();
  A.open(); await flush();
  s.reply = (_m, url) => (/habits\/1\/mark/.test(url) ? { status: "done", count: 1, need: 1, undo: 701 } : { status: null, count: 0, need: 3, undo: 702 });
  await tap("h:1:2026-12-06", "mark");
  tab("t");
  await tap("h:2:2026-12-07", "minus");
  check(row("h:2:2026-12-07").undo && /Снять последнюю отметку/.test(page), "×N «−1»: нет «↩»");
  s.data.habits_yesterday[0] = { id: 1, title: "Зарядка", need: 1, status: "skipped", count: 0, auto: false };
  s.reply = () => { throw Object.assign(new Error("Нечего отменять."), { status: 409 }); };
  await tap("h:2:2026-12-07", "undo");
  check(!row("h:2:2026-12-07").undo && !/Снять последнюю отметку/.test(page), "×N: после 409 «↩» висит");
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
  s.collapsed = false;

  // 14. «⏰ Позже» у вопроса за прошлый день не показываем.
  const yb = A.startButtons(q(9, Y, 1)).map((b) => b.data);
  const tb = A.startButtons(q(9, T, 1)).map((b) => b.data);
  check(!yb.some((d) => /:later$/.test(d)) && yb.length === 1, "вчерашний вопрос с «⏰ Позже»");
  check(tb.some((d) => /:later$/.test(d)), "у сегодняшнего вопроса пропала «⏰ Позже»");
}

sim().catch((e) => check(false, `vm: ${e?.stack ?? e}`)).finally(() => {
  console.log(bad ? `${bad} из ${n} не прошло` : `ok ${n}`);
  process.exit(bad ? 1 : 0);
});
