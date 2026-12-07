import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { diaryDigest, todayText } from "../src/report.ts";
import { Pipeline } from "../src/pipeline.ts";
import { dayKey, zonedToUtc } from "../src/time.ts";

// Итог и теги сообщения, из которого удалили записи (решение 84, diaryfate.ts): удалили всё, что дало сообщение, — строк
// «Итог» и «Теги» нет нигде (день, поиск, дни с записями, /today, сводка для модели); «Отменить» и возврат из корзины их
// возвращают. Удалили не всё — «Итог» остаётся с gone (чип «отменено: …»). Перенос и «сделано» дневник не трогают.

const TZ = "Europe/Moscow";
const DAY = "2026-11-08";
const AT = zonedToUtc(DAY, "14:45", TZ);

const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

async function setup(open: () => Promise<Store>, answers: unknown[]) {
  const store = await open();
  const u = (await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: TZ }))!;
  const pipe = new Pipeline(store, async () => JSON.stringify(answers.shift() ?? {}));
  const server = createApi({ store, pipeline: pipe }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let token = "";
  const call = async (path: string, body?: unknown) => {
    const r = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = (await r.json().catch(() => ({}))) as any;
    assert.ok(r.status < 300, `${path}: ${r.status} ${JSON.stringify(json)}`);
    return { json, sync: r.headers.get("X-Maid-Sync") };
  };
  token = (await call("/api/login", { login: "owner", password: "secret-pass-1" })).json.token;
  const user = (await store.user(u.id))!;
  const say = (text: string, id: string) => pipe.handle({ user, source: "telegram", sourceId: id, text, at: AT });
  /** Строки дня на сайте: «раздел: текст [| отменено]». */
  const day = async () => ((await call(`/api/day?day=${DAY}`)).json.diary as { section: string; text: string; gone?: string[] }[])
    .map((r) => `${r.section}: ${r.text}${r.gone ? ` | ${r.gone.join(", ")}` : ""}`);
  const search = async () => ((await call(`/api/diary?from=${DAY}&to=${DAY}`)).json as { section: string }[]).map((r) => r.section);
  const days = async () => ((await call("/api/diary/days")).json as { day: string; n: number }[]);
  return { store, u: user, call, say, day, search, days, close: () => server.close() };
}

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: сообщение с одним планом — удалили план, итога и тегов нет; «Отменить» и корзина возвращают`, async () => {
    const t = await setup(open, [{
      events: [{ title: "Созвон с Тимуром", date_iso: DAY, time: "20:00" }],
      summary: "[14:45] Сегодня в 20:00 созвон с Тимуром.", tags: ["созвон"],
    }]);
    try {
      await t.say("сегодня в 20 созвон с Тимуром", "1");
      const [ev] = await t.store.eventsBetween(t.u.id, DAY, DAY);
      const full = ["summary: [14:45] Сегодня в 20:00 созвон с Тимуром.", "tags: созвон"];
      assert.deepEqual(await t.day(), full);
      assert.deepEqual(await t.days(), [{ day: DAY, n: 2 }]);

      // Удалили план на сайте: строк нет ни в дне, ни в поиске, день без записей; версия данных сменилась (сайт перечитает).
      const before = (await t.call("/api/sync")).sync;
      const del = await t.call(`/api/events/${ev.id}`, { status: "cancelled" });
      assert.notEqual(del.sync, before);
      assert.deepEqual(await t.day(), []);
      assert.deepEqual(await t.search(), []);
      assert.deepEqual(await t.days(), []);
      assert.ok(!(await todayText(t.store, t.u, DAY)).includes("созвон"));
      assert.ok(!(await diaryDigest(t.store, t.u, DAY, DAY)).includes("[14:45]"));
      // Сами строки дневника не тронуты — скрываются при чтении.
      assert.equal((await t.store.diaryOf(t.u.id, DAY)).length, 2);

      // «Отменить» — вернулись.
      await t.call("/api/undo", { messageId: del.json.undo });
      assert.deepEqual(await t.day(), full);
      assert.deepEqual(await t.days(), [{ day: DAY, n: 2 }]);

      // Удалили ещё раз и вернули из корзины (status active) — вернулись.
      await t.call(`/api/events/${ev.id}`, { status: "cancelled" });
      assert.deepEqual(await t.day(), []);
      await t.call(`/api/events/${ev.id}`, { status: "active" });
      assert.deepEqual(await t.day(), full);

      // Перенос и «состоялся» — не удаление: дневник как был.
      await t.call(`/api/events/${ev.id}`, { date: "2026-11-09", time: "21:00" });
      assert.deepEqual(await t.day(), full);
      await t.call(`/api/events/${ev.id}`, { status: "done" });
      assert.deepEqual(await t.day(), full);
    } finally {
      t.close();
    }
  });

  test(`${kind}: сообщение с двумя задачами — удалили одну, у итога чип «отменено», теги на месте`, async () => {
    const t = await setup(open, [{
      tasks: [{ title: "Купить хлеб" }, { title: "Позвонить маме" }],
      diary: [{ section: "mood", text: "настроение хорошее" }],
      summary: "[14:45] Купить хлеб и позвонить маме.", tags: ["дела"],
    }]);
    try {
      await t.say("купить хлеб, позвонить маме, настроение хорошее", "1");
      const tasks = await t.store.openTasks(t.u.id);
      const bread = tasks.find((x) => x.title === "Купить хлеб")!;
      const mom = tasks.find((x) => x.title === "Позвонить маме")!;
      const summary = "summary: [14:45] Купить хлеб и позвонить маме.";
      const plain = (await t.day()).sort();
      assert.ok(plain.includes(summary) && plain.includes("tags: дела"), plain.join("\n"));

      await t.call(`/api/tasks/${bread.id}`, { status: "deleted" });
      const after = await t.day();
      assert.ok(after.includes(`${summary} | Купить хлеб`), after.join("\n"));
      assert.ok(after.includes("tags: дела"));
      assert.ok((await diaryDigest(t.store, t.u, DAY, DAY)).includes("(отменено: Купить хлеб)"));

      // «Сделано» и «провалено» — не удаление; чип только про удалённое.
      await t.call(`/api/tasks/${mom.id}`, { status: "done" });
      assert.ok((await t.day()).includes(`${summary} | Купить хлеб`));
      // Удалили и вторую — от сообщения осталась запись настроения: итог с двумя названиями.
      await t.call(`/api/tasks/${mom.id}`, { status: "deleted" });
      assert.ok((await t.day()).includes(`${summary} | Купить хлеб, Позвонить маме`));
      // Удалили и настроение — запись дневника другого раздела удалена, значит, от сообщения ничего: итога и тегов нет.
      const mood = (await t.store.diaryOf(t.u.id, DAY)).find((r) => r.section === "mood")!;
      await t.store.setDiaryDeleted(mood.id, true);
      assert.deepEqual(await t.day(), []);
      // Вернули задачу из корзины — итог снова с чипом про оставшуюся удалённой.
      await t.call(`/api/tasks/${bread.id}`, { status: "open" });
      assert.deepEqual((await t.day()).filter((x) => x.startsWith("summary")), [`${summary} | Позвонить маме`]);
    } finally {
      t.close();
    }
  });

  test(`${kind}: сообщение без удалённого и перенос задачи — дневник без изменений`, async () => {
    const t = await setup(open, [{ tasks: [{ title: "Купить хлеб" }], summary: "[14:45] Купить хлеб.", tags: ["дела"] }]);
    try {
      await t.say("купить хлеб", "1");
      const [task] = await t.store.openTasks(t.u.id);
      const full = ["summary: [14:45] Купить хлеб.", "tags: дела"];
      assert.deepEqual(await t.day(), full);
      await t.call(`/api/tasks/${task.id}`, { due_date: "2026-11-10" });
      assert.deepEqual(await t.day(), full);
      await t.call(`/api/tasks/${task.id}`, { status: "failed" });
      assert.deepEqual(await t.day(), full);
      // Записи дневника без сообщения (вручную) не трогаются.
      await t.store.addDiary(t.u.id, DAY, "summary", "ручная", null);
      assert.equal((await t.day()).length, 3);
    } finally {
      t.close();
    }
  });

  test(`${kind}: превращения — не удаление: план → задача → «Вернуть», копия задачи, план → привычка, отмена одного занятия серии`, async () => {
    const today = dayKey(new Date(), TZ);
    const t = await setup(open, [
      { events: [{ title: "Созвон", date_iso: DAY, time: "20:00" }], diary: [{ section: "mood", text: "бодро" }], summary: "[14:45] Созвон.", tags: ["созвон"] },
      { tasks: [{ title: "Купить хлеб" }], summary: "[14:45] Купить хлеб.", tags: ["дела"] },
      { events: [{ title: "Уборка", date_iso: today }], summary: "[14:45] Уборка.", tags: ["дом"] },
      { events: [{ title: "Йога", date_iso: DAY, time: "09:00" }], summary: "[14:45] Йога.", tags: ["спорт"] },
    ]);
    try {
      const sums = async () => (await t.day()).filter((x) => x.startsWith("summary")).sort();
      const all = ["summary: [14:45] Йога.", "summary: [14:45] Купить хлеб.", "summary: [14:45] Созвон.", "summary: [14:45] Уборка."];
      for (const [i, text] of ["созвон", "купить хлеб", "уборка", "йога"].entries()) await t.say(text, String(i + 1));
      assert.deepEqual(await sums(), all);

      // План стал задачей и «↩ Вернуть»: задача-копия уходит в deleted, но план с тем же названием жив — чипа нет.
      const call = (await t.store.eventsBetween(t.u.id, DAY, DAY)).find((x) => x.title === "Созвон")!;
      const made = await t.call(`/api/events/${call.id}/task`, {});
      await t.call("/api/undo", { messageId: made.json.undo });
      assert.equal((await t.store.event(call.id))!.status, "active");
      assert.deepEqual(await sums(), all);

      // «Копия на завтра» задачи и удаление копии: оригинал того же сообщения на месте — чипа нет.
      const bread = (await t.store.openTasks(t.u.id)).find((x) => x.title === "Купить хлеб")!;
      const copy = await t.call(`/api/tasks/${bread.id}/copy`, { date: "2026-11-09" });
      await t.call(`/api/tasks/${copy.json.id}`, { status: "deleted" });
      assert.deepEqual(await sums(), all);

      // План без часа с повтором стал привычкой: занятия с сегодня ушли в deleted, а привычка — от того же сообщения.
      const clean = (await t.store.eventsBetween(t.u.id, today, today)).find((x) => x.title === "Уборка")!;
      await t.call(`/api/events/${clean.id}/repeat`, { repeat: { kind: "day", every: 1 } });
      await t.call(`/api/events/${clean.id}/habit`, {});
      assert.equal((await t.store.event(clean.id))!.status, "deleted");
      assert.deepEqual(await sums(), all);

      // Отменили одно первое занятие серии (repeat остаётся, серия идёт дальше) — не удаление.
      const yoga = (await t.store.eventsBetween(t.u.id, DAY, DAY)).find((x) => x.title === "Йога")!;
      await t.call(`/api/events/${yoga.id}/repeat`, { repeat: { kind: "day", every: 1 } });
      await t.call(`/api/events/${yoga.id}`, { status: "cancelled" });
      const head = (await t.store.event(yoga.id))!;
      assert.equal(head.status, "cancelled");
      assert.notEqual(head.repeat, "");
      assert.deepEqual(await sums(), all);
      assert.equal((await t.day()).length, 9);
    } finally {
      t.close();
    }
  });

  test(`${kind}: «помнить» (traits) и поправка своей записи дневника не делают сообщение живым`, async () => {
    const t = await setup(open, [{ events: [{ title: "Созвон", date_iso: DAY, time: "20:00" }], summary: "[14:45] Созвон.", tags: ["созвон"] }]);
    try {
      const msgId = await t.say("созвон", "1").then(async () => (await t.store.diaryOf(t.u.id, DAY))[0].message_id!);
      const [ev] = await t.store.eventsBetween(t.u.id, DAY, DAY);
      const rows = await t.store.diaryOf(t.u.id, DAY);
      // Журнал под тем же сообщением: обновили баф и поправили свою строку «Итог» — не «сделало что-то ещё».
      await t.store.logAction(t.u.id, msgId, "status", "traits", 1, {});
      await t.store.logAction(t.u.id, msgId, "edit", "diary", rows[0].id, { text: rows[0].text });
      await t.call(`/api/events/${ev.id}`, { status: "cancelled" });
      assert.deepEqual(await t.day(), []);
    } finally {
      t.close();
    }
  });
}
