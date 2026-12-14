import assert from "node:assert/strict";
import { test } from "node:test";
import { dayClock, dayLine, dayTitle, slotInfo } from "../src/todayline";
import type { EventRow } from "../src/types";

const event = (id: number, time: string | null, end_time: string | null = null, status = "active"): EventRow =>
  ({ id, title: `План ${id}`, time, end_time, status, date_iso: "2026-12-14", details: "" });

test("шкала дня: часы профиля и переход через полночь", () => {
  const now = new Date("2026-12-13T21:24:00.000Z");
  assert.deepEqual(dayClock(now, "Europe/Moscow"), { day: "2026-12-14", minute: 24 });
  assert.deepEqual(dayClock(now, "UTC"), { day: "2026-12-13", minute: 1284 });
  assert.deepEqual(dayTitle("2026-12-14"), { date: "14 декабря", weekday: "Понедельник" });
});

test("шкала: один отсчёт в шапке и в окне, активные планы без часа вне шкалы", () => {
  const rows = [event(1, "20:00", "20:30"), event(2, "14:00", "16:00"), event(3, null), event(4, "18:25", null, "done")];
  const line = dayLine(rows, 1100);
  assert.equal(line.caption, "Через 1 ч 40 мин · План 1");
  assert.equal(line.gap, 100);
  assert.equal(slotInfo(line.past[0]), "2 ч");
  assert.equal(line.untimed[0].id, 3);
  assert.equal(line.future.length, 1);
  const after = dayLine([{ ...rows[0], status: "cancelled" }, { ...rows[1], time: "21:15", end_time: null }], 1100);
  assert.equal(after.gap, 175);
  assert.equal(slotInfo(after.future[0]), "");
  assert.equal(dayLine([], 1100).gap, null);
});

test("шкала: в момент начала и при наложении планов нет ложного свободного окна", () => {
  const rows = [event(1, "09:30", "11:00"), event(2, "10:00", "12:00"), event(3, "14:40")];
  const line = dayLine(rows, 600);
  assert.equal(line.current.length, 2);
  assert.equal(line.gap, null);
  assert.equal(dayLine(rows, 660).current[0].event.id, 2);
  assert.equal(dayLine(rows, 720).gap, 160);
  assert.equal(dayLine(rows, 880).current.length, 1);
});

test("шкала: ночной план действует до утра, имеет реальную длительность и уходит после завершения", () => {
  const night = event(1, "22:30", "01:00");
  const late = dayLine([night], 1380);
  assert.equal(slotInfo(late.current[0]), "2 ч 30 мин");
  const morning = dayLine([event(2, "02:00")], 30, [night]);
  assert.equal(morning.gap, null);
  assert.equal(slotInfo(morning.current[0]), "Со вчера до 01:00");
  assert.equal(dayLine([event(2, "02:00")], 60, [night]).gap, 60);
});
