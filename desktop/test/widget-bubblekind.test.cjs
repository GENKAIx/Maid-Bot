// Вид облачка (ревью облачков 30.11.2026): метка письма, вид «ошибка», облачко всегда белое, главная кнопка — акцентом.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const dir = path.join(__dirname, "..", "renderer");
const widget = fs.readFileSync(path.join(dir, "widget.js"), "utf8");
const css = fs.readFileSync(path.join(dir, "style.css"), "utf8");
const html = fs.readFileSync(path.join(dir, "widget.html"), "utf8");
let fails = 0, all = 0;
const check = (ok, msg) => { all++; if (!ok) { fails++; console.log("FAIL", msg); } };

const part = widget.match(/\/\/ --- вид облачка[^]*?\n(?=\/\/ Свёрнутая панель)/)?.[0];
check(Boolean(part), "в widget.js нет блока «вид облачка»");
const ctx = { data: { day: "2026-12-01" } };
vm.createContext(ctx);
vm.runInContext(`${fs.readFileSync(path.join(dir, "common.js"), "utf8").match(/const MONTHS = [^\n]*\n/)[0]}
const WD = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
function humanDay(key) { const [y, m, d] = key.split("-").map(Number); return \`\${d} \${MONTHS[m - 1]}, \${WD[new Date(y, m - 1, d).getDay()]}\`; }
${part ?? ""}; this.t = { bubbleKind, noticeLabel, BUBBLE_LABEL };`, ctx);
const { bubbleKind, noticeLabel, BUBBLE_LABEL } = ctx.t;

check(noticeLabel({ kind: "evening", text: "<b>Итог дня</b>" }) === "Итог дня · вт, 1 декабря", `метка итога: ${noticeLabel({ kind: "evening", text: "" })}`);
check(noticeLabel({ kind: "morning", text: "☀️ Доброе утро." }) === "Утро · вт, 1 декабря", "метка утра");
check(noticeLabel({ kind: "", text: "⏰ Пора: 19:00 — Йога" }) === "Пора", "метка «Пора»");
check(noticeLabel({ kind: "habit", text: "🔁 Пить воду — сегодня сделали?", buttons: [{ data: "habit:3:2026-12-01:done" }] }) === "Привычка", "метка привычки");
check(noticeLabel({ kind: "", text: "Просто письмо" }) === "", "у прочего письма метки нет");
check(bubbleKind("", [], "Не вышло: нет связи") === "error" && bubbleKind("", [], "Нет связи с сервером — не получилось.") === "error", "ошибка по тексту");
check(bubbleKind("", [], "Записала!") === "" && bubbleKind("party", [], "x") === "party", "реплика без вида, вид из вызова");
check(BUBBLE_LABEL.error === "Не получилось", "метка ошибки");

// say: вид и метка ставятся до печати; вечерний итог — не «злое» облачко из‑за 🎮.
check(/function say\(text, \{ kind = "", label = "",/.test(widget), "say принимает kind и label");
check(/n\.kind !== "evening" && \/🎮\/\.test\(n\.text\) \? "angry"/.test(widget), "итог дня с 🎮 красится как злой");
check(/label: noticeLabel\(n\)/.test(widget), "письмо с сервера без метки");
check(!/Не вышло: \$\{(msg|String\(err)/.test(widget + fs.readFileSync(path.join(dir, "clock.js"), "utf8")), "«Не вышло:» с сырым текстом ошибки");
check(/id="bubbleLabel"/.test(html), "в облачке нет места для метки");
// Облачко всегда белое: фона по эмоции нет; главная кнопка — из акцента; ошибка — красная полоска.
check(!/\.bubble\.angry \{ background/.test(css) && !/\.bubble\.happy, \.bubble\.proud \{ background/.test(css), "облачко ещё красится по эмоции");
check(/\.bubble-actions button\.main \{ background: color-mix\(in oklab, var\(--accent/.test(css), "главная кнопка не из акцента");
check(/\.bubble\[data-kind="error"\] \{ box-shadow: inset 3px 0 0 #e0566a/.test(css), "у ошибки нет красной полоски");

console.log(fails ? `${fails} из ${all} не прошли` : `все ${all} проверок прошли`);
process.exit(fails ? 1 : 0);
