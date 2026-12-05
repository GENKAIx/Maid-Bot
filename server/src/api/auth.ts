import { z } from "zod";
import { clientMeta, login, loginWaitText, PASSWORD_MAX, PASSWORD_MIN, setPassword, tokenHash, verifyPassword } from "../auth.ts";
import { passwordChangedText } from "../password.ts";
import { FROZEN_TEXT } from "../access.ts";
import { HttpError, readJson, parseBody, clientIp } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq, type OpenReq } from "./ctx.ts";

// Вход: логин и пароль, открытые сведения для экрана входа, выход, входы на других устройствах, смена пароля.

/** До входа: POST /api/login и GET /api/public. */
export async function loginRoutes(r: OpenReq, c: ApiCtx): Promise<unknown> {
  const { req, p, m } = r;
  const { deps, store, gate, guessAlert } = c;
  if (m === "POST" && p === "/api/login") {
    const b = parseBody(
      z.object({ login: z.string().min(1).max(80), password: z.string().min(1).max(200), label: z.string().max(80).optional() }),
      await readJson(req),
    );
    const ip = clientIp(req);
    const a = gate.begin(ip, b.login);
    if (typeof a === "number") throw new HttpError(429, loginWaitText(a));
    let r: Awaited<ReturnType<typeof login>>;
    try {
      // Этот логин подбирают (с любых адресов) — проверка ждёт, до нескольких секунд; логин целиком не запирается (ревью Б-10).
      await a.pause();
      r = await login(store, b.login, b.password, b.label ?? "web", clientMeta(req.headers));
    } catch (e) {
      a.cancel();
      throw e;
    }
    if (r && "frozen" in r) {
      a.ok();
      throw new HttpError(403, FROZEN_TEXT);
    }
    if (!r) {
      if (a.fail()) guessAlert(b.login);
      throw new HttpError(401, "неверный логин или пароль");
    }
    a.ok();
    // Вошёл паролем — сообщение бота с паролем больше не нужно (ревью Б-08): убрать, не задерживая ответ.
    void deps.secrets?.drop(r.user.id, "password").catch((e) => console.error("[secret msg]", (e as Error)?.message ?? e));
    return { token: r.token };
  }

  // Открытые сведения для экрана входа: какой бот у этого сервера.
  if (m === "GET" && p === "/api/public") return { bot: deps.botName?.() ?? null };
  return NEXT;
}

/** POST /api/logout. */
export async function logoutRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { p, m, token } = r;
  const { store } = c;
  if (m === "POST" && p === "/api/logout") {
    await store.dropSession(tokenHash(token));
    return { ok: true };
  }
  return NEXT;
}

/** Входы на других устройствах и смена пароля. */
export async function sessionRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, m, token, u } = r;
  const { deps, store, gate, guessAlert } = c;
  // Выйти на другом устройстве (потерянный телефон, старый ПК).
  if (m === "POST" && p === "/api/sessions/drop") {
    const b = parseBody(z.object({ id: z.string().regex(/^[0-9a-f]{16}$/) }), await readJson(req));
    if (!(await store.dropSessionOf(u.id, b.id))) throw new HttpError(404, "нет такого входа");
    return { ok: true, sessions: await store.sessionsOf(u.id) };
  }
  // Выйти на всех остальных устройствах (старые входы копятся).
  if (m === "POST" && p === "/api/sessions/drop-others") {
    const dropped = await store.dropOtherSessions(u.id, tokenHash(token));
    return { ok: true, dropped, sessions: await store.sessionsOf(u.id) };
  }
  // Сменить пароль самому (ревью Б-09, 04.12.2026; «Настройки → Вход и устройства»): старый и новый, от PASSWORD_MIN знаков.
  // Подбор старого пароля ограничен так же, как вход (LoginGate по логину человека). Неверный старый — 403, не 401: на 401 сайт
  // выходит из аккаунта. Удачно — закрыты все входы, кроме этого (closed — сколько), сообщение бота с паролем убирается,
  // письмо «пароль изменён» (Send: лента, push, Telegram).
  if (m === "POST" && p === "/api/password") {
    const b = parseBody(z.object({
      old: z.string().min(1).max(PASSWORD_MAX),
      password: z.string().min(PASSWORD_MIN, `не короче ${PASSWORD_MIN} знаков`).max(PASSWORD_MAX),
      endpoint: z.string().max(2000).optional(), // push-подписка этого браузера — остаётся, остальные убираются
    }), await readJson(req));
    const me = await store.user(u.id);
    if (!me?.login) throw new HttpError(409, "у аккаунта нет логина для входа: напишите горничной /password в Telegram");
    if (b.password.normalize("NFKC") === b.old.normalize("NFKC")) throw new HttpError(400, "новый пароль такой же, как старый");
    const ip = clientIp(req);
    const a = gate.begin(ip, me.login);
    if (typeof a === "number") throw new HttpError(429, loginWaitText(a));
    let right: boolean;
    try {
      await a.pause();
      right = await verifyPassword(b.old, me.password_hash);
    } catch (e) {
      a.cancel();
      throw e;
    }
    if (!right) {
      if (a.fail()) guessAlert(me.login);
      throw new HttpError(403, "старый пароль не подходит");
    }
    a.ok();
    const mine = b.endpoint && (await store.pushSubsOf(u.id)).some((x) => x.endpoint === b.endpoint) ? b.endpoint : undefined;
    const closed = await setPassword(store, u.id, b.password, tokenHash(token), mine);
    void deps.secrets?.drop(u.id, "password").catch((e) => console.error("[secret msg]", (e as Error)?.message ?? e));
    if (deps.send) void deps.send(me, passwordChangedText(me), "neutral", undefined, "other").catch((e) => console.error("[password] письмо:", (e as Error)?.message ?? e));
    return { ok: true, closed, sessions: await store.sessionsOf(u.id) };
  }
  return NEXT;
}
