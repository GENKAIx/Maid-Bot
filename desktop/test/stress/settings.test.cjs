// Стресс-проверки настроек на диске (main.js: loadSettings, saveSettings, settings:set): пустой, битый, чужой и защищённый
// от записи settings.json; ключ, который не расшифровался. Настоящий main.js на стенде (harness.cjs), файлы — во временной папке.
// Пометка todo — найденный баг (номер по отчёту docs/review/стресс-тест-ПК-2026-11-15.html): сейчас не проходит, итог прогона зелёный.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { boot, loggedIn, rmTemp } = require("./harness.cjs");

const SERVER = "https://maid.example";
const errOf = (p) => p.then(() => "", (e) => String(e.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
async function start(t, opts) {
  const h = boot(opts);
  await h.ready();
  t.after(() => { try { fs.chmodSync(h.settingsFile, 0o666); } catch {} h.stop(); });
  return h;
}
/** Любое сохранение настроек, как после перетаскивания виджета. */
const anySave = (h) => h.invoke("settings:set", [{ widget: { opacity: 0.8 } }]);

test("файла нет (первый запуск): настройки по умолчанию, открыто окно входа, виджет на месте", async (t) => {
  const h = await start(t, {});
  assert.equal(h.peek("settings.server"), "http://localhost:3000");
  assert.ok(h.widget());
  assert.equal(h.mainWin()?.kind, "index");
});

test("неизвестные поля в файле (новее или старее версия) не теряются при сохранении", async (t) => {
  const h = await start(t, { settings: loggedIn(SERVER, { future: { a: 1 }, widget: { show: true, newThing: "x" } }) });
  await anySave(h);
  assert.deepEqual(h.disk().future, { a: 1 });
  assert.equal(h.disk().widget.newThing, "x");
});

for (const [name, text] of [["пустой (0 байт)", ""], ["оборван на середине", '{"server":"https://maid.example","tokenEnc":"RU5DOmdvb2Q'], ["null", "null"]]) {
  test(`Б-4: settings.json ${name} — прежний файл не должен молча затираться настройками по умолчанию`, async (t) => {
    const h = await start(t, { settings: text });
    assert.ok(h.widget(), "виджет при этом запускается");
    await anySave(h);
    const kept = fs.readdirSync(h.dir).filter((f) => /^settings\.json\.(bad|bak)/.test(f));
    assert.ok(kept.length, `копии испорченного файла нет (в папке: ${fs.readdirSync(h.dir)})`);
  });
}

test("Б-4: файл цел, но не прочитался (занят антивирусом или копированием) — вход не должен пропасть насовсем", async (t) => {
  const real = fs.readFileSync;
  fs.readFileSync = (f, ...a) => {
    if (String(f).endsWith("settings.json")) throw Object.assign(new Error("EBUSY: resource busy or locked, open settings.json"), { code: "EBUSY" });
    return real(f, ...a);
  };
  let h;
  try { h = await start(t, { settings: loggedIn(SERVER) }); } finally { fs.readFileSync = real; }
  assert.ok(h.disk().tokenEnc, "до сохранения файл цел");
  await anySave(h);
  assert.ok(h.disk().tokenEnc, "после первого же сохранения ключа в файле нет");
  assert.equal(h.disk().server, SERVER, "адрес сервера заменён на localhost");
});

test("Б-4: settings.json с меткой BOM (сохранён Блокнотом или PowerShell) читается", async (t) => {
  const h = await start(t, { settings: "\uFEFF" + JSON.stringify(loggedIn(SERVER)) });
  assert.equal(h.peek("settings.server"), SERVER);
});

test("Б-5: значения не того типа в файле (правили руками) не роняют запуск — виджет появляется", async (t) => {
  const h = await start(t, { settings: loggedIn(SERVER, { keys: { quick: 5, grab: null } }) });
  assert.ok(h.widget(), `виджет не создан: ${h.bootError()?.message}`);
});

test("горячая клавиша выключена (поле очищено, пустая строка) — после перезапуска не включается сама", async (t) => {
  const h = await start(t, { settings: loggedIn(SERVER, { keys: { quick: "", grab: 5 } }) });
  assert.equal(h.peek("settings.keys.quick"), "", "пустое сочетание осталось пустым");
  assert.deepEqual(h.peek("settings.keys"), { quick: "" });
  assert.equal(h.electron.globalShortcut.isRegistered("Alt+Shift+Space"), false);
});

test("старая клавиша перемещения из файла и локального окна не назначается и не сохраняется", async (t) => {
  const h = await start(t, { settings: loggedIn(SERVER, { keys: { quick: "Control+Alt+W", grab: "Control+Alt+M" } }) });
  assert.equal(h.electron.globalShortcut.isRegistered("Control+Alt+M"), false);
  assert.deepEqual(h.peek("settings.keys"), { quick: "Control+Alt+W" });
  await h.invoke("settings:set", [{ keys: { grab: "Control+Alt+G" } }], h.mainWin());
  assert.equal(h.electron.globalShortcut.isRegistered("Control+Alt+G"), false);
  assert.equal(h.electron.globalShortcut.isRegistered("Control+Alt+W"), true);
  assert.deepEqual(h.disk().keys, { quick: "Control+Alt+W" });
});

test("Б-5: место и высота виджета не числом — виджет всё равно создаётся на экране", async (t) => {
  const h = await start(t, { settings: loggedIn(SERVER, { widget: { show: true, x: "слева", y: {}, extra: "много" } }) });
  const b = h.widget()?.bounds;
  assert.ok(b && Object.values(b).every(Number.isFinite), `размеры окна: ${JSON.stringify(b)}`);
});

test("огромная высота панели в файле не даёт окно выше экрана", async (t) => {
  const h = await start(t, { settings: loggedIn(SERVER, { widget: { show: true, extra: 100000 } }) });
  assert.ok(h.widget().bounds.height <= 1080 + 760, `высота окна ${h.widget().bounds.height}`);
});

test("Б-8: файл только для чтения — понятная ошибка, а не «EPERM…»", async (t) => {
  const h = await start(t, { settings: loggedIn(SERVER) });
  fs.chmodSync(h.settingsFile, 0o444);
  const e = await errOf(anySave(h));
  assert.ok(!/EPERM|EACCES|operation not permitted/.test(e), e);
});

test("Б-8: файл только для чтения — вход из виджета всё равно завершается (ключ в памяти, окна оповещены)", async (t) => {
  const srv = await require("./fake-server.cjs").create().listen();
  const h = await start(t, { settings: loggedIn(srv.url) });
  t.after(() => srv.close());
  fs.chmodSync(h.settingsFile, 0o444);
  const e = await errOf(h.invoke("settings:login", [{ login: "user", password: "pass" }]));
  assert.equal(e, "");
});

test("защита Windows недоступна при запуске: ключ не теряется, запросы ждут, потом идут", async (t) => {
  const srv = await require("./fake-server.cjs").create().listen();
  const h = await start(t, { settings: loggedIn(srv.url), encrypt: false });
  t.after(() => srv.close());
  assert.equal(await errOf(h.invoke("api", ["GET", "/api/today"])), "Ключ ещё не расшифровался (защита Windows) — пробую снова.");
  assert.equal((await h.invoke("settings:get")).hasToken, true);
  await anySave(h);
  assert.ok(h.disk().tokenEnc, "сохранение не стёрло нерасшифрованный ключ");
  h.safe.available = true;
  assert.equal((await h.invoke("api", ["GET", "/api/today"])).tasks.length, 4);
  assert.match(h.log(), /ключ расшифровался с повторной попытки/);
});

test("ключ не из латиницы (старые версии): вход сброшен, виджет просит войти", async (t) => {
  const h = await start(t, { settings: { server: SERVER, tokenEnc: Buffer.from("ENC:пароль").toString("base64"), tracker: { enabled: false, iconsVer: 2 } } });
  assert.equal(await errOf(h.invoke("api", ["GET", "/api/today"])), "вход устарел — войдите снова");
  assert.equal(h.peek("loginStale"), true);
});

test("С-9: испорченный ключ стирается и с диска (а не находится заново при каждом запуске)", async (t) => {
  const h = await start(t, { settings: { server: SERVER, tokenEnc: Buffer.from("ENC:пароль").toString("base64"), tracker: { enabled: false, iconsVer: 2 } } });
  assert.equal(h.disk().tokenEnc, undefined);
});

test("старый открытый ключ в файле шифруется при первом запуске", async (t) => {
  const h = await start(t, { settings: { server: SERVER, token: "good-key", tracker: { enabled: false, iconsVer: 2 } } });
  assert.equal(h.disk().token, undefined);
  assert.ok(h.disk().tokenEnc);
});

test("«Погода в шапке» теперь по умолчанию выключена: прежний выбор сбрасывается один раз, новый — остаётся", async (t) => {
  const h = await start(t, { settings: loggedIn(SERVER, { widget: { show: true, weatherChip: "day", weatherMorning: false } }), keep: true });
  assert.equal(h.disk().widget.weatherChip, undefined, "прежний выбор убран");
  assert.equal(h.disk().widget.weatherChipVer, 2);
  assert.equal(h.disk().widget.weatherMorning, false, "остальные настройки погоды не тронуты");
  await h.invoke("settings:set", [{ widget: { weatherChip: "day" } }]);
  t.after(() => rmTemp(h.app.paths.appData));
  const again = await start(t, { userData: h.app.paths.appData });
  assert.equal(again.disk().widget.weatherChip, "day", "выбранное после сброса переживает перезапуск");
});

test("сайту программа сообщает «Погода в шапке» всегда: не выбирали — «Нет», выбрали — выбранное", async (t) => {
  const h = await start(t, { settings: loggedIn(SERVER, { widget: { show: true, weatherChip: "noon" } }) });
  h.send("open-main", []);
  const site = [h.mainWin(), `${SERVER}/settings/widget`];
  assert.equal((await h.invoke("app:widget-get", [], ...site)).weatherChip, "off", "прежний выбор сброшен — сайт видит «Нет», а не пустоту");
  assert.equal((await h.invoke("app:widget-set", [{ mute: true }], ...site)).weatherChip, "off", "и в ответе на сохранение другой настройки");
  assert.equal((await h.invoke("app:widget-set", [{ weatherChip: "day" }], ...site)).weatherChip, "day");
  assert.equal((await h.invoke("app:widget-get", [], ...site)).weatherChip, "day");
});

test("окно не может поменять адрес сервера и ключ через «сохранить настройки»", async (t) => {
  const h = await start(t, { settings: loggedIn(SERVER) });
  await h.invoke("settings:set", [{ server: "https://evil.example", token: "x" }]);
  assert.equal(h.peek("settings.server"), SERVER);
  assert.equal(h.peek("settings.token"), "good-key");
});

test("Б-9: горячая клавиша из окна настроек проверяется — мусор и занятое сочетание не сохраняются молча", { todo: "Б-9: settings:set пишет keys как есть; проверка есть только у сайта (app:general-set)" }, async (t) => {
  const h = await start(t, { settings: loggedIn(SERVER), takenKeys: ["Control+Shift+Escape"] });
  for (const key of ["абракадабра", "", "Control+Shift+Escape"]) {
    const e = await errOf(h.invoke("settings:set", [{ keys: { quick: key } }], h.mainWin()));
    assert.ok(e || h.peek("settings.keys.quick") !== key, `«${key}» сохранено без ошибки`);
  }
});

test("С-6: «сохранить настройки» принимается только от своих окон", { todo: "С-6: у settings:set, api, notify нет проверки отправителя — защищает только preload" }, async (t) => {
  const h = await start(t, { settings: loggedIn(SERVER) });
  const alien = new h.electron.BrowserWindow();
  alien.loadURL("https://evil.example/");
  await errOf(h.invoke("settings:set", [{ autostart: false, tracker: { enabled: false, games: ["x.exe"] } }], alien));
  assert.notDeepEqual(h.peek("settings.tracker.games"), ["x.exe"]);
});

test("вторая копия программы: закрывается, настройки не трогает, окон не создаёт", async (t) => {
  const first = await start(t, { settings: loggedIn(SERVER) });
  const before = fs.readFileSync(first.settingsFile, "utf8");
  const second = boot({ userData: first.app.paths.appData, lock: false });
  await second.ready();
  t.after(() => second.stop());
  assert.equal(second.app.quitCalled, true);
  assert.equal(second.windows.length, 0);
  assert.equal(fs.readFileSync(first.settingsFile, "utf8"), before);
  first.app.emit("second-instance", {}, ["maid.exe", "--show"]);
  assert.ok(first.mainWin(), "первая копия показывает главное окно");
});

test("запись настроек — через временный файл: оборванная запись не портит прежний", async (t) => {
  const h = await start(t, { settings: loggedIn(SERVER) });
  const real = fs.renameSync;
  fs.renameSync = () => { throw Object.assign(new Error("процесс убит"), { code: "EKILLED" }); };
  try { await errOf(anySave(h)); } finally { fs.renameSync = real; }
  assert.equal(h.disk().server, SERVER);
  assert.ok(h.disk().tokenEnc);
});

// --- Н-18, Н-19 (полное ревью 03.12.2026): испорченный или занятый файл не затирается; запись не удалась — действие доводится ---
const path = require("node:path");
const os = require("node:os");
/** Папка программы с готовыми файлами (имя → содержимое) — для запасной копии рядом с settings.json. */
function preparedDir(t, files) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "maid-stress-"));
  fs.mkdirSync(path.join(userData, "maid-desktop"));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(userData, "maid-desktop", name), text);
  t.after(() => rmTemp(userData));
  return userData;
}
/** settings.json не читается (EBUSY), пока не вызвали release(). */
function busyFile() {
  const real = fs.readFileSync;
  fs.readFileSync = (f, ...a) => {
    if (String(f).endsWith("settings.json")) throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
    return real(f, ...a);
  };
  return () => { fs.readFileSync = real; };
}

test("Н-18: испорченный файл — настройки из запасной копии (.bak), испорченный отложен рядом как .bad-<время>", async (t) => {
  const userData = preparedDir(t, { "settings.json": '{"server":"https://maid.ex', "settings.json.bak": JSON.stringify(loggedIn(SERVER)) });
  const h = await start(t, { userData });
  assert.equal(h.peek("settings.server"), SERVER);
  assert.equal(h.peek("settings.token"), "good-key", "вход из запасной копии");
  const bad = fs.readdirSync(h.dir).filter((f) => /^settings\.json\.bad-/.test(f));
  assert.equal(bad.length, 1);
  assert.equal(fs.readFileSync(path.join(h.dir, bad[0]), "utf8"), '{"server":"https://maid.ex', "копия испорченного — как была");
  assert.match(h.log(), /настройки испорчены.*взяты из запасной копии/);
});

test("Н-18: удачная запись кладёт рядом запасную копию settings.json.bak — то же содержимое", async (t) => {
  const h = await start(t, { settings: loggedIn(SERVER) });
  await anySave(h);
  assert.equal(fs.readFileSync(h.settingsFile + ".bak", "utf8"), fs.readFileSync(h.settingsFile, "utf8"));
  assert.equal(JSON.parse(fs.readFileSync(h.settingsFile + ".bak", "utf8")).widget.opacity, 0.8);
});

test("Н-18: файл занят при запуске — на диск не пишется; освободился — настройки перечитываются сами, правки с тех пор не теряются", async (t) => {
  const release = busyFile();
  let h, r;
  try {
    h = await start(t, { settings: loggedIn(SERVER) });
    r = await anySave(h); // правка, пока файл ещё занят
  } finally { release(); }
  assert.equal(r.saveError, "Настройки действуют, но записать их на диск не вышло: файл настроек занят или защищён от записи. Программа попробует ещё раз сама.");
  assert.equal(fs.readdirSync(h.dir).filter((f) => /^settings\.json\.bad/.test(f)).length, 0, "занятый файл — не испорченный");
  await h.wait(2_300); // SETTINGS_REREAD_MS[0]
  assert.equal(h.peek("settings.server"), SERVER, "адрес — с диска");
  assert.equal(h.peek("settings.token"), "good-key", "вход — с диска");
  assert.equal(h.peek("settings.widget.opacity"), 0.8, "правка, сделанная пока файл был занят, — поверх");
  assert.equal(h.disk().widget.opacity, 0.8);
  assert.ok(h.disk().tokenEnc);
  assert.ok(h.sent.some((m) => m.channel === "changed"), "окна оповещены");
  assert.match(h.log(), /настройки прочитались с повторной попытки/);
});

test("Н-19: файл только для чтения — «сохранить настройки» отвечает понятным текстом, .tmp не остаётся; освободился — запись повторяется сама", async (t) => {
  const h = await start(t, { settings: loggedIn(SERVER) });
  fs.chmodSync(h.settingsFile, 0o444);
  const r = await anySave(h);
  assert.equal(r.saveError, "Настройки действуют, но записать их на диск не вышло: файл настроек занят или защищён от записи. Программа попробует ещё раз сама.");
  assert.equal(h.peek("settings.widget.opacity"), 0.8, "настройка действует");
  assert.ok(!fs.existsSync(h.settingsFile + ".tmp"), "временный файл убран");
  assert.match(h.log(), /настройки не записались: EPERM/);
  fs.chmodSync(h.settingsFile, 0o666);
  await h.wait(2_300); // SETTINGS_RESAVE_MS[0]
  assert.equal(h.disk().widget.opacity, 0.8);
  assert.match(h.log(), /настройки записались с повторной попытки/);
});

test("Н-19: вход из виджета при файле только для чтения — ключ в памяти, окна оповещены, прежний ключ закрыт, человеку честно", async (t) => {
  const srv = await require("./fake-server.cjs").create().listen();
  const h = await start(t, { settings: loggedIn(srv.url) });
  t.after(() => srv.close());
  fs.chmodSync(h.settingsFile, 0o444);
  const before = h.sent.filter((m) => m.channel === "changed").length;
  const r = await h.invoke("settings:login", [{ login: "user", password: "pass" }]);
  assert.match(r.saveError, /^Вход выполнен, но запомнить его на диске не вышло/);
  assert.equal(r.hasToken, true);
  const key = h.peek("settings.token");
  assert.notEqual(key, "good-key", "новый ключ в памяти");
  assert.ok(h.sent.filter((m) => m.channel === "changed").length > before, "окна оповещены");
  assert.deepEqual(srv.logouts, ["good-key"], "прежний ключ закрыт на сервере");
  assert.equal(h.disk().tokenEnc, Buffer.from("ENC:good-key").toString("base64"), "на диске пока прежний");
  fs.chmodSync(h.settingsFile, 0o666);
  await h.wait(2_300);
  assert.equal(h.disk().tokenEnc, Buffer.from("ENC:" + key).toString("base64"), "повтор записал новый ключ");
});

test("Н-19: файл только для чтения — виджет, переставленный вниз, всё равно получает «готово» (down-shown)", async (t) => {
  const h = await start(t, { settings: loggedIn(SERVER) });
  fs.chmodSync(h.settingsFile, 0o444);
  const shownN = () => h.sent.filter((m) => m.win === "widget" && m.channel === "down-shown").length;
  const before = shownN();
  h.send("down-ready");
  assert.equal(shownN(), before + 1);
});
