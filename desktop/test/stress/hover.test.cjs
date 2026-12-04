// Опрос курсора над виджетом (main.js: hoverTick, hoverDelay, hoverWake; ревью С-03, 04.12.2026). Раньше — каждые 30 мс всегда:
// и без виджета, и при заблокированном экране. Теперь: 100 мс, пока мышь в ходу; простой от 3 с или окно скрыто — 250 мс и только
// вопрос «не тронули ли»; виджета нет или экран заблокирован — опрос стоит, заводят его новое окно, show, разблокировка, пробуждение.
// Настоящий main.js на стенде (harness.cjs): число вызовов getCursorScreenPoint за отрезок времени.
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, loggedIn } = require("./harness.cjs");

const SERVER = "https://maid.example";
async function start(t) {
  const h = boot({ settings: loggedIn(SERVER, { widget: { show: true } }) });
  await h.ready();
  t.after(() => h.stop());
  let calls = 0;
  const real = h.screen.getCursorScreenPoint;
  h.screen.getCursorScreenPoint = () => { calls++; return real(); };
  h.calls = () => calls;
  h.count = async (ms) => { const c0 = calls; await h.wait(ms); return calls - c0; };
  return h;
}

test("С-03: виджет показан, мышь в ходу — опрос около 10 раз в секунду, а не 33", async (t) => {
  const h = await start(t);
  h.widget().emit("ready-to-show");
  assert.equal(h.widget().isVisible(), true);
  const n = await h.count(1000);
  // Каждый опрос — два вызова (hoverCheck и cursorOver): 100 мс → ~20 за секунду, прежние 30 мс → ~66.
  assert.ok(n >= 10 && n <= 26, `вызовов за 1 с: ${n}`);
  assert.equal(h.peek("hoverDelay()"), 100);
});

test("С-03: наведение по-прежнему включает мышь у окна (над фигуркой — принимает клики, мимо — сквозь)", async (t) => {
  const h = await start(t);
  const w = h.widget();
  w.emit("ready-to-show");
  const b = w.getBounds();
  h.send("regions", [[{ x: 10, y: 10, w: 100, h: 100 }]]);
  h.screen.cursor = { x: b.x + 50, y: b.y + 50 };
  await h.wait(250);
  assert.equal(w.ignoreMouse, false, "курсор над фигуркой — окно принимает мышь");
  h.screen.cursor = { x: b.x + 500, y: b.y + 5 };
  await h.wait(250);
  assert.equal(w.ignoreMouse, true, "курсор ушёл — клики сквозь окно");
});

test("С-03: мышь не трогали 3 с — курсор не спрашивают; тронули — снова частый опрос", async (t) => {
  const h = await start(t);
  h.widget().emit("ready-to-show");
  h.electron.powerMonitor.idle = 5;
  await h.wait(300);
  assert.equal(await h.count(1000), 0, "простой — ни одного вопроса о курсоре");
  assert.equal(h.peek("hoverDelay()"), 250);
  h.electron.powerMonitor.idle = 0;
  await h.wait(300); // самое позднее через 250 мс заметит движение
  assert.ok(await h.count(500) >= 5, "мышь тронули — опрос снова частый");
});

test("С-03: экран заблокирован — таймер опроса снят; разблокировали — опрос снова идёт", async (t) => {
  const h = await start(t);
  h.widget().emit("ready-to-show");
  h.electron.powerMonitor.emit("lock-screen");
  await h.wait(300);
  assert.equal(h.peek("hoverTimer"), null, "заблокирован — таймера нет");
  assert.equal(await h.count(600), 0);
  h.electron.powerMonitor.emit("unlock-screen");
  assert.ok(await h.count(500) >= 5, "разблокировали — опрос идёт");
  h.electron.powerMonitor.emit("unlock-screen"); // второе событие — не второй таймер
  const n = await h.count(1000);
  assert.ok(n <= 26, `двойного опроса нет: ${n}`);
});

test("С-03: виджет выключили — опрос стоит; включили — идёт снова; окно ещё не показано — редкий опрос", async (t) => {
  const h = await start(t);
  // До ready-to-show окно скрыто: курсор не спрашивается.
  assert.equal(h.widget().isVisible(), false);
  assert.equal(h.peek("hoverDelay()"), 250);
  assert.equal(await h.count(500), 0);
  h.widget().emit("ready-to-show");
  assert.ok(await h.count(500) >= 5, "показан — опрос идёт");
  h.peek("toggleWidget(false)");
  await h.wait(300);
  assert.equal(h.peek("hoverTimer"), null, "виджета нет — таймера нет");
  assert.equal(await h.count(500), 0);
  h.peek("toggleWidget(true)");
  h.widget().emit("ready-to-show");
  assert.ok(await h.count(500) >= 5, "включили — опрос снова идёт");
});

test("С-03: простой, облачко появилось под неподвижным курсором — окно принимает мышь; ушло — снова сквозь", async (t) => {
  const h = await start(t);
  const w = h.widget();
  w.emit("ready-to-show");
  const b = w.getBounds();
  h.screen.cursor = { x: b.x + 50, y: b.y + 50 };
  h.send("regions", [[]]);
  await h.wait(250);
  assert.equal(w.ignoreMouse, true, "под курсором ничего — клики сквозь окно");
  h.electron.powerMonitor.idle = 5;
  await h.wait(300);
  h.send("regions", [[{ x: 10, y: 10, w: 100, h: 100 }]]);
  await h.wait(50);
  assert.equal(w.ignoreMouse, false, "облачко под курсором в простое — окно принимает мышь, не дожидаясь движения");
  h.send("regions", [[]]);
  await h.wait(50);
  assert.equal(w.ignoreMouse, true, "облачко ушло в простое — щелчок снова уходит программе под виджетом");
  // Тот же список ещё раз — не повод спрашивать курсор.
  const n = await (async () => { const c0 = h.calls(); h.send("regions", [[]]); await h.wait(50); return h.calls() - c0; })();
  assert.equal(n, 0, "неизменённые прямоугольники — без вопросов о курсоре");
});
