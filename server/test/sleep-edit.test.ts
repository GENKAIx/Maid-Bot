import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { sleepRange } from "../src/sleepday.ts";
import { Pipeline } from "../src/pipeline.ts";

// Ручная правка сна (POST /api/sleep; щелчок по дню на шкале сна в «Статистике», 18.11.2026). Сон — записи дневника
// в разделе «сон» и число sleep_hours; правка заменяет их за день одной записью «лёг в …, встал в …» (старые — в удалённые,
// не пропадают совсем), удаление убирает сон за день.

test("сон: добавить, исправить, удалить; чужой день не трогается", async () => {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "Europe/Moscow" });
  const other = await store.createUser({ login: "other", passwordHash: await hashPassword("secret-pass-2"), tz: "Europe/Moscow" });
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}") }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, body?: unknown, token?: string) => {
    const r = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
  };
  const sleepOf = async (uid: number, day: string) => (await store.diaryOf(uid, day)).filter((r) => r.section === "sleep").map((r) => r.text);
  // Сон за сутки — сумма отрезков (sleepday.ts): отдельной строкой часов ручная правка больше не пишет.
  const hoursOf = async (uid: number, day: string) => (await sleepRange(store, uid, day, day)).map((d) => d.hours);
  try {
    const { json: { token } } = await call("/api/login", { login: "owner", password: "secret-pass-1" });
    const day = "2026-11-15";
    // Было: запись от горничной и часы сна из другой записи.
    await store.addDiary(u.id, day, "sleep", "лёг в 1:00, встал в 9:00", null);
    await store.setDayMetric({ user_id: u.id, day_key: day, key: "sleep_hours", label: "Сон", value: 8, unit: "ч", source: "" });
    await store.addDiary(other.id, day, "sleep", "лёг в 23:00, встал в 7:00", null);

    // Исправить: одна запись вместо старой, часы пересчитаны (через полночь).
    const r = await call("/api/sleep", { day, bed: "1:30", wake: "10:00", note: "просыпался ночью" }, token);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.hours, 8.5);
    assert.equal(r.json.panel?.key, "metric:sleep_hours", "сон недели заново — виджету (вопрос о времени в облачке)");
    assert.deepEqual(await sleepOf(u.id, day), ["лёг в 1:30, встал в 10:00. просыпался ночью"]);
    assert.deepEqual(await hoursOf(u.id, day), [8.5]);
    // Повторная правка — снова одна запись, а не две.
    await call("/api/sleep", { day, bed: "23:00", wake: "07:15" }, token);
    assert.deepEqual(await sleepOf(u.id, day), ["лёг в 23:00, встал в 7:15"]);
    assert.deepEqual(await hoursOf(u.id, day), [8.25]);

    // Добавить на пустой день.
    await call("/api/sleep", { day: "2026-11-10", bed: "02:00", wake: "11:00" }, token);
    assert.deepEqual(await sleepOf(u.id, "2026-11-10"), ["лёг в 2:00, встал в 11:00"]);

    // Удалить сон за день.
    assert.equal((await call("/api/sleep", { day, clear: true }, token)).status, 200);
    assert.deepEqual(await sleepOf(u.id, day), []);
    assert.deepEqual(await hoursOf(u.id, day), []);

    // Чужой сон на месте; неверное время и будущий день — 400; без входа — 401.
    assert.deepEqual(await sleepOf(other.id, day), ["лёг в 23:00, встал в 7:00"]);
    assert.equal((await call("/api/sleep", { day, bed: "25:00", wake: "07:00" }, token)).status, 400);
    assert.equal((await call("/api/sleep", { day, bed: "23:00" }, token)).status, 400);
    assert.equal((await call("/api/sleep", { day: "2099-01-01", bed: "23:00", wake: "07:00" }, token)).status, 400);
    assert.equal((await call("/api/sleep", { day, bed: "23:00", wake: "07:00" })).status, 401);
    // Итог для левой панели виджета: GET /api/summary (вкладка из ?tab), без входа — 401.
    const sum = await call("/api/summary?tab=month", undefined, token);
    assert.equal(sum.status, 200);
    assert.equal(sum.json.mode, "summary");
    assert.equal(sum.json.summary.tab, "month");
    assert.ok(Array.isArray(sum.json.summary.day.rows));
    // ?day — день письма «Итог дня», открытого после полуночи: итог того дня, а не начавшегося. Будущий и кривой день — сегодня.
    const past = await call("/api/summary?day=2026-11-10", undefined, token);
    assert.deepEqual(past.json.period, { from: "2026-11-10", to: "2026-11-10" });
    assert.equal(past.json.summary.day.from, "2026-11-10");
    assert.deepEqual(past.json.summary.day.rows.map((r: { key: string }) => r.key), ["sleep"], "сон того дня, а не пустое сегодня");
    assert.equal(past.json.summary.week.to, "2026-11-10", "неделя — до дня письма");
    const now = sum.json.period.from;
    for (const bad of ["2099-01-01", "2026-13-45", "вчера"]) {
      assert.equal((await call(`/api/summary?day=${encodeURIComponent(bad)}`, undefined, token)).json.period.from, now, bad);
    }
    assert.equal((await call("/api/summary")).status, 401);
  } finally {
    server.close();
    await store.close();
  }
});
