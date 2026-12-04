// Настройки виджета в учётной записи (И-02, решение 64): список ключей у программы (main.js WIDGET_PREFS без LOCAL_WIDGET из
// deskprefs.js, плюс keys, games и skip — «Не считать», И-03) совпадает со списком сервера (server/src/deskprefs.ts DeskPrefs) — общего кода нет, программа
// на JS без сборки. Новая настройка виджета — сначала на сервер, иначе сервер её не примет (400) и она не переедет на другой ПК.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { LOCAL_WIDGET } = require("../src/deskprefs.js");

const read = (p) => fs.readFileSync(path.join(__dirname, "..", "..", p), "utf8");

test("ключи настроек виджета в учётной записи — одни и те же у программы и у сервера", () => {
  const main = read("desktop/src/main.js");
  const body = main.match(/const WIDGET_PREFS = \{([\s\S]*?)\n\};/)?.[1] ?? "";
  const mine = [...body.matchAll(/^\s{2}(\w+):/gm)].map((m) => m[1]).filter((k) => !LOCAL_WIDGET.includes(k));
  assert.ok(mine.length >= 25, `ключей мало: ${mine.length}`);
  const srv = read("server/src/deskprefs.ts");
  const obj = srv.match(/export const DeskPrefs = z\.object\(\{([\s\S]*?)\n\}\)\.partial\(\)\.strict\(\);/)?.[1] ?? "";
  const theirs = [...obj.matchAll(/^\s{2}(\w+):/gm)].map((m) => m[1]);
  assert.deepEqual([...theirs].sort(), [...mine, "keys", "games", "skip"].sort());
});

test("на сервер не уходит то, что только этого ПК: место окна, «виджет на экране», согласие на учёт, вход", () => {
  const srv = read("server/src/deskprefs.ts");
  const obj = srv.match(/export const DeskPrefs = z\.object\(\{([\s\S]*?)\n\}\)\.partial\(\)\.strict\(\);/)?.[1] ?? "";
  for (const k of ["x", "y", "display", "extra", "hand", "down", "width", "show", "server", "token", "consent", "enabled", "autostart", "weatherMorning"]) {
    assert.ok(!new RegExp(`^\s{2}${k}:`, "m").test(obj), `«${k}» не должен уходить в учётную запись`);
  }
  assert.deepEqual(LOCAL_WIDGET, ["show", "weatherMorning"]);
});
