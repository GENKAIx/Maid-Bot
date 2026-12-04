// Проверка типов программы на ПК (К-02): тот же TypeScript, что у сервера и сайта (корневой node_modules), без новых пакетов.
// Код остаётся на JS — TypeScript только читает его (allowJs + checkJs, без вывода файлов). Ловит неизвестные имена, опечатки
// в именах и свойствах, лишние аргументы; нехватку аргументов — только у maid.* из types/renderer.d.ts
// (параметры функций в JS без JSDoc TypeScript считает необязательными). Шум выключен: strict и noImplicitAny выключены.
//
// Проекты:
//  - main — desktop/src/*.js: процесс Electron (CommonJS, типы Node и electron.d.ts) и preload (им ещё нужен DOM);
//  - по странице на каждый renderer/*.html: скрипты страницы — обычные <script> с одной глобальной областью, поэтому
//    проверяются вместе и в том порядке, что в html; у разных страниц области свои (app.js и widget.js не видят друг друга).
//    window.maid (preload.js) и послабления DOM описаны в types/renderer.d.ts, свои поля окон main.js — в types/main.d.ts.
//  - renderer/*.js, которых нет ни в одной странице, — ошибка: такой файл не проверен и, скорее всего, забыт.
// Запуск: npm --workspace desktop run typecheck (входит в npm test и в .github/workflows/check.yml).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");

const root = __dirname;
const rdir = path.join(root, "renderer");
const sdir = path.join(root, "src");
const tdir = path.join(root, "types"); // описания типов только для проверки (в программу не входят)
const typeRoots = [path.join(root, "..", "node_modules", "@types")];

const base = {
  allowJs: true,
  checkJs: true,
  noEmit: true,
  strict: false,
  noImplicitAny: false,
  skipLibCheck: true,
  target: ts.ScriptTarget.ES2022,
};

/** Скрипты страниц: имя html → свои .js по порядку (внешние адреса не берём). */
function pages() {
  const out = {};
  for (const f of fs.readdirSync(rdir).filter((x) => x.endsWith(".html")).sort()) {
    const html = fs.readFileSync(path.join(rdir, f), "utf8");
    out[f] = [...html.matchAll(/<script\s+src="([^"]+)"/g)].map((m) => m[1]).filter((s) => !/^https?:/.test(s));
  }
  return out;
}

function projects() {
  const list = [
    {
      name: "main (src)",
      files: [path.join(tdir, "main.d.ts"), ...fs.readdirSync(sdir).filter((f) => f.endsWith(".js")).sort().map((f) => path.join(sdir, f))],
      options: {
        ...base,
        module: ts.ModuleKind.CommonJS,
        moduleResolution: ts.ModuleResolutionKind.Node10,
        lib: ["lib.es2023.d.ts", "lib.dom.d.ts"], // DOM — для preload: они работают в окне
        types: ["node"],
        typeRoots,
      },
    },
  ];
  const seen = new Set();
  for (const [page, scripts] of Object.entries(pages())) {
    if (!scripts.length) continue;
    scripts.forEach((s) => seen.add(s));
    list.push({
      name: `renderer/${page}`,
      files: [path.join(tdir, "renderer.d.ts"), ...scripts.map((s) => path.join(rdir, s))],
      options: {
        ...base,
        module: ts.ModuleKind.None,
        moduleDetection: ts.ModuleDetectionKind.Legacy, // файлы без import/export — общие глобальные скрипты
        lib: ["lib.es2023.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
        types: [],
      },
    });
  }
  const orphans = fs.readdirSync(rdir).filter((f) => f.endsWith(".js") && !seen.has(f));
  return { list, orphans };
}

/** Ошибки типов одного проекта { files, options } — список диагностик TypeScript. */
function diagnose(p) {
  return ts.getPreEmitDiagnostics(ts.createProgram(p.files, p.options));
}

function run() {
  const { list, orphans } = projects();
  const host = {
    getCanonicalFileName: (f) => f,
    getCurrentDirectory: () => root,
    getNewLine: () => "\n",
  };
  let errors = 0;
  for (const p of list) {
    const diags = diagnose(p);
    errors += diags.length;
    console.log(`${diags.length ? "FAIL" : "OK  "} ${p.name}: ${p.files.length} файлов${diags.length ? `, ошибок ${diags.length}` : ""}`);
    if (diags.length) console.log(ts.formatDiagnostics(diags, host));
  }
  for (const f of orphans) {
    errors++;
    console.log(`FAIL renderer/${f}: нет ни в одной странице renderer/*.html — не проверен`);
  }
  console.log(errors ? `Типы программы на ПК: ошибок ${errors}` : "Типы программы на ПК: OK");
  return errors;
}

if (require.main === module) process.exit(run() ? 1 : 0);
module.exports = { pages, projects, diagnose, run };
