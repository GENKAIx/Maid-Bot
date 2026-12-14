// Вид облачка (ревью облачков 30.11.2026): метка письма, вид «ошибка», облачко всегда белое, главная кнопка — акцентом.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");
const dir = path.join(__dirname, "..", "renderer");
const widget = widgetSrc().replace(/\r\n/g, "\n");
const css = fs.readFileSync(path.join(dir, "style.css"), "utf8").replace(/\r\n/g, "\n");
const html = fs.readFileSync(path.join(dir, "widget.html"), "utf8").replace(/\r\n/g, "\n");
let fails = 0, all = 0;
const check = (ok, msg) => { all++; if (!ok) { fails++; console.log("FAIL", msg); } };

const part = widget.match(/\/\/ --- вид облачка[^]*?\n(?=\/\/ Свёрнутая панель)/)?.[0];
check(Boolean(part), "в widget.js нет блока «вид облачка»");
const ctx = { data: { day: "2026-12-01" } };
vm.createContext(ctx);
vm.runInContext(`${fs.readFileSync(path.join(dir, "common.js"), "utf8").replace(/\r\n/g, "\n").match(/const MONTHS = [^\n]*\n/)[0]}
const WD = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
function humanDay(key) { const [y, m, d] = key.split("-").map(Number); return \`\${d} \${MONTHS[m - 1]}, \${WD[new Date(y, m - 1, d).getDay()]}\`; }
${fs.readFileSync(path.join(dir, "inbox.js"), "utf8").replace(/\r\n/g, "\n").match(/\nfunction ibDay\(n\) \{[^]*?\n\}/)?.[0] ?? ""}
${part ?? ""}; this.t = { bubbleKind, noticeLabel, BUBBLE_LABEL, ibDay };`, ctx);
const { bubbleKind, noticeLabel, BUBBLE_LABEL } = ctx.t;

// Письмо, открытое после полуночи (сегодня уже 1 декабря), подписано своим днём — 30 ноября; день письма с кнопками оценки — из кнопки.
const late = new Date(2026, 10, 30, 23, 30).getTime();
check(noticeLabel({ kind: "evening", text: "x", at: late }) === "Итог дня · пн, 30 ноября", `вчерашний итог — вчерашним днём: ${noticeLabel({ kind: "evening", text: "x", at: late })}`);
check(ctx.t.ibDay({ at: new Date(2026, 11, 1, 0, 5).getTime(), buttons: [{ data: "rate:2026-11-30:7" }] }) === "2026-11-30", "день итога — из кнопки оценки");

check(noticeLabel({ kind: "evening", text: "<b>Итог дня</b>" }) === "Итог дня · вт, 1 декабря", `метка итога: ${noticeLabel({ kind: "evening", text: "" })}`);
check(noticeLabel({ kind: "morning", text: "☀️ Доброе утро." }) === "Утро · вт, 1 декабря", "метка утра");
check(noticeLabel({ kind: "weather", text: "С обеда снег." }) === "Непогода", "отдельная метка письма о погоде");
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
check(!/Не вышло: \$\{(msg|String\(err)/.test(widget + fs.readFileSync(path.join(dir, "clock.js"), "utf8").replace(/\r\n/g, "\n")), "«Не вышло:» с сырым текстом ошибки");
check(/id="bubbleLabel"/.test(html), "в облачке нет места для метки");
// Облачко всегда белое: фона по эмоции нет; главная кнопка — из акцента; ошибка — красная полоска.
check(!/\.bubble\.angry \{ background/.test(css) && !/\.bubble\.happy, \.bubble\.proud \{ background/.test(css), "облачко ещё красится по эмоции");
check(/\.bubble-actions button\.main \{ background: color-mix\(in oklab, var\(--accent/.test(css), "главная кнопка не из акцента");
check(/\.bubble\[data-kind="error"\] \{ box-shadow: inset 3px 0 0 #e0566a/.test(css), "у ошибки нет красной полоски");

// «Пора» крупным временем, «Ок · +10 мин»; вопрос о привычке — серия квадратиками; после «Да» — полоса дня (решение владельца 44).
{
  const src = widget.match(/\n\/\*\* Письмо с сервера — облачком[^]*?\n(?=\/\/ Лента уведомлений)/)?.[0];
  check(Boolean(src), "в widget.js нет sayNotice / poraHero / habitAskBlock");
  const c = { data: { day: "2026-12-01", events: [{ time: "19:00", title: "Йога" }, { time: "21:00", title: "Позвонить маме" }],
    habits: [{ id: 1, title: "Пить воду", streak: 5, status: null }, { id: 2, title: "Зарядка", status: "done" }, { id: 3, title: "Чтение", status: null }] } };
  vm.createContext(c);
  // plural и durText — общие для всех окон, из common.js (ревью К-05).
  const words = fs.readFileSync(path.join(dir, "common.js"), "utf8").replace(/\r\n/g, "\n").match(/\n\/\/ --- числа словами[^]*?\n(?=\n)/)?.[0];
  check(Boolean(words), "в common.js нет блока «числа словами»");
  vm.runInContext(`const esc = (s) => String(s), tgHtml = (s) => s;
${words ?? ""}
${src ?? ""}; this.t = { poraHero, habitAskBlock, habitDayBlock, durText, PORA_SNOOZE_MIN, morningParse };`, c);
  const { poraHero, habitAskBlock, habitDayBlock, durText, PORA_SNOOZE_MIN, morningParse } = c.t;
  // Утро (макет 2): фраза со счётом, до трёх строк планов, задача и градусы пилюлями.
  const am = morningParse("☀️ Доброе утро.\n\n<b>2 декабря, ср</b>\nВ этот день в 1867 году…\n☁ +4°, облачно, к обеду дождь\n\n<b>Планы</b>\n• 10:00 — Созвон с Олей\n• 13:30–14:30 — Стоматолог\n• 19:00 — Йога\n• весь день — Дача\n\n<b>Задачи</b>\n• ❗ Оплатить интернет (сегодня)\n\n💭 Мысль");
  check(am && am.phrase === "Доброе утро! Сегодня 4 плана и 1 задача.", `утро, фраза: ${am?.phrase}`);
  check(am && (am.block.match(/class="b-plan"/g) ?? []).length === 3 && /<b>13:30<\/b><span>Стоматолог<\/span>/.test(am.block) && /ещё 1 — в «Планах дня»/.test(am.block), `утро, строки: ${am?.block}`);
  check(am && /<span class="b-pill">❗ Оплатить интернет<\/span>/.test(am.block) && /<span class="b-pill">☁ \+4°<\/span>/.test(am.block), `утро, пилюли: ${am?.block}`);
  check(morningParse("☀️ Доброе утро.\n\n<b>2 декабря</b>\n\nПланов на сегодня нет.\n\n💭 Мысль").phrase === "Доброе утро! Сегодня свободно.", "утро без планов");
  check(morningParse("Итог дня") === null, "не утро — как было");
  const h = poraHero({ text: "⏰ Пора: 19:00–20:00 — Йога" });
  check(h && h.time === "19:00" && h.title === "Йога" && h.sub === "1 ч · следующий план в 21:00", `«Пора»: ${JSON.stringify(h)}`);
  check(poraHero({ text: "⏰ Через 10 мин: 19:00 — Йога" }) === null && poraHero({ text: "Привет" }) === null, "не «Пора» — без крупного времени");
  check(durText(90) === "1 ч 30 мин" && durText(45) === "45 мин" && durText(60) === "1 ч" && durText(0) === "0 мин", "длительность словами (0 — «0 мин», как на сайте)");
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
  const notice = { text: "⏰ Пора: 20:00 — Позвонить маме" };
  const calls = [];
  const { startButtons } = vm.runInNewContext(fs.readFileSync(path.join(dir, "notices.js"), "utf8") + "\n({ startButtons })", {
    reactEv: (event) => calls.push(event), ackStarted: (text) => calls.push(text),
  });
  const buttons = startButtons(notice);
  check(buttons.map(b => b.text).join("|") === "Ок|+10 мин", "у «Пора» нужны «Ок» и «+10 мин»");
  buttons[0].run();
  check(calls.join("|") === "notice_ok|" + notice.text, "«Ок» подтверждает напоминание о начале плана");
  check(/run: \(\) => poraSnooze\(n\)/.test(widget), "«+10 мин» повторяет напоминание");
}

// Ошибка с повтором: «Повторить» — главной, «нет связи» — в очередь и повтор, когда pollNotices прошёл (решение владельца 44).
{
  // До конца failFlush (К-03: раздел теперь в failq.js, «Реже такое» и письма — в notices.js).
  const src = widget.match(/\n\/\/ --- ошибка с повтором[^]*?\nasync function failFlush\(\) \{\n[^]*?\n\}\n/)?.[0];
  check(Boolean(src), "в widget.js нет блока «ошибка с повтором»");
  const said = [];
  const bub = { classList: { contains: () => !c2.shown }, dataset: {} };
  const c2 = { shown: true, said, $: () => bub, hideBubble: () => { c2.shown = false; }, say: (t, o) => { said.push(t); c2.shown = true; } };
  vm.createContext(c2);
  vm.runInContext(`${src ?? ""}; this.t = { failOffline, failFlush, failRetryNow, get q() { return failQueue; }, set q(v) { failQueue = v; }, FAIL_LATER };`, c2);
  const t = c2.t;
  check(t.failOffline("Нет связи с сервером — не получилось.") && t.failOffline("Не вышло: Нет связи с сервером — …") && !t.failOffline("Сервер не ответил — не получилось."), "«нет связи» — в очередь, «не ответил» — нет (мог дойти)");
  (async () => {
    let runs = 0;
    const ok = async () => { runs++; };
    t.q = [ok, ok];
    bub.dataset.failq = "1";
    await t.failFlush();
    check(runs === 2 && t.q.length === 0 && said.at(-1) === "Связь вернулась — сделала ✓", `повтор после связи: ${runs}, ${said.at(-1)}`);
    c2.shown = true;
    await t.failRetryNow(async () => { runs++; });
    check(runs === 3 && said.at(-1) === "Готово ✓", "«Повторить» прошло молча — «Готово ✓»");
  })().catch((e) => check(false, String(e)));
  check(/if \(k === "error" && retry && !\/\^Сервер ещё не умеет\/\.test\(text\)\) \{[^]*?buttons = \[\{ text: "Повторить", run: \(\) => failRetryNow\(retry\) \}, \.\.\.buttons\];\n\s*ms = 0;/.test(widget), "say: у ошибки с повтором нет «Повторить» или она не висит");
  check(/failFlush\(\); \/\/ связь есть/.test(widget), "pollNotices не повторяет отложенное");
  const clock = fs.readFileSync(path.join(dir, "clock.js"), "utf8").replace(/\r\n/g, "\n");
  check((clock.match(/retry: \(\) => /g) ?? []).length === 8 && (widget.match(/retry: \(\) => /g) ?? []).length === 8, "повтор привязан не ко всем действиям");
}
// Новый уровень — облачко-праздник без наград, не чаще раза в 10 мин, вопрос не перебивает.
{
  const xp = fs.readFileSync(path.join(dir, "xp.js"), "utf8").replace(/\r\n/g, "\n");
  check(/xpLevelParty\(xpShown\?\.level\);/.test(xp) && /const XP_PARTY_GAP = 10 \* 60_000;/.test(xp), "уровень без облачка или чаще 10 мин");
  check(/say\(`Уровень \$\{level\}! Так держать\.`, \{ kind: "party", label: "Новый уровень"/.test(xp) && !/Открыта/.test(xp), "облачко уровня не по решению 44");
  check(/\.b-badge \{[^}]*animation: lvlBadge/.test(css) && /@keyframes lvlRays/.test(css), "у значка уровня нет выпрыгивания и лучей");
}

// «Пока вас не было» по видам (макет 8) и хвосты списком (макет 5).
{
  const rec = widget.match(/\n\/\*\* «Пока вас не было»: [^]*?\n\}\r?\n/)?.[0];
  const pora = widget.match(/\n\/\*\* «⏰ Пора: 19:00–20:00 — Йога» →[^]*?\n\}\r?\n/)?.[0];
  check(Boolean(rec && pora), "в widget.js нет napRecapView / poraHero");
  const c3 = { data: { day: "2026-12-01", events: [{ id: 41, time: "13:30", title: "Стоматолог" }] } };
  vm.createContext(c3);
  vm.runInContext(`const esc = (s) => String(s), tgHtml = (s) => s, ibShown = (n) => n.text, noticeLabel = (n) => (n.kind === "morning" ? "Утро · вт, 1 декабря" : "");
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);
const line = () => "С возвращением! Пока вас не было:", durText = () => "";
${pora ?? ""}${rec ?? ""}; this.f = napRecapView;`, c3);
  const r = c3.f([
    { id: 1, text: "⏰ Пора: 13:30 — Стоматолог" },
    { id: 2, kind: "habit", text: "🔁 Пить воду?", buttons: [{ data: "habit:1:2026-12-01:done" }] },
    { id: 3, kind: "habit", text: "🔁 Зарядка?", buttons: [{ data: "habit:2:2026-12-01:done" }] },
    { id: 4, kind: "morning", text: "☀️ Доброе утро." },
    { id: 5, text: "⏰ Через 1 ч: 19:00 — Йога" },
  ], 4 * 3600_000);
  check(r.phrase === "С возвращением! Пропущено одно напоминание." && r.label === "Пока вас не было · 4 ч", `пересказ: ${r.phrase} / ${r.label}`);
  const order = [...r.block.matchAll(/data-recap="(\d)">([^<]+)</g)].map((m) => m[2]);
  check(order.join("|") === "Перенести|Ответить|Открыть" && /<b>13:30<\/b> Стоматолог/.test(r.block) && /Привычки: 2 вопроса/.test(r.block) && /Письмо: Утро · вт, 1 декабря/.test(r.block), `строки пересказа: ${r.block}`);
  check(r.acts.length === 3 && !/Йога/.test(r.block) && !/ещё/.test(r.block), "напоминание «заранее» в пересказе или лишнее «ещё»");
  const r2 = c3.f([{ id: 4, kind: "morning", text: "☀️ Доброе утро." }], 30 * 60_000);
  check(r2.phrase === "С возвращением!" && r2.label === "Пока вас не было · 30 мин", `без «Пора»: ${r2.phrase} / ${r2.label}`);
  const tails = fs.readFileSync(path.join(dir, "tails.js"), "utf8").replace(/\r\n/g, "\n");
  check(/const TAIL_ROWS = 3;/.test(tails) && /data-choice="done"[^]*data-choice="move"[^]*data-choice="failed"/.test(tails) && /ещё \$\{n - TAIL_ROWS\} — в списке под ⏰/.test(tails), "хвосты не списком с ✓ 📅 ✕");
  check(/label: `Хвосты · \$\{n\}`/.test(tails) && !/Давай/.test(tails) && /moveAsk\(\{[^]*label: "Хвосты · перенос"[^]*back: list/.test(tails), "хвосты: метка, «вы», общий выбор дня и возврат к списку");
}

setTimeout(() => {
  console.log(fails ? `${fails} из ${all} не прошли` : `все ${all} проверок прошли`);
  process.exit(fails ? 1 : 0);
}, 50);
