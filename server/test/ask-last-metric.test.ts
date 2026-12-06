import assert from "node:assert/strict";
import { test } from "node:test";
import { lastBefore } from "../src/ask.ts";
import { Store, type MetricRow } from "../src/db.ts";
import type { ChatMessage, LlmCall } from "../src/llm.ts";
import { Pipeline } from "../src/pipeline.ts";
import { zonedToUtc } from "../src/time.ts";

// Случай 06.12.2026: «какой у меня вес» — вес записан 28.11, ответ смотрит последнюю неделю, и Рина говорила «веса нет, вы его
// не отмечали», хотя панель «Вес · 30 дней» рядом показывала 87 кг. Теперь модели дают последнее значение до периода, с датой.
// Без сети: LLM подставная.

const TZ = "Europe/Moscow";
const AT = zonedToUtc("2026-12-06", "22:55", TZ);

test("вопрос о весе: вес записан раньше недели — в данных ответа последнее значение с датой", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  await store.setDayMetric({ user_id: u.id, day_key: "2026-06-21", key: "weight", label: "Вес", value: 85.6, unit: "кг", source: "text" });
  await store.setDayMetric({ user_id: u.id, day_key: "2026-11-28", key: "weight", label: "Вес", value: 87, unit: "кг", source: "text" });
  const calls: ChatMessage[][] = [];
  const llm: LlmCall = async (m, o) => {
    calls.push(m);
    if (o?.kind === "parse") return JSON.stringify({ question: "Какой у меня вес?", summary: "" });
    return "Последний раз вы записали 87 кг — 2026-11-28.";
  };
  const pipe = new Pipeline(store, llm);
  await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "какой у меня вес", at: AT });
  const sys = String(calls.at(-1)![0].content);
  assert.match(sys, /Последнее записанное значение до 2026-11-29[^\n]*\nВес: 87 кг \(2026-11-28\)/);
  assert.doesNotMatch(sys, /85,6/, "старое значение не берётся, только последнее");
  await store.close();
});

test("lastBefore: показатель есть в периоде — строки «до» для него нет", () => {
  const row = (day_key: string, key: string, value: number): MetricRow =>
    ({ id: 0, user_id: 1, day_key, key, label: key === "weight" ? "Вес" : "", value, unit: key === "weight" ? "кг" : "", source: "text", message_id: null, note: "" }) as MetricRow;
  assert.deepEqual(lastBefore([row("2026-11-01", "weight", 88), row("2026-11-20", "weight", 87.5), row("2026-11-21", "pulse", 60)], [row("2026-12-01", "pulse", 62)]),
    ["Вес: 87,5 кг (2026-11-20)"]);
  assert.deepEqual(lastBefore([], []), []);
});
