import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store, WIPED_LABEL } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import type { LlmCall } from "../src/llm.ts";
import { Pipeline, TRASH_DAYS } from "../src/pipeline.ts";
import { addDays, dayKey } from "../src/time.ts";

// Привычки в корзине и копии (каталог 01, «Одна запись — много копий»): старая «Отменить» правки не вынимает удалённую из
// корзины; «↺ Вернуть» из истории и снятие отметки у удалённой — 409; «верни X» в чате у удалённой — из корзины; стирание
// убирает название и из отметок кнопкой («✅ Название»); отменённая при создании (deleted) тоже стирается ночной уборкой.

const TZ = "Europe/Moscow";
const DAY = 86_400_000;
const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

async function api(store: Store, llm: LlmCall = async () => "{}") {
  const u0 = await store.ensureUser("100", "Тест", TZ);
  await store.updateUser(u0.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  const pipeline = new Pipeline(store, llm);
  const server = createApi({ store, pipeline }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let token = "";
  const call = async <T = Record<string, unknown>>(method: "GET" | "POST", path: string, body?: unknown) => {
    const r = await fetch(base + path, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, json: (await r.json()) as T };
  };
  token = (await call<{ token: string }>("POST", "/api/login", { login: "owner", password: "secret-pass-1", label: "test" })).json.token;
  return { u: (await store.user(u0.id))!, pipeline, call, close: () => new Promise<void>((ok) => server.close(() => ok())) };
}

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: удалили в другом месте → старая отмена правки не воскрешает; отмена удаления и возврата работает`, async () => {
    const store = await open();
    const { u, pipeline, call, close } = await api(store);
    const today = dayKey(new Date(), TZ);
    try {
      const id = await store.addHabit({ user_id: u.id, title: "Бег", days: "1234567", times: "[]", start_date: addDays(today, -5), end_date: null, message_id: null });
      const row = async () => (await store.habit(id))!;
      const ren = await call<{ undo: number }>("POST", `/api/habits/${id}`, { title: "Пробежка" });
      const del = await call<{ undo: number }>("POST", `/api/habits/${id}`, { status: "stopped" });
      // Старая «Отменить» переименования: название вернулось, привычка осталась в корзине.
      await pipeline.undo(u, ren.json.undo);
      assert.deepEqual([(await row()).status, (await row()).title], ["stopped", "Бег"]);
      assert.ok((await row()).deleted_at, "в корзине");
      // Отмена самого удаления — снова идёт.
      await pipeline.undo(u, del.json.undo);
      assert.deepEqual([(await row()).status, (await row()).deleted_at ?? null], ["active", null]);
      // Название с тех пор сменили (отменой переименования) — отмена удаления его не трогает (if_after, каталог 01).
      assert.equal((await row()).title, "Бег", "отмена удаления вернула название, которое с тех пор сменили");

      // Вернули из корзины, отмена возврата — снова в корзине; а удалили ещё раз где-то — отмена возврата статус не трогает.
      await call("POST", `/api/habits/${id}`, { status: "stopped" });
      const back = await call<{ undo: number }>("POST", `/api/habits/${id}`, { status: "active" });
      await pipeline.undo(u, back.json.undo);
      assert.equal((await row()).status, "stopped", "отмена возврата — в корзину");
      const back2 = await call<{ undo: number }>("POST", `/api/habits/${id}`, { status: "active" });
      const ren2 = await call<{ undo: number }>("POST", `/api/habits/${id}`, { title: "Бег утром" });
      await call("POST", `/api/habits/${id}`, { status: "stopped" });
      await call("POST", `/api/habits/${id}`, { status: "active" });
      await pipeline.undo(u, ren2.json.undo);
      // Правка откатилась к названию, бывшему до неё («Бег»); статус свой.
      assert.deepEqual([(await row()).status, (await row()).title], ["active", "Бег"], "идёт — правка откатилась, статус свой");
      assert.ok(back2.json.undo);
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: «↺ Вернуть» и снятие отметки у удалённой — 409; «верни X» в чате — из корзины, срок как был`, async () => {
    const store = await open();
    const answers: unknown[] = [];
    const { u, call, pipeline, close } = await api(store, async () => JSON.stringify(answers.shift() ?? {}));
    const today = dayKey(new Date(), TZ);
    try {
      const id = await store.addHabit({ user_id: u.id, title: "Чтение", days: "1234567", times: "[]", start_date: addDays(today, -20), end_date: addDays(today, -3), message_id: null });
      await store.markHabit(id, addDays(today, -4), "done", null);
      await call("POST", `/api/habits/${id}`, { status: "stopped" });
      const re = await call<{ error: string }>("POST", `/api/habits/${id}`, { reopen: true });
      assert.deepEqual([re.status, re.json.error], [409, "Привычка в корзине — вернуть её можно из корзины."]);
      assert.equal((await store.habit(id))!.status, "stopped", "статус не тронут");
      const un = await call<{ error: string }>("POST", `/api/habits/${id}/unmark`, { day: addDays(today, -4) });
      assert.deepEqual([un.status, un.json.error], [409, "Этой привычки больше нет."]);
      assert.equal((await store.marksOf(u.id, addDays(today, -4), addDays(today, -4))).length, 1, "отметка на месте");

      answers.push({ edits: [{ action: "reopen", kind: "habit", id }], summary: "s" });
      const r = await pipeline.handle({ user: u, source: "telegram", sourceId: "1", text: "верни привычку чтение", at: new Date() });
      assert.match(r.text, /↺ привычка снова идёт: Чтение/);
      const h = (await store.habit(id))!;
      assert.deepEqual([h.status, h.end_date, h.deleted_at ?? null], ["active", addDays(today, -3), null], "из корзины, срок не снят");
      await pipeline.undo(u);
      assert.equal((await store.habit(id))!.status, "stopped", "отмена — снова в корзине");
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: стёртая привычка — названия нет и в отметках кнопкой; старая «Отменить» отметки ничего не делает`, async () => {
    const store = await open();
    const { u, pipeline, call, close } = await api(store);
    const today = dayKey(new Date(), TZ);
    try {
      const id = await store.addHabit({ user_id: u.id, title: "Тайная", days: "1234567", times: "[]", start_date: addDays(today, -10), end_date: null, message_id: null });
      const keep = await store.addHabit({ user_id: u.id, title: "Другая", days: "1234567", times: "[]", start_date: addDays(today, -10), end_date: null, message_id: null });
      await call("POST", `/api/habits/${id}/mark`, { day: addDays(today, -1) }); // сайт: source web
      await pipeline.markHabit(u, id, addDays(today, -2), "done"); // кнопка Telegram: source button
      await pipeline.markHabit(u, id, addDays(today, -3), "done", "widget");
      // Отметку потом сняли: у её «✅» в журнале строка отметки мёртвая, before null.
      await call("POST", `/api/habits/${id}/unmark`, { day: addDays(today, -3) });
      await pipeline.markHabit(u, keep, addDays(today, -1), "done");
      const msgs = async () => store.driver.all<{ id: number; source_id: string; text: string; reply: string | null }>("SELECT id, source_id, text, reply FROM messages", []);
      const markIds = (await msgs()).filter((m) => m.source_id.startsWith(`mark:${id}:`)).map((m) => Number(m.id));
      assert.equal(markIds.length, 3);

      await call("POST", `/api/habits/${id}`, { status: "stopped" });
      await call("POST", "/api/trash/purge", { habits: [id] });
      for (const m of await msgs()) assert.ok(!`${m.text} ${m.reply ?? ""}`.includes("Тайная"), `сообщение ${m.source_id}`);
      for (const mid of markIds) assert.equal((await store.message(mid))!.text, WIPED_LABEL);
      assert.ok((await msgs()).some((m) => (m.text ?? "").includes("Другая")), "чужие отметки не тронуты");
      for (const mid of markIds) {
        assert.equal(await pipeline.undo(u, mid), "Нечего отменять.");
        assert.equal((await store.actionsOf(mid)).length, 0, "в журнале не осталось");
      }
      assert.equal((await store.marksOf(u.id, addDays(today, -10), today)).filter((m) => m.habit_id === keep).length, 1);
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: отменённая при создании привычка (deleted) — ночная уборка стирает через ${TRASH_DAYS} дней, в корзине её нет`, async () => {
    const store = await open();
    const { u, pipeline, call, close } = await api(store);
    try {
      const add = await call<{ id: number; undo: number }>("POST", "/api/habits", { title: "Случайная" });
      const id = add.json.id;
      await pipeline.undo(u, add.json.undo);
      const h = (await store.habit(id))!;
      assert.equal(h.status, "deleted");
      assert.ok(h.deleted_at, "deleted_at поставлен");
      const since = new Date(Date.now() - TRASH_DAYS * DAY).toISOString();
      assert.equal((await store.trashHabits(u.id, since)).length, 0, "в корзине не видна");
      assert.equal((await store.wipeOldTrash(since)).habits, 0, "свежая — ещё не стирается");
      await store.driver.run("UPDATE habits SET deleted_at = ? WHERE id = ?", [new Date(Date.now() - 15 * DAY).toISOString(), id]);
      assert.equal((await store.wipeOldTrash(since)).habits, 1);
      const w = (await store.habit(id))!;
      assert.deepEqual([w.status, w.title], ["purged", ""]);
      assert.equal((await store.message(add.json.undo))!.text, WIPED_LABEL, "подпись «＋ Случайная» стёрта");
    } finally {
      await close();
      await store.close();
    }
  });
}
