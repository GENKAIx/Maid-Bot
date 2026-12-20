import { test } from "node:test";
import assert from "node:assert/strict";
import { beforeTask, boardOrder, buckets, groupFields, groupProblem, reorderCards, taskIds, withLoose } from "../src/taskgroups.ts";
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

test("Заголовок переносится на место карточки в обе стороны, включая «Без группы»", () => {
  const cards = withLoose(groups);
  assert.deepEqual(reorderCards(cards, 1, 3), { ids: [0, 2, 3, 1], after: true });
  assert.deepEqual(reorderCards(cards, 3, 1), { ids: [0, 3, 1, 2], after: false });
  assert.deepEqual(reorderCards(cards, 0, 2), { ids: [1, 2, 0, 3], after: true });
  assert.deepEqual(reorderCards(cards, 2, 0), { ids: [2, 0, 1, 3], after: false });
  assert.deepEqual(reorderCards(withLoose(groups.slice(0, 1)), 0, 1), { ids: [1, 0], after: true });
  assert.equal(reorderCards(cards, 0, 0), null);
  assert.equal(reorderCards(cards, 42, 0), null);
  assert.equal(reorderCards(cards, 2, 42), null);
  assert.deepEqual(cards.map(g => g.id), [0, 1, 2, 3]);
  assert.deepEqual(groups.map(g => g.id), [1, 2, 3]);
});

test("«Без группы» сохраняет место после обновления доски, даже если часть групп расформировали", () => {
  const saved = groups.map((g, i) => ({ ...g, pos: [-4, -2, 1][i] }));
  const cards = withLoose(saved);
  assert.deepEqual(cards.map(g => g.id), [1, 2, 0, 3]);
  assert.deepEqual([...buckets(saved, []).keys()], [1, 2, 0, 3]);
  assert.deepEqual(reorderCards(cards, 0, 1), { ids: [0, 1, 2, 3], after: false });
  assert.deepEqual(withLoose(saved.slice(0, 2)).map(g => g.id), [1, 2, 0]);
  assert.deepEqual(withLoose([]).map(g => g.id), [0]);
});

test("Редактор разрешает менять цвет с прежним именем и отсекает дубликаты", () => {
  assert.equal(groupProblem("В путь", groups, groups[0]), "");
  for (const name of [" ", "В  ПУТЬ ", "  Без  группы", "дОма"]) assert.ok(groupProblem(name, groups));
  assert.deepEqual(groupFields(groups[1]), { title: "Дома", color: 1, style: "outline" });
});
