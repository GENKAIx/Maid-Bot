// Проверка входа программы логином и паролем (main.js: loginOnServer) на настоящем маленьком http-сервере — без Electron:
// верный пароль — ключ; неверный — «Неверный логин или пароль»; нет сервера — «Нет связи с сервером» и код в журнале;
// settings:login — из окна настроек и из виджета (адрес — из настроек), из других окон — нет;
// сервер перенаправил (308) на свой https-адрес (http://IP → https://IP через дефисы.sslip.io, тот же хост, список SERVER_HOMES) —
// вход идёт туда и сохраняется он; на чужой адрес и на http — вход отменён, пароль туда не уходит (Б-04).
const fs = require("fs");
const http = require("http");
const src = fs.readFileSync(process.argv[2] ?? require("path").join(__dirname, "../src/main.js"), "utf8");
const cut = (from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));
const code = cut("/** Сервер перенаправил запрос на другой адрес https", "async function api(") +
  cut("/** Вход логином и паролем на сервере", 'ipcMain.handle("settings:set"');

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const log = [];
// Вход из окна (settings:login): окно настроек и виджет — можно, другие окна — нет; виджету адрес — из настроек.
const handlers = {};
const settingsPage = { id: "settings" }, widgetWc = { id: "widget" }, stranger = { id: "site" };
const st = { settings: { server: "", token: "" }, saved: 0 };
const dropped = []; // какие ключи программа закрыла на сервере (dropKey)
const { loginOnServer } = new Function(
  "maidLog", "ipcMain", "isSettingsPage", "widget", "settings", "serverBase", "canEncrypt", "safeStorage", "saveSettings", "refreshTray", "broadcast", "shown", "mainWin", "app",
  // Тестовый аккаунт (переход и возврат — test-switch.test.cjs на стенде): здесь — обычный аккаунт, тест не меняется.
  "inTurn", "testTurn", "dropKey", "siteUse", "usage", "crashes",
  // Запись на диск не удалась (Н-19) — test/stress/settings.test.cjs; здесь записи удаются (saveSettings → true).
  "LOGIN_SAVE_FAIL", "Notification", "guard", "SERVER_HOMES",
  // Настройки виджета из учётной записи после входа (deskprefs.js) — test/stress/deskprefs.test.cjs; здесь заглушка.
  "deskPrefsSoon",
  code + "; return { loginOnServer };",
)(
  (...a) => log.push(a.join(" ")), { handle: (name, fn) => (handlers[name] = fn) }, (wc) => wc === settingsPage, { webContents: widgetWc }, st.settings,
  (s) => { try { const u = new URL(String(s)); return /^https?:$/.test(u.protocol) ? u.origin : null; } catch { return null; } },
  () => false, null, () => (st.saved++, true), () => {}, () => {}, () => ({ ok: true }), null, { getVersion: () => "0.1.89" },
  (fn) => Promise.resolve().then(fn), async () => false, async (b, k) => { dropped.push([b, k]); }, () => {}, null, null,
  "не записалось", class { show() {} }, require("../src/guard.js"), ["https://maid.example"],
  () => {},
);

const bodies = [];
const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const b = JSON.parse(raw || "{}");
    bodies.push({ path: req.url, ...b, client: req.headers["x-maid-client"], version: req.headers["x-maid-version"] });
    res.setHeader("Content-Type", "application/json");
    if (b.login === "boom") return res.writeHead(500).end(JSON.stringify({ error: "ошибка сервера" }));
    if (b.login === "many") return res.writeHead(429).end(JSON.stringify({ error: "слишком много неудачных попыток, попробуйте через 5 мин" }));
    if (b.login === "vasya" && b.password === "secret") return res.end(JSON.stringify({ token: "tok-" + b.label }));
    res.writeHead(401).end(JSON.stringify({ error: "неверный логин или пароль" }));
  });
});

const errOf = (p) => p.then(() => "", (e) => e.message);

server.listen(0, "127.0.0.1", async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const t = await loginOnServer(base, "vasya", "secret", "Программа на ПК");
    check(t.token === "tok-Программа на ПК" && t.origin === base, `верный пароль: ключ ${JSON.stringify(t)}`);
    check(bodies[0].path === "/api/login" && bodies[0].label === "Программа на ПК", "запрос не на /api/login или без подписи");
    check(bodies[0].client === "desktop" && bodies[0].version === "0.1.89", `вход без X-Maid-*: ${bodies[0].client} ${bodies[0].version}`);
    check(/Неверный логин или пароль/.test(await errOf(loginOnServer(base, "vasya", "wrong", "x"))), "неверный пароль: не та ошибка");
    check(/Сервер: слишком много/.test(await errOf(loginOnServer(base, "many", "x", "x"))), "429: нет текста сервера");
    check(/Сервер: ошибка сервера/.test(await errOf(loginOnServer(base, "boom", "x", "x"))), "500: нет текста сервера");
    check(log.some((l) => l.includes("вход: сервер ответил 500")), "500: нет записи в журнале");
    // Нет сервера по адресу — «Нет связи», в журнал — код (ECONNREFUSED); пароля в журнале нет.
    log.length = 0;
    const free = http.createServer();
    await new Promise((r) => free.listen(0, "127.0.0.1", r));
    const closed = `http://127.0.0.1:${free.address().port}`;
    await new Promise((r) => free.close(r));
    const e = await errOf(loginOnServer(closed, "vasya", "secret", "x"));
    check(/Нет связи с сервером. Проверьте адрес сервера и интернет/.test(e), `нет сервера: ${e}`);
    check(log.some((l) => l.includes("ECONNREFUSED")), `нет сервера: в журнале нет кода (${log})`);
    check(!log.some((l) => l.includes("secret")), "пароль попал в журнал");

    // settings:login: из чужого окна — отказ; из окна настроек — адрес из формы; из виджета — адрес из формы (поле с 23.11.2026),
    // пустое поле — адрес из настроек.
    const login = handlers["settings:login"];
    check(/неверный запрос/.test(await errOf(login({ sender: stranger }, { server: base, login: "vasya", password: "secret" }))), "чужое окно: вход не запрещён");
    check(st.settings.token === "", "чужое окно: ключ записан");
    await login({ sender: settingsPage }, { server: base, login: "vasya", password: "secret" });
    check(st.settings.server === base && st.settings.token === "tok-Программа на ПК", "окно настроек: ключ или адрес не записаны");
    st.settings.token = "";
    bodies.length = 0;
    await login({ sender: widgetWc }, { server: "", login: "vasya", password: "secret" });
    check(st.settings.token === "tok-Программа на ПК" && st.settings.server === base, "виджет, поле адреса пустое: вход не прошёл или адрес не из настроек");
    check(bodies.length === 1, `виджет: запросов на сервер ${bodies.length}, нужен 1 (один вход на программу)`);
    // Новая установка с адресом для разработки: в настройках localhost, в поле виджета — настоящий адрес.
    st.settings.server = closed;
    st.settings.token = "";
    await login({ sender: widgetWc }, { server: base, login: "vasya", password: "secret" });
    check(st.settings.token === "tok-Программа на ПК" && st.settings.server === base, `виджет: адрес из поля не взят (${st.settings.server})`);
    const wrong = await errOf(login({ sender: widgetWc }, { server: closed, login: "vasya", password: "secret" }));
    check(/Нет связи с сервером/.test(wrong) && st.settings.server === base, "виджет: неверный адрес из поля — «нет связи», настройки не тронуты");
    check(/Неверный логин или пароль/.test(await errOf(login({ sender: widgetWc }, { login: "vasya", password: "nope" }))), "виджет: неверный пароль — не та ошибка");

    // Вошли заново, не выходя: прежний ключ программы закрывается на сервере (иначе в «Вход и устройства» копятся входы).
    st.settings.token = "old-key";
    st.settings.server = base;
    dropped.length = 0;
    await login({ sender: settingsPage }, { server: base, login: "vasya", password: "secret" });
    check(dropped.length === 1 && dropped[0][0] === base && dropped[0][1] === "old-key", `вход поверх живого: прежний не закрыт (${JSON.stringify(dropped)})`);
    dropped.length = 0;
    await login({ sender: settingsPage }, { server: base, login: "vasya", password: "secret" });
    check(dropped.length === 0, "тот же ключ: закрывать нечего");

    // Переадресация (как Caddy: http://IP → 308 → https://…; вход идёт с redirect: "manual"). fetch подменён: настоящий https не поднять.
    const realFetch = globalThis.fetch;
    const posted = [];
    const moved = (to) => ({ status: 308, ok: false, headers: new Headers({ location: to }), json: async () => ({}) });
    const answer = () => ({ status: 200, ok: true, headers: new Headers(), json: async () => ({ token: "tok-moved" }) });
    const route = (map) => async (url, o) => { posted.push(`${new URL(url).origin} ${o.redirect} ${JSON.parse(o.body).password}`); return map(new URL(url).origin); };
    try {
      for (const [to, why] of [["https://10-0-0-1.sslip.io", "sslip.io того же IP"], ["https://10.0.0.1", "тот же хост"], ["https://maid.example", "адрес из списка"]]) {
        globalThis.fetch = route((o) => (o === "http://10.0.0.1" ? moved(to + "/api/login") : answer()));
        posted.length = 0;
        log.length = 0;
        await login({ sender: settingsPage }, { server: "http://10.0.0.1", login: "vasya", password: "secret" });
        check(st.settings.server === to && st.settings.token === "tok-moved", `${why}: сохранён ${st.settings.server}`);
        check(posted.length === 2 && posted[1] === `${to} manual secret` && posted[0].includes(" manual "), `${why}: вход не повторён на новом адресе (${posted})`);
        check(log.some((l) => l.includes(`сервер на другом адресе: http://10.0.0.1 → ${to}`)), `${why}: нет записи в журнале`);
      }
      // Чужой адрес и http: вход отменён, пароль туда не ушёл, адрес и ключ прежние.
      for (const [from, to, why] of [["http://10.0.0.1", "https://other.example", "чужой https"], ["http://10.0.0.1", "http://other.example", "на http"],
        ["https://10.0.0.1", "https://evil.example", "с https на чужой"]]) {
        st.settings.server = "https://maid.example";
        st.settings.token = "tok-before";
        globalThis.fetch = route(() => moved(to + "/api/login"));
        posted.length = 0;
        const e = await errOf(login({ sender: settingsPage }, { server: from, login: "vasya", password: "secret" }));
        check(e.includes(`Сервер отправил вход на другой адрес: ${to}. Программа входит только на свой сервер, поэтому вход отменён.`), `${why}: ошибка «${e}»`);
        check(posted.length === 1 && posted[0].startsWith(from), `${why}: пароль ушёл не туда (${posted})`);
        check(st.settings.server === "https://maid.example" && st.settings.token === "tok-before", `${why}: адрес или ключ сменились (${st.settings.server})`);
        check(log.some((l) => l.includes(`вход: сервер перенаправил на ${to} — чужой адрес: вход отменён`)), `${why}: нет записи в журнале`);
      }
    } finally { globalThis.fetch = realFetch; }
  } catch (e) {
    check(false, `тест оборвался: ${e?.stack ?? e}`);
  } finally {
    server.close();
    console.log(`${n - bad}/${n}`);
    process.exit(bad ? 1 : 0);
  }
});
