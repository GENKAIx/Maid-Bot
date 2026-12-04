import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// Нарисованные картинки файлами рядом с базой (ревью Н-14, решение 63 в ДИЗАЙН.md): в таблице drawings — только имя файла
// (drawings.file, шаг 55), сама картинка — в папке DRAW_DIR (по умолчанию <папка DB_FILE>/drawings; config.ts drawDirOf).
// Без папки (Postgres без постоянного диска, :memory:) — как раньше, base64 в drawings.data. Пишет и читает только Store (db.ts).

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };
/** Имя файла картинки: u<человек>-<время>-<12 hex>.<расширение>. Случайный хвост — номер строки в SQLite может повториться после
 *  удаления последней, имя файла — нет. Чистка (sweepDrawFiles) трогает только файлы ровно с таким именем: другую папку по ошибке
 *  в DRAW_DIR она не опустошит. */
export const DRAW_NAME_RE = /^u\d+-[0-9a-z]+-[0-9a-f]{12}\.(jpg|png|webp|gif)$/;
const TMP_RE = /^\.u\d+-[0-9a-z]+-[0-9a-f]{12}\.(jpg|png|webp|gif)\.tmp$/;

export function drawFileName(userId: number, mime: string): string {
  return `u${Math.trunc(userId)}-${Date.now().toString(36)}-${randomBytes(6).toString("hex")}.${EXT[mime] ?? "jpg"}`;
}

function inDir(dir: string, name: string): string {
  if (!DRAW_NAME_RE.test(name)) throw new Error(`неверное имя файла картинки: ${name.slice(0, 60)}`);
  return path.join(dir, name);
}

/** Записать картинку (base64) файлом: сначала во временный, потом переименовать — недописанного файла под настоящим именем не бывает. */
export async function writeDrawFile(dir: string, name: string, base64: string): Promise<void> {
  const file = inDir(dir, name);
  await fs.promises.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${name}.tmp`);
  try {
    await fs.promises.writeFile(tmp, Buffer.from(base64, "base64"));
    await fs.promises.rename(tmp, file);
  } finally {
    await fs.promises.rm(tmp, { force: true });
  }
}

/** Картинка base64; файла нет — null. */
export async function readDrawFile(dir: string, name: string): Promise<string | null> {
  try {
    return (await fs.promises.readFile(inDir(dir, name))).toString("base64");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/** Стереть файлы; сколько стёрто (чужие имена и уже стёртые не считаются). */
export async function removeDrawFiles(dir: string, names: string[]): Promise<number> {
  let n = 0;
  for (const name of names) {
    if (!DRAW_NAME_RE.test(name)) continue;
    try {
      await fs.promises.unlink(path.join(dir, name));
      n++;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") console.error("[draw files] не стёрся", name, (e as Error).message);
    }
  }
  return n;
}

/** Файлы картинок в папке (и забытые временные) с временем изменения; папки нет — пусто. */
export async function listDrawFiles(dir: string): Promise<{ name: string; tmp: boolean; mtimeMs: number }[]> {
  let names: string[];
  try {
    names = await fs.promises.readdir(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const out: { name: string; tmp: boolean; mtimeMs: number }[] = [];
  for (const name of names) {
    const tmp = TMP_RE.test(name);
    if (!tmp && !DRAW_NAME_RE.test(name)) continue;
    try {
      out.push({ name, tmp, mtimeMs: (await fs.promises.stat(path.join(dir, name))).mtimeMs });
    } catch { /* стёрли между readdir и stat */ }
  }
  return out;
}

/** Стереть забытый временный файл (запись упала посередине). */
export async function removeDrawTmp(dir: string, name: string): Promise<void> {
  if (TMP_RE.test(name)) await fs.promises.rm(path.join(dir, name), { force: true });
}
