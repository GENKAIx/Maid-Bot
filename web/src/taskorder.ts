import { parts } from "./format";
import type { TaskRow } from "./types";

// Правила списка задач, общие с виджетом ПК и сервером (ревью К-05, 04–05.12.2026): без React, чтобы web/test/same-rules.test.ts
// сверял их с desktop/renderer/widget.js и server/src/taskorder.ts. Экраны берут их через taskdone.tsx.
// Шаг 2 К-05: /api/today отдаёт готовыми место задачи (rank) и подписи (due_text, wake_text) — их и показываем. Свои правила
// здесь — запасной путь: старый сервер без этих полей и /api/tasks («Планы»), где их нет.

/** Задача со сроком дальше стольких дней «спит»: в списке «Сегодня» её нет, пока срок не подойдёт. Одно число на сайт; то же —
 *  TASK_WAKE виджета и LIST_WAKE сервера (server/src/pipeline.ts); сервер шлёт его в /api/today (task_wake). */
export const TASK_WAKE = 7;

const WD_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const MONTH_SHORT = ["янв", "февр", "марта", "апр", "мая", "июня", "июля", "авг", "сент", "окт", "нояб", "дек"];

/** Дней от a до b (ключи «ГГГГ-ММ-ДД»). */
export const daysFrom = (a: string, b: string) => Math.round((parts(b).date.getTime() - parts(a).date.getTime()) / 864e5);

/** Порядок задач по правилам — как server/src/taskorder.ts taskOrder и виджет (desktop/renderer/widget.js, taskOrder), кроме
 *  одного шага виджета: между просроченными и «сегодня» у него ещё «только что проснувшиеся» (wokeFresh — 6 с анимации, это знает
 *  только виджет). Расставленные перетаскиванием (pos) — по pos ниже нерасставленных; те — просроченные (старые первыми), со
 *  сроком сегодня, дальше новые сверху. */
export function taskRuleOrder<T extends TaskRow>(tasks: T[], day: string): T[] {
  const over = (t: TaskRow) => (t.due_date !== null && t.due_date < day ? 1 : 0);
  return [...tasks].sort((a, b) => {
    const pa = a.pos ?? null, pb = b.pos ?? null;
    if (pa !== null || pb !== null) return pa === null ? -1 : pb === null ? 1 : pa - pb || b.id - a.id;
    return over(b) - over(a) || (over(a) ? a.due_date!.localeCompare(b.due_date!) : 0)
      || Number(b.due_date === day) - Number(a.due_date === day) || b.id - a.id;
  });
}

/** Порядок списка задач: место с сервера (rank), если оно есть у каждой; иначе — по правилам (taskRuleOrder). Сайт задачи у себя
 *  не переставляет (отмеченная остаётся зачёркнутой до ответа сервера), поэтому порядок с сервера всегда свежий. */
export function taskListOrder(tasks: TaskRow[], day: string): TaskRow[] {
  if (tasks.length && tasks.every((t) => Number.isInteger(t.rank))) return [...tasks].sort((a, b) => a.rank! - b.rank!);
  return taskRuleOrder(tasks, day);
}

/** Метка срока справа в строке: «вчера», «сегодня», «завтра», день недели в пределах недели, дальше — «12 нояб». */
export function dueLabel(due: string, day: string): string {
  const n = daysFrom(day, due);
  const [, m, d] = due.split("-").map(Number);
  if (n < -1) return `${d} ${MONTH_SHORT[m - 1]}` + (due.slice(0, 4) === day.slice(0, 4) ? "" : " " + due.slice(0, 4));
  return n === -1 ? "вчера" : n === 0 ? "сегодня" : n === 1 ? "завтра"
    : n > 1 && n < 7 ? WD_SHORT[parts(due).date.getDay()] : `${d} ${MONTH_SHORT[m - 1]}`;
}

/** Метка срока задачи: готовая с сервера (due_text), иначе своя (dueLabel). */
export const taskDueText = (t: TaskRow, day: string) => t.due_text ?? (t.due_date ? dueLabel(t.due_date, day) : "");
