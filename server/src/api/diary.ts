import { z } from "zod";
import type { Store, User } from "../db.ts";
import { settleDayCounts, settleDiary } from "../diaryfate.ts";
import { HEALTH_TOPICS } from "../parse.ts";
import { addDays, isDayKey, normalizeTime, shortDay } from "../time.ts";
import { metricPanel } from "../panel.ts";
import { sleepRange } from "../sleepday.ts";
import { daySleep } from "../sleeptime.ts";
import { HttpError, readJson, parseBody } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";
import { dayJson } from "./today.ts";

// Дневник и сон: день, дни с записями, удаление записи, сон руками и перенос, дневник и поиск.

/** Поиск по дневнику: раздел, подраздел, слова (без учёта регистра, кириллица тоже). */
export async function searchDiary(store: Store, u: User, q: { section?: string; topic?: string; text?: string; from?: string; to?: string }) {
  let rows = q.from || q.to
    ? await store.diaryRange(u.id, q.from ?? "0000-01-01", q.to ?? "9999-12-31")
    : q.section ? await store.diarySection(u.id, q.section) : await store.diaryRange(u.id, "0000-01-01", "9999-12-31");
  if (q.section) rows = rows.filter((r) => r.section === q.section);
  if (q.topic) rows = rows.filter((r) => r.topic === q.topic);
  const words = (q.text ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) rows = rows.filter((r) => words.every((w) => r.text.toLowerCase().includes(w)));
  return (await settleDiary(store, u.id, rows)).reverse().slice(0, 500);
}

/** Записи «сон» и строки sleep_hours дня — весь сон дня. */
async function daySleepRows(store: Store, userId: number, day: string) {
  return {
    diary: (await store.diaryOf(userId, day)).filter((r) => r.section === "sleep"),
    metrics: await store.metricsRange(userId, day, day, "sleep_hours"),
  };
}
/** Сон дня отрезками (sleeptime.ts daySleep). */
async function daySleepOf(store: Store, userId: number, day: string) {
  const r = await daySleepRows(store, userId, day);
  return daySleep(day, r.diary.map((x) => ({ ...x, day_key: day })), r.metrics);
}
/** Строки одного отрезка: запись «сон» id (и часы sleep_hours из того же сообщения) или строка часов metric. Чужой или не тот день — 404. */
async function sleepSegRows(store: Store, userId: number, day: string, id?: number, metric?: number) {
  const all = await daySleepRows(store, userId, day);
  const row = id ? all.diary.find((r) => r.id === id) : undefined;
  const hours = metric ? all.metrics.find((x) => x.id === metric) : undefined;
  if (id && !row) throw new HttpError(404, "нет такого сна в этот день");
  if (metric && !hours) throw new HttpError(404, "нет такого сна в этот день");
  const msg = row?.message_id ?? hours?.message_id ?? null;
  // Склеенные в этот отрезок записи (sleeptime.ts SleepSeg.also) — вместе с ним.
  const also = row ? daySleep(day, all.diary, all.metrics).segs.find((x) => x.id === row.id)?.also ?? [] : [];
  return {
    diary: all.diary.filter((r) => r.id === id || also.includes(r.id)),
    metrics: all.metrics.filter((x) => x.id === metric || (msg != null && x.message_id === msg)),
  };
}

/** День, дни с записями, удаление записи, сон руками и перенос сна. */
export async function diaryRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, q, m, u, today } = r;
  const { store, pipeline } = c;
  if (m === "GET" && p === "/api/day") {
    const day = q("day") ?? today;
    if (!isDayKey(day)) throw new HttpError(400, "day: YYYY-MM-DD");
    return dayJson(store, u, day);
  }
  if (m === "GET" && p === "/api/diary/days") return settleDayCounts(store, u.id, await store.diaryDayCounts(u.id));
  const diaryRow = p.match(/^\/api\/diary\/(\d+)$/);
  if (m === "DELETE" && diaryRow) {
    const r = await store.diaryRow(Number(diaryRow[1]));
    if (!r || r.user_id !== u.id) throw new HttpError(404, "нет записи");
    // Журнал помнит «не удалена» — POST /api/undo с этим номером вернёт запись (плашка «Отменить» на сайте).
    const short = r.text.length > 60 ? `${r.text.slice(0, 60)}…` : r.text;
    const undo = await pipeline.manual(u, `🗑 ${short}`, async (log) => {
      await log("diary", r.id, { deleted: 0 });
      await store.setDiaryDeleted(r.id, true);
    });
    return { ok: true, undo };
  }
  // Сон за период: дни со сном, у каждого — отрезки (ночной, дневной…) и сумма часов за сутки (sleeptime.ts daySleep, 07.12.2026).
  // Шкала «Обзор → Сон» и график часов сна читают его отсюда.
  if (m === "GET" && p === "/api/sleep") {
    const from = q("from") ?? addDays(today, -30), to = q("to") ?? today;
    if (!isDayKey(from) || !isDayKey(to)) throw new HttpError(400, "from, to: YYYY-MM-DD");
    return sleepRange(store, u.id, from, to);
  }
  // Сон за день вручную (щелчок по дню на шкале сна в «Обзоре»). Отрезков за день может быть несколько (07.12.2026):
  //  - id (запись «сон») или metric (отрезок — только часы) — исправить этот отрезок: он уходит в удалённые, вместо него —
  //    запись «лёг в …, встал в …»; с clear — убрать только его;
  //  - add — ещё один отрезок (дневной сон), остальные не трогаются;
  //  - без них — весь сон дня заменяется одной записью (прежний вызов: вопрос о времени в облачке виджета), clear — убрать весь.
  // Часы сна отдельным числом не пишутся: сон за сутки — сумма отрезков (sleepday.ts), её же читают итоги и горничная.
  if (m === "POST" && p === "/api/sleep") {
    const At = z.string().transform((s, ctx) => normalizeTime(s) ?? (ctx.addIssue({ code: "custom", message: "время ЧЧ:ММ" }), z.NEVER));
    const b = parseBody(z.object({
      day: z.string().refine((d) => isDayKey(d) && d <= today, "день — не позже сегодня"),
      bed: At.optional(), wake: At.optional(), note: z.string().trim().max(300).default(""), clear: z.boolean().default(false),
      id: z.number().int().positive().optional(), metric: z.number().int().positive().optional(), add: z.boolean().default(false),
    }).refine((x) => x.clear || (x.bed && x.wake), "нужны «лёг» и «встал»"), await readJson(req));
    const seg = b.id || b.metric ? await sleepSegRows(store, u.id, b.day, b.id, b.metric) : null;
    // «Удалить» (clear): убранное пишется в журнал — «Отменить» (POST /api/undo, номер в undo) возвращает записи и часы.
    // Сна за день (или этого отрезка) не было — убирать нечего, undo нет.
    if (b.clear) {
      const { diary: rows, metrics: hoursRows } = seg ?? await daySleepRows(store, u.id, b.day);
      if (!rows.length && !hoursRows.length) return { day: b.day, hours: 0, undo: null };
      const undo = await pipeline.manual(u, `🗑 Сон ${shortDay(b.day)}`, async (log) => {
        for (const r of rows) { await log("diary", r.id, { deleted: 0 }); await store.setDiaryDeleted(r.id, true); }
        for (const x of hoursRows) { await log("metrics", x.id, { deleted: 0 }); await store.setMetricDeleted(x.id, true); }
      });
      return { day: b.day, hours: (await daySleepOf(store, u.id, b.day)).hours, undo };
    }
    const gone = seg ?? (b.add ? { diary: [], metrics: [] } : await daySleepRows(store, u.id, b.day));
    for (const r of gone.diary) await store.setDiaryDeleted(r.id, true);
    for (const x of gone.metrics) await store.setMetricDeleted(x.id, true);
    const clock = (t: string) => t.replace(/^0(\d)/, "$1");
    const h = (t: string) => Number(t.slice(0, 2)) + Number(t.slice(3)) / 60;
    const hours = Math.round((((h(b.wake!) - h(b.bed!) + 24) % 24) || 24) * 100) / 100;
    const id = await store.addDiary(u.id, b.day, "sleep", `лёг в ${clock(b.bed!)}, встал в ${clock(b.wake!)}${b.note ? `. ${b.note}` : ""}`, null);
    const day = await daySleepOf(store, u.id, b.day);
    // hours — этого отрезка, total — сон за сутки; panel — сон недели заново (виджет: полосы ночей вместо столбиков, Panel.sleepAsk).
    return { day: b.day, id, bed: b.bed, wake: b.wake, hours, total: day.hours, segs: day.segs, panel: await metricPanel(store, u, "sleep_hours", today) };
  }
  // Перетащить сон на другой день (полоса на шкале сна в «Обзоре», 27.11.2026). Записи «сон» и sleep_hours не переписываются,
  // а только перекладываются на другой день (day_key) — текст, заметка и число остаются как были. Журнал отмены: «↩ Отменить»
  // возвращает оба дня.
  //  - id или metric (07.12.2026: одна полоса из нескольких за день) — переезжает только этот отрезок, к сну того дня добавляется;
  //  - без них — весь сон дня: у to сна нет — переезжает, есть — сон двух дней меняется местами.
  if (m === "POST" && p === "/api/sleep/swap") {
    const Day = z.string().refine((d) => isDayKey(d) && d <= today, "день — не позже сегодня");
    const b = parseBody(z.object({
      from: Day, to: Day, id: z.number().int().positive().optional(), metric: z.number().int().positive().optional(),
    }).refine((x) => x.from !== x.to, "дни должны быть разными"), await readJson(req));
    const one = b.id || b.metric;
    const a = one ? await sleepSegRows(store, u.id, b.from, b.id, b.metric) : await daySleepRows(store, u.id, b.from);
    const c = one ? { diary: [], metrics: [] } : await daySleepRows(store, u.id, b.to);
    if (!a.diary.length && !a.metrics.length) throw new HttpError(400, "в этот день сна нет");
    const swapped = c.diary.length > 0 || c.metrics.length > 0;
    const undo = await pipeline.manual(u, `😴 Сон ${shortDay(b.from)} ${swapped ? "⇄" : "→"} ${shortDay(b.to)}`, async (log) => {
      const move = async (r: typeof a, from: string, to: string) => {
        for (const x of r.diary) { await log("diary", x.id, { day_key: from }); await store.updateDiary(x.id, { day_key: to }); }
        for (const x of r.metrics) { await log("metrics", x.id, { day_key: from }); await store.updateMetric(x.id, { day_key: to }); }
      };
      await move(a, b.from, b.to);
      await move(c, b.to, b.from);
    });
    return { from: b.from, to: b.to, swapped, undo };
  }
  return NEXT;
}

/** Дневник с поиском и подразделы здоровья. */
export async function diaryListRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { p, q, m, u } = r;
  const { store } = c;
  // Дневник и поиск (здоровье — по подразделам).
  if (m === "GET" && p === "/api/diary") {
    return searchDiary(store, u, { section: q("section"), topic: q("topic"), text: q("q"), from: q("from"), to: q("to") });
  }
  if (m === "GET" && p === "/api/health/topics") {
    const used = await store.diaryTopics(u.id, "health");
    // Пустой подраздел — записи до подразделов (перенос из Excel) и те, где модель его не назвала.
    return used.map((t) => ({ ...t, name: t.topic ? HEALTH_TOPICS[t.topic] ?? t.topic : "Без подраздела" }));
  }
  return NEXT;
}
