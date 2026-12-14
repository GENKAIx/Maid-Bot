// Группы привычек в виджете (шаг 60 сервера; ревью docs/review/ревью-группы-привычек-2026-12-06.html, модель «В · Набор»).
// Здесь — данные и правила, без разметки списка и без облачка: что за группа у привычки, счёт группы за день, отвечено ли её
// письмо, раскрыта ли строка группы и в каком порядке стоят строки блока «Привычки». Строки рисует panel.js (render),
// облачко письма, щелчок и меню строки группы — groupask.js. Данные — GET /api/today: habit_groups (GroupView сервера:
// id, title, color 0–5, show row|open, remind together|each|off, win_from, win_to, need, paused, paused_until, due, total,
// done, marked, need_today, closed, over, streak, next, at, members, left) и group_id, in_letter у строки привычки.
// Счёт группы считает сервер (одно правило): виджет его только показывает; за вчера (вопрос, оставшийся после полуночи)
// сверяется по habits_yesterday тем же правилом. Старый сервер без habit_groups — групп нет, всё как раньше.
// Только объявления, при загрузке ничего не делает. Грузится до inbox.js: его правило «письмо отвечено» зовёт hgLetterSettled.

const HG_BTN = /^hgroup:(\d+):(\d{4}-\d{2}-\d{2}):/;
/** Группы дня; поля нет (старый сервер) — пусто. */
const hgList = (d = data) => (Array.isArray(d?.habit_groups) ? d.habit_groups : []);
const hgOf = (id, d = data) => hgList(d).find((g) => g.id === id) ?? null;
/** Группа привычки по её номеру: строка дня несёт group_id; строка «не сегодня» (habits_later) — нет, ищем по составу. */
function hgOfHabit(id, d = data) {
  const row = (d?.habits ?? []).find((h) => h.id === id);
  if (row) return row.group_id == null ? null : hgOf(row.group_id, d);
  return hgList(d).find((g) => (g.members ?? []).includes(id)) ?? null;
}
/** Привычки группы в списке дня — в порядке группы (members); не названные в составе (он устарел) — следом, как пришли. */
function hgRows(g, d = data) {
  const mine = (d?.habits ?? []).filter((h) => h.group_id === g.id);
  const pos = new Map((g.members ?? []).map((id, i) => [id, i]));
  return mine.map((h, i) => ({ h, at: pos.get(h.id) ?? 1000 + i })).sort((a, b) => a.at - b.at).map((x) => x.h);
}
/** Группа сегодня в расписании: не на паузе и хотя бы у одной её привычки день. */
const hgDue = (g) => Boolean(g?.due) && !g.paused;
/** Класс цвета группы (style.css: .gc1 … .gc5 ставят --gc из токенов --hgrp-N; 0 и неизвестное — без цвета). */
const hgColorClass = (g) => (Number.isInteger(g?.color) && g.color >= 1 && g.color <= 5 ? ` gc${g.color}` : "");

/** «Вчера» для дня «ГГГГ-ММ-ДД». */
function hgPrevDay(day) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}
/** Счёт группы за день: { due, total, done, need, closed, over, left } или null — дня не знаем (старше вчера, нет данных).
 *  Сегодня — как посчитал сервер. Вчера — по habits_yesterday тем же правилом (сделано — только «сделано»; минус, поставленный
 *  в полночь сам, отметкой не считается: вопрос за вчера ещё можно закрыть). */
function hgDayState(g, day, d = data) {
  if (!g || !d?.day) return null;
  if (day === d.day) {
    const left = Array.isArray(g.left) ? g.left : hgRows(g, d).filter((h) => !h.status).map((h) => h.id);
    return { due: hgDue(g), total: g.total ?? 0, done: g.done ?? 0, need: g.need_today ?? g.total ?? 0, closed: Boolean(g.closed), over: Boolean(g.over), left };
  }
  if (day !== hgPrevDay(d.day) || !Array.isArray(d.habits_yesterday)) return null;
  const rows = d.habits_yesterday.filter((y) => (g.members ?? []).includes(y.id));
  const marked = (y) => Boolean(y.status) && !y.auto;
  const total = rows.length;
  const done = rows.filter((y) => y.status === "done" && !y.auto).length;
  const need = g.need > 0 ? Math.min(g.need, total) : total;
  const closed = total > 0 && done >= need;
  const left = rows.filter((y) => !marked(y)).map((y) => y.id);
  return { due: total > 0, total, done, need, closed, over: closed || !left.length, left };
}

/** Письмо группы (кнопки hgroup:GID:день:…): { gid, day, ids — привычки, о которых оно спрашивает, later — есть «⏰ Позже» };
 *  не письмо группы — null. */
function hgLetterOf(n) {
  const bs = n?.buttons ?? [];
  const m = bs.map((b) => HG_BTN.exec(b.data ?? "")).find(Boolean);
  if (!m) return null;
  const ids = bs.map((b) => /^habit:(\d+):\d{4}-\d{2}-\d{2}:done$/.exec(b.data ?? "")).filter(Boolean).map((x) => Number(x[1]));
  return { gid: Number(m[1]), day: m[2], ids, later: bs.some((b) => /^hgroup:\d+:\d{4}-\d{2}-\d{2}:later$/.test(b.data ?? "")) };
}
/** Кого письмо группы ещё спрашивает сегодня: неотмеченные привычки группы, которых спрашивает письмо (in_letter; привычка со
 *  «своим временем» спрашивается отдельно). Сервер без in_letter — все неотмеченные. */
function hgAskRows(g, d = data) {
  const left = hgDayState(g, d.day, d)?.left ?? [];
  return hgRows(g, d).filter((h) => left.includes(h.id) && h.in_letter !== false);
}
/** На письмо группы уже нечего отвечать — правило группы, а не «отметили первую привычку» (как copySettled сервера): группы
 *  больше нет, она на паузе, сегодня не её день, напоминания уже не одним письмом, группа засчитана или отмечено всё; либо
 *  отмечены все привычки, о которых письмо спрашивало. Данных о группах или об этом дне нет — false: письмо остаётся
 *  (старше вчерашнего ящик гасит сам). l — hgLetterOf(письмо). */
function hgLetterSettled(l, d = data) {
  if (!l || !d?.day || !Array.isArray(d.habit_groups)) return false;
  const g = hgOf(l.gid, d);
  if (!g) return true;
  const st = hgDayState(g, l.day, d);
  if (!st) return false;
  if (!st.due || st.over) return true;
  if (l.day === d.day) return g.remind !== "together" || !hgAskRows(g, d).length;
  return l.ids.length > 0 && l.ids.every((id) => !st.left.includes(id));
}

/** Сейчас окно времени группы (win_from ≤ сейчас < win_to по часам ПК, как час привычки и планы; окна нет — нет). */
function hgInWindow(g, now = new Date()) {
  const min = (t) => { const m = /^(\d{1,2}):(\d{2})$/.exec(t ?? ""); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  const a = min(g?.win_from), b = min(g?.win_to);
  if (a === null || b === null) return false;
  const t = now.getHours() * 60 + now.getMinutes();
  return a <= t && t < b;
}
// Порог зачёта и пропуски не означают, что выполнены все привычки дня.
const hgComplete = (g) => hgDue(g) && g.total > 0 && g.done === g.total;
const hgJustCompleted = (g, before) => hgComplete(g) && before?.total === g.total && before.done < g.done;
/** По умолчанию раскрыта до выполнения всех привычек дня или сама открылась в своём окне. */
const hgAutoOpen = (g, now = new Date()) => g.show === "open" ? !hgComplete(g) : !g.over && hgInWindow(g, now);
/** Явный выбор сильнее начального вида группы. */
function hgIsOpen(g, fold, now = new Date()) {
  const f = fold?.[`g${g.id}`];
  return typeof f === "boolean" ? !f : hgAutoOpen(g, now);
}
/** Щелчок по строке группы: свернуть или раскрыть. Новый вид совпал с тем, что было бы само, — выбор забывается (группа снова
 *  раскрывается сама в своё окно); иначе запоминается. Во время анимации берём вид с экрана. */
function hgToggle(g, fold, now = new Date(), wasOpen = hgIsOpen(g, fold, now)) {
  const open = !wasOpen;
  if (open === hgAutoOpen(g, now)) delete fold[`g${g.id}`];
  else fold[`g${g.id}`] = !open;
  return true;
}
/** Ключи сворачивания групп, которых больше нет (удалили), — убрать; true — что-то убрано. */
function hgFoldTidy(fold, d = data) {
  if (!Array.isArray(d?.habit_groups)) return false;
  const live = new Set(d.habit_groups.map((g) => `g${g.id}`));
  let cut = false;
  for (const k of Object.keys(fold)) if (/^g\d+$/.test(k) && !live.has(k)) { delete fold[k]; cut = true; }
  return cut;
}

/** Строки блока «Привычки» по порядку (решения 58 и «группа стоит одной строкой по своему часу»): [{ k, h, g, open }].
 *  k: "h" — привычка без группы, "g" — строка группы, "m" — привычка группы под её строкой.
 *  Сверху — неотмеченные привычки без группы и группы, что ещё не отвечены (не over), одним списком по часу (у группы — at
 *  с сервера); без часа — ниже, среди равных — как пришли (привычки раньше групп). Ниже — отвеченные группы и отмеченные
 *  привычки (только что отмеченная — первой, doneAt). Под раскрытой группой — её привычки в порядке группы (сервера).
 *  "l" — будущая привычка с датой, "gl" — группа без занятий сегодня. "more" раскрывает другие дни в смешанной группе.
 *  В habits_later нет group_id, поэтому
 *  принадлежность берём из members. При hideDone остаются и неотмеченные после порога, и будущие занятия. */
function hgLayout(daily, groups, { later = [], hideDone = false, fold = {}, otherDays = new Set(), finishing = new Map(), now = new Date(), timeOf = (_h) => null, doneAt = (_id) => 0 } = {}) {
  const all = new Map(groups.map((g) => [g.id, { g, rows: [], future: [] }]));
  const owner = new Map();
  for (const slot of all.values()) for (const id of slot.g.members ?? []) owner.set(id, slot);
  const free = [];
  for (const h of daily) {
    const slot = h.group_id == null ? null : all.get(h.group_id);
    if (slot && hgDue(slot.g)) slot.rows.push(h); else free.push(h);
  }
  const freeLater = [];
  const seen = new Set(daily.map((h) => h.id));
  for (const h of later) {
    if (seen.has(h.id)) continue;
    seen.add(h.id);
    const slot = owner.get(h.id);
    if (slot) slot.future.push(h); else freeLater.push(h);
  }
  for (const s of all.values()) {
    const pos = new Map((s.g.members ?? []).map((id, i) => [id, i]));
    s.rows.sort((a, b) => (pos.get(a.id) ?? Infinity) - (pos.get(b.id) ?? Infinity));
    s.future.sort((a, b) => a.next.localeCompare(b.next) || a.id - b.id);
  }
  const slots = [...all.values()].filter((s) => s.rows.length);
  // Пока видна галочка, сохраняем прежнее место группы и только те строки, которые уже были на экране.
  const answered = (s) => finishing.get(s.g.id)?.over ?? s.g.over;
  const byTime = (a, b) => (a.t ? 0 : 1) - (b.t ? 0 : 1) || (a.t && b.t ? a.t.localeCompare(b.t) : 0);
  const top = [
    ...free.filter((h) => !h.status).map((h) => ({ h, s: null, t: timeOf(h) })),
    ...slots.filter((s) => !answered(s)).map((s) => ({ h: null, s, t: (finishing.get(s.g.id) ?? s.g).at || null })),
  ].sort(byTime);
  const overSlots = slots.filter((s) => answered(s) && (finishing.has(s.g.id) || !hideDone || s.future.length || s.rows.some((h) => !h.status)));
  const doneFree = hideDone ? [] : free.filter((h) => h.status).sort((a, b) => doneAt(b.id) - doneAt(a.id));
  /** @type {{ k: string, h?: any, g?: any, open?: boolean, expandable?: boolean, nextUp?: boolean, count?: number }[]} */
  const out = [];
  const group = (s) => {
    const pending = finishing.get(s.g.id);
    const open = !!pending || hgIsOpen(s.g, fold, now);
    out.push({ k: "g", g: s.g, open });
    if (!open) return;
    const first = s.rows.find((h) => !h.status);
    for (const h of s.rows) if (!hideDone || !h.status || pending?.visible.has(h.id)) out.push({ k: "m", h, g: s.g, nextUp: h === first });
    if (s.future.length) {
      const expanded = otherDays.has(s.g.id);
      out.push({ k: "more", g: s.g, count: s.future.length, open: expanded });
      if (expanded) for (const h of s.future) out.push({ k: "l", h, g: s.g });
    }
  };
  for (const x of top) if (x.s) group(x.s); else out.push({ k: "h", h: x.h });
  overSlots.forEach(group);
  for (const h of doneFree) out.push({ k: "h", h });
  for (const h of freeLater) out.push({ k: "l", h });
  for (const { g, future } of all.values()) {
    if (hgDue(g) || !g.members?.length) continue;
    const expandable = !g.paused && future.length > 0;
    const open = expandable && hgIsOpen(g, fold, now);
    out.push({ k: "gl", g, open, expandable });
    if (open) for (const h of future) out.push({ k: "l", h, g });
  }
  return out;
}
/** Подпись группы или привычки: «пауза до 20 дек» / «пауза» / «Завтра» / «Ср, 12 дек»; дня нет — "".
 *  wd — короткие дни недели с воскресенья, mon — короткие месяцы (их объявляют clock.js и leftpanel.js). */
function hgLaterWhen(g, day, wd, mon) {
  const short = (iso) => `${Number(iso.slice(8))} ${mon[Number(iso.slice(5, 7)) - 1]}`;
  if (g.paused) return g.paused_until ? `пауза до ${short(g.paused_until)}` : "пауза";
  if (!g.next) return "";
  const n = Math.round((Date.parse(`${g.next}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`)) / 864e5);
  if (n === 1) return "Завтра";
  const weekday = wd[new Date(`${g.next}T12:00:00Z`).getUTCDay()];
  return `${weekday[0].toUpperCase()}${weekday.slice(1)}, ${short(g.next)}`;
}

/** Текст облачка письма группы за сегодня по данным (макет ревью): ещё ничего не отмечено — «🔁 Утро — 4 привычки.» и при
 *  пороге « Достаточно 3 из 4.»; дальше — «Утро: 2 из 4.» и при пороге « Осталось отметить: 1.». */
function hgLetterText(g) {
  const few = g.need_today < g.total;
  if (!g.marked && !g.done) {
    return `🔁 ${g.title} — ${g.total} ${plural(g.total, "привычка", "привычки", "привычек")}.${few ? ` Достаточно ${g.need_today} из ${g.total}.` : ""}`;
  }
  return `${g.title}: ${g.done} из ${g.total}.${few && !g.closed ? ` Осталось отметить: ${Math.max(0, g.need_today - g.done)}.` : ""}`;
}
/** Строки облачка письма группы: [{ id, title, status, count, need }] — привычки группы за день письма в порядке группы
 *  (сегодня — из списка дня, вчера — из habits_yesterday; минус полуночи отметкой не считается). День неизвестен — []. */
function hgBubbleRows(g, day, d = data) {
  if (!g || !d?.day) return [];
  if (day === d.day) return hgRows(g, d).map((h) => ({ id: h.id, title: h.title, status: h.status ?? null, count: h.count ?? 0, need: h.need ?? 1 }));
  if (day !== hgPrevDay(d.day) || !Array.isArray(d.habits_yesterday)) return [];
  const pos = new Map((g.members ?? []).map((id, i) => [id, i]));
  return d.habits_yesterday.filter((y) => pos.has(y.id)).sort((a, b) => pos.get(a.id) - pos.get(b.id))
    .map((y) => ({ id: y.id, title: y.title, status: y.auto ? null : y.status ?? null, count: y.count ?? 0, need: y.need ?? 1 }));
}

// --- отказ сервера по правилу (409): повтор не поможет ---
// Окно зовёт сервер через ipcRenderer.invoke, и от ошибки main.js до него доходит только текст («Error invoking remote method
// 'api': Error: Группа „Утро“ на паузе.») — поля status нет. Поэтому отказ узнаётся и по словам, как у alStale и hsStale.
// Тексты — ровно те, что сервер отдаёт с кодом 409 на POST /api/habit-groups/:id/mark (pipeline.ts markGroup) и на GET / POST
// …/snooze (api/habitgroups.ts, pipeline.ts groupSnooze, scheduler.ts snoozeDayRefusal, groupletter.ts groupShutText).
// «Отметки не записались: …» — сбой записи (500), не отказ: там нужен «Повторить». Название группы — любое, поэтому каждая
// строка сверяется целиком, от начала до конца. Сервер поменял слова — поменять и здесь (тест сверяет с его исходниками).
const HG_TIME_REFUSALS = ["Это время уже прошло — выберите позже\\.", "До 00:00 уже не успеть — выберите время раньше\\."];
const HG_REFUSALS = [
  "Этой группы больше нет\\.",
  "Этот день ещё не наступил\\.",
  "Группа „[^]*“ на паузе\\.",
  "В группе „[^]*“ на этот день отмечать нечего\\.",
  "Этот день уже закончился — отложить нельзя\\.",
  "Отложить можно только на сегодня\\.",
  "В группе „[^]*“ всё уже отмечено\\.",
  "О группе „[^]*“ сегодня не спрашиваю\\.",
  "[^]*: \\d+ из \\d+\\. (?:Об остальных спрашиваю отдельно|В этом письме отмечены все)\\.",
  ...HG_TIME_REFUSALS,
];
const HG_REFUSAL_RE = new RegExp(`^(?!Отметки не записались: )(?:${HG_REFUSALS.join("|")})$`);
const HG_TIME_REFUSAL_RE = new RegExp(`^(?:${HG_TIME_REFUSALS.join("|")})$`);
/** Отказ сервера по правилу группы (группы нет, пауза, не её день, всё отмечено, время не подошло…): e — ошибка или её текст.
 *  Повтор того же запроса не поможет; данные стоит перечитать. */
function hgStale(e) {
  return e?.status === 409 || HG_REFUSAL_RE.test(errText(e));
}
/** Отказ «Позже» из-за времени (прошло, за 00:00): человек может выбрать другое — остаёмся в поле времени. */
function hgSnoozeTimeBad(e) {
  return HG_TIME_REFUSAL_RE.test(errText(e));
}
