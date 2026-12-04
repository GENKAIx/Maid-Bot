import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setToken } from "../src/api.ts";
import { editDeskList, gameInput, hasList, inList, NO_PC, withName, withoutName } from "../src/pcskip.ts";

// Учёт времени за ПК на сайте (пачка 9 ревью, И-03, решение 64): «Настройки → Программа» — выключатель этого ПК (через мост
// программы, в браузере — строка, где он), пауза на час, список игр и «Не считаются» (в учётной записи, /api/desktop/prefs);
// «Обзор → Компьютер» — «не считать» в выборе у строки программы. Правка списка берёт список с сервера, а не с экрана: правка с
// другого ПК не теряется; сервер не взял (kept) — ещё раз со свежим.

const store = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k),
};
const read = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { "Content-Type": "application/json" } });

test("имена: без регистра и .exe, без повторов; ввод игры — имя без пути", () => {
  assert.ok(inList(["Telegram.exe"], "telegram"));
  assert.ok(!inList(undefined, "x"));
  assert.deepEqual(withName(["a.exe"], "A"), ["a.exe"], "уже есть — не повторяется");
  assert.deepEqual(withName(["a.exe"], " b "), ["a.exe", "b"]);
  assert.deepEqual(withoutName(["a.exe", "B"], "a"), ["B"]);
  assert.equal(gameInput("  hades.exe "), "hades.exe");
  for (const bad of ["", "   ", "C:\Games\hades.exe", "x".repeat(201)]) assert.equal(gameInput(bad), null, bad);
});

test("списков нет, пока программа на ПК не вошла в учётную запись: список игр с сайта не заводится", () => {
  assert.equal(hasList(null, "skip"), false);
  assert.equal(hasList({ user: 1, rev: 0, prefs: {} }, "skip"), false);
  assert.equal(hasList({ user: 1, rev: 3, prefs: { accent: "green" } }, "skip"), true);
  assert.equal(hasList({ user: 1, rev: 3, prefs: { accent: "green" } }, "games"), false, "пустой список с сайта затёр бы список программы");
  assert.equal(hasList({ user: 1, rev: 3, prefs: { games: [] } }, "games"), true);
});

test("правка списка — от того, что на сервере сейчас; не взял (правили в другом месте) — ещё раз со свежим", async () => {
  setToken("good-key");
  const posts: unknown[] = [];
  let server = { user: 1, rev: 4, prefs: { skip: ["Steam"], games: ["dota2.exe"] } as Record<string, string[]> };
  let refuse = 1;
  globalThis.fetch = (async (_p: string, init?: RequestInit) => {
    if (init?.method !== "POST") return json(server);
    const body = JSON.parse(String(init.body)) as { base: number; prefs: Record<string, string[]> };
    posts.push(body);
    if (refuse-- > 0) { server = { ...server, rev: 5, prefs: { ...server.prefs, skip: ["Steam", "Discord"] } }; return json({ ...server, kept: ["skip"] }); }
    server = { ...server, rev: server.rev + 1, prefs: { ...server.prefs, ...body.prefs } };
    return json({ ...server, kept: [] });
  }) as typeof fetch;
  const r = await editDeskList("skip", (l) => withName(l, "Telegram"));
  assert.deepEqual(r.prefs.skip, ["Steam", "Discord", "Telegram"], "правка с другого места (Discord) не потерялась");
  assert.deepEqual(posts.map((p) => (p as { base: number }).base), [4, 5]);
  // Программа на ПК не входила — понятная причина, на сервер ничего не уходит.
  server = { user: 1, rev: 0, prefs: {} };
  await assert.rejects(editDeskList("skip", (l) => l), new RegExp(NO_PC.slice(0, 20)));
  assert.equal(posts.length, 2);
});

test("«Настройки → Программа»: выключатель только в программе (мост), в браузере — где он; пауза видна и снимается", async () => {
  const { trackHint } = await import("../src/screens/PcTracking.tsx");
  assert.match(trackHint(null, false), /в программе «Горничная» на компьютере/);
  assert.match(trackHint({ enabled: false, consent: "no", pauseUntil: null }, true), /ничего не считает и не пишет на диск/);
  assert.match(trackHint({ enabled: true, consent: "yes", pauseUntil: new Date(2026, 11, 4, 15, 40).toISOString() }, true), /На паузе до 15:40/);
  const src = read("screens/PcTracking.tsx");
  assert.match(src, /role="switch" aria-checked=\{tr\.enabled\}/);
  assert.match(src, /\{canTrack && tr && \(/, "выключатель — только если программа умеет (мост)");
  assert.match(src, /saveTracker\(\{ pause: false \}\)/);
  assert.match(read("screens/Settings.tsx"), /<Group id="pc" title="Время за компьютером">\s*<PcTracking \/>/);
  assert.match(read("screens/Widget.tsx"), /saveTracker\?\(patch: \{ enabled\?: boolean; pause\?: boolean \}\)/);
  const preload = readFileSync(new URL("../../desktop/src/preload-app.js", import.meta.url), "utf8");
  assert.match(preload, /saveTracker: \(patch\) => ipcRenderer\.invoke\("app:tracker-set", patch\)/);
});

test("«Обзор → Компьютер»: «не считать» в выборе у строки, исключённая помечена, «Отменить» в плашке", () => {
  const src = read("screens/PcCard.tsx");
  assert.match(src, /\{skip && <option value="skip">не считать<\/option>\}/);
  assert.match(src, /value=\{off \? "skip" : kind\}/);
  assert.match(src, /больше не считается\. Уже посчитанное остаётся\./);
  assert.match(src, /skip=\{skipOn \? skipList : null\}/, "пока программа не входила в учётную запись — пункта нет");
});
