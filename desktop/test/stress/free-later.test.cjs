const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { serve } = require("./serve.cjs");
const { dayPlus } = require("./fake-server.cjs");

test("Привычки вне групп — одиночная дата, раскрытие других дней и смена дня", {
  skip: !process.env.WIDGET_CHROME && "Для браузерного прогона укажите WIDGET_CHROME",
}, async (t) => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  const { srv } = rig;
  const now = new Date();
  now.setHours(17, 0, 0, 0);
  srv.shiftMs = now.getTime() - Date.now();
  srv.reset("empty");
  const today = { id: 10, title: "Читать книги", status: null };
  const first = { id: 11, title: "Пылесосить", next: dayPlus(1, now), times: ["12:00"] };
  const second = { id: 12, title: "Полить цветы", next: dayPlus(3, now) };
  const grouped = { id: 21, title: "Маска для лица", next: dayPlus(1, now) };
  Object.assign(srv.state, { wake_at: "07:00", bed: "23:00", account: 98, tour_seen: true,
    habits: [today], habit_groups: [], habits_later: [] });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 620, height: 950 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = new URL(rig.url).origin;
  await page.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(rig.url + "?shift=" + srv.shiftMs, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);
  await page.evaluate(() => setCollapsed(false));

  const update = async (habits_later, extra = {}) => {
    Object.assign(srv.state, { habits_later }, extra);
    await page.evaluate(() => load());
  };
  const capture = async (name) => {
    if (process.env.WIDGET_LATER_SHOTS) {
      await page.mouse.move(0, 0);
      await page.evaluate(() => document.activeElement?.blur());
      await page.locator("#w").screenshot({ path: path.join(process.env.WIDGET_LATER_SHOTS, name + ".png"), animations: "disabled" });
    }
  };
  const more = page.locator('button.g-more[data-other-days="0"]');
  const group = page.locator('button.g-more[data-other-days="7"]');
  const rows = page.locator("li.habit.later[data-later]:not([inert] *)");
  const count = page.locator('[data-fold-btn="habits"] .section-count');
  const ids = () => rows.evaluateAll(items => items.map(el => Number(el.dataset.later)));
  assert.equal(await more.count(), 0);
  assert.deepEqual(await ids(), []);
  await update([first]);
  assert.equal(await more.count(), 0);
  assert.equal(await rows.locator(".due").innerText(), "Завтра 12:00");
  await rows.focus();
  await update([first, second]);
  assert.equal(await more.innerText(), "Ещё 2 в другие дни");
  assert.equal(await more.evaluate(el => el === document.activeElement), true);
  assert.deepEqual(await ids(), []);
  assert.equal(await page.locator('li[data-later="11"]').evaluate(el => el.closest("[inert]")?.offsetHeight), 0);
  await more.press("Enter");
  await rows.first().waitFor({ state: "visible" });
  assert.deepEqual(await ids(), [11, 12]);
  assert.equal(await count.innerText(), "0/1");
  assert.equal(await more.evaluate(el => el === document.activeElement), true);
  await update([first, second]);
  assert.equal(await more.getAttribute("aria-expanded"), "true");
  assert.equal(await more.evaluate(el => el === document.activeElement), true);
  await more.click();
  assert.deepEqual(await ids(), []);
  await update([first, second], { habits: [] });
  assert.equal(await count.count(), 0);
  assert.equal(await more.getAttribute("aria-expanded"), "false");
  await more.click();
  assert.equal(await more.getAttribute("aria-expanded"), "true");
  assert.deepEqual(await ids(), [11, 12]);
  await update([]);
  assert.equal(await more.count(), 0);
  assert.deepEqual(await ids(), []);

  await update([first, grouped, second], {
    events: [{ id: 8, title: "Созвон с Леной", date_iso: dayPlus(0, now), time: "18:00", status: "active" }],
    tasks: [{ id: 9, title: "Забрать заказ" }, { id: 10, title: "Купить чай" }],
    habits: [today, { id: 20, title: "Умыться", group_id: 7, status: null }],
    habit_groups: [{ id: 7, title: "Уход за кожей", color: 5, show: "open", at: "20:00", due: true, members: [20, 21] }],
  });
  assert.equal(await more.innerText(), "Ещё 2 в другие дни");
  await capture("later-closed");
  await group.click();
  assert.deepEqual(await ids(), [21]);
  await more.click();
  assert.deepEqual(await ids(), [21, 11, 12]);
  assert.equal(await count.innerText(), "0/2");
  await group.click();
  assert.deepEqual(await ids(), [11, 12]);
  await rows.last().waitFor({ state: "visible" });
  await capture("later-open");
  await update([first, grouped]);
  assert.equal(await more.count(), 0);
  assert.deepEqual(await ids(), [11]);
  await update([grouped]);
  assert.equal(await more.count(), 0);
  assert.deepEqual(await ids(), []);
  await update([first, second, grouped]);
  await more.click();
  assert.equal(await more.getAttribute("aria-expanded"), "true");
  await update([{ ...first, next: dayPlus(2, now) }, second], { day: dayPlus(1, now) });
  assert.equal(await more.getAttribute("aria-expanded"), "false");
  assert.deepEqual(await ids(), []);

  // При обычной анимации повторный щелчок разворачивает переход, не оставляя открытых строк.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const slide = page.locator("#free-days-list");
  await more.click();
  await slide.evaluate(el => Promise.all(el.getAnimations().map(anim => anim.finished)));
  assert.ok(await slide.evaluate(el => el.offsetHeight > 0));
  assert.equal(await more.innerText(), "Скрыть другие дни");
  await more.press("Space");
  await more.press("Space");
  await more.press("Space");
  await page.waitForFunction(() => document.getElementById("free-days-list")?.offsetHeight === 0);
  assert.equal(await more.getAttribute("aria-expanded"), "false");
  assert.deepEqual(await ids(), []);
  assert.deepEqual(errors, []);
});
