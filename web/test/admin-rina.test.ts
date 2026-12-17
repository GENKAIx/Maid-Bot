import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { rinaDefaults } from "../../server/src/rina.ts";
import { ADMIN_ACTIONS, ADMIN_LIVE_STAGE, ADMIN_SECTIONS, adminNavGroups, adminSection, type RinaAdminData } from "../src/admin.ts";
import { applyEdit, bodyOf, phrasePreview, phrasesOf, type RinaProblem, type RinaTab } from "../src/rina.ts";
import { Album, EventCard, History, PhraseRow, ProblemList, RinaEditor } from "../src/screens/AdminRina.tsx";
import { sample } from "./rina-sample.ts";

// Редактор Рины (30.11.2026): место в меню, подписи журнала, отрисовка экрана по готовым данным GET /api/admin/rina (без сети):
// вкладки, таблица событий с миниатюрами, карточка правки по виду события, фразы со счётчиком, альбом, полоса черновика.

const noop = () => {};
function data(over: Partial<RinaAdminData> = {}): RinaAdminData {
  const d = sample();
  return {
    draft: { body: bodyOf(d), rev: 3, base_version: 0, updated_at: "2026-11-30T10:00:00Z" },
    published: null, versions: [], defaults: d, problems: [], differs: false, ...over,
  };
}
const page = (tab: RinaTab, over: Partial<RinaAdminData> = {}, start?: { group?: string; sel?: string }) =>
  renderToStaticMarkup(createElement(RinaEditor, { data: data(over), tab, onTab: noop, onReload: noop, start }));

test("редактор Рины: второй пункт группы «Промпты», живой, иконка adm-rina; подписи журнала", () => {
  assert.equal(adminSection("rina"), "rina");
  const s = ADMIN_SECTIONS.find((x) => x.id === "rina")!;
  assert.equal(s.title, "Редактор Рины");
  assert.equal(s.group, "Промпты");
  assert.equal(s.icon, "adm-rina");
  assert.ok(s.stage <= ADMIN_LIVE_STAGE);
  assert.deepEqual(adminNavGroups().find((g) => g.group === "Промпты")!.items.map((x) => x.id), ["prompts", "rina"]);
  assert.ok(readFileSync(new URL("../src/icons.tsx", import.meta.url), "utf8").includes(`"adm-rina":`));
  assert.equal(ADMIN_ACTIONS.rina_publish, "опубликовал набор Рины");
  assert.equal(ADMIN_ACTIONS.rina_restore, "вернул версию Рины в черновик");
  const admin = readFileSync(new URL("../src/screens/Admin.tsx", import.meta.url), "utf8");
  assert.match(admin, /lazy\(\(\) => import\("\.\/AdminRina"\)/, "раздел — своим куском");
});

test("редактор Рины: «Реакции» — вкладки, группы, таблица с миниатюрами /maid/<поза>.webp; без эмодзи в разметке", () => {
  const first = page("reactions");
  assert.ok(first.includes("Спит") && first.includes("/maid/snooze.webp") && first.includes(">основа<"), "сначала — первая группа «Основа»");
  assert.ok(!first.includes("Задача выполнена"));
  const html = page("reactions", {}, { group: "tasks", sel: "task_done" });
  assert.ok(html.includes('aria-label="Правка: Задача выполнена"'), "выбранное событие — карточкой справа");
  for (const want of ["Реакции", "Фразы", "Альбом", "Основа", "Задачи", "Сама по себе", "Задача выполнена", "Забыла", "/maid/surprised.webp", "/maid/happy.webp",
    "1.3 → 4.5", "по картинке", "Поиск по названию", "с новой версии программы"]) {
    assert.ok(html.includes(want), `нет «${want}»`);
  }
  assert.ok(!html.includes("Пьёт чай"), "событие другой группы не показано");
  assert.ok(html.includes('aria-current="page"'), "выбранная вкладка помечена");
  assert.ok(!/\p{Extended_Pictographic}/u.test(html), "эмодзи в разметке админки нет (решение 6)");
  assert.ok(!html.includes("Звуки") && !html.includes("Настроения бота"), "вкладок «Звуки» и «Настроения бота» в этом этапе нет");
});

test("редактор Рины: полоса черновика — совпадает / отличается, проверка со счётом, публикация и сброс", () => {
  const same = page("reactions");
  assert.ok(same.includes("Черновик совпадает с опубликованным"));
  assert.ok(same.includes("Действует как в коде (v0)"));
  assert.match(same, /<button class="adm-btn small primary" disabled="">Опубликовать…<\/button>/, "нечего публиковать — кнопка выключена");
  assert.match(same, /disabled="" title="Вернуть в черновик действующую версию">Сбросить черновик/);
  const problems: RinaProblem[] = [
    { level: "red", path: "events.task_done.steps.0.sec", text: "секунды вне 0.5…1800" },
    { level: "yellow", path: "phrases.poke.1.t", text: "длиннее 90 знаков" },
  ];
  const diff = page("reactions", { differs: true, problems, published: { version: 4, tag: "4:abc", at: "2026-11-29T10:00:00Z" } }, { group: "tasks" });
  assert.ok(diff.includes("Черновик отличается от опубликованного"));
  assert.ok(diff.includes("Действует v4 от"));
  assert.match(diff, /Проверка<span class="adm-re-n bad">1<\/span><span class="adm-re-n warn">1<\/span>/);
  assert.match(diff, /<button class="adm-btn small primary">Опубликовать…<\/button>/);
  assert.ok(diff.includes('<span class="adm-al-st bad">ошибка</span>'), "у события с красной проблемой — пометка в таблице");
});

test("редактор Рины: «Проверка» — красное первым, место по-человечески; «История» — версии и «как в коде»", () => {
  const d = sample();
  const list = renderToStaticMarkup(createElement(ProblemList, { def: d, onPlace: noop, problems: [
    { level: "yellow", path: "phrases.poke.1.t", text: "длиннее 90 знаков" },
    { level: "red", path: "events.bg_tea.chance", text: "шанс вне 0…1" },
    { level: "yellow", path: "groups.tasks", text: "в группе выключены все события" },
  ] }));
  assert.ok(list.indexOf("Пьёт чай") < list.indexOf("Тычок по голове, фраза 2"), "красное — сверху");
  assert.ok(list.includes("нельзя") && list.includes("замечание"));
  assert.match(list, /<button class="adm-re-prob yellow" disabled="">/, "проблема без места — не ссылка");
  assert.ok(renderToStaticMarkup(createElement(ProblemList, { def: d, onPlace: noop, problems: [] })).includes("Проблем нет"));
  const hist = renderToStaticMarkup(createElement(History, { current: 2, busy: false, onRestore: noop, versions: [
    { version: 2, at: "2026-11-30T09:00:00Z", reason: "вернули чай", source: "restore", from_version: 1 },
    { version: 1, at: "2026-11-29T09:00:00Z", reason: "<b>тише</b>", source: "publish", from_version: null },
  ] }));
  for (const want of ["v2", "v1", "как в коде (v0)", "возврат v1", "публикация", "набор из программы", "действует", "Вернуть в черновик"]) assert.ok(hist.includes(want), `нет «${want}»`);
  assert.ok(hist.includes("&lt;b&gt;тише&lt;/b&gt;") && !hist.includes("<b>тише</b>"), "причина экранирована");
  assert.equal(hist.match(/Вернуть в черновик/g)!.length, 3, "у каждой версии и у «как в коде»");
});

test("редактор Рины: карточка события по виду — react (шаги, сек, звук, шанс), base (только картинки), bubble, fixed sec", () => {
  const d = sample();
  const card = (id: string, changed = false) => renderToStaticMarkup(createElement(EventCard, {
    id, meta: d.meta.events[id], ev: d.events[id], def: d, pubEv: d.events[id], changed, problems: [], edit: noop, locked: false, onClose: noop,
  }));
  const react = card("task_done", true);
  for (const want of ["Сначала · шаг 1", "Потом · шаг 2", "Держать", "Звук", "файл «ding»", "Добавить шаг «потом»", "Убрать шаг", "Включено", "изменено", "Вернуть как опубликовано", "widget.js: doneMood"]) {
    assert.ok(react.includes(want), `react: нет «${want}»`);
  }
  assert.ok(!react.includes("% за проверку"), "шанса у этого события нет");
  const tea = card("bg_tea");
  assert.ok(tea.includes("% за проверку") && tea.includes('value="10"'), "шанс 0.1 — 10 %");
  const base = card("sleep");
  assert.ok(base.includes("Основа") && base.includes("50%"), "основа: два варианта 50/50");
  assert.ok(!base.includes("Держать") && !base.includes("Звук") && !base.includes("Включено"), "у основы — только картинки");
  const bubble = card("reply_hi");
  assert.ok(bubble.includes("Включено") && !bubble.includes("Держать") && !bubble.includes("Добавить шаг"), "облачко: картинка и вкл.");
  const forget = card("forget");
  assert.ok(forget.includes("один показ") && !forget.includes("Держать"), "fixed sec");
  const off = renderToStaticMarkup(createElement(EventCard, {
    id: "task_done", meta: d.meta.events.task_done, ev: { ...d.events.task_done, on: false }, def: d, changed: false, problems: [{ level: "red", path: "events.task_done.sound", text: "неверный звук" }],
    edit: noop, locked: false, onClose: noop,
  }));
  assert.ok(off.includes("Выключено — Рина на это событие не реагирует"));
  assert.ok(off.includes("неверный звук"), "проблема события — в карточке");
});

test("редактор Рины: «Фразы» — наборы, подстановки, фраза со счётчиком знаков (90 — жёлтое, 200 — красное), часы и день", () => {
  const html = page("phrases");
  assert.equal(html.match(/aria-label="Предпросмотр фразы"/g)?.length, 1);
  assert.equal(html.match(/aria-controls="adm-re-preview"/g)?.length, 3);
  assert.ok(html.includes("Повторить") && html.includes("В облачке"));
  assert.ok(!html.includes("<iframe"), "до получения пропуска виджет не загружается");
  for (const want of ["Тычок по голове", "Вечер: что осталось", "щелчок по Рине", "Добавить фразу", "[ой]Ой[/]!", "Привет-привет!", "Слово «хозяин»"]) {
    assert.ok(html.includes(want), `нет «${want}»`);
  }
  const row = (t: string, extra = {}) => renderToStaticMarkup(createElement(PhraseRow, {
    i: 0, ph: { t, ...extra }, poses: sample().meta.poses, focus: false, locked: false, only: false, problems: [], onPatch: noop, onDel: noop,
  }));
  assert.match(row("[ой]Ой[/]!"), /adm-re-cnt ok"[^>]*>3 \/ 90</);
  assert.match(row("я".repeat(95)), /adm-re-cnt yellow"[^>]*>95 /);
  assert.match(row("я".repeat(201)), /adm-re-cnt red"[^>]*>201 /);
  const timed = row("Доброе утро! Чаю?", { m: "tea", h: [5, 11], day: "good" });
  assert.ok(timed.includes('value="5"') && timed.includes('value="11"') && timed.includes("/maid/tea.webp"));
  assert.match(timed, /<option value="good" selected="">хороший<\/option>/);
  const only = renderToStaticMarkup(createElement(PhraseRow, {
    i: 0, ph: { t: "<script>x</script>" }, poses: [], focus: false, locked: false, only: true, problems: [], onPatch: noop, onDel: noop,
  }));
  assert.ok(only.includes("Последнюю фразу набора не убрать"));
  assert.ok(!only.includes("<script>x"), "текст фразы экранирован");
  const vars = page("phrases", {});
  assert.ok(!vars.includes("{n}"), "у «Тычка» подстановок нет");
});

test("редактор Рины: в старом черновике доступна дневная дремота, в предпросмотре видны правки текста и позы", () => {
  const def = rinaDefaults();
  const old = { ...data().draft, body: { v: 1, events: {}, phrases: { back: [{ t: "Привет!" }] } } };
  // Вкладка открывает первый набор. Для проверки выбираем дремоту из настоящего набора сервера.
  const html = page("phrases", { draft: old, defaults: { ...def, meta: { ...def.meta, phrases: { napJoke: def.meta.phrases.napJoke } } } });
  assert.ok(html.includes("Дневная дремота") && html.includes("Я просто прикрыла глаза на пару минут…"));
  assert.ok(html.includes("/maid/shy.webp") && html.includes("В облачке"));
  const patch = { t: "[шёпот]Тсс[/]…", m: "shh" };
  const edited = applyEdit(old.body, { op: "phrase", key: "napJoke", i: 0, patch }, def);
  const ph = phrasesOf(edited, def, "napJoke")[0];
  assert.deepEqual(phrasePreview(edited, def, "napJoke", ph), {
    kind: "say", text: patch.t, own: true, mood: "shh", emotion: "neutral", pin: true,
  });
  assert.deepEqual(edited.phrases.back, old.body.phrases.back);
  assert.ok(!("napJoke" in old.body.phrases));
});

test("Фразы → Напоминания: редактор старого набора показывает все сценарии, правки и кнопку в облачке", () => {
  const def = rinaDefaults();
  const old = { ...data().draft, body: { v: 1, events: {}, phrases: { back: [{ t: "Привет!" }] } } };
  const html = page("phrases", { draft: old, defaults: def });
  assert.ok(html.includes(">Напоминания</button>"));
  const reminders = ["softHabitTime", "softHabitTimeTy", "softHabit", "softTask", "softTasks", "softTaskPast", "softYesterday", "softGroup", "softGroupYesterday"];
  for (const key of [...reminders, "softAck", "softReply", "softThanks"]) {
    assert.ok(html.includes(def.meta.phrases[key].title), key);
    const updated = applyEdit(old.body, { op: "phrase-add", key }, def);
    assert.equal(updated.phrases[key].length, def.phrases[key].length + 1);
    assert.deepEqual(updated.phrases.back, old.body.phrases.back);
  }
  const draft = applyEdit(old.body, { op: "phrase", key: "softAck", i: 0, patch: { t: "Благодарю" } }, def);
  assert.deepEqual(Object.keys(old.body.phrases), ["back"]);
  const preview = (key: string) => phrasePreview(draft, def, key, phrasesOf(draft, def, key)[0]);
  for (const key of reminders) {
    const speech = preview(key);
    assert.equal(speech.ack, "Благодарю");
    assert.equal(speech.mood, "remind");
    assert.ok(!/[{}]/.test(speech.text));
    if (key.startsWith("softGroup")) {
      assert.equal(speech.label, "Утро");
      assert.match(speech.text, /\nУмыться\nКрем для рук$/);
    } else if (key === "softTasks") {
      assert.equal(speech.label, "Задачи");
      assert.match(speech.text, /\nЗабрать заказ\nКупить чай$/);
    } else assert.equal(speech.label, key.startsWith("softTask") ? "Задача" : "Привычка");
  }
  const tasks = phrasePreview(draft, def, "softTasks", { t: "Дела на [маркер]сегодня[/]." });
  assert.equal(tasks.own, true);
  assert.equal(tasks.text, "Дела на [маркер]сегодня[/].\nЗабрать заказ\nКупить чай");
  assert.equal(phrasePreview(draft, def, "softTasks", { t: "" }).text, "");
  const marked = phrasePreview(draft, def, "softHabitTime", { t: "В {time} [маркер]{title}[/]." });
  assert.equal(marked.own, true);
  assert.equal(marked.text, "В 20:00 [маркер]Плавание[/].");
  assert.equal(preview("softAck").ack, "Благодарю");
  assert.equal(preview("softAck").text, preview("softHabitTime").text);
  assert.equal(phrasePreview(draft, def, "softAck", { t: "" }).text, "");
  for (const key of ["softReply", "softThanks"]) {
    const reply = phrasePreview(draft, def, key, { t: "[дыхание]Ура[/]!", m: "happy" });
    assert.equal(reply.ack, undefined);
    assert.equal(reply.label, undefined);
    assert.equal(reply.mood, "happy");
    assert.equal(reply.own, true);
  }
  const selected = (key: string) => page("phrases", { draft: old, defaults: { ...def, meta: { ...def.meta, phrases: { [key]: def.meta.phrases[key] } } } });
  const timed = selected("softHabitTime");
  assert.ok(timed.includes("В каждую фразу добавьте") && timed.includes("[маркер]{title}[/]"));
  const ack = selected("softAck");
  assert.match(ack, /adm-re-cnt ok"[^>]*>\d+ \/ 16</);
  assert.ok(!ack.includes("Разметка слов") && !ack.includes("Жёлтым маркером"));
});

test("редактор Рины: «Альбом» — 52 позы, где используется каждая (события и фразы черновика)", () => {
  const d = sample();
  const draft = applyEdit(bodyOf(d), { op: "pic", id: "bg_tea", step: 0, pic: 0, name: "bow" }, d);
  const html = renderToStaticMarkup(createElement(Album, { def: d, draft, onPlace: noop }));
  assert.equal(html.match(/class="adm-re-pose( none)?"/g)!.length, 52);
  assert.ok(html.includes("Кланяется") && html.includes("Пьёт чай"));
  assert.ok(html.includes('src="/maid/clipboard-3.webp"') && html.includes("<b>Список проверен</b>"));
  assert.ok(html.includes("Нигде не используется"));
  assert.match(html, /Тычок по голове<\/a> <span class="adm-num adm-muted">×1/);
  const tab = page("album");
  assert.equal(tab.match(/class="adm-re-pose( none)?"/g)!.length, 52, "вкладка «Альбом» рисует альбом");
});
