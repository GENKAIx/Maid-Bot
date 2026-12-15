// Подъём и отбой виджета — с сервера (20.11.2026; widget.js: daySleepSync, sleepMove, bedtime, afterBedtime). Раньше это были
// «Утро» и «Отбой» в настройках виджета на каждом ПК; теперь — «Персонализация → О вас», /api/today отдаёт wake и bed.
// Прежний свой выбор этого ПК переезжает на сервер один раз, если там ещё по умолчанию; в настройках виджета этих строк нет.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const root = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const widget = widgetSrc(), main = read("desktop/src/main.js"), site = read("web/src/screens/Widget.tsx");
const nap = read("desktop/renderer/nap.js");
const store = {};
const posted = [];
const at = (h, m = 0) => new Date(2026, 10, 20, h, m);
let now = +at(10);
let roll = 1;
const timers = new Map(), poses = [], jokes = [];
const bubble = { hidden: true, classList: { contains: () => bubble.hidden }, dataset: {} };
const ctx = {
  widgetPranks: { active: false },
  Date: class extends Date {
    constructor(...args) { args.length ? super(...args) : super(now); }
    static now() { return now; }
  },
  Math: { random: () => roll },
  setInterval: (f, ms) => timers.set(ms, f),
  document: { activeElement: null },
  data: {}, cfg: { napDay: true, side: "right" }, state: "idle", online: true, moodUntil: 0, sulkUntil: 0,
  dayMood: "ok", touring: false, rinaHush: false, lp: null, grabbed: false,
  $: (q) => q === "#bubble" ? bubble : { value: "" },
  rinaRoll: () => false,
  setState: (v) => { ctx.state = v; poses.push(v); },
  lineItem: (key) => ({ t: key, m: "shy" }),
  say: (text, opt) => jokes.push({ text, ...opt }),
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
  maid: { api: async (m, p, b) => { posted.push([m, p, b]); return {}; } },
};
vm.createContext(ctx);
vm.runInContext(nap + `
  this.sync = daySleepSync; this.after = afterBedtime; this.get = () => daySleep; this.old = (x) => { oldSleep = x; };
  this.awakeAt = () => napWokeAt; this.rest = restState;
`, ctx);
const tick = timers.get(5000), ambient = timers.get(30_000);

(async () => {
  roll = 0;
  ambient();
  check(ctx.state === "idle" && poses.length === 0, "не задремала при запуске");
  roll = 1;
  // Сервер без подъёма и отбоя (старый) — 7:00 и «сама», ничего не шлём.
  ctx.old({ bed: "23:00", wake: 8 });
  ctx.sync({});
  check(ctx.get().wakeMin === 420 && ctx.get().bed === "auto", "старый сервер — 7:00 и «сама»");
  check(!posted.length && !store["maid.sleepMoved"], "старому серверу перенос не шлём");

  // Новый сервер с умолчаниями, на ПК было своё — один раз уходит на сервер.
  ctx.sync({ wake: 7, bed: "auto" });
  await new Promise((r) => setTimeout(r, 0));
  check(JSON.stringify(posted[0]) === JSON.stringify(["POST", "/api/you", { bed: "23:00", wake: 8 }]), `перенос: ${JSON.stringify(posted[0])}`);
  check(store["maid.sleepMoved"] === "1", "перенос отмечен");
  ctx.old({ bed: "22:00", wake: 6 });
  ctx.sync({ wake: 7, bed: "auto" });
  check(posted.length === 1, "второй раз не переносим");

  // Подъём выбран на сайте самим (you_set) и случайно равен 7:00 — прежний выбор ПК его не перебивает.
  delete store["maid.sleepMoved"];
  ctx.old({ bed: "23:00", wake: 9 });
  ctx.sync({ wake: 7, bed: "auto", you_set: ["wake"] });
  await new Promise((r) => setTimeout(r, 0));
  check(JSON.stringify(posted[1]) === JSON.stringify(["POST", "/api/you", { bed: "23:00" }]), `выбранный самим подъём не переносим: ${JSON.stringify(posted[1])}`);

  // На сервере уже своё — его и берём; ночь считается по нему.
  ctx.sync({ wake: 9, bed: "00:30" });
  check(ctx.get().wakeMin === 540 && ctx.get().bed === "00:30", "подъём и отбой с сервера");
  check(!ctx.after(at(23, 59)) && ctx.after(at(0, 40)) && ctx.after(at(8, 59)) && !ctx.after(at(9, 0)), "ночь — от отбоя 00:30 до подъёма 9:00");
  ctx.sync({ wake: 7, bed: "лишнее" });
  check(ctx.get().bed === "auto", "странный отбой — «сама»");

  // Своё время с минутами (20.11.2026): wake_at «06:30» главнее часа wake; ночь кончается в 6:30, а не в 6:00 или 7:00.
  ctx.sync({ wake: 6, wake_at: "06:30", bed: "23:45" });
  check(ctx.get().wakeMin === 390, `подъём 06:30 → ${ctx.get().wakeMin} мин`);
  check(!ctx.after(at(23, 40)) && ctx.after(at(23, 45)) && ctx.after(at(6, 29)) && !ctx.after(at(6, 30)), "ночь — от отбоя 23:45 до подъёма 6:30");
  ctx.sync({ wake: 7, wake_at: "13:00" });
  check(ctx.get().wakeMin === 420, "подъём после полудня не бывает — 7:00");

  // В старой версии «Сама» училась по уходам от ПК. Даже при старой истории отбой теперь в 23:00.
  store["maid.bedtimes"] = "[1260,1260,1260]";
  ctx.sync({ bed: "auto" });
  check(!ctx.after(at(22, 59)) && ctx.after(at(23)), "не учимся по простою за ПК");
  check(!/maid\.idle|watchAway|pointermove|keydown|napRecap|foldAnimated/.test(nap), "нет привязки к вводу, пересказу или сворачиванию");
  now = +at(23);
  tick(); tick(); ambient();
  check(poses.join() === "sleep" && !ctx.wakeDayNap(true) && !jokes.length, "ночью спит непрерывно, щелчок не начинает день");
  ctx.sync({ bed: "00:30", wake_at: "06:10" });
  check(ctx.state === "idle", "отбой изменён на сайте — поза обновилась сразу");
  now = +at(24, 30);
  ctx.state = "think";
  tick();
  check(ctx.state === "think" && ctx.rest() === "sleep", "отбой не прерывает ответ");
  ctx.state = ctx.rest();
  now = +at(30, 10);
  tick();
  check(ctx.state === "idle" && ctx.awakeAt() === now && !jokes.length, "встала по минутам без приветствия");

  // «Выигравший» бросок только в спокойную минуту, а не при чтении сообщения или работе с панелью.
  roll = 0;
  ambient();
  check(ctx.state === "idle", "в 06:10 дневной дремоты нет");
  now = +at(35);
  ctx.widgetPranks.active = true;
  ambient();
  check(ctx.state === "idle", "дневная дремота не прерывает проделку");
  ctx.widgetPranks.active = false;
  for (const [k, busy] of Object.entries({ touring: true, rinaHush: true, grabbed: true, state: "think", online: false, lp: {}, moodUntil: now + 5000 })) {
    const prev = ctx[k];
    ctx[k] = busy; ambient();
    check(ctx.rest() === "idle", "дремоте мешает " + k);
    ctx[k] = prev;
  }
  ctx.cfg.napDay = false;
  ambient();
  check(ctx.state === "idle", "дремота отключается");
  ctx.cfg.napDay = true;
  bubble.hidden = false;
  ambient();
  check(ctx.state === "idle", "есть сообщение — не засыпает");
  bubble.hidden = true;
  roll = 0.1;
  ambient();
  check(ctx.state === "idle", "случайная дремота выпадает редко");
  roll = 0;
  ambient();
  check(ctx.state === "sleep" && ctx.wakeDayNap(true) && ctx.rest() === "idle", "тычок прервал дневную дремоту");
  check(jokes.length === 1 && jokes[0].text === "napJoke" && jokes[0].mood === "shy" && jokes[0].stay && bubble.dataset.quip === "1", "шутка с позой не раскрывает панель");
  check(!ctx.wakeDayNap(true) && jokes.length === 1, "не шутит дважды");
  now += 119 * 60_000;
  ambient();
  check(ctx.state === "idle", "после тычка выдерживает перерыв");
  now += 60_000;
  ambient();
  now += 119_000;
  tick();
  check(ctx.state === "sleep", "две минуты ещё не истекли");
  now += 1000;
  tick();
  check(ctx.state === "idle" && ctx.awakeAt() === now && jokes.length === 1, "через две минуты проснулась молча");
  now = +at(40);
  ambient();
  check(ctx.state === "sleep", "после перерыва снова может задремать");
  ctx.wakeDayNap();
  check(ctx.state === "idle" && jokes.length === 1, "уведомление прерывает дремоту без шутки");
  now = +at(43);
  ambient();
  check(ctx.state === "idle", "в 19 часов уже не дремлет");
  ctx.__preview = {};
  now = +at(49);
  tick();
  check(ctx.state === "idle", "в админке ночь не прерывает предпросмотр");

  // Настроек «Утро» и «Отбой» у виджета больше нет: ни в main.js, ни на сайте. Строка-указатель «Подъём и отбой: теперь
  // в Персонализации» тоже убрана (ревью И-05, 04.12.2026): подъём и отбой — в «Рина → Персонализация».
  check(!/\bbedtime: oneOf|\bmorning: oneOf/.test(main), "main.js ещё принимает bedtime/morning");
  check(!/title="Утро"|title="Отбой"|title="Подъём и отбой"/.test(site), "в настройках виджета на сайте остались «Утро»/«Отбой» или строка-указатель");
  check(/daySleepSync\(data\)/.test(widget) && !/cfg\.(morning|bedtime)/.test(widget), "widget.js не берёт подъём и отбой из данных дня");

  console.log(bad ? `${bad} из ${n} проверок не прошли` : `OK: ${n} проверок подъёма и отбоя`);
  process.exit(bad ? 1 : 0);
})();
