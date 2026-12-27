// Настоящее вечернее письмо в виджете, с подменой только сервера.
const test = require("node:test");
const assert = require("node:assert/strict");
const { serve } = require("./serve.cjs");
const { dayKey } = require("./fake-server.cjs");

test("Свёрнутая карточка убирает вопрос в момент вылета звёзд и возвращает его при сбое", {
  skip: !process.env.WIDGET_CHROME && "Для браузерного прогона укажите WIDGET_CHROME",
}, async t => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  const { srv } = rig;
  const now = new Date();
  now.setHours(19, 0, 0, 0);
  srv.shiftMs = now.getTime() - Date.now();
  srv.reset("empty");
  Object.assign(srv.state, { account: 98, tour_seen: true, wake_at: "07:00", bed: "23:00",
    events: [{ id: 8, date_iso: dayKey(now), time: "22:00", status: "active", title: "Созвон" }] });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 660, height: 840 }, locale: "ru-RU" });
  page.setDefaultTimeout(10000);
  const writes = [];
  let release;
  await page.route("**/__ipc/invoke", async route => {
    const { channel, args: [, endpoint, body] } = route.request().postDataJSON();
    if (channel !== "api" || endpoint !== "/api/rate") return route.continue();
    writes.push(body);
    await new Promise(resolve => { release = resolve; });
    await route.fulfill({ json: body.value === 10 ? { value: { text: "Спасибо!" } } : { error: "Нет связи" } });
  });
  await page.goto(rig.url + "?shift=" + srv.shiftMs, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);
  const day = await page.evaluate(() => { hideBubble(); setCollapsed(true); render(); return data.day; });
  for (const v of [2, 5, 8, 10]) {
    await page.emulateMedia({ reducedMotion: v === 8 ? "reduce" : "no-preference" });
    await page.locator('#miniStars [data-v="' + v + '"]').click();
    if (v === 2 || v === 10) {
      await page.waitForSelector(".rate-fly", { state: "attached" });
      assert.equal(await page.locator(".mini-rate").count(), 0, "ряд исчезает до конца полёта");
    } else {
      await page.locator("#miniStars.rated .on").first().waitFor();
      await page.locator(".mini-rate").waitFor({ state: "detached" });
    }
    await page.evaluate(() => render());
    assert.equal(await page.locator(".mini-rate").count(), 0, "обновление во время записи не возвращает ряд");
    assert.equal(await page.locator("#miniExtra .mini-chip").count(), 1);
    release();
    await page.waitForFunction(() => !miniRateBusy);
    assert.equal(await page.locator("#miniStars .rate-star").count(), v === 10 ? 0 : 10);
    assert.equal(await page.locator(".rate-fly").count(), 0);
    await page.evaluate(() => hideBubble());
  }
  assert.deepEqual(writes, [2, 5, 8, 10].map(value => ({ day, value })));
  // Сохранение из письма тоже сразу гасит вопрос карточки, даже пока /api/today устарел.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);
  await page.evaluate(() => {
    setCollapsed(true);
    render();
    say("Как прошёл день?", { stay: true, buttons: [{ data: "rate:" + data.day + ":10", text: "10" }] });
  });
  await page.locator("#miniStars").waitFor();
  await page.locator("#bubbleActions .rate-star").click();
  await page.waitForSelector(".rate-fly", { state: "attached" });
  release();
  await page.locator("#miniStars").waitFor({ state: "detached" });
  assert.equal(writes.length, 5);
  assert.deepEqual(await page.evaluate(() => window.__stress.errors), []);
});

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
  // Письма в автоматическом облачке, листание от свежих к старым, последняя кнопка закрывает.
  await page.evaluate(() => {
    setCollapsed(true);
    const letters = [
      { id: 16, kind: "morning", text: "Доброе утро!" },
      { id: 17, kind: "tomorrow", text: "Завтра в 15:00 тренировка." },
      { id: 18, kind: "weather", text: "С 15:00 гололёд. Лучше никуда не выходить без нужды." },
    ];
    letters.forEach(n => inboxAdd(n));
    sayNotice(letters[2]);
  });
  const next = page.getByText("Следующее письмо →", { exact: true });
  await next.waitFor();
  const bubble = page.locator("#bubble:not(.hidden):not(.typing)");
  await bubble.waitFor();
  if (process.env.WIDGET_MAIL_SHOT) await bubble.screenshot({ path: process.env.WIDGET_MAIL_SHOT, animations: "disabled" });
  assert.equal(await page.locator(".mail-nav").evaluate(e => e.scrollWidth <= e.clientWidth && e.clientHeight <= 34), true);
  assert.doesNotMatch(await bubble.innerText(), /Реже такое|не прочитано/);
  await next.click();
  await page.locator('#bubble[data-notice="17"]').waitFor();
  assert.deepEqual(await page.evaluate(() => groupItems("mail").map(x => x.notice.id)), [17, 16]);
  await next.click();
  await page.locator('#bubble[data-notice="16"]').waitFor();
  assert.equal(await next.count(), 0);
  await bubble.locator("[data-i=close]").click();
  assert.equal(await page.evaluate(() => groupItems("mail").length), 0);
  const thanks = page.locator("#bubbleActions [data-evening]");
  const side = page.locator("#modePanel:not(.hidden)");
  await page.evaluate(n => { setCollapsed(true); sayNotice(n); }, mail);
  await side.waitFor();
  assert.match(await side.textContent(), /Оценка недели8,3\/10/);
  assert.match(await page.locator("#bubbleText").textContent(), /одну привычку/);
  assert.equal(await thanks.textContent(), "Спасибо");
  assert.equal(await page.locator("#bubbleActions .less").count(), 0);
  assert.equal(await page.locator("#bubbleActions .life").count(), 0);
  if (process.env.WIDGET_EVENING_SHOT) await page.screenshot({ path: process.env.WIDGET_EVENING_SHOT, animations: "disabled" });
  await side.locator('[data-tab="week"]').click();
  assert.match(await side.textContent(), /Итог недели/);
  await thanks.click();
  await side.waitFor({ state: "hidden" });
  assert.deepEqual(requests, [["GET", "/api/summary?day=" + day]]);
  assert.doesNotMatch(await page.evaluate(() => eveningHint("🔁 привычки 0 из 0")), /Все привычки/);
  await page.evaluate(n => {
    inboxAdd({ id: 19, text: "С 15:00 гололёд.", kind: "weather", at: Date.now(), buttons: [] });
    inboxAdd(n);
    openGroup("mail");
  }, mail);
  await side.waitFor();
  await page.getByText("Следующее письмо →", { exact: true }).click();
  await side.waitFor({ state: "hidden" });
  await page.locator('#bubble[data-notice="19"]').waitFor();
  assert.equal(await page.locator(".mail-nav").count(), 0);
  await page.locator("#bubbleActions [data-i=close]").click();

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
