import type { TaskGroup, TaskRow } from "./types";
import { taskRuleOrder } from "./taskorder";

export const TASK_COLORS = ["Серый", "Сиреневый", "Бирюзовый", "Персиковый", "Розовый", "Голубой"];
export const TASK_STYLES = { tint: "Заливка", outline: "Рамка", plain: "Просто" };
export const LOOSE = "Без группы";
export const taskGroupColor = (color: number) => `var(--task-color-${color}, var(--muted))`;
export const groupFields = ({ title, color, style }: TaskGroup) => ({ title, color, style });

/** У группы нет отдельной сортировки задач: сохраняем ручной порядок виджета, завершённые показываем ниже. */
export function boardOrder<T extends TaskRow>(rows: T[], today: string): T[] {
  return [...taskRuleOrder(rows.filter(t => t.status === "open"), today), ...rows.filter(t => t.status !== "open")];
}

export function buckets<T extends TaskRow>(groups: TaskGroup[], rows: T[]) {
  const loose: T[] = [];
  const lists = new Map<number, T[]>([[0, loose]]);
  for (const g of groups) lists.set(g.id, []);
  for (const t of rows) (lists.get(t.group_id ?? 0) ?? loose).push(t);
  return lists;
}

/** Снимок ровно тех задач, с которыми начинали действие. Устаревший перенос отклоняет сервер. */
export const taskIds = (rows: TaskRow[]) => ({
  ids: rows.map(t => t.id),
  if_groups: rows.map(t => ({ id: t.id, group_id: t.group_id ?? null })),
});

const nameKey = (title: string) => title.trim().replace(/\s+/gu, " ").toLowerCase();
export function groupProblem(title: string, groups: TaskGroup[], current?: TaskGroup) {
  const name = nameKey(title);
  if (!name) return "Введите название группы";
  if (name === nameKey(LOOSE) || groups.some(g => g.id !== current?.id && nameKey(g.title) === name))
    return "Это название уже занято. Выберите другое.";
  return "";
}

export function reorderGroups(groups: TaskGroup[], source: number, target: number, after: boolean) {
  if (source === target || !groups.some(g => g.id === source)) return null;
  const ids = groups.map(g => g.id).filter(id => id !== source);
  const at = ids.indexOf(target);
  if (at < 0) return null;
  ids.splice(at + Number(after), 0, source);
  return ids.every((id, i) => groups[i].id === id) ? null : ids;
}

/** Перенос на границу строки. Опорная задача остаётся на месте и не должна входить в переносимый набор. */
export function beforeTask(rows: TaskRow[], taken: TaskRow[], target: number, after: boolean) {
  const ids = new Set(taken.map(t => t.id));
  const i = rows.findIndex(t => t.id === target);
  if (i < 0) return null;
  return rows.slice(i + Number(after)).find(t => t.status === "open" && !ids.has(t.id))?.id ?? null;
}
