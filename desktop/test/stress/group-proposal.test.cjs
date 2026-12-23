const test = require("node:test");
const assert = require("node:assert/strict");
const { serve } = require("./serve.cjs");

test("Предложение группы в ответе на голосовое в свёрнутом виджете", {
  skip: !process.env.WIDGET_CHROME && "Для браузерного прогона укажите WIDGET_CHROME",
}, async t => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  rig.srv.reset("empty");
  Object.assign(rig.srv.state, { account: 98, tour_seen: true });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 720, height: 980 }, locale: "ru-RU", reducedMotion: "reduce" });
  page.setDefaultTimeout(7500);
  const writes = [], errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const group = { icon: "heart", color: 2, title: "Здоровье", titles: ["Записаться к стоматологу", "Заказать линзы", "Купить <витамины>"] };
  const proposal = { id: 12, status: "open", items: [{ kind: "task", title: group.title, detail: "3 задачи" }], picked: [0], add: "Создать группу", group };
  let status = "open";
  await page.route("**/__ipc/invoke", route => {
    const { channel, args: [method, endpoint, body] } = route.request().postDataJSON();
    const result = value => route.fulfill({ json: { value } });
    if (channel === "api" && endpoint === "/api/voice") return result({
      messageId: 7, undoable: true, heard: group.titles[0], text: "Записала.\nСоберём эти задачи в одну группу?", proposal,
      changes: [{ kind: "task", title: group.titles[0], ref: { tbl: "tasks", id: 9 } }],
    });
    if (channel === "api" && endpoint === "/api/proposals/12") {
      if (method === "GET") return result({ ...proposal, status });
      writes.push(body);
      return result(body.action === "add" ? { done: true, undoable: true, messageId: 42, text: "Группа создана." } : { done: true, text: "Хорошо." });
    }
    if (channel === "api" && endpoint === "/api/undo") {
      writes.push(body);
      return result({ text: "Отменила." });
    }
    return route.continue();
  });
  await page.goto(rig.url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);
  await page.evaluate(() => setCollapsed(true));
  const card = page.locator("#bubble .prop-group");
  const buttons = page.locator("#bubbleActions");
  const send = async () => {
    await page.evaluate(() => enqueue("/api/voice", { id: crypto.randomUUID(), audio: "fake" }, "Голосовое", true));
    await card.waitFor();
  };
  await send();
  assert.equal(await card.locator("summary .group-icon").count(), 1);
  assert.match(await card.locator("summary").innerText(), /Здоровье\s*3 задачи/);
  assert.equal(await card.locator("input").count(), 0);
  await card.locator("summary").click();
  assert.deepEqual(await card.locator("li").allTextContents(), group.titles);
  assert.deepEqual(await buttons.locator("[data-p]").allTextContents(), ["Не сейчас", "Создать группу"]);
  assert.deepEqual(writes, []);
  await buttons.locator('[data-p="add"]').click();
  await page.getByText("Группа создана.", { exact: true }).first().waitFor();
  await buttons.locator('[data-i="undo"]').click();
  await page.waitForFunction(() => document.querySelector("#bubbleText").textContent === "Отменила.");
  assert.deepEqual(writes, [{ action: "add", picked: [0] }, { messageId: 42 }]);
  assert.equal(await page.evaluate(() => collapsed), true);

  await send();
  await buttons.locator('[data-p="decline"]').click();
  await card.waitFor({ state: "detached" });
  await buttons.locator('[data-i="undo"]').click();
  await page.waitForFunction(() => document.querySelector("#bubbleText").textContent === "Отменила.");
  assert.deepEqual(writes.slice(2), [{ action: "decline" }, { messageId: 7 }]);

  await send();
  await buttons.evaluate(actions => {
    actions.querySelector('[data-i="undo"]').click();
    actions.querySelector('[data-p="add"]').click();
  });
  await card.waitFor({ state: "detached" });
  assert.deepEqual(writes.slice(4), [{ messageId: 7 }]);

  await send();
  await page.mouse.move(0, 0);
  await page.evaluate(() => { propRun.left = 0; });
  await page.locator("#bubble.hidden").waitFor();
  await send();
  status = "expired"; // доска изменилась в другом окне
  await page.locator("#bubble.hidden").waitFor();
  assert.deepEqual(writes.slice(5), [{ action: "expire" }]);
  assert.deepEqual(errors, []);
});

test("Папка в облачке, выбор без диктовки и переход к свёрнутой группе", {
  skip: !process.env.WIDGET_CHROME && "Укажите WIDGET_CHROME",
}, async t => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  rig.srv.reset("empty");
  Object.assign(rig.srv.state, { account: 98, tour_seen: true });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 720, height: 980 }, locale: "ru-RU", reducedMotion: "reduce" });
  page.setDefaultTimeout(7500);
  const writes = [], errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const groups = Array.from({length: 24}, (_,i) => ({ id: i+1, title: "Группа " + (i+1), icon: "heart", color: 2, pos: i, style: "plain" }));
  const group = groups.at(-1);
  Object.assign(rig.srv.state, { task_groups: groups, tasks: [{ id: 700, title: "Открытка", group_id: group.id }] });
  await page.route("**/__ipc/invoke", route => {
    const { channel, args: [, endpoint, body] } = route.request().postDataJSON();
    if (channel !== "api" || endpoint !== "/api/input/group") return route.continue();
    writes.push(body);
    return route.fulfill({ json: { value: { text: "Добавлена 1 задача", messageId: 7, undoable: true,
      changes: [{ kind: "task", title: "Открытка", group, ref: { tbl: "tasks", id: 700 } }] } } });
  });
  await page.goto(rig.url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);
  await page.evaluate(groups => {
    setCollapsed(false);
    tgToggle(document.querySelector('[data-tg="24"]'), true);
    document.querySelector("#body").scrollTop = 0;
    say("В какую группу?", { groupChoice: { messageId: 7, groups, title: "Открытка" } });
  }, groups);
  const choices = page.locator("#bubble .folder-choices");
  await choices.waitFor();
  if (process.env.WIDGET_GROUP_SHOTS) {
    await page.waitForFunction(() => document.querySelector("#bubbleText").textContent.includes("Открытка"));
    await page.screenshot({path: process.env.WIDGET_GROUP_SHOTS + "/folders.png", animations:"disabled"});
  }
  assert.equal(await choices.locator("button:visible").count(), 4);
  await page.locator("#bubbleActions [data-rest]").click();
  await choices.locator('[data-folder="24"]').click();
  await page.locator("#bubble .card .folder-badge").waitFor();
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-tg-toggle="24"]');
    const body = document.querySelector("#body");
    return el.getAttribute("aria-expanded") === "true" && body.scrollTop > 0 &&
      el.getBoundingClientRect().bottom <= body.getBoundingClientRect().bottom;
  });
  if (process.env.WIDGET_GROUP_SHOTS)
    await page.screenshot({path: process.env.WIDGET_GROUP_SHOTS + "/folder-result.png", animations:"disabled"});
  assert.deepEqual(writes, [{ messageId: 7, groupId: 24 }]);
  await page.evaluate(() => {
    setCollapsed(true);
    say("Сохранено", { stay:true, changes: [{kind:"event", title:"Созвон", detail:"23 декабря, Ср 17:00",
      edit: {time:"17:00",end_time:"18:00"}, group:data.task_groups.at(-1), ref:{tbl:"events",id:12}}] });
  });
  assert.equal(await page.locator("#bubble .card-detail").textContent(), "23 декабря, Ср 17:00–18:00");
  assert.equal(await page.evaluate(() => collapsed), true);
  assert.deepEqual(errors, []);
});
