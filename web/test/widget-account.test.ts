import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Настройки виджета в учётной записи (пачка 9 ревью, И-02, решение 64): правку с другого ПК программа взяла сама
// (desktop/src/deskprefs.js) — раздел «Виджет» перечитывает её сразу (maidDesktop.onWidgetPrefs); пришедшее сочетание клавиш
// занято на этом ПК — причина строкой в «Программе» (keysNote), осталось прежнее.
const src = readFileSync(new URL("../src/screens/Widget.tsx", import.meta.url), "utf8");
const preload = readFileSync(new URL("../../desktop/src/preload-app.js", import.meta.url), "utf8");

test("«Виджет» перечитывает настройки, когда они пришли из учётной записи", () => {
  assert.match(src, /onWidgetPrefs\?\(cb: \(\) => void\): \(\) => void;/);
  assert.match(src, /useEffect\(\(\) => bridge\?\.onWidgetPrefs\?\.\(\(\) => setAgain\(\(n\) => n \+ 1\)\), \[bridge\]\);/);
  assert.match(preload, /onWidgetPrefs: \(cb\) => \{[\s\S]*?ipcRenderer\.on\("app:widget-prefs", fn\);/);
});

test("занятое на этом ПК сочетание с другого ПК — причина в «Программе»", () => {
  assert.match(src, /keysNote\?: string/);
  const prog = src.slice(src.indexOf("<h3>Программа</h3>"));
  assert.match(prog, /\{gen\.keysNote && <p className="muted small wp-foot" role="status">\{gen\.keysNote\}<\/p>\}/);
});
