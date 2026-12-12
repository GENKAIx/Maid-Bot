// Контекстная левая панель виджета (ревью docs/review/ревью-левой-панели-v3-2026-11-30.html, решения владельца 30.11.2026).
// Записали сон, вес, трату, отметили привычку — слева (там, где «Планы дня») выезжает график этого показателя; спросили «сколько я
// прошёл / играл / сделал задач» — график ответа. Сервер присылает поле panel (одна) или panels (несколько дел в одном сообщении —
// очередь, вариант А «карусель с точками»): server/src/panel.ts. Всё, что говорит Рина, — в её облачке; в панели только шапка
// (точка цвета режима, название, ⤢ «Открыть полностью», ✕), график, два-три числа с чипом и полоска таймера.
// Свёрнутый виджет: вместо панели — ящик из-под карточки (как «Планы» в clock.js: syncDrawer, --drawer), только изменение,
// без ⤢ и ✕; щелчок по ящику или чипу в облачке разворачивает виджет в этом режиме, ✕ потом сворачивает обратно (lpFoldBack).
// Панель дел ⏰ в ящике сохраняет вкладки, действия и ✕. Щелчки внутри обрабатываются без разворота.

const LP_SHOWN = 12_000; // открылось само — через 12 с назад (полоска 2 px внизу)
const LP_AFTER_HOVER = 4_000; // курсор ушёл с панели — ещё не меньше 4 с
const LP_STEP = 3_500; // шаг очереди «несколько дел»
const LP_STEP_STILL = 4_000; // …без движения (глазу нечем зацепиться за смену)
const LP_STEP_FOLD = 2_600; // шаг очереди в ящике свёрнутого виджета
const LP_STEP_FOLD_STILL = 3_000;
const LP_PLAY = 1_500; // своё движение шага: столбик дорастает, число бежит
const LP_PLAY_ANSWER = 1_300; // столбики ответа встают по очереди
const LP_FOLD_LEAVE = 2_000; // ящик: курсор ушёл — ровно 2 с (как DRAWER_SHOWN у «Планов»)
const LP_MAX = 4;
// Точка режима — цвет сущности (глава 8 ДИЗАЙН.md: --c-sleep, --c-money, --c-habit, --c-game, --c-mood); сегодня на графике — акцент.
const LP_COLOR = {
  "metric:sleep_hours": "#9085e9", "metric:rating_day": "#d55181", "metric:weight": "var(--accent)", "metric:steps": "#4fd09a",
  "metric:sport_min": "#4fd09a", "metric:water_l": "#5ec8f0", money: "#c98500", games: "#d95926", tasks: "var(--accent)", plans: "var(--accent)",
};
const lpColor = (p) => LP_COLOR[p.key] ?? (p.mode === "habit" ? "#199e70" : "var(--accent)");
const LP_ICON_FULL = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9"/></svg>`;
const LP_ICON_X = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>`;
const LP_FLAME = `<svg class="lp-flame" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5c.6 2.4 3.8 4 3.8 7.6A3.8 3.8 0 0 1 4.2 9.1c0-1.6.8-2.6 1.6-3.3.1 1.1.6 1.9 1.4 2.2C6.9 5.9 7.4 3.6 8 1.5Z"/></svg>`;

let lp = null; // открытая панель: { steps, i, manual, folded, phase, left, total, held }
let lpTicker = 0;
let lpHover = false;
let lpKeep = false; // разворот щелчком по ящику: setCollapsed не закрывает панель
// Развернули виджет щелчком по ящику (режима или «Планов») ради одного режима — ✕ / уход «Планов» сворачивает его обратно (решено 30.11).
// Взялись за саму панель виджета (щелчок в ней) — она ваша, как раньше.
let lpFoldBack = false;
const lpStill = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Шаг очереди, мс: раскрыт 3,5 с (без движения 4), свёрнут 2,6 с (3). */
function lpStepMs(folded, still) {
  return folded ? (still ? LP_STEP_FOLD_STILL : LP_STEP_FOLD) : still ? LP_STEP_STILL : LP_STEP;
}
/** Ящик свёрнутого виджета: стоит, пока изменение доиграет, и ещё hold_ms (запись 2 с, ответ на вопрос 4 с). */
function lpHoldMs(p, still) {
  return (still ? 0 : p.answer ? LP_PLAY_ANSWER : LP_PLAY) + (p.compact?.hold_ms ?? (p.answer ? 4_000 : 2_000));
}
/** Сколько ждать на последнем шаге: раскрыт — полоска 12 с, свёрнут — движение + hold. */
function lpFinalMs(p, folded, still) {
  return folded ? lpHoldMs(p, still) : LP_SHOWN;
}
// Включённые режимы (внедрялись пачками, каждая — свой коммит): 1 — сон после записи; 2 — вес, траты, привычка после записи;
// 3 — ответы на вопрос (шаги, сон, игры, задачи); 4 — очередь «несколько дел» (Вариант А), план — шагом только в ней.
// Ключ — p.key; у привычки — «habit», у ответа на вопрос — «answer:» + ключ. Очередь «несколько дел» (panels) — LP_QUEUE.
const LP_MODES = new Set(["metric:sleep_hours", "metric:weight", "money", "habit", "answer:metric:steps", "answer:metric:sleep_hours", "answer:metric:weight", "answer:games", "answer:tasks", "plans", "summary", "answer:summary", "alarm"]);
const LP_QUEUE = true;
const lpModeKey = (p) => (p.answer ? "answer:" : "") + (p.mode === "habit" ? "habit" : p.key);
/** Шаги из ответа сервера: panels (очередь) или panel; не больше LP_MAX, невключённые режимы — мимо. */
function lpStepsOf(r) {
  const many = Array.isArray(r?.panels);
  if (many && !LP_QUEUE) return [];
  const list = many ? r.panels : r?.panel ? [r.panel] : [];
  const steps = list.filter((p) => p && typeof p.key === "string" && LP_MODES.has(lpModeKey(p))).slice(0, LP_MAX);
  // Один план без других дел — не режим: «Планы» выезжают сами, как раньше.
  return steps.length === 1 && steps[0].mode === "plans" ? [] : steps;
}

// --- вид ---
function lpStepsHtml() {
  if (!lp || lp.steps.length < 2) return "";
  const dots = lp.steps.map((p, k) => `<button type="button" class="lp-sdot${k === lp.i ? " on" : k < lp.i ? " done" : ""}" data-step="${k}" aria-label="Шаг ${k + 1} из ${lp.steps.length}: ${esc(p.title)}"><i></i></button>`).join("");
  return `<span class="lp-steps">${dots}<span class="lp-count">${lp.i + 1} / ${lp.steps.length}</span></span>`;
}
// Название коротко, без « · 7 дней»: в очереди (период — строкой ниже) и в ящике сна — там одна сегодняшняя ночь, не 7 дней.
// Своя шапка шага (p.head, панель дел ⏰ — alarmside.js): вкладки вместо названия; обязана содержать .lp-x.
function lpHeadHtml(p, folded) {
  if (p.head) return p.head(folded);
  const full = p.full ? `<button type="button" class="lp-btn lp-full" title="Открыть полностью · ${esc(p.full.label)}" aria-label="Открыть полностью: ${esc(p.full.label)}">${LP_ICON_FULL}</button>` : "";
  return `<div class="lp-head"><i class="lp-mdot" data-mc="${lpColor(p)}"></i><b class="lp-title">${esc(p.mode === "summary" ? LP_SUM_TITLE[p.summary?.tab] ?? "Итог" : folded && p.mode === "money" ? "Траты сегодня" : lp?.steps.length > 1 || (folded && p.chart?.type === "nights") ? p.title.split(" · ")[0] : p.title)}</b>${lpStepsHtml()}`
    + (folded ? "" : `<button type="button" class="lp-plans hidden" title="Показать «Планы дня»">Планы изменились</button>${full}<button type="button" class="lp-btn lp-x" title="Закрыть (Esc)" aria-label="Закрыть">${LP_ICON_X}</button>`)
    + "</div>";
}
/** Главное число ящика и его начало (бежит от прежнего): сегодня, сумма трат за сегодня, серия; у ответа — первое число. */
function lpMainOf(p) {
  const ch = p.chart;
  if (p.mode === "habit" && p.streak) return { v: p.streak.to, from: p.streak.from, fmt: "int", streak: true };
  if (p.answer || !ch) return p.numbers[0] ? { v: p.numbers[0].v, from: p.numbers[0].v, fmt: p.numbers[0].fmt, label: p.numbers[0].label } : null;
  const today = ch.points.find((x) => x.day === ch.today && x.v != null);
  const last = [...ch.points].reverse().find((x) => x.v != null);
  const at = today ?? last;
  if (!at) return null;
  return { v: at.v, from: today && ch.todayFrom != null ? ch.todayFrom : at.v, fmt: ch.fmt, label: today ? "Сегодня" : "Последнее" };
}
function lpPlanRows(p, folded) {
  const day = p.plan?.day ?? data?.day;
  const fresh = p.plan?.id;
  const list = typeof plansOf === "function" ? plansOf(day).slice() : [];
  if (fresh && !list.some((e) => e.id === fresh) && p.change) list.push({ id: fresh, title: p.change.label, time: p.change.value || null, date_iso: day });
  list.sort((a, b) => (a.time ?? "99").localeCompare(b.time ?? "99"));
  // В ящике — только новый план (как сейчас план на другой день); в панели — весь день, новый подсвечен.
  const rows = folded ? list.filter((e) => e.id === fresh) : list;
  return `<ul class="lp-plist">${rows.map((e) => `<li class="${e.id === fresh ? "fresh" : ""}"><span class="t">${esc(e.time || "—")}</span><i class="dot" data-bg="${esc(typeof colorOf === "function" ? colorOf(e) : "var(--accent)")}"></i><span class="n">${esc(e.title)}</span></li>`).join("")}</ul>`;
}
function lpNumsHtml(p) {
  return `<div class="lp-nums">${p.numbers.map((n) => `<div class="lp-num"><small>${esc(n.label)}</small><b>${esc(n.delta ? "" : lpFmt(n.v, n.fmt, n.sign) + (n.of != null ? ` из ${lpFmt(n.of, n.fmt)}` : ""))}</b>${lpChip(n)}</div>`).join("")}</div>`;
}
// --- итог дня, недели, месяца (режим summary) ---
// Ревью левой панели, «Итог дня»: строки «значок · что · сколько · столбики» (без чипов и «ср.» — решение 01.12.2026), вкладки «День · Неделя · Месяц»; открывается
// только руками и сам не закрывается; ящика нет — в свёрнутом виде кнопка в облачке разворачивает виджет сразу в итоге,
// ✕ сворачивает обратно. Слова Рины — в облачке (вечерний итог), в панели только цифры (решение владельца 01.12.2026).
const LP_SUM_TABS = [["day", "День"], ["week", "Неделя"], ["month", "Месяц"]];
const LP_SUM_TITLE = { day: "Итог дня", week: "Итог недели", month: "Итог месяца" };
const LP_SUM_NONE = { day: "За сегодня записей нет.", week: "За эту неделю записей нет.", month: "За этот месяц записей нет." };
/** Мини-столбики строки итога: по дням периода, сегодня — акцентом, пустой день — без столбика. */
function lpSumBars(bars, at) {
  const w = 56, h = 18, n = Math.max(1, bars.length);
  const max = Math.max(1, ...bars.map((v) => v ?? 0));
  const slot = w / n, bw = Math.max(1, Math.min(5, slot * 0.66));
  const rects = bars.map((v, i) => {
    if (v == null) return "";
    const bh = Math.max(1.5, (v / max) * h);
    return `<rect class="${i === at ? "today" : ""}" x="${(i * slot + (slot - bw) / 2).toFixed(2)}" y="${(h - bh).toFixed(2)}" width="${bw.toFixed(2)}" height="${bh.toFixed(2)}" rx="1"/>`;
  }).join("");
  return `<svg class="lp-sbars" viewBox="0 0 ${w} ${h}" aria-hidden="true">${rects}</svg>`;
}
function lpSummaryHtml(p) {
  const s = p.summary;
  const tab = LP_SUM_TITLE[s.tab] ? s.tab : "day";
  const v = s[tab];
  const tabs = `<div class="lp-tabs" role="tablist">${LP_SUM_TABS.map(([k, t]) => `<button type="button" role="tab" class="lp-tab${k === tab ? " on" : ""}" data-tab="${k}" aria-selected="${k === tab}">${t}</button>`).join("")}</div>`;
  const per = `<div class="lp-period">${esc(lpPeriod(v.from, v.to))}</div>`;
  const rows = v.rows.map((r) => `<div class="lp-srow"><i class="lp-sicon" aria-hidden="true">${esc(r.icon)}</i>`
    + `<div class="lp-swhat"><small>${esc(r.label)}</small><b>${esc(r.of != null ? `${r.v} из ${r.of}` : lpFmt(r.v, r.fmt))}</b></div>`
    + `${lpSumBars(r.bars, r.at)}</div>`).join("");
  return `${tabs}${per}${rows ? `<div class="lp-srows">${rows}</div>` : `<div class="lp-empty">${LP_SUM_NONE[tab]}</div>`}`;
}
/** Итог — открыть руками: свёрнут — развернуть виджет ради него (✕ свернёт обратно, как щелчок по ящику). */
function lpSummaryShow(p) {
  if (collapsed) {
    lpKeep = true;
    autoOpened = true; // свёрнутость в настройках не меняется (setCollapsed не сохранит)
    try { foldAnimated(false); } finally { autoOpened = false; lpKeep = false; }
    lpFoldBack = true;
  }
  return lpOpen({ panel: p }, { manual: true });
}
/** Свёрнут — итог не выезжает ящиком: в облачке кнопка «Итог дня ←». */
function lpSummaryButton(p) {
  const acts = $("#bubbleActions");
  if ($("#bubble").classList.contains("hidden")) return;
  const b = document.createElement("button");
  b.type = "button";
  b.className = "lp-show";
  b.textContent = `${LP_SUM_TITLE[p.summary?.tab] ?? "Итог"} ←`;
  b.onclick = (e) => { e.stopPropagation(); lpSummaryShow(p); };
  acts.prepend(b);
}
/** Кнопка у вечернего итога (notices.js, startButtons): строки итога с сервера — в панель. day — день письма: открыли его
 *  после полуночи — итог того дня, а не начавшегося. */
async function lpSummaryFetch(day) {
  const ok = typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day);
  try {
    lpSummaryShow(await maid.api("GET", ok ? `/api/summary?day=${day}` : "/api/summary"));
  } catch (e) {
    play("oops");
    say(errText(e), { kind: "error", retry: () => lpSummaryFetch(day), ms: 6000 });
  }
}

// --- привычка, открытая щелчком (вариант В ревью docs/review/ревью-привычка-в-левой-панели-2026-12-07.html, 07.12.2026) ---
// Щелчок по названию привычки или по серой строке «не её день» (habitside.js) открывает её здесь «руками»: две недели точками,
// «Рекорд», «За 30 дней», ряд «Сегодня» (Сделано · Пропустить / Снять отметку / «− 2 из 3 +»), строки «Напоминания» и
// «Дни и срок» — щелчок открывает окошко рядом (habitside.js). Строки расписания и «N подряд» нет (решение владельца 07.12.2026).
// Данные — поле habit панели с сервера (panel.ts habitPanel calm). Кнопки — data-hact, их ловит habitside.js.
const LP_ICON_BELL = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 11.5V7a4 4 0 0 1 8 0v4.5l1 1H3l1-1ZM6.6 14a1.6 1.6 0 0 0 2.8 0"/></svg>`;
const LP_ICON_CAL = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h11v9h-11zM2.5 7.5h11M5.5 2.5v3M10.5 2.5v3"/></svg>`;
const LP_ICON_CHEV = `<svg class="lp-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5"/></svg>`;
const LP_ICON_TICK = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg>`;
const LP_WEEK = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const LP_MON_SHORT = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
/** «12 дек» — день коротко. */
const lpShortDay = (day) => `${Number(day.slice(8))} ${LP_MON_SHORT[Number(day.slice(5, 7)) - 1]}`;
/** «через день», «каждые 3 дня», «каждые 5 дней» — как everyText на сервере и сайте. */
function lpEveryText(n) {
  if (n === 2) return "через день";
  const m10 = n % 10, m100 = n % 100;
  return `каждые ${n} ${m10 === 1 && m100 !== 11 ? "день" : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? "дня" : "дней"}`;
}
/** Строка «Дни и срок»: «Каждый день», «Будни», «Пн, Ср, Пт», «Через день» и « · до 28 дек». */
function lpSchedText(hb) {
  const d = hb.days;
  const days = hb.every > 1 ? lpEveryText(hb.every) : d === "1234567" ? "каждый день" : d === "12345" ? "будни" : d === "67" ? "выходные"
    : d.split("").map((c) => LP_WEEK[Number(c) - 1]).join(", ");
  return `${days.charAt(0).toUpperCase()}${days.slice(1)}${hb.end_date ? ` · до ${lpShortDay(hb.end_date)}` : ""}`;
}
/** Строка «Напоминания»: своё время, общее из настроек или «выключены». */
function lpRemindText(hb) {
  return hb.quiet ? "выключены" : hb.times.length ? hb.times.join(", ") : `${hb.ask} · общее`;
}
/** Ряд «Сегодня»: что можно сделать с сегодняшним днём. busy — запрос в пути: кнопки стоят, «Сделано» не показывается раньше ответа. */
function lpHabitToday(hb, busy) {
  const dis = busy ? " disabled" : "";
  if (!hb.due) {
    const wd = hb.next ? LP_WD[new Date(`${hb.next}T12:00:00Z`).getUTCDay()] : "";
    return `<div class="lp-today lp-tnote">Сегодня не по расписанию${hb.next ? ` · следующий раз ${wd}, ${lpShortDay(hb.next)}` : ""}</div>`;
  }
  const unmark = (text) => `<button type="button" class="lp-b" data-hact="unmark"${dis}>${text}</button>`;
  if (hb.status === "skipped") return `<div class="lp-today"><span class="lp-tstate">Пропущено</span>${unmark("Снять отметку")}</div>`;
  if (hb.need > 1) {
    const step = `<span class="lp-tstep"><button type="button" class="lp-b" data-hact="minus" aria-label="Снять одну отметку"${hb.count && !busy ? "" : " disabled"}>−</button>`
      + `<b>${hb.count} из ${hb.need}</b><button type="button" class="lp-b" data-hact="plus" aria-label="Отметить ещё раз"${hb.status === "done" || busy ? " disabled" : ""}>+</button></span>`;
    return `<div class="lp-today">${step}${hb.count ? "" : `<button type="button" class="lp-b" data-hact="skip"${dis}>Пропустить</button>`}</div>`;
  }
  if (hb.status === "done") return `<div class="lp-today"><span class="lp-tstate done">${LP_ICON_TICK}Сделано</span>${unmark("Снять отметку")}</div>`;
  return `<div class="lp-today"><button type="button" class="lp-b main" data-hact="done"${dis}>${LP_ICON_TICK}Сделано</button><button type="button" class="lp-b" data-hact="skip"${dis}>Пропустить</button></div>`;
}
/** Ряд «Вчера» (решение 80, пересмотр решения 78): пока вчера не отмечено (или стоит минус полуночи, auto) — кружок «сделано»
 *  и «Пропустить» (×N — кольцо «+1», «−1»); после своей отметки (p.yRes) — итог и «↩». Отметили вчера где-то ещё, а своей
 *  отметки нет, — ряда нет. Позавчера и раньше — только точки. Кольцо ×N — p.yRing (рисует habitside.js: habitRing позже). */
const LP_ICON_MINUS = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 8h8"/></svg>`;
function lpHabitYest(p, busy) {
  const y = p.habit.yesterday, res = p.yRes;
  if (!y || !(res || y.status === null || y.auto)) return "";
  const dis = busy ? " disabled" : "";
  const title = esc(p.title);
  const undo = `<button type="button" class="al-un" data-hact="yundo" title="Снять отметку за вчера" aria-label="Снять отметку за вчера: ${title}"${dis}>↩</button>`;
  let row;
  if (y.status && !y.auto) {
    const done = y.status === "done";
    row = `<span class="al-ki al-${y.need > 1 ? "n" : "h"} ${done ? "al-d" : "al-x"}" aria-hidden="true">${done ? LP_ICON_TICK : LP_ICON_MINUS}</span>`
      + `<span class="lp-tstate${done ? " done" : ""}">${done ? (y.need > 1 ? `${y.count} из ${y.need}` : "сделано") : "пропуск"}</span>${res?.undo ? undo : ""}`;
  } else if (y.need > 1) {
    row = `<button type="button" class="al-ki al-n" data-hact="yplus" title="+1" aria-label="Отметить вчера ещё раз: ${title}"${dis}>${p.yRing ?? ""}</button>`
      + `<span class="lp-tstate">${y.count} из ${y.need}</span>`
      + (y.count ? `<button type="button" class="lp-b" data-hact="yminus"${dis}>−1</button>` : `<button type="button" class="lp-b" data-hact="yskip"${dis}>Пропустить</button>`)
      + (res?.undo ? undo : "");
  } else {
    row = `<button type="button" class="al-ki al-h" data-hact="ydone" title="Сделано" aria-label="Сделано вчера: ${title}"${dis}></button>`
      + `<button type="button" class="lp-b" data-hact="yskip"${dis}>Пропустить</button>`;
  }
  return `<div class="lp-today lp-yest"><span class="lp-ylab">Вчера</span>${row}</div>`;
}
function lpHabitHtml(p) {
  const hb = p.habit;
  const row = (act, icon, label, value) => `<button type="button" class="lp-hrow" data-hact="${act}" title="${esc(`${label}: ${value}`)}">${icon}<span>${label}</span><em>${esc(value)}</em>${LP_ICON_CHEV}</button>`;
  return `<div class="lp-period">${esc(lpPeriod(p.period.from, p.period.to))}</div>`
    + `<div class="lp-graph" role="img" aria-label="${esc(lpChartLabel(p))}">${lpChartSvg(p.chart, { h: 44 })}</div>`
    + lpNumsHtml(p) + lpHabitYest(p, Boolean(p.busy)) + lpHabitToday(hb, Boolean(p.busy))
    + (p.err ? `<div class="al-err" role="alert">Не получилось</div>` : "") // запрос не прошёл (решение 80: без облачка Рины)
    + `<div class="lp-hrows">${row("rem", LP_ICON_BELL, "Напоминания", lpRemindText(hb))}${row("days", LP_ICON_CAL, "Дни и срок", lpSchedText(hb))}</div>`;
}
/** Открыта ли сейчас привычка «руками» (щелчком): её id, иначе null. */
const lpHabitOpenId = () => (lp && !lp.folded && lp.steps.length === 1 && lp.steps[0].habit ? lp.steps[0].habit.id : null);

function lpPageHtml(p, folded) {
  if (p.html) return p.html(folded); // своя страница шага (панель дел ⏰ — alarmside.js)
  if (p.habit && !folded) return lpHabitHtml(p);
  if (p.mode === "summary" && p.summary) return lpSummaryHtml(p);
  if (p.mode === "plans") {
    const day = p.plan?.day ?? data?.day;
    return `<div class="lp-period">${esc(day === data?.day ? "Сегодня" : humanDay(day))}</div>${lpPlanRows(p, folded)}`;
  }
  const main = lpMainOf(p);
  if (folded) {
    const chip = p.numbers.find((n) => n.delta);
    const tag = p.mode === "money" && p.change ? `<span class="lp-tag">${esc(p.change.label)} ${esc(p.change.value)}</span>` : chip ? lpChip(chip) : "";
    // Ночи сна — на шкале 24 часов: ящику графика шире, чтобы время по бокам и подписи шкалы не слипались.
    const night = p.chart?.type === "nights";
    const graph = p.chart && !p.few && !p.empty ? lpChartSvg({ ...p.chart, points: p.chart.type === "line" ? p.chart.points : p.chart.points.slice(-(p.chart.type === "dots" ? 14 : 7)) }, { w: night ? 160 : 150, h: p.chart.type === "dots" ? 26 : 46, mini: true }) : "";
    if (p.empty) return `<div class="lp-crow"><span class="lp-empty">${esc(p.empty)}</span></div>`;
    // Траты в ящике (решение владельца 01.12.2026): столбики без подписей были непонятны — крупно сумма за сегодня
    // («Траты сегодня» в шапке) с записанной тратой, справа словами — за 7 дней.
    const week = p.mode === "money" && !p.few ? p.numbers.find((n) => n.label === "За 7 дней") : null;
    const side = week ? `<div class="lp-cside"><small>за 7 дней</small><b>${esc(lpFmt(week.v, week.fmt))}</b></div>` : "";
    return `<div class="lp-crow"><div class="lp-cnum">${main ? `<b class="${main.streak ? "streak" : ""}" data-count="${main.v}" data-from="${main.from}" data-fmt="${main.fmt}">${main.streak ? LP_FLAME : ""}<span>${esc(lpFmt(main.from, main.fmt))}</span></b>` : ""}${tag}${p.few ? `<small>${esc(p.few)}</small>` : ""}</div>${side || (graph ? `<div class="lp-cgraph${night ? " wide" : ""}">${graph}</div>` : "")}</div>`;
  }
  let graph;
  if (p.empty) graph = `<div class="lp-empty">${esc(p.empty)}</div>`;
  else if (p.few || !p.chart) graph = main ? `<div class="lp-few"><b data-count="${main.v}" data-from="${main.from}" data-fmt="${main.fmt}"><span>${esc(lpFmt(main.from, main.fmt))}</span></b>${p.few ? `<span>${esc(p.few)}</span>` : ""}</div>` : "";
  else graph = lpChartSvg(p.chart, { h: p.chart.type === "dots" ? 44 : p.chart.type === "nights" ? 0 : 118 });
  const streak = p.streak ? `<div class="lp-streak">${LP_FLAME}<b data-count="${p.streak.to}" data-from="${p.streak.from}" data-fmt="int"><span>${p.streak.from}</span></b><span>подряд</span></div>` : "";
  const cats = p.cats?.length ? `<div class="lp-cats">${p.cats.map((c) => `<span>${esc(c.name)} <b>${esc(lpFmt(c.v, "rub"))}</b></span>`).join("")}</div>` : "";
  return `<div class="lp-period">${esc(lpPeriod(p.period.from, p.period.to))}</div>${streak}<div class="lp-graph" role="img" aria-label="${esc(lpChartLabel(p))}">${graph}</div>${cats}${p.few || p.empty ? "" : lpNumsHtml(p)}`;
}
function lpBox() { return $("#modePanel"); }
/** Нарисовать текущий шаг. dir: 1 — вперёд, -1 — назад, 0 — первый показ (без смены окна). */
function lpDraw(dir = 0) {
  const box = lpBox();
  const p = lp.steps[lp.i];
  const folded = lp.folded;
  box.classList.toggle("folded-box", folded);
  box.classList.toggle("manual", lp.manual);
  box.classList.toggle("alarm", Boolean(p.alarm));
  box.title = folded && !p.alarm ? "Щелчок — развернуть панель" : "";
  box.setAttribute("aria-label", lp.steps.length > 1 ? `Шаг ${lp.i + 1} из ${lp.steps.length}: ${p.title}` : p.title);
  const old = box.querySelector(".lp-page");
  const scroll = !dir && old ? old.scrollTop : 0; // перерисовка на месте (отметка, сверка) не сбрасывает прокрутку
  const page = document.createElement("div");
  page.className = `lp-page${dir ? (dir > 0 ? " in-next" : " in-prev") : ""}${p.alarm || (p.habit && !folded) ? " hab" : ""}`;
  page.innerHTML = lpPageHtml(p, folded);
  const head = box.querySelector(".lp-head");
  const oldTitle = head?.querySelector(".lp-title")?.textContent;
  if (!box.querySelector(".lp-pages")) box.innerHTML = `<div class="lp-pages"></div><div class="lp-timer"><i></i></div>`;
  const fresh = document.createElement("div");
  fresh.innerHTML = lpHeadHtml(p, folded);
  const nh = fresh.firstElementChild;
  if (head) head.replaceWith(nh); else box.prepend(nh);
  if (dir && oldTitle !== nh.querySelector(".lp-title").textContent) nh.querySelector(".lp-title").classList.add("swap");
  if (lp.plansDay && !folded) nh.querySelector(".lp-plans")?.classList.remove("hidden");
  const pages = box.querySelector(".lp-pages");
  if (old && dir && !lpStill()) {
    old.classList.add(dir > 0 ? "out-next" : "out-prev");
    setTimeout(() => old.remove(), 260);
  } else old?.remove();
  pages.append(page);
  if (scroll) page.scrollTop = scroll;
  lpStyle(box);
  lpQueueH(box);
  lpSize();
  // Числа бегут после выезда (0,45 с); без движения — сразу итог (lpCount).
  const delay = lpStill() ? 0 : dir ? 520 : 450;
  for (const el of page.querySelectorAll("[data-count][data-from]")) { // подпись столбика (без data-from) — ниже, своя
    const span = el.querySelector("span") ?? el;
    setTimeout(() => lpCount(span, Number(el.dataset.from), Number(el.dataset.count), el.dataset.fmt), delay);
  }
  // У графика бегущая подпись сегодняшнего столбика — та же, что число: от прежней высоты.
  const tv = page.querySelector(".lp-val.today[data-count]");
  if (tv && p.chart?.todayFrom != null) setTimeout(() => lpCount(tv, p.chart.todayFrom, Number(tv.dataset.count), p.chart.fmt), delay);
  lpChips();
  lpBar();
}
/** Очередь в ящике — одной высоты, по самому высокому шагу (ревью: ящик не прыгает между шагами). Меряется один раз, вне экрана. */
function lpQueueH(box) {
  if (!lp.folded || lp.steps.length < 2) return void (box.style.minHeight = "");
  if (lp.queueH) return;
  const probe = document.createElement("div");
  probe.className = "lp folded-box lp-probe";
  probe.setAttribute("aria-hidden", "true");
  box.parentElement.append(probe);
  const at = lp.i;
  let hi = 0;
  for (let k = 0; k < lp.steps.length; k++) {
    lp.i = k;
    probe.innerHTML = `${lpHeadHtml(lp.steps[k], true)}<div class="lp-pages"><div class="lp-page">${lpPageHtml(lp.steps[k], true)}</div></div>`;
    lpStyle(probe);
    hi = Math.max(hi, probe.offsetHeight);
  }
  lp.i = at;
  probe.remove();
  lp.queueH = hi;
  box.style.minHeight = `${hi}px`;
}
/** Высота — по содержимому (шапка, график, числа ≈ 300 px), верхом вровень с карточкой (решение владельца 01.12.2026); не ниже окна. */
function lpSize() {
  const box = lpBox();
  box.classList.toggle("at-top", !lp.folded);
  if (lp.folded) return void (box.style.top = "");
  // Оба блока стоят в #stage. offsetTop не меняется от transform анимации разворота.
  const top = Math.max(8, $("#w").offsetTop);
  box.style.top = `${top}px`;
  box.style.maxHeight = `${box.parentElement.clientHeight - top - 8}px`;
}
/** Полоска внизу: сколько осталось до возврата (12 с) — только на последнем шаге, открытом само. Без движения — рывками раз в секунду. */
function lpBar() {
  const box = lpBox();
  const bar = box.querySelector(".lp-timer i");
  if (!bar || !lp) return;
  const show = !lp.manual && !lp.folded && lp.phase === "final";
  box.querySelector(".lp-timer").classList.toggle("hidden", !show);
  const left = lpStill() ? Math.ceil(lp.left / 1000) * 1000 : lp.left;
  bar.style.transform = `scaleX(${show ? Math.max(0, Math.min(1, left / lp.total)) : 0})`;
  // Точка текущего шага вытягивается и заполняется, пока идёт шаг.
  const on = box.querySelector(".lp-sdot.on i");
  if (on) on.style.transform = `scaleX(${lp.phase === "step" && !lp.manual ? 1 - Math.max(0, lp.left / lp.total) : 1})`;
}
/** Чипы очереди в облачке Рины: карточки записанного (#bubbleCards) — текущий в рамке, прошедшие с ✓; щелчок — этот шаг «руками». */
function lpChips() {
  if (!lp || lp.steps.length < 2) return;
  const cards = [...document.querySelectorAll("#bubbleCards .card")];
  lp.steps.forEach((p, k) => {
    const c = p.change;
    if (!c) return;
    const card = (c.id && cards.find((x) => x.dataset.ref === c.id)) || cards.find((x) => x.querySelector(".card-title")?.textContent === c.label);
    if (!card) return;
    card.classList.add("lp-chip-step");
    card.classList.toggle("lp-now", k === lp.i);
    card.classList.toggle("lp-past", k < lp.i || (k === lp.i && lp.phase === "final"));
    card.classList.toggle("lp-next", k > lp.i);
    card.title = `Шаг ${k + 1}: ${p.title}`;
    card.onclick = (e) => { e.stopPropagation(); lpPick(k); };
  });
}

// --- открыть, листать, закрыть ---
/** Открыть панель по ответу (r.panel / r.panels). manual — открыли руками: таймера нет, ждёт ✕. */
function lpOpen(r, { manual = false } = {}) {
  const steps = lpStepsOf(r);
  if (!steps.length || cfg.clock === "off" || napping) return false;
  // Привычка, открытая щелчком, — ваша: запись словами или ответ её не вытесняет (вопрос 7 ревью 07.12.2026, «открытое руками
  // остаётся»); она сама перечитается по новым данным (habitside.js).
  if (!manual && miniPlanId !== null) return false;
  if (!manual && lpHabitOpenId() != null) return false;
  if (!manual && lp?.steps[0]?.alarm) return false; // панель дел ⏰ — тоже ваша (решение 80)
  if (!manual && ubOn()) return false; // идёт уборка списка (решение 87): график ответа не встаёт рядом с колодой
  // Итог — только руками, без ящика: свёрнут — кнопка в облачке; развёрнут — открыт «руками» (сам не закрывается).
  if (steps.length === 1 && steps[0].mode === "summary") {
    if (collapsed) return lpSummaryButton(steps[0]), false;
    manual = true;
  }
  // Шаг со своим закрытием (панель дел ⏰) вытесняет другая панель (привычка щелчком) — закрыть его молча.
  if (lp && lp.steps[0]?.onClose) lp.steps[0].onClose({ quiet: true });
  lpStop();
  lp = { steps, i: 0, manual, folded: collapsed, phase: "step", left: 0, total: 1, held: false, plansDay: null, last: performance.now() };
  hideClock(); // одна панель за раз: «Планы» уступают место (после закрытия вернутся, если менялись)
  const box = lpBox();
  box.innerHTML = "";
  lpPhase();
  lpDraw(0);
  box.classList.remove("hidden");
  syncDrawer();
  lpTicker = setInterval(lpLoop, lpStill() ? 1000 : 100);
  return true;
}
function lpPhase() {
  const last = lp.i >= lp.steps.length - 1;
  const still = lpStill();
  lp.phase = last ? "final" : "step";
  lp.total = lp.left = last ? lpFinalMs(lp.steps[lp.i], lp.folded, still) : lpStepMs(lp.folded, still);
}
function lpGo(k, dir) {
  if (!lp || k < 0 || k >= lp.steps.length || k === lp.i) return;
  lp.i = k;
  lpPhase();
  lpDraw(dir ?? 1);
}
/** Щелчок по чипу или точке шага: этот шаг «руками» — очередь больше не листает, таймера нет. Свёрнут — разворот в этом шаге. */
function lpPick(k) {
  if (!lp) return;
  if (lp.folded) return lpExpand(k);
  lp.manual = true;
  if (k !== lp.i) lpGo(k, k > lp.i ? 1 : -1);
  else lpDraw(0);
  lpBar();
}
function lpLoop() {
  if (!lp) return;
  const now = performance.now();
  const dt = now - lp.last;
  lp.last = now;
  if (lp.manual) return lpBar();
  // Курсор над панелью или облачком (в свёрнутом — ещё над карточкой) — шаг и таймер стоят.
  const held = lpHover || $("#bubble").matches(":hover") || (lp.folded && $("#mini").matches(":hover"));
  if (held) { lp.held = true; return; }
  if (lp.held) {
    lp.held = false;
    // Ушёл курсор: ящик — ровно 2 с, панель — не меньше 4 с (шаг очереди — доигрывает свой остаток).
    if (lp.phase === "final") lp.left = lp.folded ? LP_FOLD_LEAVE : Math.max(lp.left, LP_AFTER_HOVER);
  }
  lp.left -= dt;
  if (lp.left > 0) return lpBar();
  if (lp.phase === "step") return lpGo(lp.i + 1, 1);
  lpClose({ auto: true });
}
function lpStop() {
  clearInterval(lpTicker);
  lpTicker = 0;
}
/** Закрыть. auto — по таймеру (раскрыт: назад к «Планам», если они менялись); user — ✕ / Esc (развёрнут ради режима — свернуть обратно). */
function lpClose({ auto = false, user = false, quiet = false } = {}) {
  if (!lp) return;
  const was = lp;
  lp = null;
  lpStop();
  lpHover = false;
  if (planMenu?.classList.contains("hs-pop")) closePlanMenu(); // окошко «Напоминания» / «Дни и срок» уходит с панелью
  const box = lpBox();
  box.classList.add("hidden");
  for (const c of document.querySelectorAll("#bubbleCards .lp-chip-step")) c.classList.remove("lp-now", "lp-next");
  syncDrawer();
  setTimeout(() => { if (!lp) box.innerHTML = ""; }, 480);
  was.steps[0]?.onClose?.({ auto, user, quiet }); // панель дел ⏰: итог сессии (alarmside.js alClosed)
  if (quiet) return;
  if (user && lpFoldBack && !collapsed) {
    lpFoldBack = false;
    return foldAnimated(true);
  }
  // «Планы» ждали, пока открыт режим (или план был шагом очереди) — теперь выезжают сами. В ящике очередь просто уезжает.
  const plansStep = was.steps.find((p) => p.mode === "plans");
  const day = was.plansDay ?? (auto && !was.folded && plansStep ? plansStep.plan?.day : null);
  if (day && !(was.folded && plansStep && !was.plansDay)) showClock(day, { open: true });
}
/** Свёрнут: щелчок по ящику / чипу — разворот сразу в этом режиме, «руками» (таймера нет); ✕ потом свернёт обратно. */
function lpExpand(k = lp?.i ?? 0) {
  if (!lp || !collapsed) return;
  const keep = lp;
  lpKeep = true;
  autoOpened = true; // свёрнутость в настройках не меняется: развернулись ради режима (setCollapsed не сохранит)
  try { foldAnimated(false); } finally { autoOpened = false; lpKeep = false; }
  lpFoldBack = true;
  lp = keep;
  lp.folded = false;
  lp.manual = true;
  lp.i = Math.max(0, Math.min(k, lp.steps.length - 1));
  lpPhase();
  lpDraw(0);
  syncDrawer();
}
/** Из setCollapsed: свернули или развернули сами — панель уходит (кроме разворота щелчком по ящику). */
function lpOnFold() {
  if (!lp || lpKeep) return;
  lpClose({ quiet: true });
}
/** Из showClock: пока открыт режим, «Планы» не выезжают — в шапке «Планы изменились», щелчок — к ним. hand — открыли щелчком. */
function lpBlocksPlans(day, hand = false) {
  if (!lp) return false;
  // Щёлкнули по задаче, плану, строке «Дальше» — «Планы дня», а открытая руками панель уходит: побеждает последний щелчок
  // (ревью 07.12.2026, «Кто кого вытесняет слева»).
  if (hand && lp.manual && !lp.folded) {
    lpClose({ quiet: true });
    return false;
  }
  lp.plansDay = day;
  lpBox().querySelector(".lp-plans")?.classList.remove("hidden");
  return true;
}

const lpBoxEl = $("#modePanel");
lpBoxEl.addEventListener("mouseenter", () => { lpHover = true; });
lpBoxEl.addEventListener("mouseleave", () => { lpHover = false; });
lpBoxEl.addEventListener("pointerdown", (e) => { if (lp?.folded) e.stopPropagation(); });
lpBoxEl.addEventListener("click", (e) => {
  if (!lp) return;
  e.stopPropagation();
  if (lp.folded && !lp.steps[lp.i].alarm) return lpExpand(lp.i);
  if (e.target.closest(".lp-x")) return lpClose({ user: true });
  const full = e.target.closest(".lp-full");
  if (full) {
    const href = lp.steps[lp.i].full?.href;
    lpClose({ quiet: true });
    lpFoldBack = false;
    return void (href && maid.openSection(href));
  }
  if (e.target.closest(".lp-plans")) {
    const day = lp.plansDay ?? data?.day;
    lpClose({ quiet: true });
    return showClock(day, { open: true });
  }
  const dot = e.target.closest("[data-step]");
  if (dot) return lpPick(Number(dot.dataset.step));
  const tab = e.target.closest("[data-tab]");
  const p = lp.steps[lp.i];
  if (tab && p.summary && p.summary.tab !== tab.dataset.tab) {
    p.summary.tab = tab.dataset.tab;
    lpDraw(0);
  }
  // Щелчок внутри — «руками»: таймера нет, очередь стоит, закрыть — ✕.
  lp.manual = true;
  lpBox().classList.add("manual");
  lpBar();
});
document.addEventListener("keydown", (e) => {
  if (!lp || (lp.folded && !lp.steps[lp.i].alarm)) return;
  if (e.target.closest?.("input, textarea, [contenteditable]")) return;
  if (e.key === "Escape") { e.preventDefault(); return lpClose({ user: true }); }
  if (lp.steps.length > 1 && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
    e.preventDefault();
    lpPick(lp.i + (e.key === "ArrowRight" ? 1 : -1));
  }
});
// Взялись за саму панель виджета — она ваша: «✕ свернёт обратно» больше не действует, разворот запоминается.
$("#w").addEventListener("pointerdown", () => { if (lpFoldBack) { lpFoldBack = false; saveFold(); } });
new ResizeObserver(() => { if (lp?.folded) syncDrawer(); }).observe(lpBoxEl);
// Карточка выросла или сжалась (настройки, лента, другой размер) — панель держится её верха.
new ResizeObserver(() => { if (lp && !lp.folded) lpSize(); }).observe($("#w"));
addEventListener("resize", () => { if (lp && !lp.folded) lpSize(); });
// Запись пришла, пока виджет сворачивался (.fold-anim — панели нет, мерка 0): свёртка кончилась — перемерить очередь и поднять карточку.
let lpFoldAnim = false;
new MutationObserver(() => {
  const now = $("#stage").classList.contains("fold-anim");
  if (lpFoldAnim && !now && lp?.folded) {
    lp.queueH = 0;
    lpQueueH(lpBox());
    syncDrawer();
  }
  lpFoldAnim = now;
}).observe($("#stage"), { attributes: true, attributeFilter: ["class"] });
