import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { Pipeline } from "../src/pipeline.ts";
import { extendSeries, seriesTemplate } from "../src/repeat.ts";
import { addDays, dayKey, zonedToUtc } from "../src/time.ts";

// Серия планов на сайте (решение 66, 05.12.2026): повтор и своё напоминание в листе плана, «Только это занятие / Вся серия»
// при правке и удалении. На SQLite и на Postgres (PGlite): столбец events.remind (шаг 57) — новый.

const TZ = "Europe/Moscow";
const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

async function setup(open: () => Promise<Store>) {
  const store = await open();
  const u = await store.ensureUser("100", "Тест", TZ);
  await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}") }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let token = "";
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, {
      method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, json: (await r.json()) as Record<string, unknown> & { id: number; undo: number } };
  };
  token = (await call("POST", "/api/login", { login: "owner", password: "secret-pass-1", label: "test" })).json.token as unknown as string;
  const today = dayKey(new Date(), TZ);
  const close = async () => { await new Promise((r) => server.close(r)); await store.close(); };
  return { store, u, call, today, close };
}

for (const [name, open] of Object.entries(BACKENDS)) {
  test(`${name}: своё напоминание плана — главнее общей настройки, копии серии его берут`, async () => {
    const { store, call, today, close } = await setup(open);
    try {
      const day = addDays(today, 3);
      // Новый план с повтором и своим «за 15 мин»: копии серии создаются сразу, у всех то же напоминание.
      const made = await call("POST", "/api/events", { title: "Бассейн", date: day, time: "15:00", repeat: { kind: "week", every: 1, days: [], count: 3 }, remind: "15" });
      assert.equal(made.status, 200);
      assert.equal(made.json.remind, "15");
      const all = (await store.allEvents(made.json.user_id as number)).filter((x) => x.id === made.json.id || x.series === made.json.id);
      assert.deepEqual(all.map((x) => [x.date_iso, x.remind]), [[day, "15"], [addDays(day, 7), "15"], [addDays(day, 14), "15"]]);
      const due = (await store.pendingReminders("event", made.json.id)).map((r) => new Date(r.due_at).getTime());
      assert.deepEqual(due, [zonedToUtc(day, "15:00", TZ).getTime() - 15 * 60_000], "только своё «за 15 мин», без общих «за час» и «в момент»");

      // «Отменить» у нового плана с повтором убирает и все копии.
      await call("POST", "/api/undo", { messageId: made.json.undo });
      for (const x of all) assert.equal((await store.event(x.id))!.status, "deleted");

      // Одно занятие: «не напоминать» — ждущих напоминаний нет; '' — снова по общей настройке (за час и в момент).
      const one = (await call("POST", "/api/events", { title: "Врач", date: day, time: "10:00" })).json;
      assert.equal((await store.pendingReminders("event", one.id)).length, 2);
      assert.equal((await call("POST", `/api/events/${one.id}`, { remind: "off", if_active: true })).json.remind, "off");
      assert.equal((await store.pendingReminders("event", one.id)).length, 0);
      assert.equal((await call("POST", `/api/events/${one.id}`, { remind: "", if_active: true })).json.remind, "");
      assert.equal((await store.pendingReminders("event", one.id)).length, 2);
      // Порядок как у общей настройки; непонятное — 400.
      assert.equal((await call("POST", `/api/events/${one.id}`, { remind: "0, day,60", if_active: true })).json.remind, "day,60,0");
      assert.equal((await call("POST", `/api/events/${one.id}`, { remind: "за час", if_active: true })).status, 400);
      assert.equal((await call("POST", `/api/events/${one.id}`, { remind: "99999", if_active: true })).status, 400);
    } finally {
      await close();
    }
  });

  test(`${name}: «Вся серия» — правка и удаление занятий впереди; отмеченное в другом месте не трогается и не воскресает`, async () => {
    const { store, u, call, today, close } = await setup(open);
    try {
      // Серия «каждый день» с позавчера: два прошедших занятия, сегодня и дальше.
      const start = addDays(today, -2);
      const head = await store.addEvent({ user_id: u.id, title: "Зарядка", date_iso: start, time: "08:00", end_time: null, details: "", domain: "life", message_id: null });
      assert.equal((await call("POST", `/api/events/${head}/repeat`, { repeat: { kind: "day", every: 1, count: 8 } })).status, 200);
      const series = async () => (await store.allEvents(u.id)).filter((x) => x.id === head || x.series === head);
      const s0 = await series();
      assert.equal(s0.length, 8);
      const ahead = s0.filter((x) => x.date_iso >= today);
      const mid = ahead[2];

      // Лист открывают по одному занятию: повтор берётся у первого плана серии.
      const info = (await call("GET", `/api/events/${mid.id}`)).json;
      assert.deepEqual(info.head, { id: head, date_iso: start, status: "active", start });
      assert.deepEqual(info.spec, { kind: "day", every: 1, count: 8 });
      assert.equal(info.ahead, ahead.length);
      assert.equal((await call("GET", `/api/events/999999`)).status, 404);

      // Одно занятие отметили «состоялся» в виджете раньше, чем на сайте правят серию.
      await call("POST", `/api/events/${ahead[1].id}`, { status: "done" });

      // Правка всей серии: название, время, напоминание — у занятий впереди и у первого плана; прошедшие копии — как были.
      const v0 = (await call("GET", "/api/sync")).json.v;
      const ed = await call("POST", `/api/events/${mid.id}/series`, { title: "Утренняя зарядка", time: "07:30", end_time: "08:00", remind: "0", if_active: true });
      assert.equal(ed.status, 200);
      assert.equal(ed.json.changed, ahead.length - 1);
      assert.notEqual((await call("GET", "/api/sync")).json.v, v0, "правка серии не сменила версию синхронизации");
      const s1 = new Map((await series()).map((x) => [x.id, x]));
      for (const x of ahead) {
        const y = s1.get(x.id)!;
        if (x.id === ahead[1].id) assert.deepEqual([y.title, y.time, y.status], ["Зарядка", "08:00", "done"], "отмеченное в другом месте не переписано");
        else assert.deepEqual([y.title, y.time, y.end_time, y.remind], ["Утренняя зарядка", "07:30", "08:00", "0"]);
      }
      assert.equal(s1.get(s0[1].id)!.title, "Зарядка", "прошедшее занятие — история, не меняется");
      // Первое занятие прошло — история, как было; правка ушла в шаблон серии, с которого раскладываются копии.
      assert.deepEqual([s1.get(head)!.title, s1.get(head)!.time], ["Зарядка", "08:00"], "прошедшее первое занятие не переписано");
      assert.deepEqual(
        (({ title, time, end_time, remind }) => ({ title, time, end_time, remind }))(seriesTemplate(s1.get(head)!)),
        { title: "Утренняя зарядка", time: "07:30", end_time: "08:00", remind: "0" }, "шаблон серии — по правке");
      // «Отменить» возвращает всё.
      await call("POST", "/api/undo", { messageId: ed.json.undo });
      for (const x of await series()) assert.equal(x.title, "Зарядка");
      assert.equal(seriesTemplate((await store.event(head))!).title, "Зарядка", "шаблон тоже вернулся");

      // Удаление всей серии: занятия впереди — в корзину, повтор снят, новые копии не раскладываются.
      const del = await call("POST", `/api/events/${mid.id}/series`, { status: "deleted", if_active: true });
      assert.equal(del.status, 200);
      const s2 = new Map((await series()).map((x) => [x.id, x]));
      for (const x of ahead) assert.equal(s2.get(x.id)!.status, x.id === ahead[1].id ? "done" : "deleted");
      assert.equal(s2.get(s0[0].id)!.status, "active", "прошедшее не удаляется");
      assert.equal(s2.get(head)!.repeat, "");
      for (const x of ahead) assert.equal((await store.pendingReminders("event", x.id)).length, 0, "напоминания убранных сняты");
      assert.deepEqual(await extendSeries(store, u, s2.get(head)!, today), [], "серия больше не раскладывается");
      assert.ok(((await call("GET", "/api/trash")).json.events as unknown as { id: number }[]).some((x) => x.id === mid.id), "убранное — в корзине");

      // Старые копии в других местах не воскрешают серию: «Состоялся» из виджета, лист сайта с if_active, повтор по убранному.
      const last = ahead.at(-1)!.id;
      assert.equal((await call("POST", `/api/events/${last}`, { status: "done" })).status, 409);
      assert.equal((await call("POST", `/api/events/${last}`, { title: "x", if_active: true })).status, 409);
      assert.equal((await call("POST", `/api/events/${last}/repeat`, { repeat: { kind: "day", every: 1 } })).status, 409);
      assert.equal((await call("POST", `/api/events/${last}/series`, { status: "deleted", if_active: true })).status, 409);
      assert.equal((await store.event(last))!.status, "deleted");

      // «Отменить» удаление: занятия снова в планах, повтор вернулся.
      await call("POST", "/api/undo", { messageId: del.json.undo });
      const s3 = new Map((await series()).map((x) => [x.id, x]));
      for (const x of ahead) assert.equal(s3.get(x.id)!.status, x.id === ahead[1].id ? "done" : "active");
      assert.notEqual(s3.get(head)!.repeat, "");

      // Серия без повтора (сняли) — «Вся серия» отвечает 409, правки нет; удаление с правкой вместе — 400.
      await call("POST", `/api/events/${head}/repeat`, { repeat: null });
      assert.equal((await call("POST", `/api/events/${s0[0].id}/series`, { title: "y" })).status, 409);
      assert.equal((await call("POST", `/api/events/${mid.id}/series`, { status: "deleted", title: "y" })).status, 400);
    } finally {
      await close();
    }
  });
}

// Ревью листа плана (05.12.2026): первое занятие серии — ещё и шаблон, с которого раскладываются копии (repeat.ts seriesTemplate).
for (const [name, open] of Object.entries(BACKENDS)) {
  test(`${name}: «Только это занятие» у первого плана серии не меняет копии, разложенные позже (и при смене дня)`, async () => {
    const { store, u, call, today, close } = await setup(open);
    try {
      const of = async (head: number) => (await store.allEvents(u.id)).filter((x) => x.series === head);
      // Каждый день без конца: переименовали и перенесли на другое время только первое занятие.
      const a = (await call("POST", "/api/events", { title: "Бассейн", date: today, time: "15:00", repeat: { kind: "day", every: 1 }, remind: "15" })).json;
      const one = await call("POST", `/api/events/${a.id}`, { title: "Только сегодня", time: "18:00", remind: "60", if_active: true });
      assert.equal(one.status, 200);
      assert.equal(one.json.title, "Только сегодня");
      const before = new Set((await of(a.id)).map((x) => x.id));
      const made = await extendSeries(store, u, (await store.event(a.id))!, addDays(today, 10));
      assert.ok(made.length > 0, "серия досоздаётся дальше");
      const fresh = (await of(a.id)).filter((x) => !before.has(x.id));
      assert.equal(fresh.length, made.length);
      for (const x of fresh) assert.deepEqual([x.title, x.time, x.remind], ["Бассейн", "15:00", "15"], "копии — по прежнему шаблону");
      // GET отдаёт тот же повтор, начало сетки — прежнее.
      const info = (await call("GET", `/api/events/${a.id}`)).json as unknown as { spec: { kind: string }; head: { start: string } };
      assert.deepEqual([info.spec.kind, info.head.start], ["day", today]);
      // «Отменить» вернуло поля первого занятия; шаблон и так прежний.
      await call("POST", "/api/undo", { messageId: one.json.undo });
      assert.equal((await store.event(a.id))!.title, "Бассейн");

      // Раз в неделю: первое занятие перенесли на завтра — сетка дат осталась на том же дне недели.
      const w = (await call("POST", "/api/events", { title: "Йога", date: today, time: "09:00", repeat: { kind: "week", every: 1, days: [] } })).json;
      assert.equal((await call("POST", `/api/events/${w.id}`, { date: addDays(today, 1), if_active: true })).status, 200);
      const wMade = await extendSeries(store, u, (await store.event(w.id))!, addDays(today, 30));
      assert.ok(wMade.length > 0);
      const dow = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
      for (const d of wMade) assert.equal(dow(d), dow(today), `копия ${d} не на дне недели серии`);
      for (const x of await of(w.id)) assert.equal(x.title, "Йога");

      // Повтор меняют с самого первого плана после такой правки — новая серия берёт шаблон, а не поля одного занятия.
      assert.equal((await call("POST", `/api/events/${a.id}`, { title: "Только сегодня", if_active: true })).status, 200);
      assert.equal((await call("POST", `/api/events/${a.id}/repeat`, { repeat: { kind: "day", every: 2 } })).status, 200);
      for (const x of await of(a.id)) if (x.status === "active") assert.equal(x.title, "Бассейн");
    } finally {
      await close();
    }
  });

  test(`${name}: «Вся серия» не переписывает прошедшее отмеченное первое занятие; копии, разложенные позже, — по правке`, async () => {
    const { store, u, call, today, close } = await setup(open);
    try {
      const start = addDays(today, -2);
      const h = (await call("POST", "/api/events", { title: "Бег", date: start, time: "06:00", repeat: { kind: "day", every: 1 } })).json;
      assert.equal((await call("POST", `/api/events/${h.id}`, { status: "done" })).status, 200);
      const tomorrow = (await store.allEvents(u.id)).find((x) => x.series === h.id && x.date_iso === addDays(today, 1))!;
      const all = await call("POST", `/api/events/${tomorrow.id}/series`, { title: "Новая", time: "07:00", if_active: true });
      assert.equal(all.status, 200);
      const head = (await store.event(h.id))!;
      assert.deepEqual([head.status, head.date_iso, head.title, head.time], ["done", start, "Бег", "06:00"], "история не переписана");
      const later = addDays(today, 70);
      await extendSeries(store, u, head, addDays(today, 20));
      const far = (await store.allEvents(u.id)).filter((x) => x.series === h.id && x.date_iso > addDays(today, 56));
      assert.ok(far.length > 0 && far.every((x) => x.title === "Новая" && x.time === "07:00"), "копии, разложенные позже, — по правке");
      // «Отменить» правку серии: шаблон прежний — следующие копии снова «Бег».
      await call("POST", "/api/undo", { messageId: all.json.undo });
      await extendSeries(store, u, (await store.event(h.id))!, addDays(later, 10));
      const after = (await store.allEvents(u.id)).filter((x) => x.series === h.id && x.date_iso > addDays(today, 76));
      assert.ok(after.length > 0 && after.every((x) => x.title === "Бег" && x.time === "06:00"));
    } finally {
      await close();
    }
  });

  test(`${name}: повтор сменили в другом месте, потом «Отменить» правку «Вся серия» — старая серия не оживает`, async () => {
    const { store, u, call, today, close } = await setup(open);
    try {
      const h = (await call("POST", "/api/events", { title: "Бег", date: addDays(today, -1), time: "06:00", repeat: { kind: "day", every: 1 } })).json;
      const copy = (n: number) => (store.allEvents(u.id)).then((l) => l.find((x) => x.series === h.id && x.date_iso === addDays(today, n))!);
      const all = await call("POST", `/api/events/${(await copy(1)).id}/series`, { title: "Новая", if_active: true });
      assert.equal(all.status, 200);
      const moved = await copy(3);
      assert.equal((await call("POST", `/api/events/${moved.id}/repeat`, { repeat: { kind: "day", every: 1 } })).status, 200);
      assert.equal((await store.event(h.id))!.repeat, "", "старое начало больше не продолжает серию");
      await call("POST", "/api/undo", { messageId: all.json.undo });
      const old = (await store.event(h.id))!;
      assert.equal(old.repeat, "", "«Отменить» не вернула старый повтор");
      assert.deepEqual(await extendSeries(store, u, old, addDays(today, 1)), []);
      const day = addDays(today, 57);
      await extendSeries(store, u, (await store.event(moved.id))!, addDays(today, 5));
      const onDay = (await store.allEvents(u.id)).filter((x) => x.date_iso === day && x.status === "active");
      assert.equal(onDay.length, 1, "на один день — одно занятие");

      // Удаление серии и повтор, поставленный самому первому плану после этого, — «Отменить» удаление не затирает новый повтор.
      const g = (await call("POST", "/api/events", { title: "Йога", date: today, time: "09:00", repeat: { kind: "day", every: 1 } })).json;
      const del = await call("POST", `/api/events/${g.id}/series`, { status: "deleted", if_active: true });
      assert.equal(del.status, 200);
      await store.updateEvent(g.id, { status: "active" });
      assert.equal((await call("POST", `/api/events/${g.id}/repeat`, { repeat: { kind: "week", every: 1, days: [] } })).status, 200);
      const now = (await store.event(g.id))!.repeat;
      await call("POST", "/api/undo", { messageId: del.json.undo });
      assert.equal((await store.event(g.id))!.repeat, now, "новый повтор остался");
    } finally {
      await close();
    }
  });
}
