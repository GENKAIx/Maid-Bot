import { config } from "./config.ts";
import { llmErrorCode, reportCall, reportUsage, usageCost, type Picture } from "./llm.ts";
// Обёртка просьбы нарисовать — промпт draw.wrap (prompts.ts, правится в админке); prompt в этом файле — описание картинки.
import { prompt as promptText } from "./prompts.ts";

// Картинка по описанию — RunPod (по умолчанию Z-Image Turbo), а без ключа RunPod — OpenRouter (по умолчанию Gemini 2.5 Flash Image).
// Ответ RunPod — ссылка на картинку на 7 дней, OpenRouter — картинка в base64; в обоих случаях храним у себя (таблица drawings).
// В тестах подменяется функцией.

export type DrawCall = (prompt: string) => Promise<Picture>;

/** Рисование включено (DRAWING=on, решение 65) и задан ключ RunPod или OpenRouter — можно рисовать. */
export const drawReady = () => Boolean(config.drawing.on && (config.drawing.apiKey || config.drawing.openrouterKey));
/** Сколько ждать картинку целиком (очередь RunPod + рисование + скачивание). */
export const DRAW_TIMEOUT_MS = 120_000;

/** Тело ответа для журнала: без ключей (заданные ключи, «Bearer …», sk-/rpa_-подобные строки) и переводов строк, до 300 знаков. */
export function scrubBody(body: string): string {
  let s = body;
  for (const k of [config.drawing.apiKey, config.drawing.openrouterKey]) if (k && k.length >= 6) s = s.split(k).join("…");
  return s.replace(/Bearer\s+\S+/gi, "Bearer …").replace(/\b(?:sk|rpa|rp)[-_][\w-]{8,}/gi, "…").replace(/\s+/g, " ").trim().slice(0, 300);
}

/** Провайдер ответил ошибкой: тело (scrubBody) — один раз в журнал сервера; в тексте ошибки — только кто и HTTP-код, status — для
 *  llmErrorCode (журнал llm_calls, повторы). Текст ошибки дальше идёт в errLine и человеку не показывается. */
async function httpFail(who: string, r: Response): Promise<Error> {
  const body = await r.text().catch(() => "");
  console.warn(`[draw] ${who} ${r.status}: ${scrubBody(body)}`);
  return Object.assign(new Error(`${who} ${r.status}`), { status: r.status });
}

interface RunpodJob {
  id?: string;
  status?: string;
  error?: string;
  output?: { result?: string; cost?: number } | string;
}

/** Рисует тем, что настроено: RunPod главнее, иначе OpenRouter. */
export const callDraw: DrawCall = async (prompt) => {
  // Весь заказ — одной строкой журнала llm_calls (время и код ошибки; цена — в llm_usage).
  const model = config.drawing.apiKey ? config.drawing.model : config.drawing.openrouterModel;
  const t0 = performance.now();
  try {
    const pic = await (config.drawing.apiKey ? callRunpod(prompt) : callOpenRouterDraw(prompt));
    reportCall({ kind: "draw", model, ms: performance.now() - t0, cost: null });
    return pic;
  } catch (e) {
    reportCall({ kind: "draw", model, ms: performance.now() - t0, cost: null, error: llmErrorCode(e) });
    throw e;
  }
};

export async function callRunpod(prompt: string): Promise<Picture> {
  const base = `https://api.runpod.ai/v2/${config.drawing.model}`;
  const headers = { Authorization: `Bearer ${config.drawing.apiKey}`, "Content-Type": "application/json" };
  const until = Date.now() + DRAW_TIMEOUT_MS;
  const signal = () => AbortSignal.timeout(Math.max(1000, until - Date.now()));
  const ask = async (url: string, body?: unknown): Promise<RunpodJob> => {
    const r = await fetch(url, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined, signal: signal() });
    if (!r.ok) throw await httpFail("RunPod", r);
    return (await r.json()) as RunpodJob;
  };
  let job = await ask(`${base}/runsync`, {
    input: { prompt, size: "1024*1024", seed: -1, output_format: "jpeg", enable_safety_checker: true },
  });
  // runsync ждёт не бесконечно: не успела — спрашиваем статус, пока не готово.
  while (job.status === "IN_QUEUE" || job.status === "IN_PROGRESS") {
    if (!job.id || Date.now() > until) throw new Error("RunPod: картинка не успела");
    await new Promise((ok) => setTimeout(ok, 1500));
    job = await ask(`${base}/status/${job.id}`);
  }
  const out = typeof job.output === "string" ? job.output : job.output?.result;
  if (job.status === "COMPLETED") reportUsage({ kind: "draw", model: config.drawing.model, input: 0, output: 0, cost: typeof job.output === "object" ? usageCost(job.output) : null });
  if (job.status !== "COMPLETED" || !out) throw new Error(`RunPod: ${job.status ?? "?"} ${job.error ?? ""}`.trim());
  const img = await fetch(out, { signal: signal() });
  if (!img.ok) throw new Error(`RunPod: картинка не скачалась (${img.status})`);
  const mime = (img.headers.get("content-type") ?? "image/jpeg").split(";")[0];
  return { mime: mime.startsWith("image/") ? mime : "image/jpeg", data: Buffer.from(await img.arrayBuffer()).toString("base64") };
}

interface OpenRouterImageAnswer {
  error?: { message?: string };
  choices?: { message?: { content?: string; images?: { image_url?: { url?: string } }[] } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
}

/** OpenRouter: chat/completions с modalities image — картинка приходит data:-ссылкой в message.images. */
export async function callOpenRouterDraw(prompt: string): Promise<Picture> {
  const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${config.drawing.openrouterKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: config.drawing.openrouterModel,
      modalities: ["image", "text"],
      messages: [{ role: "user", content: promptText("draw.wrap", { prompt }) }],
      usage: { include: true },
    }),
    signal: AbortSignal.timeout(DRAW_TIMEOUT_MS),
  });
  if (!r.ok) throw await httpFail("OpenRouter", r);
  const ans = (await r.json()) as OpenRouterImageAnswer;
  if (ans.usage) {
    reportUsage({ kind: "draw", model: config.drawing.openrouterModel, input: ans.usage.prompt_tokens ?? 0, output: ans.usage.completion_tokens ?? 0, cost: usageCost(ans.usage) });
  }
  const url = ans.choices?.[0]?.message?.images?.[0]?.image_url?.url ?? "";
  const m = /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(url);
  if (!m) throw new Error(`OpenRouter: картинки нет ${ans.error?.message ?? (ans.choices?.[0]?.message?.content ?? "").slice(0, 200)}`.trim());
  return { mime: m[1], data: m[2] };
}
