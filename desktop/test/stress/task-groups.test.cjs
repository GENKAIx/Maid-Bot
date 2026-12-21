// Проверка «Доски» мышью на настоящем widget.html. Тестовые ответы остаются в памяти стенда.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { serve } = require("./serve.cjs");

test("Группы задач на ПК — ПКМ, создание, перенос в свёрнутую группу и обратно, порядок и расформирование", {
  skip: !process.env.WIDGET_CHROME && "Для браузерного прогона укажите WIDGET_CHROME",
}, async (t) => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  const { srv } = rig;
  const now = new Date();
  now.setHours(15, 20, 0, 0);
  srv.shiftMs = now.getTime() - Date.now();
  srv.reset("empty");
  const state = srv.state;
  const tasks = [
    { id: 11, title: "Забрать посылку" },
    { id: 12, title: "Скачать карту метро" },
    { id: 13, title: "Купить новый светильник" },
  ];
  Object.assign(state, { tasks, account: 98, tour_seen: true, wake_at: "07:00", bed: "23:00" });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 720, height: 980 }, locale: "ru-RU", reducedMotion: "reduce" });
  page.setDefaultTimeout(7500);
  const origin = new URL(rig.url).origin;
  const writes = [], errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/__ipc/invoke") {
      const { channel, args: [method, endpoint, body] } = req.postDataJSON();
      if (channel === "api" && method === "POST" && endpoint === "/api/tasks") {
        writes.push({ endpoint, body });
        tasks.push({ id: 14, ...body });
        return route.fulfill({ json: { value: { id: 14, ...body, undo: writes.length } } });
      }
      if (channel === "api" && method === "POST" && endpoint === "/api/habit-groups/7") {
        writes.push({ endpoint, body });
        state.habit_groups[0].icon = body.icon;
        return route.fulfill({ json: { value: { id: 7 } } });
      }
      if (channel === "api" && method === "POST" && endpoint.startsWith("/api/task-groups")) {
        writes.push({ endpoint, body });
        let id;
        const { title, color, style } = body;
        if (endpoint === "/api/task-groups") {
          id = 21 + state.task_groups.length;
          state.task_groups.push({ id, title, color, style, pos: state.task_groups.length });
        } else if (endpoint === "/api/task-groups/0") {
          state.ungrouped_tasks = { icon: body.icon };
        } else if (endpoint.endsWith("/order")) {
          const loose = body.ids.indexOf(0);
          state.task_groups = body.ids.filter(id => id !== 0).map((id, i) =>
            ({ ...state.task_groups.find((g) => g.id === id), pos: i - loose }));
        } else if (!endpoint.endsWith("/move")) {
          const g = state.task_groups.find((g) => endpoint.endsWith("/" + g.id));
          if (body.dissolve) {
            state.task_groups = state.task_groups.filter((x) => x !== g);
            for (const row of tasks) if (row.group_id === g.id) row.group_id = null;
          } else Object.assign(g, { title, color, style, icon: body.icon });
        }
        if (id || endpoint.endsWith("/move")) {
          for (const row of tasks) if (body.ids.includes(row.id)) row.group_id = id ?? body.group_id;
        }
        return route.fulfill({ json: { value: { id, undo: writes.length } } });
      }
    }
    return route.continue();
  });
  const row = (id) => page.locator(`li[data-tid="${id}"] .t`);
  const head = (id) => page.locator(`[data-tg-toggle="${id}"]`);
  const order = (ids) => page.waitForFunction(expected =>
    [...document.querySelectorAll(".task-group")].map(el => el.dataset.tg).join() === expected, ids.join());
  const menu = page.locator('[data-act="group"]');
  const drag = async (from, to, at = .5) => {
    const a = await from.boundingBox(), b = await to.boundingBox();
    await page.mouse.move(a.x + 5, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 6, b.y + b.height * at, { steps: 8 });
    await page.mouse.up();
  };
  const capture = async (name) => {
    if (process.env.WIDGET_GROUP_SHOTS) {
      await page.screenshot({ path: path.join(process.env.WIDGET_GROUP_SHOTS, name + ".png"), animations: "disabled" });
    }
  };
  const right = { button: "right" };
  await page.goto(rig.url + "?shift=" + srv.shiftMs, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);
  await page.evaluate(() => setCollapsed(false));
  await row(11).click(right);
  await page.locator(".pl-menu").waitFor();
  assert.equal(await menu.count(), 0, "старый сервер — обычное меню");
  await page.keyboard.press("Escape");
  state.task_groups = [];
  await page.evaluate(() => load());
  await row(11).click(right);
  await menu.click();
  await page.locator("[data-create]").click();
  const name = page.locator(".tg-editor input");
  await name.fill(" Дом ");
  await page.locator('.tg-editor [data-color="2"]').click();
  await page.locator(".tg-editor button[type=submit]").click();
  await head(21).waitFor();
  assert.deepEqual(writes.at(-1), { endpoint: "/api/task-groups", body: { title: "Дом", color: 2, style: "tint",
    ids: [11], if_groups: [{ id: 11, group_id: null }] } });
  await head(21).click();
  await page.evaluate(() => render());
  assert.equal(await head(21).getAttribute("aria-expanded"), "false");
  assert.equal(await page.locator("#tg-rows-21").evaluate((e) => e.inert), true);
  await drag(row(13), head(21));
  await page.waitForFunction(() => data.tasks.find((t) => t.id === 13)?.group_id === 21);
  assert.deepEqual(writes.at(-1), { endpoint: "/api/task-groups/move", body: { ids: [13], group_id: 21, before_id: null,
    if_groups: [{ id: 13, group_id: null }] } });
  assert.equal(await head(21).getAttribute("aria-expanded"), "false", "при переносе закрытая группа не раскрывается");
  const beforeCancel = writes.length;
  await head(0).hover();
  await page.mouse.down();
  await head(21).hover();
  await page.locator('[data-tg="21"].tg-after').waitFor();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(70);
  await page.mouse.up();
  assert.equal(await page.locator(".tg-ghost, .tg-after, .tg-before").count(), 0);
  assert.equal(writes.length, beforeCancel, "Esc не отправляет перестановку");
  assert.equal(await head(0).getAttribute("aria-expanded"), "true", "после Esc отпускание мыши не сворачивает группу");
  await drag(head(0), head(21));
  await order([21, 0]);
  assert.deepEqual(writes.at(-1), { endpoint: "/api/task-groups/order", body: { ids: [21, 0], if_ids: [0, 21] } });
  assert.equal(await head(21).getAttribute("aria-expanded"), "false");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.evaluate(() => setCollapsed(false));
  await order([21, 0]);
  assert.equal(await head(21).getAttribute("aria-expanded"), "false", "порядок и сворачивание переживают перезапуск");
  await head(21).click();
  await drag(head(21), head(0));
  await order([0, 21]);
  assert.deepEqual(writes.at(-1).body, { ids: [0, 21], if_ids: [21, 0] });
  await drag(row(11), head(0));
  await page.waitForFunction(() => data.tasks.find((t) => t.id === 11)?.group_id === null);
  await drag(row(11), row(12));
  await name.fill("Поездка");
  await name.press("Enter");
  await head(22).waitFor();
  assert.deepEqual(writes.at(-1).body.ids, [12, 11], "объединение двух задач перетаскиванием");
  await capture("taskgroups");
  await head(21).click(right);
  await name.fill("Дом и сад");
  await page.locator('.tg-editor [data-color="3"]').click();
  await page.locator('.tg-editor [data-style="outline"]').click();
  await capture("taskgroup-editor");
  await page.locator(".tg-editor button[type=submit]").click();
  await page.locator(".task-group.tg-c3.tg-outline").waitFor();
  assert.deepEqual(writes.at(-1).body, { title: "Дом и сад", color: 3, style: "outline", if_group: { title: "Дом", color: 2, style: "tint" } });
  await drag(head(22), head(21), .2);
  await page.waitForFunction(() => data.task_groups[0].id === 22);
  assert.deepEqual(writes.at(-1).body, { ids: [0, 22, 21], if_ids: [0, 21, 22] });
  await drag(head(0), head(22));
  await order([22, 0, 21]);
  assert.deepEqual(writes.at(-1).body, { ids: [22, 0, 21], if_ids: [0, 22, 21] });
  await row(13).click(right);
  await menu.click();
  await page.locator('.tg-picker [data-target="22"]').click();
  await page.waitForFunction(() => data.tasks.find((t) => t.id === 13)?.group_id === 22);
  assert.deepEqual(writes.at(-1).body.if_groups, [{ id: 13, group_id: 21 }]);
  await head(22).click(right);
  await page.locator(".tg-editor [data-secondary]").click();
  await head(22).waitFor({ state: "detached" });
  assert.equal(await page.locator('[data-tg="0"] li[data-tid]').count(), 3);
  assert.deepEqual(writes.at(-1).body, { dissolve: true, if_group: { title: "Поездка", color: 2, style: "tint" } });
  await page.locator('[data-tg-add="21"]').click();
  await name.fill("Купить цветы");
  await name.press("Enter");
  await row(14).waitFor();
  assert.deepEqual(writes.at(-1), { endpoint: "/api/tasks", body: { title: "Купить цветы", group_id: 21 } });
  await head(21).click();
  await page.locator('[data-fold-btn="tasks"]').click();
  await page.evaluate(() => taskRefShow(14));
  await head(21).waitFor();
  assert.equal(await head(21).getAttribute("aria-expanded"), "true", "по ссылке раскрываются и список, и группа");
  assert.equal(await page.locator('[data-fold-btn="tasks"]').getAttribute("aria-expanded"), "true");
  await t.test("Компактные группы сохраняют оси отметок, названий и счётчиков при смене размера текста", async () => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const sizes = await page.evaluate(async () => {
      await document.fonts.ready;
      cfg.fx = "quiet";
      folded.habits = false;
      data.habits = [{ id: 51, title: "Зарядка", group_id: 7 }];
      data.habit_groups = [{ id: 7, title: "Утро", due: true, show: "open", members: [51], left: [51],
        color: 5, total: 1, done: 0, need_today: 1 }];
      data.task_groups.find(g => g.id === 21).title = "Покупки".repeat(12);
      data.tasks.find(task => task.id === 14).title = "Забрать в мастерской отремонтированный настольный светильник";
      render();
      const el = sel => document.querySelector(sel);
      const rect = sel => el(sel).getBoundingClientRect();
      const spread = values => Math.max(...values) - Math.min(...values);
      const row = '[data-tid="14"]', group = '[data-tg="21"]';
      return Object.keys(TEXT_ZOOM).map(size => {
        cfg.textSize = size;
        applyCfg();
        return {
          size,
          marks: spread([".grow .group-icon", ".habit .mark", group + " .group-icon", row + " .check"].map(s => rect(s).left)),
          titles: spread([".grow .t", ".habit .t", group + " .tg-head .t", row + " .t"].map(s => rect(s).left)),
          right: spread([".gmeta", group + " .tg-count", ".section-count"].map(s => rect(s).right)),
          inset: rect(group + " .tg-head").right - rect(group + " .tg-count").right,
          wrap: rect(row + " .t").height > rect(row + " .check").height * 1.5,
          first: rect(row + " .check").top - rect(row + " .t").top,
          overflow: el("#body").scrollWidth - el("#body").clientWidth,
          frame: getComputedStyle(el(group)).borderTopWidth,
          rule: getComputedStyle(el(group + " .tg-head"), "::after").backgroundImage,
        };
      });
    });
    for (const m of sizes) {
      assert.ok(m.marks < 1 && m.titles < 1 && m.right < 1, JSON.stringify(m));
      assert.ok(m.inset >= 3 && m.wrap && Math.abs(m.first) < 2 && m.overflow < 2, JSON.stringify(m));
      assert.equal(m.frame, "0px");
      assert.equal(m.rule, "none");
    }
  });
  await t.test("Плашки, шаги и выбор значков для трёх видов групп", async () => {
    state.group_icons = true;
    state.habits = [51, 52, 53].map((id, i) => ({ id, title: ["Зарядка", "Пить воду", "Прогулка"][i], group_id: 7,
      ...(i === 0 ? { status: "done" } : {}) }));
    state.habit_groups = [{ id: 7, title: "Утро", due: true, show: "open", members: [51, 52, 53], left: [52, 53],
      color: 5, total: 3, done: 1, need_today: 3 }];
    await page.evaluate(() => { cfg.textSize = "normal"; applyCfg(); return load(); });
    const plans = page.locator('[data-fold-btn="plans"]');
    await plans.click();
    assert.equal(await plans.getAttribute("aria-expanded"), "false");
    assert.equal(await page.locator("#section-plans").isVisible(), false);
    await plans.click();
    assert.ok(await page.locator("#section-plans").isVisible());
    assert.equal(await page.locator("h4.fold-h").count(), 3);
    assert.equal(await page.locator(".gsteps i").count(), 3);
    assert.equal(await page.locator(".gsteps .on").count(), 1);
    assert.match(await page.locator('[data-fold="tasks"]').innerText(), /Осталось 4/);
    const pick = async (target, key) => {
      await target.click(right);
      if (key === "heart") await page.locator('[data-act="icon"]').click();
      assert.equal(await page.locator("[data-group-icon]").count(), 16);
      assert.equal(await page.locator('[data-group-icon="folder"]').getAttribute("aria-pressed"), "true");
      await capture("choose-" + key);
      await page.locator(`[data-group-icon="${key}"]`).click();
      if (key === "gift") await page.locator('.tg-editor [type="submit"]').click();
      await target.locator(".group-open").waitFor({ state: "detached" });
      const expected = await page.evaluate(k => MAID_GROUP_ICONS[k].path, key);
      assert.equal(await target.locator(".group-icon path").getAttribute("d"), expected);
    };
    await pick(head(21), "gift");
    assert.equal(writes.at(-1).body.if_group.icon, "folder");
    await pick(head(0), "home");
    assert.deepEqual(writes.at(-1), { endpoint: "/api/task-groups/0", body: { icon: "home", if_icon: "folder" } });
    await pick(page.locator("li.grow"), "heart");
    assert.deepEqual(writes.at(-1), { endpoint: "/api/habit-groups/7", body: { icon: "heart", if_icon: "folder", if_status: "active" } });
    await page.evaluate(() => load());
    assert.equal(await page.locator(".group-icon .group-open").count(), 0);
    await capture("chosen-icons");
  });
  assert.deepEqual(errors, []);
});
