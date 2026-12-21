const test = require("node:test");
const assert = require("node:assert/strict");
const { serve } = require("./serve.cjs");
const { dayKey } = require("./fake-server.cjs");

test("Общее время — один переход на совпадение, без повтора при опросе и сворачивании", {
  skip: !process.env.WIDGET_CHROME && "Для браузерного прогона укажите WIDGET_CHROME",
}, async (t) => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  const { srv } = rig;
  const now = new Date();
  now.setHours(19, 50, 0, 0);
  srv.shiftMs = now.getTime() - Date.now();
  srv.reset("empty");
  const plans = [1, 2, 3].map((id) => ({
    id, title: `Дело ${id}`, date_iso: dayKey(now), time: "20:00", end_time: null, status: "active",
  }));
  Object.assign(srv.state, { wake_at: "07:00", bed: "23:00", account: 98, tour_seen: true, events: plans.slice(0, 2) });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 620, height: 880 }, reducedMotion: "no-preference" });
  page.setDefaultTimeout(15000);
  const origin = new URL(rig.url).origin;
  await page.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(rig.url + "?shift=" + srv.shiftMs, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);
  assert.equal(await page.evaluate(() => document.getAnimations().some((a) => a.id === "pg-join")), false, "при запуске тихо");
  for (const [mini, quiet, reduced] of [[false, false, false], [true, false, false], [false, true, false], [true, false, true]]) {
    await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
    const result = await page.evaluate(({ plans, mini, quiet }) => {
      setCollapsed(mini);
      cfg.fx = quiet ? "quiet" : "normal";
      const read = () => {
        const group = document.querySelector(collapsed ? "#miniCurrent .plan-group" : "#next .plan-group");
        const active = (el) => el.getAnimations().some((a) => a.id === "pg-join");
        return {
          time: active(group.querySelector(".pg-head b")),
          rows: [...group.querySelectorAll(".nx-title")].map(active),
          clickable: [...group.querySelectorAll(".pg-item")].every((el) => !el.getAnimations().length),
        };
      };
      data.events = plans.slice(0, 1);
      render();
      data.events = plans.slice(0, 2);
      render();
      const pair = read();
      data.events = plans;
      render();
      const third = read();
      // Имитация следующего опроса после короткого блика. Изменились подписи, состав тот же.
      if (planJoinFrame.cue) planJoinFrame.cue.at -= 5000;
      data.events[0].title += " другое название";
      cfg.fx = "normal";
      render();
      const poll = read();
      setCollapsed(!mini);
      render();
      return { pair, third, poll, fold: read() };
    }, { plans, mini, quiet });
    const on = !quiet && !reduced;
    const still = { time: false, rows: [false, false, false], clickable: true };
    assert.deepEqual(result.pair, { time: on, rows: [on, on], clickable: true });
    assert.deepEqual(result.third, { time: on, rows: [false, false, on], clickable: true });
    assert.deepEqual(result.poll, still);
    assert.deepEqual(result.fold, still);
  }
});
