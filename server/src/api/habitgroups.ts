import { z } from "zod";
import type { HabitGroupRow, HabitRow, Store, User } from "../db.ts";
import { customIcon, GROUP_ICONS, type GroupIcon } from "../groupicons.ts";
import {
  GROUP_COLORS, GROUP_MAX, GROUP_MAX_HABITS, GROUP_REMIND, GROUP_SHOW, GROUP_TITLE_MAX, GroupError, createGroup, deleteGroup, editGroup, groupFields, groupPaused,
  groupFullLine, groupViewOf, joinGroup, pauseGroup, restoreGroup, resumeGroup, type GroupFields,
} from "../habitgroups.ts";
import { habitFinished } from "../habits.ts";
import { groupLetter, groupShutText } from "../groupletter.ts";
import { snoozeDayRefusal, snoozeOptions } from "../scheduler.ts";
import { isDayKey, isTime } from "../time.ts";
import { HttpError, readJson, parseBody, Day } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";

// Группы привычек (шаг схемы 60, habitgroups.ts): новая, правка полей, пауза, удаление и «Вернуть», порядок групп и порядок
// привычек в группе. Членство — POST /api/habits/:id { group_id } (api/habits.ts). Счёт и вид группы — GET /api/habits (groups)
// и GET /api/today (habit_groups). Всё через журнал отмены (pipeline.manual): в ответе undo.

const TimeOrEmpty = z.string().refine((v) => v === "" || isTime(v), "время ЧЧ:ММ или пусто");
/** Поля группы в теле запроса (создание и правка). late и streak_on — логические, как в GroupView. */
const Fields = {
  icon: z.enum(GROUP_ICONS).optional(),
  color: z.number().int().min(0).max(GROUP_COLORS).optional(),
  show: z.enum(GROUP_SHOW).optional(),
  remind: z.enum(GROUP_REMIND).optional(),
  time: TimeOrEmpty.optional(),
  win_from: TimeOrEmpty.optional(),
  win_to: TimeOrEmpty.optional(),
  late: z.boolean().optional(),
  streak_on: z.boolean().optional(),
  days: z.string().regex(/^[1-7]{1,7}$/, "дни недели цифрами 1–7").optional(),
  need: z.number().int().min(0).max(GROUP_MAX_HABITS).optional(),
};
const Title = z.string().trim().min(1).max(GROUP_TITLE_MAX);
type Body = { title?: string; icon?: GroupIcon; color?: number; show?: "row" | "open"; remind?: "together" | "each" | "off"; time?: string; win_from?: string; win_to?: string;
  late?: boolean; streak_on?: boolean; days?: string; need?: number };

/** Поля тела → поля базы (только присланные; логические — 1 / 0). */
function toFields(b: Body): GroupFields {
  const out: Record<string, unknown> = {};
  for (const k of ["title", "icon", "color", "show", "remind", "time", "win_from", "win_to", "days", "need"] as const) if (b[k] !== undefined) out[k] = b[k];
  if (b.late !== undefined) out.late = b.late ? 1 : 0;
  if (b.streak_on !== undefined) out.streak_on = b.streak_on ? 1 : 0;
  return out as GroupFields;
}

/** Отказ habitgroups.ts → ответ ручки: неверное поле — 400, предел и «группы больше нет» — 409 с текстом для человека. */
export async function groupHttp<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof GroupError) throw new HttpError(e.code === "bad" ? 400 : 409, e.message);
    throw e;
  }
}

export const GROUP_LIMIT_TEXT = `Групп уже ${GROUP_MAX} — больше не завести.`;
export const GROUP_FULL_TEXT = `В группе уже ${GROUP_MAX_HABITS} привычек — больше не поместится.`;
const GROUP_STALE_TEXT = "Эту группу уже поменяли в другом месте — показываю, как сейчас.";
const GROUP_TRASH_TEXT = "Группа в корзине — вернуть её можно из корзины.";

/** Группа человека для правки состава: живая и своя; иначе 404. */
export async function liveGroup(store: Store, u: Pick<User, "id">, id: number): Promise<HabitGroupRow> {
  const g = await store.habitGroup(id);
  if (!g || g.user_id !== u.id || g.status !== "active") throw new HttpError(404, "нет группы");
  return g;
}

/** В группе нет места ещё одной привычке (то же правило, что joinGroup: живые, без завершённых; h — её саму не считать) — 409. */
export async function checkRoom(store: Store, g: HabitGroupRow, today: string, h?: Pick<HabitRow, "id">) {
  const n = (await store.groupHabits(g.id)).filter((x) => x.id !== h?.id && !habitFinished(x, today)).length;
  if (n >= GROUP_MAX_HABITS) throw new HttpError(409, GROUP_FULL_TEXT);
}

/** Сколько привычек помнит удалённая группа (members) — подпись строки в корзине. */
const membersCount = (g: HabitGroupRow) => {
  try {
    const t = JSON.parse(g.members ?? "[]");
    return Array.isArray(t) ? t.length : 0;
  } catch {
    return 0;
  }
};
/** Группа в корзине: строка для GET /api/trash (habit_groups) и ответа на удаление. habits — сколько привычек в ней было. */
export const trashGroup = (g: HabitGroupRow) => ({ id: Number(g.id), title: g.title, ...customIcon(g.icon), color: Number(g.color ?? 0), habits: membersCount(g), deleted_at: g.deleted_at ?? null });

/** Новый порядок: присланные (только свои, по порядку тела) сверху, остальные — следом, как стояли. */
const reorder = (ids: number[], all: number[]) => [...ids.filter((id) => all.includes(id)), ...all.filter((id) => !ids.includes(id))];

/** Группы привычек: новая, правка (поля, пауза, удаление, «Вернуть»), порядок групп, порядок привычек в группе. */
export async function habitGroupsRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, q, m, u, today } = r;
  const { store, pipeline } = c;
  if (!p.startsWith("/api/habit-groups")) return NEXT;

  // «⏰ Позже» у письма группы (облачко виджета): GET — что можно выбрать сейчас (как у привычки, в поясе человека), POST —
  // отложить письмо (in — минут, или at — ЧЧ:ММ). Группы нет, она на паузе, не её день, напоминания не одним письмом, всё уже
  // отмечено, в письме никого не осталось («Утро: 2 из 3. Об остальных спрашиваю отдельно.»), не сегодняшний день, время прошло
  // или за 00:00 — 409 с текстом (pipeline.groupSnooze, groupletter.ts groupShutText).
  const snoozeAt = p.match(/^\/api\/habit-groups\/(\d+)\/snooze$/);
  if (snoozeAt && (m === "GET" || m === "POST")) {
    const id = Number(snoozeAt[1]);
    if (m === "GET") {
      const day = q("day") ?? today;
      if (!isDayKey(day)) throw new HttpError(400, "day: YYYY-MM-DD");
      const g = await store.habitGroup(id);
      if (!g || g.user_id !== u.id || g.status !== "active") throw new HttpError(409, "Этой группы больше нет.");
      const gone = snoozeDayRefusal(day, today);
      if (gone) throw new HttpError(409, gone);
      const l = await groupLetter(store, u, id, day);
      if (!l.open) throw new HttpError(409, groupShutText(l, `„${g.title}“`));
      return snoozeOptions(u, day, new Date());
    }
    const Time = z.string().refine(isTime, "время ЧЧ:ММ");
    const b = parseBody(
      z.object({ day: Day.optional(), in: z.number().int().min(1).max(1440).optional(), at: Time.optional() })
        .refine((x) => (x.in === undefined) !== (x.at === undefined), "нужно in (минут) или at (ЧЧ:ММ)"),
      await readJson(req),
    );
    const res = await pipeline.groupSnooze(u, id, b.day ?? today, b.in !== undefined ? { in: b.in } : { at: b.at! });
    if (!res.ok) throw new HttpError(409, res.text);
    return { text: res.text, at: res.at };
  }
  if (m !== "POST") return NEXT;

  // «Всё сделано» у письма группы (облачко виджета, сайт): отметить «сделано» всем неотмеченным привычкам группы на день
  // (pipeline.markGroup: чужую отметку не переписывает, одна запись отмены на всё нажатие). Ответ: text — что сказать, undo —
  // номер для «↩ Отменить» (null — ничего не записано: всё уже было отмечено), marked и failed — номера привычек, group — группа
  // после нажатия (GroupView). Группы нет, пауза, не её день — 409 с текстом; не записалось ничего — 500 с текстом.
  const markAll = p.match(/^\/api\/habit-groups\/(\d+)\/mark$/);
  if (markAll) {
    const b = parseBody(z.object({ day: Day.optional() }), await readJson(req));
    const day = b.day ?? today;
    const res = await pipeline.markGroup(u, Number(markAll[1]), day, "web");
    // Отказ по правилу — 409 (повтор не поможет); отметки не записались (сбой записи) — 500, как у отметки одной привычки
    // (POST /api/habits/:id/mark): виджет предложит «Повторить».
    if (!res.ok) throw new HttpError(res.failed.length ? 500 : 409, res.text);
    return { text: res.text, undo: res.undo, marked: res.marked, failed: res.failed, group: (await groupViewOf(store, u, Number(markAll[1]), { day })) ?? null };
  }

  /** Ответ о группе: живая — GroupView, в корзине — строка корзины; status и undo — всегда. */
  const answer = async (id: number, undo: number | null) => {
    const g = (await store.habitGroup(id))!;
    return g.status === "active" ? { ...(await groupViewOf(store, u, id))!, status: "active", undo } : { ...trashGroup(g), status: g.status, undo };
  };

  // Новая группа (лист «Группа»): название и, если заданы, остальные поля; habits — привычки, которые сразу кладутся в неё
  // (по порядку; правила «как у группы / свои» — по расписанию привычки, habitgroups.ts joinGroup). Одна запись отмены на всё.
  if (p === "/api/habit-groups") {
    const b = parseBody(z.object({ ...Fields, title: Title, habits: z.array(z.number().int().positive()).max(GROUP_MAX_HABITS).optional() }), await readJson(req));
    const { habits: ids = [], ...raw } = b;
    const fields = (await groupHttp(() => groupFields(toFields(raw)))) as GroupFields & { title: string };
    if (new Set(ids).size !== ids.length) throw new HttpError(400, "id повторяются");
    if ((await store.habitGroups(u.id)).length >= GROUP_MAX) throw new HttpError(409, GROUP_LIMIT_TEXT);
    for (const id of ids) {
      const h = await store.habit(id);
      if (!h || h.user_id !== u.id || h.status !== "active") throw new HttpError(404, "нет привычки");
    }
    let id = 0;
    const undo = await groupHttp(() => pipeline.manual(u, `＋ Группа «${fields.title}»`, async (log) => {
      id = await createGroup(store, u, fields, log);
      const g = (await store.habitGroup(id))!;
      for (const hid of ids) await joinGroup(store, u, (await store.habit(hid))!, g, today, { log });
    }));
    return answer(id, undo);
  }

  // Порядок групп: ids живых групп сверху вниз (pos 0, 1, 2…); не названные встают следом, как стояли; чужие и удалённые
  // пропускаются. В журнал — прежние места тех, что сдвинулись.
  if (p === "/api/habit-groups/order") {
    const { ids } = parseBody(z.object({ ids: z.array(z.number().int().positive()).min(1).max(200) }), await readJson(req));
    if (new Set(ids).size !== ids.length) throw new HttpError(400, "id повторяются");
    const live = await store.habitGroups(u.id);
    const full = reorder(ids, live.map((g) => Number(g.id)));
    const moved = live.filter((g) => g.pos == null || Number(g.pos) !== full.indexOf(Number(g.id)));
    const ordered = ids.filter((id) => full.includes(id)).length;
    if (!moved.length) return { ok: true, ordered, undo: null };
    const undo = await pipeline.manual(u, "↕ Порядок групп привычек", async (log) => {
      // if_after — место, которое ставит правка: группу с тех пор передвинули где-то ещё — старая «Отменить» её не двигает.
      for (const g of moved) await log("habit_groups", Number(g.id), { pos: g.pos ?? null, if_after: { pos: full.indexOf(Number(g.id)) } });
      await store.orderHabitGroups(u.id, full);
    });
    return { ok: true, ordered, undo };
  }

  // Порядок привычек в группе: ids сверху вниз (group_pos 0, 1, 2…); не названные — следом; чужие и не из этой группы пропускаются.
  // В журнал — прежние места (if_group: привычку с тех пор вынули или перенесли — отмена её место не трогает).
  const order = p.match(/^\/api\/habit-groups\/(\d+)\/order$/);
  if (order) {
    const { ids } = parseBody(z.object({ ids: z.array(z.number().int().positive()).min(1).max(200) }), await readJson(req));
    if (new Set(ids).size !== ids.length) throw new HttpError(400, "id повторяются");
    const g = await liveGroup(store, u, Number(order[1]));
    const rows = await store.groupHabits(g.id, { all: true });
    const full = reorder(ids, rows.map((h) => Number(h.id)));
    const moved = rows.filter((h) => h.group_pos == null || Number(h.group_pos) !== full.indexOf(Number(h.id)));
    const ordered = ids.filter((id) => full.includes(id)).length;
    if (!moved.length) return { ok: true, ordered, undo: null };
    const undo = await pipeline.manual(u, `↕ Группа «${g.title}»: порядок привычек`, async (log) => {
      for (const h of moved) await log("habits", Number(h.id), { if_group: g.id, group_pos: h.group_pos ?? null });
      await store.orderGroupHabits(u.id, g.id, full);
    });
    return { ok: true, ordered, undo };
  }

  // Правка группы (лист «Группа», корзина): поля; pause — { until: день возврата | null («пока не верну») } или false («вернуть
  // сейчас»); status deleted — удалить (в корзину на TRASH_DAYS дней, привычки остаются без группы), active — «Вернуть» из корзины
  // (состав — привычки, что живы и всё ещё без группы). if_status — какой статус видел лист: группу с тех пор удалили или вернули
  // где-то ещё — 409, старая копия её не воскрешает и не переписывает. Группу в корзине править нельзя — только вернуть.
  // «Вернуть», а живых привычек состава больше GROUP_MAX_HABITS (привычку из корзины или «Завершённых» вернули, пока группа лежала
  // в корзине): лишние остаются без группы, в ответе ungrouped: [{ id, title, text }] — привычка и строка для человека (та же,
  // что у привычки, вернувшейся в полную группу: groupFullLine); поля нет — вернулись все.
  const edit = p.match(/^\/api\/habit-groups\/(\d+)$/);
  if (edit) {
    const b = parseBody(z.object({
      ...Fields, title: Title.optional(), status: z.enum(["active", "deleted"]).optional(), if_icon: Fields.icon,
      pause: z.union([z.literal(false), z.object({ until: Day.nullable() })]).optional(), if_status: z.string().max(20).optional(),
    }), await readJson(req));
    const { status, pause, if_status: ifStatus, if_icon: ifIcon, ...raw } = b;
    const g = await store.habitGroup(Number(edit[1]));
    if (!g || g.user_id !== u.id || g.status === "purged") throw new HttpError(404, "нет группы");
    const patch = toFields(raw);
    const asked = Object.keys(patch).length > 0;
    if (!asked && status === undefined && pause === undefined) throw new HttpError(400, "нужно поле группы, pause или status");
    if (ifStatus !== undefined && ifStatus !== g.status) throw new HttpError(409, GROUP_STALE_TEXT);
    if (ifIcon !== undefined && ifIcon !== g.icon) throw new HttpError(409, GROUP_STALE_TEXT);
    if (status === "deleted") {
      if (asked || pause !== undefined) throw new HttpError(400, "удаление — отдельным запросом, без других полей");
      // Уже в корзине — ничего не делать (повтор срок корзины не сдвигает).
      if (g.status === "deleted") return answer(g.id, null);
      const undo = await groupHttp(() => pipeline.manual(u, `🗑 Группа «${g.title}»`, (log) => deleteGroup(store, u, g, today, log)));
      return answer(g.id, undo);
    }
    const restore = g.status === "deleted";
    if (restore && status !== "active") throw new HttpError(409, GROUP_TRASH_TEXT);
    if (restore && (await store.habitGroups(u.id)).length >= GROUP_MAX) throw new HttpError(409, GROUP_LIMIT_TEXT);
    const fields = asked ? await groupHttp(() => groupFields(patch, g)) : {};
    const changes = Object.entries(fields).some(([k, v]) => v !== (g as unknown as Record<string, unknown>)[k]);
    const until = pause ? pause.until : null;
    if (until !== null && until <= today) throw new HttpError(400, "pause.until: день возврата — позже сегодняшнего");
    // Уже на паузе до того же дня — ставить нечего; не на паузе — возвращать нечего.
    const pauseOn = Boolean(pause) && !(groupPaused(g, today) && (g.paused_until ?? null) === until);
    const pauseOff = pause === false && Boolean(g.paused_from || g.paused_until);
    if (!restore && !changes && !pauseOn && !pauseOff) return answer(g.id, null);
    const what = restore ? "↺" : pauseOn ? "⏸" : pauseOff ? "▶" : "✎";
    let left: Pick<HabitRow, "id" | "title">[] = [];
    const save = () => groupHttp(() => pipeline.manual(u, `${what} Группа «${g.title}»`, async (log) => {
      const cur = async () => (await store.habitGroup(g.id))!;
      if (restore) left = (await restoreGroup(store, u, g, today, log)).ungrouped;
      if (changes) await editGroup(store, u, await cur(), fields, today, log);
      if (pauseOn) await pauseGroup(store, u, await cur(), until, today, log);
      else if (pauseOff) await resumeGroup(store, u, await cur(), today, log);
    }));
    // Устаревший выбор значка из меню не должен затереть новую правку или попасть в журнал.
    const undo = fields.icon === undefined ? await save() : await store.transaction(async () => {
      await store.lockRow("habit_groups", g.id);
      const fresh = await store.habitGroup(g.id);
      if (!fresh || fresh.status !== g.status || (ifIcon !== undefined && ifIcon !== fresh.icon)) throw new HttpError(409, GROUP_STALE_TEXT);
      return save();
    });
    const ungrouped = left.map((h) => ({ id: Number(h.id), title: h.title, text: groupFullLine(h.title, g.title) }));
    return { ...(await answer(g.id, undo)), ...(ungrouped.length ? { ungrouped } : {}) };
  }
  return NEXT;
}
