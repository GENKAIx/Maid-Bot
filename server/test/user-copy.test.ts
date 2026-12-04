import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  BACKUP_RETRY_MS, BACKUP_TRIES, backupNight, bigCopyText, copyCaption, exportJson, failedCopyText, sendUserCopy, type UserCopyDeps,
} from "../src/backup.ts";
import { Store, type User } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { Scheduler } from "../src/scheduler.ts";
import { zonedToUtc } from "../src/time.ts";

// Копия записей человеку в Telegram (ревью Б-21, решение 62): как часто — сам (users.backup_every, шаг 53: новым — никогда,
// прежним — каждый день); раз в неделю — в ночь на понедельник; больше 50 МБ — не шлём, письмо «скачайте на сайте» раз в месяц;
// Telegram не принял — ещё попытки, потом письмо; выключил копии в другом месте — не шлём; удалённого в копии нет.

const TZ = "Europe/Moscow";
const MIN = 60_000;
// 2026-12-02 — среда, 2026-12-07 — понедельник; 00:40 UTC = 03:40 по Москве (окно копии — с 03:30).
const WED = new Date("2026-12-02T00:40:00Z");
const MON = new Date("2026-12-07T00:40:00Z");

type Sent = { to: number; name: string; data: Buffer; caption: string };
function deps(store: Store, o: { fail?: number; maxBytes?: number; code?: number } = {}) {
  const sent: Sent[] = [];
  let fails = o.fail ?? 0;
  const d: UserCopyDeps = {
    store, maxBytes: o.maxBytes,
    sendFile: async (u, name, data, caption) => {
      if (fails > 0) {
        fails--;
        // Как ошибка grammY: в ней лежит то, что отправляли, — в журнал не должно попасть.
        const code = o.code ?? 403;
        throw Object.assign(new Error(code === 403 ? "Call to 'sendDocument' failed! (403: Forbidden: bot was blocked by the user)"
          : `Call to 'sendDocument' failed! (${code}: Too Many Requests)`), {
          error_code: code, payload: { caption, chat_id: u.chat_id },
        });
      }
      sent.push({ to: u.id, name, data, caption });
    },
  };
  return { d, sent };
}

test("как часто: никогда, каждую ночь, раз в неделю — в ночь на понедельник; одна копия за ночь; нет Telegram — нет копии", async () => {
  const store = await Store.open(":memory:");
  try {
    const u = await store.ensureUser("100", "Тест", TZ);
    assert.equal(u.backup_every, "never", "новым — никогда");
    const { d, sent } = deps(store);
    assert.equal(await sendUserCopy(d, u, WED), null);
    assert.equal(sent.length, 0);

    await store.updateUser(u.id, { backup_every: "day" });
    const day = (await store.user(u.id))!;
    assert.equal(await sendUserCopy(d, day, WED), null);
    assert.equal(sent.length, 1);
    assert.match(sent[0].name, /^maid-.+-2026-12-02\.json$/);
    assert.equal(sent[0].caption, copyCaption(day));
    assert.match(sent[0].caption, /Копия ваших записей за всё время\. Присылаю её каждую ночь\. Изменить: \/backup или «Настройки → Ваши данные» на сайте\./);
    assert.equal(JSON.parse(sent[0].data.toString()).format, "maid-backup-1");
    assert.equal(await sendUserCopy(d, day, new Date(WED.getTime() + 30 * MIN)), null);
    assert.equal(sent.length, 1, "вторая за ту же ночь не уходит");

    await store.updateUser(u.id, { backup_every: "week", persona: "warm" });
    const week = (await store.user(u.id))!;
    assert.ok(!backupNight(week, new Date("2026-12-03T00:40:00Z")), "четверг — не та ночь");
    assert.equal(await sendUserCopy(d, week, new Date("2026-12-03T00:40:00Z")), null);
    assert.equal(sent.length, 1);
    assert.ok(backupNight(week, MON));
    // Ночь на понедельник — по поясу человека: 23:40 UTC воскресенья — это уже 02:40 понедельника по Москве.
    assert.ok(backupNight(week, new Date("2026-12-06T23:40:00Z")));
    assert.ok(!backupNight({ ...week, tz: "America/New_York" }, new Date("2026-12-07T00:40:00Z")), "в Нью-Йорке ещё воскресенье");
    await sendUserCopy(d, week, MON);
    assert.equal(sent.length, 2);
    assert.match(sent[1].caption, /^📦 Копия твоих записей за всё время\. Присылаю её раз в неделю, в ночь на понедельник\./);

    await store.updateUser(u.id, { backup_every: "day", chat_id: null });
    assert.equal(await sendUserCopy(d, (await store.user(u.id))!, new Date("2026-12-08T00:40:00Z")), null);
    assert.equal(sent.length, 2, "Telegram не привязан — копии нет");
  } finally {
    await store.close();
  }
});

test("выключил копии или удалил аккаунт в другом месте, пока шёл обход, — копия не уходит (сверка с базой перед отправкой)", async () => {
  const store = await Store.open(":memory:");
  try {
    const a = await store.ensureUser("100", "А", TZ);
    const b = await store.ensureUser("200", "Б", TZ);
    for (const x of [a, b]) await store.updateUser(x.id, { backup_every: "day" });
    const staleA = (await store.user(a.id))!;
    const staleB = (await store.user(b.id))!;
    // Обход взял записи; тем временем А выключил копии на сайте, Б удалил аккаунт.
    await store.updateUser(a.id, { backup_every: "never" });
    await store.deleteAccount(b.id);
    const { d, sent } = deps(store);
    assert.equal(await sendUserCopy(d, staleA, WED), null);
    assert.equal(await sendUserCopy(d, staleB, WED), null);
    assert.equal(sent.length, 0);
  } finally {
    await store.close();
  }
});

test("больше потолка Telegram — не шлём, письмо «скачайте на сайте» не чаще раза в месяц", async () => {
  const store = await Store.open(":memory:");
  try {
    const u = await store.ensureUser("100", "Тест", TZ);
    await store.updateUser(u.id, { backup_every: "day" });
    const { d, sent } = deps(store, { maxBytes: 100 });
    const me = (await store.user(u.id))!;
    const first = await sendUserCopy(d, me, WED);
    assert.ok(first);
    assert.equal(first, bigCopyText(me, Buffer.byteLength(JSON.stringify(await exportJson(store, u.id)))));
    assert.match(first!, /Telegram принимает от меня файлы до 50 МБ\. Поэтому в Telegram её не отправила\. Скачать её можно на сайте: «Настройки → Ваши данные → Скачать копию»\./);
    assert.equal(await sendUserCopy(d, me, new Date(WED.getTime() + 30 * MIN)), null, "ночь закрыта");
    assert.equal(await sendUserCopy(d, me, new Date("2026-12-03T00:40:00Z")), null, "в этом месяце уже писала");
    assert.ok(await sendUserCopy(d, me, new Date("2027-01-02T00:40:00Z")), "в новом месяце — снова");
    assert.equal(sent.length, 0);
  } finally {
    await store.close();
  }
});

test("Telegram не принял: ещё попытки через 10 минут, все не удались — письмо; в журнале код, без того, что отправляли", async () => {
  const store = await Store.open(":memory:");
  const errs: string[] = [];
  const quiet = console.error;
  console.error = (...a: unknown[]) => void errs.push(a.map(String).join(" "));
  try {
    const u = await store.ensureUser("100", "Тест", TZ);
    await store.updateUser(u.id, { backup_every: "day" });
    const me = (await store.user(u.id))!;
    const { d, sent } = deps(store, { fail: BACKUP_TRIES, code: 429 });
    const at = (m: number) => new Date(WED.getTime() + m * MIN);
    assert.equal(await sendUserCopy(d, me, at(0)), null);
    assert.equal(await sendUserCopy(d, me, at(5)), null, "раньше паузы — не пробуем");
    assert.equal(errs.length, 1);
    assert.equal(await sendUserCopy(d, me, at(BACKUP_RETRY_MS / MIN)), null);
    assert.equal(await sendUserCopy(d, me, at(2 * BACKUP_RETRY_MS / MIN)), failedCopyText(me));
    assert.equal(await sendUserCopy(d, me, at(3 * BACKUP_RETRY_MS / MIN)), null, "ночь закрыта");
    assert.equal(sent.length, 0);
    assert.equal(errs.length, BACKUP_TRIES);
    assert.match(errs[0], new RegExp(`\\[backup\\] копия не ушла ${u.id} попытка 1 429`));
    assert.ok(!errs.join("\n").includes("Копия ваших записей") && !errs.join("\n").includes("Too Many"), errs.join("\n"));

    // Вторая попытка удалась — без письма.
    const v = await store.ensureUser("200", "Б", TZ);
    await store.updateUser(v.id, { backup_every: "day" });
    const two = deps(store, { fail: 1, code: 429 });
    const vv = (await store.user(v.id))!;
    assert.equal(await sendUserCopy(two.d, vv, at(0)), null);
    assert.equal(await sendUserCopy(two.d, vv, at(BACKUP_RETRY_MS / MIN)), null);
    assert.equal(two.sent.length, 1);
    assert.equal(await sendUserCopy(two.d, vv, at(2 * BACKUP_RETRY_MS / MIN)), null);
    assert.equal(two.sent.length, 1);
  } finally {
    console.error = quiet;
    await store.close();
  }
});

// Проверка пачки 5: бот заблокирован (403) — каждую ночь 3 выгрузки и письмо без конца. Теперь: без повторов, письмо раз в месяц,
// и в нём — как выключить копию.
test("бот заблокирован (403): без повторов за ночь, письмо «не ушла» не чаще раза в месяц, в нём — как выключить", async () => {
  const store = await Store.open(":memory:");
  const quiet = console.error;
  console.error = () => {};
  try {
    const u = await store.ensureUser("100", "Тест", TZ);
    await store.updateUser(u.id, { backup_every: "day" });
    const me = (await store.user(u.id))!;
    let tries = 0;
    const d: UserCopyDeps = {
      store,
      sendFile: async () => {
        tries++;
        throw Object.assign(new Error("Forbidden: bot was blocked by the user"), { error_code: 403 });
      },
    };
    const night = (day: string, m = 0) => new Date(Date.parse(`${day}T00:40:00Z`) + m * MIN);
    const first = await sendUserCopy(d, me, night("2026-12-02"));
    assert.equal(first, failedCopyText(me));
    assert.match(first!, /Если копия в Telegram не нужна, выключите её: \/backup или «Настройки → Ваши данные» на сайте\./);
    assert.equal(await sendUserCopy(d, me, night("2026-12-02", BACKUP_RETRY_MS / MIN)), null, "ночь закрыта, повторов нет");
    assert.equal(tries, 1);
    for (const day of ["2026-12-03", "2026-12-04", "2026-12-05"]) assert.equal(await sendUserCopy(d, me, night(day)), null, `${day}: письмо уже было`);
    assert.equal(tries, 4, "одна попытка за ночь");
    assert.ok(await sendUserCopy(d, me, night("2027-01-02")), "в новом месяце — снова");
  } finally {
    console.error = quiet;
    await store.close();
  }
});

test("в копии нет удалённого: удалённые задачи и отметки удалённой привычки", async () => {
  const store = await Store.open(":memory:");
  try {
    const u = await store.ensureUser("100", "Тест", TZ);
    const t = await store.addTask({ user_id: u.id, title: "Тайная задача", priority: "normal", category: "", due_date: null, notes: "", message_id: null });
    await store.updateTask(t, { status: "deleted" });
    const keep = await store.addHabit({ user_id: u.id, title: "Вода", days: "1234567", times: "[]", start_date: "2026-11-01", end_date: null, message_id: null });
    const gone = await store.addHabit({ user_id: u.id, title: "Тайная привычка", days: "1234567", times: "[]", start_date: "2026-11-01", end_date: null, message_id: null });
    await store.markHabit(keep, "2026-12-01", "done", null);
    await store.markHabit(gone, "2026-12-01", "done", null);
    await store.updateHabit(gone, { status: "deleted" });
    const copy = await exportJson(store, u.id);
    assert.ok(!JSON.stringify(copy).includes("Тайная"));
    assert.deepEqual(copy.habit_marks.map((m) => Number(m.habit_id)), [keep]);
  } finally {
    await store.close();
  }
});

test("планировщик: копия — в окне с 03:30 по поясу человека; письмо о сбое в тихие часы ждёт подъёма", async () => {
  const store = await Store.open(":memory:");
  try {
    const sent: { text: string; kind?: string }[] = [];
    const calls: string[] = [];
    const sch = new Scheduler(store, null, async (_u, text, _e, _b, kind) => void sent.push({ text, kind }),
      async (_u, now) => (calls.push(now.toISOString()), calls.length === 1 ? "Не получилось отправить копию ваших записей в Telegram." : null));
    const u = await store.ensureUser("100", "Тест", TZ);
    await store.updateUser(u.id, { quiet_hours: 1, bed: "23:00", wake: 7 * 60 });
    await sch.tick(zonedToUtc("2026-12-02", "03:20", TZ));
    assert.equal(calls.length, 0, "до 03:30 — рано");
    await sch.tick(zonedToUtc("2026-12-02", "03:31", TZ));
    assert.equal(calls.length, 1);
    const copyLetters = () => sent.filter((x) => x.text.includes("копию ваших записей"));
    assert.equal(copyLetters().length, 0, "ночью письмо не уходит");
    await sch.tick(zonedToUtc("2026-12-02", "07:01", TZ));
    assert.deepEqual(copyLetters().map((x) => x.kind), ["other"], "письмо — после подъёма");
    await sch.tick(zonedToUtc("2026-12-02", "09:00", TZ));
    assert.equal(calls.length, 2, "после окна (08:30) копия не зовётся");
  } finally {
    await store.close();
  }
});

// Шаг 53 на обеих базах: у тех, кто был до него, копии остаются каждый день; новые — никогда.
const BACKENDS: Record<string, () => { reopen: (upTo?: number) => Promise<Store>; done: () => Promise<void> }> = {
  sqlite: () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maid-copy-"));
    const file = path.join(dir, "maid.sqlite");
    return { reopen: (upTo) => Store.open(file, upTo ? { upTo } : {}), done: async () => fs.rmSync(dir, { recursive: true, force: true }) };
  },
  postgres: () => {
    const pg = new PGlite();
    const driver = new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close());
    return { reopen: (upTo) => Store.over(driver, upTo ? { upTo } : {}), done: () => pg.close() };
  },
};
for (const [kind, make] of Object.entries(BACKENDS)) {
  test(`${kind}: шаг 53 — прежним копия каждый день, новым — никогда; просьбы об удалении ни у кого нет`, async () => {
    const b = make();
    try {
      const old = await b.reopen(52); // до шага 53 (не «последний минус один»: шаги идут дальше)
      const was = await old.ensureUser("100", "Прежний", TZ);
      if (kind === "sqlite") await old.close();
      const s = await b.reopen();
      const fresh = await s.ensureUser("200", "Новый", TZ);
      const pick = (x: User | undefined) => [x?.backup_every, x?.delete_at ?? null];
      assert.deepEqual(pick(await s.user(was.id)), ["day", null]);
      assert.deepEqual(pick(await s.user(fresh.id)), ["never", null]);
      if (kind === "sqlite") await s.close();
    } finally {
      await b.done();
    }
  });
}
