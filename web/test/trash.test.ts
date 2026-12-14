import assert from "node:assert/strict";
import { test } from "node:test";
import { daysWord, deletedWhen, leftText, purgeBody, restoreCall, soonest, soonestText, trashDays, trashKey, trashLeft } from "../src/trash.ts";

// Корзина (web/src/trash.ts, screens/Trash.tsx; 27.11.2026 — дизайн v2): срок, подписи, самая срочная запись.

const NOW = new Date("2026-11-27T12:00:00").getTime();
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

test("корзина: день удаления по календарю, точная граница трёх суток, выбор по виду и моменту", () => {
  const task = { kind: "task", id: 1, at: ago(13) } as const;
  const note = { ...task, kind: "note" } as const;
  const rows = [task, note, { ...task, id: 2, at: ago(11) }, { ...task, id: 3, at: ago(10.99) },
    { ...task, id: 4, at: ago(13.9) }, { ...task, id: 5, at: ago(14.01) }];
  const all = trashDays(rows, 14, NOW, false);
  assert.deepEqual([all.total, all.urgentCount], [5, 4]);
  assert.deepEqual(all.groups.map(g => [g.label, g.rows.length]), [["Сегодня, 27 ноября", 1], ["Завтра, 28 ноября", 2], ["30 ноября", 2]]);
  const soon = trashDays(rows, 14, NOW, true);
  assert.equal(soon.total, 5);
  assert.deepEqual(soon.groups.flatMap(g => g.rows.map(x => x.id)), [4, 1, 1, 2]);
  assert.notEqual(trashKey(task), trashKey(note));
  assert.notEqual(trashKey(task), trashKey({ ...task, at: ago(5) }));
  assert.deepEqual(trashDays(rows, 14, NOW + 4 * 86_400_000, true).groups, []);
});

test("сколько ещё лежать: дни вверх, не меньше 1, доля срока для полоски", () => {
  assert.deepEqual(trashLeft(ago(0), 14, NOW), { n: 14, part: 1 });
  assert.equal(trashLeft(ago(13.5), 14, NOW)?.n, 1);
  assert.equal(trashLeft(ago(20), 14, NOW)?.n, 1, "просроченное — всё равно 1, сервер вот-вот сотрёт");
  assert.equal(trashLeft(ago(20), 14, NOW)?.part, 0);
  assert.equal(trashLeft(ago(7), 14, NOW)?.part, 0.5);
  assert.equal(trashLeft(null, 14, NOW), null);
});

test("подписи: склонение дней, «завтра», «в течение суток»", () => {
  assert.deepEqual([1, 2, 5, 11, 21, 22, 25, 112].map(daysWord), ["день", "дня", "дней", "дней", "день", "дня", "дней", "дней"]);
  assert.equal(leftText(1), "удалится в течение суток");
  assert.equal(leftText(2), "удалится завтра");
  assert.equal(leftText(12), "удалится через 12 дней");
  assert.equal(soonestText(2), "сотрётся уже завтра");
  assert.equal(soonestText(3), "сотрётся через 3 дня");
});

test("когда удалено: сегодня со временем, вчера, дата", () => {
  const now = new Date(NOW);
  assert.match(deletedWhen(new Date(NOW - 3_600_000).toISOString(), now), /^сегодня \d\d:\d\d$/);
  assert.equal(deletedWhen(ago(1), now), "вчера");
  assert.equal(deletedWhen(null, now), "");
});

test("Рина говорит только о записи, которой осталось 3 дня или меньше, и о самой срочной", () => {
  const items = [{ title: "Йога", at: ago(2) }, { title: "Интернет", at: ago(12.5) }, { title: "Хлеб", at: ago(11.5) }, { title: "Без даты", at: null }];
  const s = soonest(items, 14, NOW);
  assert.equal(s?.title, "Интернет");
  assert.equal(s?.n, 2);
  assert.equal(soonest([{ title: "Йога", at: ago(2) }], 14, NOW), null);
});

test("удалить навсегда и вернуть: тело и адрес по виду записи, привычки — тоже", () => {
  assert.deepEqual(purgeBody("habit", 7), { habits: [7] });
  assert.deepEqual(restoreCall("habit", 7), { url: "/api/habits/7", body: { status: "active" } });
  assert.deepEqual(purgeBody("task", 1), { tasks: [1] });
  assert.deepEqual(purgeBody("event", 2), { events: [2] });
  assert.deepEqual(purgeBody("note", 3), { notes: [3] });
  assert.deepEqual(purgeBody("date", 4), { dates: [4] });
  assert.deepEqual(restoreCall("task", 1), { url: "/api/tasks/1", body: { status: "open" } });
  assert.deepEqual(restoreCall("event", 2), { url: "/api/events/2", body: { status: "active" } });
  assert.deepEqual(restoreCall("date", 4), { url: "/api/dates/4", body: { status: "active" } });
});
