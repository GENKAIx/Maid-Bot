import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Store, type HabitRow } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { dueOn, everyText, habitsLater, scheduleText } from "../src/habits.ts";
import type { LlmCall } from "../src/llm.ts";
import { Pipeline } from "../src/pipeline.ts";
import { habitScheduleOf } from "../src/repeat.ts";
import { zonedToUtc } from "../src/time.ts";

// Привычка по циклу (шаг 50, 03.12.2026): «через день», «каждые 3 дня» — от дня начала (или от дня, когда цикл поставили),
// а не только по дням недели. Владелец: «чтобы она могла ставить привычку не только по дням недели, но и через день».

const TZ = "Europe/Moscow";
const AT = zonedToUtc("2026-12-03", "10:00", TZ);
const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};
const row = (p: Partial<HabitRow>): HabitRow =>
  ({ id: 1, user_id: 1, title: "x", days: "1234567", times: "[]", start_date: "2026-12-03", end_date: null, status: "active", message_id: null, ...p });

test("dueOn: через день от начала — 3, 5, 7; каждые 3 дня; every_from сдвигает цикл; до начала — нет", () => {
  const h = row({ every: 2 });
  assert.deepEqual(["2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07"].map((d) => dueOn(h, d)), [true, false, true, false, true]);
  assert.equal(dueOn(h, "2026-12-01"), false, "до начала привычки");
  const three = row({ every: 3 });
  assert.deepEqual(["2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"].map((d) => dueOn(three, d)), [true, false, false, true]);
  // Цикл поставили 4-го у привычки с 1 декабря: 4, 6 … и назад тем же шагом — 2.
  const moved = row({ every: 2, start_date: "2026-12-01", every_from: "2026-12-04" });
  assert.deepEqual(["2026-12-01", "2026-12-02", "2026-12-04", "2026-12-05", "2026-12-06"].map((d) => dueOn(moved, d)), [false, true, true, false, true]);
  // every 1 — по дням недели, как было.
  assert.equal(dueOn(row({ days: "1" }), "2026-12-07"), true);
  assert.equal(dueOn(row({ days: "1" }), "2026-12-08"), false);
});

test("everyText и scheduleText: через день, каждые 3 дня, каждые 5 дней, каждый 21 день", () => {
  assert.equal(everyText(2), "через день");
  assert.equal(everyText(3), "каждые 3 дня");
  assert.equal(everyText(5), "каждые 5 дней");
  assert.equal(everyText(21), "каждый 21 день");
  assert.equal(scheduleText({ days: "1234567", every: 2, start_date: "2026-12-03", end_date: null }), "через день");
  assert.equal(scheduleText({ days: "135", start_date: "2026-12-03", end_date: null }), "пн, ср, пт");
});

test("повтор плана «каждые 2 дня» → привычка циклом; раз в месяц — нет", () => {
  assert.deepEqual(habitScheduleOf({ kind: "day", every: 2 }), { days: "1234567", every: 2 });
  assert.deepEqual(habitScheduleOf({ kind: "week", every: 1, days: [1, 3] }), { days: "13", every: 1 });
  assert.equal(habitScheduleOf({ kind: "month", every: 1 }), null);
});

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: «пылесосить через день» — привычка циклом; потом «по пн и чт» и обратно «через день»; отмена возвращает как было`, async () => {
    const store = await open();
    const u = await store.ensureUser("100", "Тест", TZ);
    const answers: unknown[] = [
      { habits: [{ title: "Пылесосить", days: "1234567", times: [], every_days: 2 }], summary: "s" },
      { edits: [{ action: "schedule", kind: "habit", id: 1, new_days: "14" }], summary: "s" },
      { edits: [{ action: "schedule", kind: "habit", id: 1, new_every_days: 3 }], summary: "s" },
    ];
    const llm: LlmCall = async () => JSON.stringify(answers.shift() ?? {});
    const pipe = new Pipeline(store, llm);
    const say = (text: string, id: string, at = AT) => pipe.handle({ user: u, source: "telegram", sourceId: id, text, at });

    const r1 = await say("пылесосить через день", "1");
    let h = (await store.allHabits(u.id))[0];
    assert.equal(h.every, 2);
    assert.equal(h.days, "1234567");
    assert.ok(r1.changes?.some((c) => c.kind === "habit" && /через день/.test(c.detail ?? "")), "в карточке — «через день»");
    assert.equal(dueOn(h, "2026-12-05"), true);
    assert.equal(dueOn(h, "2026-12-04"), false);

    await say("пылесосить по пн и чт", "2");
    h = (await store.habit(h.id))!;
    assert.equal(h.every, 1);
    assert.equal(h.days, "14");

    // Через два дня — «каждые 3 дня»: цикл считается с 5 декабря, начало привычки не меняется.
    const r3 = await say("пылесосить каждые 3 дня", "3", zonedToUtc("2026-12-05", "10:00", TZ));
    h = (await store.habit(h.id))!;
    assert.equal(h.every, 3);
    assert.equal(h.every_from, "2026-12-05");
    assert.equal(h.start_date, "2026-12-03");
    assert.match(r3.text, /каждые 3 дня/);
    assert.equal(dueOn(h, "2026-12-08"), true);
    assert.equal(dueOn(h, "2026-12-06"), false);
    // Не её день — в «Привычки» внизу с датой следующего раза.
    const later = await habitsLater(store, u, "2026-12-06");
    assert.equal(later.find((x) => x.id === h.id)?.next, "2026-12-08");

    await pipe.undo(u);
    h = (await store.habit(h.id))!;
    assert.equal(h.every, 1, "отмена вернула пн и чт");
    assert.equal(h.days, "14");
  });
}
