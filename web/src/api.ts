// Запросы к серверу. Ключ входа — в localStorage; без него любой запрос ведёт на экран входа.

import { noteSync, ownChange } from "./sync";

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

export async function api<T = unknown>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const res = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json", ...clientHeaders(), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });
  let raw: string;
  try { raw = await res.text(); } catch { throw new Error(NO_ANSWER); } // оборвался на середине
  let out: unknown = {};
  let json = true;
  try { out = JSON.parse(raw); } catch { json = false; }
  // Удачный код, а данных нет: чужая страница или пусто. Ответ без тела по смыслу (204) — пустые данные.
  if (res.ok && !json && res.status !== 204 && res.status !== 205) throw new Error(NO_ANSWER);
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
