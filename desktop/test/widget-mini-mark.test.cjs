// Быстрая отметка из свёрнутого виджета. Используем настоящие miniPlan, обработчики mini.js и setPlanStatus.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const read = (file) => fs.readFileSync(path.join(__dirname, "../renderer", file), "utf8");
const logic = [
  read("bubbleview.js").match(/function miniPlan\(\)[^]*?\n\}/)[0],
  read("clock.js").match(/async function setPlanStatus\([^]*?\n\}/)[0],
  read("mini.js"),
].join("\n");

function setup() {
  const day = "2026-12-13";
  const event = { id: 8, title: "Обновить лимиты", date_iso: day, time: "01:00", end_time: null, status: "active" };
  const handlers = {}, calls = [], errors = [];
  const undo = { hidden: true };
  const btn = { dataset: { miniDone: "8", slot: day + " 01:00 " } };
  const el = { addEventListener() {} };
  const mini = { addEventListener(name, fn) { handlers[name] = fn; } };
  const ctx = {
    $: (sel) => ({ "#mini": mini, "#mini .mini-check": btn, "#miniUndo": undo }[sel] ?? el),
    data: { day, events: [event] }, minutesUntil: () => 14,
    planDone: new Map(), doneTimers: new Map(), farPlans: new Map(), quietPlans: new Set(), DONE_FADE: 3000,
    planClockDraw() {}, planCountdown() {}, react() {}, clearTimeout() {},
    setTimeout(fn, ms) { assert.equal(ms, 3000); ctx.expire = fn; },
    maid: { async api(...args) { calls.push(structuredClone(args)); return { undo: 87 }; }, changed() {} },
    say(msg, opts) { errors.push([msg, opts.stay]); }, errText: (e) => e.message,
    loads: 0, async load() { ctx.loads++; },
  };
  vm.runInNewContext(logic, ctx);
  return { ctx, btn, handlers, calls, undo, event, errors };
}

test("мини: одно нажатие, перечитывание прогресса и отмена по номеру правки", async () => {
  const { ctx, calls, btn, undo } = setup();
  const first = ctx.miniMark(btn);
  assert.equal(btn.disabled, true);
  await ctx.miniMark(btn);
  await first;
  assert.equal(btn.disabled, false);
  assert.deepEqual(calls, [["POST", "/api/events/8", {
    status: "done", if_active: true, if_slot: { date_iso: "2026-12-13", time: "01:00", end_time: null },
  }]]);
  assert.equal(ctx.loads, 1);
  assert.equal(undo.hidden, false);
  await undo.onclick();
  assert.deepEqual(calls[1], ["POST", "/api/undo", { messageId: 87 }]);
  assert.equal(ctx.loads, 2);
  assert.equal(ctx.planDone.has(8), false);
  assert.equal(undo.hidden, true);
});

test("мини: на месте дела уже другое, перенос, чужая галочка или отказ сервера", async () => {
  const { ctx, btn, calls, event, undo, errors } = setup();
  for (const patch of [{ id: 9 }, { time: "01:10" }, { end_time: "01:30" }, { status: "done" }]) {
    ctx.data.events = [{ ...event, ...patch }];
    await ctx.miniMark(btn);
  }
  assert.equal(calls.length, 0);
  ctx.data.events = [event];
  ctx.maid.api = async () => { throw new Error("План перенесён"); };
  await ctx.miniMark(btn);
  assert.equal(ctx.loads, 1);
  assert.equal(ctx.planDone.size, 0);
  assert.deepEqual(errors, [["План перенесён", true]]);
  assert.equal(btn.disabled, false);
  assert.equal(undo.hidden, true);
});

test("мини: дело уже исчезло между щелчками — следующий план не закрывается, виджет не раскрывается", async () => {
  const { handlers, btn, calls, ctx, undo } = setup();
  let stops = 0;
  const click = (detail, target) => ({
    detail, target: { closest() { return target; } }, preventDefault() {}, stopImmediatePropagation() { stops++; },
  });
  handlers.click(click(1, btn));
  await new Promise((resolve) => setImmediate(resolve));
  ctx.expire();
  assert.equal(undo.hidden, true);
  handlers.click(click(2, null));
  handlers.dblclick(click(2, null));
  assert.equal(stops, 2);
  assert.equal(calls.length, 1);
  handlers.click(click(1, null));
  handlers.dblclick(click(2, null));
  assert.equal(stops, 2, "обычный двойной щелчок по фону разворачивает карточку");
});
