// Виды свёрнутой карточки: текущий план, плашки, счёт и подписи дня, вечерняя оценка и ночное состояние.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, "renderer", f), "utf8");
const widget = widgetSrc(), clock = read("clock.js"), common = read("common.js"), rate = read("rate.js"), css = read("style.css"), html = read("widget.html");

const pick = (src, re, what) => { const s = src.match(re)?.[0]; check(s, `нет ${what}`); return s ?? ""; };
const fn = (src, name, file) => pick(src, new RegExp(`\\nfunction ${name}\\([^]*?\\n\\}`), `${name} в ${file}`);
const line = (src, re, what) => pick(src, re, what);
const code = [
  line(common, /\nconst esc = .*/, "esc в common.js"),
  fn(clock, "dayAfter", "clock.js"),
  line(widget, /\nconst nightMin = .*/, "nightMin в widget.js"),
  fn(widget, "bedtime", "widget.js"),
  fn(widget, "afterBedtime", "widget.js"),
  line(widget, /\nconst MINI_MORNING_END = .*/, "MINI_MORNING_END в widget.js"),
  line(widget, /\nconst MINI_EVENING = .*/, "MINI_EVENING в widget.js"),
  line(widget, /\nconst MINI_NEAR = .*/, "MINI_NEAR в widget.js"),
  fn(widget, "miniPeriod", "widget.js"),
  fn(widget, "miniTomorrow", "widget.js"),
  line(widget, /\nlet miniRated = .*/, "miniRated в widget.js"),
  fn(widget, "dayRating", "widget.js"),
  line(widget, /\nconst MINI_EMPTY = \[[^\]]+\];/, "пул свободного дня"),
  line(widget, /\nconst MINI_DONE = .*/, "пул закрытого дня"),
  fn(widget, "miniPhrase", "mini.js"),
  fn(widget, "planInWindow", "mini.js"),
  fn(widget, "jointPlans", "mini.js"),
  fn(widget, "miniPlan", "mini.js"),
  fn(widget, "miniSlot", "mini.js"),
  fn(widget, "miniCheck", "mini.js"),
  fn(widget, "miniPlanCard", "mini.js"),
  fn(widget, "miniPlanRow", "mini.js"),
  fn(widget, "miniView", "widget.js"),
].join("\n");

// Планы: _in — через сколько минут начало (подмена minutesUntil: тест не зависит от того, когда его запустили).
const ctx = {
  daySleep: { wakeMin: 7 * 60, bed: "23:00" },
  localStorage: { getItem: () => null },
  data: null,
  minutesUntil: (e) => (e.time ? e._in : null),
  colorOf: (e) => e._c ?? "#b59bff",
};
vm.createContext(ctx);
try {
  vm.runInContext(`${code}\nthis.period = miniPeriod; this.view = miniView; this.tomorrow = miniTomorrow; this.rating = dayRating; this.plan = miniPlan; this.card = miniPlanCard; this.setRated = (x) => { miniRated = x; };`, ctx);
} catch (e) {
  check(false, `код не разобрался: ${e?.message ?? e}`);
}
const at = (h, m = 0) => new Date(2026, 10, 19, h, m);

if (ctx.period) {
  const P = (h, m, near = false) => ctx.period(at(h, m), near);
  const table = [[6, 59, "night"], [7, 0, "morning"], [10, 59, "morning"], [11, 0, "day"], [17, 59, "day"], [18, 0, "evening"], [22, 59, "evening"], [23, 0, "night"], [0, 30, "night"], [3, 0, "night"]];
  for (const [h, m, want] of table) check(P(h, m) === want, `${h}:${String(m).padStart(2, "0")} — «${P(h, m)}», а надо «${want}» (утро 7, отбой 23:00)`);
  check(P(8, 0, true) === "day" && P(19, 0, true) === "day" && P(23, 30, true) === "day", "план рядом (идёт или через час) — не дневной вид");
  ctx.daySleep.bed = "00:30";
  check(P(23, 59) === "evening", "отбой 00:30: в 23:59 ещё вечер");
  check(P(0, 10) === "night", "после полуночи до «Утра» — ночь, даже до отбоя (вечер вчерашнего дня не оценивается)");
  ctx.daySleep.wakeMin = 9 * 60; ctx.daySleep.bed = "23:00";
  check(P(8, 0) === "night" && P(9, 0) === "morning", "подъём в 9: в 8:00 ещё ночь, в 9:00 — утро");
  ctx.daySleep.wakeMin = 7 * 60;
}

if (ctx.view) {
  const ev = (id, time, title, inMin, extra = {}) => ({ id, time, title, date_iso: "2026-11-19", _in: inMin, ...extra });
  const base = () => ({
    day: "2026-11-19",
    events: [ev(1, "10:00", "Созвон", 120, { _c: "#111111" }), ev(2, "15:00", "Врач", 420, { _c: "#222222" }), ev(3, "19:00", "Кино", 660), ev(4, "21:00", "Душ", 780), { id: 5, time: null, title: "Купить хлеб", date_iso: "2026-11-19" }],
    upcoming: [{ id: 9, time: null, title: "Без часа", date_iso: "2026-11-20" }, { id: 7, time: "10:00", title: "Созвон", date_iso: "2026-11-20" }, { id: 8, time: "08:00", title: "Пробежка", date_iso: "2026-11-21" }],
    metrics: [],
  });
  const V = (part, o) => ctx.view(part, { plan: ctx.plan(), total: 8, done: 3, now: at(part === "night" ? 23 : part === "evening" ? 21 : part === "morning" ? 8 : 14), ...o });

  // Утро.
  ctx.data = base();
  let v = V("morning", {});
  check(v.line1 === "Доброе утро", `утро, первая строка: ${v.line1}`);
  check(v.lines[0] === "3 из 8", `утро, вторая строка: ${v.lines[0]}`);
  const chipsOf = (view) => [...view.extra.matchAll(/data-c="([^"]+)"[^>]*><span class="mini-chip-meta"><b>([^<]+)<\/b>(?:<small>[^<]+<\/small>)?<\/span><span class="mini-chip-title">([^<]+)<\/span>/g)]
    .map((m) => `${m[1]} ${m[2]} ${m[3]}`);
  const twoPlans = JSON.stringify(["#111111 10:00 Созвон", "#222222 15:00 Врач"]);
  // Политика страницы (widget.html: style-src 'self') молча выбрасывает style="…" из разметки — цвет плашек пропадал (стенд, 19.11.2026).
  check(!/style="/.test(v.extra), "в разметке ряда карточки style=\"…\" — политика страницы его выбросит");
  for (const part of ["morning", "day", "evening", "night"]) {
    const view = V(part, {});
    check(/class="mini-plans"/.test(view.extra) && JSON.stringify(chipsOf(view)) === twoPlans,
      `${part}: ожидались две ближайшие плашки со временем и цветом плана, получено ${chipsOf(view).join(" | ")}`);
  }
  ctx.data.events = ctx.data.events.map((e) => ({ ...e, _in: e.time ? -200 : e._in })); // все планы со временем уже прошли
  v = V("morning", {});
  check(v.extra === "", "утро без будущих планов со временем — ряда плашек нет");
  ctx.data.events = [];
  v = V("morning", { done: 0, total: 4 });
  check(JSON.stringify(v.lines) === JSON.stringify(["0 из 4"]), `утро с привычками без планов: ${v.lines.join(" | ")}`);
  ctx.data.events = [ev(1, "10:00", 'Тег <b>"x"</b>', 60)];
  check(!/<b>"x"/.test(V("morning", {}).extra), "название плана в плашке не экранировано");

  ctx.data = base();
  ctx.data.events = [ev(1, "14:00", "Первое", 5), ev(2, "14:00", "Второе", 5),
    ev(3, "14:45", "Третье", 50), ev(4, "18:00", "Четвёртое", 245)];
  for (const e of ctx.data.events) e.date_iso = ctx.data.day;
  check(ctx.plan()?.group?.length === 2, "за 5 минут нет общей группы");
  check([...V("day", {}).extra.matchAll(/data-mini-open="(\d+)"/g)].map((m) => m[1]).join() === "3,4",
    "планы в общей плашке повторились в следующих двух");

  // День: отсчёт в плашке, отдельная карточка текущего плана.
  ctx.data = base();
  ctx.data.events[0]._in = 18;
  v = V("day", {});
  check(v.line1 === "Дела на сегодня" && v.lines[0] === "3 из 8" && JSON.stringify(chipsOf(v)) === twoPlans, `день: ${v.line1} / ${v.lines[0]} / ${v.extra}`);
  check(/<b>10:00<\/b><small>через 18 мин<\/small>/.test(v.extra) && [...v.extra.matchAll(/<small>/g)].length === 1,
    "отсчёт должен быть только рядом со временем ближайшего плана");
  check(v.extra.match(/data-mini-open="\d+"/g)?.join() === 'data-mini-open="1",data-mini-open="2"', "обе плашки открывают свой план по номеру");
  check(v.extra.match(/data-mini-done="\d+"/g)?.join() === 'data-mini-done="1"', "галочка только у первой плашки с отсчётом");
  ctx.data.events[0]._in = 61;
  check(!V("day", {}).extra.includes("mini-check"), "у далёкого плана нет галочки");
  ctx.data.events[0]._in = 60;
  check(V("day", {}).extra.includes('data-mini-done="1"'), "ровно за час галочка уже есть");
  ctx.data.events = [
    ev(1, "10:00", "Прошёл", -90), ev(2, "14:00", "Длинное название <плана>", 0), ev(3, "15:00", "Отменён", 60, { status: "cancelled" }),
    ev(4, null, "Без времени", null), ev(5, "17:00", "Забрать заказ", 180),
  ];
  check(JSON.stringify(chipsOf(V("day", {}))) === JSON.stringify(["#b59bff 17:00 Забрать заказ"]),
    "плашки показывают только предстоящие активные планы с указанным временем");
  const plan = ctx.plan();
  check(plan.active && plan.e.id === 2, "начавшийся план не отделён от будущих");
  const card = ctx.card(plan.e);
  check(/data-mini-open="2" aria-controls="planClock" aria-expanded="false"/.test(card) && /time">14:00<\/span>/.test(card) && /название &lt;плана&gt;/.test(card)
    && !/с 14:00|идёт|<svg/.test(card.split("</button>")[0]), `текущий план без времени окончания: ${card}`);
  check(/<\/button><button [^>]*data-mini-done="2"/.test(card), "галочка текущего плана — отдельная кнопка рядом с открытием планов");
  ctx.data.events.at(-1)._in = 7;
  check(!V("day", {}).extra.includes("mini-check"), "есть текущий план — у ближайшего галочки нет");
  ctx.data.events.at(-1)._in = 180;
  check(/time">14:00–14:40<\/span>/.test(ctx.card({ ...plan.e, end_time: "14:40" })), "диапазон времени текущего плана пропал");
  ctx.data.events[1]._in = -30;
  check(ctx.plan()?.e.id === 5 && !ctx.plan().active, "план без окончания всё ещё текущий через 30 минут");
  ctx.data.events.pop();
  v = V("day", {});
  check(v.line1 === "Дела на сегодня" && v.lines[0] === "3 из 8" && v.extra === "", `день без предстоящих планов со временем: ${v.line1} / ${v.lines.join(" | ")}`);

  const headers = [[], []];
  for (let d = 1; d <= 28; d++) {
    ctx.data.day = `2026-11-${String(d).padStart(2, "0")}`;
    for (const [i, total] of [0, 3].entries()) {
      const state = { done: total, total };
      const view = V("day", state);
      check(view.quiet && view.lines.length === 0 && view.line1 === V("day", state).line1, "подпись дня меняется при перерисовке");
      check(view.line1 !== headers[i].at(-1), "в соседние дни повторяется подпись");
      headers[i].push(view.line1);
    }
  }
  check(new Set(headers[0]).size === 8 && new Set(headers[1]).size === 4, "варианты подписей пустого и закрытого дня");
  check(headers[1].every((label) => label.length <= 14), "подписи закрытого дня длиннее 14 знаков");

  // Вечер.
  ctx.data = base();
  v = V("evening", { done: 6 });
  check(v.line1 === "Дела на сегодня", `вечер: ${v.line1}`);
  check(v.lines[0] === "6 из 8 · завтра 10:00 · Созвон" && v.lines[1] === "6 из 8", `вечер: ${v.lines.join(" | ")}`);
  const stars = [...V("evening", {}).extra.matchAll(/<button type="button" class="rate-star( on)?" data-v="(\d+)"/g)];
  check(stars.length === 10 && stars.every((m, i) => Number(m[2]) === i + 1 && !m[1]), `вечер: десять пустых звёзд 1…10 (${stars.length})`);
  check(v.extra.indexOf('class="mini-rate"') > v.extra.indexOf('class="mini-plans"'), "вечер: звёзды ниже плашек");
  check(/id="miniStars"/.test(V("evening", {}).extra) && !/rated/.test(V("evening", {}).extra), "вечер: ряд звёзд не оценён");
  ctx.data.metrics = [{ key: "rating_day", value: 7, source: "evening" }];
  v = V("evening", {});
  check(!/miniStars/.test(v.extra) && JSON.stringify(chipsOf(v)) === twoPlans, "день уже оценён: плашки остаются, звёзды скрыты");
  check(ctx.rating() === 7, "dayRating не читает rating_day из data.metrics");
  ctx.data.metrics = [];
  ctx.setRated({ day: "2026-11-19", v: 4 });
  check(ctx.rating() === 4, "оценка, поставленная с карточки, не видна, пока данные не обновились");
  check(!/miniStars/.test(V("evening", {}).extra), "оценили с карточки — звёзды уходят сразу, не дожидаясь новых данных");
  ctx.setRated({ account: 98, day: "2026-11-19", v: 4 });
  check(/miniStars/.test(V("evening", {}).extra), "оценка другой учётной записи скрыла вопрос");
  ctx.setRated({ day: "2026-11-18", v: 4 });
  check(ctx.rating() === null, "вчерашняя оценка с карточки считается сегодняшней");
  ctx.setRated(null);
  ctx.data.upcoming = [];
  check(V("evening", {}).lines.length === 1 && V("evening", {}).lines[0] === "3 из 8", "вечер, завтра пусто — остаётся счёт");

  // Ночь.
  ctx.data = base();
  v = V("night", {});
  check(v.line1 === "Спокойной ночи" && !/miniStars/.test(v.extra), `ночь: ${v.line1} / ${v.extra}`);
  check(JSON.stringify(v.lines) === JSON.stringify(["завтра 10:00 · Созвон"]), `ночь: вторая строка — ${v.lines.join(" | ")}`);
  ctx.data.events = [];
  check(V("night", {}).extra === "", "ночь: завтрашние планы не попадают в плашки сегодняшнего дня");
  ctx.data = base();
  // После полуночи data.day уже новый: «завтра» — ближайший план сегодняшнего дня из data.events.
  v = ctx.view("night", { plan: null, total: 8, done: 3, now: at(1, 15) });
  check(v.lines[0] === "завтра 10:00 · Созвон", `ночь после полуночи: ${v.lines[0]}`);
  check(ctx.tomorrow(at(23, 0)) === "завтра 10:00 · Созвон", "miniTomorrow до полуночи — из upcoming на следующий день");
}

// Связка с карточкой: renderMini берёт часть суток и вид, класс части на #mini, ряд под верхом карточки, луна в кнопке «развернуть».
const mini = widget.match(/\nfunction renderMini\([^]*?\n\}/)?.[0] ?? "";
check(/miniPeriod\(/.test(mini) && /miniView\(/.test(mini), "renderMini не берёт часть суток (miniPeriod) и вид (miniView)");
check(/plan\.d <= MINI_NEAR|MINI_NEAR/.test(mini), "renderMini не отдаёт дневному виду план, до которого меньше часа");
check(/querySelectorAll\("\[data-c\]"\)\) s\.style\.setProperty\("--c", s\.dataset\.c\)/.test(mini), "renderMini не ставит цвет плашек из data-c");
check(/miniPlanCard\(plan\.e\)/.test(mini) && /id="miniCurrent"/.test(html)
  && html.indexOf('id="miniCurrent"') < html.indexOf('id="miniExtra"'), "текущий план не отделён от плашек");
check(/class="mini-extra" id="miniExtra"/.test(html) && html.indexOf('id="miniExtra"') < html.indexOf('id="miniAsk"'), "ряд #miniExtra не стоит между верхом карточки и строкой ввода");
check(/class="mini-moon"/.test(html.match(/<button[^>]*id="miniOpen"[^]*?<\/button>/)?.[0] ?? ""), "луна не внутри кнопки «развернуть» (#miniOpen)");
check(/\.mini\.night \.mini-top \{[^}]*opacity/.test(css) && !/\.mini\.night \{[^}]*opacity/.test(css), "ночью тускнеет не верх карточки (opacity самой .mini занята настройкой «Прозрачность»)");
check(/\.mini\.night \.mini-moon \{ display: block; \}/.test(css), "ночью нет луны");
// Звёзды карточки: тот же rateShow, что у облачка, только на её ряду; оценка — тот же POST /api/rate за день с сервера.
check(/async function rateShow\(v, row = \$\("#bubbleActions"\)\)/.test(rate), "rateShow не умеет показывать оценку на другом ряду");
const click = widget.match(/\$\("#miniExtra"\)\.addEventListener\("click"[^]*?\n\}\);/)?.[0] ?? "";
check(/rateShow\(v, row\)/.test(click) && /maid\.api\("POST", "\/api\/rate", \{ day, value: v \}\)/.test(click) && /day = data\.day/.test(click), "звезда на карточке не идёт тем же путём (rateShow на ряду, POST /api/rate за data.day)");
check(/stay: true/.test(click), "ответ на оценку с карточки разворачивает панель (нет stay: true)");
check(/@media \(prefers-reduced-motion: reduce\)[^\n]*\.mini-(text|extra)\.swap/.test(css), "въезд строк при смене части суток не гасится при «уменьшить движение»");

// --- Ревью 19.11.2026 (шесть ошибок карточки по времени суток) ---
// 1. Строки карточки ставит fitMiniSub через textContent — это текст, не разметка: «завтра …» с «&» и кавычками показывался «&amp;», «&quot;».
if (ctx.view) {
  ctx.data = { day: "2026-11-19", events: [], upcoming: [{ id: 1, time: "10:00", title: 'Кафе "Пушкин" & чай', date_iso: "2026-11-20" }], metrics: [] };
  const want = 'завтра 10:00 · Кафе "Пушкин" & чай';
  const ve = ctx.view("evening", { plan: null, total: 0, done: 0, now: at(21) });
  const vn = ctx.view("night", { plan: null, total: 0, done: 0, now: at(23, 30) });
  check(ve.lines[0] === want, `вечер: строка — текст, а экранирована как разметка: ${ve.lines[0]}`);
  check(vn.lines[0] === want, `ночь: строка — текст, а экранирована как разметка: ${vn.lines[0]}`);
}
// 2. Звёзды карточки меньше, чем в облачке: правило размера карточки должно перебивать общее :is(.bubble-actions, .mini-stars) —
// у :is() вес самого сильного довода (.mini-stars), и общее правило ниже по файлу брало верх (звёзды были 21×22, как в облачке).
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const starWins = (part) => {
  const shared = css.match(new RegExp("\n" + reEsc(`:is(.bubble-actions, .mini-stars) button.rate-star${part} {`) + "[^}]*width"))?.[0];
  const card = css.match(new RegExp("\n([^\n{]*" + reEsc(`.mini-stars button.rate-star${part}`) + ") \\{[^}]*width"));
  if (!shared || !card) return false;
  return card[1].match(/\./g).length > 2 || css.indexOf(card[0]) > css.indexOf(shared);
};
check(starWins(""), "размер звезды карточки (кнопка) перебит общим правилом звёзд");
check(starWins(" img"), "размер звезды карточки (картинка) перебит общим правилом звёзд");
// 3. Двойной щелчок по звезде: первый ставит оценку, ряд становится .rated (у звёзд pointer-events: none), второй попадает в сам ряд
// span.mini-stars — панель разворачивалась посреди оценки, а нажатие начинало перетаскивание карточки.
check(/\$\("#mini"\)\.addEventListener\("dblclick", \(e\) => \{ if \(e\.target\.closest\("[^"]*\.mini-stars/.test(widget), "двойной щелчок по ряду звёзд разворачивает панель");
check(/draggable\(\$\("#mini"\), \(e\) => e\.target\.closest\("[^"]*\.mini-stars/.test(widget), "нажатие на ряд звёзд начинает перетаскивание карточки");
// 4. Режим «вниз»: выдвижная панель под высокой карточкой (утро, вечер, строка ввода) уходила за низ окна на 33–49 px.
// syncDrawer ограничивает её высоту местом до низа окна (отступ 8 px), список внутри прокручивается.
{
  const sd = fn(clock, "syncDrawer", "clock.js");
  const props = {};
  let natural = 270;
  const box = { classList: { contains: () => false }, style: {}, get offsetHeight() { const mh = parseFloat(this.style.maxHeight); return Number.isNaN(mh) ? natural : Math.min(natural, mh); } };
  const st = { classList: { contains: (c) => c === "down" }, style: { setProperty: (k, v) => { props[k] = v; }, getPropertyValue: (k) => props[k] ?? "" } };
  const c2 = { $: (sel) => (sel === "#planClock" ? box : st), collapsed: true, innerHeight: 760 };
  vm.createContext(c2);
  try { vm.runInContext(`${sd}\nthis.sync = syncDrawer;`, c2); } catch (e) { check(false, `syncDrawer не разобрался: ${e?.message ?? e}`); }
  if (c2.sync) {
    for (const h of [68, 116, 146, 162, 186]) {
      props["--lift"] = `${380 - h}px`;
      natural = 270; box.style = {}; c2.sync();
      const bottom = parseFloat(box.style.bottom);
      check(bottom >= 8, `вниз, карточка ${h} px: панель вылезла за низ окна на ${8 - bottom} px`);
      natural = 120; box.style = {}; c2.sync();
      check(parseFloat(box.style.bottom) === 8 + (380 - h) - 6 - 120, `вниз, карточка ${h} px: короткая панель встала не под карточку (${box.style.bottom})`);
    }
    st.classList.contains = () => false; box.style = { maxHeight: "200px" }; c2.sync();
    check(!box.style.maxHeight, "без режима «вниз» у выдвижной панели осталось ограничение высоты");
  }
}
// 5. Въезд при смене части суток: класс swap снимается, когда доигран, — иначе копия карточки при развороте (foldAnimated, cloneNode)
// проигрывала его заново и весь разворот стояла пустой. И въезжает только видимая (свёрнутая) карточка.
check(/addEventListener\("animationend", \(e\) => \{ if \(e\.animationName === "miniSwap"\) el\.classList\.remove\("swap"\)/.test(widget), "класс swap остаётся на карточке после въезда");
check(/if \(miniPart && miniPart !== part && collapsed\)/.test(mini), "въезд строк запускается и у скрытой карточки (панель развёрнута)");
// 6. Оценка с карточки закончилась, а часть суток уже другая (ряда нет): ряд всё равно пересобирается — «уже показанное» сбрасывается
// на значение, которого у вида не бывает (null), а не на "" (иначе на всю ночь оставались мёртвые серые звёзды).
check(/finally \{[^}]*miniExtraHtml = null/.test(click), "после оценки ряд не пересобирается, если в новом виде ряда нет");

console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
