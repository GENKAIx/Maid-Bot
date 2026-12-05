import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { config } from "../src/config.ts";
import { callDraw, drawReady } from "../src/draw.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import type { LlmCall } from "../src/llm.ts";
import { normalize } from "../src/parse.ts";
import { Pipeline } from "../src/pipeline.ts";
import { zonedToUtc } from "../src/time.ts";

// «Нарисуй …»: разбор отдаёт draw, рисовалка (здесь заглушка вместо RunPod) — картинку, она хранится и отдаётся по id.

const TZ = "Europe/Moscow";
const AT = zonedToUtc("2026-11-11", "20:00", TZ);
const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};
const PNG = Buffer.from("fake-picture").toString("base64");
const msg = (text: string, id: string) => ({ source: "app", sourceId: id, text, at: AT });

test("разбор: draw — описание по-английски и подпись, пустое описание — не рисовать", () => {
  const ctx = { today: "2026-11-11", now: "20:00", text: "нарисуй кота" };
  assert.deepEqual(normalize({ draw: { prompt: "  a cat in a hat  ", title: "Кот в шляпе" } }, ctx).draw, { prompt: "a cat in a hat", title: "Кот в шляпе" });
  assert.equal(normalize({ draw: { prompt: "   " } }, ctx).draw, null);
  assert.equal(normalize({ summary: "s" }, ctx).draw, null);
});

test("RunPod: runsync не дождался — спросить статус, картинку скачать в base64; FAILED — ошибка", async () => {
  const was = { fetch: globalThis.fetch, key: config.drawing.apiKey };
  const calls: string[] = [];
  let fail = false;
  config.drawing.apiKey = "test-key";
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    const json = (x: unknown) => new Response(JSON.stringify(x), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.endsWith("/runsync")) {
      assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer test-key");
      assert.equal(JSON.parse(String(init?.body)).input.prompt, "a cat");
      return json({ id: "job1", status: "IN_PROGRESS" });
    }
    if (url.endsWith("/status/job1")) return json(fail ? { id: "job1", status: "FAILED", error: "nsfw" } : { id: "job1", status: "COMPLETED", output: { result: "https://image.runpod.ai/x/output.jpeg", cost: 0.005 } });
    return new Response(Buffer.from("fake-picture"), { status: 200, headers: { "Content-Type": "image/jpeg" } });
  }) as typeof fetch;
  try {
    assert.deepEqual(await callDraw("a cat"), { mime: "image/jpeg", data: PNG });
    assert.deepEqual(calls, [
      "POST https://api.runpod.ai/v2/z-image-turbo/runsync",
      "GET https://api.runpod.ai/v2/z-image-turbo/status/job1",
      "GET https://image.runpod.ai/x/output.jpeg",
    ]);
    fail = true;
    await assert.rejects(callDraw("a cat"), /FAILED nsfw/);
  } finally {
    globalThis.fetch = was.fetch;
    config.drawing.apiKey = was.key;
  }
});

test("OpenRouter: без ключа RunPod рисует через chat/completions, картинка из data:-ссылки; без картинки — ошибка", async () => {
  const was = { fetch: globalThis.fetch, key: config.drawing.apiKey, or: config.drawing.openrouterKey, on: config.drawing.on };
  config.drawing.on = true; // рисование включено (DRAWING=on, решение 65) — иначе drawReady() ложь при любых ключах
  let answer: unknown = { choices: [{ message: { content: "", images: [{ type: "image_url", image_url: { url: `data:image/png;base64,${PNG}` } }] } }] };
  const calls: string[] = [];
  config.drawing.apiKey = "";
  config.drawing.openrouterKey = "or-key";
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method} ${url}`);
    assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer or-key");
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, "google/gemini-2.5-flash-image");
    assert.deepEqual(body.modalities, ["image", "text"]);
    assert.match(body.messages[0].content, /a cat/);
    return new Response(JSON.stringify(answer), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  try {
    assert.equal(drawReady(), true);
    assert.deepEqual(await callDraw("a cat"), { mime: "image/png", data: PNG });
    assert.deepEqual(calls, ["POST https://openrouter.ai/api/v1/chat/completions"]);
    answer = { choices: [{ message: { content: "I can't draw that" } }] };
    await assert.rejects(callDraw("a cat"), /can't draw/);
    config.drawing.openrouterKey = "";
    assert.equal(drawReady(), false);
  } finally {
    globalThis.fetch = was.fetch;
    config.drawing.apiKey = was.key;
    config.drawing.openrouterKey = was.or;
    config.drawing.on = was.on;
  }
});

test("рисование выключено (решение 65): без DRAWING=on даже с ключами — «Рисовать я пока не умею.», провайдер не вызывается; с DRAWING=on — рисует", async () => {
  const was = { fetch: globalThis.fetch, key: config.drawing.apiKey, or: config.drawing.openrouterKey, on: config.drawing.on };
  const calls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ choices: [{ message: { content: "", images: [{ type: "image_url", image_url: { url: `data:image/png;base64,${PNG}` } }] } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  const store = await Store.open(":memory:");
  try {
    config.drawing.apiKey = "";
    config.drawing.openrouterKey = "or-key";
    const u = await store.ensureUser("100", "Тест", TZ);
    const llm: LlmCall = async () => JSON.stringify({ draw: { prompt: "a cat", title: "Кот" }, reply: "Сейчас нарисую!", emotion: "happy" });
    // Как index.ts: рисовалка ставится, только если drawReady().
    const wire = () => {
      const pipe = new Pipeline(store, llm);
      if (drawReady()) pipe.draw = callDraw;
      return pipe;
    };
    // Без переменной — выключено, хотя ключ есть.
    config.drawing.on = false;
    assert.equal(drawReady(), false, "ключ есть, а DRAWING=on нет — не рисует");
    const off = wire();
    assert.equal(off.draw, null);
    const r = await off.handle({ user: u, ...msg("нарисуй кота", "1") });
    assert.equal(r.text, "Рисовать я пока не умею.");
    assert.equal(r.emotion, "awkward");
    assert.equal(r.drawing, undefined);
    assert.equal(r.undoable, false);
    assert.deepEqual(calls, [], "провайдер картинок не вызывался");
    assert.doesNotMatch(r.text, /RUNPOD|OPENROUTER|ключ|DRAWING/);
    assert.equal((await store.message(r.messageId))?.reply, "Рисовать я пока не умею.");
    // С DRAWING=on — как раньше: рисует.
    config.drawing.on = true;
    assert.equal(drawReady(), true);
    const on = wire();
    const ok = await on.handle({ user: u, ...msg("нарисуй кота", "2") });
    assert.equal(ok.text, "Сейчас нарисую!");
    assert.equal(ok.drawing?.data, PNG);
    assert.deepEqual(calls, ["https://openrouter.ai/api/v1/chat/completions"]);
  } finally {
    globalThis.fetch = was.fetch;
    config.drawing.apiKey = was.key;
    config.drawing.openrouterKey = was.or;
    config.drawing.on = was.on;
    await store.close();
  }
});

test("сбой провайдера (500): тело ответа — только в console.warn один раз, без ключа; в ошибке, журнале и ответе человеку его нет", async () => {
  const was = { fetch: globalThis.fetch, key: config.drawing.apiKey, or: config.drawing.openrouterKey, warn: console.warn, error: console.error };
  const warned: string[] = [];
  const logged: string[] = [];
  console.warn = (...a: unknown[]) => void warned.push(a.join(" "));
  console.error = (...a: unknown[]) => void logged.push(a.join(" "));
  globalThis.fetch = (async () => new Response("secret-body-xyz key=zzrunpod777777 or=zzopenrouter888888 Authorization: Bearer rp-key-123456", { status: 500 })) as typeof fetch;
  const store = await Store.open(":memory:");
  try {
    // Голые ключи в теле — в виде, который регулярки (Bearer, sk-/rp-/rpa_) не ловят: проверяется вырезание заданного ключа.
    for (const [runpod, openrouter, who] of [["zzrunpod777777", "", "RunPod"], ["", "zzopenrouter888888", "OpenRouter"]] as const) {
      config.drawing.apiKey = runpod;
      config.drawing.openrouterKey = openrouter;
      warned.length = 0;
      const err = await callDraw("a cat").then(() => null, (e: Error & { status?: number }) => e);
      assert.ok(err);
      assert.equal(err.message, `${who} 500`);
      assert.equal(err.status, 500, "код сохраняется: по нему llmErrorCode и повторы");
      assert.equal(warned.length, 1, who);
      assert.match(warned[0], /secret-body-xyz/);
      assert.ok(!warned[0].includes(runpod || openrouter), `${who}: заданный ключ вырезан`);
      assert.doesNotMatch(warned[0], /rp-key-123456/, "ключ после Bearer вырезан");
    }
    // Через разбор: человеку и в базу — короткий ответ без тела, в журнал ошибок — без тела.
    const u = await store.ensureUser("100", "Тест", TZ);
    const pipe = new Pipeline(store, async () => JSON.stringify({ draw: { prompt: "a cat", title: "Кот" } }));
    pipe.draw = callDraw;
    const r = await pipe.handle({ user: u, ...msg("нарисуй кота", "1") });
    assert.equal(r.emotion, "worried");
    assert.match(r.text, /Не вышло нарисовать/);
    assert.doesNotMatch(r.text, /secret-body-xyz/);
    assert.doesNotMatch((await store.message(r.messageId))?.reply ?? "", /secret-body-xyz/);
    assert.ok(logged.length > 0);
    assert.doesNotMatch(logged.join(" "), /secret-body-xyz/);
    assert.equal(warned.filter((w) => /secret-body-xyz/.test(w)).length, 2, "по разу на каждый сбой");
  } finally {
    globalThis.fetch = was.fetch;
    config.drawing.apiKey = was.key;
    config.drawing.openrouterKey = was.or;
    console.warn = was.warn;
    console.error = was.error;
    await store.close();
  }
});

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: «нарисуй кота» — картинка в ответе, в базе и по /api/drawings/:id; без ключа и при сбое — словами`, async () => {
    const store = await open();
    const u = await store.ensureUser("100", "Тест", TZ);
    const other = await store.ensureUser("200", "Чужой", TZ);
    const answers: unknown[] = [
      { draw: { prompt: "a fluffy cat in a top hat, watercolor", title: "Кот в шляпе" }, reply: "Сейчас нарисую!", emotion: "happy" },
      { draw: { prompt: "a sunset", title: "Закат" } },
      { draw: { prompt: "a dog", title: "Собака" } },
    ];
    const llm: LlmCall = async () => JSON.stringify(answers.shift() ?? {});
    const pipe = new Pipeline(store, llm);
    const asked: string[] = [];
    pipe.draw = async (prompt) => (asked.push(prompt), { mime: "image/jpeg", data: PNG });

    const r = await pipe.handle({ user: u, ...msg("нарисуй кота в шляпе", "1") });
    assert.deepEqual(asked, ["a fluffy cat in a top hat, watercolor"]);
    assert.equal(r.text, "Сейчас нарисую!");
    assert.equal(r.emotion, "happy");
    assert.equal(r.undoable, false);
    assert.ok(r.drawing);
    assert.deepEqual({ ...r.drawing, id: 0 }, { id: 0, mime: "image/jpeg", data: PNG, title: "Кот в шляпе" });
    const row = await store.drawing(r.drawing.id);
    assert.equal(row?.user_id, u.id);
    assert.equal(row?.message_id, r.messageId);
    assert.equal(row?.prompt, "a fluffy cat in a top hat, watercolor");
    assert.equal((await store.message(r.messageId))?.state, "done");
    assert.equal((await store.diaryOf(u.id, "2026-11-11")).length, 0);

    // Сбой рисовалки — тревожный ответ без картинки, ничего не сохраняется.
    pipe.draw = async () => { throw new Error("RunPod 500"); };
    const bad = await pipe.handle({ user: u, ...msg("нарисуй закат", "2") });
    assert.equal(bad.drawing, undefined);
    assert.equal(bad.emotion, "worried");
    assert.match(bad.text, /Закат/);

    // Рисование выключено (нет DRAWING=on или ключа) — так и сказать, без имён переменных и ключей (решение 65).
    pipe.draw = null;
    const none = await pipe.handle({ user: u, ...msg("нарисуй собаку", "3") });
    assert.equal(none.drawing, undefined);
    assert.equal(none.text, "Рисовать я пока не умею.");

    await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
    await store.updateUser(other.id, { login: "other", password_hash: await hashPassword("secret-pass-2") });
    const server = createApi({ store, pipeline: pipe }).listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const tokenOf = async (login: string, password: string) =>
      ((await (await fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login, password }) })).json()) as any).token as string;
    const get = (path: string, token: string) => fetch(base + path, { headers: { Authorization: `Bearer ${token}` } });
    try {
      const mine = await tokenOf("owner", "secret-pass-1");
      const got = await get(`/api/drawings/${r.drawing.id}`, mine);
      assert.equal(got.status, 200);
      assert.deepEqual(await got.json(), { id: r.drawing.id, mime: "image/jpeg", data: PNG, title: "Кот в шляпе", prompt: "a fluffy cat in a top hat, watercolor" });
      assert.equal((await get(`/api/drawings/${r.drawing.id + 99}`, mine)).status, 404);
      // Чужую картинку не отдать.
      assert.equal((await get(`/api/drawings/${r.drawing.id}`, await tokenOf("other", "secret-pass-2"))).status, 404);
    } finally {
      server.close();
      await store.close();
    }
  });
}
