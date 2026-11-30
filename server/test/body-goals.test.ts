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

// «Обзор → Шаги и вес» (30.11.2026): цели шагов и веса (шаг 45, /api/settings) и запись веса и шагов за день с сайта
// (POST /api/metrics/day): одно значение на день, «Отменить» возвращает прежнее. SQLite и Postgres (PGlite).

const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

for (const [name, open] of Object.entries(BACKENDS)) {
  test(`цели шагов и веса, запись за день и отмена (${name})`, async () => {
    const store = await open();
    const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "UTC" });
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

      // Цели: по умолчанию 10 000 шагов и без цели по весу.
      let me = (await call("/api/me")).json;
      assert.deepEqual([me.steps_goal, me.weight_goal], [10000, null]);
      me = (await call("/api/settings", { steps_goal: 8000, weight_goal: 71.54 })).json;
      assert.deepEqual([me.steps_goal, me.weight_goal], [8000, 71.5]);
      assert.equal((await call("/api/settings", { weight_goal: null })).json.weight_goal, null);
      assert.equal((await call("/api/settings", { steps_goal: 10 })).status, 400);
      assert.equal((await call("/api/settings", { weight_goal: 5 })).status, 400);

      // Вес за день: прежнее значение (из сообщения) уходит, остаётся одно; «Отменить» возвращает как было.
      const day = "2026-11-20";
      const old = await store.addMetric({ user_id: u.id, day_key: day, key: "weight", label: "Вес", value: 73, unit: "кг", note: "", source: "text", message_id: null });
      const put = await call("/api/metrics/day", { key: "weight", value: 72.44, day });
      assert.equal(put.status, 200);
      assert.equal(put.json.value, 72.4);
      let rows = await store.metricsRange(u.id, day, day, "weight");
      assert.deepEqual(rows.map((r) => r.value), [72.4]);
      await call("/api/undo", { messageId: put.json.undo });
      rows = await store.metricsRange(u.id, day, day, "weight");
      assert.deepEqual(rows.map((r) => [r.id, r.value]), [[old, 73]]);

      // Шаги: целое, без дня — сегодня; неверное — 400, будущий день — 400.
      const st = await call("/api/metrics/day", { key: "steps", value: 6840 });
      assert.equal(st.status, 200);
      assert.equal((await store.metricsRange(u.id, st.json.day, st.json.day, "steps"))[0].value, 6840);
      assert.equal((await call("/api/metrics/day", { key: "steps", value: 12.5 })).status, 400);
      assert.equal((await call("/api/metrics/day", { key: "weight", value: 900 })).status, 400);
      assert.equal((await call("/api/metrics/day", { key: "pulse", value: 60 })).status, 400);
      assert.equal((await call("/api/metrics/day", { key: "weight", value: 70, day: "2999-01-01" })).status, 400);
    } finally {
      server.close();
      await store.close?.();
    }
  });
}
