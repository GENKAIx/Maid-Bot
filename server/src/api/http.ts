import http from "node:http";
import net from "node:net";
import { z } from "zod";
import { SHELF_KEYS, type Shelf } from "../notes.ts";
import { isDayKey } from "../time.ts";
import { SwitchError } from "../switches.ts";
import { PromptError } from "../prompts.ts";
import { RinaError } from "../rina.ts";
import { PromoError } from "../promo.ts";
import { SupportError } from "../support.ts";
import { AnnounceError } from "../announce.ts";

// Общие помощники HTTP для ручек API (api.ts, api/*.ts): ошибка с кодом, чтение и проверка тела, адрес клиента.

/** Для поиска: нижний регистр, «ё» как «е». */
export const norm = (s: string) => s.toLowerCase().replace(/ё/g, "е");
export const ShelfKey = z.enum(SHELF_KEYS as [Shelf, ...Shelf[]]);

/** Ошибки этапа 6 (переключатели, промокоды, обращения, объявления), промптов и «Редактора Рины» — в ответ с их кодом. */
export async function stage6<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof SwitchError || e instanceof PromoError || e instanceof SupportError || e instanceof AnnounceError || e instanceof PromptError) {
      throw new HttpError(e.status, e.message);
    }
    if (e instanceof RinaError) throw new HttpError(e.status, e.message, e.extra);
    throw e;
  }
}

/** extra — ещё поля ответа рядом с error (402: pay_url, messageId). */
export class HttpError extends Error {
  constructor(public status: number, msg: string, public extra?: Record<string, unknown>) {
    super(msg);
  }
}

export async function readJson(req: http.IncomingMessage, limit = 1_000_000): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new HttpError(413, "слишком большой запрос");
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "не JSON");
  }
}

export function parseBody<T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const r = schema.safeParse(body);
  if (!r.success) throw new HttpError(400, r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return r.data;
}

export const Day = z.string().refine(isDayKey, "день YYYY-MM-DD");

/** Локальный или внутренний адрес (свой прокси: Caddy в Docker, балансировщик Render). */
const innerIp = (ip: string) => /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd])/i.test(ip);
/** Адрес клиента для ограничения входа (ревью Б-10, 04.12.2026). Пришли с открытого адреса — это сам клиент (сокет), заголовкам
 *  не верим. Пришли со своего прокси — X-Forwarded-For, но только его правый край: левые значения клиент пишет сам, какие хочет,
 *  а прокси дописывает справа адрес, с которого пришли к нему. Caddy 2 (deploy/Caddyfile) чужой X-Forwarded-For заменяет одним
 *  адресом клиента; Render дописывает. Справа налево пропускаются внутренние адреса (цепочка своих прокси), первый открытый —
 *  клиент. Мусор вместо адреса — сокет. */
export function clientIp(req: http.IncomingMessage): string {
  const bare = (ip: string) => ip.trim().replace(/^::ffff:/i, "");
  const sock = bare(req.socket.remoteAddress ?? "");
  if (!innerIp(sock)) return sock || "?";
  const hops = String(req.headers["x-forwarded-for"] ?? "").split(",").map(bare).filter(Boolean);
  for (let i = hops.length - 1; i >= 0; i--) {
    if (!net.isIP(hops[i])) return sock || "?";
    if (!innerIp(hops[i])) return hops[i];
  }
  // Все внутренние (клиент в той же сети, что прокси) — тот, кого видел сам прокси.
  return hops.at(-1) ?? (sock || "?");
}
