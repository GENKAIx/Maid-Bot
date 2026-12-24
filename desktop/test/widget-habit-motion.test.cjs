// Список панели собирается заново после ответа сервера. Проверяем переходы между этими сборками.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");
const source = fs.readFileSync(path.join(__dirname, "../renderer/rowfx.js"), "utf8");

function fixture() {
  const data = { day: "2026-12-14", habits: [
    { id: 1, group_id: 7, streak: 3 }, { id: 2, group_id: 7 }, { id: 3, days: 12 },
  ] };
  let list, now = 0, reduced = false;
  const ctx = vm.createContext({ data, performance: { now: () => now }, matchMedia: () => ({ matches: reduced }),
    $: () => ({ querySelector: () => list }), document: { createElement: node },
    stats: h => ({ total: 30, done: h.days }) });
  vm.runInContext(source, ctx);
  function node() {
    const props = {};
    return { classList: new Set(), props, style: { setProperty: (k, v) => { props[k] = v; } }, setAttribute() {} };
  }
  function render({ elapsed = 0, reduce = false, open = true } = {}) {
    now += elapsed;
    reduced = reduce;
    const old = ctx.habitMotionBefore();
    const first = data.habits.find(h => h.group_id && !h.status);
    const rows = data.habits.map((h, i) => {
      const fire = node(), fill = node(), member = open && h.group_id;
      const button = { dataset: { habit: String(h.id) }, closest: () => rows[i] };
      return {
        ...node(), fire, fill, button, dataset: {}, offsetHeight: 22, offsetTop: i * 25,
        matches: s => !!member && (!s.includes(".next-up") || h === first),
        querySelector: s => s === "[data-habit]" ? button : s.includes(".flame") && h.streak ? fire
          : s === ".cm-bar i" && h.days ? { parentElement: fill, dataset: { w: String(Math.round(100 * h.days / 30)) } } : null,
        appendChild(el) { this.band = el; },
      };
    });
    rows[0].nextElementSibling = rows[1];
    rows[1].nextElementSibling = rows[2];
    list = { offsetHeight: 110, closest: () => ({ offsetParent: {} }),
      querySelectorAll: () => open ? rows : [rows[2]],
      querySelector: s => rows.find(row => s.includes('"' + row.button.dataset.habit + '"'))?.button };
    ctx.habitMotionAfter(old);
    return rows;
  }
  function mark() {
    Object.assign(data.habits[0], { status: "done", streak: 4 });
    Object.assign(data.habits[2], { status: "done", days: 13 });
  }
  return { data, mark, render };
}

test("Скольжение, огонёк и курс появляются один раз, линия ждёт вторую галочку", () => {
  const f = fixture();
  f.render();
  f.mark();
  const [a, b, c] = f.render();
  assert.ok(!a.classList.has("hm-linked") && !a.classList.has("hm-draw"));
  assert.equal(b.band.props["--hm-y"], "-25px");
  assert.ok(a.fire.classList.has("hm-flash"));
  assert.equal(c.fill.props["--hm-from"], "40%");
  const [da, db, dc] = f.render({ elapsed: 125 });
  assert.ok(!da.classList.has("hm-linked"));
  assert.equal(db.band.props["--hm-delay"], "-125ms");
  assert.equal(dc.fill.props["--hm-delay"], "-125ms");
  const [la, lb, lc] = f.render({ elapsed: 800 });
  assert.ok(!la.classList.has("hm-linked") && !la.classList.has("hm-draw"));
  assert.ok(!la.fire.classList.size && !lb.band && !lc.fill.classList.size);
});

test("Обе очередности отметок замыкают пару один раз, снятие любой галочки убирает линию", () => {
  for (const first of [0, 1]) {
    const f = fixture();
    const habits = f.data.habits;
    habits[first].status = "done";
    assert.ok(!f.render()[0].classList.has("hm-linked"));
    habits[1 - first].status = "done";
    const [a, b] = f.render();
    assert.ok(a.classList.has("hm-linked") && a.classList.has("hm-draw"));
    assert.equal(b.props["--hm-in"], "180ms");
    const [during, end] = f.render({ elapsed: 125 });
    assert.equal(during.props["--hm-out"], "-125ms");
    assert.equal(end.props["--hm-in"], "55ms");
    const [after] = f.render({ elapsed: 310 });
    assert.ok(after.classList.has("hm-linked") && !after.classList.has("hm-draw"));
    habits[first].status = null;
    assert.ok(!f.render()[0].classList.has("hm-linked"));
  }
});

test("Кольцо 2/3 и пропуск разрывают линию, третья отметка замыкает обе стороны", () => {
  const f = fixture();
  const [, middle, last] = f.data.habits;
  f.mark();
  last.group_id = 7;
  Object.assign(middle, { need: 3, count: 2 });
  for (const status of [null, "skipped"]) {
    middle.status = status;
    assert.ok(f.render().every(row => !row.classList.has("hm-linked")));
  }
  Object.assign(middle, { count: 3, status: "done" });
  const rows = f.render();
  assert.ok(rows.slice(0, 2).every(row => row.classList.has("hm-linked") && row.classList.has("hm-draw")));
  assert.ok(!rows[2].classList.has("hm-linked"));
  last.group_id = 8;
  assert.ok(!f.render()[1].classList.has("hm-linked"));
});

test("При отмене блик и вспышка не проигрываются в обратную сторону", () => {
  const f = fixture();
  f.render();
  f.mark();
  f.render();
  Object.assign(f.data.habits[0], { status: null, streak: 3 });
  f.data.habits[2].days = 12;
  const [a, , c] = f.render({ elapsed: 60 });
  assert.equal(a.band.props["--hm-y"], "25px");
  assert.ok(!a.classList.has("hm-linked") && !a.fire.classList.size && !c.fill.classList.size);
  f.data.habits[0].status = "skipped";
  f.data.habits[1].status = "done";
  const [first, last] = f.render();
  assert.ok(!first.classList.has("hm-linked") && !last.classList.has("hm-linked"));
});

test("Готовое состояние, новый день, раскрытие и уменьшение движения дают статичную линию", () => {
  for (const mode of ["initial", "day", "reopen", "reduce"]) {
    const f = fixture();
    if (mode !== "initial") f.render();
    f.mark();
    f.data.habits[1].status = "done";
    if (mode === "day") f.data.day = "2026-12-15";
    if (mode === "reopen") f.render({ open: false });
    const [a, b, c] = f.render({ reduce: mode === "reduce" });
    assert.ok(a.classList.has("hm-linked") && !a.classList.has("hm-draw") && !a.fire.classList.size && !b.band, mode);
    if (mode !== "reopen") assert.equal(c.fill.classList.size, 0, mode);
  }
});
