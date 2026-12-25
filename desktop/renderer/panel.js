// Панель виджета — список дня (К-03, вынесено из widget.js как есть): лента «Дальше» (ближайший план, «горение» плана —
// planHeat, quench, ackStarted; значок праздников — holChip, drawHolChip; дела дня без времени — dayLoose;
// пропущенный план — missedPlan), галочка задачи дня (doneDayTask), сворачивание «Привычек» и «Задач» (folded, toggleFold),
// фокус кнопок списка при пересборке (focusKeyIn, focusKeyBack) и сама перерисовка панели render (строки групп привычек —
// groupItem, memItem, groupLaterItem; правила — habitgroup.js). Грузится перед widget.js.

// --- панель ---
// Минут до начала плана — с его датой: в списке ближайших планов есть и планы следующего дня.
function planStart(e) {
  const [y, mo, d] = e.date_iso.split("-").map(Number);
  const [h, m] = e.time.split(":").map(Number);
  return new Date(y, mo - 1, d, h, m);
}
function minutesUntil(e) {
  if (!e.time) return null;
  const now = new Date();
  now.setSeconds(0, 0);
  return Math.round((+planStart(e) - +now) / 60000);
}

$("#next").addEventListener("click", (ev) => {
  if (ev.target.closest('[data-fold="plans"]')) return toggleFold("plans");
  const more = ev.target.closest(".pg-more");
  if (more) togglePlanGroup(more, "full");
});

// «Горение» ближайшего плана: начался, горничная сказала «⏰ Пора», а ответа нет — плашка тлеет (0–5 мин), потом горит (5–15),
// дальше — ровная оранжевая обводка, без мигания. За 10 мин до начала — один мягкий всплеск. Ответ («Ок» в облачке, ✓ или
// ⏰ «Через 10 мин» на плашке, отметка в панели планов) гасит огонь. Ответы — в localStorage «maid.planAck»: {"дата:id": "ok" | до-когда-отложено}.
const HERO_FAR = 180; // мин до начала: ближе — ближайший план выделенной плашкой, дальше — первой строкой ленты
const NEXT_WINDOW = 24; // ч: столько вперёд смотрит список ближайших планов
const HOL_DAYS = 14; // дней вперёд у значка праздников в шапке
/** Значок праздников в шапке (решение 52, ревью ленты v2, Ш1; решение 56): важные даты с сегодня на HOL_DAYS дней вперёд, не
 *  убранные, ближайшие первыми. Сегодня — значок яркий и пишет «сегодня»; ближайшая не дальше lead дней (cfg.dateLead, «Важные
 *  даты» в настройках; 0 — «в тот день») — яркий, «завтра» / «через 3 дн.»; иначе — сколько дат впереди. Пусто — null. */
function holChip(all, day, lead, hidden) {
  const list = (all ?? []).filter((d) => {
    const n = daysFrom(day, d.on);
    return n >= 0 && n <= HOL_DAYS && !hidden.has(dateKey(d));
  }).sort((a, b) => a.on.localeCompare(b.on));
  if (!list.length) return null;
  const n = daysFrom(day, list[0].on);
  const hot = n === 0 || n <= lead;
  return { list, hot, icon: DATE_ICON[list[0].type] ?? DATE_ICON.other, text: hot ? (n === 0 ? "сегодня" : n === 1 ? "завтра" : `через ${n} дн.`) : String(list.length) };
}
// Значок 🎂 в шапке под датой, рядом с погодой: наведение — список на HOL_DAYS дней (.hol-pop), щелчок — панель планов на день
// ближайшей даты, её карточка вспыхивает (clock.js togglePlansOn).
function drawHolChip(hol) {
  const el = $("#holChip");
  if (!el) return;
  el.classList.toggle("hidden", !hol);
  $("#head")?.classList.toggle("hol-on", Boolean(hol));
  if (!hol) return void (el.dataset.sig = "");
  const sig = JSON.stringify([hol.text, hol.hot, hol.list.map(dateKey)]);
  if (el.dataset.sig === sig) return; // опрос раз в 5 с — не пересобирать открытый список
  el.dataset.sig = sig;
  el.classList.toggle("hot", hol.hot);
  el.dataset.day = hol.list[0].on;
  el.dataset.date = dateKey(hol.list[0]);
  const when = (d) => {
    const n = daysFrom(data.day, d.on);
    return n === 0 ? "сегодня" : n === 1 ? "завтра" : n < 7 ? `${WD_SHORT[wdOf(d.on)]} ${Number(d.on.slice(8))}` : `${Number(d.on.slice(8))} ${MONTH_SHORT[Number(d.on.slice(5, 7)) - 1]}`;
  };
  el.innerHTML = `${esc(hol.icon)} ${esc(hol.text)}<span class="hol-pop">${hol.list.map((d) => `<span class="hol-r"><b>${esc(when(d))}</b><span>${DATE_ICON[d.type] ?? DATE_ICON.other} ${esc(d.title)}</span></span>`).join("")}</span>`;
}
$("#holChip")?.addEventListener("click", (ev) => {
  const el = ev.currentTarget;
  if (el.dataset.day) togglePlansOn(el.dataset.day, `[data-date="${el.dataset.date}"]`, true);
});
/** Дела дня без времени для ленты планов (решение 51): планы на сегодня без часа (не отмеченные и не отменённые) и открытые
 *  задачи со сроком ровно «сегодня» (без только что отмеченных — done). Висят в конце планов дня до конца дня;
 *  задачи из списка «Задачи» в этот день уходят. Просроченные остаются в «Задачах». */
function dayLoose(events, tasks, day, done) {
  return {
    plans: (events ?? []).filter((e) => !e.time && e.date_iso === day && (!e.status || e.status === "active")),
    tasks: (tasks ?? []).filter((t) => t.due_date === day && !done.has(t.id)),
  };
}
// У обычных планов время стоит справа, у планов другого дня — в одной плашке с днём.
function feedDay(iso, day) {
  if (iso === day) return "";
  return daysFrom(day, iso) === 1 ? "Завтра" : `${WD_SHORT[wdOf(iso)]} ${Number(iso.slice(8))}`;
}
const HEAT_SMOLDER = 5, HEAT_BURN = 15, HEAT_SOON = 10;
let planAcks = {};
try { planAcks = JSON.parse(localStorage.getItem("maid.planAck") ?? "{}") ?? {}; } catch {}
const ackKey = (e) => `${e.date_iso}:${e.id}`;
function ackPlan(e, until = "ok") {
  for (const k of Object.keys(planAcks)) if (!k.startsWith(`${e.date_iso}:`)) delete planAcks[k]; // вчерашнее не копить
  planAcks[ackKey(e)] = until;
  try { localStorage.setItem("maid.planAck", JSON.stringify(planAcks)); } catch {}
}
// null — спокойно; "soon" — скоро начало; "smolder" | "burn" | "settled" — начался без ответа.
function planHeat(e) {
  if (!e?.time || (e.status && e.status !== "active")) return null;
  const m = minutesUntil(e);
  if (m > HEAT_SOON) return null;
  if (m > 0) return { level: "soon" };
  const ack = planAcks[ackKey(e)];
  if (ack === "ok" || (typeof ack === "number" && Date.now() < ack)) return null;
  const late = (Date.now() - Math.max(planStart(e).getTime(), typeof ack === "number" ? ack : 0)) / 60000;
  return { level: late < HEAT_SMOLDER ? "smolder" : late < HEAT_BURN ? "burn" : "settled" };
}
/** Сегодняшний план, который прошёл (из ленты ушёл), но не отмечен: не сделан и без ответа
 *  (✓, «Ок»). Самый поздний — одной бледной строкой с ✓ над лентой, до отметки или конца дня; иначе null. */
function missedPlan(events, acks) {
  const gone = events.filter((e) => e.time && (!e.status || e.status === "active") && !planInWindow(e) && acks[ackKey(e)] !== "ok");
  return gone.sort((a, b) => +planStart(a) - +planStart(b)).at(-1) ?? null;
}
const heatSeen = new Map(); // id → последний показанный уровень: тревога горничной — по разу
// Разовые вспышки плашки — по часам, чтобы перерисовка (раз в 5 с) не обрывала их: всплеск «скоро» и дымок погашенного огня.
const HERO_FLASH = 1400;
const heroFlash = new Map(); // id → { kind: "soon", at }
function quench(e, until) {
  ackPlan(e, until);
  render();
}
// Не гасим другой план с похожим названием, даже если исходный уже перенесли или удалили.
function ackStarted(n) {
  const e = ibPlanEvent(n);
  if (e?.time && e.date_iso === data.day) quench(e);
}
// ПКМ по плану в ленте «Дальше» (ближайший, строки, прошедший план) — то же меню, что у карточки в панели планов
// (clock.js openPlanMenu): повтор, время, перенести или копия на завтра, переименовать, «✓ Состоялось», «× Убрать из планов».
// Строки важных дат — без меню (data-date). Планы следующего дня в ленте — из data.upcoming.
$("#next").addEventListener("contextmenu", (ev) => {
  const nx = ev.target.closest(".nx[data-id]");
  if (!nx || nx.dataset.date || !data) return;
  if (nx.dataset.task) {
    // Задача дня — меню задачи, как в списке «Задачи»: переименовать, перенести, удалить с «↩ Вернуть»…
    const t = (data.tasks ?? []).find((x) => x.id === Number(nx.dataset.task));
    if (!t) return;
    ev.preventDefault();
    return openTaskMenu({ task: true, id: t.id, title: t.title, date_iso: t.due_date ?? data.day }, nx, ev.clientX, ev.clientY,
      () => doneDayTask(t.id, null));
  }
  const e = [...(data.events ?? []), ...(data.upcoming ?? [])].find((x) => x.id === Number(nx.dataset.id));
  if (!e) return;
  ev.preventDefault();
  openPlanMenu(e, nx, ev.clientX, ev.clientY);
});

// Галочка задачи дня в ленте планов: квадратик вдавливается с брызгами, опыт, строка уходит из ленты (к сделанным в «Задачах»),
// потом сервер. Не прошло — опыт назад, облачко с ошибкой, лента перечитывается.
async function doneDayTask(id, el) {
  const t = (data?.tasks ?? []).find((x) => x.id === id);
  if (!t || doneNow.has(id)) return;
  if (el) { el.classList.add("done", "pressed"); el.textContent = "✓"; burst(el); xpGain(el, "task"); }
  popTone(4);
  reactEv("task_done");
  keepDone(id, t.title);
  countDone(data.day);
  answeredInList(`t:${id}`);
  setTimeout(render, 450);
  try {
    await maid.api("POST", `/api/tasks/${id}`, { status: "done" });
    if (el) xpSent();
    maid.changed();
  } catch (err) {
    if (el) xpUndo("task");
    forgetDone(id);
    play("oops");
    say(errText(err), { kind: "error", ms: 6000 });
    load();
  }
}

// Щелчок по заголовку «Привычки» / «Задачи» сворачивает список (решение 110): остаётся заголовок со счётом и шевроном слева;
// ещё щелчок — разворачивает. Помнит это окно (localStorage «maid.folded»), счёт и «Всё на сегодня» не меняются.
const folded = (() => { try { return JSON.parse(localStorage.getItem("maid.folded") ?? "{}") ?? {}; } catch { return {}; } })();
// Кружок привычки, квадратик задачи и заголовок «Привычки» / «Задачи» — кнопки (ревью Д-08, 04.12.2026): Tab доходит до них,
// Enter и пробел отмечают и сворачивают (щелчок кнопки — тот же обработчик #body). Подпись — с названием: «Сделано: Зарядка»,
// как у TaskBox на сайте; подсказка (title) — прежняя. Счётчик «2/5» у «Задач» — своя кнопка рядом, не внутри.
const tickBtn = (cls, attrs, label, inner = "", tip = "") =>
  `<button type="button" class="${cls}" ${attrs} aria-label="${esc(label)}"${tip ? ` title="${esc(tip)}"` : ""}>${inner}</button>`;
const FOLD_ICON = `<svg class="fold-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="m5 9 7 7 7-7"/></svg>`;
const foldBtn = (key, text, count = "", closed = folded[key]) => `<button type="button" class="fold-t" data-fold-btn="${key}" aria-expanded="${!closed}" aria-controls="section-${key}">${FOLD_ICON}<span>${esc(text)}</span>${count}</button>`;
// Список пересобирается целиком (опрос, отметка): кнопка в фокусе — по её data-* та же после пересборки; её нет (задача ушла
// в сделанные) — соседняя на том же месте по порядку. Строку могла убрать и анимация (улетела) — тогда фокус уже на body:
// вернуть его, только если работали с клавиатуры (нажатие не дольше FOCUS_KBD_MS назад), мышью фокус не трогать.
const FOCUS_KEYS = ["data-habit", "data-done", "data-reopen", "data-plan", "data-fold-btn", "data-undo", "data-group", "data-glater", "data-other-days", "data-later", "data-tg-toggle", "data-ub"];
const FOCUS_KBD_MS = 8000;
let bodyFocus = null; // последняя кнопка списка в фокусе: { sel, at }
let kbdAt = 0;
addEventListener("keydown", () => { kbdAt = Date.now(); }, true);
function focusKeyOf(el, box) {
  const k = FOCUS_KEYS.find((a) => el.hasAttribute(a));
  const all = [...box.querySelectorAll("button, [tabindex]")];
  return { sel: k ? `[${k}="${CSS.escape(el.getAttribute(k))}"]` : el.id ? `#${CSS.escape(el.id)}` : "", at: all.indexOf(el) };
}
function focusKeyIn(box) {
  const el = document.activeElement;
  if (el && el !== box && box.contains(el)) return focusKeyOf(el, box);
  const lost = !el || el === document.body;
  return lost && bodyFocus && Date.now() - kbdAt < FOCUS_KBD_MS ? bodyFocus : null;
}
$("#body").addEventListener("focusin", (e) => { bodyFocus = focusKeyOf(e.target, $("#body")); });
// Ушли из списка сами (Tab дальше, щелчок в поле) — забыть; строку убрали из-под фокуса (relatedTarget пуст) — помнить.
$("#body").addEventListener("focusout", (e) => { if (e.relatedTarget && !$("#body").contains(e.relatedTarget)) bodyFocus = null; });
function focusKeyBack(box, was) {
  if (!was || (document.activeElement && document.activeElement !== document.body && !box.contains(document.activeElement))) return;
  const all = [...box.querySelectorAll("button, [tabindex]")];
  const el = (was.sel && box.querySelector(was.sel)) || all[Math.min(Math.max(was.at, 0), all.length - 1)];
  // При синхронизации у единственной будущей привычки могла появиться соседка.
  const hidden = el?.closest(".free-days-slide[inert]");
  (hidden ? hidden.previousElementSibling : el)?.focus({ preventScroll: true });
}
function saveFolded() {
  try { localStorage.setItem("maid.folded", JSON.stringify(folded)); } catch {}
}
// Решение 109. Ручной выбор остаётся в maid.folded, автоматическое закрытие живёт до конца дня
// или до первого нового дела. У разделов независимые таймеры, опрос не начинает паузу заново.
const sectionFolds = new Map();
const SECTION_FOLD_MS = 260;
const sectionClosed = (key) => !!folded[key] || !!sectionFolds.get(key)?.closed;
function cancelSectionFold(key) {
  const state = sectionFolds.get(key);
  if (!state?.pending) return;
  clearTimeout(state.pending.timer);
  for (const a of state.pending.animations) a.cancel();
  state.pending = null;
}
function resetSectionFolds() {
  for (const key of sectionFolds.keys()) cancelSectionFold(key);
  sectionFolds.clear();
}
// «Плавно»: одинаковый путь туда и обратно. При быстром втором щелчке продолжаем
// с зеркального момента на той же симметричной кривой, в том числе после опроса.
function startSectionFold(key, opening, delay = 0) {
  const state = sectionFolds.get(key);
  if (!state) return;
  const now = performance.now(), old = state.pending;
  let elapsed = 0;
  if (old) {
    const spent = Math.min(SECTION_FOLD_MS, Math.max(0, now - old.start - old.delay));
    elapsed = old.opening === opening ? spent : SECTION_FOLD_MS - spent;
    cancelSectionFold(key);
  }
  const auto = delay > 0;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || elapsed >= SECTION_FOLD_MS) {
    if (auto) state.closed = true;
    return;
  }
  const pending = { start: now - elapsed, opening, auto, delay, animations: [], timer: 0 };
  state.pending = pending;
  pending.timer = setTimeout(() => {
    if (state.pending !== pending) return;
    state.pending = null;
    if (auto) state.closed = true;
    render();
  }, delay + SECTION_FOLD_MS - elapsed);
}
function watchSection(key, done, total, blocked, delay) {
  const state = sectionFolds.get(key) ?? {};
  sectionFolds.set(key, state);
  // При последнем повторе и в режиме «Прятать» клиент уже обновил привычку, а сервер ещё
  // не прислал счёт группы. Дождаться его, чтобы раздел не опередил галочку группы.
  if (key === "habits" && blocked && total > 0 && done === total) return;
  const complete = total > 0 && done === total && !blocked;
  const finished = complete && state.total === total && state.done < done;
  state.done = done;
  state.total = total;
  if (!complete || folded[key]) {
    if (state.pending?.auto) cancelSectionFold(key);
    state.closed = false;
    if (!complete || !state.pending) state.peek = false;
    return;
  }
  if (finished) startSectionFold(key, false, delay);
}
function paintSectionFolds() {
  for (const [key, state] of sectionFolds) {
    const body = $(key === "plans" ? "#next" : "#body");
    const head = body.querySelector(`h4[data-fold="${key}"]`);
    if (!head) continue;
    const pending = state.pending;
    // В прокрученном списке удерживаем заголовок «Задачи» под указателем.
    // Запас места снаружи списка не мешает обрезке строк во время перехода.
    if (state.hold && (sectionClosed(key) || pending)) {
      head.parentElement.style.minHeight = `${state.hold}px`;
    } else state.hold = 0;
    if (!pending) continue;
    const list = head.nextElementSibling;
    // Во время ожидания автосворачивания перестановки строк и отмена отметки ещё доступны.
    if (!pending.auto) list.classList.add("moving");
    list.inert = sectionClosed(key);
    // За пределами окна могут быть ещё десятки задач. Их высота не должна
    // превращать видимую часть анимации в мгновенный скачок в самом конце.
    const scale = body.getBoundingClientRect().height / body.offsetHeight || 1;
    let height = list.offsetHeight;
    if (key === "tasks") {
      const room = (body.getBoundingClientRect().bottom - list.getBoundingClientRect().top) / scale;
      height = Math.min(height, Math.max(0, room));
    }
    const opts = { duration: SECTION_FOLD_MS, delay: pending.delay, fill: "forwards",
      direction: pending.opening ? "reverse" : "normal", easing: "cubic-bezier(.333,0,.667,1)" };
    pending.animations = [
      list.animate([{ height: `${height}px`, opacity: 1, overflow: "clip" }, { height: "0px", opacity: .18, overflow: "clip" }], opts),
      head.querySelector(".fold-icon").animate([{ transform: "rotate(0deg)" }, { transform: "rotate(-90deg)" }], opts),
    ];
    const elapsed = performance.now() - pending.start;
    for (const animation of pending.animations) animation.currentTime = elapsed;
  }
}
function sectionCount(done, total) {
  return total ? `<span class="section-count${done === total ? " full" : ""}">${done}/${total}</span>` : "";
}
function revealSection(key, peek) {
  if (sectionClosed(key)) startSectionFold(key, true);
  else cancelSectionFold(key);
  const state = sectionFolds.get(key);
  if (state) {
    state.closed = false;
    state.peek = peek && state.total > 0 && state.done === state.total;
  }
  if (folded[key]) {
    folded[key] = false;
    saveFolded();
  }
}
function toggleFold(key) {
  const tasks = sectionFolds.get("tasks");
  if (tasks && key === "habits") tasks.hold = 0;
  if (sectionClosed(key)) revealSection(key, true);
  else {
    if (key === "tasks" && tasks) {
      const body = $("#body"), head = body.querySelector('[data-fold="tasks"]');
      tasks.hold = body.scrollTop && head ? (body.getBoundingClientRect().bottom - head.getBoundingClientRect().top)
        * body.offsetHeight / body.getBoundingClientRect().height : 0;
    }
    startSectionFold(key, false);
    folded[key] = true;
    saveFolded();
  }
  render();
}
// Не убирать из-под руки список до ответа сервера на снятие отметки.
function interruptSectionFold(e) {
  if (sectionFolds.get("habits")?.pending?.auto && e.target.closest(".habit-list button, .habit-list [aria-expanded]")) cancelSectionFold("habits");
  if (sectionFolds.get("tasks")?.pending?.auto && e.target.closest("[data-reopen], [data-undo]")) cancelSectionFold("tasks");
}
$("#body").addEventListener("click", interruptSectionFold, true);
$("#body").addEventListener("contextmenu", interruptSectionFold, true);
$("#body").addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") interruptSectionFold(e);
}, true);

// Последняя отметка дня (решение 108). Опрос пересобирает список, поэтому у каждой группы свой срок,
// а новый DOM продолжает эффект с уже прошедшей доли. Счёт берём из ответа сервера, не из нажатия.
const HG_HOLD = 800, HG_FOLD = 300;
const hgFinishing = new Map();
let hgPrevious = new Map();
const hgHeader = (id) => $("#body").querySelector(`.habit-list .grow.open[data-group="${id}"]`);
function* hgMembers(header) {
  for (let li = header?.nextElementSibling; li?.classList.contains("mem"); li = li.nextElementSibling) yield li;
}
function hgCancel(id) {
  const pending = hgFinishing.get(id);
  if (!pending) return;
  clearTimeout(pending.timer);
  hgFinishing.delete(id);
}
function hgReset() {
  for (const id of hgFinishing.keys()) hgCancel(id);
  hgPrevious.clear();
}
function hgClose(id) {
  // Не запоминаем автоматическое сворачивание на завтра. Закрытая группа дня и так свёрнута.
  if (`g${id}` in folded) {
    delete folded[`g${id}`];
    saveFolded();
  }
  const header = hgHeader(id);
  for (const li of hgMembers(header)) if (li.contains(document.activeElement)) header.focus({ preventScroll: true });
}
function hgObserve(groups) {
  const next = new Map();
  for (const g of groups) {
    if (!hgDue(g)) continue;
    // Последнее дело не обязательно стоит внизу. Берём его из прежнего снимка группы,
    // пока не пришла следующая отметка (кнопка в списке уже может показывать галочку).
    const last = g.done + 1 === g.total && g.left?.length === 1 ? g.left[0] : null;
    next.set(g.id, { total: g.total, done: g.done, over: g.over, at: g.at, last });
    const before = hgPrevious.get(g.id);
    if (!hgJustCompleted(g, before)) continue;
    const header = hgHeader(g.id);
    if (!header?.offsetHeight) continue;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      hgClose(g.id);
      continue;
    }
    const visible = new Set();
    for (const li of hgMembers(header)) {
      const mark = li.querySelector("[data-habit]");
      if (mark) visible.add(Number(mark.dataset.habit));
    }
    const id = g.id, day = data.day;
    const pending = { ...before, visible, start: performance.now(), timer: 0 };
    pending.timer = setTimeout(() => {
      if (hgFinishing.get(id) !== pending) return;
      hgFinishing.delete(id);
      if (data?.day === day && hgComplete(hgOf(id))) hgClose(id);
      render();
    }, HG_HOLD + HG_FOLD);
    hgFinishing.set(id, pending);
  }
  for (const id of hgFinishing.keys()) {
    const state = next.get(id);
    if (!state || state.done !== state.total || !state.total) hgCancel(id);
  }
  hgPrevious = next;
}
// Свет летит внутри самой группы. Привязка к счётчику сохраняет путь при прокрутке
// и при переезде группы целиком. Координаты экрана переводим в CSS-пиксели виджета.
function hgLight(header, pending, elapsed) {
  if (!pending.visible.has(pending.last)) return;
  const end = header.querySelector(".gmeta .mk");
  if (!end) return;
  let from;
  for (const li of hgMembers(header)) {
    from = li.querySelector(`.mark.done[data-habit="${pending.last}"]`);
    if (from) break;
  }
  if (!from) return;
  const start = from.getBoundingClientRect(), dest = end.getBoundingClientRect();
  const scale = header.getBoundingClientRect().width / header.offsetWidth;
  if (!start.width || !dest.width || !scale) return;
  const dx = (start.left + start.width / 2 - dest.left - dest.width / 2) / scale;
  const dy = (start.top + start.height / 2 - dest.top - dest.height / 2) / scale;
  header.style.setProperty("--hg-hit", `${260 - elapsed}ms`);
  if (elapsed < 330) {
    header.style.setProperty("--hg-x", `${dx}px`);
    header.style.setProperty("--hg-y", `${dy}px`);
    header.classList.add("hg-ray");
  }
}
function hgPaint(effects = false) {
  for (const [id, pending] of hgFinishing) {
    const header = hgHeader(id);
    if (!header) continue;
    const elapsed = performance.now() - pending.start;
    const members = [...hgMembers(header)].map(li => [li, li.offsetHeight]);
    header.style.setProperty("--hg-delay", `-${elapsed}ms`);
    header.classList.add("hg-finish");
    if (effects) {
      hgLight(header, pending, elapsed);
      header.classList.add("hg-shine");
    }
    for (const [li, height] of members) {
      li.style.setProperty("--hg-height", `${height}px`);
      li.style.setProperty("--hg-fold-delay", `${HG_HOLD - elapsed}ms`);
      li.style.setProperty("--hg-fold-time", `${HG_FOLD}ms`);
      li.classList.add("hg-fold");
    }
  }
}
// Человек продолжает работать с группой. Остановить сворачивание сразу, ещё до ответа на снятие отметки.
function hgKeepOpen(id) {
  if (!hgFinishing.has(id)) return;
  hgCancel(id);
  folded[`g${id}`] = false;
  saveFolded();
  const header = hgHeader(id);
  header?.classList.remove("hg-finish", "hg-ray", "hg-shine");
  for (const li of hgMembers(header)) li.classList.remove("hg-fold");
}
function toggleGroupFold(id) {
  const g = hgOf(id);
  if (!g) return false;
  const wasOpen = hgFinishing.has(id) || hgIsOpen(g, folded);
  hgCancel(id);
  hgToggle(g, folded, new Date(), wasOpen);
  saveFolded();
  render();
  return true;
}

// «Другие дни» раскрываются независимо от самой группы. Опрос сохраняет выбор в пределах дня.
const hgShownDays = new Set();
let hgShownDay = "";
function toggleGroupDays(id) {
  if (id === 0) {
    // Без группы меняем только высоту списка. Кнопка остаётся в фокусе и при быстром повторном нажатии.
    const slide = $("#free-days-list");
    if (!slide) return;
    const open = slide.inert;
    if (open) hgShownDays.add(0); else hgShownDays.delete(0);
    slide.previousElementSibling.setAttribute("aria-expanded", String(open));
    slide.inert = !open;
    return;
  }
  if (!hgOf(id)) return;
  hgKeepOpen(id);
  if (!hgShownDays.delete(id)) hgShownDays.add(id);
  render();
}

function render() {
  // Строку задачи тянут мышью — список не пересобирать под ней, дорисовать после (taskDragEnd).
  if (taskDrag?.on) return void (taskDrag.redraw = true);
  // Строка улетает или список смыкается — не пересобирать его посреди анимации (иначе строка прыгает назад), дорисовать после.
  if (Date.now() < animUntil) {
    clearTimeout(animWait);
    animWait = setTimeout(render, animUntil - Date.now() + 5);
    return;
  }
  const now = new Date();
  const sec = cfg.sections;
  drawClock(now);
  netDraw();
  if (!data || /^вход устарел/.test(loadFail)) {
    hgReset();
    hgShownDays.clear();
    planJoinFrame = null;
    resetSectionFolds();
  }
  if (/^вход устарел/.test(loadFail)) {
    // Сервер не принял ключ (main.js, 401): связь есть, нужен вход заново — логин и пароль прямо здесь.
    // Опрос перерисовывает каждые 5 с — форму, которая уже стоит, не трогать, иначе пропадёт набранное.
    if (!$("#reloginForm")) {
      $("#next").innerHTML = reloginHtml;
      bindRelogin();
    }
    if (!data) { miniLines = ["Вход устарел — войдите снова"]; fitMiniSub(); } // не «Загружаю планы…»
    $("#body").innerHTML = "";
    renderCourses();
    return;
  }
  if (!data) {
    // Данных ещё нет: «Загружаю планы…» с кружком, не получилось — причина словами и «Повторить» (ревью Д-03, Д-24).
    // Стоит то же состояние — не пересобирать: кружок не начинается заново, фокус на «Повторить» не теряется.
    const cur = $("#next").querySelector(".w-state");
    if (!cur || cur.dataset.fail !== loadFail) $("#next").innerHTML = loadStateHtml(loadFail, loadWaitSec());
    miniLines = [loadFail ? loadFailHead(loadFail) : "Загружаю планы…"];
    fitMiniSub();
    $("#body").innerHTML = "";
    renderCourses();
    return;
  }
  $("#day").textContent = wxDay(data.day);
  $("#miniClock").title = miniDay(data.day);
  // Вариант В. В ленте планы на сутки вперёд, планы недели вне суток — в «Задачах» (soonPlans).
  // Время справа у всех. У ближайшего плана цветная точка, за три часа до начала и во время плана время крупнее.
  // У остальных — колечко. Щелчок открывает выбранную запись на её дне.
  const today = data.events.filter(planInWindow);
  const group = jointPlans(today, data.day);
  if (!group || group.length <= 3) openPlanGroup.full = "";
  const loose = dayLoose(data.events, sec.next ? data.tasks : [], data.day, doneNow);
  const week = data.upcoming.filter((e) => daysFrom(data.day, e.date_iso) <= 6);
  const nextDays = week.filter((e) => e.time && minutesUntil(e) <= NEXT_WINDOW * 60);
  const shown = [...today, ...nextDays]; // без лимита строк (03.12.2026, владелец): всё, что в сутках, — в ленте
  $("#next").dataset.day = (shown[0] ?? week[0])?.date_iso ?? "";
  const inMin = (m) => (m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч${m % 60 ? ` ${m % 60} мин` : ""}`);
  const inHours = (m) => (m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч`);
  syncFeedColors([...data.events, ...data.upcoming]);
  const row = (e, kind = "") => {
    const day = feedDay(e.date_iso, data.day);
    const lead = kind === "nx-lead";
    const dot = lead ? `<i class="nx-dot" data-c="${colorOf(e)}"></i>` : '<i class="nx-dot nx-ring"></i>';
    const title = lead ? `<span class="nx-label">${esc(e.title)}</span><span class="nx-in">через ${esc(inHours(minutesUntil(e)))}</span>` : esc(e.title);
    return `<div class="nx nx-row${kind ? " " + kind : ""}" data-day="${esc(e.date_iso)}" data-id="${e.id}">`
      + `${dot}<span class="nx-title">${title}</span><b class="nx-t${day ? " nx-date" : ""}">${day ? esc(day) + " " : ""}${esc(e.time)}</b></div>`;
  };
  const rows = [];
  if (shown.length) {
    const lead = group?.[0] ?? shown[0];
    const m = minutesUntil(lead);
    const hero = m !== null && m <= HERO_FAR ? lead : null;
    const rest = group ? shown.filter((e) => !group.includes(e)) : hero ? shown.slice(1) : shown;
    if (hero) {
      const h = hero;
      const when = [feedDay(h.date_iso, data.day), m <= 0 ? "сейчас" : `через ${inMin(m)}`].filter(Boolean).join(" · ");
      const heat = planHeat(h);
      const was = heatSeen.get(h.id);
      heatSeen.set(h.id, heat?.level ?? null);
      // Начался, а на «⏰ Пора» не ответили 5 мин — горничная волнуется (один раз). Строка при этом не «горит» (решение 55).
      if (heat?.level === "burn" && was === "smolder" && !napping) reactEv("plan_burn");
      if (heat?.level === "soon" && was !== "soon") heroFlash.set(h.id, { kind: "soon", at: Date.now() });
      const flash = heroFlash.get(h.id);
      const flashing = flash && Date.now() - flash.at < HERO_FLASH ? ` ${flash.kind}` : "";
      const live = m <= 0 && (!h.status || h.status === "active"); // идёт сейчас — точка с дыханием и «сейчас»
      const far = m > 60; // до начала больше часа — «через 2 ч» тихим цветом
      // Общая сетка планов. У ближайшего полное название, под ним отсчёт, крупное время справа.
      if (group) rows.push(planGroupHtml(group, m, "full", data.account));
      else rows.push(`<div class="nx nx-row nx-hero${live ? " live" : ""}${far ? " far" : ""}${flashing}" data-day="${esc(h.date_iso)}" data-id="${h.id}">`
        + `<i class="nx-dot hero-dot" data-c="${colorOf(h)}"></i>`
        + `<span class="hero-tx"><span class="hero-txt">${esc(h.title)}</span><span class="hero-when">${esc(when)}</span></span>`
        + `<b class="hero-tm">${esc(h.time)}</b></div>`);
    }
    rest.forEach((e, i) => rows.push(row(e, !hero && i === 0 ? "nx-lead" : "")));
  }
  // Дела дня без времени — сразу за сегодняшними планами. Отметить можно в контекстном меню или в панели планов.
  const looseRows = [
    ...loose.plans.map((e) => `<div class="nx nx-row nx-loose" data-day="${esc(e.date_iso)}" data-id="${e.id}">`
      + `<i class="nx-dot nx-ring"></i><span class="nx-title">${esc(e.title)}</span></div>`),
    ...loose.tasks.map((t) => `<div class="nx nx-row nx-loose nx-task" data-day="${esc(data.day)}" data-id="t${t.id}" data-task="${t.id}">`
      + `<i class="nx-dot nx-ring"></i><span class="nx-title${t.priority === "high" ? " high" : ""}">${esc(t.title)}</span></div>`),
  ];
  rows.splice(rows.length - nextDays.length, 0, ...looseRows);
  // Прошедший неотмеченный план — первой бледной строкой на той же линии, без кнопок (решение 54): отметить — в панели
  // планов по щелчку или правым щелчком (меню плана). Надписи «прошёл» нет — её принимали за кнопку.
  const missed = missedPlan(data.events, planAcks);
  if (missed) rows.unshift(row(missed, "nx-missed"));
  let nextHtml = "";
  // Планов на сутки нет — «+ Дело»: панель дня на сегодня с общей формой (clock.js, addPlanToday). Строки «Дальше: …»
  // больше нет (решение 57): план ближайшей недели стоит в «Задачах» с меткой дня.
  if (rows.length) nextHtml = `<div class="nx-rows">${rows.join("")}</div>`;
  else nextHtml = `<div class="nx-none"><span class="muted">Планов нет</span><button type="button" class="next-add" data-addplan title="Добавить дело">+ Дело</button></div>`;
  // Важные даты в ленте больше не стоят (решение 52): впереди — значок 🎂 в шапке (holChip), в сам день — плашка над планами.
  const hol = holChip(data.dates ?? [], data.day, Number(cfg.dateLead ?? 1), hiddenDates);
  drawHolChip(hol);
  // Новый общий час сам собирает строки. Обычный въезд и призраки здесь дублировали бы их.
  const joined = new Set(group?.map((e) => String(e.id)));
  const nextKey = (el) => joined.has(el.dataset.id) || (group && el.classList.contains("pg-item")) ? null : el.dataset.id;
  const nextFocus = document.activeElement?.closest("#next .pg-more, #next .pg-item, #next [data-fold-btn]");
  const nextWas = snapRows($("#next"), ".nx[data-id]", nextKey, "next");
  const plansClosed = sectionClosed("plans");
  $("#next").innerHTML = `<h4 class="fold-h${plansClosed ? " folded" : ""}" data-fold="plans">${foldBtn("plans", "Планы", "", plansClosed)}</h4>`
    + `<div class="fold-body" id="section-plans">${nextHtml}</div>`;
  if (nextFocus) {
    const id = nextFocus.dataset.id;
    $("#next").querySelector(nextFocus.dataset.foldBtn ? "[data-fold-btn]" : id ? `.pg-item[data-id="${id}"]` : ".pg-more")?.focus({ preventScroll: true });
  }
  for (const d of $("#next").querySelectorAll(".nx-dot[data-c]")) d.style.setProperty("--plan-color", d.dataset.c);
  settleRows($("#next"), ".nx[data-id]", nextKey, nextWas, { name: "next" });
  // Блик бежит по краю без рывков при перерисовке: фаза анимации — от часов, а не от момента сборки плашки.
  const heroEl = $("#next").querySelector(".nx-hero");
  const fl = heroEl && heroFlash.get(Number(heroEl.dataset.id));
  if (fl) heroEl.style.setProperty("--flash-at", `-${Date.now() - fl.at}ms`);
  // Важные даты — только значком в шапке, и в сам день тоже: «🎂 сегодня» (решение 56; до 03.12.2026 в сам день над планами
  // стояла жёлтая плашка «🎂 сегодня · День рождения …»).
  if ($("#pins").childElementCount) $("#pins").innerHTML = "";
  // Под планами два списка:
  //   1) ежедневное (привычки и курсы — «Пить Аевит» с полоской 9/30): сначала не отмеченное, отмеченное — бледным внизу (щелчок — передумать);
  //   2) «Задачи»: просроченные, со сроком, без срока; внутри — по важности.
  const daily = (sec.habits ? data.habits ?? [] : []).filter((h) => h.course?.find((x) => x.day === data.day)?.s !== "rest");
  const dayItem = (h) => {
    const i = h.course?.length ? h.course.findIndex((x) => x.day === data.day) : -1;
    // Курс — полоска и «сделано/всего» справа (stats из course.js; номер дня — в подсказке: «1/10» в первый день читалось как
    // «уже сделано»); у обычной привычки — серия 🔥 после названия.
    const st = i >= 0 ? stats(h) : null;
    const sub = st
      ? `<span class="course-meter${st.finished ? " complete" : ""}" title="Сделано ${st.done} из ${st.total} · день ${i + 1} из ${h.course.length}"><span class="cm-bar"><i data-w="${Math.round((st.done / Math.max(1, st.total)) * 100)}"></i></span>${st.done}/${st.total}</span>`
      : flameHtml(h); // огонёк серии с возрастом 7 / 30 / 100 (habitparty.js)
    const go = leavingRows.get(`h${h.id}`);
    if (go?.gone) return `<li class="undo-row${undoFresh(go)}" data-key="h${h.id}"><button type="button" class="undo-back" data-undo="h${h.id}">↶ Вернуть</button></li>`;
    // ×N — «3/5» сразу за названием (улетающая строка — уже «5/5»).
    const n = habitNHtml(go ? { ...h, status: "done" } : h);
    const name = i >= 0 ? `<span class="t">${esc(h.title)}${n}</span>${sub}` : `<span class="t">${esc(h.title)}${n}${sub}</span>`;
    if (go) return `<li class="habit ${rowLeaving(go)}" data-key="h${h.id}">${tickBtn("mark done", `data-habit="${h.id}"`, `Отменить: ${h.title}`, `<i>${HABIT_TICK}</i><b>×</b>`, "Отменить")}${name}${habitTmHtml({ ...h, status: "done" })}</li>`;
    const fresh = habitArriving(h) ? ` arrive" data-arrive="h${h.id}` : "";
    const tip = habitNeed(h) > 1 && !h.status ? `Отмечено ${habitCount(h)} из ${habitNeed(h)} · правый щелчок по кольцу — снять одну` : "";
    const lbl = h.status ? `Снять отметку: ${h.title}` : habitNeed(h) > 1 ? `Сделано: ${h.title}, ${habitCount(h)} из ${habitNeed(h)}` : `Сделано: ${h.title}`;
    return `<li class="habit${h.status ? " did" : ""}${i < 0 ? flameRowClass(h) : ""}${fresh}">${tickBtn(`mark ${habitMarkClass(h)}`, `data-habit="${h.id}"`, lbl, habitMarkHtml(h), tip)}${name}${i < 0 ? flameTagHtml(h) : ""}${habitTmHtml(h)}</li>`;
  };
  // В. Час группы задаёт порядок в hgLayout. Время показываем только у привычек.
  const groupName = (g) => {
    const fire = g.streak >= 2 ? ` <span class="flame a${hpAge(g.streak)}" title="Серия группы: ${g.streak} ${hpDays(g.streak)} подряд"><em>🔥</em><b>${g.streak}</b></span>` : "";
    return `<span class="t"><b>${esc(g.title)}</b>${fire}</span>`;
  };
  const groupToggle = (open) => ` role="button" tabindex="0" aria-expanded="${open}"`;
  const groupItem = (g, open) => {
    const tip = `Сделано ${g.done} из ${g.total}${g.need_today < g.total ? `, достаточно ${g.need_today}` : ""}`;
    return `<li class="grow${g.over ? " over" : ""}${open ? " open" : ""}${hgColorClass(g)}" data-group="${g.id}"`
      + `${groupToggle(open)} aria-label="${esc(`Группа ${g.title}. ${tip}`)}">`
      + `${groupIcon(g.icon)}${groupName(g)}<span class="gmeta${g.closed ? " counted" : ""}" title="${esc(tip)}">${habitGroupSteps(g)}</span></li>`;
  };
  const memItem = (h, g, nextUp) => dayItem(h).replace(/^<li class="/, `<li class="mem${hgColorClass(g)}${nextUp ? " next-up" : ""} `);
  const otherDaysItem = (g, count, open) => {
    const text = open ? "Скрыть другие дни" : `Ещё ${count} в другие дни`;
    return `<li class="mem other-days${hgColorClass(g)}" data-other-group="${g.id}">`
      + `<button type="button" class="g-more" data-other-days="${g.id}" aria-expanded="${open}" aria-label="${text} · ${esc(g.title)}">`
      + `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7.5"/><path d="M4.5 8h7${open ? "" : "M8 4.5v7"}"/></svg>${text}</button></li>`;
  };
  const freeDaysItem = (future, open) =>
    `<li class="free-days" data-other-group="0">`
    + `<button type="button" class="g-more" data-other-days="0" aria-expanded="${open}" aria-controls="free-days-list" aria-description="Привычки без группы">`
    + `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7.5"/><path d="M4.5 8h7"/><path class="when-closed" d="M8 4.5v7"/></svg>`
    + `<span class="when-closed">Ещё ${future.length} в другие дни</span><span class="when-open">Скрыть другие дни</span></button>`
    + `<div class="free-days-slide" id="free-days-list"${open ? "" : " inert"}><div><ul class="list">`
    + future.map((h) => habitLaterHtml(h)).join("") + "</ul></div></div></li>";
  // В выходной можно раскрыть список дат. Пауза и группа без ближайших занятий остаются статичными.
  const groupLaterItem = (g, open, toggle) => {
    const when = hgLaterWhen(g, data.day, WD_SHORT, LP_MON_SHORT);
    return `<li class="glater${open ? " open" : ""}${hgColorClass(g)}" data-glater="${g.id}"${toggle ? groupToggle(open) : ""}>`
      + `${groupIcon(g.icon)}${groupName(g)}${when ? `<span class="g-when">${esc(when)}</span>` : ""}</li>`;
  };
  const allTasks = taskRows();
  const later = allTasks.filter(asleep).sort((a, b) => a.due_date.localeCompare(b.due_date));
  const awake = allTasks.filter((t) => !asleep(t));
  noteWakes(awake, later);
  // Задача со сроком «сегодня» стоит в ленте планов (dayLoose), а не в списке — пока лента видна. Свёрнутая карточка и счёт
  // «Всё на сегодня» её по-прежнему считают.
  const groupIds = new Set((data.task_groups ?? []).map(g => g.id));
  const grouped = (row) => groupIds.has(row.group_id);
  const inPlans = (t) => sec.next && t.due_date === data.day && !grouped(t) && !binTasks.has(t.id) && !leavingRows.has(`t${t.id}`);
  const listed = awake.filter((t) => !inPlans(t));
  const tasks = taskSort(listed);
  // Планы недели, которых нет в ленте сверху, — первыми строками «Задач» (решение 57). Отмеченный здесь уходит сразу (planDone).
  // В ленте — то, что в неё попало (ближайшие до «Сколько планов», дела дня без часа, прошедший); не влезшее — сюда.
  const inFeed = new Set(sec.next ? [...shown, ...loose.plans, ...(missed ? [missed] : [])].map((e) => e.id) : []);
  // У дела в группе два представления одной записи: расписание и строка внутри группы.
  const near = (e) => Boolean(e.time) && minutesUntil(e) <= NEXT_WINDOW * 60 && (e.date_iso !== data.day || planInWindow(e));
  const soon = sec.tasks ? soonPlans([...data.events, ...data.upcoming, ...(data.grouped_overdue ?? [])], data.day, (e) => inFeed.has(e.id), near, grouped)
    .filter((e) => !planDone.has(e.id)) : [];
  const donePlans = sec.tasks ? (data.grouped_events_done ?? []).filter(grouped) : [];
  if (sec.tasks) notePlanWakes(soon, data.upcoming);
  noteArrivals(allTasks);
  const habitsGone = noteHabitArrivals(data.habits ?? []);
  const finishedTasks = sec.tasks ? recentDone() : [];
  const openTasks = tasks.filter((t) => !doneNow.has(t.id));
  taskIdsShown = openTasks.map((t) => t.id);
  const shownTasks = openTasks.slice(0, cfg.taskCount + tasksMore);
  const moreTasks = sec.tasks ? openTasks.length - shownTasks.length : 0;
  shownTaskIds = new Set(sec.tasks ? shownTasks.map((t) => t.id) : []);
  const todo = daily.filter((h) => !h.status).sort(habitTimeOrder); // решение 58: со временем — по часу сверху
  const hiding = cfg.doneTasks === "hide";
  // Привычки и курсы — своим списком под заголовком «Привычки» со счётом справа сразу под планами (отмеченные — бледным внизу или не видны, cfg.doneHabits); задачи — ниже, под «Задачи».
  // Счёт «Привычки N/M» по-прежнему только по daily, включая свёрнутые группы.
  const groups = sec.habits ? hgList() : [];
  if (hgShownDay !== data.day) {
    hgReset();
    resetSectionFolds();
    hgShownDays.clear();
    hgShownDay = data.day;
  }
  if (groups.length && hgFoldTidy(folded)) saveFolded();
  const habitsDone = daily.filter((h) => h.status === "done").length;
  hgObserve(folded.habits ? [] : groups);
  const pendingGroup = groups.some((g) => hgDue(g) && g.total > 0 && !hgComplete(g));
  watchSection("habits", habitsDone, daily.length, pendingGroup, hgFinishing.size ? 1320 : 880);
  const hideHabits = cfg.doneHabits === "hide" && !sectionFolds.get("habits")?.peek;
  const layout = hgLayout(daily, groups, {
    finishing: hgFinishing,
    later: sec.habits ? data.habits_later ?? [] : [], hideDone: hideHabits, fold: folded, otherDays: hgShownDays, now, timeOf: habitTime, doneAt: (id) => habitDoneAt.get(id) ?? 0,
  });
  if (!layout.some((x) => x.future)) hgShownDays.delete(0);
  const habitItems = layout.map((x) => {
    if (x.k === "g") return groupItem(x.g, x.open);
    if (x.k === "gl") return groupLaterItem(x.g, x.open, x.expandable);
    if (x.k === "m") return memItem(x.h, x.g, x.nextUp);
    if (x.k === "more") return x.future ? freeDaysItem(x.future, x.open) : otherDaysItem(x.g, x.count, x.open);
    if (x.k === "l") return habitLaterHtml(x.h, x.g);
    return dayItem(x.h);
  });
  // В знаменатель попадают и задачи за «Ещё», и планы недели, стоящие строками в «Задачах» (решение 57).
  const taskTotal = sec.tasks ? openTasks.length + finishedTasks.length + soon.length + donePlans.length : 0;
  const tasksDone = sec.tasks ? finishedTasks.length + donePlans.length + openTasks.filter((t) => leavingRows.get(`t${t.id}`)?.gone).length : 0;
  // Строка «Вернуть» ещё доступна до отправки. Отсчёт начинается после её удаления.
  watchSection("tasks", finishedTasks.length + donePlans.length, taskTotal, soon.length > 0, 1170);
  const showFinished = (!sectionClosed("tasks") || sectionFolds.get("tasks")?.pending) && (showingDone() || sectionFolds.get("tasks")?.peek);
  // План всегда использует id события, даже если у задачи в той же группе такой же номер.
  const planItem = (e) => `<li class="soon-plan${planWokeFresh(e) ? " woke" : ""}" data-pid="${e.id}" data-day="${esc(e.date_iso)}">${tickBtn("check", `data-plan="${e.id}"`, `Состоялось: ${e.title}`, "", "Состоялось")}`
    + `<span class="t">${esc(e.title)}</span>${planWokeFresh(e) && !grouped(e) ? `<span class="wake-tag">⏰ ${esc(dueWhen(e.date_iso))}</span>` : planTag(e)}</li>`;
  const items = soon.filter(e => !grouped(e)).map(planItem);
  const taskItem = (t) => {
    if (binTasks.has(t.id)) return `<li class="bin-out" data-bin="${t.id}"><span class="check"></span><span class="t${t.priority === "high" ? " high" : ""}">${esc(t.title)}</span></li>`;
    const go = leavingRows.get(`t${t.id}`);
    if (go?.gone) return `<li class="undo-row${undoFresh(go)}" data-key="t${t.id}"><button type="button" class="undo-back" data-undo="t${t.id}">↶ Вернуть</button></li>`;
    return go
      ? `<li class="${rowLeaving(go)}" data-key="t${t.id}">${tickBtn("check done", `data-done="${t.id}"`, `Отменить: ${t.title}`, UNDO_MARK, "Отменить")}<span class="${t.priority === "high" ? "high" : ""}">${esc(t.title)}</span></li>`
      : wokeFresh(t)
        ? `<li class="woke" data-woke="${t.id}" data-tid="${t.id}">${tickBtn("check", `data-done="${t.id}"`, `Сделано: ${t.title}`)}<span class="${t.priority === "high" ? "high" : ""}">${esc(t.title)}</span><span class="wake-tag">⏰ ${esc(t.wake_text ?? dueWhen(t.due_date))}</span></li>`
        : `<li${!grouped(t) && arriving(t) ? ` class="arrive" data-arrive="${t.id}"` : ""} data-tid="${t.id}">${tickBtn("check", `data-done="${t.id}"`, `Сделано: ${t.title}`)}<span class="t${t.priority === "high" ? " high" : ""}">${esc(t.title)}</span>${dueTag(t)}</li>`;
  };
  // Сделанное: в режиме «прятать» — только пока открыт счётчик.
  const doneItem = (t) => `<li class="did">${tickBtn("check done", `data-reopen="${t.id}"`, `Снять галочку: ${t.title}`, "<i>✓</i><b>↶</b>", "Снять галочку")}<span>${esc(t.title)}</span></li>`;
  const donePlanItem = (e) => `<li class="did">${tickBtn("check done", `data-reopen-plan="${e.id}"`, `Снять отметку: ${e.title}`, "<i>✓</i><b>↶</b>", "Снять отметку")}<span>${esc(e.title)}</span>${planTag(e)}</li>`;
  const visibleDone = hiding && !showFinished ? [] : finishedTasks;
  if (sec.tasks && data.task_groups?.length) {
    items.push(...widgetTaskGroups.rows({ openTasks, shownTasks, finishedTasks, visibleDone, taskItem, doneItem,
      plans: soon.filter(grouped), planItem, donePlans, donePlanItem, showDonePlans: !hiding || showFinished }));
  } else {
    items.push(...(sec.tasks ? shownTasks : []).map(taskItem),
      ...(moreTasks > 0 ? [`<li class="more-tasks"><button type="button" id="moreTasks">Ещё ${Math.min(TASKS_STEP, moreTasks)}</button></li>`] : []),
      ...visibleDone.map(doneItem));
  }
  // Улетевшие, но ещё не отправленные (идёт «Вернуть») уже считаются сделанными.
  const gone = [...leavingRows.values()].filter((x) => x.gone).length;
  const left = todo.length + (sec.tasks ? awake.filter((t) => !doneNow.has(t.id)).length : 0) + soon.length - gone;
  const doneCount = daily.filter((h) => h.status).length + finishedTasks.length + donePlans.length + gone;
  const allDone = hiding && !left && doneCount > 0;
  // Пока открыта панель дел ⏰, список пустеет от нажатий в ней — без позы и звука (решение 80: Рина молчит до закрытия).
  if (allDone && lastLeft > 0 && !rinaHush) { reactEv("task_all_done_list"); allDoneAt = Date.now(); }
  lastLeft = left;
  renderMini(now);
  syncPlanJoin(group);
  const bump = Date.now() - bumpAt < 600 ? " bump" : "";
  const taskCount = data.task_groups?.length && taskTotal
    ? `<span class="section-count${tasksDone === taskTotal ? " full" : ""}">${tasksDone === taskTotal ? "Всё готово" : `Осталось ${taskTotal - tasksDone}`}</span>`
    : sectionCount(tasksDone, taskTotal);
  const counter = hiding && tasksDone
    ? `<button type="button" class="done-count${showFinished ? " on" : ""}${bump}" id="doneCount" aria-expanded="${!!showFinished}" title="${showFinished ? "Спрятать сделанное" : "Показать сделанное"}">${taskCount}</button>`
    : "";
  // Уборка списка (решение 87): «Разобрать · N» справа в заголовке «Задач», когда давних задач UB_ENTRY_MIN и больше
  // (N — /api/today.stale_n; поля нет — старый сервер, кнопки нет). Щелчок — widget.js, до сворачивания «Задач».
  const staleN = data?.stale_n ?? 0;
  const ubEntry = staleN >= UB_ENTRY_MIN && ubListBig(data) && !ubOn()
    ? `<button type="button" class="ub-entry" data-ub="1" title="Разобрать давние задачи по одной" aria-label="Разобрать давние задачи: ${staleN}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 4.5l-7.2 7.2"/><path d="M12.8 11.2l-6 2.3a2.5 2.5 0 00-1.5 1.6L4 19.8l4.7-1.3a2.5 2.5 0 001.6-1.5l2.3-6"/><path d="M7.3 16.7l2-2"/></svg><span>Разобрать</span> · ${staleN}</button>`
    : "";
  // Если есть отдельные кнопки, счёт идёт после «Разобрать», за пределами кнопки сворачивания.
  const endCount = counter || (ubEntry ? taskCount : "");
  const hasHabits = habitItems.length > 0 || (daily.length > 0 && habitsDone === daily.length);
  // В режиме «Прятать» после последней отметки остаётся заголовок. Нажатие покажет сделанное.
  if (hasHabits && !habitItems.length && !folded.habits) {
    cancelSectionFold("habits");
    sectionFolds.get("habits").closed = true;
  }
  const habitsClosed = sectionClosed("habits");
  const tasksClosed = sectionClosed("tasks");
  const taskMotion = tgMotionBefore(openTasks, soon, groupIds);
  const beforeMotion = habitMotionBefore();
  const habitWas = habitRects();
  const habitSnap = snapRows($("#body"), ".habit-list li", habitFlipKey, "habits");
  let focusWas = focusKeyIn($("#body")); // фокус с клавиатуры — на ту же кнопку после пересборки (ревью Д-08)
  const focusedList = document.activeElement?.closest?.("#body .fold-body > ul.list");
  if (focusedList) {
    const key = focusedList.classList.contains("habit-list") ? "habits" : "tasks";
    if (sectionClosed(key)) focusWas = { sel: `[data-fold-btn="${key}"]`, at: 0 };
  }
  $("#body").innerHTML =
    (hasHabits ? `<section class="fold-block"><h4 class="fold-h${habitsClosed ? " folded" : ""}" data-fold="habits">${foldBtn("habits", "Привычки", sectionCount(habitsDone, daily.length), habitsClosed)}</h4><div class="fold-body" id="section-habits"><ul class="list habit-list">${habitItems.join("")}</ul></div></section>` : "") +
    (sec.tasks ? `<section class="fold-block"><h4 class="fold-h${tasksClosed ? " folded" : ""}" data-fold="tasks">${foldBtn("tasks", "Задачи", endCount ? "" : taskCount, tasksClosed)}${ubEntry}${endCount}</h4><div class="fold-body" id="section-tasks">${items.length ? `<ul class="list">${items.join("")}</ul>` : ""}${allDone && !showFinished ? `<p class="all-done${Date.now() - allDoneAt < 400 ? " fresh" : ""}">Всё на сегодня ✨</p>` : items.length ? "" : `<p class="empty small">Пока пусто</p>`}</div></section>` : "");
  if (!sectionFolds.has("plans")) sectionFolds.set("plans", {});
  paintSectionFolds();
  // Совсем пусто (ни планов, ни привычек, ни задач, ни дат) — панель низкая, по содержимому, а не на полэкрана.
  $("#w").classList.toggle("bare", !shown.length && !looseRows.length && !week[0] && !hol && !hasHabits && !items.length && !allDone && !$("#pins").childElementCount);
  if (hiding && Date.now() - peekAt < 300) for (const li of $("#body").querySelectorAll("li.did")) li.classList.add("shown-done");
  focusKeyBack($("#body"), focusWas);
  hgPaint(cfg.fx !== "quiet");
  for (const x of $("#body").querySelectorAll(".cm-bar i")) x.style.width = `${x.dataset.w}%`; // style="" в разметке запрещает CSP
  habitMotionAfter(beforeMotion);
  flipHabits(habitWas);
  settleRows($("#body"), ".habit-list li", habitFlipKey, habitSnap, { name: "habits", flip: false, arrive: false, gone: habitsGone });
  fitHistory(); // планы сверху могли стать выше или ниже
  tgMotionAfter(taskMotion);
  for (const li of $("#body").querySelectorAll("li.arrive")) {
    const key = li.dataset.arrive;
    const at = key.startsWith("h") ? habitArriveAt.get(Number(key.slice(1))) : taskArriveAt.get(Number(key));
    li.style.setProperty("--arrive-delay", `-${Date.now() - at}ms`);
  }
  widgetTaskGroups.paintReply?.();
  scrollToArrival();
  taskRefRelight(); // строка, к которой привела ссылка на задачу (taskref.js), — подсветка и после перерисовки
  for (const li of $("#body").querySelectorAll("li.woke")) {
    const at = li.dataset.pid ? planWokeAt.get(Number(li.dataset.pid)) : wokeAt.get(Number(li.dataset.woke));
    li.style.setProperty("--wake-delay", `-${Date.now() - at}ms`);
  }
  for (const li of $("#body").querySelectorAll("li.leaving")) {
    const x = leavingRows.get(li.dataset.key);
    if (x) li.style.setProperty("--fill-delay", `-${Math.min((x.pausedAt || Date.now()) - x.at, ROW_FADE)}ms`);
  }
  renderCourses();
  inboxTidy();
  askSettled();
  hgBubbleSync(); // облачко письма группы привычек: остаток по свежим данным или закрыть (groupask.js, крючок из state.js)
  if (binTasks.size) flyTasksToBin();
  hpAfterRender(); // праздники привычек: дотянуть анимации огоньков и начать волну или салют (habitparty.js)
  requestAnimationFrame(fitPanel); // высота панели по содержимому (ревью Д-02)
  wxDraw(); // погода: плашка в шапке, значок у задетого плана (weather.js)
}
