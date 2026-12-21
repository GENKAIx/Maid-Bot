const test = require("node:test");
const assert = require("node:assert/strict");
const { serve } = require("./serve.cjs");

test("Последняя отметка и слова Рины на настоящей разметке виджета", {
  skip: !process.env.WIDGET_CHROME && "Для браузерного прогона укажите WIDGET_CHROME",
}, async (t) => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  const now = new Date();
  now.setHours(19, 0, 0, 0);
  rig.srv.shiftMs = now.getTime() - Date.now();
  rig.srv.reset("empty");
  Object.assign(rig.srv.state, { wake_at: "07:00", bed: "23:00", account: 98, tour_seen: true });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 620, height: 880 }, reducedMotion: "no-preference" });
  page.setDefaultTimeout(7500);
  const origin = new URL(rig.url).origin;
  await page.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(rig.url + "?shift=" + rig.srv.shiftMs, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);

  for (const mode of ["normal", "quiet", "reduce"]) {
    await page.emulateMedia({ reducedMotion: mode === "reduce" ? "reduce" : "no-preference" });
    const result = await page.evaluate((mode) => {
      setCollapsed(false);
      cfg.fx = mode === "quiet" ? "quiet" : "normal";
      cfg.doneHabits = "show";
      folded.habits = false;
      const members = [11, 12, 13];
      const paint = (left) => {
        data.habits = members.map(id => ({ id, title: `Привычка ${id}`, status: left.includes(id) ? null : "done", group_id: 1 }));
        data.habit_groups = [{ id: 1, title: "Спорт", color: 2, due: true, show: "open", members, left,
          total: 3, done: 3 - left.length, need_today: 3, closed: !left.length, over: !left.length }];
        render();
      };
      paint([11, 12]);
      paint([12]);
      const current = document.querySelector(".mem.next-up");
      const ring = current.querySelector(".hm-band");
      const focus = {
        fill: getComputedStyle(current).backgroundColor,
        width: ring && getComputedStyle(ring, "::before").width,
        motion: ring && getComputedStyle(ring).animationName,
      };
      paint([]);
      const head = document.querySelector('.grow[data-group="1"]'), meta = head.querySelector(".gmeta");
      const out = { light: getComputedStyle(meta, "::after").animationName, pulse: getComputedStyle(meta).animationName };
      if (mode === "normal") {
        const from = document.querySelector('.mem .mark[data-habit="12"]').getBoundingClientRect();
        const to = meta.querySelector(".mk").getBoundingClientRect();
        const scale = head.getBoundingClientRect().width / head.offsetWidth;
        const pos = (r) => (r.top + r.height / 2) / scale;
        out.delta = Math.abs(pos(from) - pos(to) - parseFloat(head.style.getPropertyValue("--hg-y")));
        const pending = hgFinishing.get(1);
        pending.start -= 450;
        paint([]);
        out.replayed = hgHeader(1).classList.contains("hg-ray");
        out.delay = parseFloat(hgHeader(1).nextElementSibling.style.getPropertyValue("--hg-fold-delay"));
      }
      hgKeepOpen(1);
      out.active = !!document.querySelector(".hg-shine, .hg-fold, .hg-ray");
      return { ...out, focus };
    }, mode);
    assert.equal(result.focus.fill, "rgba(0, 0, 0, 0)", "Фокус не закрашивает строку целиком");
    // Обычное переключение шага учитывает системный режим движения. «Тихо» убирает вспышку финала.
    assert.equal(result.focus.width, mode === "reduce" ? null : "16px");
    assert.equal(result.focus.motion, mode === "reduce" ? null : "hmSlide");
    assert.equal(result.light, mode === "normal" ? "hgLight" : "none");
    assert.equal(result.pulse, mode === "normal" ? "hgCount" : "none");
    assert.equal(result.active, false);
    if (mode === "normal") {
      assert.ok(result.delta < 1, "Старт из второй строки, которую отметили последней");
      assert.equal(result.replayed, false);
      assert.ok(result.delay <= 350, "Опрос не продляет паузу в 800 мс");
    }
  }

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => {
    cfg.fx = "normal";
    cfg.typing = "quiet";
    bubblefxSince = 99;
    LINES.softHabitTime = [{ t: "У вас сегодня [маркер]{title}[/] в {time}." }];
    LINES.softAck = [{ t: "Спасибо" }];
    LINES.softThanks = [{ t: "Рада стараться!", m: "bow" }];
    showSoftReminder({ key: "softHabitTime", text: "плавание", time: "20:00", label: "Привычка" }, { ms: 0 });
  });
  const mark = page.locator("#bubbleText .fx-mark");
  assert.equal(await mark.textContent(), "плавание");
  await page.waitForFunction(() => document.querySelector("#bubbleText .fx-mark.go"));
  assert.equal(await page.locator("#bubble.typing").count(), 0, "Кнопка уже видна, время допечатано");
  const result = await mark.evaluate((el) => {
    const box = document.querySelector("#bubble"), btn = box.querySelector(".reminder-ok");
    const read = () => [btn.offsetLeft, btn.offsetTop, ...[...box.querySelectorAll(".tw")].slice(-6).map(s => s.offsetLeft)];
    const pos = read(), style = getComputedStyle(el);
    const duration = style.transitionDuration;
    for (const a of el.getAnimations()) a.finish();
    const stable = JSON.stringify(pos) === JSON.stringify(read());
    const end = style.backgroundSize;
    const saved = Math.random;
    try { Math.random = () => 0.1; btn.click(); } finally { Math.random = saved; }
    return { duration, stable, end, text: box.querySelector("#bubbleText").textContent,
      sparks: getComputedStyle(box, "::before").animationName, since: bubblefxSince };
  });
  assert.deepEqual(result, { duration: "0.4s", stable: true, end: "100% 95%", text: "Рада стараться!", sparks: "hgSparks", since: 1 });
  const cut = await page.evaluate(() => {
    bubblefxSince = 99;
    showSoftReminder({ key: "softHabitTime", text: "зарядка", time: "09:00", label: "Привычка" }, { ms: 0 });
    const word = document.querySelector("#bubbleText .fx-mark");
    const before = word.classList.contains("go");
    document.querySelector("#bubble").click();
    return { before, after: word.classList.contains("go"), transition: getComputedStyle(word).transitionDuration };
  });
  assert.deepEqual(cut, { before: false, after: true, transition: "0s" }, "При пропуске печати заливка видна сразу");
});
