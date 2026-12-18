import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { REQUEST_KEY_KEEP_H, Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { Pipeline } from "../src/pipeline.ts";

// Защита от дублей при повторе (ревью Н-08, api/once.ts once, таблица request_keys — шаг 52). Программа на ПК повторяет запрос, если
// ответ не дошёл (обрыв связи, перезапуск сервера при выкладке), с тем же номером в заголовке Idempotency-Key: сервер второй раз
// ничего не делает и отдаёт прежний ответ. SQLite и Postgres (PGlite).

const TZ = "Europe/Moscow";
const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

async function stand(open: () => Promise<Store>) {
  const store = await open();
  const u = await store.ensureUser("100", "Тест", TZ);
  await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  const v = await store.ensureUser("200", "Другой", TZ);
  await store.updateUser(v.id, { login: "other", password_hash: await hashPassword("secret-pass-2") });
  const servers: ReturnType<ReturnType<typeof createApi>["listen"]>[] = [];
  /** Поднять сервер над той же базой (второй вызов — «сервер перезапустился»: память о идущих запросах пустая). */
  const boot = () => {
    const s = createApi({ store, pipeline: new Pipeline(store, async () => "{}") }).listen(0);
    servers.push(s);
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  };
  let base = boot();
  const call = async (p: string, body: unknown, o: { token?: string; key?: string; method?: string } = {}) => {
    const r = await fetch(base + p, {
      method: o.method ?? "POST",
      headers: { "Content-Type": "application/json", ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}), ...(o.key ? { "Idempotency-Key": o.key } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, replay: r.headers.get("x-maid-replay"), json: (await r.json()) as Record<string, unknown> };
  };
  const login = async (l: string, pw: string) => (await call("/api/login", { login: l, password: pw, label: "test" })).json.token as string;
  const tasks = async (userId: number, title: string) =>
    Number((await store.driver.all<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE user_id = ? AND title = ?", [userId, title]))[0].n);
  return {
    store, u, v, call, login, tasks,
    restart: () => { base = boot(); },
    close: async () => { for (const s of servers) s.close(); await store.close(); },
  };
}

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: повтор вопроса о дне рождения после смены профиля и перезапуска, один ключ у двух людей`, async () => {
    const s = await stand(open);
    try {
      const owner = await s.login("owner", "secret-pass-1");
      const other = await s.login("other", "secret-pass-2");
      const ask = (token: string, key: string, text: string) => s.call("/api/input", { text, id: key }, { token, key });
      await s.call("/api/you", { birthday: "1998-09-17" }, { token: owner });
      await s.call("/api/you", { birthday: "2000-02-29", address: "mistress" }, { token: other });
      const first = await ask(other, "birthday-1", "когда у тебя др?");
      assert.equal(first.status, 200);
      assert.doesNotMatch(String(first.json.text), /\d/);
      const mine = (token: string) => ask(token, "birthday-2", "когда моё др");
      assert.match(String((await mine(owner)).json.text), /17 сентября/);
      const answer = await mine(other);
      assert.equal(answer.json.text, "У вас день рождения 29 февраля.");
      await s.call("/api/you", { birthday: "" }, { token: other });
      s.restart();
      const replay = await mine(other);
      assert.equal(replay.replay, "1");
      assert.equal(replay.json.messageId, answer.json.messageId);
      assert.match(String(replay.json.text), /О вас/);
      assert.match(String((await mine(owner)).json.text), /17 сентября/);
    } finally { await s.close(); }
  });

  test(`${kind}: ответ потерялся — повтор с тем же номером не создаёт вторую запись и отдаёт прежний ответ`, async () => {
    const s = await stand(open);
    try {
      const token = await s.login("owner", "secret-pass-1");
      const key = "4b1e7c1a-0d2f-4a35-9a51-1a2b3c4d5e6f";
      const first = await s.call("/api/tasks", { title: "Позвонить врачу" }, { token, key });
      assert.equal(first.status, 200);
      assert.equal(first.replay, null);
      const again = await s.call("/api/tasks", { title: "Позвонить врачу" }, { token, key });
      assert.equal(again.status, 200);
      assert.equal(again.replay, "1", "повтор помечен");
      assert.deepEqual(again.json, first.json, "тот же ответ — тот же номер задачи и та же отмена");
      assert.equal(await s.tasks(s.u.id, "Позвонить врачу"), 1);

      // Сервер перезапустился при выкладке между попыткой и повтором: номер — в базе, второй записи нет.
      s.restart();
      const later = await s.call("/api/tasks", { title: "Позвонить врачу" }, { token, key });
      assert.equal(later.replay, "1");
      assert.deepEqual(later.json, first.json);
      assert.equal(await s.tasks(s.u.id, "Позвонить врачу"), 1);

      // Новый номер — новый запрос; без номера — как раньше, каждый раз.
      await s.call("/api/tasks", { title: "Позвонить врачу" }, { token, key: "5c2f8d2b-1e30-4b46-8b62-2b3c4d5e6f70" });
      await s.call("/api/tasks", { title: "Позвонить врачу" }, { token });
      assert.equal(await s.tasks(s.u.id, "Позвонить врачу"), 3);
    } finally {
      await s.close();
    }
  });

  test(`${kind}: одновременный повтор ждёт первый запрос; чужой номер и другой путь — свои запросы`, async () => {
    const s = await stand(open);
    try {
      const mine = await s.login("owner", "secret-pass-1");
      const theirs = await s.login("other", "secret-pass-2");
      const key = "same-key-0001";
      const [a, b] = await Promise.all([
        s.call("/api/tasks", { title: "Купить хлеб" }, { token: mine, key }),
        s.call("/api/tasks", { title: "Купить хлеб" }, { token: mine, key }),
      ]);
      assert.deepEqual(a.json, b.json);
      assert.deepEqual([a.replay, b.replay].sort(), ["1", null]);
      assert.equal(await s.tasks(s.u.id, "Купить хлеб"), 1);
      // Тот же номер у другого человека — его собственный запрос (ключ — человек + номер).
      const c = await s.call("/api/tasks", { title: "Купить хлеб" }, { token: theirs, key });
      assert.equal(c.replay, null);
      assert.notEqual(c.json.id, a.json.id);
      assert.equal(await s.tasks(s.v.id, "Купить хлеб"), 1);
      // Тот же номер на другой ручке — тоже отдельный запрос (ключ — «МЕТОД путь номер»).
      const ev = await s.call("/api/events", { title: "Стоматолог", date: "2026-12-10" }, { token: mine, key });
      assert.equal(ev.status, 200);
      assert.equal(ev.replay, null);
      assert.equal(ev.json.title, "Стоматолог");
    } finally {
      await s.close();
    }
  });

  test(`${kind}: повтор пришёл, пока первый ещё выполняется, — ждёт его итог, а не выполняется второй раз (once, running)`, async () => {
    const s = await stand(open);
    try {
      const token = await s.login("owner", "secret-pass-1");
      const key = "slow-key-0001";
      // Первый запрос застревает в записи задачи, пока его не отпустят; второй приходит в это время.
      const addTask = s.store.addTask.bind(s.store);
      let entered = 0, release!: () => void;
      const gate = new Promise<void>((ok) => { release = ok; });
      s.store.addTask = (async (...a: Parameters<Store["addTask"]>) => { entered++; await gate; return addTask(...a); }) as Store["addTask"];
      const lookups = { n: 0 };
      const requestKey = s.store.requestKey.bind(s.store);
      s.store.requestKey = (async (...a: Parameters<Store["requestKey"]>) => { lookups.n++; return requestKey(...a); }) as Store["requestKey"];
      const first = s.call("/api/tasks", { title: "Медленная задача" }, { token, key });
      for (let i = 0; i < 200 && !entered; i++) await new Promise((ok) => setTimeout(ok, 5));
      assert.equal(entered, 1, "первый дошёл до записи");
      const second = s.call("/api/tasks", { title: "Медленная задача" }, { token, key });
      await new Promise((ok) => setTimeout(ok, 150)); // второй дошёл до сервера и ждёт
      assert.equal(entered, 1, "второй не начал запись, пока первый идёт");
      release();
      const [a, b] = await Promise.all([first, second]);
      assert.equal(a.status, 200);
      assert.equal(b.status, 200);
      assert.deepEqual(b.json, a.json, "тот же ответ");
      assert.equal(a.replay, null);
      assert.equal(b.replay, "1", "второй — повтор");
      assert.equal(lookups.n, 1, "в базу за запомненным ответом ходил только первый: второй ждал его итог");
      assert.equal(await s.tasks(s.u.id, "Медленная задача"), 1);
    } finally {
      await s.close();
    }
  });

  test(`${kind}: GET /api/today — номер аккаунта (очередь виджета ПК не шлёт текст в чужой аккаунт)`, async () => {
    const s = await stand(open);
    try {
      const mine = await s.login("owner", "secret-pass-1");
      const theirs = await s.login("other", "secret-pass-2");
      assert.equal((await s.call("/api/today", undefined, { token: mine, method: "GET" })).json.account, s.u.id);
      assert.equal((await s.call("/api/today", undefined, { token: theirs, method: "GET" })).json.account, s.v.id);
    } finally {
      await s.close();
    }
  });

  test(`${kind}: ошибка не запоминается — повтор с тем же номером выполняется; испорченный номер — 400; GET номер не смотрит`, async () => {
    const s = await stand(open);
    try {
      const token = await s.login("owner", "secret-pass-1");
      const key = "err-then-ok-01";
      assert.equal((await s.call("/api/tasks", { title: "" }, { token, key })).status, 400);
      const ok = await s.call("/api/tasks", { title: "Полить цветы" }, { token, key });
      assert.equal(ok.status, 200);
      assert.equal(ok.replay, null);
      assert.equal(await s.tasks(s.u.id, "Полить цветы"), 1);
      for (const bad of ["short", "abc", "with space here", "x".repeat(101)]) {
        const r = await s.call("/api/tasks", { title: "Плохой номер" }, { token, key: bad });
        assert.equal(r.status, 400, bad);
        assert.match(String(r.json.error), /номер запроса/);
      }
      assert.equal(await s.tasks(s.u.id, "Плохой номер"), 0);
      const g = await s.call("/api/today", undefined, { token, key: "short", method: "GET" });
      assert.equal(g.status, 200, "у GET заголовок не проверяется");
      // Без входа номер не помогает: 401 раньше него.
      assert.equal((await s.call("/api/tasks", { title: "Чужое" }, { key: "no-login-0001" })).status, 401);
    } finally {
      await s.close();
    }
  });

  test(`${kind}: запомненные ответы хранятся REQUEST_KEY_KEEP_H часов (pruneStats), у каждого человека свои`, async () => {
    const store = await open();
    try {
      const at = new Date("2026-12-04T12:00:00Z");
      await store.saveRequestKey(1, "POST /api/tasks k1", '{"id":1}', new Date(at.getTime() - (REQUEST_KEY_KEEP_H + 1) * 3600_000));
      await store.saveRequestKey(1, "POST /api/tasks k2", '{"id":2}', new Date(at.getTime() - 3600_000));
      await store.saveRequestKey(2, "POST /api/tasks k2", '{"id":3}', at);
      await store.saveRequestKey(1, "POST /api/tasks k2", '{"id":99}', at); // уже есть — первый ответ остаётся
      assert.equal((await store.requestKey(1, "POST /api/tasks k2"))?.body, '{"id":2}');
      assert.equal((await store.requestKey(2, "POST /api/tasks k2"))?.body, '{"id":3}');
      await store.pruneStats(at);
      assert.equal(await store.requestKey(1, "POST /api/tasks k1"), undefined);
      assert.ok(await store.requestKey(1, "POST /api/tasks k2"));
    } finally {
      await store.close();
    }
  });
}
