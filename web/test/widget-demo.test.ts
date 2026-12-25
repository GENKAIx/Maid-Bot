import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DemoView, STAGE } from "../src/widgetdemo/DemoView.tsx";
import { CARD_KIND, DEMOS, DEMO_KEYS } from "../src/widgetdemo/demos.ts";
import { applyStep, baseState, finalState, play, script, typeMs, type DemoState } from "../src/widgetdemo/engine.ts";
import { changeGroup, exampleGroup } from "../src/widgetdemo/group.ts";
import { GroupIcon, GroupIconPicker } from "../src/GroupIcon.tsx";
import { GROUP_ICONS } from "../../server/src/groupicons.ts";
import { GroupRow, HabitTime, LaterHabits, MiniWidget, PlanRows } from "../src/widgetdemo/parts.tsx";
import { collapseDelay, WidgetSection } from "../src/widgetdemo/WidgetSection.tsx";
import { TaskLists } from "../src/widgetdemo/TaskLists.tsx";
import { exampleTaskGroups } from "../src/widgetdemo/taskGroups.ts";

// Живая копия виджета на экране «Возможности» (вариант В, 07.12.2026; web/src/widgetdemo): 46 сценариев играет движок шагов
// без DOM, рисует DemoView. Копия обязана совпадать с настоящим виджетом — полоска опыта и «ур. N» стоят в шапке под часами.

const KEYS = ["words0", "words1", "words3", "words4", "words5", "words6", "words8", "words10", "tasks0", "tasks1", "tasks2", "tasks3", "tasks5", "tasks6", "tasks10", "tasks11", "tasks12",
  "plans0", "plans1", "plans3", "plans4", "plans5", "plans6", "plans7", "habits0", "habits1", "habits2", "habits3", "habits4", "habits7", "habits8", "habits10",
  "diary0", "diary1", "diary2", "diary4", "stats1", "stats2", "stats3", "stats4", "stats8", "rina0", "rina7", "rina8", "channels0", "channels1"];
const dir = new URL("../src/widgetdemo/", import.meta.url);
const read = (f: string) => readFileSync(new URL(f, dir), "utf8");
const html = (s: DemoState, solo = false, still = true) => renderToStaticMarkup(createElement(DemoView, { s, solo, still, alarm: "alarm.png" }));
const task = (s: DemoState, t: string) => s.tasks.find((x) => x.t === t);

test("сценариев 46, ключи — как в макете; у сценария «фраза → ответ» есть фраза и ответ", () => {
  assert.deepEqual(DEMO_KEYS, KEYS);
  assert.equal(Object.keys(DEMOS).length, 46);
  for (const k of KEYS) {
    const d = DEMOS[k];
    if (!d.sc) assert.ok(d.say && d.rep, `${k}: нет фразы или ответа`);
    if (d.say) assert.ok(!/[A-ZА-ЯЁ]$/.test(d.say) && d.say.trim() === d.say, `${k}: фраза с пробелами по краям`);
  }
  assert.equal(DEMOS.tasks0.say, "купить хлеб");
  assert.equal(DEMOS.words0.say, "завтра в 15 врач, купить хлеб, спал 7 часов");
  assert.equal(DEMOS.stats8.say, "сколько я играл на этой неделе?");
});

test("голос в свёрнутом виджете — микрофон, запись, отправка и ответ без разворота", () => {
  const { start, steps } = script("words10");
  let state = start;
  const seconds = new Set<number>();
  const clicks: boolean[] = [];
  assert.ok(start.folded);
  for (const step of steps) {
    const prev = state;
    state = applyStep(state, step);
    assert.ok(state.folded);
    if (state.click && state.click.n !== prev.click?.n) {
      assert.equal(state.cur?.k, "mini:mic");
      clicks.push(state.rec);
    }
    if (state.rec) seconds.add(state.miniVoiceSeconds!);
    for (const solo of [false, true]) {
      const view = html(state, solo);
      assert.match(view, /class="wv-mini".*class="wd-mini-ask".*data-k="mini:mic"/);
      if (state.rec) assert.match(view, /wd-mini-ask.*wd-rec-trash.*wd-rec-dot.*wd-wave.*mini:mic.*M12 19V5/);
      else assert.doesNotMatch(view, /wd-rec-trash/);
    }
  }
  assert.deepEqual(clicks, [true, false]);
  assert.deepEqual([...seconds], [0, 1, 2]);
  const end = finalState("words10");
  assert.equal(end.bubble?.heard, "забрать заказ");
  assert.equal(end.bubble?.cards?.[0].title, "Забрать заказ");
  assert.ok(end.folded && !end.rec && task(end, "Забрать заказ"));
  assert.doesNotMatch(html(finalState("words1")), /wd-mini-ask/);
});

test("вариант В: плюс на линии открывает другие дни, счётчик и подсветка учитывают только сегодняшние привычки", () => {
  const { start, steps } = script("habits7");
  let state = start;
  const folded = html(start);
  assert.match(folded, /class="wv-group-body" aria-hidden="true"/);
  assert.doesNotMatch(folded.match(/<li class="wv-grow.*?<\/li>/)?.[0] ?? "", /\d{1,2}:\d{2}/);
  const seen = new Set<string>();
  for (const step of steps) {
    state = applyStep(state, step);
    if (!state.group?.open) continue;
    const n = state.group.rows.filter((h) => h.done).length;
    const key = `${n}/${state.group.laterOpen}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const view = html(state);
    const head = view.match(/<li class="wv-grow.*?<\/li>/)?.[0] ?? "";
    assert.doesNotMatch(head, /\d{1,2}:\d{2}/, "время появляется только в самих привычках");
    assert.match(view, /Растяжка<\/span><span class="wv-mtm">21:30<\/span>/);
    assert.match(view, /Дневник<\/span><span class="wv-mtm">21:40<\/span>/);
    assert.match(view, /План на завтра<\/span><\/li>/, "у шага без времени нет прочерка");
    assert.ok(head.includes(`<b>Вечер</b><span class="wv-flame"><i>🔥</i><span>${n === 3 ? 6 : 5}</span>`));
    assert.equal(view.match(/class="wv-next-strip"/g)?.length ?? 0, n < 3 ? 1 : 0, "одна скользящая подсветка до последней отметки");
    assert.equal(head.match(/<i(?: data-filled="true")?><\/i>/g)?.length ?? 0, n < 3 ? 3 : 0);
    assert.equal(head.match(/data-filled="true"/g)?.length ?? 0, n < 3 ? n : 0);
    assert.equal(head.includes('class="wv-gmeta done"><svg'), n === 3);
    assert.ok(view.includes(`>${n + 1}/4</span></h4>`));
    const next = [...view.matchAll(/data-k="gmem:([^"]+)" data-next="true"/g)].map((m) => m[1]);
    assert.deepEqual(next, n === 1 ? ["Дневник"] : n === 2 ? ["План на завтра"] : []);
    const later = view.match(/<li class="wv-mem wv-later".*?<\/li>/g) ?? [];
    assert.match(view, /class="wv-switch" data-k="group:later"/);
    if (!state.group.laterOpen) {
      assert.match(view, /Ещё 2 в другие дни/);
      assert.equal(later.length, 0);
      assert.doesNotMatch(view, /Пилинг|Маска для лица/);
      continue;
    }
    assert.match(view, /Скрыть другие дни/);
    assert.equal(later.length, 2);
    assert.match(later[0], /wv-dot.*Маска для лица.*wv-when">Завтра 21:45<\/span>/);
    assert.match(later[1], /wv-dot.*Пилинг.*wv-when">Ср, 9 дек<\/span>/);
    assert.doesNotMatch(later.join(""), /wv-mark|data-next|:mark/);
  }
  assert.deepEqual([...seen], ["1/false", "1/true", "2/true", "3/true"]);
});

test("без группы одна привычка на другой день видна сразу, две открываются отдельным плюсом", () => {
  const rows = exampleGroup().later;
  const preview = (n: number, group?: string) => renderToStaticMarkup(createElement(LaterHabits, {
    items: rows.slice(0, n), open: false, group, onToggle: () => {},
  }));
  assert.equal(preview(0), "");
  assert.match(preview(1), /Маска для лица.*Завтра 21:45/);
  assert.doesNotMatch(preview(1), /button|wv-switch|wv-mark|wv-free-days/);
  assert.match(preview(1, "Вечер"), /group:later.*Ещё 1 в другие дни · Вечер/);
  assert.match(preview(2), /habits:later.*Ещё 2 в другие дни · Без группы.*aria-expanded="false"/);
  const { start } = script("habits10");
  const end = finalState("habits10");
  assert.match(html(start), /Ещё 2 в другие дни.*wv-free-days" aria-hidden="true"/);
  assert.match(html(end), /Скрыть другие дни.*wv-free-days" aria-hidden="false".*Плавание.*Завтра 20:00.*Пылесосить.*Ср, 9 дек/);
  for (const state of [start, end]) assert.match(html(state), /Привычки<span[^>]*>1\/2<\/span>/);
});

test("предпросмотр сверяет часы привычки со временем самого виджета", () => {
  const at = (time?: string) => renderToStaticMarkup(createElement(HabitTime, { time, clock: "10:40" }));
  assert.equal(at(), "");
  assert.equal(at("7:30"), '<span class="wv-mtm past">7:30</span>');
  assert.equal(at("10:40"), '<span class="wv-mtm">10:40</span>');
  assert.equal(at("20:00"), '<span class="wv-mtm">20:00</span>');
});

test("разделы показывают сделано из всех, включая небольшие списки. При уменьшении движения сразу виден итог", () => {
  const s = baseState();
  assert.match(html(s), /Привычки<span>1\/2<\/span>/);
  assert.match(html(s), /Задачи<span>0\/3<\/span>/);
  s.tasks[0].done = true;
  assert.match(html(s), /Задачи<span>1\/3<\/span>/);
  s.tasks.forEach(t => t.done = true);
  const completed = (state: DemoState) => html(state).match(/<h4 [^>]*data-full="true" data-folded="true">.*?<\/h4>/g)?.join("") ?? "";
  assert.match(completed(s), /Задачи<span>3\/3<\/span>/);
  assert.match(completed(finalState("habits7")), /Привычки<span[^>]*>4\/4<\/span>/);
});

test("«Слева» и «Плавно»: шеврон перед названием в обеих копиях, общая длительность раскрытия и сворачивания", () => {
  const demo = html(baseState(), false, false);
  assert.equal(demo.match(/class="wv-section-chevron"/g)?.length, 3);
  assert.match(demo, /<\/svg>Планы<\/h4>/);
  assert.doesNotMatch(demo, /▾|<button[^>]+aria-expanded=/);
  for (const kind of ["habits", "tasks"] as const) {
    const section = renderToStaticMarkup(createElement(WidgetSection, { kind, done: 0, total: 3, interactive: true, children: "Список" }));
    assert.match(section, /<button [^>]*aria-expanded="true"[^>]*><svg class="wv-section-chevron" aria-hidden="true"[^>]*>.*?<\/svg>(Привычки|Задачи)<span>0\/3<\/span><\/button>/);
    assert.match(section, /aria-controls="([^"]+)".*class="wv-section-body" id="\1" aria-hidden="false"/);
  }
  const css = read("../styles.css");
  assert.match(css, /\.wv-section-head span \{[^}]*margin-left: auto;/);
  assert.match(css, /\.wv-section-chevron \{[^}]*width: 16px; height: 16px; margin-right: 10px;[^}]*transition: transform var\(--section-fold\)/);
  assert.match(css, /--section-fold: 260ms cubic-bezier\(\.333, 0, \.667, 1\)/);
  assert.match(css, /\.wv-section-body \{[^}]*grid-template-rows var\(--section-fold\), opacity var\(--section-fold\)/);
  assert.match(css, /\.wv-section-body\[aria-hidden="true"\] \{ grid-template-rows: 0fr; opacity: 0;/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.wv-section-body, \.wv-section-chevron \{ transition: none;/);
});

test("папка меняет вид при раскрытии, справа один отрезок на привычку", () => {
  const demo = html(script("habits7").start);
  const example = renderToStaticMarkup(createElement(GroupRow, {
    g: { ...exampleGroup(), open: true, done: 1, total: 3 }, onAction: () => {},
  }));
  const folder = demo.match(/<svg class="group-icon".*?<\/svg>/)?.[0];
  assert.ok(folder && !example.includes(folder));
  for (const view of [demo, example]) {
    const header = view.match(/<li class="wv-grow[^"]*"[^>]*>(.*?)<\/li>/)?.[1] ?? "";
    assert.match(header, /^<svg class="group-icon" data-icon="folder".*?<\/svg><span class="t"><b>Вечер<\/b>/);
    assert.match(header, /<span class="wv-gmeta"><span class="wv-steps" role="img" aria-label="Выполнено 1 из 3">/);
    assert.doesNotMatch(header, /1\/3/);
  }
  const css = read("../styles.css");
  assert.doesNotMatch(css, /\.wv-grow::before|\.wv-grow \.t[^{]*\{[^}]*(?:nowrap|ellipsis)/);
  assert.match(css, /\.wv-list li\.wv-grow \{[^}]*min-height: 24px; padding: 2px 0;/);
  assert.match(css, /\.wv-grow \.group-icon \{ color: var\(--group-color\)/);
  assert.match(css, /\.wv-gmeta \{ margin-left: auto;/);
});

test("при пороге галочка не скрывает оставшиеся шаги, при полном выполнении остаётся только галочка", () => {
  const view = (done: number) => renderToStaticMarkup(createElement(GroupRow, {
    g: { ...exampleGroup(), icon: "moon", done, total: 3, need: 2 }
  }));
  assert.match(view(2), /data-icon="moon".*wv-gmeta done"><svg.*wv-steps.*Выполнено 2 из 3/);
  assert.match(view(3), /wv-gmeta done"><svg/);
  assert.doesNotMatch(view(3), /wv-steps/);
});

test("единый набор значков, неизвестные и отсутствующие дают папку", () => {
  const icon = (icon?: string) => renderToStaticMarkup(createElement(GroupIcon, { icon }));
  assert.equal(icon(), icon("folder"));
  assert.equal(icon("toString"), icon("folder"));
  assert.equal(icon("нет"), icon("folder"));
  const picker = renderToStaticMarkup(createElement(GroupIconPicker, { icon: "star", onChange() {} }));
  assert.equal(picker.match(/<button/g)?.length, 16);
  assert.deepEqual([...picker.matchAll(/data-icon="([^"]+)"/g)].map(m => m[1]), [...GROUP_ICONS]);
  assert.equal(picker.match(/aria-pressed="true"/g)?.length, 1);
  assert.match(picker, /aria-pressed="true"[^>]*><svg class="group-icon" data-icon="star"/);
});

test("раздел сворачивается по последней отметке с учётом анимации группы, а не при опросе, удалении или отмене", () => {
  const before = { done: 2, total: 3 }, full = { done: 3, total: 3 };
  assert.equal(collapseDelay("habits", before, full, false), 880);
  assert.equal(collapseDelay("habits", before, full, true), 1320);
  assert.equal(collapseDelay("tasks", before, full, false), 1170);
  assert.equal(collapseDelay("habits", full, full, false), null);
  assert.equal(collapseDelay("tasks", before, { done: 2, total: 2 }, false), null);
  assert.equal(collapseDelay("habits", full, before, false), null);
});

test("галочка у счётчика только после последнего шага дня, через 800 мс начинается сворачивание", () => {
  const { start, steps } = script("habits7");
  let state = start, at = -1, foldedAt = -1;
  assert.equal(state.group?.celebrating, false);
  for (const step of steps) {
    const prev = state.group!;
    state = applyStep(state, step);
    const g = state.group!;
    if (!prev.celebrating && g.celebrating) {
      assert.equal(at, -1);
      at = step.at;
      assert.ok(g.open && g.laterOpen && g.rows.every((h) => h.done));
      assert.match(html(state), /wv-grow open celebrate/);
    }
    if (prev.open && !g.open) {
      foldedAt = step.at;
      assert.equal(g.celebrating, false);
      assert.match(html(state), /class="wv-group-body" aria-hidden="true"/);
      assert.equal(state.cur, null);
    }
  }
  assert.ok(at > 0);
  assert.equal(foldedAt - at, 800);
  assert.equal(state.group?.open, false);
  assert.doesNotMatch(html(state), /wv-grow open|celebrate|wv-group-action/);
});

test("настройки виджета: повторное открытие, отмена и «Другие дни» останавливают автосворачивание", () => {
  const start = exampleGroup();
  const open = changeGroup(start, "fold");
  const preview = renderToStaticMarkup(createElement(GroupRow, {
    g: { ...open, done: 1, total: 3 }, onAction: () => {},
  }));
  assert.match(preview, /<button type="button" class="wv-group-action" aria-expanded="true" aria-label="Вечер, сделано 1 из 3"/);
  assert.equal(preview.match(/aria-pressed=/g)?.length, 3);
  assert.equal(changeGroup(open, { mark: "Пилинг" }), open, "будущая привычка не отмечается");
  const partial = changeGroup(open, { mark: "Дневник" });
  assert.equal(partial.celebrating, false);
  const full = changeGroup(partial, { mark: "План на завтра" });
  assert.ok(full.open && full.celebrating);
  assert.equal(full.streak, 6);
  const undone = changeGroup(full, { mark: "Дневник" });
  assert.equal(undone.streak, 5);
  const reopened = changeGroup(changeGroup(full, "fold"), "fold");
  const checkedLater = changeGroup(full, "later");
  for (const g of [undone, reopened, checkedLater]) {
    assert.ok(g.open && !g.celebrating);
    assert.equal(changeGroup(g, "finish"), g, "запоздалый таймер ничего не меняет");
  }
  assert.deepEqual(start, exampleGroup(), "отметки принадлежат только этому примеру");
});

test("цвет ближайшего плана меняется вместе с ним, время каждого плана справа", () => {
  const state = baseState();
  for (const p of [...state.plans]) {
    const out = html(state);
    const rows = out.match(/<div class="wv-row[^>]*>.*?<\/div>/g) ?? [];
    assert.equal(rows.length, state.plans.length);
    assert.ok(rows[0].includes(`style="--c:${p.color}"`));
    assert.ok(rows[0].includes(`>${p.title}</span><em`));
    assert.ok(rows[0].endsWith(`</em></span><b>${p.time}</b></div>`));
    rows.slice(1).forEach((row, i) => {
      assert.doesNotMatch(row, /--c:|wv-hero/);
      assert.ok(row.includes(`>${state.plans[i + 1].title}</span><b>${state.plans[i + 1].time}</b>`));
    });
    state.plans.shift();
  }
  assert.doesNotMatch(html(state), /wv-next/);
  assert.match(html(finalState("habits2")), /wv-course[^>]*title="Пройдено дней курса · 0 из 30".*?0\/30/);
});

test("одно время в обоих размерах: общий отсчёт, свои точки и конец, за группой только следующие дела", () => {
  const { start } = script("channels1");
  assert.match(html(start), /wv-together soon.*через 5 мин · 2 дела/);
  assert.match(html(start, false, false), /wv-join-plans/);
  assert.doesNotMatch(html(start), /wv-join-plans/);
  const end = finalState("channels1");
  assert.doesNotMatch(html(end, false, false), /wv-join-plans/);
  assert.equal(end.folded, true);
  assert.match(html(end), /wv-mini".*Сейчас · 2 дела/);
  const plans = end.plans.map((p, i) => i ? p : { ...p, endTime: "20:10" });
  const both = (clock: string, rows = plans) => [
    renderToStaticMarkup(createElement(PlanRows, { clock, plans: rows, sub: "сейчас", now: true })),
    renderToStaticMarkup(createElement(MiniWidget, { clock, plans: rows, day: "2026-12-07", habitDone: 1, habitTotal: 2 })),
  ];
  for (const [i, view] of both("20:01").entries()) {
    assert.match(view, /Сейчас · 2 дела<\/span><b>20:00<\/b>/);
    assert.equal(view.match(/20:00/g)?.length, 1);
    assert.match(view, /Созвон с Тимуром<\/span><small>до 20:10<\/small>/);
    assert.equal(view.match(/wv-mini-check/g)?.length ?? 0, i ? 2 : 0);
    assert.match(view, /Отправить макеты/);
    for (const p of plans.slice(0, 2)) assert.ok(view.includes(`background-color:${p.color}`));
    assert.match(view, /Прогулка с собакой.*Читать книгу/);
    assert.doesNotMatch(view, /wv-hero|wv-mini-current|class="nearest"/);
    if (i) {
      assert.match(view, /1 из 6/);
      assert.doesNotMatch(view.split("wv-mini-plans")[1], /Тимуром|макеты/);
    }
  }
  for (const view of both("19:00")) assert.match(view, /через 1 ч · 2 дела/);
  for (const view of both("18:59")) assert.doesNotMatch(view, /wv-together/);
  for (const view of both("20:10")) {
    assert.doesNotMatch(view, /wv-together|Тимуром/);
    assert.match(view, /(?:wv-hero|wv-mini-current).*Отправить макеты/);
  }
  for (const view of both("20:00", [{ ...plans[0], done: true }, ...plans.slice(1)])) assert.doesNotMatch(view, /wv-together|Тимуром/);
  for (const view of both("20:00", [{ ...plans[0], time: "19:50" }, ...plans.slice(1)])) assert.doesNotMatch(view, /wv-together/);
  const overlap = [{ ...plans[0], time: "19:00", endTime: "21:00", title: "Тренировка" }, ...plans];
  const [full, mini] = both("20:01", overlap);
  assert.match(full, /Сейчас · 2 дела.*Отправить макеты.*Тренировка/);
  assert.match(mini, /Сейчас · 2 дела.*Отправить макеты.*Прогулка с собакой.*Читать книгу/);
  assert.doesNotMatch(mini, /Тренировка/);
  for (const view of both("19:55", overlap)) assert.doesNotMatch(view, /wv-together/);
  const five = Array.from({ length: 5 }, (_, i) => ({ ...plans[1], title: `План ${i + 1}` }));
  for (const view of both("19:55", five)) {
    assert.match(view, /через 5 мин · 5 дел/);
    assert.equal(view.match(/wv-together-row/g)?.length, 3);
    assert.match(view, /aria-expanded="false">\+ Ещё 2 дела/);
    assert.doesNotMatch(view, /План 4|План 5|wv-mini-plans/);
  }
});

test("полное название ближайшего плана переносится, отсчёт остаётся под ним", () => {
  const state = baseState();
  const title = "Сделать анимацию с Риной для " + "оченьдлинногопроекта".repeat(3);
  state.plans[0].title = title;
  assert.ok(html(state).includes(`>${title}</span><em>через 50 мин</em></span><b>11:30</b>`));
  const site = read("../styles.css");
  assert.match(site, /\.wv-row \{[^}]*grid-template-columns: 20px minmax\(0, 1fr\) max-content;/);
  assert.doesNotMatch(site, /\.wv-row\.wv-hero \{[^}]*grid-template-columns/);
  assert.match(site, /\.wv-hero > span > span \{[^}]*white-space: normal; overflow-wrap: anywhere;/);
  assert.doesNotMatch(site, /\.wv-hero > span(?: > span)? \{[^}]*(?:ellipsis|line-clamp|overflow: hidden)/);
});

test("каждый сценарий проигрывается до конца и рисуется на каждом шаге — в широком и узком виде", () => {
  for (const k of KEYS) {
    const sc = script(k);
    assert.ok(sc.steps.length > 3 && sc.total > 1000, `${k}: сценарий пустой`);
    let s = sc.start, prev = -1;
    assert.ok(html(s).includes("wv-head"), k);
    for (const [i, step] of sc.steps.entries()) {
      assert.ok(step.at >= prev, `${k}: шаги не по времени`);
      prev = step.at;
      const next = applyStep(s, step);
      assert.notEqual(next, s, `${k}: шаг правит прежнее состояние`);
      s = next;
      // Рисуем не каждый шаг печати (их сотни), а каждый пятый и последний — исключений быть не должно.
      if (i % 5 === 0 || i === sc.steps.length - 1) { html(s); html(s, true); }
    }
    assert.equal(s.cur, null, `${k}: курсор остался на экране`);
    assert.equal(s.xp.fly, null, `${k}: «+N ✦» не долетел`);
    assert.equal(s.xp.tag, null, `${k}: метка уровня не вернулась к «ур. N»`);
    assert.equal(s.input, "", `${k}: в строке ввода остался текст`);
    assert.equal(s.menu, null, `${k}: меню осталось открытым`);
    const end = finalState(k);
    assert.deepEqual({ tasks: end.tasks, habits: end.habits, plans: end.plans, clock: end.clock }, { tasks: s.tasks, habits: s.habits, plans: s.plans, clock: s.clock });
    assert.ok(html(end).length > 2000 && html(end, true).length > 2000);
  }
  // Спокойный вид: без шагов, с короткой репликой.
  const idle = script(null);
  assert.equal(idle.steps.length, 0);
  assert.match(idle.start.bubble?.text ?? "", /Сегодня четыре плана/);
  assert.ok(html(idle.start).includes("wd-bubble"));
  assert.equal(script("нет такого").steps.length, 0);
});

test("итог ключевых сценариев: списки меняются как в примере", () => {
  const base = baseState();
  assert.deepEqual(base.tasks.map((t) => t.t), ["Оплатить свет", "Записаться к стоматологу", "Помыть окна"]);
  // tasks0 — новая задача сверху; tasks1 — со сроком.
  assert.deepEqual(finalState("tasks0").tasks.map((t) => t.t), ["Купить хлеб", ...base.tasks.map((t) => t.t)]);
  assert.equal(finalState("tasks1").tasks[0].due, "пт");
  // tasks2 — задача была в списке до примера, отмечена и ушла вниз; опыт вырос на 10.
  assert.ok(task(script("tasks2").start, "Купить хлеб") && !task(script("tasks2").start, "Купить хлеб")?.done);
  const t2 = finalState("tasks2");
  assert.equal(t2.tasks.at(-1)?.t, "Купить хлеб");
  assert.equal(t2.tasks.at(-1)?.done, true);
  assert.ok(t2.xp.pct > base.xp.pct);
  // tasks3 и tasks5 — новый срок.
  assert.equal(task(finalState("tasks3"), "Сдать отчёт")?.due, "пн");
  assert.equal(task(finalState("tasks5"), "Записаться к стоматологу")?.due, "завтра");
  // words5 — «Отменить» убирает записанную задачу; words0 — задача из трёх записей.
  assert.equal(task(finalState("words5"), "Купить хлеб"), undefined);
  assert.equal(finalState("words5").bubble?.text, "Убрала, как будто и не было.");
  assert.ok(task(finalState("words0"), "Купить хлеб"));
  assert.equal(finalState("words0").bubble?.cards?.length, 3);
  // words4 — поправка меняет час в карточке, а текст облачка — на ответ сервера.
  assert.equal(finalState("words4").bubble?.cards?.[0].detail, "завтра в 17:00");
  assert.equal(finalState("words4").bubble?.text, "Поправила.");
  // plans4 — «Созвон» без конца, сдвиг — на час после него: «Стрижка» встала на 15:30.
  const p4 = finalState("plans4").plans.map((p) => `${p.time} ${p.title}`);
  assert.deepEqual(p4, ["11:30 Врач", "14:30 Созвон", "15:30 Стрижка", "16:00 Забрать посылку", "19:00 Йога"]);
  assert.equal(finalState("plans4").bubble?.text, "Сдвинула «Стрижка» на 15:30.");
  // plans5 — «Пора»: часы 11:30, облачко закрыто кнопкой «Ок».
  assert.equal(finalState("plans5").clock, "11:30");
  assert.equal(finalState("plans5").bubble, null);
  // Привычки: новая сверху, отметка словами и кнопкой «Сделано» слева.
  assert.deepEqual(finalState("habits1").habits[0], { t: "Пить воду", need: 8, n: 0, fresh: true });
  assert.equal(finalState("habits3").habits.find((h) => h.t === "Зарядка")?.done, true);
  const after = finalState("habits4");
  assert.equal(after.bubble, null);
  assert.deepEqual(after.habits, script("habits4").start.habits, "«Спасибо» не ставит отметку");
  assert.deepEqual(after.xp, base.xp, "закрытие напоминания не даёт опыта");
  const h8 = finalState("habits8");
  assert.equal(h8.habits.find((h) => h.t === "Чтение")?.done, true);
  assert.deepEqual({ kind: h8.lp?.kind, done: h8.lp?.done }, { kind: "hside", done: true });
  // Левая панель: график веса, «Планы дня» на субботу, на сегодня.
  assert.equal(finalState("stats2").lp?.kind, "weight");
  assert.equal(finalState("plans0").lp?.kind, "sat");
  assert.equal(finalState("rina0").lp?.kind, "tod");
  // channels0 — отметка щелчком и «Планы дня».
  assert.equal(task(finalState("channels0"), "Записаться к стоматологу")?.done, true);
  assert.equal(finalState("channels0").lp?.spot, true);
});

test("по ходу сценария: меню правой кнопки, окно «Повтор», запись голоса", () => {
  const seen = (k: string, f: (s: DemoState) => boolean) => { const sc = script(k); let s = sc.start; for (const st of sc.steps) { s = applyStep(s, st); if (f(s)) return true; } return false; };
  assert.ok(seen("tasks5", (s) => s.menu?.kind === "list" && s.menu.items.some((i) => i !== "hr" && i.text === "↪ Перенести…") && s.click?.rc === true), "меню задачи открывается правой кнопкой");
  assert.ok(seen("plans3", (s) => s.menu?.kind === "repeat" && s.menu.days.join() === "пн,ср"), "в окне «Повтор» выбирается среда");
  assert.ok(seen("words1", (s) => s.rec), "голос: строка ввода пишет");
  assert.ok(seen("tasks6", (s) => s.inbox === 2 && s.lp === null), "у будильника два напоминания");
  assert.ok(seen("tasks0", (s) => s.input === "купить хлеб"), "фраза печатается в строке ввода");
  assert.ok(seen("channels0", (s) => s.xp.fly?.text === "+10 ✦" && s.burst !== null), "отметка: искры и «+10 ✦»");
  assert.ok(typeMs({ text: "Записала.", cards: [{ kind: "task", title: "x" }] }) > typeMs({ text: "Записала." }));
});

// Решение 80: щелчок по ⏰ открывает панель дел слева (desktop/renderer/alarmside.js), а не облачко со списком.
// Решение 82: панель открывается с раскрытым первым рядом, после «сделано» раскрыт следующий — как alFocusFrom в программе.
test("tasks10: два правых щелчка, перенос, оформление и сворачивание без изменения отметок", () => {
  const { start, steps } = script("tasks10");
  assert.doesNotMatch(html(baseState()), /wv-task-group/);
  assert.match(html(start), /Задачи<span>Осталось 3.*Без группы<span[^>]*>2<\/span>.*Дом<span[^>]*>1<\/span>/);
  const clicks: string[] = [], right: string[] = [];
  let state = start;
  for (const step of steps) {
    const prev = state;
    state = applyStep(state, step);
    if (state.cur && state.cur.n !== prev.cur?.n) {
      clicks.push(state.cur.k);
      for (const solo of [false, true]) assert.ok(html(state, solo).includes(`data-k="${state.cur.k}"`), state.cur.k);
    }
    if (state.click?.rc && state.click.n !== prev.click?.n) right.push(state.cur!.k);
    if (state.menu?.kind === "taskGroup") {
      assert.deepEqual(state.taskGroups![1], start.taskGroups![1], "черновик до сохранения");
      assert.match(html(state), /Заливка.*Рамка.*Просто.*Сохранить/);
    }
  }
  assert.deepEqual(clicks, ["task:Купить хлеб", "menu:group", "menu:home", "tg:1", "tg:color:2", "tg:style:outline", "tg:save", "tg:0"]);
  assert.deepEqual(right, ["task:Купить хлеб", "tg:1"]);
  assert.equal(task(state, "Купить хлеб")?.group_id, 1);
  assert.deepEqual(state.tasks.map(t => [t.t, t.done]), start.tasks.map(t => [t.t, t.done]));
  assert.equal(state.taskGroups![0].folded, true);
  assert.equal(state.taskGroups![1].style, "outline");
  assert.equal(state.taskGroups![1].color, 2);
  assert.match(html(finalState("tasks10")), /Без группы<span[^>]*>1<\/span>.*Дом<span[^>]*>2<\/span>.*Купить хлеб.*Оплатить свет.*Помыть окна/);
});

test("tasks11: просьба переносит существующую задачу после ответа Рины и сохраняет остальные строки", () => {
  const { start, steps } = script("tasks11");
  assert.match(html(start), /Подарки<span[^>]*>1<\/span>.*Без группы<span[^>]*>3<\/span>.*Купить чай/);
  const phrase = "Перенеси купить чай в группу Подарки";
  const reply = "Готово! «Купить чай» теперь в группе «Подарки».";
  const frames = steps.reduce((f, step) => [...f, applyStep(f[f.length - 1], step)], [start]);
  const asked = frames.findIndex(s => s.input === phrase);
  const answered = frames.findIndex(s => s.bubble?.text === reply);
  const moved = frames.findIndex(s => s.movedTask === "Купить чай");
  assert.ok(asked > 0 && asked < answered && answered < moved);
  assert.ok(frames.slice(0, moved).every(s => !task(s, "Купить чай")?.group_id));
  const end = finalState("tasks11");
  assert.deepEqual(end.tasks, start.tasks.map(t => t.t === "Купить чай" ? { ...t, group_id: 1 } : t));
  for (const solo of [false, true]) {
    assert.match(html(end, solo), /Подарки<span[^>]*>2<\/span>.*Выбрать открытку.*Купить чай.*Без группы<span[^>]*>2<\/span>/);
    assert.doesNotMatch(html(end, solo), /wd-tg-flight/);
  }
});

test("tasks12: по одной фразе новая задача сразу попадает в существующую группу со значком подарка", () => {
  const { start, steps } = script("tasks12");
  const name = "Купить гирлянду";
  assert.match(html(start), /data-icon="gift".*Новый год<span[^>]*>1<\/span>.*Нарядить ёлку.*Без группы<span[^>]*>2<\/span>/);
  const frames = steps.reduce((f, step) => [...f, applyStep(f[f.length - 1], step)], [start]);
  const asked = frames.findIndex(s => s.input === name);
  const answered = frames.findIndex(s => s.bubble?.cards?.[0]?.detail === "Новый год");
  const added = frames.findIndex(s => task(s, name));
  assert.ok(asked > 0 && asked < answered && answered < added);
  assert.ok(frames.every(s => !s.menu && (!task(s, name) || task(s, name)?.group_id === 1)));
  const end = finalState("tasks12");
  assert.deepEqual(end.taskGroups, start.taskGroups);
  assert.deepEqual(end.tasks.slice(1), start.tasks);
  assert.equal(end.movedTask, name);
  for (const solo of [false, true]) {
    assert.match(html(end, solo), /data-icon="gift".*Новый год<span[^>]*>2<\/span>.*Купить гирлянду.*Нарядить ёлку.*Без группы<span[^>]*>2<\/span>/);
  }
});

test("настройки виджета: группа сворачивается отдельно, скрытые строки входят в счётчик", () => {
  const groups = exampleTaskGroups();
  groups[0].folded = true;
  const preview = renderToStaticMarkup(createElement(TaskLists, {
    tasks: [{ t: "Хлеб" }, { t: "Свет", group_id: 1 }, { t: "Вода", group_id: 1, hidden: true, done: true },
      { t: "Окна", group_id: 1, hidden: true }],
    groups, interactive: true, children: (t, props) => createElement("li", { ...props, key: t.t }, t.t),
  }));
  assert.match(preview, /aria-expanded="false".*Без группы.*aria-expanded="true".*Дом<span[^>]*>2<\/span>/);
  assert.match(preview, /draggable="true">Свет.*Показать ещё 1/);
  assert.doesNotMatch(preview, /Вода|Окна/);
});

test("у завершённой группы задач показывается галочка, у пустой её нет", () => {
  const state = script("tasks10").start;
  state.tasks = state.tasks.map(t => ({ ...t, group_id: 1, done: true }));
  const view = html(state);
  assert.match(view, /Задачи<span>Всё готово<\/span>/);
  assert.match(view, /Без группы<\/div>/);
  assert.match(view, /Дом<span data-full="true" aria-label="Всё готово"><svg/);
});

test("tasks6: ⏰ открывает панель дел слева — вкладки, первый ряд раскрыт, после «сделано ↩» раскрыт второй; облачка и реплик нет", () => {
  const sc = script("tasks6");
  let s = sc.start, opened = false;
  for (const st of sc.steps) {
    s = applyStep(s, st);
    assert.equal(s.bubble, null, "пока панель дел открыта, Рина молчит");
    assert.equal(s.pose, "idle", "и позу не меняет");
    if (!opened && s.lp) {
      opened = true;
      assert.equal(s.lp.kind, "alarm");
      // Хвосты лежат во «Вчера», старый срок выше (alBuild); оба ряда открыты.
      assert.deepEqual(s.lp.al, { rows: [{ t: "Отнести обувь в ремонт", when: "срок позавчера" }, { t: "Продлить полис", when: "срок вчера" }], focus: 0 });
      const out = html(s);
      assert.match(out, /<div class="wd-al-tabs"><span class="on">Вчера <i>2<\/i><\/span><span>Сегодня <i class="z">0<\/i><\/span><\/div>/);
      assert.match(out, /<div class="wd-al-row on"><div class="wd-al-top" data-k="al:0"><span class="wd-al-wh">срок позавчера<\/span><span class="wd-al-nm">Отнести обувь в ремонт<\/span><span class="wd-al-ki" data-k="al:0:ki"><\/span><\/div><div class="wd-al-btns">/, "первый ряд раскрыт сразу");
      assert.equal(out.split("wd-al-btns").length - 1, 1, "раскрыт только один ряд");
      // Решения 83 и 97: при двух неразобранных рядах внизу справа тихая «Прочитать все» — под рядами, как в программе.
      assert.match(out, /<\/div><\/div><div class="wd-al-foot"><span class="wd-al-all">Прочитать все<\/span><\/div>/);
    }
    // Раскрыт всегда первый неразобранный: до отметки — первый ряд, после — второй; по ряду никто не щёлкает.
    if (s.lp?.al) assert.equal(s.lp.al.focus, s.lp.al.rows.findIndex((r) => !r.res));
  }
  assert.ok(opened, "панель дел открылась");
  const end = finalState("tasks6");
  assert.equal(end.lp?.kind, "alarm");
  assert.deepEqual(end.lp?.al, { rows: [{ t: "Отнести обувь в ремонт", when: "срок позавчера", res: "сделано" }, { t: "Продлить полис", when: "срок вчера" }], focus: 1 });
  assert.equal(end.inbox, 1, "под будильником осталось одно");
  assert.ok(end.xp.pct > baseState().xp.pct, "за сделанную задачу — опыт");
  for (const solo of [false, true]) {
    const out = html(end, solo);
    assert.match(out, /Вчера <i>1<\/i>/);
    assert.match(out, /<div class="wd-al-row res"><div class="wd-al-top" data-k="al:0"><span class="wd-al-rs">сделано<\/span><span class="wd-al-nm">Отнести обувь в ремонт<\/span><span class="wd-al-un">↩<\/span><span class="wd-al-ki d" data-k="al:0:ki"><svg[^>]*>.*?<\/svg><\/span>/);
    assert.match(out, /<div class="wd-al-row on">.*?<span class="wd-al-wh">срок вчера<\/span><span class="wd-al-nm">Продлить полис<\/span><span class="wd-al-ki" data-k="al:1:ki"><\/span><\/div><div class="wd-al-btns"><span class="wd-al-lb">Перенести<\/span><span class="wd-al-lb">Пропустить<\/span><span class="wd-al-lb del">✕<\/span><\/div>/);
    // Остался один неразобранный ряд — «Прочитать все» нет (alSweepOn в программе: два и больше).
    assert.ok(!out.includes("wd-al-foot") && !out.includes("Прочитать все"));
    // Панель дел — ручная: полоски возврата и кнопки «на весь экран» у неё нет.
    assert.ok(!out.includes("wd-lp-timer"));
  }
  // Старого пути (облачко «Напоминания» со списком и «Хвосты · N») в копии больше нет — ни в движке, ни в разметке, ни в стилях.
  for (const f of ["engine.ts", "DemoView.tsx", "demo.css"]) assert.ok(!/wd-tails|wd-tail\b|wd-ibtabs|wd-iblist|kind: "tails"|kind: "inbox"|Хвосты ·/.test(read(f)), `${f}: остался старый список под будильником`);
  // Подписи и слова — как в программе.
  const al = readFileSync(new URL("../../desktop/renderer/alarmside.js", import.meta.url), "utf8");
  const inboxJs = readFileSync(new URL("../../desktop/renderer/inbox.js", import.meta.url), "utf8");
  assert.match(al, /r\.k === "t" \? b\("move", "Перенести"\) \+ b\("skip", "Пропустить"\) \+ del\("задачу"\)/);
  assert.match(al, /\$\{tab\("y", "Вчера"\)\}\$\{tab\("t", "Сегодня"\)\}/);
  assert.match(al, /when: `срок \$\{tailWhen\(t\.due_date\)\}`/);
  assert.match(al, /return r\.k === "p" \? "состоялся" : "сделано";/);
  assert.match(al, /Здесь всё разобрано/);
  // Решения 83 и 97: «Прочитать все» в программе — при двух и больше неразобранных рядах, та же подпись.
  assert.ok(al.includes("return alOpenRows(al.tab).length >= 2 && "), "«Прочитать все» в программе видна не при двух неразобранных рядах");
  assert.ok(al.includes('<div class="al-foot"><button type="button" class="al-all" data-alall title="${tip}" aria-label="${tip}">Прочитать все</button></div>'), "разметка «Прочитать все» в программе другая");
  assert.ok(read("DemoView.tsx").includes('{left >= 2 && <div className="wd-al-foot"><span className="wd-al-all">Прочитать все</span></div>}'));
  assert.match(inboxJs, /return n === 1 \? "вчера" : n === 2 \? "позавчера" :/);
  assert.match(inboxJs, /if \(id === "alarm" && ibAlarmOpen && ibAlarmOpen\(\) !== false\) return;/);
  // Числа панели дел — из desktop/renderer/style.css.
  const prog = readFileSync(new URL("../../desktop/renderer/style.css", import.meta.url), "utf8"), demo = read("demo.css");
  const same = (a: string, b: string) => { assert.ok(prog.includes(a), `в программе нет правила: ${a}`); assert.ok(demo.includes(b), `в копии нет правила: ${b}`); };
  same(".al-tabs { flex: 1; min-width: 0; display: flex; gap: 2px; padding: 2px; border-radius: 10px; background: rgba(255, 255, 255, .06); }",
    ".wd .wd-al-tabs { flex: 1; min-width: 0; display: flex; gap: 2px; padding: 2px; border-radius: 10px; background: rgba(255, 255, 255, .06); }");
  // Кнопки раскрытого ряда встают перерисовкой, без анимации (решение 82: ряд раскрывается и сам).
  same(".al-btns { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 5px; }",
    ".wd .wd-al-btns { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 5px; }");
  same(".al-lb.al-del { margin-left: 3px;", ".wd .wd-al-lb.del { margin-left: 3px;");
  same(".al-top { display: flex; align-items: center; gap: 8px; min-height: 20px; }",
    ".wd .wd-al-top { display: flex; align-items: center; gap: 8px; min-height: 20px; }");
  same(".al-row { display: grid; gap: 6px; padding: 6px 8px; border-top: 1px solid rgba(255, 255, 255, .07); }",
    ".wd .wd-al-row { display: grid; gap: 6px; padding: 6px 8px; border-top: 1px solid rgba(255, 255, 255, .07); }");
  same(".al-row.on { padding: 7px 8px 8px; border-top-color: transparent; border-radius: 10px; background: rgba(183, 156, 255, .12); }",
    ".wd .wd-al-row.on { padding: 7px 8px 8px; border-top-color: transparent; border-radius: 10px; background: rgba(183, 156, 255, .12); }");
  same(".al-nm { flex: 1; min-width: 0; font-size: 12.5px; font-weight: 600; line-height: 1.3; text-align: right; text-wrap: balance; overflow-wrap: anywhere; }",
    ".wd .wd-al-nm { flex: 1; min-width: 0; font-size: 12.5px; font-weight: 600; line-height: 1.3; text-align: right; text-wrap: balance; overflow-wrap: anywhere; }");
  // Крестик и отметка на одной оси: 26 / 2 = 8 − 7 + 24 / 2.
  same(".lp-btn { flex: none; display: grid; place-items: center; width: 26px;", ".wd .wd-lp-btn { flex: none; display: grid; place-items: center; width: 26px;");
  same(".al-ki { flex: none; position: relative; display: grid; place-items: center; width: 24px;", ".wd .wd-al-ki { flex: none; position: relative; display: grid; place-items: center; width: 24px;");
  same(".al-top > .al-ki { margin: -1px -7px -1px -2px; }", "height: 22px; margin: -1px -7px -1px -2px;");
  same(".al-foot { display: flex; align-items: center; justify-content: flex-end; gap: 6px; padding: 0 6px; font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums; }",
    ".wd .wd-al-foot { display: flex; align-items: center; justify-content: flex-end; gap: 6px; padding: 0 6px; font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums; }");
  same(".al-all { min-height: 24px; margin-right: -4px; padding: 2px 4px; border: 0; border-radius: 6px; background: none; color: var(--muted); font: inherit; cursor: pointer; }",
    ".wd .wd-al-all { min-height: 24px; box-sizing: border-box; margin-right: -4px; padding: 2px 4px; border-radius: 6px; color: var(--muted); line-height: 20px; }");
  same(".al-ki.al-t::before { width: 16px; height: 16px; border-radius: 5px; border: 1.5px solid var(--muted); }", "width: 16px; height: 16px; border-radius: 5px; border: 1.5px solid var(--muted);");
  same(".al-ki.al-d::before { background: #199e70; border-color: #199e70; }", ".wd .wd-al-ki.d::before { background: #199e70; border-color: #199e70;");
  // Строка возможности говорит то же: панель дел, «пропустить», без «трёх значков».
  const feats = readFileSync(new URL("../src/features.ts", import.meta.url), "utf8");
  const row = feats.match(/\{ id: "task-overdue"[^\n]*/)?.[0] ?? "";
  assert.match(row, /where: "Виджет, панель дел под будильником"/);
  assert.match(row, /В свёрнутом виджете панель открывается под карточкой/);
  assert.match(row, /Щелчок по значку — сделано, по строке — перенести, пропустить или удалить/);
  assert.ok(!/три значка|не буду делать|список под будильником/.test(row));
});

// Реплики и кнопки облачка — как шлёт сервер и печатает программа (решение 81).
test("реплики и кнопки облачка — дословно как в программе и на сервере", () => {
  const srv = (f: string) => readFileSync(new URL(`../../server/src/${f}`, import.meta.url), "utf8");
  const desk = (f: string) => readFileSync(new URL(`../../desktop/renderer/${f}`, import.meta.url), "utf8");
  const first = (k: string, f: (s: DemoState) => boolean) => { const sc = script(k); let s = sc.start; for (const st of sc.steps) { s = applyStep(s, st); if (f(s)) return s; } throw new Error(`${k}: кадр не найден`); };
  // В виджете достаточно закрыть мягкое напоминание. Кнопки других каналов сюда не переносятся.
  const ask = first("habits4", (s) => Boolean(s.bubble?.acts));
  const swim = ask.habits[0];
  assert.equal(ask.clock, swim.time);
  assert.equal(ask.bubble?.label, "Привычка");
  assert.equal(ask.bubble?.marker, swim.t.toLowerCase());
  assert.deepEqual(ask.bubble?.acts, ["Спасибо"]);
  const defaults = desk("rina-default.js");
  const template = ask.bubble!.text.replace(ask.bubble!.marker!, "[маркер]{title}[/]").replace(swim.time!, "{time}");
  assert.ok(defaults.includes(JSON.stringify(template)), "текст с маркером есть в наборе приложения");
  const reply = first("habits4", (s) => s.pose === "bow");
  assert.equal(reply.bubble?.text, "Рада стараться!");
  assert.ok(defaults.includes(JSON.stringify(reply.bubble?.text)));
  assert.ok(!reply.bubble?.acts && !reply.bubble?.close, "у ответа Рины нет второго вопроса");
  for (const solo of [false, true]) {
    const view = html(ask, solo);
    const marked = view.match(/<span class="wd-marker go">(.*?)<\/span>/)?.[1];
    assert.equal(marked?.replace(/<[^>]+>/g, ""), swim.t.toLowerCase());
    assert.match(view, /data-k="bub:act0" class="main">Спасибо<\/span>/);
    assert.doesNotMatch(view, /bub:x|bub:act1|bub:more|Позже|>Нет<|>Да</);
  }
  // Пересечение планов: вопрос — clash.ts clashLine, кнопки — chat.js clashButtons, итог — pipeline.ts. «Созвон» в копии без конца,
  // поэтому программа предложит час после него (POINT_MINUTES = 60): 15:30, а не 15:00.
  const clash = srv("clash.ts");
  assert.match(clash, /export const POINT_MINUTES = 60;/);
  assert.match(clash, /`⚠ В \$\{c\.span\} у тебя уже «\$\{esc\(c\.withTitle\)\}»\.\$\{c\.shiftTo \? ` Сдвинуть «\$\{esc\(c\.title\)\}» на \$\{c\.shiftTo\}\?` : ""\}`/);
  assert.match(desk("chat.js"), /\{ text: "Оставить", run: \(\) => act\("keep"\), auto: cfg\.clashWait \}.*\{ text: `➜ Сдвинуть на \$\{c\.shiftTo\}`, run: \(\) => act\("shift"\)/);
  assert.match(srv("pipeline.ts"), /text = `Сдвинула «\$\{esc\(e\.title\)\}» на \$\{to\.time\}/);
  assert.equal(baseState().plans.find((p) => p.title === "Созвон")?.time, "14:30");
  const cl = first("plans4", (s) => Boolean(s.bubble?.acts));
  assert.equal(cl.bubble?.text, "Записала.\n⚠ В 14:30 у тебя уже «Созвон». Сдвинуть «Стрижка» на 15:30?");
  assert.deepEqual(cl.bubble?.acts, ["Оставить", "➜ Сдвинуть на 15:30"]);
  assert.match(html(cl), /class="auto">Оставить<\/span>.*class="main">➜ Сдвинуть на 15:30/);
  assert.ok(!/15:00/.test(JSON.stringify([cl.bubble, finalState("plans4").bubble, finalState("plans4").plans])), "15:00 в примере пересечения нет");
  // «Отменить» и поправка: реплики характера по умолчанию и сервера.
  assert.match(srv("personas.ts"), /undone: "Убрала, как будто и не было\.",/);
  assert.match(srv("pipeline.ts"), /plans\.length \? "Поправила\." :/);
  // В утреннее письмо идут планы и задачи со сроком сегодня или раньше (morning.ts). О погоде приходит отдельное письмо.
  assert.match(srv("morning.ts"), /\.filter\(\(t\) => t\.due_date && t\.due_date <= today\)/);
  assert.ok(baseState().tasks.every((t) => t.due !== "сегодня" && t.due !== "вчера"));
  const morning = first("rina0", (s) => s.bubble?.extra?.kind === "morning");
  assert.equal(morning.bubble?.text, "Доброе утро! Сегодня 4 плана.");
  assert.match(html(morning), /data-k="bub:x".*Всё письмо.*class="main">Открыть день ←/);
  assert.doesNotMatch(html(morning), /Реже такое/);
  const ex = morning.bubble?.extra;
  assert.ok(ex && !("pills" in ex), "погоды в утреннем списке нет");
  assert.deepEqual(ex?.kind === "morning" && [ex.plans.length, ex.note], [3, "ещё 1 — в «Планах дня»"]);
  assert.equal(baseState().plans.length, 4);
});

test("rina8: дремота не сворачивает панель и не меняет планы, по щелчку Рина отшучивается", () => {
  const { start, steps } = script("rina8");
  let state = start, seenNap = false, woke = false;
  for (const st of steps) {
    state = applyStep(state, st);
    assert.equal(state.folded, false);
    assert.deepEqual(state.plans, start.plans);
    assert.equal(state.clock, start.clock);
    if (state.pose === "snooze") {
      seenNap = true;
      assert.equal(state.bubble, null);
      assert.match(html(state), /wv-win wd-win sleeping/);
    }
    if (state.click && !woke) {
      assert.ok(seenNap);
      assert.equal(state.cur?.k, "maid");
      assert.equal(state.pose, "shy");
      assert.equal(state.bubble?.text, "Я просто прикрыла глаза на пару минут…");
      assert.doesNotMatch(html(state), /wd-win sleeping/);
      woke = true;
    }
  }
  assert.ok(woke);
});

test("свёрнутый вид: планы и привычки в счёте, отсчёт в ближайшей из двух плашек", () => {
  const s = baseState();
  s.folded = true;
  s.clock = "14:28";
  s.plans = s.plans.slice(1);
  const out = html(s);
  assert.doesNotMatch(out, /folded sleeping/);
  const mini = out.slice(out.indexOf('<div class="wv-mini">'), out.indexOf("</div>", out.indexOf('<div class="wv-mini">')));
  assert.match(mini, /<span class="mc">14:28<\/span><span class="mt"><span>Дела на сегодня<\/span><small>1 из 5<\/small><\/span>/);
  assert.match(mini, /<span class="ring" title="Сделано 1 из 5">.*stroke-dasharray="20 100"/);
  const chips = mini.slice(mini.indexOf('<span class="wv-mini-plans">'));
  assert.deepEqual(Array.from(chips.matchAll(/title="([^"]+)"/g), (match) => match[1]), ["14:30 Созвон", "16:00 Забрать посылку"]);
  assert.match(chips, /class="nearest"[^>]*><span class="wv-mini-when"><b>14:30<\/b><span>через 2 мин<\/span>/);
  const later = html({ ...s, clock: "18:00" });
  assert.match(later, /<span class="wv-mini-plans"><span title="19:00 Йога"/);
  assert.doesNotMatch(html({ ...s, clock: "19:00" }), /class="wv-mini-plans"/);
  assert.match(html({ ...s, plans: [] }), /<small>1 из 2<\/small>/);
  assert.match(html({ ...s, plans: [], habits: [{ t: "Чтение", done: true }] }), /class="finish-outline".*class="tick"/);
  assert.match(html({ ...s, plans: [], habits: [] }), /class="wv-mini-quiet".*class="ring empty"/);
});

test("свёрнутая копия показывает отдельный текущий план и чередует короткие подписи", () => {
  const title = "Почистить кофемашину, промыть контейнер для молока и заказать новый фильтр";
  const current = { time: "13:00", title, color: "#b79cff" };
  const forecast = { time: "14:00", title: "Магазин", color: "#3987e5" };
  const widget = (p: Partial<Parameters<typeof MiniWidget>[0]> = {}) => renderToStaticMarkup(createElement(MiniWidget, {
    plans: [], clock: "13:26", day: "2026-12-11", habitDone: 0, habitTotal: 0, ...p,
  }));
  const going = widget({ plans: [current, forecast] });
  assert.match(going, new RegExp(`class="wv-mini-current" title="${title}"><b>13:00</b><span>${title}</span>`));
  assert.doesNotMatch(going, /идёт|через|с 13:00/);
  assert.match(widget({ plans: [{ ...current, endTime: "13:40" }] }), /<b>13:00–13:40<\/b>/);
  const done = widget({ plans: [{ ...current, done: true }] });
  assert.match(done, /class="wv-mini-quiet">(?:Всё выполнено|На сегодня всё|Всё на сегодня|День закрыт)<\/span>/);
  assert.doesNotMatch(done, /class="wv-mini-current"|<small>/);
  assert.match(done, /class="finish-outline" cx="20" cy="20" r="13"/);
  const phrase = (day: string) => widget({ day }).match(/class="wv-mini-quiet">([^<]+)/)?.[1];
  assert.notEqual(phrase("2026-12-11"), phrase("2026-12-12"));
  assert.equal(phrase("2026-12-11"), phrase("2026-12-11"));
});

test("в свёрнутой копии галочка только у текущего плана или ближайшего с отсчётом, без действий", () => {
  const plans = ["01:00", "01:10"].map((time, i) => ({ time, title: `План ${i + 1}`, color: "#b79cff" }));
  const widget = (clock: string, done = false) => renderToStaticMarkup(createElement(MiniWidget, {
    plans: [{ ...plans[0], done }, plans[1]], clock, day: "2026-12-13", habitDone: 0, habitTotal: 0,
  }));
  const mark = /<svg class="wv-mini-check"/g;
  const near = widget("00:46");
  assert.match(near, /<b>01:00<\/b><span>через 14 мин<\/span>.*План 1<\/span><svg class="wv-mini-check"/);
  assert.equal(near.match(mark)?.length, 1);
  assert.doesNotMatch(near, /<button|role="button"/);
  assert.match(widget("00:00"), /через 1 ч.*План 1<\/span><svg class="wv-mini-check"/);
  const current = widget("01:00");
  assert.match(current, /class="wv-mini-current".*План 1<\/span><svg class="wv-mini-check"/);
  assert.equal(current.match(mark)?.length, 1);
  assert.doesNotMatch(current, /class="nearest"/);
  assert.match(widget("01:00", true), /через 10 мин.*План 2<\/span><svg class="wv-mini-check"/);
  assert.doesNotMatch(widget("00:09", true), /wv-mini-check|class="nearest"/); // до второго плана 61 минута
  assert.doesNotMatch(widget("01:40"), /wv-mini-check/);
});

test("общие .wv-*: карточка растёт вместе с текущим планом и поднимает Рину", () => {
  const site = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8"), prog = readFileSync(new URL("../../desktop/renderer/style.css", import.meta.url), "utf8");
  assert.ok(prog.includes(".mini-clock { font-size: 30px; line-height: 1; font-weight: 750; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }"));
  assert.ok(site.includes(".wv-mini .mc { font-size: 30px; line-height: 1; font-weight: 750; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }"));
  assert.ok(site.includes(".wv-mini .ring { position: relative; flex: none; width: 42px; height: 42px; border-radius: 50%; }"));
  assert.ok(prog.includes(".stage.folded .perch { --peek: calc(var(--maid-w, 196px) * .4); }"));
  assert.ok(site.includes(".wv-win.folded .wv-perch { --peek: calc(var(--maid-w, 196px) * .4); bottom: calc(100% - var(--peek)); }"));
  assert.match(site, /\.wv-win\.folded \.wv-mini \{ position: relative;/);
  assert.match(site, /\.wv-mini-current span \{[^}]*-webkit-line-clamp: 3;/);
  assert.match(site, /\.wv-win\.folded :is\(\.wv-mini-current, \.wv-mini-plans > \.nearest\) \{[^}]*pointer-events: auto;/);
  assert.match(site, /\.wv-mini-check \{ display: none; position: absolute;[^}]*top: 50%;[^}]*width: 18px; height: 18px;/);
  assert.match(site, /:hover > \.wv-mini-check \{ display: block;/);
  // Плашка на всю ширину. Ось кольца в 21 px от края, кнопка ПК 30 px, значок копии 18 px, рамка плашки 1 px.
  assert.match(prog, /\.mini-current-slot > \.mini-check \{ right: 6px; \}/);
  assert.match(prog, /\.mini-chip\.near:only-child > \.mini-check \{ right: 5px; \}/);
  assert.match(site, /\.wv-mini-current > \.wv-mini-check, \.wv-mini-plans > \.nearest:only-child > \.wv-mini-check \{ right: 11px; \}/);
});

// Отметки и лента планов — как в программе: кружок привычки 16 px, линия между точками — цвета акцента.
test("общие .wv-*: отметка привычки 16×16 с svg 18×18 на 1 px наружу; линия ленты планов — акцентом", () => {
  const site = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8"), prog = readFileSync(new URL("../../desktop/renderer/style.css", import.meta.url), "utf8");
  assert.match(site, /\.wv-mark \{ position: relative; width: 16px; height: 16px; border-radius: 50%; border: 1\.5px solid var\(--wv-check\); flex: none; \}/);
  assert.match(site, /\.wv-check \{ width: 16px; height: 16px; border: 1\.5px solid var\(--wv-check\); border-radius: 4px; flex: none; display: grid;/);
  assert.deepEqual(site.match(/^\.wv-mark svg \{[^}]*\}/gm), [".wv-mark svg { position: absolute; inset: -1px; width: 18px; height: 18px; overflow: visible; }"]);
  assert.match(prog, /\.w \.mark svg\.mk \{ position: absolute; inset: -1px; width: calc\(100% \+ 2px\); height: calc\(100% \+ 2px\);/);
  assert.match(site, /\.wv-row:not\(:last-child\)::after \{[^}]*left: 7px; width: 2px; background: color-mix\(in srgb, var\(--accent\) 35%, transparent\);/);
  assert.match(site, /\.wv-row i \{ width: 8px; height: 8px; margin-left: 4px;[^}]*box-shadow: inset/);
  assert.match(site, /\.wv-row\.wv-hero i \{ width: 10px; height: 10px; margin: 6px 0 0 3px;[^}]*background: var\(--c\);/);
  assert.match(site, /\.wv-switch \{[^}]*place-items: center; width: 16px; height: 16px;/);
  assert.match(site, /\.wv-group-body::after \{[^}]*inset: auto 0 -6px 26px; height: 1px;/);
  assert.ok((prog.match(/background: color-mix\(in srgb, var\(--accent\) 35%, transparent\)/g) ?? []).length >= 1, "в программе линия ленты — акцентом");
});

test("лёгкий виджет в обеих копиях сохраняет непрозрачность, общий фон ПК и акцент на ближайшем плане", () => {
  const site = read("../styles.css"), desktop = read("../../../desktop/renderer/style.css");
  const glass = site.match(/\.wv-w, \.wv-mini \{([^}]+)\}/)?.[1] ?? "";
  const panel = desktop.match(/\.w, \.mini \{([^}]+)\}/)?.[1] ?? "";
  for (const prop of ["background", "backdrop-filter", "border"]) {
    const declaration = glass.match(new RegExp(prop + ": [^;]+;"))?.[0];
    assert.ok(declaration && panel.includes(declaration), prop);
  }
  assert.match(site, /\.wv-w \{[^}]*gap: 6px; opacity: var\(--wop\)/);
  assert.match(site, /\.wv-win\.folded \.wv-mini \{[^}]*opacity: var\(--wop\)/);
  assert.match(site, /\.wv-zoom \{[^}]*font-size: 13px; font-weight: 420;/);
  assert.match(site, /\.wv-row\.wv-hero b \{ font-size: 18px; line-height: 22px; font-weight: 740;/);
  assert.match(site, /\.wv-row:not\(\.wv-hero\) > span \{[^}]*font-weight: 470;/);
  assert.match(site, /\.wv-check \{[^}]*align-self: flex-start; margin-top: 1px;/);
});

test("лёгкие группы в копиях виджета сохраняют выбранный стиль только на заголовке", () => {
  const site = read("../styles.css");
  assert.match(html(finalState("tasks11")), /wv-task-group plain[^>]*>.*Без группы/);
  assert.match(html(finalState("tasks10")), /wv-task-group outline[^>]*>.*Дом/);
  assert.doesNotMatch(site, /\.wv-task-group \.wv-tg-head::after|\.wv-grow::after/);
  assert.match(site, /\.wv-section-head \{[^}]*background: #d6c3ff15;/);
  assert.doesNotMatch(site, /\.wv-task-group \{[^}]*\b(?:background|border):/);
  assert.match(site, /\.wv-task-group\.outline \.wv-tg-head \{ box-shadow: inset/);
  assert.match(site, /\.wv-task-group\.tint\[data-folded="false"\] \.wv-tg-head \{ background: color-mix/);
  assert.match(site, /\.wv-next-strip \{[^}]*width: 16px; height: 16px; border-radius: 50%;/);
  assert.match(site, /\.wv-mem\[data-next\] \.wv-mtm:not\(\.past\)/);
});

test("обе копии виджета соединяют только соседние галочки с двух сторон", () => {
  const site = read("../styles.css");
  assert.match(site, /\.wv-mem:has\(\+ \.wd-habit\)::after, \.wv-mem \+ \.wd-habit::before \{[^}]*transform: scaleY\(0\)/);
  assert.match(site, /\.wv-mem\.hdone:has\(\+ \.wd-habit\.hdone\)::after, \.wv-mem\.hdone \+ \.wd-habit\.hdone::before \{ transform: scaleY\(1\)/);
});

test("другие дни в обеих копиях виджета: разрыв над кнопкой, тонкая сплошная линия под ней", () => {
  const site = read("../styles.css");
  assert.match(site, /\.wv-mem \+ \.wv-mem:not\(\.wv-other\)::before \{[^}]*content: ""/);
  assert.match(site, /\.wv-mem:has\(\+ \.wv-mem:not\(\.wv-other\)\)::after \{[^}]*content: ""/);
  assert.match(site, /\.wv-mem:has\(\+ \.wv-later\)::after, \.wv-mem \+ \.wv-later::before \{[^}]*border-left: 1px solid var\(--later-link\)/);
  assert.match(site, /\.wv-later \.wv-dot \{[^}]*width: 5px; height: 5px; margin-inline: 5\.5px;/);
});

// Масштаб: узкая сцена на телефоне не мельче 0,8 — карточка примера под строкой идёт во всю ширину раздела.
test("масштаб копии: экран 375 и 360 — узкая сцена не мельче 0,8; 496 px места — широкая при 0,8", async () => {
  const { fitScale, MIN_SCALE } = await import("../src/widgetdemo/look.ts");
  assert.equal(MIN_SCALE, 0.8);
  const site = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  // Поля телефона: .content 14 px с каждой стороны; карточка примера выпущена на ширину раздела (без своих полей и рамок).
  assert.match(site, /@media \(max-width: 760px\) \{[^@]*\.content \{ padding: 18px 14px 8px; \}/);
  assert.match(site, /\.ft-sec \{ margin-top: 14px; padding: 12px 16px 4px;[^}]*border: 1px solid var\(--line\); \}/);
  assert.match(site, /@media \(max-width: 760px\) \{[^@]*\.ft-pv\.in-row \{ margin-inline: -17px; padding-inline: 0; border-inline: 0; border-radius: 0; \}\s*\.ft-pv\.in-row > :not\(\.wd\) \{ padding-inline: 12px; \}/);
  const place = (screen: number) => screen - 2 * 14;
  for (const screen of [375, 360]) {
    const f = fitScale(place(screen), 800, STAGE);
    assert.equal(f.narrow, true, `${screen}: узкая сцена`);
    assert.ok(f.scale >= MIN_SCALE && f.scale <= 1, `${screen}: масштаб ${f.scale}`);
  }
  assert.equal(Number(fitScale(place(375), 2000, STAGE).scale.toFixed(4)), 0.8675); // высокое окно: упор только в ширину
  // Широкая сцена: место от 496 px (620 × 0,8); по высоте окна — не мельче 0,8, шире места не растёт.
  assert.deepEqual(fitScale(496, 600, STAGE), { narrow: false, scale: 0.8 });
  assert.deepEqual(fitScale(495, 2000, STAGE), { narrow: true, scale: 1 });
  assert.deepEqual(fitScale(700, 2000, STAGE), { narrow: false, scale: 1 });
  assert.deepEqual(fitScale(400, 500, STAGE), { narrow: true, scale: 0.8 });
  const src = read("WidgetDemo.tsx");
  assert.match(src, /\{ narrow, scale: sc \} = fitScale\(cw, innerHeight, STAGE\)/);
});

// «Повторить»: левая панель прошлого прогона не остаётся в разметке — её графики и полоска возврата играют заново.
test("новый запуск примера: прежняя левая панель снимается на стартовом кадре", () => {
  const src = read("DemoView.tsx");
  assert.match(src, /if \(s\.lp\) lastLp\.current = s\.lp;\s*else if \(s\.seq === 1\) lastLp\.current = null;\s*const lp = s\.lp \?\? lastLp\.current;/);
  assert.match(src, /\{lp && <LpBody key=\{lp\.n\} lp=\{lp\}/);
  // Стартовый кадр любого сценария — seq 1 без панели; панель открывается только шагом, а шаг даёт seq больше 1.
  for (const k of KEYS) {
    const sc = script(k);
    assert.deepEqual([sc.start.seq, sc.start.lp], [1, null], k);
    let s = sc.start;
    for (const st of sc.steps) { s = applyStep(s, st); if (s.lp) assert.ok(s.seq > 1 && s.lp.n > 1, `${k}: панель открыта на стартовом счётчике`); }
  }
  assert.equal(script(null).start.lp, null);
  // На стартовом кадре содержимого панели в разметке нет; с открытой панелью — есть.
  assert.match(html(script("stats4").start), /<div class="wd-lp hidden"><\/div>/);
  assert.match(html(finalState("stats4")), /<div class="wd-lp">.*?Траты · 7 дней/);
});

// «В среднем» у графика сна считается из нарисованных ночей: новая запись меняет число.
test("панель «Сон · 7 дней»: среднее сходится с полосами графика", async () => {
  const { sleepAvg } = await import("../src/widgetdemo/DemoView.tsx");
  assert.equal(sleepAvg([1, 8]), "7 ч 26 мин");
  assert.equal(sleepAvg([1, 9]), "7 ч 34 мин");
  assert.match(html(finalState("diary0")), /<small>В среднем<\/small><b>7 ч 26 мин<\/b>/);
  assert.match(html(finalState("stats1")), /<small>В среднем<\/small><b>7 ч 34 мин<\/b>/);
  assert.ok(!read("DemoView.tsx").includes("7 ч 30 мин"));
});

// WidgetDemo.tsx импортировать в тесте нельзя (картинка и стили) — выбор «что показать» сверяется по исходнику.
test("меньше движения и «держать итог»: копия сразу на итоге; печать облачка — только при движении", () => {
  const src = read("WidgetDemo.tsx");
  assert.match(src, /const reduced = \(\) => typeof matchMedia === "function" && matchMedia\("\(prefers-reduced-motion: reduce\)"\)\.matches;/);
  assert.match(src, /const \[still, setStill\] = useState\(reduced\);/);
  assert.match(src, /if \(!demo \|\| !sc\.steps\.length\) \{ setS\(sc\.start\); tell\.current\?\.\("idle"\); return; \}/);
  assert.match(src, /if \(still \|\| hold\) \{ setS\(finalState\(demo\)\); tell\.current\?\.\("done"\); return; \}/);
  assert.match(src, /setS\(sc\.start\);\s*tell\.current\?\.\("playing"\);\s*return play\(sc, \(step\) => setS\(\(prev\) => applyStep\(prev, step\)\), \(\) => tell\.current\?\.\("done"\)\);/);
  assert.match(src, /\}, \[demo, runKey, still, hold\]\);/);
  assert.ok(src.indexOf("if (still || hold)") < src.indexOf('tell.current?.("playing")'), "ветка итога стоит раньше запуска");
  assert.match(src, /<DemoView s=\{s\} solo=\{solo\} still=\{still \|\| hold\} alarm=\{alarm\} winRef=\{win\} \/>/);
  // Печать: при движении облачко с type рисуется классом typing, буквы ещё не видны; без движения — текст сразу.
  const sc = script("tasks0");
  let s = sc.start;
  for (const st of sc.steps) { s = applyStep(s, st); if (s.bubble?.type && s.bubble.text.length > 3) break; }
  assert.equal(s.bubble?.text, "Записала.");
  const moving = html(s, false, false), calm = html(s, false, true);
  assert.match(moving, /class="wv-bubble wd-bubble typing"/);
  assert.match(moving, /<i class="tw">З<\/i>/);
  assert.ok(!moving.includes('class="tw on"'));
  assert.ok(!calm.includes("typing"));
  assert.match(calm, /<i class="tw on">З<\/i>/);
  assert.ok(!/<i class="tw">/.test(calm));
});

test("проигрывание отменяется: после отмены ни один шаг не срабатывает", () => {
  const q: { f: () => void; ms: number; id: number }[] = [];
  const cleared: number[] = [];
  const timers = { set: (f: () => void, ms: number) => { q.push({ f, ms, id: q.length }); return q.length - 1; }, clear: (id: never) => { cleared.push(id as number); } };
  const sc = script("tasks2");
  let steps = 0, done = 0;
  const stop = play(sc, () => { steps++; }, () => { done++; }, timers);
  assert.equal(q.length, sc.steps.length + 1);
  q[0].f(); q[1].f();
  assert.equal(steps, 2);
  stop();
  assert.equal(cleared.length, q.length, "сняты все таймеры");
  for (const t of q) t.f(); // даже если таймер уже сорвался — шаг не выполнится
  assert.deepEqual([steps, done], [2, 0]);
  // Без отмены доигрывает и сообщает конец один раз, после последнего шага.
  const q2: { f: () => void; ms: number }[] = [];
  let d2 = 0;
  play(sc, () => {}, () => { d2++; }, { set: (f, ms) => { q2.push({ f, ms }); return 0; }, clear: () => {} });
  assert.ok(q2.at(-1)!.ms > sc.total);
  for (const t of q2) t.f();
  assert.equal(d2, 1);
});

test("полоска опыта и «ур. N» — в шапке панели под часами, не под строкой ввода", () => {
  const out = html(baseState());
  const head = out.indexOf('class="wv-head"'), bar = out.indexOf('class="wv-xp-bar"'), tag = out.indexOf('class="wv-xp-tag"'), zoom = out.indexOf('class="wv-zoom"'), chat = out.indexOf('class="wv-chat"');
  assert.ok(head > 0 && head < tag && tag < bar && bar < zoom && zoom < chat, "полоска и метка стоят в шапке, до списков");
  assert.equal(out.slice(chat).includes("wv-xp"), false, "после строки ввода полоски нет");
  assert.match(out, /<span class="wv-xp-tag">ур\. 7<\/span><i class="wv-xp-bar"><b style="width:62%"><\/b><\/i><\/div><div class="wv-zoom">/);
  assert.match(out, /<span class="wv-clock">10:40<\/span>/);
  // Место полоски задают общие правила копии (styles.css) — как .w .head.has-xp программы; demo.css её не двигает.
  const site = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8"), demo = read("demo.css");
  assert.match(site, /\.wv-xp-bar \{ position: absolute; left: 14px; right: 60px; bottom: 7px; height: 3px;/);
  assert.match(site, /\.wv-xp-tag \{ position: absolute; right: 14px; bottom: 3px;/);
  assert.match(site, /\.wv-w:not\(\.xp-off\) \.wv-head \{ padding-bottom: 19px; \}/);
  for (const rule of demo.match(/[^{}]*wv-xp-(?:bar|tag)[^{}]*\{[^}]*\}/g) ?? []) assert.ok(!/\b(?:position|left|right|top|bottom)\s*:/.test(rule), `demo.css двигает полоску: ${rule}`);
  // Прибавка: метка показывает «+10 ✦», полоска дорастает.
  const gain = { ...baseState(), xp: { ...baseState().xp, tag: "+10 ✦", pct: 68, show: true } };
  assert.match(html(gain), /<span class="wv-xp-tag gain">\+10 ✦<\/span><i class="wv-xp-bar"><b style="width:68%">/);
});

test("«Пора» на обеих ширинах показывает «…», «+10 мин» и «Ок». Перенос меняет план только после сохранения", () => {
  for (const key of ["plans5", "plans7"]) {
    const sc = script(key), clicks: string[] = [], times = new Set<string>();
    let s = sc.start;
    for (const step of sc.steps) {
      s = applyStep(s, step);
      if (s.cur?.k && s.cur.k !== clicks.at(-1)) {
        clicks.push(s.cur.k);
        for (const solo of [false, true]) assert.ok(html(s, solo).includes(`data-k="${s.cur.k}"`), `${key}: нет цели ${s.cur.k}`);
      }
      if (!s.bubble?.hero) continue;
      assert.equal(s.plans[0].time, "11:30");
      for (const solo of [false, true]) {
        const out = html(s, solo);
        assert.match(out, /Пора.*следующий план в 14:30.*data-k="bub:more".*\+10 мин.*class="main( hit)?">Ок/);
        assert.doesNotMatch(out, /data-k="bub:x"|Отменить запись|Закрыть|ИИ/);
        if (s.bubble.edit?.kind === "menu") assert.match(out, /Перенести.*Изменить название.*Попросить Рину.*Пропустить план/);
        if (s.bubble.edit?.kind === "time") {
          assert.equal(out.match(/class="wd-move-day\b/g)?.length, 7);
          assert.match(out, /Перенести.*wd-move-day on"><b>7<\/b>пн<span>\(4\).*13<\/b>вс.*<svg.*Сегодня, 7 декабря, Пн.*−15.*\+15.*Перенести/);
          times.add(s.bubble.edit.value);
        }
      }
    }
    if (key === "plans5") {
      assert.deepEqual(clicks, ["bub:act0"]);
      assert.equal(s.plans[0].time, "11:30");
      assert.equal(s.bubble, null);
    } else {
      assert.deepEqual(clicks, ["bub:more", "bub:time", "bub:later", "bub:save"]);
      assert.deepEqual([...times], ["11:30", "11:45", "12:00"]);
      assert.deepEqual([s.plans[0].time, s.now, s.sub], ["12:00", false, "через 30 мин"]);
      assert.equal(s.bubble?.text, "Поправила.");
      assert.match(html(s), /7 декабря, Пн 12:00.*data-k="bub:more".*Закрыть/);
    }
  }
});

test("меню сохранённого ответа ведёт к ручной правке, просьбе к Рине или отмене", () => {
  for (const key of ["words4", "words5", "words8"]) {
    const sc = script(key), clicks: string[] = [];
    let s = sc.start;
    for (const step of sc.steps) {
      s = applyStep(s, step);
      if (s.cur?.k && s.cur.k !== clicks.at(-1)) {
        clicks.push(s.cur.k);
        for (const solo of [false, true]) assert.ok(html(s, solo).includes(`data-k="${s.cur.k}"`), `${key}: нет цели ${s.cur.k}`);
      }
      if (s.bubble?.edit?.kind === "menu") {
        const view = html(s);
        assert.ok(view.includes(key === "words5" ? "Изменить срок" : "Поправить время"));
        for (const text of ["Изменить название", "Попросить Рину", "Отменить запись"]) assert.ok(view.includes(text));
      }
      if (s.bubble?.edit) assert.doesNotMatch(html(s), /ИИ/);
      if (s.bubble?.edit?.kind === "time") assert.match(html(s), /−15.*15:(00|15).*\+15.*Сохранить/);
      if (s.bubble?.edit?.kind === "rina") assert.match(html(s), /Попросить Рину.*Попросить/);
    }
    assert.deepEqual(clicks, key === "words5" ? ["bub:more", "bub:undo"] : key === "words4"
      ? ["bub:more", "bub:rina", "bub:save"] : ["bub:more", "bub:time", "bub:later", "bub:save"]);
    assert.equal(s.bubble?.edit, undefined);
  }
  assert.equal(finalState("words8").bubble?.cards?.[0].detail, "завтра в 15:15");
  assert.doesNotMatch(html(finalState("words3")), /bub:more/);
});

test("копия — как программа: подсказка строки ввода, знаки меню, карточки записи, ближайший план, узкий вид", () => {
  const out = html(baseState());
  assert.match(out, /Скажи горничной…/);
  assert.ok(!out.includes("Скажите Рине"));
  // Ближайший план: отсчёт под названием, время справа — та же разметка, что в «Настройки → Виджет».
  assert.match(out, /class="wv-row wv-hero"[^>]*><i><\/i><span><span[^>]*>Врач<\/span><em>через 50 мин<\/em><\/span><b>11:30<\/b>/);
  // Карточка записи: значок вида, название вида, название записи и подробность второй строкой (bubble.js, bubbleCard).
  const card = html(finalState("words0"));
  assert.match(card, /<span class="wd-card-icon"><svg.*<\/svg><\/span><div class="wd-card-body"><b>Врач<\/b><em>завтра в 15:00<\/em><\/div>/);
  assert.match(html(finalState("plans6")), /<b>День рождения мамы<\/b>.*<em>3 мая<\/em><em>Каждый год<\/em>/);
  assert.equal(html(finalState("habits0")).match(/class="chosen"/g)?.length, 5);
  assert.match(card, /data-k="bub:more".*life-ring.*Закрыть/);
  assert.doesNotMatch(card, /↩ Отменить|поправить этот ответ…/);
  assert.match(html(finalState("tasks2")), /title="Отметка".*<b>Купить хлеб<\/b>/);
  // Знаки меню — текстом, как в desktop/renderer/clock.js.
  const clock = readFileSync(new URL("../../desktop/renderer/clock.js", import.meta.url), "utf8"), engine = read("engine.ts");
  for (const item of ["🔁 Создать серию планов…", "🕒 Задать время", "↪ Перенести…", "⧉ Копия на завтра", "✎ Переименовать", "✓ Сделано", "× Удалить задачу", "🕒 Изменить время", "⌀ Убрать время", "✓ Состоялось", "× Убрать из планов"]) {
    assert.ok(clock.includes(item), `в программе нет пункта «${item}»`);
    assert.ok(engine.includes(`"${item}"`), `в копии нет пункта «${item}»`);
  }
  // Виды карточек — дословно KIND программы.
  const widget = readFileSync(new URL("../../desktop/renderer/widget.js", import.meta.url), "utf8");
  const kind = Function(`return (${widget.match(/const KIND = (\{[\s\S]*?\n\});/)?.[1]})`)() as Record<string, [string, string]>;
  assert.deepEqual(CARD_KIND, kind);
  // Ввод поправки доступен только из меню.
  const wHtml = readFileSync(new URL("../../desktop/renderer/widget.html", import.meta.url), "utf8");
  assert.match(wHtml, /id="chatInput"[^>]*placeholder="Скажи горничной…"/);
  assert.match(wHtml, /id="answerMenu"[^>]*hidden[\s\S]*id="amendInput"[\s\S]*Попросить/);
  assert.doesNotMatch(wHtml, /С помощью ИИ/);
  const form = readFileSync(new URL("../../desktop/renderer/amend.js", import.meta.url), "utf8");
  const menu = readFileSync(new URL("../../desktop/renderer/answer-menu.js", import.meta.url), "utf8");
  assert.match(form, /data-i="more"[\s\S]*Закрыть/);
  for (const label of ["Поправить время", "Изменить срок", "Изменить название", "Попросить Рину", "Отменить запись"]) {
    assert.ok(menu.includes(label), label);
  }
  // Числа demo.css — из desktop/renderer/style.css: карточка записи, цвета видов, левая панель, полоска опыта.
  const prog = readFileSync(new URL("../../desktop/renderer/style.css", import.meta.url), "utf8"), demo = read("demo.css");
  const cardBox = "{ display: flex; gap: 8px; align-items: flex-start; padding: 6px 9px; border-radius: 10px; background: #f3f1f8;";
  assert.ok(prog.includes(`\n.card ${cardBox}`), "карточка записи в программе");
  assert.ok(demo.includes(`.wd .wd-card ${cardBox}`), "карточка записи в копии");
  const heading = "{ display: block; font-size: 13px; font-weight: 630; line-height: 1.32; }";
  assert.ok(prog.includes(".card-title " + heading));
  assert.ok(demo.includes(".wd .wd-card-body b " + heading));
  assert.match(prog, /\.card-detail,[^{]+\{[^}]*color: #564879; background: #e8e4f6;/);
  assert.match(demo, /\.wd-card-body em \{[^}]*color: #564879; background: #e8e4f6;/);
  const colorOf = (css: string, sel: string) => css.match(new RegExp(`${sel.replace(/[.\\-]/g, "\\$&")}[^{}]*\\{ --kind: (#[0-9a-f]{6}); \\}`))?.[1];
  for (const [k, c] of Object.entries({ event: "#3d8fe0", task: "#2fa86e", habit: "#8762da", mark: "#2fa86e", money: "#e98a2e", date: "#e0566a", memory: "#a29db2", edit: "#b4430b" })) {
    assert.equal(colorOf(prog, `.card.k-${k}`), c, `программа: цвет карточки ${k}`);
    assert.equal(colorOf(demo, `.wd-card.k-${k}`), c, `копия: цвет карточки ${k}`);
  }
  assert.match(prog, /\n\.lp \{[^}]*width: 270px;[^}]*border-radius: 22px;/);
  assert.match(demo, /\.wd \.wd-lp \{[^}]*width: 270px;[^}]*border-radius: 22px;/);
  assert.match(prog, /\.w \.xp-bar \{ position: absolute; left: 14px; right: 60px; bottom: 7px; height: 3px;/);
  assert.match(prog, /\.w \.xp-tag \{ position: absolute; right: 14px; bottom: 3px;/);
  // Узкий вид: сцена 400 px, Рина 160 px; широкая — 620 px, как окно виджета.
  assert.deepEqual([STAGE.wide.w, STAGE.solo.w], [620, 400]);
  assert.match(html(baseState(), true), /class="wv-win wd-win solo" style="--accent:#b79cff;--accent-2:#4fd09a;--maid-w:160px;--peek:21px"/);
  assert.match(out, /--maid-w:196px;--peek:25px/);
});

test("отметок «Уже пробовали» в копии нет; стили копии не трогают чужие классы", () => {
  for (const f of readdirSync(dir)) {
    if (!/\.(tsx?|css)$/.test(f)) continue;
    const src = read(f);
    assert.ok(!/уже пробовали|ещё не пробовали/i.test(src), `${f}: отметка «Уже пробовали»`);
  }
  // Каждое правило demo.css начинается с .wd — экран «Настройки → Виджет» (те же .wv-*) остаётся как был.
  const css = read("demo.css").replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes[^{]+\{(?:[^{}]*\{[^}]*\})*\s*\}/g, "");
  for (const sel of css.match(/[^{}]+(?=\{)/g) ?? []) for (const one of sel.split(",")) assert.match(one.trim(), /^\.wd(?:[ .]|$)/, `правило без .wd: ${one.trim()}`);
  // Экран «Виджет» берёт общие части из widgetdemo, а не держит свою копию.
  const widget = readFileSync(new URL("../src/screens/Widget.tsx", import.meta.url), "utf8");
  assert.match(widget, /import \{ CourseMeter, type GroupLook, GroupRow, HABIT_TICK, HEAD_GEARS, HabitRing, HabitTime, ICON_HISTORY, ICON_MIC, ICON_PLUS, LaterHabits, MiniWidget, PlanRows, WidgetFlame \} from "\.\.\/widgetdemo\/parts";/);
  assert.ok(!widget.includes("const HABIT_TICK ="));
});
