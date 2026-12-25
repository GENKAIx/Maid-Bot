const test = require("node:test");
const assert = require("node:assert/strict");
const { serve } = require("./serve.cjs");

test("Папка хранит старые планы отдельно от ленты и снимает метку при синхронизации", {
  skip: !process.env.WIDGET_CHROME && "Для браузерного прогона укажите WIDGET_CHROME",
}, async t => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  const { srv } = rig;
  srv.reset("empty");
  const d = new Date();
  d.setHours(15, 20, 0, 0);
  srv.shiftMs = d.getTime() - Date.now();
  const state = srv.state;
  const group_id = 21;
  Object.assign(state, { account: 98, tour_seen: true, wake_at: "07:00", bed: "23:00", event_groups: true,
    task_groups: [{ id: group_id, title: "Здоровье", color: 2, pos: 0, style: "outline" }], grouped_events_done: [] });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 720, height: 980 }, locale: "ru-RU", reducedMotion: "reduce" });
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const origin = new URL(rig.url).origin;
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(rig.url + "?shift=" + srv.shiftMs, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);
  const [old, yesterday, tomorrow] = await page.evaluate(() => {
    setCollapsed(false);
    return [-90, -1, 1].map(n => dayAfter(data.day, n));
  });
  const event = { id: 811, group_id, title: "Записаться к врачу", date_iso: old, time: "15:00", end_time: null, status: "active" };
  state.grouped_overdue = [event];
  state.tasks = [{ id: 811, group_id, title: "Забрать результаты", due_date: yesterday, status: "open" }];
  const refresh = () => page.evaluate(() => load());
  await refresh();
  const folder = page.locator('[data-tg="21"]');
  await folder.locator(".tg-deadline.over").waitFor();
  await folder.locator(".due.yesterday").waitFor();
  assert.match(await folder.locator("[data-pid] .due").innerText(), /15:00/);
  assert.equal(await page.locator("#next").getByText(event.title).count(), 0);
  await folder.locator("[data-pid]").click({ button: "right" });
  await page.locator(".pl-menu").waitFor();
  await page.keyboard.press("Escape");
  state.grouped_overdue = [];
  await refresh();
  await folder.locator(".tg-deadline.yesterday").waitFor();
  assert.equal(await folder.locator("[data-pid]").count(), 0);
  state.tasks[0].due_date = tomorrow;
  await refresh();
  await folder.locator(".tg-deadline.near").waitFor();
  assert.deepEqual(errors, []);
});
