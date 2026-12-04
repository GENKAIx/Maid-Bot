// Главное окно и ответ 5xx (Н-22 ревью 03.12.2026): пока на VPS идёт выкладка, прокси Caddy отвечает 502. Electron считает такую
// страницу загруженной (did-fail-load нет), и окно оставалось на пустой странице прокси до перезапуска программы. Теперь
// main.js смотрит код ответа (did-navigate), показывает свою страницу ожидания (renderer/wait.html) и сам грузит сайт снова;
// при показе окна (refreshIfStale) — тоже, и тогда, когда в окне страница ошибки без сайта.
// Настоящий main.js на стенде (harness.cjs); окно «грузит» адрес настоящим запросом к маленькому серверу здесь и шлёт события,
// как Electron: did-navigate с кодом ответа, потом did-finish-load.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { boot, loggedIn } = require("./harness.cjs");
const { waitText } = require("../../renderer/wait.js");

const SITE = '<!doctype html><html><head><script type="module" src="/assets/index-abc.js"></script></head><body></body></html>';

/** Сервер: state.code — чем отвечать на страницы сайта (502 — пустое тело, как у Caddy). */
async function server(t) {
  const state = { code: 502, hits: 0, stops: [] };
  const srv = http.createServer((req, res) => {
    if (req.url.startsWith("/api/")) { res.writeHead(404); return res.end("{}"); }
    state.hits++;
    if (state.code >= 500) { res.writeHead(state.code); return res.end(); }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(SITE);
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  // Сначала останавливаем программы на стенде (их будильники повторов), потом сервер — иначе повтор упрётся в закрытый порт.
  t.after(() => new Promise((ok) => { for (const stop of state.stops) stop(); srv.close(ok); srv.closeAllConnections(); }));
  state.url = `http://127.0.0.1:${srv.address().port}`;
  return state;
}

async function start(t, s) {
  const h = boot({ settings: loggedIn(s.url, { widget: { show: false } }) });
  // loadURL как в Electron: запрос, did-navigate с кодом, did-finish-load. Сеть недоступна — did-fail-load.
  const W = h.electron.BrowserWindow.prototype, real = W.loadURL;
  let stopped = false;
  W.loadURL = function (u) {
    real.call(this, u);
    const wc = this.webContents;
    fetch(u).then(async (r) => {
      await r.text();
      if (wc.url !== u) return; // окно уже ушло на другой адрес
      wc.emit("did-navigate", {}, u, r.status, r.statusText);
      wc.emit("did-finish-load");
    }, () => { if (!stopped) wc.emit("did-fail-load", {}, -102, "ERR_CONNECTION_REFUSED", u); });
    return Promise.resolve();
  };
  await h.ready();
  s.stops.push(() => { stopped = true; h.stop(); });
  return h;
}
const loads = (w) => w.calls.filter((c) => c.startsWith("loadURL:") || c.startsWith("loadFile:"));
const query = (w) => new URL(w.webContents.url).searchParams;
async function until(h, cond, ms, what) {
  for (const end = Date.now() + ms; Date.now() < end; await h.wait(50)) if (cond()) return;
  assert.fail("не дождались: " + what);
}

test("сервер ответил 502 — страница ожидания, через несколько секунд окно само показывает сайт", async (t) => {
  const s = await server(t);
  const h = await start(t, s);
  h.peek("showMain()");
  const w = h.mainWin();
  await until(h, () => w.kind === "wait", 2000, "страница ожидания");
  assert.equal(query(w).get("code"), "502");
  assert.equal(query(w).get("to"), s.url + "/");
  assert.equal(query(w).get("more"), "1", "повтор назначен");
  assert.match(query(w).get("bg"), /^#[0-9a-f]{6}$/, "фон страницы — цвет кнопок окна");
  assert.equal(h.peek("SITE_RETRY_MS[0]"), 3000);
  assert.equal(h.peek("isSettingsPage(mainWin.webContents)"), false, "страница ожидания (file:) — не страница настроек");
  // Выкладка закончилась — первый же повтор (через 3 с) открывает сайт; счёт повторов сброшен.
  s.code = 200;
  await until(h, () => w.kind === "site" && w.webContents.url === s.url + "/" && !w.siteBad && !w.retry, 5000, "сайт после повтора");
  assert.deepEqual(loads(w), [`loadURL:${s.url}/`, "loadFile:wait.html", `loadURL:${s.url}/`]);
  assert.equal(w.destroyed, false, "то же окно, не страница настроек");
  assert.match(h.log(), /сервер ответил 502 — повтор через 3 с/);
  await h.wait(3500);
  assert.equal(loads(w).length, 3, "лишних загрузок нет");
});

test("повторы с паузами и пределом; кончились — сайт грузится при следующем показе окна", async (t) => {
  const s = await server(t);
  const h = await start(t, s);
  h.peek("SITE_RETRY_MS.splice(0, Infinity, 60, 120)"); // на стенде — короткие паузы
  h.peek("showMain()");
  const w = h.mainWin();
  await until(h, () => query(w).get("more") === "", 3000, "повторы кончились");
  await h.wait(400);
  assert.equal(loads(w).filter((c) => c.startsWith("loadURL")).length, 3, "первая загрузка и два повтора, дальше — ничего");
  assert.equal(w.kind, "wait");
  assert.match(h.log(), /повторы кончились/);
  // Окно спрятали; сервер ожил; окно показали — сайт грузится сам, счёт повторов новый.
  w.close();
  s.code = 200;
  h.peek("showMain()");
  await until(h, () => w.kind === "site" && !w.retry, 2000, "сайт при показе окна");
  assert.equal(h.mainWin(), w);
});

test("при показе окна: на странице ошибки без сайта — перезагрузка; сайт свежий — не трогаем", async (t) => {
  const s = await server(t);
  s.code = 200;
  const h = await start(t, s);
  h.peek("showMain()");
  const w = h.mainWin();
  await until(h, () => w.kind === "site", 2000, "сайт");
  // В окне свежая сборка — перезагрузки нет.
  w.webContents.executeJavaScript = async () => s.url + "/assets/index-abc.js";
  w.close();
  h.peek("showMain()");
  await h.wait(300);
  assert.ok(!w.calls.includes("reload"), w.calls.join(","));
  // В окне страница без сборки сайта (ошибка прокси, которую не поймали) — перезагрузка.
  w.webContents.executeJavaScript = async () => "";
  w.close();
  h.peek("showMain()");
  await until(h, () => w.calls.includes("reload"), 2000, "перезагрузка");
});

test("ответ без ошибки сбрасывает повторы; закрытие программы — назначенный повтор не срабатывает", async (t) => {
  const s = await server(t);
  const h = await start(t, s);
  h.peek("SITE_RETRY_MS.splice(0, Infinity, 400)");
  h.peek("showMain()");
  const w = h.mainWin();
  await until(h, () => w.kind === "wait", 2000, "страница ожидания");
  // Щелчок по карточке в облачке виджета (open-section) открыл раздел — сервер уже ответил: назначенный повтор снят.
  s.code = 200;
  h.send("open-section", ["/habits"]);
  await until(h, () => w.kind === "site" && !w.retry, 2000, "раздел сайта");
  await h.wait(600);
  assert.equal(w.webContents.url, s.url + "/habits", "повтор не увёл со страницы раздела");
  // Снова 502 и окно уничтожено (переход на страницу настроек) — повтор в мёртвое окно не идёт.
  s.code = 502;
  h.peek("showMain()");
  w.webContents.emit("did-navigate", {}, s.url + "/", 502, "Bad Gateway");
  w.webContents.emit("did-finish-load");
  assert.ok(w.retry?.timer, "повтор назначен");
  h.peek("showMain(true)");
  assert.equal(w.destroyed, true);
  const n = loads(w).length;
  await h.wait(600);
  assert.equal(loads(w).length, n);
});

test("сервер недоступен (did-fail-load) — по-прежнему страница настроек программы", async (t) => {
  const s = await server(t);
  const h = await start(t, s);
  h.peek("showMain()");
  const w = h.mainWin();
  w.webContents.emit("did-fail-load", {}, -102, "ERR_CONNECTION_REFUSED", s.url + "/");
  assert.equal(w.destroyed, true);
  assert.equal(h.mainWin().kind, "index");
  assert.match(h.mainWin().webContents.url, /tab=settings/);
  assert.equal(h.peek("isSettingsPage(mainWin.webContents)"), true);
  // Своя страница ожидания (file:) и чужие адреса повторов не запускают.
  const g = await start(t, s);
  g.peek("showMain()");
  const v = g.mainWin();
  v.webContents.emit("did-navigate", {}, "https://other.example/", 502, "Bad Gateway");
  v.webContents.emit("did-finish-load");
  assert.equal(v.siteBad ?? null, null);
  assert.equal(v.retry ?? null, null);
});

test("спрятанное окно: повтор не открыл сайт (сети нет) — окно само не выскакивает, сайт грузится при показе", async (t) => {
  const s = await server(t);
  const h = await start(t, s);
  h.peek("SITE_RETRY_MS.splice(0, Infinity, 200, 200)");
  h.peek("showMain()");
  const w = h.mainWin();
  await until(h, () => w.kind === "wait", 2000, "страница ожидания");
  w.hide(); // крестик окно только прячет
  const before = w.calls.length;
  // Повтор по будильнику: сеть пропала — did-fail-load.
  const real = w.loadURL;
  w.loadURL = function (u) { real.call(this, u); setTimeout(() => this.webContents.emit("did-fail-load", {}, -106, "ERR_INTERNET_DISCONNECTED", u), 5); return Promise.resolve(); };
  await until(h, () => w.siteFailed, 2000, "повтор не открыл сайт");
  await h.wait(500);
  assert.equal(h.mainWin(), w, "окно то же, страница настроек не открыта");
  assert.equal(w.isVisible(), false, "окно не показано само");
  assert.ok(!w.calls.slice(before).some((c) => c === "focus" || c === "show"), `окно не показано и фокус не забран: ${w.calls.slice(before)}`);
  assert.equal(w.retry ?? null, null, "повторы стоят");
  assert.match(h.log(), /главное окно спрятано, сайт не открылся/);
  // Человек открыл окно — сайт грузится снова; сеть вернулась — сайт.
  w.loadURL = real;
  s.code = 200;
  h.peek("showMain()");
  await until(h, () => w.kind === "site" && !w.siteFailed, 2000, "сайт при показе");
  assert.equal(h.mainWin(), w);
});

test("текст страницы ожидания", () => {
  assert.deepEqual(waitText("502", true), { head: "Сервер обновляется.", text: "Пробую открыть сайт ещё раз…" });
  assert.deepEqual(waitText("504", false), { head: "Сервер пока не отвечает.", text: "Сайт загрузится сам при следующем открытии окна." });
  assert.deepEqual(waitText("500", true), { head: "На сервере ошибка (500).", text: "Пробую открыть сайт ещё раз…" });
  for (const v of [waitText("502", true), waitText("500", false)]) assert.doesNotMatch(v.head + v.text, /сохран|записал/i);
});
