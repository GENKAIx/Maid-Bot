import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import * as webpush from "web-push";
import { recordActivity } from "../src/activity.ts";
import { createApi } from "../src/api.ts";
import { createBot } from "../src/bot.ts";
import { config } from "../src/config.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { lessChoices, letterAllowed, letterOf, letterPatch, lettersOf, parseLetters, runLess } from "../src/letters.ts";
import { Pipeline } from "../src/pipeline.ts";
import { Push } from "../src/push.ts";
import { QUIET_REF, Scheduler, type Button } from "../src/scheduler.ts";
import { makeSend } from "../src/send.ts";
import { syncOf } from "../src/sync.ts";

// Что Рина присылает (ревью И-01, решение 64): у каждого вида письма — «присылать / раз в неделю / не присылать» (letters.ts),
// проверка в момент отправки, кнопка «Реже такое» в Telegram, push и облачке виджета; старая «Отменить» не перезаписывает
// выбор, сделанный в другом месте. Письма о плохой погоде используют настройку учётной записи weather_morning.

const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};
const keys = { ...webpush.generateVAPIDKeys(), subject: "mailto:test@example.com" };
const at = (iso: string) => new Date(iso);

test("виды писем: по умолчанию всё как раньше, режимы пишутся и читаются", () => {
  const fresh = { letters: "", game_alerts: 1, weather_morning: 1 };
  assert.deepEqual(lettersOf(fresh), { morning: "on", tomorrow: "on", evening: "on", habit: "on", date: "on", game: "on", note: "on", rain: "on" });
  assert.equal(lettersOf({ ...fresh, weather_morning: 0 }).rain, "off");
  // «Раз в неделю» есть только у дат, игр и наблюдений; незнакомое в строке молча пропускается.
  assert.deepEqual(parseLetters("morning:off,date:week,evening:week,zzz:off,note:week"), { morning: "off", date: "week", note: "week" });
  assert.deepEqual(letterPatch(fresh, "morning", "off"), { letters: "morning:off" });
  assert.deepEqual(letterPatch({ ...fresh, letters: "morning:off" }, "morning", "on"), { letters: "" });
  assert.deepEqual(letterPatch(fresh, "game", "off"), { game_alerts: 0, letters: "" });
  assert.deepEqual(letterPatch(fresh, "game", "week"), { game_alerts: 1, letters: "game:week" });
  assert.deepEqual(letterPatch(fresh, "rain", "off"), { weather_morning: 0 });
  assert.deepEqual(letterPatch(fresh, "evening", "week"), { letters: "" }, "у итога дня раз в неделю нет — как обычно");
  // Вид письма по ленте: погода — weather, старый дождь — «other» с ☂.
  assert.equal(letterOf("weather", "С пяти вечера дождь."), "rain");
  assert.equal(letterOf("other", "☂ Через час дождь"), "rain");
  assert.equal(letterOf("other", "Пароль изменён"), null);
  assert.equal(letterOf("plan", "⏰ Пора: Врач"), null);
  assert.equal(letterOf("date", "🎂 …"), "date");
  assert.deepEqual(lessChoices("morning").map((b) => b.data), ["less:morning:off"]);
  assert.deepEqual(lessChoices("note").map((b) => b.data), ["less:note:off", "less:note:week"]);
});

for (const [name, open] of Object.entries(BACKENDS)) {
  test(`${name}: шаг 56 и lastNoticeAt — «раз в неделю» считает от последнего письма этого вида`, async () => {
    const store = await open();
    const u = await store.ensureUser("100", "Тест", "UTC");
    assert.equal(u.letters, "");
    assert.equal(u.weather_morning, 1);
    assert.equal(await store.lastNoticeAt(u.id, "date"), undefined);
    await store.addNotice(u.id, "🎂 a", "neutral", "", "date");
    await store.addNotice(u.id, "☀️ b", "neutral", "", "morning");
    const last = await store.lastNoticeAt(u.id, "date");
    assert.ok(last && Math.abs(Date.parse(last) - Date.now()) < 60_000);
    await store.updateUser(u.id, { letters: "date:week,morning:off", weather_morning: 0 });
    const me = (await store.user(u.id))!;
    assert.deepEqual([me.letters, me.weather_morning], ["date:week,morning:off", 0]);
    assert.equal(await letterAllowed(store, me, "date"), false, "дата была только что");
    assert.equal(await letterAllowed(store, me, "date", new Date(Date.now() + 8 * 86_400_000)), true, "через 8 дней — можно");
    assert.equal(await letterAllowed(store, me, "morning"), false);
    assert.equal(await letterAllowed(store, me, "tomorrow"), true);
    assert.equal(await letterAllowed(store, me, null), true, "план и прочее не выключаются");
    await store.close();
  });
}

async function setup(patch: Record<string, unknown> = {}) {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "UTC" });
  await store.updateUser(u.id, { quiet_hours: 0, ...patch });
  const sent: { text: string; kind?: string }[] = [];
  // Как боевой Send: письмо ложится в ленту (по ней считается «раз в неделю»).
  const sch = new Scheduler(store, null, async (uu, text, e, b, kind) => {
    await store.addNotice(uu.id, text, e, b?.length ? JSON.stringify(b) : "", kind ?? "");
    sent.push({ text, kind });
  });
  return { store, u, sent, sch };
}

test("планировщик: выключенное утро не приходит, остальное — как раньше", async () => {
  const { store, sent, sch } = await setup({ letters: "morning:off" });
  await sch.tick(at("2030-05-10T09:01:00Z"));
  assert.equal(sent.filter((s) => s.kind === "morning").length, 0);
  await sch.tick(at("2030-05-10T20:01:00Z"));
  await sch.tick(at("2030-05-10T22:01:00Z"));
  assert.equal(sent.filter((s) => s.kind === "evening").length, 1, "итог дня не выключали — пришёл");
  await store.close();
});

test("планировщик: придержанное тихими часами сверяется при отправке — выключили ночью, утром не приходит", async () => {
  const { store, u, sent, sch } = await setup({ quiet_hours: 1, bed: "23:00", wake: 7 * 60, evening_time: "23:30" });
  await sch.tick(at("2030-05-10T23:31:00Z"));
  assert.equal((await store.dueReminders(at("2030-05-11T07:00:00Z")))[0]?.ref_kind, `${QUIET_REF}evening`);
  await store.updateUser(u.id, letterPatch(u, "evening", "off")); // ночью на сайте выключили итог дня
  await sch.tick(at("2030-05-11T07:00:30Z"));
  assert.equal(sent.filter((s) => s.kind === "evening").length, 0);
  await store.close();
});

test("планировщик: даты раз в неделю — второе письмо о дате за 7 дней не приходит", async () => {
  const { store, u, sent, sch } = await setup({ letters: "date:week" });
  await store.addDate({ user_id: u.id, title: "ДР Васи", date_iso: "1990-05-17", type: "birthday", person: "Вася", notes: "", yearly: 1, message_id: null });
  await store.addDate({ user_id: u.id, title: "ДР Пети", date_iso: "1991-05-11", type: "birthday", person: "Петя", notes: "", yearly: 1, message_id: null });
  await sch.tick(at("2030-05-10T09:01:00Z"));
  assert.equal(sent.filter((s) => s.kind === "date").length, 1, "за 7 дней и за день — одно письмо");
  // Без «раз в неделю» на другой день приходит и следующее.
  await store.updateUser(u.id, { letters: "" });
  await sch.tick(at("2030-05-11T09:01:00Z"));
  assert.equal(sent.filter((s) => s.kind === "date").length, 2);
  await store.close();
});

test("даты раз в неделю: письмо в сам день через ровно 7 суток приходит, даже если такт на минуту раньше", async () => {
  const { store, u, sent, sch } = await setup({ letters: "date:week" });
  await store.addDate({ user_id: u.id, title: "ДР Васи", date_iso: "1990-05-17", type: "birthday", person: "Вася", notes: "", yearly: 1, message_id: null });
  await sch.tick(at("2030-05-10T09:01:30Z"));
  assert.equal(sent.filter((s) => s.kind === "date").length, 1, "за 7 дней");
  await sch.tick(at("2030-05-16T09:01:00Z"));
  assert.equal(sent.filter((s) => s.kind === "date").length, 1, "за день — шести дней не прошло");
  // Письмо «за 7 дней» легло в ленту в момент реальных часов: от него — такт в сам день на минуту раньше и на секунду позже
  // «ровно недели» (такт и задержка модели плавают), и через 6 дней.
  const me = (await store.user(u.id))!;
  const at0 = Date.parse((await store.lastNoticeAt(u.id, "date"))!);
  assert.equal(await letterAllowed(store, me, "date", new Date(at0 + 7 * 86_400_000 - 60_000)), true, "на минуту раньше недели — можно");
  assert.equal(await letterAllowed(store, me, "date", new Date(at0 + 7 * 86_400_000 + 1000)), true, "на секунду позже — можно");
  assert.equal(await letterAllowed(store, me, "date", new Date(at0 + 6 * 86_400_000 + 60_000)), false, "через 6 дней — нет");
  await store.close();
});

test("игры раз в неделю: предупреждение не чаще раза в 7 дней; выключены — не приходят", async () => {
  const store = await Store.open(":memory:");
  const u0 = await store.createUser({ login: "g", passwordHash: "x", tz: "UTC" });
  await store.updateUser(u0.id, letterPatch(u0, "game", "week"));
  const u = (await store.user(u0.id))!;
  const sent: string[] = [];
  const send = async (uu: typeof u, text: string, e: string, _b?: Button[], kind?: string) => {
    await store.addNotice(uu.id, text, e, "", kind ?? "");
    sent.push(text);
  };
  const play = (day: string, sec: number) => recordActivity(store, u, { day, source: "pc", active_sec: sec, afk_sec: 0, apps: [], games: [{ name: "Dota", sec }] }, send as never);
  await play("2030-05-10", 3 * 3600);
  assert.equal(sent.length, 1);
  assert.equal((await store.noticesAfter(u.id, 0))[0]?.kind, "game", "виджет распознаёт предупреждение об игре по виду письма");
  await play("2030-05-11", 3 * 3600);
  assert.equal(sent.length, 1, "на другой день той же недели — нет");
  await store.close();
});

test("«Реже такое»: выбор ставит именно его, «Отменить» возвращает; старая «Отменить» после правки на сайте ничего не меняет", async () => {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "l", passwordHash: "x", tz: "UTC" });
  const step = await runLess(store, u, "less:note");
  assert.deepEqual(step.buttons?.map((b) => b.data), ["less:note:off", "less:note:week"]);
  assert.equal((await store.user(u.id))!.letters, "", "первый шаг ничего не меняет");
  const v0 = syncOf(u.id);
  const r = await runLess(store, u, "less:note:week");
  assert.equal(lettersOf((await store.user(u.id))!).note, "week");
  assert.ok(syncOf(u.id) > v0, "сайт и виджет перечитают");
  assert.deepEqual(r.buttons?.map((b) => b.data), ["less:note:u:on:week"]);
  assert.match((await runLess(store, u, "less:note:week")).text, /^Так и есть/);
  // «Отменить» сразу — вернула как было.
  assert.match((await runLess(store, u, "less:note:u:on:week")).text, /Вернула/);
  assert.equal(lettersOf((await store.user(u.id))!).note, "on");
  // Снова «Не присылать», потом на сайте включили «раз в неделю», потом нажали старую «Отменить» — выбор сайта остаётся.
  const off = await runLess(store, u, "less:note:off");
  await store.updateUser(u.id, letterPatch((await store.user(u.id))!, "note", "week"));
  const stale = await runLess(store, u, off.buttons![0].data);
  assert.match(stale.text, /Уже поменяли в другом месте/);
  assert.equal(lettersOf((await store.user(u.id))!).note, "week");
  // Старая «Не присылать» — явный выбор: ставит его.
  await runLess(store, u, "less:note:off");
  assert.equal(lettersOf((await store.user(u.id))!).note, "off");
  // Раз в неделю там, где его нет, и чужое — отказ.
  await assert.rejects(runLess(store, u, "less:morning:week"));
  await assert.rejects(runLess(store, u, "less:plan:off"));
  // Погода — то же поле, что на сайте.
  await runLess(store, u, "less:rain:off");
  assert.equal((await store.user(u.id))!.weather_morning, 0);
  assert.equal(await store.kvGet(`wxmorning:${u.id}`), "1", "перенос старой настройки больше не перезапишет выбор");
  await store.close();
});

test("Send: «Реже такое» — в Telegram своим рядом, в push — выбор без «Через 30 мин», в ленте — нет; у плана и привычки — нет", async () => {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "s", passwordHash: "x", tz: "UTC" });
  const tg: Button[][] = [], pushed: (string | null | undefined)[] = [];
  const { send } = makeSend({
    store,
    push: { send: async (_u, _t, _e, _b, less) => (pushed.push(less), 1) },
    telegram: async (_u, _t, _e, b) => void tg.push(b ?? []),
  });
  const me = { ...u, chat_id: "55" };
  await send(me, "☀️ Доброе утро", "happy", undefined, "morning");
  await send(me, "☂ Через час дождь", "neutral", undefined, "other");
  await send(me, "⏰ Пора: Врач", "neutral", undefined, "plan");
  await send(me, "🔁 Зарядка — сегодня сделали?", "neutral", [{ text: "✅ Да", data: "habit:1:2030-05-10:done" }], "habit");
  assert.deepEqual(tg.map((b) => b.map((x) => x.data)), [["less:morning"], ["less:rain"], [], ["habit:1:2030-05-10:done"]]);
  assert.deepEqual(pushed, ["morning", "rain", null, null]);
  // Вопрос «Записать в профиль?» (pipeline.onAbout, вид note, кнопки you:) — без «Реже такое»: списком он не выключается.
  await send(me, "Записать в профиль: город Пермь?", "neutral", [{ text: "✅ Да", data: "you:offer:y1" }, { text: "✖ Нет", data: "you:offer:n1" }], "note");
  assert.deepEqual(tg.at(-1)!.map((x) => x.data), ["you:offer:y1", "you:offer:n1"]);
  assert.equal(pushed.at(-1), null);
  assert.ok((await store.noticesAll(u.id, 10)).every((n) => !n.buttons.includes("less:")), "в ленту кнопка не пишется");
  // Push: у письма без кнопок — сразу выбор; у итога с оценкой — тоже; у закономерности — свои кнопки, без выбора.
  const push = new Push(store, keys);
  assert.deepEqual(push.buttons(u, [], new Date(), "morning").map((b) => b.data), ["less:morning:off"]);
  assert.deepEqual(push.buttons(u, [{ text: "1", data: "rate:2030-05-10:1" }], new Date(), "evening").map((b) => b.data), ["less:evening:off"]);
  assert.deepEqual(push.buttons(u, [{ text: "✅", data: "trait:3:yes" }], new Date(), "note").map((b) => b.data), ["trait:3:yes", "snooze"]);
  assert.deepEqual(push.buttons(u, []), [], "письмо без вида — без кнопок, как раньше");
  await store.close();
});

test("API: /api/me и /api/settings — виды писем и погода утром; push/act и /api/letters/less — те же less:…", async () => {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "UTC" });
  const push = new Push(store, keys);
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}"), push }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, body?: unknown, token?: string) => {
    const r = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
  };
  try {
    const { json: { token } } = await call("/api/login", { login: "owner", password: "secret-pass-1" });
    const me = (await call("/api/me", undefined, token)).json;
    assert.equal(me.letters.morning, "on");
    assert.equal(me.letters.rain, "on");
    assert.equal(me.weather_morning, 1);
    const set = await call("/api/settings", { letters: { morning: "off", game: "week", rain: "off" } }, token);
    assert.equal(set.status, 200);
    assert.deepEqual([set.json.letters.morning, set.json.letters.game, set.json.letters.rain, set.json.weather_morning], ["off", "week", "off", 0]);
    const row = (await store.user(u.id))!;
    assert.deepEqual([row.letters, row.game_alerts, row.weather_morning, row.weather_rain], ["morning:off,game:week", 1, 0, 0]);
    assert.equal((await call("/api/settings", { letters: { plan: "off" } }, token)).status, 400, "напоминания о планах — не здесь");
    // Облачко виджета.
    const step = await call("/api/letters/less", { data: "less:tomorrow" }, token);
    assert.deepEqual(step.json.buttons.map((b: Button) => b.data), ["less:tomorrow:off"]);
    const off = await call("/api/letters/less", { data: "less:tomorrow:off" }, token);
    assert.equal(off.status, 200);
    assert.equal((await call("/api/me", undefined, token)).json.letters.tomorrow, "off");
    assert.equal((await call("/api/letters/less", { data: "habit:1:2030-01-01:done" }, token)).status, 400);
    // Push: «Не присылать» без входа, в ответе — подписанная «↩ Отменить».
    const act = push.sign(u.id, push.buttons(u, [], new Date(), "date"));
    const r = await call("/api/push/act", { act, action: 1 });
    assert.equal(r.status, 200);
    assert.equal(lettersOf((await store.user(u.id))!).date, "week");
    assert.deepEqual(r.json.actions.map((a: any) => a.title), ["↩ Отменить"]);
    const undo = await call("/api/push/act", { act: r.json.act, action: 0 });
    assert.match(undo.json.text, /Вернула/);
    assert.equal(lettersOf((await store.user(u.id))!).date, "on");
    // Устаревший флаг реплики выключен, новый отражает общее состояние писем.
    const getToday = () => call("/api/today", undefined, token);
    const today = (await getToday()).json;
    assert.deepEqual([today.weather_morning, today.weather_letters], [false, false]);
    const legacy = await call("/api/settings", { weather_rain: 1 }, token);
    assert.deepEqual([legacy.json.weather_rain, legacy.json.weather_morning, legacy.json.letters.rain], [1, 1, "on"]);
    const after = (await getToday()).json;
    assert.deepEqual([after.weather_morning, after.weather_letters], [false, true]);
  } finally {
    server.close();
    await store.close();
  }
});

test("API: перенос «погоды утром» с ПК — только пока в учётной записи её никто не трогал; выбор на сайте не перезаписывается", async () => {
  const store = await Store.open(":memory:");
  await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "UTC" });
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}"), push: new Push(store, keys) }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, body?: unknown, token?: string) => {
    const r = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
  };
  try {
    const { json: { token } } = await call("/api/login", { login: "owner", password: "secret-pass-1" });
    // ПК-1 обновился первым: перенёс «выкл.».
    assert.equal((await call("/api/settings", { weather_morning_move: 0 }, token)).json.weather_morning, 0);
    // На сайте включили.
    assert.equal((await call("/api/settings", { weather_morning: 1 }, token)).json.weather_morning, 1);
    // ПК-2 (где тоже когда-то выключали) обновился позже — выбор сайта остаётся.
    const late = await call("/api/settings", { weather_morning_move: 0 }, token);
    assert.equal(late.status, 200);
    assert.equal(late.json.weather_morning, 1);
    assert.equal((await call("/api/settings", { weather_morning_move: 1 }, token)).status, 400, "перенос — только «выкл.»");
  } finally {
    server.close();
    await store.close();
  }
  // Сначала выбор на сайте, потом первый перенос с ПК — тоже не перезаписывается.
  const s2 = await Store.open(":memory:");
  const u2 = await s2.createUser({ login: "o2", passwordHash: await hashPassword("secret-pass-1"), tz: "UTC" });
  const srv2 = createApi({ store: s2, pipeline: new Pipeline(s2, async () => "{}"), push: new Push(s2, keys) }).listen(0);
  const base2 = `http://127.0.0.1:${(srv2.address() as AddressInfo).port}`;
  try {
    const post = async (body: unknown, token?: string) => (await fetch(base2 + "/api/settings", {
      method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
    })).json() as Promise<any>;
    const { token } = await (await fetch(base2 + "/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login: "o2", password: "secret-pass-1" }) })).json() as any;
    await post({ weather_morning: 1 }, token);
    assert.equal((await post({ weather_morning_move: 0 }, token)).weather_morning, 1);
    assert.equal((await s2.user(u2.id))!.weather_morning, 1);
  } finally {
    srv2.close();
    await s2.close();
  }
});

test("бот: «🔕 Реже такое» — своим рядом; выбор вместо ряда, «Не надо» возвращает; выбор ставит его и даёт «↩ Отменить»", async () => {
  config.telegramToken = "123456:test-token";
  config.allowedChatIds.splice(0, Infinity, "9001");
  config.adminChatIds.splice(0, Infinity);
  const store = await Store.open(":memory:");
  const tg = createBot(store, new Pipeline(store, async () => "{}"), () => null);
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
  const from = { id: 9001, is_bot: false, first_name: "Аня", username: "anya" };
  const chat = { id: 9001, type: "private", first_name: "Аня" };
  await tg.bot.handleUpdate({ update_id: ++n, message: { message_id: n, date: 0, chat, from, text: "/start", entities: [{ type: "bot_command", offset: 0, length: 6 }] } } as never);
  const u = (await store.userByChat("9001"))!;
  const kbOf = (m?: { payload: Record<string, any> }) => (m?.payload.reply_markup?.inline_keyboard ?? []).map((r: any[]) => r.map((b) => b.callback_data));
  let keyboard: any[][] = [];
  const press = async (data: string) => {
    await tg.bot.handleUpdate({ update_id: ++n, callback_query: { id: `cq${n}`, from, chat_instance: "ci", data,
      message: { message_id: 77, date: 0, chat, text: "?", reply_markup: { inline_keyboard: keyboard } } } } as never);
    const e = calls.filter((c) => c.method === "editMessageReplyMarkup").at(-1);
    keyboard = e?.payload.reply_markup?.inline_keyboard ?? keyboard;
    return calls.filter((c) => c.method === "answerCallbackQuery").at(-1)?.payload ?? {};
  };
  try {
    await tg.send(u, "Итог дня", "proud", [{ text: "1", data: "rate:2030-05-10:1" }, { text: "🔕 Реже такое", data: "less:evening" }]);
    const sentMsg = calls.filter((c) => c.method === "sendMessage" || c.method === "sendPhoto").at(-1);
    assert.deepEqual(kbOf(sentMsg), [["rate:2030-05-10:1"], ["less:evening"]]);
    keyboard = sentMsg!.payload.reply_markup.inline_keyboard;
    await press("less:evening");
    assert.deepEqual(keyboard.map((r) => r.map((b: any) => b.callback_data)), [["rate:2030-05-10:1"], ["less:evening:off", "less:evening:back"]]);
    await press("less:evening:back");
    assert.deepEqual(keyboard.map((r) => r.map((b: any) => b.callback_data)), [["rate:2030-05-10:1"], ["less:evening"]]);
    await press("less:evening");
    const a = await press("less:evening:off");
    assert.match(String(a.text), /Итог дня больше не присылаю/);
    assert.equal(lettersOf((await store.user(u.id))!).evening, "off");
    assert.deepEqual(keyboard.map((r) => r.map((b: any) => b.callback_data)), [["rate:2030-05-10:1"], ["less:evening:u:on:off"]]);
    // Отметили на сайте «присылать» — старая «Отменить» не трогает.
    await store.updateUser(u.id, letterPatch((await store.user(u.id))!, "evening", "on"));
    await store.updateUser(u.id, letterPatch((await store.user(u.id))!, "evening", "off"));
    await store.updateUser(u.id, letterPatch((await store.user(u.id))!, "evening", "on"));
    const stale = await press("less:evening:u:on:off");
    assert.match(String(stale.text), /Уже поменяли в другом месте/);
    assert.equal(lettersOf((await store.user(u.id))!).evening, "on");
  } finally {
    await store.close();
  }
});
