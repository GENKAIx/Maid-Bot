import { addDays, parts, shortDay } from "./format";
import type { TaskItem } from "./tasksview";

type DueRow = Pick<TaskItem, "id" | "due_date" | "status">;

/** У выбранной строки помним и срок (в том числе пустой), который видели при выборе. */
export type DueSelection = Map<number, string | null>;

/** Пока идёт выбор, задачу могли закрыть, убрать или перенести в другой копии. */
export function liveSelection(selected: DueSelection, rows: DueRow[]): DueSelection {
  const live = new Map<number, string | null>();
  for (const t of rows) {
    if (t.status === "open" && selected.get(t.id) === t.due_date) live.set(t.id, t.due_date);
  }
  return live.size === selected.size ? selected : live;
}

/** Совпадающие сроки не трогаем, чтобы отмена к ним тоже не относилась. */
export function dueChange(selected: DueSelection, due_date: string | null) {
  const tasks = Array.from(selected, ([id, if_due]) => ({ id, if_due })).filter((t) => t.if_due !== due_date);
  return { tasks, due_date };
}

/** Дни по часовому поясу профиля. В четверг пятница уже есть под кнопкой «Завтра». */
export function dueChoices(today: string) {
  const toFriday = (5 - parts(today).date.getDay() + 7) % 7 || 7;
  const friday = addDays(today, toFriday);
  return [
    { date: today, title: "Сегодня" },
    { date: addDays(today, 1), title: "Завтра" },
    ...(toFriday === 1 ? [] : [{ date: friday, title: `Пт, ${shortDay(friday)}` }]),
    { date: null, title: "Без срока" },
  ];
}
