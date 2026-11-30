// «Обзор → Шаги и вес» (30.11.2026, макет v6 «d-body», плитки «Вес» и «Шаги»): расчёты без React — значение дня, точки по
// столбикам периода, строки под крупным числом. Экран — screens/BodyCards.tsx. Цели — users.steps_goal и users.weight_goal.

import type { StatBucket } from "./pcday";
import type { MetricRow } from "./types";

/** «72,4» — вес с одним знаком. */
export const kg = (v: number) => v.toLocaleString("ru-RU", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** «6 840» — шаги. */
export const stepsText = (v: number) => Math.round(v).toLocaleString("ru-RU");

/** Значение показателя за день — последнее записанное (одно на день: «+» на сайте заменяет прежние, но строка с айфона или
 *  из сообщения могла прийти позже). Дни после last не берутся (правило «Обзора», pcday.ts statDays). */
export function dayMap(rows: MetricRow[], key: string, last: string): Map<string, number> {
  const out = new Map<string, { id: number; value: number }>();
  for (const r of rows) {
    if (r.key !== key || r.day_key > last) continue;
    const was = out.get(r.day_key);
    if (!was || r.id > was.id) out.set(r.day_key, { id: r.id, value: r.value });
  }
  return new Map([...out].map(([d, x]) => [d, x.value]));
}

/** Точка графика: столбик периода (i — его номер), среднее за дни с данными. */
export interface BodyPoint { i: number; value: number; title: string }
export function bucketPoints(bs: StatBucket[], days: Map<string, number>): BodyPoint[] {
  const out: BodyPoint[] = [];
  bs.forEach((b, i) => {
    if (b.future) return;
    const vals = b.days.map((d) => days.get(d)).filter((v): v is number => v !== undefined && v > 0);
    if (vals.length) out.push({ i, value: vals.reduce((s, v) => s + v, 0) / vals.length, title: b.title });
  });
  return out;
}

/** Последний день с данными: [день, значение] или null. */
export function lastDay(days: Map<string, number>): [string, number] | null {
  const ds = [...days.keys()].filter((d) => (days.get(d) ?? 0) > 0).sort();
  return ds.length ? [ds[ds.length - 1], days.get(ds[ds.length - 1])!] : null;
}

/** Цель по весу достигнута: шли вниз — не выше цели, шли вверх — не ниже. Направление — от первого веса периода к цели. */
export function weightReached(first: number, now: number, goal: number): boolean {
  return first >= goal ? now <= goal : now >= goal;
}

/** Строка под весом: «−1,3 кг за месяц · до цели 0,9 кг». Изменение — от первой до последней точки, нужна пара точек. */
export function weightLine(pts: BodyPoint[], now: number, goal: number | null, period: string): string {
  const parts: string[] = [];
  if (pts.length >= 2) {
    const d = Math.round((pts[pts.length - 1].value - pts[0].value) * 10) / 10;
    parts.push(d === 0 ? `без изменений ${period}` : `${d < 0 ? "−" : "+"}${kg(Math.abs(d))} кг ${period}`);
  }
  if (goal !== null) {
    const first = pts[0]?.value ?? now;
    parts.push(weightReached(first, now, goal) ? "✓ цель достигнута" : `до цели ${kg(Math.abs(now - goal))} кг`);
  }
  return parts.join(" · ");
}

/** Строка под шагами: сколько дней цель выполнена и сколько осталось сегодня. */
export function stepsLine(days: Map<string, number>, shown: string[], goal: number, today: string): string {
  const withData = shown.filter((d) => days.has(d));
  if (!withData.length) return "";
  const met = withData.filter((d) => days.get(d)! >= goal).length;
  const parts = [`цель выполнена ${met} из ${withData.length} ${dayWord(withData.length)}`];
  if (shown.includes(today)) {
    const t = days.get(today) ?? 0;
    parts.push(t >= goal ? "✓ сегодня есть" : `сегодня осталось ${stepsText(goal - t)}`);
  }
  return parts.join(" · ");
}

/** «из 1 дня», «из 21 дня», «из 7 дней». */
export function dayWord(n: number): string {
  return n % 10 === 1 && n % 100 !== 11 ? "дня" : "дней";
}

/** Шкала веса: не от нуля — от чуть ниже минимума (и цели) до чуть выше максимума, деления целыми кг, не больше ~5 линий. */
export function weightScale(vals: number[], goal: number | null): { lo: number; hi: number; ticks: number[] } {
  const all = goal === null ? vals : [...vals, goal];
  let lo = Math.floor(Math.min(...all) - 0.3), hi = Math.ceil(Math.max(...all) + 0.2);
  if (hi - lo < 2) { lo -= 1; hi += 1; }
  const step = [1, 2, 5, 10, 20, 50].find((s) => (hi - lo) / s <= 5) ?? 100;
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi; v += step) ticks.push(v);
  return { lo, hi, ticks };
}

/** Слова периода: «за месяц», «за неделю»… */
export const PERIOD_WORD: Record<string, string> = { day: "за день", week: "за неделю", month: "за месяц", quarter: "за 3 месяца", year: "за год" };
