// Высота панели виджета по содержимому (ревью 03.12.2026, Д-02): main.js «widget-resize» → «fit», fitWidget.
// Пока панель не тянули рукой, страница просит высоту под свои строки: от исходной 380 px до FIT_PANEL (540), низ панели на месте,
// растёт верх; не выше экрана. Потянули ручку — высота ручная, «fit» не трогает; двойной щелчок (reset) — снова по содержимому.
// Настоящий main.js на стенде (harness.cjs), окна и экраны подменные.
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, display, loggedIn } = require("./harness.cjs");

const SERVER = "https://maid.example";
const WIDGET_H = 760, BASE = 380, FIT = 540;
async function start(t, opts = {}) {
  const h = boot({ settings: loggedIn(SERVER, { widget: { show: true, ...opts.widget } }), ...opts });
  await h.ready();
  t.after(() => h.stop());
  h.send("widget-fold", [false, 144, 170]);
  return h;
}
const panelH = (h) => h.widget().getBounds().height - WIDGET_H + BASE;
const bottom = (h) => { const b = h.widget().getBounds(); return b.y + b.height; };
function handResize(h, dy) {
  const b = h.widget().getBounds();
  h.screen.cursor = { x: b.x + b.width - 40, y: b.y + b.height - 12 };
  h.send("widget-resize", ["start"]);
  h.screen.cursor.y += dy;
  h.send("widget-resize", ["move"]);
  h.send("widget-resize", ["end"]);
}

test("fit: панель растёт под строки, низ на месте, высота запоминается", async (t) => {
  const h = await start(t);
  const was = bottom(h);
  h.send("widget-resize", ["fit", 500]);
  assert.equal(panelH(h), 500);
  assert.equal(bottom(h), was, "низ панели (строка ввода) не сдвинулся");
  assert.equal(h.peek("settings.widget.extra"), 120);
});

test("fit: не выше 540 px и не ниже исходных 380", async (t) => {
  const h = await start(t);
  h.send("widget-resize", ["fit", 1400]);
  assert.equal(panelH(h), FIT);
  h.send("widget-resize", ["fit", 200]);
  assert.equal(panelH(h), BASE);
});

test("fit: мусор вместо высоты не трогает окно", async (t) => {
  const h = await start(t);
  const b = h.widget().getBounds();
  for (const bad of ["много", null, NaN, undefined, {}]) h.send("widget-resize", ["fit", bad]);
  assert.deepEqual(h.widget().getBounds(), b);
});

test("fit: панель вытянули рукой — по содержимому больше не меняется; двойной щелчок — снова по содержимому", async (t) => {
  const h = await start(t);
  handResize(h, 60);
  const hand = panelH(h);
  assert.equal(hand, BASE + 60);
  assert.equal(h.peek("settings.widget.hand"), true);
  h.send("widget-resize", ["fit", 530]);
  assert.equal(panelH(h), hand, "ручная высота осталась");
  h.send("widget-resize", ["reset"]);
  assert.equal(panelH(h), BASE);
  h.send("widget-resize", ["fit", 470]);
  assert.equal(panelH(h), 470);
});

test("fit: старые настройки с прибавкой (тянули до этой версии) — высота ручная", async (t) => {
  const h = await start(t, { widget: { extra: 90 } });
  h.send("widget-resize", ["fit", 520]);
  assert.equal(panelH(h), BASE + 90);
});

test("fit: маленький экран — панель растёт только до места под голову горничной", async (t) => {
  const h = await start(t, { displays: [display(1, 0, 0, 960, 540)] });
  h.send("widget-resize", ["fit", 540]);
  assert.equal(panelH(h), BASE, "на 500 px рабочей области прибавки нет");
  h.screen.displays = [display(1, 0, 0, 1280, 720)];
  h.send("widget-resize", ["fit", 540]);
  const area = h.screen.displays[0].workArea; // 680: 680 − 400 − 150 = 130 прибавки
  assert.equal(panelH(h), BASE + 130);
  assert.ok(bottom(h) <= area.y + area.height, "низ окна на экране");
});
