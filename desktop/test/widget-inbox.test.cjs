// Оповещения у горничной (inbox.js, tails.js) без Electron и браузера.
// 17.11.2026: значки летали россыпью, одинаковые нельзя было отличить, а о хвостах горничная спрашивала сама, перебивая
// работу. Теперь четыре значка в ряд (будильник, важное, даты, письма) с числом, несколько оповещений — списком, хвосты
// лежат под будильником и сами не всплывают, у писем — последнее письмо и «Все письма» в «Историю».
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const inboxSrc = read("renderer/inbox.js"), tails = read("renderer/tails.js"), widget = widgetSrc(), css = read("renderer/style.css");

// Картинки разделов есть, старых (россыпь, «+N») нет.
for (const f of ["alarm", "warn", "date", "mail", "update"]) check(fs.existsSync(path.join(root, "assets", "inbox", `${f}.png`)), `нет значка ${f}.png`);
for (const f of ["many", "pill", "plan"]) check(!fs.existsSync(path.join(root, "assets", "inbox", `${f}.png`)), `остался старый значок ${f}.png`);
check(!/ibLayout|ibRand|IB_SHOWN/.test(inboxSrc), "в inbox.js осталась россыпь значков");
const inboxCss = css.match(/\.inbox \{([^}]*)\}/)?.[1] ?? "";
check(/display:\s*flex/.test(inboxCss) && !/height:/.test(inboxCss), "значки не в ряд (у .inbox нет flex или осталась высота прямоугольника)");
check(/openGroup\(ib\.dataset\.group\)/.test(widget), "щелчок по значку не открывает раздел");

// Хвосты сами не всплывают и не «сбегают».
check(!/setInterval|setTimeout/.test(tails), "хвосты всплывают сами");
check(!/dodged/.test(tails), "крестик у хвоста всё ещё закрывает задачу как брошенную");
check(/function askTail\(t\)/.test(tails), "askTail не принимает задачу из списка");

// Виды писем сервера — у каждого должен быть раздел.
const kinds = [...read("../server/src/notices.ts").match(/export const NOTICE_KINDS = \[([^\]]+)\]/)[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);

// --- поведение: inbox.js в песочнице ---
const said = [], opened = [], asked = [];
const store = {};
const el = () => ({ html: "", insertAdjacentHTML(_, h) { this.html = h; }, set innerHTML(v) { this.html = v; }, querySelectorAll: () => [] });
const bubble = { hidden: false, dataset: {}, classList: { contains: (name) => name === "hidden" && bubble.hidden } };
const nodes = { "#bubble": bubble, "#bubbleText": el(), "#bubbleCards": el() };
const ctx = vm.createContext({
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
  $: (s) => nodes[s] ?? null, // #inbox нет — drawInbox выходит сразу, рисование проверяется в браузере
  data: {
    day: "2026-11-17", habits: [],
    tasks: [{ id: 7, title: "Сдать отчёт", due_date: "2026-11-12" }, { id: 5, title: "Оплатить интернет", due_date: "2026-11-16" },
      { id: 9, title: "На потом", due_date: "2026-11-20" }, { id: 3, title: "Без срока", due_date: null }],
  },
  say(text, o) {
    said.push({ text, o });
    bubble.dataset.notice = String(bubble.pinned ?? o.notice ?? "");
  },
  startButtons: (x) => x.buttons ?? [], rinaMood: () => null,
  askTail: (t) => asked.push(t.id),
  maid: { openSection: (p) => opened.push(p), installUpdate: () => opened.push("install") },
  esc: (s) => String(s), humanDay: (d) => d, placeBubble() {}, fitBubble() {},
  Date, JSON, Math, Set, Number, String, console,
});
vm.runInContext(inboxSrc + "\n;globalThis.t = { noticeGroup, groupItems, inboxAdd, inboxRead, inboxUpdate, openGroup, openItem, tailsOf, IB_GROUPS, IB_KIND };", ctx);
const t = ctx.t;

check(kinds.every((k) => t.IB_KIND[k]), `вид письма без раздела: ${kinds.filter((k) => !t.IB_KIND[k])}`);
check(t.noticeGroup({ kind: "weather", text: "С обеда снег." }) === "mail", "непогода лежит в разделе писем");
check(t.IB_GROUPS.map((g) => g.id).join() === "alarm,warn,date,mail,update", "порядок значков не «будильник, важное, даты, письма, обновление»");
check(t.noticeGroup({ kind: "habit", text: "x" }) === "alarm" && t.noticeGroup({ kind: "game", text: "x" }) === "warn"
  && t.noticeGroup({ kind: "evening", text: "x" }) === "mail" && t.noticeGroup({ kind: "date", text: "x" }) === "date", "раздел по виду письма неверный");
// Письма без вида (лежат в ящике со старой версии программы).
check(t.noticeGroup({ text: "⏰ Пора: Созвон" }) === "alarm" && t.noticeGroup({ text: "🎂 Завтра день рождения" }) === "date"
  && t.noticeGroup({ text: "🎮 Уже 2 ч" }) === "warn" && t.noticeGroup({ text: "☀️ Доброе утро" }) === "mail", "старое письмо без вида попало не в свой раздел");

// Хвосты: только открытые задачи со сроком в прошлом, старый срок выше.
check(t.tailsOf().map((x) => x.id).join() === "7,5", `хвосты: ${t.tailsOf().map((x) => x.id)}`);

// Два хвоста под будильником — список.
t.openGroup("alarm");
check(/Сегодня <span>2/.test(nodes["#bubbleCards"].html) && /Сдать отчёт[^]*Оплатить интернет/.test(nodes["#bubbleCards"].html), "два хвоста не показаны списком под будильником");
// Строка списка с хвостом — вопрос именно об этой задаче.
t.openItem(t.groupItems("alarm")[1]);
check(asked.at(-1) === 5, "строка хвоста открыла вопрос не о своей задаче");

t.inboxAdd({ id: 1, text: "⏰ Через 1 ч: Врач", emotion: "neutral", buttons: [], kind: "plan" });
check(t.groupItems("alarm").map((x) => x.key).join() === "n1,t7,t5", "под будильником порядок не «письма, потом хвосты»");

// Игровое предупреждение прочитано, только если ручное открытие действительно показало его.
const saved = (id) => JSON.parse(store["maid.inbox"]).some((notice) => notice.id === id);
t.inboxAdd({ id: 2, text: "🎮 Уже 2 ч в играх", emotion: "angry", buttons: [], kind: "game" });
bubble.hidden = true;
t.openGroup("warn");
check(t.groupItems("warn").length === 1 && saved(2), "скрытое облачко погасило игровое предупреждение");
bubble.hidden = false;
bubble.pinned = 1;
t.openGroup("warn");
check(t.groupItems("warn").length === 1 && saved(2), "облачко с другим письмом погасило игровое предупреждение");
delete bubble.pinned;
t.openGroup("warn");
check(said.at(-1).text === "🎮 Уже 2 ч в играх" && said.at(-1).o.notice === 2, "единственное оповещение раздела не открылось сразу");
check(!t.groupItems("warn").length && !saved(2) && saved(1), "прочитанная игра осталась в ящике или погасила напоминание о плане");

// Список не гасит предупреждения. Открытие игры из списка оставляет соседнее наблюдение непрочитанным.
t.inboxAdd({ id: 6, text: "Наблюдение за неделю", kind: "note" });
t.inboxAdd({ id: 7, text: "🎮 Уже 3 ч в играх", kind: "game" });
t.openGroup("warn");
check(t.groupItems("warn").length === 2 && saved(7), "список важного сам прочитал игру");
t.openItem(t.groupItems("warn").find((it) => it.key === "n7"));
check(t.groupItems("warn").map((it) => it.key).join() === "n6" && !saved(7) && saved(6), "после открытия игры в списке остались неверные строки");

// Письма: от свежих к старым, затем переход в «Историю».
t.inboxAdd({ id: 3, text: "☀️ Доброе утро", emotion: "happy", buttons: [], kind: "morning" });
t.openGroup("mail");
check(said.at(-1).text === "☀️ Доброе утро" && said.at(-1).o.buttons.length === 0, "у единственного письма лишняя кнопка");
t.inboxAdd({ id: 4, text: "Итог дня", emotion: "proud", buttons: [{ text: "🙂", data: "rate:2026-11-17:7" }], kind: "evening" });
t.inboxAdd({ id: 5, text: "🌙 Завтра", emotion: "neutral", buttons: [], kind: "tomorrow" });
t.openGroup("mail");
const mail = said.at(-1);
check(mail.text === "🌙 Завтра" && mail.o.notice === 5, "письма открываются не с последнего");
const next = mail.o.buttons.find(b => b.mailNav === "next");
check(next?.text === "Следующее письмо →", "нет перехода к следующему письму");
t.inboxRead(5); // say снимает текущее письмо перед вызовом run
next?.run();
const second = said.at(-1);
check(second.o.notice === 4 && saved(3) && saved(4) && !saved(5), "переход пропустил письмо или погасил остальные");
check(second.o.buttons.some(b => b.data?.startsWith("rate:")), "нет кнопки оценки");
const all = second.o.buttons.find(b => b.mailNav === "all");
check(!!all, "нет кнопки «Все письма»");
all?.run();
check(opened.at(-1) === "/history/daily", "«Все письма» ведёт не в «Историю»");
check(t.groupItems("mail").length === 0 && t.groupItems("warn").length === 1 && t.groupItems("alarm").length === 3, "«Все письма» погасила не только письма");
// У других разделов такой кнопки нет.
t.openGroup("warn");
check(!said.at(-1).o.buttons.some(b => b.mailNav), "кнопка «Все письма» есть не только у писем");
check(saved(6), "открытие обычного наблюдения погасило его сразу");

// После закрытия соседней строки в списке осталась одна игра. Отмена «Прочитать все» возвращает её без открытия.
t.inboxAdd({ id: 8, text: "🎮 Уже 4 ч в играх", kind: "game" });
t.openGroup("warn");
t.inboxRead(6);
said.at(-1).o.buttons.find((b) => b.text === "Прочитать все")?.run();
check(!saved(8), "«Прочитать все» оставила игру в ящике");
said.at(-1).o.buttons.find((b) => b.text.includes("Вернуть"))?.run();
check(saved(8) && said.at(-1).text === "Важное" && nodes["#bubbleCards"].html.includes('data-key="n8"'), "«Вернуть» не восстановила список с одной игрой");

// Прочитанное письмо уходит из раздела, хвосты остаются.
t.inboxRead(1);
t.openGroup("alarm");
check(/Сегодня <span>2/.test(nodes["#bubbleCards"].html), "после прочтения письма под будильником остались не только хвосты");

// Оценка дня — ряд из десяти звёзд, а не кнопки с числами (17.11.2026: было четыре смайлика).
check(fs.existsSync(path.join(root, "assets", "star.png")), "нет картинки звезды");
check(/\/\^rate:\/\.test\(x\.data \?\? ""\)\) return `<button class="rate-star"/.test(widget), "кнопки оценки дня рисуются не звёздами");
check(/(\.bubble-actions|:is\(\.bubble-actions, \.mini-stars\)):has\(\.rate-star:hover\) \.rate-star img \{ filter: none; \}/.test(css) && /\.rate-star:hover ~ \.rate-star img/.test(css),
  "звёзды не зажигаются до той, на которую навели");
const server = read("../server/src/scheduler.ts");
check(/export const RATE_MAX = 10;/.test(server) && !/DAY_RATES/.test(server), "на сервере оценка дня не от 1 до 10");

// 18.11.2026: при наведении на строку списка внизу облачка появлялась полоса прокрутки и всё съезжало — строка сдвигалась
// вправо на 2 px и вылезала за область карточек, а та прокручивается. Строка не должна двигаться, а область — прокручиваться вбок.
const rowHover = css.match(/\.ib-list button:hover \{([^}]*)\}/)?.[1] ?? "";
check(rowHover && !/transform|translate/.test(rowHover), "строка списка оповещений сдвигается при наведении");
const cardsBox = css.split(/\r?\n/).find((line) => line.startsWith(".bubble-cards {")) ?? "";
check(/overflow-x:\s*hidden/.test(cardsBox), "область карточек облачка прокручивается вбок");

// Обновление программы (18.11.2026): вышла новая версия — значок-шестерёнка и облачко «Обновить».
const main = read("src/main.js"), preload = read("src/preload.js");
check(/widget\?\.webContents\.send\("update", s\)/.test(main) && /e\.sender\.send\("update", updates\.state\(\)\)/.test(main), "главный процесс не сообщает виджету об обновлении");
check(/ipcMain\.on\("update-install", \(e\) => \{ if \(widget && e\.sender === widget\.webContents\)/.test(main), "виджет не может запустить обновление (или может кто угодно)");
check(/installUpdate: \(\) => ipcRenderer\.send\("update-install"\)/.test(preload) && /"tour", "update"[,\]]/.test(preload), "в окне виджета нет installUpdate или события update");
check(/maid\.on\("update", inboxUpdate\)/.test(widget), "виджет не слушает событие update");
t.inboxUpdate({ status: "latest", version: "0.1.54" });
check(t.groupItems("update").length === 0, "значок обновления есть, хотя версия последняя");
t.inboxUpdate({ status: "available", version: "0.1.54", next: "0.1.55" });
check(t.groupItems("update").length === 1, "новая версия вышла, а значка обновления нет");
t.openGroup("update");
const upd = said.at(-1);
check(/0\.1\.55/.test(upd.text) && /0\.1\.54/.test(upd.text), "в облачке обновления нет номеров версий");
check(upd.o.buttons.map((b) => b.text).join("|") === "⚙ Обновить|Позже", `кнопки обновления: ${upd.o.buttons.map((b) => b.text)}`);
upd.o.buttons[1].run();
check(opened.at(-1) !== "install" && t.groupItems("update").length === 1, "«Позже» запустило обновление или убрало значок");
upd.o.buttons[0].run();
check(opened.at(-1) === "install", "«Обновить» не запускает обновление");
t.inboxUpdate({ status: "downloading", version: "0.1.54", next: "0.1.55", percent: 40 });
t.openGroup("update");
check(/Скачиваю версию 0\.1\.55 — 40 %/.test(said.at(-1).text) && !said.at(-1).o.buttons, "во время скачивания снова предлагает обновить");
t.inboxUpdate({ status: "error", version: "0.1.54", next: "0.1.55", error: "нет связи" });
check(t.groupItems("update").length === 1, "после ошибки пропала уже известная версия");
t.inboxUpdate({ status: "checking", next: "0.1.55" });
check(t.groupItems("update").length === 1, "при повторной проверке исчезло предложение");
for (const status of ["checking", "available", "downloading", "waiting", "ready"]) {
  t.inboxUpdate({ status, next: "0.1.55", silent: true });
  check(t.groupItems("update").length === 0, "фоновая установка показала значок: " + status);
}
t.inboxUpdate({ status: "error", error: "нет связи" });
check(!t.groupItems("update").length, "проверка без известной версии предложила обновиться");

console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
