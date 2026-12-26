const test = require("node:test");
const assert = require("node:assert/strict");
const { serve } = require("./serve.cjs");
const { dayPlus } = require("./fake-server.cjs");

test("Корзина за тычки собирает видимые строки и возвращает их без изменения дел", {
  skip: !process.env.WIDGET_CHROME && "Для браузерного прогона укажите WIDGET_CHROME",
}, async t => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  const now = new Date();
  now.setHours(10, 39, 0, 0);
  rig.srv.shiftMs = now.getTime() - Date.now();
  rig.srv.reset("empty");
  const day = dayPlus(0, now);
  Object.assign(rig.srv.state, {
    account: 98, tour_seen: true, wake_at: "07:00", bed: "23:00",
    events: [{ id: 1, title: "Созвон", date_iso: day, time: "11:00", status: "active" }],
    habits: [{ id: 2, title: "Зарядка", status: null, times: [] }],
    tasks: [{ id: 3, title: "Купить чай", status: "open" },
      { id: 4, title: "Скрытая задача", status: "open", group_id: 7 }],
    task_groups: [{ id: 7, title: "Подарки", pos: 1, color: 0, style: "plain" }],
  });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 720, height: 980 }, reducedMotion: "no-preference" });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const origin = new URL(rig.url).origin;
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(rig.url + "?shift=" + rig.srv.shiftMs, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);
  for (const mini of [false, true]) {
    await page.evaluate(mini => {
      hideBubble();
      cfg.fx = "normal";
      Object.assign(folded, { plans: false, habits: false, tasks: false, [tgKey(7)]: true });
      setCollapsed(mini);
      render();
    }, mini);
    await page.waitForFunction(() => Date.now() >= animUntil && !widgetPranks.active);
    const snapshot = () => page.evaluate(() => JSON.stringify([data.events, data.habits, data.tasks]));
    const before = await snapshot();
    const result = await page.evaluate(() => {
      // Сразу доводим серию до обиды, пропуская случайный розыгрыш на пятом тычке.
      poke("", 10);
      for (let i = 0; i < 15; i++) poke();
      return {
        started: widgetPranks.active,
        blocked: document.querySelector("#body").inert,
        names: [...document.querySelectorAll(".tinNote span")].map(el => el.textContent),
      };
    });
    assert.equal(result.started, true);
    assert.equal(result.blocked, true);
    assert.deepEqual(result.names.sort(), ["Созвон", "Зарядка", "Купить чай", "Подарки"].sort());
    await page.waitForSelector(".tinNote:not([hidden])");
    await page.waitForFunction(() => document.querySelector(".tin-return")?.disabled === false);
    await page.locator(".tin-return").click();
    await page.waitForSelector(".tinNote:not([hidden])");
    await page.waitForSelector(".prank-basket", { state: "detached" });
    assert.equal(await page.evaluate(() => document.querySelector("#body").inert), false);
    assert.equal(await snapshot(), before);
  }
  assert.deepEqual(errors, []);
});
