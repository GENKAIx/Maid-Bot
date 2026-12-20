import type { TaskGroup, TaskRow } from "./types";
import { taskRuleOrder } from "./taskorder";

export const TASK_COLORS = ["Серый", "Сиреневый", "Бирюзовый", "Персиковый", "Розовый", "Голубой"];
export const TASK_STYLES = { tint: "Заливка", outline: "Рамка", plain: "Просто" };
export const LOOSE = "Без группы";
export const LOOSE_GROUP = { id: 0, title: LOOSE, color: 0 } as const;
export const taskGroupColor = (color: number) => `var(--task-color-${color}, var(--muted))`;
export const groupFields = ({ title, color, style }: TaskGroup) => ({ title, color, style });

/** Сервер сортирует по pos. До виртуальной группы стоят карточки с отрицательным pos. */
export function withLoose(groups: TaskGroup[]) {
  const cards: (TaskGroup | typeof LOOSE_GROUP)[] = groups.slice();
  cards.splice(groups.filter(g => g.pos < 0).length, 0, LOOSE_GROUP);
  return cards;
}

/** У группы нет отдельной сортировки задач: сохраняем ручной порядок виджета, завершённые показываем ниже. */
export function boardOrder<T extends TaskRow>(rows: T[], today: string): T[] {
  return [...taskRuleOrder(rows.filter(t => t.status === "open"), today), ...rows.filter(t => t.status !== "open")];
}

export function buckets<T extends TaskRow>(groups: TaskGroup[], rows: T[]) {
  const loose: T[] = [];
  const lists = new Map<number, T[]>();
  for (const g of withLoose(groups)) lists.set(g.id, g.id ? [] : loose);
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

/** Вся карточка служит целью. Переносим на её место, остальные сохраняют относительный порядок. */
export function reorderCards(cards: { id: number }[], source: number, target: number) {
  const ids = cards.map(g => g.id);
  const from = ids.indexOf(source), to = ids.indexOf(target);
  if (from < 0 || to < 0 || from === to) return null;
  ids.splice(from, 1);
  ids.splice(to, 0, source);
  return { ids, after: from < to };
}

/** Перенос на границу строки. Опорная задача остаётся на месте и не должна входить в переносимый набор. */
export function beforeTask(rows: TaskRow[], taken: TaskRow[], target: number, after: boolean) {
  const ids = new Set(taken.map(t => t.id));
  const i = rows.findIndex(t => t.id === target);
  if (i < 0) return null;
  return rows.slice(i + Number(after)).find(t => t.status === "open" && !ids.has(t.id))?.id ?? null;
}
