import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { metricPanel } from "../src/panel.ts";
import { Pipeline } from "../src/pipeline.ts";
import { metricsWithSleep } from "../src/sleepday.ts";
import { daySleep, sleepHoursOf } from "../src/sleeptime.ts";

// Несколько отрезков сна за день (07.12.2026, каталог 08 «Сон: отрезки»): отрезок — запись «сон» дневника, сон за сутки — сумма.

const D = "2026-12-05";
let nextId = 1;
const note = (text: string, message_id: number | null = null) => ({ id: nextId++, day_key: D, section: "sleep", text, message_id });
const hours = (value: number, message_id: number | null = null) => ({ id: nextId++, day_key: D, key: "sleep_hours", value, message_id });

test("часы сна словами", () => {
  assert.equal(sleepHoursOf("Поспал днём 2 часа"), 2);
  assert.equal(sleepHoursOf("вздремнул 1,5 часа"), 1.5);
  assert.equal(sleepHoursOf("спал 7 ч"), 7);
  assert.equal(sleepHoursOf("лёг в 2 часа ночи"), undefined, "время отбоя — не часы сна");
});

test("день: ночь и дневной сон — сумма; часы того же сообщения — не второй отрезок", () => {
  const d = daySleep(D, [note("лёг в 1:00, встал в 9:00", 10), note("поспал днём 2 часа", 11), note("вздремнул с 14 до 15:30", 12)], [hours(8, 10), hours(2, 11)]);
  assert.equal(d.hours, 11.5);
  assert.deepEqual(d.segs.map((s) => [s.a, s.b]), [[7, 15], [20, 21.5], [undefined, undefined]], "ночь и дрёма — полосами, «2 часа» — без времени");
});

test("день: дневной сон за 18:00 (17:00–20:30) — полоса целиком, не обрезана", () => {
  const d = daySleep(D, [note("лёг в 1:30, встал в 8:30", 20), note("вздремнул с 17 до 20:30", 21)], []);
  assert.equal(d.hours, 10.5);
  assert.deepEqual(d.segs.map((s) => [s.a, s.b]), [[7.5, 14.5], [23, 26.5]]);
});

test("день: старые записи читаются как прежде", () => {
  // «лёг в 2» и отдельно «встал в 10» — одна ночь.
  assert.deepEqual([daySleep(D, [note("лёг в 2:00", 1), note("встал в 10:00", 2)], []).hours], [8]);
  // Часы одной записью, отбой — другой: одна ночь, полоса от отбоя.
  const x = daySleep(D, [note("спал 7 ч"), note("лёг в 1:00")], []);
  assert.deepEqual([x.hours, x.segs.length, x.segs[0].a], [7, 1, 7]);
  // Ручная ночь и прежняя строка часов без сообщения (старый POST /api/sleep, перенос из Excel) — не складываются.
  assert.equal(daySleep(D, [note("лёг в 23:00, встал в 7:00")], [hours(8)]).hours, 8);
  // Только часы — один отрезок без времени.
  assert.equal(daySleep(D, [], [hours(6.5)]).hours, 6.5);
  // Та же ночь рассказана дважды: часами и временем — не 16 ч.
  assert.equal(daySleep(D, [note("лёг в 1:00, встал в 9:00", 1)], [hours(8, 2)]).hours, 8);
  // Пересекающиеся по времени — один сон.
  assert.equal(daySleep(D, [note("лёг в 1:00, встал в 9:00"), note("спал с 7 до 10")], []).hours, 9);
});

test("сон отрезками через API: список, ещё один, правка и удаление одного, перенос одной полосы, отметили в другом месте", async () => {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "Europe/Moscow" });
  const other = await store.createUser({ login: "other", passwordHash: await hashPassword("secret-pass-2"), tz: "Europe/Moscow" });
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}") }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, body?: unknown, token?: string, method?: string) => {
    const r = await fetch(base + path, {
      method: method ?? (body ? "POST" : "GET"),
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
  };
  try {
    const { json: { token } } = await call("/api/login", { login: "owner", password: "secret-pass-1" });
    const day = "2026-11-20", next = "2026-11-21";
    const night = await call("/api/sleep", { day, bed: "01:00", wake: "09:00" }, token);
    assert.equal(night.status, 200, JSON.stringify(night.json));
    // Ещё один сон за день (add): ночь остаётся, сутки — сумма.
    const nap = await call("/api/sleep", { day, bed: "14:00", wake: "16:00", add: true, note: "днём" }, token);
    assert.equal(nap.json.hours, 2);
    assert.equal(nap.json.total, 10);
    assert.equal(nap.json.segs.length, 2);
    let list = (await call(`/api/sleep?from=${day}&to=${next}`, undefined, token)).json;
    assert.deepEqual(list.map((d: { day: string; hours: number }) => [d.day, d.hours]), [[day, 10]]);
    assert.deepEqual(list[0].segs.map((s: { text: string }) => s.text), ["лёг в 1:00, встал в 9:00", "лёг в 14:00, встал в 16:00. днём"]);
    // Итоги и ответы горничной видят сумму: одна строка дня.
    assert.deepEqual((await metricsWithSleep(store, u.id, day, day)).map((m) => [m.key, m.value]), [["sleep_hours", 10]]);
    // Виджет: основная полоса — ночь, дневной сон — more (ещё две ночи — чтобы был график, а не одно число).
    for (const d of ["2026-11-18", "2026-11-19"]) await store.addDiary(u.id, d, "sleep", "лёг в 0:00, встал в 8:00", null);
    const p = await metricPanel(store, u, "sleep_hours", day, [], true);
    const pt = p.chart?.points.find((x) => x.day === day);
    assert.equal(pt?.v, 600, "10 ч в минутах");
    assert.deepEqual([pt?.a, pt?.b, pt?.more], [7, 15, [[20, 22]]]);
    // Исправить один отрезок (id): другой не трогается.
    const r = await call("/api/sleep", { day, id: nap.json.id, bed: "13:00", wake: "14:30" }, token);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.total, 9.5);
    // Перенести одну полосу (ночь) на другой день — дневной сон остаётся; «Отменить» возвращает.
    const nightId = r.json.segs.find((s: { hours: number }) => s.hours === 8).id;
    const mv = await call("/api/sleep/swap", { from: day, to: next, id: nightId }, token);
    assert.equal(mv.status, 200, JSON.stringify(mv.json));
    assert.equal(mv.json.swapped, false);
    list = (await call(`/api/sleep?from=${day}&to=${next}`, undefined, token)).json;
    assert.deepEqual(list.map((d: { day: string; hours: number }) => [d.day, d.hours]), [[day, 1.5], [next, 8]]);
    assert.equal((await call("/api/undo", { messageId: mv.json.undo }, token)).status, 200);
    // Удалить один отрезок (clear + id) с отменой.
    const napId = r.json.id;
    const del = await call("/api/sleep", { day, id: napId, clear: true }, token);
    assert.equal(del.json.hours, 8);
    assert.equal(typeof del.json.undo, "number");
    assert.equal((await call("/api/undo", { messageId: del.json.undo }, token)).status, 200);
    assert.equal((await call(`/api/sleep?from=${day}&to=${day}`, undefined, token)).json[0].hours, 9.5);
    // Отметили в другом месте: запись дневного сна удалили в «Дневнике» — шкала её не показывает, старая форма правки
    // (тот же id) её не воскрешает — 404, ночь на месте.
    assert.equal((await call(`/api/diary/${napId}`, undefined, token, "DELETE")).status, 200);
    assert.equal((await call(`/api/sleep?from=${day}&to=${day}`, undefined, token)).json[0].hours, 8);
    assert.equal((await call("/api/sleep", { day, id: napId, bed: "13:00", wake: "15:00" }, token)).status, 404);
    assert.equal((await call("/api/sleep", { day, id: napId, clear: true }, token)).status, 404);
    assert.equal((await call("/api/sleep/swap", { from: day, to: next, id: napId }, token)).status, 404);
    assert.equal((await call(`/api/sleep?from=${day}&to=${day}`, undefined, token)).json[0].hours, 8);
    // Чужой отрезок — 404, чужой сон не виден; кривой день — 400; без входа — 401.
    const alien = await store.addDiary(other.id, day, "sleep", "лёг в 22:00, встал в 6:00", null);
    assert.equal((await call("/api/sleep", { day, id: alien, clear: true }, token)).status, 404);
    assert.equal((await call(`/api/sleep?from=${day}&to=${day}`, undefined, token)).json[0].hours, 8);
    assert.equal((await call("/api/sleep?from=вчера", undefined, token)).status, 400);
    assert.equal((await call(`/api/sleep?from=${day}&to=${day}`)).status, 401);
    // Прежний вызов без id и add (вопрос о времени в облачке виджета) — весь сон дня заменяется одной записью.
    await call("/api/sleep", { day, bed: "14:00", wake: "15:00", add: true }, token);
    const all = await call("/api/sleep", { day, bed: "23:30", wake: "07:30" }, token);
    assert.deepEqual([all.json.total, all.json.segs.length], [8, 1]);
  } finally {
    server.close();
    await store.close();
  }
});
