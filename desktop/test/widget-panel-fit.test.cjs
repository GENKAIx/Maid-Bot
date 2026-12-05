// Раскладка панели виджета (ревью 03.12.2026, Д-01 и Д-02) без Electron и браузера: style.css, widget.html, widget.js.
// Д-01: лента планов без предела выталкивала привычки, задачи и строку ввода (окно 620×760: 2 плана и 10 дел — строки ввода нет).
// Теперь у ленты предел (половина панели) и своя прокрутка, список под ней не сжимается в ноль, строка ввода не сжимается.
// Решение 57 «лимита строк нет» — строки прокручиваются, а не прячутся. Д-02: ручка внизу по центру с зоной 24 px,
// «ещё 3 задачи ↓» у края, высота панели по содержимому (fitPanel → main.js fitWidget, проверка — test/stress/fit.test.cjs).
// Живая проверка — стенд виджета (test/stress/serve.cjs), наборы «busy» и «crowded» (fake-server.cjs).
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const dir = path.join(__dirname, "..", "renderer");
const css = fs.readFileSync(path.join(dir, "style.css"), "utf8");
const html = fs.readFileSync(path.join(dir, "widget.html"), "utf8");
const widget = widgetSrc();
/** Объявления правила с этим селектором (первое совпадение целиком). */
const rule = (sel) => {
  const i = css.search(new RegExp(`(^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{`));
  return i < 0 ? "" : css.slice(i, css.indexOf("}", i));
};

// Д-01: лента — предел и своя прокрутка, может сжиматься.
const next = rule(".w .next");
check(/max-height: 50%/.test(next), `у ленты нет предела: ${next}`);
check(/overflow-y: auto/.test(next), "у ленты нет своей прокрутки");
check(/min-height: 0/.test(next) && /flex: 0 1 auto/.test(next), "лента не сжимается во flex-колонке панели");
// Поля под свечение точки ближайшего: отступ внутрь и наружу одинаковый — строки стоят там же.
const pad = next.match(/padding: (\d+)px 0 (\d+)px (\d+)px/), mar = next.match(/margin: -(\d+)px 0 -(\d+)px -(\d+)px/);
check(pad && mar && pad.slice(1).join() === mar.slice(1).join(), `поля ленты не уравновешены: ${next}`);
// Список под лентой не сжимается в ноль: заголовок «Привычки» и строка видны всегда.
const scroll = rule(".w .scroll");
check(/min-height: (\d+)px/.test(scroll) && Number(scroll.match(/min-height: (\d+)px/)[1]) >= 56, `у списка нет нижнего предела: ${scroll}`);
check(/\.w\.bare \.scroll \{[^}]*min-height: 0/.test(css), "пустая панель (.bare) — без пустого места под список");
// Строка ввода не сжимается и стоит последней в панели.
check(/\.chat \{[^}]*flex: none/.test(css), "строка ввода сжимается");
check(html.indexOf('id="chat"') > html.indexOf('id="body"') && html.indexOf('id="body"') > html.indexOf('id="next"'), "порядок: лента, список, строка ввода");
// Лимит строк в ленте не вернулся (решение 57).
check(/const shown = \[\.\.\.today, \.\.\.nextDays\];/.test(widget), "в ленте снова лимит строк (решение 57)");
// Край ленты тает, как у списка.
check(/\.w :is\(\.scroll, \.next\)\.more-below/.test(css), "у ленты нет растворения края");

// Д-02: ручка — внизу по центру, зона захвата не меньше 24 px.
const grip = rule(".w .grip");
const gw = Number(grip.match(/width: (\d+)px/)?.[1]), gh = Number(grip.match(/height: (\d+)px/)?.[1]);
check(gw >= 24 && gh >= 24, `зона ручки ${gw}×${gh}`);
check(/left: 50%/.test(grip) && /bottom: 0/.test(grip), `ручка не внизу по центру: ${grip}`);
check(/\.w \.grip::before \{[^}]*width: 36px/.test(css), "нет видимой полоски ручки");
// Под строкой ввода место для ручки: зона перекрывает поле не больше чем на 6 px (низ панели 12 + 6).
const below = 12 + Number(css.match(/\.w > \.chat \{ margin-bottom: (\d+)px/)?.[1] ?? 0);
check(gh - below <= 6, `ручка закрывает ${gh - below} px поля ввода`);
check(/двойной щелчок — высота по содержимому/.test(html), "подсказка ручки не говорит про двойной щелчок");
// Подсказки «ещё N ↓».
check(/id="nextMore"/.test(html) && /id="bodyMore"/.test(html), "нет подсказок «ещё N ↓» в разметке");
check(/\.w \.more-hint\.hidden/.test(css), "подсказка не прячется");

const fn = (name) => widget.match(new RegExp(`\\nfunction ${name}\\([^]*?\\n\\}\\r?\\n`))?.[0] ?? "";
const plural = fs.readFileSync(path.join(dir, "common.js"), "utf8").match(/\nconst plural = [^\n]*/)?.[0] ?? ""; // общий для всех окон, из common.js
check(fn("moreHintText") && plural, "нет moreHintText или plural");
const ctx = {};
vm.createContext(ctx);
try {
  vm.runInContext(`${plural}\n${fn("moreHintText")}\nthis.t = moreHintText;`, ctx);
  const t = ctx.t;
  check(t("#body", 0, 3) === "ещё 3 задачи ↓", t("#body", 0, 3));
  check(t("#body", 1, 0) === "ещё 1 привычка ↓", t("#body", 1, 0));
  check(t("#body", 2, 5) === "ещё 2 привычки и 5 задач ↓", t("#body", 2, 5));
  check(t("#body", 0, 0) === "", "нечего показывать — пусто");
  check(t("#next", 0, 4) === "ещё 4 дела ↓", t("#next", 0, 4));
  check(t("#next", 0, 1) === "ещё 1 дело ↓", t("#next", 1, 1));
  check(t("#next", 0, 11) === "ещё 11 дел ↓", t("#next", 0, 11));
} catch (e) {
  n++; bad++;
  console.log("FAIL", e.message);
}
// Высота по содержимому: после отрисовки — fitPanel, первый раз в обе стороны, дальше только вверх; ручку отпустили — сначала.
check(/requestAnimationFrame\(fitPanel\)/.test(widget), "render не зовёт fitPanel");
check(/maid\.resizeWidget\("fit", want\)/.test(widget), "fitPanel не просит высоту у main.js");
check(/fitSent = 0; maid\.resizeWidget\("reset"\)/.test(widget), "двойной щелчок по ручке не возвращает высоту по содержимому");
const pre = fs.readFileSync(path.join(__dirname, "..", "src", "preload.js"), "utf8");
check(/resizeWidget: \(phase, want\) => ipcRenderer\.send\("widget-resize", phase, want\)/.test(pre), "preload не передаёт высоту");
console.log(`${n - bad}/${n} проверок`);
if (bad) process.exit(1);
