import assert from "node:assert/strict";
import { test } from "node:test";

// Сайт без сети (ревью Н-44): сбой связи и срок ожидания — по-русски (api.ts NetError), безопасный GET и меняющий запрос
// с номером Idempotency-Key повторяются один раз, срок ожидания — нет; два обрыва подряд или событие offline — пометка
// «Нет связи · данные на ЧЧ:ММ» (sync.ts noteNet, netLabel), первый удачный ответ — пометка уходит, экран перечитывается.

const store = new Map<string, string>();
const timers: (() => void)[] = [];
const events = new Map<string, () => void>();
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
  window: { setTimeout: (f: () => void) => (timers.push(f), timers.length), setInterval: () => 1 },
  addEventListener: (n: string, f: () => void) => void events.set(n, f),
  removeEventListener: (n: string) => void events.delete(n),
});
const flush = () => { for (const f of timers.splice(0)) f(); };

const { api, NetError, OFFLINE, TIMEOUT, retry, setToken } = await import("../src/api.ts");
const { netLabel, netNow, noteNet, onRemoteChange, resetSync, watchNet, NET_DOWN_AFTER } = await import("../src/sync.ts");
const { errorText, failNote } = await import("../src/notice.ts");
retry.pauseMs = 1;

type Call = { method: string; key: string | null };
function serve(answers: (() => Response)[]): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (_p: string, init: RequestInit) => {
    calls.push({ method: String(init.method), key: (init.headers as Record<string, string>)["Idempotency-Key"] ?? null });
    const next = answers.shift();
    if (!next) throw new Error("лишний запрос");
    return next();
  }) as typeof fetch;
  return calls;
}
const ok = (body: unknown = {}) => () => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
const down = (msg = "Failed to fetch") => () => { throw new TypeError(msg); };
const late = () => () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); };
const errOf = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as Error);

test("сбой связи: Chrome, Safari, Firefox — «нет связи с сервером»; срок ожидания — «сервер не ответил вовремя»", async () => {
  setToken("good-key");
  for (const raw of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."]) {
    serve([down(raw), down(raw)]);
    const e = await errOf(api("GET", "/api/today"));
    assert.ok(e instanceof NetError);
    assert.equal(e.message, OFFLINE);
    assert.equal(failNote("Не получилось отметить «Читать перед сном»", e).text, "Не получилось отметить «Читать перед сном»: нет связи с сервером");
  }
  serve([late()]);
  const t = await errOf(api("POST", "/api/tasks/1/done", {}));
  assert.ok(t instanceof NetError && t.kind === "timeout");
  assert.equal(t.message, TIMEOUT);
  assert.ok(!/fetch|failed|abort|timeout/i.test(t.message));
});

test("повтор: GET после обрыва — один раз; меняющий — с тем же Idempotency-Key; срок ожидания не повторяется", async () => {
  setToken("good-key");
  let calls = serve([down(), ok({ tasks: [] })]);
  assert.deepEqual(await api("GET", "/api/today"), { tasks: [] });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].key, null, "GET без номера");

  calls = serve([down(), down()]);
  assert.ok(await errOf(api("GET", "/api/today")) instanceof NetError);
  assert.equal(calls.length, 2, "повтор только один");

  calls = serve([down(), ok({ ok: true })]);
  assert.deepEqual(await api("POST", "/api/tasks/1/done", {}), { ok: true });
  assert.equal(calls.length, 2);
  assert.ok(calls[0].key && calls[0].key.length >= 8 && calls[0].key.length <= 100, "у меняющего запроса есть номер");
  assert.equal(calls[1].key, calls[0].key, "повтор — с тем же номером: сервер не выполнит второй раз");
  calls = serve([ok()]);
  await api("DELETE", "/api/tasks/1");
  const other = serve([ok()]);
  await api("POST", "/api/tasks/1/done", {});
  assert.notEqual(other[0].key, calls[0].key, "у каждого нового запроса свой номер");

  calls = serve([late()]);
  assert.ok(await errOf(api("POST", "/api/input", { text: "x", id: "m-1" })) instanceof NetError);
  assert.equal(calls.length, 1, "после 90 с ожидания вслепую не повторяем");

  // Прокси без сервера (502 без JSON): GET повторяется, меняющий — нет (ответ уже «сервер перезапускается»).
  const proxy = () => new Response("<h1>502</h1>", { status: 502 });
  calls = serve([proxy, ok({ v: 1 })]);
  assert.deepEqual(await api("GET", "/api/sync"), { v: 1 });
  calls = serve([proxy]);
  assert.equal((await errOf(api("POST", "/api/input", {})))?.message, "сервер перезапускается, попробуйте ещё раз через минуту");
  assert.equal(calls.length, 1);
});

test("пометка «Нет связи»: два обрыва подряд, данные на время последнего ответа; ответ вернулся — пометка уходит, экран перечитан", async () => {
  resetSync();
  timers.splice(0); // перечитывания от прошлых проверок
  let reloads = 0;
  const off = onRemoteChange(() => reloads++, async () => {});
  noteNet(true, new Date(2026, 11, 4, 22, 5));
  assert.equal(netNow().down, false);
  noteNet(false);
  assert.equal(netNow().down, false, "один обрыв — ещё не «нет связи»");
  assert.equal(NET_DOWN_AFTER, 2);
  noteNet(false);
  assert.equal(netNow().down, true);
  assert.equal(netLabel(netNow()), "Нет связи · данные на 22:05");
  noteNet(true, new Date(2026, 11, 4, 22, 9));
  assert.equal(netNow().down, false);
  assert.equal(netLabel(netNow()), "");
  flush();
  assert.equal(reloads, 1, "связь вернулась — экран не перечитан");
  noteNet(true);
  flush();
  assert.equal(reloads, 1, "лишнее перечитывание без обрыва");
  off();

  // Через api(): опрос версии не прошёл дважды — пометка; прошёл — снята.
  resetSync();
  setToken("good-key");
  serve([down(), down(), down(), down()]);
  await errOf(api("GET", "/api/sync"));
  await errOf(api("GET", "/api/sync"));
  assert.equal(netNow().down, true);
  assert.equal(netLabel(netNow()), "Нет связи", "ответа ещё не было — без времени");
  serve([ok({ v: 2 })]);
  await api("GET", "/api/sync");
  assert.equal(netNow().down, false);
});

test("события браузера: offline — пометка сразу; online — спросить сервер, ответ снимает пометку", async () => {
  resetSync();
  let polled = 0;
  const stop = watchNet(async () => { polled++; noteNet(true); });
  events.get("offline")?.();
  assert.equal(netNow().down, true);
  events.get("online")?.();
  await new Promise((r) => setImmediate(r));
  assert.equal(polled, 1);
  assert.equal(netNow().down, false);
  stop();
  assert.equal(events.size, 0, "подписки на события не сняты");
});

test("errorText: сырой английский текст браузера не доходит до человека, русский — как есть", () => {
  assert.equal(errorText(new TypeError("Failed to fetch")), "нет связи с сервером");
  assert.equal(errorText(new TypeError("Load failed")), "нет связи с сервером");
  assert.equal(errorText(new DOMException("The operation was aborted due to timeout", "TimeoutError")), "сервер не ответил вовремя, попробуйте ещё раз");
  assert.equal(errorText(new Error("The operation was aborted.")), "сервер не ответил вовремя, попробуйте ещё раз");
  assert.equal(errorText("что-то"), "нет связи с сервером");
  assert.equal(errorText(new Error("сервер 500")), "сервер 500");
  assert.equal(errorText(new Error("сервер не ответил вовремя, попробуйте ещё раз")), "сервер не ответил вовремя, попробуйте ещё раз");
});
