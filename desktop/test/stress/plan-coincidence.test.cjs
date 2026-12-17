const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { serve } = require("./serve.cjs");
const { dayKey } = require("./fake-server.cjs");

for (const count of [2, 5]) test(`Совпали планы (${count}): выбор в обоих видах, отметка и синхронизация`, {
  skip: !process.env.WIDGET_CHROME && "Для браузерного прогона укажите WIDGET_CHROME",
}, async (t) => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  const { srv } = rig;
  const now = new Date();
  now.setHours(20, 0, 0, 0);
  srv.shiftMs = now.getTime() - Date.now();
  srv.reset("empty");
  const day = dayKey(now);
  const plan = (id, title, time = "20:00", end_time = null) =>
    ({ id, title, date_iso: day, time, end_time, status: "active" });
  const same = [
    plan(11, "Созвон с Тимуром", "20:00", "20:30"),
    plan(12, "Отправить макеты"),
    plan(13, "Забрать заказ"),
    plan(14, "Оплатить интернет"),
    plan(15, "Согласовать иллюстрации для новой главы дневника", "20:00", "20:45"),
  ].slice(0, count);
  Object.assign(srv.state, {
    wake_at: "07:00", bed: "23:00", account: 98, tour_seen: true,
    events: [...same, plan(21, "Прогулка с собакой", "21:00"), plan(22, "Читать книгу", "22:30")],
    tasks: [{ id: 31, title: "Купить подарок маме" }, { id: 32, title: "Полить цветы" }],
  });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const viewport = { width: 620, height: 760 };
  const page = await browser.newPage({ viewport, locale: "ru-RU", reducedMotion: "reduce" });
  page.setDefaultTimeout(15000);
  const origin = new URL(rig.url).origin;
  const writes = [];
  await page.route("**/*", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    // У стенда нет смены статуса плана. Воспроизводим только эту ручку, день читается штатно.
    if (url.pathname === "/__ipc/invoke") {
      const { channel, args: [method, endpoint, body] } = req.postDataJSON();
      if (channel === "api" && method === "POST" && /^\/api\/events\/\d+$/.test(endpoint)) {
        writes.push({ endpoint, body });
        srv.state.events = srv.state.events.filter((e) => endpoint !== `/api/events/${e.id}`);
        return route.fulfill({ json: { value: { ok: true } } });
      }
    }
    return route.continue();
  });
  await page.goto(rig.url + "?shift=" + srv.shiftMs, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);
  const shots = process.env.WIDGET_COINCIDENCE_SHOTS;
  async function capture(name) {
    if (!shots) return;
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(shots, `plans-${count}-${name}.png`), animations: "disabled", omitBackground: true });
  }
  const target = same.at(-1);
  for (const mini of [false, true]) {
    const view = mini ? "mini" : "full";
    await page.evaluate((fold) => setCollapsed(fold), mini);
    const group = page.locator(mini ? "#miniCurrent .plan-group" : "#next .plan-group");
    await group.waitFor();
    const text = await group.innerText();
    assert.equal(text.match(/20:00/g)?.length, 1, "время начала общее для группы");
    assert.match(text, /сейчас/i);
    assert.match(text, count === 2 ? /2\s+дела/ : /5\s+дел/);
    assert.match(text, /до\s+20:30/);
    const attr = mini ? "data-mini-open" : "data-id";
    const rows = group.locator(mini ? "[data-mini-open]" : ".nx[data-id]");
    const ids = () => rows.evaluateAll((els, key) => els.map((el) => Number(el.getAttribute(key))), attr);
    const more = group.locator(".pg-more");
    assert.deepEqual(await ids(), same.slice(0, 3).map((e) => e.id));
    if (count > 3) {
      assert.match(await more.innerText(), /ещё\s+2/i);
      await capture(view + "-closed");
      await more.click();
      assert.deepEqual(await ids(), same.map((e) => e.id));
      assert.equal(await page.locator("#planClock:not(.hidden)").count(), 0);
      assert.ok(await rows.last().evaluate((el) => {
        const area = el.closest("#miniCurrent, #next").getBoundingClientRect();
        const row = el.getBoundingClientRect();
        return row.top >= area.top && row.bottom <= area.bottom + 1;
      }), "после раскрытия пятое дело видно в коротком виджете");
    } else assert.equal(await more.count(), 0);
    if (mini) {
      assert.deepEqual(await group.locator("[data-mini-done]").evaluateAll((buttons) =>
        buttons.map((b) => Number(b.dataset.miniDone))), same.map((e) => e.id));
      assert.deepEqual(await page.locator("#miniExtra [data-mini-open]").evaluateAll((buttons) =>
        buttons.map((b) => Number(b.dataset.miniOpen))), [21, 22]);
    }
    await capture(view);
    if (shots && !mini && count > 3) {
      await page.setViewportSize({ ...viewport, height: 1040 });
      await page.locator("#next").evaluate((box) => { box.scrollTop = 0; });
      await capture("full-tall");
      await page.setViewportSize(viewport);
    }
    const open = group.locator(`[${attr}="${target.id}"]`);
    await open.click();
    const selected = mini ? '[aria-current="true"]' : ".spot";
    await page.locator(`#planClock:not(.hidden) .pl-card[data-id="${target.id}"]${selected}`).waitFor();
    await open.click();
    await page.locator("#planClock:not(.hidden)").waitFor({ state: "detached" });
    if (!mini && count > 3) await more.click();
  }

  // Отметка последней строки не должна завершить первую, даже если время совпадает.
  await page.locator(`#miniCurrent [data-mini-open="${target.id}"]`).hover();
  await page.locator(`#miniCurrent [data-mini-done="${target.id}"]`).click();
  await page.waitForFunction((id) => !miniSaving && !data.events.some((e) => e.id === id), target.id);
  assert.deepEqual(writes, [{
    endpoint: `/api/events/${target.id}`,
    body: { status: "done", if_active: true, if_slot: { date_iso: day, time: target.time, end_time: target.end_time } },
  }]);
  if (count > 3) {
    const group = page.locator("#miniCurrent .plan-group");
    assert.match(await group.innerText(), /4\s+дела/);
    // На телефоне остальные совпавшие планы перенесли на более позднее время.
    srv.state.events.slice(1, 4).forEach((event, index) => { event.time = `20:${30 + index * 10}`; });
    await page.evaluate(() => dayCheck());
  }
  await page.locator('#miniCurrent .mini-current[data-mini-open="11"]').waitFor();
  assert.equal(await page.locator("#miniCurrent .plan-group").count(), 0);
  await page.evaluate(() => setCollapsed(false));
  await page.locator('#next .nx-hero[data-id="11"]').waitFor();
  assert.equal(await page.locator("#next .plan-group").count(), 0);
  assert.equal(await page.locator(`#next .nx[data-id="${target.id}"]`).count(), 0);
  assert.deepEqual(await page.evaluate(() => window.__stress.errors), []);
});
