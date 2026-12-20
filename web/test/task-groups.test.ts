import { test } from "node:test";
import assert from "node:assert/strict";
import { beforeTask, boardOrder, buckets, groupFields, groupProblem, reorderGroups, taskIds } from "../src/taskgroups.ts";
import type { TaskGroup, TaskRow } from "../src/types.ts";

const groups: TaskGroup[] = ["В путь", "Дома", "Работа"].map((title, i) => ({
  id: i + 1, title, pos: i, color: i, style: "outline", open: 0, done: 0,
}));
function task(id: number, group_id: number | null, pos: number | null = null, status = "open"): TaskRow {
  return { id, title: String(id), group_id, pos, status, due_date: null, priority: "normal", category: "", notes: "" };
}

test("Доска оставляет пустую группу, учитывает ручной порядок внутри каждой и показывает закрытые внизу", () => {
  const rows = [task(1, 1, 0), task(2, 1, 2), task(3, 1, 1, "done"), task(4, 2), task(5, null), task(6, 1)];
  const board = buckets(groups, boardOrder(rows, "2026-12-20"));
  assert.deepEqual([...board.values()].map(list => list.map(t => t.id)), [[5], [6, 1, 2, 3], [4], []]);
  assert.deepEqual(rows.map(t => t.id), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(buckets([], rows).get(0), rows);
});

test("Перенос набора привязан к исходным группам, опорная задача остаётся на месте", () => {
  const rows = [task(1, 1), task(2, 1), task(3, 1), task(4, 1, 1, "done")];
  const taken = [rows[1], task(5, null)];
  assert.deepEqual(taskIds(taken), { ids: [2, 5], if_groups: [{ id: 2, group_id: 1 }, { id: 5, group_id: null }] });
  assert.equal(beforeTask(rows, taken, 1, true), 3);
  assert.equal(beforeTask(rows, taken, 1, false), 1);
  assert.equal(beforeTask(rows, taken, 3, true), null);
  assert.equal(beforeTask(rows, taken, 4, false), null);
});

test("Карточки можно переставить, «Без группы» всегда первая", () => {
  assert.deepEqual(reorderGroups(groups, 1, 3, true), [2, 3, 1]);
  assert.deepEqual(reorderGroups(groups, 3, 1, false), [3, 1, 2]);
  assert.equal(reorderGroups(groups, 1, 2, false), null);
  assert.equal(reorderGroups(groups, 0, 1, false), null);
  assert.equal(reorderGroups(groups, 2, 0, false), null);
  assert.deepEqual(groups.map(g => g.id), [1, 2, 3]);
});

test("Редактор разрешает менять цвет с прежним именем и отсекает дубликаты", () => {
  assert.equal(groupProblem("В путь", groups, groups[0]), "");
  for (const name of [" ", "В  ПУТЬ ", "  Без  группы", "дОма"]) assert.ok(groupProblem(name, groups));
  assert.deepEqual(groupFields(groups[1]), { title: "Дома", color: 1, style: "outline" });
});
