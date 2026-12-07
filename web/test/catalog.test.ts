import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { toChapters } from "../src/screens/Catalog.tsx";

// Справочник для разработки — только админу (ревью И-06, 04.12.2026): главы web/src/catalog/NN-имя.md в сборку сайта не входят —
// экран берёт их с сервера (GET /api/admin/catalog), ссылка в «Возможностях» — только админу.

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
const read = (p: string) => readFileSync(join(SRC, p), "utf8");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]));

test("справочник: ни один файл сайта не тянет главы в сборку (import / import.meta.glob папки catalog)", () => {
  for (const f of files(SRC).filter((f) => /\.(tsx?|css)$/.test(f))) {
    const code = readFileSync(f, "utf8");
    assert.doesNotMatch(code, /import\.meta\.glob\([^)]*catalog/, f);
    assert.doesNotMatch(code, /from\s+["'][^"']*\/catalog\/[^"']*["']|import\(\s*["'][^"']*\/catalog\//, f);
  }
});

test("справочник: после сборки текста глав нет в web/dist (проверка, если сайт собран)", (t) => {
  if (!existsSync(DIST)) return t.skip("web/dist нет — сначала npm run build");
  // Характерные строки — заголовки разделов каждой главы (## …), не короче 12 знаков.
  const marks = readdirSync(join(SRC, "catalog")).filter((n) => /^\d+-.*\.md$/.test(n))
    .map((n) => read(join("catalog", n)).match(/^## (.{12,})$/m)?.[1].trim()).filter((s): s is string => Boolean(s));
  assert.ok(marks.length >= 5, "строки для поиска нашлись");
  for (const f of files(DIST).filter((f) => /\.(js|html|css|json|txt|md)$/.test(f))) {
    const body = readFileSync(f, "utf8");
    for (const m of marks) assert.ok(!body.includes(m), `${f}: «${m}»`);
  }
});

test("справочник: ссылка в «Возможностях» — только админу; App передаёт признак из /api/me", () => {
  const fx = read("screens/Features.tsx"), app = read("App.tsx");
  assert.match(fx, /\{admin && <p className="muted small ft-catalog">/);
  assert.match(app, /tab === "features" \? <Features admin=\{admin\} section=\{arg\} \/>/);
  const cat = read("screens/Catalog.tsx");
  assert.match(cat, /get<[^>]*>\("\/api\/admin\/catalog"\)/);
});

test("справочник: главы с сервера — по номеру, заголовок и подпись из шапки", () => {
  const ch = toChapters([
    { name: "02-vtoraya", text: "---\ntitle: Вторая\nlead: Про второе\n---\n## Раздел\nтекст" },
    { name: "01-pervaya", text: "без шапки" },
  ]);
  assert.deepEqual(ch.map((c) => [c.num, c.slug, c.title, c.lead]), [[1, "pervaya", "pervaya", ""], [2, "vtoraya", "Вторая", "Про второе"]]);
  assert.equal(ch[1].body, "## Раздел\nтекст");
});
