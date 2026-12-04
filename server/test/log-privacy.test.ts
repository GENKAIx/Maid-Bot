import assert from "node:assert/strict";
import { test } from "node:test";
import util from "node:util";
import { GrammyError } from "grammy";
import { Store } from "../src/db.ts";
import { errLine, httpError, providerReason, type LlmCall } from "../src/llm.ts";
import { droppedLine, scrubLogArg, scrubSyntaxMessage } from "../src/log-redact.ts";
import { Pipeline } from "../src/pipeline.ts";

// Журнал сервера без личного текста (ревью Б-28, решение 62): ответ модели не в формате, отброшенные при разборе названия, тело
// ошибки провайдера, кусок текста в ошибке разбора JSON и то, что бот отправлял (payload ошибки grammY), в журнал не попадают —
// там код, длина и номер записи.

const TZ = "Europe/Moscow";
const SECRET = "Сергеем-у-нотариуса-7f3a";

/** Всё, что ушло в console за время fn, — одной строкой (как увидел бы журнал: util.format, ошибки — со стеком). */
async function logged(fn: () => Promise<unknown>): Promise<string> {
  const out: string[] = [];
  const saved = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  for (const k of ["log", "warn", "error", "info"] as const) console[k] = (...a: unknown[]) => void out.push(util.format(...a.map(scrubLogArg)));
  try {
    await fn();
  } finally {
    Object.assign(console, saved);
  }
  return out.join("\n");
}

test("разбор: ответ модели не JSON (дважды) и с битым JSON — в журнале длина, номер сообщения и код, без текста", async () => {
  const store = await Store.open(":memory:");
  try {
    const u = await store.ensureUser("100", "Тест", TZ);
    const at = new Date("2026-12-04T09:00:00Z");
    const words: LlmCall = async () => `Конечно! Записала: встреча с ${SECRET} в пятницу.`;
    let id = 0;
    const log1 = await logged(async () => {
      const r = await new Pipeline(store, words).handle({ user: u, source: "web", sourceId: "p1", text: `Встреча с ${SECRET}`, at });
      assert.equal(r.failed, true);
      id = r.messageId!;
    });
    assert.match(log1, new RegExp(`\\[parse\\] без JSON, переспрашиваю: ответ \\d+ зн\\., сообщение #${id}`));
    assert.match(log1, new RegExp(`\\[parse\\] сообщение #${id}: other`));
    assert.ok(!log1.includes(SECRET) && !log1.includes("Записала"), log1);

    const broken: LlmCall = async () => `{"title": "Встреча с ${SECRET}", "when": пятница}`;
    const log2 = await logged(() => new Pipeline(store, broken).handle({ user: u, source: "web", sourceId: "p2", text: `Встреча с ${SECRET}`, at }));
    assert.match(log2, /\[parse\] сообщение #\d+: bad_body SyntaxError/);
    assert.ok(!log2.includes(SECRET) && !log2.includes("Встреча"), log2);
  } finally {
    await store.close();
  }
});

test("разбор: отброшенное — что и почему, без названий и дат", async () => {
  const store = await Store.open(":memory:");
  try {
    const u = await store.ensureUser("100", "Тест", TZ);
    const llm: LlmCall = async () => JSON.stringify({ diary: [{ section: `раздел про ${SECRET}`, text: "что-то" }], events: [], tasks: [] });
    const log = await logged(() => new Pipeline(store, llm).handle({ user: u, source: "web", sourceId: "p1", text: "что-то", at: new Date("2026-12-04T09:00:00Z") }));
    assert.match(log, /\[parse\] отброшено \(сообщение #\d+\): diary: раздел «…»/);
    assert.ok(!log.includes(SECRET), log);
    assert.equal(
      droppedLine(["tasks: «Приём у врача» — уже план", "money: сумма «5000 за кольцо»", "events.time «в обед»", "date_iso: дата из будущего 2027-01-01"]),
      "tasks: «…» — уже план; money: сумма «…»; events.time «…»; date_iso: дата из будущего <дата>",
    );
  } finally {
    await store.close();
  }
});

test("ошибка провайдера: в тексте ошибки и журнале — HTTP-код и поле message (до 100 знаков), остальное тело — нет", () => {
  const body = JSON.stringify({ error: { message: "Input was flagged", metadata: { flagged_input: SECRET, reasons: ["x"] } } });
  const e = httpError(403, body, true);
  assert.equal(e.message, "LLM 403: Input was flagged");
  assert.equal(errLine(e), "http_4xx 403 «Input was flagged»");
  assert.ok(!util.format(scrubLogArg(e)).includes(SECRET));
  assert.equal(httpError(500, `<html>${SECRET}</html>`).message, "LLM 500", "не JSON — только код");
  assert.equal(httpError(400, JSON.stringify({ error: SECRET })).message, "LLM 400", "error строкой — не берём");
  assert.equal(providerReason(JSON.stringify({ message: "x".repeat(300) })).length, 100);
  // Ошибки программы — с текстом (в нём имя поля, не слова человека), со стеком без первой строки.
  const t = errLine(new TypeError("Cannot read properties of undefined (reading 'title')"), { stack: true });
  assert.match(t, /^net TypeError Cannot read properties of undefined \(reading 'title'\)\n\s+at /);
  // Проверка пачки 5: ошибки базы и свои — с текстом (иначе причину не найти), но без значений в кавычках.
  const sql = Object.assign(new Error("no such column: nope"), { code: "ERR_SQLITE_ERROR" });
  assert.equal(errLine(sql), "other ERR_SQLITE_ERROR no such column: nope");
  const pg = Object.assign(new Error(`invalid input syntax for type integer: "${SECRET}"`), { code: "22P02" });
  assert.equal(errLine(pg), "other 22P02 invalid input syntax for type integer: «…»");
  assert.ok(!errLine(new Error(`строка\n'${SECRET}' и «${SECRET}»`)).includes(SECRET));
});

test("страховка журнала: у ошибки grammY не печатается payload (текст письма), у SyntaxError — кусок разбираемого текста", () => {
  const g = new GrammyError("Call to 'sendMessage' failed!", { ok: false, error_code: 400, description: "Bad Request: can't parse entities" },
    "sendMessage", { chat_id: 1, text: `Напоминаю: встреча с ${SECRET}` });
  const line = util.format("[send]", 1, scrubLogArg(g));
  assert.match(line, /GrammyError: Call to 'sendMessage' failed! \(400: Bad Request: can't parse entities\)/);
  assert.match(line, /\n\s+at /, "стек остаётся");
  assert.ok(!line.includes(SECRET), line);
  assert.ok(util.format(g).includes(SECRET), "без страховки payload в журнале был бы");

  let syntax: Error;
  try {
    JSON.parse(`{"title": "Встреча с ${SECRET}", "x": пятница}`);
    assert.fail("должно было упасть");
  } catch (e) {
    syntax = e as Error;
  }
  const s = util.format(scrubLogArg(syntax!));
  assert.ok(!s.includes(SECRET) && !s.includes("Встреча"), s);
  assert.match(s, /^SyntaxError: /);
  assert.equal(scrubSyntaxMessage(`Unexpected token 'п', "{"title": "Встреча с С"... is not valid JSON`), "Unexpected token … is not valid JSON");
  assert.equal(scrubSyntaxMessage("Unexpected end of JSON input"), "Unexpected end of JSON input");
  // Остальное — как есть.
  const plain = new Error("диск полон");
  assert.equal(scrubLogArg(plain), plain);
  assert.equal(scrubLogArg("строка"), "строка");
});
