import type { Store, TaskRow } from "./db.ts";
import type { Assignments } from "./deedgroups.ts";
import type { Parsed } from "./parse.ts";
import { TASK_GROUP_MAX, taskGroupKey, type TaskBoardEdit } from "./taskgroups.ts";
import { groupMemory, preferredGroup, type GroupMemory } from "./groupmemory.ts";
import { groupAffinity, lookForGroup, topicOf } from "./grouptopics.ts";
import { plural } from "./format.ts";
import type { GroupIcon } from "./groupicons.ts";

type Task = Parsed["tasks"][number];
type Group = { id: number; title: string };
type Member = Pick<TaskRow, "id" | "title">;
export interface GroupOffer {
  kind: "taskGroup";
  title: string;
  icon: GroupIcon;
  color: number;
  tasks: Member[];
  declinedAt?: number;
}
const DAY = 86_400_000;
const key = (s: string) => taskGroupKey(s).replace(/ё/g, "е");
const named = (a: string, b: string) => key(a) === key(b);
const MIN = 3, MAX = 8;

/** Поле group обрабатывает только chooseGroups. Подсказка sort не имеет доступа к переносу
 * прежних дел. Если папка изменилась за время разбора, сохраняем задачу без неё. */
export async function sortNewTasks(store: Store, uid: number, tasks: Task[], shown: Group[], destinations: Assignments, alternatives?: Map<Task, number[]>) {
  await store.lockTaskBoard(uid);
  const live = await store.taskGroups(uid);
  const unchanged = (g: Group) => shown.some(prev => g.id === prev.id && g.title === prev.title);
  const memory = await groupMemory(store, uid);
  for (const t of tasks) {
    if (destinations.has(t)) continue;
    const preference = preferredGroup(memory, t.title);
    if (preference !== undefined) {
      const target = live.find(g => g.id === preference);
      if (target && unchanged(target)) destinations.set(t, target);
      continue;
    }
    const hint = t.sort?.match;
    const matches = live.filter(g => groupAffinity(t.title, g.title) || (hint && named(g.title, hint)));
    if (matches.length !== 1) {
      if (matches.length > 1 && matches.length <= 3 && matches.every(unchanged)) alternatives?.set(t, matches.map(g => g.id));
      continue;
    }
    const [target] = matches;
    const topic = topicOf(t.title), targetTopic = topicOf(target.title);
    if (topic && targetTopic && topic !== targetTopic) continue;
    if (unchanged(target)) destinations.set(t, target);
  }
  return memory;
}

function available(groups: Group[], name: string) {
  return groups.length < TASK_GROUP_MAX && !groups.some(g => named(g.title, name) || groupAffinity(name, g.title));
}

// Берём только те строки, которые действительно показывали при разборе, и задачи этой записи.
// Модель может подсказать тему и номера, но не подставить текст, назначить владельца или сама создать папку.
export function groupIdea(fresh: { id: number; task: Task }[], previous: TaskRow[], memory: GroupMemory, groups: Group[]): GroupOffer | undefined {
  const eligible = (t: Member) => preferredGroup(memory, t.title) === undefined;
  const newRows = fresh.map(({ id, task }) => ({ id, title: task.title })).filter(eligible);
  if (!newRows.length) return;
  const old = previous.filter(t => t.group_id == null && t.status === "open" && eligible(t));
  if (newRows.length + old.length < MIN) return;
  for (const { id, task } of fresh) {
    const first = newRows.find(t => t.id === id);
    if (!first || task.sort?.match || groups.some(g => groupAffinity(task.title, g.title))) continue;
    const topic = topicOf(task.title);
    const hint = task.sort?.topic?.replace(/\s+/gu, " ");
    const title = topic ?? hint;
    if (!title || !/^[\p{L}\p{N}][\p{L}\p{N} &+.,_-]{1,39}$/u.test(title)
      || /^(без группы|дела|задачи|прочее|разное|другое|важное|сегодня|завтра)$/iu.test(title) || !available(groups, title)) continue;
    const usePeers = hint && (named(hint, title) || topicOf(hint) === title);
    const peers = new Set(usePeers ? old.filter(t => task.sort?.peers?.includes(t.id)).map(t => t.id) : []);
    const suggestedTopic = topicOf(title);
    const tasks: Member[] = [first];
    for (const t of [...newRows, ...old]) {
      if (tasks.some(m => m.id === t.id || named(m.title, t.title))) continue;
      const other = topicOf(t.title);
      if (other && suggestedTopic !== other) continue;
      const sameBatch = fresh.some(row => row.id === t.id && row.task.sort?.topic && named(row.task.sort.topic, title));
      if (!groupAffinity(t.title, title) && !sameBatch && !peers.has(t.id)) continue;
      if (groups.some(g => groupAffinity(t.title, g.title))) continue;
      tasks.push({ id: t.id, title: t.title });
      if (tasks.length === MAX) break;
    }
    if (tasks.length < MIN) continue;
    const look = lookForGroup(title);
    const custom = look.icon === "folder";
    return { kind: "taskGroup", title, tasks, icon: custom ? task.sort?.icon ?? look.icon : look.icon,
      color: custom ? task.sort?.color ?? look.color : look.color };
  }
}

export function groupPreview(offer: GroupOffer) {
  const { title, icon, color, tasks } = offer;
  const detail = `${tasks.length} ${plural(tasks.length, "задача", "задачи", "задач")}`;
  return { group: { title, icon, color, titles: tasks.map(t => t.title) }, items: [{ kind: "task" as const, title, detail }] };
}

/** Под блокировкой доски, в одной транзакции с выдачей предложения. Отсчёт от показа,
 * даже если облачко закрылось само. Явный отказ дополнительно усыпляет именно эту тему. */
export async function canOffer(store: Store, uid: number, offer: GroupOffer, now = Date.now()) {
  for (const row of await store.recentGroupOffers(uid)) {
    if (now - Date.parse(row.created_at) < 7 * DAY) return false;
    const [prev] = JSON.parse(row.items) as GroupOffer[];
    if (row.status === "declined" && prev.declinedAt && now - prev.declinedAt < 30 * DAY &&
      (named(prev.title, offer.title) || groupAffinity(offer.title, prev.title)
        || offer.tasks.filter(t => prev.tasks.some(p => p.id === t.id)).length >= 2)) return false;
  }
  return true;
}

export async function currentOffer(store: Store, uid: number, offer: GroupOffer) {
  const groups = await store.taskGroups(uid);
  if (!available(groups, offer.title)) return false;
  const live = await store.groupOfferTasks(uid, offer.tasks.map(t => t.id));
  return live.length === offer.tasks.length && live.every(t => offer.tasks.some(o => o.id === t.id && o.title === t.title));
}

/** Вызывается после согласия, внутри транзакции и под блокировкой доски. Дела сохраняют
 * позиции, сроки и приоритеты. Отдельная отмена расформирует только эту папку. */
export async function createOfferedGroup(store: Store, uid: number, offer: GroupOffer) {
  const tasks = await store.lockTaskPlacements(uid, offer.tasks.map(t => t.id));
  if (!await currentOffer(store, uid, offer)) return null;
  const groups = await store.taskGroups(uid);
  const group = { title: offer.title, icon: offer.icon, color: offer.color, style: "tint" as const,
    pos: Math.max(0, (groups.at(-1)?.pos ?? -1) + 1) };
  const id = await store.addTaskGroup(uid, group);
  const edit: TaskBoardEdit = { groups: [{ before: null, after: { id, ...group } }], tasks: [] };
  for (const before of tasks.values()) {
    const after = { ...before, group_id: id };
    if (!await store.setTaskPlacement(uid, before, after)) throw new Error("Состав группы изменился");
    edit.tasks.push({ before, after });
  }
  return { id, edit };
}
