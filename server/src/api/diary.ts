import { z } from "zod";
import type { Store, User } from "../db.ts";
import { settleDayCounts, settleDiary } from "../diaryfate.ts";
import { HEALTH_TOPICS } from "../parse.ts";
import { isDayKey, normalizeTime, shortDay } from "../time.ts";
import { metricPanel } from "../panel.ts";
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
  // Сон за день вручную (щелчок по дню на шкале сна в «Статистике»): записи «сон» за день и sleep_hours уходят в удалённые,
  // вместо них — одна запись «лёг в …, встал в …» (её же читают шкала, вечерний итог и горничная) и часы сна; clear — только убрать.
  if (m === "POST" && p === "/api/sleep") {
    const At = z.string().transform((s, ctx) => normalizeTime(s) ?? (ctx.addIssue({ code: "custom", message: "время ЧЧ:ММ" }), z.NEVER));
    const b = parseBody(z.object({
      day: z.string().refine((d) => isDayKey(d) && d <= today, "день — не позже сегодня"),
      bed: At.optional(), wake: At.optional(), note: z.string().trim().max(300).default(""), clear: z.boolean().default(false),
    }).refine((x) => x.clear || (x.bed && x.wake), "нужны «лёг» и «встал»"), await readJson(req));
    // «Удалить сон» (clear): убранное пишется в журнал — «Отменить» (POST /api/undo, номер в undo) возвращает записи и часы.
    // Сна за день не было — убирать нечего, undo нет.
    if (b.clear) {
      const rows = (await store.diaryOf(u.id, b.day)).filter((r) => r.section === "sleep");
      const hoursRows = await store.metricsRange(u.id, b.day, b.day, "sleep_hours");
      if (!rows.length && !hoursRows.length) return { day: b.day, hours: 0, undo: null };
      const undo = await pipeline.manual(u, `🗑 Сон ${shortDay(b.day)}`, async (log) => {
        for (const r of rows) { await log("diary", r.id, { deleted: 0 }); await store.setDiaryDeleted(r.id, true); }
        for (const x of hoursRows) { await log("metrics", x.id, { deleted: 0 }); await store.setMetricDeleted(x.id, true); }
      });
      return { day: b.day, hours: 0, undo };
    }
    for (const r of await store.diaryOf(u.id, b.day)) if (r.section === "sleep") await store.setDiaryDeleted(r.id, true);
    for (const x of await store.metricsRange(u.id, b.day, b.day, "sleep_hours")) await store.setMetricDeleted(x.id, true);
    const clock = (t: string) => t.replace(/^0(\d)/, "$1");
    const h = (t: string) => Number(t.slice(0, 2)) + Number(t.slice(3)) / 60;
    const hours = Math.round((((h(b.wake!) - h(b.bed!) + 24) % 24) || 24) * 100) / 100;
    await store.addDiary(u.id, b.day, "sleep", `лёг в ${clock(b.bed!)}, встал в ${clock(b.wake!)}${b.note ? `. ${b.note}` : ""}`, null);
    await store.setDayMetric({ user_id: u.id, day_key: b.day, key: "sleep_hours", label: "Сон", value: hours, unit: "ч", source: "manual" });
    // panel — сон недели заново (виджет: время из вопроса в облачке — полосы ночей вместо столбиков, Panel.sleepAsk).
    return { day: b.day, bed: b.bed, wake: b.wake, hours, panel: await metricPanel(store, u, "sleep_hours", today) };
  }
  // Перетащить сон на другой день (полоса на шкале сна в «Статистике», 27.11.2026): у to сна нет — сон from переезжает туда,
  // есть — сон двух дней меняется местами. Записи «сон» и sleep_hours не переписываются, а только перекладываются на другой
  // день (day_key) — текст, заметка и число остаются как были. Журнал отмены: «↩ Отменить» возвращает оба дня.
  if (m === "POST" && p === "/api/sleep/swap") {
    const Day = z.string().refine((d) => isDayKey(d) && d <= today, "день — не позже сегодня");
    const b = parseBody(z.object({ from: Day, to: Day }).refine((x) => x.from !== x.to, "дни должны быть разными"), await readJson(req));
    const rowsOf = async (day: string) => ({
      diary: (await store.diaryOf(u.id, day)).filter((r) => r.section === "sleep"),
      metrics: await store.metricsRange(u.id, day, day, "sleep_hours"),
    });
    const [a, c] = [await rowsOf(b.from), await rowsOf(b.to)];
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
