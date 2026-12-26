// Список напоминаний (24.11.2026; desktop/renderer/inbox.js): начался новый день — вчерашние смешивались с сегодняшними, а
// закрыть их можно было только по одному, открыв каждое. Теперь: вкладки [Вчера N] [Сегодня N] (если есть оба дня), старше
// вчерашнего гаснет само, «Прочитать все» гасит открытую вкладку (5 с можно «↩ Вернуть»), ✕ на строке — прочитано без ответа,
// напоминания об одном плане склеиваются, закрытый хвост не возвращается до смены срока.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { reminderSrc: rinaSrc } = require("./rina-env.cjs");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const root = path.join(__dirname, "..");
const src = fs.readFileSync(path.join(root, "renderer", "inbox.js"), "utf8");
const css = fs.readFileSync(path.join(root, "renderer", "style.css"), "utf8");

// Маленький DOM: кнопки в #bubbleCards разбираются из innerHTML, щелчок — onclick с target.
const parse = (html) => [...html.matchAll(/<button type="button"([^>]*)>([^]*?)<\/button>/g)].map((m) => {
  const attr = (a) => new RegExp(`${a}="([^"]*)"`).exec(m[1])?.[1];
  const cls = new Set((attr("class") ?? "").split(" ").filter(Boolean));
  return { html: m[2], dataset: { tab: attr("data-tab"), key: attr("data-key") }, classList: { add: (c) => cls.add(c), contains: (c) => cls.has(c) }, cls, onclick: null };
});
const cards = { _h: "", rows: [], tabs: [],
  set innerHTML(v) { this._h = v; const all = parse(v); this.tabs = all.filter((b) => b.dataset.tab); this.rows = all.filter((b) => b.dataset.key); },
  get innerHTML() { return this._h; },
  querySelectorAll(q) { return q === "[data-tab]" ? this.tabs : q === ".ib-list [data-key]" ? this.rows : []; } };
const text = { textContent: "" };
let bubbleHidden = false;
const actions = { removed: [], querySelector: (q) => ({ classList: { add: () => {} }, remove: () => actions.removed.push(q) }) };
const store = {}, said = [], opened = [], timers = [];
// Облачко и маленькое облачко «Прочитано · ↩ Вернуть» над ним (ibToast): top — где облачко в окне.
let toast = null, bubbleTop = 200;
const toastEl = () => {
  const cls = new Set();
  const el = { innerHTML: "", offsetHeight: 28, classList: { add: (c) => cls.add(c) }, cls, attrs: {}, setAttribute(k, v) { el.attrs[k] = v; },
    btn: { onclick: null }, querySelector: () => el.btn, remove: () => { if (toast === el) toast = null; } };
  return el;
};
const bubbleEl = { dataset: {}, classList: { contains: () => bubbleHidden }, append: (el) => { toast = el; }, prepend: (el) => { toast = el; el.first = true; }, querySelector: (q) => (q === ".ib-toast" ? toast : null),
  getBoundingClientRect: () => ({ top: bubbleTop }) };
const ctx = vm.createContext({
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
  $: (q) => ({ "#bubbleCards": cards, "#bubbleText": text, "#bubbleActions": actions, "#bubble": bubbleEl })[q] ?? null,
  document: { createElement: () => toastEl() },
  clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].dead = true; },
  data: { day: "2026-11-24", habits: [], tasks: [{ id: 7, title: "Сдать отчёт", due_date: "2026-11-20" }] },
  say: (t, o) => { said.push({ t, o }); bubbleEl.dataset.notice = String(o.notice ?? ""); bubbleHidden = false; },
  hideBubble: () => { bubbleHidden = true; },
  startButtons: (x) => x.buttons ?? [], askTail: (t) => opened.push(`tail:${t.id}`),
  maid: { openSection() {} }, esc: (s) => String(s), humanDay: (d) => d, placeBubble() {}, fitBubble() {},
  matchMedia: () => ({ matches: false }), setTimeout: (f, ms) => timers.push({ f, ms }),
  Date, JSON, Math, Set, Map, Number, String, console,
});
vm.runInContext(rinaSrc + src + "\n;globalThis.t = { inboxAdd, inboxTidy, groupItems, openGroup, tailsOf, ibDay, ibPlanKey, get inbox() { return inbox; } };", ctx);
const t = ctx.t;
const at = (d, h) => new Date(`${d}T${String(h).padStart(2, "0")}:00:00`).getTime();
const add = (id, text, when, extra = {}) => { t.inboxAdd({ id, text, emotion: "neutral", buttons: [], kind: "plan", ...extra }); t.inbox.at(-1).at = when; };
const flush = () => { for (const x of timers.splice(0)) if (!x.dead) x.f(); };
const clickRow = (i, x = false) => cards.rows[i].onclick({ target: { closest: (q) => (q === "[data-x]" && x ? {} : null) } });
const readAll = () => said.at(-1).o.buttons[0].run();

// День напоминания: привычка — из кнопки, остальное — когда пришло.
check(t.ibDay({ at: at("2026-11-24", 1), buttons: [{ data: "habit:3:2026-11-23:yes" }] }) === "2026-11-23", "день привычки — из кнопки");
check(t.ibDay({ at: at("2026-11-24", 9) }) === "2026-11-24", "день — когда пришло");
check(t.ibPlanKey({ text: "⏰ Через 1 ч: 18:00 — Врач" }) === "18:00 — Врач" && t.ibPlanKey({ text: "⏰ Пора: 18:00 — Врач" }) === "18:00 — Врач"
  && t.ibPlanKey({ text: "📅 Сегодня: 18:00 — Врач\nещё строка" }) === "18:00 — Врач", "ключ плана");
check(t.ibPlanKey({ text: "⏰ Пора: 18:00 — Врач", buttons: [{ data: "x" }] }) === "", "с кнопками — не план");

// Ящик: позавчера, два вчера, два сегодня; плюс хвост (сегодня).
add(1, "⏰ Пора: 09:00 — Давнее", at("2026-11-22", 9));
add(2, "⏰ Пора: 10:00 — Вчерашнее", at("2026-11-23", 10));
add(3, "Зарядка — сегодня сделали?", at("2026-11-24", 0), { kind: "habit", buttons: [{ text: "Да", data: "habit:3:2026-11-23:yes" }] });
add(4, "⏰ Пора: 12:00 — Обед", at("2026-11-24", 12));
add(5, "📅 Сегодня: 18:00 — Врач", at("2026-11-24", 8));
t.inboxTidy();
check(!t.inbox.some((x) => x.id === 1), "позавчерашнее погасло само");
check(t.inbox.some((x) => x.id === 2), "вчерашнее осталось");

// Повтор о том же плане — склеивается, остаётся последний.
add(6, "⏰ Через 1 ч: 18:00 — Врач", at("2026-11-24", 17));
check(!t.inbox.some((x) => x.id === 5) && t.inbox.some((x) => x.id === 6), "«Через 1 ч» заменило «Сегодня» о том же плане");
// Старые повторы (накопились до 0.1.87) склеивает inboxTidy.
t.inbox.push({ id: 60, text: "⏰ Пора: 18:00 — Врач", emotion: "neutral", buttons: [], kind: "plan", at: at("2026-11-24", 18) });
t.inbox.push({ id: 61, text: "⏰ Через 1 ч: 18:00 — Врач", emotion: "neutral", buttons: [], kind: "plan", at: at("2026-11-24", 17) });
t.inboxTidy();
check(t.inbox.filter((x) => t.ibPlanKey(x) === "18:00 — Врач").map((x) => x.id).join() === "61", "старые повторы склеены, остался последний");

// Вопрос о привычке за вчера уходит из ящика, когда вчерашний день отметили где угодно (24.11.2026).
add(80, "Читать — сегодня сделали?", at("2026-11-23", 23), { kind: "habit", buttons: [{ text: "Да", data: "habit:8:2026-11-23:done" }] });
ctx.data.habits = [{ id: 8, status: null, yesterday: "none" }];
t.inboxTidy();
check(t.inbox.some((x) => x.id === 80), "вчера не отмечено — вопрос остаётся");
ctx.data.habits[0].yesterday = "skipped";
t.inboxTidy();
check(!t.inbox.some((x) => x.id === 80), "вчерашний день отметили — вопрос ушёл");
ctx.data.habits = [];

// 29.11.2026: «Гулять» отметили сегодня, а вчерашний вопрос о ней (пришёл в 23:00, в полночь за вчера встал минус — «none»)
// весь день висел во «Вчера 1» со словами «сегодня сделали?» — выглядело, будто спросила уже после отметки.
const askWalk = (id, day, when) => add(id, "🔁 Гулять — сегодня сделали? (серия 3 🔥)", when, { kind: "habit", buttons: [{ text: "Да", data: `habit:9:${day}:done` }] });
askWalk(81, "2026-11-23", at("2026-11-23", 23));
ctx.data.habits = [{ id: 9, title: "Гулять", status: "done", yesterday: "none" }];
t.inboxTidy();
check(t.inbox.some((x) => x.id === 81), "сегодняшняя отметка не должна закрывать вчерашний вопрос");
ctx.data.habits[0].yesterday = "done";
t.inboxTidy();
// Сегодня ещё не отмечали — вчерашний вопрос остаётся, но в списке и в облачке он про «вчера», а не про «сегодня».
check(t.inboxAdd({ id: 82, text: "🔁 Гулять — сегодня сделали?", kind: "habit", buttons: [{ text: "Да", data: "habit:9:2026-11-23:done" }] }) === false && !t.inbox.some((x) => x.id === 82),
  "вчерашний вопрос после вчерашней отметки попал в ящик");
ctx.data.habits[0].yesterday = "none";
ctx.data.habits[0].status = null;
askWalk(82, "2026-11-23", at("2026-11-23", 23));
t.inboxTidy();
check(t.inbox.some((x) => x.id === 82), "сегодня не отмечено — вчерашний вопрос остаётся");
t.openGroup("alarm");
cards.tabs[0].onclick();
check(cards.innerHTML.includes("Гулять") && !/сделали|серия/.test(cards.innerHTML), "в списке остался вопрос вместо названия");
clickRow(cards.rows.findIndex((b) => /Гулять/.test(b.html)));
const yesterdayLine = (s) => /вчера/i.test(s) && s.includes("Гулять");
check(said.at(-1).o.notice === 82 && yesterdayLine(said.at(-1).t), `вчерашний вопрос в облачке: ${said.at(-1).t}`);
check(t.inbox.find((x) => x.id === 82).text === "🔁 Гулять — сегодня сделали? (серия 3 🔥)", "сохранённый текст письма изменился");
ctx.data.habits[0].yesterday = "done";
t.inboxTidy();
check(!t.inbox.some((x) => x.id === 82), "вчера отметили — вопрос ушёл");
// Обратное: вопрос за сегодня не уходит от вчерашней отметки и остаётся «сегодня сделали?».
askWalk(83, "2026-11-24", at("2026-11-24", 23));
t.inboxTidy();
check(t.inbox.some((x) => x.id === 83), "вчерашняя отметка убрала сегодняшний вопрос");
t.openGroup("alarm");
check(cards.innerHTML.includes("Гулять") && !/сделали|серия/.test(cards.innerHTML), "в сегодняшнем списке остался вопрос");
ctx.data.habits[0].status = "done";
t.inboxTidy();
check(!t.inbox.some((x) => x.id === 83), "сегодня отметили — сегодняшний вопрос ушёл");
ctx.data.habits = [];

// Вкладки: по умолчанию «Сегодня»; во «Вчера» — вчерашнее и привычка за вчера.
t.openGroup("alarm");
check(cards.tabs.map((b) => b.html.replace(/<[^>]+>/g, "")).join("|") === "Вчера 2|Сегодня 3", `вкладки: ${cards.tabs.map((b) => b.html)}`);
check(cards.tabs[1].cls.has("on") && text.textContent === "", "по умолчанию «Сегодня»; заголовка нет — вместо него вкладки");
check(said.at(-1).o.buttons[0].text === "Прочитать все", "внизу «Прочитать все»");
check(cards.rows.length === 3 && /Сдать отчёт/.test(cards.innerHTML), "сегодня: два письма и хвост");
cards.tabs[0].onclick();
check(cards.rows.length === 2 && /Вчерашнее/.test(cards.innerHTML) && /Зарядка/.test(cards.innerHTML) && cards.tabs[0].cls.has("on"), "вкладка «Вчера»");

// Щелчок по строке открывает, ✕ — гасит без ответа.
const rowOf = (re) => cards.rows.findIndex((b) => re.test(b.html));
clickRow(rowOf(/Вчерашнее/));
check(said.at(-1).o.notice === 2, "строка открывает напоминание");
t.openGroup("alarm");
cards.tabs[0].onclick();
const row = cards.rows[rowOf(/Вчерашнее/)];
clickRow(rowOf(/Вчерашнее/), true);
check(row.cls.has("gone") && !t.inbox.some((x) => x.id === 2), "✕ — строка гаснет и уходит из ящика");
flush();
check(cards.rows.length === 1 && cards.tabs.length === 2, "во «Вчера» осталась одна строка");
clickRow(0, true);
flush();
check(cards.rows.length === 3 && cards.tabs.length === 1 && /Сегодня <span>3/.test(cards.tabs[0].html) && cards.tabs[0].cls.has("on"), "остался один день — одна вкладка с числом");
check(text.textContent === "", `заголовка нет: ${text.textContent}`);

// ✕ у хвоста: скрыт, пока не сменится срок.
t.openGroup("alarm");
const tailRow = cards.rows.findIndex((b) => /Сдать отчёт/.test(b.html));
clickRow(tailRow, true);
flush();
check(!t.tailsOf().length, "хвост скрыт");
t.inboxTidy();
check(!t.tailsOf().length, "и после обновления данных — скрыт");
ctx.data.tasks[0].due_date = "2026-11-21";
t.inboxTidy();
check(t.tailsOf().length === 1, "срок сменился — хвост вернулся");
ctx.data.tasks[0].due_date = "2026-11-20";
check(t.tailsOf().length === 1 && !JSON.parse(store["maid.tailsHidden"]).length, "прежняя пометка забыта");

// «Прочитать все» — только открытая вкладка, и «↩ Вернуть».
add(7, "⏰ Пора: 11:00 — Ещё вчерашнее", at("2026-11-23", 11));
t.openGroup("alarm");
check(cards.tabs.length === 2 && cards.tabs[1].cls.has("on"), "снова два дня");
readAll();
check(t.groupItems("alarm").length === 1 && cards.rows.length === 1 && /Ещё вчерашнее/.test(cards.innerHTML) && cards.tabs.length === 1, "погашена только вкладка «Сегодня»");
check(said.at(-1).o.buttons.length === 1, "внизу только «Прочитать все» — «Вернуть» не там");
check(toast && /Прочитано: 3/.test(toast.innerHTML) && /↩ Вернуть/.test(toast.innerHTML) && toast.attrs.role === "status" && !toast.cls.has("inline"),
  `маленькое облачко над списком: ${toast?.innerHTML}`);
check(timers.at(-1)?.ms === 5000, "маленькое облачко уходит через 5 с");
toast.btn.onclick({ stopPropagation() {} });
check(!toast, "после «Вернуть» маленькое облачко убрано");
check(t.groupItems("alarm").length === 4, `вернула: ${t.groupItems("alarm").length}`);
// У верха экрана над облачком места нет — маленькое облачко под ним; через 5 с уходит само.
t.openGroup("alarm");
bubbleTop = 10;
readAll();
check(toast?.cls.has("inline") && toast.first, "у верха окна — строкой в верху облачка (под ним закрыла бы панель)");
const back = toast?.btn;
flush();
check(!toast, "через 5 с ушло");
back?.onclick({ stopPropagation() {} }); // вернуть, чтобы дальше было что гасить
bubbleTop = 200;
// Всё погашено — короткое облачко «Прочитано» с «Вернуть».
timers.length = 0;
t.openGroup("alarm");
readAll();
readAll();
check(/^Прочитано: 1\.$/.test(said.at(-1).t) && said.at(-1).o.ms === 5000 && said.at(-1).o.buttons[0].text === "↩ Вернуть", `всё прочитано: ${said.at(-1).t}`);
check(!t.groupItems("alarm").length, "раздел пуст");

// ⚠ «Важное» (решение 95). Одинаковый текст у разных писем. Прочитана только открытая строка.
const game = (id) => add(id, "🎮 Уже 2 ч в играх", at("2026-11-24", 14), { kind: "game" });
const warnIds = () => t.groupItems("warn").map((it) => it.notice.id).join();
game(91);
game(92);
t.openGroup("warn");
check(warnIds() === "92,91", "открытие списка погасило игровые предупреждения");
clickRow(0);
check(said.at(-1).o.notice === 92 && warnIds() === "91", "прочитано не только выбранное письмо или не снят его значок");

// Пока Рина занята экскурсией, say не показывает запрошенное письмо.
const show = ctx.say;
ctx.say = () => {};
t.openGroup("warn");
check(warnIds() === "91", "чужое облачко погасило предупреждение");
bubbleEl.dataset.notice = "91";
bubbleHidden = true;
t.openGroup("warn");
check(warnIds() === "91", "скрытое облачко погасило предупреждение");
ctx.say = show;

// Из двух строк оставили одну, прочитали весь список и передумали. Вернуть нужно непрочитанную строку.
game(93);
t.openGroup("warn");
clickRow(0, true);
flush();
readAll();
readAll(); // «Вернуть»
check(warnIds() === "91" && cards.rows[0]?.dataset.key === "n91", "«Вернуть» заново прочитала последнее игровое письмо");

// Щелчок по соседней строке до окончания анимации ✕. Её таймер не должен закрыть игровое облачко.
game(94);
t.openGroup("warn");
clickRow(0, true);
clickRow(1);
flush();
check(!warnIds() && !bubbleHidden && said.at(-1).o.notice === 91, "таймер списка закрыл открытое предупреждение");

// Стили: ✕ при наведении проявляется на своём, всегда занятом месте рядом со сроком (26.11.2026: раньше вставал вместо срока —
// строка и облачко меняли размер; подробно — widget-hover-steady.test.cjs), «Прочитать все» слева.
check(/\.ib-list \.ib-x \{ display: inline-block; visibility: hidden;/.test(css) && /\.ib-list button:hover \.ib-x[^{]*\{ visibility: visible; opacity: 1; \}/.test(css)
  && !/\.ib-time[^{]*\{[^}]*display: none/.test(css), "✕ проявляется при наведении, срок остаётся");
check(/#bubbleActions \.ib-readall \{ margin-right: auto; \}/.test(css), "«Прочитать все» слева");

const widget = widgetSrc();
check(/function say\([^]*?if \(touring && !tour\) return;\r?\n  if \(napping\) wakeDayNap\(\);\r?\n  ibToastOff\(\);/.test(widget), "новая реплика убирает «Прочитано · ↩ Вернуть» чужого списка");
check(/\.ib-tabs button\.on \{ background: #4b3f72;/.test(css) && /\.ib-toast \{ position: absolute;[^}]*bottom: calc\(100% \+ 6px\)/.test(css), "стили: тёмная вкладка, облачко над списком");

// Сверка 29.11.2026: правило работало только в inboxTidy (когда меняются данные дня). Вопрос, пришедший лентой уже ПОСЛЕ отметки
// (ПК спал, привычку отметили в Telegram, виджет проснулся и забрал вчерашний вопрос 23:00), ложился в ящик и всплывал облачком.
// Здесь — настоящий pollNotices из widget.js на той же ленте: отвеченный вопрос не кладётся и не говорится.
const wsrc = widget;
ctx.amendHeld = () => false;
ctx.noticeDetails = (n) => ({ text: ctx.ibShown(n), label: "", block: "" });
const poll = wsrc.match(/\nasync function pollNotices\(\) \{[^]*?\n\}\r?\n/);
check(Boolean(poll), "в widget.js нет pollNotices");
let feed = [];
ctx.maid.api = async () => feed;
// Поза письма — по набору Рины (NOTICE_EV, noticeMood; rinaSrc уже в ctx).
const noticeSrc = wsrc.match(/\nconst NOTICE_EV = [^]*?\);\r?\n/)?.[0] ?? "";
check(Boolean(noticeSrc), "в widget.js нет NOTICE_EV / noticeMood");
// Письмо — облачком через sayNotice (метка, «Пора», серия привычки — свои проверки в widget-bubblekind.test.cjs).
const sayNoticeSrc = wsrc.match(/\nfunction sayNotice\([^]*?\n\}\r?\n/)?.[0] ?? "";
check(Boolean(sayNoticeSrc), "в widget.js нет sayNotice");
vm.runInContext(`let lastNotice = 1, napping = false; const noticeLabel = () => "", poraHero = () => null, failFlush = () => {};${sayNoticeSrc}${noticeSrc}${poll?.[0] ?? ""};globalThis.t2 = { pollNotices, set napping(v) { napping = v; } };`, ctx);
const walkNote = (id, day) => ({ id, text: "🔁 Гулять — сегодня сделали? (серия 3 🔥)", emotion: "neutral", kind: "habit", buttons: [{ text: "Да", data: `habit:9:${day}:done` }] });
(async () => {
  ctx.data.habits = [{ id: 9, title: "Гулять", status: "done", yesterday: "none" }];
  ctx.data.habits[0].yesterday = "done";
  let before = said.length;
  feed = [walkNote(301, "2026-11-23")];
  await ctx.t2.pollNotices();
  check(!t.inbox.some((x) => x.id === 301), "вопрос за вчера пришёл после вчерашней отметки — и лёг в ящик");
  check(said.length === before, `вопрос за вчера пришёл после вчерашней отметки — и всплыл облачком: ${said.at(-1)?.t}`);
  feed = [walkNote(302, "2026-11-24")];
  await ctx.t2.pollNotices();
  check(!t.inbox.some((x) => x.id === 302) && said.length === before, "вопрос за сегодня пришёл после отметки — и показан");
  ctx.t2.napping = true; // после отбоя фильтр отвеченных вопросов работает так же
  feed = [walkNote(303, "2026-11-23")];
  await ctx.t2.pollNotices();
  check(!t.inbox.some((x) => x.id === 303) && said.length === before, "отвеченный вопрос показан ночью");
  // Не отмечено ни вчера, ни сегодня: вчерашний вопрос приходит, но в облачке он про «вчера» — кнопки отмечают вчерашний день.
  ctx.data.habits[0].status = null;
  ctx.data.habits[0].yesterday = "none";
  feed = [walkNote(304, "2026-11-23")];
  await ctx.t2.pollNotices();
  check(t.inbox.some((x) => x.id === 304), "неотвеченный вчерашний вопрос не лёг в ящик");
  check(said.length === before + 1 && yesterdayLine(said.at(-1).t) && said.at(-1).o.notice === 304, `вчерашний вопрос всплыл как: ${said.at(-1)?.t}`);
  ctx.t2.napping = false;
  feed = [walkNote(305, "2026-11-24")];
  await ctx.t2.pollNotices();
  check(said.at(-1).t.includes("Гулять") && !yesterdayLine(said.at(-1).t) && t.inbox.some((x) => x.id === 305), `сегодняшний вопрос всплыл как: ${said.at(-1)?.t}`);

  // Полное расписание вчерашнего дня независимо от сегодняшнего. Проверяем и доставку, и повторную сверку.
  const y = "2026-11-23", day = ctx.data.day;
  const has = (id) => t.inbox.some((x) => x.id === id);
  let added = 0;
  ctx.onAlarm = () => { added++; };
  vm.runInContext(fs.readFileSync(path.join(root, "renderer", "habitgroup.js"), "utf8") + "\nibAlarmAdded = onAlarm;", ctx);
  ctx.data.habits = [];
  ctx.data.habits_yesterday = [{ id: 9, status: "done", auto: false }];
  bubbleEl.dataset.ask = `h:9:${day}`;
  t.inboxTidy();
  check(!has(304) && !has(305), "в ящике остались вчерашняя отвеченная и сегодняшняя снятая с расписания");
  check(bubbleHidden, "облачко продолжает спрашивать о снятой с расписания привычке");
  before = said.length;
  feed = [walkNote(306, y)];
  await ctx.t2.pollNotices();
  check(!has(306) && said.length === before && added === 0, "вчерашняя привычка без строки сегодня всплыла после отметки");
  ctx.data.habits_yesterday[0] = { id: 9, status: "skipped", auto: true };
  const sent = new Date(at(day, 0)).toISOString();
  check(t.inboxAdd({ ...walkNote(307, y), at: sent }) && added === 1, "после минуса полуночи законный вопрос за вчера не передан в панель");
  check(t.ibDay(t.inbox.find((x) => x.id === 307)) === y, "ISO-время доставки после полуночи подменило день из кнопки");
  t.inboxAdd(walkNote(307, y));
  t.inboxAdd({ id: 308, kind: "morning", text: "Утро" });
  check(added === 1, "повторная доставка и обычная почта не должны трогать будильник");
  bubbleEl.dataset = { ask: `h:9:${y}`, notice: "307" };
  bubbleHidden = false;
  ctx.data.habits_yesterday[0].auto = false;
  t.inboxTidy();
  check(!has(307) && !t.inboxAdd(walkNote(309, y)), "ручной пропуск не снял вчерашний вопрос");
  check(!bubbleHidden, "ящик не дождался штатного ответа askSettled на ручную отметку");
  ctx.data.habits_yesterday = [];
  check(!t.inboxAdd(walkNote(310, y)) && !t.inboxAdd(walkNote(311, day)), "вопрос об удалённой привычке снова в ящике");
  ctx.data.habits = [{ id: 9, need: 3, count: 1, status: null, yesterday: "done" }];
  check(t.inboxAdd(walkNote(312, day)), "привычка ×3 с одной отметкой должна остаться открытой");
  ctx.data.habits[0].quiet = 1;
  t.inboxTidy();
  check(!has(312) && !t.inboxAdd(walkNote(313, day)), "после отключения напоминаний остался вопрос");

  // Напоминание привязано к одному повтору. Отметили с телефона — и старое облачко, и строка уходят.
  const part = (id, repeat) => ({ ...walkNote(id, day), buttons: [{ data: `habit:9:${day}:done:r${repeat}` }] });
  Object.assign(ctx.data.habits[0], { quiet: 0, count: 0, times: ["09:00", "15:00", "21:00"] });
  let syncs = 0;
  ctx.load = async () => { syncs++; ctx.data.habits[0].count = 1; return true; };
  feed = [part(3202, 2), part(3201, 1)];
  await ctx.t2.pollNotices();
  check(syncs === 1 && !has(3201) && has(3202), "письма после сна ПК не сверены с отметкой на телефоне");
  ctx.obTy = () => false;
  ctx.reminderClock = () => "12:00";
  check(ctx.reminderText(part(3202, 2)).time === null, "в дневном вопросе назван будущий час");
  ctx.reminderClock = () => "15:00";
  check(ctx.reminderText(part(3202, 2)).time === "15:00", "в свой час у повтора нет времени");
  bubbleEl.dataset = { ask: `h:9:${day}`, notice: "3202" };
  bubbleHidden = false;
  ctx.data.habits[0].count = 2;
  t.inboxTidy();
  check(!has(3202) && bubbleHidden && t.inboxAdd(part(3203, 3)), "после 2/3 прежнее напоминание осталось или пропал третий повтор");
  ctx.data.habits[0].status = "done";
  t.inboxTidy();

  // Ответ за сегодня не закрывает вчерашнее письмо группы.
  const group = { id: 1, due: true, remind: "together", members: [8, 9], left: [9], need: 0 };
  const letter = (id, d) => ({ id, kind: "habit", text: "Привычки", buttons: [
    { data: `habit:8:${d}:done` }, { data: `habit:9:${d}:done:r1` }, { data: `hgroup:1:${d}:all` },
  ] });
  ctx.data.habit_groups = [group];
  ctx.data.habits = [{ id: 9, group_id: 1, in_letter: true, status: null }];
  ctx.data.habits_yesterday = [{ id: 8, status: "done" }, { id: 9, status: "skipped", auto: true }];
  check(t.inboxAdd(letter(314, y)), "первая отметка погасила всё вчерашнее письмо группы");
  ctx.data.habits[0].status = "done";
  t.inboxTidy();
  check(has(314), "сегодняшняя отметка погасила вчерашнее письмо группы");
  ctx.data.habits_yesterday[1] = { id: 9, status: "done" };
  t.inboxTidy();
  check(!has(314) && !t.inboxAdd(letter(315, y)), "вчерашнее письмо осталось после отметок за вчера");
  ctx.data.habits[0].status = null;
  group.over = true;
  check(!t.inboxAdd(letter(316, day)), "уже засчитанная группа снова спросила при доставке письма");
  ctx.data.habits[0].in_letter = false;
  check(t.inboxAdd(walkNote(317, day)), "зачёт группы погасил отдельный вопрос участника со своим временем");
  ctx.data.habits[0].in_letter = true;
  t.inboxTidy();
  check(!has(317), "после перехода на одно письмо группы остался отдельный вопрос");
  const dated = { text: "⏰ Пора: 09:00 — Давнее", at: new Date(at("2026-11-22", 9)).toISOString() };
  check(!t.inboxAdd({ ...dated, id: 318, kind: "date" }), "при доставке всплыло напоминание о позавчерашней дате");
  t.inboxAdd({ ...dated, id: 319, kind: "morning" });
  t.inboxAdd({ ...dated, id: 320, kind: "game" });
  t.inboxTidy();
  check(has(319) && has(320), "старое письмо или предупреждение с похожим на план текстом потерялось");
})().catch((e) => check(false, `проверка ленты оборвалась: ${e?.stack ?? e}`)).then(() => {
  console.log(bad ? `${bad} из ${n} не прошли` : `OK: ${n} проверок списка напоминаний`);
  process.exit(bad ? 1 : 0);
});
