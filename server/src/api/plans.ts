import { z } from "zod";
import { TRASH_DAYS } from "../pipeline.ts";
import { RepeatSpec, freezeTemplate, habitScheduleOf, hasTemplate, headSpec, seriesTemplate, setRepeat, withTemplate } from "../repeat.ts";
import { REMIND_MAX_MIN, planEventReminders, remindText } from "../scheduler.ts";
import type { EventRow, Store, User } from "../db.ts";
import { diaryPlans } from "../diaryfate.ts";
import { addDays, isTime, zonedToUtc } from "../time.ts";
import { HttpError, readJson, parseBody, Day, norm } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";
import { trashGroup } from "./habitgroups.ts";
import { restoreTrash } from "./trash.ts";
import type { TaskBoardEdit } from "../taskgroups.ts";

// Планы и задачи: открытые задачи, корзина, поиск, новые и правка, превращения, копии, повтор.

/** Открытые задачи, корзина, поиск по задачам и планам, «Удалить навсегда». */
export async function trashRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, q, m, u, today } = r;
  const { store } = c;
  if (m === "GET" && p === "/api/tasks") return store.openTasks(u.id);
  if (m === "POST" && p === "/api/trash/restore") return restoreTrash(r, c);
  // Корзина: удалённые и отменённые задачи и планы за TRASH_DAYS дней. Вернуть — POST /api/tasks/:id {status:"open"}
  // или POST /api/events/:id {status:"active"} (как «↩ Вернуть» после удаления); привычку — POST /api/habits/:id {status:"active"}.
  if (m === "GET" && p === "/api/trash") {
    const since = new Date(Date.now() - TRASH_DAYS * 86_400_000).toISOString();
    const habits = (await store.trashHabits(u.id, since)).map((h) => ({
      id: Number(h.id), title: h.title, start_date: h.start_date, end_date: h.end_date, finished_at: h.finished_at ?? null, deleted_at: h.deleted_at!,
    }));
    // Группы привычек (шаг 60): вернуть — POST /api/habit-groups/:id {status:"active"}; habits — сколько привычек в ней было.
    return {
      days: TRASH_DAYS, tasks: await store.trashTasks(u.id, since), events: await store.trashEvents(u.id, since), notes: await store.trashNotes(u.id, since),
      dates: await store.trashDates(u.id, since), habits, habit_groups: (await store.trashHabitGroups(u.id, since)).map(trashGroup),
    };
  }
  // Поиск по задачам и планам (экран «Поиск»): все слова запроса — в названии, заметках или подробностях, без учёта регистра и «ё».
  // Ищет и в корзине (удалённое/отменённое за TRASH_DAYS дней, inTrash); удалённое навсегда (purged) и давно удалённое — нет.
  if (m === "GET" && p === "/api/search") {
    const words = norm(q("q") ?? "").split(/\s+/).filter(Boolean).slice(0, 8);
    if (!words.length) return { tasks: [], events: [], notes: [], days: TRASH_DAYS };
    const since = new Date(Date.now() - TRASH_DAYS * 86_400_000).toISOString();
    const hit = (...texts: (string | null)[]) => { const t = norm(texts.filter(Boolean).join(" ")); return words.every((w) => t.includes(w)); };
    const binned = (status: string, at: string | null) => status === "deleted" || status === "cancelled" ? (at && at >= since ? "trash" : "gone") : "";
    const tasks = (await store.allTasks(u.id))
      .filter((t) => t.status !== "purged" && hit(t.title, t.notes))
      .map((t) => ({ ...t, bin: binned(t.status, t.closed_at ?? null) }))
      .filter((t) => t.bin !== "gone")
      .sort((x, y) => (x.status === "open" ? 0 : 1) - (y.status === "open" ? 0 : 1) || y.id - x.id)
      .slice(0, 60);
    const events = (await store.allEvents(u.id))
      .filter((e) => e.status !== "purged" && e.status !== "tasked" && hit(e.title, e.details)) // ставший задачей — ищется задачей
      .map((e) => ({ ...e, bin: binned(e.status, (e as { updated_at?: string }).updated_at ?? null) }))
      .filter((e) => e.bin !== "gone")
      .sort((x, y) => (x.date_iso >= today ? 0 : 1) - (y.date_iso >= today ? 0 : 1)
        || (x.date_iso >= today ? x.date_iso.localeCompare(y.date_iso) : y.date_iso.localeCompare(x.date_iso)))
      .slice(0, 60);
    // Заметки «на потом»: по названию и пометке; лежащие на полке — первыми.
    const notes = (await store.allNotes(u.id))
      .filter((n) => n.status !== "purged" && hit(n.title, n.note))
      .map((n) => ({ ...n, bin: binned(n.status, n.closed_at) }))
      .filter((n) => n.bin !== "gone")
      .sort((x, y) => (x.status === "open" ? 0 : 1) - (y.status === "open" ? 0 : 1) || y.id - x.id)
      .slice(0, 60);
    return { tasks, events, notes, days: TRASH_DAYS };
  }
  // «Удалить навсегда» (× у строки) и «Очистить корзину» (all): из корзины пропадают, вернуть уже нельзя.
  if (m === "POST" && p === "/api/trash/purge") {
    const Ids = z.array(z.number().int().positive()).max(500);
    const b = parseBody(z.object({
      all: z.literal(true).optional(), tasks: Ids.optional(), events: Ids.optional(), notes: Ids.optional(), dates: Ids.optional(), habits: Ids.optional(),
      habit_groups: Ids.optional(),
    }), await readJson(req));
    if (!b.all && !b.tasks && !b.events && !b.notes && !b.dates && !b.habits && !b.habit_groups) throw new HttpError(400, "нужно all, tasks, events, notes, dates, habits или habit_groups");
    const since = new Date(Date.now() - TRASH_DAYS * 86_400_000).toISOString();
    return store.purgeTrash(u.id, since, b.all ? undefined : { tasks: b.tasks ?? [], events: b.events ?? [], notes: b.notes ?? [], dates: b.dates ?? [], habits: b.habits ?? [], habit_groups: b.habit_groups ?? [] });
  }
  return NEXT;
}

/** Своё напоминание плана (events.remind, лист плана на сайте): '' — по общей настройке, «off» — не напоминать, иначе как
 *  users.event_reminders — «day» и минуты до начала (не больше недели) через запятую; хранится по порядку (remindText). */
const Remind = z.string().max(100).transform((v, ctx) => {
  const t = v.trim();
  if (!t) return "";
  if (t !== "off" && !t.split(",").every((x) => x.trim() === "day" || (/^\d+$/.test(x.trim()) && Number(x.trim()) <= REMIND_MAX_MIN))) {
    ctx.addIssue({ code: "custom", message: "напоминание: day, минуты до начала (до недели) или off" });
    return z.NEVER;
  }
  return remindText(t);
});

/** Категория задачи — свободный текст (как ставит горничная при разборе), до 40 знаков; '' — без категории. */
const TaskCategory = z.string().trim().max(40);
/** Важность задачи: high — «важно» в таблице «Все задачи». */
const TaskPriority = z.enum(["high", "normal", "low"]);
/** Заметка задачи — не длиннее. */
export const TASK_NOTES_MAX = 2000;

/** Серия плана (решение 66): первый план и его копии. null — план не повторяется (повтор сняли или его не было). */
async function seriesOf(store: Store, u: User, e: EventRow): Promise<{ head: EventRow; all: EventRow[] } | null> {
  const id = e.series ?? (e.repeat ? e.id : null);
  if (id === null) return null;
  const head = id === e.id ? e : await store.event(id);
  if (!head || head.user_id !== u.id || !headSpec(head)) return null;
  return { head, all: (await store.allEvents(u.id)).filter((x) => x.id === id || x.series === id) };
}

/** Внутри транзакции создания или копирования. Если группу уже расформировали, не останется и задачи. */
async function addOpenTask(store: Store, task: Parameters<Store["addTask"]>[0], groupId?: number | null) {
  if (groupId != null) await store.lockTaskBoard(task.user_id);
  const id = await store.addTask(task);
  if (groupId != null && !await store.setTaskPlacement(task.user_id, { id, status: "open", group_id: null, pos: null }, { group_id: groupId, pos: null })) {
    throw new HttpError(404, "нет группы задач");
  }
  return id;
}

const GroupId = z.number().int().positive().max(2147483647).nullable();

/** После lockTaskBoard. Нельзя создать план в чужой или уже расформированной группе. */
async function checkEventGroup(store: Store, uid: number, id: number | null) {
  if (id !== null && !(await store.taskGroups(uid)).some(g => g.id === id)) throw new HttpError(404, "нет группы задач");
}

const SlotTime = z.string().refine(isTime, "время ЧЧ:ММ").nullable();
const EventSlot = z.object({ date_iso: Day, time: SlotTime, end_time: SlotTime });
function checkSlot(e: EventRow, slot?: z.infer<typeof EventSlot>) {
  if (slot && (slot.date_iso !== e.date_iso || slot.time !== e.time || slot.end_time !== e.end_time)) {
    throw new HttpError(409, "дата или время плана уже изменились");
  }
}

/** Сначала блокировка доски (если операция затрагивает группу), затем самой записи. */
async function lockedEvent(store: Store, uid: number, id: number, board: boolean) {
  if (board) await store.lockTaskBoard(uid);
  if (!(await store.lockEventPlacements(uid, [id])).size) throw new HttpError(404, "нет плана");
  return (await store.event(id))!;
}

/** Планы и задачи: список, новые, порядок, правка, превращения, копии, повтор, «Сделать привычкой». */
export async function plansRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, q, m, u, today } = r;
  const { store, pipeline } = c;
  // Ручная дата относится к местному календарю. Начало суток служит границей для выборок по UTC.
  function completion(day: string | undefined, status?: string) {
    if (!day) return {};
    if (status !== "done" || day > today) throw new HttpError(400, "выберите день выполнения не позже сегодняшнего");
    return { done_day: day, done_at: zonedToUtc(day, "00:00", u.tz).toISOString() };
  }
  if (m === "GET" && p === "/api/events") return store.eventsBetween(u.id, q("from") ?? today, q("to") ?? addDays(today, 30));
  // Планы и важные даты для эмодзи календаря «Дневника» (решение 86, diaryfate.ts diaryPlans): по умолчанию — этот месяц.
  if (m === "GET" && p === "/api/diary/plans") {
    const from = q("from") ?? `${today.slice(0, 7)}-01`, to = q("to") ?? `${today.slice(0, 7)}-31`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new HttpError(400, "from и to — ГГГГ-ММ-ДД");
    return diaryPlans(store, u.id, from, to);
  }
  // Новая задача строкой «+ Новая задача» на «Сегодня» и в таблице «Все задачи» сайта: название как есть, без разбора моделью.
  // Лист задачи на сайте (06.12.2026) задаёт сразу и категорию, срок, важность, заметку. Отменяется («↩ Отменить»).
  if (m === "POST" && p === "/api/tasks") {
    const b = parseBody(z.object({
      title: z.string().trim().min(1).max(200), due_date: Day.nullable().optional(),
      category: TaskCategory.optional(), priority: TaskPriority.optional(), notes: z.string().trim().max(TASK_NOTES_MAX).optional(),
      group_id: GroupId.optional(),
    }), await readJson(req));
    let id = 0;
    const undo = await store.transaction(() => pipeline.manual(u, `＋ ${b.title}`, async (log) => {
      id = await addOpenTask(store, {
        user_id: u.id, title: b.title, priority: b.priority ?? "normal", category: b.category ?? "", due_date: b.due_date ?? null, notes: b.notes ?? "",
        message_id: null,
      }, b.group_id);
      await log("tasks", id, { status: "deleted", if_group: b.group_id ?? null });
    }));
    return { ...(await store.task(id)), undo };
  }
  // Новый план кнопкой «+ план на день» в панели планов виджета: название как есть, день, время (если задали). Отменяется («↩ Отменить»).
  // Лист плана на сайте (решение 66) задаёт сразу и повтор (repeat, как POST /api/events/:id/repeat), и своё напоминание (remind):
  // «Отменить» убирает и план, и все копии его серии.
  if (m === "POST" && p === "/api/events") {
    const Time = z.string().refine(isTime, "время ЧЧ:ММ");
    const b = parseBody(z.object({
      title: z.string().trim().min(1).max(200), date: Day.optional(), time: Time.nullable().optional(), end_time: Time.nullable().optional(),
      repeat: RepeatSpec.nullable().optional(), remind: Remind.optional(), group_id: GroupId.optional(),
    }), await readJson(req));
    if (b.end_time && !b.time) throw new HttpError(400, "end_time — только вместе с time");
    if (b.time && b.end_time && b.end_time <= b.time) throw new HttpError(400, "конец раньше начала");
    let id = 0;
    const undo = await store.transaction(() => pipeline.manual(u, `＋ ${b.title}`, async (log) => {
      if (b.group_id != null) {
        await store.lockTaskBoard(u.id);
        await checkEventGroup(store, u.id, b.group_id);
      }
      id = await store.addEvent({
        user_id: u.id, title: b.title, date_iso: b.date ?? today, time: b.time ?? null, end_time: b.time ? b.end_time ?? null : null,
        details: "", domain: "life", message_id: null, remind: b.remind ?? "", group_id: b.group_id,
      });
      await log("events", id, { status: "deleted", if_group: b.group_id ?? null });
      await planEventReminders(store, u, (await store.event(id))!, new Date());
      if (b.repeat) {
        await setRepeat(store, u, (await store.event(id))!, b.repeat, today);
        for (const x of await store.allEvents(u.id)) if (x.series === id) await log("events", x.id, { status: "deleted", if_group: x.group_id ?? null });
      }
    }));
    return { ...(await store.event(id))!, undo };
  }
  // Свой порядок задач: перетащили строку в списке «Задачи» виджета — ids открытых задач сверху вниз (pos 0, 1, 2…).
  // Новые задачи (pos пусто) встают над расставленными. Без журнала отмены: порядок возвращается тем же перетаскиванием.
  if (m === "POST" && p === "/api/tasks/order") {
    const { ids } = parseBody(z.object({ ids: z.array(z.number().int().positive()).min(1).max(2000) }), await readJson(req));
    if (new Set(ids).size !== ids.length) throw new HttpError(400, "id повторяются");
    const n = await store.orderTasks(u.id, ids);
    pipeline.changed(u);
    return { ok: true, ordered: n };
  }
  const task = p.match(/^\/api\/tasks\/(\d+)$/);
  if (m === "POST" && task) {
    // Разбор хвостов в виджете: failed — «не буду делать», dodged — закрыл крестиком, не ответив (сбежал от задачи);
    // обе закрывают задачу невыполненной; deleted — удалить задачу (ПКМ или × на карточке). due_date — перенос на день,
    // null — снять срок. Лист задачи на сайте (06.12.2026) правит ещё category, priority и notes; if_status — какой статус лист
    // видел: задачу с тех пор отметили, убрали или вернули где-то ещё — 409, старая копия не переписывает чужую правку.
    const b = parseBody(z.object({
      status: z.enum(["open", "done", "cancelled", "failed", "dodged", "deleted"]).optional(), due_date: Day.nullable().optional(),
      title: z.string().trim().min(1).max(200).optional(), category: TaskCategory.optional(), priority: TaskPriority.optional(),
      notes: z.string().trim().max(TASK_NOTES_MAX).optional(), if_status: z.string().max(20).optional(),
      // Уборка списка (решение 87): «Оставить» — kept_at = сейчас (STALE.keptDays дней не попадает в отбор), false — снять.
      kept: z.boolean().optional(),
      done_day: Day.optional(), if_due: Day.nullable().optional(), if_stamp: z.string().nullable().optional(),
    }), await readJson(req));
    const { if_status: ifStatus, kept, if_due, if_stamp, ...fields } = b;
    const patch = { ...fields, ...completion(b.done_day, b.status), ...(kept !== undefined ? { kept_at: kept ? new Date().toISOString() : null } : {}) };
    return store.transaction(async () => {
      if (!(await store.lockTaskPlacements(u.id, [Number(task[1])])).size) throw new HttpError(404, "нет задачи");
      const t = await store.task(Number(task[1]));
      if (!t || t.user_id !== u.id || t.status === "purged") throw new HttpError(404, "нет задачи");
      if (!Object.keys(patch).length) throw new HttpError(400, "нужно status, due_date, title, category, priority, notes или kept");
      if (ifStatus !== undefined && ifStatus !== t.status) throw new HttpError(409, "задачу уже изменили в другом месте");
      if ((if_due !== undefined && if_due !== t.due_date) || (if_stamp !== undefined && if_stamp !== t.done_at))
        throw new HttpError(409, "срок или отметка уже изменились");
      if (b.done_day && t.status !== "open" && !(t.status === "done" && ifStatus === "done" && if_stamp !== undefined))
        throw new HttpError(409, "задачу уже закрыли");
      // Старая кнопка или облачко (виджет, push) по задаче, которую уже убрали где-то ещё: закрыть её из корзины или из плана
      // нельзя — иначе она «воскресает» сделанной (01.12.2026, сверка синхронизации). Вернуть из корзины — status open.
      if (t.status === "planned") throw new HttpError(409, "задача уже стала планом");
      if ((t.status === "deleted" || t.status === "cancelled") && b.status && b.status !== "open" && b.status !== t.status)
        throw new HttpError(409, "задача уже удалена — вернуть её можно в «Корзине»");
      // В журнал отмены: «Отменить» (и «Вернуть» после удаления) откатывает правку мышью.
      // Журнал помнит только тронутые поля (и моменты отметки, если меняется статус): отмена переименования не возвращает статус —
      // задачу, отмеченную после переименования где-то ещё, старая «Отменить» не открывает; отмена «Вернуть» возвращает прежний done_at.
      const what = b.status === "deleted" ? "🗑" : b.status === "done" ? "✓" : b.status || b.title || b.category !== undefined || b.priority || b.notes !== undefined ? "✎"
        : kept === true && b.due_date === undefined ? "📌" : kept === false && b.due_date === undefined ? "✎" : "↪"; // снять отметку — не «Оставлена»
      // «📌 Оставлена в списке: …» — в журнале видно, что это «Оставить» уборки, а не перенос.
      const label = what === "📌" ? `📌 Оставлена в списке: ${t.title}` : `${what} ${t.title}`;
      const before: Record<string, unknown> = {};
      for (const k of Object.keys(patch) as (keyof typeof patch)[]) before[k] = t[k];
      if ("kept_at" in patch) before.kept_at = t.kept_at ?? null; // отмена «Оставить» снимает отметку (null), а не пропускает поле
      if (patch.status) Object.assign(before, { done_at: t.done_at, done_day: t.done_day ?? null, closed_at: t.closed_at ?? null });
      const undo = await pipeline.manual(u, label, async (log) => {
        await store.updateTask(t.id, patch);
        if (if_stamp !== undefined) {
          const after = (await store.task(t.id))!;
          before.if_mark = [after.status, after.done_at, after.due_date];
        }
        await log("tasks", t.id, before);
      });
      return { ...(await store.task(t.id)), undo };
    });
  }

  // Задача становится планом (ПКМ по задаче в виджете → «Задать время» или «Повторять…»): план с тем же названием на её день
  // (или date), задача закрывается статусом planned. Ответ — новый план; time/end_time — сразу со временем (одним шагом),
  // иначе время и повтор виджет ставит ему следом, как обычному плану.
  const taskPlan = p.match(/^\/api\/tasks\/(\d+)\/plan$/);
  if (m === "POST" && taskPlan) {
    const Time = z.string().refine(isTime, "время ЧЧ:ММ");
    const { date, time, end_time } = parseBody(z.object({ date: Day.optional(), time: Time.optional(), end_time: Time.nullable().optional() }), await readJson(req));
    if (end_time && !time) throw new HttpError(400, "end_time — только вместе с time");
    if (time && end_time && end_time <= time) throw new HttpError(400, "конец раньше начала");
    const made = await store.transaction(async () => {
      await store.lockTaskBoard(u.id);
      const taskId = Number(taskPlan[1]);
      if (!(await store.lockTaskPlacements(u.id, [taskId])).size) throw new HttpError(404, "нет задачи");
      const t = (await store.task(taskId))!;
      if (t.status !== "open") throw new HttpError(409, "задача уже закрыта");
      const id = await store.addEvent({
        user_id: u.id, title: t.title, date_iso: date ?? t.due_date ?? today, time: time ?? null, end_time: time ? end_time ?? null : null, details: t.notes,
        domain: "life", message_id: t.message_id, group_id: t.group_id,
      });
      await store.updateTask(t.id, { status: "planned" });
      await store.cancelReminders("task", t.id);
      const event = (await store.event(id))!;
      await planEventReminders(store, u, event, new Date());
      return event;
    });
    pipeline.changed(u);
    return made;
  }

  // План становится задачей (у плана убрали время в виджете): открытая задача с тем же названием на его день, план закрывается
  // статусом tasked — не «отменён» и не в корзине. Ответ — новая задача.
  const evTask = p.match(/^\/api\/events\/(\d+)\/task$/);
  if (m === "POST" && evTask) {
    const { if_slot } = parseBody(z.object({ if_slot: EventSlot.optional() }), await readJson(req));
    return store.transaction(async () => {
      const e = await lockedEvent(store, u.id, Number(evTask[1]), true);
      if (e.status !== "active") throw new HttpError(409, "план уже закрыт");
      checkSlot(e, if_slot);
      let id = 0;
      // «↩ Вернуть» откатывает: план снова в планах со своим временем, задача — в удалённые.
      const undo = await pipeline.manual(u, `↪ ${e.title}`, async (log) => {
        id = await addOpenTask(store, {
          user_id: u.id, title: e.title, priority: "normal", category: "", due_date: e.date_iso, notes: e.details ?? "", message_id: e.message_id,
        }, e.group_id);
        await log("tasks", id, { status: "deleted", if_group: e.group_id ?? null });
        await log("events", e.id, { status: e.status, if_status: "tasked", if_task: id, if_group: e.group_id ?? null });
        await freezeTemplate(store, e, { status: "tasked" });
        await store.updateEvent(e.id, { status: "tasked" });
        await store.cancelReminders("event", e.id);
      });
      return { ...(await store.task(id)), undo };
    });
  }

  // Копия задачи на другой день (ПКМ → «Копия на завтра» или перетащили с Ctrl): такая же открытая задача со сроком date.
  // На том дне уже есть открытая с тем же названием — новая не создаётся, приходит та с duplicate.
  const taskCopy = p.match(/^\/api\/tasks\/(\d+)\/copy$/);
  if (m === "POST" && taskCopy) {
    const { date } = parseBody(z.object({ date: Day }), await readJson(req));
    const t = await store.task(Number(taskCopy[1]));
    if (!t || t.user_id !== u.id) throw new HttpError(404, "нет задачи");
    // Старое меню (сайт, виджет) по задаче, которую уже убрали или сделали планом где-то ещё, — не «воскрешает» её копией.
    if (["deleted", "cancelled", "purged", "planned"].includes(t.status)) throw new HttpError(409, "задача уже убрана — вернуть её можно в «Корзине»");
    const same = (await store.openTasks(u.id)).find((x) => x.title === t.title && x.due_date === date);
    if (same) return { ...same, duplicate: true };
    const id = await store.transaction(() => addOpenTask(store, {
      user_id: u.id, title: t.title, priority: t.priority, category: t.category, due_date: date, notes: t.notes, message_id: t.message_id,
    }, t.group_id));
    pipeline.changed(u);
    return store.task(id);
  }

  // План (событие): состоялся / отменён / снова в планах — из списка планов виджета; date — перенос на день (перетащили на день в полосе);
  // time и end_time — сдвиг по времени (потянули время на карточке), end_time: null — без конца; time: null — убрать время (и конец).
  const ev = p.match(/^\/api\/events\/(\d+)$/);
  // Один план для листа на сайте (решение 66): сам план, его повтор (spec первого плана серии, null — не повторяется) и сколько
  // занятий серии ещё впереди (active с сегодняшнего дня) — «Вся серия» правит и удаляет именно их.
  if (m === "GET" && ev) {
    const e = await store.event(Number(ev[1]));
    if (!e || e.user_id !== u.id || e.status === "purged") throw new HttpError(404, "нет плана");
    const s = await seriesOf(store, u, e);
    return {
      ...e,
      // start — начало сетки дат серии (шаблон, repeat.ts): от него лист считает, сколько раз серии осталось с этого занятия.
      head: s ? { id: s.head.id, date_iso: s.head.date_iso, status: s.head.status, start: seriesTemplate(s.head).from } : null,
      spec: s ? headSpec(s.head) : null,
      ahead: s ? s.all.filter((x) => x.status === "active" && x.date_iso >= today).length : 0,
    };
  }
  const evGroup = p.match(/^\/api\/events\/(\d+)\/group$/);
  if (m === "POST" && (ev || evGroup)) {
    const id = Number((evGroup ?? ev)![1]);
    const Time = z.string().refine(isTime, "время ЧЧ:ММ");
    const body = await readJson(req);
    if (evGroup) parseBody(z.object({ group_id: GroupId, if_group: GroupId }).strict(), body);
    const b = parseBody(z.object({
      status: z.enum(["active", "done", "cancelled"]).optional(),
      done_day: Day.optional(), if_stamp: z.string().nullable().optional(),
      date: Day.optional(),
      time: Time.nullable().optional(),
      end_time: Time.nullable().optional(),
      title: z.string().trim().min(1).max(200).optional(),
      // Своё напоминание этого занятия (лист плана на сайте, решение 66): '' — по общей настройке.
      remind: Remind.optional(),
      // Лист плана на сайте (Д-15): правит только то, что ещё в планах. Убрали или отметили где-то ещё, пока лист был открыт, —
      // 409, старая копия не переписывает отметку и не правит план в корзине.
      if_active: z.literal(true).optional(),
      // Обратная отметка с доски и из виджета не должна вернуть удалённое в другом месте.
      if_done: z.literal(true).optional(),
      // Галочка свёрнутого виджета относится к дате и времени, которые человек видел на карточке.
      if_slot: EventSlot.optional(),
      group_id: GroupId.optional(), if_group: GroupId.optional(),
    }), body);
    const fields = Boolean(b.status || b.date || b.time !== undefined || b.title || b.remind !== undefined);
    const mark = completion(b.done_day, b.status);
    if (b.if_done && ((b.status !== "active" && !b.done_day) || b.if_active)) throw new HttpError(400, "if_done только для изменения отметки");
    if (!fields && b.group_id === undefined) throw new HttpError(400, "нужно status, date, time, title, remind или group_id");
    if ((b.group_id === undefined) !== (b.if_group === undefined) || (b.group_id !== undefined && b.status)) {
      throw new HttpError(400, "перенос требует group_id и if_group без смены статуса");
    }
    if (b.end_time !== undefined && !b.time) throw new HttpError(400, "end_time — только вместе с time");
    if (b.time && b.end_time && b.end_time <= b.time) throw new HttpError(400, "конец раньше начала");
    return store.transaction(async () => {
      const e = await lockedEvent(store, u.id, id, b.group_id !== undefined);
      if (e.status === "purged") throw new HttpError(404, "нет плана");
      if (b.if_done && e.status !== "done") throw new HttpError(409, "план уже изменился в другом месте");
      if (b.if_stamp !== undefined && b.if_stamp !== e.done_at) throw new HttpError(409, "отметку уже изменили");
      if (b.done_day && e.status !== "active" && !(b.if_done && b.if_stamp !== undefined))
        throw new HttpError(409, "план уже закрыт");
      if (b.group_id !== undefined) {
        if (e.status !== "active" || e.group_id !== b.if_group) throw new HttpError(409, "план уже изменился в другом месте");
        await checkEventGroup(store, u.id, b.group_id);
        if (!fields && b.group_id === b.if_group) return { ...e, undo: null };
      }
      // План уже стал задачей или удалён где-то ещё — старая кнопка не отмечает его и не возвращает вторым экземпляром.
      if (e.status === "tasked") throw new HttpError(409, "план уже стал задачей");
      if (e.status === "deleted" && b.status === "done") throw new HttpError(409, "план уже удалён — вернуть его можно в «Корзине»");
      if (b.if_active && e.status !== "active") {
        throw new HttpError(409, e.status === "done" ? "план уже отмечен: состоялся" : "план уже убран — вернуть его можно в «Корзине»");
      }
      checkSlot(e, b.if_slot);
      const what = b.status === "done" ? "✓" : b.status === "cancelled" ? "✕" : b.status || b.title ? "✎" : "↪";
      const undo = await pipeline.manual(u, `${what} ${e.title}`, async (log) => {
        // Журнал читается в обратном порядке. Сначала отменяем перенос с блокировкой доски,
        // потом время и напоминания. if_status защищает от снятия чужой отметки.
        if (fields && b.if_stamp === undefined) await log("events", e.id, { status: e.status, ...(b.status ? { done_at: e.done_at, done_day: e.done_day } : {}), date_iso: e.date_iso, time: e.time, end_time: e.end_time, title: e.title, remind: e.remind ?? "", if_status: b.status ?? e.status });
        // Одна правка не меняет шаблон серии, даже если передвинули первое занятие.
        await freezeTemplate(store, e, { title: b.title, date_iso: b.date, time: b.time, remind: b.remind, status: b.status,
          group_id: b.group_id !== e.group_id ? b.group_id : undefined });
        if (b.group_id !== undefined && b.group_id !== e.group_id) {
          const before = { id: e.id, status: e.status, group_id: e.group_id ?? null };
          const after = { ...before, group_id: b.group_id };
          if (!await store.setEventGroup(u.id, before, b.group_id)) throw new HttpError(409, "план уже изменился в другом месте");
          const edit: TaskBoardEdit = { groups: [], tasks: [], events: [{ before, after }] };
          await log("task_groups", b.group_id ?? before.group_id!, edit);
        }
        // Перенос в группу сам по себе не должен менять даже отложенный сигнал.
        if (!fields) return;
        await store.updateEvent(e.id, {
          ...mark,
          ...(b.title ? { title: b.title } : {}),
          ...(b.remind !== undefined ? { remind: b.remind } : {}),
          ...(b.status ? { status: b.status } : {}),
          ...(b.date ? { date_iso: b.date } : {}),
          ...(b.time ? { time: b.time, end_time: b.end_time ?? null } : {}),
          ...(b.time === null ? { time: null, end_time: null } : {}),
        });
        await store.cancelReminders("event", e.id);
        const now = (await store.event(e.id))!;
        if (b.if_stamp !== undefined) await log("events", e.id, {
          if_mark: [now.status, now.done_at, now.date_iso, now.time, now.end_time],
          ...(b.status ? { status: e.status, done_at: e.done_at, done_day: e.done_day } : {}),
          ...(b.date ? { date_iso: e.date_iso } : {}),
          ...(b.time !== undefined ? { time: e.time, end_time: e.end_time } : {}),
          ...(b.title ? { title: e.title } : {}), ...(b.remind !== undefined ? { remind: e.remind } : {}),
        });
        if (now.status === "active") await planEventReminders(store, u, now, new Date());
      });
      return { ...(await store.event(e.id))!, undo };
    });
  }

  // Повтор плана (ПКМ по плану в виджете → окно настройки): repeat — настройка (repeat.ts) или null — перестать повторять.
  // Ответ: dates — даты созданных копий (горничная показывает их пупырками), endless — без конца (дальше досоздаются сами).
  const evRepeat = p.match(/^\/api\/events\/(\d+)\/repeat$/);
  if (m === "POST" && evRepeat) {
    const { repeat } = parseBody(z.object({ repeat: RepeatSpec.nullable() }), await readJson(req));
    const e = await store.event(Number(evRepeat[1]));
    if (!e || e.user_id !== u.id) throw new HttpError(404, "нет плана");
    // Старая копия (виджет, лист сайта) по плану, который уже убрали или сделали задачей, — повтор не воскрешает серию (решение 66).
    if (repeat && ["deleted", "cancelled", "tasked", "purged"].includes(e.status)) throw new HttpError(409, "план уже убран — вернуть его можно в «Корзине»");
    const r = await setRepeat(store, u, e, repeat, today);
    pipeline.changed(u);
    // Повтор без часа — почти привычка: виджет спросит «Сделать привычкой?» (кнопка → /habit ниже).
    return { ...r, habitOffer: !e.time && habitScheduleOf(repeat) !== null };
  }

  // «Вся серия» в листе плана на сайте (решение 66, 05.12.2026, как в календарях): правка или удаление всех занятий серии, что ещё
  // впереди (active с сегодняшнего дня), и этого. Прошедшие и отмеченные остаются как были (история; первое занятие серии —
  // тоже). Правка — название, время с концом, своё напоминание; они же идут в шаблон серии: с него раскладываются следующие
  // копии (repeat.ts seriesTemplate). Первое занятие в прошлом или уже отмечено — правится только шаблон, само занятие как было.
  // День — только у одного занятия (дни серии задаёт повтор). Удаление — занятия в корзину (status deleted, как при снятии
  // повтора), повтор снимается: серия больше не раскладывается, старая кнопка «Состоялся» по её занятию — 409. «Отменить»
  // возвращает всё, кроме того, что с тех пор убрали или отметили где-то ещё (if_status), и повтор — только если его с тех пор
  // не меняли (if_repeat, pipeline undoOne): иначе старая кнопка снова запустила бы серию, которую сменили в другом месте.
  const evSeries = p.match(/^\/api\/events\/(\d+)\/series$/);
  if (m === "POST" && evSeries) {
    const Time = z.string().refine(isTime, "время ЧЧ:ММ");
    const b = parseBody(z.object({
      status: z.literal("deleted").optional(),
      title: z.string().trim().min(1).max(200).optional(),
      time: Time.nullable().optional(),
      end_time: Time.nullable().optional(),
      remind: Remind.optional(),
      if_active: z.literal(true).optional(),
    }), await readJson(req));
    if (!b.status && b.title === undefined && b.time === undefined && b.remind === undefined) throw new HttpError(400, "нужно status, title, time или remind");
    if (b.status && (b.title !== undefined || b.time !== undefined || b.remind !== undefined)) throw new HttpError(400, "удаление — без правки");
    if (b.end_time !== undefined && !b.time) throw new HttpError(400, "end_time — только вместе с time");
    if (b.time && b.end_time && b.end_time <= b.time) throw new HttpError(400, "конец раньше начала");
    const e = await store.event(Number(evSeries[1]));
    if (!e || e.user_id !== u.id || e.status === "purged") throw new HttpError(404, "нет плана");
    if (b.if_active && e.status !== "active") {
      throw new HttpError(409, e.status === "done" ? "план уже отмечен: состоялся" : e.status === "tasked" ? "план уже стал задачей" : "план уже убран — вернуть его можно в «Корзине»");
    }
    const s = await seriesOf(store, u, e);
    if (!s) throw new HttpError(409, "этот план уже не повторяется");
    const targets = s.all.filter((x) => x.status === "active" && (x.date_iso >= today || x.id === e.id));
    const fields = {
      ...(b.title !== undefined ? { title: b.title } : {}),
      ...(b.time ? { time: b.time, end_time: b.end_time ?? null } : {}),
      ...(b.time === null ? { time: null, end_time: null } : {}),
      ...(b.remind !== undefined ? { remind: b.remind } : {}),
    };
    const was = (x: EventRow) => ({ status: x.status, title: x.title, time: x.time, end_time: x.end_time, remind: x.remind ?? "" });
    const headIn = targets.some((x) => x.id === s.head.id);
    const undo = await pipeline.manual(u, `${b.status ? "🗑" : "✎"} ${s.head.title} — вся серия`, async (log) => {
      for (const x of targets) {
        await log("events", x.id, { ...was(x), if_status: b.status ?? x.status });
        await store.updateEvent(x.id, b.status ? { status: b.status } : fields);
        await store.cancelReminders("event", x.id);
        const now = (await store.event(x.id))!;
        if (now.status === "active") await planEventReminders(store, u, now, new Date());
      }
      // Шаблон серии (первый план): удаление снимает повтор; правка ставится в шаблон, если первое занятие не правилось выше
      // (прошло или отмечено) или шаблон уже отдельный. Иначе первое занятие и есть шаблон — уже поправлено в цикле.
      const head = (await store.event(s.head.id))!;
      const repeat = b.status ? "" : !headIn || hasTemplate(head) ? withTemplate(head, fields) : null;
      if (repeat !== null && repeat !== head.repeat) {
        await log("events", head.id, { repeat: head.repeat, if_repeat: repeat });
        await store.updateEvent(head.id, { repeat });
      }
    });
    return { ...(await store.event(e.id))!, changed: targets.length, undo };
  }

  // «Сделать привычкой» (03.12.2026): серия плана без часа становится привычкой с теми же днями (habitDaysOf), сама серия
  // перестаёт повторяться, её занятия с сегодняшнего дня убираются (status deleted, как при отмене повтора), прошедшие остаются.
  // Повтор уже сняли или он не выражается днями недели — 409, ничего не меняется.
  const evHabit = p.match(/^\/api\/events\/(\d+)\/habit$/);
  if (m === "POST" && evHabit) {
    const e = await store.event(Number(evHabit[1]));
    if (!e || e.user_id !== u.id) throw new HttpError(404, "нет плана");
    const head = e.series != null ? await store.event(e.series) : e;
    const spec = head ? headSpec(head) : null;
    const sch = habitScheduleOf(spec);
    if (!head || !sch || head.status === "deleted") throw new HttpError(409, "этот план уже не повторяется по дням недели");
    const start = head.date_iso > today ? head.date_iso : today;
    // Цикл «каждые N дней» — от первого занятия серии: те же дни, что были у плана.
    const t = seriesTemplate(head);
    const row = { title: t.title, days: sch.days, times: "[]", start_date: start, end_date: spec?.until ?? null, per_day: 1, every: sch.every, every_from: sch.every > 1 ? t.from : null };
    // Сообщение плана переходит к привычке: превращение, а не удаление — «Итог» сообщения в дневнике остаётся без «отменено» (решение 84).
    const id = await store.addHabit({ user_id: u.id, ...row, message_id: head.message_id });
    // Прошедшие занятия серии остаются как были (история); с сегодняшнего — убираются, повтор снимается.
    let removed = 0;
    for (const x of await store.allEvents(u.id)) {
      if ((x.id !== head.id && x.series !== head.id) || x.date_iso < today || x.status !== "active") continue;
      await store.updateEvent(x.id, { status: "deleted" });
      await store.cancelReminders("event", x.id);
      removed++;
    }
    await store.updateEvent(head.id, { repeat: "" });
    pipeline.changed(u);
    return { habit: (await store.habit(id))!, removed };
  }

  // Копия плана на другой день (перетащили карточку плана на день в полосе виджета): то же время, длительность, описание.
  // На том дне уже есть такой же (название и время) — новый не создаётся, приходит тот с duplicate.
  const evCopy = p.match(/^\/api\/events\/(\d+)\/copy$/);
  if (m === "POST" && evCopy) {
    const { date } = parseBody(z.object({ date: Day }), await readJson(req));
    const made = await store.transaction(async () => {
      const e = await lockedEvent(store, u.id, Number(evCopy[1]), true);
      if (["deleted", "cancelled", "purged", "tasked"].includes(e.status)) throw new HttpError(409, "план уже убран");
      const same = (await store.eventsBetween(u.id, date, date)).find((x) => x.title === e.title && x.time === e.time);
      if (same) return { ...same, duplicate: true };
      const id = await store.addEvent({ user_id: u.id, title: e.title, date_iso: date, time: e.time, end_time: e.end_time,
        details: e.details, domain: e.domain, message_id: null, remind: e.remind ?? "", group_id: e.group_id });
      const event = (await store.event(id))!;
      await planEventReminders(store, u, event, new Date());
      return event;
    });
    if (!("duplicate" in made)) pipeline.changed(u);
    return made;
  }
  return NEXT;
}
