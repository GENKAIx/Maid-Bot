const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { reminderSrc } = require("./rina-env.cjs");
const read = (file) => fs.readFileSync(path.join(__dirname, "../renderer", file), "utf8").replace(/\r\n/g, "\n");
const day = "2026-12-17";
const task = (id, title, due_date = day) => ({ id, title, due_date, status: "open" });
const at = (time) => new Date(day + "T" + time + ":00+03:00");

function stand(storage = new Map()) {
  const calls = [];
  const bubble = { dataset: {}, hidden: true, classList: { contains: () => bubble.hidden } };
  const body = {
    set innerHTML(html) { this.html = html; this.textContent = html.replace(/<[^>]*>/g, ""); },
  };
  const ctx = vm.createContext({
    data: { day, account: 17, tz: "Europe/Moscow", tasks: [task(1, "Забрать заказ")] },
    daySleep: { wakeMin: 420, bed: "auto" }, cfg: { taskReminder: true, sections: { tasks: true } },
    document: {}, state: "idle", online: true, collapsed: true, napping: false, touring: false,
    lp: null, rinaHush: false, widgetPranks: {}, ubOn: () => false, Voice: {}, chatInput: {}, moodUntil: 0, sulkUntil: 0,
    doneNow: new Map(), taskDone: new Map(), binTasks: new Map(), leavingRows: new Map(),
    localStorage: { getItem: (k) => storage.get(k), setItem: (k, v) => storage.set(k, v) },
    $: (q) => q === "#bubble" ? bubble : q === "#bubbleText" ? body : { classList: { contains: () => true } },
    taskSort: (rows) => rows,
    esc: String, typing: null, stopType: () => { ctx.typing = null; }, fitBubble() {},
    say: (text, opt) => {
      calls.push({ text, opt });
      bubble.hidden = false;
      bubble.dataset.ask = opt.buttons[0].ask;
      body.textContent = text;
    },
    hideBubble: () => { bubble.hidden = true; },
  });
  const js = read("bubble.js");
  vm.runInContext([reminderSrc, read("inbox.js"),
    js.slice(js.indexOf("let taskNote ="), js.indexOf("function bubbleAsk(")),
    js.match(/function askSettled\([^]*?\n\}/)[0], read("nap.js").match(/function bedtime\([^]*?\n\}/)[0],
    read("widget.js").match(/const taskReminderDays = [^]*?\n\}/)[0]].join("\n"), ctx);
  return { calls, bubble, body, ctx, tick: (time = "15:00") => ctx.taskReminderTick(at(time)) };
}

test("середина дня по профилю, тихая кнопка, один раз на аккаунт даже после перезапуска", () => {
  const storage = new Map();
  const { calls, bubble, ctx, tick } = stand(storage);
  tick("00:30");
  tick("14:59");
  assert.equal(calls.length, 0);
  tick();
  assert.equal(calls.length, 1);
  const { text, opt } = calls[0];
  assert.match(text, /Забрать заказ/);
  assert.equal(opt.label, "Задача");
  assert.equal(opt.ms, 14000);
  assert.ok(opt.stay && opt.quiet && !opt.notice);
  assert.equal(opt.buttons.length, 1);
  assert.match(opt.buttons[0].text, /^(Хорошо|Окей|Спасибо)$/);
  assert.ok(opt.buttons[0].ack && !opt.buttons[0].data && !opt.buttons[0].run);
  ctx.askSettled();
  assert.equal(bubble.hidden, false);
  bubble.hidden = true;
  tick("15:01");
  assert.equal(calls.length, 1);
  assert.doesNotMatch(JSON.stringify([...storage]), /Забрать заказ/);
  const restart = stand(storage);
  restart.tick();
  assert.equal(restart.calls.length, 0);
  restart.ctx.data.account++;
  restart.tick();
  assert.equal(restart.calls.length, 1);
});

test("время профиля, неполная минута, скрытый виджет и скрытые разделы", () => {
  const { ctx, calls, tick } = stand();
  ctx.data.tz = "Asia/Dubai";
  ctx.daySleep.wakeMin = 421; // середина в 15:00:30, то есть 14:00:30 по Москве
  tick("14:00");
  ctx.document.hidden = true;
  tick("14:01");
  ctx.document.hidden = false;
  ctx.cfg.sections.tasks = false;
  tick("14:01");
  assert.equal(calls.length, 0);
  ctx.cfg.sections.next = true;
  tick("14:01");
  assert.equal(calls.length, 1);
});

test("отбой после полуночи, поздний запуск, настройки и занятость Рины", () => {
  const { ctx, calls, tick } = stand();
  ctx.daySleep = { wakeMin: 450, bed: "01:00" };
  tick("16:14");
  tick("17:15");
  ctx.cfg.taskReminder = false;
  tick("16:15");
  ctx.cfg.taskReminder = true;
  for (const k of ["napping", "touring", "rinaHush", "lp"]) {
    ctx[k] = true;
    tick("16:15");
    ctx[k] = false;
  }
  ctx.widgetPranks.active = true;
  tick("16:15");
  ctx.widgetPranks.active = false;
  ctx.chatInput.value = "Черновик";
  tick("16:15");
  ctx.chatInput.value = "";
  assert.equal(calls.length, 0);
  tick("16:16");
  assert.equal(calls.length, 1);
});

test("одно облачко о задачах на сегодня, изменение со второго устройства во время печати", () => {
  const { ctx, calls, tick, body, bubble } = stand();
  ctx.data.tasks.push(task(2, "Купить чай"), task(3, "Книга"), { ...task(4, "Смета"), priority: "high" },
    task(5, "Без срока", null), task(6, "Просрочено", "2026-12-16"), task(7, "Позже", "2026-12-18"), task(8, "Улетает"));
  ctx.taskDone.set(8, {});
  ctx.rinaApply({ phrases: { softTasks: [{ t: "На сегодня" }] } });
  tick();
  assert.equal(calls[0].opt.label, "Задачи");
  const marked = ctx.taskNoteHtml(calls[0].text, calls[0].opt.buttons[0].taskMark, true);
  assert.equal((marked.match(/data-fx="mark"/g) ?? []).length, 4);
  assert.match(marked, /^На сегодня\n<span.*?>Смета<\/span>/);
  assert.match(marked, /<\/span>\n<span.*?>Книга<\/span>$/);
  assert.equal(body.textContent, "На сегодня\nСмета\nЗабрать заказ\nКупить чай\nКнига");
  ctx.data.tasks[2].title = "Вернуть книгу";
  ctx.askSettled();
  assert.equal((body.html.match(/task-mark go/g) ?? []).length, 4);
  assert.match(body.html, />Вернуть книгу<\/span>$/);
  let resumed = 0;
  ctx.typing = { then: () => { resumed++; } };
  ctx.data.tasks[0].due_date = "2026-12-18";
  ctx.data.tasks[3].status = "done";
  ctx.askSettled();
  assert.equal(body.textContent, "На сегодня\nКупить чай\nВернуть книгу");
  assert.equal((body.html.match(/task-mark go/g) ?? []).length, 2);
  assert.equal(resumed, 1);
  assert.equal(calls.length, 1);
  ctx.data.tasks = [task(9, "Новое дело")];
  ctx.askSettled();
  assert.equal(bubble.hidden, true);
  tick();
  assert.equal(calls.length, 1);
});

test("маркер идёт по подстановке, скобки и HTML в названии остаются текстом", () => {
  const { ctx, calls, tick } = stand();
  ctx.esc = s => s.replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  ctx.data.tasks[0].title = "Чай [крик]чай[/] <b>чай</b>";
  ctx.rinaApply({ phrases: { softTask: [{ t: "Чай на сегодня — [маркер]{title}[/]." }] } });
  tick();
  const { text, opt } = calls[0];
  const html = ctx.taskNoteHtml(text, opt.buttons[0].taskMark, true);
  assert.match(html, /^Чай на сегодня — <span[^>]*>Чай \[крик\]чай\[\/\] &lt;b&gt;чай&lt;\/b&gt;<\/span>\.$/);
});

test("нет актуальных дел, перенос, смена дня, аккаунта, отключение и потеря связи", () => {
  for (const change of [
    (c) => { c.data.tasks[0].due_date = null; }, (c) => { c.data.tasks = []; },
    (c) => { c.data.day = "2026-12-18"; }, (c) => { c.data.account++; }, (c) => { c.cfg.taskReminder = false; },
  ]) {
    const { ctx, calls, tick, bubble } = stand();
    ctx.online = false;
    tick();
    ctx.online = true;
    ctx.doneNow.set(1, {});
    tick();
    ctx.doneNow.clear();
    assert.equal(calls.length, 0);
    tick();
    assert.equal(bubble.hidden, false);
    change(ctx);
    ctx.askSettled();
    assert.equal(bubble.hidden, true);
  }
});
