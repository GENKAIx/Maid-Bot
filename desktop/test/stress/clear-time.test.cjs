const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { serve } = require("./serve.cjs");
const { dayKey, dayPlus } = require("./fake-server.cjs");

test("Окно времени снимает час плана отдельно от срока задачи", {
  skip: !process.env.WIDGET_CHROME && "Для браузерного прогона укажите WIDGET_CHROME",
}, async t => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  const { srv } = rig;
  const now = new Date();
  now.setHours(15, 20, 0, 0);
  srv.shiftMs = now.getTime() - Date.now();
  srv.reset("empty");
  const slot = { date_iso: dayKey(now), time: "16:00", end_time: "16:45" };
  const due = dayPlus(-2, now);
  Object.assign(srv.state, {
    account: 98, tour_seen: true, wake_at: "07:00", bed: "23:00",
    events: [{ id: 8, title: "Созвон", ...slot, status: "active" }],
    tasks: [{ id: 1, title: "Зарегистрировать студию", due_date: due, status: "open" },
      { id: 2, title: "Купить чай", due_date: null, status: "open" }],
  });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 720, height: 920 }, locale: "ru-RU", reducedMotion: "reduce" });
  page.setDefaultTimeout(20000);
  const writes = [], errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const origin = new URL(rig.url).origin;
  await page.route("**/*", route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/__ipc/invoke") {
      const { channel, args: [method, endpoint, body] } = req.postDataJSON();
      if (channel === "api" && method === "POST" && /^\/api\/(tasks|events)\//.test(endpoint)) {
        writes.push({ endpoint, body });
        if (endpoint.startsWith("/api/tasks/")) {
          srv.state.tasks.find(t => endpoint === "/api/tasks/" + t.id).due_date = null;
        }
        if (endpoint === "/api/events/8/task") {
          srv.state.events = [];
          srv.state.tasks.push({ id: 3, title: "Созвон", due_date: slot.date_iso, status: "open" });
        }
        return route.fulfill({ json: { value: { undo: 321 } } });
      }
    }
    return route.continue();
  });
  await page.goto(rig.url + "?shift=" + srv.shiftMs, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);
  await page.evaluate(() => { hideBubble(); setCollapsed(false); folded.tasks = false; render(); });
  const form = page.locator(".tm-box");
  const clear = form.locator("[data-clear]");
  const save = form.locator("[data-save]");
  async function edit(selector, name) {
    await page.locator(selector).click({ button: "right" });
    assert.equal(await page.locator('.pl-menu [data-act="nodue"]').count(), name === "dated" ? 1 : 0);
    assert.equal(await page.locator('.pl-menu [data-act="notime"]').count(), name === "timed" ? 1 : 0);
    await page.locator('.pl-menu [data-act="time"]').click();
    await form.waitFor();
    if (process.env.WIDGET_ITEM_SHOTS) {
      await form.screenshot({ path: path.join(process.env.WIDGET_ITEM_SHOTS, name + ".png") });
    }
  }
  await edit('#body [data-tid="2"]', "undated");
  assert.equal(await clear.count(), 0, "дата по умолчанию не является сроком");
  assert.equal(await save.isDisabled(), true);
  await form.locator('[data-in="time"]').fill("17:30");
  assert.equal(await save.isEnabled(), true);
  await page.keyboard.press("Escape");
  await edit('#body [data-tid="1"]', "dated");
  assert.equal(await clear.textContent(), "Убрать срок");
  await clear.press("Enter");
  await page.waitForFunction(() => !data.tasks.find(t => t.id === 1).due_date);
  await page.evaluate(() => { hideBubble(); hideClock(); });
  await edit('#next .nx-row[data-id="8"]', "timed");
  assert.equal(await clear.textContent(), "Убрать время");
  await clear.click();
  await page.waitForFunction(() => !data.events.length);
  await page.evaluate(() => { hideBubble(); hideClock(); });
  // Задача на сегодня без папки остаётся в ленте планов до снятия срока.
  await page.locator('#next .nx-task[data-task="3"]').click({ button: "right" });
  await page.locator('.pl-menu [data-act="nodue"]').click();
  await page.waitForFunction(() => data.tasks.find(t => t.id === 3)?.due_date === null);
  await page.locator('#body [data-tid="3"]').waitFor();
  assert.deepEqual(writes, [
    { endpoint: "/api/tasks/1", body: { due_date: null, if_due: due, if_status: "open" } },
    { endpoint: "/api/events/8/task", body: { if_slot: slot } },
    { endpoint: "/api/tasks/3", body: { due_date: null, if_due: slot.date_iso, if_status: "open" } },
  ]);
  assert.deepEqual(errors, []);
});
