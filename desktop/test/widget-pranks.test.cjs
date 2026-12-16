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
    getBoundingClientRect: () => ({ left: 80, top: 350, width: 140, height: 150 }),
    setAttribute() {}, append(child) { this.children.push(child); child.parentElement = this; },
    remove() { const p = this.parentElement; p.children = p.children.filter(el => el !== this); },
    matches: s => s.includes("#body"),
  });
  const panel = node(), body = node(), bubble = node(), fixed = node(), maid = node(), miniInput = { value: "" };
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
    dayNapUntil: 0, miniPlanId: null, autoOpened: false, refolds: 0,
    openForMessage() { ctx.autoOpened = true; ctx.collapsed = false; },
    refoldLater() { if (ctx.autoOpened) ctx.refolds++; },
    ubOn: () => false, bubblefxCalm: () => false, afterBedtime: () => false, obTy: () => true,
    taskIdsShown: [1], doneNow: new Set(), binTasks: new Map(), leavingRows: new Map(), asleep: t => t.sleep, taskSort: list => list,
    performance: { now: () => 0 }, Math: Object.assign(Object.create(Math), { random: () => roll }),
    localStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) },
    document: {
      addEventListener: (name, f) => { handlers[name] = f; },
      body: node(), createElement: node, querySelectorAll: () => [],
    },
    $: s => ({ "#w": panel, "#bubble": bubble, "#maid": maid, "#miniInput": miniInput, ".prank-pay": pay, ".prank-stamp": stamp })[s],
    requestAnimationFrame: f => { ctx.frame = f; return 1; }, cancelAnimationFrame: () => { ctx.frame = null; },
    say: text => { lines.push(text); bubble.hidden = false; }, hideBubble: () => { bubble.hidden = true; },
    prankBasket: show, prankFish: show, prankClaw: show, prankCat: show, play() {}, boop() {}, cleanups: 0,
  };
  vm.runInNewContext(source, ctx);
  return { ctx, api, panel, body, bubble, fixed, handlers, pay, stamp, lines, storage };
}

test("ровно пять сценок, один бросок на ступень, аквариум только с 10 до 20", () => {
  for (const [step, roll, hour, want] of [
    [4, 0, 12, ""], [5, 0, 12, "claw"], [5, .09999, 12, "claw"], [5, .10, 12, "receipt"],
    [5, .19999, 12, "receipt"], [5, .20, 12, ""], [6, 0, 12, ""],
    [7, 0, 9, ""], [7, 0, 10, "fish"], [7, .09999, 19, "fish"], [7, 0, 20, ""],
    [7, .10, 20, "cat"], [7, .19999, 9, "cat"], [7, .20, 12, ""],
    [9, 0, 12, ""], [10, .09999, 12, "basket"], [10, .10, 12, ""], [11, 0, 12, ""],
  ]) {
    const { api, bubble } = fixture(roll);
    assert.equal(api.start(step, at(hour)), !!want);
    assert.equal(bubble.dataset.prank ?? "", want);
  }
});

test("ночью на десятом тычке с делами 15 % для корзины. Остальные шансы и время аквариума прежние", () => {
  for (const [step, roll, want] of [
    [5, .0999, "claw"], [5, .10, "receipt"], [5, .20, ""],
    [7, 0, ""], [7, .10, "cat"], [7, .20, ""],
    [10, .10, "basket"], [10, .14999, "basket"], [10, .15, ""],
  ]) {
    const { ctx, api, bubble, storage } = fixture(roll);
    ctx.afterBedtime = t => t.getHours() === 2;
    ctx.state = "sleep";
    ctx.napping = true;
    assert.equal(api.start(step, at(2)), !!want);
    assert.equal(bubble.dataset.prank ?? "", want);
    assert.equal(storage.has("maid.prankAt"), !!want);
    if (!want) continue;
    ctx.frame(500);
    assert.equal(api.active, true);
    if (want === "basket") assert.equal(ctx.scene.night, true);
    api.stop();
    assert.equal(ctx.state, "sleep");
    assert.equal(ctx.napping, true);
    assert.equal(api.start(step, at(2) + gap - 1), false);
  }
});

test("раскрываем карточку только для выбранной сцены, не прерываем ввод и просмотр планов", () => {
  for (const block of ["", "roll", "empty", "draft", "plans", "notice", "nap", "think"]) {
    const { ctx, api, panel, bubble, storage } = fixture(block === "roll" ? .2 : .13);
    ctx.collapsed = true;
    panel.classList.contains = name => name === "hidden" && ctx.collapsed;
    ctx.napping = true;
    ctx.state = "sleep";
    ctx.afterBedtime = () => true;
    if (block === "empty") ctx.taskIdsShown = [];
    if (block === "draft") ctx.$("#miniInput").value = "Черновик";
    if (block === "plans") ctx.miniPlanId = 3;
    if (block === "notice") bubble.hidden = false;
    if (block === "nap") ctx.dayNapUntil = at(3);
    if (block === "think") ctx.state = "think";
    assert.equal(api.start(10, at(2)), !block, block);
    assert.equal(ctx.collapsed, !!block, block);
    assert.equal(storage.has("maid.prankAt"), !block, block);
    assert.equal(ctx.document.body.children.length, block ? 0 : 1);
    api.stop();
    assert.equal(ctx.document.body.children.length, 0);
    assert.equal(ctx.refolds, block ? 0 : 1);
  }
});

test("возврат к карточке дожидается финала и не зависит от курсора на месте прежней головы", () => {
  const { ctx, api, panel, bubble } = fixture(.13);
  const src = fs.readFileSync(path.join(__dirname, "../renderer/bubble.js"), "utf8");
  let again;
  Object.assign(ctx, {
    collapsed: true, outbox: [], amendHeld: () => false, sleepAskHeld: () => false,
    setTimeout: f => { again = f; }, clearTimeout: () => { again = null; },
    foldAnimated: on => { ctx.collapsed = on; },
  });
  panel.matches = s => s === ":hover";
  vm.runInNewContext(src.slice(src.indexOf("let refoldTimer"), src.indexOf("// Взялись за панель")), ctx);
  assert.equal(api.start(10, at(2)), false);
  ctx.afterBedtime = () => true;
  assert.equal(api.start(10, at(2)), true);
  bubble.hidden = true;
  ctx.refoldLater();
  again();
  assert.equal(ctx.collapsed, false);
  api.stop();
  again();
  assert.equal(ctx.collapsed, true);
  ctx.openForMessage();
  ctx.refoldLater();
  again();
  assert.equal(ctx.collapsed, false, "для обычного сообщения наведение сохраняет панель");
});

test("быстрые тычки по прежнему месту головы не попадают в задачи под котом", () => {
  const { ctx, api } = fixture(.11);
  ctx.collapsed = true;
  assert.equal(api.start(7, at()), true);
  const guard = ctx.document.body.children[0];
  assert.equal(guard.style.top, "350px");
  ctx.frame(700);
  guard.onpointerdown();
  ctx.frame(920);
  assert.equal(ctx.document.body.children.length, 1);
  ctx.frame(1200);
  assert.equal(ctx.document.body.children.length, 0);
  assert.equal(api.active, true);
  api.stop();
});

test("нет проделок во время дневного сна, ввода, работы и важных сообщений, нет штрафа за пропуск", () => {
  for (const overrides of [
    { state: "sleep", napping: true }, { napping: true }, { lp: {} }, { state: "think" },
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
  assert.equal(preview.ctx.scene.night, false);
  preview.api.stop();
  assert.equal(preview.api.preview("basket", true), true);
  assert.equal(preview.ctx.scene.night, true);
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
    const { ctx, api, pay, stamp } = fixture(.15);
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
