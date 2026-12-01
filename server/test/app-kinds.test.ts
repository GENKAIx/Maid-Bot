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

// «Обзор → Компьютер» (01.12.2026, шаг 47): вид программ — работа, другое, развлечение, игра — человек выбирает у строки списка;
// весь список хранится в users.app_kinds (JSON) и уходит через /api/settings. SQLite и Postgres (PGlite).

const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

for (const [name, open] of Object.entries(BACKENDS)) {
  test(`вид программ в «Обзоре»: пусто по умолчанию, сохраняется целиком, неверное — 400 (${name})`, async () => {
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

      assert.equal((await call("/api/me")).json.app_kinds, "");
      const me = (await call("/api/settings", { app_kinds: { fortniteclientwin64shipping: "game", castlebattle: "work" } })).json;
      assert.deepEqual(JSON.parse(me.app_kinds), { fortniteclientwin64shipping: "game", castlebattle: "work" });
      // Список меняется целиком: убранная программа — снова по умолчанию.
      await call("/api/settings", { app_kinds: { castlebattle: "work" } });
      assert.deepEqual(JSON.parse((await call("/api/me")).json.app_kinds), { castlebattle: "work" });
      // Чужой вид и слишком длинный список не проходят, прежний список остаётся.
      assert.equal((await call("/api/settings", { app_kinds: { chrome: "sleep" } })).status, 400);
      const many = Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`app${i}`, "other"]));
      assert.equal((await call("/api/settings", { app_kinds: many })).status, 400);
      assert.deepEqual(JSON.parse((await call("/api/me")).json.app_kinds), { castlebattle: "work" });
    } finally {
      server.close();
      await store.close();
    }
  });
}
