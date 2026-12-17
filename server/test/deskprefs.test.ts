import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import * as webpush from "web-push";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { DESK_GAMES_MAX } from "../src/deskprefs.ts";
import { PgDriver } from "../src/driver.ts";
import { Pipeline } from "../src/pipeline.ts";
import { Push } from "../src/push.ts";

// Настройки виджета в учётной записи (пачка 9 ревью, И-02, решение 64; server/src/deskprefs.ts): GET/POST /api/desktop/prefs,
// номер правки в GET /api/sync (wp). Только известные ключи и типы; правка с устаревшим base не затирает более новую с другого ПК.
// SQLite и Postgres (PGlite).

const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

for (const [name, open] of Object.entries(BACKENDS)) {
  test(`настройки виджета в учётной записи: пусто, первая отправка, правка с другого ПК, проверка формата (${name})`, async () => {
    const store = await open();
    for (const login of ["owner", "other"]) await store.createUser({ login, passwordHash: await hashPassword("secret-pass-1"), tz: "UTC" });
    const keys = { ...webpush.generateVAPIDKeys(), subject: "mailto:test@example.com" };
    const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}"), push: new Push(store, keys) }).listen(0);
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const tokenOf = async (login: string) => ((await (await fetch(`${url}/api/login`, { method: "POST", body: JSON.stringify({ login, password: "secret-pass-1" }) })).json()) as { token: string }).token;
      const token = await tokenOf("owner");
      const call = async (path: string, body?: unknown, t = token) => {
        const r = await fetch(`${url}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${t}` }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
        return { status: r.status, json: (await r.json()) as Record<string, any> };
      };

      // Пусто: номер 0, настроек нет.
      const empty = (await call("/api/desktop/prefs")).json;
      assert.equal(empty.rev, 0);
      assert.deepEqual(empty.prefs, {});
      assert.equal((await call("/api/sync")).json.wp, 0);
      const v0 = (await call("/api/sync")).json.v;

      // Первая отправка с ПК (миграция нынешних настроек): принято, номер 1, версия данных сменилась (другие ПК подхватят).
      const first = (await call("/api/desktop/prefs", { base: 0, prefs: { accent: "green", opacity: 0.8, keys: { quick: "Control+Alt+Q" }, games: ["dota2.exe", "my.exe"], sections: { tasks: false } } })).json;
      assert.equal(first.rev, 1);
      assert.deepEqual(first.kept, []);
      assert.equal(first.prefs.accent, "green");
      assert.deepEqual(first.prefs.games, ["dota2.exe", "my.exe"]);
      assert.equal((await call("/api/sync")).json.wp, 1);
      assert.notEqual((await call("/api/sync")).json.v, v0);

      // Второй ПК видел rev 1 и поменял цвет — rev 2. Первый ПК без связи правил цвет и звук, видя rev 1: цвет на сервере новее —
      // остаётся серверный (kept), звук — принят.
      assert.equal((await call("/api/desktop/prefs", { base: 1, prefs: { accent: "pink" } })).json.rev, 2);
      const late = (await call("/api/desktop/prefs", { base: 1, prefs: { accent: "blue", mute: true } })).json;
      assert.deepEqual(late.kept, ["accent"]);
      assert.equal(late.prefs.accent, "pink");
      assert.equal(late.prefs.mute, true);
      assert.equal(late.rev, 3);
      // С новым base правка цвета проходит (последняя по времени сервера).
      assert.equal((await call("/api/desktop/prefs", { base: 3, prefs: { accent: "blue" } })).json.prefs.accent, "blue");
      // Прежний клиент прислал настройку захвата. Быстрая запись остаётся на месте.
      const k = (await call("/api/desktop/prefs", { base: 4, prefs: { keys: { grab: "Alt+Shift+G" } } })).json;
      assert.deepEqual(k.prefs.keys, { quick: "Control+Alt+Q", grab: "Alt+Shift+G" });
      // То же значение — не правка: номер не растёт.
      assert.equal((await call("/api/desktop/prefs", { base: 5, prefs: { mute: true } })).json.rev, 5);
      // Своя base у ключа (bases): цвет поменяли без связи, зная rev 3, а потом ПК взял rev 5 — цвет (правлен на rev 4) не затирается.
      const per = (await call("/api/desktop/prefs", { base: 5, bases: { accent: 3 }, prefs: { accent: "amber", fx: "quiet" } })).json;
      assert.deepEqual(per.kept, ["accent"]);
      assert.equal(per.prefs.accent, "blue");
      assert.equal(per.rev, 6);
      // «Тихо» убирает наклон при переносе. Выключатель звука независим от эффектов.
      assert.equal(late.prefs.fx, undefined);
      assert.equal(per.prefs.fx, "quiet");
      assert.equal(per.prefs.mute, true);

      // Только известные ключи и типы; место окна, адрес сервера, согласие на учёт — не принимаются.
      for (const bad of [
        { base: 5, prefs: { x: 10 } }, { base: 5, bases: { accent: -1 }, prefs: {} }, { base: 5, prefs: { server: "https://evil.example" } }, { base: 5, prefs: { consent: "yes" } },
        { base: 5, prefs: { accent: "red" } }, { base: 5, prefs: { opacity: 2 } }, { base: 5, prefs: { taskCount: 1.5 } },
        { base: 6, prefs: { napDay: 0 } }, { base: 6, prefs: { taskReminder: "false" } },
        { base: 5, prefs: { keys: { quick: "абв" } } }, { base: 5, prefs: { keys: { other: "F2" } } }, { base: 5, prefs: { sections: { evil: true } } },
        { base: 5, prefs: { games: [1] } }, { base: 5, prefs: { games: Array.from({ length: DESK_GAMES_MAX + 1 }, (_, i) => `g${i}.exe`) } },
        { base: -1, prefs: {} }, { prefs: {} }, { base: 5, prefs: {}, extra: 1 },
      ]) assert.equal((await call("/api/desktop/prefs", bad)).status, 400, JSON.stringify(bad).slice(0, 80));
      assert.equal((await call("/api/desktop/prefs")).json.rev, 6, "отказы ничего не поменяли");
      // Правка со старого ПК не включает обратно дневной сон или облачко о задаче.
      const day = (await call("/api/desktop/prefs", { base: 6, prefs: { napDay: false, taskReminder: false } })).json;
      assert.equal(day.prefs.napDay, false);
      assert.equal(day.prefs.taskReminder, false);
      const legacy = { napAfter: 15, napNight: true, napFold: false, napRecap: true };
      assert.equal((await call("/api/desktop/prefs", { base: day.rev, prefs: legacy })).status, 200);
      assert.deepEqual((await call("/api/desktop/prefs")).json.prefs, { ...per.prefs, napDay: false, taskReminder: false, ...legacy });
      // Новый ПК синхронизирует только быструю запись, не меняя назначения у старой версии.
      const current = (await call("/api/desktop/prefs")).json;
      const quick = await call("/api/desktop/prefs", { base: current.rev, prefs: { keys: { quick: "Control+Alt+J" } } });
      assert.equal(quick.status, 200);
      assert.deepEqual(quick.json.prefs.keys, { quick: "Control+Alt+J", grab: "Alt+Shift+G" });
      // У другого человека — свои.
      const other = await tokenOf("other");
      assert.deepEqual((await call("/api/desktop/prefs", undefined, other)).json.prefs, {});
      assert.equal((await call("/api/sync", undefined, other)).json.wp, 0);
      // Слишком большое тело — 413 (последним: недочитанное тело оставляет соединение занятым).
      assert.equal((await call("/api/desktop/prefs", "x".repeat(200_000))).status, 413);

    } finally {
      server.close();
      await store.close();
    }
  });
}
