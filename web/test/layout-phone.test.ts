import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { weekHint } from "../src/weekview";

// Вёрстка сайта по ревью (пачка 6, зона L): перенос длинного слова (Д-18), неделя «Планов» в равных колонках (Д-13),
// поля 16 px на телефоне (Д-23), зоны нажатия 44 px без увеличения значков (Д-22).

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const plans = readFileSync(new URL("../src/screens/WeekGrid.tsx", import.meta.url), "utf8");
/** Тело правила sel вне @media (первое, что начинается с начала строки). */
const rule = (sel: string) => { const m = ("\n" + css).split("\n" + sel + " {")[1]; return m ? m.slice(0, m.indexOf("}")) : ""; };
/** Все блоки @media (max-width: 760px) одним текстом. */
const phone = css.split("@media (max-width: 760px) {").slice(1).map((b) => b.slice(0, b.indexOf("\n}"))).join("\n");

test("Д-18: длинное слово в названии строки списка переносится, а не раздвигает экран", () => {
  assert.match(rule(".task-title, .list .grow"), /overflow-wrap: anywhere;/);
});

test("Д-13 и решение 76: неделя — шкала из семи равных колонок, длинное название — многоточие, целиком — в подписи", () => {
  // Колонки равные при любом тексте; на телефоне шкала не сжимается, а прокручивается вбок внутри своей карточки.
  assert.match(rule(".wg-head"), /grid-template-columns: 48px repeat\(7, minmax\(0, 1fr\)\);/);
  assert.match(rule(".wg-cols"), /grid-template-columns: repeat\(7, minmax\(0, 1fr\)\);/);
  assert.match(rule(".wg-grid"), /min-width: 620px;/);
  assert.match(rule(".wg-scroll"), /overflow: auto;/);
  const b = rule(".wg-b b");
  for (const d of ["overflow: hidden;", "text-overflow: ellipsis;", "white-space: nowrap;"]) assert.ok(b.includes(d), d);
  // Палец на блоке сначала прокручивает шкалу; блок берётся только после удержания (HOLD_MS, WeekGrid touchmove).
  assert.match(rule(".wg-b"), /touch-action: pan-x pan-y;/);
  assert.ok(/title=\{weekHint\(e\)\}/.test(plans), "подсказка плана — weekHint");
  assert.ok(/aria-label=\{blockLabel\(/.test(plans), "подпись блока для диктора — blockLabel");
  assert.equal(weekHint({ time: null, title: "Переоформитьстраховойполис", details: "" }), "Переоформитьстраховойполис");
  assert.equal(weekHint({ time: "10:00", end_time: "11:30", title: "Встреча", details: "в офисе" }), "10:00–11:30 Встреча\nв офисе");
  assert.equal(weekHint({ time: "09:00", end_time: null, title: "Зал", details: "" }), "09:00 Зал");
  // Телефон: стрелки, «Сегодня» и «+ План» — от 44 px; плашки срока и плана на весь день в шапке дня — тоже 44 px (решение 11).
  assert.ok(phone.includes(".wg-ib, .wg-today, .wg-plus { min-height: 44px; }"));
  assert.ok(phone.includes(".wg-due, .wg-allday { min-height: 44px; }"));
});

test("Д-23: поля на телефоне 16 px, поля входа — 16 px всегда", () => {
  assert.ok(phone.includes("input, textarea, select { font-size: 16px !important; }"), "поля, списки и строка ввода");
  assert.match(rule(".login-card input"), /font-size: 16px;/);
  // Подпись входа остаётся мелкой — поле от неё больше не наследует.
  assert.match(rule(".login-card label"), /font-size: 13px;/);
});

test("Д-22: зона нажатия 44 px на телефоне, сами значки прежние", () => {
  // Значки не выросли.
  assert.match(rule(".habit-list .dot"), /width: 18px; height: 18px;/);
  assert.match(rule(".check"), /width: 20px; height: 20px;/);
  assert.match(rule(".you-q > button"), /width: 20px; height: 20px;/);
  // Зона: значок + отступ псевдоэлемента с каждой стороны ≥ 44.
  const zones: [string, number, number][] = [
    [".habit-list .dot::after", 18, 13], [".check::after", 20, 12], [".you-q > button::after", 20, 12],
  ];
  for (const [sel, size, pad] of zones) {
    assert.ok(phone.includes(sel), sel);
    assert.ok(size + 2 * pad >= 44, `${sel}: ${size} + 2×${pad}`);
  }
  assert.ok(phone.includes(".habit-list .dot::after { content: \"\"; position: absolute; inset: -13px; }"));
  assert.ok(phone.includes("inset: -12px; }"));
  assert.ok(phone.includes(".habit-list .dot, .check, .you-q > button, .side-head .link, .segment button { position: relative; }"));
  assert.ok(phone.includes(".side-head .link::after { content: \"\"; position: absolute; inset: -12px -6px; }"), "«Все», «Месяц»: 20 + 24");
  assert.ok(phone.includes(".segment button::after { content: \"\"; position: absolute; inset: -8px 0; }"), "сегмент: 29 + 16");
  assert.ok(phone.includes(".task-more { min-height: 44px;"), "«и ещё N»");
  assert.ok(phone.includes(".day-nav .ghost { min-width: 44px; min-height: 44px; }"), "стрелки недели и месяца");
  assert.ok(phone.includes(".sleep-row.editable { min-height: 44px; }"), "строка сна");
  assert.ok(phone.includes(".top-find, .top-gear { display: grid; place-items: center; width: 44px; height: 44px;"), "лупа и шестерёнка");
  // «Планы → Задачи»: название — цель листа «Задача», на всю ширину и 44 px; квадрат — в своей колонке 44 px (не накрывается).
  assert.ok(phone.includes(".tk-name { display: flex; align-items: center; width: 100%; min-height: 44px; }"), "название задачи в таблице");
  assert.ok(phone.includes(".tk-t tr { display: grid; grid-template-columns: 44px minmax(0, 1fr);"), "колонка квадрата 44 px");
  assert.ok(phone.includes(".tk-psort { display: inline-flex;"), "порядок таблицы на телефоне — сегментом");
});

test("Д-22: столбик «Обзор → Компьютер» нажимается всей колонкой дня", () => {
  // Полоса без position — её ::after меряется колонкой (.pc-col relative) и не срезается overflow: hidden полосы.
  assert.match(rule(".pc-col"), /position: relative;/);
  assert.ok(!/position:/.test(rule(".pc-bar")), "у .pc-bar нет своего position");
  assert.match(rule("button.pc-bar::after"), /position: absolute; inset: 0 -1\.5px -22px;/);
  // Нажатие не делает полосу опорой (transform) — иначе ::after обрезается посреди нажатия и щелчок теряется.
  assert.match(rule("button.pc-bar:active"), /transform: none;/);
  // Подпись под столбиком не перехватывает нажатие.
  assert.match(rule(".pc-lbl"), /pointer-events: none;/);
});

test("Д-22: зоны 44 px соседних кружков привычек не накладываются — строка не ниже зоны", () => {
  // Кружок 18 px, зона 18 + 2×13 = 44: шаг строк должен быть не меньше, иначе низ кружка «Зарядка» отмечал следующую привычку
  // (замер в Electron при 375 px: строка 21,75 px + промежуток 7 — шаг 29). Так же строка заметки с «Готово» и строка задачи.
  assert.ok(phone.includes(".habit-list li, .notes-list li { min-height: 44px; }"), "строка привычки и заметки");
  assert.ok(phone.includes(".list li.task { min-height: 44px; }"), "строка задачи");
  const zone = 18 + 2 * 13;
  assert.ok(44 >= zone, "строка не ниже зоны кружка");
});
