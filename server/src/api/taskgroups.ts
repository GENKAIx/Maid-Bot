import { z } from "zod";
import type { TaskGroup } from "../db.ts";
import { GROUP_ICONS } from "../groupicons.ts";
import { sameGroup, taskDrop, taskGroupKey, TASK_GROUP_MAX, TASK_GROUP_TITLE_MAX, type TaskBoardEdit } from "../taskgroups.ts";
import { taskOrder } from "../taskorder.ts";
import { TASK_LIST_MAX } from "../taskstats.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";
import { HttpError, parseBody, readJson } from "./http.ts";

const Id = z.number().int().positive().max(2147483647);
const Ids = z.array(Id).max(TASK_LIST_MAX);
const Look = z.object({
  title: z.string().trim().min(1).max(TASK_GROUP_TITLE_MAX),
  icon: z.enum(GROUP_ICONS).optional(),
  color: z.number().int().min(0).max(5), style: z.enum(["tint", "outline", "plain"]),
});
const Loose = z.object({ icon: z.enum(GROUP_ICONS), if_icon: z.enum(GROUP_ICONS).optional() }).strict();
const Seen = z.array(z.object({ id: Id, group_id: Id.nullable() })).max(TASK_LIST_MAX).optional();
const NewGroup = Look.extend({
  color: Look.shape.color.default(0), style: Look.shape.style.default("tint"),
  ids: Ids.default([]), if_groups: Seen,
}).strict();
const EditGroup = z.union([
  z.object({ dissolve: z.literal(true), if_group: Look.optional() }).strict(),
  Look.partial().extend({ if_group: Look.optional() }).strict(),
]);
const Move = z.object({ ids: Ids.min(1), group_id: Id.nullable(), before_id: Id.nullable().optional(), if_groups: Seen }).strict();
// В порядке колонок 0 обозначает «Без группы». Хотя бы одна настоящая группа обязательна.
const GroupIds = z.array(z.union([Id, z.literal(0)])).min(1).max(TASK_GROUP_MAX + 1).refine(ids => ids.some(id => id > 0));
const Order = z.object({ ids: GroupIds, if_ids: GroupIds.optional() }).strict();
const stale = () => new HttpError(409, "список уже изменился в другом месте. Проверьте задачи и повторите");

function unique(ids: number[]) {
  if (new Set(ids).size !== ids.length) throw new HttpError(400, "номер повторяется");
}

function checkName(groups: TaskGroup[], title: string, except?: number) {
  const name = taskGroupKey(title);
  if (name === "без группы") throw new HttpError(400, "«Без группы» уже используется для отдельных задач");
  if (groups.some((g) => g.id !== except && taskGroupKey(g.title) === name)) throw new HttpError(409, "такое название группы уже есть");
}

/** Состав, порядок и оформление групп. Сами задачи принадлежат человеку и при расформировании сохраняются. */
export async function taskGroupRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { p, m, u, today } = r;
  const { store, pipeline } = c;
  const root = "/api/task-groups";
  if (p === root && m === "GET") return store.taskGroupViews(u, today);
  if (m !== "POST" || !/^\/api\/task-groups(?:\/(?:move|order|\d+))?$/.test(p)) return NEXT;
  const body = await readJson(r.req);
  return store.transaction(async () => {
    await store.lockTaskBoard(u.id);
    // У «Без группы» можно сменить только значок. Нулевой номер не создаёт строку в task_groups.
    if (p === root + "/0") {
      const { icon, if_icon } = parseBody(Loose, body);
      const before = (await store.user(u.id))!.ungrouped_icon ?? "folder";
      if (if_icon !== undefined && before !== if_icon) throw stale();
      if (before === icon) return { id: 0, changed: 0 };
      const edit: TaskBoardEdit = { groups: [], tasks: [], ungrouped: { before, after: icon } };
      const undo = await pipeline.manual(u, "Значок «Без группы»", async (log) => {
        await store.updateUser(u.id, { ungrouped_icon: icon });
        await log("task_groups", 0, edit);
      });
      return { id: 0, changed: 1, undo };
    }
    const groups = await store.taskGroups(u.id);
    const edit: TaskBoardEdit = { groups: [], tasks: [] };
    const getGroup = (id: number) => {
      const group = groups.find((g) => g.id === id);
      if (!group) throw new HttpError(404, "нет группы задач");
      return group;
    };
    const place = async (ids: number[], seen: z.infer<typeof Seen>, target: number | null, before: number | null) => {
      unique(ids);
      const open = taskOrder(await store.openTasks(u.id), today);
      if (seen) {
        const expected = new Map(seen.map((x) => [x.id, x.group_id]));
        if (seen.length !== ids.length || ids.some((id) => !expected.has(id))) throw new HttpError(400, "нужны группы выбранных задач");
        if (open.some((t) => expected.has(t.id) && expected.get(t.id) !== (t.group_id ?? null))) throw stale();
      }
      const changes = taskDrop(open, ids, target, before);
      if (!changes) throw stale();
      edit.tasks = changes;
    };
    let label: string, id: number;
    if (p === root) {
      const { ids, if_groups, ...look } = parseBody(NewGroup, body);
      checkName(groups, look.title);
      if (groups.length >= TASK_GROUP_MAX) throw new HttpError(409, `можно создать до ${TASK_GROUP_MAX} групп задач`);
      // Если все оставшиеся группы перед «Без группы», новая всё равно встаёт после неё.
      const group = { ...look, pos: Math.max(0, (groups.at(-1)?.pos ?? -1) + 1) };
      id = await store.addTaskGroup(u.id, group);
      edit.groups.push({ before: null, after: { id, ...group } });
      await place(ids, if_groups, id, null);
      label = `Новая группа задач · ${look.title}`;
    } else if (p === root + "/move") {
      const b = parseBody(Move, body);
      const target = b.group_id == null ? null : getGroup(b.group_id);
      await place(b.ids, b.if_groups, b.group_id, b.before_id ?? null);
      id = target?.id ?? edit.tasks.find((t) => t.before.group_id != null)?.before.group_id ?? 0;
      label = `Перенос задач · ${target?.title ?? "Без группы"}`;
    } else if (p === root + "/order") {
      const { ids, if_ids } = parseBody(Order, body);
      unique(ids);
      if (if_ids) unique(if_ids);
      // Отрицательные позиции стоят перед «Без группы», остальные — после. Старые клиенты
      // присылают только настоящие группы и не меняют число колонок слева от «Без группы».
      const loose = groups.filter(g => g.pos < 0).length;
      const nextLoose = ids.indexOf(0);
      const current = groups.map(g => g.id);
      if (nextLoose >= 0) current.splice(loose, 0, 0);
      if (ids.length !== current.length) throw stale();
      if (if_ids && (if_ids.length !== current.length || current.some((gid, i) => gid !== if_ids[i]))) throw stale();
      const ordered = ids.filter(gid => gid !== 0);
      const offset = nextLoose < 0 ? loose : nextLoose;
      for (const [i, gid] of ordered.entries()) {
        const g = getGroup(gid);
        const pos = i - offset;
        if (g.pos !== pos) edit.groups.push({ before: g, after: { ...g, pos } });
      }
      id = ordered[0];
      label = "Порядок групп задач";
    } else {
      id = Number(p.slice(root.length + 1));
      if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, "неверный номер группы");
      const g = getGroup(id);
      const { if_group, ...patch } = parseBody(EditGroup, body);
      if (if_group && !sameGroup(g, { ...g, ...if_group })) throw stale();
      if ("dissolve" in patch) {
        edit.groups.push({ before: g, after: null });
        edit.tasks = (await store.taskGroupMembers(u.id, id)).map((before) => ({ before, after: { ...before, group_id: null } }));
        edit.events = (await store.eventGroupMembers(u.id, id)).map((before) => ({ before, after: { ...before, group_id: null } }));
        label = `Группа задач расформирована · ${g.title}`;
      } else {
        if (!Object.keys(patch).length) throw new HttpError(400, "укажите название, значок, цвет или оформление группы");
        const after = { ...g, ...patch };
        checkName(groups, after.title, id);
        if (!sameGroup(g, after)) edit.groups.push({ before: g, after });
        label = `Группа задач · ${after.title}`;
      }
    }
    const changed = edit.groups.length + edit.tasks.length + (edit.events?.length ?? 0);
    if (!changed) return { id, changed };
    const undo = await pipeline.manual(u, label, async (log) => {
      for (const { before, after } of edit.tasks.sort((a, b) => a.before.id - b.before.id)) {
        if (!await store.setTaskPlacement(u.id, before, after)) throw stale();
      }
      for (const { before, after } of edit.events ?? []) {
        if (!await store.setEventGroup(u.id, before, after.group_id)) throw stale();
      }
      for (const { before, after } of edit.groups) if (before) await store.writeTaskGroup(u.id, before.id, after);
      await log("task_groups", id, edit);
    });
    return { id, changed, undo };
  });
}
