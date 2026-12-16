// Настоящая корзина. Кадры и случайные числа задаём сами, без ожидания таймера.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../renderer/prankbasket.js"), "utf8");

function node() {
  const parts = {};
  return {
    children: [], style: {}, dataset: {}, isConnected: true, clientWidth: 324, clientHeight: 600,
    offsetTop: 0, offsetHeight: 60, focus() {}, classList: { add() {}, toggle() {} },
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 324, height: 600, bottom: 600 }),
    append(...items) { for (const el of items) { this.children.push(el); el.parentElement = this; } },
    querySelectorAll: () => [],
    querySelector(s) {
      if (s.startsWith(".tin-") && !this.innerHTML.includes(s.slice(1))) return null;
      return parts[s] ??= node();
    },
  };
}

function fixture(basketMode = "", { night = false, empty = false, rolls = [] } = {}) {
  const root = node(), panel = node(), widgetPranks = { restPose: "" };
  const lines = [], draws = [], events = [], settled = [];
  panel.append(root);
  panel.querySelector("#chat").offsetTop = 540;
  const ctx = {
    root, night, basketMode, elapsed: 0, counts: { plans: 0, habits: 0, tasks: empty ? 0 : 1 },
    say(text) { lines.push(text); }, sound() {}, at(ms, fn) { events.push({ ms, fn }); },
  };
  vm.runInNewContext(source + "\nprankBasket(ctx);", {
    ctx, widgetPranks, document: { createElement: node }, settle: () => settled.push(widgetPranks.restPose),
    obTy: () => true, WORDFX_OWN: "\u2063", plural: (_, one) => one,
    Math: Object.assign(Object.create(Math), { random() { const n = rolls[draws.length] ?? .99; draws.push(n); return n; } }),
  });
  events.sort((a, b) => a.ms - b.ms);
  function frame(t) {
    assert.ok(t < ctx.duration, "сценка завершилась до кадра " + t);
    ctx.elapsed = t;
    while (events.length && events[0].ms <= t) events.shift().fn();
    ctx.frame(t);
  }
  frame(0);
  const msg = root.children.find(el => el.className.includes("tinText"));
  return { ctx, widgetPranks, settled, draws, lines, frame, msg,
    back: msg.querySelector(".tin-return"), more: msg.querySelector(".tin-more"), timer: msg.querySelector("em") };
}

test("вариант выбирается один раз внутри корзины, в витрине — без розыгрыша", () => {
  for (const [roll, mode] of [[0, "revenge"], [.29999, "revenge"], [.3, "break"], [.59999, "break"],
    [.6, "irony"], [.84999, "irony"], [.85, "care"], [.99999, "care"]]) {
    // Ночью у перерыва один диалог, дополнительный выбор реплик не нужен.
    const s = fixture("", { night: true, rolls: [roll] });
    s.frame(2800);
    assert.equal(s.ctx.root.dataset.basketMode, mode, String(roll));
    assert.equal(!!s.more, mode === "break");
    assert.equal(s.timer.textContent, mode === "revenge" ? "00:07" : "00:10");
    assert.deepEqual(s.draws, [roll]);
    const preview = fixture(mode, { night: true });
    assert.equal(preview.ctx.root.dataset.basketMode, mode);
    assert.deepEqual(preview.draws, []);
  }
});

test("ночью Рина помнит, что её разбудили, а в пустую корзину идут только тычки", () => {
  for (const mode of ["revenge", "break"]) {
    const s = fixture(mode, { night: true, empty: true });
    s.frame(5500);
    assert.match(s.lines[0], /будить/);
    assert.match(s.lines.at(-1), /тычки/);
    if (mode === "revenge") assert.match(s.msg.querySelector("small").textContent, /тычки/);
  }
});

test("возврат во время полёта закрыт, при досрочном возврате нет отложенных реплик", () => {
  for (const mode of ["revenge", "break", "irony", "care"]) {
    const s = fixture(mode, { rolls: [0] });
    s.frame(1500);
    assert.equal(s.back.disabled, true);
    s.frame(5000);
    assert.equal(s.back.disabled, false);
    const before = s.lines.length;
    s.back.onclick();
    assert.equal(s.ctx.duration, 7700);
    s.frame(5001);
    s.frame(6900);
    assert.equal(s.lines.length, before + 1, mode + " — только ответ на возврат");
    assert.equal(s.back.disabled, true);
  }
});

test("без продлений ироничная сценка заканчивается сама, даже если несколько кадров пропущено", () => {
  const s = fixture("irony");
  s.frame(8000);
  assert.equal(s.lines.length, 2, "не догоняем пропущенные реплики");
  assert.match(s.lines.at(-1), /^\u2063.*\[шёпот\]/);
  s.frame(12800);
  assert.equal(s.back.disabled, true);
  assert.match(s.lines.at(-1), /бесплатный период закончился/);
});

test("перерыв продлевается на 30 секунд, таймер показывает полные минуты", () => {
  const s = fixture("break");
  s.frame(4800);
  assert.equal(s.timer.textContent, "00:08");
  for (const [i, value] of ["00:38", "01:08"].entries()) {
    s.more.onclick();
    s.frame(4801 + i);
    assert.equal(s.timer.textContent, value);
  }
  const spoken = s.lines.length;
  s.frame(64800);
  assert.equal(s.lines.length, spoken, "после продления исходный диалог не продолжается");
  assert.equal(s.timer.textContent, "00:08");
  s.back.onclick();
  assert.equal(s.ctx.duration, 67500);
});

test("чай разыгрывается только на пятом продлении при значении строго меньше 0,1", () => {
  for (const roll of [.09999, .1]) {
    const s = fixture("break", { night: true, rolls: [roll, 0] });
    s.frame(3000);
    for (let i = 0; i < 4; i++) s.more.onclick();
    assert.deepEqual(s.draws, []);
    assert.equal(s.widgetPranks.restPose, "tea");
    s.more.onclick();
    s.frame(3100);
    if (roll < .1) {
      assert.equal(s.ctx.root.dataset.basketMode, "tea");
      assert.equal(s.ctx.duration, Infinity);
      assert.equal(s.more.disabled, true);
      s.frame(9100);
      assert.match(s.lines.at(-1), /^\u2063.*эта ночь/);
      const last = s.lines.length;
      s.frame(600000);
      assert.equal(s.lines.length, last, "во время чаепития нет повторяющихся фраз");
      s.back.onclick();
      assert.equal(s.ctx.duration, 602700);
    } else {
      s.more.onclick();
      assert.equal(s.ctx.root.dataset.basketMode, "break");
      assert.equal(s.ctx.duration, 15500 + 6 * 30000);
    }
    assert.deepEqual(s.draws, [roll]);
    s.ctx.cleanup();
    assert.equal(s.widgetPranks.restPose, "");
    assert.equal(s.settled.at(-1), "");
  }
});

test("прямой показ чаепития не требует продлений и освобождает позу при прерывании", () => {
  const s = fixture("tea");
  s.frame(2800);
  assert.equal(s.widgetPranks.restPose, "tea");
  assert.equal(s.msg.querySelector("strong span").textContent, "Чаепитие");
  assert.equal(s.back.disabled, false);
  assert.deepEqual(s.draws, []);
  s.ctx.cleanup();
  assert.equal(s.widgetPranks.restPose, "");
});
