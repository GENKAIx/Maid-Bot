// Тот же браузерный стенд, что в answer-menu.test.cjs. WIDGET_NOTICE_SCREENSHOT — необязательный путь к PNG.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { serve } = require("./serve.cjs");
const { dayKey, dayPlus } = require("./fake-server.cjs");

test("напоминания в Chrome: три точки, Ок, повтор, пропуск, перенос плана и просьба к Рине", {
  skip: !process.env.WIDGET_CHROME && "Для браузерного прогона укажите WIDGET_CHROME",
}, async (t) => {
  const { chromium } = require("playwright");
  const rig = await serve(); // оба порта свободные, в том числе при параллельном запуске
  t.after(() => rig.close());
  const { srv } = rig;
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 620, height: 760 }, locale: "ru-RU", reducedMotion: "reduce", serviceWorkers: "block" });
  page.setDefaultTimeout(7500);
  const origin = new URL(rig.url).origin;
  await page.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const now = new Date();
  now.setHours(20, 0, 5, 0);
  const seen = { date_iso: dayKey(now), time: "20:00", end_time: null, title: "Позвонить маме" };
  const ref = { tbl: "events", id: 31 };
  srv.shiftMs = now.getTime() - Date.now();
  srv.reset();
  // Первая экскурсия может занять облачко сразу после короткого ответа на «Спасибо».
  srv.state.tour_seen = true;
  srv.state.events = [
    { ...seen, id: ref.id, status: "active" },
    { ...seen, id: 32, time: "21:00", title: "Прогулка", status: "active" },
  ];
  await page.goto(rig.url + "?shift=" + srv.shiftMs, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.events?.[0]?.id === 31);
  const actions = page.locator("#bubble:not(.hidden):not(.typing) #bubbleActions");
  const more = actions.locator("[data-i=more]");
  const menu = page.locator("#answerMenu");
  const open = async () => { await more.click(); await menu.waitFor(); };
  const item = (field) => menu.locator('[data-edit="' + field + '"]');
  const current = "⏰ Пора";
  let id = 100;
  const show = async (label = current, fromInbox = false) => {
    const n = { id: ++id, eventId: ref.id, eventDate: seen.date_iso, kind: "plan", text: label + ": 20:00 — " + seen.title,
      emotion: "neutral", at: now.toISOString(), buttons: [] };
    await page.evaluate(({ n, fromInbox }) => {
      if (!inboxAdd(n)) throw new Error("Стенд не принял напоминание");
      if (fromInbox) openNotice(inbox.find((x) => x.id === n.id));
      else sayNotice(n);
    }, { n, fromInbox });
    await more.waitFor();
  };
  const hidden = () => page.locator("#bubble.hidden").waitFor({ state: "attached" });
  const posts = () => srv.log.filter((r) => r.method === "POST" && /^\/api\/(events\/\d+|input|correct|undo)/.test(r.path));
  const planAck = () => page.evaluate(() => planAcks[ackKey(data.events[0])]);
  const screenshot = async (label = "") => {
    const file = process.env.WIDGET_NOTICE_SCREENSHOT;
    if (!file) return;
    const { dir, name } = path.parse(file);
    await page.mouse.move(1, 1);
    await page.screenshot({ path: label ? path.join(dir, name + "-" + label + ".png") : file, animations: "disabled" });
  };
  // В ящике и при автоматическом показе у ранних напоминаний нет кнопок начавшегося плана.
  for (const label of ["📅 Сегодня", "⏰ Через 1 ч"]) {
    await show(label, label === "📅 Сегодня");
    assert.doesNotMatch(await actions.innerText(), /\+10 мин/);
    if (label === "⏰ Через 1 ч") await screenshot("soon");
    await open();
    assert.equal(await item("skip").count(), 0);
    await page.keyboard.press("Escape");
    await actions.getByText("Закрыть", { exact: true }).click();
  }
  assert.equal(await planAck(), undefined);
  await show();
  await screenshot("due");
  await page.locator("#bubbleText .b-time").filter({ hasText: "20:00" }).waitFor();
  const row = await actions.locator("button:visible").evaluateAll((buttons) => buttons.map((b) => {
    const { left, right, top, bottom } = b.getBoundingClientRect();
    return { key: b.dataset.i, label: b.innerText.trim(), primary: b.classList.contains("main"), left, right, top, bottom };
  }));
  assert.deepEqual(row.map((b) => b.key), ["more", "1", "0"]);
  assert.deepEqual(row.slice(1).map((b) => b.label), ["+10 мин", "Ок"]);
  assert.deepEqual(row.map((b) => b.primary), [false, false, true]);
  assert.ok(row[0].right <= row[1].left && row[1].right <= row[2].left);
  assert.ok(Math.max(...row.map((b) => b.top)) < Math.min(...row.map((b) => b.bottom)));
  await open();
  for (const key of ["when", "name", "rina", "skip"]) assert.ok(await item(key).isVisible(), key);
  assert.ok(await page.evaluate(() => amendHeld()));
  assert.ok(await menu.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.left >= 0 && r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
  }));
  await screenshot();
  await item("skip").click();
  await hidden();
  assert.equal(await page.evaluate((id) => inbox.some((n) => n.id === id), id), false);
  assert.equal(await page.evaluate(() => data.events[0].status), "active");
  await show(current, true);
  await actions.locator('[data-i="1"]').click();
  await hidden();
  const wait = await planAck() - await page.evaluate(() => Date.now());
  assert.ok(wait > 9 * 60000 && wait <= 10 * 60000);
  await show();
  await actions.locator('[data-i="0"]').click();
  await hidden();
  assert.equal(await planAck(), "ok");
  assert.deepEqual(posts(), []);

  const reply = (messageId, edit) => ({
    messageId, text: "Поправила план.", changed: ["events:31"], emotion: "happy", undoable: true,
    changes: [{ ref, kind: "event", title: edit.title, detail: edit.date_iso + " " + edit.time, edit }],
  });
  await show();
  await open();
  await item("when").click();
  const date = menu.locator("[name=date]"), time = menu.locator("[name=value]");
  assert.equal(await date.inputValue(), seen.date_iso);
  assert.equal(await time.inputValue(), seen.time);
  const set = { date_iso: dayPlus(1, now), time: "20:45" };
  await menu.locator('[data-day="' + set.date_iso + '"]').click();
  assert.equal(await date.inputValue(), set.date_iso);
  await time.fill(set.time);
  await menu.locator('[data-mv="month"]').click();
  assert.equal(await time.inputValue(), set.time);
  await menu.locator('[data-mv="week"]').click();
  assert.equal(await date.inputValue(), set.date_iso);
  await screenshot("move");
  srv.nextNoticeEdit = reply(501, { ...seen, ...set });
  await menu.locator("[type=submit]:visible").click();
  await page.locator("#bubbleCards .card-detail").filter({ hasText: set.time }).waitFor();
  assert.equal(posts().length, 1);
  const manual = posts()[0];
  assert.equal(manual.path, "/api/events/31/notice");
  assert.ok(manual.body.id);
  assert.deepEqual(manual.body.seen, seen);
  assert.deepEqual(manual.body.set, set);
  assert.equal(manual.body.text, undefined);
  await open();
  assert.match(await menu.innerText(), /Отменить правку/);
  assert.doesNotMatch(await menu.innerText(), /Отменить запись/);
  await menu.getByText("Отменить правку", { exact: true }).click();
  await page.locator("#bubbleText").filter({ hasText: "Отменила" }).waitFor();
  assert.equal(posts()[1].path, "/api/undo");
  assert.deepEqual(posts()[1].body, { messageId: 501 });

  // Отдельное напоминание. Спросить Рину можно лишь явным выбором, запрос привязан к плану.
  await show();
  await open();
  await item("rina").click();
  const input = page.locator("#amendInput");
  const text = "Переименуй этот план", title = "Семейный созвон";
  srv.nextNoticeEdit = { ...reply(502, seen), clarify: true, changed: [], undoable: false, text: "Как назвать план?" };
  await input.fill(text);
  await input.press("Enter");
  await menu.getByText("Как назвать план?", { exact: true }).waitFor();
  await screenshot("ask");
  assert.equal(await input.inputValue(), "");
  const request = posts()[2];
  assert.equal(request.path, manual.path);
  assert.equal(request.body.text, text);
  assert.equal(request.body.replyTo, undefined);
  assert.deepEqual(request.body.seen, seen);
  srv.nextNoticeEdit = reply(503, { ...seen, title });
  await input.fill(title);
  await input.press("Enter");
  await page.locator("#bubbleCards .card-title").filter({ hasText: title }).waitFor();
  const answer = posts()[3];
  assert.equal(answer.path, request.path);
  assert.equal(answer.body.text, title);
  assert.equal(answer.body.replyTo, 502);
  assert.deepEqual(answer.body.seen, seen);
  assert.notEqual(answer.body.id, request.body.id);
  await actions.locator("[data-i=close]").click();

  // У одиночной отмены главное — закрыть ответ, не откатывая действие.
  await page.evaluate(() => say("Удалила задачу «Разобрать почту».", {
    ms: 5000, buttons: [{ text: "↩ Вернуть", run: () => { window.__stress.returned = true; } }],
  }));
  await actions.waitFor();
  assert.deepEqual(await actions.locator("button").allInnerTexts(), ["↩ Вернуть", "Закрыть"]);
  assert.equal(await actions.locator("button.main").innerText(), "Закрыть");
  await screenshot("return");
  await actions.locator("[data-i=close]").click();
  assert.equal(await page.evaluate(() => window.__stress.returned), undefined);

  await page.evaluate(() => sayNotice({
    id: 211, kind: "morning", at: Date.now(), buttons: [],
    text: "Доброе утро!\n<b>Планы</b>\n• 20:00 — Позвонить маме\n• 21:00 — Прогулка\n<b>Задачи</b>\n• Оплатить интернет",
  }));
  await actions.waitFor();
  await screenshot("morning");
  assert.doesNotMatch(await actions.innerText(), /Реже такое/);
  await actions.getByText("Всё письмо", { exact: true }).click();
  await actions.getByText("Закрыть", { exact: true }).waitFor();
  assert.doesNotMatch(await actions.innerText(), /Реже такое/);
  await actions.locator("[data-i=close]").click();

  // Серверные команды доступны в панели ⏰. В облачко они не попадают.
  const before = structuredClone(srv.state.habits);
  await page.evaluate((day) => sayNotice({
    id: 212, kind: "habit", at: Date.now(), text: "🔁 Зарядка — сегодня сделали? (серия 4 🔥)",
    buttons: [
      { text: "✅ Да", data: "habit:1:" + day + ":done" },
      { text: "⏰ Позже", data: "habit:1:" + day + ":later" },
      { text: "✖ Нет", data: "habit:1:" + day + ":skipped" },
    ],
  }), seen.date_iso);
  await actions.waitFor();
  assert.equal(await actions.locator("button").count(), 1);
  assert.match(await actions.locator(".reminder-ok").textContent(), /^(Хорошо|Окей|Спасибо)$/);
  await page.locator("#bubbleText").filter({ hasText: "Зарядка" }).waitFor();
  assert.doesNotMatch(await page.locator("#bubbleText").textContent(), /напом|сделали|серия/i);
  assert.equal(await page.locator("#bubbleCards").innerText(), "");
  await screenshot("habit");
  await actions.locator(".reminder-ok").click();
  await actions.waitFor({ state: "hidden" });
  assert.deepEqual(srv.state.habits, before);

  // Вживую проверяем пакет из редактора и короткий ответ даже под неподвижной мышью.
  await page.evaluate((day) => {
    LINES.softHabit = [{ t: "Сегодня [маркер]{title}[/]." }];
    LINES.softAck = [{ t: "Спасибо" }];
    LINES.softThanks = [{ t: "Рада стараться!", m: "bow" }];
    bubblefxSince = 99;
    cfg.fx = "normal";
    sayNotice({ id: 213, kind: "habit", at: Date.now(), buttons: [{ data: "habit:1:" + day + ":done" }] });
  }, seen.date_iso);
  assert.equal(await page.locator("#bubbleText .fx").textContent(), "Зарядка");
  await actions.getByText("Спасибо", { exact: true }).evaluate((btn) => {
    const saved = Math.random;
    try { Math.random = () => 0.1; btn.click(); } finally { Math.random = saved; }
  });
  assert.equal(await page.locator("#bubbleText").textContent(), "Рада стараться!");
  assert.equal(await actions.locator("button").count(), 0);
  await page.locator("#bubble").hover();
  await hidden(); // .hidden оставляет место в окне, пока доигрывает исчезновение
  assert.deepEqual(srv.state.habits, before);

  // При совпадении времени у второстепенного действия свой таймер. Меню не даёт ему сработать во время ввода.
  await page.evaluate(({ ref, seen }) => {
    const buttons = clashButtons({ clash: { eventId: ref.id, withId: 32, shiftTo: "21:30" }, messageId: 505 });
    say("Записала.\n⚠ В 21:00 уже есть «Прогулка». Сдвинуть на 21:30?", {
      undo: 505, changes: [{ kind: "event", title: seen.title, detail: "Сегодня 21:00", ref, edit: { ...seen, time: "21:00" } }], buttons,
    });
  }, { ref, seen });
  await actions.waitFor();
  assert.equal(await actions.locator("button.auto").innerText(), "Оставить");
  assert.match(await actions.locator(":scope > button.main").innerText(), /Сдвинуть/);
  const fills = await actions.locator("button.main").evaluateAll((bs) => bs.map((b) => getComputedStyle(b).backgroundColor));
  assert.equal(fills.length, 2);
  assert.notEqual(fills[0], fills[1], "«Закрыть» не конкурирует со «Сдвинуть»");
  await screenshot("clash");
  await open();
  assert.ok(await page.evaluate(() => amendHeld()));
  await page.keyboard.press("Escape");
  await actions.locator("[data-i=close]").click();

  // Пока печатали название, на телефоне отметили план. Одноимённый сосед
  // в ту же минуту остаётся активным, но не должен подменять адресата меню.
  await show();
  await open();
  await item("name").click();
  await menu.locator("textarea").fill("Черновик");
  srv.state.events.unshift({ ...seen, id: 33, status: "active" });
  srv.state.events.find((e) => e.id === ref.id).status = "done";
  await page.evaluate(() => load());
  await hidden();
  await menu.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate((id) => inbox.some((n) => n.id === id), id), false);
  assert.equal(posts().length, 4);
  assert.deepEqual(await page.evaluate(() => window.__stress.errors), []);
});
