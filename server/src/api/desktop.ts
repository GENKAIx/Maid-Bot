import { z } from "zod";
import { clientMeta, tokenHash } from "../auth.ts";
import { noteDesktopDay } from "../crashes.ts";
import { syncOf } from "../sync.ts";
import { DESK_PREFS_BODY_MAX, DeskPrefsBody, deskPrefsGet, deskPrefsRev, deskPrefsSet } from "../deskprefs.ts";
import { HttpError, readJson, parseBody } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";

// Версия данных и настройки виджета в учётной записи; день программы на ПК.

// В отчёте с ПК допустимы только известные коды. Произвольные сообщения об ошибке могут содержать пути и адреса.
const DesktopUpdateBody = z.strictObject({
  status: z.enum(["checking", "latest", "available", "downloading", "waiting", "ready", "error"]),
  next: z.string().regex(/^\d{1,3}\.\d{1,3}\.\d{1,4}$/).optional(),
  percent: z.number().int().min(0).max(100).optional(),
  auto: z.boolean(),
  error: z.enum(["network", "check", "download", "install", "missing", "storage"]).optional(),
}).refine((b) => (b.status === "error") === Boolean(b.error))
  .refine((b) => Boolean(b.next) || !["available", "downloading", "waiting", "ready"].includes(b.status));

/** Версия данных (sync.ts) и настройки виджета в учётной записи (deskprefs.ts). */
export async function syncRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, m, u } = r;
  const { store } = c;
  // Версия данных (sync.ts): сайт спрашивает её раз в несколько секунд и перечитывает экран, если правили где-то ещё.
  // wp — номер правки настроек виджета в учётной записи (deskprefs.ts): программа на ПК по нему подхватывает правку с другого ПК.
  if (m === "GET" && p === "/api/sync") return { v: syncOf(u.id), wp: await deskPrefsRev(store, u.id) };
  // Настройки виджета в учётной записи (И-02, решение 64): только известные ключи и типы, тело до DESK_PREFS_BODY_MAX.
  if (m === "GET" && p === "/api/desktop/prefs") return deskPrefsGet(store, u.id);
  if (m === "POST" && p === "/api/desktop/prefs") return deskPrefsSet(store, u.id, parseBody(DeskPrefsBody, await readJson(req, DESK_PREFS_BODY_MAX)));
  if (m === "POST" && p === "/api/desktop/update-status") {
    const { version } = clientMeta(req.headers);
    if (r.client !== "desktop" || !version) throw new HttpError(400, "нужна версия программы на ПК");
    const body = parseBody(DesktopUpdateBody, await readJson(req, 1024));
    if (!await store.noteDesktopUpdate(tokenHash(r.token), version, body)) throw new HttpError(403, "нужен вход с ПК");
    return { ok: true };
  }
  return NEXT;
}

/** Отметка дня программы на ПК (crashes.ts desktop_days); ответа не даёт. */
export async function desktopDayRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, u, client } = r;
  const { store, knownDesktopVersion } = c;
  // Программа на ПК этой версии была у человека сегодня (crashes.ts desktop_days): база доли людей с падением по версии.
  if (client === "desktop") await noteDesktopDay(store, u, clientMeta(req.headers).version, new Date(), await knownDesktopVersion());
  return NEXT;
}
