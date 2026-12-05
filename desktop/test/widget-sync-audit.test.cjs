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
const fn = (src, name) => src.match(new RegExp(String.raw`\nfunction ${name}\([^]*?\n\}`))?.[0] ?? "";

// 1. Список хвостов: задачу закрыли на сайте или в Telegram — строка уходит (перерисовка), а щелчок по ней ничего не шлёт.
let redraws = 0;
const cards = { querySelector: (q) => (q === ".tail-list" ? {} : null) };
const bubble = { classList: { contains: () => false } };
const ctx = vm.createContext({ $: (q) => (q === "#bubble" ? bubble : q === "#bubbleCards" ? cards : null), data: { tasks: [{ id: 1 }, { id: 2 }] } });
vm.runInContext(`let tailOpen = null;\n${fn(tails, "tailsSettled")}\nthis.set = (v) => { tailOpen = v; }; this.go = tailsSettled; this.get = () => tailOpen;`, ctx);
ctx.set({ ids: [1, 2], redraw: () => redraws++ });
ctx.go();
check(redraws === 0, "список перерисовался без перемен");
ctx.data.tasks = [{ id: 2 }];
ctx.go();
check(redraws === 1, "задачу закрыли где-то ещё — список хвостов не перерисовался");
cards.querySelector = () => null; // облачко уже другое
ctx.go();
check(ctx.get() === null && redraws === 1, "чужое облачко перерисовалось как список хвостов");
check(/tailOpen = \{ ids: all\.slice\(0, TAIL_ROWS\)/.test(tails), "открытый список не запоминается");
check(/if \(!\(data\.tasks \?\? \[\]\)\.some\(\(x\) => x\.id === t\.id\)\) return gone\(row, list\);/.test(tails), "щелчок по уже закрытой задаче шлёт правку");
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

console.log(bad ? `${bad} из ${n} не прошли` : `OK: ${n} проверок сверки виджета`);
process.exit(bad ? 1 : 0);
