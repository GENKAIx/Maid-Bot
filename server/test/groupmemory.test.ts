import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Store, type TaskGroup } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { groupMemory, preferredGroup } from "../src/groupmemory.ts";
import { type TaskBoardEdit, undoTaskBoard } from "../src/taskgroups.ts";

test("Переносы: точное исправление главнее похожих, конфликт и общие глаголы не дают подсказки", () => {
  const memory = [
    { title: "Купить корм для кота", groupId: 5 },
    { title: "Записаться к стоматологу", groupId: null },
    { title: "Оплатить счёт", groupId: 6 },
  ];
  assert.equal(preferredGroup(memory, "Оплатить СЧЕТ!"), 6);
  assert.equal(preferredGroup(memory, "Заказать корм коту"), 5);
  assert.equal(preferredGroup(memory, "Сходить к стоматологу утром"), null);
  assert.equal(preferredGroup(memory, "Купить корм для собаки"), undefined);
  assert.equal(preferredGroup(memory, "Купить хлеб"), undefined);
  assert.equal(preferredGroup(memory, "Записаться на плавание"), undefined);
  memory.unshift({ title: "Забрать корм для кота", groupId: 8 });
  assert.equal(preferredGroup(memory, "Купить корм для кота"), 5);
  assert.equal(preferredGroup(memory, "Заказать корм коту"), undefined);
  memory.unshift({ title: "Купить корм для кота", groupId: null });
  assert.equal(preferredGroup(memory, "Купить корм для кота"), null);
});

for (const pg of [false, true]) test(`${pg ? "Postgres" : "SQLite"}: предпочтения группы только по действующим переносам своего пользователя`, async t => {
  const db = pg ? new PGlite() : null;
  const store = db ? await Store.over(new PgDriver(db, fn => db.transaction(tx => fn(tx)), () => db.close())) : await Store.open(":memory:");
  t.after(() => store.close());
  const { id: uid } = await store.ensureUser("1", "Тест", "Europe/Moscow");
  const { id: friend } = await store.ensureUser("2", "Друг", "Europe/Moscow");
  const add = (title: string, user_id = uid) => store.addTask({ user_id, title, due_date: null, priority: "normal", category: "", notes: "", message_id: null });
  const group: Omit<TaskGroup, "id"> = { title: "Выходные", color: 2, style: "plain", pos: 0 };
  const gid = await store.addTaskGroup(uid, group);
  const tid = await add("Купить гирлянду");
  const move = async (id: number, group_id: number | null, groups: TaskBoardEdit["groups"] = []) => {
    const before = (await store.lockTaskPlacements(uid, [id])).get(id)!;
    const after = { ...before, pos: (before.pos ?? 0) + 1, group_id };
    const edit = { groups, tasks: [{ before, after }] };
    assert.ok(await store.setTaskPlacement(uid, before, after));
    await store.logAction(uid, 1, "edit", "task_groups", gid, edit);
    return edit;
  };
  const memory = () => groupMemory(store, uid);
  await move(tid, null);
  assert.deepEqual(await memory(), [], "перестановка внутри списка");
  await move(tid, gid);
  assert.deepEqual(await memory(), [{ title: "Купить гирлянду", groupId: gid }]);
  assert.deepEqual(await groupMemory(store, friend), []);
  const out = await move(tid, null);
  assert.deepEqual(await memory(), [{ title: "Купить гирлянду", groupId: null }]);
  assert.ok(await store.transaction(() => undoTaskBoard(store, uid, out)));
  await store.markUndone((await store.actionsOf(1))[0].id);
  await store.updateTask(tid, { title: "Купить салфетки", status: "done" });
  assert.deepEqual(await memory(), [{ title: "Купить салфетки", groupId: gid }], "отмена, актуальное название, завершение");
  await store.writeTaskGroup(uid, gid, null);
  assert.deepEqual(await memory(), [], "группа недоступна");
  await store.writeTaskGroup(uid, gid, group);
  await store.updateTask(tid, { status: "deleted" });
  assert.deepEqual(await memory(), [], "корзина");

  const id = await add("Купить свечи");
  await move(id, gid, [{ before: null, after: { id: gid, ...group } }]);
  assert.deepEqual(await memory(), [], "подтверждение предложения не считается переносом");
  await move(id, null, [{ before: { id: gid, ...group }, after: null }]);
  const foreign = await add("Чужая задача", friend);
  const log = (id: number) => store.logAction(uid, 1, "update", "task_groups", gid, {
    groups: [], tasks: [{ before: { id, group_id: gid }, after: { id, group_id: null } }],
  });
  await log(foreign);
  assert.deepEqual(await memory(), [], "расформирование и чужая задача");
  await log(id);
  assert.deepEqual(await memory(), [{ title: "Купить свечи", groupId: null }], "явная просьба");
  await store.setTaskPlacement(uid, (await store.lockTaskPlacements(uid, [id])).get(id)!, { group_id: gid, pos: null });
  assert.deepEqual(await memory(), [], "задача уже в другом месте");
});
