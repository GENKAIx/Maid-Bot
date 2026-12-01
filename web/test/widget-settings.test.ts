import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// «Настройки → Виджет» (screens/Widget.tsx): 27.11.2026 раздел переложен по дизайну v2 — каждая настройка виджета
// (ключ из DEFAULTS) должна остаться на странице и сохраняться, а «Так это выглядит» — показывать облачко и панель.

const src = readFileSync(new URL("../src/screens/Widget.tsx", import.meta.url), "utf8");

test("каждая настройка виджета из DEFAULTS сохраняется со страницы", () => {
  const body = src.match(/const DEFAULTS: Required<WidgetPrefs> = \{([\s\S]*?)\n\};/)?.[1] ?? "";
  const keys = [...body.matchAll(/(\w+): /g)].map((m) => m[1]).filter((k) => !["next", "habits", "tasks"].includes(k));
  assert.ok(keys.length >= 25, `ключей мало: ${keys.length}`);
  for (const k of keys) assert.match(src, new RegExp(`save\\(\\{ ${k}`), `нет сохранения «${k}»`);
});

test("«Так это выглядит»: облачко, копия панели и «Ещё реплику»", () => {
  const aside = src.slice(src.indexOf('<aside className="wp-aside">'), src.indexOf("</aside>"));
  assert.match(aside, /<SayPreview say=\{SAYS\[line % SAYS\.length\]\}/);
  assert.match(aside, /<PanelPreview p=\{p\} opacity=\{opacity\} \/>/);
  assert.match(aside, /Ещё реплику/);
});

// Громкость звуков виджета и [Тест] (01.12.2026): ползунок 0…150 %, шкала та же, что у виджета (course.js sfxLevel); [Тест] просит
// программу (maidDesktop.soundTest → main.js app:widget-sound-test), и сайт честно говорит, играет ли виджет.
test("громкость: шкала как у виджета, строка только у программы, которая умеет «Тест»", async () => {
  const { volumeLevel, soundTestNote } = await import("../src/screens/Widget.tsx");
  assert.equal(volumeLevel(100), 1, "100 % — как было до настройки");
  assert.equal(volumeLevel(0), 0);
  assert.match(src, /weatherChip: "off", volume: 50,/, "по умолчанию 50 %, как у виджета (решение владельца 01.12.2026)");
  assert.equal(volumeLevel(50), 0.25);
  assert.equal(volumeLevel(150), 2.25);
  assert.equal(volumeLevel(400), 2.25, "выше 150 не бывает");
  const course = readFileSync(new URL("../../desktop/renderer/course.js", import.meta.url), "utf8");
  assert.match(course, /Math\.pow\(Math\.max\(0, Math\.min\(150, Number\.isFinite\(v\) \? v : 50\)\) \/ 100, 2\)/, "та же шкала в виджете");
  assert.match(soundTestNote({ ok: false, reason: "mute" }, 100), /Звуки виджета выключены/);
  assert.match(soundTestNote({ ok: false, reason: "hidden" }, 100), /Виджета нет на экране/);
  assert.match(soundTestNote(null, 100), /перезапустите/);
  assert.match(soundTestNote({ ok: true }, 0), /на нуле/);
  const ok = soundTestNote({ ok: true }, 80);
  for (const w of ["облачко", "отметка", "звоночек", "«ой»", "«Пора»"]) assert.ok(ok.includes(w), `в ответе нет «${w}»`);
  assert.match(src, /\{bridge\.soundTest && <Setting title="Громкость"/, "у прежней программы строки нет");
  assert.match(src, /if \(p!\.mute\) return setHeard\(soundTestNote\(\{ ok: false, reason: "mute" \}/, "звуки выключены — «Тест» не просит программу");
  assert.match(src, /level = p\.mute \? 0 : volumeLevel\(volume\)/, "пример облачка на сайте — на той же громкости");
});
