// Настоящее управление сценами. Вместо отрисовки — управляемые кадры и список билетов.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../renderer/pranks.js"), "utf8");
const at = (hour = 12) => +new Date(2026, 11, 16, hour);
const gap = 20 * 60_000;

function fixture(roll = 0, storage = new Map()) {
  const handlers = {}, api = {}, pay = {}, stamp = {}, lines = [];
  const node = () => ({
    dataset: {}, children: [], inert: false, classList: { contains: () => false },
    style: {}, animate: () => ({}), querySelectorAll: () => [],
    setAttribute() {}, append(child) { this.children.push(child); },
    remove() { panel.children = panel.children.filter(el => el !== this); },
    matches: s => s.includes("#body"),
  });
  const panel = node(), body = node(), bubble = node(), fixed = node(), maid = node();
  fixed.inert = true;
  panel.append(body);
  panel.append(fixed);
  bubble.hidden = true;
  bubble.classList.contains = name => name === "hidden" && bubble.hidden;
  function show(scene) {
    ctx.scene = scene;
    scene.duration = 10000;
    scene.cleanup = () => ctx.cleanups++;
    scene.say("Начало", "happy");
  }
  const ctx = {
    widgetPranks: api, cfg: { sections: { next: true, tasks: true } }, chatInput: { value: "" },
    data: { day: "2026-12-16", account: 1, tasks: [{ id: 1, title: "Задача" }] },
    state: "idle", Voice: {}, pictures: [], taskDrag: null, taskBinBusy: false, animUntil: 0,
    online: true, collapsed: false, grabbed: false, touring: false, rinaHush: false, lp: null, napping: false,
    ubOn: () => false, bubblefxCalm: () => false, afterBedtime: () => false, obTy: () => true,
    taskIdsShown: [1], doneNow: new Set(), binTasks: new Map(), leavingRows: new Map(), asleep: t => t.sleep, taskSort: list => list,
    performance: { now: () => 0 }, Math: Object.assign(Object.create(Math), { random: () => roll }),
    localStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) },
    document: {
      addEventListener: (name, f) => { handlers[name] = f; },
      createElement: node, querySelectorAll: () => [],
    },
    $: s => ({ "#w": panel, "#bubble": bubble, "#maid": maid, ".prank-pay": pay, ".prank-stamp": stamp })[s],
    requestAnimationFrame: f => { ctx.frame = f; return 1; }, cancelAnimationFrame: () => { ctx.frame = null; },
    say: text => { lines.push(text); bubble.hidden = false; }, hideBubble: () => { bubble.hidden = true; },
    prankBasket: show, prankFish: show, prankClaw: show, prankCat: show, play() {}, boop() {}, cleanups: 0,
  };
  vm.runInNewContext(source, ctx);
  return { ctx, api, panel, body, bubble, fixed, handlers, pay, stamp, lines, storage };
}

test("ровно пять сценок, один бросок на ступень, аквариум только с 10 до 20", () => {
  for (const [step, roll, hour, want] of [
    [4, 0, 12, ""], [5, 0, 12, "claw"], [5, .07999, 12, "claw"], [5, .08, 12, "receipt"],
    [5, .17999, 12, "receipt"], [5, .18, 12, ""], [6, 0, 12, ""],
    [7, 0, 9, ""], [7, 0, 10, "fish"], [7, .04999, 19, "fish"], [7, 0, 20, ""],
    [7, .05, 20, "cat"], [7, .11999, 9, "cat"], [7, .12, 12, ""],
    [9, 0, 12, ""], [10, .05999, 12, "basket"], [10, .06, 12, ""], [11, 0, 12, ""],
  ]) {
    const { api, bubble } = fixture(roll);
    assert.equal(api.start(step, at(hour)), !!want);
    assert.equal(bubble.dataset.prank ?? "", want);
  }
});

test("нет проделок во время сна, ввода, работы и важных сообщений, нет штрафа за пропуск", () => {
  for (const overrides of [
    { afterBedtime: () => true }, { napping: true }, { collapsed: true }, { lp: {} }, { state: "think" },
    { touring: true }, { online: false }, { rinaHush: true }, { ubOn: () => true }, { Voice: { on: true } },
    { chatInput: { value: "Пишу" } }, { cfg: { fx: "quiet" } }, { bubblefxCalm: () => true },
    { taskBinBusy: true }, { taskDrag: {} }, { data: null }, { pictures: [{}] },
  ]) {
    const { ctx, api, storage } = fixture();
    Object.assign(ctx, overrides);
    assert.equal(api.start(7, at()), false, Object.keys(overrides).join());
    assert.equal(storage.size, 0);
  }
  const { ctx, api, bubble } = fixture();
  bubble.hidden = false;
  assert.equal(api.start(7, at()), false);
  bubble.dataset.quip = "1";
  ctx.data.tasks = [];
  ctx.taskIdsShown = [];
  assert.equal(api.start(5, at()), false);
  assert.equal(api.start(10, at()), false);
  assert.equal(api.start(7, at()), true);
});

test("20 минут с запуска даже после перезагрузки. Витрина не запускается сама и не тратит шанс", () => {
  const { api, storage } = fixture();
  assert.equal(api.preview("cat"), false);
  assert.equal(api.start(5, at()), true);
  api.stop();
  const second = fixture(0, storage);
  assert.equal(second.api.start(7, at() + gap - 1), false);
  assert.equal(second.api.start(7, at() + gap), true);
  const preview = fixture();
  preview.ctx.__preview = {};
  assert.equal(preview.api.start(5, at()), false);
  assert.equal(preview.api.preview("other"), false);
  assert.equal(preview.api.preview("cat"), true);
  assert.equal(preview.body.inert, false);
  preview.api.stop();
  assert.equal(preview.api.preview("basket"), true);
  assert.equal(preview.storage.size, 0);
});

test("билеты берутся из открытых задач, максимум пять. После отметки в другом месте старый билет исчезает", () => {
  const { ctx, api, body, fixed, panel } = fixture();
  ctx.data.tasks = Array.from({ length: 10 }, (_, i) => ({ id: i, title: "Дело " + i }));
  ctx.doneNow.add(0);
  ctx.binTasks.set(1, {});
  ctx.data.tasks[2].status = "done";
  ctx.data.tasks[3].sleep = true;
  const before = JSON.stringify(ctx.data);
  assert.equal(api.start(5, at()), true);
  assert.deepEqual(Array.from(ctx.scene.tasks, t => t.id), [4, 5, 6, 7, 8]);
  assert.equal(body.inert, true);
  assert.equal(JSON.stringify(ctx.data), before);
  ctx.data = JSON.parse(before);
  ctx.frame(20);
  assert.equal(api.active, true);
  ctx.data = { ...ctx.data, tasks: ctx.data.tasks.filter(t => t.id !== 5) };
  ctx.frame(40);
  api.stop();
  assert.equal(ctx.cleanups, 1);
  assert.equal(panel.children.length, 2);
  assert.equal(body.inert, false);
  assert.equal(fixed.inert, true);
  assert.equal(ctx.frame, null);
  assert.equal(ctx.data.tasks.some(t => t.id === 5), false);
});

test("корзина сохраняет дела при отмене, истечении времени и смене данных", () => {
  for (const reason of ["timeout", "Escape", "day", "account", "rename", "collapse", "visibility"]) {
    const { api, ctx, handlers } = fixture();
    Object.freeze(ctx.data.tasks[0]);
    Object.freeze(ctx.data.tasks);
    assert.equal(api.start(10, at()), true);
    assert.equal(ctx.scene.counts.tasks, 1);
    if (reason === "Escape") handlers.keydown({ key: "Escape", preventDefault() {} });
    if (reason === "visibility") { ctx.document.hidden = true; handlers.visibilitychange(); }
    if (reason === "collapse") ctx.collapsed = true;
    if (reason === "day") ctx.data.day = "2026-12-17";
    if (reason === "account") ctx.data.account++;
    if (reason === "rename") ctx.data = { ...ctx.data, tasks: [{ id: 1, title: "Изменили" }] };
    ctx.frame?.(reason === "timeout" ? 10000 : 100);
    assert.equal(api.active, false, reason);
    assert.equal(ctx.data.tasks[0].title, reason === "rename" ? "Изменили" : "Задача");
  }
});

test("один чек на серию, три поглаживания оплачивают, без внимания долг прощается", () => {
  for (const payNow of [true, false]) {
    const { ctx, api, pay, stamp } = fixture(.09);
    assert.equal(api.start(5, at()), true);
    assert.equal(api.touch(), true);
    assert.match(pay.textContent, /0\/3/);
    ctx.frame(1100);
    if (payNow) { api.touch(); pay.onclick(); api.touch(); }
    ctx.frame(8900);
    assert.equal(stamp.textContent, payNow ? "ОПЛАЧЕНО" : "ПРОЩЕНО");
    ctx.frame(10800);
    assert.equal(api.touch(), false);
  }
});
