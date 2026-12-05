import { z } from "zod";
import { NOTE_TEXT_MAX, NOTE_TITLE_MAX, RATED_SHELVES, SHELF_KEYS, SHELVES, sameNote } from "../notes.ts";
import { HttpError, readJson, parseBody, ShelfKey } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";

// Заметки «на потом».

/** Заметки: полки, новая, правка. */
export async function notesRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, m, u } = r;
  const { store, pipeline } = c;
  // Заметки «на потом» (экран «Заметки»): полки и всё, что на них лежит или отмечено готовым. Удалённые — в корзине.
  if (m === "GET" && p === "/api/notes") {
    return { shelves: SHELF_KEYS.map((key) => ({ key, title: SHELVES[key], rated: RATED_SHELVES.includes(key) })), notes: await store.notesOf(u.id) };
  }
  // Новая заметка строкой на экране: название как есть, полка — выбранная вкладка. Отменяется («↩ Отменить»).
  // На этой полке уже лежит такая же — новая не создаётся, приходит та с duplicate.
  if (m === "POST" && p === "/api/notes") {
    const b = parseBody(z.object({ title: z.string().trim().min(1).max(NOTE_TITLE_MAX), shelf: ShelfKey.optional(), note: z.string().trim().max(NOTE_TEXT_MAX).optional() }), await readJson(req));
    const shelf = b.shelf ?? "other";
    const same = (await store.notesOf(u.id)).find((n) => n.status === "open" && n.shelf === shelf && sameNote(n.title, b.title));
    if (same) return { ...same, duplicate: true };
    let id = 0;
    const undo = await pipeline.manual(u, `📌 ${b.title}`, async (log) => {
      id = await store.addNote({ user_id: u.id, shelf, title: b.title, note: b.note ?? "", message_id: null });
      await log("notes", id, { status: "deleted" });
    });
    return { ...(await store.note(id)), undo };
  }
  // Правка заметки: готово (done, с оценкой rating 1–10 или без), вернуть на полку (open), удалить (deleted — в корзину),
  // переложить (shelf), переименовать, пометка. Отменяется, как правка задачи.
  const noteRow = p.match(/^\/api\/notes\/(\d+)$/);
  if (m === "POST" && noteRow) {
    const b = parseBody(z.object({
      status: z.enum(["open", "done", "deleted"]).optional(), shelf: ShelfKey.optional(), title: z.string().trim().min(1).max(NOTE_TITLE_MAX).optional(),
      note: z.string().trim().max(NOTE_TEXT_MAX).optional(), rating: z.number().int().min(1).max(10).nullable().optional(),
    }), await readJson(req));
    const n = await store.note(Number(noteRow[1]));
    if (!n || n.user_id !== u.id || n.status === "purged") throw new HttpError(404, "нет заметки");
    if (!Object.keys(b).length) throw new HttpError(400, "нужно status, shelf, title, note или rating");
    const what = b.status === "deleted" ? "🗑" : b.status === "done" ? "✓" : b.status === "open" ? "↺" : "✎";
    const undo = await pipeline.manual(u, `${what} ${n.title}`, async (log) => {
      await log("notes", n.id, { status: n.status, shelf: n.shelf, title: n.title, note: n.note, rating: n.rating });
      // Вернули на полку — оценка снимается: она была за «готово».
      await store.updateNote(n.id, b.status === "open" && b.rating === undefined ? { ...b, rating: null } : b);
    });
    return { ...(await store.note(n.id)), undo };
  }
  return NEXT;
}
