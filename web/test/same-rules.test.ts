import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import * as srv from "../../server/src/format.ts";
import * as web from "../src/format.ts";
import { TASK_WAKE, taskListOrder } from "../src/taskorder.ts";
import type { TaskRow } from "../src/types.ts";

// Одни правила в трёх частях (ревью К-05, 04.12.2026; каталог 01, «Одни правила в трёх частях»). Сервер (TypeScript), сайт
// (TypeScript) и программа на ПК (обычный JS окна) не делят код, поэтому у каждой своя копия; здесь копии сверяются на наборе
// входов, как look-ids.test.cjs сверяет цвета Рины: минуты → «ЧЧ:ММ», склонение, длительность, защита текста для атрибута,
// «просыпается за 7 дней» и порядок задач (сайт = виджет без 6-секундного шага «только что проснувшиеся»).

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

test("порядок задач: сайт = виджет (без шага «только что проснувшиеся», которого у сайта нет)", () => {
  const order = widget.match(/\nfunction taskOrder\(a, b\) \{[^]*?\n\}\n/)?.[0];
  const overdue = widget.match(/\nconst overdue = .*/)?.[0];
  const daysFrom = clock.match(/\nfunction daysFrom\(a, b\) \{[^]*?\n\}\n/)?.[0];
  assert.ok(order && overdue && daysFrom, "нет taskOrder / overdue в widget.js или daysFrom в clock.js");
  const t = (id: number, due_date: string | null = null, pos: number | null = null) =>
    ({ id, title: `t${id}`, due_date, pos, priority: "normal", status: "open" }) as unknown as TaskRow;
  const sets: [string, TaskRow[]][] = [
    ["2026-11-15", [t(1), t(2, "2026-11-20"), t(3, "2026-11-10"), t(4, "2026-11-15"), t(5), t(6, null), t(7, "2026-11-12"), t(8, "2026-11-22")]],
    ["2026-11-15", [t(1, null, 2), t(2), t(3, "2026-11-01", 1), t(4, "2026-11-15"), t(5, "2026-11-14"), t(6, null, 2)]],
    ["2026-12-31", [t(10, "2027-01-01"), t(11, "2026-12-31"), t(12, "2026-12-30"), t(13, "2026-12-30"), t(14)]],
    ["2026-01-01", []],
  ];
  for (const [day, list] of sets) {
    const ctx = vm.createContext({ data: { day }, wokeFresh: () => false });
    vm.runInContext(`${daysFrom}\n${overdue}\n${order}\nthis.taskOrder = taskOrder;`, ctx);
    const deskIds = [...list].sort(ctx.taskOrder as (a: TaskRow, b: TaskRow) => number).map((x) => x.id);
    const webIds = taskListOrder(list, day).map((x) => x.id);
    assert.deepEqual(webIds, deskIds, `день ${day}`);
  }
});
