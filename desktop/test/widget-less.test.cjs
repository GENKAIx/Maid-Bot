// «Реже такое» под письмом Рины в облачке виджета (widget.js: lessKind, lessButton, lessRun; ревью И-01, решение 64) без Electron.
// Вид письма — как на сервере (letters.ts letterOf): утро, «завтра», итог, даты, игры, наблюдения и дождь (☂ у «other»);
// у «Пора», вопроса о привычке и прочего кнопки нет. Нажали — сервер (POST /api/letters/less) отвечает выбором, к нему «Не надо»;
// выбор — итог и «↩ Отменить» (тот же путь). Кнопка серая и вопросом письмо не делает.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const widget = widgetSrc().replace(/\r\n/g, "\n");
const css = fs.readFileSync(path.join(__dirname, "..", "renderer", "style.css"), "utf8");
const fn = (name) => widget.match(new RegExp(`\\n(?:async )?function ${name}\\([^]*?\\n\\}\\n`))?.[0] ?? (check(false, `в widget.js нет ${name}`), "");
const kinds = widget.match(/\nconst LESS_KINDS = [^\n]*\n/)?.[0] ?? (check(false, "нет LESS_KINDS"), "");
const said = [], calls = [];
let changed = 0;
const replies = {
  "less:evening": { text: "Итог дня: как реже?", buttons: [{ text: "🔕 Не присылать", data: "less:evening:off" }] },
  "less:evening:off": { text: "Хорошо. Итог дня больше не присылаю.", buttons: [{ text: "↩ Отменить", data: "less:evening:u:on:off" }], changed: true },
  "less:evening:u:on:off": { text: "Вернула как было.", changed: true },
};
const ctx = {
  say: (text, o = {}) => said.push({ text, ...o }),
  errText: (e) => String(e.message),
  maid: { api: async (m, p, b) => { calls.push([m, p, b]); return replies[b.data]; }, changed: () => changed++ },
};
vm.createContext(ctx);
vm.runInContext(`${kinds}${fn("lessKind")}${fn("lessButton")}${fn("lessRun")}\nthis.f = { lessKind, lessButton, lessRun };`, ctx);
const { lessKind, lessButton } = ctx.f;
const tick = () => new Promise((r) => setImmediate(r));

(async () => {
  check(lessKind({ kind: "morning", text: "☀️" }) === "morning", "утро");
  check(lessKind({ kind: "other", text: "☂ Через час дождь" }) === "rain", "дождь — other с ☂");
  check(lessKind({ kind: "weather", text: "С обеда снег." }) === "rain", "письмо о непогоде использует прежний ключ настройки");
  check(lessKind({ kind: "plan", text: "⏰ Пора: Врач" }) === "", "«Пора» — без кнопки");
  check(lessKind({ kind: "habit", text: "🔁 Зарядка — сегодня сделали?" }) === "", "вопрос о привычке — без кнопки");
  check(lessKind({ kind: "other", text: "Пароль изменён" }) === "", "прочее — без кнопки");
  check(lessKind({ kind: "note", text: "Записать в профиль: город Пермь?", buttons: [{ text: "✅ Да", data: "you:offer:y1" }] }) === "",
    "«Записать в профиль?» (you:) — без кнопки: списком не выключается");
  check(lessKind({ kind: "note", text: "Заметила закономерность", buttons: [{ text: "✅", data: "trait:3:yes" }] }) === "note", "закономерность — с кнопкой");
  check(lessButton({ kind: "plan", text: "⏰" }) === null, "нет вида — нет кнопки");
  const b = lessButton({ kind: "evening", text: "Итог дня" });
  check(b && b.text === "Реже такое" && b.less === true, "кнопка «Реже такое», помечена less");

  await b.run();
  check(JSON.stringify(calls.at(-1)) === JSON.stringify(["POST", "/api/letters/less", { data: "less:evening" }]), "первый шаг — сервер");
  let last = said.at(-1);
  check(last.buttons.map((x) => x.text).join("|") === "🔕 Не присылать|Не надо" && last.ms === 0, "выбор и «Не надо», облачко ждёт");
  check(changed === 0, "первый шаг ничего не меняет");
  await last.buttons[0].run();
  last = said.at(-1);
  check(/больше не присылаю/.test(last.text) && last.buttons.map((x) => x.text).join("|") === "↩ Отменить" && last.ms === 8000, "итог и «Отменить», 8 с");
  check(changed === 1, "поменяли — виджет перечитает");
  await last.buttons[0].run();
  await tick();
  check(JSON.stringify(calls.at(-1)?.[2]) === JSON.stringify({ data: "less:evening:u:on:off" }), "«Отменить» — тот же путь, с тем, что было и стало");

  // Вид облачка: «Реже такое» серая (ghost less), письмо с ней — не вопрос (choices по кнопкам без less).
  check(/x\.less \? ' class="ghost less"' : ""/.test(widget), "кнопка — ghost less");
  check(/const asks = buttons\.filter\(\(x\) => !x\.less\);\n\s*b\.dataset\.choices = asks\.length/.test(widget), "вопросом не считается");
  check(/ms: buttons\.length \? 0 : 20000/.test(widget) && /mood: noticeMood\(n, buttons\)/.test(widget), "время и поза облачка — по своим кнопкам письма, без less");
  check(/\.bubble-actions button\.ghost\.less \{/.test(css), "стиль кнопки");
  console.log(bad ? `${bad} из ${n} не прошли` : `OK: ${n} проверок «Реже такое» в виджете`);
  process.exit(bad ? 1 : 0);
})();
