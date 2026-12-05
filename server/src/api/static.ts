import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { compressible, compressOn, compressedFile, pickEncoding, sendBody } from "../compress.ts";
import { PREVIEW_PREFIX, previewKey, servePreview } from "../preview.ts";
import { servedYml } from "../releases.ts";
import { HttpError } from "./http.ts";
import { NEXT, type ApiCtx, type OpenReq } from "./ctx.ts";

// Открытые адреса без входа: проверка живости, webhook, живой показ виджета, обновления программы на ПК, файлы сайта.

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav",
};

/** Политика безопасности страницы (24.11.2026, к админке): скрипты — только свои файлы и встроенные блоки этой страницы
 *  (по хешу), чужих адресов нет — внедрённый скрипт не запустится и не отправит данные наружу (connect-src 'self').
 *  Стили — свои и style="…" (React), картинки и звук — свои, data: и blob: (рисунки, запись голоса). */
export function pageCsp(html: string): string {
  const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => `'sha256-${crypto.createHash("sha256").update(m[1]).digest("base64")}'`);
  return [
    "default-src 'self'", `script-src 'self' ${hashes.join(" ")}`.trim(), "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:", "media-src 'self' data: blob:", "font-src 'self' data:", "connect-src 'self'",
    "worker-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'",
  ].join("; ");
}

/** Метка версии файла для ETag: размер и время изменения (выкладка заменяет файл — метка другая). Слабая (W/) — одна
 *  на сжатый и несжатый вариант: содержимое для человека то же. */
export const fileEtag = (st: fs.Stats): string => `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;

/** Не изменился ли файл с прошлого раза: If-None-Match (главное) или, если его нет, If-Modified-Since. */
export function notModified(req: http.IncomingMessage, etag: string, mtime: Date): boolean {
  const inm = req.headers["if-none-match"];
  if (inm) return inm === "*" || inm.split(",").some((x) => x.trim().replace(/^W\//, "") === etag.replace(/^W\//, ""));
  const ims = Date.parse(req.headers["if-modified-since"] ?? "");
  return Number.isFinite(ims) && Math.floor(mtime.getTime() / 1000) * 1000 <= ims;
}

/** Сколько браузер держит файл без вопроса (С-08): /assets/ — с меткой сборки в имени, навсегда; картинки Рины и эмодзи —
 *  сутки (имя без метки, поэтому не навсегда: перерисованная поза дойдёт до всех за день), потом — вопрос с ETag и 304;
 *  остальное (sw.js, значки, manifest) — каждый раз вопрос, ответ «не изменилось» без тела. */
export function staticCacheControl(rel: string): string {
  if (/^\/assets\//.test(rel)) return "public, max-age=31536000, immutable";
  if (/^\/(maid|emoji)\//.test(rel)) return "public, max-age=86400";
  return "no-cache";
}

/** Собранное веб-приложение из папки: файл по пути, иначе index.html (адреса экранов — внутри приложения).
 *  Текстовые файлы — сжатыми (compress.ts, кэш в памяти), у всех — ETag и Last-Modified, повторный вопрос — 304 без тела. */
async function serveStatic(dir: string, pathname: string, req: http.IncomingMessage, res: http.ServerResponse): Promise<boolean> {
  if (!dir) return false;
  const safe = path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, "");
  let file = path.join(dir, safe);
  if (!file.startsWith(dir)) return false;
  const statOf = async (f: string) => {
    const st = await fs.promises.stat(f).catch(() => null);
    return st?.isFile() ? st : null;
  };
  let st = await statOf(file);
  if (!st) {
    // Путь с точкой — файл, которого нет; кроме экранов админки: ключ промпта с точкой (/admin/prompts/parse.rules).
    if (path.extname(safe) && !safe.replace(/\\/g, "/").startsWith("/admin/")) return false;
    file = path.join(dir, "index.html");
    st = await statOf(file);
    if (!st) return false;
  }
  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext] ?? "application/octet-stream";
  if (ext === ".html") {
    const html = await fs.promises.readFile(file);
    await sendBody(req, res, 200, { "Content-Type": type, "Cache-Control": "no-cache", "Content-Security-Policy": pageCsp(html.toString("utf8")) }, html);
    return true;
  }
  const rel = "/" + path.relative(dir, file).replace(/\\/g, "/");
  const etag = fileEtag(st);
  const head: http.OutgoingHttpHeaders = {
    "Content-Type": type, "Cache-Control": staticCacheControl(rel), ETag: etag, "Last-Modified": st.mtime.toUTCString(),
    ...(compressOn() && compressible(type) ? { Vary: "Accept-Encoding" } : {}),
  };
  if (notModified(req, etag, st.mtime)) {
    res.writeHead(304, head).end();
    return true;
  }
  const enc = pickEncoding(req.headers["accept-encoding"]);
  const z = await compressedFile(file, st, type, enc);
  if (z && enc) {
    res.writeHead(200, { ...head, "Content-Encoding": enc, "Content-Length": z.length });
    res.end(req.method === "HEAD" ? undefined : z);
    return true;
  }
  res.writeHead(200, { ...head, "Content-Length": st.size });
  if (req.method === "HEAD") { res.end(); return true; }
  await new Promise<void>((ok, fail) => fs.createReadStream(file).on("error", fail).on("end", ok).pipe(res));
  return true;
}

/** Обновление программы для ПК: только latest.yml и установщики из папки, без подпапок и без index.html.
 *  Открыто без входа — в установщике нет ничего личного, а программа проверяет обновления до входа.
 *  yml — что отдать вместо latest.yml с диска (поэтапный выпуск, releases.ts servedYml: процент из настройки); файл не меняется. */
export async function serveDesktop(dir: string, pathname: string, res: http.ServerResponse, yml?: (text: string) => Promise<string>): Promise<boolean> {
  const name = pathname.slice("/desktop/".length);
  if (!dir || !/^(latest\.yml|[\w.-]+\.exe)$/.test(name) || name.startsWith(".")) return false;
  const file = path.join(dir, name);
  const st = await fs.promises.stat(file).catch(() => null);
  if (!st?.isFile()) {
    // Постоянная ссылка «Gornichnaya-Setup.exe» и ссылки на старые версии (выпуск оставляет нынешний и прошлый установщик — прошлый
    // отдаётся по прямой ссылке для ручной установки, а более старые удаляются) —
    // переадресация на нынешний установщик из latest.yml, а не «нет такого файла».
    const now = /^Gornichnaya-Setup(-[\w.-]+)?\.exe$/.test(name) ? await latestExe(dir) : null;
    if (!now || now === name) return false;
    res.writeHead(302, { Location: `/desktop/${encodeURIComponent(now)}`, "Cache-Control": "no-cache" }).end();
    return true;
  }
  if (name === "latest.yml" && yml) {
    const body = Buffer.from(await yml(await fs.promises.readFile(file, "utf8")), "utf8");
    res.writeHead(200, { "Content-Type": "text/yaml; charset=utf-8", "Content-Length": body.length, "Cache-Control": "no-cache" });
    res.end(body);
    return true;
  }
  res.writeHead(200, {
    "Content-Type": name.endsWith(".yml") ? "text/yaml; charset=utf-8" : "application/octet-stream",
    "Content-Length": st.size,
    "Cache-Control": "no-cache",
  });
  await new Promise<void>((ok, fail) => fs.createReadStream(file).on("error", fail).on("end", ok).pipe(res));
  return true;
}

/** Нынешний установщик программы: имя из latest.yml (path:), если такой файл есть в папке; иначе null. */
async function latestExe(dir: string): Promise<string | null> {
  const yml = await fs.promises.readFile(path.join(dir, "latest.yml"), "utf8").catch(() => "");
  const name = /^path:\s*(\S+)\s*$/m.exec(yml)?.[1] ?? "";
  if (!/^[\w.-]+\.exe$/.test(name)) return null;
  const st = await fs.promises.stat(path.join(dir, name)).catch(() => null);
  return st?.isFile() ? name : null;
}

/** До входа: /healthz, /webhook и всё не под /api/ (живой показ, /desktop/, файлы сайта). */
export async function openRoutes(r: OpenReq, c: ApiCtx): Promise<unknown> {
  const { req, res, url, p, m } = r;
  const { deps, store, previewFiles, previewAllowed, desktopNotes } = c;
  if (p === "/healthz") return { ok: true }; // проверка живости (Render); /health — экран приложения
  if (p === "/webhook" && m === "POST" && deps.webhook) {
    await deps.webhook(req, res);
    return undefined;
  }
  if (!p.startsWith("/api/")) {
    // Живой показ виджета для «Витрины» админки: только по пропуску (POST /api/admin/preview), иначе 401.
    if (p.startsWith(PREVIEW_PREFIX)) {
      if (m !== "GET") throw new HttpError(404, "нет такого файла");
      if (!(await previewAllowed(previewKey(req.headers.cookie)))) throw new HttpError(401, "нужен вход в админку");
      let rel = "";
      try { rel = decodeURIComponent(p.slice(PREVIEW_PREFIX.length)); } catch { throw new HttpError(404, "нет такого файла"); }
      const inm = req.headers["if-none-match"];
      if (await servePreview(rel, res, previewFiles, { v: url.searchParams.get("v"), inm: Array.isArray(inm) ? inm.join(",") : inm })) return undefined;
      throw new HttpError(404, "нет такого файла");
    }
    if (p.startsWith("/desktop/")) {
      if (m === "GET" && (await serveDesktop(deps.desktopDir ?? "", p, res, (t) => servedYml(store, t, new Date(), desktopNotes).catch((e) => (console.error("[release]", e), t))))) return undefined;
      throw new HttpError(404, "нет такого файла");
    }
    if (m === "GET" && (await serveStatic(deps.webDir ?? "", p, req, res))) return undefined;
    throw new HttpError(404, "нет такого адреса");
  }
  return NEXT;
}
