import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { Pipeline } from "../src/pipeline.ts";
import { habitDaysOf } from "../src/repeat.ts";
import { addDays, dayKey } from "../src/time.ts";

// «Сделать привычкой?» (03.12.2026): повтор плана без часа — почти привычка. Сервер в ответе на повтор говорит habitOffer,
// виджет спрашивает; «Сделать привычкой» — привычка с теми же днями, будущие занятия серии убираются, прошедшие остаются.

test("habitDaysOf: каждый день и каждую неделю по дням — да; раз в 2 недели, раз в месяц, N раз — нет", () => {
  assert.equal(habitDaysOf({ kind: "day", every: 1 }), "1234567");
  assert.equal(habitDaysOf({ kind: "week", every: 1, days: [6, 0] }), "67");
  assert.equal(habitDaysOf({ kind: "week", every: 2, days: [6] }), null);
  assert.equal(habitDaysOf({ kind: "month", every: 1 }), null);
  assert.equal(habitDaysOf({ kind: "day", every: 1, count: 10 }), null);
  assert.equal(habitDaysOf(null), null);
});

test("повтор без часа → habitOffer; «Сделать привычкой» — привычка по тем же дням, серия с сегодня убрана, прошлое на месте", async () => {
  const store = await Store.open(":memory:");
  const TZ = "Europe/Moscow";
  const u = await store.ensureUser("100", "Тест", TZ);
  await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  const today = dayKey(new Date(), TZ);
  const pipe = new Pipeline(store, async () => "{}");
  const server = createApi({ store, pipeline: pipe }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, body: unknown, token?: string) => {
    const r = await fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    return { status: r.status, json: (await r.json()) as Record<string, unknown> };
  };
  try {
    const token = (await call("/api/login", { login: "owner", password: "secret-pass-1", label: "test" })).json.token as string;
    const add = (title: string, date_iso: string, time: string | null) =>
      store.addEvent({ user_id: u.id, title, date_iso, time, end_time: null, details: "", domain: "life", message_id: null });
    // Серия началась две недели назад: прошлые занятия — история.
    const start = addDays(today, -14);
    const wd = new Date(`${start}T12:00:00Z`).getUTCDay();
    const clean = await add("Уборка", start, null);
    const r = await call(`/api/events/${clean}/repeat`, { repeat: { kind: "week", every: 1, days: [wd] } }, token);
    assert.equal(r.status, 200);
    assert.equal(r.json.habitOffer, true, "повтор без часа — предложить привычку");
    // Со временем — не предлагать.
    const gym = await add("Зал", today, "19:00");
    assert.equal((await call(`/api/events/${gym}/repeat`, { repeat: { kind: "day", every: 1 } }, token)).json.habitOffer, false);
    // Раз в 2 недели — привычка так не умеет.
    const two = await add("Полить цветы", today, null);
    assert.equal((await call(`/api/events/${two}/repeat`, { repeat: { kind: "week", every: 2, days: [1] } }, token)).json.habitOffer, false);

    // Кнопку нажали на копии серии (не на первом плане) — то же самое.
    const series = (await store.allEvents(u.id)).filter((x) => x.series === clean);
    const pastCopy = series.find((x) => x.date_iso < today)!;
    const futureCopy = series.find((x) => x.date_iso >= today)!;
    const h = await call(`/api/events/${futureCopy.id}/habit`, {}, token);
    assert.equal(h.status, 200);
    const habit = h.json.habit as { title: string; days: string; start_date: string };
    assert.equal(habit.title, "Уборка");
    assert.equal(habit.days, String(wd === 0 ? 7 : wd));
    assert.equal(habit.start_date, today);
    const after = (await store.allEvents(u.id)).filter((x) => x.id === clean || x.series === clean);
    assert.ok(after.filter((x) => x.date_iso >= today).every((x) => x.status === "deleted"), "занятия с сегодня убраны");
    assert.equal((await store.event(pastCopy.id))!.status, "active", "прошедшее занятие осталось");
    assert.equal((await store.event(clean))!.repeat, "", "серия больше не повторяется");
    assert.ok((h.json.removed as number) > 0);
    // Второй раз (из другой копии или старой кнопки) — 409, второй привычки нет.
    assert.equal((await call(`/api/events/${futureCopy.id}/habit`, {}, token)).status, 409);
    assert.equal((await store.allHabits(u.id)).filter((x) => x.title === "Уборка").length, 1);
  } finally {
    server.close();
  }
});
