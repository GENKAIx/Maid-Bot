// Окна держатся на своём (ревью 03.12.2026, Б-03): настоящий main.js на стенде (harness.cjs) — переходы окон (will-navigate,
// will-redirect), ссылки «в новом окне» и разрешения (микрофон, уведомления…). Правила — desktop/src/guard.js (guard.test.cjs).
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, loggedIn } = require("./harness.cjs");
const fake = require("./fake-server.cjs");

async function rig(t) {
  const srv = await fake.create().listen();
  const h = boot({ settings: loggedIn(srv.url) });
  await h.ready();
  t.after(async () => { h.stop(); await srv.close(); });
  return { srv, h };
}
const EVIL = "https://evil.example/login";

test("главное окно с сайтом: свой сайт — можно; чужой адрес — нет, ссылка в браузере системы; файл и tg: — никуда", async (t) => {
  const { srv, h } = await rig(t);
  h.send("open-main", []);
  const wc = h.mainWin().webContents;
  assert.equal(wc.tryNavigate(srv.url + "/habits?h=3"), true, "свой сайт");
  assert.equal(wc.tryNavigate(EVIL), false, "чужой адрес в окне");
  assert.equal(wc.url, srv.url + "/habits?h=3", "окно осталось на своём");
  assert.deepEqual(h.opened, [EVIL], "чужая ссылка — в браузере системы");
  assert.equal(wc.tryNavigate("file:///C:/Users/someone/Desktop/photo.png"), false, "перетащили файл");
  assert.equal(wc.tryNavigate("tg://resolve?domain=x"), false);
  assert.deepEqual(h.opened, [EVIL], "file: и tg: в систему не уходят");
  assert.match(h.log(), /окно: переход на чужой адрес — не пускаю: https:\/\/evil\.example \(открыт в браузере\)/);
  assert.match(h.log(), /не пускаю: файл/);
  assert.doesNotMatch(h.log(), /photo\.png|Users/, "путь к файлу человека — не в журнал");
});

test("переадресация сервера в окне: на чужой адрес — отмена, в браузер не открывается; на свой https-адрес — можно", async (t) => {
  const { srv, h } = await rig(t);
  h.send("open-main", []);
  const wc = h.mainWin().webContents;
  assert.equal(wc.tryNavigate(EVIL, "will-redirect"), false);
  assert.deepEqual(h.opened, [], "переадресацию сервера в браузер не открываем");
  // http://127.0.0.1:порт → https://127-0-0-1.sslip.io (тот же IP) — как Caddy со старого адреса.
  assert.equal(wc.tryNavigate("https://127-0-0-1.sslip.io/", "will-redirect"), true);
  assert.match(h.log(), /окно: переадресация на чужой адрес — не пускаю: https:\/\/evil\.example/);
  void srv;
});

// Electron 45 после отменённой переадресации (проверено на настоящем): ни did-fail-load, ни did-navigate — только did-stop-loading;
// сайт ещё не открывался — getURL() пуст, переход внутри сайта или перезагрузка — прежняя страница остаётся.
function redirectAway(wc, url) {
  assert.equal(wc.tryNavigate(url, "will-redirect"), false);
  wc.emit("did-stop-loading");
}

test("сайт ещё не открылся, а сервер перенаправил на чужой адрес — не пустое окно, а страница настроек (как при недоступном сервере)",
  async (t) => {
    const { h } = await rig(t);
    h.send("open-main", []);
    const site = h.mainWin();
    assert.equal(site.isLocal, false);
    site.webContents.url = ""; // загрузка отменена — страницы нет
    redirectAway(site.webContents, EVIL);
    assert.ok(site.destroyed, "пустое окно сайта закрыто");
    const local = h.mainWin();
    assert.equal(local.isLocal, true, "страница настроек");
    assert.match(local.webContents.url, /renderer\/index\.html\?tab=settings$/);
    assert.ok(local.visible);
  });

test("переадресация на чужой адрес при переходе внутри сайта — прежняя страница остаётся; спрятанное пустое окно — сайт при показе",
  async (t) => {
    const { srv, h } = await rig(t);
    h.send("open-main", []);
    const site = h.mainWin();
    site.webContents.url = srv.url + "/habits";
    redirectAway(site.webContents, EVIL);
    assert.equal(h.mainWin(), site, "окно сайта на месте");
    assert.equal(site.webContents.url, srv.url + "/habits");
    // Окно спрятано (крестик), сайт при повторе перенаправлен на чужой адрес — окно не выскакивает; при показе — грузит сайт снова.
    site.hide();
    site.webContents.url = "";
    redirectAway(site.webContents, EVIL);
    assert.equal(h.mainWin(), site);
    assert.equal(site.visible, false, "само не выскакивает");
    assert.match(h.log(), /главное окно спрятано, сайт не открылся: сервер перенаправил на чужой адрес — загружу при показе/);
    const loads = site.calls.filter((c) => c.startsWith("loadURL:")).length;
    h.send("open-main", []);
    assert.equal(site.calls.filter((c) => c.startsWith("loadURL:")).length, loads + 1, "при показе — сайт заново");
  });

test("виджет (своя страница): на сайт и на чужие адреса не уходит; свои страницы — можно", async (t) => {
  const { srv, h } = await rig(t);
  const wc = h.widget().webContents;
  const own = wc.url;
  assert.match(own, /^file:.*renderer\/widget\.html$/);
  assert.equal(wc.tryNavigate(srv.url + "/"), false, "виджет с preload программы не должен открывать сайт");
  assert.equal(wc.tryNavigate(EVIL), false);
  assert.equal(wc.tryNavigate(own.replace("widget.html", "quick.html")), true, "своя страница");
  assert.equal(wc.tryNavigate(own.replace(/renderer\/widget\.html$/, "src/main.js")), false, "файл программы вне renderer — не страница");
});

test("ссылки «в новом окне»: нового окна нет никогда; у окна сайта http(s) — в браузер системы; виджет в браузер не открывает", async (t) => {
  const { h } = await rig(t);
  h.send("open-main", []);
  for (const wc of [h.mainWin().webContents, h.widget().webContents]) {
    assert.deepEqual(wc.openHandler({ url: "https://t.me/gren_kain_bot" }), { action: "deny" });
    assert.deepEqual(wc.openHandler({ url: "file:///C:/Windows/System32/calc.exe" }), { action: "deny" });
    assert.deepEqual(wc.openHandler({ url: "ms-settings:privacy" }), { action: "deny" });
  }
  assert.deepEqual(h.opened, ["https://t.me/gren_kain_bot"], "только ссылка окна сайта");
  assert.equal(h.widget().webContents.tryNavigate(EVIL), false);
  assert.deepEqual(h.opened, ["https://t.me/gren_kain_bot"], "переход виджета на чужой адрес — не в браузер");
});

test("разрешения: микрофон — виджету и своему сайту; камера, местоположение и чужие страницы — отказ", async (t) => {
  const { srv, h } = await rig(t);
  h.send("open-main", []);
  const ses = h.electron.session.defaultSession;
  assert.equal(typeof ses.onRequest, "function", "guardPermissions не поставил обработчик запросов");
  assert.equal(typeof ses.onCheck, "function", "guardPermissions не поставил обработчик проверок");
  const ask = (wc, permission, d) => new Promise((ok) => ses.onRequest(wc, permission, ok, d));
  const widget = h.widget().webContents, site = h.mainWin().webContents;
  const wurl = widget.url;
  // Голос в виджете (renderer/voice.js) и на сайте (web/src/recorder.ts): getUserMedia({ audio }).
  assert.equal(await ask(widget, "media", { requestingUrl: wurl, mediaTypes: ["audio"] }), true, "микрофон виджету");
  assert.equal(await ask(site, "media", { requestingUrl: srv.url + "/", mediaTypes: ["audio"] }), true, "микрофон своему сайту");
  assert.equal(await ask(site, "notifications", { requestingUrl: srv.url + "/settings" }), true, "уведомления своему сайту");
  assert.equal(await ask(widget, "clipboard-sanitized-write", { requestingUrl: wurl }), true, "«Скопировать» в виджете");
  assert.equal(await ask(site, "media", { requestingUrl: srv.url + "/", mediaTypes: ["audio", "video"] }), false, "камера");
  assert.equal(await ask(site, "geolocation", { requestingUrl: srv.url + "/" }), false, "местоположение");
  assert.equal(await ask(site, "openExternal", { requestingUrl: srv.url + "/", externalURL: "tg://x" }), false, "внешние протоколы");
  assert.equal(await ask(site, "media", { requestingUrl: EVIL, mediaTypes: ["audio"] }), false, "микрофон чужой странице");
  assert.equal(await ask(site, "notifications", { requestingUrl: "https://ads.example/frame" }), false, "чужая рамка на своём сайте");
  assert.equal(await ask(widget, "media", { requestingUrl: "file:///C:/Users/someone/x.html", mediaTypes: ["audio"] }), false, "чужой файл");
  // Своя страница спрашивает с адресом «file:///» — берётся адрес окна.
  assert.equal(await ask(widget, "media", { requestingUrl: "file:///", mediaTypes: ["audio"] }), true);
  // Проверки (navigator.permissions, список устройств): те же правила.
  assert.equal(ses.onCheck(widget, "media", "file:///", { requestingUrl: wurl, mediaType: "audio" }), true);
  assert.equal(ses.onCheck(site, "media", srv.url, { requestingUrl: srv.url + "/", mediaType: "video" }), false);
  assert.equal(ses.onCheck(site, "notifications", "https://evil.example", {}), false);
  assert.equal(ses.onCheck(null, "notifications", srv.url, {}), true, "service worker своего сайта (без окна)");
  assert.match(h.log(), /разрешение не дано: geolocation/);
});
