// Ответил не в облачке, а в списке (widget.js: bubbleAsk, answeredInList, askSettled) без Electron и браузера.
// 17.11.2026: горничная спросила «Таблетка Чумбы 12:30 — сегодня сделали?», а галочку поставили в списке привычек —
// облачко с вопросом так и висело. Теперь облачко помнит, о чём спрашивает (привычка за день или задача с прошедшим сроком);
// ответили в списке (или в Telegram, на сайте — увидит при обновлении данных) — облачко закрывается, оповещение прочитано,
// и она коротко реагирует («Поняла, вижу-вижу ✓» — несколько вариантов, без повторов подряд: lines.js, answeredInList).
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { rinaSrc } = require("./rina-env.cjs"); // набор Рины (rina-default.js, rinaset.js) — до кода виджета
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const dir = path.join(__dirname, "..", "renderer");
const widget = widgetSrc();
const lines = fs.readFileSync(path.join(dir, "lines.js"), "utf8");
const tails = fs.readFileSync(path.join(dir, "tails.js"), "utf8");
const fn = (name) => widget.match(new RegExp(`\\nfunction ${name}\\([^]*?\\n\\}\\r?\\n`))?.[0] ?? "";

for (const f of ["bubbleAsk", "answeredInList", "askSettled"]) check(fn(f), `в widget.js нет ${f}`);

// Варианты реплики: не меньше шести.
const ctxL = { localStorage: { getItem: () => null, setItem() {} }, Math, Date, JSON };
vm.createContext(ctxL);
vm.runInContext(`${rinaSrc}${lines}\nthis.L = LINES;`, ctxL);
check((ctxL.L.answered ?? []).length >= 6, `вариантов реплики «ответили в списке» мало: ${(ctxL.L.answered ?? []).length}`);

// Поддельное облачко и данные дня.
const said = [];
const read = [];
const bubble = { dataset: {}, classList: { contains: (c) => c === "hidden" && bubble.hidden } };
const ctx = {
  $: (s) => (s === "#bubble" ? bubble : null),
  data: { day: "2026-11-17", habits: [{ id: 5, status: null }, { id: 6, status: null }], tasks: [{ id: 9, due_date: "2026-11-16" }] },
  say: (t, o) => said.push({ t, o }),
  inboxRead: (id) => read.push(id),
  lineItem: () => ({ t: "Поняла, вижу-вижу ✓", m: "happy" }),
  tailsSettled: () => {}, // список хвостов — tails.js (проверка — widget-sync-audit.test.cjs)
};
vm.createContext(ctx);
try {
  const inboxSrc = fs.readFileSync(path.join(__dirname, "..", "renderer", "inbox.js"), "utf8").replace(/\r\n/g, "\n");
  const inboxFn = (name) => inboxSrc.match(new RegExp(String.raw`\nfunction ${name}\([^]*?\n\}`))?.[0] ?? (check(false, `нет ${name} в inbox.js`), "");
  vm.runInContext(`${inboxFn("ibPrevDay")}
${inboxFn("habitAnswered")}
const ibHidden = [];
${inboxSrc.match(/const ibTailKey = [^;]+;/)[0]}
${inboxFn("tailsOf")}
${fn("bubbleAsk")}\n${fn("answeredInList")}\n${fn("askSettled")}\nthis.ask = bubbleAsk; this.ans = answeredInList; this.settled = askSettled;`, ctx);
  check(ctx.ask([{ text: "✅ Да", data: "habit:5:2026-11-17:done" }, { text: "Нет", data: "habit:5:2026-11-17:skipped" }]) === "h:5:2026-11-17", "вопрос о привычке не распознан");
  check(ctx.ask([{ text: "ok", data: "rate:2026-11-17:5" }]) === "", "оценка дня — не вопрос о привычке");

  const show = (ask, notice = "41") => { bubble.hidden = false; bubble.dataset = { ask, notice }; said.length = 0; read.length = 0; };
  show("h:5:2026-11-17");
  ctx.ans("h:6");
  check(!said.length, "отметили другую привычку — облачко закрылось");
  ctx.ans("h:5");
  check(said.length === 1 && /вижу/.test(said[0].t), `ответили в списке — нет реакции: ${JSON.stringify(said)}`);
  check(read[0] === 41, "оповещение не прочитано");
  check(bubble.dataset.ask === "", "облачко всё ещё ждёт ответа");

  show("h:5:2026-11-16");
  ctx.ans("h:5");
  check(!said.length, "вопрос про вчерашний день закрылся сегодняшней галочкой");

  show("t:9", "");
  ctx.ans("t:9");
  check(said.length === 1 && read.length === 0, "задача с прошедшим сроком: нет реакции или прочитано лишнее");

  show("h:5:2026-11-17");
  bubble.hidden = true;
  ctx.ans("h:5");
  check(!said.length, "спрятанное облачко отвечает");

  // Отметили в другом месте (Telegram, сайт): данные дня обновились — облачко тоже закрывается.
  show("h:6:2026-11-17");
  ctx.settled();
  check(!said.length, "привычка не отмечена, а облачко закрылось");
  ctx.data.habits[1].status = "done";
  ctx.settled();
  check(said.length === 1, "отметили в другом месте — облачко висит");
  // 24.11.2026: вопрос пришёл вчера в 23:00, после полуночи вчерашний день отметили в полной версии — облачко закрывается.
  show("h:5:2026-11-16");
  ctx.data.habits[0].yesterday = "none"; // не отмечено (или минус, поставленный в полночь сам)
  ctx.settled();
  check(!said.length, "вчера не отмечено — облачко закрылось");
  ctx.data.habits[0].yesterday = "done";
  ctx.settled();
  check(said.length === 1 && read[0] === 41 && bubble.dataset.ask === "", "отметили вчерашний день в другом месте — облачко висит");
  show("h:5:2026-11-15");
  ctx.settled();
  check(!said.length, "позавчерашний вопрос закрылся вчерашней отметкой");
  // Вчера была по расписанию, сегодня её в списке нет. Минус полуночи и первая из трёх отметок — ещё не ответ.
  ctx.data.habits_yesterday = [{ id: 8, status: "skipped", count: 0, need: 3, auto: true }];
  show("h:8:2026-11-16", "42");
  ctx.settled();
  check(!said.length, "минус полуночи погасил вчерашний вопрос");
  ctx.data.habits_yesterday[0] = { id: 8, status: null, count: 1, need: 3, auto: false };
  ctx.settled();
  check(!said.length, "неполная вчерашняя отметка ×3 погасила вопрос");
  ctx.data.habits_yesterday[0] = { id: 8, status: "done", count: 3, need: 3, auto: false };
  ctx.settled();
  check(said.length === 1 && read[0] === 42, "нерегулярную привычку отметили вчера с телефона, облачко осталось");
  // Это уже сверка с данными, а не немедленный ответ кнопке другого дня.
  ctx.data.habits_yesterday = [{ id: 6, status: "skipped", auto: true }];
  show("h:6:2026-11-16");
  ctx.settled();
  check(said.length === 1 && read[0] === 41, "после сегодняшней отметки и обновления остался вчерашний вопрос");
  show("t:9", "");
  bubble.dataset.askDue = "2026-11-16";
  ctx.settled();
  check(!said.length, "неизменённая просроченная задача исчезла из вопроса");
  ctx.data.tasks[0].due_date = ctx.data.day;
  ctx.settled();
  check(said.length === 1 && !bubble.dataset.ask, "перенос на сегодня оставил вопрос о просрочке");
  show("t:9", "");
  bubble.dataset.askDue = "2026-11-16";
  ctx.data.tasks[0].due_date = "2026-11-15";
  ctx.settled();
  check(said.length === 1, "старый выбор дня остался на месте после смены одного прошлого срока на другой");
  show("t:9", "");
  ctx.data.tasks = [];
  ctx.settled();
  check(said.length === 1, "задачу закрыли в другом месте — облачко висит");
} catch (e) {
  check(false, `тест оборвался: ${e?.stack ?? e}`);
}

// Где включено: облачко помнит вопрос (say), кнопки облачка его снимают, галочки списка и обновление данных — спрашивают.
const sayFn = widget.match(/\nfunction say\([^]*?\n\}\r?\n/)?.[0] ?? "";
check(/b\.dataset\.ask = bubbleAsk\(/.test(sayFn), "say не запоминает, о чём вопрос");
// «⏰ Позже» у привычки — ещё не ответ (habitSnoozeStep: облачко ждёт второго шага), остальные кнопки снимают вопрос сразу.
check(/btn\.onclick = async \(\) => \{\s*(?:\/\/[^\n]*\n\s*const kept = [^\n]*\n\s*if \(kept\?\.keep[^\n]*\n\s*)?(?:\/\/[^\n]*\n\s*const lm = [^\n]*\n\s*if \(lm\) return habitSnoozeStep\([^\n]*\n\s*)?b\.dataset\.ask = "";/.test(sayFn), "ответ кнопкой облачка — ещё и «вижу-вижу»");
check(/answeredInList\(`t:\$\{id\}`\)/.test(widget) && /answeredInList\(`h:\$\{habit\}`\)/.test(widget), "галочки списка не закрывают вопрос");
check(/askSettled\(\)/.test(fn("render")), "обновление данных не закрывает вопрос");
check(/dataset\.ask = `t:\$\{t\.id\}`/.test(tails), "вопрос о задаче с прошедшим сроком не помечен");

console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
