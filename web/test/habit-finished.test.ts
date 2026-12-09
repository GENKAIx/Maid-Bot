import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { backText, cellTitle, finishEffects, finishedSummary, habitPlace, markTip } from "../src/habitview.ts";

// Страница «Привычки» (26.11.2026): время отметки в подсказке клетки и в «Сегодня», строка завершённой, «?h=» на завершённую
// (с 05.12.2026 — «История привычек», /habits/history; на странице привычек — ссылка внизу, «Удалить» и салют при «Завершить»).
// Время и день отметки уже в поясе человека — их считает сервер (at_time, at_day).

test("время отметки: сделано, пропуск, задним числом, минус в полночь", () => {
  assert.equal(markTip({ status: "done", at_time: "21:14", at_day: null }), "сделано в 21:14");
  assert.equal(markTip({ status: "skipped", at_time: "21:14", at_day: null }), "пропуск в 21:14");
  assert.equal(markTip({ status: "done", at_time: "10:02", at_day: "2026-11-26" }), "отмечено 26 ноя в 10:02");
  // Минус в полночь и пустая клетка — без времени.
  assert.equal(markTip({ status: "skipped", at_time: null, at_day: null }), "");
  assert.equal(markTip({ status: null }), "");
});

test("подсказка клетки сетки", () => {
  assert.equal(cellTitle({ day: "2026-11-26", due: true, status: "done", at_time: "21:14", at_day: null }), "2026-11-26 — сделано в 21:14");
  assert.equal(cellTitle({ day: "2026-11-25", due: true, status: "done", at_time: "10:02", at_day: "2026-11-26" }), "2026-11-25 — сделано · отмечено 26 ноя в 10:02");
  assert.equal(cellTitle({ day: "2026-11-24", due: true, status: "skipped", at_time: null, at_day: null }), "2026-11-24 — пропуск");
  assert.equal(cellTitle({ day: "2026-11-27", due: true, status: null }), "2026-11-27 — запланировано");
  assert.equal(cellTitle({ day: "2026-11-23", due: false, status: null }), "2026-11-23");
  assert.equal(cellTitle({ day: "2026-11-26", due: true, status: "done", amount: 35, unit: "стр.", at_time: "08:05", at_day: null }), "2026-11-26 — сделано в 08:05 · 35 стр.");
});

test("строка завершённой привычки", () => {
  assert.equal(finishedSummary({ start_date: "2026-10-03", end_date: "2026-11-25", done: 42, planned: 50 }), "3 окт – 25 ноя · 42 из 50 (84 %)");
  assert.equal(finishedSummary({ start_date: "2026-11-26", end_date: "2026-11-26", done: 0, planned: 0 }), "26 ноя · 0 из 0");
});

test("?h= находит привычку в сетке, в «Завершённых» или нигде", () => {
  const data = { habits: [{ id: 1 }], finished: [{ id: 7 }] } as unknown as Parameters<typeof habitPlace>[0];
  assert.equal(habitPlace(data, 1), "grid");
  assert.equal(habitPlace(data, 7), "finished");
  assert.equal(habitPlace(data, 9), null);
  assert.equal(habitPlace({ habits: [] } as unknown as Parameters<typeof habitPlace>[0], 7), null);
});

test("страница привычек: «Завершить» с салютом, «Удалить» в корзину, ссылка «История привычек», ?h= на завершённую", () => {
  const src = readFileSync(new URL("../src/screens/Habits.tsx", import.meta.url), "utf8");
  assert.match(src, /edit\(h, \{ finish: true \}, e\.currentTarget\)/);
  // «🏁» — одна иконка, а 🔔 со временем не ужимается в «🔔…» (снимок стенда 26.11.2026).
  assert.match(src, /aria-label="Завершить привычку">\s*🏁\s*</);
  // Салют — только после завершения кнопкой, которое прошло (есть undo); от самой кнопки.
  assert.match(src, /import \{ salute \} from "\.\.\/fireworks";/);
  assert.match(src, /const fx = finishEffects\("finish" in body \? "finish" : "delete", h\.title, r\);\s*if \(fx\.salute\) salute\(from\);/);
  assert.match(src, /say\(\{ text: fx\.text, \.\.\.\(fx\.undo \? \{ undo: fx\.undo \} : \{\}\) \}\)/);
  // «Удалить» — в корзину без вопроса, с «↩ Отменить».
  assert.match(src, /edit\(h, \{ status: "stopped" \}\)/);
  // Плашка — NoteBar сверху экрана (прилипает), сбой — до крестика (failNote).
  assert.match(src, /<NoteBar note=\{note\} className="hg-note note-stick-top" onUndo=\{\(id\) => void undoNote\(id, say, onChanged\)\} onClose=\{\(\) => say\(null\)\} \/>/);
  assert.match(src, /const \[note, say\] = useNote\(\);/);
  assert.match(src, /say\(failNote\("Не получилось", e\)\)/);
  assert.doesNotMatch(src, /setTimeout\(\(\) => setNote\(null\), 8000\)/);
  assert.doesNotMatch(src, /confirm\(/);
  // Карточки «Завершённые» больше нет — ссылка внизу ведёт на свою страницу.
  assert.doesNotMatch(src, /Завершённые \(/);
  assert.doesNotMatch(src, /FinishedRow|doneOpen|maid\.habitsDone|scrollDone/);
  assert.match(src, /navigate\("\/habits\/history"\)\}>История привычек\{data\.finished\?\.length \? ` \(\$\{data\.finished\.length\}\)` : ""\} →/);
  // ?h= на завершённую — на её место в истории.
  assert.match(src, /place === "finished"\) \{\s*navigate\(`\/habits\/history\?h=\$\{id\}`, true\);/);
  // «закончилась …» больше нет: такие привычки не в сетке.
  assert.doesNotMatch(src, /закончилась/);
  const today = readFileSync(new URL("../src/screens/Today.tsx", import.meta.url), "utf8");
  assert.match(today, /h\.status === "done" && h\.at_time && <span className="habit-at"/);
});

test("после «Завершить» / «Удалить» / «Вернуть»: салют только у прошедшего завершения, текст плашки, «Отменить»", () => {
  assert.deepEqual(finishEffects("finish", "Зарядка", { undo: 12 }), { salute: true, text: "«Зарядка» — в истории привычек", undo: 12 });
  // Завершение без undo (уже было завершено) — без салюта и без «Отменить».
  assert.deepEqual(finishEffects("finish", "Зарядка", { undo: null }), { salute: false, text: "«Зарядка» — в истории привычек", undo: null });
  assert.deepEqual(finishEffects("delete", "Зарядка", { undo: 5 }), { salute: false, text: "«Зарядка» — в корзине", undo: 5 });
  assert.deepEqual(finishEffects("reopen", "Зарядка", { undo: 7 }), { salute: false, text: "«Зарядка» снова идёт", undo: 7 });
});

test("вернули привычку, а группа полна (ответ с ungrouped): строка сервера — в плашке корзины, истории и листа", () => {
  const ungrouped = { id: 7, title: "Утро", text: "«Вода» — без группы: в группе „Утро“ уже 12 привычек." };
  assert.equal(backText("«Вода» — возвращено", { ungrouped }), "«Вода» — возвращено. «Вода» — без группы: в группе „Утро“ уже 12 привычек.");
  // Поля нет (обычный возврат; задачи и планы отвечают иначе или ничем) — текст как был.
  for (const r of [{}, { ungrouped: null }, { ungrouped: { text: "  " } }, null, undefined]) assert.equal(backText("«Вода» — возвращено", r), "«Вода» — возвращено");
  assert.deepEqual(finishEffects("reopen", "Вода", { undo: 7, ungrouped }), { salute: false, text: `«Вода» снова идёт. ${ungrouped.text}`, undo: 7 });
  // Экраны показывают ответ, а не глотают его.
  const src = (p: string) => readFileSync(new URL(`../src/screens/${p}`, import.meta.url), "utf8");
  assert.match(src("Trash.tsx"), /const r = await post<\{ ungrouped\?: HabitUngrouped \| HabitUngrouped\[\] \} \| null>\(call\.url, call\.body\);[\s\S]{0,300}say\(\{ text: backText\(`«\$\{title\}» — возвращено`, r\) \}\)/);
  assert.match(src("HabitHistory.tsx"), /\{ reopen: true \}\);[\s\S]{0,300}finishEffects\("reopen", f\.title, r\)/);
  assert.match(src("HabitEdit.tsx"), /onSaved\(backText\(habit \? /);
});

test("вернули группу, а места хватило не всем: ungrouped — массив, в плашке строки всех привычек", () => {
  // POST /api/habit-groups/:id {status:"active"} (server/src/api/habitgroups.ts): [{ id, title, text }] — привычки без группы.
  const line = (h: string) => `«${h}» — без группы: в группе „Утро“ уже 12 привычек.`;
  const ungrouped = [{ id: 3, title: "Вода", text: line("Вода") }, { id: 5, title: "Зарядка", text: line("Зарядка") }];
  assert.equal(backText("«Утро» — возвращено", { ungrouped }), `«Утро» — возвращено. ${line("Вода")} ${line("Зарядка")}`);
  assert.equal(backText("«Утро» — возвращено", { ungrouped: [ungrouped[0]] }), `«Утро» — возвращено. ${line("Вода")}`);
  // Пустой массив и записи без текста — как без поля.
  for (const u of [[], [{ text: " " }], [{} as { text: string }]]) assert.equal(backText("«Утро» — возвращено", { ungrouped: u }), "«Утро» — возвращено");
});
