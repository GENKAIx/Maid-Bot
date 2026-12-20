// Набор Рины «как в коде» (desktop/renderer/rina-default.js, 30.11.2026): файл читается сервером как JSON (срез после
// «window.RINA_DEFAULT =» до последней «;»), позы — только из 52 анимаций виджета, фразы — ровно LINES из lines.js,
// у каждого события есть описание для админки, а значения совпадают с тем, что зашито в коде.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

const dir = path.join(__dirname, "..", "renderer");
const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");
const src = read("rina-default.js");

// Так же, как сервер (server/src/rina.ts): всё до первой «{» после «window.RINA_DEFAULT =» и последняя «;» — отрезать.
function parse(text) {
  const at = text.indexOf("window.RINA_DEFAULT =");
  assert.ok(at >= 0, "нет «window.RINA_DEFAULT =»");
  const from = text.indexOf("{", at);
  const to = text.lastIndexOf(";");
  return JSON.parse(text.slice(from, to));
}
const D = parse(src);
const MOODS = eval(widgetSrc().match(/const MOODS = (\[[^\]]+\])/)[1]);
const KINDS = ["react", "bubble", "base"];
const SOUNDS = ["auto", "none", "file:ding", "file:hey", "file:oops", "file:pop", "file:send"];

test("файл — строгий JSON и в браузере даёт тот же объект", () => {
  assert.equal(D.v, 1);
  assert.deepEqual(Object.keys(D), ["v", "events", "phrases", "meta"]);
  const ctx = vm.createContext({ window: {} });
  vm.runInContext(src, ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.window.RINA_DEFAULT)), D);
});

test("meta.poses = MOODS виджета (52), звуки — 5 файлов", () => {
  assert.equal(MOODS.length, 52);
  assert.deepEqual(MOODS.slice(42), ["snooze", "polish", "clean-2", "clean-3", "clipboard-3", "deadpan-2", "fan-1", "flower-1", "flower-3", "idle-1"]);
  assert.deepEqual(D.meta.poses, MOODS);
  assert.deepEqual(D.meta.sounds, ["ding", "hey", "oops", "pop", "send"]);
  for (const n of D.meta.sounds) assert.ok(fs.existsSync(path.join(__dirname, "..", "assets", "sounds", `${n}.wav`)), n);
});

// С 30.11.2026 записи LINES в lines.js нет: LINES — это RINA.phrases (rinaset.js), без набора с сервера — ровно phrases отсюда.
// Копию сверили с прежним lines.js при переносе (32 набора, 207 фраз); с 07.12.2026 (решение 80) ещё alarmAllDone и alarmLeft — 209;
// с 08.12.2026 (решение 87) ещё uborkaOffer, uborkaDone, uborkaMoved, uborkaKept и uborkaEmpty (5 + 5 + 3 + 2 + 2) — 226;
// с 15.12.2026 ещё 7 реплик дневной дремоты (napJoke) — 233. С 17.12.2026 ещё 97 строк для напоминаний.
// После «Прочитать все» в ⏰ ещё 5 реплик (alarmRead, alarmReadLeft).
test("phrases — это LINES виджета (порядок, m, h, day)", () => {
  const ctx = vm.createContext({ localStorage: { getItem: () => null, setItem() {} } });
  vm.runInContext(require("./rina-env.cjs").rinaSrc + read("lines.js") + "\n;globalThis.__L = LINES;", ctx);
  assert.match(read("lines.js"), /\nconst LINES = RINA\.phrases;/);
  assert.equal(Object.values(D.phrases).reduce((a, s) => a + s.length, 0), 335);
  const lines = JSON.parse(JSON.stringify(ctx.__L));
  assert.deepEqual(Object.keys(D.phrases), Object.keys(lines));
  assert.deepEqual(D.phrases, lines);
  assert.deepEqual(Object.keys(D.meta.phrases), Object.keys(lines));
  for (const [k, set] of Object.entries(D.phrases)) {
    const m = D.meta.phrases[k];
    assert.ok(m.title && m.where && Array.isArray(m.vars), `meta.phrases.${k}`);
    for (const p of set) {
      if (p.m !== undefined) assert.ok(MOODS.includes(p.m), `${k}: поза ${p.m}`);
      // Подстановки в текстах — только объявленные.
      for (const [, v] of p.t.matchAll(/\{(\w+)\}/g)) assert.ok(m.vars.includes(v), `${k}: {${v}} не в vars`);
    }
  }
  // Позу фразы (m) программа читает только через lineItem: тычки по зонам и делам (кроме «думает» — там thinkPick),
  // sayOnce и «Ответили в списке». У остальных наборов pose: false — админка не показывает выбор позы.
  const reads = ["poke", "pokeCap", "pokeBow", "pokeCheek", "pokeChest", "pokeTea", "pokeClean", "napJoke", "pokeWoke", "pokeNight",
    "firstDone", "allDone", "stale", "eveningLeft", "answered", "softReply", "softThanks"];
  for (const k of Object.keys(D.meta.phrases)) assert.equal(D.meta.phrases[k].pose, reads.includes(k) ? undefined : false, `meta.phrases.${k}.pose`);
});

test("редактор Рины отличает старые кнопки отметок от напоминания с «Хорошо»", () => {
  for (const id of ["habit_bubble_done", "habit_bubble_skip", "task_tail_done", "task_tail_failed", "task_tail_pick", "task_tail_moved"]) {
    assert.match(D.meta.events[id].title, /старые версии/);
    assert.ok(D.events[id]);
  }
  assert.match(D.meta.events.notice_buttons.where, /«Хорошо»/);
});

test("события: описание, вид, позы из 52, шаги и поля в рамках", () => {
  const groups = D.meta.groups.map((g) => g.id);
  assert.deepEqual(groups, ["base", "tasks", "habits", "bg", "sleep", "poke", "reply", "words", "rate", "net", "notice", "party", "misc"]);
  assert.deepEqual(Object.keys(D.meta.events).sort(), Object.keys(D.events).sort());
  for (const [id, e] of Object.entries(D.events)) {
    const m = D.meta.events[id];
    assert.match(id, /^[a-z][a-z0-9_]*$/, id);
    assert.ok(KINDS.includes(m.kind), `${id}: вид ${m.kind}`);
    assert.ok(groups.includes(m.group), `${id}: группа ${m.group}`);
    assert.ok(m.title && m.where && /^[a-z]+\.js: /.test(m.src), `${id}: title/where/src`);
    assert.equal(e.on, true, id);
    assert.ok(SOUNDS.includes(e.sound), `${id}: звук ${e.sound}`);
    assert.ok(e.steps.length >= 1 && e.steps.length <= 3, `${id}: шагов ${e.steps.length}`);
    if (m.kind !== "react") assert.equal(e.steps.length, 1, `${id}: у ${m.kind} один шаг`);
    for (const s of e.steps) {
      assert.ok(s.pics.length >= 1 && s.pics.length <= 8, `${id}: картинок ${s.pics.length}`);
      assert.ok(s.sec >= 0.5 && s.sec <= 1800, `${id}: sec ${s.sec}`);
      for (const p of s.pics) {
        assert.ok(MOODS.includes(p.name), `${id}: поза ${p.name}`);
        assert.ok(p.chance > 0, `${id}: шанс ${p.chance}`);
      }
      assert.ok(Math.abs(s.pics.reduce((a, p) => a + p.chance, 0) - 1) < 1e-9, `${id}: шансы картинок в сумме не 1`);
    }
    assert.equal("chance" in e, m.chance === true, `${id}: chance и meta.chance`);
    if ("chance" in e) assert.ok(e.chance >= 0 && e.chance <= 1, `${id}: chance ${e.chance}`);
    if (m.fixed) assert.ok(Array.isArray(m.fixed) && m.fixed.every((f) => ["on", "steps", "sec", "sound", "chance", "pics"].includes(f)), `${id}: fixed`);
  }
  // В каждой группе есть события.
  for (const g of groups) assert.ok(Object.values(D.meta.events).some((m) => m.group === g), `пустая группа ${g}`);
});

// Значения — как было в коде до перевода на события (30.11.2026): числа зафиксированы здесь, потому что вызовы
// react("поза", мс) и константы ниже переводятся на события (rinaset.js) и из кода уходят. Константа ещё есть — сверяем и с ней.
test("значения по умолчанию совпадают с кодом", () => {
  const widget = widgetSrc(), hp = read("habitparty.js"), tour = read("tour.js");
  // Объект-константа из кода, если она там ещё есть; иначе — как было (30.11.2026).
  const fromCode = (text, name, was) => {
    const m = text.match(new RegExp(`const ${name} = (\\{[\\s\\S]*?\\});`));
    return m ? eval(`(${m[1]})`) : was;
  };
  const pics = (id, i = 0) => D.events[id].steps[i].pics.map((p) => [p.name, p.chance]);
  const step = (id, i = 0) => [D.events[id].steps[i].pics.map((p) => p.name).join("|"), D.events[id].steps[i].sec];
  // Сохранённое для старых версий пробуждение: удивилась 1,3 с → машет 4,5 с.
  assert.deepEqual([step("sleep_wake", 0), step("sleep_wake", 1)], [["surprised", 1.3], ["hello", 4.5]]);
  // Фон: шансы 5 %, 10 %, 25 %, 12 %, молча.
  assert.deepEqual([D.events.bg_bedtime.chance, D.events.bg_chores.chance, D.events.bg_good_day.chance, D.events.bg_bad_day.chance], [0.05, 0.1, 0.25, 0.12]);
  for (const id of ["bg_bedtime", "bg_chores", "bg_chores_morning", "bg_polish", "bg_good_day", "bg_bad_day"]) assert.equal(D.events[id].sound, "none", id);
  assert.deepEqual(pics("bg_chores"), [["tea", 0.15], ["fan-1", 0.1], ["clean", 0.25], ["clean-2", 0.125], ["clean-3", 0.125], ["bow", 0.25]]);
  assert.deepEqual(pics("bg_chores_morning"), [["tea", 0.625], ["clean", 0.125], ["clean-2", 0.0625], ["clean-3", 0.0625], ["bow", 0.125]]);
  assert.deepEqual(step("bg_polish"), ["polish", 15]);
  assert.equal(D.events.bg_polish.chance, 0.1);
  assert.deepEqual(pics("base_idle"), [["idle", 0.8], ["idle-1", 0.2]]);
  assert.deepEqual(step("task_all_done_list"), ["excited|clipboard-3", 5]);
  assert.deepEqual(step("party_wave"), ["happy|flower-3", 5]);
  // Задача: 35 % палец вверх, иначе галочка, 4 с.
  assert.deepEqual(pics("task_done"), [["thumbsup", 0.35], ["done", 0.65]]);
  assert.equal(D.events.task_done.steps[0].sec, 4);
  // Основа: думает и спит — 50/50.
  assert.deepEqual(pics("base_think"), [["think", 0.5], ["think2", 0.5]]);
  assert.deepEqual(pics("base_sleep"), [["sleep", 0.5], ["snooze", 0.5]]);
  // Оценка дня — rateMood по диапазонам, 5 с.
  assert.deepEqual(["rate_1_3", "rate_4_6", "rate_7_8", "rate_9", "rate_10"].map((id) => step(id)), [["sad", 5], ["bow", 5], ["happy", 5], ["proud", 5], ["excited", 5]]);
  // Эмоция ответа → поза (EMOTION_MOOD), по событию на каждую эмоцию.
  const em = fromCode(widget, "EMOTION_MOOD", { neutral: "neutral", happy: "happy", proud: "proud", angry: "angry", sad: "sad", worried: "worried",
    surprised: "surprised", thinking: "think", sleepy: "sleep", stern: "refuse", teasing: "smug", awkward: "forget", deadpan: "deadpan" });
  assert.equal(Object.keys(em).length, 13);
  for (const [e, pose] of Object.entries(em)) assert.equal(D.events[`reply_${e}`]?.steps[0].pics[0].name, pose, `reply_${e}`);
  // Письма сервера.
  const nm = fromCode(widget, "NOTICE_MOOD", { morning: "list", tomorrow: "list", evening: "analysis" });
  for (const [k, pose] of Object.entries(nm)) assert.equal(D.events[`notice_${k}`].steps[0].pics[0].name, pose, k);
  // Рубежи серии.
  const hpm = fromCode(hp, "HP_MARK_POSE", { 7: "streak", 30: "proud", 100: "bow" });
  for (const [n, pose] of Object.entries(hpm)) assert.deepEqual(step(`party_flame${n}`), [pose, 4.5]);
  // Тычки: quip держит позу hold (по умолчанию ms + 300); обида — со звуком oops.
  assert.deepEqual(step("poke_sulk_start"), ["angry", 4.3]);
  assert.equal(D.events.poke_sulk_start.sound, "file:oops");
  assert.deepEqual(step("poke_sulk"), ["pout", 2.9]);
  assert.deepEqual(step("poke_annoyed"), ["worried", 8]);
  assert.deepEqual(step("poke_more"), ["deadpan|deadpan-2", 8]);
  assert.equal(D.events.poke_more.chance, 0.5);
  // Пропала связь: oops, потом грусть 3,5 с.
  assert.equal(D.events.net_lost.sound, "file:oops");
  // Экскурсия: поза каждого шага.
  // (до 30.11.2026 — поле mood у шагов TOUR_STEPS; сверка с кодом, пока оно там было, и как было.)
  const tourWas = { hello: "hello", input: "write", mic: "listen", clip: "think", history: "present", next: "remind", list: "list", head: "bow",
    maid: "giggle", profile: "smitten", end: "excited" };
  for (const [, id, pose] of tour.matchAll(/\{ id: "(\w+)",[^}]*?mood: "(\w+)"/g)) assert.equal(tourWas[id], pose, `tour_${id}`);
  for (const [id, pose] of Object.entries(tourWas)) assert.equal(D.events[`tour_${id}`]?.steps[0].pics[0].name, pose, `tour_${id}`);
  for (const [, id] of tour.matchAll(/\{ id: "(\w+)"/g)) assert.ok(tourWas[id], `шаг экскурсии ${id} без события tour_${id}`);
  // «Стираю память» — один показ, длина не правится.
  for (const id of ["words_forget", "words_awkward", "reply_awkward"]) assert.deepEqual(D.meta.events[id].fixed, ["sec"], id);
});

test("каждый react(\"поза\", мс) с константой в коде — есть событие с такой позой и секундами", () => {
  const seen = new Set();
  for (const e of Object.values(D.events)) for (const s of e.steps) for (const p of s.pics) seen.add(`${p.name}@${s.sec}`);
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".js") && f !== "rina-default.js")) {
    for (const [, pose, ms] of read(f).matchAll(/react\("([\w-]+)", (\d+)/g)) {
      assert.ok(seen.has(`${pose}@${Number(ms) / 1000}`), `${f}: react("${pose}", ${ms}) не покрыт событием`);
    }
  }
});
