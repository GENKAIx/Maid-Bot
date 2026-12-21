const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { RENDERER } = require("./helpers/widget-src.cjs");

test("Общее время — скрытые планы, опрос во время блика и смена профиля", () => {
  const source = fs.readFileSync(path.join(RENDERER, "mini.js"), "utf8");
  let now = 0;
  const flashes = [];
  const context = vm.createContext({
    data: { account: 1, day: "2026-12-21" }, cfg: {}, collapsed: false,
    performance: { now: () => now }, matchMedia: () => ({ matches: false }),
    // Полная лента при каждом опросе создаёт узлы заново. Замеряем только фазу блика времени.
    $: () => ({
      offsetHeight: 100,
      querySelectorAll: () => [],
      querySelector: (sel) => ({ animate(_, { delay }) { if (sel === ".pg-head b") flashes.push(delay); } }),
    }),
  });
  vm.runInContext(source.match(/let planJoinFrame = null;[^]*?\n\}/)[0], context);
  const show = (...ids) => context.syncPlanJoin(ids.map((id) => ({ id, time: "20:00" })));
  show(1, 2, 3, 4);
  show(4, 3, 2, 1);
  assert.deepEqual(flashes, []);
  show(1, 2, 3, 4, 5);
  now += 185;
  show(1, 2, 3, 4, 5);
  assert.equal(flashes.length, 2);
  assert.equal(flashes[0] - flashes[1], 185);
  now += 5000;
  show(1, 2, 3, 4, 5);
  show(1, 3);
  context.data.account = 2;
  show(7, 8);
  context.data.day = "2026-12-22";
  show(9, 10);
  assert.equal(flashes.length, 2);
});
