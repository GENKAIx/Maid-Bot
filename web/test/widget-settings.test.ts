import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

// «Настройки → Виджет» (screens/Widget.tsx): 27.11.2026 раздел переложен по дизайну v2 — каждая настройка виджета
// (ключ из DEFAULTS) должна остаться на странице и сохраняться, а «Так это выглядит» — показывать облачко и панель.

const src = readFileSync(new URL("../src/screens/Widget.tsx", import.meta.url), "utf8");

test("в разделе «Программа» клавиши настраиваются только для быстрой записи", () => {
  const section = src.slice(src.indexOf("<h3>Программа</h3>")).split("</section>")[0];
  assert.equal(section.match(/<KeyPicker /g)?.length, 1);
  assert.match(section, /value=\{gen\.keys\.quick\}/);
  assert.match(section, /saveGen\(\{ keys: \{ quick \} \}\)/);
  assert.doesNotMatch(section, /keys\.grab|отпустить виджет/i);
});

test("сон по расписанию и дневная дремота заменяют прежние настройки простоя ПК", () => {
  const sleep = src.slice(src.indexOf("<h3>Сон</h3>")).split("</section>")[0];
  assert.doesNotMatch(src, /napAfter|napNight|napRecap|napFold|Пока вас не было/);
  assert.match(src, /napDay: true/);
  assert.match(src, /setCanNap\(typeof w\?\.napDay === "boolean"\)/);
  assert.match(sleep, /От отбоя до подъёма/);
  assert.match(sleep, /navigate\("\/persona"\)/);
  assert.match(sleep, /<Toggle label="Дневная дремота" on=\{p.napDay\}/);
  assert.match(sleep, /обновите программу на ПК/);
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(css, /\.wv-maid \.wv-wake \{[^}]*pointer-events: auto;/, "можно разбудить Рину щелчком по ней");
});

test("облачко о задаче можно отключить в новых версиях и посмотреть при включении", () => {
  const tasks = src.slice(src.indexOf("<h3>Задачи</h3>")).split("</section>")[0];
  assert.match(src, /taskReminder: true/);
  assert.match(src, /setCanRemindTask\(typeof w\?\.taskReminder === "boolean"\)/);
  assert.match(tasks, /canRemindTask && <Setting title="Задачи на сегодня"/);
  assert.match(tasks, /on=\{p.taskReminder\}.*play\(taskReminder \? "taskReminder" : "none"\)/);
  assert.match(src, /case "taskReminder": say\(reminderExample\("Задача", EX_TASKS\[0\], "Спасибо"\), false\)/);
});

test("каждая настройка виджета из DEFAULTS сохраняется со страницы", () => {
  const body = src.match(/const DEFAULTS: Required<WidgetPrefs> = \{([\s\S]*?)\n\};/)?.[1] ?? "";
  const keys = [...body.matchAll(/(\w+): /g)].map((m) => m[1]).filter((k) => !["next", "habits", "tasks"].includes(k));
  assert.ok(keys.length >= 24, `ключей мало: ${keys.length}`);
  for (const k of keys) assert.match(src, new RegExp(`save\\(\\{ ${k}`), `нет сохранения «${k}»`);
});

// 01.12.2026 (ревью docs/review/ревью-настроек-виджета-2026-12-01.html, вариант А): каждая настройка — строка с коротким
// переключателем, больших картинок у вариантов нет; справа — копия настоящего виджета, она меняется от любой настройки.
test("«Так это выглядит»: живая копия виджета со сценами, без больших превью у настроек", () => {
  const aside = src.slice(src.indexOf('<aside className={`wp-aside'), src.indexOf("</aside>"));
  assert.match(aside, /<WidgetPreview p=\{shown\} opacity=\{peek \? shown\.opacity : opacity\} scene=\{scene\} big=\{pvBig\} \/>/);
  assert.match(src, /const SCENES: \[SceneName, string\]\[\] = \[\["say", "Ещё реплику"\], \["tick", "Отметить задачу"\], \["add", "Вопрос «добавить\?»"\], \["nap", "Вздремнуть"\], \["mini", "Мини-вид"\], \["plans", "Планы дня"\], \["sameTime", "Одно время"\], \["taskGroups", "Группы задач"\]\];/);
  for (const gone of ["function Cards", "function Perch", "function Choices", "<Cards ", "<Choices ", "dm-mini", "wm-stage"]) assert.ok(!src.includes(gone), `осталось «${gone}»`);
  assert.ok(!src.includes("Всё сохраняется само"), "подпись над настройками убрана (просьба владельца 01.12.2026)");
  // Подписей под переключателями нет, у цвета — только название (владелец, 01.12.2026); полные названия — в подсказке и над копией.
  assert.ok(!src.includes('"примеряем: "'), "под кнопками не пишется «примеряем»");
  assert.ok(!src.includes("Зачёркнуты"), "сделанные задачи остаются бледными, линия почти не видна — вариант называется «Остаются»");
  for (const full of ["Остаются в списке бледными", "Улетают, счётчик сделанного", "Скрывать до срока", "Показывать все", "Внизу бледным",
    "Печатает со звуком", "Печатает тихо", "Сразу целиком", "22 буквы в секунду", "35 букв в секунду", "60 букв в секунду",
    "без эффектов, ровный текст", "не чаще одной реплики из трёх", "в каждой подходящей реплике"]) assert.ok(src.includes(`"${full}"`), `нет «${full}»`);
  // Наведение примеряет, выбор сохраняет и проигрывает сцену.
  assert.match(src, /onPick=\{\(doneTasks\) => \{ void save\(\{ doneTasks \}\); play\("tick"\); \}\} \{\.\.\.peekOf\("doneTasks", "Сделанные задачи", "tick"\)\}/);
  assert.match(src, /const shown = \(peek \? \{ \.\.\.p, \[peek\.k\]: peek\.v \} : p\)/);
});

// «Следи, чтобы виджет был таким же» (владелец, 01.12.2026): числа копии сверяются с настоящим виджетом.
test("копия виджета на сайте — те же цвета, размеры горничной, размер текста, скорость печати и размеры панели", async () => {
  const { WIDGET_ACCENT, MAID_W, TEXT_ZOOM } = await import("../src/screens/Widget.tsx");
  const widget = readFileSync(new URL("../../desktop/renderer/widget.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../../desktop/renderer/style.css", import.meta.url), "utf8");
  const site = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  const obj = (re: RegExp) => Function(`return (${widget.match(re)?.[1]})`)();
  const acc = obj(/const ACCENTS = (\{[^\n]*\});/) as Record<string, [string, string]>;
  assert.deepEqual(WIDGET_ACCENT, acc, "цвета — как ACCENTS в widget.js");
  assert.deepEqual(MAID_W, obj(/const MAID_W = (\{[^}]*\});/), "ширина горничной — как MAID_W");
  assert.deepEqual(TEXT_ZOOM, obj(/const TEXT_ZOOM = (\{[^}]*\});/), "размер текста — как TEXT_ZOOM");
  // Скорость печати — в облачке (bubble.js): ищем по склейке частей бывшего widget.js (desktop/test/helpers/widget-src.cjs).
  const { widgetSrc } = createRequire(import.meta.url)("../../desktop/test/helpers/widget-src.cjs") as { widgetSrc: () => string };
  assert.match(widgetSrc(), /const TYPE_CPS = \{ slow: 22, normal: 35, fast: 60 \};/);
  // Числа копии лежат в widgetdemo/look.ts — общие с копией виджета на «Возможностях» (07.12.2026); экран берёт их оттуда.
  const look = readFileSync(new URL("../src/widgetdemo/look.ts", import.meta.url), "utf8");
  assert.match(look, /const TYPE_CPS = \{ slow: 22, normal: 35, fast: 60 \};/, "скорость печати — как у виджета");
  const shared = src.match(/import \{ ([^{}]+) \} from "\.\.\/widgetdemo\/look";/)?.[1].split(", ") ?? [];
  for (const name of ["EX_NAP", "EX_PLANS", "MAID_W", "TEXT_ZOOM", "TYPE_CPS", "WIDGET_ACCENT", "reminderExample"]) {
    assert.ok(shared.includes(name), `экран «Виджет» берёт ${name} из общего файла`);
  }
  const clock = readFileSync(new URL("../../desktop/renderer/clock.js", import.meta.url), "utf8");
  const { EX_PLANS, reminderExample } = await import("../src/widgetdemo/look.ts");
  const task = reminderExample("Задача", { t: "Оплатить свет" }, "Хорошо");
  const habit = reminderExample("Привычка", { t: "Пить воду" }, "Окей");
  const timed = reminderExample("Привычка", { t: "Зарядка", time: "11:00" }, "Спасибо");
  assert.match(task.text, /Оплатить свет/);
  assert.match(habit.text, /Пить воду/);
  assert.doesNotMatch(task.text + habit.text, /\d\d:\d\d/);
  assert.match(timed.text, /11:00 у вас «Зарядка»/);
  assert.equal(timed.marker, undefined);
  assert.doesNotMatch(task.text + habit.text + timed.text, /напом[ин]|сделали\?/i);
  assert.deepEqual([task, habit, timed].map((r) => r.acts), [["Хорошо"], ["Окей"], ["Спасибо"]]);
  assert.deepEqual([task.reply, habit.reply, timed.reply?.pose], [null, null, "bow"]);
  assert.match(src, /<button type="button" onClick=\{acknowledge\}>\{bub\.reminder\.acts\[0\]\}/);
  const colors = JSON.parse(clock.match(/const ARC_COLORS = (\[.*?\]);/)![1]) as string[];
  assert.deepEqual(EX_PLANS.map((p) => p.color), colors.slice(0, EX_PLANS.length));
  assert.match(src, /const plans = sameTime \? EX_SAME_TIME : EX_PLANS;/);
  assert.match(src, /<PlanRows plans=\{plans\} clock=\{clock\} sub=\{sameTime \? "сейчас" : "через 50 мин"\}/);
  assert.match(src, /<MiniWidget plans=\{plans\} clock=\{clock\}/);
  // Панель 324 px с полями 12/14 и скруглением 16, облачко не шире 270 px, горничная выглядывает на 26 px — как в style.css.
  assert.match(css, /\.w \{\n[^}]*width: 324px;[^}]*border-radius: 16px; padding: 12px 14px;/);
  assert.match(site, /\.wv-w \{[^}]*width: 324px;[^}]*border-radius: 16px; padding: 12px 14px;/);
  assert.match(css, /\.bubble \{\n[^}]*max-width: 270px;/);
  assert.match(site, /\.wv-bubble \{[^}]*max-width: 270px;/);
  assert.match(site, /--peek: 26px;/);
  // Полоса опыта: под строкой часов место 19 px, как .w .head.has-xp, — «ур. N» не наезжает на кнопки шапки.
  assert.match(css, /\.w \.head\.has-xp \{ position: relative; padding-bottom: 19px; \}/);
  assert.match(site, /\.wv-w:not\(\.xp-off\) \.wv-head \{ padding-bottom: 19px; \}/);
  // На «рабочем столе» за копией нет нарисованного окна — его принимали за часть виджета (владелец, 01.12.2026).
  assert.ok(!site.includes(".wv-desk::before"), "фон без нарисованного окна");
  assert.match(css, /\.w \.clock \{ font-size: 30px; line-height: 1; font-weight: 750;/);
  assert.match(site, /\.wv-clock \{ font-size: 30px; line-height: 1; font-weight: 750;/);
});

// Ручка высоты панели (ревью Д-02, 04.12.2026): у виджета #grip внизу по центру — копия показывает её там же и такой же.
test("копия виджета: ручка высоты панели внизу по центру, как #grip", () => {
  const html = readFileSync(new URL("../../desktop/renderer/widget.html", import.meta.url), "utf8");
  const css = readFileSync(new URL("../../desktop/renderer/style.css", import.meta.url), "utf8");
  const site = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(html, /<div class="grip" id="grip"/, "у виджета ручка есть");
  const preview = src.slice(src.indexOf("function WidgetPreview"), src.indexOf("export function Widget()"));
  // Ручка — в панели, после строки ввода (как в widget.html), и не тянется.
  assert.match(preview, /<div className="wv-chat">[\s\S]*<span className="wv-grip" aria-hidden="true" \/>\s*<\/div>\s*<MiniWidget /);
  const zone = "position: absolute; left: 50%; bottom: 0; width: 72px; height: 24px; margin-left: -36px;";
  const bar = 'content: ""; width: 36px; height: 4px; border-radius: 2px; background: var(--muted); opacity: .35;';
  assert.ok(css.includes(`.w .grip { ${zone}`), "зона у виджета 72×24");
  assert.ok(site.includes(`.wv-grip { ${zone}`), "зона в копии — та же");
  assert.ok(css.includes(`.w .grip::before { ${bar}`) && site.includes(`.wv-grip::before { ${bar}`), "полоска 36×4 — та же");
  assert.match(css, /\.w \.grip \{[^}]*padding-bottom: 6px;/);
  assert.match(site, /\.wv-grip \{[^}]*padding-bottom: 6px;[^}]*\}/);
  assert.match(site, /\.wv-grip \{[^}]*pointer-events: none;/, "в копии не тянется");
  // Под строкой ввода 18 px: поле панели 12 + отступ 6 — как .w > .chat.
  assert.match(css, /\.w > \.chat \{ margin-bottom: 6px; \}/);
  assert.match(site, /\.wv-chat \{[^}]*margin-bottom: 6px;/);
});

// Громкость звуков виджета и [Тест] (01.12.2026): ползунок 0…150 %, шкала та же, что у виджета (course.js sfxLevel); [Тест] просит
// программу (maidDesktop.soundTest → main.js app:widget-sound-test), и сайт честно говорит, играет ли виджет.
test("громкость: шкала как у виджета, строка только у программы, которая умеет «Тест»", async () => {
  const { volumeLevel, soundTestNote } = await import("../src/screens/Widget.tsx");
  assert.equal(volumeLevel(100), 1, "100 % — как было до настройки");
  assert.equal(volumeLevel(0), 0);
  assert.match(src, /weatherChip: "off", volume: 50,/, "по умолчанию 50 %, как у виджета (решение владельца 01.12.2026)");
  assert.equal(volumeLevel(50), 0.25);
  assert.equal(volumeLevel(150), 2.25);
  assert.equal(volumeLevel(400), 2.25, "выше 150 не бывает");
  const course = readFileSync(new URL("../../desktop/renderer/course.js", import.meta.url), "utf8");
  assert.match(course, /Math\.pow\(Math\.max\(0, Math\.min\(150, Number\.isFinite\(v\) \? v : 50\)\) \/ 100, 2\)/, "та же шкала в виджете");
  assert.match(soundTestNote({ ok: false, reason: "mute" }, 100), /Звуки виджета выключены/);
  assert.match(soundTestNote({ ok: false, reason: "hidden" }, 100), /Виджета нет на экране/);
  assert.match(soundTestNote(null, 100), /перезапустите/);
  assert.match(soundTestNote({ ok: true }, 0), /на нуле/);
  const ok = soundTestNote({ ok: true }, 80);
  for (const w of ["облачко", "отметка", "звоночек", "«ой»", "«Пора»"]) assert.ok(ok.includes(w), `в ответе нет «${w}»`);
  assert.match(src, /\{bridge\.soundTest && <Setting title="Громкость"/, "у прежней программы строки нет");
  assert.match(src, /if \(p!\.mute\) return setHeard\(soundTestNote\(\{ ok: false, reason: "mute" \}/, "звуки выключены — «Тест» не просит программу");
  assert.match(src, /level = p\.mute \? 0 : volumeLevel\(volume\)/, "пример облачка на сайте — на той же громкости");
});
