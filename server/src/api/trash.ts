import { z } from "zod";
import { TRASH_DAYS } from "../pipeline.ts";
import { habitBefore, habitFinished } from "../habits.ts";
import { afterNow, fullGroupOf, GroupError, groupFullLine, restoreGroup, syncPause, ungroupPatch } from "../habitgroups.ts";
import { planEventReminders } from "../scheduler.ts";
import { HttpError, parseBody, readJson } from "./http.ts";
import type { ApiCtx, ApiReq } from "./ctx.ts";

const tables = { task: "tasks", event: "events", note: "notes", date: "dates", habit: "habits", habitGroup: "habit_groups" } as const;
const item = z.object({
  kind: z.enum(["task", "event", "note", "date", "habit", "habitGroup"]),
  id: z.number().int().positive(),
  at: z.iso.datetime(),
});

/** Одна транзакция и одна «Отменить» на выбор. Записи, которые уже изменились, пропускаем.
 *  Остальные сбои записи откатывают всю транзакцию. GET /api/trash отдаёт до 200 записей каждого вида. */
export async function restoreTrash({ req, u, today }: ApiReq, { store, pipeline }: ApiCtx) {
  const { items } = parseBody(z.object({ items: z.array(item).min(1).max(1200) }), await readJson(req));
  if (new Set(items.map(x => x.kind + x.id)).size !== items.length) throw new HttpError(400, "Записи повторяются.");
  const restored: { kind: string; id: number }[] = [];
  const ungrouped: { id: number; title: string; text: string }[] = [];
  let stale = 0, groupLimit = 0;
  // Сначала возвращаем сами привычки. Затем restoreGroup расставляет их в прежнем порядке и проверяет лимит.
  items.sort((x, y) => x.kind.localeCompare(y.kind) || x.id - y.id);
  const undo = await store.transaction(async () => {
    const since = Date.now() - TRASH_DAYS * 86_400_000;
    const current: typeof items = [];
    for (const x of items) {
      if (Date.parse(x.at) >= since && await store.lockTrashRow(tables[x.kind], u.id, x.id, x.at)) current.push(x);
      else stale++;
    }
    // Устаревший выбор целиком не оставляет служебной записи в истории.
    if (!current.length) return null;
    return pipeline.manual(u, "Возврат из корзины", async (log) => {
      for (const { kind, id, at } of current) {
        const stamp = { if_trash_at: at };
        if (kind === "event") {
          const e = (await store.event(id))!;
          await log("events", id, { ...stamp, status: e.status, if_status: "active" });
          await store.updateEvent(id, { status: "active" });
          await store.cancelReminders("event", id);
          await planEventReminders(store, u, { ...e, status: "active" }, new Date());
        } else if (kind === "task") {
          const t = (await store.task(id))!;
          await log("tasks", id, { ...stamp, status: t.status, done_at: t.done_at });
          await store.updateTask(id, { status: "open" });
        } else if (kind === "note") {
          await log("notes", id, { ...stamp, status: "deleted", rating: (await store.note(id))!.rating });
          await store.updateNote(id, { status: "open", rating: null });
        } else if (kind === "date") {
          await log("dates", id, { ...stamp, status: "deleted" });
          await store.updateDate(id, { status: "active" });
        } else if (kind === "habit") {
          const h = (await store.habit(id))!;
          const full = !habitFinished(h, today) && await fullGroupOf(store, h, today);
          await store.updateHabit(id, { ...(full ? ungroupPatch(h) : {}), status: "active" }, today);
          await log("habits", id, { ...stamp, ...habitBefore(h, "active"), ...(full ? { if_group: null } : {}), ...await afterNow(store, id) });
          if (full) {
            await syncPause(store, u.id, id, today);
            ungrouped.push({ id: full.id, title: full.title, text: groupFullLine(h.title, full.title) });
          }
        } else {
          const group = (await store.habitGroup(id))!;
          try {
            const back = await restoreGroup(store, u, group, today, (tbl, row, before) =>
              log(tbl, row, tbl === "habit_groups" ? { ...stamp, ...before as object } : before));
            for (const h of back.ungrouped) ungrouped.push({ id: h.id, title: h.title, text: groupFullLine(h.title, group.title) });
          } catch (e) {
            if (!(e instanceof GroupError && e.code === "limit_groups")) throw e;
            groupLimit++;
            continue;
          }
        }
        restored.push({ kind, id });
      }
    });
  });
  return { restored, stale, groupLimit, ungrouped, undo: restored.length ? undo : null };
}
