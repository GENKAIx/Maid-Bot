import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { Pipeline } from "../src/pipeline.ts";
import { extendSeries, seriesTemplate, setRepeat } from "../src/repeat.ts";
import { addDays, dayKey } from "../src/time.ts";
import { moveToTomorrow } from "../src/weather.ts";

// Решение 68 (05.12.2026, владелец): правка первого занятия серии словами в чате (переименовать, перенести, отменить, поправка
// к ответу) меняет «только занятие» — как мышью на сайте и в виджете (repeat.ts freezeTemplate). Копии, разложенные позже, и
// сетка дат — по прежнему шаблону. На SQLite и на Postgres (PGlite); LLM — заготовки, без сети.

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
  const answers: unknown[] = [];
  const pipe = new Pipeline(store, async () => JSON.stringify(answers.shift() ?? {}));
  let n = 0;
  /** Сообщение в чат; answer — что «ответит» разбор. */
  const say = (answer: unknown, text = "поправь") => {
    answers.push(answer);
    return pipe.handle({ user: u, source: "telegram", sourceId: String(++n), text, at: new Date() });
  };
  const today = dayKey(new Date(), TZ);
  /** Серия: первый план и повтор (как окно «Повторять…»). */
  const series = async (title: string, time: string, spec: Parameters<typeof setRepeat>[3]) => {
    const id = await store.addEvent({ user_id: u.id, title, date_iso: today, time, end_time: null, details: "", domain: "life", message_id: null, remind: "15" });
    await setRepeat(store, u, (await store.event(id))!, spec, today);
    return id;
  };
  const copies = async (head: number) => (await store.allEvents(u.id)).filter((x) => x.series === head);
  return { store, u, pipe, say, answers, today, series, copies };
}

const dow = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();

for (const [name, open] of Object.entries(BACKENDS)) {
  test(`${name}: переименовали и перенесли время первого плана словами — копии, разложенные позже, по прежнему шаблону; «Отменить»`, async () => {
    const { store, u, pipe, say, today, series, copies } = await setup(open);
    try {
      const head = await series("Бассейн", "15:00", { kind: "day", every: 1 });
      const r1 = await say({ edits: [{ action: "rename", kind: "event", id: head, new_title: "Только сегодня" }], summary: "s" });
      assert.match(r1.text, /переименовано/);
      const r2 = await say({ edits: [{ action: "move", kind: "event", id: head, new_time: "18:00" }], summary: "s" });
      assert.match(r2.text, /перенесено/);
      const h = (await store.event(head))!;
      assert.deepEqual([h.title, h.time, h.date_iso], ["Только сегодня", "18:00", today], "само занятие поправлено");
      assert.deepEqual((({ from, title, time, remind }) => ({ from, title, time, remind }))(seriesTemplate(h)),
        { from: today, title: "Бассейн", time: "15:00", remind: "15" }, "шаблон — прежние поля");

      const before = new Set((await copies(head)).map((x) => x.id));
      const made = await extendSeries(store, u, h, addDays(today, 10));
      assert.ok(made.length > 0, "серия досоздаётся дальше");
      const fresh = (await copies(head)).filter((x) => !before.has(x.id));
      assert.equal(fresh.length, made.length);
      for (const x of fresh) assert.deepEqual([x.title, x.time, x.remind], ["Бассейн", "15:00", "15"], "копии — по прежнему шаблону");
      for (const x of await copies(head)) assert.equal(x.title, "Бассейн", "уже разложенные копии не тронуты");

      // «Отменить» обе правки: занятие снова как шаблон, шаблон прежний, серия раскладывается так же.
      await pipe.undo(u, r2.messageId);
      await pipe.undo(u, r1.messageId);
      const back = (await store.event(head))!;
      assert.deepEqual([back.title, back.time, back.status], ["Бассейн", "15:00", "active"]);
      assert.deepEqual([seriesTemplate(back).title, seriesTemplate(back).time], ["Бассейн", "15:00"]);
      const more = await extendSeries(store, u, back, addDays(today, 20));
      assert.ok(more.length > 0);
      for (const x of (await copies(head)).filter((c) => more.includes(c.date_iso))) assert.deepEqual([x.title, x.time], ["Бассейн", "15:00"]);
    } finally {
      await store.close();
    }
  });

  test(`${name}: первое занятие недельной серии перенесли на другой день словами и кнопкой «Перенести на завтра» — сетка не сдвинулась`, async () => {
    const { store, u, pipe, say, today, series, copies } = await setup(open);
    try {
      const head = await series("Йога", "09:00", { kind: "week", every: 1, days: [] });
      const r = await say({ edits: [{ action: "move", kind: "event", id: head, new_date: addDays(today, 2) }], summary: "s" });
      assert.equal((await store.event(head))!.date_iso, addDays(today, 2));
      const made = await extendSeries(store, u, (await store.event(head))!, addDays(today, 30));
      assert.ok(made.length > 0);
      for (const d of made) assert.equal(dow(d), dow(today), `копия ${d} не на дне недели серии`);
      assert.equal(seriesTemplate((await store.event(head))!).from, today, "начало сетки — прежнее");
      await pipe.undo(u, r.messageId);
      assert.equal((await store.event(head))!.date_iso, today, "«Отменить» вернула день");
      assert.equal(seriesTemplate((await store.event(head))!).from, today);

      // Кнопка в метель — то же правило.
      const g = await series("Прогулка", "12:00", { kind: "week", every: 1, days: [] });
      assert.ok(await moveToTomorrow(store, u, g, false));
      const gMade = await extendSeries(store, u, (await store.event(g))!, addDays(today, 30));
      assert.ok(gMade.length > 0);
      for (const d of gMade) assert.equal(dow(d), dow(today));
      for (const x of await copies(g)) assert.equal(x.title, "Прогулка");
    } finally {
      await store.close();
    }
  });

  test(`${name}: убрали первое занятие словами или поправкой к ответу — серия не обрывается, копии как были; «Отменить» возвращает`, async () => {
    const { store, u, pipe, say, answers, today, copies } = await setup(open);
    try {
      // План записан ответом в чате, потом ему поставили повтор; поправка «не надо» убирает только это занятие.
      const r = await say({ events: [{ title: "Зарядка", date_iso: today, time: "07:00" }], summary: "s" }, "сегодня в 7 зарядка");
      const head = r.changes!.find((c) => c.ref?.tbl === "events")!.ref!.id;
      await setRepeat(store, u, (await store.event(head))!, { kind: "day", every: 1 }, today);
      const laid = (await copies(head)).map((x) => [x.id, x.title, x.time, x.status]);
      answers.push({ remove: ["r1"], reply: "Убрала.", emotion: "neutral" });
      assert.ok(await pipe.correct(u, r.messageId, "не надо", { sourceId: "c1", at: new Date() }));
      const gone = (await store.event(head))!;
      assert.equal(gone.status, "cancelled", "первое занятие — отменено, а не удалено (удалённое обрывает серию)");
      assert.equal(seriesTemplate(gone).title, "Зарядка");
      assert.deepEqual((await copies(head)).map((x) => [x.id, x.title, x.time, x.status]), laid, "копии не тронуты");
      const made = await extendSeries(store, u, gone, addDays(today, 10));
      assert.ok(made.length > 0, "серия раскладывается дальше");
      for (const x of (await copies(head)).filter((c) => made.includes(c.date_iso))) assert.deepEqual([x.title, x.time], ["Зарядка", "07:00"]);
      await pipe.undo(u, r.messageId);
      // «Отменить» ответа убирает и сам план (он записан этим ответом) — как у любого ответа.
      assert.equal((await store.event(head))!.status, "deleted");

      // «Отмени бассейн сегодня» словами — только это занятие; «Отменить» возвращает его.
      const b = await store.addEvent({ user_id: u.id, title: "Бассейн", date_iso: today, time: "15:00", end_time: null, details: "", domain: "life", message_id: null });
      await setRepeat(store, u, (await store.event(b))!, { kind: "day", every: 1 }, today);
      const x = await say({ edits: [{ action: "cancel", kind: "event", id: b }], summary: "s" });
      assert.equal((await store.event(b))!.status, "cancelled");
      const more = await extendSeries(store, u, (await store.event(b))!, addDays(today, 10));
      assert.ok(more.length > 0, "отменённое первое занятие серию не обрывает");
      for (const c of await copies(b)) assert.equal(c.status, "active");
      await pipe.undo(u, x.messageId);
      assert.equal((await store.event(b))!.status, "active");
    } finally {
      await store.close();
    }
  });
}
