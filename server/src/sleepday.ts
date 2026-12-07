import type { MetricRow, Store } from "./db.ts";
import { sleepDays, type SleepDay } from "./sleeptime.ts";

// Сон за сутки — сумма отрезков (sleeptime.ts daySleep, 07.12.2026). Все, кто читает показатель sleep_hours (итоги дня и недели,
// ответы горничной, «Сегодня», виджет, профиль, /api/metrics), берут его отсюда: строки sleep_hours за день сворачиваются в одну —
// сумму отрезков. Так дневной сон складывается с ночным, а повтор той же ночи не удваивает часы.

/** Сон по дням за период (только дни со сном). */
export async function sleepRange(s: Store, userId: number, from: string, to: string): Promise<SleepDay[]> {
  return sleepDays(await s.diaryRange(userId, from, to), await s.metricsRange(userId, from, to, "sleep_hours"));
}

/** Строки показателей, где sleep_hours каждого дня — одна строка с суммой отрезков (id — первой строки дня, если она была). */
export function foldSleep(rows: MetricRow[], days: SleepDay[], userId: number): MetricRow[] {
  const by = new Map(days.map((d) => [d.day, d]));
  const out: MetricRow[] = [];
  const done = new Set<string>();
  const row = (day: string, first?: MetricRow): MetricRow => ({
    id: first?.id ?? 0, user_id: userId, day_key: day, key: "sleep_hours", label: first?.label || "Сон", value: by.get(day)!.hours,
    unit: first?.unit || "ч", note: "", source: first?.source ?? "sleep", message_id: first?.message_id ?? null,
  });
  for (const r of rows) {
    if (r.key !== "sleep_hours") { out.push(r); continue; }
    if (done.has(r.day_key)) continue;
    done.add(r.day_key);
    if (by.get(r.day_key)?.hours) out.push(row(r.day_key, r));
  }
  // Дни, где сон есть только записями со временем (без показателя), — тоже строкой.
  for (const d of days) if (!done.has(d.day) && d.hours) out.push(row(d.day));
  return out.sort((a, b) => (a.day_key < b.day_key ? -1 : a.day_key > b.day_key ? 1 : 0));
}

/** Как store.metricsRange, но сон дня — сумма отрезков. */
export async function metricsWithSleep(s: Store, userId: number, from: string, to: string, key?: string): Promise<MetricRow[]> {
  const rows = await s.metricsRange(userId, from, to, key);
  if (key && key !== "sleep_hours") return rows;
  return foldSleep(rows, await sleepRange(s, userId, from, to), userId);
}
