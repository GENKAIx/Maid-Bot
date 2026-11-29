import { addDays, humanDay, monthTitle, parts, shortDay } from "./format";

// Статистика (Stats.tsx): периоды, столбики периода (statBuckets — и у «Денег», moneyview.ts) и круг суток «за ПК / из них игры / не за ПК».

export type Range = "day" | "week" | "month" | "quarter" | "year";
/** Периоды статистики; стрелки листают на длину периода. Открывается на STAT_DEFAULT. */
export const STAT_RANGES: { id: Range; title: string; days: number; group: "day" | "week" | "month" }[] = [
  { id: "day", title: "День", days: 1, group: "day" },
  { id: "week", title: "Неделя", days: 7, group: "day" },
  { id: "month", title: "Месяц", days: 30, group: "day" },
  { id: "quarter", title: "3 месяца", days: 91, group: "week" },
  { id: "year", title: "Год", days: 365, group: "month" },
];

/** С какого периода открывается статистика (до 17.11.2026 — «День»). */
export const STAT_DEFAULT: Range = "month";

/** Столбик периода: день, неделя (key — её понедельник) или месяц (key — «ГГГГ-ММ»); days — дни периода в нём. */
export interface StatBucket { key: string; label: string; title: string; days: string[] }

/** Дни с from по to (строки «ГГГГ-ММ-ДД», местный календарь) столбиками: по дням, неделям с понедельника или месяцам;
 *  крайние недели и месяцы бывают неполными. */
export function statBuckets(from: string, to: string, group: "day" | "week" | "month"): StatBucket[] {
  const out: StatBucket[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const key = group === "day" ? d : group === "month" ? d.slice(0, 7) : addDays(d, -((parts(d).date.getDay() + 6) % 7));
    let b = out[out.length - 1];
    if (!b || b.key !== key) {
      b = {
        key,
        label: group === "day" ? String(Number(d.slice(-2))) : group === "month" ? monthTitle(key).slice(0, 3) : shortDay(key),
        title: group === "day" ? humanDay(d) : group === "month" ? monthTitle(key) : `неделя с ${shortDay(key)}`,
        days: [],
      };
      out.push(b);
    }
    b.days.push(d);
  }
  return out;
}

export const DAY_SEC = 86400;
/** Доли суток в секундах: игры, остальное время за ПК, не за ПК; вместе — ровно сутки. За ПК не меньше игр
 *  (в днях прежнего трекера игры бывали дольше «за ПК») и не больше суток. */
export function dayParts(pc: number, games: number) {
  const g = Math.min(Math.max(0, games), DAY_SEC);
  const p = Math.min(Math.max(pc, g), DAY_SEC);
  return { pc: p, games: g, pcRest: p - g, off: DAY_SEC - p };
}
