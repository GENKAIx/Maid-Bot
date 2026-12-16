// Наклон Рины при переносе окна. Синтетические кадры: проверяем скорость и затухание без ожидания по часам.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const code = fs.readFileSync(path.join(__dirname, "../renderer/drag.js"), "utf8");

function stand(cfg = {}) {
  const events = {}, calls = [], frames = new Map(), reduced = { matches: false };
  let now = 0, id = 0;
  const node = () => ({
    style: {}, classList: { add() {}, remove() {} },
    addEventListener(type, fn) { this[type] = fn; },
    setPointerCapture() {}, hasPointerCapture() { return false; },
  });
  const dom = Object.fromEntries(["#head", "#maid", "#mini", "#maidLean"].map((k) => [k, node()]));
  const ctx = vm.createContext({
    cfg, mood: "idle", $: (k) => dom[k], document: node(), window: node(),
    maid: { dragWidget: (p) => calls.push(p), on: (k, fn) => { events[k] = fn; } },
    petTimer: 17, clearTimeout(key) { if (ctx.petTimer === key) ctx.petTimer = 0; },
    performance: { now: () => now }, matchMedia: () => reduced,
    requestAnimationFrame: (fn) => { frames.set(++id, fn); return id; },
    cancelAnimationFrame: (key) => frames.delete(key),
  });
  vm.runInContext(code, ctx);
  const step = (ms = 16) => {
    now += ms;
    assert.ok(frames.size <= 1, "два цикла анимации");
    const queue = [...frames.values()];
    frames.clear();
    for (const fn of queue) fn(now);
  };
  const transform = () => dom["#maidLean"].style.transform || "";
  const angle = () => Number(/rotate\(([-.\de+]+)deg/.exec(transform())?.[1] ?? 0);
  const shift = (x, y = 0) => events["drag-shift"]({ x, y });
  const down = (key = "#maid", button = false) =>
    dom[key].pointerdown({ button: 0, screenX: 100, screenY: 200, pointerId: 1, target: { closest: () => button } });
  const travel = (x, y = 0) => { for (let n = 0; n < 14; n++) { shift(x, y); step(); } };
  const settle = () => {
    for (let n = 0; frames.size && n < 65; n++) step();
    assert.equal(frames.size, 0, "кадры остановились");
  };
  return { dom, ctx, events, down, shift, travel, angle, step, frames, calls, transform, settle, reduced };
}

test("Рина отстаёт от движения, выпрямляется на паузе, реагирует на разворот. Окно и область щелчка не наклоняются", () => {
  const t = stand({ mute: false });
  t.down();
  t.travel(3);
  const slow = t.angle();
  assert.ok(slow < 0);
  t.travel(32);
  assert.ok(t.angle() < slow && t.angle() >= -10.5);
  t.settle();
  assert.equal(t.angle(), 0);
  t.travel(-28);
  assert.ok(t.angle() > 5);
  t.shift(-5000); // стык мониторов
  t.step(120);
  assert.ok(Math.abs(t.angle()) < 11);
  t.dom["#maid"].pointerup({ pointerId: 1 });
  t.settle();
  assert.equal(t.transform(), "");
  assert.deepEqual(t.dom["#maid"].style, {});
  assert.deepEqual(t.calls, ["start", "end"]);
});

test("у правого края остаётся место для волос и широкой позы сна, слева сдвиг не нужен", () => {
  for (const [side, mood, room] of [["right", "idle", 5], ["right", "snooze", 9], ["left", "idle", 0]]) {
    const t = stand({ side });
    t.ctx.mood = mood;
    t.down("#head");
    t.travel(-40);
    const shift = Number(/translateX\(([-.\de+]+)%/.exec(t.transform())?.[1]);
    assert.ok(room ? shift <= -room : shift === 0);
  }
});

test("кнопку пропускаем, до 4 px — щелчок, при переносе даже без pointermove — без тычка и поглаживания", () => {
  const t = stand();
  t.down("#head", true);
  assert.deepEqual(t.calls, []);
  t.down();
  t.shift(4);
  t.step();
  assert.equal(t.transform(), "");
  assert.equal(vm.runInContext("dragMoved", t.ctx), false);
  t.shift(1);
  t.step();
  assert.equal(vm.runInContext("dragMoved", t.ctx), true);
  t.dom["#maid"].pointerup({ pointerId: 1 });
  let blocked = 0;
  const click = { stopImmediatePropagation() { blocked++; }, preventDefault() {} };
  t.dom["#maid"].click(click);
  t.dom["#maid"].click(click);
  assert.equal(blocked, 1);
});

test("плашка плана получает щелчок, перетаскивание свыше 4 px его гасит, клавиатура остаётся доступной", () => {
  const t = stand(), mini = t.dom["#mini"];
  let captured = null, blocked = 0;
  const btn = { setPointerCapture(id) { captured = id; } };
  const down = () => mini.pointerdown({ button: 0, pointerId: 7, screenX: 100, screenY: 200,
    target: { closest: (sel) => sel === "[data-mini-open]" ? btn : null } });
  const click = (detail) => mini.click({ detail, stopImmediatePropagation() { blocked++; }, preventDefault() {} });
  down();
  assert.equal(captured, 7);
  mini.pointerup({ pointerId: 7, screenX: 103, screenY: 200 });
  click(1);
  assert.equal(blocked, 0);
  down();
  mini.pointerup({ pointerId: 7, screenX: 111, screenY: 200 });
  click(0);
  assert.equal(blocked, 0);
  click(1);
  assert.equal(blocked, 1);
  assert.deepEqual(t.calls, ["start", "end", "start", "end"]);
});

test("потеряли захват на Рине до 4 px — отложенного поглаживания со звуком нет", () => {
  for (const event of ["blur", "lostpointercapture"]) {
    const t = stand();
    t.down();
    t.shift(2);
    (event === "blur" ? t.ctx.window : t.dom["#maid"])[event]();
    assert.equal(t.ctx.petTimer, 0);
    assert.equal(t.frames.size, 0);
  }
});

test("перенос по вертикали, отпускание за окном и отмена захвата не оставляют наклон или фоновый цикл", () => {
  for (const end of ["blur", "pointercancel", "lostpointercapture", "pointerup"]) {
    const t = stand({ mute: true });
    t.down("#mini");
    t.travel(0, -20);
    assert.equal(t.angle(), 0);
    assert.match(t.transform(), /translateY\(-/);
    const target = end === "blur" ? t.ctx.window : end === "pointerup" ? t.ctx.document : t.dom["#mini"];
    target[end]({ pointerId: 1 });
    t.shift(60); // запоздавшее событие от main
    t.settle();
    assert.equal(t.transform(), "");
    assert.deepEqual(t.calls, ["start", "end"]);
  }
});

test("правая кнопка не начинает перенос, после перетаскивания Рина сразу принимает новый тычок", () => {
  const t = stand(), maid = t.dom["#maid"];
  const point = { pointerId: 1, screenX: 100, screenY: 200 };
  maid.pointerdown({ ...point, button: 2 });
  maid.pointermove(point);
  maid.pointerup(point);
  assert.deepEqual(t.calls, []);
  let blocked = 0;
  const click = { detail: 1, stopImmediatePropagation() { blocked++; }, preventDefault() {} };
  t.down();
  maid.pointermove({ ...point, screenX: 120 });
  maid.pointerup({ ...point, screenX: 120 });
  maid.click(click);
  assert.equal(blocked, 1, "гасим только щелчок в конце переноса");
  assert.deepEqual(t.calls, ["start", "move", "end"]);
  t.down();
  maid.pointerup(point);
  maid.click(click);
  assert.equal(blocked, 1, "следующий тычок проходит");
});

test("выключили эффекты при переносе, скрытая фигурка и системное ограничение движения", () => {
  const moving = stand();
  moving.down();
  moving.travel(35);
  assert.ok(moving.angle() < 0);
  moving.ctx.cfg.fx = "quiet";
  moving.step();
  assert.equal(moving.transform(), "");
  assert.equal(moving.frames.size, 0);
  for (const cfg of [{ fx: "quiet" }, { side: "none" }, {}]) {
    const t = stand(cfg);
    t.reduced.matches = !cfg.fx && !cfg.side;
    t.down("#head");
    t.travel(28);
    assert.equal(t.transform(), "");
    assert.equal(t.frames.size, 0);
  }
});
