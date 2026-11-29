import assert from "node:assert/strict";
import { test } from "node:test";
import { CHIP_BEFORE, refusedPrefs, shownChip } from "../src/widgetprefs.ts";

// Настройки виджета на сайте (screens/Widget.tsx) и программа другой версии: сайт обновляется раньше программы.

test("программа приняла всё, что ей отправили, — отказов нет", () => {
  assert.deepEqual(refusedPrefs({ xpBar: "off" }, { xpBar: "off", weatherChip: "off" }), []);
  assert.deepEqual(refusedPrefs({ opacity: 0.8, mute: true }, { opacity: 0.8, mute: true, show: true }), []);
  assert.deepEqual(refusedPrefs({ sections: { habits: false } }, { sections: { next: true, habits: false, tasks: true } }), []);
});

test("старая программа молча выбросила незнакомое значение — сайт это видит", () => {
  // 0.1.103 не знает «Опыт и уровень в шапке: Нет»: в ответе прежнее значение или его нет совсем.
  assert.deepEqual(refusedPrefs({ xpBar: "off" }, { xpBar: "always", opacity: 0.92 }), ["xpBar"]);
  assert.deepEqual(refusedPrefs({ xpBar: "off" }, { opacity: 0.92 }), ["xpBar"]);
  assert.deepEqual(refusedPrefs({ xpBar: "off", mute: true }, { mute: true }), ["xpBar"]);
  assert.deepEqual(refusedPrefs({ sections: { habits: false } }, { sections: { next: true, habits: true, tasks: true } }), ["sections"]);
  assert.deepEqual(refusedPrefs({ sections: { habits: false } }, {}), ["sections"]);
});

test("«Погода в шапке»: программа не прислала значение — это прежняя версия, у неё плашка до полудня", () => {
  assert.equal(CHIP_BEFORE, "noon");
  assert.equal(shownChip(undefined), "noon");
  assert.equal(shownChip(null), "noon");
  assert.equal(shownChip({ opacity: 0.92 }), "noon");
  assert.equal(shownChip({ weatherChip: "off" }), "off", "новая программа присылает и значение по умолчанию");
  assert.equal(shownChip({ weatherChip: "day" }), "day");
});
