import { z } from "zod";
import { sendBody } from "../compress.ts";
import type { EventRow, HabitRow, Store, User } from "../db.ts";
import { settleDiary } from "../diaryfate.ts";
import { groupViews } from "../habitgroups.ts";
import { habitsDue, habitsLater, habitsOfDay, perDayOf, seenOf } from "../habits.ts";
import { lettersOf } from "../letters.ts";
import { noteCounts } from "../notes.ts";
import { upcomingDates } from "../report.ts";
import { xpOf } from "../profile.ts";
import { addDays, dayKey, zonedToUtc } from "../time.ts";
import { moveToTomorrow, weatherFor } from "../weather.ts";
import { addressWord, askNext, askOf, wakeAt, wakeMinOf } from "../you.ts";
import { rinaPublic, rinaTag } from "../rina.ts";
import { TASK_WAKE, rankTasks } from "../taskorder.ts";
import { staleOf } from "../taskstale.ts";
import { HttpError, readJson, parseBody } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";
import { metricsWithSleep } from "../sleepday.ts";

// «Сегодня»: всё на день для сайта и виджета, набор Рины и прогноз погоды.

/** Всё, что записано за один день. todayJson передаёт уже прочитанные привычки дня и активные планы. */
export async function dayJson(store: Store, u: User, day: string, rows?: { habits: HabitRow[]; events: EventRow[] }) {
  return {
    day,
    events: rows?.events ?? await store.eventsBetween(u.id, day, day),
    // Итог и теги сообщения, из которого всё удалили, не показываются; удалили не всё — у итога gone (решение 84, diaryfate.ts).
    diary: await settleDiary(store, u.id, await store.diaryOf(u.id, day)),
    habits: (await habitsOfDay(store, u, day, undefined, rows?.habits)).map((d) => ({
      id: d.habit.id, title: d.habit.title, times: d.times, status: d.status, streak: d.streak, done: d.doneDays, planned: d.plannedDays,
      start: d.habit.start_date, end: d.habit.end_date, course: d.course, yesterday: d.yesterday, quiet: d.habit.quiet ?? 0,
      // ×N (шаг 42): сколько раз отмечено сегодня и сколько нужно; status null при count < need — отмечено не всё.
      count: d.count, need: d.need,
      // Когда отметили (сайт «Сегодня», виджет: «✓ 21:14»): «ЧЧ:ММ» в поясе человека; at_day — день отметки, если задним числом.
      at_time: d.at_time, at_day: d.at_day,
      // Группа привычки (шаг 60; null — без группы) и «её спрашивает письмо группы» (отдельного вопроса ей нет).
      group_id: d.habit.group_id == null ? null : Number(d.habit.group_id), in_letter: Boolean(d.habit.in_letter),
    })),
    metrics: await metricsWithSleep(store, u.id, day, day),
    money: await store.moneyRange(u.id, day, day),
    activity: await store.activityOf(u.id, day),
  };
}

const FAR_FRESH_MS = 15 * 60_000;

export async function todayJson(store: Store, u: User, now = new Date()) {
  const today = dayKey(now, u.tz);
  // Привычки читаются раз (ревью С-05): идущие сегодня (как habitsOn) — для списка дня, все действующие — для habits_later.
  const active = await store.activeHabits(u.id);
  const on = active.filter((h) => h.start_date <= today && (h.end_date == null || h.end_date >= today));
  const open = await store.openTasks(u.id);
  // Для кольца нужны и активные, и завершённые планы этого дня. Список событий остаётся списком активных.
  const range = await store.eventsShown(u.id, addDays(today, -1), today);
  const plans = range.filter((e) => e.date_iso === today);
  const events = plans.filter((e) => e.status === "active");
  return {
    ...(await dayJson(store, u, today, { habits: on, events })),
    // У шкалы свой пояс. Вчерашние ночные планы не входят в сегодняшнее кольцо и список виджета.
    tz: u.tz,
    overnight: range.filter((e) => e.date_iso !== today && e.status === "active" && e.time && e.end_time && e.end_time <= e.time && e.end_time !== "00:00"),
    plan_progress: { done: plans.length - events.length, total: plans.length },
    grouped_events_done: plans.filter(e => e.status === "done" && e.group_id != null),
    grouped_overdue: await store.overdueGroupPlans(u.id, today),
    persona: u.persona,
    // Номер аккаунта: очередь виджета ПК помнит, чей текст ждёт отправки, и после входа в другой аккаунт сама его не шлёт
    // (desktop/renderer/widget.js obAcct, ревью 03.12.2026).
    account: u.id,
    // Тег действующего набора Рины (rina.ts «<версия>:<hash>»): поменялся — программа на ПК берёт набор с GET /api/rina.
    rina: rinaTag(),
    // «Перекрасить Рину»: в каком цвете виджет ПК показывает её анимации (desktop/renderer/look.js) — с каждым опросом.
    maid_hair: u.maid_hair,
    maid_eyes: u.maid_eyes,
    // Экскурсию виджета этот аккаунт уже видел (шаг 49): виджет сам её не начинает, даже на новом ПК.
    tour_seen: u.tour_seen === 1,
    // Старые виджеты по этому полю показывали утреннюю реплику. Теперь прогноз присылает сервер отдельным письмом.
    weather_morning: false,
    weather_letters: u.weather_morning !== 0,
    // «О вас» (you.ts): как обращаться в готовых репликах виджета, подъём и отбой — для сна на ПК (одни на все компьютеры).
    call: addressWord(u),
    // wake — час (виджеты до 0.1.83 знают только его), wake_at — подъём с минутами «06:30» (с 20.11.2026).
    wake: Math.floor(wakeMinOf(u) / 60),
    wake_at: wakeAt(u),
    bed: u.bed,
    // Подъём и отбой, выбранные самим (ask.set): виджет не переносит поверх них прежние настройки ПК (sleepMove).
    you_set: askOf(u).set.filter((k) => k === "wake" || k === "bed"),
    // Вопрос Рины о вас для облачка виджета (askNext): не чаще раза в 3 дня, иначе null.
    ask: askNext(u, now),
    upcoming: await store.eventsBetween(u.id, addDays(today, 1), addDays(today, 14)),
    // Далёкие (дальше upcoming) планы, добавленные или изменённые за 15 минут: виджет ПК едет к их дню, откуда бы их ни записали.
    far_fresh: await store.eventsChangedSince(u.id, addDays(today, 14), new Date(now.getTime() - FAR_FRESH_MS).toISOString()),
    // Планы, отменённые или удалённые за 15 минут (откуда угодно): виджет ПК едет к их дню и показывает, как запись уходит.
    gone_fresh: await store.eventsClosedSince(u.id, today, new Date(now.getTime() - FAR_FRESH_MS).toISOString()),
    // Отмеченные сделанными за 15 минут (в чате, в Telegram, с телефона): виджет ПК ставит им галочку на их дне.
    done_fresh: await store.eventsClosedSince(u.id, today, new Date(now.getTime() - FAR_FRESH_MS).toISOString(), ["done"]),
    // Открытые задачи с готовым местом в списке (rank) и подписями (due_text «вчера»/«пт»/«12 нояб», wake_text «через 7 дней»),
    // посчитанными по дню человека (taskorder.ts, К-05 шаг 2): сайт и виджет ставят их так; свои правила — только без этих полей.
    tasks: rankTasks(open, today),
    ...await store.taskGroupViews(u, today),
    // Сколько давних задач ждёт уборки списка (решение 87, taskstale.ts — то же правило, что GET /api/tasks/stale): кнопка
    // «Разобрать · N» над задачами виджета и предложение Рины. Поля нет (старый сервер) — кнопки нет.
    stale_n: staleOf(open, today, u.tz, now).length,
    // «Просыпается за N дней» (решение 57): задача со сроком дальше — в списке не видна, пока срок не подойдёт.
    task_wake: TASK_WAKE,
    // Привычки не своего дня с ближайшим днём (решение 58): виджет ставит их внизу «Привычек» бледными.
    habits_later: await habitsLater(store, u, today, active),
    // Группы привычек (шаг 60, habitgroups.ts GroupView): настройки и счёт сегодняшнего дня; не в расписании или на паузе —
    // due false и next / paused_until, а её привычки, как и раньше, в habits_later (чьи они — по members группы).
    // Групп нет — один запрос и []; есть — ещё отметки дня и записанные итоги (для серии).
    habit_groups: await groupViews(store, u, { now, habits: active }),
    // Вчерашний день привычек (решение 80): все, у кого вчера был день по расписанию (и «пн ср пт», которых нет в habits), с тем,
    // что у дня сейчас (habits.ts seenOf). Панель дел ⏰ берёт отсюда seen за вчера и видит «отметили с телефона».
    habits_yesterday: await habitsYesterday(store, u, today, active),
    // Сколько заметок «на потом» ждёт на каждой полке: подсказки над строкой чата виджета ПК (desktop hints.js).
    notes: noteCounts(await store.notesOf(u.id)),
    // Сделанные сегодня (где угодно: виджет, телефон, Telegram) — виджет показывает их внизу и считает в настроение дня.
    done_today: (await store.doneTasksBetween(u.id, zonedToUtc(today, "00:00", u.tz), zonedToUtc(addDays(today, 1), "00:00", u.tz), today))
      .map((t) => ({ id: t.id, title: t.title, done_at: t.done_at, ...(t.group_id == null ? {} : { group_id: t.group_id }) })),
    dates: upcomingDates(await store.activeDates(u.id), today, 30).map((d) => ({ ...d.row, on: d.on, inDays: d.inDays, age: d.age })),
    // Опыт и уровень (profile.ts xpOf): полоса опыта в шапке виджета ПК — один запрос с тремя COUNT (по оглавлениям шага 54).
    xp: await xpOf(store, u.id),
  };
}

/** Привычки, у которых вчера был день по расписанию, и что у этого дня сейчас (status, count, auto — минус полуночи). */
export async function habitsYesterday(store: Store, u: User, today: string, active: HabitRow[]) {
  const y = addDays(today, -1);
  const rows = habitsDue(active.filter((h) => h.start_date <= y && (h.end_date == null || h.end_date >= y)), u, y, today);
  if (!rows.length) return [];
  const marks = await store.marksOf(u.id, y, y);
  // Вчерашней привычки может не быть в сегодняшнем списке. Виджет учитывает настройки вопросов
  // и без вчерашнего письма. Тихие часы влияют только на доставку письма.
  const muted = lettersOf(u).habit === "off";
  return rows.map((h) => {
    const need = perDayOf(h);
    return {
      id: h.id, title: h.title, need, ...seenOf(marks.find((m) => m.habit_id === h.id), need),
      ...(muted || h.quiet ? { quiet: 1 } : {}),
      ...(h.in_letter && h.group_id != null ? { in_letter: true, group_id: Number(h.group_id) } : {}),
    };
  });
}

/** «Сегодня», набор Рины (rina.ts), прогноз и совместимость со старой кнопкой переноса. */
export async function todayRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, res, p, m, u } = r;
  const { deps, store, replanEvents } = c;
  if (m === "GET" && p === "/api/today") return todayJson(store, u);
  // Действующий набор Рины (rina.ts) для программы на ПК: тег — в ETag, совпал с If-None-Match — 304 без тела. Метка слабая
  // (W/): тело может уйти сжатым или нет (compress.ts), а сильная метка у разных кодировок обязана различаться; 304 несёт тот же
  // Vary, что и 200.
  if (m === "GET" && p === "/api/rina") {
    const r = rinaPublic();
    const etag = `"${r.tag}"`;
    const head = { "Content-Type": "application/json; charset=utf-8", ETag: `W/${etag}`, "Cache-Control": "no-cache", Vary: "Accept-Encoding" };
    const inm = req.headers["if-none-match"];
    if (inm && inm.split(",").some((x) => x.trim().replace(/^W\//, "") === etag)) {
      res.writeHead(304, head).end();
      return undefined;
    }
    await sendBody(req, res, 200, head, JSON.stringify(r));
    return undefined;
  }
  // Прогноз дня (weather.ts). Нет города или прогноза — { weather: null }.
  if (m === "GET" && p === "/api/weather") return { weather: await weatherFor(store, u) };
  // «Перенести на завтра» в опасную погоду (кнопка облачка виджета); back — «↩ Отменить», вернуть на сегодня.
  if (m === "POST" && p === "/api/weather/move") {
    const b = parseBody(z.object({ eventId: z.number().int(), back: z.boolean().optional() }), await readJson(req));
    const e = await moveToTomorrow(store, u, b.eventId, Boolean(b.back));
    if (!e) throw new HttpError(404, "нет такого плана на сегодня");
    await replanEvents(u);
    deps.pipeline.changed(u);
    return { ok: true, date: e.date_iso, time: e.time };
  }
  return NEXT;
}
