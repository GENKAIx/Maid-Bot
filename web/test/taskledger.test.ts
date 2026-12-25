import assert from "node:assert/strict";
import { test } from "node:test";
import { changeEntry, dateLabel, ledgerRows, urgency, type Entry } from "../src/taskledger.ts";

const today = "2027-01-01";
const task: Entry = { id: 8, group_id: null, kind: "task", status: "open", due: "2026-12-31", time: null, end_time: null, title: "Ёлка", done_at: null, done_day: null };
const plan: Entry = { ...task, kind: "plan", status: "active", group_id: 1, due: "2026-12-09", time: "09:00", end_time: "10:00" };

test("Срок и вид дела в общей истории, совпадающие номера и переход года", () => {
  const data = { today, rows: [task, plan, { ...task, id: 4, due: null }, { ...plan, id: 1, due: today },
    { ...plan, id: 2, status: "done" as const, done_day: today }] };
  const result = ledgerRows(data, "late", "", "", "");
  assert.deepEqual(result.counts, { open: 4, done: 1, late: 2 });
  assert.deepEqual(result.sections.get("late"), [plan]);
  assert.deepEqual(result.sections.get("yesterday"), [task]);
  assert.equal(ledgerRows(data, "late", "0", "task", "елка").sections.size, 1);
  assert.equal(ledgerRows(data, "late", "1", "task", "").sections.size, 0);
  assert.equal(urgency("2027-01-02", today), "near");
  assert.equal(urgency("2027-01-03", today), "");
  assert.equal(dateLabel(task.due!, today), "Вчера");
  assert.equal(dateLabel(plan.due!, today), "9 дек 2026");
});

test("Отмечаем в выбранный день без смены срока и переносим план без потери интервала", () => {
  const a = changeEntry(task, "done", today);
  assert.equal(a.path, "/api/tasks/8");
  assert.deepEqual(a.body, { status: "done", done_day: today, if_stamp: null, if_due: task.due, if_status: "open" });
  const b = changeEntry(plan, "move", today);
  assert.equal(b.path, "/api/events/8");
  assert.deepEqual(b.body, { if_active: true, if_stamp: null, if_slot: { date_iso: plan.due, time: plan.time, end_time: plan.end_time }, date: today });
});
