const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../renderer/drag.js"), "utf8");

function harness({ reduced = false, fx = "normal" } = {}) {
  const layer = { style: { transform: "" } };
  const listeners = {};
  const surface = {
    classList: { add() {}, remove() {} },
    setPointerCapture() {},
    addEventListener(name, fn) { this[name] = fn; },
  };
  let now = 0, pending;
  const context = {
    $: (id) => id === "#maidLean" ? layer : id === "#maid" ? surface : { addEventListener() {} },
    cfg: { side: "right", fx }, mood: "neutral", grabbed: false,
    maid: { on(name, fn) { listeners[name] = fn; }, dragWidget() {} },
    petTimer: null, clearTimeout, matchMedia: () => ({ matches: reduced }),
    performance: { now: () => now },
    requestAnimationFrame(fn) { pending = fn; return 1; },
    cancelAnimationFrame() { pending = undefined; },
    document: { addEventListener() {} }, window: { addEventListener(name, fn) { listeners[name] = fn; } },
  };
  vm.runInNewContext(source, context);
  return {
    context, layer, shift: listeners["drag-shift"], blur: listeners.blur,
    start: () => surface.pointerdown({ button: 0, screenX: 0, screenY: 0, pointerId: 1 }),
    step() {
      now += 16;
      const next = pending;
      pending = undefined;
      next?.(now);
      return layer.style.transform;
    },
  };
}

test("Рина наклоняется при переносе и возвращается на место после потери фокуса", () => {
  const h = harness();
  h.start();
  h.shift({ x: 2, y: 0 });
  assert.equal(h.step(), "");
  h.shift({ x: 15, y: 0 });
  assert.match(h.step(), /rotate\(-[\d.]+deg\)/);
  h.blur();
  for (let i = 0; i < 80; i++) h.step();
  assert.equal(h.layer.style.transform, "");
});

test("Перенос средствами Windows и отключение движения", () => {
  const h = harness();
  h.context.grabbed = true;
  h.shift({ x: -18, y: 0, native: true });
  assert.match(h.step(), /rotate\([\d.]+deg\)/);
  h.shift(null);
  h.context.cfg.fx = "quiet";
  assert.equal(h.step(), "");
  for (const opts of [{ reduced: true }, { fx: "quiet" }]) {
    const silent = harness(opts);
    silent.start();
    silent.shift({ x: 22, y: -8 });
    assert.equal(silent.step(), "");
  }
});
