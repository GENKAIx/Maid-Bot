import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { test } from "node:test";
import { todayJson } from "../src/api.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { LIST_WAKE } from "../src/pipeline.ts";
import { TASK_WAKE, dueLabel, rankTasks, taskOrder, wakeWhen } from "../src/taskorder.ts";
import { addDays, dayKey } from "../src/time.ts";

// Порядок задач и подписи — готовыми в /api/today (ревью К-05, шаг 2, 05.12.2026; каталог 01, «Одни правила в трёх частях»):
// rank — место в списке, due_text — метка срока, wake_text — «через N дней», task_wake — «просыпается за N дней». Сайт и виджет
// берут их отсюда; их собственные копии правил сверяет с этим файлом web/test/same-rules.test.ts.

const t = (id: number, due_date: string | null = null, pos: number | null = null) => ({ id, due_date, pos });

test("порядок: просроченные (старые первыми), сегодня, дальше новые сверху; расставленные — ниже, по pos", () => {
  const day = "2026-11-15";
  const list = [t(1), t(2, "2026-11-20"), t(3, "2026-11-10"), t(4, "2026-11-15"), t(5), t(7, "2026-11-12"), t(8, "2026-11-22")];
  assert.deepEqual(taskOrder(list, day).map((x) => x.id), [3, 7, 4, 8, 5, 2, 1]);
  const placed = [t(1, null, 2), t(2), t(3, "2026-11-01", 1), t(4, "2026-11-15"), t(6, null, 2)];
  assert.deepEqual(taskOrder(placed, day).map((x) => x.id), [4, 2, 3, 6, 1]);
  assert.deepEqual(taskOrder([], day), []);
});

test("подписи: метка срока и «через N дней»", () => {
  const day = "2026-12-05"; // суббота
  assert.deepEqual(["2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-11", "2026-12-12", "2027-01-02", "2026-11-01"]
    .map((d) => dueLabel(d, day)), ["позавчера", "вчера", "сегодня", "завтра", "пн", "пт", "12 дек", "2 янв", "1 нояб"]);
  assert.deepEqual(["2026-12-01", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-12", "2026-12-26"].map((d) => wakeWhen(d, day)),
    ["сегодня", "сегодня", "завтра", "через 2 дня", "через 7 дней", "через 21 день"]);
  // Стык месяцев разной длины: 5 дек → 1 фев — 58 дней (time.ts daysBetween дал бы 55).
  assert.equal(wakeWhen("2027-02-01", day), "через 58 дней");
  assert.equal(dueLabel("2026-03-02", "2026-02-27"), "пн", "через 3 дня после 27 февраля — понедельник");
  assert.equal(TASK_WAKE, LIST_WAKE, "одно число с решением 57");
});

test("rankTasks: прежний порядок строк, место и подписи у каждой", () => {
  const r = rankTasks([t(1), t(2, "2026-11-14"), t(3, "2026-11-15")], "2026-11-15");
  assert.deepEqual(r.map((x) => [x.id, x.rank, x.due_text, x.wake_text]),
    [[1, 2, null, null], [2, 0, "вчера", "сегодня"], [3, 1, "сегодня", "сегодня"]]);
});

const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

for (const [name, open] of Object.entries(BACKENDS)) {
  test(`/api/today: место задач и подписи готовыми, после перестановки и отметки — новые (${name})`, async () => {
    const store = await open();
    try {
      const u = await store.ensureUser("910", "Т", "Europe/Moscow");
      const now = new Date();
      const today = dayKey(now, u.tz);
      const add = (title: string, due_date: string | null) =>
        store.addTask({ user_id: u.id, title, priority: "normal", category: "", due_date, notes: "", message_id: null });
      const a = await add("Без срока", null);
      const b = await add("Вчерашняя", addDays(today, -1));
      const c = await add("Сегодня", today);
      const d = await add("Через 10 дней", addDays(today, 10));
      const ranked = async () => {
        const j = await todayJson(store, u, now);
        assert.equal(j.task_wake, 7);
        return [...j.tasks].sort((x, y) => x.rank - y.rank);
      };
      let list = await ranked();
      assert.deepEqual(list.map((x) => x.id), [b, c, d, a]);
      assert.deepEqual(list.map((x) => x.rank), [0, 1, 2, 3]);
      assert.deepEqual(list.map((x) => x.due_text), ["вчера", "сегодня", dueLabel(addDays(today, 10), today), null]);
      assert.equal(list[2].wake_text, "через 10 дней");

      // Переставили в виджете (POST /api/tasks/order) — сервер отдаёт новый порядок; отметили «в другом месте» — строки нет,
      // места остальных идут подряд.
      await store.orderTasks(u.id, [a, d, c, b]);
      list = await ranked();
      assert.deepEqual(list.map((x) => x.id), [a, d, c, b]);
      await store.updateTask(c, { status: "done" });
      list = await ranked();
      assert.deepEqual(list.map((x) => [x.id, x.rank]), [[a, 0], [d, 1], [b, 2]]);
    } finally {
      await store.close?.();
    }
  });
}
