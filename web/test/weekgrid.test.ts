import assert from "node:assert/strict";
import { test } from "node:test";
import type { Note } from "../src/notice.ts";
import {
  HOUR_PX, type Moved, type Pending, type Pos, blockLabel, cellLabel, dayShort, keepMoved, layout, mondayOf, monthCells, monthOfWeek, moveBody,
  moveBy, moveText, overlaps, posOf, resizeBy, samePos, saveMove, scrollTarget, settle, shownEnd, slotAt, timeLabel, toMin, weekDays, weekTitle,
  whenText,
} from "../src/weekgrid.ts";

// «Планы → Неделя» шкалой времени (решение 76): раскладка, наложения, шаг 30 минут, перетаскивание, заголовки, месяц.

const WEEK = weekDays("2026-11-23");
const at = (id: number, day: number, s: string, e: string | null) => ({ id, day, start: toMin(s)!, end: e ? toMin(e)! : null });

test("время: ЧЧ:ММ ↔ минуты, подпись без нуля впереди", () => {
  assert.equal(toMin("09:30"), 570);
  assert.equal(toMin("7:05"), 425);
  assert.equal(toMin(null), null);
  assert.equal(toMin("25:00"), null);
  assert.equal(timeLabel(570), "9:30");
  assert.equal(timeLabel(0), "0:00");
});

test("неделя: понедельник, семь дней, заголовок по-русски", () => {
  assert.equal(mondayOf("2026-11-27"), "2026-11-23");
  assert.equal(mondayOf("2026-11-23"), "2026-11-23");
  assert.equal(mondayOf("2026-11-29"), "2026-11-23");
  assert.deepEqual([WEEK[0], WEEK[6]], ["2026-11-23", "2026-11-29"]);
  assert.equal(weekTitle("2026-11-23"), "23–29 ноября");
  assert.equal(weekTitle("2026-11-30"), "30 ноября – 6 декабря");
  assert.equal(weekTitle("2026-12-28"), "28 декабря 2026 – 3 января 2027");
  assert.equal(dayShort("2026-11-27"), "пт");
});

test("план на шкале: без времени — не блок; конец не выдумывается", () => {
  const ev = { date_iso: "2026-11-27", time: "15:00", end_time: "16:30" };
  assert.deepEqual(posOf(ev, WEEK), { day: 4, start: 900, end: 990 });
  assert.deepEqual(posOf({ ...ev, end_time: null }, WEEK), { day: 4, start: 900, end: null });
  assert.equal(posOf({ ...ev, time: null, end_time: null }, WEEK), null, "весь день — плашкой в шапке дня");
  assert.equal(posOf({ ...ev, date_iso: "2026-12-01" }, WEEK), null, "не эта неделя");
});

test("план до утра следующего дня («с 22 до 2»): блок до полуночи, конец не теряется при переносе", () => {
  const ev = { date_iso: "2026-11-28", time: "22:00", end_time: "02:00" };
  const p = posOf(ev, WEEK)!;
  assert.deepEqual(p, { day: 5, start: 1320, end: null, night: 120 });
  assert.equal(shownEnd(p), 1440, "блок — до 24:00");
  assert.equal(whenText(p), "22:00–2:00");
  assert.equal(blockLabel("Смена", "2026-11-28", p, false), "Смена, суббота, 28 ноября, 22:00–2:00 следующего дня");
  // Занят весь остаток суток: план в 23:00 того же дня — наложение.
  assert.ok(overlaps(p, at(2, 5, "23:00", null)));
  assert.ok(!overlaps(p, at(2, 5, "20:00", "21:00")));
  // Перенос — только в другой день: время не двигается, конец остаётся; в запросе нет времени — сервер оставит и начало, и конец.
  const moved = moveBy(p, -1, HOUR_PX * -2);
  assert.deepEqual(moved, { day: 4, start: 1320, end: null, night: 120 });
  assert.deepEqual(moveBody(moved, WEEK), { date: "2026-11-27", if_active: true });
  assert.ok(samePos(moveBy(p, 0, HOUR_PX * 3), p), "вверх-вниз — на месте, переноса нет");
  assert.ok(samePos(resizeBy(p, HOUR_PX * 2), p), "нижний край конец утра не правит");
  assert.ok(!samePos(p, { ...p, night: undefined }));
});

test("наложение: по настоящему времени; у плана без конца — только его начало", () => {
  assert.ok(overlaps(at(1, 4, "15:00", "16:00"), at(2, 4, "15:30", "16:30")));
  assert.ok(!overlaps(at(1, 4, "15:00", "16:00"), at(2, 4, "16:00", "17:00")), "встык — не наложение");
  assert.ok(!overlaps(at(1, 4, "15:00", "16:00"), at(2, 3, "15:00", "16:00")), "разные дни");
  assert.ok(overlaps(at(1, 4, "15:00", "16:00"), at(2, 4, "15:20", null)), "начало внутри чужого отрезка");
  assert.ok(!overlaps(at(1, 4, "15:00", null), at(2, 4, "15:20", null)), "без конца — длительность не угадываем");
  assert.ok(overlaps(at(1, 4, "15:00", null), at(2, 4, "15:00", null)), "одно начало");
});

test("раскладка: наложившиеся — рядом по дорожкам, с «!»; соседи по виду без наложения — рядом, без «!»", () => {
  const b = layout([at(1, 4, "15:00", "16:00"), at(2, 4, "15:30", "16:30"), at(3, 4, "19:30", "21:30"), at(4, 4, "10:00", null), at(5, 4, "10:20", null)]);
  const by = (id: number) => b.find((x) => x.id === id)!;
  assert.deepEqual([by(1).lane, by(1).lanes, by(1).clash], [0, 2, true]);
  assert.deepEqual([by(2).lane, by(2).lanes, by(2).clash], [1, 2, true]);
  assert.deepEqual([by(3).lane, by(3).lanes, by(3).clash], [0, 1, false]);
  // Два плана без конца в 10:00 и 10:20: блоки по виду задевают друг друга — встают рядом, но наложения нет.
  assert.deepEqual([by(4).lanes, by(5).lane, by(4).clash, by(5).clash], [2, 1, false, false]);
  // Освободившаяся дорожка занимается снова: 9–12, 9:30–10, 10:30–11 — третий во второй дорожке.
  const c = layout([at(1, 0, "09:00", "12:00"), at(2, 0, "09:30", "10:00"), at(3, 0, "10:30", "11:00")]);
  assert.deepEqual(c.map((x) => [x.id, x.lane, x.lanes]), [[1, 0, 2], [2, 1, 2], [3, 1, 2]]);
});

test("щелчок по пустому месту: начало получаса, в пределах суток", () => {
  assert.equal(slotAt(0), 0);
  assert.equal(slotAt(HOUR_PX * 15 + 5), 900);
  assert.equal(slotAt(HOUR_PX * 15 + HOUR_PX / 2 + 1), 930);
  assert.equal(slotAt(HOUR_PX * 30), 1410, "ниже суток — 23:30");
  assert.equal(slotAt(-10), 0);
});

test("перетаскивание: шаг 30 минут, длительность та же, сутки не покидает", () => {
  const p: Pos = { day: 4, start: 900, end: 960 };
  assert.deepEqual(moveBy(p, 0, HOUR_PX), { day: 4, start: 960, end: 1020 });
  assert.deepEqual(moveBy(p, -2, -HOUR_PX / 2), { day: 2, start: 870, end: 930 });
  assert.deepEqual(moveBy(p, 0, 10), p, "меньше полушага — на месте");
  assert.deepEqual(moveBy(p, 5, 0).day, 6, "дальше воскресенья — воскресенье");
  assert.deepEqual(moveBy(p, 0, -HOUR_PX * 30), { day: 4, start: 0, end: 60 });
  assert.equal(moveBy(p, 0, HOUR_PX * 30).end! <= 1439, true, "конец не дальше 23:59");
  // Минуты начала сохраняются; без конца — конец так и не появляется.
  assert.deepEqual(moveBy({ day: 1, start: 615, end: null }, 1, HOUR_PX / 2), { day: 2, start: 645, end: null });
  // Стоял поздно (23:45 без конца) и двигаем только вбок — время не меняется.
  assert.deepEqual(moveBy({ day: 1, start: 1425, end: null }, 1, 0), { day: 2, start: 1425, end: null });
});

test("нижний край: конец шагами, не короче 30 минут; у плана без конца появляется только от движения", () => {
  const p: Pos = { day: 4, start: 900, end: 960 };
  assert.deepEqual(resizeBy(p, HOUR_PX / 2), { ...p, end: 990 });
  assert.deepEqual(resizeBy(p, -HOUR_PX * 3), { ...p, end: 930 }, "не короче 30 минут");
  assert.deepEqual(resizeBy(p, HOUR_PX * 30).end, 1439 - ((1439 - 960) % 30), "не дальше суток");
  const open: Pos = { day: 4, start: 900, end: null };
  assert.deepEqual(resizeBy(open, 3), open, "дрогнула рука — конец не выдумываем");
  assert.deepEqual(resizeBy(open, HOUR_PX), { ...open, end: 990 }, "потянули на час от видимых 30 минут");
});

test("перенос: тело запроса и итог словами", () => {
  const was: Pos = { day: 4, start: 900, end: 960 };
  assert.deepEqual(moveBody({ day: 5, start: 630, end: 690 }, WEEK), { date: "2026-11-28", time: "10:30", end_time: "11:30", if_active: true });
  assert.deepEqual(moveBody({ day: 5, start: 630, end: null }, WEEK), { date: "2026-11-28", time: "10:30", if_active: true }, "без конца — end_time не шлём");
  assert.equal(moveText("Врач", was, { day: 5, start: 900, end: 960 }, WEEK), "План «Врач» перенесён на сб, 15:00");
  assert.equal(moveText("Врач", was, { day: 4, start: 900, end: 990 }, WEEK), "План «Врач» теперь до 16:30");
  assert.ok(samePos(was, { ...was }));
  assert.ok(!samePos(was, { ...was, end: null }));
});

test("подписи для диктора: день, время, наложение", () => {
  assert.equal(blockLabel("Врач", "2026-11-27", { day: 4, start: 900, end: 960 }, true), "Врач, пятница, 27 ноября, 15:00–16:00, наложение");
  assert.equal(blockLabel("Зал", "2026-11-27", { day: 4, start: 1140, end: null }, false, true), "Зал, пятница, 27 ноября, начало в 19:00, повторяется");
  assert.equal(cellLabel("2026-12-03", 2, 1), "чт, 3 декабря: 2 плана, 1 срок задачи");
  assert.equal(cellLabel("2026-12-03", 2, 3), "чт, 3 декабря: 2 плана, 3 срока задач");
  assert.equal(cellLabel("2026-12-03", 0, 5), "чт, 3 декабря: планов нет, 5 сроков задач");
  assert.equal(cellLabel("2026-12-03", 0, 0), "чт, 3 декабря: планов нет");
});

test("месяц: с понедельника, целыми неделями; месяц недели — по её четвергу", () => {
  const nov = monthCells("2026-11");
  assert.equal(nov[0].key, "2026-10-26");
  assert.equal(nov[0].out, true);
  assert.equal(nov.length % 7, 0);
  assert.equal(nov[nov.length - 1].key, "2026-12-06");
  assert.equal(nov.filter((c) => !c.out).length, 30);
  // Февраль 2027 начинается в понедельник и кончается в воскресенье — ровно четыре недели.
  assert.equal(monthCells("2027-02").length, 28);
  assert.equal(monthOfWeek("2026-11-30"), "2026-12");
  assert.equal(monthOfWeek("2026-11-23"), "2026-11");
});

test("прокрутка: 8:00; на этой неделе — за час до «сейчас»; ранний план — к нему", () => {
  assert.equal(scrollTarget([600, 900], null), 480);
  assert.equal(scrollTarget([600], 820), 760);
  assert.equal(scrollTarget([600], 300), 480, "рано утром — всё равно с 8:00");
  assert.equal(scrollTarget([390, 900], 820), 390, "план в 6:30 — его видно");
  assert.equal(scrollTarget([], null), 480);
});

// Сохранение переноса (WeekGrid save): ответ сервера, «отметили в другом месте», перечитывание во время переноса.
function rig(answer: (path: string, body: unknown) => Promise<{ undo?: number | null }>) {
  let moved: Moved = {};
  const notes: Note[] = [], posts: { path: string; body: unknown }[] = [];
  let changed = 0, load = 0;
  const pending: Pending = new Map();
  const deps = {
    post: (path: string, body: unknown) => { posts.push({ path, body }); return answer(path, body); },
    setMoved: (f: (m: Moved) => Moved) => { moved = f(moved); },
    say: (n: Note) => { notes.push(n); },
    changed: () => { changed++; },
    pending,
    loads: () => load,
  };
  return {
    deps, notes, posts, pending,
    moved: () => moved,
    changed: () => changed,
    /** Начать загрузку списка — вернёт функцию «список пришёл» (как эффект загрузки WeekGrid). */
    startLoad: () => { const g = ++load; return () => { const snap = new Map(pending); moved = keepMoved(moved, snap, g); settle(pending, g); }; },
  };
}
const fail = (status: number, message: string) => Object.assign(new Error(message), { status });
const WAS: Pos = { day: 4, start: 900, end: 960 }, NOW: Pos = { day: 5, start: 900, end: 960 };

test("перенос: удачно — блок на новом месте, итог с «Отменить», список перечитывается", async () => {
  const r = rig(async () => ({ undo: 77 }));
  assert.equal(await saveMove(r.deps, { id: 5, title: "Врач" }, WAS, NOW, WEEK), true);
  assert.deepEqual(r.posts, [{ path: "/api/events/5", body: { date: "2026-11-28", time: "15:00", end_time: "16:00", if_active: true } }]);
  assert.deepEqual(r.notes, [{ text: "План «Врач» перенесён на сб, 15:00", undo: 77 }]);
  assert.deepEqual(r.moved(), { 5: NOW });
  assert.equal(r.changed(), 1);
  // Новый список (начат после ответа) уже с сервера — перенос больше не держится.
  r.startLoad()();
  assert.deepEqual(r.moved(), {});
  assert.equal(r.pending.size, 0);
});

test("перенос: план убрали или отметили в другом месте (409) — блок на старом месте, причина, список перечитывается", async () => {
  const r = rig(async () => { throw fail(409, "план уже убран — вернуть его можно в «Корзине»"); });
  assert.equal(await saveMove(r.deps, { id: 5, title: "Врач" }, WAS, NOW, WEEK), false);
  assert.deepEqual(r.moved(), {}, "блок вернулся");
  assert.deepEqual(r.notes, [{ text: "Не перенеслось: план уже убран — вернуть его можно в «Корзине»", bad: true }]);
  assert.equal(r.changed(), 1, "убранный план уйдёт со шкалы");
  assert.equal(r.pending.size, 0);
  // Нет связи — блок тоже возвращается, но перечитывать нечего.
  const n = rig(async () => { throw new Error("нет связи с сервером"); });
  assert.equal(await saveMove(n.deps, { id: 5, title: "Врач" }, WAS, NOW, WEEK), false);
  assert.deepEqual(n.moved(), {});
  assert.equal(n.notes[0].text, "Не перенеслось: нет связи с сервером");
  assert.equal(n.changed(), 0);
});

test("перенос: плана уже нет в списке (убрали, пока тянули) — запрос не уходит", async () => {
  const r = rig(async () => ({}));
  assert.equal(await saveMove(r.deps, undefined, WAS, NOW, WEEK), false);
  assert.deepEqual(r.posts, []);
  assert.deepEqual(r.moved(), {});
  assert.deepEqual(r.notes, []);
});

test("перенос: перечитывание во время чужого переноса не возвращает блок на старое место", async () => {
  let answerB!: (v: { undo?: number | null }) => void;
  const r = rig((path) => path.endsWith("/2") ? new Promise((ok) => { answerB = ok; }) : Promise.resolve({}));
  await saveMove(r.deps, { id: 1, title: "А" }, WAS, NOW, WEEK);
  const b = saveMove(r.deps, { id: 2, title: "Б" }, WAS, { ...NOW, start: 600, end: 660 }, WEEK);
  // Список после переноса А пришёл, пока запрос Б в пути: А — уже с сервера, Б остаётся на новом месте.
  r.startLoad()();
  assert.deepEqual(Object.keys(r.moved()), ["2"]);
  // Загрузка началась до ответа Б, пришла после — её данные старые, Б всё ещё на новом месте.
  const stale = r.startLoad();
  answerB({});
  await b;
  stale();
  assert.deepEqual(Object.keys(r.moved()), ["2"]);
  // Следующая загрузка (после ответа) — уже с сервера.
  r.startLoad()();
  assert.deepEqual(r.moved(), {});
  assert.equal(r.pending.size, 0);
});
