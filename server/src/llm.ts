import { AsyncLocalStorage } from "node:async_hooks";
import { config } from "./config.ts";

// OpenAI-совместимый чат (OpenAI, OpenRouter, локальный). В тестах подменяется функцией.

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
  /** Картинки к сообщению пользователя (чеки, скриншоты) — уходят модели вместе с текстом. */
  images?: Picture[];
}

export interface Picture {
  mime: string;
  /** base64 без префикса data: */
  data: string;
}

/** Картинки больше не принимаем (клиенты сами уменьшают до ~1600 px, это сотни килобайт). */
export const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
/** Сколько картинок в одном сообщении и сколько всего байт на все. */
export const IMAGE_MAX_COUNT = 6;
export const IMAGES_MAX_BYTES = 20 * 1024 * 1024;
/** Какие картинки понимают модели со зрением. */
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

/** Картинки — частями content в формате OpenAI (так их понимают и OpenRouter, и другие совместимые). */
const wire = (m: ChatMessage) =>
  m.images?.length
    ? {
        role: m.role,
        content: [
          { type: "text", text: m.content },
          ...m.images.map((i) => ({ type: "image_url", image_url: { url: `data:${i.mime};base64,${i.data}` } })),
        ],
      }
    : { role: m.role, content: m.content };

/** meta — куда положить, чем кончился ответ (finish_reason провайдера: «stop» — договорила, «length» — упёрлась в maxTokens). */
export type LlmCall = (messages: ChatMessage[], opts?: { json?: boolean; temperature?: number; maxTokens?: number; kind?: UsageKind; meta?: { finish?: string } }) => Promise<string>;

/** Потолок длины ответа: разбор (JSON) — длиннее, разговор и ответы на вопросы — короче. */
export const MAX_TOKENS_JSON = 3000;
export const MAX_TOKENS_TEXT = 800;

/** На что ушёл запрос к модели (строки на сайте — web/src/screens/Spend.tsx, KIND_NAMES). correct — поправка к ответу (correct.ts). */
export const USAGE_KINDS = ["parse", "answer", "chat", "summary", "patterns", "draw", "voice", "correct", "other"] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];
/** Расход одного запроса: токены и деньги (cost — доллары, null — провайдер цену не сообщил). index.ts складывает по дням (таблица llm_usage). */
/** userId — чей запрос (учёт по людям, /accounts); 0 — ничей или не известно. */
export interface LlmUsage { kind: UsageKind; model: string; input: number; output: number; cost: number | null; userId?: number }
let usageSink: ((u: LlmUsage) => void) | null = null;
export const onLlmUsage = (fn: ((u: LlmUsage) => void) | null) => void (usageSink = fn);
// Чей сейчас запрос: бот, API и фоновые задачи оборачивают работу для человека в asUser — расход идёт на его счёт.
const usageUser = new AsyncLocalStorage<number>();
export const asUser = <T>(userId: number, fn: () => T): T => usageUser.run(userId, fn);
/** API: всё дальше в этом запросе — для этого человека (обернуть остаток обработчика в asUser нельзя — он длинный). */
export const enterUser = (userId: number) => usageUser.enterWith(userId);
/** Сообщить о расходе (модель, рисование, голос); ошибка учёта ответу не мешает. */
export function reportUsage(u: LlmUsage) {
  try { usageSink?.({ ...u, userId: u.userId ?? usageUser.getStore() ?? 0 }); } catch { /* учёт не мешает ответу */ }
}
/** Одна HTTP-попытка к модели (рисованию, голосу): сколько ждали, цена, короткий код ошибки (пусто — удачно). Текста ответа нет. */
export interface LlmAttempt { kind: UsageKind; model: string; ms: number; cost: number | null; error?: string; userId?: number }
let callSink: ((c: LlmAttempt) => void) | null = null;
export const onLlmCall = (fn: ((c: LlmAttempt) => void) | null) => void (callSink = fn);
/** Сообщить о попытке (index.ts пишет её в llm_calls); ошибка учёта ответу не мешает. */
export function reportCall(c: LlmAttempt) {
  try { callSink?.({ ...c, userId: c.userId ?? usageUser.getStore() ?? 0 }); } catch { /* учёт не мешает ответу */ }
}
/** Код ошибки для журнала — только вид, без тела ответа провайдера. */
export function llmErrorCode(e: unknown): string {
  const x = (e ?? {}) as { name?: string; status?: unknown; code?: unknown };
  if (x.code === "empty" || x.code === "no_key" || x.code === "meta") return x.code;
  if (x.name === "TimeoutError" || x.name === "AbortError") return "timeout";
  if (typeof x.status === "number") return x.status === 429 ? "http_429" : x.status >= 500 ? "http_5xx" : "http_4xx";
  if (x.name === "SyntaxError") return "bad_body";
  if (x.name === "TypeError") return "net";
  return "other";
}
/** Причина ошибки из тела ответа провайдера — только поле message (error.message или message), до 100 знаков; не JSON или поля нет
 *  — пусто. Остальное тело (там бывает и текст человека: flagged_input, сырой ответ провайдера) не берём (ревью Б-28). */
export function providerReason(body: string): string {
  try {
    const j = JSON.parse(body) as { error?: { message?: unknown } | unknown; message?: unknown };
    const err = j?.error && typeof j.error === "object" ? (j.error as { message?: unknown }).message : undefined;
    const m = typeof err === "string" ? err : typeof j?.message === "string" ? j.message : "";
    return m.replace(/\s+/g, " ").trim().slice(0, 100);
  } catch {
    return "";
  }
}
/** Ошибка ответа с HTTP-кодом (по нему llmErrorCode); fatal — не повторять. В тексте — код и причина провайдера (providerReason),
 *  без тела ответа: текст ошибки попадает в журнал сервера. */
export const httpError = (status: number, text: string, fatal = false) => {
  const reason = providerReason(text);
  return Object.assign(new Error(`LLM ${status}${reason ? `: ${reason}` : ""}`), { status, reason, ...(fatal ? { fatal: true } : {}) });
};
/** Текст ошибки без кусков в кавычках ("…", '…', «…», `…`) и переводов строк — для журнала: в кавычках бывает значение из записи. */
export const unquoted = (m: string) =>
  m.replace(/"[^"\n]*"|'[^'\n]*'|«[^»\n]*»|`[^`\n]*`/g, "«…»").replace(/\s+/g, " ").trim();
/** Ошибка для журнала сервера (ревью Б-28): код (llmErrorCode), HTTP-код и причина провайдера (до 100 знаков) или вид ошибки — без
 *  тела ответа, без куска разбираемого текста (у SyntaxError JSON.parse он в тексте ошибки) и без текста человека. */
export function errLine(e: unknown, o: { stack?: boolean } = {}): string {
  const x = (e ?? {}) as { name?: unknown; message?: unknown; status?: unknown; reason?: unknown; stack?: unknown };
  const parts = [llmErrorCode(e)];
  if (typeof x.status === "number") parts.push(String(x.status));
  if (typeof x.reason === "string" && x.reason) parts.push(`«${x.reason}»`);
  else if (typeof x.name === "string" && x.name !== "Error") parts.push(x.name);
  // Ошибки программы — с текстом: в нём имя поля или функции, а не текст человека.
  if (["TypeError", "RangeError", "ReferenceError"].includes(String(x.name)) && typeof x.message === "string") parts.push(x.message.slice(0, 200));
  // Прочие ошибки не от провайдера (база, свои throw) — текст без кусков в кавычках: «no such column: nope» остаётся, а значение
  // из Postgres «invalid input syntax …: "слова человека"» — нет (проверка пачки 5: иначе в журнале было бы только «other»).
  else if (parts[0] === "other" && typeof x.status !== "number" && typeof x.message === "string" && x.message) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[A-Z0-9_]{2,40}$/.test(code)) parts.push(code);
    parts.push(unquoted(x.message).slice(0, 160));
  }
  // Где упало — только строки «    at …» (до них — текст ошибки, у многострочного — в несколько строк), первые пять.
  if (o.stack && typeof x.stack === "string") return [parts.join(" "), ...x.stack.split("\n").filter((l) => /^\s+at /.test(l)).slice(0, 5)].join("\n");
  return parts.join(" ");
}

/** OpenRouter присылает цену запроса в usage.cost (доллары), если попросить usage: { include: true }. */
export const isOpenRouter = (url: string) => /openrouter\.ai/.test(url);
const price = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
export const usageCost = (u: { cost?: unknown } | undefined) => price(u?.cost);

export const llmReady = () => Boolean(config.llm.apiKey);

/** Дешёвая модель OpenRouter: владелец включает её командой /model (bot.ts, выбор в kv model:lite); основная — LLM_MODEL. */
export const LITE_MODEL = "anthropic/claude-haiku-5.5";
let liteOn = false;
export const setLiteModel = (on: boolean) => void (liteOn = on);
/** Какая модель отвечает сейчас: дешёвая — только через OpenRouter (идентификатор его). */
export const activeModel = () => (liteOn && isOpenRouter(config.llm.baseUrl) ? LITE_MODEL : config.llm.model);

/** Дешёвая модель не ответила — тот же запрос основной, чтобы бот не замолкал. */
export const callLlm: LlmCall = async (messages, opts = {}) => {
  if (!config.llm.apiKey) {
    reportCall({ kind: opts.kind ?? "other", model: config.llm.model, ms: 0, cost: null, error: "no_key" });
    throw Object.assign(new Error("LLM_API_KEY не задан"), { code: "no_key" });
  }
  const model = activeModel();
  if (model === config.llm.model) return callModel(model, messages, opts);
  try {
    return await callModel(model, messages, opts);
  } catch (e) {
    console.warn(`[llm] ${model} не ответила (${errLine(e)}), отвечает ${config.llm.model}`);
    return callModel(config.llm.model, messages, opts);
  }
};

async function callModel(model: string, messages: ChatMessage[], opts: Parameters<LlmCall>[1] = {}): Promise<string> {
  const body: Record<string, unknown> = {
    model,
    messages: messages.map(wire),
    temperature: opts.temperature ?? 0.2,
    max_tokens: opts.maxTokens ?? (opts.json ? MAX_TOKENS_JSON : MAX_TOKENS_TEXT),
  };
  if (opts.json) body.response_format = { type: "json_object" };
  if (isOpenRouter(config.llm.baseUrl)) body.usage = { include: true };
  let lastErr: unknown;
  const kind = opts.kind ?? "other";
  for (let attempt = 0; attempt < 3; attempt++) {
    const t0 = performance.now();
    let cost: number | null = null;
    try {
      const res = await fetch(`${config.llm.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.llm.apiKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
      if (res.status === 429 || res.status >= 500) throw httpError(res.status, await res.text());
      if (!res.ok) throw httpError(res.status, await res.text(), true);
      const data = (await res.json()) as { model?: string; choices?: { message?: { content?: string }; finish_reason?: string }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number } };
      if (data.usage) {
        cost = usageCost(data.usage);
        reportUsage({ kind, model, input: data.usage.prompt_tokens ?? 0, output: data.usage.completion_tokens ?? 0, cost });
      }
      const text = data.choices?.[0]?.message?.content;
      if (!text) throw Object.assign(new Error("LLM вернул пустой ответ"), { code: "empty" });
      reportCall({ kind, model, ms: performance.now() - t0, cost });
      if (opts.meta) opts.meta.finish = data.choices?.[0]?.finish_reason ?? "";
      return text;
    } catch (e) {
      reportCall({ kind, model, ms: performance.now() - t0, cost, error: llmErrorCode(e) });
      lastErr = e;
      if ((e as { fatal?: boolean }).fatal) break;
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
  throw lastErr;
}

/** Вытащить JSON-объект из ответа модели (бывает обёрнут в ```json). */
export function extractJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf("{");
    const b = t.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw new Error("В ответе модели нет JSON");
  }
}
