import type { EventPlacement, Store, TaskGroup, TaskPlacement, TaskRow } from "./db.ts";
import type { GroupIcon } from "./groupicons.ts";

// Доска задач. В журнале одна правка на весь жест. Не записываем текст, категории и сроки задач:
// при отмене меняются только места и состав, даже если за это время задачу переименовали.
export const TASK_GROUP_MAX = 100;
export const TASK_GROUP_TITLE_MAX = 80;
export const taskGroupKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
type Change<T> = { before: T; after: T };
export type TaskBoardEdit = {
  groups: Change<TaskGroup | null>[];
  tasks: Change<TaskPlacement>[];
  events?: Change<EventPlacement>[]; // у правок до шага 64 этого поля нет
  ungrouped?: Change<GroupIcon>;
};

export function sameGroup(a: TaskGroup | null, b: TaskGroup | null): boolean {
  return a === b || Boolean(a && b && a.id === b.id && a.title === b.title && a.color === b.color && a.style === b.style && a.pos === b.pos
    && (a.icon ?? "folder") === (b.icon ?? "folder"));
}

function placement(t: TaskRow): TaskPlacement {
  return { id: t.id, status: t.status, group_id: t.group_id ?? null, pos: t.pos ?? null };
}

/** ordered — открытые задачи в том же порядке, что rank из /api/today. Места других групп не трогаем.
 *  Для совместимости с общим порядком виджета переиспользуем занятые места, новые берём с конца.
 *  null оставляем у нерасставленных задач, если уже получился нужный порядок. */
export function taskDrop(ordered: TaskRow[], ids: number[], groupId: number | null, beforeId: number | null): TaskBoardEdit["tasks"] | null {
  const selected = new Set(ids);
  const scope = ordered.filter((t) => selected.has(t.id) || (t.group_id ?? null) === groupId);
  const byId = new Map(scope.map((t) => [t.id, t]));
  if (ids.some((id) => !byId.has(id))) return null;
  const list = scope.filter((t) => !selected.has(t.id));
  const index = beforeId == null ? list.length : list.findIndex((t) => t.id === beforeId);
  if (index < 0) return null;
  list.splice(index, 0, ...ids.map((id) => byId.get(id)!));
  const reorder = list.some((t, i) => t !== scope[i]);
  const slots = [...new Set(scope.flatMap((t) => t.pos == null ? [] : [t.pos]))];
  let next = ordered.reduce((v, t) => Math.max(v, (t.pos ?? -1) + 1), 0);
  const changes: TaskBoardEdit["tasks"] = [];
  for (const [i, t] of list.entries()) {
    const before = placement(t);
    const pos = reorder ? slots[i] ?? next++ : before.pos;
    if (before.group_id !== groupId || before.pos !== pos) {
      changes.push({ before, after: { ...before, pos, group_id: groupId } });
    }
  }
  return changes;
}

/** Вызывается внутри транзакции Pipeline.undo. Откатываем весь жест или ничего. Если после создания
 *  в группу положили ещё задачу, старая «Отменить» не может оставить ей ссылку на исчезнувшую группу. */
export async function undoTaskBoard(store: Store, uid: number, edit: TaskBoardEdit): Promise<boolean> {
  await store.lockTaskBoard(uid);
  if (edit.ungrouped) {
    if ((await store.user(uid))?.ungrouped_icon !== edit.ungrouped.after) return false;
    await store.updateUser(uid, { ungrouped_icon: edit.ungrouped.before });
    return true;
  }
  const current = new Map((await store.taskGroups(uid)).map((g) => [g.id, g]));
  const members = new Set(edit.tasks.map((t) => t.after.id));
  for (const { before, after } of edit.groups) {
    const id = (after ?? before)!.id;
    if (!sameGroup(current.get(id) ?? null, after)) return false;
    if (before) current.set(id, before);
    else {
      if ((await store.taskGroupMembers(uid, id)).some((t) => !members.has(t.id))) return false;
      if ((await store.eventGroupMembers(uid, id)).length) return false;
      current.delete(id);
    }
  }
  if (current.size > TASK_GROUP_MAX || new Set([...current.values()].map((g) => taskGroupKey(g.title))).size !== current.size) return false;
  const tasks = await store.lockTaskPlacements(uid, [...members]);
  for (const { before, after } of edit.tasks) {
    const t = tasks.get(after.id);
    if (!t || t.status !== after.status || t.pos !== after.pos || t.group_id !== after.group_id) return false;
    if (before.group_id != null && !current.has(before.group_id)) return false;
  }
  const events = await store.lockEventPlacements(uid, (edit.events ?? []).map(({ after }) => after.id));
  for (const { before, after } of edit.events ?? []) {
    const e = events.get(after.id);
    if (!e || e.status !== after.status || e.group_id !== after.group_id) return false;
    if (before.group_id != null && !current.has(before.group_id)) return false;
  }
  for (const { before } of edit.groups) if (before) await store.writeTaskGroup(uid, before.id, before);
  for (const { before, after } of edit.tasks) {
    if (!await store.setTaskPlacement(uid, after, before)) throw new Error("не удалось вернуть задачи на прежние места");
  }
  for (const { before, after } of edit.events ?? []) {
    if (!await store.setEventGroup(uid, after, before.group_id)) throw new Error("не удалось вернуть планы в прежние группы");
  }
  for (const { before, after } of edit.groups) if (!before) await store.writeTaskGroup(uid, after!.id, null);
  return true;
}
