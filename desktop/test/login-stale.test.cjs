// Проверка «вход устарел» (main.js: api) на маленьком http-сервере — без Electron: сервер не принял ключ (401) —
// ошибка «вход устарел — войдите снова» (а не «нет связи»), признак loginStale и одна запись в журнале; ключ снова принят — признак снят;
// сервер перенаправил (308) на свой https-адрес (тот же хост или адрес из списка SERVER_HOMES — guard.js moveOk) — адрес в настройках
// меняется и запрос повторяется с ключом (один раз); на чужой адрес и на http — нет: «нет связи с сервером», запрос туда не уходит (Б-04).
const fs = require("fs");
const http = require("http");
const src = fs.readFileSync(process.argv[2] ?? require("path").join(__dirname, "../src/main.js"), "utf8");
const cut = (from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)) + to.length);
const code = cut("/** Сервер перенаправил запрос на другой адрес https", 'const LOGIN_STALE = "вход устарел — войдите снова";');

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const log = [];
let accept = false;
const hdrs = [];
const server = http.createServer((req, res) => {
  hdrs.push({ client: req.headers["x-maid-client"], version: req.headers["x-maid-version"] });
  res.setHeader("Content-Type", "application/json");
  if (accept && req.headers.authorization === "Bearer good") return res.end(JSON.stringify({ day: "2026-11-14" }));
  res.writeHead(401).end(JSON.stringify({ error: "нужен вход (логин и пароль) или ключ" }));
});

server.listen(0, "127.0.0.1", async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const settings = { token: "good", server: base };
  let saved = 0;
  const A = new Function("settings", "token", "tokenEnc", "serverBase", "maidLog", "saveSettings", "app", "guard", "SERVER_HOMES",
    code + "; return { api, stale: () => loginStale };")(settings, () => settings.token, "", () => new URL(settings.server).origin, (...a) => log.push(a.join(" ")), () => saved++,
    { getVersion: () => "0.1.89" }, require("../src/guard.js"), ["https://maid.example"]);
  const errOf = (p) => p.then(() => "", (e) => e.message);
  try {
    check(!A.stale(), "сначала признака нет");
    const e1 = await errOf(A.api("GET", "/api/today"));
    check(e1 === "вход устарел — войдите снова", `401: ошибка «${e1}»`);
    check(A.stale(), "401: признак loginStale не поставлен");
    await errOf(A.api("GET", "/api/today"));
    check(log.filter((l) => l.includes("сервер не принял ключ (401)")).length === 1, `401: в журнале не одна запись (${log})`);
    accept = true;
    const d = await A.api("GET", "/api/today");
    check(d.day === "2026-11-14", "ключ принят: нет данных");
    check(!A.stale(), "ключ принят: признак не снят");
    // Кто спрашивает (статистика админки): по умолчанию desktop, окно виджета — widget; версия — app.getVersion().
    check(hdrs.at(-1).client === "desktop" && hdrs.at(-1).version === "0.1.89", `заголовки X-Maid-*: ${JSON.stringify(hdrs.at(-1))}`);
    await A.api("GET", "/api/today", undefined, false, "widget");
    check(hdrs.at(-1).client === "widget", `окно виджета: X-Maid-Client ${hdrs.at(-1).client}`);

    // Переадресация (как Caddy: 308 и Location; запросы идут с redirect: "manual"). fetch подменён: настоящий https в тесте не поднять.
    const realFetch = globalThis.fetch;
    const seen = [];
    const moved = (to) => ({ status: 308, ok: false, redirected: false, headers: new Headers({ location: to }), text: async () => "" });
    const ok = (day) => ({ status: 200, ok: true, redirected: false, headers: new Headers(), text: async () => JSON.stringify({ day }) });
    try {
      // Тот же хост: http://10.0.0.1 → https://10.0.0.1 — переезд и повтор с ключом.
      settings.server = "http://10.0.0.1";
      globalThis.fetch = async (url, o) => {
        seen.push(`${url} ${o.headers.Authorization} ${o.redirect}`);
        return String(url).startsWith("http://10.0.0.1") ? moved("https://10.0.0.1/api/today") : ok("moved");
      };
      const m = await A.api("GET", "/api/today");
      check(m.day === "moved", "https-переадресация: запрос не повторён");
      check(settings.server === "https://10.0.0.1" && saved === 1, `https-переадресация: адрес ${settings.server}, сохранений ${saved}`);
      check(seen[0].endsWith(" manual"), `запрос не с redirect: manual (${seen[0]})`);
      check(seen[1] === "https://10.0.0.1/api/today Bearer good manual", `https-переадресация: повтор без ключа (${seen})`);
      check(log.some((l) => l.includes("сервер переехал: http://10.0.0.1 → https://10.0.0.1")), "https-переадресация: нет записи в журнале");
      // Свой адрес из списка (будущий свой домен, Б-02): с https тоже можно.
      settings.server = "https://old.example";
      seen.length = 0;
      globalThis.fetch = async (url, o) => { seen.push(`${url} ${o.headers.Authorization}`); return String(url).startsWith("https://old.example") ? moved("https://maid.example/api/today") : ok("home"); };
      check((await A.api("GET", "/api/today")).day === "home" && settings.server === "https://maid.example", `свой адрес из списка: ${settings.server}`);
      // Чужой https-адрес, http, переадресация по кругу: туда не идём, адрес прежний, «нет связи с сервером», строка в журнал.
      for (const [from, to, why] of [["http://10.0.0.1", "https://other.example/api/today", "чужой https"], ["https://maid.example", "https://evil.example/api/today", "с https на чужой"],
        ["http://10.0.0.1", "http://other.example/api/today", "на http"]]) {
        settings.server = from;
        seen.length = 0;
        globalThis.fetch = async (url, o) => { seen.push(`${url} ${o.headers.Authorization}`); return moved(to); };
        const e2 = await errOf(A.api("GET", "/api/today"));
        check(e2 === "нет связи с сервером" && settings.server === from && seen.length === 1, `${why}: «${e2}», ${settings.server}, запросов ${seen.length}`);
        check(log.some((l) => l.includes(`сервер перенаправил запрос на ${new URL(to).origin} — чужой адрес`)), `${why}: нет записи в журнале`);
      }
      // Переадресация по кругу — переезд только один.
      settings.server = "http://10.0.0.1";
      seen.length = 0;
      globalThis.fetch = async (url) => { seen.push(String(url)); return moved(seen.length === 1 ? "https://10.0.0.1/api/today" : "https://maid.example/api/today"); };
      check(await errOf(A.api("GET", "/api/today")) === "нет связи с сервером", "переадресация по кругу: не та ошибка");
      check(seen.length === 2 && settings.server === "https://10.0.0.1", `переадресация по кругу: запросов ${seen.length}, адрес ${settings.server}`);
      check(log.some((l) => l.includes("второй раз подряд")), "переадресация по кругу: нет записи в журнале");
    } finally { globalThis.fetch = realFetch; }
  } catch (e) {
    check(false, `тест оборвался: ${e?.stack ?? e}`);
  } finally {
    server.close();
    console.log(`${n - bad}/${n}`);
    process.exit(bad ? 1 : 0);
  }
});
