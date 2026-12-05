// Виджет и полная версия (сайт в главном окне) синхронны сразу (01.12.2026): отметили в виджете — сайт перечитывает экран,
// отметили на сайте — виджет перечитывает день, не дожидаясь опроса. main.js dataChanged, preload-app.js dataChanged /
// onDataChanged, preload.js канал «data», widget.js maid.on("data"); на сайте — web/src/sync.ts.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const main = read("src/main.js"), app = read("src/preload-app.js"), pre = read("src/preload.js"), widget = widgetSrc();

check(/dataChanged: \(\) => ipcRenderer\.send\("app:data-changed"\)/.test(app), "сайт не может сказать программе о своей правке");
check(/onDataChanged: \(cb\) =>[^]*?ipcRenderer\.on\("app:data-changed"/.test(app), "сайт не слышит правки виджета");
check(/"updated", "data"(, "[a-z-]+")*\]\.includes\(channel\)/.test(pre), "виджету не открыт канал «data»");
check(/maid\.on\("data", \(\) => load\(\)\)/.test(widget), "виджет не перечитывает день по сигналу сайта");
check(/ipcMain\.on\("app:data-changed", \(e\) => \{\s*if \(fromApp\(e\)\) dataChanged\(e\.sender\);/.test(main), "сигнал сайта принимается не только от сайта в главном окне");

// Поведение: правка из виджета — сайту (не самому виджету); из сайта — виджету и быстрой записи; окно настроек (своя страница) — нет.
const fn = /function dataChanged\(from\) \{[^]*?\n\}/.exec(main)?.[0];
check(Boolean(fn), "нет dataChanged в main.js");
const win = (name) => ({ name, sent: [], isDestroyed: () => false, webContents: { send(ch) { win.log.push(`${name}:${ch}`); } } });
win.log = [];
const ctx = vm.createContext({ mainWin: win("main"), widget: win("widget"), quick: win("quick") });
vm.runInContext(`${fn}; globalThis.go = dataChanged;`, ctx);
ctx.go(ctx.widget.webContents);
check(win.log.join() === "main:app:data-changed,quick:data", `правка в виджете: ${win.log}`);
win.log = [];
ctx.go(ctx.mainWin.webContents);
check(win.log.join() === "widget:data,quick:data", `правка на сайте: ${win.log}`);
win.log = [];
ctx.mainWin.isLocal = true;
ctx.go(ctx.widget.webContents);
check(win.log.join() === "quick:data", `окно настроек получило сигнал сайта: ${win.log}`);

// Будит сайт только правка (не GET и не счётчики) и только из виджета или быстрой записи.
const h = /ipcMain\.handle\("api", async[^]*?\n\}\);/.exec(main)?.[0] ?? "";
check(/method !== "GET" && client !== "desktop" && !DATA_QUIET\.test/.test(h), "сайт будит и чтение, и фоновые запросы");

console.log(bad ? `${bad} из ${n} не прошли` : `OK: ${n} проверок синхронизации окон`);
process.exit(bad ? 1 : 0);
