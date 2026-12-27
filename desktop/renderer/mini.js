// Свёрнутая карточка: текущий и ближайшие планы, прогресс дня, время суток и вечерняя оценка. Грузится перед widget.js.

// Свечение свёрнутой карточки замечено: {"дата:id": 1} в localStorage «maid.miniSeen», только за сегодня.
let miniSeen = {};
try { miniSeen = JSON.parse(localStorage.getItem("maid.miniSeen") ?? "{}") ?? {}; } catch {}
function seeMini() {
  const plan = data && miniPlan();
  if (!plan?.active) return;
  const current = plan.group ?? [plan.e];
  if (current.every((e) => miniSeen[ackKey(e)])) return;
  for (const k of Object.keys(miniSeen)) if (!k.startsWith(`${plan.e.date_iso}:`)) delete miniSeen[k];
  for (const e of current) miniSeen[ackKey(e)] = 1;
  try { localStorage.setItem("maid.miniSeen", JSON.stringify(miniSeen)); } catch {}
  $("#mini").classList.remove("live");
}
$("#mini").addEventListener("pointerdown", seeMini);
function miniProgress({ day, events, done_fresh, plan_progress, habits }) {
  // На старом сервере доступны только активные планы и недавние отметки. При новом сервере итоги переживают их исчезновение.
  let plans = plan_progress;
  if (!plans) {
    const active = new Set((events ?? []).filter((e) => !e.status || e.status === "active").map((e) => e.id));
    const done = new Set((done_fresh ?? []).filter((e) => e.date_iso === day && !active.has(e.id)).map((e) => e.id)).size;
    plans = { done, total: active.size + done };
  }
  // У привычки ×N статус done появляется после последней необходимой отметки. Пропуск не прибавляет прогресс.
  const scheduled = habits ?? [];
  return {
    done: plans.done + scheduled.filter((h) => h.status === "done").length,
    total: plans.total + scheduled.length,
  };
}
// Ставит первый вариант, который влезает целиком. Вечером при нехватке места оставляем счёт, а прогноз есть в планах.
// Карточка скрыта (развёрнута панель) — мерить нечем, стоит полный; подгоняется при сворачивании (setCollapsed) и после шрифта.
let miniLines = [];
function fitMiniSub() {
  const el = $("#miniSub");
  // Нет связи при данных (ревью Д-04) — строка под часами говорит об этом вместо сводки: полная → короче → «Нет связи».
  const net = netParts();
  const lines = net ? [`${net.head} · данные на ${net.at}`, `${net.head} · ${net.at}`, net.head] : miniLines;
  el.classList.toggle("net", Boolean(net));
  el.textContent = lines[0] ?? "";
  for (const line of lines) {
    el.textContent = line;
    if (!el.clientWidth || el.scrollWidth <= el.clientWidth) return;
  }
}
// Свёрнутая карточка по времени суток (вариант Б полного ревью 19.11.2026, выбран пользователем): одна строка отвечает на вопрос,
// который в это время и задают. Ночь — как сон горничной (afterBedtime: от «Отбоя» до «Утра») и всё после полуночи до «Утра»
// (вечер вчерашнего дня после полуночи не оценивается: data.day уже новый); утро — от «Утра» до 11:00; вечер — с 18:00; остальное —
// день. Текущий план или план в пределах MINI_NEAR минут открывает дневной вид.
const MINI_MORNING_END = 11;
const MINI_EVENING = 18;
const MINI_NEAR = 60;

// В обоих видах каждый план остаётся до своего конца. Без явно заданного конца — полчаса.
function planInWindow(e) {
  if (!e.time || (e.status && e.status !== "active")) return false;
  const left = minutesUntil(e);
  if (left > 0) return true;
  if (!e.end_time) return left > -30;
  const [h, m] = e.time.split(":").map(Number);
  const [eh, em] = e.end_time.split(":").map(Number);
  const duration = (eh - h) * 60 + em - m;
  return left + (duration < 0 ? duration + 1440 : duration) > 0;
}

// Планы дня идут по времени. Начавшуюся вместе пару не должен заслонить более ранний длинный план.
// До старта собираем только ближайший час. Простое пересечение интервалов не образует группу.
function jointPlans(today, day) {
  let group = null;
  for (let i = 0; i < today.length;) {
    const first = today[i];
    const left = minutesUntil(first);
    if (left > MINI_NEAR || (left > 0 && i > 0)) break;
    let end = i + 1;
    while (end < today.length && today[end].time === first.time && today[end].date_iso === first.date_iso) end++;
    if (first.date_iso === day && end - i > 1) group = today.slice(i, end);
    i = end;
  }
  return group;
}

const openPlanGroup = { mini: "", full: "" };
function planGroupHtml(group, left, view, account) {
  const mini = view === "mini";
  const slot = `${account}:${group[0].date_iso}:${group[0].time}`;
  const expanded = openPlanGroup[view] === slot;
  const count = (n) => `${n} ${plural(n, "дело", "дела", "дел")}`;
  const when = left <= 0 ? "Сейчас" : left === 60 ? "через 1 ч" : `через ${left} мин`;
  const icon = left <= 0 ? '<path d="M1 8h4l2-5 3 10 2-5h3"/>' : '<circle cx="8" cy="8" r="6"/><path d="M8 4v4l3 2"/>';
  const rows = (expanded ? group : group.slice(0, 3)).map((e) => {
    const attrs = mini ? `data-mini-open="${e.id}" aria-controls="planClock" aria-expanded="false"`
      : `data-day="${esc(e.date_iso)}" data-id="${e.id}"`;
    return `<div class="pg-row"><button type="button" class="pg-item${mini ? "" : " nx"}" ${attrs}>`
      + `<i class="nx-dot" data-c="${esc(colorOf(e))}"></i><span class="nx-title">${esc(e.title)}</span>`
      + (e.end_time ? `<small>до ${esc(e.end_time)}</small>` : "")
      + `</button>${mini ? miniCheck(e) : ""}</div>`;
  });
  const more = group.length > 3 ? `<button type="button" class="pg-more" data-slot="${esc(slot)}" aria-expanded="${expanded}">`
    + `${expanded ? "− Свернуть" : "+ Ещё " + count(group.length - 3)}</button>` : "";
  return `<div class="plan-group${left > 0 ? " upcoming" : ""}" data-count="${group.length}"><div class="pg-head">`
    + `<svg viewBox="0 0 16 16" aria-hidden="true">${icon}</svg><span>${when} · ${count(group.length)}</span><b>${esc(group[0].time)}</b></div>`
    + rows.join("") + more + "</div>";
}

// В обоих размерах одна история совпадений. Сравниваем все id, включая скрытые под «Ещё»:
// смена размера, обратный отсчёт и раскрытие хвоста не добавляют дел.
let planJoinFrame = null;
function syncPlanJoin(group) {
  const prev = planJoinFrame;
  const ids = new Set((group ?? []).map((e) => String(e.id)));
  const frame = { day: data.day, account: data.account, time: group?.[0].time, ids, mini: collapsed, cue: null };
  planJoinFrame = frame;
  if (!group || !prev || prev.account !== frame.account || prev.day !== frame.day || cfg.fx === "quiet"
    || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const now = performance.now();
  const forming = prev.time !== frame.time;
  const added = forming ? ids : new Set([...ids].filter((id) => !prev.ids.has(id)));
  if (added.size) frame.cue = { at: now, added, forming };
  else if (prev.mini === collapsed && prev.ids.size === ids.size && prev.cue && now - prev.cue.at < 500) frame.cue = prev.cue;
  const cue = frame.cue;
  if (!cue) return;
  const box = $(collapsed ? "#miniCurrent .plan-group" : "#next .plan-group");
  if (!box?.offsetHeight || cue.box === box) return;
  // Лента пересоздаёт разметку при опросе, карточка обычно её сохраняет. Продолжаем с той же фазы.
  cue.box = box;
  const play = (el, frames, duration, delay = 0) => {
    el.animate(frames, { id: "pg-join", duration, delay: delay - (now - cue.at), fill: "backwards", easing: "cubic-bezier(.2,.8,.2,1)" });
  };
  if (cue.forming) {
    // Разделитель появляется после смещения названия, иначе на первом кадре он его зачёркивает.
    play(box.querySelector(".pg-head"), [{ borderBottomColor: "transparent" }, {}], 200, 80);
    for (const el of box.querySelectorAll(".pg-head > :not(b)")) {
      play(el, [{ opacity: 0 }, { opacity: 1 }], 200, 80);
    }
  }
  // Движется содержимое, зона щелчка и галочка в мини-режиме остаются на месте.
  for (const [i, row] of box.querySelectorAll(".pg-item").entries()) {
    if (!cue.added.has(row.dataset.id ?? row.dataset.miniOpen)) continue;
    const first = cue.forming && i === 0;
    for (const el of row.children) {
      play(el, [{ opacity: first ? .7 : 0, transform: first ? "translateY(-24px)" : "translateX(12px)" },
        { opacity: 1, transform: "none" }], 250, first ? 0 : 40);
    }
  }
  play(box.querySelector(".pg-head b"), [{ textShadow: "none" },
    { textShadow: "0 0 9px var(--pg-tone)", offset: .44 }, { textShadow: "none" }], 440, 60);
}

function togglePlanGroup(button, view) {
  openPlanGroup[view] = button.getAttribute("aria-expanded") === "true" ? "" : button.dataset.slot;
  if (view === "mini") renderMini(new Date());
  else render();
  // В коротком окне за краем ленты могут оказаться все добавленные строки.
  // Показываем раскрытую часть, у длинного списка начинаем с четвёртого плана.
  const box = $(view === "mini" ? "#miniCurrent" : "#next");
  const group = box.querySelector(".plan-group");
  if (!group || box.scrollHeight <= box.clientHeight) return;
  const bounds = box.getBoundingClientRect();
  const rect = group.getBoundingClientRect();
  const fourth = group.querySelectorAll(".pg-row")[3];
  if (fourth) {
    const pad = view === "mini" ? 0 : 20;
    box.scrollTop += Math.max(0, Math.min(rect.bottom - bounds.bottom + pad, fourth.getBoundingClientRect().top - bounds.top - pad));
  } else box.scrollTop += Math.min(0, rect.top - bounds.top - 8);
}

// Тот же набор текущих планов, что и в развёрнутой ленте.
function miniPlan() {
  const today = (data.events ?? []).filter(planInWindow);
  if (!today.length) return null;
  const group = jointPlans(today, data.day);
  const e = group?.[0] ?? today[0];
  const d = minutesUntil(e);
  return { e, d, active: d <= 0, group };
}

function miniPeriod(t, near) {
  if (near) return "day";
  const h = t.getHours();
  if (afterBedtime(t) || h * 60 + t.getMinutes() < daySleep.wakeMin) return "night";
  if (h < MINI_MORNING_END) return "morning";
  return h >= MINI_EVENING ? "evening" : "day";
}
// Первый план «завтра» для вечера и ночи: до полудня (ночь после полуночи) data.day уже новый — это ближайший план сегодня,
// иначе — первый план следующего дня из data.upcoming. Со временем — раньше, чем без времени.
function miniTomorrow(now) {
  const list = now.getHours() < 12
    ? (data.events ?? []).filter((e) => !e.time || minutesUntil(e) > 0)
    : (data.upcoming ?? []).filter((e) => e.date_iso === dayAfter(data.day, 1));
  const e = list.find((x) => x.time) ?? list[0];
  return e ? `завтра ${e.time ? `${e.time} · ` : ""}${e.title}` : "";
}
// Оценка дня: показатель rating_day из /api/today (тот же, что пишут звёзды облачка, Telegram и «оценка дня 7» в чате);
// Пока /api/today ещё не обновился, помним успешный ответ из карточки или облачка за этот день.
let miniRated = null;
function rememberDayRating(account, day, v) {
  if (!data || account !== data.account || day !== data.day) return;
  miniRated = { account, day, v };
  if (!miniRateBusy) renderMini(new Date());
}
function dayRating() {
  const m = (data.metrics ?? []).find((x) => x.key === "rating_day");
  if (m) return Number(m.value);
  return miniRated?.day === data.day && miniRated.account === data.account ? miniRated.v : null;
}
const MINI_EMPTY = ["Сегодня отдыхаем", "День без спешки", "Свободный день", "Сегодня спокойно",
  "Сегодня без дел", "Можно выдохнуть", "На сегодня пусто", "День в своём ритме"];
const MINI_DONE = ["Всё выполнено", "На сегодня всё", "Всё на сегодня", "День закрыт"];
function miniPhrase(phrases, date) {
  const day = Date.parse(date) / 86_400_000;
  let hash = Math.imul(day ^ (day >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  // Соседние даты выбирают из разных половин пула, а перезагрузка не меняет подпись.
  const half = phrases.length / 2;
  return phrases[(day & 1) * half + ((hash ^ (hash >>> 16)) >>> 0) % half];
}

// В плашке с отсчётом подсвечен ближайший план. Когда есть текущий, галочка доступна только у него.
function miniCheck(e) {
  const label = esc(`Отметить выполненным: ${e.title}`);
  return `<button type="button" class="mini-check" data-mini-done="${e.id}" data-slot="${esc(miniSlot(e))}" title="${label}" aria-label="${label}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg></button>`;
}

function miniSlot(e) {
  return `${e.date_iso} ${e.time} ${e.end_time ?? ""}`;
}

function miniPlanCard(e) {
  const when = e.end_time ? `${e.time}–${e.end_time}` : e.time;
  return `<button type="button" class="mini-current" data-mini-open="${e.id}" aria-controls="planClock" aria-expanded="false" title="${esc(e.title)}"><span class="mini-current-time">${esc(when)}</span><span class="mini-current-title">${esc(e.title)}</span></button>${miniCheck(e)}`;
}

function miniPlanRow(plan) {
  const ahead = (data.events ?? []).filter((e) => e.time && (!e.status || e.status === "active")
    && minutesUntil(e) > 0 && !plan?.group?.includes(e)).slice(0, 2);
  // Планы уже отсортированы по времени; переменную цвета ставим после разбора HTML, по правилам CSP окна.
  const chips = ahead.map((e, i) => {
    const d = plan && !plan.active && i === 0 && plan.e === e ? plan.d : 0;
    const count = d > 0 && d <= MINI_NEAR ? (d === 60 ? "через 1 ч" : `через ${d} мин`) : "";
    return `<span class="mini-chip${count ? " near" : ""}" data-c="${esc(colorOf(e))}" title="${esc(`${e.time} ${e.title}`)}"><span class="mini-chip-meta"><b>${esc(e.time)}</b>${count ? `<small>${count}</small>` : ""}</span><span class="mini-chip-title">${esc(e.title)}</span><button type="button" class="mini-plan-open" data-mini-open="${e.id}" aria-controls="planClock" aria-expanded="false" aria-label="Планы дня, ${esc(e.time)} · ${esc(e.title)}"></button>${count ? miniCheck(e) : ""}</span>`;
  });
  return chips.length ? `<div class="mini-plans">${chips.join("")}</div>` : "";
}

function miniView(part, { plan, done, total, now }) {
  const quiet = total === 0 || done === total;
  const line1 = total === 0 ? miniPhrase(MINI_EMPTY, data.day)
    : done === total ? miniPhrase(MINI_DONE, data.day)
    : part === "night" ? "Спокойной ночи"
    : part === "morning" ? "Доброе утро" : "Дела на сегодня";
  const progress = quiet || part === "night" ? "" : `${done} из ${total}`;
  const next = part === "evening" || part === "night" ? miniTomorrow(now) : "";
  const lines = [...new Set([[progress, next].filter(Boolean).join(" · "), progress])].filter(Boolean);
  let extra = miniPlanRow(plan);
  // Десять звёзд, как под вечерним итогом, пропадают после оценки с любого устройства.
  if (part === "evening" && !dayRating()) {
    const stars = Array.from({ length: 10 }, (_, i) => `<button type="button" class="rate-star" data-v="${i + 1}" title="${i + 1} из 10" aria-label="Оценить день на ${i + 1} из 10"><img src="../assets/star.png" alt="" draggable="false" /></button>`).join("");
    extra += `<div class="mini-rate"><span>Как прошёл день?</span><span class="mini-stars" id="miniStars">${stars}</span></div>`;
  }
  return { line1, quiet, lines, extra };
}
let miniPart = "";
let miniCurrentHtml = "";
let miniExtraHtml = "";
let miniRateBusy = false; // звёзды карточки летят — ряд не пересобирать
function renderMini(now) {
  const plan = miniPlan();
  const { done, total } = miniProgress(data);
  const part = miniPeriod(now, plan && plan.d <= MINI_NEAR);
  const view = miniView(part, { plan, done, total, now });
  $("#miniTasks").textContent = view.line1;
  $("#miniTasks").classList.toggle("quiet", view.quiet);
  miniLines = view.lines;
  fitMiniSub();
  const mini = $("#mini");
  mini.classList.toggle("night", part === "night");
  if (!plan?.group || plan.group.length <= 3) openPlanGroup.mini = "";
  const current = plan?.group ? planGroupHtml(plan.group, plan.d, "mini", data.account) : plan?.active ? miniPlanCard(plan.e) : "";
  const moreFocused = document.activeElement?.closest("#miniCurrent .pg-more");
  const focused = document.activeElement?.closest(".mini-check")?.dataset.miniDone;
  const opened = document.activeElement?.closest("[data-mini-open]")?.dataset.miniOpen;
  if (current !== miniCurrentHtml) {
    const box = $("#miniCurrent");
    const scroll = box.scrollTop;
    box.innerHTML = miniCurrentHtml = current;
    for (const d of box.querySelectorAll(".nx-dot[data-c]")) d.style.setProperty("--plan-color", d.dataset.c);
    box.scrollTop = scroll;
    if (moreFocused) box.querySelector(".pg-more")?.focus({ preventScroll: true });
  }
  if (view.extra !== miniExtraHtml && !miniRateBusy) {
    $("#miniExtra").innerHTML = miniExtraHtml = view.extra;
    for (const s of $("#miniExtra").querySelectorAll("[data-c]")) s.style.setProperty("--c", s.dataset.c);
  }
  syncMiniPlanLinks();
  if (opened && !mini.contains(document.activeElement)) mini.querySelector(`[data-mini-open="${opened}"]`)?.focus({ preventScroll: true });
  for (const check of mini.querySelectorAll(".mini-check")) {
    check.disabled = miniSaving;
    if (focused === check.dataset.miniDone && document.activeElement !== check) check.focus({ preventScroll: true });
  }
  // Сменилась часть суток — строки и ряд въезжают снизу (не при первом показе и только у видимой, свёрнутой карточки).
  if (miniPart && miniPart !== part && collapsed) {
    for (const el of [mini.querySelector(".mini-text"), $("#miniExtra")]) {
      el.classList.remove("swap");
      void el.offsetWidth;
      el.classList.add("swap");
    }
  }
  miniPart = part;
  // План идёт — обводка со свечением, пока человек не ткнул в карточку и не развернул панель (или ответил на «⏰ Пора»).
  mini.classList.toggle("live", Boolean(plan?.active && (plan.group ?? [plan.e])
    .some((e) => !miniSeen[ackKey(e)] && planAcks[ackKey(e)] !== "ok")));
  const ring = miniRing(done, total);
  $("#miniArc").style.strokeDasharray = `${ring.part * RING} ${RING}`;
  $("#miniOpen").classList.toggle("progress", ring.part > 0 && !ring.full);
  $("#miniOpen").classList.toggle("full", ring.full);
  $("#miniOpen").classList.toggle("empty", ring.empty);
  $("#miniOpen").title = ring.label && part !== "night" ? `${ring.label} · развернуть панель` : "Развернуть панель";
  $("#miniOpen").setAttribute("aria-label", $("#miniOpen").title);
}
// Кольцо дня: только дуга, бледный трек пустого дня или галочка в тонком контуре. Числа — в подсказке и aria-label.
function miniRing(done, total) {
  if (!(total > 0)) return { part: 0, full: false, empty: true, label: "" };
  const d = Math.min(Math.max(0, done), total);
  return { part: d / total, full: d === total, empty: false, label: `Сделано ${d} из ${total}` };
}

// Карточки пересобираются при смене минуты. Сверяем именно показанный план, не позицию в ряду.
let miniSaving = false;
let miniUndoTimer = 0;
async function miniMark(btn) {
  if (miniSaving || !data) return;
  const plan = miniPlan();
  const e = plan?.group ? plan.group.find((p) => p.id === Number(btn.dataset.miniDone)) : plan?.e;
  if (!e || plan.d > MINI_NEAR || e.date_iso !== data.day || planDone.has(e.id)
      || e.id !== Number(btn.dataset.miniDone) || miniSlot(e) !== btn.dataset.slot) return;
  miniSaving = btn.disabled = true;
  try {
    const result = await setPlanStatus(e.id, "done", e, { date_iso: e.date_iso, time: e.time, end_time: e.end_time ?? null });
    if (result?.undo) miniOfferUndo(e, result.undo);
  } catch (err) {
    // К моменту щелчка план могли перенести или уже выполнить с другого устройства.
    await load();
    say(errText(err), { kind: "error", stay: true, ms: 6000 });
  } finally {
    miniSaving = false;
    for (const next of $("#mini").querySelectorAll(".mini-check")) next.disabled = false;
  }
}
// Если ответ пришёл между двумя щелчками, под мышью уже может быть соседний план или фон карточки.
// detail начинает новую последовательность с 1 (клавиатура — 0). Не отдаём второй щелчок и dblclick новой цели.
let miniCheckFirst = false;
function miniCheckClick(ev) {
  if (ev.detail > 1) {
    if (miniCheckFirst) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
    }
    return;
  }
  const btn = ev.target.closest(".mini-check");
  miniCheckFirst = Boolean(btn);
  if (btn) miniMark(btn);
}
$("#mini").addEventListener("click", miniCheckClick, true);
$("#mini").addEventListener("dblclick", miniCheckClick, true);

// Отмена в шапке не перекрывает облачко и не открывает панель планов.
function miniOfferUndo(e, undo) {
  const back = $("#miniUndo");
  clearTimeout(miniUndoTimer);
  back.hidden = false;
  back.title = `Отменить отметку: ${e.title}`;
  back.onclick = async () => {
    clearTimeout(miniUndoTimer);
    back.hidden = true;
    quietPlans.add(e.id);
    try {
      await maid.api("POST", "/api/undo", { messageId: undo });
      planDone.delete(e.id);
      farPlans.clear();
      maid.changed();
    } catch (err) {
      say(errText(err), { kind: "error", stay: true, ms: 6000 });
    } finally {
      await load();
      quietPlans.delete(e.id);
    }
  };
  miniUndoTimer = setTimeout(() => { back.hidden = true; }, DONE_FADE);
}

// Въезд доигран — класс снять: копия карточки при развороте (foldAnimated, cloneNode) иначе проиграла бы его заново и стояла пустой.
for (const el of [$("#mini .mini-text"), $("#miniExtra")]) el.addEventListener("animationend", (e) => { if (e.animationName === "miniSwap") el.classList.remove("swap"); });
// Звёзды вечерней карточки: та же оценка дня, что под вечерним итогом, — POST /api/rate за день с сервера (data.day),
// анимация rateShow на ряду карточки; ответ — облачком над головой, панель остаётся свёрнутой.
$("#miniExtra").addEventListener("click", async (ev) => {
  const star = ev.target.closest(".rate-star");
  const row = star?.closest(".mini-stars");
  if (!star || !row || row.classList.contains("rated") || miniRateBusy || !data) return;
  const v = Number(star.dataset.v);
  const day = data.day;
  const account = data.account;
  miniRateBusy = true;
  const shown = rateShow(v, row);
  try {
    const r = await maid.api("POST", "/api/rate", { day, value: v });
    await shown;
    if (account !== data?.account) return;
    rememberDayRating(account, day, v);
    say(r.text, { ms: 5000, mood: rinaMood(rateEv(v)), stay: true });
    maid.changed();
  } catch (e) {
    await shown;
    if (account !== data?.account) return;
    say(errText(e), { kind: "error", ms: 6000, stay: true });
  } finally {
    miniRateBusy = false;
    // Ряд пересобрать (null — такого вида не бывает, даже если в новом виде ряда нет): оценили — ряд уходит, не вышло — снова пустые звёзды.
    miniExtraHtml = null;
    render();
  }
});

