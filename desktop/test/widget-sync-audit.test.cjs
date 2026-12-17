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

// Уведомление о задаче только закрывается. При смене срока прежняя карточка больше не открывается.
async function checkTails() {
  const posts = [], said = [], day = "2026-12-01", yesterday = "2026-11-30";
  const old = { id: 1, title: "Отчёт", due_date: yesterday };
  const data = { day, tasks: [old] };
  const bubble = { dataset: {} };
  const ctx = vm.createContext({
    data, $: () => bubble, esc: String, ubOn: () => false,
    maid: { api: async (...args) => posts.push(args) },
    say: (text, opt) => said.push({ text, opt }),
  });
  vm.runInContext(require("./rina-env.cjs").reminderSrc + inboxSrc + "\n" + tails + "\nthis.open = askTail;", ctx);
  ctx.open(old);
  const [msg] = said;
  check(msg.text.includes("Отчёт") && msg.opt.label === "Задача" && !msg.text.includes("сегодня"), "неверный текст");
  const [btn] = msg.opt.buttons;
  check(msg.opt.buttons.length === 1 && btn.ack && /^(Хорошо|Окей|Спасибо)$/.test(btn.text) && !btn.run && !btn.data, "у задачи осталось действие");
  check(btn.ask === "t:1" && bubble.dataset.askDue === yesterday, "не сохранён срок для сверки");
  data.tasks = [{ ...old, due_date: day }];
  ctx.open(old);
  check(said.length === 1 && !posts.length, "старая кнопка показала или изменила перенесённую задачу");
}
check(/function askSettled\(\)[^]*?tailsOf\(\)/.test(widget), "обновление данных не сверяет напоминание о задаче");

// 2. «+10 мин» у «Пора»: через 10 минут сверка — как у ящика (план перенесли на другое время — не всплывает).
check(/function poraSnooze[^]*?setTimeout[^]*?ibPlanEvent\(n\)\?\.id !== e\.id\) return/.test(widget), "«+10 мин» не сверяет исходный план по времени и id");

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
