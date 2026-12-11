// Старый сервер отдаёт итог для кольца через календарь дневника: проверяем точный счёт и смену снимка.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const source = readFileSync(path.join(__dirname, "../renderer/load.js"), "utf8");
const fn = source.match(/\nasync function loadLegacyPlanProgress\([^]*?\n\}/)?.[0];
assert.ok(fn);
assert.match(source, /data = fresh;[^]*?obRelogin\([^]*?void loadLegacyPlanProgress\(fresh, seq\);/);

function setup(api) {
  const snapshot = { day: "2026-12-11", account: 1, events: [{ id: 1 }], done_fresh: [] };
  const context = {
    data: snapshot,
    loadSeq: 4,
    maid: { api },
    rendered: 0,
    renderSoon: () => { context.rendered++; },
  };
  vm.runInNewContext(`${fn}\nthis.run = loadLegacyPlanProgress;`, context);
  return { context, snapshot, run: () => context.run(snapshot, 4) };
}

test("завершённые планы учитываются весь день, даты и чужие дни в кольцо не входят", async () => {
  const { context, snapshot, run } = setup(async (method, url) => {
    assert.equal(method, "GET");
    assert.equal(url, "/api/diary/plans?from=2026-12-11&to=2026-12-11");
    return [
      { kind: "plan", day: snapshot.day, status: "done" },
      { kind: "plan", day: snapshot.day, status: "active" },
      { kind: "date", day: snapshot.day, status: "active" },
      { kind: "plan", day: snapshot.day, status: "cancelled" },
      { kind: "plan", day: "2026-12-12", status: "done" },
    ];
  });
  await run();
  assert.deepEqual({ ...snapshot.plan_progress }, { done: 1, total: 2 });
  assert.equal(context.rendered, 1);
});

test("современный сервер и снимок без аккаунта не требуют второго запроса", async () => {
  let requests = 0;
  const { context, snapshot, run } = setup(async () => { requests++; return []; });
  snapshot.plan_progress = { done: 0, total: 0 };
  await run();
  delete snapshot.plan_progress;
  delete snapshot.account;
  await run();
  assert.equal(requests, 0);
  assert.equal(context.rendered, 0);
});

test("ошибка календаря оставляет данные дня для резервного счёта", async () => {
  const { context, snapshot, run } = setup(async () => { throw new Error("Сервер не ответил"); });
  await run();
  assert.equal(snapshot.plan_progress, undefined);
  assert.deepEqual(snapshot.events, [{ id: 1 }]);
  assert.equal(context.rendered, 0);
});

test("запоздалый результат не применяется после смены снимка, аккаунта или начала новой загрузки", async () => {
  for (const change of [
    ({ context, snapshot }) => { context.data = { ...snapshot, day: "2026-12-12" }; },
    ({ context }) => { context.data.account = 2; },
    ({ context }) => { context.loadSeq++; },
  ]) {
    let reply;
    const fixtures = setup(() => new Promise((resolve) => { reply = resolve; }));
    const pending = fixtures.run();
    change(fixtures);
    reply([{ kind: "plan", day: fixtures.snapshot.day, status: "done" }]);
    await pending;
    assert.equal(fixtures.snapshot.plan_progress, undefined);
    assert.equal(fixtures.context.rendered, 0);
  }
});
