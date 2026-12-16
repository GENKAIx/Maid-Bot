// Набор Рины в программе (desktop/renderer/rinaset.js, 30.11.2026): слияние опубликованного набора с умолчанием по ключам и
// отбраковка неверного, проигрывание событий (reactEv, rinaPose, rinaRoll, quipEv), память в localStorage «maid.rina» и
// загрузка набора, когда /api/today называет другой тег. При наборе по умолчанию — те же позы, мс, шансы и звуки, что были в коде.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { rinaSrc } = require("./rina-env.cjs");
const { widgetSrc } = require("./helpers/widget-src.cjs");

const dir = path.join(__dirname, "..", "renderer");
const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");
const clone = (x) => JSON.parse(JSON.stringify(x));

// Песочница: набор Рины поверх поддельных react / play / таймеров и localStorage; random — по очереди из списка.
function sandbox({ store = {}, rnd = [], api = null } = {}) {
  const log = { react: [], play: [], say: [], api: [] };
  const timers = [];
  let clock = 1_000_000;
  const rolls = [...rnd];
  const ctx = {
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    Math: Object.assign(Object.create(Math), { random: () => (rolls.length ? rolls.shift() : 0.5) }),
    Date: class extends Date { static now() { return clock; } },
    setTimeout: (f, ms) => { timers.push({ f, at: clock + ms }); return timers.length; },
    clearTimeout: (id) => { if (id) timers[id - 1].done = true; },
    moodUntil: 0, state: "idle", mood: "",
    play: (n) => log.play.push(n),
    say: (t, o) => log.say.push({ t, o }),
    $: () => ({ classList: { contains: () => true }, dataset: {} }),
    maid: { api: async (m, p) => { log.api.push([m, p]); if (!api) throw new Error("нет связи"); return api(m, p); } },
  };
  // react — как в widget.js: держит позу ms, потом основа (moodUntil = 0).
  ctx.react = (n, ms = 6000, silent = false) => {
    log.react.push([n, ms, silent]);
    ctx.moodUntil = clock + ms;
    ctx.mood = n;
    const until = ctx.moodUntil;
    timers.push({ f: () => { if (ctx.moodUntil === until) ctx.moodUntil = 0; }, at: until });
  };
  vm.createContext(ctx);
  vm.runInContext(rinaSrc, ctx);
  const run = (code) => vm.runInContext(code, ctx);
  // Прокрутить время: таймеры по порядку срока, при равном — по порядку постановки (как в браузере).
  const tick = (ms) => {
    const end = clock + ms;
    for (;;) {
      const due = timers.filter((t) => !t.done && t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      due.done = true;
      clock = due.at;
      due.f();
    }
    clock = end;
  };
  return { ctx, run, log, store, tick, timers };
}
const D = sandbox().run("RINA_DEFAULT");
const MOODS = eval(widgetSrc().match(/const MOODS = (\[[^\]]+\])/)[1]);

test("без набора с сервера RINA — ровно умолчание (события и фразы)", () => {
  const s = sandbox();
  assert.deepEqual(clone(s.run("RINA.events")), clone(D.events));
  assert.deepEqual(clone(s.run("RINA.phrases")), clone(D.phrases));
  assert.equal(s.run("rinaTag"), "");
  assert.deepEqual([...D.meta.poses], MOODS);
});

test("слияние по ключам: незнакомое — мимо, отсутствующее — из умолчания, верное — из тела", () => {
  const s = sandbox();
  const body = {
    v: 1,
    events: {
      zzz_unknown: { on: true, steps: [{ pics: [{ name: "happy", chance: 1 }], sec: 2 }], sound: "auto" },
      task_done: { on: true, steps: [{ pics: [{ name: "proud", chance: 2 }, { name: "excited", chance: 1 }], sec: 3 }], sound: "file:ding" },
      plan_done: { on: false, steps: [{ pics: [{ name: "happy", chance: 1 }], sec: 1.8 }], sound: "auto" },
      bg_chores: { on: true, steps: [{ pics: [{ name: "tea", chance: 1 }], sec: 7 }], sound: "none", chance: 0.3 },
    },
    phrases: { zzzUnknown: [{ t: "мимо" }], pet: [{ t: "Ой! 🙂", m: "shy" }, { t: "Хи-хи", h: [8, 20], day: "good" }] },
  };
  const m = s.run(`rinaMerge(${JSON.stringify(body)})`);
  assert.equal(m.events.zzz_unknown, undefined);
  assert.deepEqual(clone(m.events.task_done), { on: true, steps: [{ pics: [{ name: "proud", chance: 2 }, { name: "excited", chance: 1 }], sec: 3 }], sound: "file:ding" });
  assert.equal(m.events.plan_done.on, false);
  assert.deepEqual(clone(m.events.bg_chores), { on: true, steps: [{ pics: [{ name: "tea", chance: 1 }], sec: 7 }], sound: "none", chance: 0.3 });
  assert.deepEqual(clone(m.events.sleep_wake), clone(D.events.sleep_wake)); // нет в теле — умолчание
  assert.equal(m.phrases.zzzUnknown, undefined);
  assert.deepEqual(clone(m.phrases.pet), [{ m: "shy", t: "Ой! 🙂" }, { h: [8, 20], day: "good", t: "Хи-хи" }]);
  assert.deepEqual(clone(m.phrases.poke), clone(D.phrases.poke));
  assert.deepEqual(Object.keys(m.events), Object.keys(D.events));
  assert.deepEqual(Object.keys(m.phrases), Object.keys(D.phrases));
});

test("отбраковка полей событий: неверное — из умолчания, чужая картинка выпадает, пустой шаг — шаг умолчания", () => {
  const s = sandbox();
  const merge = (id, e) => clone(s.run(`rinaMerge(${JSON.stringify({ events: { [id]: e } })})`).events[id]);
  const def = (id) => clone(D.events[id]);
  // Картинки нет в программе — выпадает; шанс ≤ 0 — выпадает; осталась одна.
  assert.deepEqual(merge("task_done", { steps: [{ pics: [{ name: "dragon", chance: 1 }, { name: "done", chance: 0 }, { name: "happy", chance: 1 }], sec: 4 }] }).steps,
    [{ pics: [{ name: "happy", chance: 1 }], sec: 4 }]);
  // Ни одной годной — шаг умолчания.
  assert.deepEqual(merge("task_done", { steps: [{ pics: [{ name: "dragon", chance: 1 }], sec: 9 }] }).steps, def("task_done").steps);
  // Секунды вне 0,5…1800 — из умолчания; шагов 0 или больше трёх — шаги умолчания.
  assert.equal(merge("task_done", { steps: [{ pics: [{ name: "happy", chance: 1 }], sec: 0.1 }] }).steps[0].sec, 4);
  assert.equal(merge("task_done", { steps: [{ pics: [{ name: "happy", chance: 1 }], sec: 5000 }] }).steps[0].sec, 4);
  assert.deepEqual(merge("task_done", { steps: [] }).steps, def("task_done").steps);
  const four = Array.from({ length: 4 }, () => ({ pics: [{ name: "happy", chance: 1 }], sec: 1 }));
  assert.deepEqual(merge("task_done", { steps: four }).steps, def("task_done").steps);
  // Больше восьми картинок — первые восемь.
  assert.equal(merge("task_done", { steps: [{ pics: MOODS.slice(0, 12).map((name) => ({ name, chance: 1 })), sec: 4 }] }).steps[0].pics.length, 8);
  // Звук, шанс, on — неверные значения не проходят.
  const bad = merge("bg_chores", { on: "да", sound: "file:boom", chance: 1.5, steps: def("bg_chores").steps });
  assert.equal(bad.on, true); assert.equal(bad.sound, "none"); assert.equal(bad.chance, 0.1);
  // chance — только у событий с броском кубика.
  assert.equal("chance" in merge("task_done", { chance: 0.5 }), false);
  // Тело — не объект: умолчание.
  assert.deepEqual(merge("task_done", "мусор"), def("task_done"));
  assert.deepEqual(clone(s.run("rinaMerge(null)").events), clone(D.events));
});

test("вид события: base — только картинки, без «выкл.»; bubble — без секунд и звука; forget — один показ", () => {
  const s = sandbox();
  const m = s.run(`rinaMerge(${JSON.stringify({ events: {
    base_think: { on: false, steps: [{ pics: [{ name: "think2", chance: 1 }], sec: 3 }], sound: "auto" },
    reply_happy: { on: false, steps: [{ pics: [{ name: "giggle", chance: 1 }], sec: 3 }], sound: "file:ding" },
    reply_awkward: { steps: [{ pics: [{ name: "forget", chance: 1 }], sec: 60 }] },
    tour_hello: { steps: [{ pics: [{ name: "bow", chance: 1 }], sec: 1 }, { pics: [{ name: "hello", chance: 1 }], sec: 1 }] },
  } })})`);
  assert.deepEqual(clone(m.events.base_think), { on: true, steps: [{ pics: [{ name: "think2", chance: 1 }], sec: 1800 }], sound: "none" });
  assert.deepEqual(clone(m.events.reply_happy), { on: false, steps: [{ pics: [{ name: "giggle", chance: 1 }], sec: 1800 }], sound: "auto" });
  assert.equal(m.events.reply_awkward.steps[0].sec, 5.5);
  assert.deepEqual(clone(m.events.tour_hello.steps), clone(D.events.tour_hello.steps)); // у bubble — ровно один шаг
});

test("отбраковка фраз: неверные выпадают, пустой набор — умолчание", () => {
  const s = sandbox();
  const merge = (set) => clone(s.run(`rinaMerge(${JSON.stringify({ phrases: { pet: set } })})`).phrases.pet);
  const good = { t: "Хорошо" };
  assert.deepEqual(merge([good, { t: "" }, { t: "   " }, { t: "x".repeat(201) }, { t: "поза", m: "dragon" }, { t: "часы", h: [8] },
    { t: "часы2", h: [8, 25] }, { t: "часы3", h: [8.5, 9] }, { t: "день", day: "ok" }, { t: 5 }, null, "строка"]), [good]);
  assert.deepEqual(merge([{ t: "x".repeat(200), m: "happy", h: [0, 24], day: "bad" }]), [{ m: "happy", h: [0, 24], day: "bad", t: "x".repeat(200) }]);
  assert.deepEqual(merge([]), clone(D.phrases.pet));
  assert.deepEqual(merge([{ t: "" }]), clone(D.phrases.pet));
  assert.deepEqual(merge("не список"), clone(D.phrases.pet));
  // Лишние поля не проходят.
  assert.deepEqual(merge([{ t: "Ой", m: "shy", x: 1 }]), [{ m: "shy", t: "Ой" }]);
});

test("дневная дремота: к старому набору добавляются шутки, а после правки берутся текст, эффект и поза из админки", () => {
  const s = sandbox({ rnd: [0, 0, 0] });
  s.run(read("wordfx.js"));
  s.run(read("lines.js"));
  s.run('rinaApply({ phrases: { back: [{ t: "С возвращением!" }] } }, "2:old")');
  assert.deepEqual(clone(s.run("LINES.napJoke")), clone(D.phrases.napJoke));
  assert.deepEqual(clone(s.run('lineItem("napJoke")')), { m: "shy", t: "Я просто прикрыла глаза на пару минут…" });
  const next = s.run('lineItem("napJoke")');
  assert.equal(next.m, "gasp");
  assert.equal(next.t, s.run("WORDFX_OWN") + "[ой]Ой[/]! Я долго моргала?");
  s.run('rinaApply({ phrases: { napJoke: [{ t: "[шёпот]Тсс[/]…", m: "shh" }] } }, "3:new")');
  assert.deepEqual(clone(s.run('lineItem("napJoke")')), { m: "shh", t: s.run("WORDFX_OWN") + "[шёпот]Тсс[/]…" });
});

test("rinaApply: те же объекты (LINES живой), тег и память «maid.rina»; при запуске — из памяти", () => {
  const s = sandbox();
  s.run(read("lines.js").replace(/\n(const|let) /g, "\nvar ").replace(/^(const|let) /, "var ") + "\n;this.__L = LINES;");
  const L = s.ctx.__L;
  assert.equal(L, s.run("RINA.phrases"));
  const body = { v: 1, events: { task_done: { on: false } }, phrases: { pet: [{ t: "Новая фраза", m: "shy" }] } };
  s.run(`rinaApply(${JSON.stringify(body)}, "7:abcdef0123456789")`);
  assert.equal(s.run("RINA.phrases"), L);
  assert.deepEqual(clone(L.pet), [{ m: "shy", t: "Новая фраза" }]);
  assert.equal(s.run("lineItem('pet').t"), "Новая фраза");
  assert.equal(s.run("RINA.events.task_done.on"), false);
  assert.equal(s.run("rinaTag"), "7:abcdef0123456789");
  const saved = JSON.parse(s.store["maid.rina"]);
  assert.deepEqual(saved, { tag: "7:abcdef0123456789", body });
  // Новый запуск: набор и тег — из памяти.
  const s2 = sandbox({ store: { "maid.rina": s.store["maid.rina"] } });
  assert.equal(s2.run("RINA.events.task_done.on"), false);
  assert.deepEqual(clone(s2.run("RINA.phrases.pet")), [{ m: "shy", t: "Новая фраза" }]);
  assert.equal(s2.run("rinaTag"), "7:abcdef0123456789");
  // Память испорчена — умолчание и пустой тег.
  for (const bad of ["{не json", "null", "[1,2]", JSON.stringify({ tag: 5, body: "x" })]) {
    const s3 = sandbox({ store: { "maid.rina": bad } });
    assert.deepEqual(clone(s3.run("RINA.events")), clone(D.events), bad);
    assert.equal(s3.run("rinaTag"), "", bad);
  }
  // localStorage недоступен — не падает.
  const s4 = sandbox();
  s4.ctx.localStorage = { getItem() { throw new Error("нет"); }, setItem() { throw new Error("нет"); } };
  assert.equal(s4.run(`rinaApply(${JSON.stringify(body)}, "1:x")`), true);
});

test("rinaSync: другой тег — GET /api/rina и rinaApply; тот же, пустой (старый сервер) — ничего; сбой — повтор не чаще раза в минуту", async () => {
  const body = { v: 1, events: { plan_done: { on: false } }, phrases: {} };
  let fail = true;
  const s = sandbox({ api: () => { if (fail) throw new Error("нет связи"); return { version: 3, tag: "3:ffff", body }; } });
  assert.equal(await s.run("rinaSync(undefined)"), false);
  assert.equal(await s.run("rinaSync('')"), false);
  assert.equal(s.log.api.length, 0, "старый сервер без поля rina — запросов нет");
  assert.equal(await s.run("rinaSync('3:ffff')"), false);
  assert.deepEqual(s.log.api, [["GET", "/api/rina"]]);
  assert.equal(s.run("rinaTag"), "");
  fail = false;
  assert.equal(await s.run("rinaSync('3:ffff')"), false, "повтор сразу после сбоя");
  assert.equal(s.log.api.length, 1);
  s.tick(60_000);
  assert.equal(await s.run("rinaSync('3:ffff')"), true);
  assert.equal(s.log.api.length, 2);
  assert.equal(s.run("rinaTag"), "3:ffff");
  assert.equal(s.run("RINA.events.plan_done.on"), false);
  assert.equal(JSON.parse(s.store["maid.rina"]).tag, "3:ffff");
  assert.equal(await s.run("rinaSync('3:ffff')"), false, "тот же тег — не берёт снова");
  assert.equal(s.log.api.length, 2);
  // Пустой ответ — не применять.
  const s2 = sandbox({ api: () => ({}) });
  assert.equal(await s2.run("rinaSync('4:aaaa')"), false);
  assert.equal(s2.run("rinaTag"), "");
  // Версия 0 (ничего не опубликовано) — свой набор программы, без запроса: умолчание сервера может быть новее кода.
  const s3 = sandbox({ api: () => ({ version: 0, tag: "0:abcd", body }) });
  s3.run("RINA.events.plan_done.on = false");
  assert.equal(await s3.run("rinaSync('0:abcd')"), true);
  assert.equal(s3.log.api.length, 0);
  assert.equal(s3.run("rinaTag"), "0:abcd");
  assert.equal(s3.run("RINA.events.plan_done.on"), true, "вернулось умолчание программы");
});

test("load() в widget.js сверяет тег /api/today.rina на каждом опросе", () => {
  const widget = widgetSrc();
  const load = widget.match(/\nasync function load\([^)]*\) \{[^]*?\n\}/)?.[0] ?? "";
  assert.match(load, /const fresh = await maid\.api\("GET", "\/api\/today"\);[^]*?loadFail = "";\s*rinaSync\(fresh\?\.rina\);/);
  // Порядок подключения: умолчание, слияние — до lines.js и до всего, что зовёт react / say.
  const scripts = [...read("widget.html").matchAll(/<script\s+src="([^"]+)"/g)].map((m) => m[1]);
  const at = (f) => scripts.indexOf(f);
  assert.ok(at("rina-default.js") >= 0 && at("rina-default.js") < at("rinaset.js") && at("rinaset.js") < at("lines.js"), scripts.join(", "));
  for (const f of ["fun.js", "album.js", "rate.js", "clock.js", "inbox.js", "amend.js", "habitparty.js", "weather.js", "sound.js", "nap.js", "mic.js", "settings.js", "widget.js", "tour.js", "tails.js"]) {
    assert.ok(at(f) > at("rinaset.js"), `${f} подключён раньше rinaset.js`);
  }
});

test("reactEv по умолчанию: те же позы, мс и звуки, что были в коде", () => {
  const s = sandbox({ rnd: [0.2, 0.5] });
  // Задача: 35 % палец вверх, иначе галочка, 4 с, звук позы.
  s.run("reactEv('task_done'); reactEv('task_done')");
  assert.deepEqual(clone(s.log.react), [["thumbsup", 4000, false], ["done", 4000, false]]);
  // Фон — молча; марш спать 6 с; плохой день — sad 5 с.
  s.log.react.length = 0;
  s.run("reactEv('bg_bedtime'); reactEv('bg_bad_day'); reactEv('plan_done'); reactEv('plan_snooze'); reactEv('misc_fall')");
  assert.deepEqual(clone(s.log.react), [["bedtime", 6000, true], ["sad", 5000, true], ["happy", 1800, false], ["bow", 2000, false], ["worried", 4500, true]]);
  // Пропала связь: oops, потом грусть 3,5 с (звук позы молчит рядом с файлом).
  s.log.react.length = 0;
  s.run("reactEv('net_lost')");
  assert.deepEqual(clone(s.log.play), ["oops"]);
  assert.deepEqual(clone(s.log.react), [["sad", 3500, true]]);
  assert.ok(s.run("moodSoundAt") > 0, "файл сдвигает окно тишины поз (moodSoundAt), как прежний moodSound");
  // Возвращает выбранную картинку; выключено — ничего и null.
  assert.equal(s.run("reactEv('party_flame7')"), "streak");
  s.run("RINA.events.party_flame7.on = false");
  s.log.react.length = 0;
  assert.equal(s.run("reactEv('party_flame7')"), null);
  assert.equal(s.log.react.length, 0);
  assert.equal(s.run("reactEv('нет_такого')"), null);
});

test("фон: шансы и позы — как прежний таймер (бросок, утренний чай, радость дня)", () => {
  // Бросок: random < chance; выключено — никогда.
  const s = sandbox({ rnd: [0.09, 0.11, 0.04, 0.06, 0.24, 0.26, 0.11, 0.13] });
  assert.deepEqual(["bg_chores", "bg_chores", "bg_bedtime", "bg_bedtime", "bg_good_day", "bg_good_day", "bg_bad_day", "bg_bad_day"].map((id) => s.run(`rinaRoll('${id}')`)),
    [true, false, true, false, true, false, true, false]);
  s.run("RINA.events.bg_chores.on = false");
  assert.equal(s.run("rinaRoll('bg_chores')"), false);
  // Уборка в сумме по-прежнему занимает 50 % днём и 25 % утром. Веер только днём.
  const pick = (id, r) => sandbox({ rnd: [r] }).run(`rinaPick('${id}')`);
  for (const [r, want] of [[0.1, "tea"], [0.2, "fan-1"], [0.3, "clean"], [0.6, "clean-2"], [0.7, "clean-3"], [0.8, "bow"]]) assert.equal(pick("bg_chores", r), want, `${r}`);
  for (const [r, want] of [[0.6, "tea"], [0.7, "clean"], [0.78, "clean-2"], [0.85, "clean-3"], [0.9, "bow"]]) assert.equal(pick("bg_chores_morning", r), want, `${r}`);
  const good = ["happy", "proud", "giggle", "bow", "excited", "flower-1"];
  good.forEach((n, i) => assert.equal(pick("bg_good_day", (i + 0.5) / good.length), n));
  for (const [id, old, extra] of [["task_all_done_list", "excited", "clipboard-3"], ["party_wave", "happy", "flower-3"], ["poke_more", "deadpan", "deadpan-2"]]) {
    assert.equal(pick(id, 0.49), old);
    assert.equal(pick(id, 0.5), extra);
  }
  // Основа: думает и спит — 50/50, как Math.random() < 0.5.
  assert.equal(pick("base_think", 0.49), "think"); assert.equal(pick("base_think", 0.5), "think2");
  assert.equal(pick("base_sleep", 0.49), "sleep"); assert.equal(pick("base_sleep", 0.5), "snooze");
  // «Вы закончили?» — через раз.
  assert.equal(sandbox({ rnd: [0.49] }).run("rinaRoll('poke_more')"), true);
  assert.equal(sandbox({ rnd: [0.5] }).run("rinaRoll('poke_more')"), false);
});

// Каждые 30 с проверяется фон, внутри одной проверки выбирается одно занятие.
function background(hour, rnd, { night = false, bubble = false, dayMood = "ok" } = {}) {
  const s = sandbox({ rnd });
  s.ctx.Date.prototype.getHours = () => hour;
  Object.assign(s.ctx, {
    widgetPranks: { active: false },
    online: true, dayMood, youAskTick: () => false, tryDayNap: () => false, afterBedtime: () => night,
    $: () => ({ classList: { contains: () => !bubble } }),
    setInterval: (f, ms) => { assert.equal(ms, 30_000); s.fire = f; },
  });
  const nap = read("nap.js");
  s.run(nap.slice(nap.lastIndexOf("\nsetInterval(")));
  return s;
}

test("фон: сцена только вместо выпавшего до 11 ч чая, частота занятий прежняя", () => {
  const fire = (...args) => {
    const s = background(...args);
    s.fire();
    assert.deepEqual(s.log.play, []);
    return clone(s.log.react);
  };
  assert.deepEqual(fire(10, [0.1, 0, 0]), []); // общий бросок не прошёл
  assert.deepEqual(fire(10, [0, 0.6, 0.099]), [["polish", 15000, true]]);
  assert.deepEqual(fire(10, [0, 0.6, 0.1]), [["tea", 6000, true]]);
  assert.deepEqual(fire(10, [0, 0.8, 0]), [["clean-2", 6000, true]]);
  assert.deepEqual(fire(11, [0, 0.1, 0]), [["tea", 6000, true]]);
  assert.deepEqual(fire(11, [0, 0.2, 0]), [["fan-1", 6000, true]]);
  assert.deepEqual(fire(11, [0.2, 0.1, 0.99], { dayMood: "good" }), [["flower-1", 5000, true]]);
  assert.deepEqual(fire(10, [0, 0, 0], { night: true }), [], "ночью нет фоновых занятий, даже если в наборе включено «Марш спать»");
  assert.deepEqual(fire(10, [0, 0, 0], { bubble: true }), []);
  const s = background(10, [0, 0, 0]);
  s.run("RINA.events.bg_polish.on = false");
  s.fire();
  assert.deepEqual(clone(s.log.react), [["tea", 6000, true]]);
});

test("опубликованный до появления bg_polish набор сохраняет свой чай, шаги, звук и основу", () => {
  const s = background(9, [0, 0, 0]);
  const body = { events: {
    base_idle: { steps: [{ pics: [{ name: "idle", chance: 1 }] }] },
    bg_chores_morning: { sound: "file:ding", steps: [
      { pics: [{ name: "tea", chance: 1 }], sec: 8 },
      { pics: [{ name: "bow", chance: 1 }], sec: 2 },
    ] },
  } };
  s.ctx.moodSoundAt = 0;
  s.ctx.body = body;
  s.run('rinaApply(body, "3:old")');
  s.fire();
  s.tick(10_000);
  assert.deepEqual(s.log.play, ["ding"]);
  assert.deepEqual(clone(s.log.react), [["tea", 8000, true], ["bow", 2000, true]]);
  const next = sandbox({ store: s.store, rnd: [0.99] });
  assert.equal(next.run('rinaPick("base_idle")'), "idle");
  assert.equal(next.run('rinaOn("bg_polish")'), null);
  s.ctx.Math.random = () => 0;
  s.run("body.events.bg_polish = { on: true, chance: 1 }; rinaApply(body)");
  s.fire();
  assert.deepEqual(clone(s.log.react.at(-1)), ["polish", 15000, true]);
});

test("ожидание стабильно до реакции, раздумий или сна. Чаепитие можно прервать", () => {
  const s = sandbox();
  let r = 0.8, bubble = false;
  s.ctx.Math.random = () => r;
  Object.assign(s.ctx, {
    online: true, moodTimer: 0, moodOfBubble: false, thinkPick: "", napPick: "", wakeDayNap() {},
    widgetPranks: { restPose: "" },
    $: () => ({ classList: { contains: () => !bubble } }),
    moodSound() {}, showMood: (pose) => { s.ctx.mood = pose; },
  });
  const widget = read("widget.js");
  for (const name of ["baseMood", "react", "settle", "setState"]) {
    s.run(widget.match(new RegExp("\\nfunction " + name + "\\([^]*?\\n\\}"))[0]);
  }
  s.run("settle()");
  assert.equal(s.ctx.mood, "idle-1");
  r = 0.79;
  s.run('settle(); setState("idle"); settle()');
  assert.equal(s.ctx.mood, "idle-1");
  s.run('reactEv("bg_polish")');
  s.tick(14999);
  s.run("settle()");
  assert.equal(s.ctx.mood, "polish");
  s.tick(1);
  assert.equal(s.ctx.mood, "idle");
  r = 0.85;
  s.run('setState("think"); setState("idle")');
  assert.equal(s.ctx.mood, "idle-1");
  r = 0.1;
  s.run('setState("sleep"); setState("idle")');
  assert.equal(s.ctx.mood, "idle");
  s.run('reactEv("bg_polish"); setState("sleep")');
  assert.equal(s.ctx.mood, "sleep");
  s.run('widgetPranks.restPose = "tea"; settle()');
  assert.equal(s.ctx.mood, "tea", "между репликами продлённой корзины Рина пьёт чай");
  assert.equal(s.ctx.state, "sleep", "проделка не меняет режим сна");
  s.run('widgetPranks.restPose = ""; settle()');
  assert.equal(s.ctx.mood, "sleep", "после перерыва возвращается ночная поза");
  s.run('setState("idle"); reactEv("bg_polish"); setState("think")');
  assert.equal(s.ctx.mood, "think");
  s.run('setState("idle"); reactEv("bg_polish"); online = false; settle()');
  assert.equal(s.ctx.mood, "offline");
  s.run('online = true; reactEv("bg_polish")');
  bubble = true;
  s.run("settle()");
  assert.equal(s.ctx.mood, "idle");
  assert.equal(s.ctx.moodUntil, 0);
  bubble = false;
  s.run('reactEv("bg_polish")');
  s.tick(1000);
  s.run('react("remind", 20000)');
  s.tick(14000);
  assert.equal(s.ctx.mood, "remind", "таймер сцены не должен закрыть напоминание");
  s.tick(6000);
  assert.equal(s.ctx.mood, "idle");
});

test("цепочка шагов: пробуждение 1,3 с → 4,5 с; другая реакция, «думает» или stop() обрывают", () => {
  const s = sandbox();
  s.run("reactEv('sleep_wake')");
  assert.deepEqual(clone(s.log.react), [["surprised", 1300, false]]);
  s.tick(1300);
  assert.deepEqual(clone(s.log.react), [["surprised", 1300, false], ["hello", 4500, false]]);
  // Облачко пробуждения стоит на тот же срок (rinaStepMs) — после второго шага.
  assert.equal(s.run("rinaStepMs('sleep_wake', 0)"), 1300);
  // Другая реакция посреди шага — второго шага нет.
  const s2 = sandbox();
  s2.run("reactEv('sleep_wake')");
  s2.tick(500);
  s2.run("react('tea', 6000, true)");
  s2.tick(2000);
  assert.deepEqual(clone(s2.log.react).map((x) => x[0]), ["surprised", "tea"]);
  // Начала думать (setState: moodUntil = 0) — второго шага нет.
  const s3 = sandbox();
  s3.run("reactEv('sleep_wake')");
  s3.tick(500);
  s3.ctx.state = "think"; s3.ctx.moodUntil = 0;
  s3.tick(2000);
  assert.deepEqual(clone(s3.log.react).map((x) => x[0]), ["surprised"]);
  // stop() — своя проверка (разбудили тычком, новостей нет).
  const s4 = sandbox();
  s4.run("reactEv('sleep_wake', { stop: () => true })");
  s4.tick(2000);
  assert.deepEqual(clone(s4.log.react).map((x) => x[0]), ["surprised"]);
  // Три шага из админки — все по очереди, у каждого свои секунды.
  const s5 = sandbox();
  s5.run(`rinaApply(${JSON.stringify({ events: { task_done: { steps: [
    { pics: [{ name: "gasp", chance: 1 }], sec: 1 }, { pics: [{ name: "happy", chance: 1 }], sec: 2 }, { pics: [{ name: "bow", chance: 1 }], sec: 0.5 }] } } })})`);
  s5.run("reactEv('task_done')");
  s5.tick(10_000);
  assert.deepEqual(clone(s5.log.react), [["gasp", 1000, false], ["happy", 2000, false], ["bow", 500, false]]);
});

test("rinaPose, basePick: облачко без своей позы при «выкл.», основа не моргает", () => {
  const s = sandbox();
  assert.equal(s.run("rinaPose('reply_happy')"), "happy");
  assert.equal(s.run("rinaPose('notice_evening')"), "analysis");
  assert.equal(s.run("rinaPose('words_forget')"), "forget");
  s.run("RINA.events.reply_happy.on = false");
  assert.equal(s.run("rinaPose('reply_happy')"), undefined);
  assert.equal(s.run("rinaPose('нет_такого')"), undefined);
  // Поза облачка от bubble-события: выключено — false (say без позы, и поза по эмоции не подставляется).
  assert.equal(s.run("rinaMood('notice_evening')"), "analysis");
  s.run("RINA.events.notice_evening.on = false");
  assert.equal(s.run("rinaMood('notice_evening')"), false);
  // Основа по умолчанию.
  assert.equal(s.run("basePick('base_pout', 'pout')"), "pout");
  assert.equal(s.run("basePick('base_due', 'angry')"), "angry");
  assert.equal(s.run("basePick('нет_такого', 'idle')"), "idle");
  // Два варианта: пока основа та же — та же картинка; сменилась и вернулась — выбор заново.
  s.run(`rinaApply(${JSON.stringify({ events: { base_idle: { steps: [{ pics: [{ name: "idle", chance: 1 }, { name: "tea", chance: 1 }] }] } } })})`);
  s.ctx.Math.random = () => 0.9;
  assert.equal(s.run("basePick('base_idle', 'idle')"), "tea");
  s.ctx.Math.random = () => 0.1;
  assert.equal(s.run("basePick('base_idle', 'idle')"), "tea");
  s.run("basePick('base_pout', 'pout')");
  assert.equal(s.run("basePick('base_idle', 'idle')"), "idle");
});

test("тычки (quipEv): поза облачка и позы одна, держится секунды события, звук-файл — до облачка", () => {
  const fun = read("fun.js");
  const quipEv = fun.match(/\nfunction quipEv\([^]*?\n\}/)?.[0];
  assert.ok(quipEv, "в fun.js нет quipEv");
  const s = sandbox();
  const order = [];
  s.ctx.play = (n) => order.push(["play", n]);
  s.ctx.say = (t, o) => order.push(["say", t, o.mood, o.quiet, o.ms]);
  const react = s.ctx.react;
  s.ctx.react = (...a) => { order.push(["react", ...a]); react(...a); };
  s.run(quipEv);
  s.run("quipEv('Всё, я обиделась', 'poke_sulk_start', 4000)");
  assert.deepEqual(clone(order), [["play", "oops"], ["say", "Всё, я обиделась", "angry", true, 4000], ["react", "angry", 4300, true]]);
  order.length = 0;
  s.run("quipEv('Хватит', 'poke_annoyed', 3200); quipEv('Ну и ладно', 'poke_sulk', 2600); quipEv('Ладно', 'poke_forgive', 3500); quipEv('Ой', 'poke_pet', 4000)");
  assert.deepEqual(clone(order.filter((x) => x[0] === "react")).map((x) => [x[1], x[2], x[3]]),
    [["worried", 8000, false], ["pout", 2900, false], ["bow", 3800, false], ["shy", 4300, false]]);
  assert.deepEqual(clone(order.filter((x) => x[0] === "say")).map((x) => [x[2], x[3]]), [["worried", false], ["pout", false], ["bow", false], ["shy", false]]);
  // Выключено: реплика без позы (mood: false), реакции и звука нет.
  order.length = 0;
  s.run("RINA.events.poke_sulk_start.on = false; quipEv('Всё', 'poke_sulk_start', 4000)");
  assert.deepEqual(clone(order), [["say", "Всё", false, false, 4000]]);
});

test("каждое событие из кода программы есть в наборе по умолчанию", () => {
  const ids = new Set(Object.keys(D.events));
  const used = new Set();
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".js") && !["rina-default.js", "rinaset.js"].includes(x))) {
    const src = read(f);
    for (const [, id] of src.matchAll(/\b(?:reactEv|rinaPose|rinaMood|rinaRoll|rinaPick|rinaStepMs|basePick|rinaOn|rinaFile)\("([a-z0-9_]+)"/g)) used.add(id);
    for (const [, id] of src.matchAll(/quipEv\([^;]*?, "([a-z0-9_]+)"/g)) used.add(id);
    for (const [, left, right] of src.matchAll(/\b(?:reactEv|rinaPose|rinaMood)\([^\n]*?\? "([a-z]+_[a-z0-9_]+)" : "([a-z]+_[a-z0-9_]+)"/g)) {
      used.add(left);
      used.add(right);
    }
  }
  for (const id of [...used].filter((x) => !x.endsWith("_"))) assert.ok(ids.has(id), `${id} нет в rina-default.js`);
  // Вычисляемые: reply_<эмоция> (EMOTION_MOOD), notice_* (NOTICE_EV), rate_* (rateEv), party_flame* (рубежи), tour_<id> (TOUR_STEPS).
  const widget = widgetSrc();
  const emo = Object.keys(eval(`(${widget.match(/const EMOTION_MOOD = (\{[^}]+\})/)[1]})`));
  for (const e of emo) assert.ok(ids.has(`reply_${e}`), `reply_${e}`);
  for (const [, id] of widget.match(/const NOTICE_EV = \{[^}]+\}/)[0].matchAll(/"(notice_\w+)"/g)) assert.ok(ids.has(id), id);
  const rateEv = vm.runInNewContext(read("rate.js").match(/const rateEv = [^\n]+/)[0] + ";rateEv");
  for (let v = 1; v <= 10; v++) assert.ok(ids.has(rateEv(v)), `оценка ${v}`);
  for (const n of [7, 30, 100]) assert.ok(ids.has(`party_flame${n}`));
  for (const [, id] of read("tour.js").matchAll(/\{ id: "(\w+)"/g)) assert.ok(ids.has(`tour_${id}`), `tour_${id}`);
  // В коде не осталось react("поза", мс) и say(…, { mood: "поза" }) с константой — всё через набор.
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".js") && x !== "rina-default.js")) {
    const src = read(f);
    assert.equal((src.match(/\breact\("[\w-]+"/g) ?? []).length, 0, `${f}: react("поза", …)`);
    assert.equal((src.match(/mood: "[\w-]+"/g) ?? []).length, 0, `${f}: mood: "поза"`);
  }
});

test("say(): поза ответа из набора, mood: false — без позы, quiet — без звука позы; приоритеты прежние", () => {
  const widget = widgetSrc();
  const say = widget.match(/\nfunction say\([^]*?\n\}/)?.[0] ?? "";
  assert.match(say, /mood: as = null, quiet = false,/);
  // Записала — reply_marked / reply_plans / reply_write; список — reply_list; иначе reply_<эмоция> (незнакомая — neutral).
  assert.match(say, /const pick = as === false \? null : as \?\? \(marked \? rinaPose\("reply_marked"\) : changes\.length \? rinaPose\(changes\.every\(\(c\) => c\.kind === "event"\) \? "reply_plans" : "reply_write"\)/);
  assert.match(say, /emo === "neutral" && listy\(text\) \? rinaPose\("reply_list"\) : rinaPose\("reply_" \+ emo\)\)/);
  // Держится 30 мин / пока висит облачко (moodOfBubble), «стираю память» — свой один показ.
  assert.match(say, /if \(pick\) \{\s*react\(pick, pick === "forget" \? 0 : 30 \* 60_000, quiet\);\s*moodOfBubble = pick !== "forget";\s*\}/);
  // «Думает» — поверх любой реакции, основа «дуется» при обиде.
  assert.match(widget, /if \(s === "think"\) \{ clearTimeout\(moodTimer\); moodUntil = 0; thinkPick = rinaPick\("base_think"\)/);
  assert.match(widget.match(/function baseMood\(\) \{[^]*?\n\}/)[0], /if \(state === "think"\) return thinkPick;[^]*?return basePick\("base_pout", "pout"\);/);
});
