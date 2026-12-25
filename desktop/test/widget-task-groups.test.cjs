// Список в виджете группируется после отбора дня и применения общего лимита.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = (file) => fs.readFileSync(path.join(__dirname, "..", "renderer", file), "utf8");

function setup() {
  const calls = [];
  const data = {
    account: 98, tasks: [{ id: 1, group_id: 23 }, { id: 2, group_id: 23 }, { id: 3 }, { id: 4, group_id: 24 }],
    task_groups: [
      { id: 23, title: '<Дом> "Кухня"', color: 2, style: "outline", open: 3, done: 5 },
      { id: 24, title: "Работа", color: 1, style: "plain", open: 1, done: 0 },
    ],
    ungrouped_tasks: { open: 31, done: 45 },
  };
  const ctx = vm.createContext({
    data, folded: { "tg-98-23": true }, widgetTaskGroups: {}, FOLD_ICON: "<svg/>",
    leavingRows: new Map(), doneNow: new Map(), taskDone: new Map(), binTasks: new Map(), taskPosWait: new Map(),
    maid: { api: async (method, endpoint, body) => { calls.push([method, endpoint, body]); return { undo: 3 }; }, changed() {} },
    say: (_text, opts) => calls.push(opts.undo), load: () => calls.push("load"), errText: String,
  });
  const esc = read("common.js").match(/^const esc = .*$/m)[0];
  const dropOrder = read("taskdrag.js").match(/function taskDropOrder\([^]*?\n\}/)[0];
  vm.runInContext([esc, dropOrder, read("groupicons.js"), read("groupview.js"), read("taskgroup.js")].join("\n"), ctx);
  return { ctx, data, groups: ctx.widgetTaskGroups, calls };
}

test("Метка закрытой папки учитывает скрытые задачи и самый старый план", () => {
  const { ctx, data, groups } = setup();
  data.day = "2026-12-25";
  ctx.daysFrom = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;
  const options = { openTasks: [{ id: 8, group_id: 23, due_date: "2026-12-26" }], shownTasks: [], finishedTasks: [], visibleDone: [],
    plans: [{ id: 9, group_id: 23, date_iso: "2026-12-23" }], planItem: () => "план" };
  assert.match(groups.rows(options)[1], /tg-deadline over/);
  options.plans[0].date_iso = "2026-12-24";
  assert.match(groups.rows(options)[1], /tg-deadline yesterday/);
  options.plans = [];
  assert.match(groups.rows(options)[1], /tg-deadline near/);
  options.openTasks[0].due_date = null;
  assert.doesNotMatch(groups.rows(options)[1], /tg-deadline/);
});

test("Один номер у плана и задачи, разные группы, выполненный план остаётся в счёте", () => {
  const { groups } = setup();
  const options = { openTasks: [{ id: 8, group_id: 23 }], shownTasks: [{}], finishedTasks: [], visibleDone: [],
    taskItem: t => "task-" + t.id, plans: [{ id: 8, group_id: 24 }], planItem: e => "plan-" + e.id,
    donePlans: [{ id: 9, group_id: 24 }], donePlanItem: e => "done-" + e.id, showDonePlans: true };
  const [, first, second] = groups.rows(options);
  assert.match(first, /Выполнено сегодня 0 из 1">1<.*task-8/);
  assert.doesNotMatch(first, /plan-8/);
  assert.match(second, /Выполнено сегодня 1 из 2">1<.*plan-8.*done-9/);
  assert.doesNotMatch(second, /task-8/);
  const hidden = groups.rows({ ...options, showDonePlans: false })[2];
  assert.match(hidden, /Выполнено сегодня 1 из 2">1<.*plan-8/);
  assert.doesNotMatch(hidden, /done-9/);
});

test("Счёт по списку дня, включая скрытые отметки и «Показать ещё», даже в свёрнутой группе", () => {
  const { ctx, data, groups } = setup();
  const finishedTasks = [{ id: 9, group_id: 23 }, { id: 8 }];
  const options = { openTasks: data.tasks.slice(0, 3), shownTasks: data.tasks.slice(0, 1),
    finishedTasks, visibleDone: [], taskItem: (t) => "+" + t.id, doneItem: (t) => "-" + t.id };
  const [loose, first, second] = groups.rows(options);
  assert.match(loose, /tg-c0 tg-plain.*Без группы.*1 из 2">1<.*Показать ещё 1/);
  assert.match(first, /tg-c2 tg-outline.*aria-expanded="false".*&lt;Дом&gt; &quot;Кухня&quot;.*1 из 3">2<.* inert.*\+1.*Показать ещё 1/);
  assert.doesNotMatch(first, /<Дом>|\+2|>-9</);
  assert.match(second, /tg-c1 tg-plain.*Задачи за пределами списка/);
  assert.doesNotMatch(second, /\+4|tg-count/);
  const expanded = groups.rows({ ...options, shownTasks: options.openTasks });
  assert.match(expanded[0], /1 из 2">1<.*\+3/);
  assert.match(expanded[1], /1 из 3">2<.*\+2/);
  ctx.leavingRows.set("t1", { gone: true });
  const marked = groups.rows({ ...options, visibleDone: finishedTasks });
  assert.match(marked[1], /2 из 3">1<.*-9<\/ul>/);
  assert.match(marked[0], /-8<\/ul>/);
  ctx.leavingRows.clear();
  assert.match(groups.rows(options)[1], /1 из 3">2</, "Вернуть снимает местную отметку");
  data.account++;
  assert.match(groups.rows(options)[1], /aria-expanded="true"/, "сворачивание привязано к аккаунту");
});

test("Отметка до ответа, подтверждение, перенос и снятие галочки с другого устройства", () => {
  const { data, groups } = setup();
  const task = data.tasks[0];
  const options = { openTasks: [], shownTasks: [], visibleDone: [], finishedTasks: [task], taskItem: t => "+" + t.id };
  // После keepDone задача уже в finishedTasks, хотя в последнем ответе сервера ещё открыта.
  assert.match(groups.rows(options)[1], /tg-count full.*1 из 1"><svg.*Все задачи в списке выполнены/);
  data.tasks = data.tasks.filter(t => t.id !== task.id);
  assert.match(groups.rows(options)[1], /tg-count full.*1 из 1"><svg/);
  const moved = groups.rows({ ...options, finishedTasks: [{ ...task, group_id: 24 }] });
  assert.doesNotMatch(moved[1], /tg-count/);
  assert.match(moved[2], /tg-count full.*1 из 1"><svg/);
  const reopened = [{ ...task, group_id: 24 }];
  const restored = groups.rows({ ...options, openTasks: reopened, shownTasks: reopened, finishedTasks: [] });
  assert.match(restored[2], /0 из 1">1<.*\+1/);
  assert.doesNotMatch(restored[2], /tg-count full/);
});

test("Перенос мышью перед заданной строкой, контроль снимка и синхронизация", async () => {
  const { ctx, data, groups, calls } = setup();
  const d = { id: 4, owners: new Map([[4, 24]]), account: data.account, groups: [23, 24], dest: { group: 23, before: 2 } };
  await groups.drop(d);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ["POST", "/api/task-groups/move", { ids: [4], group_id: 23, before_id: 2, if_groups: [{ id: 4, group_id: 24 }] }],
    3, "load",
  ]);
  calls.length = 0;
  ctx.doneNow.set(4, {});
  await groups.drop(d);
  ctx.doneNow.clear();
  data.tasks[3].group_id = 23;
  await groups.drop(d);
  data.tasks[3].group_id = 24;
  data.account++;
  await groups.drop(d);
  assert.equal(calls.some(Array.isArray), false, "нельзя перенести закрытую, уже перенесённую или чужую задачу");
});

test("«Без группы» между карточками, наверху и внизу, даже если группы пусты", async () => {
  const { ctx, data, groups, calls } = setup();
  const rows = () => Array.from(groups.rows({ openTasks: [], finishedTasks: [], visibleDone: [] }),
    html => Number(html.match(/data-tg="(\d+)"/)[1]));
  assert.deepEqual(rows(), [0, 23, 24]);
  data.task_groups[0].pos = -3; // После расформирования возможны пропуски в позициях.
  data.task_groups[1].pos = 0;
  assert.deepEqual(rows(), [23, 0, 24]);
  const drag = { account: data.account, isGroup: true, id: 0, groups: rows() };
  await groups.drop({ ...drag, dest: { before: null } });
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), [
    "POST", "/api/task-groups/order", { ids: [23, 24, 0], if_ids: [23, 0, 24] },
  ]);
  data.task_groups[1].pos = -1;
  assert.deepEqual(rows(), [23, 24, 0]);
  calls.length = 0;
  await groups.drop({ ...drag, id: 23, groups: rows(), dest: { before: 0 } });
  assert.deepEqual(Array.from(calls[0][2].ids), [24, 23, 0], "ноль — допустимая граница вставки");
  assert.equal(ctx.folded["tg-98-23"], true);
});

test("Перенос группы на заголовок длинной карточки и в промежуток между карточками", () => {
  const { ctx } = setup();
  vm.runInContext(read("taskdrag.js").match(/function taskGroupAt\([^]*?\n\}/)[0], ctx);
  const cards = [0, 90, 604].map(top => ({
    classList: { add(cls) { this.marker = cls; } }, getBoundingClientRect: () => ({ top }),
  }));
  function drag(id, py, card) {
    const d = { id, py, cards, groups: [0, 23, 24] };
    ctx.taskGroupAt(d, card);
    if (d.dest) return [cards.indexOf(d.marker), d.marker.classList.marker, d.dest.before];
  }
  assert.deepEqual(drag(0, 96, cards[1]), [1, "tg-after", 24]);
  assert.deepEqual(drag(24, 96, cards[1]), [1, "tg-before", 23]);
  assert.deepEqual(drag(24, 3, cards[0]), [0, "tg-before", 0]);
  assert.deepEqual(drag(0, 602, null), [1, "tg-after", 24]);
  assert.deepEqual(drag(23, 700, null), [2, "tg-after", null]);
  assert.equal(drag(23, 88, null), undefined);
  assert.equal(drag(23, 96, cards[1]), undefined);
});
