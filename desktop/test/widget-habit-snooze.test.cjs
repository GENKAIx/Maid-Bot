// Напоминания о привычках, в том числе повтор старого «Позже», больше не предлагают дать отчёт.
// Команды Telegram остаются в письме для сверки и разбора под будильником.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const test = require("node:test");
const source = (f) => fs.readFileSync(path.join(__dirname, "../renderer", f), "utf8").replace(/\r\n/g, "\n");
const day = "2026-12-17";
function stand() {
  const calls = [];
  const ctx = vm.createContext({
    data: { day, tasks: [{ id: 8, title: "Забрать заказ" }], habits: [{ id: 1, title: "Чтение", status: null, need: 3, count: 2, streak: 7 }] },
    esc: (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;"),
    say: (text, opt) => calls.push({ text, opt }), rinaMood: () => null,
    maid: { api() { assert.fail("напоминание не должно делать запрос"); } },
  });
  vm.runInContext([source("inbox.js"), source("notices.js"), source("bubble.js").match(/function bubbleButtons\([^]*?\n\}/)[0]].join("\n"), ctx);
  return { ctx, calls };
}
test("напоминание и повторное открытие из ящика не дают ставить отметки или откладывать", () => {
  const { ctx, calls } = stand();
  const buttons = ["done", "later", "skipped"].map((action) => ({ data: "habit:1:" + day + ":" + action }));
  const n = { id: 42, kind: "habit", text: "🔁 Чтение — сегодня сделали? (серия 7 🔥)", buttons };
  ctx.sayNotice(n);
  ctx.openNotice(n);
  assert.deepEqual(calls.map((r) => r.opt.ms), [14000, 0]);
  for (const { text, opt } of calls) {
    assert.equal(text, "Напомню на всякий случай 😊\nЧтение");
    assert.equal(opt.label, "Привычка");
    assert.equal(opt.notice, 42);
    assert.equal(opt.buttons.length, 1);
    assert.equal(opt.buttons[0].ask, "h:1:" + day);
    assert.equal(opt.block, undefined);
    const html = ctx.bubbleButtons(opt.buttons, opt);
    assert.match(html, /data-i="close">Хорошо<\/button>/);
    assert.equal(html.match(/<button/g).length, 1);
  }
  assert.equal(n.buttons.length, 3);
  assert.equal(ctx.data.habits[0].count, 2);
});
test("старая карточка, название с разметкой и задача", () => {
  const { ctx, calls } = stand();
  ctx.sayNotice({ id: 1, kind: "habit", text: "🔁 Зарядка — сегодня сделали? (серия 2 🔥)" });
  assert.equal(calls.at(-1).text, "Напомню на всякий случай 😊\nЗарядка");
  ctx.data.habits[0].title = "<b> & чай";
  ctx.sayNotice({ id: 2, kind: "habit", buttons: [{ data: "habit:1:" + day + ":done" }] });
  assert.equal(calls.at(-1).text, "Напомню на всякий случай 😊\n&lt;b> &amp; чай");
  ctx.sayNotice({ id: 3, buttons: [{ data: "task:8:done" }] });
  assert.equal(calls.at(-1).text, "Напомню на всякий случай 😊\nЗабрать заказ");
  assert.equal(calls.at(-1).opt.label, "Задача");
  assert.equal(calls.at(-1).opt.buttons[0].ack, true);
});

test("напоминание группы обновляется во время печати и не заменяет другое облачко", () => {
  const { ctx, calls } = stand();
  const bubble = { dataset: { notice: "42" }, classList: { contains: () => false } };
  const text = {}, label = {};
  let closed = 0, timer = 0;
  Object.assign(ctx, {
    $: (q) => ({ "#bubble": bubble, "#bubbleText": text, "#bubbleLabel": label })[q],
    noticeLabel: () => "Привычки · Утро", tgHtml: String, fitBubble() {},
    typing: { then: () => { timer++; } }, stopType: () => { ctx.typing = null; }, hideBubble: () => { closed++; },
  });
  ctx.data.habit_groups = [{ id: 7, color: 2, members: [1, 2], remind: "together", due: true, left: [1, 2] }];
  ctx.data.habits.push({ id: 2, title: "Зарядка" });
  ctx.n = { id: 42, kind: "habit", buttons: [
    { data: "habit:1:" + day + ":done" }, { data: "habit:2:" + day + ":done" },
    { data: "hgroup:7:" + day + ":all" }, { data: "hgroup:7:" + day + ":later" },
  ] };
  vm.runInContext(source("habitgroup.js") + "\n" + source("groupask.js").split("// --- Строка группы")[0]
    + "\ninbox.push(n); openNotice(n);", ctx);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].text, "Напомню, что в списке на сегодня.\nЧтение\nЗарядка");
  assert.equal(calls[0].opt.buttons.map((b) => b.text).join(), "Хорошо");
  ctx.hgBubbleSync();
  assert.equal(timer, 0);
  ctx.data.habits[1].status = "done";
  ctx.hgBubbleSync();
  assert.equal(timer, 1);
  assert.equal(text.innerHTML, "Напомню, что в списке на сегодня.\nЧтение");
  delete bubble.dataset.hg;
  vm.runInContext("inbox.length = 0", ctx);
  ctx.hgBubbleSync();
  assert.equal(closed, 0);
});

test("в формах остались действия без поясняющих меток", () => {
  const ui = source("answer-menu.js") + source("widget.html");
  assert.match(ui, /Попросить Рину/);
  assert.doesNotMatch(ui, /С помощью ИИ|Без ИИ|>ИИ<|answer-ai/);
});
