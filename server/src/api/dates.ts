import { z } from "zod";
import type { DateRow } from "../db.ts";
import { upcomingDates, yearKnown } from "../report.ts";
import { isDayKey } from "../time.ts";
import { HttpError, readJson, parseBody } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";

// Даты (дни рождения, годовщины).

/** Даты: список, новая руками, правка. */
export async function datesRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, q, m, u, today } = r;
  const { store, pipeline } = c;
  // ?all=1 — все даты с ближайшим наступлением (в течение года), иначе ближайшие 30 дней.
  if (m === "GET" && p === "/api/dates") {
    const within = q("all") ? 366 : 30;
    return upcomingDates(await store.activeDates(u.id), today, within).map((d) => ({ ...d.row, on: d.on, inDays: d.inDays, age: d.age, year_known: yearKnown(d.row) }));
  }
  // Дата руками (сайт, «Планы» → «Даты»): день и месяц, год — если известен (для возраста). Без года — год записи
  // (как у дат, записанных словами; возраст тогда не считается), разовая без года — ближайшее наступление. Отменяется.
  const DateFields = { title: z.string().trim().min(1).max(200), month: z.number().int().min(1).max(12), day: z.number().int().min(1).max(31),
    year: z.number().int().min(1900).max(2200).nullable(), type: z.enum(["birthday", "anniversary", "holiday", "deadline", "other"]), yearly: z.boolean() };
  const dateIso = (month: number, dd: number, year: number | null, yearly: boolean, base: number) => {
    const md = `${String(month).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    if (year !== null) return isDayKey(`${year}-${md}`) ? `${year}-${md}` : null;
    // Без года: с года base вперёд — первый, где такой день есть (29 февраля — ближайший високосный); разовая — не в прошлом.
    for (let y = !yearly && `${base}-${md}` < today ? base + 1 : base; y < base + 8; y++) if (isDayKey(`${y}-${md}`)) return `${y}-${md}`;
    return null;
  };
  const dateOut = async (id: number, undo: number) => { const d = (await store.date(id))!; return { ...d, year_known: yearKnown(d), undo }; };
  if (m === "POST" && p === "/api/dates") {
    const b = parseBody(z.object(DateFields), await readJson(req));
    const iso = dateIso(b.month, b.day, b.year, b.yearly, Number(today.slice(0, 4)));
    if (!iso) throw new HttpError(400, "нет такого дня");
    let id = 0;
    const undo = await pipeline.manual(u, `📅 ${b.title}`, async (log) => {
      id = await store.addDate({ user_id: u.id, title: b.title, date_iso: iso, type: b.type, person: "", notes: "", yearly: b.yearly ? 1 : 0, message_id: null });
      await log("dates", id, { status: "deleted" });
    });
    return dateOut(id, undo);
  }
  // Правка даты: название, день (month + day + year вместе), вид, «каждый год», удалить (deleted — в корзину) или вернуть (active).
  const dateRow = p.match(/^\/api\/dates\/(\d+)$/);
  if (m === "POST" && dateRow) {
    const b = parseBody(z.object({
      title: DateFields.title.optional(), month: DateFields.month.optional(), day: DateFields.day.optional(), year: DateFields.year.optional(),
      type: DateFields.type.optional(), yearly: DateFields.yearly.optional(), status: z.enum(["active", "deleted"]).optional(),
    }), await readJson(req));
    const d = await store.date(Number(dateRow[1]));
    if (!d || d.user_id !== u.id || d.status === "purged") throw new HttpError(404, "нет даты");
    if (!Object.keys(b).length) throw new HttpError(400, "нужно title, month и day, type, yearly или status");
    const patch: Partial<Pick<DateRow, "title" | "date_iso" | "type" | "yearly" | "status">> = {};
    if (b.title !== undefined) patch.title = b.title;
    if (b.type !== undefined) patch.type = b.type;
    if (b.yearly !== undefined) patch.yearly = b.yearly ? 1 : 0;
    if (b.status !== undefined) patch.status = b.status;
    if (b.month !== undefined || b.day !== undefined) {
      if (b.month === undefined || b.day === undefined) throw new HttpError(400, "день и месяц — вместе");
      // Год не указан — как было у даты без года: год её записи.
      const iso = dateIso(b.month, b.day, b.year ?? null, b.yearly ?? Boolean(d.yearly), Number((d.created_at ?? today).slice(0, 4)));
      if (!iso) throw new HttpError(400, "нет такого дня");
      patch.date_iso = iso;
    }
    const what = b.status === "deleted" ? "🗑" : b.status === "active" ? "↺" : "✎";
    const undo = await pipeline.manual(u, `${what} ${d.title}`, async (log) => {
      await log("dates", d.id, { title: d.title, date_iso: d.date_iso, type: d.type, yearly: d.yearly, status: d.status });
      await store.updateDate(d.id, patch);
    });
    return dateOut(d.id, undo);
  }
  return NEXT;
}
