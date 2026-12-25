import type { Store, TaskRow, User } from "./db.ts";
import { plural } from "./format.ts";
import { addDays, dayKey, daysBetween, localParts, shortDay, weekdayOf } from "./time.ts";

// Итоги задач для страницы «Задачи» сайта и её «Подробной статистики» (решения владельца 06.12.2026, ревью страницы задач,
// вариант Б): по месяцам, по дням, по дням недели, по времени суток, по категориям, плитки, календарь закрытий. Всё считается
// здесь, в поясе человека (users.tz), — сайт только рисует. Каталог 08, «Итоги задач».
//
// Правила счёта:
// - «сделано» — status = done, по дню и часу done_at в поясе человека. Ставшая планом (planned), «не буду» (failed), сбежал
//   (dodged), корзина (deleted, cancelled) и стёртые (purged) — не сделаны. Сделанная без done_at (старый импорт) в счёт по дням,
//   месяцам и плиткам не входит.
// - «добавлено» — задачи, что есть в задачах (open, done, failed, dodged; ADDED_STATUSES), по дню created_at. Корзина (deleted,
//   cancelled) и стёртые (purged) — нет: так ответ горничной, отменённый «Отменить» (строка остаётся deleted), не считается.
//   Ставшая планом (planned) — тоже нет: она живёт планом, а если план снова стал задачей (POST /api/events/:id/task), новая
//   строка считается одна, в день переделки, — одно дело не идёт дважды. «Первая задача» (first) — тоже по этим строкам.
// - время суток (по часу done_at): утро 5:00–11:59, день 12:00–16:59, вечер 17:00–22:59, ночь 23:00–4:59.
// - неделя — с понедельника; «Неделя за неделей» — недель подряд, в каждой хотя бы одна сделанная; текущая неделя без сделанных
//   серию не обрывает, её просто не считают (как серии привычек).
// - «От записи до дела» — календарных дней от дня записи до дня отметки (daysBetween, решение 70), по всем сделанным за всё время;
//   отметка раньше записи (импорт) — 0.

/** Самый длинный отрезок дней в GET /api/tasks/stats (10 лет): from=all раньше — начинается с to − столько дней. */
export const TASK_RANGE_MAX_DAYS = 3660;
/** Сколько месяцев в «Добавлено и сделано по месяцам» (с текущим; «6 мес» — последние шесть из них). */
export const TASK_STAT_MONTHS = 12;
/** Календарь закрытий — столько недель (с понедельника, последняя — текущая). */
export const TASK_CALENDAR_WEEKS = 26;
/** Статусы задач, что считаются в «добавлено» (см. правила счёта выше). */
export const ADDED_STATUSES = ["open", "done", "failed", "dodged"];
/** Таблица «Все задачи» — не больше стольких строк (свежие по записи первыми); больше — more: true. */
export const TASK_LIST_MAX = 5000;

export type Daypart = "morning" | "day" | "evening" | "night";
/** Часть суток по местному часу: утро 5–12, день 12–17, вечер 17–23, ночь 23–5. */
export function daypartOf(hour: number): Daypart {
  return hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 17 ? "day" : hour >= 17 && hour < 23 ? "evening" : "night";
}

/** Понедельник недели дня key (ГГГГ-ММ-ДД). */
export function weekStart(key: string): string {
  return addDays(key, -((weekdayOf(key) + 6) % 7));
}

/** Медиана (обычное значение): у чётного числа — среднее двух средних. Пусто — null. */
export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), h = Math.floor(s.length / 2);
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}

/** Месяц ГГГГ-ММ со сдвигом на n месяцев. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** Колонка «Добавлена»: «сегодня», «вчера», «28 ноя · 8 дней назад» (другой год — «28 ноя 2025 · 373 дня назад»).
 *  added_date_text — только дата («5 дек»), age_days — календарных дней с записи (daysBetween). */
export function addedLabel(addedDay: string, today: string): { age_days: number; added_text: string; added_date_text: string } {
  const age = Math.max(0, daysBetween(addedDay, today));
  const date = shortDay(addedDay) + (addedDay.slice(0, 4) !== today.slice(0, 4) ? ` ${addedDay.slice(0, 4)}` : "");
  const text = age === 0 ? "сегодня" : age === 1 ? "вчера" : `${date} · ${age} ${plural(age, "день", "дня", "дней")} назад`;
  return { age_days: age, added_text: text, added_date_text: date };
}

/** Местный день момента ISO; кривая дата (старый импорт) — null. */
export function localDay(iso: string | null, tz: string): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : dayKey(at, tz);
}

export interface TaskStats {
  /** Сегодня у человека (его пояс). */
  today: string;
  /** Отрезок дней, по которому считаны days, weekdays, dayparts, categories и range (from=all — с первой задачи). */
  from: string;
  to: string;
  /** Первая запись или более ранняя ручная отметка выполнения (null — задач нет). */
  first: string | null;
  /** TASK_STAT_MONTHS месяцев, от старого к текущему (последний — текущий, идёт): сделано и добавлено. Месяц раньше first — нули. */
  months: { month: string; done: number; added: number }[];
  /** Каждый день from..to: сделано и добавлено. */
  days: { day: string; done: number; added: number }[];
  /** Сделано на отрезке по дням недели: [пн, вт, ср, чт, пт, сб, вс]. */
  weekdays: number[];
  /** Сделано на отрезке по времени суток (daypartOf). */
  dayparts: Record<Daypart, number>;
  /** Сделано на отрезке по категориям, больше — выше; name '' — без категории. */
  categories: { name: string; done: number }[];
  /** Итог отрезка: сделано, добавлено и сколько из добавленных на отрезке сейчас открыто. */
  range: { done: number; added: number; addedOpen: number };
  kpis: {
    /** Открытых задач сейчас и из них просроченных (срок раньше сегодня). */
    open: number;
    overdue: number;
    /** Текущий и прошлый месяц (ГГГГ-ММ) и сделано в них. */
    month: string;
    doneThisMonth: number;
    prevMonth: string;
    donePrevMonth: number;
    /** «От записи до дела»: среднее (до десятых) и медиана календарных дней по n сделанным; n = 0 — null. */
    avgDays: number | null;
    medianDays: number | null;
    n: number;
    /** «Неделя за неделей»: недель подряд со сделанной задачей; weekCounted — текущая неделя уже в счёте (в ней есть сделанная). */
    weekStreak: number;
    weekCounted: boolean;
  };
  /** Календарь закрытий: TASK_CALENDAR_WEEKS недель с понедельника from по сегодня; days — каждый день from..today. */
  calendar: { from: string; to: string; days: { day: string; done: number }[] };
}

type StatRow = Pick<TaskRow, "id" | "status" | "category" | "due_date" | "created_at" | "done_at" | "done_day">;

/** Итоги задач по строкам задач человека (Store.taskStatRows). from/to — местные дни, from ≤ to. */
export function taskStatsOf(rows: StatRow[], tz: string, today: string, from: string | "all", to: string): TaskStats {
  const created = rows.filter((r) => ADDED_STATUSES.includes(r.status)).map((r) => ({ r, day: localDay(r.created_at, tz) }));
  const first = created.reduce<string | null>((m, { day, r }) => {
    const marked = r.status === "done" && r.done_at && r.done_day;
    const earliest = marked && (!day || marked < day) ? marked : day;
    return earliest && (!m || earliest < m) ? earliest : m;
  }, null);
  let start = from === "all" ? first ?? to : from;
  if (start > to) start = to;
  if (daysBetween(start, to) > TASK_RANGE_MAX_DAYS) start = addDays(to, -TASK_RANGE_MAX_DAYS);

  const done = rows
    .filter((r) => r.status === "done" && r.done_at)
    .map((r) => {
      const at = new Date(r.done_at!);
      if (Number.isNaN(at.getTime())) return null;
      const p = localParts(at, tz);
      return { r, day: r.done_day ?? dayKey(at, tz), hour: p.hh, added: localDay(r.created_at, tz) };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  // Месяцы.
  const curMonth = today.slice(0, 7), prevMonth = addMonths(curMonth, -1);
  const months = Array.from({ length: TASK_STAT_MONTHS }, (_, i) => ({ month: addMonths(curMonth, i - TASK_STAT_MONTHS + 1), done: 0, added: 0 }));
  const monthAt = new Map(months.map((m) => [m.month, m]));
  for (const x of created) if (x.day) { const m = monthAt.get(x.day.slice(0, 7)); if (m) m.added++; }
  for (const x of done) { const m = monthAt.get(x.day.slice(0, 7)); if (m) m.done++; }

  // Дни отрезка и всё, что считается по нему.
  const days: TaskStats["days"] = [];
  for (let d = start; d <= to; d = addDays(d, 1)) days.push({ day: d, done: 0, added: 0 });
  const dayAt = new Map(days.map((d) => [d.day, d]));
  const inRange = (d: string | null) => d !== null && d >= start && d <= to;
  const weekdays = [0, 0, 0, 0, 0, 0, 0];
  const dayparts: Record<Daypart, number> = { morning: 0, day: 0, evening: 0, night: 0 };
  const cats = new Map<string, number>();
  const range = { done: 0, added: 0, addedOpen: 0 };
  for (const x of created) {
    if (!inRange(x.day)) continue;
    dayAt.get(x.day!)!.added++;
    range.added++;
    if (x.r.status === "open") range.addedOpen++;
  }
  for (const x of done) {
    if (!inRange(x.day)) continue;
    dayAt.get(x.day)!.done++;
    range.done++;
    weekdays[(weekdayOf(x.day) + 6) % 7]++;
    if (!x.r.done_day) dayparts[daypartOf(x.hour)]++;
    const c = x.r.category.trim();
    cats.set(c, (cats.get(c) ?? 0) + 1);
  }
  const categories = [...cats].map(([name, n]) => ({ name, done: n })).sort((a, b) => b.done - a.done || a.name.localeCompare(b.name));

  // Плитки.
  const open = rows.filter((r) => r.status === "open");
  const spans = done.filter((x) => x.added).map((x) => Math.max(0, daysBetween(x.added!, x.day)));
  const avg = spans.length ? Math.round((spans.reduce((s, v) => s + v, 0) / spans.length) * 10) / 10 : null;
  const weeks = new Set(done.map((x) => weekStart(x.day)));
  const thisWeek = weekStart(today);
  const weekCounted = weeks.has(thisWeek);
  let streak = 0;
  for (let w = weekCounted ? thisWeek : addDays(thisWeek, -7); weeks.has(w); w = addDays(w, -7)) streak++;

  // Календарь закрытий.
  const calFrom = addDays(thisWeek, -7 * (TASK_CALENDAR_WEEKS - 1));
  const calendar: TaskStats["calendar"] = { from: calFrom, to: today, days: [] };
  for (let d = calFrom; d <= today; d = addDays(d, 1)) calendar.days.push({ day: d, done: 0 });
  const calAt = new Map(calendar.days.map((d) => [d.day, d]));
  for (const x of done) { const c = calAt.get(x.day); if (c) c.done++; }

  return {
    today, from: start, to, first, months, days, weekdays, dayparts, categories, range,
    kpis: {
      open: open.length,
      overdue: open.filter((r) => r.due_date !== null && r.due_date < today).length,
      month: curMonth, doneThisMonth: monthAt.get(curMonth)!.done,
      prevMonth, donePrevMonth: monthAt.get(prevMonth)!.done,
      avgDays: avg, medianDays: median(spans), n: spans.length,
      weekStreak: streak, weekCounted,
    },
    calendar,
  };
}

/** GET /api/tasks/stats: итоги задач человека u на отрезке from..to (местные дни). */
export async function taskStats(store: Store, u: User, today: string, from: string | "all", to: string): Promise<TaskStats> {
  return taskStatsOf(await store.taskStatRows(u.id), u.tz, today, from, to);
}
