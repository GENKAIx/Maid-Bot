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
  function animate(frames, opts) {
    const animation = { frames, opts, cancel() { this.cancelled = true; } };
    animations.push(animation);
    return animation;
  }
  const list = {
    offsetHeight: 128, classList: { add() {} }, animate,
    getBoundingClientRect: () => ({ top: 210 }),
  };
  const head = {
    nextElementSibling: list, parentElement: { style: {} }, querySelector: () => ({ animate }),
    getBoundingClientRect: () => ({ top: 184 }),
  };
  const body = {
    scrollTop: 0, offsetHeight: 200, clientHeight: 200, querySelector: () => head,
    getBoundingClientRect: () => ({ height: 200, bottom: 300 }),
  };
  const ctx = vm.createContext({
    folded: {}, render() {}, saveFolded() {}, performance: { now: () => time },
    matchMedia: () => ({ matches: reduced }),
    $: () => body,
    setTimeout(fn, delay) { timers.set(fn, time + delay); return fn; },
    clearTimeout(id) { timers.delete(id); },
  });
  vm.runInContext(source + "\nthis.api = { sectionCount, sectionClosed, watchSection, toggleFold, resetSectionFolds, cancelSectionFold, paintSectionFolds };", ctx);
  return {
    ...ctx.api, timers, folded: ctx.folded, animations, body, head, list,
    step(ms) {
      time += ms;
      for (const [fn, at] of timers) if (at <= time) { timers.delete(fn); fn(); }
    },
  };
}
test("заголовки — только числа, мятный цвет при полном выполнении", () => {
  const f = fixture();
  assert.equal(f.sectionCount(0, 0), "");
  assert.equal(f.sectionCount(0, 1), '<span class="section-count">0/1</span>');
  assert.equal(f.sectionCount(1, 4), '<span class="section-count">1/4</span>');
  assert.equal(f.sectionCount(6, 6), '<span class="section-count full">6/6</span>');
});
test("счёт прижат вправо, а всплывающая единица помещается слева от него", () => {
  const css = fs.readFileSync(path.join(__dirname, "../renderer/style.css"), "utf8");
  assert.match(css, /\.fold-t \{[^}]*flex: 1;/);
  assert.match(css, /\.fold-t \.section-count \{ margin-left: auto;/);
  assert.match(css, /\.done-count\.bump::after \{[^}]*right: 100%;/);
});
test("оба заголовка — список и шеврон движутся вместе, после опроса и повторного клика продолжают с того же места", () => {
  for (const key of ["habits", "tasks"]) {
    const f = fixture();
    const refresh = () => { f.watchSection(key, 0, 5, false, 880); f.paintSectionFolds(); };
    refresh();
    f.toggleFold(key); refresh();
    const [list, icon] = f.animations;
    assert.equal(f.sectionClosed(key), true);
    assert.equal(f.list.inert, true);
    assert.equal(list.opts.duration, 260);
    assert.equal(list.opts.delay, 0);
    assert.equal(list.opts.direction, "normal");
    assert.equal(list.frames[0].height, key === "habits" ? "128px" : "90px");
    assert.equal(list.frames[1].height, "0px");
    assert.equal(list.frames[1].opacity, .18);
    assert.equal(icon.frames[1].transform, "rotate(-90deg)");
    assert.deepEqual(icon.opts, list.opts);
    f.step(90); refresh();
    assert.equal(f.animations[2].currentTime, 90);
    assert.equal(f.animations[3].currentTime, 90);
    f.toggleFold(key); refresh();
    assert.equal(f.animations[2].cancelled, true);
    assert.equal(f.animations[3].cancelled, true);
    assert.equal(f.list.inert, false);
    for (const a of f.animations.slice(4)) {
      assert.equal(a.currentTime, 170);
      assert.equal(a.opts.direction, "reverse");
      assert.equal(a.opts.duration, 260);
      assert.equal(a.opts.easing, list.opts.easing);
    }
    f.step(89);
    assert.equal(f.timers.size, 1);
    f.step(1);
    assert.equal(f.timers.size, 0);
    assert.equal(f.folded[key], false);
  }
});
test("заголовок задач остаётся на месте при сворачивании прокрученного списка", () => {
  const f = fixture();
  f.body.scrollTop = 80;
  f.watchSection("tasks", 0, 25, false, 1170);
  f.toggleFold("tasks"); f.paintSectionFolds();
  assert.equal(f.head.parentElement.style.minHeight, "116px");
  f.step(260);
  f.head.parentElement.style = {};
  f.paintSectionFolds();
  assert.equal(f.head.parentElement.style.minHeight, "116px");
  f.toggleFold("tasks"); f.step(260);
  f.head.parentElement.style = {};
  f.paintSectionFolds();
  assert.equal(f.head.parentElement.style.minHeight, undefined);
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
  assert.equal(f.animations[0].opts.duration, 260);
  f.step(189);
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
  f.step(1430);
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
  f.step(1579);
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
  f.watchSection("tasks", 0, 1, false, 1170);
  f.toggleFold("tasks"); f.paintSectionFolds();
  assert.equal(f.animations.length, 0);
  assert.equal(f.timers.size, 0);
  f.resetSectionFolds();
  assert.equal(f.sectionClosed("habits"), false);
  assert.equal(f.sectionClosed("tasks"), true);
});
