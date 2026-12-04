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

// «Не считать эту программу» (пачка 9 ревью, И-03, решение 64): список skip — в учётной записи рядом со списком игр
// (/api/desktop/prefs, server/src/deskprefs.ts). Сайт («Обзор → Компьютер», «Настройки → Программа») правит его тем же POST,
// программа на ПК подхватывает по wp в /api/sync. Правка с сайта со старым base не затирает более новую с другого места.
// SQLite и Postgres (PGlite).

const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

for (const [name, open] of Object.entries(BACKENDS)) {
  test(`«Не считать»: список в учётной записи, проверка формата, старая правка не затирает новую (${name})`, async () => {
    const store = await open();
    await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "UTC" });
    const keys = { ...webpush.generateVAPIDKeys(), subject: "mailto:test@example.com" };
    const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}"), push: new Push(store, keys) }).listen(0);
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const token = ((await (await fetch(`${url}/api/login`, { method: "POST", body: JSON.stringify({ login: "owner", password: "secret-pass-1" }) })).json()) as { token: string }).token;
      const call = async (path: string, body?: unknown) => {
        const r = await fetch(`${url}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
        return { status: r.status, json: (await r.json()) as Record<string, any> };
      };
      // Программа на ПК уже отправила свои (игры) — rev 1.
      assert.equal((await call("/api/desktop/prefs", { base: 0, prefs: { games: ["dota2.exe"], skip: [] } })).json.rev, 1);
      // Сайт: «Не считать» у программы — принято, номер правки вырос (ПК подхватит по wp), игры не тронуты.
      const r = (await call("/api/desktop/prefs", { base: 1, prefs: { skip: [" Telegram "] } })).json;
      assert.equal(r.rev, 2);
      assert.deepEqual(r.prefs.skip, ["Telegram"], "имя без пробелов по краям");
      assert.deepEqual(r.prefs.games, ["dota2.exe"]);
      assert.equal((await call("/api/sync")).json.wp, 2);
      // Не тот формат — 400, ничего не меняется.
      for (const bad of [{ skip: "Telegram" }, { skip: [""] }, { skip: [1] }, { skip: ["x".repeat(201)] }]) {
        assert.equal((await call("/api/desktop/prefs", { base: 2, prefs: bad })).status, 400, JSON.stringify(bad));
      }
      // Вернули в счёт на другой вкладке (base 2), а старая вкладка с base 1 шлёт прежний список — остаётся новое (kept).
      assert.deepEqual((await call("/api/desktop/prefs", { base: 2, prefs: { skip: [] } })).json.prefs.skip, []);
      const stale = (await call("/api/desktop/prefs", { base: 1, prefs: { skip: ["Telegram", "Steam"] } })).json;
      assert.deepEqual(stale.kept, ["skip"]);
      assert.deepEqual(stale.prefs.skip, []);
    } finally {
      server.close();
      await store.close();
    }
  });
}
