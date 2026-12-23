import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { Pipeline } from "../src/pipeline.ts";
import { zonedToUtc } from "../src/time.ts";

const tz = "Europe/Moscow";
const at = zonedToUtc("2026-12-21", "10:00", tz);
async function setup(pg = false) {
  const db = pg ? new PGlite() : null;
  const store = db ? await Store.over(new PgDriver(db, fn => db.transaction(tx => fn(tx)), () => db.close())) : await Store.open(":memory:");
  const u = await store.ensureUser("1", "Тест", tz);
  const friend = await store.ensureUser("2", "Друг", tz);
  const group = (title: string, user = u) => store.addTaskGroup(user.id, { title, color: 2, style: "outline", pos: 0 });
  const gifts = await group("Подарки");
  const home = await group("Дом");
  const foreign = await group("Чужая папка", friend);
  const calls: string[] = [];
  let result: unknown, n = 0;
  let before: (() => Promise<void>) | undefined;
  const pipe = new Pipeline(store, async messages => {
    calls.push(messages[0].content);
    await before?.();
    return JSON.stringify(result);
  });
  const run = (text: string, answer: unknown, race?: () => Promise<void>) => {
    result = answer;
    before = race;
    return pipe.handle({ user: u, text, source: "desktop", sourceId: String(++n), at });
  };
  return { store, u, pipe, run, calls, group, gifts, home, foreign };
}
const task = (group?: string, title = "Купить чай") => ({ tasks: [{ title, group, category: "еда", due_date: "2026-12-24" }] });
const move = (id: number, group: string, kind = "task") => ({ edits: [{ action: "group", kind, id, group }] });

for (const pg of [false, true]) test(`${pg ? "Postgres" : "SQLite"}: голос без «в» перед названием группы, отдельные задачи и общая отмена`, async t => {
  const { store, u, run, group, pipe } = await setup(pg);
  t.after(() => store.close());
  const id = await group("Новый год");
  const titles = ["Купить подарок маме", "Купить подарок папе", "Купить подарок сестре"];
  const result = await run("Добавь группу «Новый год». отдельными задачами. сделать подарок. Спасибо. Маме, папе, сестре.",
    { tasks: titles.map((title, i) => ({ title, group: i ? null : "Новый год" })) });
  assert.equal(result.clarify, undefined, result.text);
  const rows = await store.openTasks(u.id);
  assert.deepEqual(rows.map(row => row.title).sort(), [...titles].sort());
  assert.ok(rows.every(row => row.group_id === id));
  assert.equal((await store.taskGroups(u.id)).length, 3);
  await pipe.undo(u, result.messageId);
  assert.equal((await store.openTasks(u.id)).length, 0);
});

for (const pg of [false, true]) test(`${pg ? "Postgres" : "SQLite"}: Рина кладёт дело в названную группу и переносит между группами с отменой`, async t => {
  const { store, u, pipe, run, calls, gifts, home } = await setup(pg);
  t.after(() => store.close());
  const first = await run("Добавь купить чай в группу «Подарки»", task("подарки"));
  assert.equal(first.undoable, true);
  assert.match(first.text, /Подарки/);
  assert.match(first.changes![0].detail!, /Группа «Подарки»/);
  assert.match(calls[0], /Группы дел пользователя.*"Подарки".*"Дом"/);
  assert.doesNotMatch(calls[0], /Чужая папка/);
  const [saved] = await store.openTasks(u.id);
  assert.equal(saved.group_id, gifts);
  assert.equal(saved.title, "Купить чай");
  assert.equal(saved.category, "еда");
  assert.equal(saved.due_date, "2026-12-24");
  const sent = await run("Перенеси купить чай в группу Дом", move(saved.id, "Дом"));
  assert.match(sent.text, /теперь в группе «Дом»/);
  assert.equal((await store.openTasks(u.id)).length, 1);
  assert.equal((await store.task(saved.id))?.group_id, home);
  assert.equal((await store.task(saved.id))?.due_date, saved.due_date);
  const same = await run("Перенеси купить чай в группу Дом", move(saved.id, "Дом"));
  assert.equal(same.undoable, false);
  assert.match(same.text, /уже/);
  await pipe.undo(u, sent.messageId);
  assert.equal((await store.task(saved.id))?.group_id, gifts);
  const cleared = await run("Перенеси «Купить чай» в «Без группы»", move(saved.id, "Без группы"));
  assert.equal((await store.task(saved.id))?.group_id, null);
  await pipe.undo(u, cleared.messageId);
  assert.equal((await store.task(saved.id))?.group_id, gifts);
  await pipe.undo(u, first.messageId);
  assert.equal((await store.openTasks(u.id)).length, 0);

  const plan = await run("Добавь бассейн в 19:00 в группу Дом", task("Дом", "Бассейн в 19:00"));
  assert.equal(plan.changes![0].kind, "event");
  const [event] = await store.allEvents(u.id);
  assert.equal(event.group_id, home);
  assert.equal(event.time, "19:00");
  const alarms = await store.pendingReminders("event", event.id);
  assert.ok(alarms.length > 0);
  const transfer = await run("Перемести бассейн в группу Подарки", move(event.id, "Подарки", "event"));
  assert.equal((await store.event(event.id))?.group_id, gifts);
  assert.deepEqual(await store.pendingReminders("event", event.id), alarms);
  await pipe.undo(u, transfer.messageId);
  assert.equal((await store.event(event.id))?.group_id, home);
  assert.deepEqual(await store.pendingReminders("event", event.id), alarms);
});

test("общая группа в кавычках без подсказки модели и два разных назначения", async t => {
  const { store, run, gifts, home } = await setup();
  t.after(() => store.close());
  const tasks = [{ title: "Купить книгу" }, { title: "Купить цветы" }];
  const together = await run("Рина, добавь группу „Подарки“. Купить книгу и цветы.", { tasks });
  const split = await run("Добавь группу «Дом»: лампу, в группу «Подарки» открытку", {
    tasks: [{ title: "Лампа", group: "Дом" }, { title: "Открытка", group: "Подарки" }],
  });
  const groups = await Promise.all([...together.changes!, ...split.changes!].map(async c => (await store.task(c.ref!.id))?.group_id));
  assert.deepEqual(groups, [gifts, gifts, home, gifts]);
});

test("общая папка без кавычек, время плана и уточнение одной группы для всего списка", async t => {
  const { store, u, run, gifts, home } = await setup();
  t.after(() => store.close());
  const list = { tasks: [{ title: "Забрать заказ" }, { title: "Вручить подарок в 18:00" }] };
  await run("Добавь папку Подарки отдельными задачами забрать заказ, вручить подарок в 18:00", list);
  assert.equal((await store.openTasks(u.id))[0].group_id, gifts);
  const [event] = await store.allEvents(u.id);
  assert.equal(event.group_id, gifts);
  assert.equal(event.time, "18:00");
  const pair = { tasks: [{ title: "Купить краску" }, { title: "Купить кисть" }] };
  const q = await run("Добавь группу «Дом и сад». Купить краску и кисть", pair);
  assert.equal(q.clarify, true);
  assert.equal((await store.openTasks(u.id)).length, 1);
  const saved = await run("Дом", pair);
  assert.equal(saved.changes?.length, 2);
  for (const card of saved.changes!) assert.equal((await store.task(card.ref!.id))?.group_id, home);
});

test("нет догадок по категории, нет чужих групп, уточнение до записи всей пачки", async t => {
  const { store, u, run, calls, gifts, home } = await setup();
  t.after(() => store.close());
  await run("Купить чай", task("Дом"));
  assert.equal((await store.openTasks(u.id))[0].group_id, null);
  assert.doesNotMatch(calls[0], /Группы дел пользователя|Чужая папка/);
  assert.match(calls[0], /sort=\{"match"/);
  const a = await run("Добавь в группу Чужая папка подарок и билет", {
    ...task("Чужая папка", "Подарок"), events: [{ title: "Билет", date_iso: "2026-12-23", time: "15:00" }],
  });
  assert.equal(a.clarify, true);
  assert.equal((await store.openTasks(u.id)).length, 1);
  assert.equal((await store.allEvents(u.id)).length, 0);
  assert.equal((await store.taskGroups(u.id)).length, 2);
  const b = await run("Подарки", task("Подарки", "Подарок"));
  assert.equal(b.undoable, true);
  assert.equal((await store.task(b.changes![0].ref!.id))?.group_id, gifts);
  assert.equal(await store.pendingClarify(u.id), undefined);
  const c = await run("В группу Дом добавь лампу, в группу Подарки цветы", {
    tasks: [{ title: "Лампа", group: "Дом" }, { title: "Цветы", group: "Подарки" }],
  });
  assert.deepEqual(await Promise.all(c.changes!.map(async card => (await store.task(card.ref!.id))?.group_id)), [home, gifts]);
});

test("во время разбора группу пересоздали под тем же именем или задачу уже отметили", async t => {
  const { store, u, run, group, gifts, home } = await setup();
  t.after(() => store.close());
  const q = await run("Добавь купить чай в группу Подарки", task("Подарки"), async () => {
    await store.writeTaskGroup(u.id, gifts, null);
    await group("Подарки");
  });
  assert.equal(q.clarify, true);
  assert.equal((await store.openTasks(u.id)).length, 0);
  const saved = await run("Дом", task("Дом"));
  const id = saved.changes![0].ref!.id;
  const moved = await run("Перенеси чай в группу Подарки", move(id, "Подарки"), async () => { await store.updateTask(id, { status: "done" }); });
  assert.equal(moved.clarify, true);
  assert.equal((await store.task(id))?.status, "done");
  assert.equal((await store.task(id))?.group_id, home);
});

test("название в конце диктовки, перенос вместо дубля и отказ от неверной группы по первому слову", async t => {
  const { store, u, run, group, gifts } = await setup();
  t.after(() => store.close());
  const saved = await run("Добавь купить чай в группу «Дом».", task());
  const id = saved.changes![0].ref!.id;
  await run("Перенеси купить чай в группу Подарки", task("Подарки"));
  assert.equal((await store.openTasks(u.id)).length, 1);
  assert.equal((await store.task(id))?.group_id, gifts);
  await group("Дом и сад");
  const q = await run("Перенеси купить чай в группу Дом и сад", move(id, "Дом"));
  assert.equal(q.clarify, true);
  assert.equal((await store.task(id))?.group_id, gifts);
});

test("название группы до дела и обычная задача написать в чат", async t => {
  const { store, run, gifts } = await setup();
  t.after(() => store.close());
  const first = await run("Добавь в группу Подарки купить чай.", task());
  assert.equal((await store.task(first.changes![0].ref!.id))?.group_id, gifts);
  const chat = await run("Запиши задачу написать в группу класса", task(undefined, "Написать в группу класса"));
  assert.equal((await store.task(chat.changes![0].ref!.id))?.group_id, null);
});

test("две одинаковые задачи требуют выбора, старый ответ не отменяет новый перенос", async t => {
  const { store, u, pipe, run, home } = await setup();
  t.after(() => store.close());
  const first = await run("Добавь купить чай", task());
  await run("Добавь купить чай", task());
  const id = first.changes![0].ref!.id;
  const q = await run("Перенеси купить чай в группу Подарки", move(id, "Подарки"));
  assert.equal(q.clarify, true);
  assert.match(q.text, new RegExp("#" + id));
  const ok = await run("#" + id, move(id, "Подарки"));
  assert.equal(ok.undoable, true);
  await run(`Перенеси задачу #${id} в группу Дом`, move(id, "Дом"));
  await pipe.undo(u, ok.messageId);
  assert.equal((await store.task(id))?.group_id, home);
});

for (const pg of [false, true]) test(`${pg ? "Postgres" : "SQLite"}: выбор папки без повторного разбора, защита от чужой кнопки, повтор и отмена`, async t => {
  const { store, u, pipe, run, calls, gifts, foreign } = await setup(pg);
  t.after(() => store.close());
  const q = await run("В группу к праздникам открытку и ленты", {tasks: [{title:"Открытка", group:"Праздники"}, {title:"Ленты"}]});
  assert.equal(q.groupChoice?.groups.length, 2, q.text);
  assert.equal((await pipe.pickGroup(u, q.messageId, foreign, at)).undoable, false);
  assert.equal((await store.openTasks(u.id)).length, 0);
  const ok = await pipe.pickGroup(u, q.messageId, gifts, at);
  assert.match(ok.text, /Добавлено 2 задачи/);
  assert.equal(ok.changes?.[1].group?.title, "Подарки");
  assert.equal((await pipe.pickGroup(u, q.messageId, gifts, at)).undoable, false);
  assert.equal(calls.length, 1);
  assert.deepEqual((await store.openTasks(u.id)).map(x => x.group_id), [gifts, gifts]);
  await pipe.undo(u, q.messageId);
  assert.equal((await store.openTasks(u.id)).length, 0);
});

test("папка без ключевого слова, перенос по смыслу, поправка и выбор без группы", async t => {
  const { store, u, run, pipe, group, home } = await setup();
  t.after(() => store.close());
  const ny = await group("Новый год");
  const a = await run("Закинь в Новый год открытку", task("Новый год", "Открытка"));
  const id = a.changes![0].ref!.id;
  assert.equal((await store.task(id))?.group_id, ny);
  const q = await run("Перекинь открытку в папку праздников", move(id, "Праздники"));
  assert.equal(q.groupChoice?.moving, true);
  await pipe.pickGroup(u, q.messageId, 0, at);
  assert.equal((await store.task(id))?.group_id, null);
  const b = await run("Перекинь открытку к новогодним делам", move(id, "Новый год"));
  assert.equal((await store.task(id))?.group_id, ny);
  await pipe.undo(u, b.messageId);
  const c = await run("Открытку в группу Дом и срок на пятницу", {edits:[...move(id, "Дом").edits,
    {action:"move",kind:"task",id,new_date:"2026-12-25"}]});
  assert.equal(c.changes?.length, 1);
  assert.equal(c.changes?.[0].group?.id, home);
  assert.equal((await store.task(id))?.due_date, "2026-12-25");
  await pipe.undo(u, c.messageId);
  assert.equal((await store.task(id))?.group_id, null);
  assert.equal((await store.task(id))?.due_date, "2026-12-24");
});

test("час у задачи со сроком создаёт план с той же папкой, отмена возвращает задачу", async t => {
  const { store, u, run, pipe, home } = await setup();
  t.after(() => store.close());
  const a = await run("В группу Дом купить чай", task("Дом"));
  const id = a.changes![0].ref!.id;
  const b = await run("Чай на 19:00", {edits:[{action:"move",kind:"task",id,new_time:"19:00"}]});
  const ev = (await store.allEvents(u.id))[0];
  assert.deepEqual([ev.time,ev.date_iso,ev.group_id], ["19:00","2026-12-24",home]);
  assert.equal((await store.task(id))?.status, "planned");
  await pipe.undo(u, b.messageId);
  assert.equal((await store.task(id))?.status, "open");
  assert.equal((await store.event(ev.id))?.status, "deleted");
});

test("невозможная дата и повторный вопрос не записывают неполное дело", async t => {
  const { store, u, run } = await setup();
  t.after(() => store.close());
  assert.ok((await run("Чай 31 февраля", {tasks:[{title:"Чай",due_date:"2027-02-31"}]})).clarify);
  assert.ok((await run("Утром", {...task(),clarify:"В котором часу?"})).clarify);
  assert.equal((await store.openTasks(u.id)).length, 0);
});

test("кнопка одноимённого дела не даёт подменить назначение или номер", async t => {
  const { store, u, run, pipe, home, gifts } = await setup();
  t.after(() => store.close());
  const first = (await run("Чай", task())).changes![0].ref!.id;
  const second = (await run("Ещё чай", task())).changes![0].ref!.id;
  const q = await run("Перенеси купить чай в группу Подарки", move(first, "Подарки"));
  assert.equal(q.groupChoice?.candidates?.length, 2);
  assert.equal((await pipe.pickGroup(u, q.messageId, home, at, second)).undoable, false);
  assert.equal((await pipe.pickGroup(u, q.messageId, gifts, at, 999)).undoable, false);
  assert.equal((await pipe.pickGroup(u, q.messageId, gifts, at, second)).undoable, true);
  assert.equal((await store.task(first))?.group_id, null);
  assert.equal((await store.task(second))?.group_id, gifts);
});

test("кнопки папки по решению модели, затем время из черновика без нового запроса", async t => {
  const { store, u, run, pipe, calls, home } = await setup();
  t.after(() => store.close());
  const q = await run("Чай в домашние дела", { ...task(), choose_folder: true, folder_options: ["Чужая папка", "Дом", "Дом"] });
  assert.equal(q.groupChoice?.title, "Купить чай");
  assert.deepEqual(q.groupChoice?.groups.map(g => g.title), ["Дом", "Подарки"]);
  await pipe.pickGroup(u, q.messageId, home, at);
  const a = await run("Доставка утром", { ...task(undefined, "Доставка"), clarify: "Когда?", choose_time: true });
  assert.equal(a.timeChoice?.date, "2026-12-24");
  const b = await pipe.finishDraft(u, a.messageId, { date: "2026-12-24", time: "09:15" }, at);
  assert.equal(calls.length, 2);
  assert.equal(b.changes?.[0].kind, "event");
  assert.equal((await store.allEvents(u.id))[0].time, "09:15");
  assert.equal((await store.openTasks(u.id)).length, 1);
});

test("поправка папки по карточке и перенос через полночь", async t => {
  const { store, u, run, pipe, home } = await setup();
  t.after(() => store.close());
  const orig = await run("Чай", task());
  const fix = new Pipeline(store, async () => JSON.stringify({ edits: [{ref:"r1",set:{group:"Дом"}}] }));
  const r = await fix.correct(u, orig.messageId, "Переложи в Дом", {sourceId:"folder-correction"});
  assert.equal(r?.changes[0].group?.id, home);
  await pipe.undo(u, orig.messageId);
  assert.equal((await store.openTasks(u.id)).length, 0);
  const plan = await run("Встреча", {events:[{title:"Встреча",date_iso:"2026-12-22",time:"15:00",end_time:"16:00"}]});
  const id = plan.changes![0].ref!.id;
  const edit = await run("Передвинь встречу", {edits:[{id,action:"move",kind:"event",new_time:"23:30"}]});
  assert.equal((await store.event(id))?.end_time, "00:30");
  await pipe.undo(u, edit.messageId);
  assert.equal((await store.event(id))?.end_time, "16:00");
});

test("«Без времени» сохраняет выбранную дату задачи", async t => {
  const { store, u, run, pipe } = await setup();
  t.after(() => store.close());
  const q = await run("Доставка утром", { ...task(undefined, "Доставка"), clarify: "Когда?", choose_time: true });
  const result = await pipe.finishDraft(u, q.messageId, { date: "2026-12-27", time: null }, at);
  assert.equal(result.changes?.[0].kind, "task");
  assert.equal((await store.openTasks(u.id))[0].due_date, "2026-12-27");
  assert.equal((await store.allEvents(u.id)).length, 0);
});
