import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { PreviewFiles, PreviewPasses, WIDGET_DIR_DEFAULT } from "../preview.ts";
import { authByToken, isAdmin, LoginGate } from "../auth.ts";
import { adminUntil } from "../admin.ts";
import { guessingText, type SecretMessages } from "../password.ts";
import { featureClient } from "../feature-events.ts";
import type { Store, User } from "../db.ts";
import type { Pipeline } from "../pipeline.ts";
import { Push } from "../push.ts";
import { replanEvents as replanEventsOf, type Button, type Send } from "../scheduler.ts";
import type { City } from "../you.ts";
import type { Access, Refusal } from "../access.ts";
import type { Billing } from "../billing.ts";
import { tariffs } from "../tariffs.ts";
import { Alerts } from "../alerts.ts";
import { DbCopies } from "../snapshot.ts";
import { notesFile, ymlVersion } from "../releases.ts";
import { OpenRouterBill } from "../openrouter-bill.ts";
import { HttpError } from "./http.ts";
import { runYou as runYouOf, runButton as runButtonOf } from "./buttons.ts";

// Общий контекст ручек API: зависимости (ApiDeps → ApiCtx), запрос (OpenReq, ApiReq) и знак «не моя ручка» (NEXT).

/** «Не моя ручка»: обработчик темы отвечает этим, если адрес не его, — route передаёт запрос следующему. */
export const NEXT: unique symbol = Symbol("next");

export interface ApiDeps {
  store: Store;
  pipeline: Pipeline;
  send?: Send;
  webhook?: (req: http.IncomingMessage, res: http.ServerResponse) => unknown;
  /** Папка собранного веб-приложения; пусто — не отдавать. */
  webDir?: string;
  /** Папка обновлений программы для ПК (/desktop/latest.yml, установщик); пусто — не отдавать. */
  desktopDir?: string;
  /** Папка программы на ПК с renderer/ и assets/ — живой показ виджета в «Витрине» админки (preview.ts); по умолчанию desktop/ репозитория. */
  widgetDir?: string;
  push?: Push;
  /** Имя Telegram-бота без @ (ссылка на экране входа); нет бота — undefined. */
  botName?: () => string | undefined;
  /** Счётчик неудачных входов (тесты подставляют свой). */
  loginGate?: LoginGate;
  /** Сообщения бота с паролем и ключом /token (password.ts): вошёл паролем или сменил его — бот убирает своё сообщение с паролем.
   *  Нет бота — нечего убирать. */
  secrets?: SecretMessages;
  /** Куда слать код входа в админку (admin.ts): Telegram владельца; нет — вход в админку недоступен (503). */
  adminCode?: (u: User, text: string) => Promise<void>;
  /** Поиск города для «О вас» (тесты подставляют свой; по умолчанию — геокодер Open-Meteo). */
  cities?: (q: string) => Promise<City[]>;
  /** Подписка Telegram Stars (billing.ts): ссылка на оплату, отмена продления, возврат из админки. Нет — 503 на /api/billing/*. */
  billing?: Billing;
  /** Оповещения владельцу (alerts.ts); нет — свои, с письмом через adminCode всем админам (тесты). */
  alerts?: Alerts;
  /** Ночные копии базы (snapshot.ts); нет — без папки снимков (раздел покажет «не настроено»). */
  copies?: DbCopies;
  /** Потолок провайдера модели, запросов в минуту (config.llm.rpm; 0 — не известен) — для «Сколько выдержит» (server-metrics.ts). */
  llmRpm?: number;
  /** «Счёт OpenRouter» (openrouter-bill.ts); нет — без ключа (блок покажет «ключ не задан»). */
  openrouter?: OpenRouterBill;
}

/** Запрос до входа (route): адрес, метод, параметры. */
export interface OpenReq {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  p: string;
  q: (k: string) => string | undefined;
  m: string;
}
/** Запрос после входа (routeAs): ещё ключ, вход, человек, клиент и его сегодняшний день (today ставится перед ручками, где он нужен). */
export interface ApiReq extends OpenReq {
  token: string;
  auth: NonNullable<Awaited<ReturnType<typeof authByToken>>>;
  u: User;
  client: ReturnType<typeof featureClient>;
  today: string;
}

/** Общие зависимости ручек (один на createApi): хранилище, разбор, отправка, оповещения, вход, живой показ, выпуск ПК. */
function ctxBase(deps: ApiDeps) {
  const { store, pipeline } = deps;
  const alerts = deps.alerts ?? new Alerts(store, {
    notify: async (text) => {
      let n = 0;
      if (deps.adminCode) for (const x of await store.users()) if (isAdmin(x, "session")) await deps.adminCode(x, text).then(() => n++, () => {});
      return n;
    },
  });
  const copies = deps.copies ?? new DbCopies(store, { dir: null });
  const orBill = deps.openrouter ?? new OpenRouterBill(store);
  const gate = deps.loginGate ?? new LoginGate();
  /** Неудачный вход или неверный старый пароль уже в счёте (LoginGate.begin → fail). Логин подбирают — его хозяину письмо
   *  «кто-то подбирает пароль» (Send, вид other; ревью Б-10), не чаще раза в час; ответ отправки не ждёт. */
  const guessAlert = (loginName: string) => {
    if (!deps.send) return;
    const send = deps.send;
    void (async () => {
      const owner = await store.userByLogin(loginName.trim());
      if (owner && !owner.frozen_at) await send(owner, guessingText(owner), "worried", undefined, "other");
    })().catch((e) => console.error("[login] письмо о подборе:", (e as Error)?.message ?? e));
  };
  const previews = new PreviewPasses();
  /** Метки версий файлов живого показа (preview.ts): считаются при первом пропуске, дальше — из памяти. */
  const previewFiles = new PreviewFiles(deps.widgetDir ?? WIDGET_DIR_DEFAULT);

  const replanEvents = (u: User) => replanEventsOf(store, u);

  /** Пропуск живого показа действует: сессия жива, человек не заморожен и админ, вход в админку на этой сессии не кончился. */
  async function previewAllowed(key: string): Promise<boolean> {
    const hash = previews.check(key);
    if (!hash) return false;
    const u = await store.sessionUser(hash);
    const ok = Boolean(u && !u.frozen_at && isAdmin(u, "session") && (await adminUntil(store, hash.slice(0, 16))));
    if (!ok) previews.drop(hash);
    return ok;
  }

  /** latest.yml из папки обновлений (как есть) или null — нет папки или файла. */
  const desktopYml = async () => (deps.desktopDir ? fs.promises.readFile(path.join(deps.desktopDir, "latest.yml"), "utf8").catch(() => null) : null);
  /** «Что нового» выпуска: notes-<версия>.json рядом с latest.yml (tools/release-desktop.py; наружу не отдаётся — serveDesktop берёт
   *  только latest.yml и .exe). Нет файла или он не годится — null. Версия уже проверена (releases.ts ymlVersion). */
  const desktopNotes = async (v: string) =>
    deps.desktopDir ? notesFile((await fs.promises.readFile(path.join(deps.desktopDir, `notes-${v}.json`), "utf8").catch(() => "")) || "null", v) : null;
  /** Выпущенная версия программы (из latest.yml; перечитывается, только когда файл изменился) — падения и дни программы новее неё
   *  не принимаются (crashes.ts versionOk). Нет файла — null (сверять не с чем). */
  let knownYml: { stamp: string; version: string | null } | null = null;
  async function knownDesktopVersion(): Promise<string | null> {
    if (!deps.desktopDir) return null;
    const file = path.join(deps.desktopDir, "latest.yml");
    const st = await fs.promises.stat(file).catch(() => null);
    if (!st?.isFile()) return null;
    const stamp = `${st.mtimeMs}:${st.size}`;
    if (knownYml?.stamp !== stamp) knownYml = { stamp, version: ymlVersion(await fs.promises.readFile(file, "utf8").catch(() => "")) };
    return knownYml.version;
  }

  /** ИИ закрыт (access.ts): нет пробы или подписки — 402 со ссылкой на оплату (не 401: на 401 сайт и программа разлогиниваются);
   *  слишком часто или дневной потолок — 429. extra — что ещё отдать (messageId записанной заметки). */
  async function refuse(u: User, why: Refusal, text: string, extra: Record<string, unknown> = {}): Promise<never> {
    if (why === "access") throw new HttpError(402, text, { pay_url: (await deps.billing?.link(u)) ?? null, ...extra });
    throw new HttpError(429, text, extra);
  }

  /** Цена подписки в блоке «Тариф» (/api/me): у идущей подписки — её цена при оформлении (Telegram продлевает по ней), у остальных —
   *  нынешняя цена новых счетов (tariffs.ts). Идёт ли подписка — по действующему плану a (accessOf), не по plan в базе: срок кончился,
   *  а планировщик ещё не перевёл в free — кнопка «Оформить» ведёт на счёт по нынешней цене, её и показать. */
  async function priceOf(u: User, a: Access): Promise<number> {
    const first = a.plan === "paid" && u.sub_charge_id ? await store.payment(u.sub_charge_id) : undefined;
    return first && first.currency === "XTR" && !first.refunded_at ? first.amount : tariffs().price;
  }

  return {
    deps, store, pipeline, alerts, copies, orBill, gate, guessAlert, previews, previewFiles, replanEvents,
    previewAllowed, desktopYml, desktopNotes, knownDesktopVersion, refuse, priceOf,
  };
}
export type ApiCtx = ReturnType<typeof ctxBase> & {
  runYou: (u: User, data: string) => Promise<string>;
  runButton: (u: User, data: string, all: string[]) => Promise<string | { text: string; buttons?: Button[] }>;
};
export function createCtx(deps: ApiDeps): ApiCtx {
  const c: ApiCtx = Object.assign(ctxBase(deps), {
    runYou: (u: User, data: string) => runYouOf(c, u, data),
    runButton: (u: User, data: string, all: string[]) => runButtonOf(c, u, data, all),
  });
  return c;
}
