// Размер и место главного окна (29.11.2026): первый запуск — 1280×800 посередине основного экрана; передвинули, растянули,
// развернули — запоминается (с задержкой и сразу при закрытии) и восстанавливается после перезапуска, после скрытия и после
// пересоздания окна (локальная страница ↔ сайт); монитора больше нет — по умолчанию. Настоящий main.js на стенде (harness.cjs);
// расчёт места по экранам — ../main-place.test.cjs.
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, display, loggedIn } = require("./harness.cjs");

const SERVER = "https://maid.example";
const DEFAULT = { x: 320, y: 120, width: 1280, height: 800 }; // посередине 1920×1040 (панель задач 40 px)
async function start(t, opts = {}) {
  const h = boot({ settings: loggedIn(SERVER, opts.extra), ...opts });
  await h.ready();
  t.after(() => h.stop());
  h.peek("showMain()");
  return h;
}
const placeOf = (w) => ({ x: w.opts.x, y: w.opts.y, width: w.opts.width, height: w.opts.height });
/** Пользователь передвинул окно — как в Electron: границы, потом событие. */
const moveTo = (h, b) => { h.mainWin().setBounds(b); h.mainWin().emit("move"); h.mainWin().emit("resize"); };

test("первый запуск: 1280×800 посередине основного экрана, не меньше 760×480, показ после места", async (t) => {
  const h = await start(t);
  const w = h.mainWin();
  assert.deepEqual(placeOf(w), DEFAULT);
  assert.equal(w.opts.minWidth, 760);
  assert.equal(w.opts.minHeight, 480);
  assert.equal(w.opts.show, false);
  assert.ok(w.calls.includes("show"));
  assert.ok(!w.calls.includes("maximize"));
});

test("маленький экран: окно меньше, с полями, посередине", async (t) => {
  const h = await start(t, { displays: [display(1, 0, 0, 1366, 768)] });
  const p = placeOf(h.mainWin());
  assert.equal(p.width, 1280);
  assert.ok(p.height < 728 && p.y > 0 && p.y + p.height < 728, JSON.stringify(p));
});

test("передвинули и растянули — запоминается с задержкой; закрыли — сразу; после перезапуска — там же", async (t) => {
  const h = await start(t);
  moveTo(h, { x: 100, y: 60, width: 1400, height: 900 });
  assert.equal(h.disk().mainWindow, undefined, "не на каждое движение");
  await h.wait(700);
  assert.deepEqual(h.disk().mainWindow, { x: 100, y: 60, width: 1400, height: 900, maximized: false });
  moveTo(h, { x: 140, y: 70, width: 1300, height: 820 });
  h.mainWin().close(); // крестик прячет окно — место пишется сразу
  assert.equal(h.mainWin().isVisible(), false);
  assert.deepEqual(h.disk().mainWindow, { x: 140, y: 70, width: 1300, height: 820, maximized: false });
  // Показали снова — то же окно, то же место.
  h.peek("showMain()");
  assert.deepEqual(h.mainWin().getBounds(), { x: 140, y: 70, width: 1300, height: 820 });
  // Перезапуск программы с этими настройками.
  const g = boot({ settings: h.disk() });
  await g.ready();
  t.after(() => g.stop());
  g.peek("showMain()");
  assert.deepEqual(placeOf(g.mainWin()), { x: 140, y: 70, width: 1300, height: 820 });
});

test("развёрнутое: запоминается признак и обычное место; после перезапуска разворачивается до показа", async (t) => {
  const h = await start(t);
  moveTo(h, { x: 200, y: 90, width: 1200, height: 780 });
  h.mainWin().maximize();
  await h.wait(700);
  assert.deepEqual(h.disk().mainWindow, { x: 200, y: 90, width: 1200, height: 780, maximized: true });
  const g = boot({ settings: h.disk() });
  await g.ready();
  t.after(() => g.stop());
  g.peek("showMain()");
  const w = g.mainWin();
  assert.deepEqual(placeOf(w), { x: 200, y: 90, width: 1200, height: 780 }, "обычное место — на случай «восстановить»");
  assert.ok(w.calls.indexOf("maximize") >= 0 && w.calls.indexOf("maximize") < w.calls.indexOf("show"), w.calls.join(","));
  w.unmaximize();
  await g.wait(700);
  assert.equal(g.disk().mainWindow.maximized, false);
});

test("переход сайт ↔ локальная страница (окно пересоздаётся) — место то же", async (t) => {
  const h = await start(t);
  moveTo(h, { x: 400, y: 150, width: 1100, height: 760 });
  h.peek("showMain(true)"); // настройки программы — локальная страница, окно новое
  const w = h.mainWin();
  assert.equal(w.kind, "index");
  assert.deepEqual(placeOf(w), { x: 400, y: 150, width: 1100, height: 760 });
  assert.deepEqual(h.disk().mainWindow, { x: 400, y: 150, width: 1100, height: 760, maximized: false }, "записано до пересоздания");
});

test("окно было на втором мониторе, его отключили — по умолчанию на основном", async (t) => {
  const saved = { mainWindow: { x: 2300, y: 100, width: 1500, height: 1000, maximized: false } };
  const h = await start(t, { extra: saved, displays: [display(1, 0, 0, 1920, 1080)] });
  assert.deepEqual(placeOf(h.mainWin()), DEFAULT);
  const g = boot({ settings: loggedIn(SERVER, saved), displays: [display(1, 0, 0, 1920, 1080), display(2, 1920, 0, 2560, 1440)] });
  await g.ready();
  t.after(() => g.stop());
  g.peek("showMain()");
  assert.deepEqual(placeOf(g.mainWin()), { x: 2300, y: 100, width: 1500, height: 1000 }, "монитор на месте — там же");
  // Окно спрятано, монитор отключили, окно показали снова — вернулось на экран.
  g.mainWin().close();
  g.screen.displays = [display(1, 0, 0, 1920, 1080)];
  g.peek("showMain()");
  assert.deepEqual(g.mainWin().getBounds(), DEFAULT);
});

test("мусор в настройках окна — по умолчанию, программа запускается", async (t) => {
  const h = await start(t, { extra: { mainWindow: { x: "a", y: null, width: -1, height: 5 } } });
  assert.deepEqual(placeOf(h.mainWin()), DEFAULT);
  assert.equal(h.bootError(), null);
});
