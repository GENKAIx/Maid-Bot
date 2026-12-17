// Напоминания о плане в ящике (desktop/renderer/inbox.js, ibPlanSettled). 01.12.2026: «Купить крем для рук» (17:00) отметили
// вручную, а ⏰ над панелью остался, и по щелчку всплыло «⏰ Пора: 17:00 — Купить крем для рук» с «Иду / +10 мин». Теперь план,
// отмеченный где угодно (сделан, отменён, удалён, перенесён), уносит свои «Пора» и «скоро» из ящика и открытого облачка; пришедшее
// после отметки в ящик не кладётся и не говорится.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const root = path.join(__dirname, "..");
const src = fs.readFileSync(path.join(root, "renderer", "inbox.js"), "utf8");
const widget = widgetSrc();

const store = {};
let hidden = 0;
const bubble = { dataset: { notice: "" }, shown: false, classList: { contains: (c) => c === "hidden" && !bubble.shown } };
// День по часам ПК (ящик так считает день пришедшего): тест не зависит от даты запуска.
const local = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
// Часы ящика — сегодняшний полдень: иначе с 23:00 «Через 1 ч» уходило на завтра, а с 00:00 до 01:00 «−25 ч» было позавчера —
// тест падал по ночам. Соседние дни — по календарю.
const NOON = new Date(); NOON.setHours(12, 0, 0, 0);
class NoonDate extends Date { constructor(...a) { if (a.length) super(...a); else super(NOON.getTime()); } static now() { return NOON.getTime(); } }
const shiftDay = (n) => local(new Date(NOON.getFullYear(), NOON.getMonth(), NOON.getDate() + n, 12).getTime());
const DAY = local(NOON.getTime()), NEXT = shiftDay(1), PREV = shiftDay(-1);
const ev = (id, title, time, extra = {}) => ({ id, title, time, end_time: null, date_iso: DAY, status: "active", ...extra });
const ctx = vm.createContext({
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
  $: (q) => (q === "#bubble" ? bubble : null),
  hideBubble: () => { hidden++; bubble.shown = false; },
  data: {
    day: DAY, habits: [], tasks: [],
    events: [ev(1, "Купить крем для рук", "17:00"), ev(2, "Врач", "18:00"), ev(3, "Ужин", "19:00"), ev(4, "Отдых & <чай>", "20:00"), ev(5, "Субботник", null)],
    upcoming: [ev(6, "Поезд", "09:00", { date_iso: NEXT })],
  },
  Date: NoonDate, JSON, Math, Set, Map, Number, String, Array, console,
});
vm.runInContext(src + "\n;globalThis.t = { inboxAdd, inboxTidy, ibPlanSettled, ibLeadMin, ibPlanDay, alarmSplit, groupItems, get inbox() { return inbox; } };", ctx);
const t = ctx.t;
const at = (h, m = 0, d = DAY) => new Date(`${d}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00`).getTime();
const add = (id, text, when) => { const ok = t.inboxAdd({ id, text, emotion: "neutral", buttons: [], kind: "plan" }); if (ok) t.inbox.find((x) => x.id === id).at = when; return ok; };
const has = (id) => t.inbox.some((x) => x.id === id);

check(t.ibLeadMin("⏰ Через 2 ч 30 мин: 18:00 — Врач") === 150 && t.ibLeadMin("⏰ Через 1 дн.: 09:00 — Поезд") === 1440 && t.ibLeadMin("⏰ Пора: x") === 0, "минуты «Через …»");

// Пока планы открыты — напоминания лежат.
check(add(1, "⏰ Пора: 17:00 — Купить крем для рук", at(17)), "«Пора» об открытом плане не легло в ящик");
check(add(2, "⏰ Через 1 ч: 18:00 — Врач", at(17)), "«Через 1 ч» об открытом плане не легло");
check(add(3, "📅 Сегодня: 19:00 — Ужин", at(8)), "«Сегодня» об открытом плане не легло");
check(add(4, "⏰ Пора: 20:00 — Отдых &amp; &lt;чай&gt;", at(20)), "название с HTML-знаками (сервер экранирует) не узнано");
check(add(5, "📅 Сегодня: весь день — Субботник", at(8)), "план на весь день не узнан");
check(add(6, "⏰ Через 1 дн.: 09:00 — Поезд", at(9)), "завтрашний план (data.upcoming) не узнан");
t.inboxTidy();
check([1, 2, 3, 4, 5, 6].every(has), `открытые планы ушли из ящика: ${t.inbox.map((x) => x.id)}`);

// Облачко «Пора» о креме открыто — план отметили (в панели, на сайте, в Telegram: данные дня обновились без него).
bubble.dataset.notice = "1";
bubble.shown = true;
ctx.data.events = ctx.data.events.filter((e) => e.id !== 1); // done → в /api/today только действующие
t.inboxTidy();
check(!has(1), "«Пора» об отмеченном плане осталось в ящике");
check(hidden === 1, "открытое облачко «Пора» об отмеченном плане не закрылось");
check([2, 3, 4, 5, 6].every(has), "ушло и чужое");

// Перенесли на другое время — прежнее «Через 1 ч: 18:00» больше не о нём; со статусом не active — тоже ушло.
ctx.data.events.find((e) => e.id === 2).time = "18:30";
ctx.data.events.find((e) => e.id === 3).status = "cancelled";
ctx.data.events = ctx.data.events.filter((e) => e.id !== 5);
ctx.data.upcoming = [];
t.inboxTidy();
check(!has(2) && !has(3) && !has(5) && !has(6), `перенесённый, отменённый, удалённый, завтрашний остались: ${t.inbox.map((x) => x.id)}`);
check(has(4), "ушло напоминание об открытом плане");
check(hidden === 1, "закрылось облачко, которое не о плане");

// Пришло уже после отметки (ПК спал, отметили в Telegram) — ни в ящик, ни в облачко (pollNotices смотрит на false).
check(add(7, "⏰ Пора: 17:00 — Купить крем для рук", at(17)) === false && !has(7), "«Пора» об отмеченном плане легло в ящик при поступлении");

// Вчерашнее и дни без данных не трогаем; нет данных о планах — тоже.
t.inbox.push({ id: 8, text: "⏰ Пора: 10:00 — Вчерашнее", buttons: [], kind: "plan", at: at(10, 0, PREV) });
t.inboxTidy();
check(has(8), "вчерашнее «Пора» ушло, хотя о вчерашних планах данных нет");
// /api/notices присылает ISO-время отправки. Виджет получил письмо лишь после полуночи.
const late = (id, text, sent) => t.inboxAdd({ id, text, kind: "plan", at: new Date(sent).toISOString() });
const get = (id) => t.inbox.find((x) => x.id === id);
const sent = at(23, 30, PREV);
check(late(10, "⏰ Пора: 23:30 — Вчерашний звонок", sent) && get(10).at === sent && t.ibPlanDay(get(10)) === PREV,
  "вчерашнее письмо ошибочно сверили с сегодняшними планами");
ctx.data.events.push(ev(11, "Ночной поезд", "00:30"));
check(late(11, "⏰ Через 1 ч: 00:30 — Ночной поезд", sent) && t.ibPlanDay(get(11)) === DAY, "напоминание накануне о сегодняшнем поезде потеряло день");
const split = t.alarmSplit(t.groupItems("alarm"));
check(split.yesterday.some((x) => x.notice.id === 10) && split.today.some((x) => x.notice.id === 11), "в запасном списке планы попали в неверные дни");
check(!late(12, "⏰ Через 1 ч: 00:30 — Отмечено", sent), "старое напоминание о сегодняшнем отмеченном плане показалось заново");
check(!late(13, "⏰ Пора: 12:00 — Давнее", at(12, 0, shiftDay(-2))), "письмо за позавчера всплыло при получении");
check(late(14, "⏰ Через 1 дн.: 12:00 — Вчерашняя поездка", at(12, 0, shiftDay(-2))), "вчерашнее не принято из-за ранней отправки");
t.inboxTidy();
check(has(14), "вчерашний план выкинут при сверке по дню письма");
check(t.inboxAdd({ id: 15, text: "⏰ Пора: 00:30 — Ночной поезд", kind: "plan", at: "?" }) && get(15).at === NoonDate.now(),
  "неизвестный формат времени не вернулся к часам ПК");
// У двух одинаковых планов раздельные напоминания. Старое письмо без id безопасно только при одном совпадении.
ctx.data.events = [ev(81, "Йога", "14:00"), ev(82, "Йога", "14:00")];
const due = { text: "⏰ Пора: 14:00 — Йога", at: new Date(at(14)).toISOString(), kind: "plan" };
check(!ctx.ibPlanEvent(due), "в старом письме выбрали произвольный дубликат");
for (const id of [81, 82]) t.inboxAdd({ ...due, id, eventId: id, eventDate: DAY });
check(has(81) && has(82) && ctx.ibPlanEvent(get(82))?.id === 82 && get(81).eventDate === DAY, "перепутаны два одинаковых плана");
check(t.ibPlanDay({ ...due, text: "⏰ Через 1 дн.: 14:00 — Йога" }) === NEXT
  && t.ibPlanDay({ ...due, eventDate: PREV }) === PREV, "дата из ISO или дата плана из письма");
const snoozed = [], wakes = [], ack = [];
Object.assign(ctx, { setTimeout: (f) => wakes.push(f), quench: (e) => ack.push(e.id), reactEv() {}, amendHeld: () => false });
vm.runInContext(fs.readFileSync(path.join(root, "renderer", "notices.js"), "utf8"), ctx);
ctx.sayNotice = (n) => snoozed.push(n.eventId);
ctx.poraSnooze(get(81));
ctx.poraSnooze(get(82));
ctx.inboxRead(81);
ctx.inboxRead(82);
ctx.data.events[0].time = "15:00";
t.inboxTidy();
wakes.forEach((f) => f());
check(!has(81) && has(82) && ack.join() === "81,82" && snoozed.join() === "82", "повтор после переноса задел одноимённый план");
ctx.data.events = undefined;
check(add(9, "⏰ Пора: 21:00 — Без данных", at(21)) && has(9), "без data.events напоминание не легло");


console.log(bad ? `${bad} из ${n} не прошли` : `OK: ${n} проверок напоминаний о планах`);
process.exit(bad ? 1 : 0);
