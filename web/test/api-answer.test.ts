import assert from "node:assert/strict";
import { test } from "node:test";
import { api, ApiError, NO_ANSWER, setToken } from "../src/api.ts";
import { refusedOf, refusedView } from "../src/billing.ts";
import { retryable } from "../src/replyview.ts";

// Ответ, который нельзя прочитать (ревью Н-16): страница входа в Wi-Fi или заглушка прокси с кодом 200, пустой или оборванный
// ответ — не успех с пустыми данными, а ошибка «ответ не дошёл». Строка ввода (Composer.tsx send → refused) остаётся:
// refusedView(...).clear — нет, retryable — да, в плашке «Повторить» с тем же id. 502–504 прокси без тела — «сервер перезапускается».

const store = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k),
};
const reply = (make: () => Response) => { globalThis.fetch = (async () => make()) as typeof fetch; };
const errOf = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as Error);
/** Как Composer: ошибка оставляет фразу в строке и даёт «Повторить». */
const keepsDraft = (e: unknown) => !refusedView(refusedOf(e)).clear && retryable(e);

test("200 со страницей вместо JSON, пустой 200 и оборванный ответ — ошибка «ответ не дошёл», фраза остаётся в строке", async () => {
  setToken("good-key");
  reply(() => new Response("<html><body>Вход в сеть Wi-Fi: примите условия</body></html>", { status: 200, headers: { "Content-Type": "text/html" } }));
  const wifi = await errOf(api("POST", "/api/input", { text: "купить хлеб", id: "m-1" }));
  assert.ok(wifi instanceof Error && !(wifi instanceof ApiError));
  assert.equal(wifi.message, NO_ANSWER);
  assert.ok(keepsDraft(wifi));

  reply(() => new Response("", { status: 200 }));
  assert.equal((await errOf(api("GET", "/api/today")))?.message, NO_ANSWER);

  // Половина JSON и обрыв: тело падает на чтении.
  reply(() => new Response(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode('{"tasks":[{"id":1,')); c.error(new TypeError("terminated")); },
  }), { status: 200, headers: { "Content-Type": "application/json" } }));
  const cut = await errOf(api("POST", "/api/input", { text: "x", id: "m-2" }));
  assert.equal(cut?.message, NO_ANSWER);
  assert.ok(keepsDraft(cut));
});

test("ответ без тела по смыслу (204) — пустые данные; JSON null — как есть", async () => {
  setToken("good-key");
  reply(() => new Response(null, { status: 204 }));
  assert.deepEqual(await api("POST", "/api/settings", {}), {});
  reply(() => new Response("null", { status: 200, headers: { "Content-Type": "application/json" } }));
  assert.equal(await api("GET", "/api/x"), null);
});

test("502–504 прокси без тела — «сервер перезапускается», ошибка самого сервера — её текст; повторять можно", async () => {
  setToken("good-key");
  for (const status of [502, 503, 504]) {
    reply(() => new Response("<html><h1>502 Bad Gateway</h1></html>", { status, headers: { "Content-Type": "text/html" } }));
    const e = await errOf(api("POST", "/api/input", { text: "x", id: "m-3" }));
    assert.ok(e instanceof ApiError && e.status === status);
    assert.equal(e.message, "сервер перезапускается, попробуйте ещё раз через минуту");
    assert.ok(keepsDraft(e));
  }
  reply(() => new Response(JSON.stringify({ error: "не получилось распознать голос, попробуйте ещё раз" }), { status: 502, headers: { "Content-Type": "application/json" } }));
  assert.equal((await errOf(api("POST", "/api/voice", {})))?.message, "не получилось распознать голос, попробуйте ещё раз");
  reply(() => new Response("oops", { status: 500 }));
  assert.equal((await errOf(api("GET", "/api/today")))?.message, "сервер 500");
});
