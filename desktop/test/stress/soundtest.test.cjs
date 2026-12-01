// [Тест] громкости на сайте (раздел «Виджет», 01.12.2026): main.js app:widget-sound-test просит виджет сыграть круг звуков
// (канал sound-test, widget.js soundTest). Звуки выключены или виджета нет — не просит и говорит сайту почему; чужое окно не слушаем.
// Громкость (volume, 0…150 %) сохраняется, как другие настройки виджета: мусор не принимается.
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, loggedIn } = require("./harness.cjs");

const SERVER = "https://maid.example";
async function start(t, widget) {
  const h = boot({ settings: loggedIn(SERVER, { widget: { show: true, ...widget } }) });
  await h.ready();
  t.after(() => h.stop());
  h.send("open-main", []);
  return h;
}
const site = (h) => [h.mainWin(), `${SERVER}/settings/widget`];
const tests = (h) => h.sent.filter((s) => s.win === "widget" && s.channel === "sound-test").length;

test("звуки включены — виджет играет круг", async (t) => {
  const h = await start(t);
  assert.deepEqual(await h.invoke("app:widget-sound-test", [], ...site(h)), { ok: true });
  assert.equal(tests(h), 1);
});

test("звуки выключены — не играет и говорит «mute»", async (t) => {
  const h = await start(t, { mute: true });
  assert.deepEqual(await h.invoke("app:widget-sound-test", [], ...site(h)), { ok: false, reason: "mute" });
  assert.equal(tests(h), 0);
});

test("чужое окно и сам виджет не могут попросить", async (t) => {
  const h = await start(t);
  assert.equal(await h.invoke("app:widget-sound-test", [], h.widget()), null);
  assert.equal(await h.invoke("app:widget-sound-test", [], h.mainWin(), "https://evil.example/"), null);
  assert.equal(tests(h), 0);
});

test("громкость сохраняется: целое 0…150, мусор не принимается, виджет перечитывает настройки сразу", async (t) => {
  const h = await start(t);
  const prefs = () => h.sent.filter((s) => s.win === "widget" && s.channel === "prefs").length;
  const was = prefs();
  assert.equal((await h.invoke("app:widget-set", [{ volume: 40 }], ...site(h))).volume, 40);
  assert.ok(prefs() > was, "виджет узнал о новой громкости");
  assert.equal(h.disk().widget.volume, 40);
  for (const v of [-5, 151, 33.5, "80", null]) assert.equal((await h.invoke("app:widget-set", [{ volume: v }], ...site(h))).volume, 40, `принято ${v}`);
  assert.equal((await h.invoke("app:widget-set", [{ volume: 150 }], ...site(h))).volume, 150);
  assert.equal((await h.invoke("app:widget-set", [{ volume: 0 }], ...site(h))).volume, 0);
});

test("виджет выключен — не играет и говорит «hidden»", async (t) => {
  const h = await start(t, { show: false });
  assert.ok(!h.widget(), "виджета нет на экране");
  assert.deepEqual(await h.invoke("app:widget-sound-test", [], ...site(h)), { ok: false, reason: "hidden" });
});
