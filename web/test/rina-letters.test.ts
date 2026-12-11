import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { letterRows } from "../src/screens/RinaLetters.tsx";

// «Что Рина присылает» (ревью И-01 и И-05, решение 64, 04.12.2026): в «Рина → Персонализация» — у каждого вида письма выбор
// и прежнее время. «Письма о плохой погоде» настраиваются для учётной записи. Сервер — server/test/letters.test.ts.

const read = (f: string) => readFileSync(new URL(`../src/screens/${f}`, import.meta.url), "utf8");

test("список видов: время из настроек, «раз в неделю» только у дат, наблюдений и игр", () => {
  const rows = letterRows({ morning_time: "08:30", tomorrow_time: "20:00", evening_time: "22:15", habit_first: "12:00", game_first_min: 90 });
  assert.deepEqual(rows.map((r) => r.k), ["morning", "habit", "tomorrow", "evening", "date", "note", "game", "rain"]);
  assert.deepEqual(rows.filter((r) => r.week).map((r) => r.k), ["date", "note", "game"]);
  assert.match(rows[0].when, /08:30/);
  assert.match(rows[3].when, /22:15/);
  assert.match(rows.find((r) => r.k === "game")!.when, /1 ч 30 мин/);
  assert.deepEqual(rows.find((r) => r.k === "rain"), {
    k: "rain", name: "Письма о плохой погоде", when: "если на сегодня ожидается плохая погода", week: false,
  });
  for (const r of rows) assert.ok(!/ — /.test(r.when), `без тире-вставок: ${r.when}`);
});

test("«Персонализация»: карточка после «Дня Рины»; старый сервер без letters — карточки нет; сохраняет с «Отменить»", () => {
  const maid = read("MaidSettings.tsx"), card = read("RinaLetters.tsx");
  assert.ok(maid.indexOf("<RinaLetters ") > maid.indexOf("<RinaDay "), "после шкалы «День Рины»");
  assert.ok(!maid.includes('type="checkbox" checked={me.game_alerts'), "выключатель игр — в списке, а не в карточке «Игры»");
  assert.match(card, /if \(!me\.letters\) return null;/);
  assert.match(card, /post<LettersMe>\("\/api\/settings", patch\)/);
  assert.match(card, /onUndo=\{undo\}/);
  assert.doesNotMatch(card, /weather_morning|Погода утром/);
});

test("вкладка «Виджет»: настройка погоды в шапке для этого ПК", () => {
  const w = read("Widget.tsx");
  for (const gone of ["Предупредить о дожде за час", "Говорить о погоде утром", "Теперь в «Персонализации", "Город не указан", "weather_rain"]) {
    assert.ok(!w.includes(gone), `осталось «${gone}»`);
  }
  assert.ok(w.includes('<Setting title="Погода в шапке"'), "погода в шапке — про этот ПК, остаётся");
});
