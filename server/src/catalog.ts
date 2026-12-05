import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Справочник для разработки «Как всё устроено внутри» (ревью И-06, 04.12.2026): главы — web/src/catalog/NN-имя.md.
// В сборку сайта они не входят: сайт берёт их только через GET /api/admin/catalog (админ и подтверждённый код, api/admin.ts adminApi).
// На сервере — тот же файл из исходников (в образе Docker его кладёт отдельный COPY).

export const CATALOG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web/src/catalog");

export interface CatalogFile { name: string; text: string }

/** Главы по порядку имён: только NN-имя.md (прочие файлы папки — не главы). Папки нет — пустой список. */
export async function readCatalog(dir = CATALOG_DIR): Promise<CatalogFile[]> {
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  const md = names.filter((n) => /^\d+-[\w-]+\.md$/.test(n)).sort();
  return Promise.all(md.map(async (n) => ({ name: n.replace(/\.md$/, ""), text: await fs.readFile(path.join(dir, n), "utf8") })));
}
