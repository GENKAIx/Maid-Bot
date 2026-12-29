// Единая форма на настоящем widget.html с подменой только обращений к серверу.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { serve } = require("./serve.cjs");

test("Панель дня — дело без даты, срок, время в группе и синхронизация", {
  skip: !process.env.WIDGET_CHROME && "Для браузерного прогона укажите WIDGET_CHROME",
}, async (t) => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  const { srv } = rig;
  srv.reset("empty");
  const d = new Date();
  d.setHours(15, 20, 0, 0);
  srv.shiftMs = d.getTime() - Date.now();
  const state = srv.state;
  const home = { id: 21, title: "Семья", color: 2, pos: 0, style: "outline" };
  Object.assign(state, { account: 98, tour_seen: true, wake_at: "07:00", bed: "23:00", event_groups: true,
    task_groups: [home, { ...home, id: 22, title: "Сценарии для следующего выпуска", color: 1, pos: 1 }], grouped_events_done: [] });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 720, height: 980 }, locale: "ru-RU", reducedMotion: "reduce" });
  page.setDefaultTimeout(7500);
  const errors = [], writes = [];
  let release, attempts = 0;
  const pending = new Promise(resolve => { release = resolve; });
  page.on("pageerror", e => errors.push(e.message));
  const origin = new URL(rig.url).origin;
  await page.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/__ipc/invoke") {
      const { channel, args: [method, endpoint, body] } = req.postDataJSON();
      if (channel === "api" && method === "POST" && /^\/api\/(tasks|events|events\/11\/group|task-groups)$/.test(endpoint)) {
        if (body.title === "Сохранить черновик") {
          attempts++;
          await pending;
          return route.fulfill({ json: { error: "Не удалось сохранить" } });
        }
        writes.push({ endpoint, body });
        const row = { ...body, id: endpoint === "/api/tasks" ? 10 + writes.length : 11 };
        if (endpoint === "/api/tasks") state.tasks.push(row);
        if (endpoint === "/api/events") state.events.push({ ...row, date_iso: body.date, status: "active" });
        if (endpoint.endsWith("/group")) state.events[0].group_id = body.group_id;
        if (endpoint === "/api/task-groups") state.task_groups.push({ ...row, pos: 3 });
        return route.fulfill({ json: { value: { ...row, undo: writes.length } } });
      }
    }
    return route.continue();
  });
  const form = page.locator(".pl-newplan");
  const input = form.locator(".np-title");
  const pick = k => form.locator(`[data-pick="${k}"]`);
  const clear = k => form.locator(`[data-clear="${k}"]`);
  const open = async () => {
    await page.evaluate(() => { if ($("#planClock").classList.contains("hidden")) togglePlansOn(data.day); });
    await page.locator("#planClock .pl-add").click();
    await input.waitFor();
  };
  const capture = async (name, target = page) => {
    if (process.env.WIDGET_ITEM_SHOTS) {
      await target.screenshot({ path: path.join(process.env.WIDGET_ITEM_SHOTS, name + ".png"), animations: "disabled" });
    }
  };
  await page.goto(rig.url + "?shift=" + srv.shiftMs, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);
  const [day, next] = await page.evaluate(() => { setCollapsed(false); return [data.day, dayAfter(data.day, 1)]; });
  await open();
  await capture("item-empty");
  assert.deepEqual(await form.locator("[data-pick]").allTextContents(), ["Дата", "Время", "Группа"]);
  await input.fill("Полить цветы");
  await input.press("Enter");
  await form.waitFor({ state: "detached" });
  assert.deepEqual(writes, [{ endpoint: "/api/tasks", body: { title: "Полить цветы", due_date: null } }]);
  await open();
  await input.fill("Купить подарок маме");
  await pick("date").click();
  await capture("item-week", form);
  // Общий календарь в облачке светлый. В тёмной форме фон и подписи должны оставаться контрастными.
  const checkWeek = async () => {
    const colors = await form.locator(".mv-day").evaluateAll(days => days.map(btn => {
      const rgb = value => value.match(/[\d.]+/g).map(Number);
      const [r, g, b, a = 1] = rgb(getComputedStyle(btn).backgroundColor);
      const base = rgb(getComputedStyle(btn.closest("form")).backgroundColor);
      const luminance = channels => channels.slice(0, 3).reduce((sum, v, i) => {
        const c = v / 255;
        return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      }, 0);
      const bg = luminance([r, g, b].map((v, i) => v * a + base[i] * (1 - a)));
      const ratios = [btn, btn.querySelector("b"), btn.querySelector("span")].map(el => {
        const fg = luminance(rgb(getComputedStyle(el).color));
        return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      });
      return [btn.className, Math.min(...ratios)];
    }));
    assert.equal(colors.length, 7);
    for (const [name, ratio] of colors) assert.ok(ratio >= 4.5, `${name} — контраст ${ratio.toFixed(2)}:1`);
  };
  await checkWeek();
  const weekend = form.locator(".mv-day.off").last();
  await weekend.hover();
  await checkWeek();
  await weekend.click();
  await pick("date").click();
  await form.locator(".mv-day.off.on").waitFor();
  await checkWeek();
  await capture("item-week-selected", form);
  const selectedBg = await weekend.evaluate(el => getComputedStyle(el).backgroundColor);
  await form.locator('[data-mv="month"]').click();
  await form.locator(".mv-d.off.on").hover();
  assert.equal(await form.locator(".mv-d.off.on").evaluate(el => getComputedStyle(el).backgroundColor), selectedBg);
  await capture("item-calendar");
  await form.locator('[data-mv="week"]').click();
  await form.locator(`[data-day="${next}"]`).click();
  await pick("group").click();
  await capture("item-groups");
  await form.locator('[data-group="21"]').click();
  await capture("item-due");
  await pick("time").click();
  await form.locator(".np-time").fill("25:40");
  await form.locator(".np-time").press("Enter");
  await form.locator(".np-error").waitFor();
  assert.equal(writes.length, 1);
  await clear("time").click();
  await form.locator("[type=submit]").click();
  await form.waitFor({ state: "detached" });
  assert.deepEqual(writes[1], { endpoint: "/api/tasks", body: { title: "Купить подарок маме", due_date: next, group_id: 21 } });
  await page.waitForFunction(() => data.tasks.length === 2);
  assert.equal(await page.evaluate(() => clockDay), day, "после сохранения остаёмся на том же дне");
  await open();
  await input.fill("Позвонить маме");
  await pick("time").click();
  await form.locator(".np-time").fill("19-20");
  assert.equal(await pick("date").textContent(), "Сегодня");
  await pick("group").click();
  await form.locator('[data-group="21"]').click();
  await capture("item-plan");
  await input.press("Enter");
  const group = id => page.locator(`.task-group[data-tg="${id}"]`);
  await group(21).locator('[data-pid="11"]').waitFor();
  assert.deepEqual(writes[2], { endpoint: "/api/events", body: { title: "Позвонить маме", date: day, time: "19:00", end_time: "20:00", group_id: 21 } });
  assert.equal(await page.locator("#section-tasks [data-pid='11']").count(), 1);
  await page.evaluate(() => hideClock());
  await page.locator("#planClock.hidden").waitFor({ state: "attached" });
  await group(21).locator('[data-pid="11"]').click({ button: "right" });
  await page.locator('.pl-menu [data-act="group"]').click();
  await page.locator('[data-target="22"]').click();
  await group(22).locator('[data-pid="11"]').waitFor();
  assert.equal(await page.locator("#planClock.hidden").count(), 1, "смена группы не открывает панель дня");
  assert.deepEqual(writes[3], { endpoint: "/api/events/11/group", body: { group_id: 22, if_group: 21 } });
  assert.equal(await group(0).locator('[data-tid="11"]').count(), 1, "задача с таким же номером не затронута");
  state.grouped_events_done.push({ ...state.events.pop(), status: "done" });
  await page.evaluate(() => load());
  await group(22).locator("[data-reopen-plan]").waitFor();
  assert.equal(await group(22).locator(".tg-count.full").getAttribute("title"), "Выполнено сегодня 1 из 1");
  assert.equal(await group(22).locator(".tg-count.full svg").count(), 1);
  await open();
  await input.fill("Отправить макет");
  await pick("group").click();
  await form.locator('[data-group="22"]').click();
  state.task_groups.pop();
  state.grouped_events_done = [];
  await page.evaluate(() => load());
  await input.press("Enter");
  await form.locator(".np-error").waitFor();
  await clear("group").click();
  await pick("date").click();
  await form.locator(`[data-day="${day}"]`).click();
  await clear("date").click();
  await input.press("Escape");
  assert.equal(writes.length, 4);
  await open();
  await input.fill("Полить лимоны");
  await pick("time").click();
  await form.locator(".np-time").fill("1830");
  await clear("time").click();
  assert.equal(await pick("date").textContent(), "Дата");
  await pick("group").click();
  await form.locator(".np-create").click();
  const fresh = form.getByRole("textbox", { name: "Название группы" });
  await fresh.fill("Сад");
  await fresh.press("Enter");
  await page.waitForFunction(() => document.querySelector('[data-pick="group"]')?.textContent === "Сад");
  await input.press("Enter");
  await form.waitFor({ state: "detached" });
  assert.deepEqual(writes.at(-1), { endpoint: "/api/tasks", body: { title: "Полить лимоны", due_date: null, group_id: 11 } });
  await open();
  await input.fill("Сохранить черновик");
  await form.locator("[type=submit]").dblclick();
  release();
  await form.locator(".np-error").waitFor();
  assert.equal(attempts, 1);
  assert.equal(await input.inputValue(), "Сохранить черновик");
  assert.equal(await input.isEditable(), true);
  assert.deepEqual(errors, []);
});
