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

// Роза «Обзор → Компьютер» (01.12.2026, шаг 48): программа на ПК с 0.1.117 шлёт время программ по часам суток (hours);
// оно хранится в activity.hours_json и отдаётся в GET /api/activity. SQLite и Postgres (PGlite).

const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

for (const [name, open] of Object.entries(BACKENDS)) {
  test(`часы суток программ: сохраняются и отдаются, без часов — пусто, неверное — 400 (${name})`, async () => {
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

      const h = Array(24).fill(0);
      h[9] = 1800; h[21] = 3600;
      const day = { day: "2026-11-20", source: "pc", active_sec: 5400, afk_sec: 0, apps: [{ name: "Code", sec: 1800 }], games: [{ name: "cs2", sec: 3600 }] };
      assert.equal((await call("/api/activity", { ...day, hours: [{ name: "Code", h }, { name: "cs2", h: h.map((v, i) => (i === 21 ? v : 0)) }] })).status, 200);
      const rows = (await call("/api/activity?from=2026-11-20&to=2026-11-20")).json as unknown as { hours: { name: string; h: number[] }[] }[];
      assert.equal(rows[0].hours.length, 2);
      assert.equal(rows[0].hours.find((x) => x.name === "Code")!.h[9], 1800);
      // Прежняя программа на ПК часов не шлёт — пустой список; день перезаписывается целиком.
      await call("/api/activity", day);
      assert.deepEqual(((await call("/api/activity?from=2026-11-20&to=2026-11-20")).json as unknown as { hours: unknown[] }[])[0].hours, []);
      // «Всего» в обзоре складывает исходные секунды, включая дни без разбивки по часам.
      assert.equal((await call("/api/activity", { ...day, day: "2026-11-22", active_sec: 3601, games: [{ name: "cs2", sec: 1801 }] })).status, 200);
      const month = (await call("/api/activity?from=2026-11-01&to=2026-11-30")).json as unknown as { games: { name: string; sec: number }[] }[];
      assert.equal(month.length, 2);
      assert.equal(month.flatMap(r => r.games).filter(g => g.name === "cs2").reduce((s, g) => s + g.sec, 0), 5401);
      // Не 24 часа или больше часа в часе — 400.
      assert.equal((await call("/api/activity", { ...day, hours: [{ name: "Code", h: [1, 2] }] })).status, 400);
      assert.equal((await call("/api/activity", { ...day, hours: [{ name: "Code", h: h.map(() => 4000) }] })).status, 400);
    } finally {
      server.close();
      await store.close();
    }
  });
}
