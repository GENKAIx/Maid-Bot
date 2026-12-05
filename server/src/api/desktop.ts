import { clientMeta } from "../auth.ts";
import { noteDesktopDay } from "../crashes.ts";
import { syncOf } from "../sync.ts";
import { DESK_PREFS_BODY_MAX, DeskPrefsBody, deskPrefsGet, deskPrefsRev, deskPrefsSet } from "../deskprefs.ts";
import { readJson, parseBody } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";

// Версия данных и настройки виджета в учётной записи; день программы на ПК.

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
