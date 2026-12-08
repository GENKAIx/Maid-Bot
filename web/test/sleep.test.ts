import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DRAG_PX, LONG_PRESS_MS, mainSeg, pressOutcome, rowAt, segRef, segText, segLabel, scaleLabels, segPieces, SLEEP_AXIS, dayShareText, hoursHead, shareHead, sharePoints, shareScale, sleepAverages, sleepDraft, sleepMoveText, sleepShare, TOUCH_SLOP_PX, type SleepDay } from "../src/sleep.tsx";

// Правка сна на шкале (web/src/sleep.tsx: SleepEditor, sleepDraft): форма открывается со временем, которое уже видно на полосе;
// у пустого дня — 23:00 и 7:00. 18.11.2026.

test("форма сна: время с полосы, у пустого дня — 23:00–07:00, ещё один сон — 14:00–16:00", () => {
  // Шкала — часы от 18:00 накануне: 7,5 — это 1:30, 16 — 10:00.
  assert.deepEqual(sleepDraft({ id: 1, text: "", hours: 8.5, a: 7.5, b: 16 }), { bed: "01:30", wake: "10:00" });
  assert.deepEqual(sleepDraft({ id: 1, text: "", hours: 7.75, a: 5.25, b: 13 }), { bed: "23:15", wake: "07:00" });
  // Отрезок без времени и новый на пустом дне — 23:00–07:00; ещё один сон к уже записанному — дневной, 14:00–16:00.
  assert.deepEqual(sleepDraft({ id: null, metric: 3, text: "", hours: 6 }), { bed: "23:00", wake: "07:00" });
  assert.deepEqual(sleepDraft(null), { bed: "23:00", wake: "07:00" });
  assert.deepEqual(sleepDraft(null, true), { bed: "14:00", wake: "16:00" });
});

// Несколько отрезков сна за день (07.12.2026): основная полоса, подписи, ссылка на отрезок, доля суток.
const night = { id: 1, text: "лёг в 1:00, встал в 9:00", hours: 8, a: 7, b: 15 };
const nap = { id: 2, text: "поспал днём", hours: 2, a: 20, b: 22 };
const bare = { id: null, metric: 9, text: "", hours: 1.5 };

test("сон отрезками: основная полоса — самая долгая, подписи, тело запроса на один отрезок", () => {
  const d: SleepDay = { day: "2026-12-05", hours: 11.5, segs: [nap, night, bare] };
  assert.equal(mainSeg(d), night);
  assert.equal(mainSeg({ day: "x", hours: 1.5, segs: [bare] }), null);
  assert.equal(segText(night), "1:00 – 9:00");
  assert.equal(segText(bare), "1,5 ч");
  assert.deepEqual(segRef(night), { id: 1 });
  assert.deepEqual(segRef(bare), { metric: 9 });
  // Среднее время отбоя и подъёма — по основной полосе: дневной сон его не сдвигает.
  assert.deepEqual(sleepAverages([d, { day: "y", hours: 8, segs: [{ ...night, a: 5, b: 13 }] }]), { bed: "0:00", wake: "8:00" });
});

test("часы сна за период: доля суток — среднее по дням с записью, делённое на 24", () => {
  const days: SleepDay[] = [{ day: "a", hours: 8, segs: [] }, { day: "b", hours: 10, segs: [] }, { day: "c", hours: 0, segs: [] }];
  const s = sleepShare(days)!;
  assert.deepEqual(s, { avg: 9, pct: 38, days: 2 });
  assert.equal(hoursHead(s), "в среднем 9 ч в сутки");
  assert.equal(shareHead(s), "в среднем 38 % суток (9 ч) · по 2 дням с записью");
  assert.equal(shareHead({ avg: 7.84, pct: 33, days: 21 }), "в среднем 33 % суток (7,8 ч) · по 21 дню с записью", "часы рядом с процентом");
  assert.equal(dayShareText({ avg: 9, pct: 38 }), "Сон за день — 9 ч, это 38 % суток.");
  assert.equal(sleepShare([]), null);
  assert.equal(sleepShare([{ day: "a", hours: 0, segs: [] }]), null);
});

test("шкала сна всегда 18:00 → 18:00: сон за краем продолжается слева той же строки; подпись — по ширине", () => {
  assert.deepEqual(SLEEP_AXIS, { lo: 0, hi: 24, ticks: [0, 3, 6, 9, 12, 15, 18, 21, 24] }, "шкала не растягивается и не сжимается");
  // 08.12.2026: «вздремнул с 17 до 20:30» — 23..26,5 от 18:00 накануне: кусок до правого края и кусок с левого.
  const nap = { id: 2, text: "", hours: 3.5, a: 23, b: 26.5 };
  assert.deepEqual(segPieces(nap), [[23, 24], [0, 2.5]]);
  assert.deepEqual(segPieces({ a: 7.5, b: 14.5 }), [[7.5, 14.5]], "обычная ночь — одним куском");
  assert.deepEqual(segPieces({ a: 2, b: 24 }), [[2, 24]], "ровно до края — без переноса");
  assert.deepEqual(segPieces({ a: 2, b: 30 }), [[2, 24], [0, 2]], "дольше суток — вся строка, не больше");
  assert.equal(segLabel(nap, 120), "17:00 – 20:30");
  assert.equal(segLabel(nap, 70), "17–20:30");
  assert.equal(segLabel(nap, 30), "", "узкая — без подписи, время в подсказке строки");
  assert.equal(segLabel({ id: 4, text: "", hours: 2, a: 20, b: 22 }, 48), "14–16", "короткая подпись влезает и в узкую полосу");
  // Подписи шкалы: широкая — через 3 ч, телефон — реже, края всегда.
  assert.deepEqual(scaleLabels(SLEEP_AXIS, 900), [0, 3, 6, 9, 12, 15, 18, 21, 24]);
  assert.deepEqual(scaleLabels(SLEEP_AXIS, 210), [0, 6, 12, 18, 24]);
  assert.deepEqual(scaleLabels(SLEEP_AXIS, 120), [0, 12, 24]);
  assert.equal(segLabel({ id: 3, text: "", hours: 2 }, 300), "", "без времени — не полоса");
  const src = readFileSync(new URL("../src/sleep.tsx", import.meta.url), "utf8");
  assert.match(src, /segPieces\(s\)/, "полосы рисуются кусками");
});

test("«Доля суток на сон»: точка на столбик периода, без записи и будущее — разрыв; шкала по размаху точек", () => {
  assert.deepEqual(sharePoints([{ value: 9 }, { value: 0 }, { value: 6 }, { value: 8, future: true }]), [37.5, null, 25, null]);
  assert.deepEqual(shareScale(29, 38), { bottom: 20, top: 40, ticks: [20, 30, 40] }, "разница видна, а не сплющена у верха");
  assert.deepEqual(shareScale(30, 40), { bottom: 20, top: 50, ticks: [20, 30, 40, 50] }, "точка на делении — с запасом");
  assert.deepEqual(shareScale(5, 62), { bottom: 0, top: 80, ticks: [0, 20, 40, 60, 80] });
  assert.deepEqual(shareScale(1, 1), { bottom: 0, top: 10, ticks: [0, 10] });
});

test("«Обзор → Сон»: сон с сервера (/api/sleep), вместо «Сон и оценка дня» — «Часы сна»", () => {
  const stats = readFileSync(new URL("../src/screens/Stats.tsx", import.meta.url), "utf8");
  assert.match(stats, /get<SleepDay\[\]>\(`\/api\/sleep\?from=\$\{from\}&to=\$\{to\}`\)/);
  assert.match(stats, /<Card title="Часы сна"/);
  assert.match(stats, /<Bars bars=\{sleepBars\} color="var\(--c-sleep\)"/);
  assert.match(stats, /<Card title="Доля суток на сон"[\s\S]*<SleepShareChart bars=\{sleepBars\}/, "доля суток — отдельным графиком по тем же столбикам");
  assert.doesNotMatch(stats, /Сон и оценка дня"|SleepScoreChart|sleepscore|shareText/);
  const src = readFileSync(new URL("../src/sleep.tsx", import.meta.url), "utf8");
  assert.match(src, /\{ add: true \}/, "«+ Ещё сон» — новый отрезок, а не замена дня");
  assert.match(src, /data-seg=\{d\.segs\.indexOf\(s\)\}/, "у каждой полосы — свой отрезок");
});

// Перетаскивание сна на другой день (SleepTimeline, POST /api/sleep/swap), 27.11.2026.

test("перетаскивание сна: щелчок или перетаскивание, мышью и пальцем", () => {
  // Мышь: дрожание руки — ещё щелчок, сдвиг на DRAG_PX — перетаскивание.
  assert.equal(pressOutcome({ dx: 2, dy: 3, ms: 50, touch: false }), "wait");
  assert.equal(pressOutcome({ dx: 0, dy: DRAG_PX, ms: 50, touch: false }), "drag");
  assert.equal(pressOutcome({ dx: 0, dy: 1, ms: 5000, touch: false }), "wait", "мышь не ждёт долгого нажатия");
  // Палец: повёл сразу — это прокрутка; подержал LONG_PRESS_MS — перетаскивание.
  assert.equal(pressOutcome({ dx: 0, dy: TOUCH_SLOP_PX, ms: 100, touch: true }), "cancel");
  assert.equal(pressOutcome({ dx: 0, dy: 3, ms: 100, touch: true }), "wait");
  assert.equal(pressOutcome({ dx: 0, dy: 3, ms: LONG_PRESS_MS, touch: true }), "drag");
  assert.equal(pressOutcome({ dx: 0, dy: 40, ms: LONG_PRESS_MS + 50, touch: true }), "drag");
});

test("перетаскивание сна: строка под указателем, подпись итога", () => {
  const rows = [{ day: "2026-11-08", top: 100, bottom: 122, left: 240, right: 900 }, { day: "2026-11-09", top: 125, bottom: 147, left: 240, right: 900 }];
  assert.equal(rowAt(500, 100, rows), "2026-11-08");
  assert.equal(rowAt(500, 121.9, rows), "2026-11-08");
  assert.equal(rowAt(500, 130, rows), "2026-11-09");
  assert.equal(rowAt(500, 123, rows), null, "в щели между строками — мимо");
  assert.equal(rowAt(500, 90, rows), null);
  assert.equal(rowAt(500, 200, rows), null);
  assert.equal(rowAt(60, 130, rows), null, "сбоку над меню на высоте строки — мимо, сон не переносится");
  assert.equal(rowAt(905, 130, rows), null, "справа за шкалой — мимо");
  assert.equal(sleepMoveText("2026-11-08", "2026-11-12", true), "Сон 8 ноя ⇄ 12 ноя");
  assert.equal(sleepMoveText("2026-11-08", "2026-11-12", false), "Сон перенесён на 12 ноя");
});

test("перетаскивание сна: шкала зовёт /api/sleep/swap, отмена — /api/undo, Esc отменяет", () => {
  const src = readFileSync(new URL("../src/sleep.tsx", import.meta.url), "utf8");
  assert.match(src, /post<[^>]*>\("\/api\/sleep\/swap", \{ from: d\.from, to: d\.over, \.\.\.\(d\.seg \? segRef\(d\.seg\) : \{\}\) \}\)/);
  // Отмена и плашка — общие (components.tsx: undoNote, NoteBar), кнопка «Отменить» без значка-глифа (28.11.2026).
  const parts = readFileSync(new URL("../src/components.tsx", import.meta.url), "utf8");
  assert.match(src, /undoNote\(id, say, onChanged\)/);
  assert.match(src, /<NoteBar note=\{note\} className="sleep-note" onUndo=\{undo\}/);
  assert.match(parts, /post\("\/api\/undo", \{ messageId: id \}\)/);
  assert.match(parts, />Отменить<\/button>/);
  // «Удалить сон» — без системного окна, с отменой.
  assert.doesNotMatch(src, /confirm\(/);
  assert.match(src, /Сон за \$\{shortDay\(day\.day\)\} убран/);
  assert.match(src, /e\.key === "Escape" && dragRef\.current/);
  assert.match(src, /if \(!dragged\.current\) toggle\(\)/, "после перетаскивания щелчок не открывает правку");
  // Пальцем щелчок после короткого удержания приходит после pointerup отдельной задачей — сброс по таймеру его пропускал.
  assert.doesNotMatch(src, /setTimeout\(\(\) => \{ dragged\.current = false/, "флажок не сбрасывается таймером");
  assert.match(src, /onPointerDownCapture=\{\(\) => \{ dragged\.current = false; \}\}/, "флажок сбрасывает следующее нажатие");
  // Плашка «↩ Отменить» — под строками и прилипает к низу экрана.
  assert.ok(src.indexOf("sleep-note") > src.indexOf("days.map("), "плашка ниже строк");
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(css, /\.sleep-note \{ position: sticky; bottom: 8px;/);
  assert.match(src, /"touchmove", touch, \{ passive: false \}/, "пока тащим пальцем, страница не прокручивается");
  // У карточки .reveal остаётся transform: fixed внутри неё считается от карточки, призрак уезжал от указателя.
  assert.match(src, /createPortal\(\s*<div className="sleep-ghost"[\s\S]*?document\.body/, "призрак выводится в body");
  assert.match(src, /rowAt\(e\.clientX, e\.clientY,/, "строка под указателем — и по ширине");
});
