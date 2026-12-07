import { addMonths, MONTHS } from "./format";
import type { DayEmoji } from "./dayEmoji";

// Статистика значка дня (Дневник → Дни, выбран значок под календарём; 06.12.2026, владелец): сколько дней с ним в этом месяце,
// за год (12 месяцев по выбранный) и по месяцам — для графика. Считаются дни, а не записи: день с двумя прогулками — один.

/** Сколько месяцев в графике и в «за год». */
export const EMOJI_MONTHS = 12;

/** Месяцы графика: EMOJI_MONTHS штук, последний — month («2026-12»). */
export const yearMonths = (month: string): string[] =>
  Array.from({ length: EMOJI_MONTHS }, (_, i) => addMonths(month, i - EMOJI_MONTHS + 1));

/** Дни со значком emoji по месяцам months (emojis — значки дней, dayEmojis). today — дни после него (запланированное, решение 86)
 *  не считаются: счёт — о прожитых днях. */
export function monthCounts(emojis: Map<string, DayEmoji[]>, emoji: string, months: string[], today?: string): { month: string; n: number }[] {
  const c = new Map(months.map((m) => [m, 0]));
  for (const [d, list] of emojis) {
    if (today && d > today) continue;
    const m = d.slice(0, 7);
    if (c.has(m) && list.some((e) => e.emoji === emoji)) c.set(m, c.get(m)! + 1);
  }
  return months.map((m) => ({ month: m, n: c.get(m)! }));
}

/** «Март» / «Март 2025» (не год последнего месяца) — подпись месяца в подсказке. */
export function monthName(month: string, lastYear: string): string {
  const [y, m] = month.split("-");
  return `${MONTHS[Number(m) - 1]}${y !== lastYear ? ` ${y}` : ""}`;
}

/** «1 день», «3 дня», «5 дней». */
export function daysWord(n: number): string {
  const a = n % 10, b = n % 100;
  return `${n} ${a === 1 && b !== 11 ? "день" : a >= 2 && a <= 4 && (b < 12 || b > 14) ? "дня" : "дней"}`;
}
