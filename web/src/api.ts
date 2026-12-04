// Запросы к серверу. Ключ входа — в localStorage; без него любой запрос ведёт на экран входа.

import { noteNet, noteSync, ownChange } from "./sync";

const KEY = "maid.token";
// Запросы, что данных не меняют (как SYNC_QUIET на сервере), — виджет ими не будим.
const QUIET = /^\/api\/(events\/usage|usage|crashes|activity|album|push\/|login|logout|sync)/;

// Ключ сервера — только латиница, цифры и знаки. Испорченный (например, из старой программы на ПК) fetch не отправит —
// вместо «Нет связи: … non ISO-8859-1 code point» стираем его, и сайт показывает вход.
const keyOk = (t: string) => /^[\x21-\x7e]{1,4000}$/.test(t);
export const getToken = () => {
  const t = localStorage.getItem(KEY) ?? "";
  if (t && !keyOk(t)) localStorage.removeItem(KEY);
  return keyOk(t) ? t : "";
};
export const setToken = (t: string) => (t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY));

/** data — всё тело ответа с ошибкой: у 402 (нужна подписка) там pay_url, messageId, saved (billing.ts refusedOf). */
export class ApiError extends Error {
  constructor(public status: number, message: string, public data: Record<string, unknown> = {}) {
    super(message);
  }
}

// Кто спрашивает — для статистики админки (server/src/auth.ts: clientMeta). Версия — время сборки (vite.config.ts);
// вне сборки Vite (тесты tsx) её нет — заголовок пустой, сервер считает «не сообщает».
// Сайт в главном окне программы на ПК — тоже «web», но ходит с ключом программы: сервер оставляет этот вход «Программой на ПК»
// и версию сайта ему не пишет (server/src/auth.ts, sessionMeta).
declare const __APP_VERSION__: string;
const appVersion = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "";
export const clientHeaders = (): Record<string, string> => ({ "X-Maid-Client": "web", "X-Maid-Version": appVersion });

/** Ответ пришёл, но прочитать его нельзя (ревью Н-16): страница входа в Wi-Fi или заглушка прокси с кодом 200, пустой ответ,
 *  ответ оборвался на середине. Это не успех, а обрыв связи: ошибка — не ApiError, как у fetch без сети, поэтому строка ввода
 *  остаётся, а в плашке есть «Повторить» (replyview.ts retryable). Повтор безопасен: у фразы свой id. */
export const NO_ANSWER = "ответ сервера не дошёл, попробуйте ещё раз";
/** Прокси (Caddy) не достучался до сервера — тот перезапускается при выкладке: свой текст вместо «сервер 502». */
const PROXY_DOWN = "сервер перезапускается, попробуйте ещё раз через минуту";

let onUnauthorized: (() => void) | null = null;
export const whenUnauthorized = (fn: () => void) => (onUnauthorized = fn);

/** Сбой связи до ответа сервера (ревью Н-44): браузер пишет его по-английски и по-разному — Chrome «Failed to fetch»,
 *  Safari «Load failed», Firefox «NetworkError when attempting…», срок ожидания — «The operation was aborted due to timeout».
 *  Человек видит только русский текст: offline — ответа нет, timeout — сервер не ответил за TIMEOUT_MS (запрос мог дойти).
 *  Это не ApiError: строка ввода оставляет фразу и даёт «Повторить» (replyview.ts retryable). */
export const OFFLINE = "нет связи с сервером";
export const TIMEOUT = "сервер не ответил вовремя, попробуйте ещё раз";
export class NetError extends Error {
  constructor(public kind: "offline" | "timeout") {
    super(kind === "timeout" ? TIMEOUT : OFFLINE);
  }
}
const TIMEOUT_MS = 90_000;
/** Пауза перед единственным повтором запроса после обрыва (меняется в тестах). */
export const retry = { pauseMs: 700 };

/** Ошибка fetch → NetError. Отмена по сроку (TimeoutError, AbortError) — timeout, прочее (TypeError и др.) — offline. */
export function netError(e: unknown): NetError {
  const name = e instanceof Error || (typeof e === "object" && e !== null) ? String((e as { name?: unknown }).name ?? "") : "";
  return new NetError(name === "TimeoutError" || name === "AbortError" ? "timeout" : "offline");
}

/** Номер меняющего запроса (Idempotency-Key, глава каталога «Устройство», «Повтор без дубля»): повтор с тем же номером сервер
 *  не выполняет второй раз, а отдаёт прежний ответ. crypto.randomUUID есть только на https и localhost — иначе свой. */
export function requestKey(): string {
  try { if (typeof crypto?.randomUUID === "function") return crypto.randomUUID(); } catch { /* не https */ }
  const b = new Uint8Array(16);
  try { crypto.getRandomValues(b); } catch { for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256); }
  return `w-${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`;
}

/** Прокси ответил «сервера нет» (502/503 без JSON сервера) — как обрыв связи: повторить можно, сервер не достигнут. */
const proxyDown = (status: number, raw: string) => (status === 502 || status === 503) && !/^\s*\{/.test(raw);

/** Запрос к серверу. Обрыв связи (ответа нет) повторяется один раз после паузы: GET — всегда, меняющий — с тем же номером
 *  Idempotency-Key, так что дубля не будет. Срок ожидания (90 с) не повторяется: человек и так ждал долго. Состояние связи —
 *  sync.ts noteNet (пометка «Нет связи» в App.tsx). */
export async function api<T = unknown>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const key = method === "GET" ? null : requestKey();
  const once = () => fetch(path, {
    method,
    headers: {
      "Content-Type": "application/json", ...clientHeaders(),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let res!: Response;
  let raw = "";
  for (let attempt = 0; ; attempt++) {
    try {
      res = await once();
    } catch (e) {
      const err = netError(e);
      if (err.kind === "offline" && attempt === 0) { await new Promise((r) => setTimeout(r, retry.pauseMs)); continue; }
      noteNet(false);
      throw err;
    }
    try { raw = await res.text(); } catch { noteNet(false); throw new Error(NO_ANSWER); } // оборвался на середине
    if (proxyDown(res.status, raw) && method === "GET" && attempt === 0) { await new Promise((r) => setTimeout(r, retry.pauseMs)); continue; }
    break;
  }
  let out: unknown = {};
  let json = true;
  try { out = JSON.parse(raw); } catch { json = false; }
  // Удачный код, а данных нет: чужая страница или пусто. Ответ без тела по смыслу (204) — пустые данные.
  const lost = res.ok && !json && res.status !== 204 && res.status !== 205;
  noteNet(!lost && !proxyDown(res.status, raw));
  if (lost) throw new Error(NO_ANSWER);
  if (!json) out = {};
  const data = (out !== null && typeof out === "object" ? out : {}) as { error?: string };
  const own = typeof data.error === "string";
  // Только 401 — выход со входа. 402 (пробная неделя или подписка кончились) вход не трогает: ключ остаётся,
  // ошибка несёт текст и ссылку на оплату (billing.ts refusedOf).
  if (res.status === 401 && path !== "/api/login") {
    setToken("");
    onUnauthorized?.();
  }
  // Версия данных (sync.ts): своя правка — запомнить, чужая — перечитать экран; своя удачная правка будит виджет ПК.
  const write = method !== "GET";
  noteSync(res.headers?.get?.("X-Maid-Sync") ?? null, write);
  if (res.ok && write && !QUIET.test(path)) ownChange();
  if (!res.ok) {
    const text = data.error ?? (!own && res.status >= 502 && res.status <= 504 ? PROXY_DOWN : `сервер ${res.status}`);
    throw new ApiError(res.status, text, data as Record<string, unknown>);
  }
  return out as T;
}

export const get = <T,>(path: string) => api<T>("GET", path);
export const post = <T,>(path: string, body: unknown = {}) => api<T>("POST", path, body);
export const del = <T,>(path: string) => api<T>("DELETE", path);
