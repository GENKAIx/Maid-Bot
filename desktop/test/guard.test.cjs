// Куда программе можно (desktop/src/guard.js; ревью 03.12.2026, Б-03 и Б-04) — чистые правила без Electron. Как их зовёт main.js
// (окна, разрешения, переезд сервера) — test/stress/guard.test.cjs и test/stress/net.test.cjs на настоящем main.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const g = require("../src/guard.js");

const HOMES = ["https://203-0-113-7.sslip.io"];
const DIR = path.join(__dirname, "..", "renderer");
const page = (name) => pathToFileURL(path.join(DIR, name)).href;

test("moveOk: переезд — только на https и только на свой адрес", () => {
  const ok = [
    ["http://203.0.113.7", "https://203-0-113-7.sslip.io/api/today", "старый http://IP → адрес по умолчанию (Caddy, MAID_OLD)"],
    ["http://10.0.0.5:3000", "https://10-0-0-5.sslip.io/api/x", "sslip.io того же IP (свой сервер на другом IP)"],
    ["http://10.0.0.5", "https://10.0.0.5.sslip.io/", "sslip.io того же IP, с точками"],
    ["http://maid.example", "https://maid.example/api/x", "тот же хост, http → https"],
    ["https://old.example", "https://203-0-113-7.sslip.io/", "с https — на адрес из списка (будущий свой домен, Б-02)"],
  ];
  for (const [b, to, why] of ok) assert.equal(g.moveOk(b, to, HOMES), true, why);
  const no = [
    ["https://203-0-113-7.sslip.io", "https://evil.example/api/today", "с https на чужой"],
    ["http://203.0.113.7", "https://evil.example/", "с http на чужой"],
    ["http://203.0.113.7", "http://203-0-113-7.sslip.io/", "на http — ключ шёл бы открытым текстом"],
    ["http://10.0.0.5", "https://10-0-0-6.sslip.io/", "sslip.io другого IP"],
    ["http://10.0.0.5", "https://10-0-0-5.sslip.io.evil.example/", "sslip.io в середине чужого имени"],
    ["http://maid.example", "https://maid.example.evil.example/", "имя с хвостом"],
    ["https://maid.example", "https://maid.example:8443/", "с https сам — даже на другой порт того же хоста"],
    ["https://203-0-113-7.sslip.io", "https://203-0-113-7.sslip.io/api/x", "тот же адрес — не переезд"],
    ["http://10.0.0.5", "javascript:alert(1)", "не адрес"],
    ["мусор", "https://203-0-113-7.sslip.io/", "свой адрес мусорный"],
  ];
  for (const [b, to, why] of no) assert.equal(g.moveOk(b, to, HOMES), false, why);
  assert.equal(g.moveOk("https://old.example", "https://203-0-113-7.sslip.io/"), false, "без списка — только тот же хост");
});

test("ownPage: свои страницы — только file: из папки renderer", () => {
  assert.equal(g.ownPage(page("widget.html"), DIR), true);
  assert.equal(g.ownPage(page("wait.html") + "?code=502&to=https%3A%2F%2Fx", DIR), true);
  assert.equal(g.ownPage(pathToFileURL(path.join(DIR, "..", "src", "main.js")).href, DIR), false, "файл программы вне renderer");
  assert.equal(g.ownPage(pathToFileURL(DIR + "-evil" + path.sep + "x.html").href, DIR), false, "соседняя папка с тем же началом имени");
  assert.equal(g.ownPage("file:///C:/Users/someone/Desktop/photo.png", DIR), false, "перетащенный файл");
  assert.equal(g.ownPage("file:///", DIR), false);
  assert.equal(g.ownPage("https://evil.example/widget.html", DIR), false);
  assert.equal(g.ownPage(page("widget.html"), ""), false, "без папки — ничего");
});

test("navOk: окно сайта — свой сайт и свой переезд; остальные окна — только свои страницы", () => {
  const base = "https://203-0-113-7.sslip.io";
  const site = { dir: DIR, base, site: true, homes: HOMES };
  assert.equal(g.navOk(base + "/habits?h=3", site), true);
  assert.equal(g.navOk(page("wait.html"), site), true, "страница ожидания (5xx)");
  assert.equal(g.navOk("https://evil.example/login", site), false);
  assert.equal(g.navOk("http://203-0-113-7.sslip.io/", site), false, "свой сайт на http — другой адрес");
  assert.equal(g.navOk("https://203-0-113-7.sslip.io/", { ...site, base: "http://203.0.113.7" }), true, "Caddy со старого http://IP");
  const widget = { dir: DIR, base, site: false, homes: HOMES };
  assert.equal(g.navOk(page("quick.html"), widget), true);
  assert.equal(g.navOk(base + "/", widget), false, "виджет на сайт не уходит");
  assert.equal(g.navOk("https://evil.example/", widget), false);
});

test("permOk: микрофон, уведомления, буфер и полный экран — своим; камера, местоположение, внешние протоколы — никому", () => {
  const base = "https://203-0-113-7.sslip.io";
  const o = (media = []) => ({ dir: DIR, base, media });
  assert.equal(g.permOk("media", page("widget.html"), o(["audio"])), true, "голос в виджете");
  assert.equal(g.permOk("media", base + "/", o(["audio"])), true, "голос на сайте");
  assert.equal(g.permOk("media", base + "/", o(["unknown"])), true, "проверка без типа (список устройств)");
  assert.equal(g.permOk("media", base + "/", o(["audio", "video"])), false, "камера");
  assert.equal(g.permOk("media", base + "/", o(["video"])), false, "камера");
  assert.equal(g.permOk("notifications", base + "/settings", o()), true);
  assert.equal(g.permOk("clipboard-sanitized-write", page("widget.html"), o()), true);
  for (const p of ["geolocation", "clipboard-read", "openExternal", "midiSysex", "pointerLock", "display-capture", "hid", "serial", "usb", "idle-detection"])
    assert.equal(g.permOk(p, base + "/", o()), false, p);
  assert.equal(g.permOk("media", "https://evil.example/", o(["audio"])), false, "чужая страница");
  assert.equal(g.permOk("notifications", "http://203-0-113-7.sslip.io/", o()), false, "свой сайт по http — другой адрес");
  assert.equal(g.permOk("media", "file:///C:/Users/someone/x.html", o(["audio"])), false, "чужой файл");
  assert.equal(g.permOk("media", base + "/", { dir: DIR, base: null, media: ["audio"] }), false, "адрес сервера не задан");
});

test("outsideOk: в браузер системы — только http и https", () => {
  for (const u of ["https://t.me/x", "http://example.com", "HTTPS://T.ME/x"]) assert.equal(g.outsideOk(u), true, u);
  for (const u of ["file:///C:/Windows/System32/calc.exe", "tg://resolve?domain=x", "ms-settings:privacy", "javascript:alert(1)", "", null])
    assert.equal(g.outsideOk(u), false, String(u));
});

test("main.js: правила подключены — список своих адресов, redirect: manual, will-navigate/will-redirect, разрешения", () => {
  const main = require("node:fs").readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");
  assert.match(main, /const SERVER_HOMES = \[SERVER_DEFAULT\];/);
  assert.equal((main.match(/redirect: "manual",/g) ?? []).length, 2, "api() и loginOnServer");
  assert.match(main, /app\.on\("web-contents-created", \(_e, wc\) => guardContents\(wc\)\);/);
  assert.match(main, /wc\.on\("will-navigate"/);
  assert.match(main, /wc\.on\("will-redirect"/);
  assert.match(main, /guardPermissions\(session\.defaultSession\);/);
  assert.doesNotMatch(main, /shell\.openExternal\((?!url\)\.catch|url\);)/, "shell.openExternal — только через openOutside (и pay-open с проверенной ссылкой)");
});
