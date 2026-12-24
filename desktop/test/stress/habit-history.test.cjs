const test = require("node:test");
const assert = require("node:assert/strict");
const { serve } = require("./serve.cjs");

test("Кружок в истории меняет выбранный день, строки вчера и сегодня выровнены", {
  skip: !process.env.WIDGET_CHROME && "Укажите WIDGET_CHROME",
}, async t => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  rig.srv.reset("empty");
  const today = "2026-12-24", yesterday = "2026-12-23";
  const points = Array.from({ length: 14 }, (_, i) => {
    const day = `2026-12-${11 + i}`;
    if (i === 1) return { day, v: null };
    if (day === yesterday) return { day, v: 0, k: "skip", seen: { status: "skipped", count: 0 } };
    if (day === today) return { day, v: 0, k: "today", seen: { status: null, count: 0 } };
    return { day, v: 1, seen: { status: "done", count: 1 } };
  });
  const habit = { id: 7, title: "Увлажнение лица", days: "1234567", due: true, need: 1, status: null, count: 0,
    times: [], quiet: true, yesterday: { day: yesterday, ...points[12].seen, auto: true, need: 1 } };
  const panel = { mode: "habit", key: "habit:7", title: habit.title, habit,
    period: { from: points[0].day, to: today }, chart: { type: "dots", fmt: "int", today, points },
    numbers: [{ label: "Рекорд", v: 10, fmt: "int" }, { label: "За 30 дней", v: 13, of: 15, fmt: "int" }],
    full: { href: "/habits?h=7", label: "Привычка на сайте" } };
  Object.assign(rig.srv.state, { account: 98, tour_seen: true, habits: [habit], day: today });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 720, height: 980 }, locale: "ru-RU", reducedMotion: "reduce" });
  page.setDefaultTimeout(7500);
  const writes = [], errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/__ipc/invoke", route => {
    const { channel, args: [method, endpoint, body] } = route.request().postDataJSON();
    if (channel !== "api" || !endpoint?.startsWith("/api/habits/7/")) return route.continue();
    if (method === "GET") return route.fulfill({ json: { value: { panel } } });
    writes.push({ endpoint, body });
    const pt = points.find(x => x.day === body.day);
    pt.v = endpoint.endsWith("/unmark") ? 0 : 1;
    pt.seen = { count: pt.v, status: pt.v ? "done" : null };
    return route.fulfill({ json: { value: { ...pt.seen, undo: 13 } } });
  });
  await page.goto(rig.url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);
  await page.evaluate(() => { setCollapsed(false); hsOpen(7); });
  const rows = page.locator("#modePanel .lp-today");
  await rows.nth(1).waitFor();
  for (const selector of [".lp-ylab", ".al-ki", ".lp-b"]) {
    const x = await rows.locator(selector).evaluateAll(els => els.map(el => el.getBoundingClientRect().left));
    assert.equal(x[0], x[1]);
  }
  const graph = page.locator("#modePanel .lp-history");
  assert.equal(await graph.locator("button").count(), 13);
  const dot = graph.locator("button").first();
  const circle = await graph.locator("circle.lp-dot-c").first().boundingBox();
  await page.mouse.click(circle.x + circle.width / 2, circle.y + circle.height / 2);
  await graph.locator("circle.miss").waitFor();
  assert.deepEqual(writes, [{ endpoint: "/api/habits/7/unmark", body: { day: "2026-12-11", seen: { status: "done", count: 1 } } }]);
  await dot.press("Enter");
  await graph.locator("circle.miss").waitFor({ state: "detached" });
  assert.equal(writes[1].endpoint, "/api/habits/7/mark");
  assert.equal(writes[1].body.day, "2026-12-11");
  assert.equal(writes[1].body.status, "done");
  assert.equal(await dot.evaluate(el => el === document.activeElement), true);
  // Смена расписания. Вчерашняя строка остаётся, сегодняшняя и подсказка о следующем дне исчезают.
  habit.due = false;
  habit.next = "2026-12-27";
  points[13] = { day: today, v: null };
  await page.evaluate(() => hsFetch(7, false));
  assert.equal(await rows.count(), 1);
  assert.match(await rows.innerText(), /Вчера/);
  assert.doesNotMatch(await page.locator("#modePanel").innerText(), /Сегодня|следующий раз|27 дек/);
  assert.equal(await graph.locator(`button[data-day="${today}"]`).count(), 0);
  // При максимуме повторов счёт и обе кнопки должны помещаться в строке вчера.
  await page.evaluate(() => {
    const p = lp.steps[0];
    Object.assign(p.habit.yesterday, { auto: false, status: null, count: 11, need: 12 });
    p.yRes = { undo: 13 };
    hsDecorate(p, p);
    lpDraw(0);
  });
  const count = rows.locator(".lp-tstate");
  assert.equal(await count.innerText(), "11/12");
  assert.ok(await count.evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.deepEqual(errors, []);
});
