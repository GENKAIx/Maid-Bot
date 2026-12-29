// Настоящие кнопки закрытия панели и отмены, в том числе в ящике под свёрнутым виджетом.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { serve } = require("./serve.cjs");
const { dayPlus } = require("./fake-server.cjs");

test("Будильник после прочтения — закрытие под курсором и возврат слева", {
  skip: !process.env.WIDGET_CHROME && "Для браузерного прогона укажите WIDGET_CHROME",
}, async t => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  const { srv } = rig;
  const now = new Date();
  now.setHours(15, 20, 0, 0);
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  for (const folded of [true, false]) {
    srv.reset("empty");
    srv.shiftMs = now.getTime() - Date.now();
    const count = folded ? 5 : 24;
    Object.assign(srv.state, {
      account: 98, tour_seen: true, wake_at: "07:00", bed: "23:00",
      tasks: Array.from({ length: count }, (_, i) => ({
        id: i + 1, title: "Задача " + (i + 1), due_date: dayPlus(-1, now), status: "open",
      })),
    });
    const page = await browser.newPage({ viewport: { width: 720, height: 920 }, locale: "ru-RU" });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(rig.url + "?shift=" + srv.shiftMs, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => data?.account === 98);
    await page.evaluate(folded => { hideBubble(); setCollapsed(folded); }, folded);
    const alarm = page.locator('.ib[data-group="alarm"]');
    const ask = page.locator("#miniAsk");
    const input = page.locator("#miniInput");
    const top = page.locator("#mini .mini-top");
    await alarm.click();
    const panel = page.locator("#modePanel");
    const read = panel.locator("[data-alall]");
    const undo = panel.locator("[data-alback]");
    const close = panel.getByRole("button", { name: "Закрыть", exact: true });
    await read.waitFor();
    await panel.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
    if (folded) {
      const before = await panel.boundingBox();
      await top.hover();
      assert.equal(await ask.isVisible(), false, "по пути от будильника к делам чат не появляется");
      assert.deepEqual(await panel.boundingBox(), before, "список не сдвигается");
      await read.hover();
      assert.deepEqual(await panel.boundingBox(), before);
      await close.click();
      await top.hover();
      await input.fill("Мой черновик");
      await alarm.click();
      await read.waitFor();
      await top.hover();
      assert.equal(await ask.isVisible(), false, "черновик не раскрывает чат поверх дел");
      // Только состояние интерфейса, без доступа к микрофону.
      await ask.evaluate(el => el.classList.add("recording"));
      assert.equal(await page.locator("#miniMic").isVisible(), true);
      await ask.evaluate(el => el.classList.remove("recording"));
      assert.equal(await ask.isVisible(), false);
    }
    await read.click();
    assert.equal(await panel.locator(".al-head .lp-x").count(), 0);
    assert.equal(await close.count(), 1);
    assert.equal(await close.locator("circle").evaluate(el => el.getAnimations()[0].effect.getTiming().duration), 3000);
    const a = await undo.boundingBox(), b = await close.boundingBox();
    assert.ok(a.x + a.width < b.x && Math.abs(a.y + a.height / 2 - b.y - b.height / 2) <= 1);
    await undo.click();
    assert.equal(await panel.locator(".al-head .lp-x").count(), 1);
    assert.equal(await panel.locator("[data-alrow]").count(), count);
    await read.scrollIntoViewIfNeeded();
    const old = await read.boundingBox();
    const x = old.x + old.width / 2, y = old.y + old.height / 2;
    await page.mouse.click(x, y);
    await close.locator(".al-countdown").waitFor();
    assert.ok(await close.evaluate((el, [x, y]) => el.contains(document.elementFromPoint(x, y)), [x, y]));
    if (process.env.WIDGET_ITEM_SHOTS) {
      await page.waitForTimeout(850);
      await page.screenshot({ path: path.join(process.env.WIDGET_ITEM_SHOTS, folded ? "alarm-footer.png" : "alarm-side.png") });
    }
    await page.mouse.click(x, y);
    assert.equal(await page.evaluate(() => lp === null && al === null), true);
    if (folded) {
      assert.equal(await input.isVisible(), true);
      assert.equal(await input.inputValue(), "Мой черновик");
    }
    assert.equal(await page.evaluate(() => data.tasks.length), count);
    assert.equal(await page.locator("#bubble:not(.hidden)").count(), 1);
    assert.deepEqual(errors, []);
    await page.close();
  }
});
