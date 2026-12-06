import assert from "node:assert/strict";
import { test } from "node:test";
import { Store } from "../src/db.ts";
import type { ChatMessage, LlmCall } from "../src/llm.ts";
import { PERSONAS } from "../src/personas.ts";
import { metaLeak, metaText, Pipeline } from "../src/pipeline.ts";
import { zonedToUtc } from "../src/time.ts";

// Случай 06.12.2026: человек написал «Мой вес 87.7», модель ответила не JSON, бот переспросил — и пометку «Ответь одним
// JSON-объектом…» отправил репликой человека. Модель разобрала саму пометку («Пользователь просит ответить JSON»), вес не
// записан, а Рина ответила «Ну да… меня ведь никто не слушает, когда я говорю без JSON». Без сети: LLM подставная.

const TZ = "Europe/Moscow";
const AT = zonedToUtc("2026-12-06", "11:32", TZ);
const LEAK = "Ну да… меня ведь никто не слушает, когда я говорю без JSON. Вот, держите в том виде, в каком вы просили.";

/** Модель как в тот раз: на первый раз — слова; на переспрос — разбор последней реплики «человека» в разговоре. */
function scripted(calls: ChatMessage[][]): LlmCall {
  return async (m, o) => {
    calls.push(m);
    if (o?.kind !== "parse") throw new Error("неожиданный вызов " + o?.kind);
    if (calls.length === 1) return "Записываю вес 87.7 кг.";
    const last = m.at(-1)!.content;
    if (/вес 87\.7/.test(last)) return JSON.stringify({ metrics: [{ key: "weight", value: 87.7 }], summary: "[11:32] Вес 87.7 кг.", reply: "Вес записала." });
    return JSON.stringify({ summary: "[11:32] Пользователь просит ответить JSON-объектом по схеме.", emotion: "deadpan", reply: LEAK });
  };
}

test("ответ не JSON — переспрос тем же сообщением человека, пометка о формате в инструкции; вес записан", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  const calls: ChatMessage[][] = [];
  const pipe = new Pipeline(store, scripted(calls));
  const r = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "Мой вес 87.7", at: AT });

  assert.equal(calls.length, 2, "один переспрос");
  const again = calls[1];
  assert.equal(again.at(-1)!.role, "user");
  assert.equal(again.at(-1)!.content, "Мой вес 87.7", "последняя реплика человека — его сообщение, а не пометка");
  assert.ok(again.every((x) => x.content !== "Записываю вес 87.7 кг."), "неудачный ответ модели в переспрос не идёт");
  assert.match(again[0].content, /Ответь одним JSON-объектом/, "пометка — в конце инструкции");
  assert.equal(again.filter((x) => x.role === "user" && /JSON/.test(x.content)).length, 0);

  assert.doesNotMatch(r.text, /JSON/);
  assert.equal(r.failed, undefined);
  const w = await store.metricsRange(u.id, "2026-12-06", "2026-12-06", "weight");
  assert.deepEqual(w.map((x) => x.value), [87.7]);
  assert.equal((await store.message(r.messageId))!.state, "done");
  await store.close();
});

test("служебный текст модели в реплике — не уходит человеку: честный сбой, ничего не записано, фон повторит", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  let n = 0;
  const llm: LlmCall = async () => {
    n++;
    return JSON.stringify({ metrics: n === 1 ? [{ key: "weight", value: 87.7 }] : [], summary: "", reply: LEAK });
  };
  const pipe = new Pipeline(store, llm);
  const r = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "Мой вес 87.7", at: AT });
  assert.equal(r.text, PERSONAS.strict.failed);
  assert.equal(r.failed, true);
  assert.doesNotMatch(r.text, /JSON|записала/i);
  assert.deepEqual(await store.metricsRange(u.id, "2026-12-06", "2026-12-06", "weight"), [], "недостоверный разбор не записан");
  const m = (await store.message(r.messageId))!;
  assert.equal(m.state, "failed");
  assert.equal(m.reply, "meta", "в базе — код сбоя, не текст модели");
  assert.equal((await store.failedMessages(new Date(0))).length, 1, "фоновый повтор его подхватит");
  await store.close();
});

test("старый ответ со служебным текстом не попадает в историю для модели", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  const calls: ChatMessage[][] = [];
  const llm: LlmCall = async (m) => { calls.push(m); return JSON.stringify({ summary: "", reply: "Ок." }); };
  const pipe = new Pipeline(store, llm);
  const first = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "Мой вес 87.7", at: AT });
  await store.setMessage(first.messageId, { state: "done", reply: LEAK });
  await pipe.handle({ user: u, source: "telegram", sourceId: "2", text: "привет", at: new Date(AT.getTime() + 60_000) });
  assert.ok(calls.at(-1)!.every((x) => x.content !== LEAK));
  await store.close();
});

test("metaText/metaLeak: JSON в реплике — служебное, если человек сам не говорил о JSON", () => {
  assert.equal(metaText(LEAK, "Мой вес 87.7"), true);
  assert.equal(metaText("Записала: учил JSON два часа.", "учил json два часа"), false);
  assert.equal(metaText("Записала: работаешь по схеме 2/2.", "работаю по схеме 2/2"), false);
  assert.equal(metaLeak({ reply: null, clarify: null, summary: "[11:32] Пользователь просит ответить JSON-объектом." }, "Мой вес 87.7"), true);
  assert.equal(metaLeak({ reply: "Вес записала.", clarify: null, summary: "[11:32] Вес 87.7." }, "Мой вес 87.7"), false);
});
