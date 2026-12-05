import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import * as webpush from "web-push";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { exportJson } from "../src/backup.ts";
import { Store } from "../src/db.ts";
import { Pipeline } from "../src/pipeline.ts";
import { Push } from "../src/push.ts";
import { habitButtons, Scheduler, snooze, snoozeOptions, type Button } from "../src/scheduler.ts";
import { addDays, dayKey } from "../src/time.ts";

// Этап 3: push-уведомления (подпись кнопок, подписка, действие без входа, «отложить»), настройки, резервная копия.

const keys = { ...webpush.generateVAPIDKeys(), subject: "mailto:test@example.com" };

async function setup() {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "Europe/Moscow" });
  const pipe = new Pipeline(store, async () => "{}");
  const push = new Push(store, keys);
  const hid = await store.addHabit({ user_id: u.id, title: "Витамины", days: "1234567", times: '["09:00"]', start_date: "2026-01-01", end_date: null, message_id: null });
  return { store, u, pipe, push, hid };
}

test("push: подпись кнопок — верная проходит, чужая и просроченная нет", async () => {
  const { store, push, u } = await setup();
  const buttons = habitButtons(5, "2026-11-08");
  const t0 = Date.now();
  const token = push.sign(u.id, buttons, t0);
  // issued — когда подписано: кнопки push, подписанные до смены пароля, не действуют (api/notify.ts /api/push/act).
  assert.deepEqual(push.verify(token), { userId: u.id, buttons: buttons.map((b) => b.data), issued: t0 });
  assert.equal(push.verify(token.slice(0, -2) + "zz"), null);
  assert.equal(push.verify(token, Date.now() + 48 * 3600_000), null); // через двое суток — устарело
  const other = new Push(store, { ...keys, privateKey: webpush.generateVAPIDKeys().privateKey });
  assert.equal(other.verify(token), null);
  assert.equal(push.action(token, 1)?.data, "habit:5:2026-11-08:later");
  assert.equal(push.action(token, 2)?.data, "habit:5:2026-11-08:skipped");
  assert.equal(push.action(token, 7), null);
  const p = push.payload(u, "<b>Заголовок</b>\nтело &lt;x&gt;", buttons);
  assert.equal(p.title, "Заголовок");
  assert.equal(p.body, "тело <x>");
  // Вопрос за другой день: отложить нельзя, кнопки отложить в push нет (сегодняшний — «⏰ Через 30 мин», push-buttons.test.ts).
  assert.deepEqual(p.actions.map((a) => a.title), ["✅ Да", "✖ Нет"]);
  await store.close();
});

// Часы в тестах ниже — заданные (Н-49): тик «отложенного» на +31 мин после ~23:29 по Москве уходил за полночь, планировщик
// ставил сегодняшней привычке минус, и «30 мин» отвечало «уже отмечено» вместо ожидаемого — тест зависел от часа запуска.
// Подменяется только Date (mock.timers, apis: ["Date"]); setTimeout и сеть идут как обычно.
const fixClock = (t: TestContext, iso: string) => t.mock.timers.enable({ apis: ["Date"], now: new Date(iso) });

test("push: подписка, кнопка без входа отмечает привычку, «отложить» ставит напоминание с кнопками, настройки и копия", async (t) => {
  fixClock(t, "2026-11-20T15:00:00+03:00"); // день по Москве: «30 мин» ещё доступно
  const { store, u, pipe, push, hid } = await setup();
  const server = createApi({ store, pipeline: pipe, push }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, body?: unknown, token?: string) => {
    const r = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any, headers: r.headers };
  };
  try {
    const { json: { token } } = await call("/api/login", { login: "owner", password: "secret-pass-1" });
    assert.equal((await call("/api/push/key", undefined, token)).json.key, keys.publicKey);
    const sub = { endpoint: "https://push.example/abc", keys: { p256dh: "p", auth: "a" }, label: "iphone" };
    assert.equal((await call("/api/push/subscribe", sub, token)).status, 200);
    assert.equal((await call("/api/push/subscribe", { endpoint: "not-a-url", keys: sub.keys }, token)).status, 400);
    assert.deepEqual((await call("/api/push/key", undefined, token)).json.subs.map((s: any) => [s.endpoint, s.label]), [[sub.endpoint, "iphone"]]);

    // Кнопка из уведомления: подписанный список, номер кнопки; входа нет.
    const day = "2026-11-08";
    const act = push.sign(u.id, [...habitButtons(hid, day), { text: "⏰", data: "snooze" }]);
    assert.equal((await call("/api/push/act", { act, action: 0 })).status, 200);
    assert.equal((await store.marksOf(u.id, day, day))[0]?.status, "done");
    assert.equal((await call("/api/push/act", { act: act + "x", action: 0 })).status, 403);
    assert.equal((await call("/api/push/act", { act, action: 5 })).status, 403);

    // «Отложить» — у вопроса за другой, ещё не отмеченный день (отмеченный день отложенное не присылает).
    // День — тот, что будет, когда отложенное придёт: вопрос за кончившийся день планировщик не шлёт (27.11.2026).
    const day2 = dayKey(new Date(Date.now() + 31 * 60_000), u.tz);
    const act2 = push.sign(u.id, [...habitButtons(hid, day2), { text: "⏰", data: "snooze" }]);
    const before = Date.now();
    assert.match((await call("/api/push/act", { act: act2, action: 3 })).json.text, /Напомню/);
    const later = new Date(before + 31 * 60_000);
    const sent: { text: string; buttons?: Button[] }[] = [];
    // Считаем только напоминание «отложить»: вечером тот же тик шлёт ещё «Итог дня» и вопрос по неотмеченной привычке
    // («— сегодня сделали?»), а утром (с 09:00 до 12:00) — утренний список: тест зависел от часа запуска. У отложенного
    // напоминания есть кнопки, у утра, «что завтра» и дат их нет — письма без кнопок не считаем вовсе.
    const sch = new Scheduler(store, null, async (_u, text, _e, buttons) => void (!buttons?.length || /Итог дня|сегодня сделали\?/.test(text) || sent.push({ text, buttons })));
    await sch.tick(new Date(before + 5 * 60_000));
    assert.equal(sent.length, 0);
    await sch.tick(later);
    assert.equal(sent.length, 1);
    assert.match(sent[0].text, /Витамины/);
    assert.deepEqual(sent[0].buttons?.map((b) => b.data), habitButtons(hid, day2).map((b) => b.data));

    // «Через 30 мин» на вопросе за вчера: в срок день уже кончился — не шлём, напоминание снято (27.11.2026).
    sent.length = 0;
    const now = new Date();
    const yesterday = addDays(dayKey(now, u.tz), -1);
    const ref = now.getTime() - 2 * 60_000;
    await snooze(store, u, "🔁 Витамины — вчерашний вопрос", habitButtons(hid, yesterday), 1, new Date(ref));
    await sch.tick(now);
    assert.equal(sent.length, 0);
    const old = await (store as any).all("SELECT status FROM reminders WHERE ref_kind = 'snooze' AND text = ?", "🔁 Витамины — вчерашний вопрос");
    assert.deepEqual(old.map((r: { status: string }) => r.status), ["cancelled"]);

    // Кнопка второго шага «Позже» (s<мин>) через push: тот же ответ, что в Telegram; t<ЧЧММ> с неверным временем — 400.
    const today = dayKey(now, u.tz);
    const s30 = (await call("/api/push/act", { act: push.sign(u.id, [{ text: "30 мин", data: `habit:${hid}:${today}:s30` }]), action: 0 })).json.text;
    assert.ok(snoozeOptions(u, today, now).steps.includes(30));
    assert.equal(s30, "⏰ Витамины — напомню в 15:30. Не отметите до 00:00 — поставлю минус.");
    assert.equal((await store.pendingReminders("habit", hid)).length, 1);
    assert.equal((await call("/api/push/act", { act: push.sign(u.id, [{ text: "?", data: `habit:${hid}:${today}:t0960` }]), action: 0 })).status, 400);

    assert.equal((await call("/api/push/unsubscribe", { endpoint: sub.endpoint }, token)).json.ok, true);
    assert.equal((await call("/api/push/key", undefined, token)).json.subs.length, 0);

    // Лента уведомлений для ПК.
    await store.addNotice(u.id, "🔁 Пора: Витамины", "neutral", JSON.stringify(habitButtons(hid, day)));
    const n1 = (await call("/api/notices", undefined, token)).json;
    assert.equal(n1.length, 1);
    assert.equal(n1[0].buttons[0].data, `habit:${hid}:${day}:done`);
    assert.equal((await call(`/api/notices?after=${n1[0].id}`, undefined, token)).json.length, 0);
    await store.addNotice(u.id, "второе", "happy");
    assert.deepEqual((await call(`/api/notices?after=${n1[0].id}`, undefined, token)).json.map((x: any) => x.text), ["второе"]);

    // Настройки времени и предупреждений.
    const me = (await call("/api/settings", { morning_time: "08:30", game_first_min: 90, game_alerts: 0 }, token)).json;
    assert.equal(me.morning_time, "08:30");
    assert.equal(me.game_first_min, 90);
    assert.equal(me.game_alerts, 0);
    assert.equal(me.password_hash, undefined);
    assert.equal((await call("/api/settings", { morning_time: "25:00" }, token)).status, 400);

    // Резервная копия: файл со всем, без хеша пароля.
    const r = await fetch(`${base}/api/backup`, { headers: { Authorization: `Bearer ${token}` } });
    assert.match(r.headers.get("content-disposition") ?? "", /maid-owner-\d{4}-\d{2}-\d{2}\.json/);
    const b = (await r.json()) as any;
    assert.equal(b.format, "maid-backup-1");
    assert.equal(b.habits.length, 1);
    // Тик планировщика выше ставит ещё и минус за вчерашний (настоящий) день без ответа — считаем только отмеченный кнопкой.
    assert.equal(b.habit_marks.filter((m: any) => m.day_key === day).length, 1);
    assert.equal(b.user.password_hash, undefined);
    assert.deepEqual(Object.keys(await exportJson(store, u.id)).sort(), Object.keys(b).sort());
  } finally {
    server.close();
    await store.close();
  }
});

// Поздний вечер (Н-49): в 23:40 по Москве «30 мин» за сегодня — «до 00:00 уже не успеть», без перемотки за полночь
// (ответ «уже отмечено» верен, только когда минус за день уже поставлен).
test("push: «30 мин» в 23:40 — до полуночи не успеть, напоминание не ставится", async (t) => {
  fixClock(t, "2026-11-20T23:40:00+03:00");
  const { store, u, push, pipe, hid } = await setup();
  const server = createApi({ store, pipeline: pipe, push }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const today = dayKey(new Date(), u.tz);
    assert.equal(today, "2026-11-20");
    assert.deepEqual(snoozeOptions(u, today, new Date()).steps, [15]);
    const act = push.sign(u.id, [{ text: "30 мин", data: `habit:${hid}:${today}:s30` }]);
    const r = await fetch(`${base}/api/push/act`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ act, action: 0 }) });
    assert.match(((await r.json()) as any).text, /не успеть/);
    assert.equal((await store.pendingReminders("habit", hid)).length, 0);
  } finally {
    server.close();
    await store.close();
  }
});
