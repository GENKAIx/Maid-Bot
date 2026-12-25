// Щелчок по горничной (widget.js: maidClick) без Electron и браузера.
// 17.11.2026: облачко с ответом закрывалось только крестиком; щелчок по горничной вместо этого тыкал её. Теперь щелчок,
// пока висит облачко с ответом или сообщением, закрывает его; облачко тычка (dataset.quip) и пустое место — тычок, как было.
// Оповещение без кнопок при этом прочитано (как ✕), а вопрос с кнопками (dataset.choices) остаётся в ящике — ответить позже.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const widget = widgetSrc();
const fn = (name) => widget.match(new RegExp(`\\nfunction ${name}\\([^]*?\\n\\}\\r?\\n`))?.[0] ?? "";
check(fn("maidClick"), "в widget.js нет maidClick");

const calls = [];
const read = [];
const bubble = { hidden: true, dataset: {}, classList: { contains: (c) => c === "hidden" && bubble.hidden } };
const ctx = {
  $: (s) => (s === "#bubble" ? bubble : null),
  hideBubble: () => calls.push("hide"),
  inboxRead: (id) => read.push(id),
  poke: () => calls.push("poke"),
  wakeDayNap: (joke) => { if (!ctx.dozing) return false; ctx.dozing = false; calls.push(joke ? "joke" : "wake"); return true; },
  setTimeout: (f) => { f(); return 1; },
  clearTimeout: () => {},
  Date: { now: () => 10_000 },
  pettedAt: 0,
  collapsed: false,
  pendingTaps: 0, lastPoke: 0, POKE_GAP: 4000, pokes: 0, sulkUntil: 0,
  clickTimer: 0,
};
vm.createContext(ctx);
try {
  vm.runInContext(`${fn("maidClick")}\nthis.click = maidClick;`, ctx);
  ctx.dozing = true;
  ctx.click();
  check(calls.join() === "joke", "дневная дремота — одна шутка вместо обычного тычка");
  calls.length = 0;
  ctx.click();
  check(calls.join() === "poke", `облачка нет — щелчок должен тыкать: ${calls}`);
  check(ctx.clickTimer === 0, "на открытой панели тычок сразу, без ожидания второго щелчка");
  ctx.collapsed = true;
  ctx.click();
  check(ctx.clickTimer === 1, "на свёрнутой панели осталось ожидание двойного щелчка");
  ctx.collapsed = false;
  calls.length = 0;
  bubble.hidden = false;
  ctx.click();
  check(calls.join() === "hide", `висит ответ — щелчок должен закрыть облачко: ${calls}`);
  calls.length = 0;
  bubble.dataset.quip = "1";
  ctx.click();
  check(calls.join() === "poke", `облачко тычка — щелчок тыкает дальше: ${calls}`);
  calls.length = 0;
  delete bubble.dataset.quip;
  // Оповещение без кнопок — закрыто и прочитано; вопрос с кнопками — закрыт, но остаётся в ящике.
  calls.length = 0;
  bubble.dataset.notice = "42";
  bubble.dataset.choices = "";
  ctx.click();
  check(calls.join() === "hide" && read.join() === "42", `оповещение без кнопок: закрыть и прочитать: ${calls} / ${read}`);
  calls.length = 0;
  read.length = 0;
  bubble.dataset.choices = "1";
  ctx.click();
  check(calls.join() === "hide" && !read.length, `вопрос с кнопками: закрыть, но не читать: ${calls} / ${read}`);
  calls.length = 0;
  bubble.dataset.notice = "";
  bubble.dataset.choices = "";
  ctx.click();
  check(calls.join() === "hide" && !read.length, `обычный ответ — нечего читать: ${calls} / ${read}`);
  calls.length = 0;
  ctx.pettedAt = 9_800;
  ctx.click();
  check(!calls.length, `отпустили после «погладить» — ни тычка, ни закрытия: ${calls}`);
  // На свёрнутой панели третий быстрый щелчок отменяет отложенный разворот.
  const timer = new Map(), zones = [];
  let next = 0, folds = 0, delay = 0;
  Object.assign(ctx, {
    pettedAt: 0, collapsed: true, pokeZoneAt: e => e.zone,
    setTimeout: (f, ms) => { delay = ms; timer.set(++next, f); return next; },
    clearTimeout: id => timer.delete(id),
    maid: {}, foldAnimated: () => { folds++; },
    poke: (zone, taps = 1) => { ctx.lastPoke = 10000; ctx.pokes += taps; zones.push(zone); },
  });
  bubble.hidden = true;
  const hit = detail => ctx.click({ detail, zone: "cap" });
  const flush = () => { for (const f of timer.values()) f(); timer.clear(); };
  hit(1);
  check(delay === 230, "задержка одиночного тычка не увеличилась");
  hit(2);
  check(delay === 400, "хватает времени на третий тычок при медленной отрисовке");
  flush();
  check(folds === 1 && ctx.pokes === 0, "двойной щелчок раскрывает карточку без тычков");
  for (let i = 0; i < 10; i++) {
    hit(i % 2 + 1);
    if (i >= 2) check(ctx.pokes === i + 1, "быстрая серия должна учитывать первые два нажатия");
  }
  flush();
  check(folds === 1 && ctx.pokes === 10 && zones.every(z => z === "cap"), "серия не раскрывает карточку сама");
  ctx.pokes = 0;
  hit(1); flush();
  hit(2); flush();
  check(ctx.pokes === 2 && folds === 1, "после ответа на первый тычок второй продолжает серию даже с detail=2");
  ctx.sulkUntil = 30_000;
  const before = zones.length;
  for (let i = 1; i <= 15; i++) {
    ctx.pokes = 0; // пока Рина дуется, обычная серия больше не идёт
    hit(i % 2 + 1);
    check(zones.length === before + i && timer.size === 0, "тычок при обиде откладывается до следующего щелчка");
  }
  check(folds === 1, "во время обиды двойной щелчок раскрыл карточку");
} catch (e) {
  check(false, `тест оборвался: ${e?.stack ?? e}`);
}
check(/\$\("#maid"\)\.addEventListener\("click", maidClick\)/.test(widget), "щелчок по горничной не идёт в maidClick");
check(!/\bmaid\.grab\s*\(/.test(widget), "правый щелчок по Рине не должен включать захват окна");
// Листание и второстепенные действия не считаются ответом на вопрос.
check(/const asks = buttons\.filter\(\(x\) => !x\.less && !x\.mailNav\);\n\s*b\.dataset\.choices = asks\.length \? "1" : ""/.test(widget), "облачко не помнит, есть ли у него кнопки (say)");
console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
