import { z } from "zod";
import { clientMeta } from "../auth.ts";
import { acceptUsage, USAGE_MAX_KEYS } from "../feature-events.ts";
import { acceptCrashes, CRASH_MAX_ITEMS } from "../crashes.ts";
import { HttpError, readJson, parseBody } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";

// Счётчики фич и падения программы на ПК от клиентов.

/** Счётчики фич (feature-events.ts) и падения программы на ПК (crashes.ts). */
export async function eventsRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, m, u } = r;
  const { store, knownDesktopVersion } = c;
  // Счётчики фич от клиента (этап 3 админки): { client?, counts: { фича: сколько } } раз в 10 минут и при уходе со страницы.
  // Клиент — по заголовку X-Maid-Client (нет — из тела, тоже по белому списку); чаще раза в минуту — 429 (feature-events.ts).
  if (m === "POST" && p === "/api/events/usage") {
    const b = parseBody(z.object({ client: z.string().max(40).optional(), counts: z.record(z.string().max(60), z.number()) }), await readJson(req, 20_000));
    if (Object.keys(b.counts).length > USAGE_MAX_KEYS) throw new HttpError(400, `не больше ${USAGE_MAX_KEYS} фич в пачке`);
    const from = clientMeta(req.headers).client || clientMeta({ "x-maid-client": b.client }).client;
    const r = acceptUsage(u, from, b.counts);
    if (!r.ok) throw new HttpError(429, `счётчики — не чаще раза в минуту, через ${r.wait} с`);
    return r;
  }
  // Падения программы на ПК (этап 5, crashes.ts): { items: [{ version, process, kind, place, fp, count }] } раз в 10 минут и при
  // выходе. Только эти поля и по белому списку (остальное — и текст ошибки, если пришлют, — не берётся); больше CRASH_MAX_ITEMS — 400,
  // чаще раза в минуту — 429.
  if (m === "POST" && p === "/api/events/crash") {
    const b = parseBody(z.object({ items: z.array(z.unknown()).max(CRASH_MAX_ITEMS, `не больше ${CRASH_MAX_ITEMS} записей в пачке`) }), await readJson(req, 50_000));
    const r = await acceptCrashes(store, u, b.items, Date.now(), await knownDesktopVersion());
    if (!r.ok) throw new HttpError(429, `падения — не чаще раза в минуту, через ${r.wait} с`);
    return r;
  }
  return NEXT;
}
