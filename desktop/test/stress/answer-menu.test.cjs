// Узкий прогон браузера в дополнение к проверкам DOM в widget-amend.test.cjs.
// WIDGET_CHROME — путь к исполняемому файлу Chrome/Chromium, playwright доступен через NODE_PATH.
// node --test desktop/test/stress/answer-menu.test.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
const { serve } = require("./serve.cjs");
const { boot, loggedIn } = require("./harness.cjs");
const fake = require("./fake-server.cjs");

const manual = "/api/correct/manual";
const ask = "/api/correct";
const message = "завтра в 15 стоматолог";
const two = () => ({
  text: "Записала созвон и задачу.",
  changes: [
    { kind: "event", title: "Созвон", detail: "Завтра 16:00", ref: { tbl: "events", id: 25 },
      edit: { title: "Созвон", date_iso: fake.dayPlus(1), time: "16:00", end_time: null } },
    { kind: "task", title: "Вопросы", ref: { tbl: "tasks", id: 26 },
      edit: { title: "Вопросы", due_date: null } },
  ],
});

test("облачко → IPC: ручная правка конкретной карточки, повтор, устаревшие данные и отмена", async (t) => {
  const srv = await fake.create().listen();
  const h = boot({ settings: loggedIn(srv.url) });
  t.after(async () => { h.stop(); await srv.close(); });
  await h.ready();
  const post = (p, body) => h.invoke("api", ["POST", p, body]);
  const { messageId, changes: [event] } = await post("/api/input", { id: "input", text: message });
  const body = { messageId, ref: event.ref, seen: event.edit, id: "move", set: { time: "15:15" } };
  const moved = await post(manual, body);
  assert.equal(moved.changes[0].edit.time, "15:15");
  assert.equal((await post(manual, body)).duplicate, true);
  const old = await post(manual, { ...body, id: "old", set: { title: "Уже поздно" } });
  assert.equal(old.stale, true);
  assert.deepEqual(old.changes, moved.changes);
  assert.equal(srv.counts()["POST " + ask], undefined);
  await post("/api/undo", { messageId });
  const gone = await post(manual, { ...body, id: "gone", seen: moved.changes[0].edit });
  assert.equal(gone.undoable, false);
  assert.deepEqual(gone.changes, []);

  srv.nextReply = two();
  const pair = await post("/api/input", { id: "pair", text: "Две записи" });
  const [plan, task] = pair.changes;
  const due = fake.dayPlus(4);
  const dated = await post(manual, { messageId: pair.messageId, ref: task.ref, seen: task.edit, id: "due", set: { due_date: due } });
  assert.deepEqual(dated.changed, ["tasks:26"]);
  assert.deepEqual(dated.changes[0].edit, plan.edit);
  assert.equal(dated.changes[1].edit.due_date, due);
});

test("виджет в Chrome: три точки, перенос и отмена правки без модели, переспрос Рины, закрытие и отмена записи", {
  skip: !process.env.WIDGET_CHROME && "Для браузерного прогона укажите WIDGET_CHROME",
}, async (t) => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 620, height: 760 }, locale: "ru-RU", reducedMotion: "reduce", serviceWorkers: "block" });
    page.setDefaultTimeout(7500);
    const origin = new URL(rig.url).origin;
    await page.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(rig.url, { waitUntil: "domcontentloaded" });
    const chat = page.locator("#chatInput:visible, #miniInput:visible").first();
    const more = page.locator("#bubble:not(.typing) #bubbleActions [data-i=more]");
    const menu = page.locator("#answerMenu");
    const amend = page.locator("#amendInput");
    const open = async () => { await more.click(); await menu.waitFor(); };
    const choose = (key) => menu.locator('[data-edit="' + key + '"]').click();
    const pickTask = () => menu.locator('[data-pick="1"]').click();
    const save = () => menu.locator("[type=submit]:visible").click();
    const send = async (text) => {
      await chat.fill(text);
      await chat.press("Enter");
      await more.waitFor();
      assert.equal(await amend.isVisible(), false);
      assert.equal(await menu.isVisible(), false);
      assert.equal(await page.locator("#bubbleActions [data-i=undo]:visible, #answerMenu [data-i=undo]:visible").count(), 0);
      assert.match(await page.locator("#bubbleActions [data-i=close]").innerText(), /Закрыть/);
    };
    const savedTime = (time) => page.locator("#bubbleCards .card-detail").filter({ hasText: time }).waitFor();
    await send(message);
    await open();
    assert.ok(await page.evaluate(() => amendHeld()));
    assert.ok(await menu.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
    }));
    if (process.env.WIDGET_MENU_SCREENSHOT) {
      await page.locator("#bubbleCards .card").evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
      await page.screenshot({ path: process.env.WIDGET_MENU_SCREENSHOT });
    }
    await choose("when");
    const time = menu.locator("input:visible");
    await time.fill("25:10");
    assert.ok(await menu.locator("[type=submit]:visible").isDisabled());
    await time.press("Escape");
    await choose("when");
    await menu.locator('[data-step="15"]').click();
    await save();
    await savedTime("15:15");
    await open();
    await choose("revert");
    await savedTime("15:00");
    await open();
    await choose("name");
    await menu.locator("textarea:visible").fill("К врачу");
    await save();
    await page.locator("#bubbleCards .card-title").filter({ hasText: "К врачу" }).waitFor();
    assert.equal(rig.srv.counts()["POST " + manual], 3);
    assert.equal(rig.srv.counts()["POST " + ask], undefined);
    await open();
    await choose("rina");
    await amend.fill("в 7");
    await amend.press("Enter");
    await page.locator("#bubbleText").filter({ hasText: "утра или вечера" }).waitFor();
    await amend.fill("утра");
    await amend.press("Enter");
    await savedTime("07:00");
    assert.equal(rig.srv.counts()["POST " + ask], 2);
    await page.locator("#bubbleActions [data-i=close]").click();
    // У закрытого облачка остаётся место под анимацию, скрытие — через opacity и pointer-events.
    await page.locator("#bubble.hidden").waitFor({ state: "attached" });
    assert.equal(rig.srv.counts()["POST /api/undo"], undefined);
    rig.srv.nextReply = two();
    await send("Две записи");
    await open();
    await choose("when");
    await pickTask();
    const due = fake.dayPlus(4);
    await menu.locator("input[type=date]:visible").fill(due);
    await save();
    const task = page.locator('#bubbleCards [data-ref="tasks:26"]');
    await task.locator(".card-detail").filter({ hasText: "до " }).waitFor();
    assert.equal(rig.srv.records.get("tasks:26").due_date, due);
    assert.equal(rig.srv.counts()["POST " + ask], 2);
    await open();
    await choose("rina");
    await pickTask();
    await amend.fill("назови Подготовить вопросы");
    await amend.press("Enter");
    await task.locator(".card-title").filter({ hasText: "Подготовить вопросы" }).waitFor();
    assert.equal(rig.srv.corrects.at(-1).target, "tasks:26");
    assert.equal(rig.srv.records.get("events:25").title, "Созвон");
    assert.equal(rig.srv.records.get("tasks:26").due_date, due);
    await open();
    await menu.locator("[data-i=undo]").click();
    await page.locator("#bubbleText").filter({ hasText: "Отменила" }).waitFor();
    assert.equal(rig.srv.counts()["POST /api/undo"], 1);
    assert.equal(rig.srv.records.has("events:25"), false);
    assert.equal(rig.srv.records.has("tasks:26"), false);
    // Оставили редактор открытым и переименовали задачу с другого устройства.
    rig.srv.nextReply = two();
    await send("Ещё две записи");
    await open();
    await choose("name");
    await pickTask();
    await menu.locator("textarea").fill("Локальная правка");
    rig.srv.records.get("tasks:26").title = "Уже поправлено на телефоне";
    await save();
    await task.locator(".card-title").filter({ hasText: "Уже поправлено на телефоне" }).waitFor();
    assert.equal(rig.srv.records.get("tasks:26").title, "Уже поправлено на телефоне");
    assert.equal(rig.srv.counts()["POST " + ask], 3);
    assert.deepEqual(await page.evaluate(() => window.__stress.errors), []);
  } finally {
    await browser.close();
  }
});
