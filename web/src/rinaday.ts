// «День Рины» (Рина → Характер и вид, 30.11.2026, макет v6 «d-persona»): подъём, утренний список, привычки, «что завтра», итог дня
// и отбой — метками на одной шкале суток. Здесь только расчёты без React: шкала, границы меток, подпись тихих часов.
// Экран — screens/RinaDay.tsx. Шкала начинается в 04:00: так ночь не рвётся посередине, отбой после полуночи стоит правее итога.

/** Шаг метки, минут. */
export const STEP = 15;
/** Начало шкалы — 04:00 (минуты от полуночи). */
export const DAY_FROM = 4 * 60;

/** Откуда метка берёт время: из настроек Рины (/api/settings) или из «О вас» (/api/you). */
export type DayKey = "wake" | "morning_time" | "habit_first" | "tomorrow_time" | "evening_time" | "bed";
export interface DayMark {
  key: DayKey; name: string; hint: string;
  /** Где сохраняется. */
  api: "you" | "settings";
  /** Свои пределы на шкале (минуты от 04:00), как у сервера: подъём 04:00–11:59, итог 12:00–23:59, отбой 18:00–03:59. */
  lo?: number; hi?: number;
  /** Сон: метка цвета сна. */
  sleep?: boolean;
}
export const MARKS: DayMark[] = [
  { key: "wake", name: "Подъём", hint: "из «О вас»", api: "you", lo: 0, hi: 479, sleep: true },
  { key: "morning_time", name: "Утренний список", hint: "дела на день", api: "settings" },
  { key: "habit_first", name: "Привычки", hint: "первый вопрос", api: "settings" },
  { key: "tomorrow_time", name: "Что завтра", hint: "план на завтра", api: "settings", lo: 480, hi: 1199 },
  { key: "evening_time", name: "Итог дня", hint: "оценка дня", api: "settings", lo: 480, hi: 1199 },
  { key: "bed", name: "Отбой", hint: "дальше тишина", api: "you", lo: 840, hi: 1439, sleep: true },
];
/** Отбой «сама» (виджет узнаёт его сам) стоит на шкале пунктиром здесь — 23:00; сдвинули — стал своим временем. */
export const BED_AUTO = "23:00";

const pad = (n: number) => String(n).padStart(2, "0");
/** «ЧЧ:ММ» → минуты от полуночи; не время — null. */
export function minutes(t: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(t);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
/** Минуты от полуночи → «ЧЧ:ММ». */
export const hhmm = (min: number) => `${pad(Math.floor((((min % 1440) + 1440) % 1440) / 60))}:${pad((((min % 1440) + 1440) % 1440) % 60)}`;
/** «ЧЧ:ММ» → место на шкале (минуты от 04:00, 0…1439). */
export const toScale = (t: string) => ((minutes(t) ?? 0) - DAY_FROM + 1440) % 1440;
/** Место на шкале → «ЧЧ:ММ». */
export const fromScale = (v: number) => hhmm(v + DAY_FROM);
/** Доля ширины шкалы, проценты. */
export const pct = (v: number) => (v / 1440) * 100;

/** Пределы метки i: свои и соседи (на шаг от них), чтобы метки не перескакивали друг через друга. Сосед уже стоит не по порядку
 *  (так было сохранено раньше) — он не держит; вышло пусто — только свои пределы. extraHi — ещё одна верхняя граница (привычки:
 *  первый вопрос раньше второго). */
export function bounds(i: number, t: number[], extraHi?: number): [number, number] {
  const m = MARKS[i], ownLo = m.lo ?? 0, ownHi = m.hi ?? 1439;
  let lo = ownLo, hi = ownHi;
  if (i > 0 && t[i - 1] <= t[i]) lo = Math.max(lo, t[i - 1] + STEP);
  if (i < t.length - 1 && t[i + 1] >= t[i]) hi = Math.min(hi, t[i + 1] - STEP);
  if (extraHi !== undefined && extraHi >= t[i]) hi = Math.min(hi, extraHi);
  return lo <= hi ? [lo, hi] : [ownLo, ownHi];
}
/** Новое место метки: к шагу и в пределы. */
export function place(v: number, [lo, hi]: [number, number]): number {
  return Math.max(lo, Math.min(hi, Math.round(v / STEP) * STEP));
}

/** «5 ч 45 мин», «8 ч». */
export function span(min: number): string {
  const h = Math.floor(min / 60), m = min % 60;
  return `${h} ч${m ? ` ${m} мин` : ""}`;
}
/** Подпись переключателя «Тихие часы». Отбой «сама» сервер не знает — тихих часов без своего отбоя нет (server/src/you.ts quietNow). */
export function quietText(on: boolean, wake: string, bed: string): string {
  if (!on) return "выключены";
  if (bed === "auto") return "нужен свой отбой — сдвиньте метку";
  const len = ((minutes(wake) ?? 0) - (minutes(bed) ?? 0) + 1440) % 1440;
  return `${bed}–${wake}, ${span(len)}, молчу`;
}

/** Ярус подписи над меткой (0 — ниже всех): соседние подписи не налезают друг на друга. */
export const TIER = [0, 1, 2, 0, 1, 2];
