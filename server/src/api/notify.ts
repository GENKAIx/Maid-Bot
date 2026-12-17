import { z } from "zod";
import { pwChangedKey } from "../auth.ts";
import { countFeature } from "../feature-events.ts";
import { historyOf, NOTICE_KINDS } from "../notices.ts";
import { habitButtons, type Button } from "../scheduler.ts";
import { switchOffText, switchOn } from "../switches.ts";
import { deliverToWidget } from "../announce.ts";
import { copySettled } from "../settled.ts";
import { HttpError, readJson, parseBody } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq, type OpenReq } from "./ctx.ts";

// Уведомления: кнопка в push (без входа), подписка Web Push, лента и история писем.

/** До входа: кнопка в push-уведомлении по подписи сервера (push.ts). */
export async function pushActRoutes(r: OpenReq, c: ApiCtx): Promise<unknown> {
  const { req, p, m } = r;
  const { deps, store, runButton } = c;
  // Кнопка в push-уведомлении: без входа, по подписи сервера (см. push.ts).
  if (m === "POST" && p === "/api/push/act") {
    if (!deps.push?.ready) throw new HttpError(404, "push выключен");
    const b = parseBody(z.object({ act: z.string().min(1).max(4000), action: z.coerce.number().int().min(0).max(9) }), await readJson(req));
    const a = deps.push.action(b.act, b.action);
    if (!a) throw new HttpError(403, "кнопка устарела");
    // Пароль сменили после этого уведомления — его кнопки не действуют (браузер мог быть чужим; auth.ts setPassword).
    if (a.issued < Number((await store.kvGet(pwChangedKey(a.userId))) ?? 0)) throw new HttpError(403, "кнопка устарела");
    const owner = await store.user(a.userId);
    if (!owner) throw new HttpError(404, "нет пользователя");
    const r = await runButton(owner, a.data, a.all);
    countFeature(owner, "push", "push.act"); // кнопка сработала — тогда и в счёт
    if (typeof r === "string") return { text: r };
    // Кнопки ответа («↩ Отменить» после «Реже такое»): тот же подписанный список, сервис-воркер покажет их в ответе (sw.js).
    const buttons = r.buttons ?? [];
    return { text: r.text, actions: buttons.slice(0, 2).map((b, i) => ({ action: String(i), title: b.text })), act: buttons.length ? deps.push.sign(owner.id, buttons) : "" };
  }
  return NEXT;
}

/** Web Push (ключ, подписка, проверка), лента уведомлений и история писем. */
export async function notifyRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, q, m, u, today } = r;
  const { deps, store } = c;
  // Web Push: ключ, подписка браузера, проверка.
  if (m === "GET" && p === "/api/push/key") return { key: deps.push?.ready ? deps.push.publicKey : "", subs: await store.pushSubsOf(u.id) };
  if (m === "POST" && p === "/api/push/subscribe") {
    if (!deps.push?.ready) throw new HttpError(404, "push выключен: нет ключей VAPID на сервере");
    const b = parseBody(z.object({
      endpoint: z.string().url().max(2000), keys: z.object({ p256dh: z.string(), auth: z.string() }), label: z.string().max(80).optional(),
    }), await readJson(req));
    await store.addPushSub({ endpoint: b.endpoint, userId: u.id, keys: b.keys, label: b.label ?? "web" });
    return { ok: true };
  }
  // Уведомления, что ещё висят на этом устройстве (метки maid-<ключ>, settled.ts): какие уже решены где-то ещё — сайт их закроет.
  if (m === "POST" && p === "/api/push/settled") {
    const { tags } = parseBody(z.object({ tags: z.array(z.string().max(300)).max(50) }), await readJson(req));
    const out: string[] = [];
    for (const t of new Set(tags)) if (t.startsWith("maid-") && (await copySettled(store, u, t.slice(5)))) out.push(t);
    return { settled: out };
  }
  if (m === "POST" && p === "/api/push/unsubscribe") {
    const b = parseBody(z.object({ endpoint: z.string().max(2000) }), await readJson(req));
    const own = (await store.pushSubsOf(u.id)).some((s) => s.endpoint === b.endpoint);
    if (own) await store.dropPushSub(b.endpoint);
    return { ok: own };
  }
  if (m === "POST" && p === "/api/push/test") {
    if (!deps.push?.ready) throw new HttpError(404, "push выключен");
    if (!switchOn("push")) throw new HttpError(409, switchOffText("push"));
    const sent = await deps.push.send(u, "🔔 Проверка уведомлений\nЕсли вы это видите — всё работает.", "happy",
      (await store.habitsOn(u.id, today)).slice(0, 1).map((h) => habitButtons(h.id, today)[0]));
    return { sent };
  }
  // Лента уведомлений для горничной на ПК: ?after=<id> — только новые; пусто — последние.
  if (m === "GET" && p === "/api/notices") {
    const after = Number(q("after") ?? 0);
    // Объявления «в виджет» (этап 6, announce.ts) — строкой в ленту, один раз. Только когда виджет уже знает, где он в ленте
    // (after > 0): первый опрос лишь запоминает последнее письмо и не показывает его — объявление пропало бы.
    if (after > 0) await deliverToWidget(store, u).catch((e) => console.error("[announce]", (e as Error).message));
    const rows = await store.noticesAfter(u.id, Number.isFinite(after) ? after : 0, after ? 20 : 1);
    // Своих писем ещё нет — первый опрос получает «метку места» (номер последнего письма в ленте вообще, без текста): виджет
    // запоминает её и дальше спрашивает after > 0, поэтому и объявление, и первое обычное письмо он покажет, а не проглотит.
    if (!(after > 0) && !rows.length) {
      const cursor = await store.noticeCursor();
      return cursor > 0 ? [{ id: cursor, user_id: u.id, text: "", emotion: "neutral", buttons: [], at: new Date().toISOString(), kind: "cursor" }] : [];
    }
    return rows.map(({ event_id, event_date, ...r }) => ({
      ...r, buttons: r.buttons ? (JSON.parse(r.buttons) as Button[]) : [],
      ...(event_id && event_date ? { eventId: event_id, eventDate: event_date } : {}),
    }));
  }
  // История писем горничной: ?kinds=morning,plan — только этих видов, ?before=<id> — старше этого письма.
  if (m === "GET" && p === "/api/history") {
    const kinds = (q("kinds") ?? "").split(",").filter((k): k is (typeof NOTICE_KINDS)[number] => (NOTICE_KINDS as readonly string[]).includes(k));
    const before = Number(q("before") ?? 0), limit = Number(q("limit") ?? 50);
    return historyOf(store, u.id, { kinds, before: Number.isFinite(before) ? before : 0, limit: Number.isFinite(limit) ? limit : 50 });
  }
  return NEXT;
}
