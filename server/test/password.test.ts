import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import {
  ADMIN_CODE_TRIES, ADMIN_CODES_DAY, adminLimitText, ADMIN_CODES_HOUR, ADMIN_WRONG_HOUR, confirmAdminCode, issueAdminCode,
} from "../src/admin.ts";
import { clientIp, createApi } from "../src/api.ts";
import { hashPassword, issueToken, LOGIN_MAX_FAILS, LOGIN_SLOW_MAX_MS, LoginGate, setPassword, TOKEN_LABEL, tokenHash } from "../src/auth.ts";
import { createBot } from "../src/bot.ts";
import { config } from "../src/config.ts";
import { Store, type User } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { Pipeline } from "../src/pipeline.ts";
import { Push } from "../src/push.ts";
import { TERMS_TEXT } from "../src/billing.ts";
import * as webpush from "web-push";
import {
  DB_COPY_MSG_KEEP_MS, PASSWORD_ASK, passwordChangedText, passwordKeptText, passwordMark, SECRET_MSG_KEEP_MS, SECRET_MSGS_KEY, SecretMessages, tokenText,
} from "../src/password.ts";

// Вход и пароли (ревью 03.12.2026, пачка 5, решение 62 в docs/ДИЗАЙН.md): смена пароля самому (Б-09), «Забыл пароль» через бота
// /password (Б-09), бот убирает свои сообщения с паролем и ключом (Б-08), логин не запирается целиком (Б-10), адрес клиента за
// своим прокси (Б-10), предел на коды входа в админку (Б-36). Без сети: Telegram перехвачен, письма — в массив.

const TZ = "Europe/Moscow";
const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};
/** Дождаться того, что делается без ожидания ответа (письмо, уборка сообщения): до ~2 с. */
async function until(ok: () => boolean, what: string) {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(ok(), what);
}

test("адрес клиента (Б-10): с открытого адреса — сокет; со своего прокси — правый край X-Forwarded-For, свои прокси пропускаются", () => {
  const req = (sock: string, xff?: string) => ({ socket: { remoteAddress: sock }, headers: xff === undefined ? {} : { "x-forwarded-for": xff } }) as unknown as http.IncomingMessage;
  assert.equal(clientIp(req("203.0.113.5", "1.2.3.4")), "203.0.113.5", "с открытого адреса заголовку не верим");
  assert.equal(clientIp(req("172.18.0.2", "203.0.113.7")), "203.0.113.7", "Caddy в Docker: один адрес клиента");
  assert.equal(clientIp(req("10.0.0.3", "6.6.6.6, 203.0.113.7")), "203.0.113.7", "левое значение пишет сам клиент — берём правое");
  assert.equal(clientIp(req("10.0.0.3", "6.6.6.6, 203.0.113.7, 10.1.2.3")), "203.0.113.7", "свои прокси справа пропускаются");
  assert.equal(clientIp(req("::ffff:127.0.0.1", "203.0.113.9")), "203.0.113.9");
  assert.equal(clientIp(req("10.0.0.3", "2001:db8::1")), "2001:db8::1");
  assert.equal(clientIp(req("10.0.0.3", "203.0.113.7, not-an-ip")), "10.0.0.3", "мусор вместо адреса — сокет");
  assert.equal(clientIp(req("10.0.0.3")), "10.0.0.3");
  assert.equal(clientIp(req("10.0.0.3", "192.168.1.5")), "192.168.1.5", "клиент в той же сети, что прокси");
});

async function apiStand(store: Store, extra: { secrets?: SecretMessages; push?: Push } = {}) {
  const slept: number[] = [];
  const gate = new LoginGate(() => Date.now(), async (ms) => void slept.push(ms));
  const letters: { to: number; text: string; emotion: string; kind?: string }[] = [];
  const server = createApi({
    store, pipeline: new Pipeline(store, async () => "{}"), loginGate: gate, ...extra,
    send: async (u, text, emotion, _buttons, kind) => void letters.push({ to: u.id, text, emotion, kind }),
  }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (p: string, body: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, any> };
  };
  const login = (l: string, password: string, ip?: string, label?: string) => post("/api/login", { login: l, password, label }, ip ? { "x-forwarded-for": ip } : {});
  const as = (token: string) => ({
    get: async (p: string) => (await fetch(base + p, { headers: { authorization: `Bearer ${token}` } })).status,
    post: (p: string, body: unknown) => post(p, body, { authorization: `Bearer ${token}` }),
  });
  return { slept, letters, login, as, base, close: () => server.close() };
}

test("вход (Б-10): подбор с разных адресов замедляет, но не запирает логин; хозяину — одно письмо; пара «логин + адрес» запирается", async () => {
  const store = await Store.open(":memory:");
  const owner = await store.createUser({ login: "owner", passwordHash: await hashPassword("owner-pass-1"), tz: TZ, chatId: "1001" });
  const s = await apiStand(store);
  try {
    for (let i = 1; i <= 12; i++) assert.equal((await s.login("owner", "wrong", `203.0.113.${i}`)).status, 401, `попытка ${i}`);
    await until(() => s.letters.length > 0, "письмо о подборе");
    assert.equal(s.letters.length, 1, "одно письмо, не на каждую неудачу");
    assert.deepEqual([s.letters[0].to, s.letters[0].emotion, s.letters[0].kind], [owner.id, "worried", "other"]);
    assert.match(s.letters[0].text, /подбирает пароль к вашему аккаунту/);
    assert.match(s.letters[0].text, /Вход не заперт/);
    assert.ok(s.slept.length > 0 && Math.max(...s.slept) <= LOGIN_SLOW_MAX_MS, `паузы: ${s.slept}`);
    // Верный пароль с нового адреса проходит (после паузы).
    const ok = await s.login("owner", "owner-pass-1", "203.0.113.200");
    assert.equal(ok.status, 200);
    assert.ok(ok.body.token);
    // С одного адреса на этот логин — после LOGIN_MAX_FAILS неудач вход закрыт и верным паролем.
    for (let i = 0; i < LOGIN_MAX_FAILS; i++) assert.equal((await s.login("owner", "wrong", "198.51.100.1")).status, 401);
    assert.equal((await s.login("owner", "owner-pass-1", "198.51.100.1")).status, 429);
    assert.equal((await s.login("owner", "owner-pass-1", "198.51.100.2")).status, 200, "соседний адрес — пускает");
    // Подделанный левый X-Forwarded-For не помогает обойти запертую пару: правый край — тот же адрес.
    assert.equal((await s.login("owner", "owner-pass-1", "1.2.3.4, 198.51.100.1")).status, 429);
  } finally {
    s.close();
    await store.close();
  }
});

test("смена пароля на сайте (Б-09): старый неверный — 403 без выхода; удачно — закрыты остальные входы, письмо, сообщение бота с паролем убрано", async () => {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "anya", passwordHash: await hashPassword("old-pass-123"), tz: TZ, chatId: "55" });
  const removed: [string, number][] = [];
  const secrets = new SecretMessages(store, async (chat, msg) => void removed.push([chat, msg]));
  const mark = async () => passwordMark((await store.user(u.id))!.password_hash);
  await secrets.add({ user: u.id, chat: "55", msg: 7, at: Date.now(), kind: "password", ph: await mark() });
  const s = await apiStand(store, { secrets });
  try {
    const site = String((await s.login("anya", "old-pass-123")).body.token);
    // Первый вход паролем — сообщение бота с паролем убрано.
    await until(() => removed.length === 1, "сообщение с паролем убрано после входа");
    assert.deepEqual(removed, [["55", 7]]);
    const pc = String((await s.login("anya", "old-pass-123", undefined, "Программа на ПК")).body.token);
    const phone = await issueToken(store, u.id, TOKEN_LABEL);
    await secrets.add({ user: u.id, chat: "55", msg: 8, at: Date.now(), kind: "password", ph: await mark() });

    const me = s.as(site);
    const bad = await me.post("/api/password", { old: "wrong-pass-1", password: "new-pass-456" });
    assert.equal(bad.status, 403, "не 401: сайт на 401 выходит из аккаунта");
    assert.match(String(bad.body.error), /старый пароль не подходит/);
    assert.equal(await me.get("/api/me"), 200, "вход на сайте цел");
    assert.equal((await me.post("/api/password", { old: "old-pass-123", password: "short" })).status, 400);
    assert.equal((await me.post("/api/password", { old: "old-pass-123", password: "old-pass-123" })).status, 400);

    const ok = await me.post("/api/password", { old: "old-pass-123", password: "new-pass-456" });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.closed, 2, "программа на ПК и ключ /token");
    assert.equal(ok.body.sessions.length, 1);
    assert.equal(await me.get("/api/me"), 200, "этот вход остался");
    assert.equal(await s.as(pc).get("/api/me"), 401);
    assert.equal(await s.as(phone).get("/api/me"), 401);
    assert.equal((await s.login("anya", "old-pass-123")).status, 401, "старый пароль больше не пускает");
    assert.equal((await s.login("anya", "new-pass-456")).status, 200);
    await until(() => s.letters.length === 1, "письмо «пароль изменён»");
    assert.deepEqual([s.letters[0].to, s.letters[0].kind, s.letters[0].text], [u.id, "other", passwordChangedText(u)]);
    await until(() => removed.length === 2, "сообщение с прежним паролем убрано");
    assert.deepEqual(removed[1], ["55", 8]);

    // Подбор старого пароля ограничен так же, как вход: с одного адреса после LOGIN_MAX_FAILS — 429 и с верным.
    for (let i = 0; i < LOGIN_MAX_FAILS; i++) assert.equal((await me.post("/api/password", { old: `guess-${i}-xx`, password: "other-pass-789" })).status, 403);
    assert.equal((await me.post("/api/password", { old: "new-pass-456", password: "other-pass-789" })).status, 429);
    assert.equal(await me.get("/api/me"), 200, "и после запрета вход на сайте цел");
  } finally {
    s.close();
    await store.close();
  }
});

for (const [name, open] of Object.entries(BACKENDS)) {
  test(`сообщения с паролем и ключом (Б-08, ${name}): сутки, «отметили в другом месте», сбои, удалённый человек`, async () => {
    const store = await open();
    const logs: string[] = [];
    const error = console.error;
    console.error = (...a: unknown[]) => void logs.push(a.map(String).join(" "));
    try {
      const u = await store.createUser({ login: "anya", passwordHash: await hashPassword("pass-1234"), tz: TZ, chatId: "55" });
      const v = await store.createUser({ login: "bob", passwordHash: await hashPassword("pass-5678"), tz: TZ, chatId: "66" });
      const removed: number[] = [];
      let fail: unknown = null;
      const secrets = new SecretMessages(store, async (_chat, msg) => {
        if (fail) throw fail;
        removed.push(msg);
      });
      const T0 = Date.parse("2026-12-04T10:00:00Z");
      const mark = async (id: number) => passwordMark((await store.user(id))!.password_hash);
      const tok = await issueToken(store, u.id, TOKEN_LABEL);
      // Запись и уборка одновременно — ни одна запись не теряется (правки списка — по одной).
      await Promise.all([
        secrets.add({ user: u.id, chat: "55", msg: 1, at: T0, kind: "password", ph: await mark(u.id) }),
        secrets.add({ user: u.id, chat: "55", msg: 2, at: T0, kind: "token", sid: tokenHash(tok).slice(0, 16) }),
        secrets.sweep(T0),
        secrets.add({ user: v.id, chat: "66", msg: 3, at: T0, kind: "password", ph: await mark(v.id) }),
      ]);
      assert.deepEqual((await secrets.list()).map((m) => m.msg).sort(), [1, 2, 3]);
      assert.equal(await secrets.sweep(T0 + 3600_000), 0, "сутки не прошли, ничего не менялось");
      // Ключ закрыли в «Настройках → Вход и устройства» — сообщение с ним убирается сразу.
      await store.dropSessionOf(u.id, tokenHash(tok).slice(0, 16));
      assert.equal(await secrets.sweep(T0 + 3600_000), 1);
      assert.deepEqual(removed, [2]);
      // Пароль сменили (сайт, user.ts) — сообщение с прежним паролем убирается сразу; все входы человека закрыты.
      await issueToken(store, u.id, "web");
      assert.equal(await setPassword(store, u.id, "new-pass-5678"), 1);
      assert.deepEqual(await store.sessionsOf(u.id), []);
      assert.equal(await secrets.sweep(T0 + 7200_000), 1);
      assert.deepEqual(removed, [2, 1]);
      // У Боба пароль прежний — по сроку. Временный сбой — запись остаётся, следующий такт удаляет.
      assert.equal(await secrets.sweep(T0 + SECRET_MSG_KEEP_MS - 1), 0);
      fail = new Error("ETIMEDOUT");
      assert.equal(await secrets.sweep(T0 + SECRET_MSG_KEEP_MS), 0);
      assert.deepEqual((await secrets.list()).map((m) => m.msg), [3], "временный сбой — попробую позже");
      fail = null;
      assert.equal(await secrets.sweep(T0 + SECRET_MSG_KEEP_MS + 60_000), 1);
      assert.deepEqual(removed, [2, 1, 3]);
      assert.deepEqual(await secrets.list(), []);
      // Удалить уже нельзя (400: удалено самим человеком, старше 48 ч) — запись забывается.
      await secrets.add({ user: v.id, chat: "66", msg: 4, at: T0, kind: "password", ph: await mark(v.id) });
      fail = Object.assign(new Error("Bad Request: message to delete not found"), { error_code: 400 });
      assert.equal(await secrets.sweep(T0 + SECRET_MSG_KEEP_MS), 0);
      assert.deepEqual(await secrets.list(), []);
      fail = null;
      // Человека нет (аккаунт удалён) — запись забывается, Telegram не трогаем.
      await secrets.add({ user: 999_999, chat: "77", msg: 5, at: T0, kind: "password", ph: "" });
      assert.equal(await secrets.sweep(T0 + SECRET_MSG_KEEP_MS), 0);
      assert.ok(!removed.includes(5));
      assert.deepEqual(await secrets.list(), []);
      // drop — только этого человека и этого вида.
      await secrets.add({ user: u.id, chat: "55", msg: 6, at: T0, kind: "token", sid: "0".repeat(16) });
      await secrets.add({ user: u.id, chat: "55", msg: 7, at: T0, kind: "password", ph: await mark(u.id) });
      await secrets.add({ user: v.id, chat: "66", msg: 8, at: T0, kind: "password", ph: await mark(v.id) });
      assert.equal(await secrets.drop(u.id, "password", T0), 1);
      assert.deepEqual(removed.slice(-1), [7]);
      assert.deepEqual((await secrets.list()).map((m) => m.msg), [6, 8]);
      // Журнал — без текста сообщений: только вид, номер человека и ошибка.
      assert.ok(logs.some((l) => /сообщение с паролем у #\d+ не удалено, попробую позже/.test(l)), logs.join("\n"));
      assert.ok(logs.every((l) => !/pass-|<code>/.test(l)), logs.join("\n"));
      assert.ok(await store.kvGet(SECRET_MSGS_KEY));
    } finally {
      console.error = error;
      await store.close();
    }
  });
}

const OWNER_CHAT = "9001";
async function botStand() {
  config.telegramToken = "123456:test-token";
  config.allowedChatIds.splice(0, Infinity, OWNER_CHAT);
  config.adminChatIds.splice(0, Infinity);
  const store = await Store.open(":memory:");
  const pipe = new Pipeline(store, async () => "{}");
  const tg = createBot(store, pipe, () => null);
  const calls: { method: string; payload: Record<string, any> }[] = [];
  tg.bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, any> });
    const chat = { id: Number((payload as { chat_id?: number }).chat_id ?? 0), type: "private" };
    const result: unknown = method === "getMe" ? { id: 1, is_bot: true, first_name: "Maid", username: "maid_test_bot", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false }
      : method.startsWith("send") ? { message_id: calls.length, date: 0, chat, text: "" }
      : true;
    return { ok: true, result } as never;
  });
  await tg.bot.init();
  let n = 0;
  const from = (id: number) => ({ id, is_bot: false, first_name: "Аня", username: "anya" });
  const text = (id: number, t: string) => tg.bot.handleUpdate({
    update_id: ++n,
    message: {
      message_id: n, date: Math.floor(Date.now() / 1000), chat: { id, type: "private", first_name: "Аня" }, from: from(id), text: t,
      ...(t.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: t.split(" ")[0].length }] } : {}),
    },
  } as never);
  const press = (id: number, data: string) => tg.bot.handleUpdate({
    update_id: ++n,
    callback_query: {
      id: `cq${n}`, from: from(id), chat_instance: "ci", data,
      message: { message_id: 500 + n, date: Math.floor(Date.now() / 1000), chat: { id, type: "private", first_name: "Аня" }, text: "?" },
    },
  } as never);
  const sent = () => calls.filter((c) => c.method === "sendMessage");
  /** Ответ на последнее нажатие кнопки. */
  const answered = () => calls.filter((c) => c.method === "answerCallbackQuery").at(-1)?.payload ?? {};
  const deleted = () => calls.filter((c) => c.method === "deleteMessage").map((c) => Number(c.payload.message_id));
  return { store, tg, calls, text, press, sent, answered, deleted };
}

// Проверка пачки 5: push-подписка — на человека, не на вход. Смена пароля закрывала входы, а браузер постороннего получал
// уведомления дальше и нажимал их кнопки без входа. Теперь подписки убираются (кроме браузера, где меняли), кнопки старых push — 403.
for (const [name, open] of Object.entries(BACKENDS)) {
  test(`смена пароля (${name}): push-подписки других браузеров убраны, кнопки прежних push не действуют; /password — убраны все`, async () => {
    const store = await open();
    const u = await store.createUser({ login: "anya", passwordHash: await hashPassword("old-pass-123"), tz: TZ, chatId: "55" });
    const other = await store.createUser({ login: "boris", passwordHash: await hashPassword("boris-pass-1"), tz: TZ, chatId: "56" });
    const push = new Push(store, { ...webpush.generateVAPIDKeys(), subject: "mailto:test@example.com" });
    const sub = (endpoint: string, userId: number) => store.addPushSub({ endpoint, userId, keys: { p256dh: "x", auth: "y" }, label: "web" });
    await sub("https://push.example/mine", u.id);
    await sub("https://push.example/stranger", u.id);
    await sub("https://push.example/boris", other.id);
    const s = await apiStand(store, { push });
    try {
      const site = String((await s.login("anya", "old-pass-123")).body.token);
      const oldButton = push.sign(u.id, [{ text: "x", data: "nothing:1" }], Date.now() - 1000);
      const act = (token: string) => fetch(s.base + "/api/push/act", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ act: token, action: 0 }) }).then((r) => r.status);
      assert.notEqual(await act(oldButton), 403, "до смены кнопка принимается");
      const ok = await s.as(site).post("/api/password", { old: "old-pass-123", password: "new-pass-456", endpoint: "https://push.example/mine" });
      assert.equal(ok.status, 200);
      assert.deepEqual((await store.pushSubsOf(u.id)).map((x) => x.endpoint), ["https://push.example/mine"]);
      assert.equal((await store.pushSubsOf(other.id)).length, 1, "чужие подписки не тронуты");
      assert.equal(await act(oldButton), 403, "кнопка push, пришедшего до смены, устарела");
      assert.notEqual(await act(push.sign(u.id, [{ text: "x", data: "nothing:1" }], Date.now() + 5)), 403, "новые push — работают");
      // Чужой endpoint в запросе не спасает чужую подписку: оставляется только своя.
      await sub("https://push.example/again", u.id);
      const site2 = String((await s.login("anya", "new-pass-456")).body.token);
      await s.as(site2).post("/api/password", { old: "new-pass-456", password: "new-pass-789", endpoint: "https://push.example/boris" });
      assert.deepEqual((await store.pushSubsOf(u.id)).length, 0);
      assert.equal((await store.pushSubsOf(other.id)).length, 1);
      // «Забыл пароль» (/password в боте, user.ts) — setPassword без keep: убраны все.
      await sub("https://push.example/new", u.id);
      await setPassword(store, u.id, "reset-pass-000");
      assert.equal((await store.pushSubsOf(u.id)).length, 0);
      assert.equal(await store.dropPushSubsOf(other.id, "https://push.example/boris"), 0, "keep не убирается");
      assert.equal(await store.dropPushSubsOf(other.id), 1);
    } finally {
      s.close();
      await store.close();
    }
  });
}

// Проверка пачки 5: ночная копия всей базы у админа в Telegram лежала бессрочно, а правила обещают «из копий — не позже 30 дней».
for (const [name, open] of Object.entries(BACKENDS)) {
  test(`ночная копия базы в чате админа (${name}): бот убирает её через DB_COPY_MSG_KEEP_MS, «пароль» её не трогает`, async () => {
    const store = await open();
    const admin = await store.createUser({ login: "boss", passwordHash: await hashPassword("boss-pass-1"), tz: TZ, chatId: "77" });
    const removed: [string, number][] = [];
    const secrets = new SecretMessages(store, async (chat, msg) => void removed.push([chat, msg]));
    const t0 = Date.now();
    try {
      await secrets.add({ user: admin.id, chat: "77", msg: 501, at: t0, kind: "dbcopy" });
      await secrets.add({ user: admin.id, chat: "77", msg: 502, at: t0 + 24 * 3600_000, kind: "dbcopy" });
      assert.equal(await secrets.drop(admin.id, "password", t0), 0, "вход паролем копию не убирает");
      assert.equal(await secrets.sweep(t0 + SECRET_MSG_KEEP_MS), 0, "сутки — копия ещё в чате (следующая только пришла)");
      assert.equal(await secrets.sweep(t0 + DB_COPY_MSG_KEEP_MS), 1);
      assert.deepEqual(removed, [["77", 501]]);
      assert.equal(await secrets.sweep(t0 + 24 * 3600_000 + DB_COPY_MSG_KEEP_MS), 1);
      assert.deepEqual(removed.map((x) => x[1]), [501, 502]);
      assert.equal((await secrets.list()).length, 0);
      assert.match(TERMS_TEXT(150, 7), /копию базы в Telegram бот убирает из чата владельца сервиса на следующие сутки/);
      assert.doesNotMatch(TERMS_TEXT(150, 7), /ночные копии базы у владельца сервиса\), он удалить не может/);
    } finally {
      await store.close();
    }
  });
}

test("бот (Б-08, Б-09): пароль при регистрации — отдельным сообщением, оно уходит после входа; /password с одноразовой кнопкой", async () => {
  const s = await botStand();
  const api = await apiStand(s.store, { secrets: s.tg.secrets });
  try {
    await s.text(55, "/start");
    const u = (await s.store.userByChat("55"))!;
    const welcome = s.sent().find((c) => /Логин: <code>anya<\/code>/.test(c.payload.text))!;
    assert.ok(welcome, "приветствие с логином");
    assert.doesNotMatch(welcome.payload.text, /Пароль: <code>/, "пароля в приветствии нет");
    assert.match(welcome.payload.text, /Пароль пришлю следующим сообщением/);
    const pwMsg = s.sent().find((c) => /🔑 Пароль: <code>/.test(c.payload.text))!;
    assert.match(pwMsg.payload.text, /удалю через сутки или сразу после первого входа, поэтому сохраните пароль/);
    assert.match(pwMsg.payload.text, /\/password/);
    const password = /<code>([^<]+)<\/code>/.exec(pwMsg.payload.text)![1];
    const pwId = s.calls.indexOf(pwMsg) + 1; // message_id в перехватчике — номер вызова
    assert.deepEqual((await s.tg.secrets.list()).map((m) => [m.user, m.chat, m.msg, m.kind]), [[u.id, "55", pwId, "password"]]);
    // Первый вход паролем — бот убирает сообщение.
    const site = String((await api.login("anya", password)).body.token);
    await until(() => s.deleted().includes(pwId), "сообщение с паролем удалено после входа");
    assert.deepEqual(await s.tg.secrets.list(), []);

    // /password: вопрос с кнопками; «✖ Не надо» ничего не меняет.
    const hash0 = (await s.store.user(u.id))!.password_hash;
    await s.text(55, "/password");
    const ask1 = s.sent().at(-1)!;
    assert.equal(ask1.payload.text, PASSWORD_ASK);
    const [yes1, no1] = ask1.payload.reply_markup.inline_keyboard[0].map((b: { text: string; callback_data: string }) => [b.text, b.callback_data]);
    assert.deepEqual([yes1[0], no1[0]], ["✅ Новый пароль", "✖ Не надо"]);
    await s.press(55, no1[1]);
    assert.equal(s.answered().text, passwordKeptText);
    assert.equal((await s.store.user(u.id))!.password_hash, hash0);
    // Старая кнопка «✅» после ответа — устарела, пароль прежний, входы целы.
    await s.press(55, yes1[1]);
    assert.match(String(s.answered().text), /устарел/);
    assert.equal((await s.store.user(u.id))!.password_hash, hash0);
    assert.equal(await api.as(site).get("/api/me"), 200);

    // Новый вопрос: кнопка прежнего не срабатывает, кнопка нового — выдаёт пароль.
    await s.text(55, "/password");
    const yes2 = s.sent().at(-1)!.payload.reply_markup.inline_keyboard[0][0].callback_data as string;
    await s.text(55, "/password");
    const yes3 = s.sent().at(-1)!.payload.reply_markup.inline_keyboard[0][0].callback_data as string;
    await s.press(55, yes2);
    assert.match(String(s.answered().text), /устарел/);
    assert.equal((await s.store.user(u.id))!.password_hash, hash0, "кнопка старого вопроса пароль не меняет");
    await s.press(55, yes3);
    const fresh = s.sent().at(-1)!;
    assert.match(fresh.payload.text, /🔑 Новый пароль: <code>[^<]+<\/code>\nЛогин: <code>anya<\/code>/);
    assert.match(fresh.payload.text, /Все прежние входы закрыты/);
    const password2 = /Новый пароль: <code>([^<]+)<\/code>/.exec(fresh.payload.text)![1];
    assert.equal(await api.as(site).get("/api/me"), 401, "входы закрыты");
    assert.equal((await api.login("anya", password)).status, 401);
    // Запомнено для уборки — с хвостом хеша нового пароля; ещё раз та же кнопка — устарела.
    const kept = await s.tg.secrets.list();
    assert.deepEqual(kept.map((m) => [m.kind, m.ph]), [["password", passwordMark((await s.store.user(u.id))!.password_hash)]]);
    await s.press(55, yes3);
    assert.match(String(s.answered().text), /устарел/);
    assert.equal((await api.login("anya", password2)).status, 200);
    await until(() => s.deleted().includes(kept[0].msg), "после входа новым паролем сообщение удалено");
  } finally {
    api.close();
    await s.store.close();
  }
});

test("бот: /password у владельца без логина — выдаёт логин; /token — один ключ, прежний закрыт, его сообщение убрано", async () => {
  const s = await botStand();
  try {
    await s.text(Number(OWNER_CHAT), "/password");
    const yes = s.sent().at(-1)!.payload.reply_markup.inline_keyboard[0][0].callback_data as string;
    await s.press(Number(OWNER_CHAT), yes);
    const owner = (await s.store.userByChat(OWNER_CHAT))!;
    assert.equal(owner.login, "anya", "логин — из @username");
    assert.match(s.sent().at(-1)!.payload.text, /Логин: <code>anya<\/code>/);

    await s.text(Number(OWNER_CHAT), "/token");
    const first = s.sent().at(-1)!;
    const key1 = /<code>([^<]+)<\/code>/.exec(first.payload.text)![1];
    assert.equal(first.payload.text, tokenText(owner, key1, 0));
    assert.match(first.payload.text, /удалю через сутки/);
    assert.deepEqual((await s.store.sessionsOf(owner.id)).map((x) => x.label), [TOKEN_LABEL]);
    await s.text(Number(OWNER_CHAT), "/token");
    const second = s.sent().at(-1)!;
    const key2 = /<code>([^<]+)<\/code>/.exec(second.payload.text)![1];
    assert.notEqual(key1, key2);
    assert.match(second.payload.text, /Прежний ключ \/token закрыт/);
    const sessions = await s.store.sessionsOf(owner.id);
    assert.deepEqual(sessions.map((x) => x.id), [tokenHash(key2).slice(0, 16)], "ключ один — новый");
    assert.ok(s.deleted().includes(s.calls.indexOf(first) + 1), "сообщение с прежним ключом убрано");
    assert.deepEqual((await s.tg.secrets.list()).filter((m) => m.kind === "token").map((m) => m.sid), [tokenHash(key2).slice(0, 16)]);
  } finally {
    await s.store.close();
  }
});

for (const [name, open] of Object.entries(BACKENDS)) {
  test(`коды входа в админку (Б-36, ${name}): общий предел кодов и неверных попыток, пауза и одно сообщение владельцу`, async () => {
    const store = await open();
    try {
      const u = await store.createUser({ login: "owner", passwordHash: "x", tz: TZ, chatId: "1" }) as User;
      const codes: Record<string, string> = {};
      const warns: string[] = [];
      let sid = "";
      const send = async (_u: User, text: string) => {
        if (/Код входа в админку: (\d{6})/.test(text)) codes[sid] = /(\d{6})/.exec(text)![1];
        else warns.push(text);
      };
      let t = Date.parse("2026-12-04T10:00:00Z");
      const issue = (s: string) => ((sid = s), issueAdminCode(store, u, s, send, new Date(t)));
      const confirm = (s: string, code: string) => confirmAdminCode(store, u, s, code, new Date(t), send);
      const wrongFor = (code: string) => (code === "000000" ? "000001" : "000000");
      assert.deepEqual(await issue("b"), { wait: 0 });
      assert.match(codes.b, /^\d{6}$/);
      // Неверные попытки — общие на все входы: 5 в сессии «a» (код сгорел), ещё 5 — предел ADMIN_WRONG_HOUR.
      t += 31_000;
      await issue("a");
      for (let i = 1; i < ADMIN_CODE_TRIES; i++) assert.equal((await confirm("a", wrongFor(codes.a))).ok, false);
      assert.deepEqual(await confirm("a", wrongFor(codes.a)), { ok: false, why: "locked" });
      t += 31_000;
      await issue("a");
      for (let i = 1; i < ADMIN_WRONG_HOUR - ADMIN_CODE_TRIES; i++) assert.equal((await confirm("a", wrongFor(codes.a))).ok, false);
      const lim = await confirm("a", wrongFor(codes.a));
      assert.equal(lim.ok, false);
      assert.equal(!lim.ok && lim.why, "limit");
      assert.equal(warns.length, 1, "владельцу — сообщение");
      assert.match(warns[0], /Слишком много неверных кодов входа в админку/);
      // Даже верный код, выданный раньше на другом устройстве, теперь не пускает и сгорает.
      const late = await confirm("b", codes.b);
      assert.equal(!late.ok && late.why, "limit");
      assert.equal(await store.kvGet("admin:code:b"), undefined);
      // Новый код — тоже нет, до конца часа; второго сообщения нет.
      t += 31_000;
      const r = await issue("c");
      assert.equal(r.limit, "wrong");
      assert.ok(r.wait > 0 && r.wait <= 3600);
      assert.equal(warns.length, 1, "не чаще раза в час");
      // Через час — можно.
      t += 3600_000;
      assert.deepEqual(await issue("c"), { wait: 0 });
      assert.deepEqual(await confirm("c", codes.c), { ok: true, until: new Date(t + 3600_000).toISOString() });
      // Коды: ADMIN_CODES_HOUR за час — дальше пауза (за этот час уже был один — «c»).
      for (let i = 1; i <= ADMIN_CODES_HOUR; i++) {
        t += 31_000;
        const x = await issue(`d${i}`);
        if (i < ADMIN_CODES_HOUR) assert.equal(x.wait, 0, `код ${i + 1} за час`);
        else assert.equal(x.limit, "codes");
      }
      assert.equal(warns.length, 2, "прошёл час с прошлого сообщения — новое");
      assert.match(warns[1], /Слишком много кодов входа в админку/);
      // Сутки: ADMIN_CODES_DAY кодов за 23 часа — пауза до суток от первого из них.
      const day0 = t - 23 * 3600_000;
      await store.kvSet(`admincodes:${u.id}`, JSON.stringify({ codes: Array.from({ length: ADMIN_CODES_DAY }, (_, i) => day0 + i * 60_000), wrong: [], warned: t }));
      t += 31_000;
      const d = await issue("e");
      assert.equal(d.limit, "codes");
      assert.ok(d.wait > 3500 && d.wait <= 3600 + 31, `ждать до суток от первого кода: ${d.wait} с`);
      // Проверка пачки 5: смена пароля снимает предел (чужие входы закрыты) — хозяину не ждать сутки.
      await store.kvSet(`admincodes:${u.id}`, JSON.stringify({ codes: [], wrong: Array.from({ length: 30 }, (_, i) => t - 2 * 3600_000 + i * 60_000), warned: t }));
      t += 31_000;
      assert.equal((await issue("f")).limit, "wrong");
      await setPassword(store, u.id, "brand-new-pass-1");
      t += 31_000;
      assert.deepEqual(await issue("g"), { wait: 0 });
      // «Ты/вы» по характеру — в коде и в сообщении о пределе.
      assert.match(adminLimitText("wrong", 3600_000, { persona: "strict" }), /Если это не вы, смените пароль/);
      assert.match(adminLimitText("wrong", 3600_000, { persona: "kind" }), /Если это не ты, смени пароль/);
      await store.updateUser(u.id, { persona: "kind" });
      t += 31_000;
      await issueAdminCode(store, (await store.user(u.id))!, "h", async (_u, text) => void warns.push(text), new Date(t));
      assert.match(warns.at(-1)!, /Если код просил не ты, смени пароль/);
    } finally {
      await store.close();
    }
  });
}

test("коды входа в админку через API: предел — 429 с понятным текстом, владельцу — сообщение в Telegram", async () => {
  config.allowedChatIds.splice(0, Infinity, "1001");
  config.adminChatIds.splice(0, Infinity);
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("owner-pass-1"), tz: TZ, chatId: "1001" });
  const tg: string[] = [];
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}"), adminCode: async (_u, text) => void tg.push(text) }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const token = String(((await (await fetch(base + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ login: "owner", password: "owner-pass-1" }) })).json()) as { token: string }).token);
    const now = Date.now();
    await store.kvSet(`admincodes:${u.id}`, JSON.stringify({ codes: Array.from({ length: ADMIN_CODES_HOUR }, (_, i) => now - 50 * 60_000 + i * 60_000), wrong: [] }));
    const r = await fetch(base + "/api/admin/code", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: "{}" });
    assert.equal(r.status, 429);
    assert.match(String(((await r.json()) as { error: string }).error), /^Слишком много кодов за последнее время\. Новый код можно получить через \d+ мин\.$/);
    assert.equal(tg.length, 1);
    assert.match(tg[0], /^🔐 Слишком много кодов входа в админку/);
    assert.doesNotMatch(tg[0], /\d{6}/, "кода в сообщении нет");
  } finally {
    server.close();
    await store.close();
  }
});
