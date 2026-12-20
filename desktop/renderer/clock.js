// Часы планов — круглый циферблат слева от панели: планы дня цветными дугами от начала до конца, названия — в списке под часами.
// Сами не висят: выезжают, когда планы меняются (добавили, перенесли, удалили — здесь, в Telegram или с телефона)
// или когда их смотрят (щелчок по строке «ближайший план»), и прячутся через несколько секунд, если мышь не над ними.
// Вид — настройка виджета «Планы дня»: список (по умолчанию: карточки по времени, галочка — состоялся, × — убрать),
// часы на 12 (до полудня — внутреннее кольцо, после — внешнее, поверх) или 24 часа, или выключено. У каждого плана свой цвет.

const CLOCK_SIZE = 280;
const CX = CLOCK_SIZE / 2;
const DISC_R = 90; // циферблат
// Ряды дуг. 24 часа: перекрывающиеся планы уходят во второй ряд, снаружи. 12 часов: внутренний — до полудня, внешний — после.
const LANES = { "24": [{ r: 106, w: 20 }, { r: 127, w: 15 }], "12": [{ r: 106, w: 17 }, { r: 126, w: 17 }] };
const CLOCK_SHOWN = 12_000;
const NO_END_MIN = 60; // план без времени конца — дуга на час
const ARC_COLORS = ["#6fb6ff", "#ffa25c", "#7fe0b0", "#ff7fa6", "#ffd45c", "#b59bff", "#5fd6e0", "#f08a6e"];
// Полоска плана без времени — спокойная, одна на всех: цвет у плана — это его дуга на циферблате, а у этих дуги нет.
// Зелёная полоска — задача (.pl-task), красная — просроченная задача.
const UNTIMED_COLOR = "#8f86a8";

let clockDay = null; // какой день показан (YYYY-MM-DD)
let planListDay = null; // день, чей список (.pl-list) нарисован сейчас: перерисовка того же дня держит прокрутку
let clockHideTimer = 0;
let clockHover = false;
// Только вручную открытый ящик под свёрнутой карточкой. Автоматический показ записи живёт по прежним правилам.
let miniPlanId = null;
function syncMiniPlanLinks() {
  for (const btn of document.querySelectorAll("#mini [data-mini-open]")) {
    btn.setAttribute("aria-expanded", String(Number(btn.dataset.miniOpen) === miniPlanId));
    btn.toggleAttribute("disabled", cfg.clock === "off");
  }
}
let clockFresh = new Set(); // id планов, которые только что добавили или поменяли, — подсвечиваются
let clockGone = []; // только что удалённые — тают на своих местах
let clockEdits = new Map(); // id → план до правки (время, название поменяли не здесь): карточка показывает старое, пока не «впечатается» новое
let clockColors = new Map(); // id плана → цвет: по порядку времени, чтобы соседние планы не совпадали
let feedColors = new Map(); // планы ленты сохраняют свой цвет при отметке соседа и при открытии часов на другой день
let lastPlans = null; // id → JSON плана, чтобы заметить изменения
let lastFar = null; // то же для далёких планов, записанных недавно (data.far_fresh)
let lastGoneFresh = null; // id планов, отменённых или удалённых недавно (data.gone_fresh): новый в списке — запись уходит в чип дня
let lastDoneFresh = null; // то же для отмеченных сделанными (data.done_fresh): новый — на его дне ставится галочка
// Ушедшая запись, ради которой панель едет к дню: убранная (_out — улетает в чип) или сделанная где-то ещё (_ok — галочка).
const loudGone = (e) => e._out || e._ok;

const minutesOf = (t) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(t ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
// /api/today возвращает планы по дате и времени. Соседи должны различаться и до первого открытия часов,
// и после удаления или переноса плана между ними. Храним только цвета текущего списка.
function syncFeedColors(plans) {
  const timed = plans.filter((e) => e.time);
  const colors = new Map();
  let prev;
  for (const [i, e] of timed.entries()) {
    const saved = feedColors.get(e.id);
    const next = feedColors.get(timed[i + 1]?.id);
    let color = saved ?? clockColors.get(e.id) ?? ARC_COLORS[i % ARC_COLORS.length];
    // Вставку между старыми планами отличаем сразу от обоих, не перекрашивая следующие.
    if (color === prev || (!saved && color === next)) color = ARC_COLORS.find((c) => c !== prev && c !== next);
    colors.set(e.id, color);
    prev = color;
  }
  feedColors = colors;
}
function colorOf(e) {
  if (feedColors.has(e.id)) return feedColors.get(e.id);
  if (clockColors.has(e.id)) return clockColors.get(e.id);
  let h = 0;
  for (const ch of e.title) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return ARC_COLORS[h % ARC_COLORS.length];
}
// Минуты → угол (градусы, 0 — вверх, по часовой).
function angleOf(min, mode) {
  return mode === "12" ? ((min % 720) / 720) * 360 : (min / 1440) * 360;
}
function polar(r, deg) {
  const a = ((deg - 90) * Math.PI) / 180;
  return [CX + r * Math.cos(a), CX + r * Math.sin(a)];
}
// Дуга по часовой от a0 до a1; reverse — та же дуга в обратную сторону (чтобы подпись внизу читалась не вверх ногами).
function arcPath(r, a0, a1, reverse = false) {
  const span = a1 - a0;
  const [x0, y0] = polar(r, reverse ? a1 : a0);
  const [x1, y1] = polar(r, reverse ? a0 : a1);
  const f = (n) => n.toFixed(2);
  return `M${f(x0)} ${f(y0)} A${r} ${r} 0 ${span > 180 ? 1 : 0} ${reverse ? 0 : 1} ${f(x1)} ${f(y1)}`;
}

// Полоса дней под заголовком: сегодня и ещё DAYS_AHEAD вперёд, у каждого — сколько планов; щелчок — показать этот день.
const DAYS_AHEAD = 6;
function dayAfter(day, n) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
let stripFrom = 0; // с какого дня от сегодня начинается полоса (стрелки листают по неделе)
const farPlans = new Map(); // день → планы дней дальше, чем приходят в /api/today (там — сегодня и 14 дней вперёд)
const NEAR_DAYS = 14;
function dayStrip(from = stripFrom, count = DAYS_AHEAD + 1) {
  return Array.from({ length: count }, (_, i) => {
    const day = dayAfter(data.day, from + i);
    const d = new Date(`${day}T12:00:00Z`);
    const wd = d.toLocaleDateString("ru-RU", { weekday: "short", timeZone: "UTC" });
    const np = plansOf(day).length;
    const nt = tasksOn(day).length;
    const n = np + nt;
    // Золотая рамка — в этот день важная дата (сама дата, не напоминание о ней заранее).
    const big = (data.dates ?? []).filter((x) => x.on === day);
    return `<button type="button" class="day-chip${day === clockDay ? " on" : ""}${day < data.day ? " past" : ""}${day === data.day ? " today" : ""}${n ? "" : " empty"}${big.length ? " has-date" : ""}" data-day="${day}" title="${esc(humanDay(day))}${n ? ` · ${[np && `${np} ${planWord(np)}`, nt && `${nt} ${taskWord(nt)}`].filter(Boolean).join(", ")}` : " · планов нет"}${big.map((x) => ` · ${esc(x.title)}`).join("")}">
      <b>${d.getUTCDate()}</b> ${esc(wd)}<span class="cnt">${n ? `(${n})` : "–"}</span></button>`;
  }).join("");
}

function plansOf(day) {
  if (!data) return [];
  if (farPlans.has(day)) return farPlans.get(day);
  return [...(data.events ?? []), ...(data.upcoming ?? [])].filter((e) => e.date_iso === day);
}
// Задачи со сроком — в панели на день срока (открытые задачи приходят все, на любую дату).
const tasksOn = (day) => (data?.tasks ?? []).filter((t) => t.due_date === day);
const taskWord = (n) => plural(n, "задача", "задачи", "задач");
// Дни полосы, которых нет в /api/today (прошлые и дальше 14 дней), — отдельным запросом, один раз.
const nearDay = (day) => { const n = daysFrom(data.day, day); return n >= 0 && n <= NEAR_DAYS; };
async function loadRange(from, to) {
  const rows = await maid.api("GET", `/api/events?from=${from}&to=${to}`);
  for (let d = from; d <= to; d = dayAfter(d, 1)) if (!nearDay(d)) farPlans.set(d, rows.filter((e) => e.date_iso === d && e.status !== "deleted"));
  return rows;
}
async function loadFar() {
  const need = Array.from({ length: DAYS_AHEAD + 1 }, (_, i) => dayAfter(data.day, stripFrom + i)).filter((d) => !nearDay(d) && !farPlans.has(d));
  if (!need.length) return;
  try {
    await loadRange(need[0], need.at(-1));
  } catch {
    return;
  }
  // Пока тянут карточку или новый план выпадает из чипа в список — список не перерисовываем (только полосу дней).
  if (planDrag) return redrawStrip();
  const wait = dropUntil - performance.now();
  if (wait > 0) return void setTimeout(() => !planDrag && planClockDraw(), wait);
  planClockDraw();
}
/** Перерисовать только полосу дат (во время перетаскивания плана). */
function redrawStrip() {
  const el = $("#planClock .pc-days");
  if (el) el.innerHTML = dayStrip();
}
/** Плановая перерисовка открытой панели (таймер раз в 30 с, опрос без новых и убранных записей). Пока тянут карточку —
 *  только полоса дней, как в loadFar: пересборка списка отвязала бы тянутую карточку от страницы. */
function planRedraw() {
  if (planDrag) return redrawStrip();
  planClockDraw();
}

// Планы с временем → дуги: начало, конец, ряд. У 12 часов план через полдень делится на два куска — по кольцу на половину.
function layout(list, mode) {
  const timed = list
    .map((e) => {
      const s = minutesOf(e.time);
      if (s === null) return null;
      let end = minutesOf(e.end_time);
      if (end === null || end <= s) end = s + NO_END_MIN;
      return { e, s, end: Math.min(end, 1440) };
    })
    .filter(Boolean)
    .sort((a, b) => a.s - b.s);
  if (mode === "12") {
    return timed.flatMap((x) => [0, 1]
      .filter((h) => x.end > h * 720 && x.s < (h + 1) * 720)
      .map((h) => ({ ...x, lane: h, s: Math.max(x.s, h * 720), end: Math.min(x.end, (h + 1) * 720 - 1), from: x.s, to: x.end })));
  }
  const laneEnd = [-1, -1];
  for (const x of timed) {
    x.lane = laneEnd[0] <= x.s ? 0 : laneEnd[1] <= x.s ? 1 : 0;
    laneEnd[x.lane] = x.end;
    x.from = x.s;
    x.to = x.end;
  }
  return timed;
}

function arcSvg(x, mode, nowMin, { gone = false } = {}) {
  const lane = LANES[mode][x.lane];
  const a0 = angleOf(x.s, mode);
  let a1 = angleOf(x.end, mode);
  if (a1 <= a0) a1 = a0 + 360 * ((x.end - x.s) / (mode === "12" ? 720 : 1440));
  // Тёмная кромка под дугой отделяет её от соседней, на которую она легла. Скругления торцов добавляют по полтолщины с каждой стороны — дугу укорачиваем на них, иначе соседние слипаются.
  const cap = ((lane.w / 2) / lane.r) * (180 / Math.PI);
  const pad = Math.min(cap, (a1 - a0) / 2 - 0.5);
  const b0 = a0 + pad;
  const b1 = Math.max(b0 + 0.5, a1 - pad);
  const past = !gone && x.to <= nowMin && clockDay === data?.day;
  const now = !gone && x.from <= nowMin && nowMin < x.to && clockDay === data?.day;
  const cls = ["plan-arc", past && "past", now && "now", clockFresh.has(x.e.id) && "fresh", gone && "gone"].filter(Boolean).join(" ");
  const when = `${x.e.time}${x.e.end_time ? `–${x.e.end_time}` : ""}`;
  return `<g class="${cls}" color="${colorOf(x.e)}">
    <title>${esc(when)} · ${esc(x.e.title)}</title>
    <path class="edge" d="${arcPath(lane.r, b0, b1)}" stroke-width="${lane.w + 3}" />
    <path class="band" d="${arcPath(lane.r, b0, b1)}" stroke-width="${lane.w}" />
  </g>`;
}

function planClockDraw() {
  const box = $("#planClock");
  if (!box || !data || !clockDay) return;
  // Под свёрнутой карточкой — всегда список: полоса дат и планы дня, без циферблата.
  const asList = cfg.clock === "list" || collapsed;
  box.classList.toggle("as-list", asList);
  if (asList) {
    // Список пересобирается целиком (innerHTML): прокрутку того же дня ставим новой .pl-list, иначе она прыгала наверх
    // раз в 30 с и на каждое изменение /api/today (учёт времени за ПК меняет его часто).
    const top = planListDay === clockDay ? box.querySelector(".pl-list")?.scrollTop ?? 0 : 0;
    drawPlanList(box);
    planListDay = clockDay;
    const ul = top && box.querySelector(".pl-list");
    if (ul) ul.scrollTop = top;
    return keepBin(box);
  }
  planListDay = null;
  const mode = cfg.clock === "12" ? "12" : "24";
  const d = new Date();
  const nowMin = d.getHours() * 60 + d.getMinutes();
  const list = plansOf(clockDay);
  clockColors = new Map(layout(list, "24").map((x, i) => [x.e.id, ARC_COLORS[i % ARC_COLORS.length]]));
  // Внешнее кольцо (после полудня) рисуется позже — лежит поверх внутреннего.
  const arcs = layout(list, mode).sort((p, q) => p.lane - q.lane);
  const gone = layout(clockGone, mode);
  const untimed = list.filter((e) => minutesOf(e.time) === null);

  // Деления: каждый час (у 24 часов каждый третий — длинный, с цифрой), у 12 — все цифры.
  const marks = [];
  const n = mode === "12" ? 12 : 24;
  for (let i = 0; i < n * 4; i++) {
    const a = (i / (n * 4)) * 360;
    const hour = i % 4 === 0;
    const big = hour && (mode === "12" || (i / 4) % 3 === 0);
    const [x0, y0] = polar(DISC_R - (big ? 9 : hour ? 6 : 3), a);
    const [x1, y1] = polar(DISC_R - 2, a);
    marks.push(`<line class="tick${big ? " big" : hour ? " hour" : ""}" x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" />`);
    if (big) {
      const h = i / 4;
      const [tx, ty] = polar(DISC_R - 19, a);
      marks.push(`<text class="num" x="${tx.toFixed(1)}" y="${(ty + 4).toFixed(1)}">${mode === "12" ? h || 12 : h}</text>`);
    }
  }
  // Ночь у 24-часовых — тёмный сектор 23:00–07:00 по краю циферблата.
  const night = mode === "24" ? `<path class="night" d="${arcPath(DISC_R - 4, angleOf(23 * 60, "24"), angleOf(31 * 60, "24"))}" stroke-width="6" />` : "";
  const handA = angleOf(nowMin, mode);
  const showHand = clockDay === data.day;
  // Стрелка — тонкая игла до делений, не до цифр, с коротким хвостом за центром.
  const HAND_R = DISC_R - 30;
  const [hx, hy] = polar(HAND_R, handA);
  const [tx0, ty0] = polar(12, handA + 180);
  const [lx, ly] = polar(3.2, handA - 90);
  const [rx, ry] = polar(3.2, handA + 90);
  const f = (v) => v.toFixed(1);
  const hand = `<path class="hand" d="M${f(tx0)} ${f(ty0)} L${f(lx)} ${f(ly)} L${f(hx)} ${f(hy)} L${f(rx)} ${f(ry)} Z" />`;

  const dayName = clockDay === data.day ? "Сегодня" : humanDay(clockDay);
  // Список под часами: время и название, цвет — как у дуги; прошедшие бледнее, идущий сейчас — ярче.
  const today = clockDay === data.day;
  const item = (e, cls) => ({ at: minutesOf(e.time) ?? 1441, keep: cls.includes("fresh") || cls.includes("gone"),
    html: `<li class="${cls}"><i class="dot${minutesOf(e.time) === null ? " none" : ""}" data-c="${colorOf(e)}"></i><span class="t">${esc(e.time ?? "—")}</span>${esc(e.title)}</li>` });
  const rows = [
    ...layout(list, "24").map((x) => item(x.e, [
      today && x.end <= nowMin ? "past" : today && x.s <= nowMin && nowMin < x.end ? "now" : "",
      clockFresh.has(x.e.id) ? "fresh" : "",
    ].join(" ").trim())),
    ...untimed.map((e) => item(e, clockFresh.has(e.id) ? "fresh" : "")),
    ...clockGone.map((e) => item(e, "gone")),
  ].sort((p, q) => p.at - q.at);
  // Не влезает — сначала то, что только что поменялось, остальное по времени.
  const MAX_ROWS = 5;
  let shownRows = rows;
  if (rows.length > MAX_ROWS) {
    const keep = new Set(rows.filter((r) => r.keep).slice(0, MAX_ROWS - 1));
    for (const r of rows) if (keep.size < MAX_ROWS - 1) keep.add(r);
    shownRows = rows.filter((r) => keep.has(r));
  }
  const more = rows.length - shownRows.length;
  const legend = rows.length ? `<ul class="pc-list">${shownRows.map((r) => r.html).join("")}${more ? `<li class="more">и ещё ${more}</li>` : ""}</ul>` : "";

  // У 12 часов кольца — две половины дня: внутри светлое тёплое «до полудня» с мягким свечением, снаружи тёмное вечернее.
  const halves = () => LANES["12"].map((l, k) => {
    return `<circle class="orbit ${k ? "pm" : "am"}" cx="${CX}" cy="${CX}" r="${l.r}" stroke-width="${l.w}"><title>${k ? "После полудня" : "До полудня"}</title></circle>`;
  }).join("") + `<circle class="orbit seam" cx="${CX}" cy="${CX}" r="${(LANES["12"][0].r + LANES["12"][1].r) / 2}" />`;
  box.innerHTML = `
    ${headHtml(dayName, list.length ? `${list.length} ${planWord(list.length)}` : "планов нет")}
    <div class="pc-strip"><div class="pc-days">${dayStrip()}</div></div>
    <svg viewBox="0 0 ${CLOCK_SIZE} ${CLOCK_SIZE}" width="${CLOCK_SIZE}" height="${CLOCK_SIZE}" aria-label="Планы на ${esc(dayName)}">
      ${mode === "12" ? halves() : `<circle class="orbit" cx="${CX}" cy="${CX}" r="${LANES[mode][0].r}" />`}
      <circle class="orbit dots" cx="${CX}" cy="${CX}" r="${LANES[mode][1].r + 10}" />
      <circle class="disc" cx="${CX}" cy="${CX}" r="${DISC_R}" />
      ${night}
      ${marks.join("")}
      ${gone.map((x) => arcSvg(x, mode, nowMin, { gone: true })).join("")}
      ${arcs.map((x) => arcSvg(x, mode, nowMin)).join("")}
      ${showHand ? `${hand}<circle class="hub-ring" cx="${CX}" cy="${CX}" r="5.5" />` : ""}
      <circle class="hub" cx="${CX}" cy="${CX}" r="${showHand ? 2.4 : 4}" />
    </svg>
    ${legend}`;
  // Цвет меток — через CSSOM: строгая политика окна не пускает атрибуты style в разметке.
  for (const d of box.querySelectorAll(".dot[data-c]:not(.none)")) d.style.background = d.dataset.c;
  fitClockHeight(box);
}
// Высота постоянная, какой бы день ни выбрали: не ниже панели (верх вровень с ней) и с местом под самый длинный список.
// Не влезает — список прокручивается внутри.
const CLOCK_LIST_ROWS = 6;
function fitClockHeight(box) {
  const w = $("#w");
  const svg = box.querySelector("svg");
  const pad = parseFloat(getComputedStyle(box).paddingBottom) || 0;
  const fixed = svg.getBoundingClientRect().bottom - box.getBoundingClientRect().top + pad + 6;
  const want = Math.max(w?.offsetHeight ?? 0, fixed + CLOCK_LIST_ROWS * 19 + 4);
  box.style.height = `${Math.min(want, box.parentElement.clientHeight - 16)}px`;
}
const planWord = (n) => plural(n, "план", "плана", "планов");

// --- важные даты (дни рождения, годовщины…) наверху планов ---
// Дата висит в планах своего дня и cfg.dateLead дней до него. × убирает её до следующего раза (в этом году — только этот),
// убранное хранится здесь, на компьютере: на сервере дата остаётся (она каждый год). Убранная карточка улетает, на её месте
// DATE_UNDO мс строка «Убрала · ДР мамы» с «Вернуть», потом строка смыкается.
const DATE_ICON = { birthday: "🎂", anniversary: "💍", holiday: "🎉", deadline: "⏳", other: "📌" };
const hiddenDates = new Set(JSON.parse(localStorage.getItem("maid.datesHidden") || "[]"));
const DATE_UNDO = 5000; // мс: столько на месте убранной даты висит «Вернуть»
const dateUndo = new Map(); // ключ даты → таймер: только что убранные — строкой «Убрала · … Вернуть»
const dateKey = (d) => `${d.id}:${d.on}`;
function daysFrom(a, b) {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
}
function datesOf(day, withHidden = false) {
  const lead = Number(cfg.dateLead ?? 1);
  return (data?.dates ?? []).filter((d) => {
    const n = daysFrom(day, d.on);
    return n >= 0 && n <= lead && (withHidden || !hiddenDates.has(dateKey(d)));
  });
}
function yearsWord(n) {
  const a = n % 100, b = n % 10;
  return a > 10 && a < 20 ? "лет" : b === 1 ? "год" : b > 1 && b < 5 ? "года" : "лет";
}
function dateText(d, day) {
  const n = daysFrom(day, d.on);
  const today = day === data.day;
  const when = n === 0 ? (today ? "сегодня" : "в этот день") : n === 1 ? (today ? "завтра" : "на следующий день") : `через ${n} дн.`;
  return `<b class="pl-when">${DATE_ICON[d.type] ?? DATE_ICON.other} ${when}</b> · ${esc(d.title)}${d.age ? ` · ${d.age} ${yearsWord(d.age)}` : ""}`;
}
function toggleDate(key) {
  if (hiddenDates.has(key)) {
    hiddenDates.delete(key);
    clearTimeout(dateUndo.get(key));
    dateUndo.delete(key);
    return saveHiddenDates();
  }
  const hide = () => {
    hiddenDates.add(key);
    dateUndo.set(key, setTimeout(() => dropDateUndo(key), DATE_UNDO));
    saveHiddenDates();
  };
  const li = document.querySelector(`#planClock .pl-date[data-date="${CSS.escape(key)}"]`);
  if (!li || matchMedia("(prefers-reduced-motion: reduce)").matches) return hide();
  li.style.pointerEvents = "none";
  li.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(40px)" }], { duration: 300, easing: "ease-in", fill: "forwards" }).finished.then(hide, hide);
}
function saveHiddenDates() {
  // Старые годы не копить: оставить только даты, которые ещё впереди.
  const keep = [...hiddenDates].filter((k) => k.split(":")[1] >= data.day);
  localStorage.setItem("maid.datesHidden", JSON.stringify(keep));
  planClockDraw();
  render();
}
// Время «Вернуть» вышло — строка смыкается (высота и промежуток сетки до нуля), дата остаётся убранной.
function dropDateUndo(key) {
  const done = () => { dateUndo.delete(key); planClockDraw(); };
  const li = document.querySelector(`#planClock .pl-date.undo[data-date="${CSS.escape(key)}"]`);
  if (!li || matchMedia("(prefers-reduced-motion: reduce)").matches) return done();
  li.animate([{ height: `${li.offsetHeight}px`, opacity: 1 }, { height: "0px", opacity: 0, paddingTop: "0px", paddingBottom: "0px", marginTop: "-7px" }],
    { duration: DONE_SHUT, easing: "ease-in", fill: "forwards" }).finished.then(done, done);
}

// --- список планов дня ---
const planDone = new Map(); // id → { e, status, at } — отмеченные здесь: остаются в списке зачёркнутыми, пока панель открыта
// Выполненный план виден ещё DONE_FADE мс: карточка заливается цветом слева направо, галочка при наведении — × «отменить»;
// залилась — улетает вправо (DONE_FLY мс) и пропадает.
const DONE_FADE = 3000;
const DONE_FLY = 380;
const DONE_SHUT = 220;
const doneTimers = new Map(); // id → таймер ухода
// Текст карточки плана: время («11:00–12:00») и название; время тянется вверх-вниз — сдвиг по времени (retime).
function planLabel(e) {
  const when = e.time ? `<b class="pl-when">${timeSpan(e.time, e.end_time)}</b> · ` : ""; // без времени — только название
  return `${when}${esc(e.title)}${e.repeat || e.series ? ` <i class="pl-rep" title="Повторяется">🔁</i>` : ""}`;
}
const clockHm = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
function planSpan(e) {
  const start = minutesOf(e.time);
  if (start === null || start === undefined) return null;
  const end = minutesOf(e.end_time);
  return { start, end: end !== null && end > start ? end : start + NO_END_MIN };
}
function drawPlanList(box) {
  const today = clockDay === data.day;
  const d = new Date();
  const nowMin = d.getHours() * 60 + d.getMinutes();
  const ids = new Set();
  const list = [
    ...[...planDone.values()].filter((x) => x.e.date_iso === clockDay).map((x) => ({ ...x.e, _st: x.status })),
    ...plansOf(clockDay),
    ...clockGone.map((e) => ({ ...e, _st: e._ok ? undefined : "gone" })), // сделанная где-то ещё — пока как была, потом галочка (checkOff)
  ].filter((e) => !ids.has(e.id) && ids.add(e.id))
    .sort((a, b) => (minutesOf((clockEdits.get(a.id) ?? a).time) ?? 1441) - (minutesOf((clockEdits.get(b.id) ?? b).time) ?? 1441)); // правленый — на старом месте
  clockColors = new Map(layout(list, "24").map((x, i) => [x.e.id, ARC_COLORS[i % ARC_COLORS.length]]));
  const pins = datesOf(clockDay, true).filter((d) => !hiddenDates.has(dateKey(d)) || dateUndo.has(dateKey(d)));
  const pinCard = (d) => {
    const key = esc(dateKey(d));
    if (dateUndo.has(dateKey(d))) {
      return `<li class="pl-card pl-date undo" data-date="${key}"><span class="pl-text">Убрала · ${esc(d.title)}</span>`
        + `<button type="button" class="pl-undo" data-dact="1">Вернуть</button></li>`;
    }
    return `<li class="pl-card pl-date" data-date="${key}">
      <span class="pl-text">${dateText(d, clockDay)}</span>
      <button type="button" class="pl-x" data-dact="1" title="Убрать — больше не показывать до этой даты">×</button></li>`;
  };
  const open = list.filter((e) => !e._st).length;
  const tIds = new Set();
  let tasks = [...[...taskDone.values()].filter((x) => x.t.due_date === clockDay).map((x) => x.t), ...tasksOn(clockDay)]
    .filter((t) => !tIds.has(t.id) && tIds.add(t.id));
  // Перелёт под свёрнутой карточкой: панель выдвигается один раз — полоса дат и место под новый план. Пока едет полоса — пустое место
  // размером с карточку, после приезда — только новый план (остальные планы дня панель не растягивают).
  let shown = list, shownPins = pins;
  if (collapsed && foldFly) {
    const only = list.filter((e) => clockFresh.has(e.id) || e._out || e._mv || e._ok);
    const onlyTasks = tasks.filter((t) => clockFresh.has(`t${t.id}`));
    if (foldFly === "fly") {
      shown = [];
      shownPins = [];
      tasks = [];
    } else if (only.length || onlyTasks.length || foldSlots) {
      shown = only;
      shownPins = [];
      tasks = onlyTasks;
    }
  }
  // После приезда — пустые места до foldSlots (цепочка дней: место под самый занятый день, панель не прыгает).
  const hold = collapsed && foldFly === "fly" ? Math.max(1, foldSlots) : 0;
  const pad = collapsed && foldFly === "land" ? Math.max(0, foldSlots - shown.length - tasks.length) : 0;
  const dayName = today ? "Сегодня" : humanDay(clockDay);
  const count = [open && `${open} ${planWord(open)}`, tasks.length && `${tasks.length} ${taskWord(tasks.length)}`].filter(Boolean).join(" · ") || "планов нет";
  const past = clockDay < data.day;
  const taskCard = (t) => {
    const x = taskDone.get(t.id);
    const tools = x ? `<button type="button" class="pl-check on" data-tundo="1" title="Отменить — вернуть в задачи"><i>✓</i><b>×</b></button>`
      : `<button type="button" class="pl-x" data-tdel="1" title="Удалить задачу">×</button>
      <button type="button" class="pl-check" data-tdone="1" title="Сделано"></button>`;
    return `<li class="pl-card pl-task${x ? ` done leaving${x.fly ? " fly" : ""}` : ""}${clockFresh.has(`t${t.id}`) ? " fresh" : ""}${clockDay < data.day ? " late" : ""}" data-task="${t.id}">
      <span class="pl-text" title="Двойной щелчок — переименовать">${esc(t.title)}</span>${tools}</li>`;
  };
  const card = (e, beforeLoose = false) => {
    const st = e._st ?? "";
    const start = minutesOf(e.time);
    let end = minutesOf(e.end_time);
    if (start !== null && (end === null || end <= start)) end = start + NO_END_MIN;
    const past = today && !st && end !== null && end <= nowMin;
    const now = today && !st && start !== null && start <= nowMin && nowMin < end;
    const tools = st === "gone" ? "" : `${st ? "" : `<button type="button" class="pl-x" data-act="cancelled" title="Убрать из планов">×</button>`}
      <button type="button" class="pl-check${st === "done" ? " on" : st === "cancelled" ? " on off" : ""}" data-act="${st ? "active" : "done"}" title="${st ? "Отменить — вернуть в планы" : "Состоялось"}">${st === "done" ? "<i>✓</i><b>×</b>" : st === "cancelled" ? "<i>×</i><b>↺</b>" : ""}</button>`;
    const selected = !st && e.id === miniPlanId ? ' aria-current="true"' : "";
    return `<li class="pl-card${st ? ` ${st}` : ""}${e._out ? " out" : ""}${e._mv ? " mv" : ""}${past ? " past" : ""}${now ? " now" : ""}${clockEdits.has(e.id) ? " edit" : clockFresh.has(e.id) ? " fresh" : ""}${leaving(e.id)}${beforeLoose ? " pl-before-loose" : ""}" data-id="${e.id}"${selected} data-c="${(clockEdits.get(e.id) ?? e).time ? colorOf(e) : UNTIMED_COLOR}">
      <span class="pl-text" title="Двойной щелчок — переименовать">${planLabel(clockEdits.get(e.id) ?? e)}</span>${tools}</li>`;
  };
  // Сначала планы по часам, затем задачи и планы без часа. Между группами только отступ.
  // Под свёрнутой карточкой (перелёт) — как раньше, только карточки.
  const fullList = () => {
    const timed = list.filter((e) => (clockEdits.get(e.id) ?? e).time), untimed = list.filter((e) => !timed.includes(e));
    const rest = [...tasks.map(taskCard), ...untimed.map((e) => card(e))];
    const boundary = rest.length ? timed.length - 1 : -1;
    return `<ul class="pl-list">${shownPins.map(pinCard).join("")}${timed.map((e, i) => card(e, i === boundary)).join("")}`
      + (!timed.length && !rest.length && !shownPins.length ? `<li class="pl-empty">Свободный день.</li>` : "")
      + rest.join("")
      + (past ? "" : `<li class="pl-add-row"><button type="button" class="pl-add" data-add title="Добавить план" aria-label="Добавить план"></button></li>`) + "</ul>";
  };
  box.innerHTML = `
    ${headHtml(dayName, count)}
    <div class="pc-strip">
      <button type="button" class="pc-arrow" data-shift="-1" title="Неделя назад">‹</button>
      <div class="pc-days">${dayStrip()}</div>
      <button type="button" class="pc-arrow" data-shift="1" title="Неделя вперёд">›</button>
    </div>
    ${hold ? `<ul class="pl-list">${'<li class="pl-card pl-hold"></li>'.repeat(hold)}</ul>`
    : !(collapsed && foldFly) && (!past || list.length || tasks.length || pins.length) ? fullList()
    : shown.length || shownPins.length || tasks.length || pad ? `<ul class="pl-list">${shownPins.map(pinCard).join("")}${tasks.map(taskCard).join("")}${shown.map((e) => card(e)).join("")}${'<li class="pl-card pl-hold"></li>'.repeat(pad)}</ul>` : `<p class="pl-empty">Свободный день.</p>`}`;
  // Цвет полоски карточки — через CSSOM: строгая политика окна не пускает атрибуты style в разметке.
  for (const li of box.querySelectorAll(".pl-card[data-c]")) li.style.setProperty("--c", li.dataset.c);
  // Заливка продолжает идти с того же места, хотя список перерисован.
  for (const li of box.querySelectorAll(".pl-card.leaving")) {
    const x = goneOf(li);
    const at = x?.at ?? Date.now();
    li.style.setProperty("--fill-delay", `-${Math.min((x?.pausedAt || Date.now()) - at, DONE_FADE)}ms`);
    if (x?.pausedAt) li.classList.add("hold");
  }
  // Под свёрнутой карточкой — по содержимому (список ограничен в CSS), иначе — высотой с панель.
  box.style.height = collapsed ? "" : `${Math.min(Math.max($("#w")?.offsetHeight ?? 0, 320), box.parentElement.clientHeight - 16)}px`;
}
// Отсчёт до улёта. Пока мышь на карточке, он стоит (и заливка тоже) — чтобы карточка не улетела из-под курсора.
// Наведение, оставшееся от самого щелчка по галочке, не в счёт: пауза — только когда мышь ушла с карточки и вернулась.
// Отмеченный (галочка) и убранный (×) уходят одинаково: заливка, потом улёт; пока идёт заливка — можно вернуть.
const going = (x) => x?.status === "done" || x?.status === "cancelled";
function planCountdown(id) {
  const x = planDone.get(id);
  if (!going(x) || x.pausedAt) return;
  clearTimeout(doneTimers.get(id));
  doneTimers.set(id, setTimeout(() => planFly(id), Math.max(0, DONE_FADE - (Date.now() - x.at))));
}
function planHold(id, on) {
  const x = planDone.get(id);
  if (!going(x) || !x.at || x.fly) return;
  const li = document.querySelector(`#planClock .pl-card[data-id="${id}"]`);
  if (on && !x.pausedAt) {
    x.pausedAt = Date.now();
    clearTimeout(doneTimers.get(id));
    li?.classList.add("hold");
  } else if (!on && x.pausedAt) {
    x.at += Date.now() - x.pausedAt;
    x.pausedAt = 0;
    li?.classList.remove("hold");
    planCountdown(id);
  }
}
// Улёт вправо, потом место карточки плавно сжимается, и список подтягивается.
function planFly(id) {
  const x = planDone.get(id);
  if (!going(x)) return doneTimers.delete(id);
  x.fly = true;
  const li = document.querySelector(`#planClock .pl-card[data-id="${id}"]`);
  li?.classList.add("fly");
  doneTimers.set(id, setTimeout(() => {
    const done = () => { doneTimers.delete(id); if (planDone.get(id)?.fly) { planDone.delete(id); planClockDraw(); } };
    const el = document.querySelector(`#planClock .pl-card[data-id="${id}"]`);
    // Под свёрнутой карточкой после перелёта место держится (foldSlots): не сжимать — на его месте встанет пустая карточка.
    if (!el || (collapsed && foldFly)) return done();
    el.style.height = `${el.offsetHeight}px`;
    void el.offsetHeight;
    el.classList.add("shut");
    el.nextElementSibling?.classList.add("pull"); // промежуток сетки под карточкой тоже уходит (отрицательный отступ у пустой строки сетка не берёт)
    doneTimers.set(id, setTimeout(done, DONE_SHUT));
  }, DONE_FLY));
}
function leaving(id) {
  const x = planDone.get(id);
  return going(x) && x.at ? ` leaving${x.fly ? " fly" : ""}` : "";
}
// Галочка — состоялся, × — убрать (отменён); оба заливаются и улетают, щелчок по отметке до улёта — вернуть в планы.
// known — сам план, если меню открыли не в панели (ПКМ по ленте «Дальше»): панель тогда закрыта или на другом дне.
// ifSlot — отметка со свёрнутой карточки. Если время изменилось, оставляем решение за человеком.
async function setPlanStatus(id, status, known, ifSlot = null) {
  const e = ifSlot ? known : plansOf(clockDay).find((x) => x.id === id) ?? planDone.get(id)?.e ?? known;
  if (!e) return;
  clearTimeout(doneTimers.get(id));
  doneTimers.delete(id);
  if (status === "active") planDone.delete(id);
  else planDone.set(id, { e, status, at: Date.now() });
  if (!ifSlot) {
    planCountdown(id);
    lastPlans?.delete(id); // своё действие — не показывать его как «удалено где-то ещё»
  }
  planClockDraw();
  let result;
  try {
    const body = ifSlot ? { status, if_active: true, if_slot: ifSlot } : { status };
    result = await maid.api("POST", `/api/events/${id}`, body);
  } catch (err) {
    planDone.delete(id);
    planClockDraw();
    if (ifSlot) throw err;
    const msg = String(err?.message ?? err);
    say(/нет такого адреса|404/.test(msg) ? "Сервер ещё не умеет отмечать планы — его нужно обновить." : `Не вышло: ${errText(msg)}`, { kind: "error", retry: () => setPlanStatus(id, status, known), emotion: "worried", ms: 6000 });
    return;
  }
  if (status === "done") react?.("happy", 1800);
  farPlans.clear();
  if (ifSlot) maid.changed();
  await load();
  // watchPlans должен увидеть свою отметку в planDone даже при медленном ответе.
  if (ifSlot) planCountdown(id);
  else lastPlans?.delete(id);
  return result;
}

// Задача, отмеченная здесь, уходит как план: заливка DONE_FADE мс (пока можно вернуть — галочка при наведении ×), потом улёт.
const taskDone = new Map(); // id → { t, at, pausedAt, fly, armed }
const taskTimers = new Map();
const goneOf = (li) => (li?.dataset.task ? taskDone.get(Number(li.dataset.task)) : planDone.get(Number(li?.dataset.id)));
function taskCountdown(id) {
  const x = taskDone.get(id);
  if (!x || x.pausedAt) return;
  clearTimeout(taskTimers.get(id));
  taskTimers.set(id, setTimeout(() => taskFly(id), Math.max(0, DONE_FADE - (Date.now() - x.at))));
}
function taskHold(id, on) {
  const x = taskDone.get(id);
  if (!x || x.fly) return;
  const li = document.querySelector(`#planClock .pl-card[data-task="${id}"]`);
  if (on && !x.pausedAt) {
    x.pausedAt = Date.now();
    clearTimeout(taskTimers.get(id));
    li?.classList.add("hold");
  } else if (!on && x.pausedAt) {
    x.at += Date.now() - x.pausedAt;
    x.pausedAt = 0;
    li?.classList.remove("hold");
    taskCountdown(id);
  }
}
function taskFly(id) {
  const x = taskDone.get(id);
  if (!x) return taskTimers.delete(id);
  x.fly = true;
  document.querySelector(`#planClock .pl-card[data-task="${id}"]`)?.classList.add("fly");
  taskTimers.set(id, setTimeout(() => {
    const done = () => { taskTimers.delete(id); if (taskDone.get(id)?.fly) { taskDone.delete(id); planClockDraw(); } };
    const el = document.querySelector(`#planClock .pl-card[data-task="${id}"]`);
    if (!el || (collapsed && foldFly)) return done();
    el.style.height = `${el.offsetHeight}px`;
    void el.offsetHeight;
    el.classList.add("shut");
    el.nextElementSibling?.classList.add("pull");
    taskTimers.set(id, setTimeout(done, DONE_SHUT));
  }, DONE_FLY));
}
async function doneTaskHere(id, from = null) {
  const t = (data?.tasks ?? []).find((x) => x.id === id) ?? taskDone.get(id)?.t;
  if (!t || taskDone.has(id)) return;
  taskDone.set(id, { t, at: Date.now() });
  taskCountdown(id);
  planClockDraw();
  popTone(4);
  xpGain(from, "task");
  react?.("done", 4000);
  try {
    await maid.api("POST", `/api/tasks/${id}`, { status: "done" });
    xpSent();
    maid.changed();
  } catch (err) {
    clearTimeout(taskTimers.get(id));
    taskDone.delete(id);
    planClockDraw();
    xpUndo("task");
    say(err.message, { ms: 6000 });
    return;
  }
  setTimeout(() => load(), 900);
}
// Отмена до улёта: задача снова открыта и встаёт на место.
async function undoTaskHere(id) {
  const x = taskDone.get(id);
  if (!x || x.fly) return;
  clearTimeout(taskTimers.get(id));
  taskTimers.delete(id);
  taskDone.delete(id);
  planClockDraw();
  xpTake("task");
  try {
    await maid.api("POST", `/api/tasks/${id}`, { status: "open" });
    xpSent();
    maid.changed();
  } catch (err) {
    xpUndo("task", 1);
    say(err.message, { ms: 6000 });
  }
  await load();
}

// Задачи в панели планов — как планы: то же меню ПКМ, перенос и копия на день (перетащить, с Ctrl — копия), удаление (× или ПКМ).
// Время и повтор есть только у планов: задача, которой их задают, становится планом (asPlan), дальше — обычный план.
// Для общего кода переноса задача выглядит как план: { task: true, id, title, date_iso }.
const taskOf = (li) => {
  const t = (data?.tasks ?? []).find((x) => x.id === Number(li?.dataset.task));
  return t && { task: true, id: t.id, title: t.title, date_iso: t.due_date };
};
async function asPlan(e) {
  if (!e.task) return e;
  const made = await maid.api("POST", `/api/tasks/${e.id}/plan`, { date: e.date_iso });
  quietPlans.add(made.id); // панель остаётся на этом дне
  return made;
}
async function copyTask(t, day) {
  const where = humanDay(day);
  try {
    const r = await maid.api("POST", `/api/tasks/${t.id}/copy`, { date: day });
    if (r.duplicate) return say(`На ${where} «${t.title}» уже есть.`, { ms: 4000, mood: rinaMood("task_copy_dupe") });
    popTone(2);
    say(`Скопировала задачу «${t.title}» на ${where} ✓`, { ms: 4000 });
    maid.changed();
  } catch (err) {
    const msg = String(err?.message ?? err);
    say(/нет такого адреса|404/.test(msg) ? "Сервер ещё не умеет копировать задачи — его нужно обновить." : `Не вышло: ${errText(msg)}`, { kind: "error", retry: () => copyTask(t, day), emotion: "worried", ms: 6000 });
  }
}
async function deleteTask(t, li) {
  li.style.height = `${li.offsetHeight}px`;
  li.classList.add("fly");
  try {
    const r = await maid.api("POST", `/api/tasks/${t.id}`, { status: "deleted" });
    popTone(-1, { soft: true });
    // 5 секунд можно вернуть: та же отмена, что у «Отменить» (журнал правок мышью на сервере).
    say(`Удалила задачу «${t.title}».`, { ms: 5000, buttons: r.undo ? [{ text: "↩ Вернуть", run: () => restoreTask(t, r.undo) }] : [] });
    maid.changed();
  } catch (err) {
    li.classList.remove("fly");
    const msg = String(err?.message ?? err);
    say(/Invalid|enum|status/.test(msg) ? "Сервер ещё не умеет удалять задачи — его нужно обновить." : `Не вышло: ${errText(msg)}`, { kind: "error", retry: () => deleteTask(t, li), emotion: "worried", ms: 6000 });
  }
  setTimeout(() => load(), 400);
}
async function restoreTask(t, undo) {
  try {
    await maid.api("POST", "/api/undo", { messageId: undo });
    popTone(3);
    say(`Вернула «${t.title}» ✓`, { ms: 3000 });
    maid.changed();
  } catch (err) {
    say(`Не вышло: ${errText(err)}`, { kind: "error", retry: () => restoreTask(t, undo), emotion: "worried", ms: 6000 });
  }
  setTimeout(() => load(), 300);
}
async function moveTask(t, day, li) {
  li.style.height = `${li.offsetHeight}px`;
  li.classList.add("fly");
  try {
    const r = await maid.api("POST", `/api/tasks/${t.id}`, { due_date: day });
    popTone(2);
    say(`Перенесла задачу «${t.title}» на ${humanDay(day)} ✓`, { ms: 4000, undo: r.undo ?? null });
    maid.changed();
  } catch (err) {
    li.classList.remove("fly");
    say(`Не вышло: ${errText(err)}`, { kind: "error", retry: () => moveTask(t, day, li), emotion: "worried", ms: 6000 });
  }
  setTimeout(() => load(), 400);
}
// done — как отметить задачу сделанной там, откуда открыли меню (по умолчанию — галочка карточки в панели планов).
function openTaskMenu(t, li, x, y, done = () => doneTaskHere(t.id)) {
  closePlanMenu();
  const task = data.tasks?.find((row) => row.id === t.id);
  const account = data.account;
  const item = (act, text) => `<button type="button" data-act="${act}">${text}</button>`;
  const menu = document.createElement("div");
  menu.className = "pl-menu";
  // Как у плана (openPlanMenu); просроченную — на завтра от сегодня, а не от её прошлого дня.
  const next = dayAfter(t.date_iso < data.day ? data.day : t.date_iso, 1);
  menu.innerHTML = item("repeat", "🔁 Повторять…")
    + `<hr>`
    + item("time", "🕒 Задать время")
    + item("move", "↪ Перенести…")
    + (task && Array.isArray(data.task_groups) ? item("group", "Перенести в группу") : "")
    + item("copy", "⧉ Копия на завтра")
    + item("rename", "✎ Переименовать")
    + item("done", "✓ Сделано") + item("delete", "× Удалить задачу");
  showPlanMenu(menu, x, y);
  menu.addEventListener("click", (ev) => {
    const act = ev.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    closePlanMenu();
    if (act === "repeat") return openRepeat(t);
    if (act === "time") return openTime(t, x, y);
    if (act === "move") return openMovePick(t.title, dayAfter(next, -1), x, y, (day) => moveTask(t, day, li));
    if (act === "group") return widgetTaskGroups.picker(task, account, x, y);
    if (act === "copy") return copyTask(t, next);
    if (act === "rename") return openRename(t, li);
    if (act === "done") return done();
    deleteTask(t, li);
  });
}

function showClock(day, { fresh = [], gone = [], open = false, hand = false } = {}) {
  // Свёрнутый виджет — вручную (open) или когда запись легла на день или ушла с него (watchPlans).
  if (cfg.clock === "off" || (collapsed && !fresh.length && !gone.some(loudGone) && !open) || !data) return;
  // Открыт режим левой панели (leftpanel.js) — «Планы» не перебивают его: в шапке «Планы изменились», выедут после закрытия.
  // Открыли щелчком (hand, togglePlansOn) — панель, открытая руками, уступает «Планам».
  if (lpBlocksPlans(day, hand)) return;
  const box = $("#planClock");
  box.classList.toggle("mini-manual", miniPlanId !== null);
  box.title = miniPlanId !== null ? "" : collapsed ? "Щелчок — развернуть панель" : "Планы дня · щелчок — спрятать";
  clockDay = day;
  clockFresh = new Set(fresh);
  clockGone = gone;
  planClockDraw();
  box.classList.remove("hidden");
  syncDrawer();
  const stamped = stampEdits(box);
  const out = Math.max(ejectGone(box, day), checkGone(box), stamped, clashCards(box, stamped || 300));
  if (out) dropUntil = performance.now() + out;
  hideClockLater(fresh.length || out ? FLY_SHOWN + out : CLOCK_SHOWN);
}
function hideClock() {
  if (miniPlanId !== null) {
    closePlanMenu();
    miniPlanId = null;
    $("#planClock").classList.remove("mini-manual");
    syncMiniPlanLinks();
  }
  clearTimeout(clockHideTimer);
  // Виджет развернули щелчком по ящику «Планов» (lpFoldBack, leftpanel.js) — «Планы» ушли, виджет сворачивается обратно (решено 30.11).
  const back = lpFoldBack && !collapsed && !lp && !$("#planClock").classList.contains("hidden");
  $("#planClock").classList.add("hidden");
  planListDay = null; // открытая заново панель начинается сверху
  syncDrawer();
  dropCarry();
  planDone.clear();
  for (const t of doneTimers.values()) clearTimeout(t);
  doneTimers.clear();
  for (const t of dateUndo.values()) clearTimeout(t);
  dateUndo.clear();
  stripFrom = 0;
  clockFresh = new Set();
  clockGone = [];
  clockEdits = new Map();
  if (back) {
    lpFoldBack = false;
    foldAnimated(true);
  }
  // Корзина уходит вместе с панелью: убрать её, когда панель уже скрылась (иначе панель укоротится посреди ухода).
  const b = bin;
  bin = null;
  clearTimeout(binHideTimer);
  if (b) setTimeout(() => b.remove(), 480);
  stopFly();
}
// Выдвижная панель свёрнутого вида: карточка с головой горничной поднимается на её высоту (--drawer), панель раскрывается под ней.
// В режиме «вниз» (у верха экрана) под карточкой уже есть место — карточка стоит, панель встаёт прямо под неё и выше места до низа окна
// не растёт (высокая карточка — утро, вечер, строка ввода — съедает это место; список внутри прокручивается).
const DRAWER_SHOWN = 2_000;
function syncDrawer() {
  const st = $("#stage");
  const down = collapsed && st.classList.contains("down");
  // Ящик — «Планы» или режим левой панели (leftpanel.js, #modePanel): открыт всегда один.
  const mode = $("#modePanel");
  const box = mode && !mode.classList.contains("hidden") ? mode : $("#planClock");
  const open = collapsed && !box.classList.contains("hidden");
  st.style.setProperty("--drawer", open && !down ? `${box.offsetHeight + 6}px` : "0px");
  const lift = parseFloat(st.style.getPropertyValue("--lift")) || 0;
  for (const b of [$("#planClock"), mode]) {
    if (!b || (down && b.classList.contains("hidden"))) continue;
    b.style.maxHeight = down ? `${lift - 6}px` : "";
    b.style.bottom = down ? `${8 + lift - 6 - b.offsetHeight}px` : "";
  }
}
new ResizeObserver(() => syncDrawer()).observe($("#planClock"));
function hideClockLater(ms = CLOCK_SHOWN) {
  clearTimeout(clockHideTimer);
  if (miniPlanId !== null) return;
  if (collapsed) ms = Math.min(ms, DRAWER_SHOWN);
  // Пока полоса едет или карточки летят (и между днями цепочки) — не прятать, подождать.
  const busy = () => $("#planClock").classList.contains("flying") || performance.now() < dropUntil;
  // Под свёрнутой карточкой с корзиной — спрятать ровно тогда, когда последняя карточка в ней (а не до 1,2 с позже).
  const binWait = () => (collapsed && bin && !$("#planClock").classList.contains("flying") ? Math.max(40, dropUntil - performance.now()) : Math.min(ms, 1200));
  clockHideTimer = setTimeout(() => {
    if (clockHover) {
      // Курсор держит панель — корзина уезжает сама, чтобы не висеть.
      if (collapsed && bin && !bin.classList.contains("out") && performance.now() > dropUntil) hideBinLater(0);
      return hideClockLater();
    }
    busy() ? hideClockLater(binWait()) : hideClock();
  }, ms);
}

// После каждой загрузки данных: что из планов появилось, поменялось или пропало (неважно, где — здесь, в Telegram, с телефона).
const quietPlans = new Set(); // id планов, которые появились от своего действия здесь (копия перетаскиванием) — не переключать на их день
function watchPlans() {
  if (!data) return;
  const all = [...(data.events ?? []), ...(data.upcoming ?? [])];
  const due = (data.tasks ?? []).filter((t) => t.due_date);
  const now = new Map([...all.map((e) => [e.id, JSON.stringify(e)]), ...due.map((t) => [`t${t.id}`, JSON.stringify(t)])]);
  const prev = lastPlans;
  lastPlans = now;
  // Далёкие планы (дальше 14 дней) сервер отдаёт, только пока они свежие (15 мин): новый или изменённый — к его дню.
  const farRows = data.far_fresh ?? [];
  const farNow = new Map(farRows.map((e) => [e.id, JSON.stringify(e)]));
  const prevFar = lastFar;
  lastFar = farNow;
  const goneRows = data.gone_fresh;
  const prevGoneFresh = lastGoneFresh;
  lastGoneFresh = goneRows ? new Set(goneRows.map((e) => e.id)) : null;
  const doneRows = data.done_fresh;
  const prevDoneFresh = lastDoneFresh;
  lastDoneFresh = doneRows ? new Set(doneRows.map((e) => e.id)) : null;
  if (!prev) return;
  // Отменили или удалили (в чате, в Telegram, с телефона) — запись уходит со своего дня в чип; свои × в панели — без этого.
  const removed = prevGoneFresh ? goneRows.filter((e) => !prevGoneFresh.has(e.id) && !planDone.has(e.id) && e.date_iso >= data.day) : [];
  const out = new Set(removed.map((e) => e.id));
  // Отметили сделанным там же — панель едет к его дню, и галочка ставится сама, как от щелчка здесь.
  const finished = prevDoneFresh ? doneRows.filter((e) => !prevDoneFresh.has(e.id) && !planDone.has(e.id) && e.date_iso >= data.day) : [];
  const ok = new Set(finished.map((e) => e.id));
  const farFresh = prevFar ? farRows.filter((e) => prevFar.get(e.id) !== farNow.get(e.id) && !quietPlans.delete(e.id)) : [];
  const fresh = all.filter((e) => prev.get(e.id) !== now.get(e.id) && !quietPlans.delete(e.id));
  // В ручном ящике обновляем открытый день на месте, не уезжая к чужой записи или перенесённому плану.
  if (miniPlanId !== null) return planRedraw();
  // Задача — новая или поменялся срок (изменение названия не в счёт).
  const freshTasks = due.filter((t) => { const was = prev.get(`t${t.id}`); return !was || JSON.parse(was).due_date !== t.due_date; });
  // Поправили время или название (день тот же): на карточке старое зачёркивается, новое впечатывается поверх (stampEdits).
  const edited = new Map();
  for (const e of fresh) {
    const was = prev.get(e.id) && JSON.parse(prev.get(e.id));
    if (was && was.date_iso === e.date_iso && (was.title !== e.title || was.time !== e.time || was.end_time !== e.end_time)) edited.set(e.id, was);
  }
  if (edited.size) clockEdits = edited;
  const gone = [...prev].filter(([id]) => !now.has(id)).map(([, j]) => JSON.parse(j))
    .filter((e) => e.date_iso >= data.day && !planDone.has(e.id) && !turnedTask.delete(e.id))
    .map((e) => (out.has(e.id) ? { ...e, _out: true } : ok.has(e.id) ? { ...e, _ok: true } : e));
  // Далёкие (их не было в списке) — тоже.
  for (const e of removed) if (!gone.some((g) => g.id === e.id)) gone.push({ ...e, _out: true });
  for (const e of finished) if (!gone.some((g) => g.id === e.id)) gone.push({ ...e, _ok: true });
  // Перенесли один план на другой день (в чате, в Telegram, с телефона): карточка уезжает со старого дня на новый (moveDay).
  if (fresh.length === 1 && !freshTasks.length && !gone.length && $("#planClock").classList.contains("hidden")) {
    const was = prev.get(fresh[0].id) && JSON.parse(prev.get(fresh[0].id));
    if (was && was.date_iso !== fresh[0].date_iso && was.date_iso >= data.day && fresh[0].date_iso >= data.day) return moveDay(was, fresh[0]);
  }
  if (!fresh.length && !freshTasks.length && !gone.length) {
    // Стрелка и прошедшие планы. Пока план выпадает из чипа дня в список, не перерисовывать: опрос раз в 5 с (данные меняются
    // и от учёта времени за ПК) сносил карточку посреди полёта — план просто появлялся.
    if (!$("#planClock").classList.contains("hidden")) { if (performance.now() > dropUntil) planRedraw(); }
    else if (farFresh.length) {
      farPlanRun++; // уже нашли — поиск после своей записи (farPlanSoon) не нужен
      const days = new Set(farFresh.map((e) => e.date_iso));
      flyToDay(farFresh[0].date_iso, { fresh: farFresh.filter((e) => e.date_iso === farFresh[0].date_iso).map((e) => e.id), more: days.size - 1 });
    }
    return;
  }
  const day = fresh[0]?.date_iso ?? freshTasks[0]?.due_date ?? (gone.find(loudGone) ?? gone[0]).date_iso;
  const freshKeys = [...fresh.map((e) => e.id), ...freshTasks.map((t) => `t${t.id}`)];
  // Записи легли на разные дни или ушли с разных дней (несколько одним сообщением): полоса едет по этим дням по очереди (chainDays).
  const chain = [...new Set([...fresh.map((e) => e.date_iso), ...freshTasks.map((t) => t.due_date), ...gone.filter(loudGone).map((e) => e.date_iso)])]
    .filter((d) => d >= data.day).sort();
  if (chain.length > 1 && $("#planClock").classList.contains("hidden")) return chainDays(chain, fresh, freshTasks, gone);
  // Панель была спрятана, а план — на другой день: едем к нему по полосе (свои действия в открытой панели — без этого).
  if ((freshKeys.length || gone.some(loudGone)) && day > data.day && $("#planClock").classList.contains("hidden")) {
    const days = new Set([...fresh.map((e) => e.date_iso), ...freshTasks.map((t) => t.due_date)]);
    return flyToDay(day, { fresh: freshKeys, gone: gone.filter((e) => e.date_iso === day), more: days.size - 1 });
  }
  showClock(day, { fresh: freshKeys, gone: gone.filter((e) => e.date_iso === day) });
}

$("#planClock").addEventListener("mouseenter", () => { clockHover = true; });
$("#planClock").addEventListener("mouseleave", () => { clockHover = false; hideClockLater(); });
// Пауза отсчёта у выполненного плана: мышь ушла с карточки — «взвести», вернулась — стоп, ушла снова — дальше.
$("#planClock").addEventListener("mouseover", (e) => {
  const li = e.target.closest(".pl-card.leaving");
  if (!li || li.contains(e.relatedTarget) || !goneOf(li)?.armed) return;
  if (li.dataset.task) taskHold(Number(li.dataset.task), true);
  else planHold(Number(li.dataset.id), true);
});
$("#planClock").addEventListener("mouseout", (e) => {
  const li = e.target.closest(".pl-card.leaving");
  if (!li || li.contains(e.relatedTarget)) return;
  const x = goneOf(li);
  if (x) x.armed = true;
  if (li.dataset.task) taskHold(Number(li.dataset.task), false);
  else planHold(Number(li.dataset.id), false);
});
$("#planClock").addEventListener("click", (e) => {
  if (e.target.closest(".pc-close")) return hideClock();
  const tdone = e.target.closest("[data-tdone]");
  if (tdone) {
    doneTaskHere(Number(tdone.closest(".pl-card").dataset.task), tdone);
    return hideClockLater();
  }
  const tundo = e.target.closest("[data-tundo]");
  if (tundo) {
    undoTaskHere(Number(tundo.closest(".pl-card").dataset.task));
    return hideClockLater();
  }
  const tdel = e.target.closest("[data-tdel]");
  if (tdel) {
    const li = tdel.closest(".pl-card");
    const t = taskOf(li);
    if (t) deleteTask(t, li);
    return hideClockLater();
  }
  const dact = e.target.closest("[data-dact]");
  if (dact) {
    toggleDate(dact.closest(".pl-card").dataset.date);
    return hideClockLater();
  }
  const act = e.target.closest("[data-act]");
  if (act) {
    setPlanStatus(Number(act.closest(".pl-card").dataset.id), act.dataset.act);
    return hideClockLater();
  }
  const arrow = e.target.closest(".pc-arrow");
  if (arrow) {
    goDay(dayAfter(clockDay, Number(arrow.dataset.shift) * (DAYS_AHEAD + 1)), { week: true });
    return hideClockLater();
  }
  if (e.target.closest("[data-today]")) {
    goDay(data.day, { center: true });
    return hideClockLater();
  }
  if (e.target.closest("[data-cal]")) return calShut ? (calShut = false) : openCalendar(clockDay);
  const chip = e.target.closest(".day-chip");
  if (chip && swipedAt > Date.now() - 250) return;
  if (chip) {
    flyNote = null;
    clockDay = chip.dataset.day;
    clockFresh = new Set();
    clockGone = [];
    planClockDraw();
    return hideClockLater();
  }
  const add = e.target.closest("[data-add]");
  const gap = e.target.closest(".pl-gap");
  if (add || gap) return openNewPlan(add ?? gap, gap ? { from: Number(gap.dataset.from), to: Number(gap.dataset.to) } : null);
  if (!e.target.closest(".plan-arc, .pl-list, .pl-empty, .pc-strip, .pc-head")) hideClock();
});
// Листание дат: колесо над полосой — день вперёд/назад (Shift — неделя), полосу можно тянуть мышью, стрелки — неделя,
// «Сегодня» — назад к сегодня, щелчок по дате в заголовке — календарь месяца. Можно и в прошлое: посмотреть, что было.
const CAL_ICO = `<svg class="pc-cal-ico" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="2.2"/><path d="M2 6.5h12M5.5 1.6v3M10.5 1.6v3"/><circle cx="5.4" cy="9.4" r=".9"/><circle cx="8" cy="9.4" r=".9"/><circle cx="10.6" cy="9.4" r=".9"/></svg>`;
function headHtml(dayName, count) {
  if (flyNote) return `<div class="pc-head"><button type="button" class="pc-title" data-cal title="Календарь месяца"><b>${esc(dayName)}</b>${CAL_ICO}</button><span class="pc-far">${esc(flyNote)}</span></div>`;
  const back = clockDay !== data.day ? `<button type="button" class="pc-today" data-today title="Вернуться к сегодня">${clockDay < data.day ? "Сегодня →" : "← Сегодня"}</button>` : "";
  const close = miniPlanId === null ? "" : `<button type="button" class="lp-btn pc-close" title="Закрыть (Esc)" aria-label="Закрыть планы"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>`;
  return `<div class="pc-head"><button type="button" class="pc-title" data-cal title="Календарь месяца"><b>${esc(dayName)}</b>${CAL_ICO}</button>${back || `<span>${count}</span>`}${close}</div>`;
}
/** Показать день: полоса сдвигается ровно настолько, чтобы он был виден (center — по середине, week — вместе с ним на неделю). */
function goDay(day, { center = false, week = false } = {}) {
  const n = daysFrom(data.day, day);
  const was = stripFrom;
  if (day === data.day && center) stripFrom = 0;
  else if (week) stripFrom += n - daysFrom(data.day, clockDay);
  else if (center || n < stripFrom - 7 || n > stripFrom + DAYS_AHEAD + 7) stripFrom = n - Math.floor(DAYS_AHEAD / 2);
  else if (n < stripFrom) stripFrom = n;
  else if (n > stripFrom + DAYS_AHEAD) stripFrom = n - DAYS_AHEAD;
  const moved = day !== clockDay;
  flyNote = null;
  clockDay = day;
  clockFresh = new Set();
  clockGone = [];
  planClockDraw();
  if (stripFrom !== was) slideStrip(Math.sign(stripFrom - was));
  if (moved) popTone(0, { vol: 0.05, soft: true });
  loadFar();
}
function slideStrip(dir) {
  const el = $("#planClock .pc-days");
  if (!el || !dir) return;
  el.classList.remove("slide-l", "slide-r");
  void el.offsetWidth; // чтобы анимация шла заново при каждом шаге
  el.classList.add(dir > 0 ? "slide-l" : "slide-r");
}
// Тянут план и держат его над стрелкой полосы — дни листаются по одному, сколько угодно далеко; дольше держишь — быстрее.
function flipWhileDragging(d, arrow) {
  const dir = arrow ? Number(arrow.dataset.shift) : 0;
  if (d.flip?.dir === dir) return;
  clearTimeout(d.flip?.timer);
  document.querySelector("#planClock .pc-arrow.hot")?.classList.remove("hot");
  d.flip = dir ? { dir, steps: 0, timer: 0 } : null;
  if (!dir) return;
  arrow.classList.add("hot");
  const step = () => {
    if (planDrag !== d || d.flip?.dir !== dir) return;
    stripFrom += dir;
    d.flip.steps++;
    redrawStrip();
    slideStrip(dir);
    document.querySelector(`#planClock .pc-arrow[data-shift="${dir}"]`)?.classList.add("hot");
    popTone(0, { vol: 0.04, soft: true });
    loadFar();
    d.flip.timer = setTimeout(step, d.flip.steps < 4 ? 420 : d.flip.steps < 10 ? 240 : 140);
  };
  d.flip.timer = setTimeout(step, 380);
}
// Колесо: тачпад шлёт много мелких шагов — копим до 60.
let wheelAcc = 0;
$("#planClock").addEventListener("wheel", (ev) => {
  if (!ev.target.closest(".pc-strip, .pc-head")) return;
  ev.preventDefault();
  wheelAcc += Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY;
  if (Math.abs(wheelAcc) < 60) return;
  const step = Math.sign(wheelAcc) * (ev.shiftKey ? DAYS_AHEAD + 1 : 1);
  wheelAcc = 0;
  goDay(dayAfter(clockDay, step), { week: ev.shiftKey });
  hideClockLater();
}, { passive: false });
// Тянуть полосу: на ширину дня — полоса сдвигается на день, отпустил — встаёт на место.
let stripSwipe = null;
let swipedAt = 0;
$("#planClock").addEventListener("pointerdown", (ev) => {
  const days = ev.target.closest(".pc-days");
  if (ev.button !== 0 || !days || planDrag) return;
  stripSwipe = { x: ev.clientX, from: stripFrom, w: (days.firstElementChild?.offsetWidth ?? 40) + 3, moved: false, id: ev.pointerId, steps: 0 };
});
$("#planClock").addEventListener("pointermove", (ev) => {
  const sw = stripSwipe;
  if (!sw || ev.pointerId !== sw.id) return;
  const dx = ev.clientX - sw.x;
  if (!sw.moved && Math.abs(dx) < 6) return;
  if (!sw.moved) {
    sw.moved = true;
    $("#planClock").setPointerCapture(ev.pointerId);
    $("#planClock").classList.add("swiping");
  }
  const steps = Math.round(-dx / sw.w);
  if (steps !== sw.steps) {
    sw.steps = steps;
    stripFrom = sw.from + steps;
    planClockDraw();
    popTone(0, { vol: 0.04, soft: true });
  }
  const el = $("#planClock .pc-days");
  if (el) el.style.transform = `translateX(${dx + steps * sw.w}px)`;
});
function endSwipe(ev) {
  const sw = stripSwipe;
  if (!sw || ev.pointerId !== sw.id) return;
  stripSwipe = null;
  if (!sw.moved) return;
  swipedAt = Date.now();
  $("#planClock").classList.remove("swiping");
  // Выбранный день ушёл за край — выбираем ближний видимый.
  const n = daysFrom(data.day, clockDay);
  if (n < stripFrom || n > stripFrom + DAYS_AHEAD) {
    clockDay = dayAfter(data.day, n < stripFrom ? stripFrom : stripFrom + DAYS_AHEAD);
    planClockDraw();
  }
  const el = $("#planClock .pc-days");
  if (el) {
    el.classList.add("settle");
    requestAnimationFrame(() => { el.style.transform = ""; });
  }
  loadFar();
  hideClockLater();
}
$("#planClock").addEventListener("pointerup", endSwipe);
$("#planClock").addEventListener("pointercancel", endSwipe);

// Календарь месяца: точки — сколько планов в день, золотая — важная дата; ‹ › и колесо — месяц; щелчок по дню — показать его.
const MONTH_NAMES = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
function openCalendar(day) {
  closePlanMenu();
  const box = document.createElement("div");
  box.className = "pl-menu pc-cal";
  let month = day.slice(0, 7);
  const rows = new Map();
  const lastOf = (mon) => { const [y, m] = mon.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
  const draw = () => {
    const [y, m] = month.split("-").map(Number);
    const lead = (wdOf(`${month}-01`) + 6) % 7;
    const cells = Array.from({ length: lead }, () => `<i></i>`);
    for (let d = 1; d <= lastOf(month); d++) {
      const iso = `${month}-${String(d).padStart(2, "0")}`;
      const n = (nearDay(iso) || farPlans.has(iso) ? plansOf(iso).length : 0) + tasksOn(iso).length;
      const big = (data.dates ?? []).some((x) => x.on === iso);
      const dots = n ? `<span class="cal-dots">${"<em></em>".repeat(Math.min(n, 3))}</span>` : "";
      const cls = [iso === clockDay && "on", iso === data.day && "today", iso < data.day && "past", big && "big"].filter(Boolean).join(" ");
      cells.push(`<button type="button" data-go="${iso}" class="${cls}" title="${esc(humanDay(iso))}${n ? ` · ${n} ${planWord(n)}` : ""}">${d}${dots}</button>`);
    }
    box.innerHTML = `<div class="cal-top"><button type="button" data-m="-1" title="Месяц назад">‹</button>
      <b>${MONTH_NAMES[m - 1]} ${y}</b><button type="button" data-m="1" title="Месяц вперёд">›</button></div>
      <div class="cal-wd">${WD_ORDER.map((d) => `<span>${WD_SHORT[d]}</span>`).join("")}</div>
      <div class="cal-grid">${cells.join("")}</div>
      ${month !== data.day.slice(0, 7) ? `<button type="button" class="cal-today" data-go="${data.day}">К сегодня</button>` : ""}`;
  };
  const fetchMonth = async () => {
    if (rows.has(month)) return;
    const mon = month;
    rows.set(mon, true);
    try {
      await loadRange(`${mon}-01`, `${mon}-${String(lastOf(mon)).padStart(2, "0")}`);
    } catch {
      return;
    }
    if (planMenu === box && month === mon) draw();
  };
  const shiftMonth = (k) => {
    const [y, m] = month.split("-").map(Number);
    month = new Date(Date.UTC(y, m - 1 + k, 1)).toISOString().slice(0, 7);
    popTone(k > 0 ? 1 : -1, { vol: 0.05, soft: true });
    draw();
    keepIn(box);
    fetchMonth();
  };
  draw();
  const r = $("#planClock .pc-title").getBoundingClientRect();
  showPlanMenu(box, r.left, r.bottom + 4);
  fetchMonth();
  let acc = 0;
  box.addEventListener("wheel", (ev) => {
    ev.preventDefault();
    acc += ev.deltaY;
    if (Math.abs(acc) < 60) return;
    shiftMonth(Math.sign(acc));
    acc = 0;
  }, { passive: false });
  box.addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    if (b.dataset.m) return shiftMonth(Number(b.dataset.m));
    if (b.dataset.go) {
      closePlanMenu();
      clockHover = $("#planClock").matches(":hover");
      goDay(b.dataset.go, { center: true });
    }
  });
}

// План дальше 14 дней в данные виджета не попадает (сервер отдаёт только ближние), и watchPlans его не видит. Поэтому после ответа,
// где записан план: если панель так и не открылась, найти этот план среди дальних (по названию, самый новый) и съездить к его дню.
let farPlanRun = 0;
let dropUntil = 0; // до этого времени новые планы выпадают из чипа в список — watchPlans их не перерисовывает
function farPlanSoon(changes) {
  const titles = new Set(changes.filter((c) => c.kind === "event").map((c) => c.title));
  const run = ++farPlanRun;
  setTimeout(async () => {
    if (run !== farPlanRun || !data || !$("#planClock").classList.contains("hidden")) return;
    const from = dayAfter(data.day, NEAR_DAYS + 1);
    let rows;
    try {
      rows = await loadRange(from, dayAfter(data.day, 400));
    } catch {
      return;
    }
    const known = new Set([...(lastPlans?.keys() ?? [])]);
    const e = rows.filter((x) => titles.has(x.title) && x.status !== "deleted" && !known.has(x.id)).sort((a, b) => b.id - a.id)[0];
    if (!e || run !== farPlanRun || !$("#planClock").classList.contains("hidden")) return;
    flyToDay(e.date_iso, { fresh: [e.id] });
  }, 1500);
}

// Новый план на другой день (из чата, Telegram, с телефона): панель открывается на сегодня, полоса едет день за днём к его дню —
// видно, через сколько дней, — там план появляется, и через несколько секунд панель уходит сама (если мышь не над ней).
const FLY_SHOWN = 2_000; // и для нового плана на ближний день — после того, как он появился в списке
let flyNote = null; // «через 5 дней» — в заголовке вместо числа планов, пока не начали листать сами
let flyRun = 0;
const dayWord = (n) => {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? "день" : a >= 2 && a <= 4 && (b < 12 || b > 14) ? "дня" : "дней";
};
const inDays = (n) => (n === 1 ? "завтра" : `через ${n} ${dayWord(n)}`);
let foldFly = null; // "fly" — полоса едет под свёрнутой карточкой, "land" — приехали (drawPlanList)
let foldSlots = 1; // сколько карточек места оставить под свёрнутой карточкой (новые и уходящие)
function stopFly() {
  const was = $("#planClock").classList.contains("flying") || foldFly;
  dropCarry();
  foldFly = null;
  flyRun++;
  flyNote = null;
  $("#planClock").classList.remove("flying");
  if (was && !$("#planClock").classList.contains("hidden")) planClockDraw();
}
// start — полоса едет не от сегодня, а от этого дня (номер от сегодня) с того места, где стоит (перенос плана, moveDay);
// then — по приезде вместо выпадения новых карточек (первая часть переноса).
// next — после приезда и выпадения карточек ехать дальше (chainDays); slots — место под свёрнутой карточкой на всю цепочку.
// linger — сколько постоять на дне после выпадения карточек (в длинной цепочке дней — меньше).
function flyToDay(day, { fresh = [], gone = [], more = 0, start = null, then = null, next = null, slots = null, linger = 1400 } = {}) {
  const n = daysFrom(data.day, day);
  if (n <= 0 && start === null) return showClock(day, { fresh, gone });
  const run = ++flyRun;
  const s0 = start === null ? 0 : stripFrom;
  stripFrom = s0;
  foldFly = collapsed ? "fly" : null;
  foldSlots = slots ?? Math.max(fresh.length + gone.filter((e) => loudGone(e) || e._mv).length, start === null ? 0 : 1);
  if (start === null) showClock(data.day, { fresh, open: true }); // open — чтобы панель выдвинулась и под свёрнутой карточкой
  else {
    clockDay = dayAfter(data.day, start);
    clockFresh = new Set();
    clockGone = [];
  }
  const box = $("#planClock");
  if (box.classList.contains("hidden")) return; // панель выключена или свёрнута
  clearTimeout(clockHideTimer);
  box.classList.add("flying");
  // Полоса едет одним движением: на время полёта в ней лента из всех дней до нужного (очень далёкие — последние 120),
  // лента сдвигается непрерывно, выделение идёт по дням. Медленный старт, разгон, плавная остановка — одна кривая.
  const last = Math.max(0, n - DAYS_AHEAD); // с какого дня полоса начнётся в конце
  const from = start === null ? Math.max(0, n - 120) : Math.min(s0, last); // первый день ленты
  const upTo = start === null ? n : Math.max(s0, last) + DAYS_AHEAD; // последний
  const k0 = start ?? from; // день, с которого едет выделение
  const sh0 = s0 - from; // сдвиг ленты в начале и в конце
  const sh1 = Math.max(from, last) - from;
  // Дальние дни (их нет в /api/today) — загрузить заново, пока полоса едет: к приезду новый план уже в списке и выпадает из чипа.
  let ready = nearDay(day);
  if (!ready) {
    const a = dayAfter(data.day, last), b = dayAfter(data.day, last + DAYS_AHEAD);
    for (let d = a; d <= b; d = dayAfter(d, 1)) farPlans.delete(d);
    loadRange(a, b).catch(() => {}).finally(() => { ready = true; });
  }
  const dur = Math.min(2200, Math.max(800, 650 + Math.abs(n - k0) * 45));
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
  let lastK = -1;
  let tickAt = 0;
  let rail = null;
  let step = 0;
  const mount = () => {
    const days = $("#planClock .pc-days");
    if (!days || !days.getBoundingClientRect().width) return null;
    // Ширина дня — как в обычной полосе: 7 равных колонок с зазором 3 px.
    const w = (days.getBoundingClientRect().width - 3 * DAYS_AHEAD) / (DAYS_AHEAD + 1);
    step = w + 3;
    days.classList.add("rail-box");
    days.innerHTML = `<div class="fly-rail">${dayStrip(from, upTo - from + 1)}</div>`;
    const r = days.firstElementChild;
    r.style.gridTemplateColumns = `repeat(${upTo - from + 1}, ${w}px)`;
    return r;
  };
  const frame = (at, t0) => {
    if (run !== flyRun) return;
    if (!rail?.isConnected) rail = mount();
    const t = Math.min(1, (at - t0) / dur);
    const e = ease(t);
    const k = k0 + (n - k0) * e; // выбранный день
    const shift = sh0 + (sh1 - sh0) * e; // лента едет по той же кривой с первого кадра
    if (rail) rail.style.transform = `translateX(${(-shift * step).toFixed(1)}px)`;
    // Переносимая карточка едет билетиком над выделенным днём.
    if (flyCarry && rail) {
      const r = rail.getBoundingClientRect();
      ride(flyCarry, r.left + (k - from + 0.5) * step - 1.5, r.top - 2, at);
    }
    const kd = Math.round(k);
    if (kd !== lastK && t < 1) {
      lastK = kd;
      const d = dayAfter(data.day, kd);
      rail?.querySelector(".day-chip.on")?.classList.remove("on");
      rail?.querySelector(`.day-chip[data-day="${d}"]`)?.classList.add("on");
      const b = $("#planClock .pc-title b");
      if (b) b.textContent = kd === 0 ? "Сегодня" : humanDay(d);
      const far = $("#planClock .pc-far");
      if (far) far.textContent = kd ? inDays(kd) : "";
      if (at - tickAt > 45) {
        tickAt = at;
        popTone(Math.round((Math.abs(kd - k0) / Math.max(1, Math.abs(n - k0))) * 7), { vol: 0.03, soft: true });
      }
    }
    if (t < 1 || !ready) return requestAnimationFrame((a) => frame(a, t0));
    // Приехали: обычная полоса на том же месте, план появляется, чип подпрыгивает.
    stripFrom = last;
    clockDay = day;
    clockFresh = new Set(fresh);
    clockGone = gone;
    flyNote = inDays(n) + (more ? ` · ещё ${more}` : "");
    if (foldFly) foldFly = "land";
    box.classList.remove("flying");
    planClockDraw();
    const chip = $(`#planClock .day-chip[data-day="${day}"]`);
    chip?.classList.add("landed");
    popTone(7, { vol: 0.09 });
    if (then) {
      dropUntil = performance.now() + 4000;
      return then(box, chip);
    }
    // Новые карточки не «уже были»: выпадают из чипа дня в список.
    const cards = [...box.querySelectorAll(".pl-card.fresh")];
    cards.forEach((card, i) => dropIn(card, chip, 160 + i * 140, i ? null : flyCarry));
    flyCarry = null;
    // Отменённые и удалённые — зачёркиваются и улетают в чип своего дня.
    const stamped = stampEdits(box, 160 + cards.length * 140 + 150);
    const out = Math.max(ejectGone(box, day, 160 + cards.length * 140 + 200, !!next), checkGone(box, 160 + cards.length * 140 + 300), stamped,
      clashCards(box, stamped || 160 + cards.length * 140 + 380));
    const settle = Math.max(160 + cards.length * 140 + linger, out);
    dropUntil = performance.now() + settle + (next ? 500 : 0);
    loadFar();
    if (next) return void setTimeout(() => { if (run === flyRun) next(); }, settle + 250);
    hideClockLater(FLY_SHOWN + out);
  };
  flyNote = " "; // заголовок с местом под «через N дней»
  planClockDraw();
  setTimeout(() => {
    if (run !== flyRun) return;
    rail = mount();
    requestAnimationFrame((a) => frame(a, a));
  }, 420);
}
// Несколько записей на разных днях: полоса едет к первому дню, там новые выпадают и ушедшие улетают в чип, потом от него — к следующему,
// и так до CHAIN_DAYS дней (остальные — «ещё N» в заголовке). Под свёрнутой карточкой место — под самый занятый день, панель не прыгает.
const CHAIN_DAYS = 5;
function chainDays(all, fresh, freshTasks, gone) {
  const days = all.slice(0, CHAIN_DAYS);
  const keysOn = (d) => [...fresh.filter((e) => e.date_iso === d).map((e) => e.id), ...freshTasks.filter((t) => t.due_date === d).map((t) => `t${t.id}`)];
  const goneOn = (d) => gone.filter((e) => e.date_iso === d);
  const slots = Math.max(...days.map((d) => keysOn(d).length + goneOn(d).filter(loudGone).length));
  const step = (i) => {
    const d = days[i];
    const opts = { fresh: keysOn(d), gone: goneOn(d), more: all.length - 1 - i, slots, next: i < days.length - 1 ? () => step(i + 1) : null,
      linger: days.length > 3 ? 900 : 1400 };
    if (i) return flyToDay(d, { ...opts, start: daysFrom(data.day, days[i - 1]) });
    if (d > data.day) return flyToDay(d, opts);
    // Первый день — сегодня: полоса уже на нём, отсюда и едем дальше.
    foldFly = collapsed ? "land" : null;
    showClock(d, { fresh: opts.fresh, gone: opts.gone, open: true });
    const box = $("#planClock");
    if (box.classList.contains("hidden")) return;
    clearTimeout(clockHideTimer);
    const run = flyRun;
    const out = opts.gone.filter((e) => e._out).length;
    const ok = opts.gone.filter((e) => e._ok).length;
    const edits = opts.fresh.filter((id) => clockEdits.has(id)).length;
    const clash = opts.fresh.some((id) => clashOf(id, d)) ? CLASH_TIME : 0;
    setTimeout(() => { if (run === flyRun && !box.classList.contains("hidden")) step(1); },
      Math.max(1500 + opts.fresh.length * 140, out ? 1900 + out * 180 : 0, ok ? 300 + ok * 260 + DONE_FADE + DONE_FLY + DONE_SHUT : 0,
        (edits ? 300 + edits * STAMP_GAP + STAMP_TIME : 300) + clash));
  };
  step(0);
}
// Перенос плана на другой день: полоса едет к старому дню, карточка там поднимается, уменьшается в билетик над чипом дня,
// едет с выделением по полосе к новому дню и выпадает в его список, как новая.
let flyCarry = null; // билетик переносимой карточки, пока едет по полосе
function moveDay(was, e) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return flyToDay(e.date_iso, { fresh: [e.id] });
  const leave = (box, chip) => {
    const run = flyRun;
    setTimeout(() => {
      const card = box.querySelector(`.pl-card.mv[data-id="${was.id}"]`);
      if (run !== flyRun || !card) return flyToDay(e.date_iso, { fresh: [e.id] });
      const at = card.getBoundingClientRect();
      const ghost = card.cloneNode(true);
      ghost.classList.remove("gone", "mv");
      ghost.classList.add("pl-ghost", "move");
      ghost.style.setProperty("--c", getComputedStyle(card).getPropertyValue("--c"));
      Object.assign(ghost.style, { left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px`, transformOrigin: "50% 50%" });
      ghost._cx = at.left + at.width / 2;
      ghost._cy = at.top + at.height / 2;
      document.body.append(ghost);
      card.style.visibility = "hidden";
      if (!foldFly) card.animate([{ height: `${at.height}px` }, { height: "0px", minHeight: "0px", paddingTop: "0px", paddingBottom: "0px", marginTop: "-7px" }],
        { duration: 320, delay: 350, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" });
      popTone(4, { vol: 0.05, soft: true });
      const to = chip?.isConnected ? chip.getBoundingClientRect() : { left: at.left, top: at.top - 60, width: 30, height: 30 };
      const end = `translate(${to.left + to.width / 2 - ghost._cx}px, ${to.top - 2 - ghost._cy}px) scale(.2)`;
      flyCarry = ghost;
      const lift = ghost.animate([
        { transform: "none", offset: 0 },
        { transform: "translate(-3px, -9px) scale(1.05) rotate(-2deg)", offset: 0.3 },
        { transform: end, offset: 1 },
      ], { duration: 700, easing: "cubic-bezier(.45, 0, .3, 1)" });
      lift.onfinish = () => {
        ghost.style.transform = end;
        if (flyCarry !== ghost) return ghost.remove();
        popTone(6, { vol: 0.05, soft: true });
        flyToDay(e.date_iso, { fresh: [e.id], start: daysFrom(data.day, was.date_iso) });
      };
    }, 380);
  };
  const mv = { ...was, _mv: true };
  if (was.date_iso > data.day) return flyToDay(was.date_iso, { gone: [mv], then: leave });
  // Старый день — сегодня: полоса уже на нём.
  foldFly = collapsed ? "land" : null;
  foldSlots = 1;
  showClock(was.date_iso, { gone: [mv], open: true });
  const box = $("#planClock");
  if (!box.classList.contains("hidden")) leave(box, box.querySelector(`.day-chip[data-day="${was.date_iso}"]`));
}
// Билетик над точкой (x, y) экрана, слегка покачивается.
function ride(ghost, x, y, at) {
  ghost.style.transform = `translate(${(x - ghost._cx).toFixed(1)}px, ${(y - ghost._cy).toFixed(1)}px) scale(.2) rotate(${(Math.sin(at / 110) * 7).toFixed(1)}deg)`;
}
function dropCarry() {
  flyCarry?.remove();
  flyCarry = null;
}
// Отменённая или удалённая запись уходит со своего дня: красная черта перечёркивает её, карточка приподнимается и по дуге
// улетает в чип дня, уменьшаясь; место в списке закрывается (под свёрнутой карточкой — остаётся до ухода панели), чип её «глотает».
// Правка плана не здесь (в чате, в Telegram, с телефона): старый текст карточки перечёркивается, затем новый «впечатывается» поверх —
// падает с увеличения со штампом, старый тает под ним. Без полёта. Высота карточки меняется плавно, если новый текст длиннее или короче.
const STAMP_GAP = 320; // между карточками
const STAMP_TIME = 1300; // от начала зачёркивания до конца
function stampEdits(box, start = 300) {
  const cards = [...box.querySelectorAll(".pl-card.edit")];
  cards.forEach((card, i) => stampOne(card, start + i * STAMP_GAP));
  return cards.length ? start + cards.length * STAMP_GAP + STAMP_TIME : 0;
}
function stampOne(card, delay) {
  const id = Number(card.dataset.id);
  const fresh = () => plansOf(clockDay).find((e) => e.id === id);
  const finish = () => {
    clockEdits.delete(id);
    card.classList.remove("edit", "striking", "stamping");
    const e = fresh();
    if (e) card.querySelector(".pl-text").innerHTML = planLabel(e);
  };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setTimeout(finish, delay);
  setTimeout(() => {
    if (!card.isConnected) return clockEdits.delete(id);
    card.classList.add("striking");
    popTone(2, { vol: 0.04, soft: true });
    setTimeout(() => {
      const e = fresh();
      if (!card.isConnected || !e) return clockEdits.delete(id);
      const text = card.querySelector(".pl-text");
      const h0 = card.offsetHeight;
      text.innerHTML = `<span class="pl-old">${text.innerHTML}</span><span class="pl-new">${planLabel(e)}</span>`;
      card.classList.remove("striking");
      card.classList.add("stamping");
      popTone(6, { vol: 0.08 });
      setTimeout(() => {
        if (!card.isConnected) return clockEdits.delete(id);
        finish();
        const h1 = card.offsetHeight;
        if (h0 !== h1 && !(collapsed && foldFly)) card.animate([{ height: `${Math.max(h0, h1)}px` }, { height: `${h1}px` }], { duration: 220, easing: "ease-out" });
        card.classList.add("shine");
        setTimeout(() => card.isConnected && slideToPlace(card), 260);
      }, 620);
    }, 420);
  }, delay);
}
// Новое время поставило карточку на другое место в списке: список перерисовывается, карточки съезжают со старых мест на новые.
function slideToPlace(card) {
  const box = card.closest("#planClock");
  const ids = [...box.querySelectorAll(".pl-card[data-id]")].map((li) => li.dataset.id);
  // Порядок не поменялся — не перерисовывать (рядом могут ещё лететь другие карточки).
  const t = (e) => minutesOf((clockEdits.get(e.id) ?? e).time) ?? 1441;
  const want = [...plansOf(clockDay)].sort((x, y) => t(x) - t(y)).map((e) => String(e.id)).filter((id) => ids.includes(id));
  if (want.join() === ids.filter((id) => want.includes(id)).join()) return;
  const before = new Map([...box.querySelectorAll(".pl-card[data-id]")].map((li) => [li.dataset.id, li.getBoundingClientRect().top]));
  planClockDraw();
  const now = [...box.querySelectorAll(".pl-card[data-id]")];
  if (now.map((li) => li.dataset.id).join() === ids.join()) return;
  for (const li of now) {
    const dy = (before.get(li.dataset.id) ?? li.getBoundingClientRect().top) - li.getBoundingClientRect().top;
    if (dy) li.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 380, easing: "cubic-bezier(.3, 1.2, .5, 1)" });
  }
  popTone(3, { vol: 0.04, soft: true });
}
// Новый или поправленный план лёг на занятое время: его карточка и та, с которой он пересекается, вздрагивают и подсвечиваются
// оранжевым, а заголовок на время — «⚠ Пересекается с 14:00 · название» поверх всей строки (дата и счёт под ним скрыты, но место держат:
// высота панели та же; день виден на полосе дат).
// Пересекаются: промежутки (11:00–12:00) — если заходят друг на друга, время без конца — если попадает в чужой промежуток или совпадает.
const CLASH_TIME = 2600;
function clashOf(id, day) {
  const list = plansOf(day).filter((e) => e.status !== "cancelled" && e.status !== "done");
  const a = list.find((e) => e.id === id);
  const s = minutesOf(a?.time);
  if (s === null || s === undefined) return null;
  const end = (e, st) => { const x = minutesOf(e.end_time); return x !== null && x !== undefined && x > st ? x : st; };
  const ae = end(a, s);
  return list.find((b) => {
    if (b.id === id) return false;
    const bs = minutesOf(b.time);
    if (bs === null || bs === undefined) return false;
    const be = end(b, bs);
    if (ae === s && be === bs) return s === bs;
    if (ae === s) return s >= bs && s < be;
    if (be === bs) return bs >= s && bs < ae;
    return s < be && bs < ae;
  }) ?? null;
}
function clashCards(box, start) {
  const pairs = [...box.querySelectorAll(".pl-card.fresh[data-id], .pl-card.edit[data-id]")]
    .map((card) => [card, clashOf(Number(card.dataset.id), clockDay)]).filter(([, other]) => other);
  if (!pairs.length) return 0;
  const run = flyRun;
  setTimeout(() => {
    if (run !== flyRun || box.classList.contains("hidden")) return;
    const [card, other] = pairs[0];
    const head = box.querySelector(".pc-head");
    const note = document.createElement("span");
    note.className = "pc-clash";
    note.textContent = `⚠ Пересекается с ${other.time} · ${other.title}`;
    note.title = note.textContent;
    head?.classList.add("clashing");
    head?.append(note);
    const cards = new Set(pairs.flatMap(([c, o]) => [c, box.querySelector(`.pl-card[data-id="${o.id}"]`)]).filter(Boolean));
    for (const c of cards) {
      c.classList.remove("clash");
      void c.offsetWidth;
      c.classList.add("clash");
    }
    popTone(-3, { vol: 0.07 });
    setTimeout(() => popTone(-3, { vol: 0.05 }), 150);
    react?.("worried", 2200);
    setTimeout(() => {
      for (const c of cards) c.classList.remove("clash");
      note.remove();
      head?.classList.remove("clashing");
    }, CLASH_TIME);
  }, start);
  return start + CLASH_TIME;
}
// Сделанная где-то ещё (в чате, в Telegram, с телефона): на её дне галочка ставится сама — вспышка, звук, потом заливка цветом и улёт,
// как от щелчка по галочке здесь (planDone → planCountdown). Возвращает, сколько это займёт.
function checkGone(box, start = 300) {
  const ok = clockGone.filter((e) => e._ok);
  ok.forEach((e, i) => setTimeout(() => { if (!box.classList.contains("hidden")) checkOff(e); }, start + i * 260));
  return ok.length ? start + ok.length * 260 + DONE_FADE + DONE_FLY + DONE_SHUT : 0;
}
function checkOff(e) {
  clockGone = clockGone.filter((g) => g.id !== e.id);
  if (planDone.has(e.id)) return;
  planDone.set(e.id, { e, status: "done", at: Date.now() });
  planCountdown(e.id);
  planClockDraw();
  const pip = $(`#planClock .pl-card[data-id="${e.id}"] .pl-check`);
  if (pip) {
    pip.classList.add("pop");
    burst(pip);
  }
  popTone(9, { vol: 0.08 });
  react?.("happy", 1800);
}
// Куда улетают отменённые и удалённые: в корзину, что выезжает внизу панели планов (true), или, как раньше, в чип своего дня (false).
const GONE_TO_BIN = true;
let bin = null; // корзина внизу панели (.pl-bin); пока она есть, перерисовка списка ставит её обратно (keepBin)
let binHideTimer = 0;
const BIN_SVG = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><g class="lid"><path d="M4 7h16"/><path d="M9.5 7V5.2h5V7"/></g><path d="M6.2 9.5l1 10.3h9.6l1-10.3"/><path d="M10.2 12.5v4.6M13.8 12.5v4.6"/></svg>`;
function showBin(box) {
  clearTimeout(binHideTimer);
  if (!bin) {
    bin = document.createElement("div");
    bin.className = "pl-bin in";
    bin.innerHTML = BIN_SVG;
    bin.addEventListener("animationend", (e) => e.animationName === "binIn" && bin?.classList.remove("in"));
  }
  bin.classList.remove("out");
  if (bin.parentElement !== box) box.append(bin);
}
function keepBin(box) {
  if (bin && !bin.classList.contains("out")) box.append(bin);
}
// Корзина уезжает (высота в 0 — панель опускается), потом убирается.
function hideBinLater(ms) {
  clearTimeout(binHideTimer);
  binHideTimer = setTimeout(() => {
    if (!bin) return;
    bin.classList.add("out");
    binHideTimer = setTimeout(dropBin, 320);
  }, ms);
}
function dropBin() {
  clearTimeout(binHideTimer);
  bin?.remove();
  bin = null;
}
const binAim = {
  rect: () => bin?.isConnected && bin.querySelector("svg").getBoundingClientRect(),
  open: () => bin?.classList.add("open"),
  land() {
    if (!bin) return;
    bin.classList.remove("open", "gulp"); void bin.offsetWidth; bin.classList.add("gulp");
    popTone(-6, { vol: 0.05, soft: true });
  },
};
// keep — цепочка дней: корзина остаётся до последнего дня (её уберёт он или hideClock).
function ejectGone(box, day, start = 300, keep = false) {
  const cards = [...box.querySelectorAll(".pl-card.gone.out")];
  if (!cards.length) return 0;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!GONE_TO_BIN || still) {
    const chip = box.querySelector(`.day-chip[data-day="${day}"]`);
    cards.forEach((card, i) => ejectOut(card, chipAim(chip), start + i * 180));
    return start + cards.length * 180 + 1300;
  }
  showBin(box);
  // Место улетающих держится, пока последняя не попала в корзину, — иначе ряд с корзиной съезжает вверх прямо под летящей;
  // потом все промежутки закрываются разом, и корзина уезжает.
  cards.forEach((card, i) => ejectOut(card, binAim, start + i * 180, true));
  const landed = start + (cards.length - 1) * 180 + 420 + 640;
  setTimeout(() => !foldFly && cards.forEach((card) => card.isConnected && closeGap(card, 0)), landed + 120);
  // Под свёрнутой карточкой корзина не уезжает отдельно: панель прячется вместе с ней (hideClockLater), карточка опускается один раз.
  if (keep) return landed + 200;
  if (collapsed) return landed + 400;
  hideBinLater(landed + 650);
  return landed + 650 + 320;
}
// Карточка, чей двойник улетел, сжимается в 0 — ряд ниже подтягивается.
function closeGap(card, delay) {
  const h = card.getBoundingClientRect().height;
  card.animate([{ height: `${h}px` }, { height: "0px", minHeight: "0px", paddingTop: "0px", paddingBottom: "0px", marginTop: "-7px" }],
    { duration: 320, delay, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" });
}
const chipAim = (chip) => ({
  rect: () => chip?.isConnected && chip.getBoundingClientRect(),
  open() {},
  land() {
    if (!chip?.isConnected) return;
    chip.classList.remove("landed", "swallow"); void chip.offsetWidth; chip.classList.add("swallow");
  },
});
function ejectOut(card, aim, delay, hold = false) {
  const id = Number(card.dataset.id);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    card.classList.add("struck");
    return void (clockGone = clockGone.filter((g) => g.id !== id));
  }
  setTimeout(() => {
    if (!card.isConnected) return;
    card.classList.add("striking");
    popTone(2, { vol: 0.05, soft: true });
    setTimeout(() => {
      if (!card.isConnected) return;
      const at = card.getBoundingClientRect();
      const to = aim.rect() || { left: at.left, top: at.top - 60, width: 30, height: 30 };
      const ghost = card.cloneNode(true);
      ghost.classList.remove("striking");
      ghost.classList.add("pl-ghost", "struck");
      ghost.style.setProperty("--c", getComputedStyle(card).getPropertyValue("--c"));
      Object.assign(ghost.style, { left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px`, transformOrigin: "50% 50%" });
      document.body.append(ghost);
      card.style.visibility = "hidden";
      if (!foldFly && !hold) closeGap(card, 200);
      const dx = to.left + to.width / 2 - (at.left + at.width / 2);
      const dy = to.top + to.height / 2 - (at.top + at.height / 2);
      const fly = ghost.animate([
        { transform: "none", opacity: 1, offset: 0 },
        { transform: "translate(-4px, -7px) scale(1.04) rotate(-2deg)", opacity: 1, offset: 0.2 },
        { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 30}px) scale(.55) rotate(6deg)`, opacity: 1, offset: 0.62 },
        { transform: `translate(${dx}px, ${dy}px) scale(.12) rotate(12deg)`, opacity: 0, offset: 1 },
      ], { duration: 640, easing: "cubic-bezier(.45, 0, .7, .5)" });
      setTimeout(() => aim.open(), 330);
      fly.onfinish = () => {
        ghost.remove();
        clockGone = clockGone.filter((g) => g.id !== id);
        popTone(-4, { vol: 0.07 });
        aim.land();
      };
    }, 420);
  }, delay);
}
// Карточка вылетает из чипа дня: место в списке раскрывается, копия карточки летит по дуге из чипа, растёт с перелётом и встаёт
// на место, затем блик по карточке и искры у галочки.
function dropIn(card, chip, delay, carry = null) {
  if (!card || matchMedia("(prefers-reduced-motion: reduce)").matches) return carry?.remove();
  const h = card.offsetHeight;
  card.classList.add("arriving");
  // Под свёрнутой карточкой место уже оставлено — панель не растёт ещё раз.
  if (!foldFly) card.animate([{ height: "0px", minHeight: "0px", paddingTop: "0px", paddingBottom: "0px", marginTop: "-3px" }, { height: `${h}px` }],
    { duration: 320, delay, easing: "cubic-bezier(.3, .8, .4, 1)", fill: "backwards" });
  setTimeout(() => {
    if (!card.isConnected) return;
    const to = card.getBoundingClientRect();
    const from = chip?.isConnected ? chip.getBoundingClientRect() : { left: to.left, top: to.top - 60, width: 30, height: 30 };
    const ghost = card.cloneNode(true);
    ghost.classList.remove("arriving", "fresh");
    ghost.classList.add("pl-ghost");
    ghost.style.setProperty("--c", getComputedStyle(card).getPropertyValue("--c"));
    Object.assign(ghost.style, { left: `${to.left}px`, top: `${to.top}px`, width: `${to.width}px`, height: `${to.height}px`, transformOrigin: "50% 50%" });
    document.body.append(ghost);
    const dx = from.left + from.width / 2 - (to.left + to.width / 2);
    const dy = from.top + from.height / 2 - (to.top + to.height / 2);
    popTone(3, { vol: 0.05, soft: true });
    carry?.remove(); // билетик переноса сам становится карточкой — с него и начинается падение
    const fly = ghost.animate([
      { transform: `translate(${dx}px, ${dy - (carry ? 2 + from.height / 2 : 0)}px) scale(.18) rotate(-8deg)`, opacity: carry ? 1 : 0, offset: 0 },
      { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 26}px) scale(.62) rotate(-4deg)`, opacity: 1, offset: 0.4 },
      { transform: "translate(0, 3px) scale(1.05) rotate(1deg)", offset: 0.78 },
      { transform: "none", opacity: 1, offset: 1 },
    ], { duration: 620, easing: "cubic-bezier(.25, .7, .35, 1)" });
    fly.onfinish = () => {
      ghost.remove();
      if (!card.isConnected) return;
      card.classList.remove("arriving");
      card.classList.add("shine");
      popTone(9, { vol: 0.08 });
      const pip = card.querySelector(".pl-check");
      if (pip) burst(pip);
    };
  }, delay + 120);
}
$("#planClock").addEventListener("pointerdown", () => { if ($("#planClock").classList.contains("flying")) stopFly(); }, true);
$("#planClock").addEventListener("wheel", () => { if ($("#planClock").classList.contains("flying")) stopFly(); }, { capture: true, passive: true });

// Посмотреть планы — щелчок по строке «ближайший план»: ещё раз — спрятать.
// Щелчок по ближайшему плану или важной дате — панель планов на их день (ещё раз на тот же день — спрятать).
// spot — селектор карточки, по которой открыли (план или задача): она вспыхивает, чтобы её сразу найти глазами.
// «+ План» в пустом «Дальше»: панель дня на сегодня и сразу форма нового плана (как «+» в самой панели).
function addPlanToday() {
  if ($("#planClock").classList.contains("hidden") || clockDay !== data?.day) togglePlansOn(data?.day);
  setTimeout(() => {
    const add = $("#planClock .pl-add");
    if (add) openNewPlan(add, null);
  }, 260);
}
// byHand — открыли щелчком по «Дальше» или значку дня: только это и в счёт «Часов планов» (панель после галочки задачи
// и после «+ План» открывается сама — не в счёт).
function togglePlansOn(day, spot, byHand = false) {
  if (!$("#planClock").classList.contains("hidden") && clockDay === day) return hideClock();
  // Полоса дней — та неделя, где этот день.
  const n = data ? daysFrom(data.day, day) : 0;
  if (n < stripFrom || n > stripFrom + DAYS_AHEAD) stripFrom = Math.floor(n / (DAYS_AHEAD + 1)) * (DAYS_AHEAD + 1);
  if (byHand) maid.track?.("widget.clock");
  showClock(day, { hand: true });
  loadFar();
  if (spot) setTimeout(() => spotCard(spot), 220); // после того как панель раскрылась — иначе вспышку не успеть заметить
}
/** Карточка в панели планов вспыхивает: обводка её цветом и проблеск поперёк; не видна в списке — прокрутить к ней. */
function spotCard(sel) {
  const li = $("#planClock").querySelector(`.pl-card${sel}`);
  if (!li) return;
  li.scrollIntoView({ block: "nearest", behavior: "smooth" });
  // Под свёрнутой карточкой выбор уже виден по aria-current и остаётся до переключения.
  if (miniPlanId !== null) return;
  li.classList.remove("spot");
  void li.offsetWidth; // перезапуск анимации, если щёлкнули ещё раз
  li.classList.add("spot");
  setTimeout(() => li.classList.remove("spot"), 1600);
}
$("#next").addEventListener("click", (ev) => {
  // Данных нет (загрузка, сбой с «Повторить», форма входа) — панели планов открывать не на что (было: TypeError в loadFar).
  if (!data || ev.target.closest(".w-state, #reloginForm")) return;
  if (ev.target.closest(".pg-more")) return; // раскрытие группы обрабатывает panel.js
  const nx = ev.target.closest(".nx");
  if (ev.target.closest("[data-addplan]")) return addPlanToday();
  // Строка важной даты — вспыхивает её карточка в панели дня (pl-date, data-date), а не план с таким id.
  // Задача дня — её строка в панели дня (data-task).
  const spot = nx?.dataset.date ? `[data-date="${nx.dataset.date}"]` : nx?.dataset.task ? `[data-task="${nx.dataset.task}"]` : nx?.dataset.id ? `[data-id="${nx.dataset.id}"]` : null;
  togglePlansOn(nx?.dataset.day || $("#next").dataset.day || data?.day, spot, true);
});
$("#pins").addEventListener("click", (ev) => {
  const pin = ev.target.closest(".pin");
  if (pin) togglePlansOn(pin.dataset.day || data?.day, null, true);
});
setInterval(() => { if (!$("#planClock").classList.contains("hidden")) planRedraw(); }, 30_000);

// Перетащить карточку плана на день в полосе — перенести его туда (POST /api/events/:id {date}) или скопировать (…/copy, исходный остаётся).
// Нажал и сдвинул мышь дальше PLAN_DRAG_SLOP — карточка едет у курсора (правее и ниже, чтобы не закрывать полосу). Над днём под ним
// раскрывается плашка из двух половин: сверху «Перенести», снизу «Копия». Отпустил над самим днём — перенос; с зажатым Ctrl — копия.
const PLAN_DRAG_SLOP = 6;
let planDrag = null;
$("#planClock").addEventListener("pointerdown", (ev) => {
  const li = ev.target.closest(".pl-card[data-id], .pl-card[data-task]");
  if (ev.button !== 0 || !li || ev.target.closest("button") || li.matches(".gone, .cancelled, .leaving, .done")) return;
  const e = li.dataset.task ? taskOf(li) : [...plansOf(clockDay)].find((x) => x.id === Number(li.dataset.id));
  if (!e) return;
  planDrag = { e, li, x: ev.clientX, y: ev.clientY, ghost: null, pick: null, pickDay: null, day: null, mode: null };
  li.setPointerCapture(ev.pointerId); // мышь ушла за край карточки — события всё равно приходят сюда
});

// Плашка выбора под днём: две половины, ширина — по тексту, не выходит за края панели.
function dropPick(d, chip) {
  d.pick?.remove();
  const pick = document.createElement("div");
  pick.className = "drop-pick";
  pick.innerHTML = `<div data-mode="move">↪ Перенести</div><div data-mode="copy">⧉ Копия</div>`;
  document.body.appendChild(pick);
  const r = chip.getBoundingClientRect();
  const box = $("#planClock").getBoundingClientRect();
  const w = pick.offsetWidth;
  pick.style.left = `${Math.min(Math.max(r.left + r.width / 2 - w / 2, box.left + 6), box.right - w - 6)}px`;
  pick.style.top = `${r.bottom + 4}px`;
  d.pick = pick;
  d.pickDay = chip.dataset.day;
}
function planDragAt(d, x, y, ctrl) {
  const el = document.elementFromPoint(x, y);
  flipWhileDragging(d, el?.closest("#planClock .pc-arrow"));
  const chip = el?.closest("#planClock .day-chip");
  // Над свободным окном шкалы — поставить на его начало (длина своя или час, не дальше конца окна).
  const gapEl = el?.closest("#planClock .pl-gap");
  d.slot = gapEl && d.e.date_iso === clockDay ? { from: Number(gapEl.dataset.from), to: Number(gapEl.dataset.to) } : null;
  for (const g of document.querySelectorAll("#planClock .pl-gap")) g.classList.toggle("drop", g === gapEl && !!d.slot);
  let day = null;
  let mode = null;
  if (chip && chip.dataset.day !== d.e.date_iso) {
    if (d.pickDay !== chip.dataset.day) dropPick(d, chip);
    day = chip.dataset.day;
    mode = "move";
  } else if (d.pick) {
    const half = el?.closest(".drop-pick [data-mode]");
    const r = d.pick.getBoundingClientRect();
    const c = document.querySelector(`#planClock .day-chip[data-day="${d.pickDay}"]`)?.getBoundingClientRect();
    // Промежуток между днём и плашкой — ещё над ней, иначе по пути вниз плашка бы закрывалась.
    const between = c && x >= Math.min(r.left, c.left) && x <= Math.max(r.right, c.right) && y >= c.bottom - 1 && y <= r.top + 1;
    if (half) {
      day = d.pickDay;
      mode = half.dataset.mode;
    } else if (between) {
      day = d.pickDay;
      mode = "move";
    }
  }
  if (!day && d.pick) {
    d.pick.remove();
    d.pick = null;
    d.pickDay = null;
  }
  if (day && ctrl) mode = "copy";
  d.day = day;
  d.mode = mode;
  for (const c of document.querySelectorAll("#planClock .day-chip")) c.classList.toggle("drop", c.dataset.day === day);
  for (const h of d.pick?.querySelectorAll("[data-mode]") ?? []) h.classList.toggle("on", h.dataset.mode === mode);
  d.ghost.classList.toggle("copy", mode === "copy");
  d.ghost.classList.toggle("move", mode === "move" || !!d.slot);
}
document.addEventListener("pointermove", (ev) => {
  if (!planDrag) return;
  const d = planDrag;
  if (!d.ghost) {
    if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < PLAN_DRAG_SLOP) return;
    d.ghost = d.li.cloneNode(true);
    d.ghost.classList.add("pl-ghost");
    d.ghost.style.width = `${Math.min(d.li.offsetWidth, 200)}px`;
    if (d.li.dataset.c) d.ghost.style.setProperty("--c", d.li.dataset.c);
    document.body.appendChild(d.ghost);
    d.li.classList.add("pl-dragging");
    $("#planClock").classList.add("dragging-plan");
  }
  d.ghost.style.left = `${ev.clientX + 16}px`;
  d.ghost.style.top = `${ev.clientY + 18}px`;
  d.px = ev.clientX;
  d.py = ev.clientY;
  planDragAt(d, ev.clientX, ev.clientY, ev.ctrlKey);
});
// Ctrl нажали или отпустили, не двигая мышь, — режим меняется сразу.
for (const type of ["keydown", "keyup"]) {
  document.addEventListener(type, (e) => {
    if (planDrag?.ghost && e.key === "Control") planDragAt(planDrag, planDrag.px, planDrag.py, type === "keydown");
  });
}
function endPlanDrag(drop) {
  const d = planDrag;
  planDrag = null;
  if (!d?.ghost) return;
  d.ghost.remove();
  d.pick?.remove();
  flipWhileDragging(d, null);
  d.li.classList.remove("pl-dragging");
  $("#planClock").classList.remove("dragging-plan");
  for (const c of document.querySelectorAll("#planClock .day-chip.drop, #planClock .pl-gap.drop")) c.classList.remove("drop");
  // Щелчок, который браузер пришлёт после отпускания, не должен открыть день или отметить план.
  const eat = (e) => {
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener("click", eat, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", eat, { capture: true }), 0);
  if (drop && d.slot) {
    const s = d.e.task ? null : planSpan(d.e);
    const len = s && minutesOf(d.e.end_time) > s.start ? s.end - s.start : 0;
    return void retimePlan(d.e, d.slot.from, len ? d.slot.from + len : Math.min(d.slot.from + 60, d.slot.to), null);
  }
  if (!drop || !d.day) return;
  if (d.e.task) d.mode === "copy" ? copyTask(d.e, d.day) : moveTask(d.e, d.day, d.li);
  else if (d.mode === "copy") copyPlan(d.e, d.day);
  else movePlan(d.e, d.day, d.li);
}
document.addEventListener("pointerup", () => endPlanDrag(true));
document.addEventListener("pointercancel", () => endPlanDrag(false));
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && planDrag) { e.preventDefault(); endPlanDrag(false); } });

function planDragFailed(err, what) {
  const msg = String(err?.message ?? err);
  say(/нет такого адреса|404|нужно status/.test(msg) ? `Сервер ещё не умеет ${what} планы — его нужно обновить.` : `Не вышло: ${errText(msg)}`, { kind: "error", emotion: "worried", ms: 6000 });
}
async function copyPlan(e, day) {
  const where = humanDay(day);
  try {
    const r = await maid.api("POST", `/api/events/${e.id}/copy`, { date: day });
    if (r.duplicate) return say(`На ${where} «${e.title}» уже есть.`, { ms: 4000, mood: rinaMood("plan_copy_dupe") });
    quietPlans.add(r.id); // остаёмся на дне, откуда тянули
    popTone(2);
    sayUnlessClash({ ...e, id: r.id }, day, `Скопировала «${e.title}» на ${where} ✓`);
    farPlans.clear();
    maid.changed();
  } catch (err) {
    planDragFailed(err, "копировать");
  }
}
// Перенос: карточка сразу улетает из этого дня, панель остаётся на нём.
async function movePlan(e, day, li) {
  li.style.height = `${li.offsetHeight}px`;
  li.classList.add("fly");
  try {
    await maid.api("POST", `/api/events/${e.id}`, { date: day });
    quietPlans.add(e.id);
    popTone(2);
    sayUnlessClash(e, day, `Перенесла «${e.title}» на ${humanDay(day)} ✓`);
    farPlans.clear();
    maid.changed();
  } catch (err) {
    li.classList.remove("fly");
    planDragFailed(err, "переносить");
  }
}

// Сдвиг плана по времени: потянуть время на карточке («19:00–20:30») вверх — раньше, вниз — позже, шагом RETIME_STEP минут
// на каждые RETIME_PX пикселей; длительность сохраняется, за полночь не уходит. Пока тянешь — новое время на карточке и «+15 мин» рядом;
// отпустил — сохраняется (POST /api/events/:id {time, end_time}), Esc — отмена. Карточка за пределы времени не тянется — за день тянут её саму.
const RETIME_STEP = 15;
const RETIME_PX = 9;
let retime = null;
function retimeShift(r, dy) {
  const steps = Math.round(dy / RETIME_PX);
  if (!steps) return r.start;
  // По сетке 15 минут: первый шаг — до ближайшей черты (19:10 → 19:15 или 19:00), дальше по 15.
  const off = r.start % RETIME_STEP;
  const first = steps > 0 ? r.start + (off ? RETIME_STEP - off : RETIME_STEP) : r.start - (off || RETIME_STEP);
  const start = first + (steps - Math.sign(steps)) * RETIME_STEP;
  const latest = Math.floor((1439 - r.len) / RETIME_STEP) * RETIME_STEP; // конец не позже 23:59
  return Math.max(0, Math.min(start, latest));
}
function retimeLabel(r, start) {
  const end = r.len ? start + r.len : null;
  return timeSpan(hhmm(start), end !== null ? hhmm(Math.min(end, 1439)) : null);
}
// Время плана — просто цифры: «16:30», «11:00–12:00». Тире поднято к середине цифр (у шрифта оно на высоте строчных и смотрится провисшим).
function timeSpan(start, end) {
  return `${esc(start)}${end ? `<span class="pl-dash">–</span>${esc(end)}` : ""}`;
}
$("#planClock").addEventListener("pointerdown", (ev) => {
  if (collapsed && miniPlanId === null) return;
  const when = ev.target.closest(".pl-when");
  const li = when?.closest(".pl-card[data-id]");
  if (ev.button !== 0 || !li || li.matches(".gone, .cancelled, .leaving, .done")) return;
  const e = plansOf(clockDay).find((x) => x.id === Number(li.dataset.id));
  const start = minutesOf(e?.time);
  if (start === null || start === undefined) return;
  const end = minutesOf(e.end_time);
  ev.stopImmediatePropagation(); // перенос на день (карточка целиком) не начинается
  ev.preventDefault();
  retime = { e, li, when, y: ev.clientY, start, len: end !== null && end > start ? end - start : 0, now: start, label: when.textContent };
  when.setPointerCapture(ev.pointerId);
}, { capture: true });
document.addEventListener("pointermove", (ev) => {
  if (!retime) return;
  const r = retime;
  const start = retimeShift(r, ev.clientY - r.y);
  if (!r.moved && Math.abs(ev.clientY - r.y) < 3) return;
  if (!r.moved) {
    r.moved = true;
    r.li.classList.add("retime");
    $("#planClock").classList.add("retiming");
    r.badge = document.createElement("span");
    r.badge.className = "pl-shift";
    r.li.appendChild(r.badge);
  }
  if (start === r.now) return;
  r.now = start;
  r.when.innerHTML = retimeLabel(r, start);
  const d = start - r.start;
  const abs = Math.abs(d);
  r.badge.textContent = d ? `${d > 0 ? "+" : "−"}${abs >= 60 ? `${Math.floor(abs / 60)} ч${abs % 60 ? ` ${abs % 60} мин` : ""}` : `${abs} мин`}` : "";
  r.badge.classList.toggle("later", d > 0);
  popTone(d > 0 ? 1 : -1, { vol: 0.08, soft: true });
});
function endRetime(save) {
  const r = retime;
  retime = null;
  if (!r) return;
  r.li.classList.remove("retime");
  $("#planClock").classList.remove("retiming");
  r.badge?.remove();
  if (r.moved) {
    // Щелчок после отпускания не должен отметить план.
    const eat = (e) => {
      e.stopPropagation();
      e.preventDefault();
    };
    window.addEventListener("click", eat, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", eat, { capture: true }), 0);
  }
  if (!save || r.now === r.start) {
    r.when.textContent = r.label;
    return;
  }
  retimePlan(r.e, r.now, r.len ? r.now + r.len : null, r);
}
document.addEventListener("pointerup", () => endRetime(true));
document.addEventListener("pointercancel", () => endRetime(false));
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && retime) { e.preventDefault(); endRetime(false); } });

async function retimePlan(e, start, end, r) {
  const body = { time: hhmm(start), end_time: end !== null ? hhmm(Math.min(end, 1439)) : null };
  try {
    if (e.task) {
      // Задаче задали время — она становится планом сразу с этим временем, одним шагом.
      const made = await maid.api("POST", `/api/tasks/${e.id}/plan`, { date: e.date_iso, ...body });
      quietPlans.add(made.id);
      e = { ...made, time: null }; // для «Поставила», а не «Сдвинула»
    } else {
      quietPlans.add(e.id);
      await maid.api("POST", `/api/events/${e.id}`, body);
    }
    popTone(2);
    sayUnlessClash({ ...e, ...body }, e.date_iso, `${e.time ? "Сдвинула" : "Поставила"} «${e.title}» на ${body.time}${body.end_time ? `–${body.end_time}` : ""} ✓`);
    farPlans.clear();
    maid.changed();
  } catch (err) {
    if (r) r.when.textContent = r.label;
    const msg = String(err?.message ?? err);
    say(/нет такого адреса|404|нужно status/.test(msg) ? "Сервер ещё не умеет сдвигать планы по времени — его нужно обновить." : `Не вышло: ${errText(msg)}`, { kind: "error", retry: () => retimePlan(e, start, end, r), emotion: "worried", ms: 6000 });
  }
}

// Убрать время: план становится задачей без времени на тот же день и остаётся внизу списка, в корзину не уходит.
const turnedTask = new Set(); // id планов, ставших задачами здесь, — их уход из планов не показывать как удаление
async function clearPlanTime(e) {
  try {
    turnedTask.add(e.id);
    const r = await maid.api("POST", `/api/events/${e.id}/task`, {});
    popTone(2);
    say(`Убрала время у «${e.title}» — теперь это задача на этот день ✓`, { ms: 5000, undo: r.undo ?? null });
    farPlans.clear();
    maid.changed();
  } catch (err) {
    turnedTask.delete(e.id);
    const msg = String(err?.message ?? err);
    say(/время ЧЧ:ММ|нужно status|нет такого адреса|404/.test(msg) ? "Сервер ещё не умеет убирать время — его нужно обновить." : `Не вышло: ${errText(msg)}`, { kind: "error", retry: () => clearPlanTime(e), emotion: "worried", ms: 6000 });
  }
}

// Конфликты: план перенесли, скопировали или сдвинули на время, которое уже занято другим планом того дня, — горничная говорит,
// с чем пересекается, и предлагает ближайшее свободное окно той же длины (шаг 15 минут) одной кнопкой. План без конца занимает 30 минут.
const CLASH_DEFAULT = 30;
function spanOf(x) {
  const start = minutesOf(x.time);
  if (start === null || start === undefined) return null;
  const end = minutesOf(x.end_time);
  return { start, end: end !== null && end > start ? end : start + CLASH_DEFAULT };
}
function freeSlot(busy, start, len) {
  const span = len || CLASH_DEFAULT;
  const latest = Math.floor((1439 - span) / RETIME_STEP) * RETIME_STEP;
  const free = (s) => busy.every((b) => s + span <= b.start || b.end <= s);
  for (let d = RETIME_STEP; d <= 24 * 60; d += RETIME_STEP) {
    for (const s of [start + d, start - d]) {
      const at = Math.round(s / RETIME_STEP) * RETIME_STEP;
      if (at >= 0 && at <= latest && free(at)) return at;
    }
  }
  return null;
}
/** Сохранили план e (id, время) на день day: пересёкся — сказать и предложить окно; нет — сказать ok. */
async function sayUnlessClash(e, day, ok) {
  const me = spanOf(e);
  let others = [];
  if (me) {
    try {
      others = (await maid.api("GET", `/api/events?from=${day}&to=${day}`)).filter((x) => x.id !== e.id && x.status === "active" && spanOf(x));
    } catch {
      others = [];
    }
  }
  const hit = me && others.filter((x) => { const s = spanOf(x); return s.start < me.end && me.start < s.end; });
  if (!hit?.length) return say(ok, { ms: 5000, mood: rinaMood("plan_made"), emotion: "happy" });
  const len = minutesOf(e.end_time) > me.start ? minutesOf(e.end_time) - me.start : 0;
  const slot = freeSlot(others.map(spanOf), me.start, len);
  const with_ = hit.map((x) => `«${x.title}» ${x.end_time ? `${x.time}–${x.end_time}` : `в ${x.time}`}`).join(" и ");
  const where = slot === null ? "" : `\nСвободно ${len ? `в ${hhmm(slot)}–${hhmm(slot + len)}` : `в ${hhmm(slot)}`} — сдвинуть туда?`;
  popTone(-2, { vol: 0.15, soft: true });
  say(`${ok.replace(/ ✓$/, "")}, но это время занято: ${with_}.${where}`, {
    ms: 0,
    emotion: "worried",
    mood: rinaMood("plan_clash"),
    buttons: slot === null ? [] : [
      { text: `⏩ На ${hhmm(slot)}`, run: () => retimePlan({ ...e, date_iso: day }, slot, len ? slot + len : null, null) },
      { text: "Оставить так", run: () => {} },
    ],
  });
}

// ПКМ по плану — меню: «🔁 Повторять…» (окно настройки) и быстрые действия (на завтра — перенести или копия, состоялось, убрать).
// Окно повтора: время, как часто (дни, дни недели, месяц), каждые N, дни недели, сколько раз (без конца, N раз, до даты),
// внизу — ближайшие даты. Сохранить — POST /api/events/:id/repeat: копии раскладывает сервер (без конца — на 8 недель вперёд
// и дальше сам). После — горничная показывает, на сколько и по каким дням создала, пупырками, как у курса.
let planMenu = null;
function closePlanMenu() {
  if (!planMenu) return;
  planMenu.remove();
  planMenu = null;
  clockHover = false;
  hideClockLater();
}
const WD_ORDER = [1, 2, 3, 4, 5, 6, 0];
const WD_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const wdOf = (day) => new Date(`${day}T12:00:00Z`).getUTCDay();
const shortDay = (day) => {
  const [, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS[m - 1].slice(0, 3)}`;
};

// Настройка повтора — как на сервере (repeat.ts): старые строки и JSON. В JSON может лежать и шаблон серии (tpl, его from —
// начало сетки дат), если первое занятие правили отдельно.
function specOf(e) {
  const r = e?.repeat;
  if (!r) return null;
  const dow = wdOf(e.date_iso);
  const old = { daily: { kind: "day", every: 1 }, weekdays: { kind: "week", every: 1, days: [1, 2, 3, 4, 5] }, weekly: { kind: "week", every: 1, days: [dow] },
    biweekly: { kind: "week", every: 2, days: [dow] }, monthly: { kind: "month", every: 1 } };
  if (old[r]) return old[r];
  try {
    return JSON.parse(r);
  } catch {
    return null;
  }
}
function headOf(e) {
  if (e.repeat || !e.series) return e;
  return [...(data?.events ?? []), ...(data?.upcoming ?? []), ...[...farPlans.values()].flat()].find((x) => x.id === e.series) ?? null;
}
/** Даты после start по настройке, не дальше last (как seriesDates на сервере). */
function seriesDates(start, spec, last) {
  const out = [];
  const end = spec.until && spec.until < last ? spec.until : last;
  const room = spec.count ? spec.count - 1 : Infinity;
  if (spec.kind === "month") {
    const [y0, m0, d0] = start.split("-").map(Number);
    for (let i = spec.every; out.length < room; i += spec.every) {
      const y = y0 + Math.floor((m0 - 1 + i) / 12);
      const m = ((m0 - 1 + i) % 12) + 1;
      const dd = Math.min(d0, new Date(Date.UTC(y, m, 0)).getUTCDate());
      const day = `${y}-${String(m).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
      if (day > end) break;
      out.push(day);
    }
    return out;
  }
  if (spec.kind === "day") {
    for (let day = dayAfter(start, spec.every); day <= end && out.length < room; day = dayAfter(day, spec.every)) out.push(day);
    return out;
  }
  const days = new Set(spec.days?.length ? spec.days : [wdOf(start)]);
  const monday = dayAfter(start, -((wdOf(start) + 6) % 7));
  for (let day = dayAfter(start, 1); day <= end && out.length < room; day = dayAfter(day, 1)) {
    const week = Math.floor((Date.parse(day) - Date.parse(monday)) / (7 * 864e5));
    if (week % spec.every === 0 && days.has(wdOf(day))) out.push(day);
  }
  return out;
}
/** «по пн, ср, пт», «каждый день», «раз в 2 недели по вт» … */
function howOften(spec, day) {
  if (spec.kind === "day") return spec.every === 1 ? "каждый день" : `каждые ${spec.every} ${plural(spec.every, "день", "дня", "дней")}`;
  if (spec.kind === "month") return `${spec.every === 1 ? "каждый месяц" : `раз в ${spec.every} ${plural(spec.every, "месяц", "месяца", "месяцев")}`}, ${Number(day.slice(8))}-го`;
  const d = [...new Set(spec.days?.length ? spec.days : [wdOf(day)])];
  const set = d.sort((a, b) => WD_ORDER.indexOf(a) - WD_ORDER.indexOf(b)).join();
  const which = set === "1,2,3,4,5" ? "по будням" : set === "6,0" ? "по выходным" : d.length === 7 ? "каждый день" : `по ${d.map((x) => WD_SHORT[x]).join(", ")}`;
  return spec.every === 1 ? which : `${which}, раз в ${spec.every} ${plural(spec.every, "неделю", "недели", "недель")}`;
}
function howLong(spec) {
  return spec.count ? `${spec.count} ${plural(spec.count, "раз", "раза", "раз")}` : spec.until ? `до ${shortDay(spec.until)}` : "без конца";
}

function openPlanMenu(e, li, x, y) {
  closePlanMenu();
  const head = headOf(e);
  const spec = head && specOf(head);
  const item = (act, text) => `<button type="button" data-act="${act}">${text}</button>`;
  const menu = document.createElement("div");
  menu.className = "pl-menu";
  menu.innerHTML = item("repeat", spec ? `🔁 Повтор <span>${esc(howOften(spec, spec.tpl?.from ?? head.date_iso))}</span>` : "🔁 Повторять…")
    + `<hr>`
    + (e.status === "active" || !e.status ? item("time", e.time ? "🕒 Изменить время" : "🕒 Задать время") : "")
    + ((e.status === "active" || !e.status) && e.time ? item("notime", "⌀ Убрать время") : "")
    + item("move", "↪ Перенести…")
    + item("copy", "⧉ Копия на завтра")
    + item("rename", "✎ Переименовать")
    + (e.status === "active" || !e.status ? item("done", "✓ Состоялось") + item("cancelled", "× Убрать из планов") : "");
  showPlanMenu(menu, x, y);
  menu.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-act]");
    if (!b) return;
    const act = b.dataset.act;
    closePlanMenu();
    if (act === "repeat") return openRepeat(e);
    if (act === "time") return openTime(e, x, y);
    if (act === "notime") return clearPlanTime(e);
    if (act === "move") return openMovePick(e.title, e.date_iso, x, y, (day) => movePlan(e, day, li));
    if (act === "copy") return copyPlan(e, dayAfter(e.date_iso, 1));
    if (act === "rename") return openRename(e, li);
    setPlanStatus(e.id, act, e);
  });
}
function showPlanMenu(menu, x, y) {
  document.body.appendChild(menu);
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - w - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - h - 4))}px`;
  planMenu = menu;
  keepIn(menu);
  // Пока меню или окно открыто — панель планов не прячется.
  clockHover = true;
  menu.addEventListener("mouseenter", () => { clockHover = true; });
}

// --- «↪ Перенести…» у плана и задачи: на завтра, через неделю (от её дня) или на выбранную дату ---
// from — день записи (просроченная задача — от сегодня); go(day) — сам перенос (movePlan / moveTask).
function openMovePick(title, from, x, y, go) {
  const item = (act, text, day) => `<button type="button" data-act="${act}">${text}${day ? ` <span>${esc(shortDay(day))}</span>` : ""}</button>`;
  const tomorrow = dayAfter(from, 1);
  const week = dayAfter(from, 7);
  const menu = document.createElement("div");
  menu.className = "pl-menu pl-move";
  menu.innerHTML = item("tomorrow", "На завтра", tomorrow) + item("week", "Через неделю", week) + item("pick", "📅 Выбрать дату…");
  showPlanMenu(menu, x, y);
  menu.addEventListener("click", (ev) => {
    const act = ev.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    closePlanMenu();
    if (act === "tomorrow") return go(tomorrow);
    if (act === "week") return go(week);
    openMoveDate(title, from, x, y, go);
  });
}
function openMoveDate(title, from, x, y, go) {
  const box = document.createElement("div");
  box.className = "pl-menu rp-box tm-box pl-movedate";
  box.innerHTML = `<div class="rp-top"><b>Перенести на</b><span class="rp-name">${esc(title)}</span><button type="button" class="rp-x" data-x title="Закрыть">✕</button></div>
    <label class="rp-row"><span>Дата</span><input type="date" data-in="day" min="${esc(data.day)}" value="${esc(dayAfter(from, 1))}"></label>
    <div class="tm-err"></div>
    <div class="tm-act"><span></span><button type="button" class="tm-save" data-save>Перенести</button></div>`;
  showPlanMenu(box, x, y);
  const input = box.querySelector('[data-in="day"]');
  const err = box.querySelector(".tm-err");
  setTimeout(() => input.focus(), 0);
  const save = () => {
    const day = input.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { err.textContent = "Выберите дату"; return keepIn(box); }
    if (day < data.day) { err.textContent = "Эта дата уже прошла"; return keepIn(box); }
    if (day === from) { err.textContent = "Это тот же день"; return keepIn(box); }
    closePlanMenu();
    go(day);
  };
  box.addEventListener("click", (ev) => {
    if (ev.target.closest("[data-x]")) return closePlanMenu();
    if (ev.target.closest("[data-save]")) save();
  });
  box.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") save();
    if (ev.key === "Escape") closePlanMenu();
  });
  box.addEventListener("input", () => (err.textContent = ""));
}

// --- окно времени плана (ПКМ → «Задать время») ---
function openTime(e, x, y) {
  const box = document.createElement("div");
  box.className = "pl-menu rp-box tm-box";
  box.innerHTML = `<div class="rp-top"><b>${e.time ? "Время плана" : "Задать время"}</b><span class="rp-name">${esc(e.title)}</span><button type="button" class="rp-x" data-x title="Закрыть">✕</button></div>
    <label class="rp-row"><span>Начало</span><input type="time" data-in="time" value="${esc(e.time ?? "")}"></label>
    <label class="rp-row tm-end"><span>Конец</span><span class="tm-endin"><input type="time" data-in="end" value="${esc(e.end_time ?? "")}"><button type="button" class="rp-x" data-noend title="Без конца">✕</button></span></label>
    <div class="tm-err"></div>
    <div class="tm-act"><button type="button" class="tm-more" data-addend>+ Время конца</button><button type="button" class="tm-save" data-save>Сохранить</button></div>`;
  showPlanMenu(box, x, y);
  const start = box.querySelector('[data-in="time"]');
  const end = box.querySelector('[data-in="end"]');
  const err = box.querySelector(".tm-err");
  // Конец — по желанию: строка появляется по «+ Время конца», ✕ убирает её снова.
  const endShown = (on) => {
    box.classList.toggle("has-end", on);
    if (!on) end.value = "";
    keepIn(box);
  };
  endShown(Boolean(e.end_time));
  setTimeout(() => start.focus(), 0);
  const fail = (text) => {
    err.textContent = text;
    keepIn(box);
  };
  const save = () => {
    // Стёрли время у плана — он становится задачей без времени (как «⌀ Убрать время»).
    if (!start.value && !e.task && e.time) {
      closePlanMenu();
      return clearPlanTime(e);
    }
    if (!start.value) return fail("Укажите время начала");
    if (end.value && end.value <= start.value) return fail("Конец должен быть позже начала");
    closePlanMenu();
    const [h, m] = start.value.split(":").map(Number);
    const [eh, em] = end.value ? end.value.split(":").map(Number) : [];
    retimePlan(e, h * 60 + m, end.value ? eh * 60 + em : null, null);
  };
  box.addEventListener("click", (ev) => {
    if (ev.target.closest("[data-x]")) return closePlanMenu();
    if (ev.target.closest("[data-addend]")) {
      endShown(true);
      return end.focus();
    }
    if (ev.target.closest("[data-noend]")) return endShown(false);
    if (ev.target.closest("[data-save]")) save();
  });
  box.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") save();
    if (ev.key === "Escape") closePlanMenu();
  });
  box.addEventListener("input", () => (err.textContent = ""));
}

/** Окно выросло (новые строки) — не уходить за низ экрана. */
function keepIn(menu) {
  const r = menu.getBoundingClientRect();
  if (r.bottom > innerHeight - 4) menu.style.top = `${Math.max(4, innerHeight - r.height - 4)}px`;
}

// --- окно повтора ---
function openRepeat(e) {
  const head = headOf(e) ?? e;
  const was = specOf(head);
  const dow = wdOf(e.date_iso);
  const st = {
    kind: was?.kind ?? "week",
    every: was?.every ?? 1,
    days: new Set(was?.days?.length ? was.days : [dow]),
    end: was?.count ? "count" : was?.until ? "until" : "never",
    count: was?.count ?? 10,
    until: was?.until ?? dayAfter(e.date_iso, 30),
    time: e.time ?? "",
    endTime: e.end_time ?? "",
  };
  const box = document.createElement("div");
  box.className = "pl-menu rp-box";
  const spec = () => ({
    kind: st.kind,
    every: st.every,
    ...(st.kind === "week" ? { days: [...st.days] } : {}),
    count: st.end === "count" ? st.count : null,
    until: st.end === "until" ? st.until : null,
  });
  const seg = (name, val, text) => `<button type="button" data-${name}="${val}"${st[name] === val ? ` class="on"` : ""}>${text}</button>`;
  const unit = () => st.kind === "day" ? plural(st.every, "день", "дня", "дней") : st.kind === "week" ? plural(st.every, "неделю", "недели", "недель") : plural(st.every, "месяц", "месяца", "месяцев");
  const draw = () => {
    const sp = spec();
    const next = seriesDates(e.date_iso, sp, dayAfter(e.date_iso, 400));
    const shown = next.slice(0, 6).map((d) => `${WD_SHORT[wdOf(d)]} ${shortDay(d)}`).join(" · ");
    const total = sp.count || sp.until ? next.length + 1 : null;
    box.innerHTML = `
      <div class="rp-top"><b>🔁 Повтор</b><span class="rp-name">«${esc(e.title)}»</span><button type="button" class="rp-x" data-close title="Закрыть">✕</button></div>
      <label class="rp-row"><span>Время</span><span class="rp-time"><input type="time" data-in="time" value="${esc(st.time)}"> – <input type="time" data-in="endTime" value="${esc(st.endTime)}"></span></label>
      <div class="rp-row"><span>Как часто</span><span class="rp-seg">${seg("kind", "day", "Дни")}${seg("kind", "week", "Неделя")}${seg("kind", "month", "Месяц")}</span></div>
      <div class="rp-row"><span>Каждые</span><span class="rp-step"><button type="button" data-every="-1">−</button><b>${st.every}</b><button type="button" data-every="1">+</button> ${unit()}</span></div>
      ${st.kind === "week" ? `<div class="rp-row"><span>Дни</span><span class="rp-days">${WD_ORDER.map((d) => `<button type="button" data-day="${d}"${st.days.has(d) ? ` class="on"` : ""}>${WD_SHORT[d]}</button>`).join("")}</span></div>
        <div class="rp-row rp-quick"><span></span><span><button type="button" data-preset="work">будни</button><button type="button" data-preset="weekend">выходные</button><button type="button" data-preset="all">все</button></span></div>` : ""}
      <div class="rp-row"><span>Сколько</span><span class="rp-seg">${seg("end", "never", "Без конца")}${seg("end", "count", "Раз")}${seg("end", "until", "До даты")}</span></div>
      ${st.end === "count" ? `<div class="rp-row"><span></span><span class="rp-step"><button type="button" data-count="-1">−</button><b>${st.count}</b><button type="button" data-count="1">+</button> ${plural(st.count, "раз", "раза", "раз")} вместе с этим</span></div>` : ""}
      ${st.end === "until" ? `<div class="rp-row"><span></span><span><input type="date" data-in="until" min="${dayAfter(e.date_iso, 1)}" value="${esc(st.until)}"></span></div>` : ""}
      <div class="rp-sum"><b>${esc(howOften(sp, e.date_iso))}${st.time ? ` в ${esc(st.time)}` : ""}</b> · ${esc(total ? `${total} ${plural(total, "раз", "раза", "раз")}` : "без конца")}
        <div>${next.length ? `Дальше: ${esc(shown)}${next.length > 6 ? " …" : ""}` : "Повторов не будет — поменяйте дни или срок."}</div></div>
      <div class="rp-btns">${was ? `<button type="button" class="ghost" data-stop>Не повторять</button>` : ""}<span></span>
        <button type="button" class="ghost" data-close>Отмена</button><button type="button" class="rp-ok" data-save${next.length ? "" : " disabled"}>Повторять</button></div>`;
  };
  draw();
  // Открыли из ленты «Дальше» при закрытой панели — у ленты (у закрытой панели прямоугольник пустой, окно встало бы в угол).
  const r = ($("#planClock").classList.contains("hidden") ? $("#next") : $("#planClock")).getBoundingClientRect();
  showPlanMenu(box, r.left + Math.max(0, (r.width - 300) / 2), r.top + 40);
  box.addEventListener("input", (ev) => {
    const k = ev.target.dataset.in;
    if (!k) return;
    st[k] = ev.target.value;
    if (k === "until" && st.until) draw();
  });
  box.addEventListener("change", (ev) => { if (ev.target.dataset.in) { draw(); keepIn(box); } });
  box.addEventListener("click", async (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    const d = b.dataset;
    if ("close" in d) return closePlanMenu();
    if (d.kind) st.kind = d.kind;
    if (d.end) st.end = d.end;
    if (d.every) st.every = Math.max(1, Math.min(12, st.every + Number(d.every)));
    if (d.count) st.count = Math.max(2, Math.min(100, st.count + Number(d.count)));
    if (d.day) {
      const n = Number(d.day);
      if (st.days.has(n) && st.days.size > 1) st.days.delete(n);
      else st.days.add(n);
    }
    if (d.preset) st.days = new Set(d.preset === "work" ? [1, 2, 3, 4, 5] : d.preset === "weekend" ? [6, 0] : WD_ORDER);
    if ("stop" in d) {
      closePlanMenu();
      return repeatPlan(e, null);
    }
    if ("save" in d) {
      if (st.time && st.endTime && st.endTime <= st.time) return say("Конец раньше начала — поправьте время.", { ms: 4000, emotion: "worried" });
      closePlanMenu();
      return repeatPlan(e, spec(), st.time && st.time !== e.time || (st.time && (st.endTime || null) !== (e.end_time || null)) ? st : null);
    }
    popTone(1, { vol: 0.06, soft: true });
    draw();
    keepIn(box);
  });
}
async function repeatPlan(e, sp, time) {
  try {
    e = await asPlan(e); // задаче задали повтор — она становится планом
    if (time) await maid.api("POST", `/api/events/${e.id}`, { time: time.time, end_time: time.endTime || null });
    const at = time?.time ?? e.time;
    const r = await maid.api("POST", `/api/events/${e.id}/repeat`, { repeat: sp });
    farPlans.clear();
    maid.changed();
    if (!sp) {
      popTone(-1, { soft: true });
      return say(`«${e.title}» больше не повторяется${r.removed ? ` — убрала ${r.removed} ${plural(r.removed, "будущий", "будущих", "будущих")}` : ""}.`, { ms: 5000, mood: rinaMood("plan_repeat_off") });
    }
    showSeriesMade(e, sp, at, r);
  } catch (err) {
    const msg = String(err?.message ?? err);
    say(/нет такого адреса|404|repeat/.test(msg) ? "Сервер ещё не умеет так повторять планы — его нужно обновить." : `Не вышло: ${errText(msg)}`, { kind: "error", retry: () => repeatPlan(e, sp, time), emotion: "worried", ms: 6000 });
  }
}
// «Сделать привычкой»: серия плана становится привычкой с теми же днями, занятия с сегодня уходят из планов (server/src/api/plans.ts).
// 409 — повтор уже сняли или поменяли где-то ещё: ничего не меняем, так и говорим.
async function planToHabit(e) {
  try {
    const r = await maid.api("POST", `/api/events/${e.id}/habit`, {});
    farPlans.clear();
    maid.changed();
    popTone(2);
    say(`«${r.habit.title}» теперь привычка — ищите в «Привычках» ✨`, { ms: 6000, emotion: "happy" });
    await load();
  } catch (err) {
    const msg = String(err?.message ?? err);
    say(/409|не повторяется/.test(msg) ? "Этот план уже не повторяется по дням — привычкой не сделать." : /404|нет такого адреса/.test(msg)
      ? "Сервер ещё не умеет делать из плана привычку — его нужно обновить." : `Не вышло: ${errText(msg)}`,
    { kind: "error", retry: /409|404/.test(msg) ? null : () => planToHabit(e), emotion: "worried", ms: 6000 });
  }
}
// Плашка «на сколько и по каким дням»: пупырка на каждое занятие (первое — этот план), по одной с «чпоком».
function showSeriesMade(e, sp, at, r) {
  const all = [e.date_iso, ...r.dates];
  const total = all.length;
  const limit = 24;
  const tail = r.endless ? "дальше — сама, без конца" : `${shortDay(all[0])} — ${shortDay(all.at(-1))}`;
  // Повтор без часа — почти привычка (03.12.2026, владелец): сервер говорит habitOffer, горничная предлагает кнопками.
  const offer = r.habitOffer
    ? [{ text: "Сделать привычкой", run: () => planToHabit(e) }, { text: "Оставить планом", run: () => {} }]
    : [];
  say(`Готово! «${e.title}» — ${howOften(sp, e.date_iso)}${at ? ` в ${at}` : ""} 🔁${offer.length ? "\nБез часа это почти привычка — сделать привычкой?" : ""}`,
    { ms: offer.length ? 30000 : 10000, buttons: offer, mood: rinaMood("plan_repeat"), emotion: "happy" });
  $("#bubbleCards").innerHTML = `<div class="course rp-made${total > 14 ? " dense" : ""}">
    <div class="c-head"><span class="c-ico">📅</span><span class="c-title">${r.endless ? `${total} ${plural(total, "занятие", "занятия", "занятий")} на 8 недель` : `${total} ${plural(total, "раз", "раза", "раз")}`}</span>
      <span class="c-score">${r.endless ? "∞" : `<b>0</b> / ${total}`}</span></div>
    <div class="pips">${all.slice(0, limit).map((d, i) => `<i class="pip ${i ? "wait" : "today"} rise" title="${esc(`${WD_SHORT[wdOf(d)]}, ${shortDay(d)}`)}"></i>`).join("")}${total > limit ? `<i class="rp-more">+${total - limit}</i>` : ""}</div>
    <div class="rp-span">${esc(tail)}</div></div>`;
  $("#bubbleCards").querySelectorAll(".pip").forEach((p, i) => {
    p.style.animationDelay = `${120 + i * 55}ms`;
    if (i < 14) setTimeout(() => popTone(i, { vol: 0.14, soft: true }), 120 + i * 55);
  });
}

// --- переименование (двойной щелчок по названию или ПКМ → «Переименовать») ---
// Поле стоит поверх карточки отдельным окошком (как меню), поэтому перерисовка панели его не сбивает. Enter — сохранить, Esc — отмена.
function openRename(e, li) {
  closePlanMenu();
  const r = li.getBoundingClientRect();
  const box = document.createElement("div");
  box.className = "pl-menu pl-rename";
  box.innerHTML = `<input type="text" maxlength="200" spellcheck="true">`;
  const input = box.querySelector("input");
  input.value = e.title;
  showPlanMenu(box, r.left, r.top);
  box.style.width = `${Math.max(180, r.width)}px`;
  input.focus();
  input.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const title = input.value.trim();
    closePlanMenu();
    if (!save || !title || title === e.title) return;
    try {
      const res = await maid.api("POST", e.habit ? `/api/habits/${e.id}` : e.task ? `/api/tasks/${e.id}` : `/api/events/${e.id}`, { title });
      popTone(2);
      say(`Переименовала: «${title}» ✓`, { ms: 4000, undo: res.undo ?? null });
      farPlans.clear();
      maid.changed();
    } catch (err) {
      const msg = String(err?.message ?? err);
      say(/нужно status/.test(msg) ? "Сервер ещё не умеет переименовывать — его нужно обновить." : `Не вышло: ${errText(msg)}`, { kind: "error", emotion: "worried", ms: 6000 });
    }
    setTimeout(() => load(), 300);
  };
  input.addEventListener("keydown", (ev) => {
    ev.stopPropagation(); // Esc здесь не закрывает панель и не трогает другое
    if (ev.key === "Enter") finish(true);
    else if (ev.key === "Escape") finish(false);
  });
  input.addEventListener("blur", () => finish(true));
}
// «+ план на день» и щелчок по свободному окну: окошко поверх панели (как переименование) — что и когда. Время можно не писать;
// «15», «15:30», «15.30», «15-16», «15:00–16:30». Из окна шкалы время уже стоит (его начало, на час). Enter — записать, Esc — отмена.
function parseClock(s) {
  const one = (x) => {
    const m = x.trim().match(/^(\d{1,2})(?:[:.](\d{2}))?$/) ?? x.trim().match(/^(\d{2})(\d{2})$/);
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2] ?? 0);
    return h < 24 && min < 60 ? h * 60 + min : null;
  };
  const t = s.trim();
  if (!t) return {};
  const [a, b] = t.split(/\s*[-–—]\s*/);
  const start = one(a);
  const end = b === undefined ? null : one(b);
  if (start === null || (b !== undefined && (end === null || end <= start))) return null;
  return { time: clockHm(start), end_time: end === null ? null : clockHm(end) };
}
function openNewPlan(anchor, slot) {
  closePlanMenu();
  const day = clockDay;
  const r = anchor.getBoundingClientRect();
  const box = document.createElement("div");
  box.className = "pl-menu pl-rename pl-newplan";
  box.innerHTML = `<input type="text" class="np-title" maxlength="200" spellcheck="true" placeholder="Что запланировать?">
    <button type="button" class="np-time-add" title="Добавить время — можно и без него">+ время</button>
    <input type="text" class="np-time" maxlength="13" placeholder="15:30" title="«15», «15:30», «15-16»" hidden>`;
  const [title, when] = box.querySelectorAll("input");
  // Время не обязательно: сначала плюсик, поле — по щелчку (или сразу, если план ставят в свободное окно).
  const addTime = box.querySelector(".np-time-add");
  const showTime = () => { addTime.hidden = true; when.hidden = false; };
  addTime.addEventListener("click", () => { showTime(); when.focus(); });
  if (slot) {
    when.value = `${clockHm(slot.from)}–${clockHm(Math.min(slot.from + 60, slot.to))}`;
    showTime();
  }
  showPlanMenu(box, r.left, r.top);
  box.style.width = `${Math.max(200, r.width)}px`;
  title.focus();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    const name = title.value.trim();
    const at = parseClock(when.value);
    if (save && name && !at) {
      when.classList.add("bad");
      return when.focus();
    }
    done = true;
    closePlanMenu();
    if (!save || !name) return;
    try {
      const made = await maid.api("POST", "/api/events", { title: name, date: day, ...at });
      quietPlans.add(made.id); // панель остаётся на этом дне
      popTone(2);
      const where = day === data.day ? "сегодня" : humanDay(day);
      sayUnlessClash(made, day, `Записала «${name}» на ${where}${at.time ? ` в ${at.time}` : ""} ✓`);
      farPlans.clear();
      maid.changed();
    } catch (err) {
      const msg = String(err?.message ?? err);
      say(/нет такого адреса|404/.test(msg) ? "Сервер ещё не умеет создавать планы отсюда — его нужно обновить." : `Не вышло: ${errText(msg)}`, { kind: "error", emotion: "worried", ms: 6000 });
    }
  };
  for (const input of [title, when]) {
    input.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Enter") finish(true);
      else if (ev.key === "Escape") finish(false);
      else if (input === when) when.classList.remove("bad");
    });
  }
  // Ушли из окошка совсем (не на второе поле) — записать, если есть название.
  box.addEventListener("focusout", (ev) => { if (!box.contains(/** @type {Node} */ (ev.relatedTarget))) setTimeout(() => !box.contains(document.activeElement) && finish(true)); });
}
$("#planClock").addEventListener("dblclick", (ev) => {
  const text = ev.target.closest(".pl-text");
  if (!text) return;
  const li = text.closest(".pl-card");
  if (li.dataset.task) {
    if (li.matches(".done, .fly")) return;
    const t = taskOf(li);
    if (t) openRename(t, li);
    return;
  }
  if (!li.dataset.id || li.matches(".gone, .leaving")) return;
  const e = plansOf(clockDay).find((x) => x.id === Number(li.dataset.id));
  if (e) openRename(e, li);
});

$("#planClock").addEventListener("contextmenu", (ev) => {
  const tli = ev.target.closest(".pl-card[data-task]");
  if (tli && !tli.matches(".done, .fly")) {
    const t = taskOf(tli);
    if (!t) return;
    ev.preventDefault();
    return openTaskMenu(t, tli, ev.clientX, ev.clientY);
  }
  const li = ev.target.closest(".pl-card[data-id]");
  if (!li || li.matches(".gone, .leaving")) return;
  const e = plansOf(clockDay).find((x) => x.id === Number(li.dataset.id));
  if (!e) return;
  ev.preventDefault();
  openPlanMenu(e, li, ev.clientX, ev.clientY);
});
// Нажали на кнопку календаря, пока он открыт, — он закрывается здесь, а щелчок следом не должен открыть его снова.
let calShut = false;
document.addEventListener("pointerdown", (ev) => {
  calShut = !!planMenu?.classList.contains("pc-cal") && !!ev.target.closest("[data-cal]");
  if (!planMenu || ev.target.closest(".pl-menu")) return;
  closePlanMenu();
}, true);
// Esc при открытом меню или окошке закрывает только его: панель слева (leftpanel.js) закроет второе нажатие (ревью 07.12.2026).
document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape") return;
  const had = Boolean(planMenu);
  closePlanMenu();
  if (had && lp && !lp.folded) ev.stopImmediatePropagation();
  if (!had && !ev.defaultPrevented && miniPlanId !== null && !ev.target.closest("input, textarea")) hideClock();
});
