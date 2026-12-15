import assert from "node:assert/strict";
import { test } from "node:test";
import { ALBUM_CARDS } from "../src/album.ts";
import { sample } from "./rina-sample.ts";
import {
  applyEdit, bodyOf, draftChanges, editable, eventRows, phraseLevel, picPercent, poseUses, problemPlace, rinaTabOf, rinaTabPath, sameJson, soundText,
  phrasePreview, visibleLen, visibleText, type RinaDefaults,
} from "../src/rina.ts";

// Редактор Рины (30.11.2026): чистые функции web/src/rina.ts — вкладка по адресу, где используется поза, видимые знаки фразы,
// правка черновика, переход к месту проблемы. Набор — маленький образец (rina-sample.ts).

test("редактор Рины: вкладка по адресу /admin/rina/<вкладка>, незнакомая и пустая — «Реакции»", () => {
  assert.equal(rinaTabOf("/admin/rina"), "reactions");
  assert.equal(rinaTabOf("/admin/rina/"), "reactions");
  assert.equal(rinaTabOf("/admin/rina/reactions"), "reactions");
  assert.equal(rinaTabOf("/admin/rina/phrases"), "phrases");
  assert.equal(rinaTabOf("/admin/rina/album/"), "album");
  assert.equal(rinaTabOf("/admin/rina/sounds"), "reactions", "вкладки «Звуки» в этом этапе нет");
  assert.equal(rinaTabOf("/admin/rina/phrases/poke"), "reactions");
  assert.equal(rinaTabOf("/admin/prompts/phrases"), "reactions");
  assert.equal(rinaTabPath("album"), "/admin/rina/album");
});

test("редактор Рины: пример для облачка берёт позу из черновика и сохраняет разметку, исходный текст не меняется", () => {
  const def = sample();
  def.meta.phrases.sulkStart = { title: "Обиделась", where: "10-й тычок", vars: [], pose: false };
  const draft = bodyOf(def);
  draft.events.poke_sulk_start = { on: true, steps: [{ pics: [{ name: "angry", chance: 1 }], sec: 4 }], sound: "auto" };
  const ph = { t: "[крик]Всё[/]! Я обиделась. Не трогайте меня 😤", m: "happy" };
  const before = structuredClone(draft);
  assert.deepEqual(phrasePreview(draft, def, "sulkStart", ph), {
    kind: "say", text: ph.t, own: true, mood: "angry", emotion: "neutral", pin: true,
  });
  assert.deepEqual(draft, before);
  draft.events.poke_sulk_start.on = false;
  assert.equal(phrasePreview(draft, def, "sulkStart", ph).mood, false);
  assert.equal(phrasePreview(draft, def, "poke", ph).mood, "happy");
  const evening = draft.phrases.eveningLeft[0];
  const plain = phrasePreview(draft, def, "eveningLeft", evening);
  assert.equal(plain.own, false);
  assert.equal(plain.text, "Осталось 2 задачи — справимся");
  assert.ok(evening.t.includes("{n}"));
  assert.equal(phrasePreview(draft, def, "alarmLeft", { t: "[счёт]{n}[/] из {m}" }).text, "[счёт]2[/] из 5");
});

test("редактор Рины: видимые знаки фразы — без разметки [крик]…[/]; 90 — жёлтое, пусто и больше 200 — красное", () => {
  assert.equal(visibleText("[ой]Ой[/]!"), "Ой!");
  assert.equal(visibleText("сдадите [правка=никогда]завтра[/]"), "сдадите завтра");
  assert.equal(visibleText("Тсс… это [шёпот]наш секрет[/]"), "Тсс… это наш секрет");
  assert.equal(visibleText("Осталось {n}"), "Осталось {n}", "подстановка остаётся как написана");
  assert.equal(visibleLen("[ой]Ой[/]!"), 3);
  assert.equal(visibleLen("Ура 🎉"), 5, "эмодзи — один знак");
  assert.equal(phraseLevel("Привет"), "ok");
  assert.equal(phraseLevel("   "), "red");
  assert.equal(phraseLevel("я".repeat(90)), "ok");
  assert.equal(phraseLevel("я".repeat(91)), "yellow");
  assert.equal(phraseLevel(`[крик]${"я".repeat(90)}[/]`), "ok", "разметка не в счёт видимых");
  assert.equal(phraseLevel("я".repeat(201)), "red");
});

test("редактор Рины: подписи звука, доли картинок, что правится по виду события", () => {
  assert.equal(soundText("auto"), "по картинке");
  assert.equal(soundText("none"), "без звука");
  assert.equal(soundText("file:pop"), "файл «pop»");
  const pics = [{ name: "sleep", chance: 1 }, { name: "snooze", chance: 3 }];
  assert.equal(picPercent(pics, 0), 25);
  assert.equal(picPercent(pics, 1), 75);
  assert.equal(picPercent([{ name: "a", chance: 0 }], 0), 0);
  const m = sample().meta.events;
  assert.deepEqual(["on", "pics", "steps", "sec", "sound", "chance"].map((f) => editable(m.task_done, f as never)), [true, true, true, true, true, false]);
  assert.deepEqual(["on", "pics", "steps", "sec", "sound", "chance"].map((f) => editable(m.sleep, f as never)), [false, true, false, false, false, false], "основа: только картинки");
  assert.deepEqual(["on", "pics", "steps", "sec", "sound", "chance"].map((f) => editable(m.reply_hi, f as never)), [true, true, false, false, false, false], "облачко: картинки и вкл.");
  assert.equal(editable(m.bg_tea, "chance"), true);
  assert.equal(editable(m.forget, "sec"), false, "fixed: [\"sec\"]");
});

test("редактор Рины: где используется поза — события (любой шаг) и фразы черновика", () => {
  const d = sample();
  const u = poseUses(bodyOf(d), d);
  assert.deepEqual(Object.keys(u), ALBUM_CARDS.map((c) => c.id));
  assert.deepEqual(u.happy.events.map((e) => e.id), ["task_done"], "вторая картинка цепочки тоже в счёт");
  assert.deepEqual(u.happy.phrases, [{ key: "poke", title: "Тычок по голове", n: 1 }]);
  assert.deepEqual(u.snooze.events.map((e) => e.title), ["Спит"]);
  assert.deepEqual(u.tea.events.map((e) => e.id), ["bg_tea"]);
  assert.equal(u.tea.phrases[0].n, 1);
  assert.deepEqual(u["flower-1"], { events: [], phrases: [] });
  // Правка черновика меняет счёт: заменили позу — старая больше не используется.
  const draft = applyEdit(bodyOf(d), { op: "pic", id: "bg_tea", step: 0, pic: 0, name: "flower-1" }, d);
  const u2 = poseUses(draft, d);
  assert.deepEqual(u2["flower-1"].events.map((e) => e.id), ["bg_tea"]);
  assert.deepEqual(u2.tea.events, []);
  // Событие, которого нет в теле черновика, берётся из умолчания.
  const partial = { v: 1, events: {}, phrases: {} };
  assert.deepEqual(poseUses(partial, d).surprised.events.map((e) => e.id), ["task_done"]);
  // Набор, где программа позу фразы не читает (meta.phrases.pose: false), — не в счёт.
  d.meta.phrases.poke.pose = false;
  assert.deepEqual(poseUses(bodyOf(d), d).happy.phrases, []);
});

test("редактор Рины: у набора с pose: false выбора позы во «Фразах» нет", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/screens/AdminRina.tsx", import.meta.url), "utf8");
  assert.match(src, /poses=\{m\.pose === false \? null : def\.meta\.poses\}/);
  assert.match(src, /\{poses && <label className="adm-re-field">Поза/);
  // Свежий черновик с сервера снимает блокировку после 409.
  assert.match(src, /saver\.take\(d\.draft\.body, d\.draft\.rev\);[^]*?saver\.stuck = false;\s*setConflict\(false\);/);
});

test("редактор Рины: правка черновика — новое тело, старое не меняется; границы 1..3 шагов и 1..8 картинок", () => {
  const d = sample();
  const b0 = bodyOf(d);
  const snap = JSON.stringify(b0);
  const b1 = applyEdit(b0, { op: "sec", id: "task_done", step: 1, sec: 2 }, d);
  assert.notEqual(b1, b0);
  assert.equal(JSON.stringify(b0), snap, "исходное тело не тронуто");
  assert.equal(b1.events.task_done.steps[1].sec, 2);
  assert.equal(b1.events.sleep, b0.events.sleep, "другие события — те же объекты");
  assert.equal(applyEdit(b0, { op: "on", id: "task_done", on: false }, d).events.task_done.on, false);
  assert.equal(applyEdit(b0, { op: "chance", id: "bg_tea", chance: 0.25 }, d).events.bg_tea.chance, 0.25);
  assert.equal(applyEdit(b0, { op: "sound", id: "task_done", sound: "file:ding" }, d).events.task_done.sound, "file:ding");
  // Шаги: до трёх, последний не убрать; новый — копия последнего.
  let b = applyEdit(b0, { op: "step-add", id: "task_done" }, d);
  assert.equal(b.events.task_done.steps.length, 3);
  assert.deepEqual(b.events.task_done.steps[2], b.events.task_done.steps[1]);
  assert.equal(applyEdit(b, { op: "step-add", id: "task_done" }, d), b, "больше трёх — нет");
  b = applyEdit(applyEdit(b, { op: "step-del", id: "task_done", step: 0 }, d), { op: "step-del", id: "task_done", step: 0 }, d);
  assert.equal(b.events.task_done.steps.length, 1);
  assert.equal(applyEdit(b, { op: "step-del", id: "task_done", step: 0 }, d), b, "последний шаг не убрать");
  // Картинки: добавить с весом 1, вес, убрать; одну не убрать, больше восьми — нет.
  b = applyEdit(b0, { op: "pic-add", id: "forget", step: 0, name: "facepalm" }, d);
  assert.deepEqual(b.events.forget.steps[0].pics, [{ name: "forget", chance: 1 }, { name: "facepalm", chance: 1 }]);
  b = applyEdit(b, { op: "pic-chance", id: "forget", step: 0, pic: 1, chance: 3 }, d);
  assert.equal(picPercent(b.events.forget.steps[0].pics, 1), 75);
  b = applyEdit(b, { op: "pic-del", id: "forget", step: 0, pic: 0 }, d);
  assert.deepEqual(b.events.forget.steps[0].pics, [{ name: "facepalm", chance: 3 }]);
  assert.equal(applyEdit(b, { op: "pic-del", id: "forget", step: 0, pic: 0 }, d), b);
  for (let i = 0; i < 7; i++) b = applyEdit(b, { op: "pic-add", id: "forget", step: 0, name: "idle" }, d);
  assert.equal(b.events.forget.steps[0].pics.length, 8);
  assert.equal(applyEdit(b, { op: "pic-add", id: "forget", step: 0, name: "idle" }, d), b);
  // Незнакомое событие, шаг или картинка — тело как было.
  assert.equal(applyEdit(b0, { op: "on", id: "nope", on: false }, d), b0);
  assert.equal(applyEdit(b0, { op: "sec", id: "task_done", step: 5, sec: 1 }, d), b0);
  assert.equal(applyEdit(b0, { op: "pic", id: "task_done", step: 0, pic: 3, name: "idle" }, d), b0);
  // Событие, которого нет в теле, правится от умолчания.
  const partial = { v: 1, events: {}, phrases: {} };
  assert.equal(applyEdit(partial, { op: "on", id: "bg_tea", on: false }, d).events.bg_tea.sound, "file:pop");
  // «Вернуть как опубликовано».
  const back = applyEdit(applyEdit(b0, { op: "on", id: "bg_tea", on: false }, d), { op: "event-set", id: "bg_tea", to: d.events.bg_tea }, d);
  assert.ok(sameJson(back, b0));
});

test("редактор Рины: правка фраз — текст, поза, часы, день; поле undefined убирается; последнюю фразу не убрать", () => {
  const d = sample();
  const b0 = bodyOf(d);
  let b = applyEdit(b0, { op: "phrase", key: "poke", i: 1, patch: { t: "Хи-хи", m: "giggle" } }, d);
  assert.deepEqual(b.phrases.poke[1], { m: "giggle", t: "Хи-хи" });
  assert.deepEqual(b0.phrases.poke[1], { m: "happy", t: "Привет-привет!" }, "исходное не тронуто");
  b = applyEdit(b, { op: "phrase", key: "poke", i: 2, patch: { h: undefined, day: "good" } }, d);
  assert.deepEqual(b.phrases.poke[2], { m: "tea", t: "Доброе утро! Чаю?", day: "good" });
  assert.ok(!("h" in b.phrases.poke[2]), "«в любые часы» — поля h нет совсем");
  b = applyEdit(b, { op: "phrase", key: "poke", i: 0, patch: { m: undefined } }, d);
  assert.ok(!("m" in b.phrases.poke[0]));
  b = applyEdit(b, { op: "phrase-add", key: "poke" }, d);
  assert.deepEqual(b.phrases.poke[3], { t: "" });
  b = applyEdit(b, { op: "phrase-del", key: "poke", i: 0 }, d);
  assert.equal(b.phrases.poke.length, 3);
  assert.equal(applyEdit(b0, { op: "phrase-del", key: "eveningLeft", i: 0 }, d), b0, "последнюю фразу набора не убрать");
  assert.equal(applyEdit(b0, { op: "phrase-add", key: "nope" }, d), b0, "незнакомый набор — как было");
  assert.equal(applyEdit(b0, { op: "phrase", key: "poke", i: 9, patch: { t: "x" } }, d), b0);
  const back = applyEdit(b, { op: "phrases-set", key: "poke", to: d.phrases.poke }, d);
  assert.ok(sameJson(back.phrases.poke, b0.phrases.poke));
});

test("редактор Рины: что изменено в черновике относительно опубликованного; сравнение без порядка ключей", () => {
  const d = sample();
  const pub = bodyOf(d);
  assert.ok(sameJson({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 }));
  assert.ok(!sameJson({ a: 1 }, { a: 1, b: 2 }));
  assert.ok(sameJson({ a: 1, b: undefined }, { a: 1 }));
  let draft = applyEdit(pub, { op: "on", id: "bg_tea", on: false }, d);
  draft = applyEdit(draft, { op: "phrase", key: "eveningLeft", i: 0, patch: { t: "Ещё {n}" } }, d);
  const ch = draftChanges(draft, pub, d);
  assert.deepEqual([...ch.events], ["bg_tea"]);
  assert.deepEqual([...ch.phrases], ["eveningLeft"]);
  const same = draftChanges(JSON.parse(JSON.stringify(pub)), pub, d);
  assert.equal(same.events.size + same.phrases.size, 0);
});

test("редактор Рины: список событий — по группе или поиском по всем группам; путь проблемы ведёт к месту", () => {
  const d = sample();
  assert.deepEqual(eventRows(d, "tasks", "").map((r) => r.id), ["task_done", "forget"]);
  assert.deepEqual(eventRows(d, "tasks", "чай").map((r) => r.id), ["bg_tea"], "поиск — по всем группам");
  assert.deepEqual(eventRows(d, "base", "  СПИТ ").map((r) => r.id), ["sleep"]);
  assert.deepEqual(eventRows(d, "tasks", "ничего такого"), []);
  assert.deepEqual(problemPlace("events.task_done.steps.0.pics.1.name"), { tab: "reactions", id: "task_done" });
  assert.deepEqual(problemPlace("events.bg_tea.chance"), { tab: "reactions", id: "bg_tea" });
  assert.deepEqual(problemPlace("phrases.poke.3.t"), { tab: "phrases", key: "poke", i: 3 });
  assert.deepEqual(problemPlace("phrases.poke"), { tab: "phrases", key: "poke", i: null });
  assert.equal(problemPlace("groups.tasks"), null);
  assert.equal(problemPlace(""), null);
});
