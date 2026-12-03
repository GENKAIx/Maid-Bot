import assert from "node:assert/strict";
import { test } from "node:test";
import { todayJson } from "../src/api.ts";
import { Store } from "../src/db.ts";
import { habitsLater } from "../src/habits.ts";
import { zonedToUtc } from "../src/time.ts";

// Решение 58 (03.12.2026): привычки не своего дня — в /api/today habits_later с ближайшим днём; виджет ставит их внизу бледными.

test("habitsLater: «пн ср пт» в чт — next пт; ежедневная и законченная — нет; ещё не началась — с первого дня", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", "Europe/Moscow");
  const add = (title: string, days: string, start = "2026-11-01", end: string | null = null) =>
    store.addHabit({ user_id: u.id, title, days, times: JSON.stringify(title === "Бег" ? ["07:30"] : []), start_date: start, end_date: end, message_id: null, per_day: 1 });
  await add("Бег", "135");
  await add("Вода", "1234567");
  await add("Йога", "26");
  await add("Бассейн", "1234567", "2026-12-12");
  await add("Курс", "4", "2026-11-01", "2026-12-01"); // кончился
  const done = await add("Чтение", "1");
  await store.updateHabit(done, { finished_at: new Date().toISOString() }, "2026-12-03");
  const day = "2026-12-03"; // чт
  const got = await habitsLater(store, u, day);
  assert.deepEqual(got.map((h) => [h.title, h.next]), [["Бег", "2026-12-04"], ["Йога", "2026-12-05"], ["Бассейн", "2026-12-12"]]);
  assert.deepEqual(got[0].times, ["07:30"]);
  const t = await todayJson(store, u, zonedToUtc(day, "12:00", "Europe/Moscow"));
  assert.deepEqual(t.habits_later.map((h) => h.title), ["Бег", "Йога", "Бассейн"]);
  assert.ok(!t.habits.some((h) => h.title === "Бег"), "сегодня не её день — в habits её нет");
});
