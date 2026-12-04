import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { createBot } from "../src/bot.ts";
import { config } from "../src/config.ts";
import { Store, type User } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { Pipeline } from "../src/pipeline.ts";
import {
  CANCELLED_TEXT, cancelSelfDelete, doneText, NOTHING_TO_CANCEL, requestedText, requestSelfDelete, SELF_DELETE_BUTTON_MS,
  SELF_DELETE_DAYS, SelfDeleteError, SelfDeletes, warnText, type SelfDeleteDeps,
} from "../src/self-delete.ts";

// Удаление аккаунта самим человеком (ревью Б-20, решение 62): просьба с отсрочкой SELF_DELETE_DAYS (users.delete_at, шаг 53),
// отмена до срока на сайте и в боте; в срок — тот же путь, что у админки (сперва продление подписки, потом всё одной
// транзакцией с проверкой, что просьба ещё в силе); письмо накануне; старая кнопка не воскрешает отменённое. Без сети.

const TZ = "Europe/Moscow";
const DAY = 86_400_000;
const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};
const task = (store: Store, userId: number, title: string) =>
  store.addTask({ user_id: userId, title, priority: "normal", category: "", due_date: null, notes: "", message_id: null });

/** Окружение планировщика удалений: письма, Telegram по чату, отмена подписки (sub — удаётся ли), «забыть номер». */
function deps(store: Store, o: { owners?: string[] } = {}) {
  const letters: string[] = [];
  const chats: [string, string][] = [];
  const forgot: number[] = [];
  const subCalls: number[] = [];
  const st = { subOk: true };
  const d: SelfDeleteDeps = {
    store, owners: () => o.owners ?? [],
    cancelSub: async (x) => (subCalls.push(x.id), st.subOk ? { ok: true, text: "" } : { ok: false, text: "Telegram не ответил" }),
    tellChat: async (chat, text) => void chats.push([chat, text]),
    forget: (id) => void forgot.push(id),
    say: async (_x, text) => void letters.push(text),
  };
  return { d, letters, chats, forgot, subCalls, st };
}

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: просьба — повтор срок не сдвигает, отмена, кто к сроку; стирание — только пока просьба в силе, журнал в той же транзакции`, async () => {
    const store = await open();
    try {
      const a = await store.ensureUser("100", "А", TZ);
      const b = await store.ensureUser("200", "Б", TZ);
      const at = "2026-12-11T09:00:00.000Z";
      assert.equal(await store.requestDelete(a.id, at), at);
      assert.equal(await store.requestDelete(a.id, "2026-12-12T09:00:00.000Z"), at, "повтор срок не сдвигает");
      assert.equal(await store.requestDelete(999_999, at), null, "нет аккаунта");
      assert.deepEqual((await store.usersDeletingBy("2026-12-11T08:59:59.000Z")).map((u) => u.id), []);
      assert.deepEqual((await store.usersDeletingBy(at)).map((u) => u.id), [a.id]);
      assert.equal(await store.deleteAccountIfDue(a.id, "2026-12-11T08:00:00.000Z"), null, "срок не пришёл");
      assert.equal(await store.deleteAccountIfDue(b.id, "2026-12-31T00:00:00.000Z"), null, "не просил");
      assert.ok(await store.user(b.id));

      assert.equal(await store.cancelDelete(a.id), true);
      assert.equal(await store.cancelDelete(a.id), false, "второй раз отменять нечего");
      assert.equal(await store.deleteAccountIfDue(a.id, "2026-12-31T00:00:00.000Z"), null, "отменили — не стирается");
      assert.ok(await store.user(a.id));

      await task(store, a.id, "Купить хлеб");
      const again = "2026-12-20T09:00:00.000Z";
      assert.equal(await store.requestDelete(a.id, again), again, "после отмены — новый срок");
      const logged: unknown[] = [];
      const r = await store.deleteAccountIfDue(a.id, again, async (n) => void logged.push(n));
      assert.ok(r && r.deleted >= 2, JSON.stringify(r));
      assert.deepEqual(logged, [r]);
      assert.ok(!(await store.user(a.id)));
      assert.deepEqual(await store.allTasks(a.id), []);

      // Журнал не записался — откат: ничего не стёрто, просьба на месте.
      await store.requestDelete(b.id, again);
      await assert.rejects(store.deleteAccountIfDue(b.id, again, async () => { throw new Error("журнал не записался"); }), /журнал не записался/);
      assert.equal((await store.user(b.id))?.delete_at, again);
    } finally {
      await store.close();
    }
  });

  test(`${kind}: в срок — сперва продление подписки (не вышло — не удаляем, ждём час), потом всё; письмо накануне и после`, async () => {
    const store = await open();
    try {
      const t0 = new Date("2026-12-04T09:00:00Z"); // 12:00 по Москве
      const u0 = await store.ensureUser("100", "Аня", TZ);
      await store.updateUser(u0.id, { plan: "paid", access_until: "2027-01-04T00:00:00.000Z", sub_charge_id: "charge-1", sub_canceled: 0 });
      await task(store, u0.id, "Купить хлеб");
      const u = (await store.user(u0.id))!;
      const s = deps(store);
      const r = await requestSelfDelete(s.d, u, { now: t0, tell: true });
      const due = new Date(t0.getTime() + SELF_DELETE_DAYS * DAY);
      assert.deepEqual([r.delete_at, r.fresh], [due.toISOString(), true]);
      assert.equal(r.text, "Удалю аккаунт 11 декабря в 12:00. Сотрутся все записи, настройки и входы. Если передумаете, отменить можно " +
        "до этого времени: «Настройки → Ваши данные» на сайте или /delete_account в боте.");
      assert.deepEqual(s.letters, [r.text]);
      const again = await requestSelfDelete(s.d, u, { now: new Date(t0.getTime() + 3600_000), tell: true });
      assert.deepEqual([again.delete_at, again.fresh, s.letters.length], [r.delete_at, false, 1], "повтор — тот же срок, без письма");

      const sd = new SelfDeletes(s.d);
      await sd.warn(new Date(due.getTime() - 20 * 3600_000));
      await sd.warn(new Date(due.getTime() - 19 * 3600_000));
      assert.deepEqual(s.letters.slice(1), [warnText(u, r.delete_at)], "накануне — одно письмо");
      assert.deepEqual(await sd.eraseDue(new Date(due.getTime() - 60_000)), [], "до срока — ничего");

      s.st.subOk = false;
      const quiet = console.warn;
      console.warn = () => {};
      try {
        assert.deepEqual(await sd.eraseDue(new Date(due.getTime() + 60_000)), []);
        assert.deepEqual(await sd.eraseDue(new Date(due.getTime() + 30 * 60_000)), [], "повтор — не раньше чем через час");
        assert.deepEqual(await sd.eraseDue(new Date(due.getTime() + 62 * 60_000)), []);
      } finally {
        console.warn = quiet;
      }
      assert.equal(s.subCalls.length, 2);
      assert.ok(await store.user(u.id), "продление не отменилось — аккаунт на месте");
      assert.equal((await store.allTasks(u.id)).length, 1);
      assert.equal((await store.adminLog(50, u.id)).filter((x) => x.action === "delete_self_fail").length, 1, "в журнал — один раз на срок");

      s.st.subOk = true;
      assert.deepEqual(await sd.eraseDue(new Date(due.getTime() + 125 * 60_000)), [u.id]);
      assert.ok(!(await store.user(u.id)));
      assert.deepEqual(await store.allTasks(u.id), []);
      assert.deepEqual(s.chats, [["100", doneText(u)]], "после — письмо в Telegram (ленты уже нет)");
      assert.match(doneText(u), /Из ночных копий базы они уйдут не позже чем через 30 дней\. Чтобы начать заново, напишите \/start\.$/);
      assert.deepEqual(s.forgot, [u.id]);
      const log = await store.adminLog(50, u.id);
      assert.deepEqual(log.map((x) => x.action), ["delete_self", "delete_self_fail", "delete_self_request"]);
      assert.match(log[0].detail, new RegExp(`^#${u.id} удалён по своей просьбе, строк удалено: \\d+, отвязано \\(деньги\\): \\d+, продление отменено$`));
      assert.ok(log.every((x) => x.user_id === 0 && x.reason === "просьба самого человека"));
    } finally {
      await store.close();
    }
  });
}

test("отменили за миг до срока (обход уже взял список): ничего не стёрто; продление уже отменилось — письмо, как вернуть", async () => {
  const store = await Store.open(":memory:");
  try {
    const t0 = new Date("2026-12-04T09:00:00Z");
    const u0 = await store.ensureUser("100", "Аня", TZ);
    await store.updateUser(u0.id, { plan: "paid", access_until: "2027-01-04T00:00:00.000Z", sub_charge_id: "charge-1", sub_canceled: 0 });
    await task(store, u0.id, "Купить хлеб");
    const u = (await store.user(u0.id))!;
    const s = deps(store);
    const { delete_at } = await requestSelfDelete(s.d, u, { now: t0 });
    const due = new Date(Date.parse(delete_at));
    const stale = await store.usersDeletingBy(due.toISOString());
    // Отмена на сайте — между обходом и стиранием.
    assert.equal((await cancelSelfDelete(s.d, u, { tell: true })).text, CANCELLED_TEXT);
    (store as unknown as { usersDeletingBy: () => Promise<User[]> }).usersDeletingBy = async () => stale;
    assert.deepEqual(await new SelfDeletes(s.d).eraseDue(new Date(due.getTime() + 60_000)), []);
    assert.ok(await store.user(u.id));
    assert.equal((await store.allTasks(u.id)).length, 1, "записи целы");
    assert.deepEqual(s.chats, [], "письма «удалён» нет");
    assert.equal(s.letters.at(-1), "Удаление отменено, но продление подписки Telegram я уже успела отменить. Возобновить: /resume_sub в боте.");
  } finally {
    await store.close();
  }
});

test("владельца и админа так не удалить (409); стал админом после просьбы — просьба снимается, ничего не стёрто", async () => {
  const store = await Store.open(":memory:");
  try {
    const u = await store.ensureUser("100", "Аня", TZ);
    await assert.rejects(requestSelfDelete(deps(store, { owners: ["100"] }).d, u),
      (e: Error) => e instanceof SelfDeleteError && e.status === 409 && /владельца и админа/.test(e.message));
    assert.equal((await store.user(u.id))!.delete_at, null);
    const t0 = new Date("2026-12-04T09:00:00Z");
    await requestSelfDelete(deps(store).d, u, { now: t0 });
    const later = deps(store, { owners: ["100"] });
    assert.deepEqual(await new SelfDeletes(later.d).eraseDue(new Date(t0.getTime() + 8 * DAY)), []);
    assert.equal((await store.user(u.id))!.delete_at, null, "просьба снята");
    assert.equal(later.subCalls.length, 0);
    assert.equal((await store.adminLog(10, u.id))[0].action, "delete_self_fail");
  } finally {
    await store.close();
  }
});

test("сайт: просьба с подтверждением, срок в /api/me, повтор — тот же срок, отмена, «не назначено»; владельцу — 409; частота копий", async () => {
  config.allowedChatIds.splice(0, Infinity, "9001");
  config.adminChatIds.splice(0, Infinity);
  const store = await Store.open(":memory:");
  const pass = "secret-pass-1";
  const anya = await store.createUser({ login: "anya", passwordHash: await hashPassword(pass), tz: TZ, chatId: "100" });
  await store.createUser({ login: "owner", passwordHash: await hashPassword(pass), tz: TZ, chatId: "9001" });
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}") }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (p: string, body?: unknown, token?: string) => {
    const r = await fetch(base + p, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, any> };
  };
  try {
    const token = String((await call("/api/login", { login: "anya", password: pass })).body.token);
    assert.equal((await call("/api/me", undefined, token)).body.backup_every, "never", "новым — копий нет");
    assert.equal((await call("/api/me", undefined, token)).body.can_delete, true);
    assert.equal((await call("/api/account/delete", {}, token)).status, 400, "без подтверждения — нет");
    const before = Date.now();
    const r1 = await call("/api/account/delete", { confirm: true }, token);
    assert.equal(r1.status, 200, JSON.stringify(r1.body));
    const at = Date.parse(r1.body.delete_at);
    assert.ok(at >= before + SELF_DELETE_DAYS * DAY && at <= Date.now() + SELF_DELETE_DAYS * DAY);
    assert.equal(r1.body.fresh, true);
    assert.match(r1.body.text, /^Удалю аккаунт \d+ [а-я]+ в \d\d:\d\d\. Сотрутся все записи/);
    assert.equal((await call("/api/me", undefined, token)).body.delete_at, r1.body.delete_at);
    const letters = async () => (await store.noticesAll(anya.id, 20)).map((n) => n.text);
    assert.deepEqual(await letters(), [r1.body.text], "письмо — в ленту");
    const r2 = await call("/api/account/delete", { confirm: true }, token);
    assert.deepEqual([r2.body.delete_at, r2.body.fresh], [r1.body.delete_at, false]);
    assert.equal((await letters()).length, 1);

    const c1 = await call("/api/account/delete/cancel", {}, token);
    assert.deepEqual([c1.status, c1.body.cancelled, c1.body.delete_at, c1.body.text], [200, true, null, CANCELLED_TEXT]);
    const c2 = await call("/api/account/delete/cancel", {}, token);
    assert.deepEqual([c2.body.cancelled, c2.body.text], [false, NOTHING_TO_CANCEL], "отменили в другом месте — «не назначено»");
    assert.equal((await call("/api/me", undefined, token)).body.delete_at, null);
    assert.deepEqual((await letters())[0], CANCELLED_TEXT);

    const own = String((await call("/api/login", { login: "owner", password: pass })).body.token);
    assert.equal((await call("/api/me", undefined, own)).body.can_delete, false, "владельцу кнопку не показываем");
    const o = await call("/api/account/delete", { confirm: true }, own);
    assert.equal(o.status, 409);
    assert.match(String(o.body.error), /владельца и админа/);

    const w = await call("/api/settings", { backup_every: "week" }, token);
    assert.equal(w.status, 200);
    assert.equal(w.body.backup_every, "week");
    assert.equal((await call("/api/settings", { backup_every: "month" }, token)).status, 400);
    assert.equal((await store.user(anya.id))!.backup_every, "week");
  } finally {
    server.close();
    await store.close();
  }
});

const OWNER_CHAT = "9001";
async function botStand() {
  config.telegramToken = "123456:test-token";
  config.allowedChatIds.splice(0, Infinity, OWNER_CHAT);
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
  const from = (id: number) => ({ id, is_bot: false, first_name: "Аня", username: `anya${id}` });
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
  const answered = () => calls.filter((c) => c.method === "answerCallbackQuery").at(-1)?.payload ?? {};
  const edited = () => calls.filter((c) => c.method === "editMessageText").at(-1)?.payload ?? {};
  const buttons = (p: Record<string, any>) => (p.reply_markup?.inline_keyboard ?? []).flat().map((b: { text: string; callback_data: string }) => [b.text, b.callback_data]);
  return { store, calls, text, press, sent, answered, edited, buttons };
}

test("бот: /backup — выбор частоты кнопкой (ставит выбранное, а не переключает); честно — в файле все записи, кроме удалённых", async () => {
  const s = await botStand();
  try {
    await s.text(55, "/start");
    const u = (await s.store.userByChat("55"))!;
    await s.text(55, "/backup");
    const menu = s.sent().at(-1)!.payload;
    assert.equal(menu.text, "Копию записей в Telegram сейчас не присылаю. В файле все записи, кроме удалённых. Как часто присылать?");
    assert.deepEqual(s.buttons(menu), [["● Никогда", "bk:never"], ["Раз в неделю", "bk:week"], ["Каждый день", "bk:day"]]);
    await s.press(55, "bk:week");
    assert.equal(s.answered().text, "Буду присылать раз в неделю, в ночь на понедельник.");
    assert.equal((await s.store.user(u.id))!.backup_every, "week");
    assert.equal(s.edited().text, "Копию записей присылаю раз в неделю, в ночь на понедельник. В файле все записи, кроме удалённых. Как часто присылать?");
    assert.deepEqual(s.buttons(s.edited())[1], ["● Раз в неделю", "bk:week"]);
    // На сайте выключили; старое меню в Telegram — кнопка «Раз в неделю» ставит ровно её, «Никогда» — никогда (без переворота).
    await s.store.updateUser(u.id, { backup_every: "never" });
    await s.press(55, "bk:never");
    assert.equal(s.answered().text, "Больше не присылаю.");
    assert.equal((await s.store.user(u.id))!.backup_every, "never");
  } finally {
    await s.store.close();
  }
});

test("бот: /delete_account — вопрос, одноразовая кнопка на 10 минут, срок и «Отменить»; отменили на сайте — старые кнопки ничего не воскрешают", async () => {
  const s = await botStand();
  try {
    await s.text(55, "/start");
    const u = (await s.store.userByChat("55"))!;
    await s.text(55, "/delete_account");
    const ask = s.sent().at(-1)!.payload;
    assert.match(ask.text, /^Удалить аккаунт\? Через 7 дней я сотру все записи, настройки и входы на сайте и в программе на ПК\. До срока удаление можно отменить\. Из ночных копий базы записи уйдут не позже чем через 30 дней\.$/);
    const [[delText, del], [noText, no]] = s.buttons(ask);
    assert.deepEqual([delText, noText, no], ["🗑 Удалить через 7 дней", "✖ Не надо", "acct:no"]);
    assert.match(del, /^acct:del:[0-9a-z]{6,12}$/);

    await s.press(55, del);
    const me = (await s.store.user(u.id))!;
    assert.ok(me.delete_at);
    assert.equal(s.edited().text, requestedText(me, me.delete_at!));
    assert.deepEqual(s.buttons(s.edited()), [["↩ Отменить удаление", "acct:keep"]]);
    // Та же кнопка второй раз — устарела, срок прежний.
    await s.press(55, del);
    assert.equal(s.answered().text, "Кнопка устарела. Напишите /delete_account ещё раз.");
    assert.equal((await s.store.user(u.id))!.delete_at, me.delete_at);
    // Назначено — /delete_account показывает срок и «Отменить».
    await s.text(55, "/delete_account");
    assert.equal(s.sent().at(-1)!.payload.text, requestedText(me, me.delete_at!));

    // Отменили на сайте: старая «Отменить» в боте — «не назначено», старая «Удалить» — не назначает снова.
    await cancelSelfDelete({ store: s.store }, me);
    await s.press(55, "acct:keep");
    assert.equal(s.edited().text, NOTHING_TO_CANCEL);
    await s.press(55, del);
    assert.equal((await s.store.user(u.id))!.delete_at, null, "старая кнопка не воскрешает");

    // Кнопка старше 10 минут — устарела.
    const old = `acct:del:${(Date.now() - SELF_DELETE_BUTTON_MS - 60_000).toString(36)}`;
    await s.press(55, old);
    assert.match(String(s.answered().text), /^Кнопка устарела/);
    assert.equal((await s.store.user(u.id))!.delete_at, null);
    await s.press(55, "acct:no");
    assert.equal(s.edited().text, "Хорошо, аккаунт остаётся.");

    // Отмена кнопкой в боте — та же отмена, что на сайте.
    await s.text(55, "/delete_account");
    await s.press(55, s.buttons(s.sent().at(-1)!.payload)[0][1]);
    assert.ok((await s.store.user(u.id))!.delete_at);
    await s.press(55, "acct:keep");
    assert.equal(s.edited().text, CANCELLED_TEXT);
    assert.equal((await s.store.user(u.id))!.delete_at, null);

    // Замороженный аккаунт удалить себя может.
    await s.store.updateUser(u.id, { frozen_at: "2026-12-01T00:00:00.000Z" });
    await s.text(55, "/delete_account");
    assert.match(s.sent().at(-1)!.payload.text, /^Удалить аккаунт\?/);

    // Владелец — нельзя.
    await s.text(Number(OWNER_CHAT), "/start");
    await s.text(Number(OWNER_CHAT), "/delete_account");
    assert.equal(s.sent().at(-1)!.payload.text, "Аккаунт владельца и админа так не удалить.");
  } finally {
    await s.store.close();
  }
});

test("сайт говорит те же сроки, что сервер: отсрочка удаления и срок копий базы (Settings.tsx)", async () => {
  const { COPY_KEEP_DAYS } = await import("../src/snapshot.ts");
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../../web/src/screens/Settings.tsx", import.meta.url), "utf8");
  assert.equal(Number(/const ERASE_DAYS = (\d+);/.exec(src)?.[1]), SELF_DELETE_DAYS);
  assert.equal(Number(/const COPY_KEEP_DAYS = (\d+);/.exec(src)?.[1]), COPY_KEEP_DAYS);
  // Проверка пачки 5: переписку в Telegram удаление не стирает — сайт не обещает «сотрутся … в Telegram»; владельцу кнопки нет.
  assert.doesNotMatch(src, /сотрутся[^<]*в Telegram/);
  assert.match(src, /Переписка с ботом и копии, которые уже пришли в Telegram файлом, остаются в чате/);
  assert.match(src, /me\.can_delete !== false && <Row title="Удалить аккаунт"/);
});

// Проверка пачки 5: удаление самому и новый /start давали новую пробу каждую неделю (срок отсрочки = срок пробы).
for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: удалил аккаунт сам — новый /start без пробы (plan free), чужому Telegram проба как была; в правилах сказано`, async () => {
    const { signUp, trialUsedKey } = await import("../src/invite.ts");
    const { TERMS_TEXT } = await import("../src/billing.ts");
    const store = await open();
    const o = { open: true, perHour: 100, perDay: 100, trialDays: 7 };
    try {
      const now = new Date("2026-12-04T09:00:00.000Z");
      const first = await signUp(store, { id: "5001", name: "Хитрый" }, TZ, now, o);
      assert.ok(first && typeof first === "object" && first.until && !first.noTrial);
      await requestSelfDelete(deps(store).d, first.user, { now });
      const later = new Date(now.getTime() + SELF_DELETE_DAYS * DAY + 60_000);
      assert.deepEqual(await new SelfDeletes(deps(store).d).eraseDue(later), [first.user.id]);
      assert.equal(await store.userByChat("5001"), undefined, "стёрт");
      const raw = await store.kvGet(trialUsedKey("5001"));
      assert.ok(raw, "отметка о пробе есть");
      assert.ok(!trialUsedKey("5001").includes("5001"), "в ключе не chat id, а хеш");
      const again = await signUp(store, { id: "5001", name: "Хитрый" }, TZ, later, o);
      assert.ok(again && typeof again === "object");
      assert.equal(again.noTrial, true);
      assert.equal(again.until, null);
      assert.equal((await store.user(again.user.id))!.plan, "free");
      const other = await signUp(store, { id: "5002", name: "Новый" }, TZ, later, o);
      assert.ok(other && typeof other === "object" && other.until && !other.noTrial, "другому — проба");
      assert.match(TERMS_TEXT(150, 7), /пробный период для этого Telegram уже был/);
    } finally {
      await store.close();
    }
  });
}
