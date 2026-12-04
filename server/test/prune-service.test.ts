import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { test } from "node:test";
import { SERVICE_KEEP_DAYS, Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";

// Ночная чистка служебного (Store.pruneService, решение 63, ревью Н-14): старше 90 дней уходят отправленные и отменённые
// напоминания, закрытые вопросы «добавить?», ключи повтора и долга разбора у разобранных сообщений. Переписка и журнал «Отменить»
// хранятся вечно. Свежее и открытое остаётся. На SQLite и на Postgres (PGlite).

const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};
const NOW = new Date("2026-12-04T03:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const count = async (s: Store, sql: string) => Number((await s.driver.all<{ n: number | string }>(sql, []))[0].n);

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: служебное старше ${SERVICE_KEEP_DAYS} дней удаляется, свежее, открытое, переписка и журнал отмены — остаются`, async () => {
    const s = await open();
    const u = await s.ensureUser("100", "Тест", "Europe/Moscow");

    // Напоминания: старые отправленное и отменённое — уйдут; старое ждущее, свежее отправленное и самое новое — останутся.
    await s.addReminder(u.id, "event", 1, ago(200), "старое отправленное");
    await s.addReminder(u.id, "event", 2, ago(120), "старое отменённое");
    await s.addReminder(u.id, "event", 3, ago(150), "старое ждущее");
    await s.addReminder(u.id, "event", 4, ago(10), "свежее отправленное");
    await s.addReminder(u.id, "event", 5, ago(100), "самое новое, но старое");
    const rem = async (refId: number) => (await s.driver.all<{ id: number }>("SELECT id FROM reminders WHERE ref_id = ?", [refId]))[0]?.id;
    await s.markReminder(Number(await rem(1)), "sent");
    await s.markReminder(Number(await rem(2)), "cancelled");
    await s.markReminder(Number(await rem(4)), "sent");
    await s.markReminder(Number(await rem(5)), "sent");

    // Сообщения: старое разобранное и свежее неудавшееся; к ним — журнал отмены и ключи повтора.
    const done = (await s.saveMessage({ userId: u.id, source: "app", sourceId: "1", text: "старое", dayKey: "2026-06-01", at: ago(180) })).message;
    await s.setMessage(done.id, { state: "done", reply: "Записала." });
    const failed = (await s.saveMessage({ userId: u.id, source: "app", sourceId: "2", text: "свежее", dayKey: "2026-12-04", at: ago(0.01) })).message;
    await s.setMessage(failed.id, { state: "failed", reply: "llm_timeout" });
    const fresh = (await s.saveMessage({ userId: u.id, source: "app", sourceId: "3", text: "вчера", dayKey: "2026-12-03", at: ago(1) })).message;
    await s.setMessage(fresh.id, { state: "done", reply: "Записала." });
    await s.logAction(u.id, done.id, "add", "diary", 1);
    await s.raw("UPDATE actions SET created_at = ?", ago(300).toISOString());
    for (const k of [`retry:${done.id}`, `owe:${done.id}`, `retry:${failed.id}`, `owe:${failed.id}`, `retry:${fresh.id}`]) await s.kvSet(k, "1");

    // Вопросы «добавить?»: старые закрытые — уйдут; старый открытый и свежий закрытый — останутся; самый новый — всегда.
    const prop = async (status: "open" | "accepted" | "declined" | "expired", days: number) => {
      const id = await s.addProposal({ user_id: u.id, message_id: done.id, text: "", ask: "", items: "[]", picked: "", remind: "" });
      await s.updateProposal(id, { status });
      await s.raw("UPDATE proposals SET created_at = ? WHERE id = ?", ago(days).toISOString(), id);
      return id;
    };
    const p1 = await prop("accepted", 200), p2 = await prop("declined", 95), p3 = await prop("expired", 400);
    const pOpen = await prop("open", 300), pFresh = await prop("declined", 20), pLast = await prop("declined", 150);

    const r = await s.pruneService(NOW);
    assert.deepEqual(r, { reminders: 2, proposals: 3, keys: 3 });
    const texts = (await s.driver.all<{ text: string }>("SELECT text FROM reminders ORDER BY id", [])).map((x) => x.text);
    assert.deepEqual(texts, ["старое ждущее", "свежее отправленное", "самое новое, но старое"]);
    const props = (await s.driver.all<{ id: number }>("SELECT id FROM proposals ORDER BY id", [])).map((x) => Number(x.id));
    assert.deepEqual(props, [pOpen, pFresh, pLast]);
    assert.ok(![p1, p2, p3].some((id) => props.includes(id)));
    assert.equal(await s.kvGet(`retry:${done.id}`), undefined);
    assert.equal(await s.kvGet(`owe:${done.id}`), undefined);
    assert.equal(await s.kvGet(`retry:${fresh.id}`), undefined, "ключ повтора у разобранного сообщения остался");
    assert.equal(await s.kvGet(`retry:${failed.id}`), "1", "стёрт счёт повторов неразобранного сообщения");
    assert.equal(await s.kvGet(`owe:${failed.id}`), "1", "стёрт долг разбора неразобранного сообщения");
    // Переписка и журнал «Отменить» — вечно.
    assert.equal(await count(s, "SELECT COUNT(*) AS n FROM messages"), 3);
    assert.equal(await count(s, "SELECT COUNT(*) AS n FROM actions"), 1);

    // Повторный запуск ничего не трогает.
    assert.deepEqual(await s.pruneService(NOW), { reminders: 0, proposals: 0, keys: 0 });
    await s.close();
  });
}
