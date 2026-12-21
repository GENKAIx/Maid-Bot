// Рабочий список движется только когда сервер вернул другую группу у того же дела.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../renderer/rowfx.js"), "utf8");

function rig() {
  let section = null, now = 0;
  const data = { account: 98, day: "2026-12-21", tasks: [{ id: 11 }, { id: 12, group_id: 21 }],
    events: [{ id: 11, group_id: 22 }], upcoming: [], task_groups: [{ id: 21 }, { id: 22 }] };
  const ctx = vm.createContext({ data, cfg: { sections: { tasks: true } }, performance: { now: () => now },
    $: () => section, document: { hidden: false }, collapsed: false, matchMedia: () => ({ matches: ctx.reduced }) });
  vm.runInContext(source, ctx);
  function paint({ dt = 0, tasks = data.tasks } = {}) {
    now += dt;
    const frame = ctx.tgMotionBefore(tasks, data.events, new Set(data.task_groups.map(g => g.id)));
    section = { offsetHeight: 160, closest: () => ({ offsetParent: {} }), classList: { contains: () => false },
      querySelectorAll: () => [], getBoundingClientRect: () => ({ top: 0 }) };
    ctx.tgMotionAfter(frame);
    return frame.cue;
  }
  return { ctx, data, paint };
}

test("Перенос между группами, возврат, новый план и новая задача различаются по типу и номеру", () => {
  const { data, paint } = rig();
  assert.equal(paint(), null);
  data.tasks[0].group_id = 21;
  const a = paint();
  assert.deepEqual(Object.fromEntries(a.to), { t11: 21 });
  assert.equal(paint({ dt: 220 }), a);
  assert.equal(paint({ dt: 460 }), null);
  data.tasks[0].group_id = null;
  data.events[0].group_id = 21;
  data.tasks.push({ id: 13, group_id: 22 }, { id: 14 });
  data.events.push({ id: 13, group_id: 21 });
  assert.deepEqual(Object.fromEntries(paint().to), { t11: 0, t13: 22, p11: 21, p13: 21 });
});

test("Фильтр, перестановка строк и расформирование не считаются переносом", () => {
  const { data, paint } = rig();
  paint({ tasks: [] });
  data.tasks.reverse();
  assert.equal(paint(), null);
  data.tasks[0].group_id = null;
  data.task_groups.shift();
  assert.equal(paint(), null);
});

test("Без перелёта в скрытом окне и тихом режиме, при смене дня и аккаунта", () => {
  for (const mode of ["reduce", "quiet", "collapsed", "hidden", "account", "day"]) {
    const { ctx, data, paint } = rig();
    paint();
    if (mode === "reduce") ctx.reduced = true;
    if (mode === "quiet") ctx.cfg.fx = "quiet";
    if (mode === "collapsed") ctx.collapsed = true;
    if (mode === "hidden") ctx.document.hidden = true;
    if (mode === "account") data.account++;
    if (mode === "day") data.day = "2026-12-22";
    data.tasks[0].group_id = 21;
    assert.equal(paint(), null, mode);
    ctx.document.hidden = ctx.collapsed = ctx.reduced = false;
    ctx.cfg.fx = "normal";
    assert.equal(paint(), null, mode);
  }
});
