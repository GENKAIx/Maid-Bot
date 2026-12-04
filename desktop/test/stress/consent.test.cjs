// Учёт времени за ПК — с согласия (решение 62, 04.12.2026, ревью Б-05; main.js: DEFAULTS.tracker, trackerConsent, trackAskNow,
// tracker:consent, settings:set). Новая установка ничего не считает и не пишет на диск, пока человек не ответил «Да» на вопрос
// виджета (renderer/trackask.js); «Нет» — не считает и больше не спрашивает; у тех, кто стоял до вопроса (в файле нет ответа или
// на диске уже есть дни учёта), — как было, без вопроса. Старая кнопка вопроса не переписывает то, что включили в настройках.
// Настоящий main.js на стенде (harness.cjs); учёт виден по самому счётчику (counter) и его будильнику, а не по настоящим окнам.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { boot, loggedIn, rmTemp } = require("./harness.cjs");

const SERVER = "https://maid.example";
async function start(t, opts) {
  const h = boot(opts);
  await h.ready();
  t.after(() => h.stop());
  return h;
}
/** Считает ли программа сейчас: счётчик заведён и будильник замеров идёт. */
const counting = (h) => h.peek("counter") !== null && h.peek("tickTimer") !== null && h.peek("settings.tracker.enabled") === true;
const activityDir = (h) => path.join(h.dir, "activity");
const settingsGet = (h) => h.invoke("settings:get");

test("новая установка: до ответа ничего не считает и на диск не пишет, виджету — «спроси»", async (t) => {
  const h = await start(t, {});
  assert.equal(counting(h), false);
  assert.equal(h.peek("counter"), null, "счётчик даже не заведён");
  const s = await settingsGet(h);
  assert.equal(s.trackAsk, true);
  assert.equal(s.tracker.enabled, false);
  assert.equal(s.tracker.consent, "ask");
  await h.wait(200);
  assert.equal(fs.existsSync(activityDir(h)), false, "папки учёта нет");
  // Сохранили другое в окне настроек с невключённой галочкой — это не ответ: вопрос остаётся.
  await h.invoke("settings:set", [{ widget: { opacity: 0.8 }, tracker: { enabled: false, games: ["a.exe"] } }]);
  assert.equal(h.disk().tracker.consent, "ask");
  assert.equal((await settingsGet(h)).trackAsk, true);
  assert.equal(counting(h), false);
});

test("«Да» в облачке — считает сразу, ответ на диске, больше не спрашивает; после перезапуска — так же", async (t) => {
  const h = await start(t, {});
  const r = await h.invoke("tracker:consent", ["yes"]);
  assert.deepEqual(r, { consent: "yes", enabled: true });
  assert.equal(counting(h), true);
  assert.equal(h.disk().tracker.consent, "yes");
  assert.equal(h.disk().tracker.enabled, true);
  assert.equal((await settingsGet(h)).trackAsk, false);
  assert.ok(h.sent.some((m) => m.channel === "changed"), "окна перечитали настройки");
  const userData = path.dirname(h.dir);
  const again = await start(t, { userData, keep: true });
  assert.equal(counting(again), true, "после перезапуска считает без вопроса");
  assert.equal((await settingsGet(again)).trackAsk, false);
});

test("«Нет» (или ✕) — не считает, на диск не пишет и больше не спрашивает, и после перезапуска тоже", async (t) => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "maid-stress-"));
  t.after(() => rmTemp(userData));
  const h = await start(t, { userData });
  assert.deepEqual(await h.invoke("tracker:consent", ["no"]), { consent: "no", enabled: false });
  assert.equal(counting(h), false);
  assert.equal(h.disk().tracker.consent, "no");
  assert.equal((await settingsGet(h)).trackAsk, false);
  h.stop();
  const again = await start(t, { userData });
  assert.equal(counting(again), false);
  assert.equal((await settingsGet(again)).trackAsk, false, "один раз: ответ запомнен");
  assert.equal(fs.existsSync(activityDir(again)), false);
  // Передумали — галочка в окне настроек: это «Да».
  await again.invoke("settings:set", [{ tracker: { enabled: true } }]);
  assert.equal(again.disk().tracker.consent, "yes");
  assert.equal(counting(again), true);
  // Выключили после «Да» — снова «Нет».
  await again.invoke("settings:set", [{ tracker: { enabled: false } }]);
  assert.equal(again.disk().tracker.consent, "no");
  assert.equal(counting(again), false);
});

test("синхронизация: включили учёт в окне настроек, а облачко с вопросом ещё висело — его «Нет» ничего не меняет", async (t) => {
  const h = await start(t, {});
  await h.invoke("settings:set", [{ tracker: { enabled: true } }]);
  assert.equal(h.disk().tracker.consent, "yes", "галочка — тоже ответ");
  const r = await h.invoke("tracker:consent", ["no"]);
  assert.equal(r.stale, true);
  assert.equal(r.enabled, true);
  assert.equal(h.disk().tracker.consent, "yes");
  assert.equal(counting(h), true);
  assert.equal(await h.invoke("tracker:consent", ["может быть"]), null, "только да или нет");
  // Окно не может само записать ответ мимо галочки.
  await h.invoke("settings:set", [{ tracker: { consent: "ask", enabled: true } }]);
  assert.equal(h.disk().tracker.consent, "yes");
});

test("у кого программа уже была (в файле нет ответа) — считает, как было, без вопроса; выключенный учёт остаётся выключенным", async (t) => {
  const on = await start(t, { settings: { server: SERVER, tracker: { enabled: true, iconsVer: 2, gamesVer: 2 } } });
  assert.equal(counting(on), true);
  assert.equal(on.peek("settings.tracker.consent"), undefined);
  assert.equal((await settingsGet(on)).trackAsk, false);
  const off = await start(t, { settings: loggedIn(SERVER) }); // tracker.enabled false
  assert.equal(counting(off), false);
  assert.equal((await settingsGet(off)).trackAsk, false);
  // Старый файл без поля enabled: тогда по умолчанию считали.
  const bare = await start(t, { settings: { server: SERVER } });
  assert.equal(counting(bare), true);
  assert.equal((await settingsGet(bare)).trackAsk, false);
});

test("файла настроек нет, но дни учёта на диске есть — программа уже считала: как было, без вопроса", async (t) => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "maid-stress-"));
  t.after(() => rmTemp(userData));
  fs.mkdirSync(path.join(userData, "maid-desktop", "activity"), { recursive: true });
  fs.writeFileSync(path.join(userData, "maid-desktop", "activity", "2026-12-01.json"), JSON.stringify({ apps: { "Code.exe": 60 }, hours: {}, afk: 0 }));
  const h = await start(t, { userData });
  assert.equal(counting(h), true);
  assert.equal((await settingsGet(h)).trackAsk, false);
});

test("файл настроек испорчен, запасной копии нет: после «Нет» учёт не включается молча — вопрос снова; кто уже считал — как было", async (t) => {
  const prepared = (days) => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), "maid-stress-"));
    t.after(() => rmTemp(userData));
    fs.mkdirSync(path.join(userData, "maid-desktop", "activity"), { recursive: true });
    fs.writeFileSync(path.join(userData, "maid-desktop", "settings.json"), '{"server":"https://maid.example","tracker":{"enabled":false,"consent":"no"');
    if (days) fs.writeFileSync(path.join(userData, "maid-desktop", "activity", "2026-12-01.json"), JSON.stringify({ apps: { "Code.exe": 60 }, hours: {}, afk: 0 }));
    return userData;
  };
  const said = await start(t, { userData: prepared(false) });
  assert.equal(counting(said), false, "ответ пропал вместе с файлом — не считает");
  assert.equal((await settingsGet(said)).trackAsk, true, "и спрашивает снова");
  assert.equal(said.peek("settings.tracker.consent"), "ask");
  const counted = await start(t, { userData: prepared(true) });
  assert.equal(counting(counted), true, "дни учёта на диске — программа уже считала: как было");
  assert.equal((await settingsGet(counted)).trackAsk, false);
});

test("файл настроек занят при запуске: пока не прочитан — не считает и не спрашивает; прочитался (старая установка) — считает", async (t) => {
  const real = fs.readFileSync;
  fs.readFileSync = (f, ...a) => {
    if (String(f).endsWith("settings.json")) throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
    return real(f, ...a);
  };
  let h;
  try {
    h = await start(t, { settings: loggedIn(SERVER, { tracker: { enabled: true, iconsVer: 2, gamesVer: 2 } }) });
    assert.equal(counting(h), false, "новая ли установка — ещё не знаем");
    assert.equal((await settingsGet(h)).trackAsk, false, "и не спрашиваем");
    assert.equal((await h.invoke("tracker:consent", ["yes"])).stale, true, "ответ, пока файл не прочитан, не принимается");
  } finally { fs.readFileSync = real; }
  await h.wait(2_300); // SETTINGS_REREAD_MS[0]
  assert.equal(counting(h), true, "файл прочитался: учёт был — считает");
  assert.equal((await settingsGet(h)).trackAsk, false);
});
