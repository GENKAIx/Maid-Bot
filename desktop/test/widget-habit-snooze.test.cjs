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
  vm.runInContext([require("./rina-env.cjs").reminderSrc, source("inbox.js"), source("notices.js"),
    source("habitgroup.js"), source("state.js").match(/const obTy = .*/)[0],
    source("bubble.js").match(/function bubbleButtons\([^]*?\n\}/)[0]].join("\n"), ctx);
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
    assert.match(text, /Чтение/);
    assert.doesNotMatch(text, /сделали|напом|серия|🔥/i);
    assert.equal(opt.label, "Привычка");
    assert.equal(opt.notice, 42);
    assert.equal(opt.buttons.length, 1);
    assert.equal(opt.buttons[0].ask, "h:1:" + day);
    assert.equal(opt.block, undefined);
    const html = ctx.bubbleButtons(opt.buttons, opt);
    assert.match(html, /data-i="close">(Хорошо|Окей|Спасибо)<\/button>/);
    assert.equal(html.match(/<button/g).length, 1);
  }
  assert.equal(n.buttons.length, 3);
  assert.equal(ctx.data.habits[0].count, 2);
  assert.notEqual(calls[0].text, calls[1].text);
  assert.notEqual(calls[0].opt.buttons[0].text, calls[1].opt.buttons[0].text);
});
test("старая карточка, название с разметкой и задача", () => {
  const { ctx, calls } = stand();
  ctx.sayNotice({ id: 1, kind: "habit", text: "🔁 Зарядка — сегодня сделали? (серия 2 🔥)" });
  assert.match(calls.at(-1).text, /Зарядка/);
  assert.doesNotMatch(calls.at(-1).text, /сегодня сделали|серия/);
  ctx.data.habits[0].title = "<b> & чай";
  ctx.sayNotice({ id: 2, kind: "habit", buttons: [{ data: "habit:1:" + day + ":done" }] });
  assert.match(calls.at(-1).text, /<b> & чай/); // say экранирует личный текст один раз
  ctx.sayNotice({ id: 3, buttons: [{ data: "task:8:done" }] });
  assert.match(calls.at(-1).text, /Забрать заказ/);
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
  vm.runInContext(source("bubble.js").match(/function refreshSoftList\([^]*?\n\}/)[0] + "\n" + source("groupask.js").split("// --- Строка группы")[0]
    + "\ninbox.push(n); openNotice(n);", ctx);
  assert.equal(calls.length, 1);
  assert.match(calls[0].text, /\nЧтение\nЗарядка$/);
  const intro = ctx.wordfxStrip(calls[0].text.replace("\u2063", "").split("\n")[0]);
  assert.match(calls[0].opt.buttons.map((b) => b.text).join(), /^(Хорошо|Окей|Спасибо)$/);
  ctx.hgBubbleSync();
  assert.equal(timer, 0);
  ctx.data.habits[1].status = "done";
  ctx.hgBubbleSync();
  assert.equal(timer, 1);
  assert.equal(text.textContent, intro + "\nЧтение");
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

test("расписание, обращение, подсветка и текст из редактора", () => {
  const { ctx, calls } = stand();
  const h = ctx.data.habits[0];
  h.title = "Плавание";
  h.times = ["09:00", "12:00", "20:00"];
  ctx.Date = class extends Date { constructor() { super(2026, 11, 17, 20, 0); } };
  const n = { id: 21, kind: "habit", buttons: [{ data: "habit:1:" + day + ":done" }] };
  ctx.rinaApply({ phrases: {
    softHabitTime: [{ t: "У вас [маркер]{title}[/] в {time}." }],
    softHabitTimeTy: [{ t: "У тебя {title} в {time}." }],
    softAck: [{ t: "Понятно" }],
  } });
  assert.equal(ctx.ibShown(n), "Плавание");
  assert.equal(vm.runInContext("Object.keys(linesRecent).length", ctx), 0);
  ctx.sayNotice(n);
  assert.equal(calls[0].text, "\u2063У вас [маркер]Плавание[/] в 20:00.");
  assert.equal(calls[0].opt.buttons[0].text, "Понятно");
  h.title = "[крик]Чай[/] <b> & кофе";
  ctx.sayNotice(n);
  assert.equal(calls[1].text, "У вас [крик]Чай[/] <b> & кофе в 20:00.");
  assert.doesNotMatch(vm.runInContext("JSON.stringify(linesRecent)", ctx), /Плавание|Чай/);
  ctx.data.persona = "kind";
  h.title = "Йога";
  ctx.sayNotice(n);
  assert.equal(calls[2].text, "У тебя Йога в 20:00.");
  ctx.Date = class extends Date { constructor() { super(2026, 11, 17, 20, 1); } };
  assert.equal(ctx.reminderText(n).key, "softHabit");
  h.times = ["09:00"];
  assert.equal(ctx.reminderText(n).key, "softHabit");
  assert.equal(ctx.reminderText({ ...n, buttons: [{ data: "habit:1:2026-12-16:done" }] }).key, "softYesterday");
});

test("для привычки с часом берём время профиля, даже если на ПК другой пояс", () => {
  const { ctx } = stand();
  ctx.data.habits[0].times = ["09:00", "12:00", "20:00"];
  ctx.Date = class extends Date { constructor() { super("2026-12-17T17:00:00Z"); } };
  const n = { kind: "habit", buttons: [{ data: "habit:1:" + day + ":done" }] };
  ctx.data.tz = "Europe/Moscow";
  assert.equal(ctx.reminderText(n).time, "20:00");
  ctx.data.tz = "Asia/Dubai";
  assert.equal(ctx.reminderText(n).time, null);
});

test("ответы на кнопки редкие и короткие, на серьёзные темы их нет", () => {
  const { ctx, calls } = stand();
  ctx.rinaApply({ phrases: { softThanks: [{ t: "Рада стараться!", m: "bow" }], softReply: [{ t: "Я рядом." }] } });
  vm.runInContext("Math.random = () => 0.5", ctx);
  assert.equal(ctx.softReaction({ text: "Спасибо", serious: true }), undefined);
  assert.equal(ctx.softReaction({ text: "Окей" }), undefined);
  assert.equal(calls.length, 0);
  const thanks = ctx.softReaction({ text: "Спасибо" });
  assert.equal(thanks.t, "Рада стараться!");
  assert.equal(thanks.m, "bow");
  assert.match(source("bubble.js"), /if \(reply\) say\(reply.t, \{ mood: reply.m, ms: 2400, quiet: true, brief: true, stay: collapsed \}\);/);
  vm.runInContext("Math.random = () => 0.15", ctx);
  assert.equal(ctx.softReaction({ text: "Хорошо" }).t, "Я рядом.");
  ctx.data.habits[0].title = "Лекарство";
  ctx.sayNotice({ kind: "habit", buttons: [{ data: "habit:1:" + day + ":done" }] });
  assert.equal(calls.at(-1).opt.buttons[0].serious, true);
});

test("из старого набора берём только корректные строки и не повторяем недавние", () => {
  const { ctx } = stand();
  ctx.rinaApply({ phrases: { softAck: [{ t: "[крик]Да[/]" }, { t: "Длинная подпись для кнопки" }],
    softHabitTime: [{ t: "{title} в {clock}." }] } });
  const buttons = Array.from({ length: 6 }, () => ctx.chooseLine("softAck").t);
  assert.deepEqual(new Set(buttons), new Set(["Хорошо", "Окей", "Спасибо"]));
  assert.deepEqual(buttons.slice(0, 3), buttons.slice(3));
  const texts = Array.from({ length: 8 }, () => ctx.chooseLine("softHabitTime").t);
  assert.equal(new Set(texts).size, 8);
  assert.ok(texts.every((t) => t.includes("{title}") && t.includes("{time}")));
});
