import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { canOffer, type GroupOffer } from "../src/autogroups.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { Pipeline } from "../src/pipeline.ts";

async function setup(t: TestContext, pg = false) {
  const db = pg ? new PGlite() : null;
  const s = db ? await Store.over(new PgDriver(db, fn => db.transaction(tx => fn(tx)), () => db.close())) : await Store.open(":memory:");
  t.after(() => s.close());
  const u = await s.ensureUser("1", "Тест", "Europe/Moscow");
  const other = await s.ensureUser("2", "Друг", "Europe/Moscow");
  const group = (title: string, user = u) => s.addTaskGroup(user.id, { title, color: 3, pos: 0, style: "plain" });
  let answer: unknown, n = 0;
  const prompts: string[] = [];
  const pipe = new Pipeline(s, async messages => { prompts.push(messages[0].content); return JSON.stringify(answer); });
  const run = (text: string, json: unknown = { tasks: [{ title: text }] }, user = u) => {
    answer = json;
    return pipe.handle({ user, text, source: "desktop", sourceId: String(++n) });
  };
  const health = async () => {
    assert.equal((await run("Сдать анализы")).proposal, undefined);
    assert.equal((await run("Записаться к стоматологу")).proposal, undefined);
    return run("Пройти медосмотр");
  };
  return { s, u, other, group, run, prompts, pipe, health };
}

for (const pg of [false, true]) test(`${pg ? "Postgres" : "SQLite"}: одна папка по согласию, без копий, со своим откатом`, async t => {
  const { s, u, other, group, health, pipe, run } = await setup(t, pg);
  await group("Здоровье", other);
  const r = await health();
  const q = r.proposal!;
  assert.equal(q.group!.icon, "heart");
  assert.equal(q.group!.color, 2);
  assert.equal(q.group!.title, "Здоровье");
  assert.equal(q.items[0].detail, "3 задачи");
  assert.equal(q.add, "Создать группу");
  assert.equal((await s.taskGroups(u.id)).length, 0);
  const before = await s.openTasks(u.id);
  assert.deepEqual(new Set(q.group!.titles), new Set(before.map(t => t.title)));
  assert.equal(await pipe.currentProposal(other, q.id), null);
  assert.equal((await pipe.decideProposal(other, q.id, "add")).done, false);
  assert.equal((await pipe.decideProposal(u, q.id, "remind")).done, false);
  assert.equal((await pipe.decideProposal(u, q.id, "add", [])).done, false);
  assert.equal(await pipe.toggleProposal(u, q.id, 0), null);
  const results = await Promise.all([pipe.decideProposal(u, q.id, "add"), pipe.decideProposal(u, q.id, "add")]);
  assert.equal(results.filter(a => a.done).length, 1);
  const yes = results.find(a => a.done)!;
  assert.ok(yes.undoable && yes.messageId && yes.messageId !== r.messageId);
  const groups = await s.taskGroups(u.id);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].icon, "heart");
  assert.equal(groups[0].color, 2);
  assert.deepEqual((await s.openTasks(u.id)).map(t => ({ ...t })), before.map(t => ({ ...t, group_id: groups[0].id })));
  assert.equal((await pipe.currentProposal(u, q.id))!.status, "accepted");
  await pipe.undo(u, yes.messageId);
  assert.equal((await s.taskGroups(u.id)).length, 0);
  assert.deepEqual(await s.openTasks(u.id), before);
  assert.equal((await run("Купить лекарства")).proposal, undefined);
});

test("автовыбор учитывает только свои группы, исправления сильнее догадки, прямая команда сильнее исправления", async t => {
  const { s, u, other, group, run, pipe, prompts } = await setup(t);
  const ny = await group("Новый год");
  const home = await group("Дом");
  await group("Закрытая папка", other);
  const first = await run("Купить гирлянду");
  assert.equal(prompts.length, 1);
  assert.doesNotMatch(prompts[0], /Закрытая папка/);
  assert.match(first.changes![0].detail!, /Новый год/);
  const [task] = await s.openTasks(u.id);
  assert.equal(task.group_id, ny);
  const move = (group: string) => run(`Перенеси купить гирлянду в группу ${group}`,
    { edits: [{ kind: "task", action: "group", id: task.id, group }] });
  await move("Дом");
  const hint = { tasks: [{ title: "Купить гирлянду", sort: { match: "Новый год" } }] };
  const repeat = await run("Купить гирлянду", hint);
  assert.match(repeat.changes![0].detail!, /Дом/);
  assert.equal((await s.openTasks(u.id)).filter(t => t.group_id === home).length, 2);
  const explicit = await run("Добавь купить гирлянду в группу Новый год", { tasks: [{ title: task.title, group: "Новый год" }] });
  assert.match(explicit.changes![0].detail!, /Новый год/);
  // Одноимённые задачи при переносе потребуют уточнения.
  await pipe.undo(u, repeat.messageId);
  await pipe.undo(u, explicit.messageId);
  const removed = await move("Без группы");
  assert.equal((await run("Купить гирлянду", hint)).changes![0].detail, undefined);
  await pipe.undo(u, removed.messageId);
  assert.match((await run("Купить гирлянду", hint)).changes![0].detail!, /Дом/);
  assert.equal((await run("Купить гирлянду без группы", hint)).changes![0].detail, undefined);
  const misplaced = { tasks: [{ ...hint.tasks[0], group: "Новый год" }] };
  assert.equal((await run("Купить гирлянду без группы", misplaced)).changes![0].detail, undefined);
  assert.equal((await run("Купить гирлянду, не клади в группу Новый год", misplaced)).changes![0].detail, undefined);
});

test("известный по переносу проект переименовали во время разбора — новая задача остаётся отдельно", async t => {
  const { s, u, group, run } = await setup(t);
  const id = await group("Мастерская");
  const title = "Купить краску";
  const first = await run(title);
  await run("Перенеси купить краску в группу Мастерская", {
    edits: [{ kind: "task", action: "group", id: first.changes![0].ref!.id, group: "Мастерская" }],
  });
  const pipe = new Pipeline(s, async () => {
    await s.writeTaskGroup(u.id, id, { title: "Другой проект", color: 3, pos: 0, style: "plain" });
    return JSON.stringify({ tasks: [{ title }] });
  });
  const added = await pipe.handle({ user: u, text: title, source: "desktop", sourceId: "renamed" });
  assert.equal((await s.task(added.changes![0].ref!.id))?.group_id, null);
});

test("подсказка к проекту проверяется, противоречивые и ошибочные данные не мешают записи", async t => {
  const { s, u, group, run } = await setup(t);
  await group("Сайт");
  await group("Новый год");
  await run("Список", { tasks: [
    { title: "Нарисовать макет шапки", sort: { match: "Сайт" } },
    { title: "Написать другу", sort: { match: "Чужая папка" } },
    { title: "Проверить гирлянду", sort: { match: "Сайт" } },
    { title: "Встреча", sort: { color: -1, icon: "script" } },
  ] });
  const saved = await s.openTasks(u.id);
  assert.equal(saved.length, 4);
  assert.deepEqual(saved.filter(t => t.group_id != null).map(t => t.title), ["Нарисовать макет шапки"]);
});

test("случайная подсказка не смешивает две известные темы и не создаёт вторую «Без группы»", async t => {
  const { s, u, group, run } = await setup(t);
  await group("Здоровье");
  await run("Купить гирлянду", { tasks: [{ title: "Купить гирлянду", sort: { match: "Здоровье" } }] });
  assert.equal((await s.openTasks(u.id))[0].group_id, null);
  const peers: number[] = [];
  for (const name of ["Распечатать билеты", "Разменять деньги"]) peers.push((await run(name)).changes![0].ref!.id);
  const hinted = (title: string, topic: string) => run(title, { tasks: [{ title, sort: { topic, peers } }] });
  assert.equal((await hinted("Заказать ёлку", "Отпуск")).proposal, undefined);
  assert.equal((await hinted("Проверить рейс", "Без  группы")).proposal, undefined);
});

test("предложение по общей теме из разбора не берёт чужие, закрытые и уже разложенные задачи", async t => {
  const { s, u, group, other, run } = await setup(t);
  await group("Новый год");
  const ids = [];
  for (const name of ["Забронировать отель", "Продлить загранпаспорт", "Найти гид", "Купить гирлянду"]) {
    ids.push((await run(name)).changes![0].ref!.id);
  }
  await s.updateTask(ids[2], { status: "done" });
  ids.push((await run("Собрать чемодан", undefined, other)).changes![0].ref!.id);
  const task = { title: "Выбрать рейс", sort: { topic: "Отпуск", peers: ids, icon: "star", color: 3 } };
  const r = await run(task.title, { tasks: [task] });
  assert.deepEqual(r.proposal?.group, { title: "Отпуск", color: 3, icon: "star", titles: ["Выбрать рейс", "Забронировать отель", "Продлить загранпаспорт"] });
  await s.updateTask(ids[0], { title: "Другое дело" });
  const restarted = new Pipeline(s, async () => { throw new Error("не нужен повторный запрос"); });
  assert.equal((await restarted.decideProposal(u, r.proposal!.id, "add")).done, false);
  assert.equal((await s.taskGroups(u.id)).length, 1);
});

test("семь дней между вопросами и 30 дней после отказа по теме, независимо от перезапуска", async t => {
  const { s, u, other, health, pipe, run } = await setup(t);
  const p = (await health()).proposal!;
  const start = Date.now();
  await pipe.decideProposal(u, p.id, "decline");
  assert.equal((await s.openTasks(u.id)).length, 3);
  assert.equal((await run("Проверить зрение у врача")).proposal, undefined);
  const [row] = await s.recentGroupOffers(u.id);
  const [same] = JSON.parse(row.items) as GroupOffer[];
  const next = { ...same, title: "Книги", tasks: [] };
  const after = (days: number) => start + days * 86_400_000;
  assert.equal(await canOffer(s, u.id, next, after(6)), false);
  assert.equal(await canOffer(s, u.id, next, after(8)), true);
  assert.equal(await canOffer(s, u.id, same, after(29)), false);
  assert.equal(await canOffer(s, u.id, same, after(31)), true);
  assert.equal(await canOffer(s, other.id, same, start), true);
});

test("изменённое дело, отмена и повторная доставка не дают собрать устаревшую группу", async t => {
  const { s, u, pipe, health } = await setup(t);
  const r = await health();
  const q = r.proposal!;
  const again = await pipe.handle({ user: u, text: "Пройти медосмотр", source: "desktop", sourceId: "3" });
  assert.equal(again.duplicate, true);
  assert.equal((await s.recentGroupOffers(u.id)).length, 1);
  const [item] = await s.openTasks(u.id);
  await s.updateTask(item.id, { status: "done" });
  assert.equal((await pipe.currentProposal(u, q.id))!.status, "expired");
  await pipe.undo(u, r.messageId);
  assert.equal((await pipe.decideProposal(u, q.id, "add")).done, false);
  assert.equal((await s.taskGroups(u.id)).length, 0);
});
