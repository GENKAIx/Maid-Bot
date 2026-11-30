// Щелчок по значку программы слева сверху в главном окне (app:widget-beside, 29.11.2026): виджет встаёт рядом с главным окном.
// Настоящий main.js на стенде (harness.cjs): видимый виджет переезжает, выключенный — включается тем же путём, что из меню у
// часов, и встаёт на место; место запоминается; чужое окно не слушаем. Расчёт места по экранам — ../widget-beside.test.cjs.
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, display, loggedIn } = require("./harness.cjs");

const PANEL_W = 340, WIDGET_W = 620, GAP = 18, PANEL_TOP = 372; // верх видимой панели в окне виджета 620×760
const SERVER = "https://maid.example";
async function start(t, opts = {}) {
  const h = boot({ settings: loggedIn(SERVER, { widget: { show: true, ...opts.widget } }), ...opts });
  await h.ready();
  t.after(() => h.stop());
  h.peek("showMain()");
  h.mainWin().setBounds(opts.main ?? { x: 200, y: 180, width: 1060, height: 760 });
  return h;
}
// Щелчок по значку: main просит окно спрятать содержимое (beside-hide), окно отвечает beside-hidden — тогда окно встаёт на место.
const ask = (h) => h.invoke("app:widget-beside", [], h.mainWin(), SERVER + "/settings/widget");
const beside = async (h) => { const r = await ask(h); h.send("beside-hidden"); return r; };
const sentTo = (h, channel) => h.sent.filter((s) => s.win === "widget" && s.channel === channel);
const panelLeft = (h) => h.widget().getBounds().x + WIDGET_W - PANEL_W;

test("виджет на экране, развёрнут: панель встаёт справа от главного окна, верх к верху, место запоминается", async (t) => {
  const h = await start(t);
  h.send("widget-fold", [false, 144, 131]);
  const before = h.widget().getBounds();
  assert.equal(await beside(h), true);
  const b = h.widget().getBounds();
  assert.notDeepEqual(b, before);
  assert.equal(panelLeft(h), 200 + 1060 + GAP);
  assert.equal(b.y + PANEL_TOP, 180, "верх панели — на уровне верха главного окна");
  assert.ok(h.widget().calls.includes("showInactive") && h.widget().calls.includes("moveTop"), "показан поверх окон, фокус не забирает");
  assert.ok(!h.widget().calls.includes("focus"));
  const w = h.peek("settings.widget");
  assert.deepEqual([w.x, w.y, w.show], [b.x, b.y, true], "место запомнено, как после перетаскивания");
  assert.deepEqual([h.disk().widget.x, h.disk().widget.y], [b.x, b.y], "и записано в настройки");
  // Запомненное место — то, куда окно встанет после перезапуска.
  assert.deepEqual(h.peek("widgetBounds()"), b);
});

test("справа нет места — слева; главное окно во весь экран — виджет целиком на экране", async (t) => {
  const h = await start(t, { main: { x: 820, y: 200, width: 1060, height: 700 } });
  h.send("widget-fold", [false, 144, 131]);
  await beside(h);
  assert.equal(panelLeft(h) + PANEL_W, 820 - GAP);
  assert.equal(h.widget().getBounds().y + PANEL_TOP, 200);
  h.mainWin().setBounds({ x: -8, y: -8, width: 1936, height: 1056 });
  await beside(h);
  const b = h.widget().getBounds(), a = h.screen.displays[0].workArea;
  assert.ok(panelLeft(h) >= a.x && panelLeft(h) + PANEL_W <= a.x + a.width, "панель по ширине на экране");
  assert.ok(b.y + PANEL_TOP - 131 >= a.y && b.y + b.height <= a.y + a.height, "голова горничной и низ панели на экране");
  assert.ok(b.y + PANEL_TOP - 131 >= a.y + 32, "горничная ниже кнопок окна (32 px, пока сайт не сказал высоту шапки)");
});

test("виджет выключен: щелчок включает его (настройка и меню у часов — как после «Показать виджет») и ставит рядом", async (t) => {
  const h = await start(t, { widget: { show: false } });
  assert.equal(h.widget(), undefined);
  await beside(h);
  assert.ok(h.widget(), "окно виджета создано");
  assert.equal(h.peek("settings.widget.show"), true);
  assert.equal(h.disk().widget.show, true);
  assert.ok(h.menus.at(-1).some((m) => m.label === "Скрыть виджет"), "меню у часов знает, что виджет показан");
  // Окно загрузилось и сказало, что развёрнуто, — прячет содержимое и встаёт рядом.
  h.send("widget-fold", [false, 144, 131]);
  assert.equal(sentTo(h, "beside-hide").length, 1, "сначала окну сказано спрятать содержимое");
  h.send("beside-hidden");
  assert.equal(panelLeft(h), 200 + 1060 + GAP);
  assert.equal(h.widget().getBounds().y + PANEL_TOP, 180);
  // Следующие сообщения окна место уже не трогают.
  h.mainWin().setBounds({ x: 0, y: 300, width: 800, height: 600 });
  h.send("widget-fold", [false, 144, 131]);
  assert.equal(panelLeft(h), 200 + 1060 + GAP);
});

test("виджет свёрнут: карточка встаёт верхом к верху окна, панель будет раскрываться вниз (режим «вниз»)", async (t) => {
  const h = await start(t);
  h.send("widget-fold", [true, 144, 131]);
  await h.wait(350); // первый отчёт о свёрнутом: main сам решает «вверх или вниз» для места в углу
  h.send("down-ready");
  assert.equal(Boolean(h.peek("settings.widget.down")), false, "в углу у низа экрана карточка раскрывается вверх");
  await beside(h);
  assert.deepEqual(h.sent.filter((s) => s.win === "widget" && s.channel === "down").at(-1).args, [true], "окну сказано переставить карточку");
  h.send("down-ready");
  assert.equal(h.peek("settings.widget.down"), true);
  assert.equal(panelLeft(h), 200 + 1060 + GAP);
  assert.equal(h.widget().getBounds().y + PANEL_TOP, 180, "карточка (на месте верха панели) — на уровне верха главного окна");
  assert.equal(h.peek("settings.widget.y"), h.widget().getBounds().y);
});

test("просьба не из главного окна сайта — отказ, виджет на месте", async (t) => {
  const h = await start(t);
  h.send("widget-fold", [false, 144, 131]);
  const before = h.widget().getBounds();
  assert.equal(await h.invoke("app:widget-beside", [], h.widget()), null);
  assert.equal(await h.invoke("app:widget-beside", [], h.mainWin(), "https://evil.example/"), null);
  assert.deepEqual(h.widget().getBounds(), before);
});

test("два монитора: главное окно на втором — виджет рядом с ним на втором", async (t) => {
  const h = await start(t, { displays: [display(1, 0, 0, 1920, 1080), display(2, 1920, 0, 1920, 1080)], main: { x: 2000, y: 160, width: 1060, height: 760 } });
  h.send("widget-fold", [false, 144, 131]);
  await beside(h);
  assert.equal(panelLeft(h), 2000 + 1060 + GAP);
  assert.equal(h.widget().getBounds().y + PANEL_TOP, 160);
  assert.equal(h.peek("settings.widget.display"), 2);
});

test("выезд: сначала содержимое спрятано, потом окно на месте, потом beside-in с краем главного окна", async (t) => {
  const h = await start(t);
  h.send("widget-fold", [false, 144, 131]);
  const before = h.widget().getBounds();
  await ask(h);
  assert.equal(sentTo(h, "beside-hide").length, 1, "окну сказано спрятать содержимое");
  assert.deepEqual(h.widget().getBounds(), before, "пока содержимое видно, окно не двигается");
  assert.equal(sentTo(h, "beside-in").length, 0);
  h.send("beside-hidden");
  const b = h.widget().getBounds();
  assert.equal(panelLeft(h), 200 + 1060 + GAP);
  assert.deepEqual(sentTo(h, "beside-in").at(-1).args, [{ from: "left", edge: 200 + 1060 - b.x }], "справа от окна — выезжает из-за его правого края");
  // Уже стоит рядом — щелчок всё равно повторяет выезд.
  await beside(h);
  assert.deepEqual(h.widget().getBounds(), b);
  assert.equal(sentTo(h, "beside-in").length, 2, "повторный щелчок — снова выезд");
  // Слева от окна — из-за его левого края.
  h.mainWin().setBounds({ x: 820, y: 200, width: 1060, height: 700 });
  await beside(h);
  assert.deepEqual(sentTo(h, "beside-in").at(-1).args, [{ from: "right", edge: 820 - h.widget().getBounds().x }]);
  // Окно во весь экран: за окно не спрятаться — из-за края экрана, к которому виджет прижат.
  h.mainWin().setBounds({ x: -8, y: -8, width: 1936, height: 1056 });
  await beside(h);
  const a = h.screen.displays[0].workArea;
  assert.deepEqual(sentTo(h, "beside-in").at(-1).args, [{ from: "right", edge: a.x + a.width - h.widget().getBounds().x }]);
});

test("окно не ответило — через 400 мс всё равно встаёт и выезжает", async (t) => {
  const h = await start(t);
  h.send("widget-fold", [false, 144, 131]);
  await ask(h);
  await h.wait(450);
  assert.equal(panelLeft(h), 200 + 1060 + GAP);
  assert.equal(sentTo(h, "beside-in").length, 1);
  h.send("beside-hidden"); // запоздалый ответ — второго хода нет
  assert.equal(sentTo(h, "beside-in").length, 1);
});

test("свёрнутый у верха окна, режим «вниз» сменился: выезд — только после того, как карточка переставлена", async (t) => {
  const h = await start(t);
  h.send("widget-fold", [true, 144, 131]);
  await h.wait(350);
  h.send("down-ready");
  await beside(h);
  assert.deepEqual(sentTo(h, "down").at(-1).args, [true]);
  assert.equal(sentTo(h, "beside-in").length, 0, "карточка ещё не переставлена — выезжать рано");
  h.send("down-ready");
  const b = h.widget().getBounds();
  assert.deepEqual(sentTo(h, "beside-in").at(-1).args, [{ from: "left", edge: 200 + 1060 - b.x }]);
  const i = h.sent.findIndex((s) => s.channel === "beside-in"), d = h.sent.findLastIndex((s) => s.channel === "down-shown");
  assert.ok(d >= 0 && d < i, "сначала down-shown, потом beside-in");
});

test("выключенный виджет: окно не видно, пока содержимое не спрятано, и показывается уже на новом месте", async (t) => {
  const h = await start(t, { widget: { show: false } });
  await ask(h);
  const w = h.widget();
  w.emit("ready-to-show"); // страница нарисовала первый кадр — на прежнем месте окно не показывается
  assert.equal(w.isVisible(), false, "после ready-to-show окно ещё не видно");
  h.send("widget-fold", [false, 144, 131]);
  assert.equal(w.isVisible(), false, "после widget-fold (содержимое ещё прячется) окно не видно");
  const from = w.calls.length;
  h.send("beside-hidden");
  assert.equal(w.isVisible(), true, "содержимое спрятано — окно показано");
  const calls = w.calls.slice(from);
  assert.ok(calls.indexOf("setBounds") >= 0 && calls.indexOf("setBounds") < calls.indexOf("showInactive"), `сначала на место, потом показать: ${calls}`);
  assert.equal(panelLeft(h), 200 + 1060 + GAP);
});

test("свёрнутое системой окно виджета: сначала встаёт на новое место, потом разворачивается", async (t) => {
  const h = await start(t);
  h.send("widget-fold", [false, 144, 131]);
  const w = h.widget();
  w.minimized = true;
  w.visible = false;
  const from = w.calls.length;
  await beside(h);
  const calls = w.calls.slice(from);
  assert.ok(calls.indexOf("setBounds") >= 0 && calls.indexOf("setBounds") < calls.indexOf("showInactive"), `сначала на место, потом показать: ${calls}`);
  assert.equal(w.isMinimized(), false);
  assert.equal(panelLeft(h), 200 + 1060 + GAP);
});

test("закрыли окно виджета, пока он шёл к главному окну: включённый потом из меню — обычный показ на своём месте", async (t) => {
  const h = await start(t, { widget: { show: false } });
  await ask(h); // выключенный — ждёт отчёта окна (besideWait)
  h.peek("toggleWidget(false)");
  h.peek("toggleWidget(true)");
  const w = h.widget(), place = w.getBounds();
  w.emit("ready-to-show");
  assert.equal(w.isVisible(), true, "включённый из меню показывается сразу");
  h.send("widget-fold", [false, 144, 131]);
  assert.equal(sentTo(h, "beside-hide").length, 0, "к главному окну не идёт");
  assert.deepEqual(w.getBounds(), place);
  // То же, если окно закрыли, пока оно прятало содержимое (besideNext и таймер на 400 мс).
  await ask(h);
  h.peek("toggleWidget(false)");
  h.peek("toggleWidget(true)");
  const w2 = h.widget(), place2 = w2.getBounds();
  w2.emit("ready-to-show");
  assert.equal(w2.isVisible(), true);
  await h.wait(450);
  assert.deepEqual(w2.getBounds(), place2, "таймер прежнего хода окно не двигает");
  assert.equal(sentTo(h, "beside-in").length, 0);
});

test("поверх окна, прижат не к краю экрана: панель выезжает от своего края, а не через пол-экрана", async (t) => {
  // Слева места больше, но панель не помещается ни с одной стороны: слева она стоит на 272 px от края экрана (место под «Планы»).
  const h = await start(t, { main: { x: 300, y: 180, width: 1500, height: 700 } });
  h.send("widget-fold", [false, 144, 131]);
  await beside(h);
  const x = h.widget().getBounds().x;
  assert.equal(panelLeft(h), 272, "панель прижата к месту под «Планы»");
  assert.deepEqual(sentTo(h, "beside-in").at(-1).args, [{ from: "left", edge: panelLeft(h) - x }], "край — левый край самой панели");
});
