// Настоящее вечернее письмо в виджете, с подменой только сервера.
const test = require("node:test");
const assert = require("node:assert/strict");
const { serve } = require("./serve.cjs");

test("Итог из почты и при доставке — совет, оценка недели, закрытие без оценки", {
  skip: !process.env.WIDGET_CHROME && "Для браузерного прогона укажите WIDGET_CHROME",
}, async t => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  rig.srv.reset("empty");
  Object.assign(rig.srv.state, { account: 98, tour_seen: true });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 660, height: 840 }, locale: "ru-RU", reducedMotion: "reduce" });
  page.setDefaultTimeout(7500);
  const errors = [], requests = [];
  page.on("pageerror", e => errors.push(e.message));
  const day = "2026-12-18", from = "2026-12-14";
  const rating = { key: "rating", label: "Оценка дня", icon: "⭐", fmt: "x10", v: 10, bars: [null, 8, 6, 8, 9, null, 10], at: 6 };
  const week = { from, to: day, rows: [{ ...rating, bars: [6, 8, null, 9, 10, null, null], v: 8.3, at: 4 }] };
  const panel = { mode: "summary", key: "summary", title: "Итог", full: { href: "/diary/" + day },
    summary: { tab: "day", day: { from: day, to: day, rows: [{ ...rating, key: "habits", label: "Привычки", v: 1, of: 9, icon: "🔁" }, rating] },
      week, month: week } };
  const mail = { kind: "evening", id: 20, at: "2026-12-19T08:13:00Z", emotion: "proud",
    text: "<b>Итог дня, 18 декабря, Пт</b>\n🔁 привычки 1 из 9\n\n⭐ Оценка дня: 10/10" };
  const origin = new URL(rig.url).origin;
  let fail = false, release, delay = false;
  const waited = new Promise(resolve => { release = resolve; });
  await page.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/__ipc/invoke") {
      const { channel, args: [method, endpoint, body] } = req.postDataJSON();
      if (channel === "api" && endpoint === "/api/letters/less") {
        return route.fulfill({ json: { value: { text: "Как часто присылать итог дня?", buttons: [{ text: "Не присылать", data: "less:evening:off" }] } } });
      }
      if (channel === "api" && /^\/api\/(summary|rate)/.test(endpoint)) {
        requests.push([method, endpoint]);
        if (endpoint === "/api/rate") {
          panel.summary.day.rows = [panel.summary.day.rows[0], { ...rating, v: body.value }];
          week.rows[0].v = (6 + 8 + 9 + body.value) / 4;
          return route.fulfill({ json: { value: { text: "Записала оценку." } } });
        }
        if (delay) await waited;
        return route.fulfill({ json: fail ? { error: "Нет связи" } : { value: panel } });
      }
    }
    return route.continue();
  });
  await page.goto(rig.url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);
  const thanks = page.locator("#bubbleActions [data-evening]");
  const side = page.locator("#modePanel:not(.hidden)");
  await page.evaluate(n => { setCollapsed(true); sayNotice(n); }, mail);
  await side.waitFor();
  assert.match(await side.textContent(), /Оценка недели8,3\/10/);
  assert.match(await page.locator("#bubbleText").textContent(), /одну привычку/);
  assert.equal(await thanks.textContent(), "Спасибо");
  assert.equal(await page.locator("#bubbleActions .less").count(), 1);
  assert.equal(await page.locator("#bubbleActions .life").count(), 0);
  if (process.env.WIDGET_EVENING_SHOT) await page.screenshot({ path: process.env.WIDGET_EVENING_SHOT, animations: "disabled" });
  await side.locator('[data-tab="week"]').click();
  assert.match(await side.textContent(), /Итог недели/);
  await thanks.click();
  await side.waitFor({ state: "hidden" });
  assert.deepEqual(requests, [["GET", "/api/summary?day=" + day]]);
  assert.doesNotMatch(await page.evaluate(() => eveningHint("🔁 привычки 0 из 0")), /Все привычки/);
  await page.evaluate(n => openNotice(n), mail);
  await side.waitFor();
  await page.locator("#bubbleActions .less").click();
  await page.getByText("Как часто присылать итог дня?").waitFor();
  await side.waitFor({ state: "hidden" });
  await page.getByText("Не надо", { exact: true }).click();

  const question = { ...mail, id: 21, text: "<b>Итог дня, 18 декабря, Пт</b>\n✔ 4 задачи\n\nБерём паузу после встречи.\n\nКак прошёл день?",
    buttons: Array.from({ length: 10 }, (_, i) => ({ data: "rate:" + day + ":" + (i + 1), text: String(i + 1) })) };
  fail = true;
  panel.summary.day.rows.pop();
  await page.evaluate(n => openNotice(n), question);
  await page.getByText("Загрузить итог ещё раз").waitFor();
  assert.equal(await page.locator("#bubbleActions .rate-star").count(), 10);
  assert.equal(await page.locator("#bubbleText").textContent(), "Берём паузу после встречи.\n\nКак прошёл день?");
  fail = false;
  await page.getByText("Загрузить итог ещё раз").click();
  await side.waitFor();
  await thanks.click();
  await side.waitFor({ state: "hidden" });
  assert.equal(requests.some(r => r[1] === "/api/rate"), false);
  await page.evaluate(n => openNotice(n), question);
  await side.waitFor();
  await page.locator("#bubbleActions .rate-star").nth(8).click();
  await side.getByText("9/10", { exact: true }).waitFor();
  assert.match(await side.textContent(), /Оценка недели8\/10/);
  assert.equal(await page.locator("#bubbleActions .rate-star").count(), 0);
  await thanks.click();
  assert.equal(requests.filter(r => r[1] === "/api/rate").length, 1);

  delay = true;
  await page.evaluate(n => sayNotice(n), mail);
  const response = page.waitForResponse(r => r.url().endsWith("/__ipc/invoke") && r.request().postData().includes("/api/summary"));
  await thanks.click();
  release();
  await (await response).finished();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  assert.equal(await side.count(), 0, "закрытое письмо не открывает панель запоздалым ответом");
  assert.deepEqual(errors, []);
});
