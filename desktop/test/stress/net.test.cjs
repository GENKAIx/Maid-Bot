// Стресс-проверки сети (main.js: api, вход): настоящий main.js на стенде (harness.cjs) против поддельного сервера, который
// ломается (fake-server.cjs). Запуск: node --test desktop/test/stress/
// Проверки с пометкой todo — найденные баги (номер — по отчёту docs/review/стресс-тест-ПК-2026-11-15.html): они описывают,
// как должно быть, и сейчас не проходят; общий итог прогона при этом зелёный. Починили — пометку todo убрать.
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, loggedIn } = require("./harness.cjs");
const fake = require("./fake-server.cjs");

const errOf = (p) => p.then(() => "", (e) => String(e.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
async function rig(t, opts = {}) {
  const srv = await fake.create().listen();
  const h = boot({ settings: loggedIn(srv.url, opts.extra), ...opts });
  await h.ready();
  t.after(async () => { h.stop(); await srv.close(); });
  return { srv, h, api: (m, p, b, o) => h.invoke("api", o === undefined ? [m, p, b] : [m, p, b, o]) };
}

test("сервер работает: данные приходят, ключ уходит в запросе", async (t) => {
  const { srv, h, api } = await rig(t);
  const d = await api("GET", "/api/today");
  assert.equal(d.tasks.length, 4);
  assert.equal(srv.log.at(-1).auth, "Bearer good-key");
  // Кто спрашивает (статистика админки): окно виджета — widget, другое окно — desktop; версия — app.getVersion() стенда.
  assert.equal(srv.log.at(-1).client, "widget");
  assert.equal(srv.log.at(-1).version, "0.0.0-stress");
  await h.invoke("api", ["GET", "/api/today"], null);
  assert.equal(srv.log.at(-1).client, "desktop");
});

test("сервер выключен: пять попыток за ~10 с, «нет связи с сервером», запись в журнале", async (t) => {
  const { srv, h, api } = await rig(t);
  await srv.close();
  const t0 = Date.now();
  assert.equal(await errOf(api("GET", "/api/today")), "нет связи с сервером");
  assert.ok(Date.now() - t0 >= 9500, "паузы 0,7 + 1,4 + 2,8 + 5 с — переживает перезапуск сервера при выкладке");
  assert.match(h.log(), /нет связи с сервером: ECONNREFUSED/);
});

test("сервер перезапустился посреди запроса (выкладка): повтор проходит сам", async (t) => {
  const { srv, api } = await rig(t);
  srv.fault = { mode: "reset", times: 2 }; // два обрыва, третий запрос — уже новый сервер
  const d = await api("GET", "/api/today");
  assert.equal(d.tasks.length, 4);
});

// Метка KEEP_MARK (U+2064) перед текстом 5xx: сервер упал посреди запроса — записалось ли, неизвестно; виджет не выбрасывает
// сообщение из очереди (ревью Н-15), повтор с тем же номером безопасен.
const KEEP = "\u2064";

test("500 с объяснением: текст сервера с меткой «не выбрасывать», без повторов; вход не «устаревает»", async (t) => {
  const { srv, h, api } = await rig(t);
  srv.fault = { mode: "500" };
  const n = srv.log.length;
  assert.equal(await errOf(api("POST", "/api/input", { text: "купить хлеб", id: "m-500" })), KEEP + "внутренняя ошибка");
  assert.equal(srv.log.length - n, 1, "500 не повторяется сам");
  assert.equal(h.peek("loginStale"), false);
});

test("Н-17: 502 и 503 от прокси при выкладке — повтор с паузами, сервер вернулся — запрос прошёл", async (t) => {
  const { srv, h, api } = await rig(t);
  srv.fault = { mode: "502", times: 2 };
  assert.equal((await api("GET", "/api/today")).tasks.length, 4);
  srv.fault = { mode: "503", times: 1, only: /^\/api\/events$/ };
  const n = srv.log.length;
  await api("POST", "/api/events", { title: "Стоматолог", date: "2026-11-20" });
  assert.equal(srv.log.length - n, 2, "503, потом повтор");
  assert.equal(srv.posts.filter((x) => x.p === "/api/events").length, 1);
  assert.equal(h.peek("loginStale"), false);
});

test("Н-17: прокси отвечает 502 все ~10 с — «нет связи с сервером» (виджет ставит действие в очередь «сделаю сама»)", async (t) => {
  const { srv, h, api } = await rig(t);
  srv.fault = { mode: "502" };
  const n = srv.log.length;
  assert.equal(await errOf(api("GET", "/api/today")), "нет связи с сервером");
  assert.equal(srv.log.slice(n).filter((r) => r.path === "/api/today").length, 5, "пять попыток"); // свои запросы программы (настройки виджета) — не в счёт
  assert.match(h.log(), /нет связи с сервером: прокси 502/);
});

test("Н-17: 502 с ошибкой самого сервера (JSON) — не повторяется: текст сервера с меткой «не выбрасывать»", async (t) => {
  const { srv, api } = await rig(t);
  srv.fault = { mode: "502json" };
  const n = srv.log.length;
  assert.equal(await errOf(api("POST", "/api/voice", { audio: "x", id: "v-1" })), KEEP + "не получилось распознать голос, попробуйте ещё раз");
  assert.equal(srv.log.length - n, 1);
});

test("Н-17: 504 — «сервер не ответил» (запрос мог дойти), сам не повторяется", async (t) => {
  const { srv, api } = await rig(t);
  srv.fault = { mode: "504" };
  const n = srv.log.length;
  assert.equal(await errOf(api("POST", "/api/tasks", { title: "Позвонить" })), "сервер не ответил");
  assert.equal(srv.log.length - n, 1);
});

test("401: «вход устарел», а когда сервер снова принял ключ — признак снят", async (t) => {
  const { srv, h, api } = await rig(t);
  srv.fault = { mode: "401" };
  assert.equal(await errOf(api("GET", "/api/today")), "вход устарел — войдите снова");
  assert.equal(h.peek("loginStale"), true);
  srv.fault = null;
  await api("GET", "/api/today");
  assert.equal(h.peek("loginStale"), false);
  assert.ok(h.disk().tokenEnc, "ключ на диске остался");
});

test("сервер молчит: запрос обрывается по сроку (90 с, на стенде в 60 раз быстрее) — «сервер не ответил»", async (t) => {
  const { srv, api } = await rig(t, { timeScale: 60 });
  srv.fault = { mode: "hang", ms: 10_000 };
  const t0 = Date.now();
  assert.equal(await errOf(api("GET", "/api/today")), "сервер не ответил");
  assert.ok(Date.now() - t0 < 3000);
});

// Б-1 (ревью Н-08): повторы несут тот же номер запроса (Idempotency-Key) — сервер узнаёт повтор и отдаёт прежний ответ.
test("Б-1: соединение оборвалось ПОСЛЕ того, как сервер выполнил POST, — второй записи нет, повтор получает прежний ответ", async (t) => {
  const { srv, api } = await rig(t);
  srv.fault = { mode: "reset-after", only: /^\/api\/events$/, times: 1 };
  const r = await api("POST", "/api/events", { title: "Стоматолог", date: "2026-11-20" });
  assert.equal(r.text, "Готово", "повтор получил ответ первого раза");
  assert.equal(srv.posts.filter((x) => x.p === "/api/events").length, 1, "план создан на сервере столько раз");
  const tries = srv.log.filter((x) => x.method === "POST" && x.path === "/api/events");
  assert.equal(tries.length, 2);
  assert.ok(tries[0].key && tries[0].key === tries[1].key, "один номер на все повторы");
  assert.equal(tries[1].replay, true);
});

test("Б-1: ответ так и не дошёл — запрос выполнен один раз", async (t) => {
  const { srv, api } = await rig(t);
  srv.fault = { mode: "reset-after", only: /^\/api\/events$/ };
  assert.equal(await errOf(api("POST", "/api/events", { title: "Стоматолог", date: "2026-11-20" })), "нет связи с сервером");
  assert.equal(srv.posts.filter((x) => x.p === "/api/events").length, 1, "план создан на сервере столько раз");
});

test("Б-1: то же для «Отменить» и оценки дня", async (t) => {
  const { srv, api } = await rig(t);
  srv.fault = { mode: "reset-after" };
  await errOf(api("POST", "/api/undo", { messageId: 7 }));
  await errOf(api("POST", "/api/rate", { day: "2026-11-15", value: 8 }));
  assert.deepEqual([srv.undos.length, srv.rates.length], [1, 1]);
});

test("сообщение горничной при таком обрыве не двоится: у него свой id (сервер узнаёт повтор)", async (t) => {
  const { srv, api } = await rig(t);
  srv.fault = { mode: "reset-after", only: /input/ };
  await errOf(api("POST", "/api/input", { text: "купить хлеб", id: "m-1" }));
  assert.equal(srv.inputs.length, 1);
});

test("Б-2: вместо JSON пришла страница (вход в Wi-Fi, заглушка прокси) с кодом 200 — это «нет связи с сервером», а не пустые данные", async (t) => {
  const { srv, api } = await rig(t);
  srv.fault = { mode: "html200" };
  assert.equal(await errOf(api("POST", "/api/input", { text: "купить хлеб", id: "m-wifi" })), "нет связи с сервером");
  srv.fault = { mode: "empty200" };
  assert.equal(await errOf(api("GET", "/api/today")), "нет связи с сервером");
});

test("Б-2: ответ оборвался на середине — это ошибка, а не пустые данные; разовый обрыв — повтор проходит", async (t) => {
  const { srv, api } = await rig(t);
  srv.fault = { mode: "truncate" };
  assert.equal(await errOf(api("GET", "/api/today")), "нет связи с сервером");
  srv.fault = { mode: "truncate", times: 1 };
  assert.equal((await api("GET", "/api/today")).tasks.length, 4);
});

test("Н-08: номер запроса — у каждого меняющего запроса свой, у GET нет; окно может дать свой — повтор действия не задваивает", async (t) => {
  const { srv, api } = await rig(t);
  await api("GET", "/api/today");
  assert.equal(srv.log.at(-1).key, "", "у GET номера нет");
  await api("POST", "/api/rate", { day: "2026-11-15", value: 8 });
  await api("POST", "/api/rate", { day: "2026-11-15", value: 8 });
  const [a, b] = srv.log.slice(-2).map((x) => x.key);
  assert.ok(a && b && a !== b, "без своего номера — каждый вызов новый");
  // Очередь виджета «сделаю сама, когда связь вернётся»: тот же номер на повтор того же действия.
  const key = "c0ffee00-1111-4222-8333-444455556666";
  await api("POST", "/api/tasks", { title: "Купить хлеб" }, { key });
  const again = await api("POST", "/api/tasks", { title: "Купить хлеб" }, { key });
  assert.equal(srv.log.at(-1).key, key);
  assert.equal(srv.log.at(-1).replay, true);
  assert.equal(again.text, "Готово");
  assert.equal(srv.posts.filter((x) => x.p === "/api/tasks").length, 1);
  for (const bad of ["коротко", 5, "a b c d e f g h", { key: 1 }]) {
    assert.equal(await errOf(api("POST", "/api/tasks", { title: "x" }, typeof bad === "object" ? bad : { key: bad })), "неверный запрос", String(bad));
  }
  assert.equal(await errOf(api("POST", "/api/tasks", { title: "x" }, "строка")), "неверный запрос");
  assert.equal(srv.posts.filter((x) => x.p === "/api/tasks").length, 1, "с испорченным номером на сервер ничего не ушло");
});

test("Б-3: сервер перенаправил на ЧУЖОЙ https-адрес — адрес в настройках не меняется и ключ туда не уходит", async (t) => {
  const { h, api } = await rig(t);
  const real = globalThis.fetch;
  const seen = [];
  t.after(() => (globalThis.fetch = real));
  const mine = h.peek("settings.server");
  // Подмена DNS или страница провайдера: запрос ушёл на «свой» адрес, ответ пришёл с другого.
  globalThis.fetch = async (url, o) => {
    seen.push(`${new URL(url).origin} ${o?.headers?.Authorization ?? ""}`);
    return { redirected: String(url).startsWith(mine), url: "https://portal.example/blocked", status: 401, ok: false, text: async () => "{}" };
  };
  await errOf(api("GET", "/api/today"));
  assert.equal(h.peek("settings.server"), mine, "адрес сервера в настройках");
  assert.ok(!seen.some((s) => s.startsWith("https://portal.example") && s.includes("good-key")), `ключ ушёл на чужой адрес: ${seen}`);
});

test("Б-04: сервер отвечает 308 на чужой https-адрес — туда не идём ни с ключом, ни с телом; адрес прежний, строка в журнале", async (t) => {
  const { srv, h, api } = await rig(t);
  const mine = h.peek("settings.server");
  const real = globalThis.fetch;
  const seen = [];
  t.after(() => (globalThis.fetch = real));
  globalThis.fetch = (url, o) => { seen.push(new URL(url).origin); return real(url, o); };
  srv.fault = { mode: "redirect", to: "https://evil.example" };
  assert.equal(await errOf(api("POST", "/api/input", { text: "секрет", id: "m-r1" })), "нет связи с сервером");
  assert.equal(h.peek("settings.server"), mine);
  assert.equal(h.disk().server, mine, "на диске тоже прежний");
  assert.ok(seen.every((o) => o === mine), `запрос ушёл на ${seen}`);
  assert.match(h.log(), /сервер перенаправил запрос на https:\/\/evil\.example — чужой адрес: не перехожу/);
  // Вход тоже: пароль на чужой адрес не уходит, человеку — понятный отказ.
  seen.length = 0;
  const e = await errOf(h.invoke("settings:login", [{ login: "user", password: "pass" }]));
  assert.match(e, /Сервер отправил вход на другой адрес: https:\/\/evil\.example\. Программа входит только на свой сервер/);
  assert.ok(seen.every((o) => o === mine), `вход ушёл на ${seen}`);
  assert.equal(h.peek("settings.server"), mine);
});

test("Б-04: http://IP → https://<IP через дефисы>.sslip.io (свой адрес) — переезд, повтор уже с ключом и тем же номером", async (t) => {
  const { srv, h, api } = await rig(t);
  const base = h.peek("settings.server"); // http://127.0.0.1:порт
  const to = "https://127-0-0-1.sslip.io";
  const real = globalThis.fetch;
  const seen = [];
  t.after(() => (globalThis.fetch = real));
  globalThis.fetch = async (url, o) => {
    const u = new URL(url);
    seen.push({ at: u.origin, auth: o?.headers?.Authorization ?? "", key: o?.headers?.["Idempotency-Key"] ?? "", redirect: o?.redirect });
    if (u.origin === base) return { status: 308, ok: false, redirected: false, url: String(url), headers: new Headers({ location: to + u.pathname }), text: async () => "" };
    return { status: 200, ok: true, redirected: false, url: String(url), headers: new Headers(), text: async () => JSON.stringify({ ok: true }) };
  };
  assert.deepEqual(await api("POST", "/api/tasks", { title: "x" }), { ok: true });
  assert.equal(h.peek("settings.server"), to);
  assert.equal(h.disk().server, to);
  assert.equal(seen.length, 2);
  assert.ok(seen.every((r) => r.redirect === "manual"), "fetch должен идти с redirect: manual");
  assert.equal(seen[1].at, to);
  assert.equal(seen[1].auth, "Bearer good-key");
  assert.equal(seen[1].key, seen[0].key, "повтор — с тем же номером запроса");
  assert.match(h.log(), new RegExp(`сервер переехал: ${base.replace(/[.]/g, "\.")} → ${to.replace(/[.]/g, "\.")}`));
  void srv;
});

test("запрос не может уйти мимо /api и на чужой адрес", async (t) => {
  const { srv, api } = await rig(t);
  const n = srv.log.length;
  for (const p of ["/secret", "/api/../secret", "//evil.example/api/x", "/api/a b", "https://evil.example/api/x", 5, null])
    assert.equal(await errOf(api("GET", p)), "неверный запрос", String(p));
  assert.equal(await errOf(api("TRACE", "/api/today")), "неверный запрос");
  assert.equal(srv.log.length, n, "на сервер ничего не ушло");
});

test("С-7: «/api/%2e%2e/…» — закодированные точки тоже не должны выводить запрос из /api", { todo: "С-7: проверка пути смотрит строку, а URL раскрывает %2e%2e" }, async (t) => {
  const { srv, api } = await rig(t);
  await errOf(api("GET", "/api/%2e%2e/healthz"));
  assert.ok(srv.log.at(-1).path.startsWith("/api/"), `запрос ушёл на ${srv.log.at(-1).path}`);
});

// --- вход ---
const login = (h, form, win, url) => h.invoke("settings:login", [form], win, url);

test("вход из виджета: ключ в настройках (зашифрован), признак «устарел» снят", async (t) => {
  const { srv, h, api } = await rig(t);
  srv.token = "revoked";
  await errOf(api("GET", "/api/today"));
  assert.equal(h.peek("loginStale"), true);
  const s = await login(h, { login: "user", password: "pass" });
  assert.equal(s.loginStale, false);
  assert.equal(s.token, undefined, "ключ окну не отдаётся");
  assert.equal(h.disk().token, undefined, "открытого ключа на диске нет");
  assert.equal((await api("GET", "/api/today")).tasks.length, 4);
});

test("вход: неверный пароль, пустые поля, сервер выключен — понятные слова", async (t) => {
  const { srv, h } = await rig(t);
  assert.equal(await errOf(login(h, { login: "user", password: "нет" })), "Неверный логин или пароль.");
  assert.equal(await errOf(login(h, { login: " ", password: "x" })), "Впишите логин и пароль.");
  await srv.close();
  assert.equal(await errOf(login(h, { login: "user", password: "pass" })), "Нет связи с сервером. Проверьте адрес сервера и интернет.");
});

test("С-2: вход при разовом обрыве связи повторяется, как обычный запрос", { todo: "С-2: loginOnServer делает одну попытку, api() — три" }, async (t) => {
  const { srv, h } = await rig(t);
  srv.fault = { mode: "reset", times: 1 };
  assert.equal(await errOf(login(h, { login: "user", password: "pass" })), "");
});

test("вход принимают только окно настроек и виджет", async (t) => {
  const { h } = await rig(t);
  const site = new h.electron.BrowserWindow();
  site.loadURL("https://evil.example/");
  assert.equal(await errOf(login(h, { login: "user", password: "pass" }, site)), "неверный запрос");
});

test("Б-6: два нажатия «Войти» подряд — на сервере один вход, а не два", { todo: "Б-6: settings:login не помнит, что вход уже идёт; кнопка в настройках не гаснет" }, async (t) => {
  const { srv, h } = await rig(t);
  srv.latency = () => 150;
  await Promise.all([login(h, { login: "user", password: "pass" }), login(h, { login: "user", password: "pass" })]);
  assert.equal(srv.sessions.length, 1);
});

test("С-3: вход под другим логином — прежний вход на сервере закрывается", { todo: "С-3: старый ключ остаётся действующим на сервере (нет POST /api/logout)" }, async (t) => {
  const { srv, h } = await rig(t);
  srv.logins.second = "pass2";
  await login(h, { login: "user", password: "pass" });
  await login(h, { login: "second", password: "pass2" });
  assert.ok(srv.log.some((r) => r.path === "/api/logout"), "программа не попросила сервер закрыть старый вход");
});

test("Б-7: сайт в главном окне ушёл на чужой адрес — после входа из виджета новый ключ туда не пишется", async (t) => {
  const { srv, h } = await rig(t);
  h.send("open-main", []);
  const win = h.mainWin();
  win.webContents.url = "https://evil.example/landing"; // как если бы окно всё же ушло (переход в обход will-navigate)
  await login(h, { login: "user", password: "pass" });
  assert.ok(!win.js.some((c) => c.includes("maid.token")), "ключ записан в localStorage чужой страницы");
  // Вместо записи — свой сайт заново: он возьмёт ключ сам (site-login:get).
  assert.equal(win.webContents.url, srv.url + "/");
  assert.match(h.log(), /в окне не страница своего сервера — ключ не пишу/);
  // Своя страница — ключ пишется, как раньше.
  await login(h, { login: "user", password: "pass" });
  assert.ok(win.js.some((c) => c.includes("maid.token")), "своему сайту ключ не записан");
});

test("сайт вышел (или получил 401 и стёр вход) — программа тоже выходит, ключ с диска стирается", async (t) => {
  const { h } = await rig(t);
  h.send("open-main", []);
  const win = h.mainWin();
  assert.equal(h.send("site-login:get", [], win), "good-key");
  h.send("site-login:keep", [""], win);
  assert.equal(h.disk().tokenEnc, undefined);
  assert.equal(h.peek("loginStale"), true);
  // С-1 (слабое место): одного 401, который увидел сайт (например, от прокси во время выкладки), хватает, чтобы вход пропал насовсем.
});

test("ключ сайта принимается только со страницы сервера из настроек", async (t) => {
  const { h } = await rig(t);
  h.send("open-main", []);
  const win = h.mainWin();
  assert.equal(h.send("site-login:get", [], win, "https://evil.example/"), "");
  h.send("site-login:keep", ["stolen"], win, "https://evil.example/");
  assert.equal(h.peek("settings.token"), "good-key");
  h.send("site-login:keep", ["пароль-по-русски"], win);
  assert.equal(h.peek("settings.token"), "good-key", "испорченный ключ не принят");
});
