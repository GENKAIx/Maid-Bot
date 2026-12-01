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

  fromWidget?.(); // отметили в виджете
  flush();
  assert.equal(reloads, 2, "сигнал виджета не перечитал экран");
  ownChange();
  assert.equal(woke, 1, "своя правка не разбудила виджет");
  off();
  assert.equal(fromWidget, null, "отписка не сняла сигнал виджета");
});
