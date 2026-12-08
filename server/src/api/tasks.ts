import { TASK_LIST_MAX, TASK_RANGE_MAX_DAYS, addedLabel, localDay, taskStats } from "../taskstats.ts";
import { dueLabel } from "../taskorder.ts";
import { AGE_LIM, staleOf } from "../taskstale.ts";
import { dayKey, daysBetween, isDayKey } from "../time.ts";
import { HttpError } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";

// Страница «Задачи» сайта (решения владельца 06.12.2026): таблица «Все задачи» и итоги для неё и «Подробной статистики».
// Только чтение — версию данных (sync.ts) не меняют (и отбор уборки списка, GET /api/tasks/stale). Новая задача и правка — POST /api/tasks и POST /api/tasks/:id (api/plans.ts).

/** Таблица «Все задачи» и итоги задач. */
export async function tasksRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { p, q, m, u, today } = r;
  const { store } = c;
  // Все задачи для таблицы: status=open (по умолчанию) — открытые, closed — закрытые не в корзину (сделана, стала планом,
  // «не буду», сбежал; Store TASK_CLOSED), all — те и другие. Корзины тут нет никогда. Свежие по записи первыми, до TASK_LIST_MAX.
  // У строки готовые подписи: added_text («сегодня», «вчера», «28 ноя · 8 дней назад»), у открытой со сроком — due_text и overdue.
  // done_day и closed_day — местные дни отметки и закрытия в поясе человека (users.tz), как added_day: «сделана 4 дек» в таблице
  // и итоги (taskstats.ts) считают день одинаково, в каком бы поясе ни стоял браузер.
  if (m === "GET" && p === "/api/tasks/all") {
    const status = q("status") ?? "open";
    if (status !== "open" && status !== "closed" && status !== "all") throw new HttpError(400, "status: open, closed или all");
    const rows = await store.tasksTable(u.id, status, TASK_LIST_MAX + 1);
    const tasks = rows.slice(0, TASK_LIST_MAX).map((t) => {
      const at = new Date(t.created_at);
      const added = Number.isNaN(at.getTime()) ? today : dayKey(at, u.tz);
      const open = t.status === "open";
      return {
        id: t.id, title: t.title, category: t.category, priority: t.priority, due_date: t.due_date, notes: t.notes, status: t.status,
        pos: t.pos ?? null, created_at: t.created_at, done_at: t.done_at, closed_at: t.closed_at ?? null,
        added_day: added, ...addedLabel(added, today),
        done_day: localDay(t.done_at, u.tz), closed_day: localDay(t.closed_at ?? null, u.tz),
        due_text: open && t.due_date ? dueLabel(t.due_date, today) : null,
        overdue: open && t.due_date !== null && t.due_date < today,
      };
    });
    return {
      status, today, tasks, more: rows.length > TASK_LIST_MAX, limit: TASK_LIST_MAX,
      counts: await store.taskCounts(u.id), categories: await store.taskCategories(u.id),
    };
  }
  // Уборка списка (решение 87): давние открытые задачи в порядке колоды (taskstale.ts staleOf), limit — сколько за заход
  // (1..50, по умолчанию 10); total — сколько давних всего; lim — пороги цвета строки возраста (её виджет собирает сам по today).
  if (m === "GET" && p === "/api/tasks/stale") {
    const raw = q("limit");
    const limit = raw == null ? 10 : Number(raw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new HttpError(400, "limit: от 1 до 50");
    const all = staleOf(await store.openTasks(u.id), today, u.tz);
    return { today, total: all.length, lim: AGE_LIM, tasks: all.slice(0, limit) };
  }
  // Итоги задач (taskstats.ts): to — по умолчанию сегодня; from — день или all (по умолчанию: с первой задачи). Дни — местные
  // (users.tz). from позже to, промежуток длиннее TASK_RANGE_MAX_DAYS — 400 (from=all сам обрезается до этой длины).
  // view=summary — для главной «Задач»: без days и calendar.days (пустые), им нужны только месяцы, дни недели и части суток, а
  // по каждому дню с первой задачи (до TASK_RANGE_MAX_DAYS) главная не рисует.
  if (m === "GET" && p === "/api/tasks/stats") {
    const to = q("to") ?? today, from = q("from") ?? "all", view = q("view") ?? "full";
    if (view !== "full" && view !== "summary") throw new HttpError(400, "view: full или summary");
    if (!isDayKey(to)) throw new HttpError(400, "to: дата ГГГГ-ММ-ДД");
    if (from !== "all" && !isDayKey(from)) throw new HttpError(400, "from: дата ГГГГ-ММ-ДД или all");
    if (from !== "all" && from > to) throw new HttpError(400, "from позже to");
    if (from !== "all" && daysBetween(from, to) > TASK_RANGE_MAX_DAYS) throw new HttpError(400, `промежуток длиннее ${TASK_RANGE_MAX_DAYS} дней`);
    const s = await taskStats(store, u, today, from, to);
    return view === "summary" ? { ...s, days: [], calendar: { ...s.calendar, days: [] } } : s;
  }
  return NEXT;
}
