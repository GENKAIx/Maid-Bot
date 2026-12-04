// Проверка типов программы на ПК (ревью 03.12.2026, К-02): desktop/typecheck.cjs гоняет TypeScript из корневого node_modules по
// desktop/src (main и preload) и по скриптам каждой страницы renderer/*.html. Здесь: проверка проходит; описание window.maid
// (types/renderer.d.ts) совпадает с preload.js; подброшенные опечатки, неизвестные имена и лишние аргументы она ловит; её
// вызывают npm test (через этот тест), npm run typecheck и .github/workflows/check.yml; описания типов и сама проверка в установщик не идут.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const T = require("../typecheck.cjs");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

test("типы программы на ПК: ошибок нет", () => {
  const log = console.log;
  const out = [];
  console.log = (...a) => out.push(a.join(" "));
  let errors;
  try { errors = T.run(); } finally { console.log = log; }
  assert.equal(errors, 0, out.join("\n"));
  assert.ok(out.some((l) => /renderer\/widget\.html/.test(l)), "проверены скрипты виджета");
  assert.ok(out.some((l) => /main \(src\)/.test(l)), "проверен main");
});

test("каждый renderer/*.js — в какой-то странице, у страниц свои проекты", () => {
  const { list, orphans } = T.projects();
  assert.deepEqual(orphans, []);
  const widget = list.find((p) => p.name === "renderer/widget.html");
  assert.ok(widget.files.some((f) => f.endsWith("widget.js")) && !widget.files.some((f) => f.endsWith("app.js")), "app.js — в своей странице");
});

test("types/renderer.d.ts описывает window.maid как preload.js", () => {
  const pre = read("src", "preload.js");
  const body = pre.slice(pre.indexOf('exposeInMainWorld("maid"'));
  const keys = [...body.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]).sort();
  const lookKeys = [...body.matchAll(/^ {4}(\w+): \(/gm)].map((m) => m[1]).sort();
  const channels = JSON.parse(body.match(/if \((\[[^\]]+\])\.includes\(channel\)/)[1]).sort();
  const dts = read("types", "renderer.d.ts");
  const bridge = dts.slice(dts.indexOf("interface MaidBridge"), dts.indexOf("\n}\n", dts.indexOf("interface MaidBridge")));
  const dKeys = [...bridge.matchAll(/^ {2}(\w+)[(:]/gm)].map((m) => m[1]).sort();
  const dLook = [...bridge.matchAll(/^ {4}(\w+)\(/gm)].map((m) => m[1]).sort();
  const dChannels = [...dts.slice(dts.indexOf("type MaidChannel"), dts.indexOf(";", dts.indexOf("type MaidChannel"))).matchAll(/"([\w-]+)"/g)].map((m) => m[1]).sort();
  assert.ok(keys.length > 30 && channels.length > 10, "preload.js разобран");
  assert.deepEqual(dKeys, keys, "методы maid");
  assert.deepEqual(dLook, lookKeys, "методы maid.look");
  assert.deepEqual(dChannels, channels, "каналы maid.on");
});

test("подброшенные ошибки проверка ловит", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maid-tc-"));
  try {
    const { list } = T.projects();
    const widget = list.find((p) => p.name === "renderer/widget.html");
    const bad = path.join(dir, "bad.js");
    fs.writeFileSync(bad, [
      "maid.chnged();", // опечатка в методе preload
      "maid.openSection();", // не хватает аргумента
      'maid.on("datta", () => {});', // нет такого канала
      "noSuchHelper(1);", // неизвестное имя
      "esc(1, 2, 3);", // лишние аргументы у функции из common.js
    ].join("\n"));
    const codes = T.diagnose({ ...widget, files: [...widget.files, bad] })
      .filter((d) => d.file?.fileName.replace(/\\/g, "/") === bad.replace(/\\/g, "/"))
      .map((d) => [d.code, d.file.getLineAndCharacterOfPosition(d.start).line + 1]);
    const lines = codes.map(([, l]) => l).sort();
    assert.deepEqual([...new Set(lines)], [1, 2, 3, 4, 5], JSON.stringify(codes));

    const main = list.find((p) => p.name === "main (src)");
    const badMain = path.join(dir, "bad-main.js");
    fs.writeFileSync(badMain, 'const fs = require("fs");\nfs.readFileSynk("x");\nprocess.exitt(1);\n');
    const mainLines = T.diagnose({ ...main, files: [...main.files, badMain] })
      .filter((d) => d.file?.fileName.replace(/\\/g, "/") === badMain.replace(/\\/g, "/"))
      .map((d) => d.file.getLineAndCharacterOfPosition(d.start).line + 1);
    assert.deepEqual([...new Set(mainLines)].sort(), [2, 3]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("проверку зовут npm test и CI; в установщик она не идёт", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.scripts.typecheck, "node typecheck.cjs");
  const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, "..", "package.json"), "utf8"));
  assert.match(rootPkg.scripts.typecheck, /--workspace desktop run typecheck/); // npm run typecheck — сервер, сайт и ПК разом
  // npm test (test:desktop) гоняет desktop/test/*.test.cjs — и этот файл, а он — всю проверку (первый тест выше).
  const ci = fs.readFileSync(path.join(ROOT, "..", ".github", "workflows", "check.yml"), "utf8");
  assert.match(ci, /npm --workspace desktop run typecheck/);
  assert.ok(pkg.build.files.every((f) => !/^types|typecheck/.test(f)), "types/ и typecheck.cjs — только для проверки");
});
