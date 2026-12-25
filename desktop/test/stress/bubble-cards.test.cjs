const test = require("node:test");
const assert = require("node:assert/strict");
const { serve } = require("./serve.cjs");

test("Карточки Рины: данные, разметка и поправка в открытом облачке", {
  skip: !process.env.WIDGET_CHROME && "Укажите WIDGET_CHROME",
}, async t => {
  const { chromium } = require("playwright");
  const rig = await serve();
  t.after(() => rig.close());
  rig.srv.reset("empty");
  Object.assign(rig.srv.state, { account: 98, tour_seen: true });
  const browser = await chromium.launch({ executablePath: process.env.WIDGET_CHROME });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 720, height: 980 }, locale: "ru-RU", reducedMotion: "reduce" });
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(rig.url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => data?.account === 98);
  const box = page.locator("#bubble");
  const show = async (text, changes, options = {}) => {
    await page.evaluate(({ text, changes, options }) => {
      cfg.typing = "off";
      say(text, { changes, ms: 0, ...options });
    }, { text, changes, options });
    await box.waitFor();
    assert.equal(await box.locator(".card, .prop-item").evaluateAll(els => els.some(e => e.scrollWidth > e.clientWidth + 1)), false);
  };
  const card = box.locator(".card");
  const habit = { kind: "habit", title: "Читать перед сном <img>", detail: "пн, ср, пт · 22:30",
    ref: { tbl: "habits", id: 8 }, view: { type: "week", days: "135", times: ["22:30"], perDay: 1 } };
  await show("Записала.", [habit], { undo: 1 });
  assert.equal(await card.locator("img").count(), 0);
  assert.deepEqual(await card.locator(".chosen").allTextContents(), ["Пн","Ср","Пт"]);
  await page.evaluate(h => {
    const r = { text: "Изменила.", changed: ["habits:8"], changes: [{ ...h, view: { ...h.view, days: "67", times: ["08:30"] } }] };
    amendShow(amendRun, [h], amendMerge([h], r), r);
  }, habit);
  assert.deepEqual(await card.locator(".chosen").allTextContents(), ["Сб","Вс"]);
  assert.equal(await card.locator(".card-detail").textContent(), "08:30");
  await show("Готово.", [{ ...habit, view: undefined, detail: "каждые 3 дня" }]);
  assert.equal(await card.locator(".card-week").count(), 0);
  const date = { kind: "date", title: "День рождения Ани", view: { type: "date", day: "2001-03-12", yearly: true } };
  await show("Теперь буду напоминать каждый год.", [date]);
  assert.deepEqual(await card.locator(".card-detail").allTextContents(), ["12 марта","Каждый год"]);
  await show("Записала.", [{ ...date, view: { ...date.view, yearly: false } }]);
  assert.deepEqual(await card.locator(".card-detail").allTextContents(), ["12 марта 2001"]);
  await show("Готово!", [{ kind: "mark", title: "Пить воду", view: { type: "steps", day: "2026-03-12", count: 2, total: 3, amount: "" } }]);
  assert.equal(await card.locator(".filled").count(), 2);
  const plan = { kind: "event", title: "Созвон с Юрой", detail: "Сегодня в 18:00" };
  const task = { kind: "task", title: "Заказать открытку", detail: "Завтра" };
  await show("Записала.", [plan, task, { kind: "note", title: "Код от калитки" }]);
  assert.equal(await box.locator("[data-layout=rail]").count(), 3);
  await show("Записала.", [plan]);
  assert.equal(await card.locator(".card-title").textContent(), plan.title);
  assert.equal(await card.locator(".card-detail").textContent(), plan.detail);
  await show("Записала.", [{ ...task, group: { id: 1, title: "Подарки", color: 2, icon: "gift" } }]);
  assert.match(await card.textContent(), /^ПодаркиЗаказать открыткуЗавтра/);
  await show("Перенесла.", [{ ...plan, view: { type: "move", before: "16:00", after: "17:00" } }]);
  assert.equal(await card.locator("s").textContent(), "16:00");
  await show("Записала.", [{ kind: "metric", title: "Сон", view: { type: "value", key: "sleep_hours", value: 7.5, unit: "ч" } }]);
  assert.equal(await card.locator("strong").textContent(), "7 ч 30 мин");
  await show("Записала.", [{ kind: "money", title: "Продукты", view: { type: "receipt", category: "Продукты", amount: 1240, income: false, day: "2026-03-12", currency: "RUB" } }]);
  assert.match(await card.locator("strong").textContent(), /−1\s240 ₽/);
  await show("Нашла.", [], { days: ["2026-03-12","2026-03-14"] });
  assert.equal(await box.locator(".day").count(), 2);
  await show("Ошибка.", [], { buttons: [{ text: "Повторить", glyph: "habit", explain: "Разобрать сообщение ещё раз" }] });
  assert.equal(await box.locator(".card-action.main").count(), 0);
  assert.deepEqual(errors, []);
});
