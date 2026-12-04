// Учёт времени за ПК: выключатель на сайте, «Не считать эту программу» и «Не считать ближайший час» (пачка 9 ревью, И-03,
// решение 64; main.js app:tracker-get/set, setPause, armPause, trackerOptions; activity.js skip/paused; deskprefs.js ключ skip).
// Выключатель на сайте — тот же ответ о согласии (решение 62), что вопрос виджета: без «Да» ничего не считается и пауза не ставится.
// Исключённая программа (список в учётной записи) не считается и её время не уходит на сервер; пауза — только этого ПК, конец её
// в settings.json, переживает перезапуск и снимается сама. Настоящий main.js на стенде (harness.cjs) и поддельный сервер.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { boot, loggedIn, rmTemp } = require("./harness.cjs");
const { create } = require("./fake-server.cjs");

async function start(t, settings, opts = {}) {
  const srv = await create().listen();
  const h = boot({ settings: loggedIn(srv.url, settings), ...opts });
  await h.ready();
  t.after(async () => { h.stop(); await srv.close(); });
  h.peek("showMain()");
  return { srv, h, site: [h.mainWin(), `${srv.url}/settings/app`] };
}
async function until(fn, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end;) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); }
  return Boolean(await fn());
}
const counting = (h) => h.peek("counter") !== null && h.peek("tickTimer") !== null && h.peek("settings.tracker.enabled") === true;
/** Пункты меню значка у часов сейчас (Menu.buildFromTemplate на стенде отдаёт сам шаблон). */
const tray = (h) => h.menus[h.menus.length - 1] ?? [];
const item = (h, re) => tray(h).find((x) => re.test(x.label ?? ""));
/** Счётчик main с подменой окна и часов: те же «Не считать» и пауза, что у настоящего (trackerOptions). */
function fakeCounter(h) {
  const g = h.peek("global");
  g.fg = { name: "Code", path: "C:\\code.exe" };
  // Полдень сегодня, а не «сейчас»: прогон около полуночи перескакивал бы в другой день посреди проверки (итог — за чужой день).
  g.now = new Date(new Date().setHours(12, 0, 0, 0)).getTime();
  h.peek("counter = createTracker({ ...trackerOptions(), idle: () => ({ sec: 0, locked: false }), fg: () => global.fg, now: () => global.now })");
  return {
    run(name, steps) { g.fg = { name, path: `C:\\${name}.exe` }; for (let i = 0; i < steps; i++) { g.now += 5000; h.peek("counter.tick()"); } },
    sec(name) { return h.peek(`counter.summary(localDay(new Date(global.now)))`).apps.find((x) => x.name === name)?.sec ?? 0; },
  };
}

test("без согласия: на сайте выключатель выключен, пауза не ставится, в меню значка её нет, ничего не считается", async (t) => {
  const { h, site } = await start(t, { tracker: { enabled: false, consent: "ask", iconsVer: 2, gamesVer: 2 } });
  assert.deepEqual(await h.invoke("app:tracker-get", [], ...site), { enabled: false, consent: "ask", pauseUntil: null });
  const r = await h.invoke("app:tracker-set", [{ pause: true }], ...site);
  assert.equal(r.pauseUntil, null);
  assert.equal(h.disk()?.tracker?.pauseUntil, undefined);
  assert.equal(item(h, /Не считать ближайший час|не считается до/), undefined, "без учёта пункта паузы нет");
  assert.equal(counting(h), false);
  assert.equal(fs.existsSync(path.join(h.dir, "activity")), false);
  // Чужая страница и окно виджета — не принимаются.
  assert.equal(await h.invoke("app:tracker-set", [{ enabled: true }], h.mainWin(), "https://evil.example/"), null);
  assert.equal(await h.invoke("app:tracker-set", [{ enabled: true }]), null);
  assert.equal(counting(h), false);
});

test("выключатель на сайте — ответ о согласии: включили — «Да» и считает, выключили — «Нет»; виджет со старым вопросом не переписывает", async (t) => {
  const { h, site } = await start(t, { tracker: { enabled: false, consent: "ask", iconsVer: 2, gamesVer: 2 } });
  const on = await h.invoke("app:tracker-set", [{ enabled: true }], ...site);
  assert.equal(on.enabled, true);
  assert.equal(h.disk().tracker.consent, "yes");
  assert.equal(counting(h), true);
  assert.ok(h.sent.some((m) => m.channel === "app:tracker" && m.args[0].enabled === true), "сайт в окне узнал сразу");
  assert.ok(item(h, /Не считать ближайший час/), "в меню значка появилась пауза");
  // Облачко с вопросом висело — его «Нет» уже ничего не меняет (решение 62, старая кнопка).
  assert.equal((await h.invoke("tracker:consent", ["no"])).stale, true);
  assert.equal(counting(h), true);
  const off = await h.invoke("app:tracker-set", [{ enabled: false }], ...site);
  assert.equal(off.enabled, false);
  assert.equal(h.disk().tracker.consent, "no");
  assert.equal(counting(h), false);
});

test("«Не считать ближайший час»: в меню значка, видно до скольки, снимается раньше; без счёта время никому; переживает перезапуск", async (t) => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "maid-stress-"));
  t.after(() => rmTemp(userData));
  const { h } = await start(t, { tracker: { enabled: true, consent: "yes", iconsVer: 2, gamesVer: 2 } }, { userData });
  const c = fakeCounter(h);
  c.run("Code", 13); // минута
  const before = Date.now();
  item(h, /Не считать ближайший час/).click();
  const until1 = h.disk().tracker.pauseUntil;
  assert.ok(until1 >= before + 3600_000 - 1000 && until1 <= Date.now() + 3600_000, "конец паузы — через час, в файле");
  assert.ok(item(h, /Время не считается до \d\d:\d\d — считать снова/), "видно, что пауза идёт, и до скольки");
  c.run("Code", 24);
  assert.equal(c.sec("Code"), 60, "на паузе время не считается");
  // Сайт в окне видит паузу.
  assert.ok((await h.invoke("app:tracker-get", [], h.mainWin(), `${h.peek("settings.server")}/settings/app`)).pauseUntil);
  // Перезапуск — пауза на месте.
  h.stop();
  const again = boot({ userData, keep: true });
  await again.ready();
  t.after(() => again.stop());
  assert.equal(again.peek("trackerPaused()"), true, "пауза пережила перезапуск");
  assert.ok(item(again, /считать снова/));
  // Сняли раньше — тот же пункт.
  item(again, /считать снова/).click();
  assert.equal(again.disk().tracker.pauseUntil, undefined);
  assert.equal(again.peek("trackerPaused()"), false);
  assert.ok(item(again, /Не считать ближайший час/));
  const c2 = fakeCounter(again);
  c2.run("Code", 13);
  assert.equal(c2.sec("Code"), 60, "после паузы считает дальше");
});

test("пауза кончилась, пока программа была закрыта, — снята при запуске; кончилась при работе — снимается сама", async (t) => {
  const { h } = await start(t, { tracker: { enabled: true, consent: "yes", iconsVer: 2, gamesVer: 2, pauseUntil: Date.now() - 1000 } });
  assert.equal(h.peek("trackerPaused()"), false);
  assert.equal(h.disk().tracker.pauseUntil, undefined, "прошедшая пауза убрана из файла");
  // Пауза с концом через 300 мс — будильник снимает сам.
  h.peek("settings.tracker.pauseUntil = Date.now() + 300; armPause()");
  assert.equal(h.peek("trackerPaused()"), true);
  assert.ok(await until(() => h.peek("settings.tracker.pauseUntil") === undefined), "пауза не снялась сама");
  assert.ok(item(h, /Не считать ближайший час/));
  // Испорченное или слишком далёкое значение (правили руками) — не дольше часа.
  const { h: far } = await start(t, { tracker: { enabled: true, consent: "yes", iconsVer: 2, gamesVer: 2, pauseUntil: Date.now() + 99 * 3600_000 } });
  assert.ok(far.peek("pauseLeft()") <= 3600_000);
});

test("«Не считать эту программу»: список пришёл из учётной записи — её время не считается и не уходит на сервер; прежние минуты остаются", async (t) => {
  const { srv, h } = await start(t, { tracker: { enabled: true, consent: "yes", iconsVer: 2, gamesVer: 2 } });
  await h.peek("deskPrefs.sync()"); // этот ПК отправил свои настройки (на сервере было пусто)
  assert.deepEqual(srv.prefs[1].prefs.skip, [], "список «Не считать» — в учётной записи");
  const c = fakeCounter(h);
  c.run("Secret", 25); // 2 мин до исключения
  c.run("Code", 25);
  // На сайте («Обзор → Компьютер») выбрали «не считать» — правка на сервере, программа берёт её по опросу виджета.
  srv.prefsEdit({ skip: ["secret.exe"] });
  await h.invoke("api", ["GET", "/api/sync"]);
  assert.ok(await until(() => (h.peek("settings.tracker.skip") ?? []).includes("secret.exe")), "список не пришёл");
  assert.deepEqual(h.disk().tracker.skip, ["secret.exe"]);
  c.run("Secret", 120); // 10 минут — не считаются
  assert.equal(c.sec("Secret"), 120, "прежние минуты остаются, новые не считаются");
  // Новая исключённая — ни строки, ни пути к значку на диске; на сервер не уходит.
  srv.prefsEdit({ skip: ["secret.exe", "Hidden"] });
  await h.invoke("api", ["GET", "/api/sync"]);
  assert.ok(await until(() => (h.peek("settings.tracker.skip") ?? []).includes("Hidden")));
  c.run("Hidden", 120);
  h.peek("counter.save()");
  const day = fs.readdirSync(path.join(h.dir, "activity")).find((f) => f.endsWith(".json"));
  assert.ok(!fs.readFileSync(path.join(h.dir, "activity", day), "utf8").includes("Hidden"), "исключённая записана на диск");
  srv.posts = [];
  await h.peek("trackOnce()");
  // С 00:00 до 00:30 сначала уходит вчерашний день — берём отправку за день счётчика (полдень сегодня).
  const today = h.peek("localDay(new Date(global.now))");
  const sent = srv.posts.find((p) => p.p === "/api/activity" && p.body?.day === today)?.body;
  assert.ok(sent, "итог дня не ушёл");
  const names = [...sent.apps, ...sent.games, ...sent.hours].map((x) => x.name);
  assert.ok(!names.includes("Hidden"), "исключённая ушла на сервер");
  assert.equal(sent.apps.find((x) => x.name === "Secret")?.sec, 120, "прежние минуты — как были");
  assert.ok(names.includes("Code"));
  assert.ok(!(srv.posts.find((p) => p.p === "/api/icons")?.body.icons ?? []).some((i) => i.name === "Secret"), "значок исключённой не отправлен");
});
