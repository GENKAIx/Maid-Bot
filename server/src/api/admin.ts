import http from "node:http";
import { z } from "zod";
import { previewCookie } from "../preview.ts";
import { isAdmin, tokenHash } from "../auth.ts";
import { adminJournal, adminUntil, adminWaitText, confirmAdminCode, issueAdminCode, leaveAdmin } from "../admin.ts";
import { accountAction, accountCard, AccountError, accountReason, MAX_ACCOUNT_ID } from "../admin-account.ts";
import { createTestAccount, testAccountAction, testsView } from "../admin-tests.ts";
import { adminAudience, adminFeatures, adminHealth, adminOverview, adminPayments, adminQualityReport, adminSpend, adminUsers } from "../admin-stats.ts";
import { cachedAnalytics, parseAnalyticsQuery } from "../admin-analytics.ts";
import type { User } from "../db.ts";
import { applyTariffs, TariffError, tariffsView, undoTariff } from "../tariffs.ts";
import { AlertError } from "../alerts.ts";
import { DbCopyBusy } from "../snapshot.ts";
import { adminCrashes } from "../crashes.ts";
import { changeRelease, editNotes, ReleaseError, releasesView } from "../releases.ts";
import { setSwitch, switchesView } from "../switches.ts";
import { promptCard, promptsView, savePrompt, selectPrompt } from "../prompts.ts";
import { publishRina, restoreRina, RINA_BODY_MAX, rinaVersionView, rinaView, saveRinaDraft } from "../rina.ts";
import { createPromo, promoView, togglePromo } from "../promo.ts";
import { ticketAction, ticketCard, ticketsView } from "../support.ts";
import { announcementsView, createAnnouncement, toggleAnnouncement } from "../announce.ts";
import { prognosisView } from "../prognosis.ts";
import { healthRange, serverLoad } from "../server-metrics.ts";
import { OpenRouterBillError } from "../openrouter-bill.ts";
import { readCatalog } from "../catalog.ts";
import { HttpError, readJson, parseBody, stage6 } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";

// Админка: /api/admin/* — только админу (не админу — 404), всё, кроме состояния и входа по коду, — после кода.

/** Ошибка проверки действия с аккаунтом (admin-account.ts) — в ответ с её кодом. */
function guard<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof AccountError) throw new HttpError(e.status, e.message);
    throw e;
  }
}
async function guardAsync<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AccountError) throw new HttpError(e.status, e.message);
    throw e;
  }
}

/** /api/admin/*: не админу — как будто адреса нет; админу — adminApi. */
export async function adminRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, res, p, m, token, auth, u } = r;
  if (p.startsWith("/api/admin/")) {
    // Не админу — как будто адреса нет.
    if (!isAdmin(u, auth.via)) throw new HttpError(404, "нет такого адреса");
    return adminApi(c, u, tokenHash(token).slice(0, 16), m, p, req, res, tokenHash(token));
  }
  return NEXT;
}

/** /api/admin/* (admin.ts): состояние и вход по коду — сразу, остальное — только после подтверждённого кода. sid — эта сессия. */
export async function adminApi(c: ApiCtx, u: User, sid: string, m: string, p: string, req: http.IncomingMessage, res: http.ServerResponse, hash: string) {
  const { deps, store, alerts, copies, orBill, previews, previewFiles, desktopYml, desktopNotes } = c;
  if (m === "GET" && p === "/api/admin/state") return { until: await adminUntil(store, sid), telegram: Boolean(deps.adminCode) };
  if (m === "POST" && p === "/api/admin/code") {
    if (!deps.adminCode) throw new HttpError(503, "бот выключен — код некуда прислать");
    const r = await issueAdminCode(store, u, sid, deps.adminCode);
    // Общий предел кодов и неверных попыток (admin.ts, ревью Б-36): пауза до конца окна, владельцу уже написано в Telegram.
    if (r.limit) {
      throw new HttpError(429, `${r.limit === "codes" ? "Слишком много кодов" : "Слишком много неверных кодов"} за последнее время. ` +
        `Новый код можно получить через ${adminWaitText(r.wait * 1000)}.`);
    }
    if (r.wait) throw new HttpError(429, `новый код — через ${r.wait} с`);
    return { sent: true };
  }
  if (m === "POST" && p === "/api/admin/confirm") {
    const b = parseBody(z.object({ code: z.string().trim().regex(/^\d{6}$/, "код — 6 цифр") }), await readJson(req));
    const r = await confirmAdminCode(store, u, sid, b.code, new Date(), deps.adminCode);
    if (r.ok) return { until: r.until };
    if (r.why === "limit") throw new HttpError(429, `Слишком много неверных кодов. Код сгорел, новый можно получить через ${adminWaitText(r.wait)}.`);
    const msg = { none: "сначала попросите код", expired: "код устарел — попросите новый", locked: "слишком много попыток — попросите новый код", wrong: `неверный код, осталось попыток: ${r.left}` }[r.why];
    throw new HttpError(400, msg);
  }
  if (!(await adminUntil(store, sid))) throw new HttpError(403, "вход в админку не подтверждён");
  if (m === "POST" && p === "/api/admin/leave") {
    await leaveAdmin(store, u, sid);
    previews.drop(hash);
    return { ok: true };
  }
  // Живой показ виджета в «Витрине» (preview.ts): пропуск в cookie до конца входа в админку; новый пропуск — в журнал.
  if (m === "POST" && p === "/api/admin/preview") {
    const until = new Date((await adminUntil(store, sid))!);
    const pass = previews.issue(hash, until);
    if (pass.fresh) await store.addAdminLog(u.id, "preview", "", new Date(), "витрина: живой показ виджета");
    void previewFiles.list().catch(() => {}); // метки — заранее, пока сайт ставит iframe
    res.setHeader("Set-Cookie", previewCookie(pass.key, until, req.headers["x-forwarded-proto"] === "https"));
    return { until: until.toISOString() };
  }
  const days = Number(new URL(req.url ?? "/", "http://local").searchParams.get("days")) || 30;
  if (m === "GET" && p === "/api/admin/overview") return adminOverview(store);
  if (m === "GET" && p === "/api/admin/users") return adminUsers(store);
  if (m === "GET" && p === "/api/admin/spend") return adminSpend(store, days);
  // «Счёт OpenRouter» (openrouter-bill.ts): что насчитал сам OpenRouter за 30 дней UTC, сверка с llm_usage по дням; «Обновить» —
  // с причиной (в журнал админа), не чаще раза в минуту (429). Ключа в ответе нет.
  if (m === "GET" && p === "/api/admin/openrouter") return orBill.view();
  if (m === "POST" && p === "/api/admin/openrouter/refresh") {
    const b = (await readJson(req, 20_000)) as Record<string, unknown> | null;
    const reason = guard(() => accountReason(b?.reason));
    try {
      await orBill.manual(u.id, reason);
    } catch (e) {
      if (e instanceof OpenRouterBillError) throw new HttpError(e.status, e.message);
      throw e;
    }
    return orBill.view();
  }
  if (m === "GET" && p === "/api/admin/audience") return adminAudience(store);
  if (m === "GET" && p === "/api/admin/quality") return adminQualityReport(store, days);
  if (m === "GET" && p === "/api/admin/health") return adminHealth(store);
  // Нагрузка сервера (server-metrics.ts): снимки раз в минуту за ?range=1h|24h|7d (иначе 24h), пик за сутки, «Сколько выдержит».
  if (m === "GET" && p === "/api/admin/health/load") {
    return serverLoad(store, healthRange(new URL(req.url ?? "/", "http://local").searchParams.get("range")), new Date(), { rpm: deps.llmRpm ?? 0 });
  }
  if (m === "GET" && p === "/api/admin/features") return adminFeatures(store);
  // Аналитика (этап 1, admin-analytics.ts): ?report=&days=&step=, неверные — 400; ответ считается раз в 60 с (кэш в памяти).
  if (m === "GET" && p === "/api/admin/analytics") return cachedAnalytics(store, parseAnalyticsQuery(req.url));
  if (m === "GET" && p === "/api/admin/log") return adminJournal(store);
  // Оплаты (billing.ts): список без payload и полного charge_id (хвост — для сверки с Telegram), возврат — с записью в журнал.
  if (m === "GET" && p === "/api/admin/payments") return adminPayments(store);
  // Возврат — и из «Оплат», и из карточки аккаунта (этап 3): причина обязательна (в журнал админа), charge — хвост выбранной оплаты
  // («…12345678»): сервер возвращает только последнюю невозвращённую, выбрана другая — 409 без возврата.
  if (m === "POST" && p === "/api/admin/refund") {
    if (!deps.billing) throw new HttpError(503, "оплата выключена");
    const b = parseBody(z.object({ user_id: z.number().int().positive().max(MAX_ACCOUNT_ID), reason: z.unknown(), charge: z.string().max(20).optional() }), await readJson(req));
    const reason = guard(() => accountReason(b.reason));
    const r = await deps.billing.refund(b.user_id, u.id, { reason, charge: b.charge });
    if (!r.ok) throw new HttpError(409, r.text);
    return r;
  }
  // Аккаунт по номеру (этап 3, admin-account.ts): GET — карточка (только числа), POST …/<действие> — продлить, подарок, лимит на
  // сегодня, заморозить, разморозить; причина обязательна, нет такого #id — 404 (и номер больше int4 — тоже 404, а не ошибка базы).
  const acc = /^\/api\/admin\/account\/(\d{1,12})(?:\/([a-z]+))?$/.exec(p);
  if (acc) {
    const id = Number(acc[1]);
    if (id > MAX_ACCOUNT_ID) throw new HttpError(404, `нет аккаунта #${acc[1]}`);
    if (m === "GET" && !acc[2]) return guardAsync(() => accountCard(store, id));
    if (m === "POST" && acc[2]) {
      const body = await readJson(req, 20_000);
      const tell = deps.billing ? (x: User, text: string) => deps.billing!.notify(x, text, false).then(() => {}) : undefined;
      const cancelSub = deps.billing ? (x: User) => deps.billing!.cancel(x) : undefined;
      const tellChat = deps.billing ? (chat: string, text: string) => deps.billing!.tellChat(chat, text).then(() => {}) : undefined;
      const forget = (x: number) => deps.pipeline.gate?.forget(x);
      return guardAsync(() => accountAction({ store, tell, tellChat, cancelSub, forget }, u, id, acc[2], body));
    }
    throw new HttpError(404, "нет такого адреса");
  }
  // Тестовые аккаунты (admin-tests.ts): список (только #id и числа), создать, ключ для программы на ПК, сбросить к чистому. Причина
  // обязательна; логин с паролем и ключ — один раз в ответе (в журнал не идут); ключ и сброс — только тестовому (иначе 403).
  if (m === "GET" && p === "/api/admin/tests") return testsView(store);
  const tst = /^\/api\/admin\/tests(?:\/(\d{1,12})\/(token|reset))?$/.exec(p);
  if (tst && m === "POST") {
    const body = await readJson(req, 20_000);
    const forget = (x: number) => deps.pipeline.gate?.forget(x);
    if (!tst[1]) return guardAsync(() => createTestAccount({ store }, u, body));
    const id = Number(tst[1]);
    if (id > MAX_ACCOUNT_ID) throw new HttpError(404, `нет аккаунта #${tst[1]}`);
    return guardAsync(() => testAccountAction({ store, forget }, u, id, tst[2], body));
  }
  // Тарифы из базы (tariffs.ts): текущие числа, по умолчанию, история и экономика; «Применить» (причина обязательна) и откат —
  // с проверкой чисел (400), строкой истории и записью в журнал админки.
  if (m === "GET" && p === "/api/admin/tariffs") return tariffsView(store);
  if (m === "POST" && (p === "/api/admin/tariffs" || p === "/api/admin/tariffs/undo")) {
    const b = await readJson(req, 20_000);
    const o = (b && typeof b === "object" ? b : {}) as { values?: unknown; reason?: unknown; id?: unknown };
    try {
      const r = p.endsWith("undo") ? await undoTariff(store, u.id, o.id, o.reason) : await applyTariffs(store, u.id, o.values, o.reason);
      return { id: r.id, changes: r.changes, values: r.values };
    } catch (e) {
      if (e instanceof TariffError) throw new HttpError(e.status, e.message);
      throw e;
    }
  }
  // Оповещения (этап 4, alerts.ts): правила, история, изменение правила (причина обязательна, в журнал админа), «Проверить сейчас»
  // и «Тестовое оповещение» — тоже с причиной.
  if (m === "GET" && p === "/api/admin/alerts") return alerts.view();
  if (m === "POST" && p.startsWith("/api/admin/alerts/")) {
    const b = (await readJson(req, 20_000)) as Record<string, unknown> | null;
    try {
      if (p === "/api/admin/alerts/rule") return await alerts.update(u.id, b);
      if (p === "/api/admin/alerts/check") return await alerts.checkNow(u.id, b?.reason);
      if (p === "/api/admin/alerts/test") return await alerts.test(u.id, b?.reason);
    } catch (e) {
      if (e instanceof AlertError) throw new HttpError(e.status, e.message);
      throw e;
    }
    throw new HttpError(404, "нет такого адреса");
  }
  // Копии базы (этап 4, snapshot.ts DbCopies): последние копии и проверки; «Сделать копию сейчас» и «Проверить восстановление» — с
  // причиной, в журнал админа; одна копия за раз (409).
  if (m === "GET" && p === "/api/admin/backups") return copies.view();
  if (m === "POST" && (p === "/api/admin/backups/run" || p === "/api/admin/backups/verify")) {
    const b = (await readJson(req, 20_000)) as Record<string, unknown> | null;
    const reason = guard(() => accountReason(b?.reason));
    const verify = p.endsWith("verify");
    try {
      const r = verify ? await copies.verify(new Date(), u.id) : await copies.run(new Date(), u.id);
      const what = r.status === "skip" ? "пропущено" : verify ? `${r.status}: ${r.file}` : `${r.status}: ${r.file}, ${r.bytes} Б, в Telegram ${r.sent ? "ушла" : "нет"}`;
      await store.addAdminLog(u.id, verify ? "backup_verify" : "backup_run", what, new Date(), reason);
      return { result: r, ...(await copies.view()) };
    } catch (e) {
      if (e instanceof DbCopyBusy) throw new HttpError(409, e.message);
      throw e;
    }
  }
  // Падения программы на ПК (этап 5, crashes.ts): по версиям, места, по дням (?days=, до 90). Только числа.
  if (m === "GET" && p === "/api/admin/crashes") return adminCrashes(store, days);
  // Справочник для разработки (ревью И-06): главы web/src/catalog/NN-имя.md — только админу с кодом, в сборку сайта не входят.
  if (m === "GET" && p === "/api/admin/catalog") return { chapters: await readCatalog() };
  // Поэтапный выпуск (этап 5, releases.ts): настройка, что в latest.yml, люди по версиям; POST — процент или пауза с причиной.
  // «Что нового» (26.11.2026): POST /api/admin/releases/notes { version, notes, reason } — пункты выпуска из истории.
  if (m === "GET" && p === "/api/admin/releases") return releasesView(store, await desktopYml(), new Date(), desktopNotes);
  if (m === "POST" && (p === "/api/admin/releases" || p === "/api/admin/releases/notes")) {
    const b = await readJson(req, 20_000);
    try {
      if (p.endsWith("/notes")) await editNotes(store, u.id, b);
      else await changeRelease(store, u.id, b);
    } catch (e) {
      if (e instanceof ReleaseError) throw new HttpError(e.status, e.message);
      throw e;
    }
    return releasesView(store, await desktopYml(), new Date(), desktopNotes);
  }
  // Этап 6 «Тарифы и управление»: переключатели функций (switches.ts), промокоды (promo.ts), обращения (support.ts), объявления
  // (announce.ts), прогноз (prognosis.ts). Каждое действие — с причиной, сервер пишет его в журнал админа.
  if (m === "GET" && p === "/api/admin/switches") return switchesView(store);
  if (m === "POST" && p === "/api/admin/switches") {
    const b = await readJson(req, 20_000);
    return stage6(() => setSwitch(store, u.id, b));
  }
  if (m === "GET" && p === "/api/admin/promo") return promoView(store);
  if (m === "POST" && (p === "/api/admin/promo" || p === "/api/admin/promo/toggle")) {
    const b = await readJson(req, 20_000);
    return stage6(() => (p.endsWith("toggle") ? togglePromo(store, u.id, b) : createPromo(store, u.id, b)));
  }
  if (m === "GET" && p === "/api/admin/tickets") return ticketsView(store);
  const tk = /^\/api\/admin\/tickets\/(\d{1,10})(?:\/([a-z]+))?$/.exec(p);
  if (tk) {
    const id = Number(tk[1]);
    if (id > MAX_ACCOUNT_ID) throw new HttpError(404, `нет обращения №${tk[1]}`);
    if (m === "GET" && !tk[2]) return stage6(() => ticketCard(store, id));
    if (m === "POST" && tk[2]) {
      const b = await readJson(req, 20_000);
      const tell = deps.billing ? (x: User, text: string) => deps.billing!.notify(x, text, false) : undefined;
      return stage6(() => ticketAction({ store, tell }, u.id, id, tk[2], b));
    }
    throw new HttpError(404, "нет такого адреса");
  }
  if (m === "GET" && p === "/api/admin/announcements") return announcementsView(store);
  if (m === "POST" && (p === "/api/admin/announcements" || p === "/api/admin/announcements/toggle")) {
    const b = await readJson(req, 20_000);
    return stage6(() => (p.endsWith("toggle") ? toggleAnnouncement(store, u.id, b) : createAnnouncement(store, u.id, b)));
  }
  if (m === "GET" && p === "/api/admin/prognosis") return prognosisView(store);
  // Промпты (prompts.ts): список без текстов; карточка — тексты владельца для ИИ (поля body / def / preview); правка — новая версия,
  // выбор — любая версия или «как в коде» (v0). Каждое действие — с причиной в журнал админа (без текста).
  if (m === "GET" && p === "/api/admin/prompts") return promptsView(store);
  const pr = /^\/api\/admin\/prompts\/([a-z][a-z0-9._-]{1,60})(?:\/(save|select))?$/.exec(p);
  if (pr) {
    if (m === "GET" && !pr[2]) return stage6(() => promptCard(store, pr[1]));
    if (m === "POST" && pr[2]) {
      const raw = await readJson(req, 100_000);
      const b = { ...(raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}), id: pr[1] };
      return stage6(() => (pr[2] === "save" ? savePrompt(store, u.id, b) : selectPrompt(store, u.id, b)));
    }
  }
  // «Редактор Рины» (rina.ts): один общий черновик набора реакций и фраз программы на ПК (нет — создаётся из действующей версии),
  // публикация — новая версия с причиной в журнал (без текстов фраз), возврат версии — её тело в черновик.
  if (m === "GET" && p === "/api/admin/rina") return stage6(() => rinaView(store, u.id));
  if (m === "PUT" && p === "/api/admin/rina/draft") {
    const b = await readJson(req, RINA_BODY_MAX + 10_000);
    return stage6(() => saveRinaDraft(store, u.id, b));
  }
  if (m === "POST" && p === "/api/admin/rina/publish") {
    const b = await readJson(req, 10_000);
    return stage6(() => publishRina(store, u.id, b));
  }
  if (m === "POST" && p === "/api/admin/rina/restore") {
    const b = await readJson(req, 10_000);
    return stage6(() => restoreRina(store, u.id, b));
  }
  const rv = /^\/api\/admin\/rina\/versions\/(\d{1,10})$/.exec(p);
  if (m === "GET" && rv) return stage6(() => rinaVersionView(store, Number(rv[1])));
  throw new HttpError(404, "нет такого адреса");
}
