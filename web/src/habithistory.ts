import { shortDay, todayKey } from "./format";
import type { HabitFinished } from "./types";

// «История привычек» (/habits/history, screens/HabitHistory.tsx, 05.12.2026): завершённые привычки с датой создания и завершения,
// порядок — по завершению или по созданию, сначала новые или старые (запоминается в браузере).

export type HistoryBy = "end" | "created";
export type HistorySort = { by: HistoryBy; newest: boolean };
export const HISTORY_SORT_KEY = "maid.habitHistory";
export const DEFAULT_SORT: HistorySort = { by: "end", newest: true };

/** День создания в поясе человека: «2026-10-03T21:30:00Z» → местный «ГГГГ-ММ-ДД»; SQLite «2026-10-03 21:30:00» — тоже UTC.
 *  Пусто или мусор — null. */
export function createdDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const s = /^\d{4}-\d{2}-\d{2} \d/.test(iso) ? `${iso.replace(" ", "T")}Z` : iso;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : todayKey(d);
}

/** Привычка из адреса «?h=12» — чью статистику раскрыть; нет или мусор — null. */
export function habitParam(search: string): number | null {
  const m = /^\d{1,9}$/.exec(new URLSearchParams(search).get("h") ?? "");
  return m ? Number(m[0]) : null;
}

/** «3 окт 2026». */
export const dayWithYear = (key: string) => `${shortDay(key)} ${key.slice(0, 4)}`;

/** Строка дат: «создана 3 окт 2026 · завершена 25 ноя 2026»; дня создания нет — только завершение. */
export function historyDates(f: Pick<HabitFinished, "end_date"> & { created_at?: string | null }): string {
  const c = createdDay(f.created_at);
  return [c ? `создана ${dayWithYear(c)}` : "", `завершена ${dayWithYear(f.end_date)}`].filter(Boolean).join(" · ");
}

/** Итог за срок: «42 из 50 (84 %)»; запланированных дней не было — без процента. */
export function historyTally(f: Pick<HabitFinished, "done" | "planned">): string {
  return `${f.done} из ${f.planned}${f.planned ? ` (${Math.round((f.done / f.planned) * 100)} %)` : ""}`;
}

/** Ключ сортировки: день завершения (end_date) или создания (created_at, нет — start_date). */
const sortKey = (f: HabitFinished, by: HistoryBy) => (by === "end" ? f.end_date : createdDay(f.created_at) ?? f.start_date);

/** Порядок списка; при равных днях — по номеру привычки в том же направлении (новее — больше номер). Исходный массив не меняется. */
export function sortHistory(list: HabitFinished[], { by, newest }: HistorySort): HabitFinished[] {
  const dir = newest ? -1 : 1;
  return [...list].sort((a, b) => {
    const ka = sortKey(a, by), kb = sortKey(b, by);
    return ka === kb ? (a.id - b.id) * dir : (ka < kb ? -1 : 1) * dir;
  });
}

/** Запомненный порядок из localStorage; мусор — по умолчанию (по завершению, сначала новые). */
export function readSort(raw: string | null): HistorySort {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<HistorySort> | null;
    if (v && (v.by === "end" || v.by === "created") && typeof v.newest === "boolean") return { by: v.by, newest: v.newest };
  } catch { /* не JSON — по умолчанию */ }
  return DEFAULT_SORT;
}
