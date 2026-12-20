// Лист «План» на сайте (Д-15, 04.12.2026): форма плана и тело запроса. Поля — те, что есть у плана в базе: название, день,
// начало и конец (end_time). Длительность не выдумывается: конца нет — план без конца. Новый — POST /api/events,
// правка — POST /api/events/:id только с изменённым и if_active (убрали или отметили где-то ещё — сервер ответит 409).
// Решение 66 (05.12.2026): ещё повтор (rep, planrepeat.ts) и своё напоминание (remind: '' — по общей настройке, «off» — нет,
// иначе «day» и минуты через запятую). У занятия серии — выбор «Только это занятие / Вся серия» (seriesBody, scopeOf).

import { type RepeatForm, type RepeatSpec, repeatFormOf, repeatProblem, sameSpec, specOfForm } from "./planrepeat";

export type PlanForm = { title: string; date: string; time: string; end: string; remind: string; rep: RepeatForm; groupId: number | null };
export type PlanSource = { title: string; date_iso: string; time: string | null; end_time: string | null; remind?: string; group_id?: number | null };

export const blankPlan = (date: string): PlanForm => ({ title: "", date, time: "", end: "", remind: "", rep: repeatFormOf(null, date), groupId: null });
export const planOf = (e: PlanSource, spec: RepeatSpec | null = null): PlanForm => ({
  groupId: e.group_id ?? null,
  title: e.title, date: e.date_iso, time: e.time ?? "", end: e.time ? e.end_time ?? "" : "", remind: e.remind ?? "", rep: repeatFormOf(spec, e.date_iso),
});

/** Что мешает сохранить — словами; null — можно. was — правка: повтор проверяется, только если его меняли (у последнего
 *  занятия серии с «N раз» повтор показан «до этого дня» — сам по себе он не сохраняется и правку названия не держит). */
export function planProblem(f: PlanForm, was?: PlanForm): string | null {
  if (!f.title.trim()) return "Как назвать план?";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) return "Какой день?";
  if (f.end && !f.time) return "Конец — только вместе с началом";
  if (f.time && f.end && f.end <= f.time) return "Конец раньше начала";
  if (was && !repeatChanged(f, was)) return null;
  return repeatProblem(f.rep, f.date);
}

/** Тело запроса: новый — всё целиком; правка (was) — только изменённое, время с концом — вместе, пустое начало — убрать время. */
/** Новый — ещё и повтор (repeat) и своё напоминание, если не по общей настройке. Повтор правки идёт отдельно (repeatChanged). */
export function planBody(f: PlanForm, was?: PlanForm): Record<string, unknown> {
  const title = f.title.trim();
  if (!was) {
    const repeat = specOfForm(f.rep);
    return { title, date: f.date, ...(f.time ? { time: f.time, end_time: f.end || null } : {}), ...(f.remind ? { remind: f.remind } : {}),
      ...(repeat ? { repeat } : {}), ...(f.groupId ? { group_id: f.groupId } : {}) };
  }
  const b: Record<string, unknown> = {};
  if (title !== was.title.trim()) b.title = title;
  if (f.date !== was.date) b.date = f.date;
  if (f.time !== was.time || (f.time && f.end !== was.end)) {
    if (f.time) { b.time = f.time; b.end_time = f.end || null; } else b.time = null;
  }
  if (f.remind !== was.remind) b.remind = f.remind;
  if (f.groupId !== was.groupId) { b.group_id = f.groupId; b.if_group = was.groupId; }
  return Object.keys(b).length ? { ...b, if_active: true } : {};
}

/** Повтор поменяли (у занятия серии — с этого занятия: оно становится началом серии, будущие раскладываются заново). */
export const repeatChanged = (f: PlanForm, was: PlanForm) => !sameSpec(specOfForm(f.rep), specOfForm(was.rep), was.date);

/** Как сохранить правку: one — одним запросом к занятию; ask — занятие серии, спросить «Только это / Вся серия»
 *  (seriesOk: «Вся серия» можно — день не меняли, дни серии задаёт повтор); repeat — с повтором (поля, затем повтор). */
export function scopeOf(f: PlanForm, was: PlanForm, inSeries: boolean): { kind: "one" | "repeat" } | { kind: "ask"; seriesOk: boolean } {
  if (repeatChanged(f, was)) return { kind: "repeat" };
  // Группа принадлежит занятию. Изменение его группы не распространяем на всю серию.
  if (!inSeries || f.groupId !== was.groupId) return { kind: "one" };
  return { kind: "ask", seriesOk: f.date === was.date };
}

/** Тело «Вся серия» (POST /api/events/:id/series): то же, что правка одного, без дня. */
export function seriesBody(body: Record<string, unknown>): Record<string, unknown> {
  const { date: _day, ...rest } = body;
  return rest;
}
