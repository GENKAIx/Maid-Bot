import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { tokenHash } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { PgDriver, SqliteDriver } from "../src/driver.ts";
import { Pipeline, type CorrectReply } from "../src/pipeline.ts";
import { Scheduler, planEventReminders } from "../src/scheduler.ts";
import { makeSend } from "../src/send.ts";
import { zonedToUtc } from "../src/time.ts";

const TZ = "Europe/Moscow";
const seen = { title: "Созвон", date_iso: "2099-12-10", time: "15:00", end_time: "15:30" };
const event = { ...seen, message_id: null, details: "", domain: "", remind: "day,15,0" };

for (const name of ["sqlite", "postgres"]) {
  test(`${name}: номер плана из напоминания, перенос, правка имени и отмена одного действия`, async (t) => {
    const pg = name === "postgres" ? new PGlite() : null;
    const driver = pg ? new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()) : new SqliteDriver(":memory:");
    t.after(() => driver.close());
    const old = await Store.over(driver, { upTo: 61 });
    const u = await old.ensureUser("101", "Аня", TZ);
    await driver.run("INSERT INTO notices (user_id, text, emotion, buttons, at, kind) VALUES (?, ?, ?, ?, ?, ?)",
      [u.id, "⏰ Пора: 15:00 — Созвон", "neutral", "", new Date().toISOString(), "plan"]);
    const store = await Store.over(driver);
    const other = await store.ensureUser("102", "Другой", TZ);
    const id = await store.addEvent({ ...event, user_id: u.id });
    const same = await store.addEvent({ ...event, user_id: u.id });
    const alien = await store.addEvent({ ...event, user_id: other.id });
    const plan = (await store.event(id))!;
    const { send } = makeSend({ store, push: { send: async () => 0 } });
    const sch = new Scheduler(store, null, send);
    await planEventReminders(store, u, plan, new Date("2099-12-01"));
    for (const rem of (await store.pendingReminders("event", id)).sort((a, b) => a.due_at.localeCompare(b.due_at))) {
      await sch.tick(new Date(rem.due_at));
    }
    const pipe = new Pipeline(store, async () => assert.fail("ручная и устаревшая правка не вызывают модель"));
    const server = createApi({ store, pipeline: pipe }).listen(0);
    t.after(() => { server.close(); });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const token = "test-notice";
    await store.addSession(tokenHash(token), u.id, "Виджет");
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
    const notices = await (await fetch(base + "/api/notices?after=1", { headers })).json() as { text: string; eventId?: number; eventDate?: string }[];
    const letters = notices.filter((n) => n.eventId);
    assert.deepEqual(letters.map((n) => n.text.split(":")[0]), ["⏰ Пора", "⏰ Через 15 мин", "📅 Сегодня"]);
    assert.ok(letters.every((n) => n.eventId === id && n.eventDate === seen.date_iso));
    const first = (await store.noticesAll(u.id, 100)).at(-1)!;
    assert.equal(first.event_id, null, "старое письмо не привязывается к одноимённому плану");
    const post = async (body: object, status = 200, eventId = id) => {
      const res = await fetch(`${base}/api/events/${eventId}/notice`, { method: "POST", headers, body: JSON.stringify(body) });
      const result = await res.json() as CorrectReply;
      assert.equal(res.status, status, JSON.stringify(result));
      return result;
    };
    const set = { date_iso: "2099-12-11", time: "18:10" };
    const move = { id: "move", seen, set };
    await post(move, 404, alien);
    for (const bad of [{ set: { title: " " } }, { set: { ...set, time: null } }, { set: { ...set, time: "27:00" } },
      { set: { ...set, end_time: "23:00" } }, { set: { status: "cancelled" } }, { seen: null }, { text: "примесь" }]) {
      await post({ ...move, ...bad }, 400);
    }
    const moved = await post(move);
    assert.equal(moved.undoable, true);
    assert.deepEqual(moved.changed, [`events:${id}`]);
    assert.deepEqual(moved.changes[0].edit, { ...seen, ...set, end_time: "18:40" });
    assert.equal((await post(move)).duplicate, true);
    assert.equal((await store.event(same))?.time, seen.time);
    assert.deepEqual((await store.pendingReminders("event", id)).map((r) => r.due_at).sort(),
      [u.morning_time, "17:55", "18:10"].map((time) => zonedToUtc(set.date_iso, time, TZ).toISOString()));
    assert.ok((await post({ id: "old", seen, text: "на вечер" })).stale);
    const renamed = await post({ id: "name", seen: moved.changes[0].edit, set: { title: "Встреча" } });
    assert.notEqual(renamed.messageId, moved.messageId);
    assert.equal(renamed.changes[0].title, "Встреча");
    await pipe.undo(u, renamed.messageId);
    assert.equal((await store.event(id))?.title, seen.title);
    assert.equal((await store.event(id))?.time, set.time, "отменили только правку названия");
    await store.updateEvent(id, { time: "20:00" });
    await pipe.undo(u, moved.messageId);
    assert.equal((await store.event(id))?.time, "20:00", "отмена не затирает чужой перенос");
    await store.updateEvent(same, { status: "done" });
    assert.ok((await post(move, 200, same)).stale);
    assert.equal((await store.event(same))?.status, "done");
  });
}

test("просьба к Рине из напоминания адресована одному занятию, уточнение, устаревание при ответе модели", async (t) => {
  const store = await Store.open(":memory:");
  t.after(() => store.close());
  const u = await store.ensureUser("101", "Аня", TZ);
  const id = await store.addEvent({ ...event, user_id: u.id });
  const other = await store.addEvent({ ...event, title: "Другой план", user_id: u.id });
  const updates = [{ ref: "r1", set: { time: "19:00" } }];
  const answers = [{ remove: ["r1"] }, { edits: updates, add: { tasks: [{ title: "Лишняя" }] } },
    { edits: [{ ref: "r2", set: { title: "Другое" } }] }, { clarify: "Когда?" }, { edits: updates }, { edits: updates }];
  const requests: string[] = [];
  const pipe = new Pipeline(store, async (messages) => {
    requests.push(messages.map((m) => m.content).join("\n"));
    if (answers.length === 1) await store.updateEvent(id, { status: "done" });
    return JSON.stringify(answers.shift());
  });
  const ask = async (sourceId: string, text: string, replyTo?: number) =>
    (await pipe.correct(u, { eventId: id, seen, replyTo }, text, { sourceId, target: `events:${id}` }))!;
  for (const n of ["remove", "add", "other"]) assert.deepEqual((await ask(n, "измени")).changed, []);
  assert.equal((await store.event(id))?.status, "active");
  assert.equal((await store.event(other))?.title, "Другой план");
  const q = await ask("ask", "перенеси");
  assert.equal(q.clarify, true);
  const a = await ask("answer", "вечером", q.messageId);
  assert.match(requests.at(-1)!, /перенеси\n\(уточнение: вечером\)/);
  assert.doesNotMatch(requests.join(" "), /Другой план/);
  assert.deepEqual(a.changes[0].edit, { ...seen, time: "19:00", end_time: "19:30" });
  await pipe.undo(u, a.messageId);
  assert.equal((await store.event(id))?.time, seen.time);
  assert.ok((await ask("race", "на вечер")).stale);
  assert.equal((await store.event(id))?.time, seen.time);
  assert.equal((await store.event(id))?.status, "done");
});
