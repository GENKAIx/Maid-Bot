const test = require("node:test");
const assert = require("node:assert/strict");
const { serve } = require("./serve.cjs");
const { dayKey, dayPlus } = require("./fake-server.cjs");

test("в середине дня одно облачко, перенос с телефона и закрытие без отметки", {
  skip: !process.env.WIDGET_CHROME && "Для браузерного прогона укажите WIDGET_CHROME",
}, async (t) => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  const { srv } = rig;
  const now = new Date();
  now.setHours(15, 0, 0, 0);
  srv.shiftMs = now.getTime() - Date.now();
  srv.reset("empty");
  const day = dayKey(now);
  Object.assign(srv.state, {
    wake_at: "07:00", bed: "23:00", account: 98, tour_seen: true,
    tasks: [
      { id: 21, title: "Забрать заказ", due_date: day, priority: "high" },
      { id: 22, title: "Купить чай", due_date: day },
    ],
  });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 620, height: 760 }, locale: "ru-RU", reducedMotion: "reduce" });
  page.setDefaultTimeout(20000);
  const origin = new URL(rig.url).origin;
  await page.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(rig.url + "?shift=" + srv.shiftMs, { waitUntil: "domcontentloaded" });
  const bubble = page.locator('#bubble:not(.hidden)[data-ask="today"]');
  await bubble.waitFor();
  const actions = bubble.locator("#bubbleActions button");
  assert.equal(await actions.count(), 1);
  const ack = await actions.innerText();
  assert.match(ack, /^(Хорошо|Окей|Спасибо)$/);
  const body = bubble.locator("#bubbleText");
  assert.match(await body.innerText(), /Забрать заказ\nКупить чай/);
  if (process.env.WIDGET_TASK_SCREENSHOT) await page.screenshot({ path: process.env.WIDGET_TASK_SCREENSHOT, animations: "disabled" });

  srv.state.tasks[0].due_date = dayPlus(1, now);
  await page.evaluate(() => dayCheck());
  await page.waitForFunction(() => !document.querySelector("#bubbleText").textContent.includes("Забрать заказ"));
  assert.match(await body.innerText(), /Купить чай/);
  assert.equal(await actions.innerText(), ack);
  const before = structuredClone(srv.state.tasks);
  // Пока читали, свернули панель. Даже короткий ответ Рины не должен её разворачивать.
  await actions.evaluate((button) => {
    setCollapsed(true);
    const saved = Math.random;
    try { Math.random = () => 0.1; button.click(); } finally { Math.random = saved; }
  });
  await bubble.waitFor({ state: "detached" });
  assert.equal(await page.locator("#bubble:not(.hidden)").count(), 1);
  assert.equal(await page.evaluate(() => collapsed), true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);
  await page.evaluate(() => dayCheck());
  assert.equal(await bubble.count(), 0);
  assert.equal(await page.evaluate(() => groupItems("alarm").length), 0);
  assert.deepEqual(srv.state.tasks, before);
  assert.deepEqual(await page.evaluate(() => window.__stress.errors), []);
});
