import { MONTHS, addMonths, daysInMonth, monthTitle } from "./format";

// Период сетки «Привычки» (05.12.2026, решение владельца): «Месяц · 3 месяца · Год · Всё». Месяц — как было (/habits, /habits/ГГГГ-ММ);
// 3 месяца и год — столько календарных месяцев, кончая показанным (тот же адрес — последний месяц окна), ‹ › листают на весь
// период; «Всё» — с начала самой ранней идущей привычки (from=all, выбирает сервер) до конца текущего месяца, без листания.
// Выбор помнит браузер (maid.habitsRange). Итог окна «N из M» — monthTally (habitpanel.ts), он считает любые дни. Без React; проверка — web/test/habit-period.test.ts.

export type HabitRange = "month" | "3m" | "year" | "all";
export const RANGES: { id: HabitRange; title: string }[] = [
  { id: "month", title: "Месяц" }, { id: "3m", title: "3 месяца" }, { id: "year", title: "Год" }, { id: "all", title: "Всё" },
];
export const RANGE_KEY = "maid.habitsRange";
/** Сохранённое значение → период; мусор и пусто — «Месяц». */
export function parseRange(raw: string | null | undefined): HabitRange {
  return RANGES.some((r) => r.id === raw) ? (raw as HabitRange) : "month";
}
/** Сколько месяцев в окне; у «Всё» — 0 (не листается). */
export const rangeMonths = (r: HabitRange) => (r === "month" ? 1 : r === "3m" ? 3 : r === "year" ? 12 : 0);
const lastDay = (m: string) => `${m}-${String(daysInMonth(m)).padStart(2, "0")}`;

/** Окно периода: end — показанный месяц (ГГГГ-ММ), now — текущий месяц. from «all» — начало выбирает сервер. */
export function rangeWindow(r: HabitRange, end: string, now: string): { from: string; to: string } {
  if (r === "all") return { from: "all", to: lastDay(now) };
  return { from: `${addMonths(end, 1 - rangeMonths(r))}-01`, to: lastDay(end) };
}
/** Адрес запроса сетки: месяц — ?month=, остальные — ?from=&to=. */
export function rangeQuery(r: HabitRange, end: string, now: string): string {
  if (r === "month") return `/api/habits?month=${end}`;
  const w = rangeWindow(r, end, now);
  return `/api/habits?from=${w.from}&to=${w.to}`;
}
/** ‹ › — показанный месяц на весь период назад (-1) или вперёд (1); у «Всё» — тот же. now — текущий месяц: у 3 месяцев и года
 *  шаг вперёд, перескочивший его, встаёт на текущий (окно снова кончается сегодняшним месяцем, а не уезжает в будущее). */
export function stepEnd(r: HabitRange, end: string, dir: -1 | 1, now?: string): string {
  if (r === "all") return end;
  return snapEnd(r, end, addMonths(end, dir * rangeMonths(r)), now);
}
/** Шаг из окна, кончавшегося не позже now, ушёл дальше now — конец окна = now. Месяц листается в будущее как раньше. */
export function snapEnd(r: HabitRange, from: string, to: string, now?: string): string {
  if (!now || r === "month" || r === "all") return to;
  return from <= now && to > now ? now : to;
}

/** Заголовок: «Ноябрь 2026», «Сентябрь – ноябрь 2026», «Декабрь 2025 – ноябрь 2026», «Всё время». */
export function rangeTitle(r: HabitRange, end: string): string {
  if (r === "all") return "Всё время";
  if (r === "month") return monthTitle(end);
  const start = addMonths(end, 1 - rangeMonths(r));
  const name = (m: string) => MONTHS[Number(m.slice(5, 7)) - 1];
  const tail = `${name(end).toLowerCase()} ${end.slice(0, 4)}`;
  return start.slice(0, 4) === end.slice(0, 4) ? `${name(start)} – ${tail}` : `${monthTitle(start)} – ${tail}`;
}
/** «за месяц», «за 3 месяца», «за год», «за всё время» — подписи итогов. */
export const rangeWord = (r: HabitRange) => (r === "month" ? "за месяц" : r === "3m" ? "за 3 месяца" : r === "year" ? "за год" : "за всё время");

const MON_SHORT = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
/** Дни, с которых в шапке начинается месяц (окно длиннее месяца): первый день окна и каждое 1-е число → «ноя». Один месяц — пусто. */
export function monthStarts(days: string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!days.length || days[0].slice(0, 7) === days.at(-1)!.slice(0, 7)) return out;
  days.forEach((d, i) => { if (i === 0 || d.endsWith("-01")) out.set(d, MON_SHORT[Number(d.slice(5, 7)) - 1]); });
  return out;
}
