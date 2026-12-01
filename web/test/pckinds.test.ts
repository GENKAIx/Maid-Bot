import assert from "node:assert/strict";
import { test } from "node:test";
import { kindOf, kindStats, looksLikeGame, parseKinds, setKind } from "../src/pckinds.ts";

// «Обзор → Компьютер» по видам (01.12.2026, решение 49): вид программы, выбор человека, суммы дня.

const row = (day_key: string, active_sec: number, apps: [string, number][], games: [string, number][] = []) => ({
  day_key, active_sec, apps: apps.map(([name, sec]) => ({ name, sec })), games: games.map(([name, sec]) => ({ name, sec })),
});

test("вид по умолчанию: игры трекера, работа и развлечения по списку, остальное — другое; выбор человека важнее", () => {
  assert.equal(kindOf("Code.exe", false, {}), "work");
  assert.equal(kindOf("vlc.exe", false, {}), "fun");
  assert.equal(kindOf("chrome.exe", false, {}), "other");
  assert.equal(kindOf("cs2", true, {}), "game");
  // Одна игра под разными именами — один ключ.
  assert.equal(kindOf("Counter-Strike 2", false, { counterstrike2: "work" }), "work");
  assert.equal(kindOf("chrome", false, { chrome: "fun" }), "fun");
});

test("setKind: выбор «как по умолчанию» из списка убирается, иной — записывается", () => {
  assert.deepEqual(setKind({}, "chrome.exe", false, "fun"), { chrome: "fun" });
  assert.deepEqual(setKind({ chrome: "fun" }, "chrome.exe", false, "other"), {});
  assert.deepEqual(setKind({}, "Code.exe", false, "work"), {});
  assert.deepEqual(setKind({}, "cs2", true, "other"), { counterstrike2: "other" });
});

test("parseKinds: пустое, испорченное и чужие виды — без ошибок", () => {
  assert.deepEqual(parseKinds(""), {});
  assert.deepEqual(parseKinds("{oops"), {});
  assert.deepEqual(parseKinds('{"chrome":"fun","x":"sleep"}'), { chrome: "fun" });
});

test("похоже на игру: Unreal-сборки и известные клиенты", () => {
  assert.ok(looksLikeGame("FortniteClient-Win64-Shipping.exe"));
  assert.ok(looksLikeGame("RobloxPlayerBeta.exe"));
  assert.ok(!looksLikeGame("chrome.exe"));
});

test("kindStats: остаток «за ПК» сверх списков — «другое», игры прежнего трекера не дублируются, день не длиннее суток", () => {
  const act = [
    row("2026-11-10", 7200, [["Code.exe", 3000], ["CastleBattle", 600]], [["Castle Battle", 600]]),
    row("2026-11-11", 90000, [["Code.exe", 60000], ["vlc", 40000]]),
  ];
  const s = kindStats(act, ["2026-11-10", "2026-11-11", "2026-11-12"], "2026-11-12", {});
  assert.equal(s.n, 2);
  const d10 = s.perDay.get("2026-11-10")!;
  assert.deepEqual([d10.work, d10.game, d10.other, d10.total], [3000, 600, 3600, 7200]);
  const d11 = s.perDay.get("2026-11-11")!;
  assert.equal(Math.round(d11.total), 86400);
  assert.equal(Math.round(d11.work + d11.fun + d11.other + d11.game), 86400);
  // Списки: одна строка на программу, игра — одна.
  assert.deepEqual(s.apps.map((a) => [a.name, a.kind]), [["Code", "work"], ["vlc", "fun"], ["Castle Battle", "game"]]);
});

test("kindStats: выбор человека пересчитывает все дни", () => {
  const act = [row("2026-11-10", 3600, [["chrome.exe", 3600]])];
  assert.equal(kindStats(act, ["2026-11-10"], "2026-11-10", { chrome: "fun" }).sums.fun, 3600);
});
