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
  vm.runInContext([esc, dropOrder, read("taskgroup.js")].join("\n"), ctx);
  return { ctx, data, groups: ctx.widgetTaskGroups, calls };
}

test("Счёт по списку дня, включая скрытые отметки и «Показать ещё», даже в свёрнутой группе", () => {
  const { ctx, data, groups } = setup();
  const finishedTasks = [{ id: 9, group_id: 23 }, { id: 8 }];
  const options = { openTasks: data.tasks.slice(0, 3), shownTasks: data.tasks.slice(0, 1),
    finishedTasks, visibleDone: [], taskItem: (t) => "+" + t.id, doneItem: (t) => "-" + t.id };
  const [loose, first, second] = groups.rows(options);
  assert.match(loose, /Без группы.*1\/2.*Показать ещё 1/);
  assert.match(first, /tg-c2 tg-outline.*aria-expanded="false".*&lt;Дом&gt; &quot;Кухня&quot;.*1\/3.* inert.*\+1.*Показать ещё 1/);
  assert.doesNotMatch(first, /<Дом>|\+2|>-9</);
  assert.match(second, /tg-c1 tg-plain.*0\/0.*Задачи за пределами списка/);
  assert.doesNotMatch(second, /\+4|tg-count full/);
  const expanded = groups.rows({ ...options, shownTasks: options.openTasks });
  assert.match(expanded[0], /1\/2.*\+3/);
  assert.match(expanded[1], /1\/3.*\+2/);
  ctx.leavingRows.set("t1", { gone: true });
  const marked = groups.rows({ ...options, visibleDone: finishedTasks });
  assert.match(marked[1], /2\/3.*-9<\/ul>/);
  assert.match(marked[0], /-8<\/ul>/);
  ctx.leavingRows.clear();
  assert.match(groups.rows(options)[1], /1\/3/, "Вернуть снимает местную отметку");
  data.account++;
  assert.match(groups.rows(options)[1], /aria-expanded="true"/, "сворачивание привязано к аккаунту");
});

test("Отметка до ответа, подтверждение, перенос и снятие галочки с другого устройства", () => {
  const { data, groups } = setup();
  const task = data.tasks[0];
  const options = { openTasks: [], shownTasks: [], visibleDone: [], finishedTasks: [task], taskItem: t => "+" + t.id };
  // После keepDone задача уже в finishedTasks, хотя в последнем ответе сервера ещё открыта.
  assert.match(groups.rows(options)[1], /tg-count full.*1\/1.*Все задачи в списке выполнены/);
  data.tasks = data.tasks.filter(t => t.id !== task.id);
  assert.match(groups.rows(options)[1], /tg-count full.*1\/1/);
  const moved = groups.rows({ ...options, finishedTasks: [{ ...task, group_id: 24 }] });
  assert.match(moved[1], /0\/0/);
  assert.match(moved[2], /tg-count full.*1\/1/);
  const reopened = [{ ...task, group_id: 24 }];
  const restored = groups.rows({ ...options, openTasks: reopened, shownTasks: reopened, finishedTasks: [] });
  assert.match(restored[2], /0\/1.*\+1/);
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
