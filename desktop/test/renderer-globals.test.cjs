// Скрипты окна (widget.html, index.html…) делят одну глобальную область: одинаковое имя const/let/class в двух файлах —
// SyntaxError, второй файл не выполняется целиком, и виджет падает при загрузке (11.11.2026: taskWord в clock.js и fun.js —
// пустая панель и «--:--»). Здесь скрипты каждой страницы склеиваются по порядку и компилируются одним куском —
// такой повтор даёт ту же ошибку разбора.
//
// К-01 (ревью 03.12.2026): повтор function (и var) между файлами ошибки не даёт — поздний молча заменяет ранний; его ловит
// разбор TypeScript (тот же, что в desktop/typecheck.cjs): берутся только объявления верхнего уровня каждого файла.
// Там же — «обратные» зависимости: файл зовёт имя, объявленное в файле, который грузится позже. Сейчас они разрешены только
// списком renderer-backrefs.cjs (зафиксированная база; там же — старые повторы имён, DUPES): новая обратная зависимость роняет тест, ушедшая — тоже
// (вычеркнуть из списка, чтобы она не вернулась незаметно).
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const ts = require("typescript");
const T = require("../typecheck.cjs");
const { BACK: BACKREFS, DUPES } = require("./renderer-backrefs.cjs");
const dir = path.join(__dirname, "..", "renderer");
let bad = 0, n = 0;
for (const page of fs.readdirSync(dir).filter((f) => f.endsWith(".html"))) {
  const html = fs.readFileSync(path.join(dir, page), "utf8");
  const files = [...html.matchAll(/<script\s+src="([^"]+)"/g)].map((m) => m[1]).filter((f) => !/^https?:/.test(f));
  if (files.length < 2) continue;
  n++;
  const code = files.map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n;\n");
  try {
    new vm.Script(code, { filename: page });
  } catch (e) {
    bad++;
    console.log(`FAIL ${page} (${files.join(", ")}): ${e.message}`);
  }
}
console.log(bad ? `${bad} из ${n} страниц с повтором имён` : `OK: ${n} страниц без повторов глобальных имён`);

const norm = (f) => f.replace(/\\/g, "/");
const rdir = norm(dir);
const base = (f) => path.basename(f);

/** Имена верхнего уровня одного файла: [имя, вид] (function, class, var, let, const; деструктуризация — по именам). */
function topNames(sf) {
  const out = [];
  const bind = (name, kind) => {
    if (ts.isIdentifier(name)) out.push([name.text, kind]);
    else for (const el of name.elements) if (!ts.isOmittedExpression(el)) bind(el.name, kind);
  };
  for (const st of sf.statements) {
    if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name) out.push([st.name.text, ts.isClassDeclaration(st) ? "class" : "function"]);
    else if (ts.isVariableStatement(st)) {
      const f = st.declarationList.flags;
      const kind = f & ts.NodeFlags.Const ? "const" : f & ts.NodeFlags.Let ? "let" : "var";
      for (const d of st.declarationList.declarations) bind(d.name, kind);
    }
  }
  return out;
}

/** Объявление верхнего уровня (в файле страницы) — его файл, иначе null. */
function topFile(decl) {
  let n = decl;
  while (n && (ts.isBindingElement(n) || ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n))) n = n.parent;
  if (!n?.parent) return null;
  const ok = ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n)
    ? ts.isSourceFile(n.parent)
    : ts.isVariableDeclaration(n) && ts.isVariableStatement(n.parent?.parent) && ts.isSourceFile(n.parent.parent.parent);
  if (!ok) return null;
  const f = norm(n.getSourceFile().fileName);
  return f.startsWith(`${rdir}/`) ? base(f) : null;
}

const dupes = [];
const found = {}; // "page from → to" → [имена]
for (const p of T.projects().list.filter((x) => x.name.startsWith("renderer/"))) {
  const page = p.name.slice("renderer/".length);
  const scripts = p.files.map(norm).filter((f) => f.startsWith(`${rdir}/`));
  const order = new Map(scripts.map((f, i) => [base(f), i]));
  const prog = ts.createProgram(p.files, p.options);
  const checker = prog.getTypeChecker();
  // Повторы между файлами: любое имя верхнего уровня, объявленное в двух файлах страницы.
  const where = new Map();
  for (const f of scripts) {
    for (const [name, kind] of topNames(prog.getSourceFile(f))) {
      const prev = where.get(name);
      if (prev && prev.file !== base(f) && JSON.stringify(DUPES[`${page}: ${name}`]) !== JSON.stringify([prev.file, base(f)])) {
        dupes.push(`${page}: ${name} — ${prev.kind} в ${prev.file} и ${kind} в ${base(f)}`);
      }
      else if (!prev) where.set(name, { file: base(f), kind });
    }
  }
  // Обратные зависимости: имя из файла, что грузится позже.
  for (const f of scripts) {
    const sf = prog.getSourceFile(f);
    const me = order.get(base(f));
    const seen = new Set();
    (function walk(node) {
      if (ts.isIdentifier(node)) {
        const sym = ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
          ? checker.getShorthandAssignmentValueSymbol(node.parent)
          : checker.getSymbolAtLocation(node);
        for (const d of sym?.declarations ?? []) {
          const to = topFile(d);
          if (to && order.get(to) > me && !seen.has(`${to} ${node.text}`)) {
            seen.add(`${to} ${node.text}`);
            (found[`${page} ${base(f)} → ${to}`] ??= []).push(node.text);
          }
        }
      }
      ts.forEachChild(node, walk);
    })(sf);
  }
}

for (const d of dupes) { bad++; console.log(`FAIL повтор имени: ${d}`); }
if (!dupes.length) console.log("OK: нет повторов function/var/const/let/class между файлами одной страницы");

const keys = new Set([...Object.keys(found), ...Object.keys(BACKREFS)]);
let fresh = 0, gone = 0, total = 0;
for (const k of [...keys].sort()) {
  const now = new Set(found[k] ?? []), was = new Set(BACKREFS[k] ?? []);
  total += now.size;
  const plus = [...now].filter((x) => !was.has(x)).sort(), minus = [...was].filter((x) => !now.has(x)).sort();
  if (plus.length) { fresh += plus.length; console.log(`FAIL новая обратная зависимость ${k}: ${plus.join(", ")}`); }
  if (minus.length) { gone += minus.length; console.log(`FAIL обратной зависимости больше нет — вычеркните из renderer-backrefs.cjs: ${k}: ${minus.join(", ")}`); }
}
if (process.env.BACKREFS_DUMP) {
  const out = {};
  for (const k of Object.keys(found).sort()) out[k] = [...new Set(found[k])].sort();
  fs.writeFileSync(process.env.BACKREFS_DUMP, JSON.stringify(out, null, 2));
}
bad += fresh + gone;
console.log(fresh || gone
  ? `Обратные зависимости: новых ${fresh}, ушедших ${gone}`
  : `OK: обратные зависимости — только из базы (${Object.keys(found).length} пар файлов, ${total} имён)`);
process.exit(bad ? 1 : 0);
