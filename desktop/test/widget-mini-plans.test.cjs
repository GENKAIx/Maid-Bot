// Ручной ящик «Планы» свёрнутого виджета. Проверяем выбор по id, отсутствие таймера и возврат к автоящику.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const read = (file) => fs.readFileSync(path.join(__dirname, "../renderer", file), "utf8");
const clock = read("clock.js");
const fn = (src, name) => src.match(new RegExp(`\\nfunction ${name}\\([^]*?\\n\\}`))[0];
const code = [
  fn(read("widget.js"), "toggleMiniPlans"), fn(read("bubble.js"), "openForMessage"),
  ...["syncMiniPlanLinks", "showClock", "hideClock", "hideClockLater"].map((n) => fn(clock, n)),
].join("\n");

function setup() {
  const day = "2026-12-13";
  const events = [10, 11].map((id) => ({ id, date_iso: day, time: "15:00", title: "Одинаковые названия" }));
  const buttons = events.map((e) => ({
    dataset: { miniOpen: String(e.id) },
    setAttribute(k, v) { this[k] = v; }, toggleAttribute(k, v) { this[k] = v; },
  }));
  const timers = new Map(), spots = [];
  const classes = new Set(["hidden"]);
  const box = { classList: {
    add: (k) => classes.add(k), remove: (k) => classes.delete(k),
    toggle: (k, on) => on ? classes.add(k) : classes.delete(k), contains: (k) => classes.has(k),
  } };
  const ctx = {
    data: { day, events }, collapsed: true, cfg: { clock: "list" }, clockDay: null, miniPlanId: null,
    Voice: { on: false }, micAction: "",
    clockHideTimer: 0, clockHover: false, CLOCK_SHOWN: 12000, FLY_SHOWN: 2000, DRAWER_SHOWN: 2000, lp: null, lpFoldBack: false, bin: null, binHideTimer: 0,
    planDone: new Map(), doneTimers: new Map(), dateUndo: new Map(), maid: {}, document: { querySelectorAll: () => buttons },
    $: () => box, lpBlocksPlans: () => Boolean(ctx.lp), lpClose: ({ quiet }) => { assert(quiet); ctx.lp = null; },
    loudGone: () => false, stampEdits: () => 0, ejectGone: () => 0, checkGone: () => 0, clashCards: () => 0,
    syncDrawer() {}, loadFar() {}, planClockDraw() {}, dropCarry() {}, closePlanMenu() {}, stopFly() {},
    spotCard: (sel) => spots.push(sel), foldAnimated: (on) => { ctx.collapsed = on; }, refoldTimer: 0,
    setTimeout: (callback, ms) => { timers.set(callback, ms); return callback; },
    clearTimeout: (k) => timers.delete(k),
  };
  vm.runInNewContext(code, ctx);
  return { ctx, timers, spots, buttons, classes };
}

test("ответ на предыдущее сообщение не раскрывает карточку во время записи", () => {
  const { ctx } = setup();
  ctx.micAction = "start";
  ctx.openForMessage();
  assert.ok(ctx.collapsed);
  ctx.micAction = "";
  ctx.Voice.on = true;
  ctx.openForMessage();
  assert.ok(ctx.collapsed);
  ctx.Voice.on = false;
  ctx.openForMessage();
  assert.ok(!ctx.collapsed);
});

test("планы снизу: переключение, подсветка после быстрого выбора, повторный щелчок, автоматический показ", () => {
  const { ctx, timers, spots, buttons, classes } = setup();
  ctx.lp = { folded: true, manual: true };
  ctx.toggleMiniPlans(10);
  assert(!ctx.lp && classes.has("mini-manual") && !classes.has("hidden"));
  assert.equal(buttons[0]["aria-expanded"], "true");
  ctx.toggleMiniPlans(11);
  ctx.hideClockLater();
  ctx.openForMessage();
  assert(ctx.collapsed);
  assert.deepEqual(buttons.map((b) => b["aria-expanded"]), ["false", "true"]);
  assert.deepEqual([...timers.values()], [220, 220]);
  for (const fn of timers.keys()) fn();
  assert.deepEqual(spots, ['[data-id="11"]']);
  ctx.toggleMiniPlans(11);
  assert(!classes.has("mini-manual") && classes.has("hidden"));
  assert.equal(buttons[1]["aria-expanded"], "false");
  assert.equal(ctx.miniPlanId, null);
  ctx.showClock(ctx.data.day, { fresh: [10] });
  assert(!classes.has("mini-manual") && !classes.has("hidden"));
  assert.equal(timers.get(ctx.clockHideTimer), 2000);
});

test("у верхнего края заново измеряем карточку до показа списка", () => {
  const { ctx, classes } = setup();
  classes.add("down");
  let measured = false;
  ctx.syncLift = () => {
    assert(classes.has("mini-manual") && !classes.has("hidden"));
    measured = true;
  };
  ctx.toggleMiniPlans(10);
  assert(measured);
});

test("ручной список прокручивается к делу без повторной вспышки, обычный сохраняет её", () => {
  const calls = [];
  const row = {
    scrollIntoView: ({ block }) => calls.push(block),
    classList: { add: (name) => calls.push(name), remove() {} },
  };
  const ctx = { miniPlanId: 10, $: () => ({ querySelector: () => row }), setTimeout() {} };
  vm.runInNewContext(fn(clock, "spotCard"), ctx);
  ctx.spotCard('[data-id="10"]');
  assert.deepEqual(calls, ["nearest"]);
  ctx.miniPlanId = null;
  ctx.spotCard('[data-id="10"]');
  assert.deepEqual(calls, ["nearest", "nearest", "spot"]);
});

test("под свёрнутой карточкой при просмотре планов скрыт ввод, прокрутка не сдвигает отметки", () => {
  const css = read("style.css");
  assert.match(css, /\.stage\.folded:not\(\.alarm-open\):not\(:has\(#planClock\.mini-manual\)\)[^{]+\{ --mini-ask-display: flex; --mini-reserve: 30px;/);
  assert.match(css, /#planClock\.mini-manual \.pl-list \{[^}]*scrollbar-gutter: stable;[^}]*margin-right: -4px;/);
  assert.match(css, /\.mini-manual \.pl-card\[aria-current="true"\] \{ background: linear-gradient\(/);
});

test("список дня в обеих панелях отделяет дела без часа только от последнего плана со временем", () => {
  const box = { style: {}, parentElement: { clientHeight: 760 }, querySelectorAll: () => [] };
  const ctx = {
    data: { day: "2026-12-13" }, clockDay: "2026-12-13", $: () => null,
    clockGone: [], clockFresh: new Set(), planDone: new Map(), taskDone: new Map(), clockEdits: new Map(),
    foldFly: null, miniPlanId: null, NO_END_MIN: 30, UNTIMED_COLOR: "", datesOf: () => [], layout: () => [],
    minutesOf: (s) => s ? Number(s.slice(0, 2)) * 60 : null, planLabel: (e) => e.title, esc: String,
    headHtml: () => "", dayStrip: () => "", colorOf: () => "", leaving: () => "", planWord: () => "", taskWord: () => "",
  };
  vm.runInNewContext(fn(clock, "drawPlanList"), ctx);
  const a = { id: 1, title: "Утро", time: "09:00" }, b = { id: 2, title: "Вечер", time: "19:00" };
  const c = { id: 3, title: "Заказ", time: null }, task = { id: 4, title: "Страховка" };
  function render(plans, tasks) {
    ctx.plansOf = () => plans;
    ctx.tasksOn = () => tasks;
    ctx.drawPlanList(box);
    assert.doesNotMatch(box.innerHTML, /Без времени|pl-sect/);
    assert.match(box.innerHTML, /pl-add-row/);
    // Плюс после id обозначает добавочный отступ под этой карточкой.
    return [...box.innerHTML.matchAll(/<li class="(pl-card[^"]*)" data-(?:id|task)="(\d+)"/g)]
      .map(([, cls, id]) => id + (cls.includes("pl-before-loose") ? "+" : ""));
  }
  for (const collapsed of [true, false]) {
    ctx.collapsed = collapsed;
    assert.deepEqual(render([b, c, a], [task]), ["1", "2+", "4", "3"]);
    assert.deepEqual(render([a], [task]), ["1+", "4"]);
    assert.deepEqual(render([a, c], []), ["1+", "3"]);
    assert.deepEqual(render([b, a], []), ["1", "2"]);
    assert.deepEqual(render([c], [task]), ["4", "3"]);
    assert.deepEqual(render([], []), []);
  }
  const css = read("style.css");
  const gap = css.match(/\n\.pl-list \{[^}]*\bgap: (\d+)px/)?.[1];
  const extra = css.match(/\n\.pl-before-loose \{[^}]*margin-bottom: (\d+)px/)?.[1];
  assert.equal(Number(gap) + Number(extra), 12);
});

test("старая плашка и отключённые планы не открывают ящик", () => {
  for (const patch of [{ status: "done" }, { id: 8 }, { time: null }, { date_iso: "2026-12-14" }]) {
    const { ctx, classes } = setup();
    Object.assign(ctx.data.events[0], patch);
    ctx.toggleMiniPlans(10);
    assert(classes.has("hidden"));
  }
  const { ctx, classes, buttons } = setup();
  ctx.cfg.clock = "off";
  ctx.syncMiniPlanLinks();
  ctx.toggleMiniPlans(10);
  assert(classes.has("hidden") && buttons.every(b => b.disabled));
});
