import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Двухколоночные экраны (29.11.2026, решение владельца): «Дневник → Дни» (календарь и день), «Рина → Профиль» (карточка с
// дебафами и бафами справа), «Настройки → Виджет» (справа «Так это выглядит») складываются в одну колонку только с 900 px
// ширины окна, а не с 1100: окно программы по умолчанию 1280 px, и при 1060 день уезжал под календарь. Календарь ужимается
// до 360 px (клетки и наклейки — по его ширине), карточка профиля — плашки в одну колонку.

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const admin = readFileSync(new URL("../src/admin.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
/** Тело правила sel вне @media (первое на строке с начала). */
const rule = (sel: string) => { const m = ("\n" + css).split("\n" + sel + " {")[1]; return m ? m.slice(0, m.indexOf("}")) : ""; };
/** Тела всех @media (max-width: N px) — текстом. */
const media = (text: string, n: number) => text.split(`@media (max-width: ${n}px) {`).slice(1).map((b) => b.slice(0, b.indexOf("\n}")));

test("перелом двухколоночных экранов — 900 px, а не 1100", () => {
  const at900 = media(css, 900).join("\n"), at1100 = media(css, 1100).join("\n");
  for (const sel of [".diary-layout", ".calendar", ".char-sheet", ".char-sheet-auras", ".wp", ".wp-aside", ".wp-main"]) {
    assert.ok(at900.includes(sel + " {"), `${sel} складывается на 900 px`);
    assert.ok(!at1100.includes(sel + " {"), `${sel} больше не складывается на 1100 px`);
  }
  assert.match(at900, /\.diary-layout \{ grid-template-columns: 1fr; \}/);
  assert.match(at900, /\.calendar \{ position: static; max-width: 620px; \}/);
  assert.match(at900, /\.wp \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(at900, /\.char-sheet \{ grid-template-columns: auto minmax\(0, 1fr\); \}/);
  // Других правил на 1100 в styles.css не осталось; в админке свои (у неё своя боковая панель) — не трогали.
  assert.equal(media(css, 1100).length, 0);
  assert.equal(media(admin, 1100).length, 1);
  assert.equal(media(admin, 980).length, 1);
});

test("календарь ужимается до 360 px, день справа не уже 340 px", () => {
  // Календарь не шире 640 и оставляет дню 340 px (+ 18 px промежутка); уже 360 не бывает — раньше складывается.
  assert.match(rule(".diary-layout"), /grid-template-columns: minmax\(360px, min\(640px, 100% - 358px\)\) 1fr;/);
  assert.match(rule(".diary-layout"), /gap: 18px;/);
  // Клетки — по ширине календаря: узкий календарь (клетка меньше ~60 px) — число и оценка мельче, как на телефоне.
  assert.match(rule(".calendar"), /container: cal \/ inline-size;/);
  const narrow = css.split("@container cal (max-width: 450px) {")[1];
  assert.ok(narrow, "@container cal (max-width: 450px)");
  const body = narrow.slice(0, narrow.indexOf("\n}"));
  assert.ok(body.includes(".cal-day.has .cal-num, .cal-day.rated:not(.has) .cal-num { font-size: 10px; top: 3px; left: 4px; }"), "число дня мельче");
  assert.ok(body.includes(".cal-day.rated.today .cal-num { padding: 2px 3px; }"), "сегодня — уже пилюля");
  assert.ok(body.includes(".cal-score { top: 3px; right: 3px; width: 15px; height: 15px; font-size: 9px; }"), "оценка мельче");
  // Правила телефона идут ниже и перекрывают общее (телефон не меняется).
  assert.ok(css.indexOf("@container cal (max-width: 450px)") < css.indexOf("/* телефон */"));
  // Наклейки уже меряются клеткой (cqw внутри .cal-stickers).
  assert.match(rule(".cal-stickers"), /container-type: size;/);
});

test("карточка профиля на узкой ширине: плашки характеристик в одну колонку", () => {
  assert.match(rule(".char-sheet-main"), /container-type: inline-size;/);
  const q = css.split("@container (max-width: 380px) {")[1];
  assert.ok(q, "@container (max-width: 380px)");
  assert.match(q.slice(0, q.indexOf("}") + 1), /\.stat-pills \{ grid-template-columns: minmax\(0, 1fr\); \}/);
});

test("«Настройки → Виджет» в узкой левой колонке: кнопки строки уходят под заголовок, а не за карточку", () => {
  // Окно 900–1040 px: левая колонка 380–520 px, а кнопки «Засыпает, если вас нет» — около 394 px. Заголовок строки не уже
  // 160 px; не помещается — кнопки строкой ниже и переносятся сами. Телефон (до 560 px) — как было: строка переносится.
  assert.match(rule(".wp-set-head"), /flex-wrap: wrap;/);
  assert.ok(!css.includes("@media (max-width: 560px) { .wp-set-head"), "отдельного правила телефона для .wp-set-head больше нет");
  const q = css.split("@media (min-width: 561px) {")[1];
  assert.ok(q, "@media (min-width: 561px)");
  const body = q.slice(0, q.indexOf("\n}"));
  assert.ok(body.includes(".wp-set-text { flex: 1 1 160px; }"), "заголовок не уже 160 px");
  assert.ok(body.includes(".wp .segment { flex-wrap: wrap; max-width: 100%; }"), "кнопки не шире строки");
});

test("карточка профиля: в узкой середине имя мельче, а не рвётся посреди слова", () => {
  const q = css.split("@container (max-width: 380px) {")[1];
  const body = q.slice(0, q.indexOf("\n}"));
  assert.ok(body.includes(".char-sheet-name { font-size: clamp(26px, 10cqi, 40px); }"), body);
  // Телефон (30 px) — правило ниже, перекрывает.
  assert.ok(css.indexOf("@container (max-width: 380px)") < css.lastIndexOf(".char-sheet-name { font-size: 30px; }"));
});
