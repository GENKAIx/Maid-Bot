import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import {
  hashPassword, LOGIN_ALERT_FAILS, LOGIN_BUSY_MS, LOGIN_INFLIGHT_MAX, LOGIN_ALERT_GAP_MS, LOGIN_IP_MAX_FAILS, LOGIN_MAX_FAILS, LOGIN_SLOW_FROM, LOGIN_SLOW_MAX_MS, LOGIN_WINDOW_MS,
  type LoginAttempt, LoginGate, loginPause, SESSION_IDLE_DAYS, tokenHash, userByToken,
} from "../src/auth.ts";
import { Store } from "../src/db.ts";
import type { LlmCall } from "../src/llm.ts";
import { Pipeline } from "../src/pipeline.ts";

// Защита входа: подбор пароля, срок неиспользуемых входов, выход на другом устройстве.

test("подбор пароля с одного адреса: после 5 неудач вход с него на этот логин закрыт на 15 минут, верный пароль тоже не пускает; потом снова можно", async () => {
  let t = 1_000_000;
  const gate = new LoginGate(() => t, async () => {}); // паузы перед проверкой — без настоящего ожидания
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("1", "", "Europe/Moscow");
  await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  const llm: LlmCall = async () => "{}";
  const server = createApi({ store, pipeline: new Pipeline(store, llm), loginGate: gate }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = (password: string, name = "owner") =>
    fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login: name, password }) }).then((r) => r.status);
  try {
    for (let i = 0; i < LOGIN_MAX_FAILS; i++) assert.equal(await login("wrong"), 401);
    assert.equal(await login("secret-pass-1"), 429);
    t += LOGIN_WINDOW_MS + 1;
    assert.equal(await login("secret-pass-1"), 200);
    // Удачный вход сбросил счёт: снова 4 ошибки не закрывают.
    for (let i = 0; i < LOGIN_MAX_FAILS - 1; i++) assert.equal(await login("wrong"), 401);
    assert.equal(await login("secret-pass-1"), 200);
  } finally {
    server.close();
    await store.close();
  }
});

test("подбор с разных адресов (ревью Б-10): логин не запирается, а замедляется; письмо хозяину — раз в час; адрес, перебирающий логины, закрыт", async () => {
  let t = 0;
  const slept: number[] = [];
  const gate = new LoginGate(() => t, async (ms) => void slept.push(ms));
  const alerts: number[] = [];
  for (let i = 1; i <= 30; i++) {
    assert.equal(gate.wait(`10.0.${i}.1`, "Owner"), 0, `с нового адреса логин открыт (${i})`);
    await gate.pause("owner");
    if (gate.failed(`10.0.${i}.1`, "Owner")) alerts.push(i);
  }
  // Пауза растёт с LOGIN_SLOW_FROM-й неудачи: 0,5 с, 1 с, 2 с, 4 с, дальше потолок.
  assert.deepEqual(slept.slice(0, 5), [500, 1000, 2000, 4000, LOGIN_SLOW_MAX_MS]);
  assert.equal(slept.length, 30 - LOGIN_SLOW_FROM);
  assert.ok(slept.every((ms) => ms <= LOGIN_SLOW_MAX_MS));
  assert.equal(loginPause(LOGIN_SLOW_FROM - 1), 0);
  assert.deepEqual(alerts, [LOGIN_ALERT_FAILS], "письмо — один раз, на десятой неудаче");
  assert.equal(gate.wait("10.9.9.9", "owner"), 0, "логин целиком не заперт: верный пароль с нового адреса пройдёт");
  assert.equal(gate.wait("10.0.1.1", "owner"), 0, "одна неудача с адреса — пара не заперта");
  // Через час подбор продолжается — снова письмо.
  t += LOGIN_ALERT_GAP_MS;
  for (let i = 1; i <= LOGIN_ALERT_FAILS; i++) if (gate.failed(`10.1.${i}.1`, "owner")) alerts.push(100 + i);
  assert.deepEqual(alerts, [LOGIN_ALERT_FAILS, 100 + LOGIN_ALERT_FAILS]);
  // Один адрес перебирает разные логины: после LOGIN_IP_MAX_FAILS неудач он закрыт на все логины, другие адреса — нет.
  for (let i = 0; i < LOGIN_IP_MAX_FAILS; i++) gate.failed("10.7.7.7", `user${i}`);
  assert.ok(gate.wait("10.7.7.7", "someone") > 0);
  assert.equal(gate.wait("10.7.7.8", "someone"), 0);
  // Окно прошло — пауз больше нет.
  t += LOGIN_WINDOW_MS + 1;
  assert.equal(await gate.pause("owner"), 0);
});

// Пачка 5, проверка: неудача считается до scrypt (begin), иначе залп одновременных запросов проверялся весь.
test("подбор залпом (Б-10): попытка засчитана сразу — одновременные запросы видят друг друга; на логин не больше LOGIN_INFLIGHT_MAX проверок разом", async () => {
  let t = 0;
  const gate = new LoginGate(() => t, async () => {});
  // Один адрес, залп: проверяется LOGIN_INFLIGHT_MAX, остальным — «через несколько секунд».
  const first = Array.from({ length: 60 }, () => gate.begin("10.0.0.1", "owner"));
  const started = first.filter((a): a is LoginAttempt => typeof a !== "number");
  assert.equal(started.length, LOGIN_INFLIGHT_MAX);
  assert.ok(first.slice(LOGIN_INFLIGHT_MAX).every((a) => a === LOGIN_BUSY_MS));
  for (const a of started) a.fail();
  const fifth = gate.begin("10.0.0.1", "owner");
  assert.notEqual(typeof fifth, "number");
  (fifth as LoginAttempt).fail();
  const locked = gate.begin("10.0.0.1", "owner");
  assert.equal(typeof locked, "number");
  assert.ok((locked as number) > LOGIN_BUSY_MS, "пара заперта на окно: всего LOGIN_MAX_FAILS проверок с адреса");
  // Пауза в залпе с разных адресов растёт по засчитанным попыткам, а не одинакова у всех.
  t += LOGIN_WINDOW_MS + 1;
  const burst = Array.from({ length: LOGIN_INFLIGHT_MAX }, (_, i) => gate.begin(`10.1.${i}.1`, "anya") as LoginAttempt);
  const pauses = await Promise.all(burst.map((a) => a.pause()));
  assert.deepEqual(pauses, [0, 0, 0, 500].slice(0, LOGIN_INFLIGHT_MAX));
  // Верный пароль и сбой базы снимают засчитанное; итог засчитывается один раз.
  burst[0].ok();
  burst[0].fail();
  burst[1].cancel();
  assert.equal(gate.failsOf("anya"), LOGIN_INFLIGHT_MAX - 2);
  burst[2].fail();
  burst[3].fail();
  assert.equal(gate.failsOf("anya"), LOGIN_INFLIGHT_MAX - 2);
  assert.notEqual(typeof gate.begin("10.1.9.1", "anya"), "number", "проверки закончились — место свободно");
});

test("подбор залпом через /api/login: 40 одновременных неверных с одного адреса — паролей проверено не больше LOGIN_MAX_FAILS, остальные 429", async () => {
  const gate = new LoginGate(() => Date.now(), async () => {});
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("1", "", "Europe/Moscow");
  await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}"), loginGate: gate }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = (password: string) =>
    fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login: "owner", password }) }).then((r) => r.status);
  try {
    const all = await Promise.all(Array.from({ length: 40 }, () => login("wrong")));
    assert.ok(all.filter((c) => c === 401).length <= LOGIN_MAX_FAILS, all.join(","));
    assert.equal(all.filter((c) => c !== 401 && c !== 429).length, 0, all.join(","));
  } finally {
    server.close();
    await store.close();
  }
});

test("вход, которым не пользовались 90 дней, перестаёт действовать; другое устройство можно выключить", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("1", "", "Europe/Moscow");
  await store.addSession(tokenHash("phone"), u.id, "iPhone");
  await store.addSession(tokenHash("pc"), u.id, "ПК");
  const old = new Date(Date.now() - (SESSION_IDLE_DAYS + 1) * 86_400_000).toISOString();
  await (store as any).run("UPDATE sessions SET last_seen = ? WHERE token_hash = ?", old, tokenHash("phone"));
  assert.equal(await userByToken(store, "phone"), undefined);
  assert.ok(await userByToken(store, "pc"));
  assert.deepEqual((await store.sessionsOf(u.id)).map((s) => s.label), ["ПК"]);

  await store.addSession(tokenHash("laptop"), u.id, "Ноутбук");
  const llm: LlmCall = async () => "{}";
  const server = createApi({ store, pipeline: new Pipeline(store, llm) }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (path: string, token: string, body?: unknown) =>
    fetch(base + path, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined })
      .then(async (r) => ({ status: r.status, json: (await r.json()) as any }));
  try {
    const me = (await call("/api/me", "pc")).json;
    assert.deepEqual(me.sessions.map((s: any) => [s.label, s.current]).sort(), [["Ноутбук", false], ["ПК", true]]);
    const laptop = me.sessions.find((s: any) => s.label === "Ноутбук").id;
    assert.equal((await call("/api/sessions/drop", "pc", { id: laptop })).status, 200);
    assert.equal((await call("/api/me", "laptop")).status, 401);
    assert.equal((await call("/api/me", "pc")).status, 200);
    assert.equal((await call("/api/sessions/drop", "pc", { id: "0".repeat(16) })).status, 404);

    // «Выйти на всех остальных»: закрыты все входы, кроме того, с которым пришли; чужие входы не тронуты.
    await store.addSession(tokenHash("old1"), u.id, "desktop");
    await store.addSession(tokenHash("old2"), u.id, "Программа на ПК: сайт");
    const other = await store.ensureUser("2", "", "Europe/Moscow");
    await store.addSession(tokenHash("stranger"), other.id, "web");
    const r = await call("/api/sessions/drop-others", "pc", {});
    assert.equal(r.status, 200);
    assert.equal(r.json.dropped, 2);
    assert.deepEqual(r.json.sessions.map((s: any) => s.label), ["ПК"]);
    assert.equal((await call("/api/me", "old1")).status, 401);
    assert.equal((await call("/api/me", "pc")).status, 200);
    assert.equal((await call("/api/me", "stranger")).status, 200, "чужой вход не тронут");
    assert.equal((await call("/api/sessions/drop-others", "pc", {})).json.dropped, 0, "второй раз закрывать нечего");
  } finally {
    server.close();
    await store.close();
  }
});

test("вход: по времени ответа не узнать, есть ли логин — для несуществующего scrypt тоже считается", async () => {
  const { login } = await import("../src/auth.ts");
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("1", "", "Europe/Moscow");
  await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  try {
    await login(store, "nobody", "x", "web"); // хеш-пустышка считается один раз
    const time = async (name: string) => {
      const ms: number[] = [];
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        assert.equal(await login(store, name, "wrong-pass", "web"), null);
        ms.push(performance.now() - t0);
      }
      return ms.sort((a, b) => a - b)[2];
    };
    const real = await time("owner"), none = await time("nobody");
    assert.ok(none > real / 3, `нет логина ${none.toFixed(1)} мс против ${real.toFixed(1)} мс`);
  } finally {
    await store.close();
  }
});
