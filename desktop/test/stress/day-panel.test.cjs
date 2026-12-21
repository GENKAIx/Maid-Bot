// Настоящий виджет с фиксированным временем и делами из локального стенда.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { serve } = require("./serve.cjs");
const { dayKey } = require("./fake-server.cjs");

test("Облачко задач, контур текущего плана и окна панели дня", {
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
  const day = dayKey(d);
  const titles = ["Зарегистрировать студию", "Запустить завод для создания персонажей", "Выбрать часы для мамы", "Купить чай"];
  Object.assign(srv.state, {
    account: 98, tour_seen: true, wake_at: "07:00", bed: "23:00",
    tasks: titles.map((title, i) => ({ id: i + 1, title, due_date: day, status: "open" })),
    events: [{ id: 8, date_iso: day, title: "Согласовать иллюстрации для новой главы дневника", time: "15:15", end_time: "16:00", status: "active", color: 2 }],
  });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 720, height: 920 }, locale: "ru-RU" });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const shot = async name => {
    if (process.env.WIDGET_ITEM_SHOTS) {
      await page.screenshot({ path: path.join(process.env.WIDGET_ITEM_SHOTS, name + ".png"), animations: "disabled" });
    }
  };
  await page.goto(rig.url + "?shift=" + srv.shiftMs, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);
  await page.evaluate(() => {
    hideBubble();
    setCollapsed(true);
    cfg.fx = "festive";
    cfg.typing = "silent";
    cfg.typeSpeed = "fast";
    rinaApply({ phrases: { softTasks: [{ t: "Оставлю тут список на сегодня. Вдруг пригодится." }] } });
    showSoftReminder({ key: "softTasks", ...taskNoteList(data.tasks), label: "Задачи", ask: "today" },
      { ms: 0, stay: true, mood: "bell" });
  });
  const marks = page.locator("#bubbleText .task-mark");
  await marks.last().waitFor();
  assert.deepEqual(await marks.allTextContents(), titles);
  assert.equal(await marks.first().getAttribute("data-fx"), "mark");
  await page.waitForFunction(n => document.querySelectorAll("#bubbleText .task-mark.fx.go").length === n && !typing, titles.length);
  // Жёлтая заливка охватывает текст, в том числе при переносе на следующую строку.
  const fills = await marks.evaluateAll(nodes => nodes.map(node => {
    const style = getComputedStyle(node);
    return 100 - parseFloat(style.getPropertyValue("--top")) - parseFloat(style.getPropertyValue("--bot"));
  }));
  assert.ok(fills.every(coverage => coverage >= 80));
  assert.ok(await marks.nth(1).evaluate(node => node.getClientRects().length > 1));
  assert.equal(await page.locator("#bubbleText").evaluate(e => e.scrollWidth <= e.clientWidth + 1), true);
  await page.locator("#mini.live .mini-outline").waitFor();
  await shot("task-note-21");
  // В длинном списке можно сразу дойти до последнего названия, кнопка не уезжает.
  const many = [...titles, ...Array.from({ length: 20 }, (_, i) => "Отправить макет №" + (i + 1)), "Разобрать почту"];
  await page.evaluate(titles => {
    hideBubble();
    showSoftReminder({ key: "softTasks", ...taskNoteList(titles.map(title => ({ title }))), label: "Задачи", ask: "today" },
      { ms: 0, stay: true, mood: "bell" });
  }, many);
  assert.deepEqual(await marks.allTextContents(), many);
  assert.equal(await page.evaluate(() => typing === null), true);
  const text = page.locator("#bubbleText");
  assert.equal(await text.evaluate(el => el.scrollHeight > el.clientHeight && el.scrollTop === 0), true);
  const ack = page.locator("#bubbleActions .reminder-ok");
  const top = (await ack.boundingBox()).y;
  await text.evaluate(el => { el.scrollTop = el.scrollHeight; });
  assert.equal(await marks.last().evaluate(el => el.getBoundingClientRect().bottom <= el.parentElement.getBoundingClientRect().bottom + 1), true);
  assert.equal((await ack.boundingBox()).y, top);
  await shot("task-note-long-21");
  await ack.click();
  await page.evaluate(() => hideBubble());
  await shot("live-mini-21");
  await page.locator("#mini.live .mini-top").click({ position: { x: 10, y: 8 } });
  await page.locator(".mini-outline").waitFor({ state: "hidden" });
  await page.evaluate(() => { setCollapsed(false); togglePlansOn(data.day); });
  const panel = page.locator("#planClock:not(.hidden)");
  await panel.locator(".pl-add").click();
  const form = page.locator(".pl-newplan");
  await form.locator(".np-title").fill("Черновик");
  async function checkHeld(menu) {
    await page.mouse.move(2, 2);
    await page.evaluate(() => { clockHover = false; hideClockLater(5); });
    await page.waitForTimeout(100);
    assert.ok(await panel.count(), "при вводе панель не уходит по таймеру");
    assert.ok(await menu.count());
    await page.evaluate(() => hideClock());
    assert.equal(await menu.count(), 0, "принудительно закрытая панель забирает форму");
    assert.equal(await panel.count(), 0);
  }
  await checkHeld(form);
  await page.evaluate(() => togglePlansOn(data.day));
  await panel.locator('[data-task="1"]').click({ button: "right" });
  await page.locator('[data-act="repeat"]').click();
  const repeat = page.locator(".pl-menu.rp-box");
  await repeat.waitFor();
  assert.equal(await repeat.locator(".rp-top b").textContent(), "🔁 Серия планов");
  assert.equal(await repeat.locator("[data-save]").textContent(), "Создать серию");
  await shot("series-21");
  await checkHeld(repeat);
  await page.evaluate(() => openRepeat(data.events[0]));
  await repeat.waitFor();
  await page.evaluate(() => hideClock());
  assert.equal(await repeat.count(), 1, "окно из ленты не зависит от закрытой панели");
  await page.keyboard.press("Escape");
  assert.equal(await repeat.count(), 0);
  assert.deepEqual(errors, []);
});
