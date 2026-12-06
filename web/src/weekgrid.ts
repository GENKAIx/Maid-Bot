// «Планы → Неделя» шкалой времени (решение 76, 06.12.2026; макет `parts/d-plans.html`, вариант А): чистая логика без React —
// раскладка планов по дорожкам, наложения, часы ↔ пиксели, шаг 30 минут, перетаскивание, заголовок недели, клетки месяца,
// куда прокрутить шкалу. Экран — screens/WeekGrid.tsx, проверка — web/test/weekgrid.test.ts.
// Время и длительность не выдумываются (ДИЗАЙН, принцип 3): у плана без конца на шкале короткий блок (NO_END минут), подпись —
// только начало, а наложение считается по началу; конец появляется, только если человек сам потянул нижний край.
// План «с 22 до 2» (конец не позже начала — до утра следующего дня, так можно в чате: prompts.ts, correct.ts) — блок до 24:00
// с подписью «22:00–2:00»; его конец шкала не правит и не теряет: такой план переносится только в другой день, без времени в запросе.

import { MONTHS_GEN, addDays, hhmm, parts, plural } from "./format";
import { type Note, failNote, shortText } from "./notice";

/** Шаг шкалы, минуты: щелчок по пустому месту и перетаскивание прилипают к нему. */
export const STEP = 30;
/** Высота часа на шкале, px (как в макете). */
export const HOUR_PX = 44;
/** Сколько минут шкалы занимает план без конца — только для вида, в базу не идёт. */
export const NO_END = 30;
/** Последняя минута суток, которую принимает сервер («23:59», `isTime`). */
export const LAST = 1439;
/** Порог: сдвинули указатель меньше — это щелчок, а не перетаскивание. */
export const DRAG_PX = 6;
/** Палец (и перо) берут блок только после удержания столько мс без движения: до этого жест прокручивает шкалу. */
export const HOLD_MS = 350;

const WD_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const WD_LONG = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** «ЧЧ:ММ» → минуты от полуночи; не время — null. */
export function toMin(t: string | null | undefined): number | null {
  const m = typeof t === "string" ? t.match(/^(\d{1,2}):(\d{2})$/) : null;
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return v >= 0 && v < 1440 ? v : null;
}
/** Минуты → «9:00» (подпись на шкале, как в макете); для сервера — hhmm из format.ts («09:00»). */
export const timeLabel = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;
/** Минуты → пиксели шкалы. */
export const minToPx = (min: number, hourPx = HOUR_PX) => (min / 60) * hourPx;
/** Пиксели шкалы (от верха суток) → начало получаса, в пределах суток (последний — 23:30). */
export const slotAt = (px: number, hourPx = HOUR_PX) => clamp(Math.floor(px / (hourPx * STEP / 60)) * STEP, 0, 1440 - STEP);

/** «пт» */
export const dayShort = (key: string) => WD_SHORT[parts(key).date.getDay()];
/** «пятница, 27 ноября» */
export function dayLong(key: string) {
  const { m, d, date } = parts(key);
  return `${WD_LONG[date.getDay()]}, ${d} ${MONTHS_GEN[m - 1]}`;
}
/** Понедельник недели дня key. */
export const mondayOf = (key: string) => addDays(key, -((parts(key).date.getDay() + 6) % 7));
/** Семь дней недели с понедельника. */
export const weekDays = (monday: string) => Array.from({ length: 7 }, (_, i) => addDays(monday, i));

/** Заголовок недели: «23–29 ноября», «30 ноября – 6 декабря», через год — с годами. */
export function weekTitle(monday: string) {
  const a = parts(monday), b = parts(addDays(monday, 6));
  if (a.y !== b.y) return `${a.d} ${MONTHS_GEN[a.m - 1]} ${a.y} – ${b.d} ${MONTHS_GEN[b.m - 1]} ${b.y}`;
  if (a.m !== b.m) return `${a.d} ${MONTHS_GEN[a.m - 1]} – ${b.d} ${MONTHS_GEN[b.m - 1]}`;
  return `${a.d}–${b.d} ${MONTHS_GEN[a.m - 1]}`;
}
/** Месяц, который показывает «Месяц» для недели: месяц её четверга (неделя на стыке — где больше её дней). */
export const monthOfWeek = (monday: string) => addDays(monday, 3).slice(0, 7);

/** Клетки месяца: с понедельника перед 1-м числом, целыми неделями (5 или 6); out — день соседнего месяца. */
export function monthCells(month: string): { key: string; out: boolean }[] {
  const start = mondayOf(`${month}-01`);
  const cells: { key: string; out: boolean }[] = [];
  for (let i = 0; i < 42; i++) {
    const key = addDays(start, i);
    if (i >= 28 && i % 7 === 0 && key.slice(0, 7) !== month) break;
    cells.push({ key, out: key.slice(0, 7) !== month });
  }
  return cells;
}

/** Положение плана на шкале: день недели (0 — пн), начало и конец в минутах; end null — конца нет (или он утром следующего
 *  дня: тогда night — этот конец в минутах, блок идёт до 24:00, а время плана шкала не меняет). */
export type Pos = { day: number; start: number; end: number | null; night?: number };
/** План на шкале: где стоит, дорожка среди наложившихся (lane из lanes), есть ли настоящее наложение. */
export type Block = Pos & { id: number; lane: number; lanes: number; clash: boolean };

/** Где у плана видимый конец: свой конец, полночь (конец утром следующего дня) или NO_END минут, но не дальше суток. */
export const shownEnd = (p: Pos) => Math.min(p.end ?? (p.night !== undefined ? 1440 : p.start + NO_END), 1440);

/** Положение плана недели week (семь дней) или null — нет времени (весь день) или не эта неделя. Время вне суток — к краю. */
export function posOf(e: { date_iso: string; time: string | null; end_time: string | null }, week: string[]): Pos | null {
  const day = week.indexOf(e.date_iso);
  const start = toMin(e.time);
  if (day < 0 || start === null) return null;
  const end = toMin(e.end_time);
  // Конец не позже начала — до утра следующего дня («с 22 до 2»): блок до полуночи, конец помнится в night.
  if (end !== null && end <= start) return { day, start, end: null, night: end };
  return { day, start, end };
}

/** Настоящее наложение: отрезки пересекаются. У плана без конца отрезок — его начало (одна минута): длительность не выдумываем. */
export function overlaps(a: Pos, b: Pos) {
  if (a.day !== b.day) return false;
  // До утра следующего дня — занят весь остаток суток.
  const ae = a.end ?? (a.night !== undefined ? 1440 : a.start + 1), be = b.end ?? (b.night !== undefined ? 1440 : b.start + 1);
  return a.start < be && b.start < ae;
}

/** Раскладка недели: в каждом дне наложившиеся по виду блоки встают рядом (дорожки), clash — наложение по настоящему времени. */
export function layout(list: (Pos & { id: number })[]): Block[] {
  const out: Block[] = [];
  for (let day = 0; day < 7; day++) {
    const items = list.filter((p) => p.day === day).sort((a, b) => a.start - b.start || shownEnd(b) - shownEnd(a) || a.id - b.id);
    let group: Block[] = [], lanes: number[] = [], groupEnd = -1;
    const flush = () => { for (const b of group) b.lanes = lanes.length; group = []; lanes = []; };
    for (const p of items) {
      if (group.length && p.start >= groupEnd) flush();
      let k = 0;
      while (k < lanes.length && lanes[k] > p.start) k++;
      lanes[k] = shownEnd(p);
      const b: Block = { ...p, lane: k, lanes: 1, clash: items.some((o) => o !== p && overlaps(o, p)) };
      group.push(b);
      out.push(b);
      groupEnd = Math.max(groupEnd, shownEnd(p));
    }
    flush();
  }
  return out;
}

/** Перетащили блок: сдвиг на dDays дней и dyPx по высоте шагами по 30 минут; длительность та же, всё — в пределах суток.
 *  Минуты начала сохраняются (10:15 → 10:45), конец не дальше 23:59. План до утра следующего дня — только в другой день:
 *  сервер не примет конец раньше начала, а время без конца в запросе сотрёт конец. */
export function moveBy(p: Pos, dDays: number, dyPx: number, hourPx = HOUR_PX): Pos {
  const day = clamp(p.day + dDays, 0, 6);
  if (p.night !== undefined) return { ...p, day };
  const step = Math.round(dyPx / (hourPx * STEP / 60)) * STEP;
  const dur = p.end === null ? 0 : p.end - p.start;
  // Верхняя граница начала: блок без конца — до 23:30, с концом — конец не дальше 23:59; стоял ниже — может остаться на месте.
  const hi = Math.max(p.end === null ? 1440 - STEP : LAST - dur, p.start);
  let start = p.start + step;
  while (start < 0) start += STEP;
  while (start > hi) start -= STEP;
  return { day, start, end: p.end === null ? null : start + dur };
}

/** Потянули нижний край: конец — шагами по 30 минут от видимого конца, не короче 30 минут и не дальше 23:59.
 *  У плана без конца так появляется конец — это действие человека, а не догадка. Конец утром следующего дня так не правится. */
export function resizeBy(p: Pos, dyPx: number, hourPx = HOUR_PX): Pos {
  const step = Math.round(dyPx / (hourPx * STEP / 60)) * STEP;
  if (!step || p.night !== undefined) return p;
  const from = p.end ?? p.start + NO_END;
  let end = from + step;
  while (end < p.start + STEP && end + STEP <= LAST) end += STEP;
  while (end > LAST) end -= STEP;
  if (end <= p.start) end = Math.min(p.start + STEP, LAST);
  return end > p.start ? { ...p, end } : p;
}

export const samePos = (a: Pos, b: Pos) => a.day === b.day && a.start === b.start && a.end === b.end && a.night === b.night;

/** Тело POST /api/events/:id для перенесённого блока — как «Только это занятие» листа: день, начало и конец (нет конца —
 *  end_time не шлём, сервер его снимет), с if_active (план убрали или отметили где-то ещё — 409, ничего не меняется).
 *  План до утра следующего дня — только день: время и конец сервер оставит как были. */
export function moveBody(p: Pos, week: string[]): { date: string; time?: string; end_time?: string; if_active: true } {
  if (p.night !== undefined) return { date: week[p.day], if_active: true };
  return { date: week[p.day], time: hhmm(p.start), ...(p.end !== null ? { end_time: hhmm(p.end) } : {}), if_active: true };
}

/** Время блока: «15:00–16:00», «22:00–2:00» (до утра следующего дня) или одно начало «15:00». */
export const whenText = (p: Pos) =>
  p.end !== null ? `${timeLabel(p.start)}–${timeLabel(p.end)}` : p.night !== undefined ? `${timeLabel(p.start)}–${timeLabel(p.night)}` : timeLabel(p.start);

/** Итог перетаскивания словами: «План «…» перенесён на пт, 15:00» или «План «…» теперь до 16:30». */
export function moveText(name: string, was: Pos, now: Pos, week: string[]) {
  if (was.day === now.day && was.start === now.start) return `План «${name}» теперь до ${timeLabel(now.end ?? now.start)}`;
  return `План «${name}» перенесён на ${dayShort(week[now.day])}, ${timeLabel(now.start)}`;
}

/** Подпись блока для экранного диктора: «Врач, пятница, 27 ноября, 15:00–16:00, наложение». */
export function blockLabel(title: string, key: string, p: Pos, clash: boolean, repeats = false) {
  const when = p.end !== null ? whenText(p) : p.night !== undefined ? `${whenText(p)} следующего дня` : `начало в ${timeLabel(p.start)}`;
  return `${title}, ${dayLong(key)}, ${when}${repeats ? ", повторяется" : ""}${clash ? ", наложение" : ""}`;
}

/** Подпись клетки месяца: «пн, 3 декабря: 2 плана, 1 срок задачи». */
export function cellLabel(key: string, plans: number, dues: number) {
  const { m, d } = parts(key);
  const what = plans ? `${plans} ${plural(plans, "план", "плана", "планов")}` : "планов нет";
  return `${dayShort(key)}, ${d} ${MONTHS_GEN[m - 1]}: ${what}${dues ? `, ${dues} ${plural(dues, "срок задачи", "срока задач", "сроков задач")}` : ""}`;
}

/** Куда прокрутить шкалу при открытии недели, минуты: 8:00; на текущей неделе — за час до «сейчас», если это позже;
 *  план недели раньше 8:00 — к самому раннему, чтобы его было видно. */
export function scrollTarget(starts: number[], now: number | null) {
  const morning = 8 * 60;
  const first = starts.length ? Math.min(...starts) : Infinity;
  if (first < morning) return clamp(first, 0, 1440);
  return now !== null ? clamp(Math.max(morning, now - 60), 0, 1440) : morning;
}

/** Сейчас в минутах от полуночи. */
export const nowMin = (d = new Date()) => d.getHours() * 60 + d.getMinutes();
// ——— Сохранение переноса (WeekGrid): блок сразу на новом месте, ответ сервера решает, остаться ли ему там ———

/** Перенесённые блоки до ответа сервера и до нового списка с ним: id → куда поставили. */
export type Moved = Record<number, Pos>;
/** Переносы в пути: id → null — запрос ещё идёт; число — номер последней загрузки списка, начатой до удачного ответа
 *  (её данные ещё старые). Загрузки нумеруются по порядку начала. */
export type Pending = Map<number, number | null>;

/** Пришёл новый список (загрузка номер load): перенос остаётся, пока его запрос в пути или список начали грузить до ответа;
 *  остальное — уже по данным сервера. Так перечитывание после соседнего переноса не возвращает блок на старое место. */
export function keepMoved(m: Moved, pending: Pending, load: number): Moved {
  const out: Moved = {};
  for (const [k, p] of Object.entries(m)) {
    const s = pending.get(Number(k));
    if (s === null || (s !== undefined && load <= s)) out[Number(k)] = p;
  }
  return out;
}
/** Убрать из pending переносы, которые список загрузки load уже показывает с сервера. */
export function settle(pending: Pending, load: number) {
  for (const [id, s] of [...pending]) if (s !== null && load > s) pending.delete(id);
}

export type MoveDeps = {
  post: (path: string, body: unknown) => Promise<{ undo?: number | null }>;
  setMoved: (f: (m: Moved) => Moved) => void;
  say: (n: Note) => void;
  /** Перечитать список (сменить версию синхронизации). */
  changed: () => void;
  pending: Pending;
  /** Номер последней начатой загрузки списка. */
  loads: () => number;
};

/** План убрали или отметили где-то ещё (409) или его уже нет (404). */
const gone = (e: unknown) => {
  const s = e && typeof e === "object" ? (e as { status?: unknown }).status : undefined;
  return s === 404 || s === 409;
};

/** Сохранить перенос — как «Только это занятие» листа. Плана уже нет в списке — ничего не шлём. Удачно — итог с «Отменить»
 *  и перечитывание; отказ — блок на старое место и «Не перенеслось: причина»; план убрали или отметили где-то ещё (409/404) —
 *  ещё и перечитывание, чтобы он ушёл со шкалы, а не стоял как живой (каталог 01, «Одна запись — много копий»). */
export async function saveMove(d: MoveDeps, ev: { id: number; title: string } | undefined, was: Pos, pos: Pos, week: string[]) {
  if (!ev) return false;
  const id = ev.id;
  d.pending.set(id, null);
  d.setMoved((m) => ({ ...m, [id]: pos }));
  try {
    const r = await d.post(`/api/events/${id}`, moveBody(pos, week));
    d.pending.set(id, d.loads());
    d.say({ text: moveText(shortText(ev.title), was, pos, week), ...(r.undo ? { undo: r.undo } : {}) });
    d.changed();
    return true;
  } catch (e) {
    d.pending.delete(id);
    d.setMoved((m) => { const n = { ...m }; delete n[id]; return n; });
    d.say(failNote("Не перенеслось", e));
    if (gone(e)) d.changed();
    return false;
  }
}
