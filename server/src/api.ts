import http from "node:http";
import { sendBody } from "./compress.ts";
import { authByToken, clientMeta } from "./auth.ts";
import { answeredBirthday, birthdayReply } from "./birthday.ts";
import { countFeature, featureClient } from "./feature-events.ts";
import { featureOfApi } from "./feature-list.ts";
import type { User } from "./db.ts";
import { dayKey } from "./time.ts";
import { enterUser } from "./llm.ts";
import { noteActive, noteHttp } from "./server-metrics.ts";
import { bumpSync, SYNC_QUIET, syncOf } from "./sync.ts";
import { HttpError } from "./api/http.ts";
import { NEXT, createCtx, type ApiCtx, type ApiReq, type OpenReq, type ApiDeps } from "./api/ctx.ts";
import { requestKeyOf, createOnce } from "./api/once.ts";
import { openRoutes } from "./api/static.ts";
import { todayRoutes } from "./api/today.ts";
import { diaryRoutes, diaryListRoutes } from "./api/diary.ts";
import { accountRoutes } from "./api/account.ts";
import { habitsRoutes } from "./api/habits.ts";
import { habitGroupsRoutes } from "./api/habitgroups.ts";
import { adminRoutes } from "./api/admin.ts";
import { loginRoutes, logoutRoutes, sessionRoutes } from "./api/auth.ts";
import { pushActRoutes, notifyRoutes } from "./api/notify.ts";
import { syncRoutes, desktopDayRoutes } from "./api/desktop.ts";
import { eventsRoutes } from "./api/events.ts";
import { settingsRoutes } from "./api/settings.ts";
import { profileRoutes } from "./api/profile.ts";
import { trashRoutes, plansRoutes } from "./api/plans.ts";
import { tasksRoutes } from "./api/tasks.ts";
import { taskGroupRoutes } from "./api/taskgroups.ts";
import { notesRoutes } from "./api/notes.ts";
import { datesRoutes } from "./api/dates.ts";
import { activityReadRoutes, activityRoutes } from "./api/activity.ts";
import { moneyRoutes } from "./api/money.ts";
import { inputRoutes } from "./api/input.ts";

// HTTP: API для веб-приложения, десктопа и айфона (Bearer-ключ после входа логином и паролем или ключ из /token в боте)
// и webhook Telegram.

export { userByToken } from "./auth.ts";
export { HttpError, clientIp } from "./api/http.ts";
export { REQUEST_KEY_RE } from "./api/once.ts";
export { fileEtag, notModified, pageCsp, serveDesktop, staticCacheControl } from "./api/static.ts";
export { dayJson, todayJson } from "./api/today.ts";
export { searchDiary } from "./api/diary.ts";
export { usageReport, type UsageSum } from "./api/account.ts";
export type { ApiDeps } from "./api/ctx.ts";

/** Первый обработчик темы, чей адрес (ответ — не NEXT), по порядку списка; ни одного — NEXT. */
async function first<R>(r: R, c: ApiCtx, hs: ((r: R, c: ApiCtx) => Promise<unknown>)[]): Promise<unknown> {
  for (const h of hs) {
    const out = await h(r, c);
    if (out !== NEXT) return out;
  }
  return NEXT;
}

export function createApi(deps: ApiDeps) {
  const c = createCtx(deps);
  const { store } = c;
  const { once, replayed } = createOnce(store);

  /** Кто сделал запрос и с какого клиента — для счётчика фич по ручкам API (feature-list.ts api), считается после удачного ответа. */
  const askedBy = new WeakMap<http.IncomingMessage, { user: User; client: string }>();

  // Порядок проверки адресов — как в списках ниже (раньше — одна цепочка «если адрес такой-то» здесь).
  async function route(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? "/", "http://local");
    const p = url.pathname;
    const q = (k: string) => url.searchParams.get(k) ?? undefined;
    const m = req.method ?? "GET";
    const o: OpenReq = { req, res, url, p, q, m };
    const open = await first(o, c, [openRoutes, loginRoutes, pushActRoutes]);
    if (open !== NEXT) return open;

    const token = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    // Клиент и версия — из заголовков X-Maid-Client / X-Maid-Version по белому списку (auth.ts clientMeta); IP не храним.
    // Пачка счётчиков уходит и из фоновой вкладки, и при выходе — присутствия она не отмечает (auth.ts quiet).
    const quiet = m === "POST" && (p === "/api/events/usage" || p === "/api/events/crash" || p === "/api/desktop/update-status");
    const auth = await authByToken(store, token, clientMeta(req.headers), { quiet });
    if (!auth) throw new HttpError(401, "нужен вход (логин и пароль) или ключ");
    const u = auth.user;
    enterUser(u.id); // расход ИИ в этом запросе — на счёт этого человека
    noteActive(u.id); // «активных за минуту» для «Здоровья сервера» (server-metrics.ts) — только число
    // Клиент для счётчиков фич: виджет и быстрая запись — «desktop», без заголовка — «other» (feature-events.ts).
    const client = featureClient(clientMeta(req.headers).client);
    askedBy.set(req, { user: u, client });
    // Защита от дублей при повторе (ревью Н-08): меняющий запрос с номером (заголовок Idempotency-Key) выполняется один раз —
    // повтор с тем же номером получает прежний ответ (once). Без номера — как раньше.
    const ctx: Ctx = { url, p, q, m, token, auth, u, client };
    const rk = m === "GET" ? null : requestKeyOf(req.headers);
    if (!rk) return routeAs(req, res, ctx);
    const out = await once(req, u.id, `${m} ${p}${url.search} ${rk}`, () => routeAs(req, res, ctx));
    // При повторе HTTP-запроса once обходит Pipeline. Не возвращать старую дату после очистки профиля.
    if (replayed.has(req) && (p === "/api/input" || p === "/api/voice") && out && typeof out === "object"
      && "messageId" in out && typeof out.messageId === "number") {
      const msg = await store.message(out.messageId);
      const owner = msg?.user_id === u.id && answeredBirthday(msg);
      if (owner) return { ...out, text: await birthdayReply(store, u, owner, dayKey(new Date(), u.tz)) };
    }
    return out;
  }

  type Ctx = {
    url: URL; p: string; q: (k: string) => string | undefined; m: string; token: string;
    auth: NonNullable<Awaited<ReturnType<typeof authByToken>>>; u: User; client: ReturnType<typeof featureClient>;
  };
  /** Ручки /api после входа (route: вход проверен, номер запроса учтён). */
  async function routeAs(req: http.IncomingMessage, res: http.ServerResponse, { url, p, q, m, token, auth, u, client }: Ctx) {
    const r: ApiReq = { req, res, url, p, q, m, token, auth, u, client, today: "" };
    const early = await first(r, c, [syncRoutes, desktopDayRoutes, adminRoutes, eventsRoutes, logoutRoutes]);
    if (early !== NEXT) return early;
    r.today = dayKey(new Date(), u.tz);
    const out = await first(r, c, [
      accountRoutes, sessionRoutes, settingsRoutes, notifyRoutes, todayRoutes, profileRoutes, diaryRoutes, trashRoutes, tasksRoutes, taskGroupRoutes, notesRoutes,
      datesRoutes, activityReadRoutes, plansRoutes, habitsRoutes, habitGroupsRoutes, moneyRoutes, diaryListRoutes, inputRoutes, activityRoutes,
    ]);
    if (out !== NEXT) return out;
    throw new HttpError(404, "нет такого адреса");
  }

  return http.createServer(async (req, res) => {
    // Запросы в минуту, время ответа и 5xx для «Здоровья сервера» (server-metrics.ts): две метки времени на запрос, без адресов.
    // По close, а не finish: оборванный клиентом до конца ответа (таймаут, закрытая вкладка) finish не получает, а close — всегда.
    const t0 = performance.now();
    res.once("close", () => noteHttp(performance.now() - t0, res.statusCode, !res.writableFinished));
    try {
      const out = await route(req, res);
      // Удачный запрос к ручке-фиче — ещё одно использование (в памяти, в базу — пачкой раз в минуту). Повтор того же
      // сообщения (/api/input, /api/voice с прежним id после обрыва связи: разбор ответил duplicate) — не в счёт.
      const who = askedBy.get(req);
      const used = who && featureOfApi(req.method ?? "GET", new URL(req.url ?? "/", "http://local").pathname);
      // Повтор запроса с прежним номером (Idempotency-Key, once) — тоже: ответ запомненный, ничего не делалось.
      const replay = replayed.has(req);
      const again = replay || (typeof out === "object" && out !== null && "messageId" in out && (out as { duplicate?: boolean }).duplicate === true);
      if (who && used && !again) countFeature(who.user, who.client, used);
      // Удачная правка (не GET и не счётчики) — новая версия данных; в ответе — уже новая, чтобы сайт не перечитывал свою же правку.
      const path = new URL(req.url ?? "/", "http://local").pathname;
      if (who && req.method !== "GET" && !SYNC_QUIET.test(path) && !replay) bumpSync(who.user.id);
      if (out === undefined) return;
      // Ответ от 1 КБ — сжатым, если клиент умеет (compress.ts, С-09): «сегодня» виджета 47 КБ → ~3 КБ.
      await sendBody(req, res, 200, {
        "Content-Type": "application/json; charset=utf-8",
        ...(who ? { "X-Maid-Sync": syncOf(who.user.id) } : {}),
        ...(replay ? { "X-Maid-Replay": "1" } : {}),
      }, JSON.stringify(out));
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error("[api]", e);
      if (!res.headersSent) res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: e instanceof HttpError ? e.message : "ошибка сервера", ...(e instanceof HttpError ? e.extra : {}) }));
    }
  });
}
