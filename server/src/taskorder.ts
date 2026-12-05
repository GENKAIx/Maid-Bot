import type { TaskRow } from "./db.ts";
import { plural } from "./format.ts";
import { LIST_WAKE } from "./pipeline.ts";
import { weekdayOf } from "./time.ts";

// Порядок задач и подписи к ним — готовыми в /api/today (ревью К-05, шаг 2, 05.12.2026; каталог 01, «Одни правила в трёх
// частях»). Сайт и виджет ПК берут отсюда rank, due_text и wake_text, а свои копии правил (web/src/taskorder.ts,
// desktop/renderer/widget.js taskOrder, dueTag, dueWhen) остаются только для мгновенного отклика без сервера: перетащили строку,
// только что проснулась задача, старый сервер без этих полей. web/test/same-rules.test.ts сверяет копии с этим файлом.

/** Задача со сроком дальше стольких дней «спит» — одно число с решением 57 (LIST_WAKE). */
export const TASK_WAKE = LIST_WAKE;

const WD_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const MONTH_SHORT = ["янв", "февр", "марта", "апр", "мая", "июня", "июля", "авг", "сент", "окт", "нояб", "дек"];

/** Дней от a до b. Не time.ts daysBetween: тот сдвигает месяц на 1 (Date.UTC без «- 1») и на стыке месяцев разной длины
 *  ошибается (5 дек → 1 фев: 55 вместо 58) — см. admin-analytics.ts; здесь — как daysFrom сайта и виджета. */
const daysFrom = (a: string, b: string) => {
  const utc = (k: string) => { const [y, m, d] = k.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((utc(b) - utc(a)) / 864e5);
};

/** Порядок списка задач: расставленные перетаскиванием (pos) — по pos ниже нерасставленных; те — просроченные (старые первыми),
 *  со сроком сегодня, дальше новые сверху (id растёт с записью). */
export function taskOrder<T extends Pick<TaskRow, "id" | "due_date" | "pos">>(tasks: T[], day: string): T[] {
  const over = (t: T) => (t.due_date !== null && t.due_date < day ? 1 : 0);
  return [...tasks].sort((a, b) => {
    const pa = a.pos ?? null, pb = b.pos ?? null;
    if (pa !== null || pb !== null) return pa === null ? -1 : pb === null ? 1 : pa - pb || b.id - a.id;
    return over(b) - over(a) || (over(a) ? a.due_date!.localeCompare(b.due_date!) : 0)
      || Number(b.due_date === day) - Number(a.due_date === day) || b.id - a.id;
  });
}

/** Метка срока справа в строке: «вчера», «позавчера», «сегодня», «завтра», день недели в пределах недели, дальше — «12 нояб». */
export function dueLabel(due: string, day: string): string {
  const n = daysFrom(day, due);
  const [, m, d] = due.split("-").map(Number);
  return n === -1 ? "вчера" : n === -2 ? "позавчера" : n === 0 ? "сегодня" : n === 1 ? "завтра"
    : n > 1 && n < 7 ? WD_SHORT[weekdayOf(due)] : `${d} ${MONTH_SHORT[m - 1]}`;
}

/** Когда срок у проснувшейся задачи («⏰ через 7 дней»): «сегодня», «завтра», «через N дней». */
export function wakeWhen(due: string, day: string): string {
  const n = daysFrom(day, due);
  return n <= 0 ? "сегодня" : n === 1 ? "завтра" : `через ${n} ${plural(n, "день", "дня", "дней")}`;
}

/** Задачи для /api/today: в прежнем порядке базы, у каждой — место в списке (rank, с 0) и готовые подписи (у задачи со сроком). */
export function rankTasks<T extends Pick<TaskRow, "id" | "due_date" | "pos">>(tasks: T[], day: string) {
  const rank = new Map(taskOrder(tasks, day).map((t, i) => [t.id, i]));
  return tasks.map((t) => ({
    ...t,
    rank: rank.get(t.id)!,
    due_text: t.due_date ? dueLabel(t.due_date, day) : null,
    wake_text: t.due_date ? wakeWhen(t.due_date, day) : null,
  }));
}
