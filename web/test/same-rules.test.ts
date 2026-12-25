import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import * as srv from "../../server/src/format.ts";
import * as srvTasks from "../../server/src/taskorder.ts";
import * as web from "../src/format.ts";
import { TASK_WAKE, dueLabel, taskDueText, taskListOrder, taskRuleOrder } from "../src/taskorder.ts";
import type { TaskRow } from "../src/types.ts";

// Одни правила в трёх частях (ревью К-05, 04.12.2026; каталог 01, «Одни правила в трёх частях»). Сервер (TypeScript), сайт
// (TypeScript) и программа на ПК (обычный JS окна) не делят код, поэтому у каждой своя копия; здесь копии сверяются на наборе
// входов, как look-ids.test.cjs сверяет цвета Рины: минуты → «ЧЧ:ММ», склонение, длительность, защита текста для атрибута,
// «просыпается за 7 дней» и порядок задач (сайт = виджет без 6-секундного шага «только что проснувшиеся»).
// Шаг 2 К-05 (05.12.2026): порядок и подписи задач считает сервер (server/src/taskorder.ts → /api/today rank, due_text,
// wake_text, task_wake); копии сайта и виджета остаются для мгновенного отклика и старого сервера — здесь сверяются с сервером.

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (...p: string[]) => fs.readFileSync(path.join(repo, ...p), "utf8").replace(/\r\n/g, "\n");
const common = read("desktop", "renderer", "common.js");
const widget = read("desktop", "renderer", "widget.js");
const clock = read("desktop", "renderer", "clock.js");

/** Блок «числа словами» из common.js и esc — в отдельном контексте, как в окне программы. */
function desktop() {
  const words = common.match(/\n\/\/ --- числа словами[^]*?\n(?=\n)/)?.[0];
  const esc = common.match(/\nconst esc = .*/)?.[0];
  assert.ok(words, "в common.js нет блока «// --- числа словами»");
  assert.ok(esc, "в common.js нет esc");
  const ctx = vm.createContext({});
  vm.runInContext(`${esc}\n${words}\nthis.t = { esc, hhmm, plural, durText };`, ctx);
  return ctx.t as { esc: (s: string) => string; hhmm: (n: number) => string; plural: typeof web.plural; durText: (n: number) => string };
}
const desk = desktop();

test("минуты → «ЧЧ:ММ»: сервер, сайт и программа на ПК — одинаково на всех минутах суток", () => {
  for (let m = 0; m < 1440; m++) {
    const s = srv.hhmm(m);
    assert.equal(web.hhmm(m), s, `сайт, ${m}`);
    assert.equal(desk.hhmm(m), s, `ПК, ${m}`);
  }
  assert.equal(srv.hhmm(0), "00:00");
  assert.equal(srv.hhmm(605), "10:05");
  assert.equal(srv.hhmm(1439), "23:59");
});

test("склонение по числу: сервер, сайт и программа на ПК — одинаково от 0 до 1000", () => {
  for (let n = 0; n <= 1000; n++) {
    const s = srv.plural(n, "задача", "задачи", "задач");
    assert.equal(web.plural(n, "задача", "задачи", "задач"), s, `сайт, ${n}`);
    assert.equal(desk.plural(n, "задача", "задачи", "задач"), s, `ПК, ${n}`);
  }
  assert.deepEqual([1, 2, 5, 11, 12, 21, 22, 25, 111, 112, 121].map((n) => srv.plural(n, "день", "дня", "дней")),
    ["день", "дня", "дней", "дней", "дней", "день", "дня", "дней", "дней", "дней", "день"]);
});

test("длительность словами: сайт и виджет одинаково, 0 минут — «0 мин» (как остальные длительности сайта)", () => {
  for (let m = 0; m <= 1500; m++) assert.equal(desk.durText(m), web.durText(m), `${m} мин`);
  assert.deepEqual([0, 45, 60, 90, 125].map(web.durText), ["0 мин", "45 мин", "1 ч", "1 ч 30 мин", "2 ч 5 мин"]);
  assert.equal(web.dur(90 * 60), "1 ч 30 мин", "секунды — как минуты");
  assert.equal(web.dur(0), "0 мин");
});

test("защита текста для атрибута: escAttr сервера = esc окна программы на ПК", () => {
  for (const s of ["", "обычный текст", `<a href="x">&amp;</a>`, `"кавычки" & 'апостроф'`, "a<b>c"]) {
    assert.equal(desk.esc(s), srv.escAttr(s), s);
  }
  assert.equal(srv.esc(`"x" <b>`), `"x" &lt;b&gt;`, "esc для текста между тегами кавычки не трогает (stripHtml в push их не раскрывает)");
});

test("«просыпается за 7 дней»: одно число у сервера, сайта и виджета", () => {
  const server = Number(read("server", "src", "pipeline.ts").match(/\nexport const LIST_WAKE = (\d+);/)?.[1]);
  const desk = Number(widget.match(/\nconst TASK_WAKE = (\d+);/)?.[1]);
  assert.equal(server, 7, "LIST_WAKE в server/src/pipeline.ts");
  assert.equal(TASK_WAKE, server, "TASK_WAKE сайта (web/src/taskorder.ts)");
  assert.equal(desk, server, "TASK_WAKE виджета (desktop/renderer/widget.js)");
});

const t = (id: number, due_date: string | null = null, pos: number | null = null) =>
  ({ id, title: `t${id}`, due_date, pos, priority: "normal", status: "open" }) as unknown as TaskRow;
/** Наборы задач для сверки порядка: просроченные, сегодня, дальние, расставленные (pos), переход года, пусто. */
const SETS: [string, TaskRow[]][] = [
  ["2026-11-15", [t(1), t(2, "2026-11-20"), t(3, "2026-11-10"), t(4, "2026-11-15"), t(5), t(6, null), t(7, "2026-11-12"), t(8, "2026-11-22")]],
  ["2026-11-15", [t(1, null, 2), t(2), t(3, "2026-11-01", 1), t(4, "2026-11-15"), t(5, "2026-11-14"), t(6, null, 2)]],
  ["2026-12-31", [t(10, "2027-01-01"), t(11, "2026-12-31"), t(12, "2026-12-30"), t(13, "2026-12-30"), t(14)]],
  ["2026-03-01", [t(20, "2026-02-28"), t(21, "2026-02-27"), t(22, "2026-03-01"), t(23, null, 0), t(24, "2026-03-01", 3), t(25), t(26, "2026-02-28")]],
  ["2026-01-01", []],
];

/** taskOrder, dueTag, dueWhen и serverOrder виджета — в отдельном контексте, как в окне программы. */
function widgetTasks(day: string, extra: Record<string, unknown> = {}) {
  const pick = (src: string, re: RegExp, what: string) => { const m = src.match(re)?.[0]; assert.ok(m, `нет ${what}`); return m; };
  const code = [
    pick(clock, /\nfunction daysFrom\(a, b\) \{[^]*?\n\}\n/, "daysFrom в clock.js"),
    pick(clock, /\nconst WD_SHORT = .*/, "WD_SHORT в clock.js"),
    pick(clock, /\nconst wdOf = .*/, "wdOf в clock.js"),
    pick(widget, /\nconst TASK_WAKE = .*/, "TASK_WAKE в widget.js"),
    pick(widget, /\nconst taskWake = .*/, "taskWake в widget.js"),
    pick(widget, /\nconst MONTH_SHORT = .*/, "MONTH_SHORT в widget.js"),
    pick(widget, /\nconst overdue = .*/, "overdue в widget.js"),
    pick(widget, /\nfunction dueWhen\(day\) \{[^]*?\n\}\n/, "dueWhen в widget.js"),
    pick(widget, /\nfunction taskOrder\(a, b\) \{[^]*?\n\}\n/, "taskOrder в widget.js"),
    pick(widget, /\nconst serverOrder = [^]*?;\n/, "serverOrder в widget.js"),
    pick(widget, /\nconst taskSort = .*/, "taskSort в widget.js"),
    pick(widget, /\nfunction dueTag\(t\) \{[^]*?\n\}\n/, "dueTag в widget.js"),
    pick(read("desktop", "renderer", "taskgroup.js"), /\nfunction dueClass\(n\) \{[^]*?\n\}\n/, "dueClass в taskgroup.js"),
    pick(widget, /\nfunction pastLabel\(date\) \{[^]*?\n\}\n/, "pastLabel в widget.js"),
    "this.w = { taskOrder, taskSort, dueTag, dueWhen, taskWake };",
  ].join("\n");
  const ctx = vm.createContext({ data: { day, tasks: [] }, wokeFresh: () => false, taskPosWait: new Map(), plural: desk.plural, esc: (x: string) => x, humanDay: (x: string) => x, ...extra });
  vm.runInContext(code, ctx);
  return ctx as unknown as { data: { day: string; tasks: unknown[]; task_wake?: number }; taskPosWait: Map<number, unknown>; w: {
    taskOrder: (a: TaskRow, b: TaskRow) => number; taskSort: (l: TaskRow[]) => TaskRow[]; dueTag: (t: TaskRow) => string;
    dueWhen: (d: string) => string; taskWake: () => number } };
}
const ids = (l: { id: number }[]) => Array.from(l, (x) => x.id); // Array.from — массив этого контекста, не vm (иначе deepEqual не сходится по прототипу)

test("порядок задач: сервер = сайт = виджет (без шага «только что проснувшиеся», которого у сайта и сервера нет)", () => {
  for (const [day, list] of SETS) {
    const server = ids(srvTasks.taskOrder(list, day));
    const w = widgetTasks(day);
    assert.deepEqual(ids([...list].sort(w.w.taskOrder)), server, `виджет, день ${day}`);
    assert.deepEqual(ids(taskRuleOrder(list, day)), server, `сайт, день ${day}`);
    // С местами с сервера (rank) сайт и виджет ставят так же, как по своим правилам.
    const ranked = srvTasks.rankTasks(list, day) as unknown as TaskRow[];
    assert.deepEqual(ids(taskListOrder(ranked, day)), server, `сайт по rank, день ${day}`);
    w.data.tasks = ranked;
    assert.deepEqual(ids(w.w.taskSort(ranked)), server, `виджет по rank, день ${day}`);
  }
});

test("место с сервера главнее своих правил; без rank (старый сервер) — свои правила", () => {
  const day = "2026-11-15";
  const list = [t(1), t(2, "2026-11-10"), t(3)];
  // Сервер прислал другой порядок (например, переставили на телефоне, а pos ещё не пришёл) — сайт и виджет ставят по нему.
  const ranked = list.map((x, i) => ({ ...x, rank: [2, 1, 0][i] }));
  assert.deepEqual(ids(taskListOrder(ranked, day)), [3, 2, 1]);
  const w = widgetTasks(day);
  w.data.tasks = ranked;
  assert.deepEqual(ids(w.w.taskSort(ranked)), [3, 2, 1], "виджет — по rank");
  // Старый сервер: полей нет — как раньше.
  assert.deepEqual(ids(taskListOrder(list, day)), [2, 3, 1]);
  w.data.tasks = list;
  assert.deepEqual(ids(w.w.taskSort(list)), [2, 3, 1], "виджет без rank — свои правила");
  // Виджет переставил сам и ждёт сервера (taskPosWait) — свои правила, иначе строка прыгнула бы назад до ответа.
  w.data.tasks = ranked;
  w.taskPosWait.set(1, { pos: 0, ok: false });
  ranked[0].pos = 0;
  assert.deepEqual(ids(w.w.taskSort(ranked)), [2, 3, 1], "перетащенная — по pos, не по rank");
  w.taskPosWait.clear();
  // Строка не из последнего снимка (корзина, старый снимок) — свои правила.
  const stale = ranked.map((x) => ({ ...x, pos: null }));
  assert.deepEqual(ids(w.w.taskSort(stale)), [2, 3, 1], "строки не из data.tasks — свои правила");
  // Только что проснулась (6 с блика) — свои правила: шаг wokeFresh знает только виджет.
  const woke = widgetTasks(day, { wokeFresh: (x: TaskRow) => x.id === 1 });
  woke.data.tasks = ranked.map((x) => ({ ...x, pos: null }));
  assert.deepEqual(ids(woke.w.taskSort(woke.data.tasks as TaskRow[])), [2, 1, 3]);
});

test("подписи задач: метка срока и «через N дней» — сервер = сайт = виджет; готовое с сервера главнее", () => {
  for (const day of ["2026-12-05", "2026-12-31", "2026-03-01", "2028-02-29"]) {
    const w = widgetTasks(day);
    for (let n = -40; n <= 60; n++) {
      const due = addDay(day, n);
      const s = srvTasks.dueLabel(due, day);
      assert.equal(dueLabel(due, day), s, `сайт, ${day} → ${due}`);
      assert.equal(w.w.dueTag({ ...t(1, due) }).replace(/<[^>]+>/g, ""), s, `виджет, ${day} → ${due}`);
      assert.equal(w.w.dueWhen(due), srvTasks.wakeWhen(due, day), `«через N дней», ${day} → ${due}`);
    }
  }
  const w = widgetTasks("2026-12-05");
  const ready = { ...t(1, "2026-12-07"), due_text: "готово" } as TaskRow;
  assert.equal(w.w.dueTag(ready).replace(/<[^>]+>/g, ""), "готово");
  assert.equal(taskDueText(ready, "2026-12-05"), "готово");
  assert.equal(taskDueText(t(1, "2026-12-07"), "2026-12-05"), "пн", "без due_text — по своим правилам");
  assert.equal(w.w.taskWake(), 7, "старый сервер без task_wake — своё число");
  w.data.task_wake = 5;
  assert.equal(w.w.taskWake(), 5, "число с сервера главнее");
});

/** День + n дней (ключи «ГГГГ-ММ-ДД»), без часового пояса. */
function addDay(day: string, n: number) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
