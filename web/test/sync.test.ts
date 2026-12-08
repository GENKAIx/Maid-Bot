import assert from "node:assert/strict";
import { test } from "node:test";

// Сайт и правки где-то ещё (web/src/sync.ts, 01.12.2026): чужая правка (другая версия данных не после своей) — экран
// перечитывается один раз; своя — нет; в программе на ПК виджет будит сайт сразу, а своя правка сайта будит виджет.

const timers: (() => void)[] = [];
let woke = 0;
let fromWidget: (() => void) | null = null;
Object.assign(globalThis, {
  window: {
    setTimeout: (f: () => void) => (timers.push(f), timers.length),
    setInterval: () => 1,
    maidDesktop: { dataChanged: () => woke++, onDataChanged: (f: () => void) => { fromWidget = f; return () => { fromWidget = null; }; } },
  },
  document: { visibilityState: "visible" },
  clearTimeout: () => {},
  clearInterval: () => {},
});
const flush = () => { for (const f of timers.splice(0)) f(); };

test("sync: чужая правка — перечитать один раз, своя — нет; программа на ПК — сразу", async () => {
  const { noteSync, onRemoteChange, ownChange, resetSync } = await import("../src/sync.ts");
  resetSync();
  let reloads = 0;
  const off = onRemoteChange(() => reloads++, async () => {});
  noteSync("a.1", false); // первая — просто запомнить
  flush();
  assert.equal(reloads, 0);
  noteSync("a.2", true); // своя правка
  noteSync("a.2", false);
  flush();
  assert.equal(reloads, 0, "своя правка перечитала экран");
  noteSync("a.3", false); // правили в Telegram
  noteSync("a.3", false);
  flush();
  assert.equal(reloads, 1, "чужая правка не перечитала экран (или перечитала дважды)");
  noteSync(null, false);
  flush();
  assert.equal(reloads, 1, "ответ без версии перечитал экран");

  fromWidget?.(); // отметили в виджете (опрос версии ничего не принёс — перечитать самим)
  await Promise.resolve(); await Promise.resolve();
  flush();
  assert.equal(reloads, 2, "сигнал виджета не перечитал экран");
  ownChange();
  assert.equal(woke, 1, "своя правка не разбудила виджет");
  off();
  assert.equal(fromWidget, null, "отписка не сняла сигнал виджета");
});

test("sync: запись из виджета ПК — экран перечитывается один раз, а не дважды (08.12.2026, «промигивает»)", async () => {
  const { noteSync, onRemoteChange, resetSync } = await import("../src/sync.ts");
  resetSync();
  let reloads = 0;
  // Опрос версии, как App.tsx get("/api/sync"): ответ сервера несёт уже новую версию — виджет записал до сигнала.
  let server = "b.1";
  const off = onRemoteChange(() => reloads++, async () => noteSync(server, false));
  noteSync("b.1", false); // сайт открыт, версия запомнена
  server = "b.2"; // виджет записал
  fromWidget?.();
  await Promise.resolve(); await Promise.resolve();
  flush();
  assert.equal(reloads, 1, "сигнал виджета не перечитал экран");
  // Перечитывание экрана: ответы /api/activity, /api/metrics… несут ту же новую версию — второго перечитывания нет.
  noteSync("b.2", false);
  noteSync("b.2", false);
  flush();
  assert.equal(reloads, 1, "ответы перечитывания перечитали экран ещё раз — полная версия мигает дважды");
  // Сервер не ответил на опрос — перечитать всё равно (один раз).
  off();
  reloads = 0;
  const off2 = onRemoteChange(() => reloads++, async () => { throw new Error("нет связи"); });
  fromWidget?.();
  await Promise.resolve(); await Promise.resolve();
  flush();
  assert.equal(reloads, 1, "без ответа сервера сигнал виджета не перечитал экран");
  off2();
});
