import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dayEmojis, planLine, planState } from "../src/dayEmoji.ts";
import type { DiaryPlan, DiaryRow } from "../src/types.ts";

// Эмодзи плана в календаре дневника (решение 86, 07.12.2026; владелец: «если я запишу план: встреча с семьей через неделю, то он
// добавит эмодзи семьи на сегодня»): «Итог» сообщения про другие дни (ahead) эмодзи своему дню не даёт, эмодзи плана — на дне плана,
// будущие дни — бледные, пояснение — строка плана с сообщением, которым его записали.

const TODAY = "2026-12-07";
const row = (section: string, text: string, extra: Partial<DiaryRow> = {}): DiaryRow =>
  ({ id: Math.random(), day_key: TODAY, section, topic: "", text, created_at: "", ...extra });
const plan = (title: string, day: string, extra: Partial<DiaryPlan> = {}): DiaryPlan => ({
  kind: "plan", id: 1, title, details: "", day, time: "19:00", end_time: null, remind: "", status: "active",
  said: { day: TODAY, text: "встреча с семьей через неделю в 19" }, ...extra,
});
const emojisOf = (m: Map<string, { emoji: string }[]>, day: string) => (m.get(day) ?? []).map((e) => e.emoji);

test("«Итог» с ahead эмодзи своему дню не даёт; эмодзи плана — на дне плана", () => {
  const diary = [row("summary", "[14:45] Встреча с семьёй через неделю.", { ahead: true })];
  const m = dayEmojis(diary, [], [], 99, [plan("Встреча с семьёй", "2026-12-14")]);
  assert.deepEqual(emojisOf(m, TODAY), []);
  assert.deepEqual(emojisOf(m, "2026-12-14"), ["👨‍👩‍👧"]);
  // Без пометки (старый сервер, план на сегодня) — как раньше: по тексту «Итога».
  assert.deepEqual(emojisOf(dayEmojis([row("summary", "Ужин с семьёй")], [], [], 99), TODAY), ["👨‍👩‍👧"]);
  // «семья» — по корню «семь[еияю]», число «семь» — не семья.
  assert.deepEqual(emojisOf(dayEmojis([row("sleep", "спал семь часов")], [], [], 99), TODAY), []);
});

test("смешанное сообщение: «Итог» с ahead молчит, раздел «Спорт» даёт эмодзи как раньше", () => {
  const diary = [row("summary", "[14:45] Бегал. Через неделю встреча с семьёй.", { ahead: true }), row("sport", "бегал 5 км")];
  const m = dayEmojis(diary, [], [], 99, [plan("Встреча с семьёй", "2026-12-14")]);
  assert.deepEqual(emojisOf(m, TODAY), ["🏃"]);
  assert.deepEqual(emojisOf(m, "2026-12-14"), ["👨‍👩‍👧"]);
});

test("отменённый план сервер не отдаёт — эмодзи нет; перенесённый — эмодзи на новой дате", () => {
  assert.equal(dayEmojis([], [], [], 99, []).size, 0);
  const moved = dayEmojis([], [], [], 99, [plan("Встреча с семьёй", "2026-12-20")]);
  assert.deepEqual([...moved.keys()], ["2026-12-20"]);
});

test("пояснение: строка плана, выделенное слово, сообщение-источник, пометка", () => {
  const p = plan("Встреча с семьёй", "2026-12-14");
  const why = dayEmojis([], [], [], 99, [p]).get("2026-12-14")![0].why;
  assert.equal(why.length, 1);
  assert.equal(why[0].text, "Встреча с семьёй · 14 дек, 19:00");
  assert.equal(why[0].hit, "семьёй"); // ё в названии сохраняется
  assert.equal(why[0].plan?.said?.text, "встреча с семьей через неделю в 19");
  assert.equal(planLine({ ...p, time: null }), "Встреча с семьёй · 14 дек");
  // «запланировано», пока день не прошёл (и сегодня); «состоялся», если отмечен; прошёл без отметки — ничего; у даты — ничего.
  assert.equal(planState(p, TODAY), "запланировано");
  assert.equal(planState({ ...p, day: TODAY }, TODAY), "запланировано");
  assert.equal(planState({ ...p, status: "done" }, "2026-12-20"), "состоялся");
  assert.equal(planState(p, "2026-12-20"), "");
  assert.equal(planState({ ...p, kind: "date" }, TODAY), "");
});

test("день рождения датой — 🎂 и без слова в названии; слово в подробностях — эмодзи без выделения", () => {
  const m = dayEmojis([], [], [], 99, [
    plan("Петя", "2026-12-09", { kind: "date", type: "birthday", time: null }),
    plan("Ужин", "2026-12-10", { details: "с родителями" }),
  ]);
  assert.deepEqual(emojisOf(m, "2026-12-09"), ["🎂"]);
  const fam = m.get("2026-12-10")!.find((e) => e.emoji === "👨‍👩‍👧")!;
  assert.equal(fam.why[0].hit, undefined);
});

test("будущий день: наклейки бледные (CSS у .cal-day.future)", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(css, /\.cal-day\.future \.cal-stickers \.sticker \{ opacity: \.45; \}/);
  const tsx = readFileSync(new URL("../src/screens/Diary.tsx", import.meta.url), "utf8");
  assert.ok(tsx.includes('${k > today ? "future" : ""}'), "клетка будущего дня помечена future");
});

test("«Итог» с удалённым или отменённым (gone) эмодзи по тексту не даёт; спорт того же сообщения — даёт", () => {
  const diary = [row("summary", "[14:45] Бегал. В 19:00 ужин с семьёй.", { gone: ["Ужин с семьёй"] }), row("sport", "бегал 5 км")];
  assert.deepEqual(emojisOf(dayEmojis(diary, [], [], 99), TODAY), ["🏃"]);
});

test("план на сегодня, записанный сегодня: вес эмодзи от «Итога» и плана не складывается", () => {
  const diary = [row("summary", "[14:45] Сегодня ужин с семьёй, был у врача, поел пиццу.")];
  const today = plan("Ужин с семьёй", TODAY);
  // Без плана: 👨‍👩‍👧, 🩺, 🍕 по 1 — порядок по правилам. С планом семья не обгоняет остальных за счёт второго веса.
  const without = emojisOf(dayEmojis(diary, [], [], 99), TODAY);
  const m = dayEmojis(diary, [], [], 99, [today]);
  assert.deepEqual(emojisOf(m, TODAY), without);
  const fam = m.get(TODAY)!.find((e) => e.emoji === "👨‍👩‍👧")!;
  assert.equal(fam.why.length, 2, "причины — и «Итог», и план");
});

test("будущий день: подсказка клетки — «(запланировано)», чипы над днём бледные, счёт значков — только прожитые дни", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(css, /\.day-stickers\.future \.ds-item \.sticker \{ opacity: \.45; \}/);
  const tsx = readFileSync(new URL("../src/screens/Diary.tsx", import.meta.url), "utf8");
  assert.ok(tsx.includes('k > today ? " (запланировано)" : ""'), "подсказка клетки будущего дня");
  assert.ok(tsx.includes("future={current > today}"), "чипы над будущим днём");
});
