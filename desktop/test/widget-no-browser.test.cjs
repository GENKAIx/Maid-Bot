// Из виджета — только в полную версию на ПК, не в браузер (widget.js, preload.js, main.js) — по тексту, без Electron.
// 18.11.2026: кнопки дней под ответом («📅 17 ноября») звали open-day — main.js открывал сайт в браузере Windows.
// Теперь день открывается в главном окне (openSection("/diary/<день>")), а open-day удалён целиком.
const fs = require("fs");
const path = require("path");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const read = (...p) => fs.readFileSync(path.join(__dirname, "..", ...p), "utf8").replace(/\r\n/g, "\n");
const widget = widgetSrc();
const preload = read("src", "preload.js");
const main = read("src", "main.js");

check(/el\.onclick = \(\) => maid\.openSection\(`\/diary\/\$\{d\}`\)/.test(widget), "кнопка дня под ответом не открывает день в полной версии (openSection)");
check(!/openDay/.test(widget) && !/openDay/.test(preload), "в виджете или preload остался openDay");
check(!/"open-day"/.test(main), "в main.js остался обработчик open-day (браузер)");
// openExternal — только для ссылок окна сайта (openOutside: siteWin и только http/https; ревью Б-03 — и «в новом окне», и переход
// в том же окне), не для виджета. Исключение (24.11.2026): счёт оплаты подписки (pay-open) — только https://t.me/… после isPayUrl,
// адрес окно не передаёт (проверка — widget-pay.test.cjs).
const ext = main.match(/openExternal/g) ?? [];
check(ext.length === 2 && /function openOutside\(wc, url\) \{\n\s+if \(!siteWin\(wc\) \|\| !guard\.outsideOk\(url\)\) return false;\n\s+shell\.openExternal\(url\)/.test(main)
  && /if \(!isPayUrl\(url\)\) return [^\n]+\n\s+lastPay = \{ url, at: Date\.now\(\) \};\n\s+await shell\.openExternal\(url\);/.test(main),
  `openExternal в main.js — только у окна сайта и у счёта оплаты: ${ext.length}`);
console.log(`${n - bad}/${n} проверок`);
if (bad) process.exit(1);
