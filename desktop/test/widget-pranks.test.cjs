// Настоящее управление сценами. Вместо отрисовки — управляемые кадры и список билетов.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const renderer = name => fs.readFileSync(path.join(__dirname, "../renderer", name + ".js"), "utf8");
const source = renderer("pranks");
const at = (hour = 12) => +new Date(2026, 11, 16, hour);
const gap = 20 * 60_000;

function fixture(roll = 0, storage = new Map(), preload = "") {
  const handlers = {}, api = {}, pay = {}, stamp = {}, lines = [];
  const node = () => ({
    dataset: {}, children: [], inert: false, classList: { contains: () => false, add() {}, toggle() {} },
    isConnected: true, clientWidth: 324, clientHeight: 600, offsetTop: 0, offsetHeight: 60,
    parts: {}, querySelector(s) {
      if (s.startsWith(".tin-") && !this.innerHTML.includes(s.slice(1))) return null;
      return this.parts[s] ??= node();
    },
    style: {}, animate: () => ({}), querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 80, top: 350, width: 140, height: 150 }),
    setAttribute() {}, append(...items) { for (const child of items) { this.children.push(child); child.parentElement = this; } },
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
    state: "idle", Voice: {}, micAction: "", pictures: [], taskDrag: null, taskBinBusy: false, animUntil: 0,
    online: true, collapsed: false, touring: false, rinaHush: false, lp: null, napping: false,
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
  vm.runInNewContext(preload + source, ctx);
  return { ctx, api, panel, body, bubble, fixed, handlers, pay, stamp, lines, storage };
}

// Обычная серия заканчивается на первой сценке или десятом тычке.
function series(api, now) {
  for (let step = 1; step <= 10; step++) {
    if (api.start(step, now)) return step;
  }
  return 0;
}

test("корзина учитывает все одновременные планы, включая скрытые под «Ещё»", () => {
  const { ctx, api } = fixture(.45);
  ctx.data.tasks = [];
  ctx.taskIdsShown = [];
  const find = ctx.$;
  ctx.$ = s => s === "#next:not(.hidden) .plan-group" ? { dataset: { count: "5" } } : find(s);
  assert.equal(series(api, at()), 10);
  assert.equal(ctx.scene.counts.plans, 5);
  api.stop();
});

test("один розыгрыш на 5-м тычке, активируется только выбранная ступень", () => {
  for (const [hour, roll, step, want] of [
    [12, 0, 5, "claw"], [12, .09999, 5, "claw"], [12, .10, 5, "receipt"],
    [10, .20, 7, "fish"], [19, .29999, 7, "fish"], [12, .30, 7, "cat"],
    [12, .40, 10, "basket"], [20, .30, 7, "cat"], [21, .39999, 7, "cat"],
    [2, .34999, 7, "cat"], [2, .35, 10, "basket"], [2, .49999, 10, "basket"],
    [12, .50, 0, ""], [21, .50, 0, ""], [2, .99999, 0, ""],
  ]) {
    const { ctx, api, bubble, storage } = fixture();
    ctx.afterBedtime = t => t.getHours() === 2;
    if (hour === 2) { ctx.state = "sleep"; ctx.napping = true; }
    let draws = 0;
    ctx.Math.random = () => { draws++; return roll; };
    assert.equal(series(api, at(hour)), step);
    assert.equal(draws, 1);
    assert.equal(bubble.dataset.prank ?? "", want);
    assert.equal(storage.has("maid.prankAt"), !!want);
    if (!want) continue;
    ctx.frame(500);
    assert.equal(api.active, true);
    if (want === "basket") assert.equal(ctx.scene.night, hour === 2);
    api.stop();
    assert.equal(ctx.napping, hour === 2);
    assert.equal(series(api, at(hour) + gap - 1), 0);
    assert.equal(draws, 1, "во время паузы повторного розыгрыша нет");
  }
});

test("ровно 50 % полных серий днём, вечером и ночью, в том числе без задач и с пустым виджетом", () => {
  // 120 равных интервалов делят без остатка и 40 % на три части, и ночные 35 % на три.
  for (const [hour, items, expected] of [
    [12, "tasks", { claw: 12, receipt: 12, fish: 12, cat: 12, basket: 12 }],
    [21, "tasks", { claw: 16, receipt: 16, cat: 16, basket: 12 }],
    [2, "tasks", { claw: 14, receipt: 14, cat: 14, basket: 18 }],
    [12, "plans", { receipt: 16, fish: 16, cat: 16, basket: 12 }],
    [21, "plans", { receipt: 24, cat: 24, basket: 12 }],
    [2, "plans", { receipt: 21, cat: 21, basket: 18 }],
    [12, "empty", { receipt: 20, fish: 20, cat: 20 }],
    [21, "empty", { receipt: 30, cat: 30 }],
    [2, "empty", { receipt: 30, cat: 30 }],
  ]) {
    const hits = {};
    for (let i = 0; i < 120; i++) {
      const { ctx, api, bubble } = fixture((i + .5) / 120);
      ctx.afterBedtime = () => hour === 2;
      if (items !== "tasks") { ctx.data.tasks = []; ctx.taskIdsShown = []; }
      if (items === "plans") ctx.document.querySelectorAll = s => s.includes(".soon-plan") ? [{}] : [];
      series(api, at(hour));
      const key = bubble.dataset.prank ?? "none";
      hits[key] = (hits[key] ?? 0) + 1;
    }
    assert.deepEqual(hits, { ...expected, none: 60 }, hour + " / " + items);
  }
});

test("прерванная серия не переносится, смена дня, аккаунта или исчезновение дел отменяет корзину", () => {
  for (const reason of ["pause", "day", "account", "empty", "stop"]) {
    const { ctx, api, storage } = fixture(.43);
    assert.equal(api.start(5, at()), false);
    if (reason === "pause") { api.start(1, at()); ctx.Math.random = () => .8; api.start(5, at()); }
    if (reason === "day") ctx.data.day = "2026-12-17";
    if (reason === "account") ctx.data.account++;
    if (reason === "empty") ctx.taskIdsShown = [];
    if (reason === "stop") api.stop();
    assert.equal(api.start(10, at()), false, reason);
    assert.equal(storage.size, 0);
  }
  const { api, bubble } = fixture(.21);
  assert.equal(api.start(5, at(20) - 500), false);
  assert.equal(api.start(7, at(20)), true);
  assert.equal(bubble.dataset.prank, "cat", "после 20:00 вместо аквариума появляется кот");
});

test("раскрываем карточку только для выбранной сцены, не прерываем ввод и просмотр планов", () => {
  for (const block of ["", "roll", "draft", "plans", "notice", "nap", "think"]) {
    const { ctx, api, panel, bubble, storage } = fixture(block === "roll" ? .5 : .38);
    ctx.collapsed = true;
    panel.classList.contains = name => name === "hidden" && ctx.collapsed;
    ctx.napping = true;
    ctx.state = "sleep";
    ctx.afterBedtime = () => true;
    if (block === "draft") ctx.$("#miniInput").value = "Черновик";
    if (block === "plans") ctx.miniPlanId = 3;
    if (block === "notice") bubble.hidden = false;
    if (block === "nap") ctx.dayNapUntil = at(3);
    if (block === "think") ctx.state = "think";
    assert.equal(series(api, at(2)), block ? 0 : 10, block);
    assert.equal(ctx.collapsed, !!block, block);
    assert.equal(storage.has("maid.prankAt"), !block, block);
    assert.equal(ctx.document.body.children.length, block ? 0 : 1);
    api.stop();
    assert.equal(ctx.document.body.children.length, 0);
    assert.equal(ctx.refolds, block ? 0 : 1);
  }
});

test("возврат к карточке дожидается финала и не зависит от курсора на месте прежней головы", () => {
  const { ctx, api, panel, bubble } = fixture(.38);
  const src = fs.readFileSync(path.join(__dirname, "../renderer/bubble.js"), "utf8");
  let again;
  Object.assign(ctx, {
    collapsed: true, outbox: [], amendHeld: () => false, sleepAskHeld: () => false,
    setTimeout: f => { again = f; }, clearTimeout: () => { again = null; },
    foldAnimated: on => { ctx.collapsed = on; },
  });
  panel.matches = s => s === ":hover";
  vm.runInNewContext(src.slice(src.indexOf("let refoldTimer"), src.indexOf("// Взялись за панель")), ctx);
  ctx.afterBedtime = () => true;
  assert.equal(series(api, at(2)), 10);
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
  const { ctx, api } = fixture(.31);
  ctx.collapsed = true;
  assert.equal(series(api, at()), 7);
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
    assert.equal(series(api, at()), 0, Object.keys(overrides).join());
    assert.equal(api.sulkBasket(at()), false, Object.keys(overrides).join());
    assert.equal(storage.size, 0);
  }
  const { ctx, api, bubble } = fixture();
  bubble.hidden = false;
  assert.equal(series(api, at()), 0);
  assert.equal(api.sulkBasket(at()), false, "обида не перекрывает напоминание");
  bubble.dataset.quip = "1";
  ctx.data.tasks = [];
  ctx.taskIdsShown = [];
  assert.equal(series(api, at()), 5);
  assert.equal(bubble.dataset.prank, "receipt");
});

test("корзина за обиду работает без розыгрыша даже в паузу и с пустым списком", () => {
  for (const night of [false, true]) {
    const now = at(night ? 2 : 12);
    const { ctx, api, storage, bubble } = fixture(0, new Map([["maid.prankAt", String(now - 1000)]]));
    ctx.afterBedtime = () => night;
    if (night) {
      ctx.napping = true;
      ctx.state = "sleep";
      ctx.collapsed = true;
      ctx.data.tasks = [];
      ctx.taskIdsShown = [];
    }
    const before = JSON.stringify(ctx.data);
    ctx.Math.random = () => assert.fail("для обиды шанс не разыгрывается");
    assert.equal(series(api, now), 0);
    assert.equal(api.sulkBasket(now), true);
    assert.equal(bubble.dataset.prank, "basket");
    assert.equal(ctx.scene.night, night);
    assert.equal(ctx.collapsed, false);
    assert.equal(ctx.scene.counts.tasks, night ? 0 : 1);
    assert.equal(api.sulkBasket(now + 1), false, "пока идёт сценка, вторая не начинается");
    api.stop();
    assert.equal(JSON.stringify(ctx.data), before);
    assert.equal(storage.get("maid.prankAt"), String(now));
    assert.equal(series(api, now + gap - 1), 0, "новая пауза для случайных сценок");
  }
});

test("20 минут с запуска даже после перезагрузки. Витрина не запускается сама и не тратит шанс", () => {
  const { api, storage } = fixture();
  assert.equal(api.preview("cat"), false);
  assert.equal(api.start(5, at()), true);
  api.stop();
  const second = fixture(.28, storage);
  assert.equal(series(second.api, at() + gap - 1), 0);
  assert.equal(series(second.api, at() + gap), 7);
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
    const { api, ctx, handlers } = fixture(.45);
    Object.freeze(ctx.data.tasks[0]);
    Object.freeze(ctx.data.tasks);
    assert.equal(series(api, at()), 10);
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

test("при возврате дел первый тычок или поглаживание сразу получает обычную реакцию", () => {
  const basket = renderer("prankbasket");
  const gestures = renderer("fun") + "\n" + renderer("album");
  for (const manual of [true, false]) for (const gesture of ["poke", "pet", "wait"]) {
    const { ctx, api, panel, body, bubble, lines } = fixture(0, new Map(), basket);
    Object.assign(ctx, {
      collapsed: true, plural: (_, one) => one, setInterval() {}, popTone() {}, react() {},
      napWokeAt: 0, moodUntil: 0, line: k => k, lineItem: k => ({ t: k }), rinaOn: () => false,
    });
    vm.runInNewContext(gestures, ctx);
    ctx.boop = () => {};
    assert.equal(api.sulkBasket(at()), true);
    ctx.frame(5000);
    const root = panel.children.at(-1);
    const before = lines.length;
    ctx.poke();
    assert.equal(lines.length, before, "пока идёт отсчёт, сценка остаётся");
    const end = manual ? 5000 : 9800;
    if (manual) root.children.find(el => el.className === "tinText").querySelector(".tin-return").onclick();
    // Поглаживание во время полёта, тычок сразу после исчезновения корзины.
    ctx.frame(end + (gesture === "pet" ? 900 : 2350));
    assert.equal(api.active, true);
    const finish = ctx.frame;
    if (gesture === "wait") finish(end + 2700);
    else ctx[gesture]();
    assert.equal(api.active, false);
    assert.equal(body.inert, false);
    assert.equal(ctx.frame, null);
    assert.equal(bubble.dataset.prank, undefined);
    assert.equal(bubble.hidden, false);
    finish(end + 2700);
    assert.equal(lines.at(-1), gesture === "wait" ? "Всё на месте. Даже сроки!" : gesture);
    assert.equal(ctx.refolds, 1, "закрываем сценку один раз");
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
