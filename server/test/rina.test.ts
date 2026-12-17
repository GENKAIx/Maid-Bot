import assert from "node:assert/strict";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { ALBUM } from "../src/album.ts";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { config } from "../src/config.ts";
import { Store } from "../src/db.ts";
import { Pipeline } from "../src/pipeline.ts";
import {
  canonRina, checkRina, defaultBody, loadRina, markupOk, parseRinaDefault, refreshRina, resetRina, RINA_DEFAULT_FILE, RINA_RELOAD_MS,
  rinaDefaults, rinaPublic, rinaTag, rinaView, saveRinaDraft, visibleText, type RinaBody,
} from "../src/rina.ts";

// «Редактор Рины» (rina.ts, шаг 43): набор «как в коде» из desktop/renderer/rina-default.js, проверка, черновик, публикация,
// возврат, доставка программе (/api/rina с ETag, тег в /api/today). Методы хранилища на обеих базах — в data.test.ts.

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const reds = (b: unknown) => checkRina(b).filter((p) => p.level === "red");
const yellows = (b: unknown) => checkRina(b).filter((p) => p.level === "yellow");

test("умолчание: файл разбирается как строгий JSON, позы — ровно ALBUM, без красного", () => {
  const d = parseRinaDefault(fs.readFileSync(RINA_DEFAULT_FILE, "utf8"));
  assert.deepEqual([...d.meta.poses].sort(), [...ALBUM].sort(), "meta.poses = ALBUM (= MOODS виджета)");
  assert.deepEqual(d.meta.sounds, ["ding", "hey", "oops", "pop", "send"]);
  assert.deepEqual(Object.keys(d.events).sort(), Object.keys(d.meta.events).sort(), "у каждого события — meta");
  assert.deepEqual(Object.keys(d.phrases).sort(), Object.keys(d.meta.phrases).sort(), "у каждого набора — meta");
  assert.deepEqual(reds(defaultBody()), []);
  assert.deepEqual(rinaDefaults(), d);
  assert.ok(!("meta" in defaultBody()));
  assert.throws(() => parseRinaDefault("var x = {};"), /RINA_DEFAULT/);
});

test("редактор: утренняя реакция и позы с дефисом в шагах и фразах", () => {
  const d = rinaDefaults();
  assert.equal(d.meta.events.bg_polish.kind, "react");
  assert.equal(d.meta.events.bg_polish.chance, true);
  assert.equal(d.events.bg_polish.chance, 0.1);
  assert.equal(d.events.bg_polish.steps[0].pics[0].name, "polish");
  const b = clone(defaultBody());
  b.events.bg_polish.steps[0].pics = [{ name: "clean-2", chance: 1 }];
  const key = Object.keys(b.phrases)[0];
  b.phrases[key] = [{ t: "Готово", m: "clipboard-3" }];
  assert.deepEqual(reds(b), []);
  b.events.bg_polish.steps[0].pics[0].name = "clean-4";
  assert.deepEqual(reds(b).map((p) => p.path), ["events.bg_polish.steps.0.pics.0.name"]);
});

test("редактор: открытие и сохранение старого набора не меняют его настройки и не дописывают новые ключи", async () => {
  const store = await Store.open(":memory:");
  try {
    const old: RinaBody = {
      v: 1, phrases: { back: [{ t: "С возвращением!" }], backNews: [{ t: "Есть новости!" }] },
      events: {
        bg_chores_morning: { on: false, sound: "none", steps: [{ pics: [{ name: "clean", chance: 1 }], sec: 8 }] },
        sleep_wake: { ...rinaDefaults().events.sleep_wake, on: false },
        sleep_back_news: rinaDefaults().events.sleep_back_news, bg_bedtime: rinaDefaults().events.bg_bedtime,
      },
    };
    await store.addRinaVersion({ body: canonRina(old), hash: "ab".repeat(32), at: "2026-11-30T10:00:00.000Z", by: 1, reason: "утро", source: "publish", from_version: null });
    await loadRina(store);
    const v = await rinaView(store, 1);
    assert.ok(v.defaults.events.bg_polish);
    assert.ok(v.defaults.phrases.napJoke.length);
    assert.deepEqual(reds({ ...old, phrases: { ...old.phrases, napJoke: v.defaults.phrases.napJoke } }), []);
    assert.deepEqual(v.draft.body, old);
    assert.deepEqual(reds(v.draft.body), []);
    const saved = await saveRinaDraft(store, 1, { rev: v.draft.rev, body: v.draft.body });
    assert.equal(saved.differs, false);
    assert.deepEqual((await rinaView(store, 1)).draft.body, old);
    assert.deepEqual(rinaPublic().body, old);
  } finally {
    resetRina();
    await store.close();
  }
});

test("canonRina: ключи по алфавиту, порядок массивов как есть", () => {
  assert.equal(canonRina({ b: 1, a: [{ y: 2, x: 1 }, 3] }), '{"a":[{"x":1,"y":2},3],"b":1}');
});

test("разметка и видимый текст фраз", () => {
  for (const t of ["[ой]Ой[/]!", "без разметки", "[а]x[/] и [б]y[/]"]) assert.ok(markupOk(t), t);
  for (const t of ["[ой]Ой", "Ой[/]", "[а][б]x[/][/]", "a ] b", "[]x[/]", "[а]x[/][/]"]) assert.ok(!markupOk(t), t);
  assert.equal(visibleText("[золото]Красивый[/], да?"), "Красивый, да?");
});

test("checkRina: красное — позы, шансы, секунды, звук, шаги, картинки, наборы, фразы; жёлтое — длина, часы, выключенная группа", () => {
  const d = rinaDefaults();
  const reactId = Object.keys(d.meta.events).find((id) => d.meta.events[id].kind === "react" && !d.meta.events[id].fixed)!;
  const chanceId = Object.keys(d.meta.events).find((id) => d.meta.events[id].chance)!;
  const bubbleId = Object.keys(d.meta.events).find((id) => d.meta.events[id].kind === "bubble" && !d.meta.events[id].fixed)!;
  const baseId = Object.keys(d.meta.events).find((id) => d.meta.events[id].kind === "base")!;
  const setKey = Object.keys(d.meta.phrases).find((k) => !d.meta.phrases[k].vars.length)!;
  const varKey = Object.keys(d.meta.phrases).find((k) => d.meta.phrases[k].vars.includes("n"))!;
  const at = (b: unknown, path: string) => checkRina(b).filter((p) => p.path === path).map((p) => p.level);

  let b = clone(defaultBody()) as RinaBody & Record<string, unknown>;
  b.events[reactId].steps[0].pics[0].name = "nope";
  b.events[reactId].steps[0].sec = 0.2;
  b.events[reactId].sound = "file:boom";
  b.events[chanceId].chance = 1.5;
  b.events[bubbleId].steps[0].sec = 99999; // у облачка секунды не правятся — не проверяются
  b.events[baseId].on = false;
  (b.events as Record<string, unknown>).unknown_event = { on: true, steps: [], sound: "auto" };
  (b.phrases as Record<string, unknown>).unknownSet = [{ t: "x" }];
  assert.deepEqual(at(b, `events.${reactId}.steps.0.pics.0.name`), ["red"]);
  assert.deepEqual(at(b, `events.${reactId}.steps.0.sec`), ["red"]);
  assert.deepEqual(at(b, `events.${reactId}.sound`), ["red"]);
  assert.deepEqual(at(b, `events.${chanceId}.chance`), ["red"]);
  assert.deepEqual(at(b, `events.${bubbleId}.steps.0.sec`), []);
  assert.deepEqual(at(b, `events.${baseId}.on`), ["red"]);
  assert.deepEqual(at(b, "events.unknown_event"), ["red"]);
  assert.deepEqual(at(b, "phrases.unknownSet"), ["red"]);
  assert.ok(checkRina(b).every((p) => typeof p.text === "string" && p.text.length > 3));

  b = clone(defaultBody()) as RinaBody & Record<string, unknown>;
  b.events[reactId].steps = [1, 2, 3, 4].map(() => clone(b.events[reactId].steps[0]));
  b.events[bubbleId].steps.push(clone(b.events[bubbleId].steps[0]));
  b.events[chanceId].steps[0].pics = Array.from({ length: 9 }, () => ({ name: "idle", chance: 1 }));
  assert.deepEqual(at(b, `events.${reactId}.steps`), ["red"], "больше 3 шагов");
  assert.deepEqual(at(b, `events.${bubbleId}.steps`), ["red"], "у облачка — ровно 1 шаг");
  assert.deepEqual(at(b, `events.${chanceId}.steps.0.pics`), ["red"], "больше 8 картинок");
  b = clone(defaultBody()) as RinaBody & Record<string, unknown>;
  b.events[reactId].steps[0].pics = [{ name: "idle", chance: 0 }];
  assert.deepEqual(at(b, `events.${reactId}.steps.0.pics.0.chance`), ["red"]);
  b.events[reactId].steps[0].pics = [];
  assert.deepEqual(at(b, `events.${reactId}.steps.0.pics`), ["red"]);

  b = clone(defaultBody()) as RinaBody & Record<string, unknown>;
  b.phrases[setKey] = [
    { t: "" }, { t: "x".repeat(201) }, { t: "[ой]Ой" }, { t: "{n} раз" }, { t: "ок", m: "nope" }, { t: "ок", h: [1, 25] }, { t: "ок", day: "so" as "good" },
    { t: "[маркер]" + "я".repeat(95) + "[/]" },
  ];
  b.phrases[varKey] = [{ t: "Осталось {n}" }];
  assert.deepEqual(at(b, `phrases.${setKey}.0.t`), ["red"], "пустая");
  assert.deepEqual(at(b, `phrases.${setKey}.1.t`), ["red"], "длиннее 200");
  assert.deepEqual(at(b, `phrases.${setKey}.2.t`), ["red"], "разметка");
  assert.deepEqual(at(b, `phrases.${setKey}.3.t`), ["red"], "подстановки нет в наборе");
  assert.deepEqual(at(b, `phrases.${setKey}.4.m`), ["red"]);
  assert.deepEqual(at(b, `phrases.${setKey}.5.h`), ["red"]);
  assert.deepEqual(at(b, `phrases.${setKey}.6.day`), ["red"]);
  assert.deepEqual(at(b, `phrases.${setKey}.7.t`), ["yellow"], "длиннее 90 видимых");
  assert.deepEqual(at(b, `phrases.${varKey}.0.t`), [], "своя подстановка");
  b.phrases[setKey] = [];
  assert.deepEqual(at(b, `phrases.${setKey}`), ["red"], "пустой набор");
  b.phrases[setKey] = [{ t: "утро", h: [5, 11] }, { t: "вечер", h: [18, 23] }];
  assert.deepEqual(at(b, `phrases.${setKey}`), ["yellow"], "часть суток без фраз к часу");
  b.phrases[setKey] = [{ t: "утро", h: [5, 11] }, { t: "всегда" }];
  assert.deepEqual(at(b, `phrases.${setKey}`), [], "фраза без часов закрывает сутки");

  b = clone(defaultBody()) as RinaBody & Record<string, unknown>;
  const g = d.meta.events[reactId].group;
  for (const id of Object.keys(d.meta.events)) if (d.meta.events[id].group === g && d.meta.events[id].kind !== "base") b.events[id].on = false;
  assert.deepEqual(yellows(b).filter((p) => p.path === `groups.${g}`).length, 1, "вся группа выключена");
  assert.deepEqual(at({ v: 2, events: {}, phrases: {} }, "v"), ["red"]);
  assert.deepEqual(checkRina(5).map((p) => p.level), ["red"]);
});

test("редактор Рины: у напоминания остаются название и время, у кнопки — короткая подпись", () => {
  const problems = (key: string, t: string) => reds({ v: 1, events: {}, phrases: { [key]: [{ t }] } });
  for (const key of ["softHabitTime", "softHabitTimeTy"]) {
    assert.deepEqual(problems(key, "В {time} — [маркер]{title}[/]."), [], key);
    for (const t of ["В {time}", "{title}", "[правка={title}]план[/] в {time}", "{title} {time} {когда}", "{title} {time} {"]) {
      assert.equal(problems(key, t)[0]?.path, `phrases.${key}.0.t`, t);
    }
  }
  for (const key of ["softHabit", "softTask", "softTaskPast", "softYesterday"]) {
    assert.deepEqual(problems(key, "В списке [маркер]{title}[/]"), []);
    assert.equal(problems(key, "Без названия")[0]?.path, `phrases.${key}.0.t`);
    assert.equal(problems(key, "{title} {time}")[0]?.path, `phrases.${key}.0.t`);
  }
  for (const key of ["softTasks", "softGroup", "softGroupYesterday", "softReply", "softThanks"]) {
    assert.deepEqual(problems(key, "[золото]Пример[/]"), []);
    assert.equal(problems(key, "{title}")[0]?.path, `phrases.${key}.0.t`);
  }
  for (const t of ["Хорошо", "Окей", "Спасибо", "а".repeat(16)]) assert.deepEqual(problems("softAck", t), []);
  for (const t of ["", "а".repeat(17), "Хо\nрошо", "Ок\tей", "[ой]Ой[/]", "{title}", "<b>Да</b>", "Ок\u2028ей"]) {
    assert.equal(problems("softAck", t)[0]?.path, "phrases.softAck.0.t", t);
  }
});

test("checkRina: ключи из прототипа (constructor, toString, __proto__) — неизвестные событие и набор, без падения", () => {
  const step = [{ pics: [{ name: "idle", chance: 1 }], sec: 1 }];
  // Так тело приходит в ручку: из JSON, где «__proto__» — обычный свой ключ.
  const b = JSON.parse(JSON.stringify({
    v: 1,
    events: { constructor: { on: true, steps: step }, hasOwnProperty: { on: true, steps: step } },
    phrases: { toString: [{ t: "привет {n}" }], constructor: [{ t: "hi" }] },
  }).replace('"hasOwnProperty"', '"__proto__"'));
  assert.ok(Object.keys(b.events).includes("__proto__"));
  const r = reds(b).map((p) => p.path);
  for (const p of ["events.constructor", "events.__proto__", "phrases.toString", "phrases.constructor"]) assert.ok(r.includes(p), p);
});

// ——— Ручки: тем же путём, что сайт и программа (вход → код → /api/admin/rina…).

const OWNER = "1001", FRIEND = "2002";

async function stand() {
  config.allowedChatIds.splice(0, Infinity, OWNER, FRIEND);
  config.adminChatIds.splice(0, Infinity);
  const store = await Store.open(":memory:");
  await store.createUser({ login: "owner", passwordHash: await hashPassword("owner-pass-1"), tz: "Europe/Moscow", chatId: OWNER, name: "Хозяин" });
  await store.createUser({ login: "friend", passwordHash: await hashPassword("friend-pass-1"), tz: "Europe/Moscow", chatId: FRIEND });
  const codes: string[] = [];
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}"), adminCode: async (_u: unknown, text: string) => void codes.push(text.match(/\d{6}/)![0]) }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (p: string, token: string, body?: unknown, method?: string, headers: Record<string, string> = {}) => {
    const r = await fetch(base + p, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    return { status: r.status, etag: r.headers.get("etag"), vary: r.headers.get("vary"), text, body: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
  };
  const login = async (l: string, pw: string) => (await (await fetch(base + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ login: l, password: pw }) })).json()).token as string;
  return { store, codes, call, login, close: async () => { server.close(); await store.close(); } };
}

interface View {
  draft: { body: RinaBody; rev: number; base_version: number; updated_at: string };
  published: { version: number; tag: string; at: string } | null;
  versions: { version: number; at: string; reason: string; source: string; from_version: number | null }[];
  defaults: { meta: unknown };
  problems: { level: string; path: string; text: string }[];
  differs: boolean;
}

test("ручки «Редактора Рины»: доступ, черновик, 409, публикация, /api/rina с ETag, тег в /api/today, возврат, журнал", async () => {
  const s = await stand();
  try {
    resetRina();
    await loadRina(s.store);
    const owner = await s.login("owner", "owner-pass-1");
    const friend = await s.login("friend", "friend-pass-1");
    const d = rinaDefaults();
    const eid = Object.keys(d.meta.events).find((id) => d.meta.events[id].kind === "react" && !d.meta.events[id].fixed)!;
    const pkey = Object.keys(d.meta.phrases)[0];

    // Доступ: не админу — 404, админу без подтверждённого входа — 403.
    for (const [p, body, method] of [["/api/admin/rina"], ["/api/admin/rina/draft", { body: {}, rev: 1 }, "PUT"], ["/api/admin/rina/publish", { reason: "проверка", rev: 1 }],
      ["/api/admin/rina/restore", { version: 0 }], ["/api/admin/rina/versions/0"]] as [string, unknown?, string?][]) {
      assert.equal((await s.call(p, friend, body, method)).status, 404, `друг: ${p}`);
      assert.equal((await s.call(p, owner, body, method)).status, 403, `без кода: ${p}`);
    }

    // Программе: v0, ETag и 304; в /api/today — тот же тег.
    const r0 = await s.call("/api/rina", friend);
    assert.equal(r0.status, 200);
    assert.equal(r0.body.version, 0);
    assert.match(String(r0.body.tag), /^0:[0-9a-f]{16}$/);
    // Слабая метка: тело уходит то сжатым, то нет (compress.ts); Vary — и у 200, и у 304.
    assert.equal(r0.etag, `W/"${r0.body.tag}"`);
    assert.equal(r0.vary, "Accept-Encoding");
    assert.equal(canonRina(r0.body.body), canonRina(defaultBody()));
    assert.ok(!("meta" in (r0.body.body as object)));
    const r0b = await s.call("/api/rina", friend, undefined, "GET", { "if-none-match": r0.etag! });
    assert.deepEqual([r0b.status, r0b.text, r0b.vary, r0b.etag], [304, "", "Accept-Encoding", r0.etag]);
    assert.equal((await s.call("/api/today", friend)).body.rina, r0.body.tag);

    assert.equal((await s.call("/api/admin/code", owner, {})).status, 200);
    assert.equal((await s.call("/api/admin/confirm", owner, { code: s.codes[0] })).status, 200);

    // GET создаёт черновик из действующей версии (v0).
    const g = await s.call("/api/admin/rina", owner);
    assert.equal(g.status, 200);
    let v = g.body as unknown as View;
    assert.deepEqual([v.draft.rev, v.draft.base_version, v.published, v.versions, v.differs], [1, 0, null, [], false]);
    assert.equal(canonRina(v.draft.body), canonRina(defaultBody()));
    assert.ok(v.defaults.meta, "умолчание — с meta");
    assert.ok(v.problems.every((p) => p.level !== "red"));
    assert.equal((await s.call("/api/admin/rina", owner)).body.draft && ((await s.call("/api/admin/rina", owner)).body as unknown as View).draft.rev, 1, "второй GET черновик не трогает");

    // Публиковать нечего: совпадает с опубликованным; без причины — 400.
    let pub = await s.call("/api/admin/rina/publish", owner, { reason: "проверка", rev: 1 });
    assert.deepEqual([pub.status, pub.body.error], [400, "Черновик совпадает с опубликованным"]);
    assert.equal((await s.call("/api/admin/rina/publish", owner, { rev: 1 })).status, 400);

    // Черновик: правка с верным rev, мягкая проверка (красное сохраняется), чужой rev — 409 с нынешним rev.
    const body = clone(v.draft.body);
    body.events[eid].steps[0].pics = [{ name: "nope", chance: 1 }];
    let put = await s.call("/api/admin/rina/draft", owner, { body, rev: 1 }, "PUT");
    assert.equal(put.status, 200);
    assert.equal(put.body.rev, 2);
    assert.equal(put.body.differs, true);
    assert.ok((put.body.problems as View["problems"]).some((p) => p.level === "red" && p.path === `events.${eid}.steps.0.pics.0.name`));
    const stale = await s.call("/api/admin/rina/draft", owner, { body, rev: 1 }, "PUT");
    assert.deepEqual([stale.status, stale.body.rev], [409, 2]);
    assert.equal((await s.call("/api/admin/rina/draft", owner, { body: "x", rev: 2 }, "PUT")).status, 400);
    assert.equal((await s.call("/api/admin/rina/draft", owner, { body: { v: 1, events: {}, phrases: { [pkey]: [{ t: "x".repeat(300_500) }] } }, rev: 2 }, "PUT")).status, 413);

    // Красное — публиковать нельзя (400 со списком).
    pub = await s.call("/api/admin/rina/publish", owner, { reason: "проверка", rev: 2 });
    assert.equal(pub.status, 400);
    assert.ok(Array.isArray(pub.body.problems) && (pub.body.problems as unknown[]).length > 0);

    // Исправить и опубликовать: версия 1, тег новый, /api/rina и /api/today — она же.
    body.events[eid].steps[0].pics = [{ name: "happy", chance: 2 }, { name: "giggle", chance: 1 }];
    body.phrases[pkey] = [{ t: "Секретная фраза владельца", m: "smug" }];
    put = await s.call("/api/admin/rina/draft", owner, { body: { ...body, meta: { x: 1 } }, rev: 2 }, "PUT");
    assert.deepEqual([put.status, put.body.rev], [200, 3]);
    assert.equal((await s.call("/api/admin/rina/publish", owner, { reason: "проверка", rev: 2 })).status, 409, "чужой rev");
    pub = await s.call("/api/admin/rina/publish", owner, { reason: "радостнее", rev: 3 });
    assert.equal(pub.status, 200);
    v = pub.body as unknown as View;
    assert.equal(v.published?.version, 1);
    assert.match(v.published!.tag, /^1:[0-9a-f]{16}$/);
    assert.deepEqual(v.versions.map((x) => [x.version, x.source, x.from_version, x.reason]), [[1, "publish", null, "радостнее"]]);
    assert.deepEqual([v.draft.base_version, v.differs], [1, false]);
    assert.equal(rinaTag(), v.published!.tag, "кэш процесса — сразу после публикации");
    const r1 = await s.call("/api/rina", friend, undefined, "GET", { "if-none-match": r0.etag! });
    assert.deepEqual([r1.status, r1.body.version, r1.etag], [200, 1, `W/"${v.published!.tag}"`]);
    assert.deepEqual((r1.body.body as RinaBody).events[eid].steps[0].pics, [{ chance: 2, name: "happy" }, { chance: 1, name: "giggle" }]);
    assert.ok(!("meta" in (r1.body.body as object)), "лишнее из запроса не сохраняется");
    assert.equal((await s.call("/api/rina", friend, undefined, "GET", { "if-none-match": `"${v.published!.tag}"` })).status, 304, "сильная форма той же метки — тоже 304");
    assert.equal((await s.call("/api/today", friend)).body.rina, v.published!.tag);

    const one = await s.call("/api/admin/rina/versions/1", owner);
    assert.deepEqual([one.status, one.body.version], [200, 1]);
    assert.equal((one.body.body as RinaBody).phrases[pkey][0].t, "Секретная фраза владельца");
    assert.equal(canonRina((await s.call("/api/admin/rina/versions/0", owner)).body.body), canonRina(defaultBody()));
    assert.equal((await s.call("/api/admin/rina/versions/7", owner)).status, 404);

    // Возврат «как в коде»: тело v0 в черновик (rev+1), опубликованная не меняется; публикация — v2 с source restore от v0.
    let rs = await s.call("/api/admin/rina/restore", owner, { version: 0 });
    assert.equal(rs.status, 200);
    v = rs.body as unknown as View;
    assert.deepEqual([v.draft.rev, v.published?.version, v.differs], [5, 1, true]);
    assert.equal(canonRina(v.draft.body), canonRina(defaultBody()));
    assert.equal((await s.call("/api/admin/rina/restore", owner, { version: 9 })).status, 404);
    assert.equal((await s.call("/api/admin/rina/restore", owner, { version: -1 })).status, 400);
    pub = await s.call("/api/admin/rina/publish", owner, { reason: "как было", rev: 5 });
    v = pub.body as unknown as View;
    assert.deepEqual(v.versions.map((x) => [x.version, x.source, x.from_version]), [[2, "restore", 0], [1, "publish", null]]);
    assert.equal(canonRina((await s.call("/api/rina", friend)).body.body), canonRina(defaultBody()));
    // Возврат v1: снова в черновик, публикация — v3 от v1.
    rs = await s.call("/api/admin/rina/restore", owner, { version: 1 });
    v = rs.body as unknown as View;
    pub = await s.call("/api/admin/rina/publish", owner, { reason: "вернуть радость", rev: v.draft.rev });
    assert.deepEqual((pub.body as unknown as View).versions[0], { version: 3, at: (pub.body as unknown as View).versions[0].at, reason: "вернуть радость", source: "restore", from_version: 1 });

    // Журнал: номера версий и причины, без текстов фраз; правки черновика не пишутся.
    const log = (await s.call("/api/admin/log", owner)).body as unknown as { action: string; detail: string; reason?: string }[];
    assert.deepEqual(log.filter((l) => l.action.startsWith("rina_")).map((l) => [l.action, l.detail]), [
      ["rina_publish", "v3"], ["rina_restore", "v1 → черновик"], ["rina_publish", "v2"], ["rina_restore", "v0 → черновик"], ["rina_publish", "v1"],
    ]);
    assert.ok(!JSON.stringify(log).includes("Секретная фраза"), "в журнале нет текстов фраз");
  } finally {
    resetRina();
    await s.close();
  }
});

test("кэш: refreshRina перечитывает раз в RINA_RELOAD_MS, без версий — v0", async () => {
  const store = await Store.open(":memory:");
  try {
    resetRina();
    const zero = rinaTag();
    assert.match(zero, /^0:/);
    await loadRina(store, 1000);
    assert.equal(rinaTag(), zero);
    await store.addRinaVersion({ body: canonRina(defaultBody()), hash: "ab".repeat(32), at: "2026-11-30T10:00:00.000Z", by: 1, reason: "x", source: "publish", from_version: null });
    assert.equal(await refreshRina(store, 1000 + RINA_RELOAD_MS - 1), false);
    assert.equal(rinaTag(), zero, "до срока — прежняя");
    assert.equal(await refreshRina(store, 1000 + RINA_RELOAD_MS), true);
    assert.equal(rinaTag(), `1:${"ab".repeat(8)}`);
  } finally {
    resetRina();
    await store.close();
  }
});
