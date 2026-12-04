import type { TaskRow } from "./types";

// Правила списка задач, общие с виджетом ПК (ревью К-05, 04.12.2026): без React, чтобы web/test/same-rules.test.ts сверял их
// с desktop/renderer/widget.js и сервером. Экраны берут их через taskdone.tsx.

/** Задача со сроком дальше стольких дней «спит»: в списке «Сегодня» её нет, пока срок не подойдёт. Одно число на сайт; то же —
 *  TASK_WAKE виджета и LIST_WAKE сервера (server/src/pipeline.ts). */
export const TASK_WAKE = 7;

/** Порядок задач — как в виджете (desktop/renderer/widget.js, taskOrder), кроме одного шага: расставленные перетаскиванием (pos) —
 *  по pos ниже нерасставленных; те — просроченные (старые первыми), со сроком сегодня, дальше новые сверху. В виджете между
 *  просроченными и «сегодня» ещё «только что проснувшиеся» (wokeFresh — 6 с анимации после пробуждения дальней задачи, это знает
 *  только виджет); на сайте этого шага нет, в остальном порядок тот же. Перетаскивания на сайте нет. */
export function taskListOrder(tasks: TaskRow[], day: string): TaskRow[] {
  const over = (t: TaskRow) => (t.due_date !== null && t.due_date < day ? 1 : 0);
  return [...tasks].sort((a, b) => {
    const pa = a.pos ?? null, pb = b.pos ?? null;
    if (pa !== null || pb !== null) return pa === null ? -1 : pb === null ? 1 : pa - pb || b.id - a.id;
    return over(b) - over(a) || (over(a) ? a.due_date!.localeCompare(b.due_date!) : 0)
      || Number(b.due_date === day) - Number(a.due_date === day) || b.id - a.id;
  });
}
