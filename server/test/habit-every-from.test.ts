import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { dueOn } from "../src/habits.ts";
import type { LlmCall } from "../src/llm.ts";
import { Pipeline } from "../src/pipeline.ts";
import { addDays, dayKey } from "../src/time.ts";

// Сменили расписание — старые дни под новый цикл (решение 79, 07.12.2026; владелец: «после изменения цикла привычки есть проблема
// со старыми днями что их нельзя поменять под цикл», выбран вариант «Минусы убрать + выбор старта»).
// 1) Минусы, которые сервер сам поставил в полночь по старому расписанию (без сообщения), на прошлых днях, которые теперь не её, —
//    уходят; свои отметки и пропуски человека остаются; «Отменить» возвращает и расписание, и минусы.
// 2) «Считать от» (every_from в POST /api/habits/:id и /api/habits): с какого дня идёт цикл, можно в прошлом.

const TZ = "Europe/Moscow";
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
  test(`${kind}: сменили на «через день» — минусы полуночи на днях не её уходят, свои отметки остаются; «Отменить» вернёт`, async () => {
    const store = await open();
    const { u, pipeline, call, close } = await api(store);
    const today = dayKey(new Date(), TZ);
    const d = (n: number) => addDays(today, -n);
    try {
      // Каждый день с 4 дней назад; три дня без ответа — минусы полуночи (без сообщения), за 4-й день человек сам сказал «пропуск».
      const id = await store.addHabit({ user_id: u.id, title: "Сыворотка", days: "1234567", times: "[]", start_date: d(4), end_date: null, message_id: null });
      for (const n of [1, 2, 3]) await store.markHabit(id, d(n), "skipped", null);
      assert.equal((await call("POST", `/api/habits/${id}/mark`, { day: d(4), status: "skipped" })).status, 200);
      const marks = async () => Object.fromEntries((await store.marksOf(u.id, d(10), today)).filter((m) => m.habit_id === id).map((m) => [m.day_key, m.status]));

      // «Через день», цикл с сегодня: её дни — сегодня, −2, −4. Минусы −1 и −3 уходят, −2 остаётся, свой пропуск −4 — тоже.
      const r = await call<{ undo: number; every_from: string | null }>("POST", `/api/habits/${id}`, { every: 2 });
      assert.equal(r.status, 200);
      assert.equal(r.json.every_from, today);
      assert.deepEqual(await marks(), { [d(4)]: "skipped", [d(2)]: "skipped" });

      // «Отменить» — расписание каждый день и все три минуса на месте.
      await pipeline.undo(u, r.json.undo);
      const back = (await store.habit(id))!;
      assert.equal(back.every, 1);
      assert.deepEqual(await marks(), { [d(4)]: "skipped", [d(3)]: "skipped", [d(2)]: "skipped", [d(1)]: "skipped" });

      // «Считать от» вчера: её дни — −1, −3; минус −2 уходит, свой пропуск −4 (не её день) — остаётся.
      const r2 = await call<{ every_from: string | null }>("POST", `/api/habits/${id}`, { every: 2, every_from: d(1) });
      assert.equal(r2.json.every_from, d(1));
      assert.deepEqual(await marks(), { [d(4)]: "skipped", [d(3)]: "skipped", [d(1)]: "skipped" });
      const h = (await store.habit(id))!;
      assert.equal(dueOn(h, today), false, "сегодня — не её день");
      assert.equal(dueOn(h, addDays(today, 1)), true);

      // Сменили только «Считать от» (цикл тот же) — перестроилось; тот же день — ничего не шлём в базу.
      const r3 = await call<{ every_from: string | null }>("POST", `/api/habits/${id}`, { every_from: d(2) });
      assert.equal(r3.json.every_from, d(2));
      assert.deepEqual(await marks(), { [d(4)]: "skipped" }, "минусы −3 и −1 теперь не её дни");
      const same = await call<{ undo: number | null }>("POST", `/api/habits/${id}`, { every_from: d(2) });
      assert.equal(same.json.undo, null, "то же самое — без записи в журнал");

      // «Считать от» = день начала — хранится как null (цикл от начала).
      const r4 = await call<{ every_from: string | null }>("POST", `/api/habits/${id}`, { every_from: d(4) });
      assert.equal(r4.json.every_from, null);

      // Сменили шаг, «Считать от» прислали тот же — цикл не перескакивает на «с сегодня».
      await call("POST", `/api/habits/${id}`, { every_from: d(1) });
      const r5 = await call<{ every: number; every_from: string | null }>("POST", `/api/habits/${id}`, { every: 3, every_from: d(1) });
      assert.deepEqual([r5.json.every, r5.json.every_from], [3, d(1)]);

      // Новая привычка с «Считать от»; другой день, чем начало, — хранится.
      const nu = await call<{ id: number; every_from: string | null }>("POST", "/api/habits", { title: "Полив", every: 2, start_date: d(5), every_from: d(4) });
      assert.equal(nu.json.every_from, d(4));
      const nu2 = await call<{ every_from: string | null }>("POST", "/api/habits", { title: "Полив 2", every: 2, start_date: d(5), every_from: d(5) });
      assert.equal(nu2.json.every_from, null);
      assert.equal((await call("POST", `/api/habits/${id}`, { every_from: "вчера" })).status, 400);

      // Идущий цикл от дня начала (every_from пуст), сдвинули только начало — сетка не переезжает: прежнее начало — «Считать от».
      const run = await store.addHabit({ user_id: u.id, title: "Растяжка", days: "1234567", times: "[]", start_date: d(6), end_date: null, message_id: null, every: 2 });
      await store.markHabit(run, d(2), "skipped", null);
      const moved = await call<{ every_from: string | null; start_date: string }>("POST", `/api/habits/${run}`, { start_date: d(5) });
      assert.deepEqual([moved.json.start_date, moved.json.every_from], [d(5), d(6)]);
      assert.ok((await store.marksOf(u.id, d(2), d(2))).some((m) => m.habit_id === run), "минус на её дне остался");
      // Ещё не начавшаяся — цикл идёт за началом.
      const fut = await store.addHabit({ user_id: u.id, title: "Бег", days: "1234567", times: "[]", start_date: addDays(today, 3), end_date: null, message_id: null, every: 2 });
      assert.equal((await call<{ every_from: string | null }>("POST", `/api/habits/${fut}`, { start_date: addDays(today, 4) })).json.every_from, null);
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: «Отменить» смену расписания не переписывает отметку, сделанную с тех пор`, async () => {
    const store = await open();
    const { u, pipeline, call, close } = await api(store);
    const today = dayKey(new Date(), TZ);
    const d = (n: number) => addDays(today, -n);
    try {
      const id = await store.addHabit({ user_id: u.id, title: "Сыворотка", days: "1234567", times: "[]", start_date: d(3), end_date: null, message_id: null });
      for (const n of [1, 2, 3]) await store.markHabit(id, d(n), "skipped", null);
      const r = await call<{ undo: number }>("POST", `/api/habits/${id}`, { every: 2 });
      // Минус за вчера снялся; человек отметил вчера «сделано» сам — отмена смены расписания его не трогает, минус −3 возвращает.
      assert.equal((await call("POST", `/api/habits/${id}/mark`, { day: d(1), status: "done" })).status, 200);
      await pipeline.undo(u, r.json.undo);
      const st = Object.fromEntries((await store.marksOf(u.id, d(5), today)).filter((m) => m.habit_id === id).map((m) => [m.day_key, m.status]));
      assert.deepEqual(st, { [d(3)]: "skipped", [d(2)]: "skipped", [d(1)]: "done" });
      // А отмена самой отметки поверх минуса полуночи — возвращает минус, как раньше.
      await store.markHabit(id, d(3), "skipped", null);
      const m = await call<{ text: string }>("POST", `/api/habits/${id}/mark`, { day: d(3), status: "done" });
      assert.equal(m.status, 200);
      await pipeline.undo(u);
      assert.equal((await store.marksOf(u.id, d(3), d(3))).find((x) => x.habit_id === id)?.status, "skipped");
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: правка словами «через день» — минусы полуночи на днях не её тоже уходят, «Отменить» вернёт`, async () => {
    const store = await open();
    const answers: unknown[] = [];
    const llm: LlmCall = async () => JSON.stringify(answers.shift() ?? {});
    const { u, pipeline, close } = await api(store, llm);
    const today = dayKey(new Date(), TZ);
    const d = (n: number) => addDays(today, -n);
    try {
      const id = await store.addHabit({ user_id: u.id, title: "Сыворотка", days: "1234567", times: "[]", start_date: d(3), end_date: null, message_id: null });
      for (const n of [1, 2, 3]) await store.markHabit(id, d(n), "skipped", null);
      answers.push({ edits: [{ action: "schedule", kind: "habit", id, new_every_days: 2 }], summary: "s" });
      await pipeline.handle({ user: u, source: "telegram", sourceId: "1", text: "сыворотка через день", at: new Date() });
      const left = async () => (await store.marksOf(u.id, d(10), today)).filter((m) => m.habit_id === id).map((m) => m.day_key);
      assert.equal((await store.habit(id))!.every, 2);
      assert.deepEqual(await left(), [d(2)]);
      await pipeline.undo(u);
      assert.deepEqual(await left(), [d(3), d(2), d(1)]);
      // Тот же цикл словами ещё раз — сетка не сдвигается, минусы на месте.
      answers.push({ edits: [{ action: "schedule", kind: "habit", id, new_every_days: 2 }], summary: "s" });
      await pipeline.handle({ user: u, source: "telegram", sourceId: "2", text: "сыворотка через день", at: new Date() });
      const from = (await store.habit(id))!.every_from;
      answers.push({ edits: [{ action: "schedule", kind: "habit", id, new_every_days: 2 }], summary: "s" });
      await pipeline.handle({ user: u, source: "telegram", sourceId: "3", text: "сыворотка через день", at: new Date() });
      assert.equal((await store.habit(id))!.every_from, from);
      assert.deepEqual(await left(), [d(2)]);
    } finally {
      await close();
      await store.close();
    }
  });
}
