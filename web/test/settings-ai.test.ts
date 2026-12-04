import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// «Настройки → Ваши данные» (ревью Б-07, решение 62, 04.12.2026): первой строкой — кому уходят записи. Текст пишет сервер
// (/api/me ai_note, server/src/ai-note.ts, названия сервисов — из его настроек; сам текст проверяет server/test/ai-note.test.ts);
// старый сервер без поля — строки нет, а не пустая.

test("«Ваши данные»: строка «ИИ и ваши записи» из ai_note — первая в группе; без поля — нет", () => {
  const src = readFileSync(new URL("../src/screens/Settings.tsx", import.meta.url), "utf8");
  const group = src.slice(src.indexOf('<Group id="data" title="Ваши данные">'));
  const row = group.indexOf('{me.ai_note && <Row title="ИИ и ваши записи" hint={me.ai_note} />}');
  assert.ok(row > 0, "строка в группе «Ваши данные»");
  assert.ok(row < group.indexOf("Копия всех записей"), "первой строкой");
  assert.match(src, /ai_note\?: string;/, "поле необязательное: старый сервер его не шлёт");
});
