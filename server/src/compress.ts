import fs from "node:fs";
import type http from "node:http";
import { promisify } from "node:util";
import zlib from "node:zlib";

/** Сжатие ответов сервера (пачка 7 ревью, С-09). Ответы API от 1 КБ — на лету (br быстрым уровнем или gzip), файлы сайта
 *  (js, css, svg, json…) — один раз на файл с кэшем в памяти. Картинки (webp, png, woff2) уже сжаты — не трогаем.
 *  Выключается переменной HTTP_COMPRESS=0 (если перед сервером стоит прокси, который жмёт сам). Caddy на VPS (`encode gzip`)
 *  ответ с Content-Encoding второй раз не сжимает — двойного сжатия нет. */

export type Encoding = "br" | "gzip";

/** Меньше — не сжимаем: выигрыш копеечный, а заголовки и время дороже. */
export const COMPRESS_MIN = 1024;

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

export const compressOn = (): boolean => process.env.HTTP_COMPRESS !== "0";

/** Текстовые типы, которые имеет смысл сжимать. */
export function compressible(type: string | undefined): boolean {
  return !!type && /^(text\/|application\/(json|javascript|manifest\+json|xml)|image\/svg\+xml)/i.test(type);
}

/** Что умеет клиент: br лучше gzip; «q=0» — нельзя. Нет заголовка или ни того ни другого — null. */
export function pickEncoding(accept: string | string[] | undefined): Encoding | null {
  const raw = Array.isArray(accept) ? accept.join(",") : accept ?? "";
  const ok = new Map<string, number>();
  for (const part of raw.split(",")) {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    if (!name) continue;
    const qp = params.map((x) => x.trim()).find((x) => x.startsWith("q="));
    const qv = qp ? Number(qp.slice(2)) : 1;
    ok.set(name, Number.isFinite(qv) ? qv : 0);
  }
  const star = ok.get("*");
  const allowed = (e: Encoding) => (ok.get(e) ?? (star !== undefined ? star : 0)) > 0;
  if (allowed("br")) return "br";
  if (allowed("gzip")) return "gzip";
  return null;
}

/** Сжать буфер. fast — для ответов на лету (br уровень 4: почти как gzip по времени, заметно меньше), иначе — сильнее
 *  (файлы сайта сжимаются один раз и держатся в памяти). */
export function encode(buf: Buffer, enc: Encoding, fast: boolean): Promise<Buffer> {
  if (enc === "gzip") return gzip(buf, { level: fast ? 6 : 9 });
  return brotli(buf, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: fast ? 4 : 10,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length,
      [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
    },
  });
}

/** Добавить «Accept-Encoding» в Vary, не потеряв то, что там уже есть. */
function withVary(headers: http.OutgoingHttpHeaders): http.OutgoingHttpHeaders {
  const v = headers.Vary ?? headers.vary;
  const list = String(v ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (!list.some((x) => x.toLowerCase() === "accept-encoding")) list.push("Accept-Encoding");
  const out = { ...headers };
  delete out.vary;
  out.Vary = list.join(", ");
  return out;
}

/** Отправить готовое тело целиком: сжатым, если тип текстовый, тело от 1 КБ и клиент умеет br/gzip. Content-Length — всегда
 *  точный (сжатого или исходного). Сжатое вышло не меньше исходного — шлём исходное. */
export async function sendBody(
  req: http.IncomingMessage, res: http.ServerResponse, status: number, headers: http.OutgoingHttpHeaders, body: Buffer | string,
): Promise<void> {
  let buf = typeof body === "string" ? Buffer.from(body, "utf8") : body;
  let head: http.OutgoingHttpHeaders = { ...headers };
  const type = String(head["Content-Type"] ?? head["content-type"] ?? "");
  if (compressOn() && compressible(type)) {
    head = withVary(head);
    const enc = buf.length >= COMPRESS_MIN && status !== 204 && status !== 304 ? pickEncoding(req.headers["accept-encoding"]) : null;
    if (enc) {
      const z = await encode(buf, enc, true);
      if (z.length < buf.length) {
        buf = z;
        head["Content-Encoding"] = enc;
      }
    }
  }
  head["Content-Length"] = buf.length;
  res.writeHead(status, head);
  res.end(req.method === "HEAD" ? undefined : buf);
}

/** Кэш сжатых файлов сайта: ключ — путь, время изменения и размер (файл заменили при выкладке — ключ другой) и способ.
 *  Ограничен по объёму: при переполнении выбрасываются самые давние. */
const CACHE_MAX = 48 * 1024 * 1024;
const FILE_MAX = 8 * 1024 * 1024;
const cache = new Map<string, Buffer>();
let cacheBytes = 0;
const pending = new Map<string, Promise<Buffer>>();

export function compressedCacheStats(): { files: number; bytes: number } {
  return { files: cache.size, bytes: cacheBytes };
}
export function clearCompressedCache(): void {
  cache.clear();
  cacheBytes = 0;
}

/** Сжатый вариант файла (из кэша или сжать сейчас и запомнить); null — файл не сжимаем (картинка, слишком мал или велик,
 *  сжатие выключено, клиент не умеет). */
export async function compressedFile(file: string, st: fs.Stats, type: string, enc: Encoding | null): Promise<Buffer | null> {
  if (!enc || !compressOn() || !compressible(type) || st.size < COMPRESS_MIN || st.size > FILE_MAX) return null;
  const key = `${file}|${st.mtimeMs}|${st.size}|${enc}`;
  const hit = cache.get(key);
  if (hit) {
    // Свежесть для вытеснения: заново в конец очереди.
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  let job = pending.get(key);
  if (!job) {
    job = fs.promises.readFile(file).then((raw) => encode(raw, enc, false));
    pending.set(key, job);
  }
  try {
    const z = await job;
    if (!cache.has(key) && z.length < st.size) {
      // Прежние варианты этого же файла (до выкладки) больше не нужны.
      for (const [k, v] of cache) if (k.startsWith(`${file}|`) && k.endsWith(`|${enc}`)) { cache.delete(k); cacheBytes -= v.length; }
      cache.set(key, z);
      cacheBytes += z.length;
      for (const [k, v] of cache) {
        if (cacheBytes <= CACHE_MAX) break;
        cache.delete(k);
        cacheBytes -= v.length;
      }
    }
    return z.length < st.size ? z : null;
  } finally {
    pending.delete(key);
  }
}
