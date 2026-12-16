const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, loggedIn } = require("./harness.cjs");

const host = "https://updates.example";
async function open(t, settings = {}, opts = {}) {
  const h = boot({ ...opts, packaged: true, settings: loggedIn(host, settings) });
  t.after(() => h.stop());
  await h.ready();
  // Адрес изолированного стенда. Не отправлять отчёты за пределы теста.
  h.peek("SERVER_HOMES.push(settings.server); loginStale = true");
  h.send("open-main", []);
  return h;
}

test("автоматическая установка по умолчанию, выбор на этом ПК и доступ только из своего окна", async (t) => {
  const h = await open(t);
  const from = [h.mainWin(), host + "/settings/app"];
  const status = () => h.invoke("app:update-get", [], ...from);
  assert.equal((await status()).auto, true);
  assert.equal(await h.invoke("app:update-auto", [false]), null);
  assert.equal(await h.invoke("app:update-auto", [false], from[0], "https://other.example/"), null);
  assert.equal(await h.invoke("app:update-auto", ["false"], ...from), null);
  assert.equal((await status()).auto, true);
  assert.equal((await h.invoke("app:update-auto", [false], ...from)).auto, false);
  assert.equal(h.disk().autoUpdate, false);
  await h.invoke("settings:set", [{ autoUpdate: true, widget: { opacity: 0.8 } }]);
  assert.equal(h.disk().autoUpdate, false);
  const h2 = await open(t, h.disk());
  assert.equal((await h2.invoke("app:update-get", [], h2.mainWin(), from[1])).auto, false);
  assert.equal((await h2.invoke("app:update-auto", [true], h2.mainWin(), from[1])).auto, true);
  assert.equal(h2.disk().autoUpdate, true);
});

test("тихое обновление подтверждается один раз и только после возвращения к ПК", async (t) => {
  const h = await open(t, { lastVersion: "0.1.162", updateAttempt: { next: "0.1.163", silent: true } }, { version: "0.1.163", argv: ["--updated"], idle: 520 });
  h.widget().webContents.isDestroyed = () => false;
  h.widget().showInactive();
  const notes = () => h.sent.filter((s) => s.channel === "updated");
  h.send("widget-ready");
  assert.equal(notes().length, 0);
  assert.equal(h.disk().updateAttempt, undefined);
  h.electron.powerMonitor.idle = 0;
  h.send("widget-ready");
  h.send("widget-ready");
  assert.equal(notes().length, 1);
  assert.equal(notes()[0].args[0].silent, true);
});

test("неудачный перезапуск не выдаётся за установленную версию", async (t) => {
  const h = await open(t, { lastVersion: "0.0.0-stress", updateAttempt: { next: "0.1.164", silent: true } });
  assert.equal(h.peek("updates.state().code"), "install");
  assert.equal(h.peek("updates.state().next"), "0.1.164");
  assert.equal(h.peek("updatedNote"), null);
});
