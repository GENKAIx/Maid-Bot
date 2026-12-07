import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { Pipeline } from "../src/pipeline.ts";
import { zonedToUtc } from "../src/time.ts";

// Эмодзи плана в календаре дневника (решение 86): «Итог» сообщения, давшего записи на другие дни, помечен ahead (по нему эмодзи
// дню не ставится); GET /api/diary/plans — планы и важные даты диапазона с сообщением, которым их записали.

const TZ = "Europe/Moscow";
const DAY = "2026-12-07";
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
    return json;
  };
  /** Код ответа без проверки (ошибочные запросы). */
  const status = async (path: string) => (await fetch(base + path, { headers: { Authorization: `Bearer ${token}` } })).status;
  token = (await call("/api/login", { login: "owner", password: "secret-pass-1" })).token;
  const user = (await store.user(u.id))!;
  const say = (text: string, id: string) => pipe.handle({ user, source: "telegram", sourceId: id, text, at: AT });
  /** Строки месяца как на календаре: «раздел[ ahead]». */
  const rows = async () => ((await call(`/api/diary?from=2026-12-01&to=2026-12-31`)) as { section: string; ahead?: boolean; day_key: string }[])
    .map((r) => `${r.day_key} ${r.section}${r.ahead ? " ahead" : ""}`).sort();
  return { store, u: user, call, status, say, rows, close: () => server.close() };
}

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: план через неделю — «Итог» с ahead, план в /api/diary/plans с текстом сообщения`, async () => {
    const t = await setup(open, [{
      events: [{ title: "Встреча с семьёй", date_iso: "2026-12-14", time: "19:00" }],
      summary: "[14:45] Встреча с семьёй через неделю.", tags: ["семья"],
    }]);
    try {
      await t.say("встреча с семьей через неделю в 19", "1");
      assert.deepEqual(await t.rows(), [`${DAY} summary ahead`, `${DAY} tags`]);
      // /api/day тоже отдаёт пометку (тот же settleDiary).
      const day = (await t.call(`/api/day?day=${DAY}`)).diary as { section: string; ahead?: boolean }[];
      assert.equal(day.find((r) => r.section === "summary")?.ahead, true);

      const plans = await t.call("/api/diary/plans?from=2026-12-01&to=2026-12-31");
      assert.equal(plans.length, 1);
      assert.deepEqual(
        { kind: plans[0].kind, title: plans[0].title, day: plans[0].day, time: plans[0].time, status: plans[0].status, said: plans[0].said },
        { kind: "plan", title: "Встреча с семьёй", day: "2026-12-14", time: "19:00", status: "active", said: { day: DAY, text: "встреча с семьей через неделю в 19" } },
      );
      // Вне диапазона — нет.
      assert.deepEqual(await t.call("/api/diary/plans?from=2026-12-01&to=2026-12-13"), []);

      // Состоялся — остаётся (status done); перенесли — на новой дате; отменили — нет.
      const id = plans[0].id;
      await t.call(`/api/events/${id}`, { status: "done" });
      assert.equal((await t.call("/api/diary/plans?from=2026-12-01&to=2026-12-31"))[0].status, "done");
      await t.call(`/api/events/${id}`, { status: "active" });
      await t.call(`/api/events/${id}`, { date: "2026-12-20" });
      assert.deepEqual((await t.call("/api/diary/plans?from=2026-12-01&to=2026-12-31")).map((p: { day: string }) => p.day), ["2026-12-20"]);
      // Перенесли на сегодня — сообщение больше не про другой день: ahead нет.
      await t.call(`/api/events/${id}`, { date: DAY });
      assert.deepEqual(await t.rows(), [`${DAY} summary`, `${DAY} tags`]);
      // Убрали на сайте (в виджете, Telegram — тот же статус) — эмодзи нет; «Отменить» — план снова в списке.
      const gone = await t.call(`/api/events/${id}`, { status: "cancelled" });
      assert.deepEqual(await t.call("/api/diary/plans?from=2026-12-01&to=2026-12-31"), []);
      await t.call("/api/undo", { messageId: gone.undo });
      assert.deepEqual((await t.call("/api/diary/plans?from=2026-12-01&to=2026-12-31")).map((p: { title: string }) => p.title), ["Встреча с семьёй"]);
      // Кривой диапазон — 400.
      assert.equal(await t.status("/api/diary/plans?from=7-12-2026&to=2026-12-31"), 400);
    } finally {
      t.close();
    }
  });

  test(`${kind}: план на сегодня — «Итог» без ahead`, async () => {
    const t = await setup(open, [{
      events: [{ title: "Ужин с семьёй", date_iso: DAY, time: "20:00" }],
      summary: "[14:45] Сегодня в 20:00 ужин с семьёй.",
    }]);
    try {
      await t.say("сегодня в 20 ужин с семьей", "1");
      assert.deepEqual(await t.rows(), [`${DAY} summary`]);
      assert.deepEqual((await t.call(`/api/diary/plans?from=${DAY}&to=${DAY}`)).map((p: { title: string }) => p.title), ["Ужин с семьёй"]);
    } finally {
      t.close();
    }
  });

  test(`${kind}: смешанное сообщение — «Итог» с ahead, раздел «Спорт» без`, async () => {
    const t = await setup(open, [{
      events: [{ title: "Встреча с семьёй", date_iso: "2026-12-14" }],
      diary: [{ section: "sport", text: "бегал 5 км" }],
      summary: "[14:45] Бегал 5 км. Через неделю встреча с семьёй.",
    }]);
    try {
      await t.say("бегал 5 км, через неделю встреча с семьей", "1");
      assert.deepEqual(await t.rows(), [`${DAY} sport`, `${DAY} summary ahead`]);
    } finally {
      t.close();
    }
  });

  test(`${kind}: сообщение, которое переносит или отменяет план словами, — «Итог» с ahead и для плана на сегодня`, async () => {
    const t = await setup(open, [
      { events: [{ title: "Встреча с семьёй", date_iso: "2026-12-14" }, { title: "Ужин с семьёй", date_iso: DAY, time: "20:00" }], summary: "[14:45] Встреча и ужин с семьёй." },
    ]);
    try {
      await t.say("через неделю встреча с семьей, сегодня в 20 ужин с семьей", "1");
      const [supper, meet] = (await t.store.eventsBetween(t.u.id, DAY, "2026-12-31")).sort((a, b) => a.date_iso.localeCompare(b.date_iso));
      const pipeAnswer = async (answer: unknown, text: string, id: string) => {
        const p2 = new Pipeline(t.store, async () => JSON.stringify(answer));
        await p2.handle({ user: t.u, source: "telegram", sourceId: id, text, at: AT });
      };
      await pipeAnswer({ edits: [{ action: "move", kind: "event", id: meet.id, new_date: "2026-12-11" }], summary: "[14:46] Встречу с семьёй — на пятницу." }, "перенеси встречу с семьей на пятницу", "2");
      await pipeAnswer({ edits: [{ action: "cancel", kind: "event", id: supper.id }], diary: [{ section: "sport", text: "бегал 5 км" }], summary: "[14:47] Бегал 5 км. Ужин с семьёй отменён." }, "бегал 5 км, ужин с семьей отмени", "3");
      const sums = ((await t.call(`/api/diary?from=${DAY}&to=${DAY}`)) as { section: string; text: string; ahead?: boolean }[])
        .filter((r) => r.section === "summary").map((r) => `${r.text.slice(0, 7)}${r.ahead ? " ahead" : ""}`).sort();
      // Первое — ahead (встреча через неделю); перенос и отмена — тоже: их «Итог» эмодзи сегодня не даёт.
      assert.deepEqual(sums, ["[14:45] ahead", "[14:46] ahead", "[14:47] ahead"]);
      assert.deepEqual((await t.call("/api/diary/plans?from=2026-12-01&to=2026-12-31")).map((p: { day: string }) => p.day), ["2026-12-11"]);
    } finally {
      t.close();
    }
  });

  test(`${kind}: задача со сроком на другой день — «Итог» с ahead; важная дата — на каждом наступлении`, async () => {
    const t = await setup(open, [{
      tasks: [{ title: "Купить подарок", due_date: "2026-12-09" }],
      dates: [{ title: "ДР мамы", date_iso: "1965-12-09", type: "birthday" }],
      summary: "[14:45] 9 числа ДР мамы, купить подарок.",
    }]);
    try {
      await t.say("9 числа др мамы, купить подарок", "1");
      assert.deepEqual(await t.rows(), [`${DAY} summary ahead`]);
      const plans = await t.call("/api/diary/plans?from=2025-01-01&to=2026-12-31");
      assert.deepEqual(plans.map((p: { kind: string; day: string; type: string }) => `${p.kind} ${p.day} ${p.type}`), ["date 2025-12-09 birthday", "date 2026-12-09 birthday"]);
      assert.equal(plans[0].said.text, "9 числа др мамы, купить подарок");
      // Задача в список не попадает (эмодзи задач на день срока нет).
      assert.ok(!plans.some((p: { title: string }) => p.title === "Купить подарок"));
    } finally {
      t.close();
    }
  });
}
