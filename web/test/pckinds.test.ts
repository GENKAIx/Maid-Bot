import assert from "node:assert/strict";
import { test } from "node:test";
import { hourSpan, hourStats, kindOf, kindsByTime, kindStats, looksLikeGame, parseKinds, pcSummary, setKind } from "../src/pckinds.ts";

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

test("В среднем / Всего: дни с данными, секунды каждой игры, выбор столбика и возврат", () => {
  const days = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];
  const rows = [
    row(days[0], 50000, [["Code", 6000]], [["Fortnite", 44000]]),
    row(days[2], 50000, [["Code", 6000]], [["Fortnite", 43919], ["Hearthstone", 81]]),
    row(days[3], 50000, [], [["Fortnite", 50000]]),
  ];
  const month = kindStats(rows, days, days[2], {});
  const avg = pcSummary(month, "average");
  assert.equal(avg.sums.total, 50000);
  assert.equal(avg.sums.game, 44000);
  assert.equal(avg.apps.find(a => a.name === "Hearthstone")?.sec, 40.5);
  const total = pcSummary(month, "total");
  assert.deepEqual(total.sums, { work: 12000, game: 88000, other: 0, fun: 0, total: 100000 });
  assert.deepEqual(total.apps.map(a => [a.name, a.sec]), [["Fortnite", 87919], ["Code", 12000], ["Hearthstone", 81]]);
  const picked = kindStats(rows, [days[0]], days[2], {});
  assert.deepEqual(pcSummary(picked, "total"), pcSummary(picked, "average"));
  assert.equal(pcSummary(picked, "total").sums.game, 44000);
  assert.deepEqual(pcSummary(month, "average"), avg);
});

test("kindStats: выбор человека пересчитывает все дни", () => {
  const act = [row("2026-11-10", 3600, [["chrome.exe", 3600]])];
  assert.equal(kindStats(act, ["2026-11-10"], "2026-11-10", { chrome: "fun" }).sums.fun, 3600);
});

test("hourStats: часы по видам в среднем за дни с часами, самый занятый час и час игр; дни без часов не считаются", () => {
  const h = (pairs: [number, number][]) => { const a = Array(24).fill(0); for (const [i, v] of pairs) a[i] = v; return a; };
  const act = [
    { ...row("2026-11-20", 7200, [["Code.exe", 3600], ["YouTube", 1200]], [["cs2", 2400]]),
      hours: [{ name: "Code.exe", h: h([[10, 3600]]) }, { name: "YouTube", h: h([[22, 1200]]) }, { name: "cs2", h: h([[20, 2400]]) }] },
    { ...row("2026-11-21", 3600, [["Code.exe", 3600]]), hours: [{ name: "Code.exe", h: h([[10, 1800], [11, 1800]]) }] },
    row("2026-11-22", 3600, [["chrome", 3600]]), // прежняя программа — без часов
  ];
  const s = hourStats(act, ["2026-11-20", "2026-11-21", "2026-11-22"], "2026-11-22", {});
  assert.equal(s.n, 2);
  assert.deepEqual(s.days, ["2026-11-20", "2026-11-21"]);
  assert.equal(s.h[10].work, 2700);
  assert.equal(s.h[22].fun, 600); // YouTube — развлечения по умолчанию
  assert.equal(s.h[20].game, 1200);
  assert.equal(s.busy, 10);
  assert.equal(s.gameHour, 20);
  assert.equal(hourSpan(23), "23:00–00:00");
  // Нет часов вовсе — n 0, часов нет.
  const none = hourStats([row("2026-11-22", 3600, [["chrome", 3600]])], ["2026-11-22"], "2026-11-22", {});
  assert.deepEqual([none.n, none.busy, none.gameHour], [0, -1, -1]);
});

test("сводка: виды по убыванию времени, равные — в общем порядке", () => {
  assert.deepEqual(kindsByTime({ work: 6540, other: 16020, fun: 1200, game: 13200, total: 36960 }), ["other", "game", "work", "fun"]);
  assert.deepEqual(kindsByTime({ work: 0, other: 0, fun: 600, game: 0, total: 600 }), ["fun", "work", "other", "game"]);
});
