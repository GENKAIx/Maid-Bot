// Главное окно без полосы Windows (29.11.2026, макет docs/design/шапка-окна): шапка сайта — верх окна, кнопки «свернуть /
// развернуть / закрыть» — родные от Windows, в цвет темы сайта. Проверка без Electron: настройки окна в main.js, разбор
// просьбы сайта о цвете и высоте кнопок, мост в preload-app.js, запасная полоса для прежней версии сайта, локальная страница.
const fs = require("fs");
const path = require("path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
const main = read("src/main.js"), preload = read("src/preload-app.js"), html = read("renderer/index.html"), css = read("renderer/style.css");
let bad = 0, n = 0;
const ok = (cond, what) => { n++; if (!cond) { bad++; console.log("FAIL", what); } };
const cut = (src, from, to) => { const i = src.indexOf(from); return i < 0 ? "" : src.slice(i, src.indexOf(to, i)); };

// 1. Окно: полосы Windows нет, кнопки окна — поверх страницы; прежние размеры и значок на месте.
const win = cut(main, "function showMain", "mainWin.isLocal = local");
ok(/titleBarStyle:\s*"hidden"/.test(win), "showMain: titleBarStyle \"hidden\"");
ok(/titleBarOverlay:\s*barStart\(local\)/.test(win), "showMain: titleBarOverlay — цвет и высота из barStart(local)");
ok(/minWidth: MAIN_MIN_W, minHeight: MAIN_MIN_H/.test(win) && /icon: icon\(\)/.test(win) && /title: "Горничная"/.test(win), "showMain: минимум (MAIN_MIN_W × MAIN_MIN_H, test/main-place.test.cjs), название и значок прежние");
ok(!/frame:\s*false/.test(win), "showMain: окно не frame:false — края тянутся, прилипание работает");

// 2. Цвета до первого слова сайта: локальная страница — её фон, сайт — по теме системы; высота — узкая полоса.
const code = cut(main, "const BAR_H", "// --- конец шапки окна ---");
ok(code, "main.js: блок шапки окна (BAR_H … overlayLook)");
if (code) {
  const mk = (dark) => new Function("nativeTheme", code + "; return { barStart, overlayLook, BAR_H, set: (v) => (barLast = v) };")({ shouldUseDarkColors: dark });
  const A = mk(true);
  ok(JSON.stringify(A.barStart(true)) === JSON.stringify({ color: "#1d1830", symbolColor: "#f1eef8", height: A.BAR_H }), "barStart: локальная страница — её тёмный фон");
  ok(A.barStart(false).color === "#15121f" && A.barStart(false).symbolColor === "#ece9f5", "barStart: тёмная система — тёмная шапка сайта");
  ok(mk(false).barStart(false).color === "#f4f3f8" && mk(false).barStart(false).symbolColor === "#1d1830", "barStart: светлая система — светлая шапка");
  ok(A.BAR_H === 32, "BAR_H = 32");
  // Сайт уже говорил цвет — новое окно сайта берёт его (тема сайта может не совпадать с системой); локальная страница — нет.
  A.set({ color: "#f4f3f8", symbolColor: "#1d1830", height: 55 });
  ok(A.barStart(false).color === "#f4f3f8" && A.barStart(false).height === 55, "barStart: помнит последний вид от сайта");
  ok(A.barStart(true).color === "#1d1830", "barStart: локальной странице вид сайта не достаётся");
  // 3. Просьба сайта: только #rrggbb и высота 24…96, иначе — отказ (null), лишние поля отбрасываются.
  const L = A.overlayLook;
  ok(JSON.stringify(L({ color: "#15121F", symbolColor: "#ece9f5", height: 55.4, x: 1 })) === JSON.stringify({ color: "#15121f", symbolColor: "#ece9f5", height: 55 }), "overlayLook: чистит и округляет");
  for (const v of [null, 5, "x", {}, { color: "red", symbolColor: "#fff", height: 40 }, { color: "#15121f", symbolColor: "#ece9f5", height: 5 }, { color: "#15121f", symbolColor: "#ece9f5", height: 400 },
    { color: "#15121f", symbolColor: "#ece9f5", height: "40" }, { color: "#15121f", symbolColor: "javascript:1", height: 40 }, { color: "#15121f80", symbolColor: "#ece9f5", height: 40 }])
    ok(L(v) === null, "overlayLook: отказ на " + JSON.stringify(v));
}

// 4. Просьба сайта принимается только из главного окна со страницы сервера (fromApp) и ставит вид кнопок окна.
const h = cut(main, 'ipcMain.handle("app:titlebar"', "\n});");
ok(h, "main.js: ipc app:titlebar");
ok(/if \(!fromApp\(e\)\) return null;/.test(h), "app:titlebar: сторож fromApp");
ok(/overlayLook\(/.test(h) && /mainWin\.setTitleBarOverlay\(/.test(h), "app:titlebar: overlayLook → setTitleBarOverlay");

// 5. Мост: сайт узнаёт новую программу по titleBar (а не по «это программа») — в прежней программе его нет.
ok(/titleBar: \(look\) => ipcRenderer\.invoke\("app:titlebar", look\)/.test(preload), "preload-app.js: titleBar → app:titlebar");
// Прежняя версия сайта (из кэша, или сервер ещё не обновлён) про окно без полосы не знает: preload сам отводит сверху 32 px
// всей странице и кладёт туда полосу в цвет страницы — за неё окно тащится, а под кнопками окна нет ни поиска, ни объявления
// с крестиком. Кнопки красит тоже он (тема сайта может не совпадать с темой системы), и при смене темы — заново.
const spare = cut(preload, "function spareBar()", "\n}\n");
ok(spare, "preload-app.js: spareBar");
if (spare) {
  const sent = [], made = [], watched = [];
  const node = (tag) => ({ tag, style: {}, textContent: "" });
  const page = (own, bg, color) => ({
    documentElement: { classList: { contains: (c) => own && c === "win-own" } }, head: { append: (n) => made.push(n) }, body: { append: (n) => made.push(n), look: { backgroundColor: bg, color } },
    createElement: node,
  });
  const run = (document) => new Function("document", "getComputedStyle", "MutationObserver", "ipcRenderer", spare + "\n}; spareBar();")(document, (el) => el.look,
    class { constructor(cb) { this.cb = cb; } observe(el, o) { watched.push([this.cb, el, o]); } }, { invoke: (ch, v) => sent.push([ch, v]) });
  const now = page(true, "rgb(21, 18, 31)", "rgb(236, 233, 245)");
  run(now);
  ok(made.length === 0 && sent.length === 0 && watched.length === 0, "новый сайт (html.win-own): запасной полосы нет");
  const old = page(false, "rgb(244, 243, 248)", "rgb(29, 24, 48)");
  run(old);
  const style = made.find((n) => n.tag === "style"), bar = made.find((n) => n.tag === "div");
  ok(style && /html\s*\{[^}]*box-sizing:\s*border-box[^}]*padding-top:\s*32px/.test(style.textContent), "прежний сайт: странице сверху 32 px (вместе с высотой, без прокрутки)");
  ok(bar && /position:fixed;top:0;left:0;right:0;height:32px/.test(bar.style.cssText) && /-webkit-app-region:drag/.test(bar.style.cssText) && /background-color:inherit/.test(bar.style.cssText),
    "прежний сайт: полоса 32 px во всю ширину в цвет страницы, тащит окно");
  ok(JSON.stringify(sent) === JSON.stringify([["app:titlebar", { color: "#f4f3f8", symbolColor: "#1d1830", height: 32 }]]), "прежний сайт: кнопки окна в цвет страницы: " + JSON.stringify(sent));
  ok(watched.length === 2 && watched[0][2].attributeFilter[0] === "data-theme" && watched[1][2].attributeFilter[0] === "class", "следит за темой сайта и классом страницы (админка)");
  old.body.look = { backgroundColor: "rgb(21, 18, 31)", color: "rgb(236, 233, 245)" };
  watched[0][0]();
  ok(sent.length === 2 && sent[1][1].color === "#15121f", "тема сменилась — кнопки перекрашены");
  watched[0][0]();
  ok(sent.length === 2, "без перемен — второй раз не шлёт");
}
ok(/window\.addEventListener\("load", spareBar\)/.test(preload), "preload-app.js: spareBar после загрузки страницы");

// 6. Локальная страница (нет связи, настройки): своя полоса сверху — за неё тащится окно, под кнопками окна пусто.
ok(/<main>\s*<div class="winbar"><\/div>/.test(html), "index.html: полоса .winbar первой в main");
const rule = (sel) => { const m = ("\n" + css).split("\n" + sel + " {")[1]; return m ? m.slice(0, m.indexOf("}")) : ""; };
ok(/height: 32px/.test(rule(".winbar")) && /-webkit-app-region: drag/.test(rule(".winbar")) && /flex: none/.test(rule(".winbar")), "style.css: .winbar 32 px, тащится");
ok(/-webkit-app-region: drag/.test(rule("nav h1")), "style.css: название в меню локальной страницы тоже тащит окно");

console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
