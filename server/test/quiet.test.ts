import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import * as webpush from "web-push";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { Pipeline } from "../src/pipeline.ts";
import { Push } from "../src/push.ts";
import { QUIET_REF, Scheduler } from "../src/scheduler.ts";
import { quietEnd, quietNow } from "../src/you.ts";

// Тихие часы (решение 29, 30.11.2026): от отбоя до подъёма из «О вас» планировщик молчит, кроме напоминаний о планах со временем;
// остальное ждёт подъёма. Переключатель — users.quiet_hours (по умолчанию 1), на сайте — «Рина → Характер и вид → День Рины».

const at = (iso: string) => new Date(iso);
const base = { quiet_hours: 1, bed: "23:00", wake: 7 * 60, tz: "UTC" };

test("тихие часы: ночь от отбоя до подъёма, через полночь и после неё", () => {
  assert.equal(quietNow(base, at("2030-05-10T22:59:00Z")), false);
  assert.equal(quietNow(base, at("2030-05-10T23:00:00Z")), true);
  assert.equal(quietNow(base, at("2030-05-11T03:00:00Z")), true);
  assert.equal(quietNow(base, at("2030-05-11T07:00:00Z")), false); // подъём — уже день
  // Отбой после полуночи.
  const late = { ...base, bed: "00:15" };
  assert.equal(quietNow(late, at("2030-05-10T23:30:00Z")), false);
  assert.equal(quietNow(late, at("2030-05-11T00:15:00Z")), true);
  // Выключено или отбой «сама» (сервер его не знает) — тихих часов нет.
  assert.equal(quietNow({ ...base, quiet_hours: 0 }, at("2030-05-11T03:00:00Z")), false);
  assert.equal(quietNow({ ...base, bed: "auto" }, at("2030-05-11T03:00:00Z")), false);
  // Подъём старой записью (час, меньше 24) и пояс человека.
  assert.equal(quietNow({ ...base, wake: 7, tz: "Europe/Moscow" }, at("2030-05-11T03:30:00Z")), true); // 06:30 МСК
  assert.equal(quietNow({ ...base, wake: 7, tz: "Europe/Moscow" }, at("2030-05-11T04:00:00Z")), false); // 07:00 МСК
  // Конец ночи — ближайший подъём.
  assert.equal(quietEnd(base, at("2030-05-10T23:30:00Z")).toISOString(), "2030-05-11T07:00:00.000Z");
  assert.equal(quietEnd(base, at("2030-05-11T02:00:00Z")).toISOString(), "2030-05-11T07:00:00.000Z");
});

async function setup(patch: Record<string, unknown>) {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "UTC" });
  await store.updateUser(u.id, { evening_time: "23:30", wake: 7 * 60, ...patch });
  const sent: { text: string; kind?: string }[] = [];
  const sch = new Scheduler(store, null, async (_u, text, _e, _b, kind) => void sent.push({ text, kind }));
  return { store, u, sent, sch };
}

test("тихие часы: итог дня после отбоя ждёт подъёма и приходит со своим видом", async () => {
  const { store, u, sent, sch } = await setup({ bed: "23:00" });
  await sch.tick(at("2030-05-10T23:31:00Z"));
  assert.equal(sent.length, 0);
  const held = await store.dueReminders(at("2030-05-11T07:00:00Z"));
  assert.equal(held.length, 1);
  assert.equal(held[0].ref_kind, `${QUIET_REF}evening`);
  assert.equal(held[0].user_id, u.id);
  await sch.tick(at("2030-05-11T03:00:00Z"));
  assert.equal(sent.length, 0);
  await sch.tick(at("2030-05-11T07:00:30Z"));
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /Итог дня/);
  assert.equal(sent[0].kind, "evening");
  // Повторный такт не шлёт его снова.
  await sch.tick(at("2030-05-11T07:01:00Z"));
  assert.equal(sent.length, 1);
});

test("тихие часы: выключены или отбой «сама» — итог приходит сразу", async () => {
  for (const patch of [{ bed: "23:00", quiet_hours: 0 }, { bed: "auto" }]) {
    const { sent, sch } = await setup(patch);
    await sch.tick(at("2030-05-10T23:31:00Z"));
    assert.equal(sent.length, 1, JSON.stringify(patch));
    assert.equal(sent[0].kind, "evening");
  }
});

test("тихие часы: напоминание о плане со временем ночью приходит", async () => {
  const { store, u, sent, sch } = await setup({ bed: "23:00", evening_time: "22:00" });
  const id = await store.addEvent({ user_id: u.id, title: "Поезд", date_iso: "2030-05-11", time: "02:00", end_time: null, details: "", domain: "", message_id: null });
  await store.addReminder(u.id, "event", id, at("2030-05-11T02:00:00Z"), "⏰ Пора: 02:00 — Поезд");
  await sch.tick(at("2030-05-11T02:00:10Z"));
  assert.deepEqual(sent.map((x) => x.text), ["⏰ Пора: 02:00 — Поезд"]);
});

test("тихие часы: /api/settings принимает quiet_hours 0/1, /api/me его отдаёт", async () => {
  const store = await Store.open(":memory:");
  await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "UTC" });
  const keys = { ...webpush.generateVAPIDKeys(), subject: "mailto:test@example.com" };
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}"), push: new Push(store, keys) }).listen(0);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const login = await fetch(`${url}/api/login`, { method: "POST", body: JSON.stringify({ login: "owner", password: "secret-pass-1" }) });
    const { token } = (await login.json()) as { token: string };
    const call = (path: string, body?: unknown) => fetch(`${url}${path}`, {
      method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(((await (await call("/api/me")).json()) as { quiet_hours: number }).quiet_hours, 1);
    const off = await call("/api/settings", { quiet_hours: 0 });
    assert.equal(off.status, 200);
    assert.equal(((await off.json()) as { quiet_hours: number }).quiet_hours, 0);
    assert.equal((await call("/api/settings", { quiet_hours: 2 })).status, 400);
  } finally {
    server.close();
  }
});
