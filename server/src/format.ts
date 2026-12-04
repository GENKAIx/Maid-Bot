// Мелкое форматирование текстов сервера — одно на весь сервер (ревью К-05, 04.12.2026): минуты → «ЧЧ:ММ», склонение
// по числу, защита текста для HTML Telegram. Раньше — по копии в clash.ts, correct.ts, you.ts, scheduler.ts, report.ts,
// ai-note.ts, promo.ts, profile.ts, habits.ts. Те же правила у сайта (web/src/format.ts) и программы на ПК
// (desktop/renderer/common.js) — их сверяет web/test/same-rules.test.ts. Каталог 01, «Одни правила в трёх частях».

/** Минуты от полуночи → «ЧЧ:ММ» (целые минуты внутри суток). */
export const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** Слово по числу: plural(3, "задача", "задачи", "задач") → «задачи». */
export const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many;

/** Текст внутрь HTML Telegram (между тегами): & < >. Кавычки не трогаются — текст между тегами их не боится, а &quot; в
 *  push и на сайте (stripHtml, plainReply) не раскрывается. В значение атрибута (href="…") — только escAttr. */
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Текст в значение атрибута в двойных кавычках (<a href="…">): как esc и ещё «"». */
export const escAttr = (s: string) => esc(s).replace(/"/g, "&quot;");
