import { dur, plural } from "./format";
import { mainSeg, segText, type SleepDay } from "./sleep";
import type { ActivityRow, MetricRow } from "./types";

// «Статистика» → «Оценка дня»: по дню оценка (rating_day, из вечернего итога) и коротко, что было:
// компьютер и игры, сон, записи в дневнике, шаги, спорт. Проверка — web/test/dayrate.test.ts. Разделы «Обзора» — nav.ts STAT_SECTIONS.

export interface DayFacts {
  day: string;
  rating?: number;
  pcSec: number;
  gameSec: number;
  sleep?: SleepDay;
  notes: number;
  steps?: number;
  sportMin?: number;
}

/** Сводка по дням: свежие сверху, дни без единого факта пропущены. */
export function dayFacts(days: string[], src: { activity: ActivityRow[]; metrics: MetricRow[]; sleep: Map<string, SleepDay>; notes: { day: string; n: number }[] }): DayFacts[] {
  const m = (day: string, key: string) => src.metrics.find((x) => x.day_key === day && x.key === key)?.value;
  return [...days].reverse().map((day) => {
    const a = src.activity.filter((x) => x.day_key === day);
    const sleep = src.sleep.get(day);
    return {
      day,
      rating: m(day, "rating_day"),
      pcSec: a.reduce((s, x) => s + x.active_sec, 0),
      gameSec: a.reduce((s, x) => s + x.games.reduce((g, y) => g + y.sec, 0), 0),
      sleep: sleep?.hours ? sleep : undefined,
      notes: src.notes.find((x) => x.day === day)?.n ?? 0,
      steps: m(day, "steps") || undefined,
      sportMin: m(day, "sport_min") || undefined,
    };
  }).filter((f) => f.rating !== undefined || f.pcSec || f.gameSec || f.sleep || f.notes || f.steps || f.sportMin);
}

/** Короткие пункты дня: только то, что было. */
export function factChips(f: DayFacts): string[] {
  const out: string[] = [];
  const pc = Math.min(86400, Math.max(f.pcSec, f.gameSec)); // как в «Компьютере»: не меньше игр и не больше суток
  if (pc) out.push(`🖥 ${dur(pc)}${f.gameSec ? ` (игры ${dur(f.gameSec)})` : ""}`);
  if (f.sleep?.hours) {
    const s = f.sleep;
    const h = `${s.hours.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} ч`;
    // Часы — сумма отрезков дня; время — основной полосы (ночи), «+ ещё N» — дневной сон и другие отрезки.
    const main = mainSeg(s), more = s.segs.filter((x) => x.hours > 0).length - (main ? 1 : 0);
    out.push(`😴 ${h}${main ? `, ${segText(main).replace(" – ", "–")}` : ""}${main && more > 0 ? ` + ещё ${more}` : ""}`);
  }
  if (f.notes) out.push(`📝 ${f.notes} ${plural(f.notes, "запись", "записи", "записей")}`);
  if (f.steps) out.push(`👣 ${Math.round(f.steps).toLocaleString("ru-RU")}`);
  if (f.sportMin) out.push(`🏃 ${Math.round(f.sportMin)} мин`);
  return out;
}

/** Цвет оценки из 10: 1–4 — низкая, 5–7 — средняя, 8–10 — высокая. */
export const rateTone = (v: number) => (v >= 8 ? "high" : v >= 5 ? "mid" : "low");
