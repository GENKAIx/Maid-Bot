// Разделы виджета. Прогоняем функции panel.js с управляемыми часами и без Electron.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const panel = fs.readFileSync(path.join(__dirname, "../renderer/panel.js"), "utf8");
const source = panel.slice(panel.indexOf("const sectionFolds ="), panel.indexOf("function interruptSectionFold"));
function fixture(reduced = false) {
  const timers = new Map(), animations = [];
  let time = 0;
  const list = {
    offsetHeight: 128, matches: () => false,
    animate(frames, opts) {
      const animation = { frames, opts, cancel() { this.cancelled = true; } };
      animations.push(animation);
      return animation;
    },
  };
  const ctx = vm.createContext({
    folded: {}, render() {}, saveFolded() {}, performance: { now: () => time },
    matchMedia: () => ({ matches: reduced }),
    $: () => ({ querySelector: () => ({ nextElementSibling: list }) }),
    setTimeout(fn, delay) { timers.set(fn, time + delay); return fn; },
    clearTimeout(id) { timers.delete(id); },
  });
  vm.runInContext(source + "\nthis.api = { sectionCount, sectionClosed, watchSection, toggleFold, resetSectionFolds, cancelSectionFold, paintSectionFolds };", ctx);
  return {
    ...ctx.api, timers, folded: ctx.folded, animations,
    step(ms) {
      time += ms;
      for (const [fn, at] of timers) if (at <= time) { timers.delete(fn); fn(); }
    },
  };
}
test("заголовки — только числа, мятный цвет при полном выполнении", () => {
  const f = fixture();
  assert.equal(f.sectionCount(0, 0), "");
  assert.equal(f.sectionCount(0, 1), ' · <span class="section-count">0/1</span>');
  assert.equal(f.sectionCount(1, 4), ' · <span class="section-count">1/4</span>');
  assert.equal(f.sectionCount(6, 6), ' · <span class="section-count full">6/6</span>');
});
test("последняя отметка, повторный опрос в середине сворачивания, ручное открытие и новый день", () => {
  const f = fixture(), habits = (n) => f.watchSection("habits", n, 3, false, 880);
  habits(3);
  assert.equal(f.timers.size, 0);
  habits(2); habits(3);
  f.step(950); habits(3); f.paintSectionFolds();
  assert.equal(f.timers.size, 1);
  assert.equal(f.animations[0].currentTime, 950);
  assert.equal(f.animations[0].opts.delay, 880);
  assert.equal(f.animations[0].opts.duration, 300);
  f.step(229);
  assert.equal(f.sectionClosed("habits"), false);
  f.step(1);
  assert.equal(f.sectionClosed("habits"), true);
  assert.equal(f.folded.habits, undefined);
  f.toggleFold("habits"); habits(3); f.step(2000);
  assert.equal(f.sectionClosed("habits"), false);
  habits(2); habits(3);
  f.resetSectionFolds(); habits(3); f.step(2000);
  assert.equal(f.timers.size, 0);
  assert.equal(f.sectionClosed("habits"), false);
});
test("галочка группы успевает завершиться, задачи сворачиваются независимо, новое дело возвращает список", () => {
  const f = fixture();
  for (const n of [0, 1]) {
    f.watchSection("habits", n, 1, false, 1320);
    f.watchSection("tasks", n, 1, false, 1170);
  }
  f.step(1470);
  assert.equal(f.sectionClosed("tasks"), true);
  assert.equal(f.sectionClosed("habits"), false);
  f.step(150);
  assert.equal(f.sectionClosed("habits"), true);
  f.watchSection("tasks", 1, 2, false, 1170);
  f.watchSection("habits", 0, 1, false, 880);
  assert.equal(f.sectionClosed("tasks"), false);
  assert.equal(f.sectionClosed("habits"), false);
});
test("клиент отметил последний повтор раньше синхронизации группы — отсчёт от ответа сервера", () => {
  const f = fixture();
  f.watchSection("habits", 2, 3, true, 880);
  f.watchSection("habits", 3, 3, true, 880);
  f.step(2000);
  assert.equal(f.sectionClosed("habits"), false);
  f.watchSection("habits", 3, 3, false, 1320);
  f.step(1619);
  assert.equal(f.sectionClosed("habits"), false);
  f.step(1);
  assert.equal(f.sectionClosed("habits"), true);
});
test("при отмене отметки или клике по шапке сворачивание прерывается", () => {
  const f = fixture(), tasks = (n) => f.watchSection("tasks", n, 2, false, 1170);
  tasks(1); tasks(2); f.step(1240); f.paintSectionFolds();
  tasks(1);
  assert.equal(f.animations[0].cancelled, true);
  assert.equal(f.timers.size, 0);
  tasks(2);
  f.toggleFold("tasks"); f.toggleFold("tasks");
  tasks(2); f.step(2000);
  assert.equal(f.sectionClosed("tasks"), false);
});
test("план недели, удаление последней строки и пустой раздел не запускают закрытие", () => {
  const f = fixture();
  f.watchSection("tasks", 0, 1, false, 1170);
  f.watchSection("tasks", 1, 1, true, 1170);
  f.watchSection("tasks", 1, 1, false, 1170);
  f.watchSection("habits", 1, 2, false, 880);
  f.watchSection("habits", 1, 1, false, 880);
  f.watchSection("habits", 0, 0, false, 880);
  assert.equal(f.timers.size, 0);
});
test("меньше движения — сразу конечное состояние, ручной выбор сохраняется при смене дня", () => {
  const f = fixture(true);
  f.watchSection("habits", 0, 1, false, 880);
  f.watchSection("habits", 1, 1, false, 880);
  assert.equal(f.sectionClosed("habits"), true);
  assert.equal(f.timers.size, 0);
  f.toggleFold("tasks"); f.resetSectionFolds();
  assert.equal(f.sectionClosed("habits"), false);
  assert.equal(f.sectionClosed("tasks"), true);
});
