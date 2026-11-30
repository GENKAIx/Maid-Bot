import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { test } from "node:test";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { letterRef, snooze } from "../src/scheduler.ts";

// «⏰ Через 30 мин» (30.11.2026): номер письма в reminders.ref_id — INTEGER (int4 в Postgres). Раньше туда шло время
// в миллисекундах и на Render запись падала. Теперь letterRef: секунды и счётчик в пределах int4.

const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

test("letterRef: в пределах INTEGER, два письма в одну секунду — разные номера", () => {
  const now = new Date("2030-05-10T12:00:00.123Z");
  const a = letterRef(now), b = letterRef(now);
  assert.notEqual(a, b);
  for (const x of [a, b, letterRef(new Date("2099-12-31T23:59:59Z"))]) assert.ok(Number.isInteger(x) && x >= 0 && x <= 2_147_483_647, String(x));
});

for (const [name, open] of Object.entries(BACKENDS)) {
  test(`«Через 30 мин» записывается и приходит в срок (${name})`, async () => {
    const store = await open();
    const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "UTC" });
    const now = new Date("2030-05-10T12:00:00Z");
    await snooze(store, u, "🔁 Напоминаю: Поезд", [], 30, now);
    await snooze(store, u, "🔁 Напоминаю: Звонок", [], 30, now); // второе в тот же миг не теряется
    assert.equal((await store.dueReminders(new Date("2030-05-10T12:29:00Z"))).length, 0);
    const due = await store.dueReminders(new Date("2030-05-10T12:30:00Z"));
    assert.deepEqual(due.map((r) => r.text).sort(), ["🔁 Напоминаю: Звонок", "🔁 Напоминаю: Поезд"]);
    assert.ok(due.every((r) => r.ref_kind === "snooze" && r.user_id === u.id));
  });
}
