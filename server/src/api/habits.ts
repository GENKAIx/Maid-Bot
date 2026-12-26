import { z } from "zod";
import type { HabitGroupRow, HabitRow } from "../db.ts";
import { dayCount, depMarks, dropStrayMinuses, everyOf, ownOf, finishedHabits, finishPatch, habitBefore, habitFinished, habitMonth, habitRange, habitsOfDay, habitStats, markClosed, markRefusal, perDayOf, RANGE_MAX_DAYS, rangeStart, reopenPatch, seenOf } from "../habits.ts";
import { fullGroupOf, groupFullLine, groupGrid, joinGroup, leaveGroup, afterNow, syncPause, ungroupPatch } from "../habitgroups.ts";
import { habitPanel } from "../panel.ts";
import { snoozeDayRefusal, snoozeOptions } from "../scheduler.ts";
import { addDays, daysBetween, isDayKey, isTime } from "../time.ts";
import { HttpError, readJson, parseBody, Day } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";
import { checkRoom, groupHttp, liveGroup } from "./habitgroups.ts";

// Привычки: сетка месяца, статистика, отметка, «Позже», снять отметку, новая, правка.

/** Привычки: сетка, статистика, отметка, «Позже», снять отметку, новая, правка. */
export async function habitsRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, q, m, u, today } = r;
  const { store, pipeline } = c;
  /** Старая кнопка (каталог 01): день уже не такой, каким его видел человек, — 409 с текстом, отметка не переписывается. */
  async function checkSeen(h: HabitRow, day: string, seen: z.infer<typeof Seen>) {
    const now = (await store.marksOf(u.id, day, day)).find((x) => x.habit_id === h.id);
    // Одна формула с ответом /mark и полем habits_yesterday (habits.ts seenOf): минус полуночи — { skipped, 0 }.
    const was = seenOf(now, perDayOf(h));
    if (was.status !== seen.status || was.count !== seen.count) throw new HttpError(409, SEEN_TEXT);
    return now;
  }
  // Привычки: сетка месяца и отметка.
  // Сетка — месяц (month=YYYY-MM) или дни from..to (выбор «3 месяца · Год · Всё» на сайте): from=all — с начала самой ранней
  // идущей привычки (habits.ts rangeStart). Промежуток не длиннее RANGE_MAX_DAYS; month тогда — месяц to.
  if (m === "GET" && p === "/api/habits") {
    const fromQ = q("from"), toQ = q("to");
    let month: string, habits: Awaited<ReturnType<typeof habitMonth>>, span: [string, string];
    if (fromQ !== undefined || toQ !== undefined) {
      if (!toQ || !isDayKey(toQ)) throw new HttpError(400, "to: дата ГГГГ-ММ-ДД");
      if (!fromQ || (fromQ !== "all" && !isDayKey(fromQ))) throw new HttpError(400, "from: дата ГГГГ-ММ-ДД или all");
      const from = fromQ === "all" ? await rangeStart(store, u, toQ, today) : fromQ;
      if (from > toQ) throw new HttpError(400, "from позже to");
      if (daysBetween(from, toQ) > RANGE_MAX_DAYS) throw new HttpError(400, `промежуток длиннее ${RANGE_MAX_DAYS} дней`);
      month = toQ.slice(0, 7);
      habits = await habitRange(store, u, from, toQ, today);
      span = [from, toQ];
    } else {
      month = q("month") ?? today.slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(month)) throw new HttpError(400, "month: YYYY-MM");
      habits = await habitMonth(store, u, month, today);
      span = [habits[0]?.days[0]?.day ?? `${month}-01`, habits[0]?.days.at(-1)?.day ?? monthEnd(month)];
    }
    // ask — общее время вопросов из настроек: у привычки без своего времени — оно, и «ещё раз» в last, если не отмечена.
    // finished — «Завершённые» (habits.ts habitFinished): их нет в сетке, страница «История привычек» с итогом за весь срок.
    return {
      month, today: await habitsOfDay(store, u, today), habits, finished: await finishedHabits(store, u, today),
      ask: { first: u.habit_first, last: u.habit_last },
      // Группы привычек (шаг 60): настройки, счёт сегодняшнего дня (GroupView) и клетки того же промежутка, что у сетки (cells).
      // У строки привычки — group_id, group_pos, own_days, own_remind, own (свои дни и время, как в базе), in_letter.
      group_icons: true, groups: await groupGrid(store, u, span[0], span[1]),
    };
  }
  // Статистика одной привычки: год клетками, серии, процент за 30/90 дней и всё время, по дням недели и месяцам.
  const stats = p.match(/^\/api\/habits\/(\d+)\/stats$/);
  if (m === "GET" && stats) {
    const h = await store.habit(Number(stats[1]));
    if (!h || h.user_id !== u.id || gone(h)) throw new HttpError(404, "нет привычки");
    return habitStats(store, u, h, today);
  }
  // Привычка, открытая щелчком в левой панели виджета (вариант В ревью 07.12.2026): спокойный вид habitPanel(calm) с рядом
  // «Сегодня», напоминаниями и расписанием. Чужая, стёртая, в корзине и завершённая — 404: в виджете её нет, панель закрывается.
  const panelAt = p.match(/^\/api\/habits\/(\d+)\/panel$/);
  if (m === "GET" && panelAt) {
    const h = await store.habit(Number(panelAt[1]));
    if (!h || h.user_id !== u.id || h.status !== "active" || habitFinished(h, today)) throw new HttpError(404, "нет привычки");
    return { panel: await habitPanel(store, u, h.id, today, { calm: true }) };
  }
  const mark = p.match(/^\/api\/habits\/(\d+)\/mark$/);
  if (m === "POST" && mark) {
    // later — прежнее «Ещё нет» (виджеты до второго шага «Позже»): отметки нет, вопрос придёт снова (pipeline.habitLater).
    // step (шаг 42): 1 — ещё одна отметка, -1 — снять последнюю (или пропуск); вместо status. У ×N и status done — одна отметка.
    // seen — что человек видел у дня, когда нажал (кнопки панели привычки в виджете): отметили в другом месте — 409, ничего не пишем.
    const b = parseBody(z.object({
      status: z.enum(["done", "skipped", "later"]).default("done"), day: Day.optional(), step: z.union([z.literal(1), z.literal(-1)]).optional(),
      seen: Seen.optional(),
    }), await readJson(req));
    // Удалённую, завершённую (день после конца) и день до начала не отметить — сайту ошибка 409 с текстом (markRefusal), и «Ещё нет» тоже.
    const h = await store.habit(Number(mark[1]));
    const refused = h && h.user_id === u.id ? markRefusal(h, b.day ?? today) : null;
    if (refused) throw new HttpError(409, refused);
    if (b.step === undefined && b.status === "later") {
      if (h && h.user_id === u.id && b.seen) await checkSeen(h, b.day ?? today, b.seen);
      return { text: await pipeline.habitLater(u, Number(mark[1]), b.day ?? today) };
    }
    const save = () => pipeline.markHabitWeb(u, Number(mark[1]), b.day ?? today, b.step ?? (b.status as "done" | "skipped"));
    const seen = b.seen;
    const { text, undo, said } = h && h.user_id === u.id && seen ? await store.transaction(async () => {
      // Та же блокировка, что у кнопки повтора в Telegram и push. Между сверкой и записью счёт не изменится.
      await store.lockRow("habits", h.id);
      await checkSeen(h, b.day ?? today, seen);
      return save();
    }) : await save();
    // Что теперь у дня: count из need, status — закрыт ли день (null — не отмечен или отмечено не всё). undo — номер сообщения
    // отметки (null — ничего не записано): «↩» панели дел и панели привычки шлёт его в /restore (решение 80).
    const now = h && h.user_id === u.id ? (await store.marksOf(u.id, b.day ?? today, b.day ?? today)).find((x) => x.habit_id === h.id) : undefined;
    const need = h ? perDayOf(h) : 1;
    // group_line — реплика «группа закрыта» («„Утро“: 4 из 4, всё сделано.»), если эта отметка закрыла группу привычки и сегодня
    // её ещё не говорили (она же дописана к text); иначе поля нет.
    return { text, count: dayCount(now, need), need, status: markClosed(now) ? now!.status : null, undo, ...(said ? { group_line: said } : {}) };
  }
  // «↩» своей отметки (решение 80: панель дел ⏰, ряд «Вчера» панели привычки): undo — номер, который вернул наш /mark, seen — что
  // /mark ответил о дне. День с тех пор поменяли в другом месте (телефон, Telegram) — 409, ничего не пишем (каталог 01). Иначе
  // откат журнала (pipeline.undo → restoreMark): возвращается прежняя строка дня, в том числе минус полуночи.
  const restore = p.match(/^\/api\/habits\/(\d+)\/restore$/);
  if (m === "POST" && restore) {
    const b = parseBody(z.object({ day: Day.optional(), undo: z.number().int(), seen: Seen }), await readJson(req));
    const h = await store.habit(Number(restore[1]));
    if (!h || h.user_id !== u.id) throw new HttpError(404, "нет привычки");
    const day = b.day ?? today;
    const refused = markRefusal(h, day);
    if (refused) throw new HttpError(409, refused);
    const now = await checkSeen(h, day, b.seen);
    // Номер — отметка этой привычки за этот день (та же строка дня) и ещё не отменён; иначе отменять нечего. Строки дня нет —
    // наш «−1» снял последнюю отметку ×N (stepMark удалил строку): тогда журнал должен помнить строку этой привычки за этот день.
    const msg = await store.message(b.undo);
    const acts = msg && msg.user_id === u.id ? await store.actionsOf(msg.id) : [];
    const ofDay = (a: { before_json: string | null }) => {
      const was = a.before_json ? (JSON.parse(a.before_json) as { habit_id?: number; day_key?: string }) : null;
      return was?.habit_id === h.id && was.day_key === day;
    };
    const rowId = now?.id ?? acts[0]?.row_id;
    if (!acts.length || !acts.every((a) => a.tbl === "habit_marks" && a.row_id === rowId && (now || ofDay(a)))) throw new HttpError(409, "Нечего отменять.");
    // Строку с тех пор правили где-то ещё (телефон, Telegram, сайт) — пусть итог и совпал с seen, старая «↩» её не перетирает.
    if (await store.laterAction("habit_marks", rowId!, msg!.id)) throw new HttpError(409, SEEN_TEXT);
    const text = await pipeline.undo(u, msg!.id);
    const after = (await store.marksOf(u.id, day, day)).find((x) => x.habit_id === h.id);
    return { text, need: perDayOf(h), ...seenOf(after, perDayOf(h)) };
  }
  // «⏰ Позже» в виджете: GET — что можно выбрать сейчас (в поясе человека: у виджета его нет), POST — отложить вопрос.
  // Чужая, удалённая, завершённая, уже отмеченная или не сегодняшний день — 409 с текстом; POST: не позже, чем сейчас, за 00:00,
  // сегодня не по расписанию или тихая — тоже 409.
  const snoozeAt = p.match(/^\/api\/habits\/(\d+)\/snooze$/);
  if (snoozeAt && (m === "GET" || m === "POST")) {
    const id = Number(snoozeAt[1]);
    const h = await store.habit(id);
    if (m === "GET") {
      const day = q("day") ?? today;
      if (!isDayKey(day)) throw new HttpError(400, "day: YYYY-MM-DD");
      const refused = !h || h.user_id !== u.id ? "Нет такой привычки." : markRefusal(h, day);
      if (refused) throw new HttpError(409, refused);
      if ((await store.marksOf(u.id, day, day)).some((x) => x.habit_id === id && markClosed(x))) throw new HttpError(409, `${h!.title} — уже отмечено.`);
      // Вчерашний вопрос (виджет хранит его до утра) или будущий день — 409 с текстом, как у POST: виджет скажет его, а не уйдёт в /mark later.
      const gone = snoozeDayRefusal(day, today);
      if (gone) throw new HttpError(409, gone);
      return snoozeOptions(u, day, new Date());
    }
    const Time = z.string().refine(isTime, "время ЧЧ:ММ");
    const b = parseBody(
      z.object({ day: Day.optional(), in: z.number().int().min(1).max(1440).optional(), at: Time.optional() })
        .refine((x) => (x.in === undefined) !== (x.at === undefined), "нужно in (минут) или at (ЧЧ:ММ)"),
      await readJson(req),
    );
    const r = await pipeline.habitSnooze(u, id, b.day ?? today, b.in !== undefined ? { in: b.in } : { at: b.at! });
    if (!r.ok) throw new HttpError(409, r.text);
    return { text: r.text, at: r.at };
  }

  // Снять отметку дня («Сегодня» на сайте: галочку поставили по ошибке). Отменяется («↩ Отменить» вернёт отметку).
  const unmark = p.match(/^\/api\/habits\/(\d+)\/unmark$/);
  if (m === "POST" && unmark) {
    const b = parseBody(z.object({ day: Day.optional(), seen: Seen.optional() }), await readJson(req));
    const h = await store.habit(Number(unmark[1]));
    if (!h || h.user_id !== u.id) throw new HttpError(404, "нет привычки");
    // Удалённую (и в корзине) не править: снятая отметка у неё — как отметка (markRefusal).
    if (h.status !== "active") throw new HttpError(409, markRefusal(h, b.day ?? today)!);
    const day = b.day ?? today;
    if (b.seen) await checkSeen(h, day, b.seen);
    const was = (await store.marksOf(u.id, day, day)).find((x) => x.habit_id === h.id);
    if (!was) return { undo: null };
    const undo = await pipeline.manual(u, `↩ ${h.title}: отметка снята`, async (log) => {
      await store.deleteMark(was.id);
      await log("habit_marks", was.id, was);
    });
    return { undo };
  }

  // Правка привычки мышью (ПКМ в виджете, сайт): title — переименовать, quiet — без напоминаний и вечерних вопросов,
  // finish — завершить (habits.ts finishPatch: конец — сегодня, если сегодня уже отмечена, иначе вчера; уходит в «Завершённые»
  // со всеми отметками; уже завершённую — не трогает, undo null), reopen — «↺ Вернуть» из «Завершённых» (reopenPatch),
  // status stopped — удалить (в корзину на TRASH_DAYS дней: deleted_at; status active — вернуть со всеми отметками); times — время напоминаний (пусто — общее из настроек:
  // habit_first и habit_last). Всё через журнал отмены.
  // Привычка возвращается в строй (status active из корзины, reopen, срок продлили), а её группа с тех пор заполнилась
  // (GROUP_MAX_HABITS живых без неё): «Вернуть» не отказывает — привычка возвращается без группы, со своими действующими днями
  // и временем; в ответе ungrouped: { id, title, text } — из какой группы и что сказать человеку. «Отменить» вернёт её обратно в
  // корзину (в «Завершённые») с прежней группой.
  // Новая привычка из окна «+ Привычка» (03.12.2026): всё задано руками, без разбора моделью. Отменяется («↩ Отменить»).
  if (m === "POST" && p === "/api/habits") {
    const b = parseBody(z.object({
      title: z.string().trim().min(1).max(200),
      times: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "время ЧЧ:ММ")).max(4).optional(), quiet: z.boolean().optional(),
      per_day: z.number().int().min(1).max(12).optional(),
      ...HabitPlan,
      // Сразу в группу (шаг 60): оба правила — «как у группы», пока в теле нет своих дней (не как у группы) или своего времени.
      group_id: z.number().int().positive().optional(), ...Own,
    }), await readJson(req));
    const start = b.start_date ?? today;
    if (b.end_date && b.end_date < start) throw new HttpError(400, "срок раньше начала");
    const every = b.every ?? 1;
    const days = every > 1 ? "1234567" : b.days ?? "1234567";
    const row = {
      title: b.title, days, every, every_from: every > 1 && b.every_from && b.every_from !== start ? b.every_from : null, start_date: start, end_date: b.end_date ?? null,
      times: JSON.stringify([...new Set(b.times ?? [])].sort()), quiet: b.quiet ? 1 : 0, per_day: b.per_day ?? 1,
    };
    if (b.group_id === undefined && (b.own_days !== undefined || b.own_remind !== undefined)) throw new HttpError(400, OWN_NEEDS_GROUP);
    const g = b.group_id === undefined ? null : await liveGroup(store, u, b.group_id);
    let member = {};
    if (g) {
      await checkRoom(store, g, today);
      // Правило то же, что у привычки, которую кладут в группу (habitgroups.ts joinGroup): дни «как у группы», если своих не
      // задали или они те же; напоминания «как у группы», если своего времени нет и она не «без напоминаний».
      const ownDays = b.own_days ?? (every > 1 || (b.days !== undefined && days !== g.days));
      const ownRemind = b.own_remind ?? (row.times !== "[]" || row.quiet === 1);
      const last = (await store.groupHabits(g.id, { all: true })).reduce((n, x) => Math.max(n, Number(x.group_pos ?? -1)), -1);
      member = { group_id: g.id, group_pos: last + 1, own_days: ownDays ? 1 : 0, own_remind: ownRemind ? 1 : 0 };
    }
    let id = 0;
    const undo = await pipeline.manual(u, `＋ ${b.title}`, async (log) => {
      id = await store.addHabit({ user_id: u.id, ...row, ...member, message_id: null });
      await log("habits", id, { status: "deleted" });
      // Группа на паузе — новая привычка тоже (строка паузы с сегодня).
      if (g) await syncPause(store, u.id, id, today);
    });
    return { ...(await store.habit(id)), undo };
  }

  const habitEdit = p.match(/^\/api\/habits\/(\d+)$/);
  if (m === "POST" && habitEdit) {
    const b = parseBody(z.object({
      title: z.string().trim().min(1).max(200).optional(), quiet: z.boolean().optional(),
      times: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "время ЧЧ:ММ")).max(4).optional(), finish: z.literal(true).optional(),
      reopen: z.literal(true).optional(), status: z.enum(["active", "stopped"]).optional(),
      // Сколько раз в день (шаг 42): сегодняшняя отметка пересчитывается, прошлые дни — как были.
      per_day: z.number().int().min(1).max(12).optional(),
      // Окно «Изменить привычку» (03.12.2026): расписание (дни недели или цикл every), начало и срок.
      ...HabitPlan,
      // Группа (шаг 60): номер — положить или перенести (расписание не скачет, habitgroups.ts joinGroup), null — вынуть
      // (действующие дни и время записываются как свои). own_days / own_remind — «Свои» (true) или «Как у группы» (false).
      group_id: z.number().int().positive().nullable().optional(), ...Own,
    }), await readJson(req));
    const h = await store.habit(Number(habitEdit[1]));
    if (!h || h.user_id !== u.id) throw new HttpError(404, "нет привычки");
    // Стёртую навсегда (корзина, ночная уборка) и отменённую при создании не вернуть и не править: старая кнопка не воскрешает.
    if (gone(h)) throw new HttpError(409, GONE_TEXT);
    // «↺ Вернуть» из истории, а привычку уже удалили где-то ещё — не вынимать из корзины мимо неё.
    if (b.reopen && h.status !== "active") throw new HttpError(409, "Привычка в корзине — вернуть её можно из корзины.");
    // Членство: что сделать с группой — до журнала (отказ не оставляет пустой записи отмены).
    const grpAsked = b.group_id !== undefined || b.own_days !== undefined || b.own_remind !== undefined;
    if (b.own_days === false && (b.days !== undefined || b.every !== undefined || b.every_from !== undefined)) throw new HttpError(400, "days и every — только при своих днях (own_days true)");
    if (b.own_remind === false && (b.times || b.quiet !== undefined)) throw new HttpError(400, "times и quiet — только при своих напоминаниях (own_remind true)");
    let join: HabitGroupRow | null = null;
    const leave = b.group_id === null && h.group_id != null;
    if (b.group_id === null) {
      if (b.own_days === false || b.own_remind === false) throw new HttpError(400, OWN_NEEDS_GROUP);
    } else if (grpAsked) {
      if (b.group_id === undefined && h.group_id == null) throw new HttpError(400, OWN_NEEDS_GROUP);
      const g = await liveGroup(store, u, Number(b.group_id ?? h.group_id));
      const same = Number(h.group_id ?? 0) === g.id;
      if (!same) await checkRoom(store, g, today, h);
      const flips = (v: boolean | undefined, now: number | undefined) => v !== undefined && (v ? 1 : 0) !== Number(now ?? 1);
      if (!same || flips(b.own_days, h.own_days) || flips(b.own_remind, h.own_remind)) join = g;
    }
    // «Свои дни» вместе с днями в теле: сравнивать с её собственными (в h — дни группы), иначе те же, что у группы, не запишутся.
    const own = ownOf(h);
    const plan = habitPlanPatch(b.own_days === true ? { ...h, days: own.days, every: own.every, every_from: own.every_from } : h, b, today);
    if (!grpAsked && !b.title && b.quiet === undefined && !b.times && !b.finish && !b.reopen && !b.status && b.per_day === undefined && !Object.keys(plan).length && !planAsked(b)) throw new HttpError(400, "нужно title, quiet, times, finish, reopen, status, per_day, days, every, start_date, end_date или group_id");
    const finish = b.finish ? await finishPatch(store, h, today) : null;
    const patch = {
      ...(b.title ? { title: b.title } : {}),
      ...(b.quiet !== undefined ? { quiet: b.quiet ? 1 : 0 } : {}),
      ...(b.times ? { times: JSON.stringify([...new Set(b.times)].sort()) } : {}),
      ...(finish ?? {}),
      ...(b.reopen ? reopenPatch(h, today) : {}),
      ...(b.status ? { status: b.status } : {}),
      ...(b.per_day !== undefined && b.per_day !== perDayOf(h) ? { per_day: b.per_day } : {}),
      ...plan,
    };
    // Завершить уже завершённую — ничего не делать (и не писать в журнал): повтор не продлевает срок.
    if (!Object.keys(patch).length && !join && !leave) return { ...h, undo: null };
    const what = b.status === "stopped" ? "🗑" : finish ? "🏁" : b.reopen ? "↺" : b.times && !b.title ? "🔔" : "✎";
    let ungrouped: { id: number; title: string; text: string } | null = null;
    const undo = await groupHttp(() => pipeline.manual(u, `${what} ${h.title}`, async (log) => {
      // Сначала группа (в журнал — memberBefore, только членство: «Отменить» вернёт состав, место и оба правила), потом
      // остальные поля — уже поверх новой строки (habitBefore).
      let cur = h;
      if (leave) await leaveGroup(store, u, h, today, log);
      else if (join) await joinGroup(store, u, h, join, today, { own_days: b.own_days, own_remind: b.own_remind, log });
      if (leave || join) cur = (await store.habit(h.id))!;
      if (Object.keys(patch).length) {
        const live = (x: Pick<HabitRow, "status" | "end_date" | "finished_at">) => x.status === "active" && !habitFinished(x, today);
        const full = !live(cur) && live({ ...cur, ...patch }) ? await fullGroupOf(store, cur, today) : null;
        // if_group null — правка оставляет её без группы: отмена вернёт и статус, и прежнюю группу. if_own, if_after — что в строке
        // после правки (afterNow, поэтому запись — после updateHabit): поле с тех пор сменили — отмена его не трогает.
        const marks = await store.updateHabit(h.id, full ? { ...ungroupPatch(cur), ...patch } : patch, today);
        await log("habits", h.id, { ...habitBefore(cur, patch.status ?? cur.status), ...(full ? { if_group: null } : {}), ...(await afterNow(store, h.id)) });
        // Пересчитанные сменой per_day отметки — в журнал после привычки, с пометкой dep и строкой после правки (depMarks): отмена
        // вернёт их, если их с тех пор не трогали, — под ×N, который будет действовать (habits.ts fitMark).
        for (const r of await depMarks(store, marks, "habits", h.id)) await log("habit_marks", r.id, r);
        if (full) {
          await syncPause(store, u.id, h.id, today);
          ungrouped = { id: Number(full.id), title: full.title, text: groupFullLine(h.title, full.title) };
        }
      }
      // Сменили дни, цикл, «считать от», даты или группу — минусы, поставленные в полночь по старому расписанию на дни, которые
      // теперь не её, уходят (решение 79); отмена вернёт их, если день снова её по расписанию, что будет действовать (depMarks).
      if (Object.keys(plan).length || leave || join) {
        for (const r of await depMarks(store, await dropStrayMinuses(store, h.id, today), "habits", h.id)) await log("habit_marks", r.id, r);
      }
    }));
    return { ...(await store.habit(h.id)), undo, ...(ungrouped ? { ungrouped } : {}) };
  }
  return NEXT;
}

/** Что человек видел у дня привычки, когда нажал: закрыт ли день (done, skipped или null) и сколько отметок. */
const Seen = z.object({ status: z.enum(["done", "skipped"]).nullable(), count: z.number().int().min(0).max(12) });
const SEEN_TEXT = "Эту привычку уже поменяли в другом месте — показываю, как сейчас.";

/** Привычки больше нет: стёрта навсегда (purged) или отменено создание (deleted). Удалённая (stopped) — в корзине, её можно вернуть. */
const gone = (h: HabitRow) => h.status === "purged" || h.status === "deleted";
const GONE_TEXT = "Этой привычки больше нет.";

/** Расписание привычки в теле запроса (окно «Изменить привычку», «+ Привычка»): дни недели «135», цикл every (2 — через день),
 *  начало и срок (null — без срока). */
const HabitPlan = {
  days: z.string().regex(/^[1-7]{1,7}$/, "дни недели цифрами 1–7").optional(),
  every: z.number().int().min(1).max(30).optional(),
  // «Считать от» (07.12.2026, решение 79): с какого дня идёт цикл, можно в прошлом — сетка перестроится под него. Только при every > 1.
  every_from: z.string().refine(isDayKey, "дата ГГГГ-ММ-ДД").optional(),
  start_date: z.string().refine(isDayKey, "дата ГГГГ-ММ-ДД").optional(),
  end_date: z.string().refine(isDayKey, "дата ГГГГ-ММ-ДД").nullable().optional(),
};
/** «Свои» (true) или «Как у группы» (false): дни и время с напоминаниями привычки в группе. */
const Own = { own_days: z.boolean().optional(), own_remind: z.boolean().optional() };
const OWN_NEEDS_GROUP = "own_days и own_remind — только у привычки в группе";
/** Последний день месяца «ГГГГ-ММ». */
const monthEnd = (month: string) => {
  let d = `${month}-01`;
  while (addDays(d, 1).slice(0, 7) === month) d = addDays(d, 1);
  return d;
};
type PlanBody = { days?: string; every?: number; every_from?: string; start_date?: string; end_date?: string | null };
const planAsked = (b: PlanBody) =>
  b.days !== undefined || b.every !== undefined || b.every_from !== undefined || b.start_date !== undefined || b.end_date !== undefined;
/** Что поменять в расписании привычки: только то, что отличается. Цикл, поставленный идущей привычке, считается с сегодня
 *  (every_from, как правка из чата); до начала — от дня начала; every_from в теле («Считать от», решение 79) — от него.
 *  Срок раньше начала — 400. */
function habitPlanPatch(h: HabitRow, b: PlanBody, today: string): Partial<HabitRow> {
  const out: Partial<HabitRow> = {};
  const start = b.start_date ?? h.start_date;
  const end = b.end_date !== undefined ? b.end_date : h.end_date;
  if (end && end < start) throw new HttpError(400, "срок раньше начала");
  if (b.start_date !== undefined && b.start_date !== h.start_date) out.start_date = b.start_date;
  if (b.end_date !== undefined && b.end_date !== h.end_date) out.end_date = b.end_date;
  const every = b.every ?? everyOf(h);
  const days = every > 1 ? "1234567" : [...new Set((b.days ?? h.days).split(""))].sort().join("");
  if (every !== everyOf(h)) {
    out.every = every;
    out.every_from = every > 1 ? (b.every_from ?? (start < today ? today : null)) : null;
  } else if (every > 1 && b.every_from !== undefined && b.every_from !== (h.every_from ?? h.start_date)) out.every_from = b.every_from;
  // Сдвинули только начало у идущего цикла без every_from — сетка не переезжает: прежнее начало закрепляется как «Считать от»
  // (его и показывает форма). Ещё не начавшаяся — цикл идёт за началом, как у новой.
  if (every > 1 && every === everyOf(h) && b.every_from === undefined && !h.every_from && out.start_date !== undefined && h.start_date < today) {
    out.every_from = h.start_date;
  }
  // От дня начала — то же, что без every_from: храним null.
  if (out.every_from !== undefined && out.every_from === start) out.every_from = null;
  if (days !== h.days) out.days = days;
  return out;
}
