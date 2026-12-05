// Свой порядок задач перетаскиванием (widget.js: taskOrder с pos, taskDropOrder, applyTaskPos, taskDragAt, taskDragEnd)
// без Electron и браузера. 01.12.2026: строку в списке «Задачи» тянут мышью — соседи расступаются, отпустил — порядок уходит
// на сервер (POST /api/tasks/order) и держится после перезапуска; новые задачи (без pos) встают над расставленными.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const dir = path.join(__dirname, "..", "renderer");
const src = widgetSrc();
const css = fs.readFileSync(path.join(dir, "style.css"), "utf8");
const fake = fs.readFileSync(path.join(__dirname, "stress", "fake-server.cjs"), "utf8");
const fn = (name) => src.match(new RegExp(`\\n(?:async )?function ${name}\\([^]*?\\n\\}\\r?\\n`))?.[0];
for (const f of ["taskOrder", "taskDropOrder", "applyTaskPos", "taskDragAt", "taskDragEnd", "saveTaskOrder", "taskDragStart"]) check(fn(f), `в widget.js нет ${f}`);

// Разметка и связи: строки задач помечены data-tid, render ждёт конца перетаскивания, опрос не откатывает отправленный порядок.
check(/data-woke="\$\{t\.id\}" data-tid="\$\{t\.id\}"/.test(src), "у проснувшейся задачи нет data-tid");
check(/\} data-tid="\$\{t\.id\}">\$\{tickBtn\("check", `data-done/.test(src), "у обычной задачи нет data-tid");
check(/function render\(\) \{\r?\n[^\n]*\r?\n\s*if \(taskDrag\?\.on\) return void \(taskDrag\.redraw = true\);/.test(src), "render не ждёт конца перетаскивания");
check(/\n\s*applyTaskPos\(data\.tasks\);[^\n]*\r?\n\s*forgetReopened\(data\.tasks\);/.test(src), "опрос не накладывает отправленный порядок");
check(/maid\.api\("POST", "\/api\/tasks\/order", \{ ids \}\)/.test(src), "порядок не уходит на сервер");
check(/const TASK_DRAG_SLOP = 6;/.test(src), "порог сдвига не 6 px, как у карточек планов");
check(/\.t-sorting li\[data-tid\] \{ transition: transform \.15s/.test(css), "соседи не расступаются плавно");
check(/prefers-reduced-motion: reduce\) \{ \.w \.list\.t-sorting li\[data-tid\] \{ transition: none; \}/.test(css), "нет блока «меньше движения»");
check(/p === "\/api\/tasks\/order"/.test(fake), "стенд не знает /api/tasks/order");

const ctx = {
  data: { day: "2026-12-01" },
  overdue: (t) => Boolean(t.due_date) && t.due_date < "2026-12-01",
  wokeFresh: () => false,
  taskPosWait: new Map(),
};
vm.createContext(ctx);
try {
  vm.runInContext([fn("taskOrder"), fn("taskDropOrder"), fn("applyTaskPos")].join("\n"), ctx);
  const t = (id, pos = null, due_date = null) => ({ id, title: `t${id}`, due_date, priority: "normal", pos });
  // Без своего порядка — как раньше: просроченная сверху, новые сверху.
  const plain = [t(1), t(2), t(3, null, "2026-11-28")].sort(ctx.taskOrder).map((x) => x.id);
  check(JSON.stringify(plain) === "[3,2,1]", `без pos: ${plain}`);
  // Расставленные — по pos; новые (pos пуст) — над ними; просроченная с местом стоит, где поставили.
  const mixed = [t(1, 2), t(2, 0), t(3, 1, "2026-11-28"), t(7), t(8)].sort(ctx.taskOrder).map((x) => x.id);
  check(JSON.stringify(mixed) === "[8,7,2,3,1]", `с pos: ${mixed}`);

  check(JSON.stringify(ctx.taskDropOrder([1, 2, 3, 4], 1, 4)) === "[2,3,1,4]", "вниз перед 4");
  check(JSON.stringify(ctx.taskDropOrder([1, 2, 3, 4], 4, 1)) === "[4,1,2,3]", "наверх");
  check(JSON.stringify(ctx.taskDropOrder([1, 2, 3, 4], 2, null)) === "[1,3,4,2]", "в конец");

  // Опрос со старым порядком не откатывает отправленный; сервер подтвердил и вернул тот же — ожидание снято.
  ctx.taskPosWait.set(5, { pos: 0, ok: false });
  ctx.taskPosWait.set(6, { pos: 1, ok: true });
  ctx.taskPosWait.set(9, { pos: 2, ok: true });
  const snap = [t(5, 3), t(6, 1)];
  ctx.applyTaskPos(snap);
  check(snap[0].pos === 0, "неподтверждённый порядок не наложен поверх снимка");
  check(!ctx.taskPosWait.has(6) && ctx.taskPosWait.has(5), "подтверждённый и вернувшийся не снят с ожидания");
  check(!ctx.taskPosWait.has(9), "задача, которой больше нет, осталась в ожидании");
} catch (e) {
  check(false, `порядок оборвался: ${e?.stack ?? e}`);
}

// Само перетаскивание на поддельных строках: три строки по 20 px с зазором 6; первую тянут под третью.
try {
  const row = (id, top) => ({ dataset: { tid: String(id) }, style: { transform: "" }, top, classList: { add() {}, remove() {} } });
  const rows = [row(1, 100), row(2, 126), row(3, 152)];
  let sent = null, eaten = 0;
  const d = {
    id: 1, li: rows[0], on: true, rows, from: 0, k: 0, step: 26, grab: 5, py: 0, raf: 0,
    ul: { classList: { remove() {} } },
    boxes: rows.map((r) => ({ top: r.top, h: 20 })),
  };
  const dctx = {
    $: () => ({ scrollTop: 0 }),
    taskDrag: d,
    taskIdsShown: [1, 2, 3, 9],
    saveTaskOrder: (ids) => { sent = ids; },
    render: () => {},
    cancelAnimationFrame: () => {},
    window: { addEventListener: () => eaten++, removeEventListener: () => {} },
    setTimeout: () => 0,
  };
  vm.createContext(dctx);
  vm.runInContext([fn("taskDragAt"), fn("taskDragEnd"), fn("taskDropOrder")].join("\n"), dctx);
  d.py = 130; // строка 125–145: нижний край прошёл середину второй (136), но не третьей (162)
  dctx.taskDragAt(d);
  check(d.k === 1, `строка встала не после второй: k=${d.k}`);
  check(rows[1].style.transform === "translateY(-26px)" && rows[2].style.transform === "", `соседи: ${rows[1].style.transform} | ${rows[2].style.transform}`);
  d.py = 400; // дальше конца списка — упирается в низ
  dctx.taskDragAt(d);
  check(d.k === 2 && rows[0].style.transform === "translateY(52px)", `низ списка: k=${d.k}, ${rows[0].style.transform}`);
  dctx.taskDragEnd(true);
  check(JSON.stringify(sent) === "[2,3,1,9]", `ушёл порядок ${JSON.stringify(sent)} (ниже последней показанной — перед следующей за ней)`);
  check(rows.every((r) => r.style.transform === "") && eaten === 1, "после отпускания сдвиги не сняты или щелчок не съеден");
  check(dctx.taskDrag === null, "перетаскивание не закончилось");

  // Третью — наверх до упора: встаёт первой (середины у края совпадают — всё равно первая).
  sent = null;
  rows.forEach((r) => { r.style.transform = ""; });
  const up = { ...d, li: rows[2], id: 3, from: 2, k: 2, py: 0 };
  dctx.taskDrag = up;
  dctx.taskDragAt(up);
  check(up.k === 0 && rows[0].style.transform === "translateY(26px)" && rows[1].style.transform === "translateY(26px)", `верх списка: k=${up.k}`);
  dctx.taskDragEnd(true);
  check(JSON.stringify(sent) === "[3,1,2,9]", `наверх ушёл порядок ${JSON.stringify(sent)}`);

  // Строка в две строки (1.12.2026: «Создать инструмент для парсинга…» не вставала первой): высокую вторую — наверх до упора.
  sent = null;
  const tall = [row(1, 100), row(2, 126), row(3, 188)];
  const tb = [{ top: 100, h: 20 }, { top: 126, h: 56 }, { top: 188, h: 20 }];
  const t2 = { ...d, rows: tall, li: tall[1], id: 2, from: 1, k: 1, py: 0, step: 62, boxes: tb };
  dctx.taskDrag = t2;
  dctx.taskDragAt(t2);
  check(t2.k === 0 && tall[0].style.transform === "translateY(62px)", `высокая наверх: k=${t2.k}`);
  t2.py = 999; // и вниз до упора — последней
  dctx.taskDragAt(t2);
  check(t2.k === 2 && tall[2].style.transform === "translateY(-62px)", `высокая вниз: k=${t2.k}`);
  t2.py = 0;
  dctx.taskDragAt(t2);
  dctx.taskDragEnd(true);
  check(JSON.stringify(sent) === "[2,1,3,9]", `высокая наверх ушла как ${JSON.stringify(sent)}`);

  // Esc: порядок не уходит.
  sent = null;
  dctx.taskDrag = { ...d, k: 2 };
  dctx.taskDragEnd(false);
  check(sent === null, "Esc отправил порядок");
} catch (e) {
  check(false, `перетаскивание оборвалось: ${e?.stack ?? e}`);
}
console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
