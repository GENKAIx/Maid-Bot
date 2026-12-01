import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import * as webpush from "web-push";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { Pipeline } from "../src/pipeline.ts";
import { Push } from "../src/push.ts";
import { dayKey } from "../src/time.ts";

// Версия данных (server/src/sync.ts, 01.12.2026): владелец отмечал в полной версии — виджет ждал опроса, а отмеченное в виджете
// сайт не видел до переключения вкладки. Теперь каждая правка (сайт, виджет, Telegram — pipeline.changed) меняет версию;
// сайт сверяет её (GET /api/sync, X-Maid-Sync в ответе) и перечитывает экран, если правили не им.

test("sync: правка меняет версию, чтение — нет; в ответе на правку — уже новая; Telegram тоже меняет", async () => {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "UTC" });
  const pipeline = new Pipeline(store, async () => "{}");
  const keys = { ...webpush.generateVAPIDKeys(), subject: "mailto:test@example.com" };
  const server = createApi({ store, pipeline, push: new Push(store, keys) }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let token = "";
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, sync: r.headers.get("x-maid-sync"), json: (await r.json().catch(() => ({}))) as any };
  };
  try {
    token = (await call("POST", "/api/login", { login: "owner", password: "secret-pass-1" })).json.token;
    const v0 = (await call("GET", "/api/sync")).json.v as string;
    assert.match(v0, /^[0-9a-z]+\.\d+$/);
    assert.equal((await call("GET", "/api/today")).sync, v0, "чтение версию не меняет, а в заголовке её несёт");

    const id = await store.addEvent({ user_id: u.id, title: "Крем", date_iso: dayKey(new Date(), "UTC"), time: "17:00", end_time: null, details: "", domain: "", message_id: null });
    const done = await call("POST", `/api/events/${id}`, { status: "done" });
    assert.equal(done.status, 200);
    assert.notEqual(done.sync, v0, "правка не сменила версию");
    assert.equal((await call("GET", "/api/sync")).json.v, done.sync, "в ответе на правку — уже новая версия (сайт не перечитывает свою правку)");

    // Не удалась — версия та же; счётчики фич — тоже не правка.
    assert.equal((await call("POST", `/api/events/${id}`, {})).status, 400);
    await call("POST", "/api/events/usage", { events: [] });
    assert.equal((await call("GET", "/api/sync")).json.v, done.sync, "неудачный запрос или счётчики сменили версию");

    // Правка из Telegram или push (разбор, кнопки) идёт через pipeline.changed.
    pipeline.changed((await store.user(u.id))!);
    assert.notEqual((await call("GET", "/api/sync")).json.v, done.sync, "правка из Telegram не сменила версию");
  } finally {
    server.close();
    await store.close();
  }
});

// Сверка синхронизации (01.12.2026): старая кнопка или облачко по записи, которую уже убрали где-то ещё, ничего не «воскрешает».
test("sync: закрыть удалённую задачу, отметить план-задачу, тронуть удалённое навсегда — нельзя; вернуть из корзины — можно", async () => {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "UTC" });
  const keys = { ...webpush.generateVAPIDKeys(), subject: "mailto:test@example.com" };
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}"), push: new Push(store, keys) }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let token = "";
  const post = async (path: string, body: unknown) => {
    const r = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
  };
  try {
    token = (await post("/api/login", { login: "owner", password: "secret-pass-1" })).json.token;
    const task = (title: string, status?: string) => store.addTask({ user_id: u.id, title, priority: "", category: "", due_date: "2026-11-20", notes: "", message_id: null })
      .then(async (id) => { if (status) await store.updateTask(id, { status } as any); return id; });
    const gone = await task("Удалённая", "deleted");
    assert.equal((await post(`/api/tasks/${gone}`, { status: "done" })).status, 409, "удалённая задача стала сделанной");
    assert.equal((await store.task(gone))!.status, "deleted");
    assert.equal((await post(`/api/tasks/${gone}`, { status: "open" })).status, 200, "вернуть из корзины нельзя");
    assert.equal((await post(`/api/tasks/${await task("Стала планом", "planned")}`, { status: "done" })).status, 409);
    assert.equal((await post(`/api/tasks/${await task("Навсегда", "purged")}`, { status: "open" })).status, 404);

    const ev = async (status: string) => {
      const id = await store.addEvent({ user_id: u.id, title: status, date_iso: "2030-05-10", time: "17:00", end_time: null, details: "", domain: "", message_id: null });
      await store.updateEvent(id, { status } as any);
      return id;
    };
    assert.equal((await post(`/api/events/${await ev("tasked")}`, { status: "active" })).status, 409, "план, ставший задачей, вернулся вторым");
    assert.equal((await post(`/api/events/${await ev("deleted")}`, { status: "done" })).status, 409, "удалённый план стал состоявшимся");
    assert.equal((await post(`/api/events/${await ev("purged")}`, { status: "active" })).status, 404);
    assert.equal((await post(`/api/events/${await ev("deleted")}`, { status: "active" })).status, 200, "вернуть план из корзины нельзя");
  } finally {
    server.close();
    await store.close();
  }
});

test("sync: кнопка вопроса о привычке (Telegram, push) не переписывает отметку, сделанную где-то ещё", async () => {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "UTC" });
  const pipeline = new Pipeline(store, async () => "{}");
  const me = (await store.user(u.id))!;
  const day = dayKey(new Date(), "UTC");
  const hid = await store.addHabit({ user_id: u.id, title: "Зарядка", days: "1234567", times: "[]", start_date: "2026-11-01", end_date: null, message_id: null });
  assert.match(await pipeline.markHabit(me, hid, day, "done", "web"), /Отмечено/);
  const at = (await store.marksOf(u.id, day, day))[0].at;
  assert.match(await pipeline.markHabit(me, hid, day, "skipped", "push"), /уже отмечено: сделано/);
  assert.match(await pipeline.markHabit(me, hid, day, "done", "telegram"), /уже отмечено\./);
  const m = (await store.marksOf(u.id, day, day))[0];
  assert.equal(m.status, "done", "старая кнопка «Нет» превратила «сделано» в пропуск");
  assert.equal(m.at, at, "повторное «Да» переписало время отметки");
  // В списке (сайт, виджет) поменять можно.
  assert.match(await pipeline.markHabit(me, hid, day, "skipped", "web"), /Пропуск/);
  // Полуночный минус (без сообщения) ответ на вчерашний вопрос перекрывает.
  const y = new Date(Date.parse(`${day}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
  await store.markHabit(hid, y, "skipped", null);
  assert.match(await pipeline.markHabit(me, hid, y, "done", "telegram"), /Отмечено/);
  await store.close();
});
