// Лист «План» на сайте (Д-15, 04.12.2026): форма плана и тело запроса. Поля — те, что есть у плана в базе: название, день,
// начало и конец (end_time). Длительность не выдумывается: конца нет — план без конца. Новый — POST /api/events,
// правка — POST /api/events/:id только с изменённым и if_active (убрали или отметили где-то ещё — сервер ответит 409).

export type PlanForm = { title: string; date: string; time: string; end: string };
export type PlanSource = { title: string; date_iso: string; time: string | null; end_time: string | null };

export const blankPlan = (date: string): PlanForm => ({ title: "", date, time: "", end: "" });
export const planOf = (e: PlanSource): PlanForm => ({ title: e.title, date: e.date_iso, time: e.time ?? "", end: e.time ? e.end_time ?? "" : "" });

/** Что мешает сохранить — словами; null — можно. */
export function planProblem(f: PlanForm): string | null {
  if (!f.title.trim()) return "Как назвать план?";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) return "Какой день?";
  if (f.end && !f.time) return "Конец — только вместе с началом";
  if (f.time && f.end && f.end <= f.time) return "Конец раньше начала";
  return null;
}

/** Тело запроса: новый — всё целиком; правка (was) — только изменённое, время с концом — вместе, пустое начало — убрать время. */
export function planBody(f: PlanForm, was?: PlanForm): Record<string, unknown> {
  const title = f.title.trim();
  if (!was) return { title, date: f.date, ...(f.time ? { time: f.time, end_time: f.end || null } : {}) };
  const b: Record<string, unknown> = {};
  if (title !== was.title.trim()) b.title = title;
  if (f.date !== was.date) b.date = f.date;
  if (f.time !== was.time || (f.time && f.end !== was.end)) {
    if (f.time) { b.time = f.time; b.end_time = f.end || null; } else b.time = null;
  }
  return Object.keys(b).length ? { ...b, if_active: true } : {};
}
