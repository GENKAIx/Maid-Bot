// Проверяем фактические координаты на widget.html, в том числе перенос из «Без группы».
const test = require("node:test");
const assert = require("node:assert/strict");
const { serve } = require("./serve.cjs");

test("Поднятая карточка, зазор между строками, отмена и посадка после ответа сервера", {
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
  const tasks = [
    { id: 11, title: "Забрать посылку из магазина на соседней улице" },
    { id: 12, title: "Купить новый светильник", group_id: 21 },
    { id: 13, title: "Скачать карту метро", group_id: 21 },
  ];
  Object.assign(srv.state, { tasks, account: 98, tour_seen: true, wake_at: "07:00", bed: "23:00",
    task_groups: [{ id: 21, title: "Дом", style: "tint", color: 2, pos: 0 }] });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 720, height: 980 }, locale: "ru-RU", reducedMotion: "no-preference" });
  page.setDefaultTimeout(12000);
  const errors = [], writes = [];
  page.on("pageerror", e => errors.push(e.message));
  const origin = new URL(rig.url).origin;
  await page.route("**/*", route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/__ipc/invoke") {
      const { channel, args: [method, endpoint, body] } = req.postDataJSON();
      if (channel === "api" && method === "POST" && endpoint.startsWith("/api/task-groups")) {
        writes.push({ endpoint, body });
        if (endpoint.endsWith("/move")) {
          for (const row of tasks) if (body.ids.includes(row.id)) row.group_id = body.group_id;
        }
        return route.fulfill({ json: { value: { undo: writes.length } } });
      }
    }
    return route.continue();
  });
  const row = id => page.locator('li[data-tid="' + id + '"] .t');
  const head = id => page.locator('[data-tg-toggle="' + id + '"]');
  const gap = page.locator(".tg-gap");
  const drag = async (from, to, ratio) => {
    const a = await from.boundingBox(), b = await to.boundingBox();
    await page.mouse.move(a.x + 7, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 8, b.y + b.height * ratio, { steps: 8 });
    await gap.waitFor();
    await page.evaluate(() => Promise.all([...document.querySelectorAll(".tg-shift, .tg-lift")]
      .flatMap(el => el.getAnimations()).map(anim => anim.finished)));
  };
  await page.goto(rig.url + "?shift=" + srv.shiftMs, { waitUntil: "domcontentloaded", timeout: 35000 });
  await page.waitForFunction(() => data?.account === 98);
  await page.evaluate(() => setCollapsed(false));
  await row(11).waitFor();
  await page.waitForFunction(() => tgCanAnimate(document.querySelector("#section-tasks")));
  const source = await page.locator('[data-tg="0"]').boundingBox();
  const next = await head(21).boundingBox();
  await drag(head(0), head(21), .5);
  assert.equal(await page.locator('.tg-lift[aria-hidden="true"] .task-group').count(), 1);
  assert.equal(await head(0).count(), 1, "копия не перехватывает выбор");
  assert.ok(Math.abs((await gap.boundingBox()).height - source.height) < 1);
  assert.ok((await head(21).boundingBox()).y <= next.y - source.height + 1);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.equal(await gap.count(), 0);
  assert.equal(await head(0).getAttribute("aria-expanded"), "true");
  assert.equal(writes.length, 0);

  const first = await row(11).boundingBox();
  const last = await row(12).boundingBox();
  await drag(row(11), row(12), .13);
  assert.ok((await row(13).boundingBox()).y < last.y - first.height);
  const slot = await gap.boundingBox();
  assert.ok(Math.abs(slot.y + slot.height - last.y) < 5);
  await page.mouse.up();
  await page.waitForFunction(() => data.tasks.find(t => t.id === 11).group_id === 21);
  await page.locator(".tg-lift").waitFor({ state: "detached" });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].body.before_id, 12);
  assert.equal(await page.locator(".tg-shift, .tg-gap, .tg-origin").count(), 0);
  assert.deepEqual(errors, []);
});
