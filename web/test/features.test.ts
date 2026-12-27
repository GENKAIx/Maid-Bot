import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  ALL, countText, DEMO_ROWS, featureSection, FEATURE_ROWS, markParts, matchCount, matchRow, placesText, SECTIONS, sectionPath, shownSections, START_ROWS,
} from "../src/features.ts";
import { ICON_NAMES } from "../src/icons.tsx";
import { hubs, oldPath, settingsTab, STAT_SECTIONS, whereAmI } from "../src/nav.ts";

// «Рина → Возможности» (решение владельца 07.12.2026, вариант В): список web/src/features.ts — восемь разделов и строки
// «название, польза, фраза, где открыть»; экран screens/Features.tsx — поиск, ряд разделов, «С чего начать», карточка
// «Так это выглядит» с копией виджета (web/src/widgetdemo). Пометки «Уже пробовали» нет.

const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const css = read("styles.css");
const tsx = read("screens/Features.tsx");

test("список: девять разделов по порядку, в каждом 4–16 строк, у строки название и польза, имена разные", () => {
  assert.deepEqual(SECTIONS.map((s) => s.id), ["words", "tasks", "plans", "habits", "diary", "stats", "rina", "modes", "channels"]);
  assert.deepEqual(SECTIONS.map((s) => s.title), ["Запись словами", "Задачи", "Планы и даты", "Привычки", "Дневник", "Обзор", "Рина", "Режимы", "Виджет и Telegram"]);
  for (const s of SECTIONS) {
    assert.ok(s.lead.length > 10, `${s.id}: нет подзаголовка`);
    assert.ok(s.rows.length >= 4 && s.rows.length <= (s.id === "tasks" ? 16 : s.id === "channels" ? 12 : ["words", "habits"].includes(s.id) ? 11 : 10), `${s.id}: ${s.rows.length} строк`);
  }
  assert.equal(FEATURE_ROWS.length, 95);
  assert.deepEqual(FEATURE_ROWS.find((r) => r.id === "clear-deed-time")?.on, ["widget"]);
  assert.deepEqual(FEATURE_ROWS.find((r) => r.id === "mail-next")?.on, ["widget"]);
  assert.deepEqual(FEATURE_ROWS.find((r) => r.id === "bubble-cards")?.on, ["widget"]);
  assert.deepEqual(FEATURE_ROWS.find((r) => r.id === "task-group-auto")?.on, ["site", "widget", "telegram"]);
  assert.deepEqual(FEATURE_ROWS.find((r) => r.id === "group-icons")?.on, ["site", "widget"]);
  assert.equal(new Set(FEATURE_ROWS.map((r) => r.id)).size, FEATURE_ROWS.length, "имена строк разные");
  for (const r of FEATURE_ROWS) {
    assert.match(r.id, /^[a-z][a-z0-9-]+$/, r.id);
    assert.ok(r.title.length >= 3 && r.text.length >= 15, `${r.id}: нет названия или пользы`);
    assert.ok(r.on.length > 0 && new Set(r.on).size === r.on.length, `${r.id}: где работает`);
    if (r.say) assert.ok(r.res && r.res.length > 5, `${r.id}: у фразы нет итога`);
    else assert.equal(r.res, undefined, `${r.id}: итог без фразы`);
    if (r.go) assert.ok(r.where, `${r.id}: «Открыть» без подписи «Где»`);
    if (r.pc) assert.ok(r.on.includes("widget"), `${r.id}: «в программе на компьютере» — значит, есть в виджете`);
    assert.ok(placesText(r).length > 0);
  }
});

test("виджет двигают мышью, клавиши на ПК открывают быструю запись", () => {
  const keys = FEATURE_ROWS.find((r) => r.id === "keys")!;
  const widget = FEATURE_ROWS.find((r) => r.id === "widget")!;
  assert.match(keys.text, /Alt\+Shift\+Пробел.*быструю запись/);
  assert.doesNotMatch(keys.text, /Alt\+Shift\+M/i);
  assert.match(widget.text, /потяните мышью за Рину или шапку/);
});

test("раздел «Режимы» (решения 88 и 116): уборка списка, команды и проделки Рины", () => {
  const modes = SECTIONS.find((s) => s.id === "modes")!;
  assert.deepEqual(modes.rows.map((r) => r.id), ["auto-update", "widget-modes", "uborka", "uborka-offer", "commands", "rina-pranks", "task-reminder"]);
  const taskReminder = modes.rows.find((r) => r.id === "task-reminder")!;
  assert.match(taskReminder.text, /между подъёмом и отбоем.*один раз.*без отметки/);
  assert.deepEqual(taskReminder.on, ["widget"]);
  const updates = modes.rows.find((r) => r.id === "auto-update")!;
  assert.equal(updates.go, "/settings/app");
  assert.match(updates.text, /30 минут.*5 минут.*черновик.*отключить/);
  for (const r of modes.rows) assert.ok(r.on.includes("widget") && r.pc, `${r.id}: режимы — в программе на компьютере`);
  const ub = modes.rows.find((r) => r.id === "uborka")!;
  assert.match(ub.where!, /«Разобрать»/);
  assert.match(ub.where!, /\/уборка/);
  assert.match(modes.rows.find((r) => r.id === "commands")!.text, /«\/».*\/уборка/);
  // Строки уборки и режимов — только здесь: из «Задач» и «Виджета и Telegram» они переехали.
  for (const s of SECTIONS) if (s.id !== "modes") assert.ok(!s.rows.some((r) => ["uborka", "widget-modes", "commands"].includes(r.id)), s.id);
  assert.deepEqual(shownSections(ALL, "/уборка").map((s) => s.id), ["modes"], "поиск по команде находит раздел");
  assert.equal(featureSection("modes"), "modes");
  const pranks = modes.rows.find((r) => r.id === "rina-pranks")!;
  assert.deepEqual(pranks.on, ["widget"]);
  assert.match(pranks.where!, /развёрнутом виджете.*подряд/);
  assert.match(pranks.text, /за серию из десяти щелчков — 50 % в любое время суток/);
  assert.match(pranks.text, /обиделась.*ещё 15 раз.*пока она дуется/);
  assert.match(pranks.text, /«Всё в корзину».*пустым списком.*во время паузы/);
  assert.match(pranks.text, /случайные проделки.*20 минут/);
  assert.match(pranks.text, /передышку на 10 секунд.*«Ещё немного».*30 секунд.*пятый раз.*10 %.*чай без таймера.*«Вернуть дела»/);
  for (const q of ["Кот на смене", "Домашний аквариум", "Чек за тычки", "Хватайка", "Все в корзину"]) assert.ok(matchRow(pranks, q), q);
});

test("«С чего начать»: семь строк с номерами 1..7 по порядку", () => {
  assert.deepEqual(START_ROWS.map((r) => r.top), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(START_ROWS.map((r) => r.id), ["phrase-many", "voice", "quick-entry", "habit-words", "week", "letters", "ask-past"]);
  assert.equal(FEATURE_ROWS.filter((r) => r.top !== undefined).length, 7);
});

test("напоминание о плане различает повтор, перенос и пропуск", () => {
  const row = FEATURE_ROWS.find((r) => r.id === "plan-reminder-edit")!;
  assert.deepEqual(row.on, ["widget"]);
  assert.ok(row.pc && row.demo === "plans7");
  assert.match(row.text, /«\+10 мин».*Время плана останется прежним.*изменить дату, время или название.*«…».*попросить Рину.*«Пропустить план».*остаётся в календаре/);
});

test("напоминание закрывается без отметки, правки подсказывают действия", () => {
  const row = FEATURE_ROWS.find((r) => r.id === "habit-ask")!;
  assert.match(row.text, /«Хорошо», «Окей» или «Спасибо».*без отметки.*в списке/);
  for (const item of FEATURE_ROWS.filter((r) => ["amend", "manual-edit", "plan-reminder-edit"].includes(r.id))) {
    assert.doesNotMatch(item.title + item.text, /ИИ/);
  }
});

test("дела на одно время можно найти в «Возможностях» и посмотреть на свёрнутой карточке", () => {
  const mini = FEATURE_ROWS.find((r) => r.id === "widget-mini")!;
  assert.equal(mini.demo, "channels1");
  assert.ok(matchRow(mini, "дела на одно время"));
  assert.match(mini.text, /общий отсчёт.*галочку справа.*«Планы»/);
});

test("примеры: у 46 строк свой сценарий копии виджета, каждый есть в DEMO_KEYS, фраза строки — та же, что печатается в примере", async () => {
  assert.equal(DEMO_ROWS.length, 46);
  assert.equal(new Set(DEMO_ROWS.map((r) => r.demo)).size, 46, "сценарий — у одной строки");
  assert.equal(DEMO_ROWS.find(r => r.id === "task-group-auto")?.demo, "tasks12");
  assert.deepEqual(DEMO_ROWS.find(r => r.demo === "tasks11")?.on, ["site", "widget", "telegram"]);
  assert.equal(DEMO_ROWS.find((r) => r.id === "voice-mini")?.demo, "words10");
  // Каждая строка с фразой показывается на виджете.
  for (const r of FEATURE_ROWS) if (r.say) assert.ok(r.demo, `${r.id}: фраза без примера`);
  // Ключ сценария — раздел и место строки в нём (как в макете ревью): tasks2 — третья строка «Задач».
  for (const s of SECTIONS) s.rows.forEach((r, i) => { if (r.demo) assert.equal(r.demo, `${s.id}${i}`, r.id); });
  const { DEMOS, DEMO_KEYS } = await import("../src/widgetdemo/demos.ts");
  assert.deepEqual([...DEMO_KEYS].sort(), DEMO_ROWS.map((r) => r.demo!).sort(), "сценарии копии = строки с примером");
  for (const r of DEMO_ROWS) if (r.say) assert.equal(DEMOS[r.demo!].say, r.say, `${r.id}: в примере печатается другая фраза`);
});

/** Адрес ведёт на настоящий экран: не прежний (oldPath), и каждый кусок адреса сайт знает. */
function screenExists(path: string): boolean {
  if (oldPath(path)) return false;
  const [, a = "", b, c, d] = path.split("/");
  if (d !== undefined) return false;
  if (a === "stats") return c === undefined && (b === undefined || STAT_SECTIONS.some((s) => s.id === b));
  if (a === "plans") return b === undefined || (b === "dates" && c === undefined) || (b === "tasks" && (c === undefined || c === "stats"));
  if (a === "settings") return c === undefined && (b === undefined || settingsTab(b, true) === b);
  if (a === "habits") return c === undefined && (b === undefined || b === "history");
  return b === undefined && hubs(true).some((h) => h.tabs.some((t) => t.key === a));
}

test("«Открыть»: каждый адрес ведёт на существующий экран сайта, а не на «Сегодня» по незнакомому адресу", () => {
  const go = FEATURE_ROWS.filter((r) => r.go);
  assert.ok(go.length >= 30, `ссылок мало: ${go.length}`);
  for (const r of go) {
    if (r.id === "day-line") {
      assert.equal(r.go, "/");
      assert.equal(whereAmI(r.go!, true).tab, "today");
      continue;
    }
    assert.match(r.go!, /^\/[a-z/]+$/, `${r.id}: ${r.go}`);
    assert.ok(screenExists(r.go!), `${r.id}: ${r.go} — такого экрана нет`);
    assert.notEqual(whereAmI(r.go!, true).tab, "today", `${r.id}: ${r.go} откроет «Сегодня»`);
  }
  assert.ok(!screenExists("/nope") && !screenExists("/stats/nope") && !screenExists("/plans/nope") && !screenExists("/money"), "проверка ловит незнакомое");
  assert.ok(screenExists("/plans/tasks/stats") && screenExists("/habits/history") && screenExists("/settings/app"));
});

test("тексты: «вы» или безлично, «Рина», без «бот», без «Уже пробовали», без эмодзи", () => {
  const texts = [...SECTIONS.flatMap((s) => [s.title, s.lead]), ...FEATURE_ROWS.flatMap((r) => [r.title, r.text, r.res ?? "", r.where ?? ""])];
  const screen = [...tsx.matchAll(/>([^<>{}]*[а-яё][^<>{}]*)</gi)].map((m) => m[1]).concat([...tsx.matchAll(/"([^"]*[а-яё][^"]*)"/gi)].map((m) => m[1]));
  assert.ok(screen.length > 10, "подписи экрана нашлись");
  for (const t of [...texts, ...screen]) {
    assert.doesNotMatch(t, /(^|[^а-яё])бот(а|у|ом|е|ы)?([^а-яё]|$)/i, `«бот»: ${t}`);
    assert.doesNotMatch(t, /горничн/i, `не «Рина»: ${t}`);
    // Обращение на «ты» (слово «ты» в кавычках — это рассказ о характерах, не обращение).
    assert.doesNotMatch(t, /(^|[^а-яё«])(ты|тебя|тебе|тобой|твой|твоя|твоё|твои|твою)([^а-яё»]|$)/i, `на «ты»: ${t}`);
    assert.doesNotMatch(t, /(^|[^а-яё])(скажи|нажми|напиши|выбери|открой|попробуй|спроси|отметь)([^а-яё]|$)/i, `повелительное на «ты»: ${t}`);
    assert.doesNotMatch(t, /пробовали|Ещё не(?![а-яё])/i, `пометки «Уже пробовали» нет: ${t}`);
    assert.doesNotMatch(t, /\p{Extended_Pictographic}/u, `эмодзи: ${t}`);
  }
  assert.doesNotMatch(tsx, /tried|untried/i, "ни отметки, ни отбора «Ещё не пробовали»");
});

test("раздел по адресу: /features/<раздел>, незнакомый и пустой — «Всё»; вкладка «Возможности» подсвечена", () => {
  assert.equal(featureSection(undefined), ALL);
  assert.equal(featureSection("tasks"), "tasks");
  assert.equal(featureSection("nope"), ALL);
  assert.equal(featureSection("all"), ALL);
  assert.equal(sectionPath(ALL), "/features");
  assert.equal(sectionPath("habits"), "/features/habits");
  for (const s of SECTIONS) assert.deepEqual(whereAmI(sectionPath(s.id), true), { hub: "rina", tab: "features" }, s.id);
  const app = read("App.tsx");
  assert.match(read("nav.ts"), /\{ id: "features", path: "\/features", title: "Возможности"/);
  assert.match(app, /tab === "features" \? <Features admin=\{admin\} section=\{arg\} \/>/);
  // Раздел в адресе экран не пересоздаёт (ключ содержимого — вкладка): поиск и открытый пример не сбрасываются сами.
  assert.match(app, /<div className="content" key=\{tab\}>/);
  assert.match(tsx, /navigate\(sectionPath\(id\), true\)/, "раздел меняет адрес с заменой в истории");
});

test("поиск: по названию, пользе, фразе и «Где»; без регистра и «ё»; пустой итог; счёт на кнопках разделов", () => {
  const by = (q: string) => FEATURE_ROWS.filter((r) => matchRow(r, q)).map((r) => r.id);
  assert.equal(by("").length, FEATURE_ROWS.length);
  assert.equal(by("   ").length, FEATURE_ROWS.length);
  assert.ok(by("ГОЛОС").includes("voice"), "название, без регистра");
  assert.ok(by("чек станет").includes("photo"), "польза");
  assert.ok(by("купить хлеб").includes("task-words"), "фраза");
  assert.ok(by("корзина").includes("trash"), "«Где»");
  assert.deepEqual(by("еще").sort(), by("ещё").sort(), "ё = е");
  assert.equal(by("щщщ").length, 0);
  assert.deepEqual(shownSections(ALL, "").map((s) => s.id), SECTIONS.map((s) => s.id));
  assert.deepEqual(shownSections("tasks", "").map((s) => s.rows.length), [16]);
  assert.ok(by("убрать срок").includes("clear-deed-time"));
  assert.deepEqual(shownSections(ALL, "щщщ"), [], "ничего не нашлось — разделов нет");
  assert.deepEqual(shownSections("tasks", "альбом"), [], "в разделе нет — пусто, экран предложит искать во всех");
  assert.deepEqual(shownSections(ALL, "альбом").map((s) => s.id), ["rina"]);
  assert.equal(matchCount(ALL, "альбом"), 1);
  assert.match(FEATURE_ROWS.find((r) => r.id === "album")!.text, /^52 реакции Рины\./);
  assert.equal(matchCount("rina", "альбом"), 1);
  assert.equal(matchCount("tasks", "альбом"), 0);
  assert.equal(matchCount(ALL, ""), FEATURE_ROWS.length);
  assert.deepEqual(markParts("Купить хлеб", "ХЛЕБ"), ["Купить ", "хлеб", ""]);
  assert.deepEqual(markParts("Ещё раз", "еще"), ["", "Ещё", " раз"]);
  assert.deepEqual(markParts("Голос", "чек"), ["Голос", "", ""]);
  assert.deepEqual([1, 2, 5, 11, 21, 22, 70].map(countText), ["1 возможность", "2 возможности", "5 возможностей", "11 возможностей", "21 возможность", "22 возможности", "70 возможностей"]);
  for (const t of ["Найти возможность", "Очистить", "Искать во всех разделах", "ничего не нашлось"]) assert.ok(tsx.includes(t), t);
});

test("экран: ничего не играет само — пример только по кнопке; копия виджета одна; значки из набора", () => {
  assert.doesNotMatch(tsx, /IntersectionObserver\([^)]*play|autoplay|autoPlay|setInterval/, "автозапуска нет");
  // Номер запуска растёт только в play (кнопка «Показать пример») и again («Повторить»).
  assert.equal((tsx.match(/setRunKey\(/g) ?? []).length, 2);
  assert.match(tsx, /const play = \(k: string\) => \{[\s\S]*?track\("site\.feature_demo"\);[\s\S]*?setRunKey\(/);
  assert.match(tsx, /<WidgetDemo demo=\{row\?\.demo \?\? null\} runKey=\{runKey\} onState=\{setState\} \/>/, "копия виджета — по договору: demo, runKey, onState");
  assert.equal((tsx.match(/<WidgetDemo /g) ?? []).length, 1, "одна копия виджета на экран");
  assert.match(tsx, /\{!narrow && <aside className="ft-side" ref=\{side\}>/, "широкое окно — карточка справа");
  assert.match(tsx, /\{open && narrow && <Preview /, "узкое — под открытой строкой");
  assert.ok(tsx.includes("Пример условный: слова Рины и числа в программе другие, ваши записи не меняются."));
  assert.ok(tsx.includes("Так это выглядит") && tsx.includes("Повторить") && tsx.includes("Показать пример") && tsx.includes("С чего начать"));
  // Значки — только из набора icons.tsx; своих <svg> и глифов «▶», «⌕», «→» в экране нет.
  const icons = [...tsx.matchAll(/<Icon name="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(icons.length >= 4);
  for (const n of icons) assert.ok(ICON_NAMES.includes(n), `значка ${n} нет в наборе`);
  for (const n of ["play", "arrow-right", "search", "close", "repeat"]) assert.ok(icons.includes(n), n);
  const code = tsx.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(code, /<svg|[▶⌕→✕]/);
  // Ряд разделов — отбор (чипы с aria-pressed), не вкладки.
  assert.match(tsx, /className=\{`chip-btn \$\{sec === s\.id \? "on" : ""\}`\} aria-pressed=\{sec === s\.id\}/);
  assert.doesNotMatch(tsx, /top-tabs|role="tab/);
  // Экран к серверу не ходит: записи человека пример не меняет.
  assert.doesNotMatch(tsx, /from "\.\.\/api"|\/api\//);
});

test("фраза «Скажите Рине: …» ставится в общую строку ввода, отправляет человек; старой кнопки «Попробовать в чате» нет", () => {
  assert.match(tsx, /const got = offer\(r\.say!\);/, "щелчок по фразе — предложить её строке ввода");
  assert.match(tsx, /say\(\{ text: OFFER_TEXT\[got\], undo: got === "placed" \? 1 : undefined \}\);/, "человеку сказано, что вышло; «Отменить» — только когда фраза встала");
  assert.match(tsx, /if \(got === "placed"\) \{ track\("site\.feature_say"\);/, "счётчик — только когда фраза встала");
  assert.equal((tsx.match(/site\.feature_say/g) ?? []).length, 1);
  // «Отменить»: текст — по исходу (убрана / правили / фразы уже нет); фраза ушла из строки — плашка с «Отменить» снимается.
  assert.match(tsx, /const unsay = \(\) => say\(\{ text: BACK_TEXT\[takeBack\(placed\.current\)\] \}\);/);
  assert.match(tsx, /const gone = \(\) => \{ if \(shown\.current\?\.undo\) say\(null\); \};\n\s*window\.addEventListener\(OFFER_GONE, gone\);/);
  assert.match(tsx, /aria-label=\{`Подставить в строку ввода: \$\{r\.say\}`\}/);
  assert.doesNotMatch(tsx, /Попробовать|\bprefill\(|\/api\/input/, "набранное не заменяется, сама фраза не отправляется");
  assert.ok(FEATURE_ROWS.every((r) => !("sample" in r)));
});

test("вид: ширина как у всех экранов, две колонки складываются на 900 px, на телефоне зоны нажатия от 44 px, сырых цветов нет", () => {
  const a = css.indexOf("/* «Рина → Возможности»"), b = css.indexOf("/* --- Альбом реакций");
  assert.ok(a > 0 && b > a, "блок .ft-* на месте");
  const block = css.slice(a, b);
  assert.doesNotMatch(block, /#[0-9a-f]{3,8}\b|rgba?\(/i, "только токены сайта");
  assert.doesNotMatch(block, /\.wv-|\.fx-/, "имена не пересекаются с копией виджета и прежними сценами");
  assert.doesNotMatch(block, /max-width: 980px/, "своей узкой ширины у экрана нет (общая — 1120 px)");
  assert.match(block, /\n\.ft \{ display: grid; grid-template-columns: minmax\(0, 1fr\) clamp\(320px, 48%, 540px\);/);
  const at900 = block.split("@media (max-width: 900px) {")[1];
  assert.ok(at900, "перелом 900 px");
  assert.match(at900.slice(0, at900.indexOf("\n}")), /\.ft \{ grid-template-columns: minmax\(0, 1fr\); \}\n\s*\.ft-side \{ display: none; \}/);
  const phone = block.split("@media (max-width: 760px) {")[1];
  assert.ok(phone, "блок телефона");
  const ph = phone.slice(0, phone.indexOf("\n}"));
  assert.ok(ph.includes(".ft-secs { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }"), "ряд разделов листается");
  assert.ok(ph.includes(".ft-secs .chip-btn { flex: none; min-height: 44px; padding-inline: 14px; }"));
  assert.ok(ph.includes(".ft-phrase, .ft-btn, .ft-go, .ft-again, .ft-none button { min-height: 44px; }"));
  assert.ok(ph.includes(".ft-find input { min-height: 44px; }") && ph.includes(".ft-clear { min-width: 44px; min-height: 44px; }"));
  assert.match(block, /\.ft-bar \{ position: sticky; top: -26px;/, "поиск и разделы прилипают к верху области прокрутки (её поле — 26 px)");
  assert.match(css, /\n\.content \{[^}]*padding: 26px 32px 16px;/);
  assert.ok(ph.includes(".ft-bar { top: -18px; }") && /\n  \.content \{ padding: 18px 14px 8px; \}/.test(css), "на телефоне поле 18 px");
  assert.match(block, /\.ft-side \{ position: sticky; top: 0;/, "карточка с копией прилипает");
  // Карточка выше области прокрутки (невысокое окно) прилипает низом: строка ввода копии не остаётся под краем навсегда.
  assert.ok(tsx.includes("el.style.top = `${Math.min(0, Math.round(room - el.offsetHeight))}px`;"));
  // Пример под строкой (до 900 px): полоса поиска и разделов не прилипает, карточка встаёт к верху — копии нужна вся высота.
  assert.ok(at900.slice(0, at900.indexOf("\n}")).includes(".ft.playing .ft-bar { position: static; }"));
  assert.ok(tsx.includes('className={`screen ft${open && narrow ? " playing" : ""}`}'));
  assert.ok(tsx.includes('querySelector<HTMLElement>(`[data-row="${open}"] .ft-pv`)'), "к верху встаёт карточка, а не строка");
  // Круг суток жил только в прежней сцене «Компьютер и игры» — убран вместе с ней.
  assert.doesNotMatch(read("charts.tsx") + css, /DayPie|\.day-pie|\.pc-summary|\.pc-legend/);
  // Прежних сцен (чат Telegram, поиск, круг дня, панель дня) и их стилей нет.
  assert.doesNotMatch(css, /\.fx-(stage|tg|search|hits|stats|apps|day|rows|card)\b/);
  assert.doesNotMatch(tsx, /ChatDemo|SearchDemo|StatsDemo|PanelDemo|DayPie/);
  assert.doesNotMatch(read("features.ts"), /kind: "(chat|search|stats|panel)"/);
});

test("лента вкладок узла: открытая вкладка встаёт на вид (на 375 px «Возможности» уходили за край)", () => {
  const app = read("App.tsx");
  assert.match(app, /document\.querySelector<HTMLElement>\("\.top-tabs a\.on"\)/);
  assert.match(app, /box\.scrollLeft \+= on\.getBoundingClientRect\(\)\.left - box\.getBoundingClientRect\(\)\.left/);
  assert.match(css, /\n\.top-tabs \{[^}]*overflow-x: auto;/);
});
