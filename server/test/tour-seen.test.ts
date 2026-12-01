import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import * as webpush from "web-push";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { Pipeline } from "../src/pipeline.ts";
import { Push } from "../src/push.ts";

// Экскурсия виджета (02.12.2026, шаг 49): помнит аккаунт (users.tour_seen), а не только хранилище окна одного ПК — после входа
// на новом ПК, переустановки или в другой папке настроек она больше не начинается сама. SQLite и Postgres (PGlite).

const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

for (const [name, open] of Object.entries(BACKENDS)) {
  test(`экскурсия виджета: новый аккаунт — не видел, отметка помнится аккаунтом (${name})`, async () => {
    const store = await open();
    await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "UTC" });
    const keys = { ...webpush.generateVAPIDKeys(), subject: "mailto:test@example.com" };
    const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}"), push: new Push(store, keys) }).listen(0);
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const login = await fetch(`${url}/api/login`, { method: "POST", body: JSON.stringify({ login: "owner", password: "secret-pass-1" }) });
      const { token } = (await login.json()) as { token: string };
      const call = async (path: string, body?: unknown) => {
        const r = await fetch(`${url}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
        return { status: r.status, json: (await r.json()) as Record<string, any> };
      };

      // Новый аккаунт экскурсию не видел — виджет начнёт её сам; началась — аккаунт помнит, на любом ПК.
      assert.equal((await call("/api/today")).json.tour_seen, false);
      assert.equal((await call("/api/settings", { tour_seen: 1 })).json.tour_seen, 1);
      assert.equal((await call("/api/today")).json.tour_seen, true);
      assert.equal((await call("/api/settings", { tour_seen: 2 })).status, 400);
    } finally {
      server.close();
      await store.close();
    }
  });
}
