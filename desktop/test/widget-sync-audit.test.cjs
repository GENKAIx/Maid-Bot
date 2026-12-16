// Сверка синхронизации виджета (01.12.2026, после «⏰ Пора» об отмеченном плане): копии в виджете — список хвостов в облачке,
// «+10 мин» у «Пора», письма 🎂 в ящике — сверяются с данными, когда источник поменяли где-то ещё.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const read = (f) => fs.readFileSync(path.join(__dirname, "..", "renderer", f), "utf8").replace(/\r\n/g, "\n");
const tails = read("tails.js"), widget = widgetSrc(), inboxSrc = read("inbox.js");

// 1. Настоящие кнопки хвостов в запасном облачке. Даже открытый выбор дня не должен переписать перенос с телефона.
async function checkTails() {
  const posts = [], said = [], day = "2026-12-01", yesterday = "2026-11-30";
  const tasks = () => [{ id: 1, title: "Отчёт", due_date: yesterday }, { id: 2, title: "Заказ", due_date: "2026-11-29" }];
  const data = { day, tasks: tasks() };
  const bubble = { dataset: {}, classList: { contains: () => false } };
  const row = { dataset: { id: "1" }, classList: { contains: () => false, add() {} }, animate: () => ({ finished: Promise.resolve() }) };
  const done = { dataset: { choice: "done" }, closest: () => row };
  const move = { dataset: { choice: "move" }, closest: () => row };
  const cards = { innerHTML: "", querySelector: () => cards.innerHTML.includes("tail-list"), querySelectorAll: () => [done, move] };
  const ctx = vm.createContext({
    data, $: (q) => q === "#bubble" ? bubble : q === "#bubbleCards" ? cards : q === "#inbox" ? null : {},
    maid: { api: async (...args) => posts.push(args), changed() {} },
    say: (text) => { said.push(text); cards.innerHTML = ""; bubble.dataset.ask = ""; },
    moveAsk: (o) => { cards.innerHTML = ""; return o; }, ubOn: () => false, rinaMood: () => null, popTone() {},
    hideBubble() {}, matchMedia: () => ({ matches: true }), esc: String, plural: () => "задачи", humanDay: String,
  });
  vm.runInContext(inboxSrc + "\n" + tails + "\nthis.open = askTail; this.go = tailsSettled;", ctx);
  ctx.open(data.tasks[0]);
  check(cards.innerHTML.indexOf("Отчёт") < cards.innerHTML.indexOf("Заказ"), "выбранный хвост не первый");
  ctx.go();
  check(said.length === 1, "список перерисовался без перемен");
  data.tasks.splice(1, 1);
  ctx.go();
  check(said.length === 2 && !cards.innerHTML.includes("Заказ"), "закрытая с телефона строка осталась в списке");
  data.tasks = tasks();
  ctx.open(data.tasks[0]);
  const oldDone = done.onclick;
  data.tasks[0].due_date = day;
  ctx.go();
  check(!cards.innerHTML.includes("Отчёт") && cards.innerHTML.includes("Заказ"), "перенесённый первый хвост появился снова");
  await oldDone();
  check(!posts.length, "старая кнопка отметила перенесённую задачу");
  data.tasks = tasks();
  ctx.open(data.tasks[0]);
  const oldPick = await move.onclick();
  const count = said.length;
  data.tasks[0].due_date = "2026-12-05";
  ctx.go();
  check(!cards.innerHTML && said.length === count, "список перерисовался поверх другого облачка");
  await oldPick.go(day);
  check(!posts.length && data.tasks[0].due_date === "2026-12-05", "прежний выбор дня затёр новую дату");
  data.tasks = tasks();
  ctx.open(data.tasks[0]);
  const pick = await move.onclick();
  await pick.go(day);
  await pick.go(day);
  check(posts.length === 1 && posts[0][1] === "/api/tasks/1" && posts[0][2].due_date === day && posts[0][2].if_status === "open", "обычный перенос отправлен неверно или повторно");
  check(data.tasks[0].due_date === day && !cards.innerHTML.includes("Отчёт") && cards.innerHTML.includes("Заказ"), "после переноса потеряна задача или остался хвост");
}
check(/function askSettled\(\)[^]*?tailsSettled\(\);/.test(widget), "обновление данных не сверяет список хвостов");

// 2. «+10 мин» у «Пора»: через 10 минут сверка — как у ящика (план перенесли на другое время — не всплывает).
check(/function poraSnooze[^]*?if \(open && !ibPlanSettled\(\{ \.\.\.n, at: Date\.now\(\) \}\)\) sayNotice\(n\);/.test(widget), "«+10 мин» не сверяет план по времени");

// 3. Письма 🎂 («— завтра», «— сегодня») старше вчерашнего гаснут, как напоминания.
const store = {};
const ictx = vm.createContext({
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
  $: () => null, data: { day: "2026-12-01", habits: [], tasks: [] }, Date, JSON, Math, Set, Map, Number, String, Array,
});
vm.runInContext(inboxSrc + "\n;globalThis.t = { inboxTidy, get inbox() { return inbox; } };", ictx);
const at = (d) => new Date(`${d}T10:00:00`).getTime();
ictx.t.inbox.push({ id: 1, text: "🎂 ДР Маши — завтра", kind: "date", buttons: [], at: at("2026-11-25") },
  { id: 2, text: "🎂 ДР Пети — сегодня", kind: "date", buttons: [], at: at("2026-11-30") },
  { id: 3, text: "☀️ Доброе утро", kind: "morning", buttons: [], at: at("2026-11-20") });
ictx.t.inboxTidy();
check(ictx.t.inbox.map((x) => x.id).join() === "2,3", `письма 🎂 не стареют (или постарели письма): ${ictx.t.inbox.map((x) => x.id)}`);

checkTails().catch((e) => check(false, e.stack)).then(() => {
  console.log(bad ? `${bad} из ${n} не прошли` : `OK: ${n} проверок сверки виджета`);
  process.exit(bad ? 1 : 0);
});
