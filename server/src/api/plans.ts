import { z } from "zod";
import { TRASH_DAYS } from "../pipeline.ts";
import { RepeatSpec, habitScheduleOf, setRepeat, specOf } from "../repeat.ts";
import { planEventReminders } from "../scheduler.ts";
import { addDays, isTime } from "../time.ts";
import { HttpError, readJson, parseBody, Day, norm } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";

// Планы и задачи: открытые задачи, корзина, поиск, новые и правка, превращения, копии, повтор.

/** Открытые задачи, корзина, поиск по задачам и планам, «Удалить навсегда». */
export async function trashRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, q, m, u, today } = r;
  const { store } = c;
  if (m === "GET" && p === "/api/tasks") return store.openTasks(u.id);
  // Корзина: удалённые и отменённые задачи и планы за TRASH_DAYS дней. Вернуть — POST /api/tasks/:id {status:"open"}
  // или POST /api/events/:id {status:"active"} (как «↩ Вернуть» после удаления).
  if (m === "GET" && p === "/api/trash") {
    const since = new Date(Date.now() - TRASH_DAYS * 86_400_000).toISOString();
    return { days: TRASH_DAYS, tasks: await store.trashTasks(u.id, since), events: await store.trashEvents(u.id, since), notes: await store.trashNotes(u.id, since), dates: await store.trashDates(u.id, since) };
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
    const b = parseBody(z.object({ all: z.literal(true).optional(), tasks: Ids.optional(), events: Ids.optional(), notes: Ids.optional(), dates: Ids.optional() }), await readJson(req));
    if (!b.all && !b.tasks && !b.events && !b.notes && !b.dates) throw new HttpError(400, "нужно all, tasks, events, notes или dates");
    const since = new Date(Date.now() - TRASH_DAYS * 86_400_000).toISOString();
    return store.purgeTrash(u.id, since, b.all ? undefined : { tasks: b.tasks ?? [], events: b.events ?? [], notes: b.notes ?? [], dates: b.dates ?? [] });
  }
  return NEXT;
}

/** Планы и задачи: список, новые, порядок, правка, превращения, копии, повтор, «Сделать привычкой». */
export async function plansRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, q, m, u, today } = r;
  const { store, pipeline } = c;
  if (m === "GET" && p === "/api/events") return store.eventsBetween(u.id, q("from") ?? today, q("to") ?? addDays(today, 30));
  // Новая задача строкой «+ Новая задача» на «Сегодня»: название как есть, без разбора моделью. Отменяется («↩ Отменить»).
  if (m === "POST" && p === "/api/tasks") {
    const b = parseBody(z.object({ title: z.string().trim().min(1).max(200), due_date: Day.nullable().optional() }), await readJson(req));
    let id = 0;
    const undo = await pipeline.manual(u, `＋ ${b.title}`, async (log) => {
      id = await store.addTask({ user_id: u.id, title: b.title, priority: "normal", category: "", due_date: b.due_date ?? null, notes: "", message_id: null });
      await log("tasks", id, { status: "deleted" });
    });
    return { ...(await store.task(id)), undo };
  }
  // Новый план кнопкой «+ план на день» в панели планов виджета: название как есть, день, время (если задали). Отменяется («↩ Отменить»).
  if (m === "POST" && p === "/api/events") {
    const Time = z.string().refine(isTime, "время ЧЧ:ММ");
    const b = parseBody(z.object({
      title: z.string().trim().min(1).max(200), date: Day.optional(), time: Time.nullable().optional(), end_time: Time.nullable().optional(),
    }), await readJson(req));
    if (b.end_time && !b.time) throw new HttpError(400, "end_time — только вместе с time");
    if (b.time && b.end_time && b.end_time <= b.time) throw new HttpError(400, "конец раньше начала");
    let id = 0;
    const undo = await pipeline.manual(u, `＋ ${b.title}`, async (log) => {
      id = await store.addEvent({
        user_id: u.id, title: b.title, date_iso: b.date ?? today, time: b.time ?? null, end_time: b.time ? b.end_time ?? null : null,
        details: "", domain: "life", message_id: null,
      });
      await log("events", id, { status: "deleted" });
      await planEventReminders(store, u, (await store.event(id))!, new Date());
    });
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
    // обе закрывают задачу невыполненной; deleted — удалить задачу (ПКМ или × на карточке). due_date — перенос на день.
    const b = parseBody(z.object({ status: z.enum(["open", "done", "cancelled", "failed", "dodged", "deleted"]).optional(), due_date: Day.optional(), title: z.string().trim().min(1).max(200).optional() }), await readJson(req));
    const t = await store.task(Number(task[1]));
    if (!t || t.user_id !== u.id || t.status === "purged") throw new HttpError(404, "нет задачи");
    if (!b.status && !b.due_date && !b.title) throw new HttpError(400, "нужно status, due_date или title");
    // Старая кнопка или облачко (виджет, push) по задаче, которую уже убрали где-то ещё: закрыть её из корзины или из плана
    // нельзя — иначе она «воскресает» сделанной (01.12.2026, сверка синхронизации). Вернуть из корзины — status open.
    if (t.status === "planned") throw new HttpError(409, "задача уже стала планом");
    if ((t.status === "deleted" || t.status === "cancelled") && b.status && b.status !== "open" && b.status !== t.status)
      throw new HttpError(409, "задача уже удалена — вернуть её можно в «Корзине»");
    // В журнал отмены: «Отменить» (и «Вернуть» после удаления) откатывает правку мышью.
    const what = b.status === "deleted" ? "🗑" : b.status === "done" ? "✓" : b.status || b.title ? "✎" : "↪";
    const undo = await pipeline.manual(u, `${what} ${t.title}`, async (log) => {
      await log("tasks", t.id, { status: t.status, due_date: t.due_date, title: t.title });
      await store.updateTask(t.id, b);
    });
    return { ...(await store.task(t.id)), undo };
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
    const t = await store.task(Number(taskPlan[1]));
    if (!t || t.user_id !== u.id) throw new HttpError(404, "нет задачи");
    if (t.status !== "open") throw new HttpError(409, "задача уже закрыта");
    const id = await store.addEvent({
      user_id: u.id, title: t.title, date_iso: date ?? t.due_date ?? today, time: time ?? null, end_time: time ? end_time ?? null : null, details: t.notes,
      domain: "life", message_id: t.message_id,
    });
    await store.updateTask(t.id, { status: "planned" });
    await store.cancelReminders("task", t.id);
    const made = (await store.event(id))!;
    await planEventReminders(store, u, made, new Date());
    pipeline.changed(u);
    return made;
  }

  // План становится задачей (у плана убрали время в виджете): открытая задача с тем же названием на его день, план закрывается
  // статусом tasked — не «отменён» и не в корзине. Ответ — новая задача.
  const evTask = p.match(/^\/api\/events\/(\d+)\/task$/);
  if (m === "POST" && evTask) {
    const e = await store.event(Number(evTask[1]));
    if (!e || e.user_id !== u.id) throw new HttpError(404, "нет плана");
    if (e.status !== "active") throw new HttpError(409, "план уже закрыт");
    let id = 0;
    // «↩ Вернуть» откатывает: план снова в планах со своим временем, задача — в удалённые.
    const undo = await pipeline.manual(u, `↪ ${e.title}`, async (log) => {
      id = await store.addTask({
        user_id: u.id, title: e.title, priority: "normal", category: "", due_date: e.date_iso, notes: e.details ?? "", message_id: e.message_id,
      });
      await log("tasks", id, { status: "deleted" });
      await log("events", e.id, { status: e.status });
      await store.updateEvent(e.id, { status: "tasked" });
      await store.cancelReminders("event", e.id);
    });
    return { ...(await store.task(id)), undo };
  }

  // Копия задачи на другой день (ПКМ → «Копия на завтра» или перетащили с Ctrl): такая же открытая задача со сроком date.
  // На том дне уже есть открытая с тем же названием — новая не создаётся, приходит та с duplicate.
  const taskCopy = p.match(/^\/api\/tasks\/(\d+)\/copy$/);
  if (m === "POST" && taskCopy) {
    const { date } = parseBody(z.object({ date: Day }), await readJson(req));
    const t = await store.task(Number(taskCopy[1]));
    if (!t || t.user_id !== u.id) throw new HttpError(404, "нет задачи");
    const same = (await store.openTasks(u.id)).find((x) => x.title === t.title && x.due_date === date);
    if (same) return { ...same, duplicate: true };
    const id = await store.addTask({
      user_id: u.id, title: t.title, priority: t.priority, category: t.category, due_date: date, notes: t.notes, message_id: t.message_id,
    });
    pipeline.changed(u);
    return store.task(id);
  }

  // План (событие): состоялся / отменён / снова в планах — из списка планов виджета; date — перенос на день (перетащили на день в полосе);
  // time и end_time — сдвиг по времени (потянули время на карточке), end_time: null — без конца; time: null — убрать время (и конец).
  const ev = p.match(/^\/api\/events\/(\d+)$/);
  if (m === "POST" && ev) {
    const Time = z.string().refine(isTime, "время ЧЧ:ММ");
    const b = parseBody(z.object({
      status: z.enum(["active", "done", "cancelled"]).optional(),
      date: Day.optional(),
      time: Time.nullable().optional(),
      end_time: Time.nullable().optional(),
      title: z.string().trim().min(1).max(200).optional(),
      // Лист плана на сайте (Д-15): правит только то, что ещё в планах. Убрали или отметили где-то ещё, пока лист был открыт, —
      // 409, старая копия не переписывает отметку и не правит план в корзине.
      if_active: z.literal(true).optional(),
    }), await readJson(req));
    if (!b.status && !b.date && b.time === undefined && !b.title) throw new HttpError(400, "нужно status, date, time или title");
    if (b.end_time !== undefined && !b.time) throw new HttpError(400, "end_time — только вместе с time");
    if (b.time && b.end_time && b.end_time <= b.time) throw new HttpError(400, "конец раньше начала");
    const e = await store.event(Number(ev[1]));
    if (!e || e.user_id !== u.id || e.status === "purged") throw new HttpError(404, "нет плана");
    // План уже стал задачей или удалён где-то ещё — старая кнопка не отмечает его и не возвращает вторым экземпляром.
    if (e.status === "tasked") throw new HttpError(409, "план уже стал задачей");
    if (e.status === "deleted" && b.status === "done") throw new HttpError(409, "план уже удалён — вернуть его можно в «Корзине»");
    if (b.if_active && e.status !== "active") {
      throw new HttpError(409, e.status === "done" ? "план уже отмечен: состоялся" : "план уже убран — вернуть его можно в «Корзине»");
    }
    const what = b.status === "done" ? "✓" : b.status === "cancelled" ? "✕" : b.status || b.title ? "✎" : "↪";
    const undo = await pipeline.manual(u, `${what} ${e.title}`, async (log) => {
      // if_status — какой статус поставила эта правка: «Отменить» вернёт прежний, только если план всё ещё в нём (pipeline undoOne).
      await log("events", e.id, { status: e.status, date_iso: e.date_iso, time: e.time, end_time: e.end_time, title: e.title, if_status: b.status ?? e.status });
      await store.updateEvent(e.id, {
        ...(b.title ? { title: b.title } : {}),
        ...(b.status ? { status: b.status } : {}),
        ...(b.date ? { date_iso: b.date } : {}),
        ...(b.time ? { time: b.time, end_time: b.end_time ?? null } : {}),
        ...(b.time === null ? { time: null, end_time: null } : {}),
      });
      await store.cancelReminders("event", e.id);
      const now = (await store.event(e.id))!;
      if (now.status === "active") await planEventReminders(store, u, now, new Date());
    });
    return { ...(await store.event(e.id))!, undo };
  }

  // Повтор плана (ПКМ по плану в виджете → окно настройки): repeat — настройка (repeat.ts) или null — перестать повторять.
  // Ответ: dates — даты созданных копий (горничная показывает их пупырками), endless — без конца (дальше досоздаются сами).
  const evRepeat = p.match(/^\/api\/events\/(\d+)\/repeat$/);
  if (m === "POST" && evRepeat) {
    const { repeat } = parseBody(z.object({ repeat: RepeatSpec.nullable() }), await readJson(req));
    const e = await store.event(Number(evRepeat[1]));
    if (!e || e.user_id !== u.id) throw new HttpError(404, "нет плана");
    const r = await setRepeat(store, u, e, repeat, today);
    pipeline.changed(u);
    // Повтор без часа — почти привычка: виджет спросит «Сделать привычкой?» (кнопка → /habit ниже).
    return { ...r, habitOffer: !e.time && habitScheduleOf(repeat) !== null };
  }

  // «Сделать привычкой» (03.12.2026): серия плана без часа становится привычкой с теми же днями (habitDaysOf), сама серия
  // перестаёт повторяться, её занятия с сегодняшнего дня убираются (status deleted, как при отмене повтора), прошедшие остаются.
  // Повтор уже сняли или он не выражается днями недели — 409, ничего не меняется.
  const evHabit = p.match(/^\/api\/events\/(\d+)\/habit$/);
  if (m === "POST" && evHabit) {
    const e = await store.event(Number(evHabit[1]));
    if (!e || e.user_id !== u.id) throw new HttpError(404, "нет плана");
    const head = e.series != null ? await store.event(e.series) : e;
    const spec = head ? specOf(head.repeat, head.date_iso) : null;
    const sch = habitScheduleOf(spec);
    if (!head || !sch || head.status === "deleted") throw new HttpError(409, "этот план уже не повторяется по дням недели");
    const start = head.date_iso > today ? head.date_iso : today;
    // Цикл «каждые N дней» — от первого занятия серии: те же дни, что были у плана.
    const row = { title: head.title, days: sch.days, times: "[]", start_date: start, end_date: spec?.until ?? null, per_day: 1, every: sch.every, every_from: sch.every > 1 ? head.date_iso : null };
    const id = await store.addHabit({ user_id: u.id, ...row, message_id: null });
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
    const e = await store.event(Number(evCopy[1]));
    if (!e || e.user_id !== u.id) throw new HttpError(404, "нет плана");
    const same = (await store.eventsBetween(u.id, date, date)).find((x) => x.title === e.title && x.time === e.time);
    if (same) return { ...same, duplicate: true };
    const id = await store.addEvent({ user_id: u.id, title: e.title, date_iso: date, time: e.time, end_time: e.end_time, details: e.details, domain: e.domain, message_id: null });
    const made = (await store.event(id))!;
    await planEventReminders(store, u, made, new Date());
    pipeline.changed(u);
    return made;
  }
  return NEXT;
}
