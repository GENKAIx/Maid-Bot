import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { Pipeline } from "../src/pipeline.ts";

// Лист «План» на сайте (Д-15): правка и удаление плана руками — POST /api/events/:id с if_active. Правка меняет версию
// синхронизации (сайт и виджет перечитают), «Отменить» откатывает. План убрали или отметили в другом месте, пока лист открыт, —
// 409, старая копия не воскрешает убранное и не переписывает чужую отметку.

async function setup() {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", "Europe/Moscow");
  await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  const add = (title: string) => store.addEvent({ user_id: u.id, title, date_iso: "2026-12-05", time: "15:00", end_time: "16:00", details: "", domain: "life", message_id: null });

  const pipe = new Pipeline(store, async () => "{}");
  const server = createApi({ store, pipeline: pipe }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let token = "";
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, {
      method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, json: (await r.json()) as Record<string, unknown> };
  };
  const login = async () => {
    token = (await call("POST", "/api/login", { login: "owner", password: "secret-pass-1", label: "test" })).json.token as string;
  };
  return { store, add, call, login, close: async () => { server.close(); await store.close(); } };
}

test("план руками на сайте: правка, удаление с «Отменить», отмеченное в другом месте не переписывается", async () => {
  const { store, add, call, login, close } = await setup();
  try {
    await login();
    const ev = await add("Врач");

    // Правка: название, день, время с концом — одним запросом; версия синхронизации меняется.
    const v0 = (await call("GET", "/api/sync")).json.v;
    const ed = await call("POST", `/api/events/${ev}`, { title: "Стоматолог", date: "2026-12-06", time: "10:00", end_time: "10:30", if_active: true });
    assert.equal(ed.status, 200);
    assert.deepEqual([ed.json.title, ed.json.date_iso, ed.json.time, ed.json.end_time, ed.json.status], ["Стоматолог", "2026-12-06", "10:00", "10:30", "active"]);
    assert.notEqual((await call("GET", "/api/sync")).json.v, v0, "правка не сменила версию синхронизации");
    await call("POST", "/api/undo", { messageId: ed.json.undo });
    const back = (await store.event(ev))!;
    assert.deepEqual([back.title, back.date_iso, back.time, back.end_time], ["Врач", "2026-12-05", "15:00", "16:00"], "«Отменить» вернул как было");

    // Убрать время: план на весь день, конец тоже уходит.
    assert.equal((await call("POST", `/api/events/${ev}`, { time: null, if_active: true })).json.end_time, null);

    // Удалить: в корзину (cancelled), «Отменить» — снова в планах.
    const del = await call("POST", `/api/events/${ev}`, { status: "cancelled", if_active: true });
    assert.equal(del.json.status, "cancelled");
    assert.ok(((await call("GET", "/api/trash")).json.events as { id: number }[]).some((x) => x.id === ev), "удалённый план — в корзине");
    await call("POST", "/api/undo", { messageId: del.json.undo });
    assert.equal((await store.event(ev))!.status, "active");

    // Отметили «состоялся» в виджете, пока лист на сайте был открыт: старый лист не удаляет и не правит.
    await call("POST", `/api/events/${ev}`, { status: "done" });
    const late = await call("POST", `/api/events/${ev}`, { status: "cancelled", if_active: true });
    assert.equal(late.status, 409);
    assert.match(String(late.json.error), /уже отмечен/);
    assert.equal((await store.event(ev))!.status, "done", "чужая отметка осталась");

    // Удалили в другом месте: правка из старого листа не воскрешает план и не меняет его в корзине.
    const gone = await add("Йога");
    await call("POST", `/api/events/${gone}`, { status: "cancelled" });
    const stale = await call("POST", `/api/events/${gone}`, { title: "Йога вечером", if_active: true });
    assert.equal(stale.status, 409);
    assert.match(String(stale.json.error), /Корзин/);
    const g = (await store.event(gone))!;
    assert.deepEqual([g.status, g.title], ["cancelled", "Йога"]);
    // Повтор, снятый целиком (status deleted), — так же.
    const series = await add("Бассейн");
    await store.updateEvent(series, { status: "deleted" });
    assert.equal((await call("POST", `/api/events/${series}`, { date: "2026-12-07", if_active: true })).status, 409);

    // Стал задачей — прежний ответ.
    const tasked = await add("Купить билеты");
    await call("POST", `/api/events/${tasked}/task`, {});
    assert.equal((await call("POST", `/api/events/${tasked}`, { title: "x", if_active: true })).status, 409);
    // if_active — только true.
    assert.equal((await call("POST", `/api/events/${tasked}`, { title: "x", if_active: false })).status, 400);

    // Изменили на сайте → убрали в виджете → «Отменить» в плашке сайта: план не воскресает, название возвращается.
    const dent = await add("Врач");
    const ed2 = await call("POST", `/api/events/${dent}`, { title: "Стоматолог", if_active: true });
    await call("POST", `/api/events/${dent}`, { status: "cancelled" });
    await call("POST", "/api/undo", { messageId: ed2.json.undo });
    const d2 = (await store.event(dent))!;
    assert.deepEqual([d2.status, d2.title], ["cancelled", "Врач"], "«Отменить» воскресил план, убранный в другом месте");
    // То же с отметкой «состоялся» в другом месте — отметка остаётся.
    const gym = await add("Зал");
    const ed3 = await call("POST", `/api/events/${gym}`, { time: "18:00", if_active: true });
    await call("POST", `/api/events/${gym}`, { status: "done" });
    await call("POST", "/api/undo", { messageId: ed3.json.undo });
    const g3 = (await store.event(gym))!;
    assert.deepEqual([g3.status, g3.time], ["done", "15:00"], "«Отменить» снял отметку, сделанную в другом месте");
    // Своё удаление «Отменить» по-прежнему возвращает в планы (статус тот, что поставила правка).
    const club = await add("Клуб");
    const del3 = await call("POST", `/api/events/${club}`, { status: "cancelled", if_active: true });
    await call("POST", "/api/undo", { messageId: del3.json.undo });
    assert.equal((await store.event(club))!.status, "active", "«Отменить» удаления вернул план");
  } finally {
    await close();
  }
});

test("общее время в виджете: одна галочка меняет только выбранное дело в снимке дня", async () => {
  const { store, add, call, login, close } = await setup();
  try {
    await login();
    const date_iso = (await call("GET", "/api/today")).json.day as string;
    const slot = { date_iso, time: "20:00", end_time: null };
    const first = await add("Созвон");
    const second = await add("Отправить макеты");
    await store.updateEvent(first, slot);
    await store.updateEvent(second, slot);
    const ids = async () => {
      const { events } = (await call("GET", "/api/today")).json;
      return (events as { id: number }[]).map((e) => e.id);
    };
    assert.deepEqual(await ids(), [first, second]);
    const mark = () => call("POST", `/api/events/${second}`, { status: "done", if_active: true, if_slot: slot });
    const result = await mark();
    assert.equal(result.status, 200);
    assert.deepEqual(await ids(), [first]);
    assert.equal((await mark()).status, 409);
    assert.equal((await call("POST", "/api/undo", { messageId: result.json.undo })).status, 200);
    assert.deepEqual(await ids(), [first, second]);
    assert.equal((await store.event(first))!.status, "active");
  } finally {
    await close();
  }
});

test("галочка свёрнутого виджета: отметка и отмена, защита от повтора, удаления и переноса", async () => {
  const { store, add, call, login, close } = await setup();
  try {
    await login();
    const id = await add("Встреча");
    const path = `/api/events/${id}`;
    const slot = { date_iso: "2026-12-05", time: "15:00", end_time: "16:00" };
    const mark = (if_slot: unknown) => call("POST", path, { status: "done", if_active: true, if_slot });

    const done = await mark(slot);
    assert.equal(done.status, 200);
    assert.equal(done.json.status, "done");
    assert.equal((await mark(slot)).status, 409);
    assert.equal((await store.event(id))!.status, "done");
    assert.equal((await call("POST", "/api/undo", { messageId: done.json.undo })).status, 200);
    assert.equal((await store.event(id))!.status, "active");

    // Каждый раз меняется одно поле исходного интервала. Отказ не трогает план и версию синхронизации.
    for (const patch of [
      { date_iso: "2026-12-06" }, { time: "15:15" }, { end_time: "16:30" }, { end_time: null }, { time: null, end_time: null },
      { status: "cancelled" }, { status: "deleted" },
    ]) {
      await store.updateEvent(id, { ...slot, status: "active", ...patch });
      const before = await store.event(id);
      const sync = (await call("GET", "/api/sync")).json.v;
      assert.equal((await mark(slot)).status, 409, JSON.stringify(patch));
      assert.deepEqual(await store.event(id), before);
      assert.equal((await call("GET", "/api/sync")).json.v, sync);
    }

    // Время окончания может отсутствовать, но клиент должен явно передать null.
    await store.updateEvent(id, { status: "active", end_time: null });
    assert.equal((await mark({ date_iso: slot.date_iso, time: slot.time })).status, 400);
    assert.equal((await mark({ ...slot, time: "25:00" })).status, 400);
    assert.equal((await mark({ ...slot, end_time: null })).json.status, "done");
  } finally {
    await close();
  }
});
