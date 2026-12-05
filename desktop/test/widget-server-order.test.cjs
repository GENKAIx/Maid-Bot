// Порядок задач и подписи с сервера (ревью К-05, шаг 2, 05.12.2026): /api/today даёт задаче место (rank), метку срока (due_text),
// «через N дней» (wake_text) и task_wake. Виджет ставит строки по rank, пока в списке ничего не переставлено здесь же, и свои
// правила (taskOrder, dueTag, dueWhen, TASK_WAKE) берёт только для мгновенного отклика и старого сервера без этих полей.
// Сверка копий с сервером — web/test/same-rules.test.ts; здесь — что список и мини-карточка идут через taskSort, а подписи —
// через поля сервера.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

const src = widgetSrc();
const pick = (re, what) => { const m = src.match(re)?.[0]; assert.ok(m, `нет ${what}`); return m; };

test("список задач и мини-карточка сортируются через taskSort, не прямо taskOrder", () => {
  assert.doesNotMatch(src, /\.sort\(taskOrder\)/);
  assert.match(src, /const tasks = taskSort\(listed\);/);
  assert.match(src, /renderMini\(taskSort\(awake\)/);
});

test("подписи: due_text, wake_text и task_wake с сервера главнее своих", () => {
  assert.match(src, /typeof t\.due_text === "string" \? t\.due_text :/);
  assert.match(src, /⏰ \$\{esc\(t\.wake_text \?\? dueWhen\(t\.due_date\)\)\}/);
  assert.match(src, /\$\{woke\[0\]\.wake_text \?\? dueWhen\(woke\[0\]\.due_date\)\}/);
  assert.match(src, /const asleep = .*> taskWake\(\);/);
});

test("taskSort: rank с сервера; перетащили, проснулась, старая строка или нет rank — свои правила", () => {
  const code = [
    "const daysFrom = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);",
    pick(/\nconst overdue = .*/, "overdue"),
    pick(/\nfunction taskOrder\(a, b\) \{[^]*?\n\}\r?\n/, "taskOrder"),
    pick(/\nconst serverOrder = [^]*?;\r?\n/, "serverOrder"),
    pick(/\nconst taskSort = .*/, "taskSort"),
    "this.taskSort = taskSort;",
  ].join("\n");
  const woke = new Set();
  const ctx = vm.createContext({ data: { day: "2026-11-15", tasks: [] }, taskPosWait: new Map(), wokeFresh: (t) => woke.has(t.id) });
  vm.runInContext(code, ctx);
  const ids = (l) => Array.from(l, (t) => t.id).join(",");
  const t = (id, due_date, rank) => ({ id, due_date, pos: null, ...(rank === undefined ? {} : { rank }) });
  // Сервер поставил иначе, чем свои правила (просроченная 2 была бы первой) — виджет верит серверу.
  ctx.data.tasks = [t(1, null, 0), t(2, "2026-11-10", 2), t(3, null, 1)];
  assert.equal(ids(ctx.taskSort(ctx.data.tasks)), "1,3,2");
  // Подмножество снимка (без строк «в ленте планов») — тоже по rank.
  assert.equal(ids(ctx.taskSort([ctx.data.tasks[1], ctx.data.tasks[0]])), "1,2");
  // Перетаскивание ждёт ответа сервера — свои правила (с pos поверх снимка).
  ctx.taskPosWait.set(1, { pos: 0, ok: false });
  assert.equal(ids(ctx.taskSort(ctx.data.tasks)), "2,3,1");
  ctx.taskPosWait.clear();
  // Только что проснулась — свои правила (шаг «проснувшиеся» есть только у виджета).
  woke.add(3);
  assert.equal(ids(ctx.taskSort(ctx.data.tasks)), "2,3,1");
  woke.clear();
  // Строка не из последнего снимка (корзина) — свои правила.
  assert.equal(ids(ctx.taskSort([...ctx.data.tasks, t(9, null, 0)])), "2,9,3,1");
  // Старый сервер без rank — как раньше.
  ctx.data.tasks = [t(1, null), t(2, "2026-11-10"), t(3, null)];
  assert.equal(ids(ctx.taskSort(ctx.data.tasks)), "2,3,1");
});
