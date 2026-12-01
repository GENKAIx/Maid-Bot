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

// «Пора» крупным временем, «Иду · +10 мин»; вопрос о привычке — серия квадратиками; после «Да» — полоса дня (решение владельца 44).
{
  const src = widget.match(/\n\/\*\* Письмо с сервера — облачком[^]*?\n(?=\/\/ Лента уведомлений)/)?.[0];
  check(Boolean(src), "в widget.js нет sayNotice / poraHero / habitAskBlock");
  const c = { data: { day: "2026-12-01", events: [{ time: "19:00", title: "Йога" }, { time: "21:00", title: "Позвонить маме" }],
    habits: [{ id: 1, title: "Пить воду", streak: 5, status: null }, { id: 2, title: "Зарядка", status: "done" }, { id: 3, title: "Чтение", status: null }] } };
  vm.createContext(c);
  vm.runInContext(`const esc = (s) => String(s), tgHtml = (s) => s;
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);
${src ?? ""}; this.t = { poraHero, habitAskBlock, habitDayBlock, durText, PORA_SNOOZE_MIN };`, c);
  const { poraHero, habitAskBlock, habitDayBlock, durText, PORA_SNOOZE_MIN } = c.t;
  const h = poraHero({ text: "⏰ Пора: 19:00–20:00 — Йога" });
  check(h && h.time === "19:00" && h.title === "Йога" && h.sub === "1 ч · следующий план в 21:00", `«Пора»: ${JSON.stringify(h)}`);
  check(poraHero({ text: "⏰ Через 10 мин: 19:00 — Йога" }) === null && poraHero({ text: "Привет" }) === null, "не «Пора» — без крупного времени");
  check(durText(90) === "1 ч 30 мин" && durText(45) === "45 мин", "длительность словами");
  check(PORA_SNOOZE_MIN === 10, "«+10 мин» — 10 минут");
  const ask = { text: "🔁 Пить воду — сегодня сделали? (серия 5 🔥)", buttons: [{ data: "habit:1:2026-12-01:done" }] };
  const blk = habitAskBlock(ask);
  check((blk.match(/<i class="on">/g) ?? []).length === 5 && /<i class="now">/.test(blk) && /5 дней подряд · ещё 2 — и неделя/.test(blk) && !/style=/.test(blk), `серия: ${blk}`);
  c.data.habits[0].streak = 12;
  check(/b-bar/.test(habitAskBlock(ask)) && /12 дней подряд · ещё 18 — и 30 дней/.test(habitAskBlock(ask)), "серия больше недели — полосой до 30");
  c.data.habits[0].streak = 0;
  check(habitAskBlock(ask) === "", "без серии — без блока");
  const day = habitDayBlock(1, "2026-12-01");
  check(/data-from="33%" data-w="67%"/.test(day) && /Сегодня уже 2 из 3 · осталась одна: Чтение/.test(day), `после «Да»: ${day}`);
  check(habitDayBlock(1, "2026-11-30") === "", "вопрос за вчера — без полосы дня");
  check(/\{ text: "Иду", run: [^]*?\{ text: "\+10 мин", run: \(\) => poraSnooze\(n\) \}/.test(widget), "у «Пора» нет «Иду» и «+10 мин»");
}

console.log(fails ? `${fails} из ${all} не прошли` : `все ${all} проверок прошли`);
process.exit(fails ? 1 : 0);
