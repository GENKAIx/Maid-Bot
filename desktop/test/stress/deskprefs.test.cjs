// Настройки виджета в учётной записи (пачка 9 ревью, И-02, решение 64; desktop/src/deskprefs.js, server/src/deskprefs.ts):
// вид, клавиши и список игр приходят на новый ПК после входа, правка на другом ПК подхватывается по опросу /api/sync без
// перезапуска, правка без связи уходит, когда связь вернулась, и не затирает более новую; место окна и всё «этого ПК» — не уходит.
// Настоящий main.js на стенде (harness.cjs) и поддельный сервер (fake-server.cjs, ручка /api/desktop/prefs как у настоящего).
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, loggedIn } = require("./harness.cjs");
const { create } = require("./fake-server.cjs");

async function start(t, settings, opts = {}) {
  const srv = await create().listen();
  const h = boot({ settings: loggedIn(srv.url, settings), ...opts });
  await h.ready();
  t.after(async () => { h.stop(); await srv.close(); });
  return { srv, h };
}
/** Ждать, пока fn() не станет истиной (не дольше ms). */
async function until(fn, ms = 20_000) {
  for (const end = Date.now() + ms; Date.now() < end;) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); }
  return Boolean(await fn());
}
const sync = (h) => h.peek("deskPrefs.sync()");
const LOCAL = ["show", "x", "y", "display", "extra", "hand", "down", "width", "weatherMorning", "server", "token", "consent", "enabled", "autostart"];

test("первый вход на новом ПК: настройки из учётной записи пришли, свои на сервер не ушли", async (t) => {
  const { srv, h } = await start(t, {});
  srv.prefsEdit({ accent: "green", textSize: "l", sections: { tasks: false }, keys: { quick: "Control+Alt+Q" }, games: ["dota2.exe", "my-game.exe"] });
  await sync(h);
  assert.equal(h.peek("settings.widget.accent"), "green");
  assert.equal(h.peek("settings.widget.textSize"), "l");
  assert.equal(h.peek("settings.widget.sections.tasks"), false);
  assert.equal(h.peek("settings.widget.sections.next"), true, "остальные разделы — как были");
  assert.equal(h.peek("settings.keys.quick"), "Control+Alt+Q");
  assert.ok(h.electron.globalShortcut.isRegistered("Control+Alt+Q"), "клавиша сразу работает");
  assert.deepEqual(h.peek("settings.tracker.games"), ["dota2.exe", "my-game.exe"]);
  assert.equal(h.disk().widget.accent, "green", "и на диске");
  assert.ok(h.sent.some((m) => m.win === "widget" && m.channel === "prefs"), "виджет перечитал настройки без перезапуска");
  assert.equal(srv.prefsPosts, undefined, "на сервере уже были — свои не отправлялись");
});

test("на сервере пусто: нынешние настройки этого ПК уходят туда один раз (без места окна и прочего «этого ПК»)", async (t) => {
  const { srv, h } = await start(t, { widget: { show: true, x: 100, y: 200, display: 2, extra: 40, accent: "pink", mute: true }, keys: { quick: "Control+Alt+W" }, autostart: false });
  await sync(h);
  assert.equal(srv.prefsPosts?.length, 1);
  const sent = srv.prefsPosts[0];
  assert.equal(sent.base, 0);
  assert.equal(sent.prefs.accent, "pink");
  assert.equal(sent.prefs.mute, true);
  assert.deepEqual(sent.prefs.keys, { quick: "Control+Alt+W" });
  assert.ok(Array.isArray(sent.prefs.games));
  for (const k of LOCAL) assert.ok(!(k in sent.prefs), `«${k}» — только этого ПК, на сервер не уходит`);
  assert.equal(srv.prefs[1].prefs.accent, "pink");
  await sync(h);
  assert.equal(srv.prefsPosts.length, 1, "второй раз не отправляет");
  assert.deepEqual(h.disk().prefsSync, { user: 1, rev: 1, pending: [], bases: {} });
});

test("изменили на другом ПК — подхватилось по опросу /api/sync, без перезапуска; место окна не переехало", async (t) => {
  const { srv, h } = await start(t, { widget: { show: true, x: 100, y: 200, display: 2, extra: 40 } });
  await sync(h);
  const place = ["x", "y", "display", "extra"].map((k) => h.peek(`settings.widget.${k}`));
  // Другой ПК: цвет, непрозрачность — и (будто старая версия) своё место окна: оно сюда не переезжает.
  srv.prefsEdit({ accent: "blue", opacity: 0.6, x: 5, y: 5, show: false });
  h.sent.length = 0;
  await h.invoke("api", ["GET", "/api/sync"]); // так опрашивает виджет каждые 5 с
  assert.ok(await until(() => h.peek("settings.widget.accent") === "blue"), "цвет с другого ПК не пришёл");
  assert.equal(h.peek("settings.widget.opacity"), 0.6);
  assert.ok(h.sent.some((m) => m.win === "widget" && m.channel === "opacity" && m.args[0] === 0.6), "непрозрачность — сразу");
  assert.ok(h.sent.some((m) => m.win === "widget" && m.channel === "prefs"));
  assert.deepEqual(["x", "y", "display", "extra"].map((k) => h.peek(`settings.widget.${k}`)), place);
  assert.deepEqual(["x", "y", "display", "extra"].map((k) => h.disk().widget[k]), place, "и на диске");
  assert.equal(h.peek("settings.widget.show"), true);
  assert.ok(h.widget(), "виджет на месте");
});

test("правка здесь уходит на сервер; ползунок подряд — одной отправкой", async (t) => {
  const { srv, h } = await start(t, {});
  await sync(h);
  const before = srv.prefsPosts?.length ?? 0;
  h.send("open-main", []);
  const site = [h.mainWin(), `${srv.url}/settings/widget`];
  for (const opacity of [0.7, 0.72, 0.74]) await h.invoke("app:widget-set", [{ opacity }], ...site);
  await h.invoke("app:widget-set", [{ show: true, weatherMorning: false }], ...site); // только этого ПК — не уходит
  assert.ok(await until(() => srv.prefs[1].prefs.opacity === 0.74), "правка не дошла до сервера");
  assert.equal(srv.prefsPosts.length - before, 1);
  assert.ok(!("show" in srv.prefs[1].prefs) && !("weatherMorning" in srv.prefs[1].prefs));
  assert.ok(await until(() => h.disk().prefsSync.pending.length === 0), "на диске правка всё ещё ждёт"); // сохраняется чуть позже ответа сервера
  // Горячая клавиша с сайта и список игр из окна настроек программы — тоже.
  await h.invoke("app:general-set", [{ keys: { quick: "Control+Alt+G" } }], ...site);
  assert.ok(await until(() => srv.prefs[1].prefs.keys?.quick === "Control+Alt+G"));
  await h.invoke("settings:set", [{ tracker: { games: ["a.exe", "b.exe"] } }]);
  assert.ok(await until(() => srv.prefs[1].prefs.games?.join() === "a.exe,b.exe"));
});

test("нет связи: правка ждёт (и переживает перезапуск), уходит, когда связь вернулась, и не затирает более новую с другого ПК", async (t) => {
  const { srv, h } = await start(t, {});
  await sync(h);
  srv.fault = { mode: "reset", only: /desktop\/prefs/ };
  h.send("open-main", []);
  const site = [h.mainWin(), `${srv.url}/settings/widget`];
  await h.invoke("app:widget-set", [{ accent: "amber", mute: true }], ...site);
  // Уже действует здесь, а на сервере — нет; в файле помечено, что не отправлено.
  assert.equal(h.peek("settings.widget.accent"), "amber");
  assert.deepEqual([...h.disk().prefsSync.pending].sort(), ["accent", "mute"]);
  await sync(h); // попытка без связи (повторы около 10 с)
  assert.equal(srv.prefs[1].prefs.accent, undefined);
  assert.deepEqual([...h.disk().prefsSync.pending].sort(), ["accent", "mute"], "после неудачи — по-прежнему ждёт");
  // Пока не было связи, на другом ПК поменяли цвет.
  srv.prefsEdit({ accent: "blue" });
  srv.fault = null;
  await h.invoke("api", ["GET", "/api/sync"]);
  assert.ok(await until(() => srv.prefs[1].prefs.mute === true), "правка без связи не ушла, когда связь вернулась");
  assert.equal(srv.prefs[1].prefs.accent, "blue", "более новая правка с другого ПК не затёрта");
  assert.ok(await until(() => h.peek("settings.widget.accent") === "blue"), "здесь — тоже более новая");
  assert.ok(await until(() => h.disk().prefsSync.pending.length === 0), "на диске правка всё ещё ждёт"); // сохраняется чуть позже ответа сервера
}, { timeout: 60_000 });

test("неотправленная правка переживает перезапуск программы", async (t) => {
  const srv = await create().listen();
  t.after(() => srv.close());
  srv.fault = { mode: "reset", only: /desktop\/prefs/ };
  const h = boot({ settings: loggedIn(srv.url, { prefsSync: { user: 1, rev: 0, pending: [] } }), keep: true });
  await h.ready();
  await h.invoke("settings:set", [{ widget: { fx: "festive" } }]);
  h.stop();
  srv.fault = null;
  const again = boot({ userData: require("node:path").dirname(h.dir) });
  await again.ready();
  t.after(() => { again.stop(); require("./harness.cjs").rmTemp(require("node:path").dirname(h.dir)); });
  assert.deepEqual(again.disk().prefsSync.pending, ["fx"]);
  await sync(again);
  assert.equal(srv.prefs[1].prefs.fx, "festive");
});

test("сочетание с другого ПК здесь занято другой программой: остаётся прежнее, причина — в «Программе»", async (t) => {
  const { srv, h } = await start(t, {}, { takenKeys: ["Control+Alt+K"] });
  srv.prefsEdit({ keys: { quick: "Control+Alt+K", grab: "Control+Alt+J" }, accent: "green" });
  await sync(h);
  assert.equal(h.peek("settings.keys.quick"), "Alt+Shift+Space", "прежнее осталось");
  assert.ok(h.electron.globalShortcut.isRegistered("Alt+Shift+Space"), "и работает");
  assert.equal(h.electron.globalShortcut.isRegistered("Control+Alt+J"), false, "старую клавишу перемещения не заняли");
  assert.equal(h.peek("settings.widget.accent"), "green", "остальное взято");
  h.send("open-main", []);
  const g = await h.invoke("app:general-get", [], h.mainWin(), `${srv.url}/settings/widget`);
  assert.match(g.keysNote, /Control\+Alt\+K пришло с другого компьютера, но здесь его занимает другая программа\. Осталось прежнее\./);
  assert.equal(srv.prefs[1].prefs.keys.quick, "Control+Alt+K", "на сервере не переписано — на других ПК работает");
});

test("старая очередь и прежняя страница настроек не включат перемещение и не затрут быструю запись", async (t) => {
  const { srv, h } = await start(t, {
    keys: { quick: "Alt+Shift+Space", grab: "Control+Alt+G" },
    prefsSync: { user: 1, rev: 0, pending: ["keys"], bases: { keys: 0 }, keyFields: ["grab"] },
  });
  srv.prefsEdit({ keys: { quick: "Control+Alt+K", grab: "Control+Alt+J" } });
  await sync(h);
  assert.deepEqual(h.peek("settings.keys"), { quick: "Control+Alt+K" });
  assert.deepEqual(h.disk().prefsSync.pending, []);
  assert.equal(h.electron.globalShortcut.isRegistered("Control+Alt+J"), false);
  h.send("open-main", []);
  const site = [h.mainWin(), `${srv.url}/settings/widget`];
  const general = await h.invoke("app:general-set", [{ keys: { grab: "Control+Alt+H" } }], ...site);
  assert.deepEqual(general.keys, { quick: "Control+Alt+K", grab: "" }, "старому сайту даём пустую подпись");
  assert.equal(h.electron.globalShortcut.isRegistered("Control+Alt+H"), false);
  await sync(h);
  assert.equal(srv.prefsPosts, undefined);
  await h.invoke("app:general-set", [{ keys: { quick: "Alt+Shift+M" } }], ...site);
  await sync(h);
  assert.deepEqual(srv.prefsPosts.at(-1).prefs.keys, { quick: "Alt+Shift+M" }, "освободившуюся клавишу можно выбрать для записи");
  assert.equal(srv.prefs[1].prefs.keys.grab, "Control+Alt+J", "сохранённое для старого ПК не переписываем");
});

test("из старой очереди двух сочетаний доходит только быстрая запись", async (t) => {
  const { srv, h } = await start(t, {
    keys: { quick: "Control+Alt+Q", grab: "Control+Alt+G" },
    prefsSync: { user: 1, rev: 0, pending: ["keys"], bases: { keys: 0 }, keyFields: ["quick", "grab"] },
  });
  await sync(h);
  assert.deepEqual(srv.prefsPosts.at(-1).prefs.keys, { quick: "Control+Alt+Q" });
  assert.deepEqual(h.disk().prefsSync.pending, []);
});

test("миграция с одним негодным ключом: сервер его не берёт (400), остальные настройки ПК всё равно доходят", async (t) => {
  const { srv, h } = await start(t, { widget: { show: true, accent: "pink", mute: true }, keys: { quick: "Ctrl+Shift+K" } });
  // Настоящий сервер не знает «Ctrl» (только Control) — как и это сочетание, набранное руками в окне настроек программы.
  srv.prefsReject = (k, v) => k === "keys" && Object.values(v).some((x) => /Ctrl/.test(x));
  await sync(h);
  assert.ok(await until(() => srv.prefs[1]?.prefs.accent === "pink"), "вид ПК не дошёл");
  assert.equal(srv.prefs[1].prefs.mute, true);
  assert.ok(Array.isArray(srv.prefs[1].prefs.games), "список игр дошёл");
  assert.equal(srv.prefs[1].prefs.keys, undefined, "негодное сочетание на сервер не попало");
  assert.ok(srv.prefsRejected.length >= 2, "сначала вся пачка, потом только негодный ключ");
  assert.ok(await until(() => h.disk().prefsSync.pending.length === 0), "ничего не висит, повторять вечно незачем");
  assert.equal(h.peek("settings.keys.quick"), "Ctrl+Shift+K", "на этом ПК осталось как было");
});

test("старый сервер без ручки: ничего не ломается, второй раз не спрашивает", async (t) => {
  const { srv, h } = await start(t, { widget: { show: true, accent: "pink" } });
  srv.noPrefs = true;
  await sync(h);
  await sync(h);
  assert.equal(srv.log.filter((r) => r.path === "/api/desktop/prefs").length, 1);
  assert.equal(h.peek("settings.widget.accent"), "pink");
});
