import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { AiGate } from "../src/access.ts";
import { aiNote, aiServices, serviceOf } from "../src/ai-note.ts";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { TERMS_TEXT } from "../src/billing.ts";
import { createBot } from "../src/bot.ts";
import { config } from "../src/config.ts";
import { Store } from "../src/db.ts";
import { LITE_MODEL, setLiteModel, type LlmCall } from "../src/llm.ts";
import { Pipeline } from "../src/pipeline.ts";

// Кому уходят записи (ревью Б-07, решение 62, 04.12.2026): честный абзац в условиях (/terms), приветствии бота и «Настройках →
// Ваши данные» (/api/me ai_note). Сервисы — из настроек сервера, поэтому каждый тест ставит свои и возвращает прежние. Без сети:
// Telegram перехвачен, API — на 127.0.0.1.

/** Поставить настройки сервисов на время fn и вернуть прежние (config общий на весь файл тестов). */
async function withServices<T>(p: { llm?: string; model?: string; stt?: string; runpod?: string; openrouter?: string; drawing?: boolean; lite?: boolean }, fn: () => T | Promise<T>): Promise<T> {
  const keep = { llm: config.llm.baseUrl, model: config.llm.model, stt: config.stt.baseUrl, runpod: config.drawing.apiKey, openrouter: config.drawing.openrouterKey, on: config.drawing.on };
  config.llm.baseUrl = p.llm ?? "https://api.openai.com/v1";
  config.llm.model = p.model ?? "gpt-4o-mini";
  config.stt.baseUrl = p.stt ?? config.llm.baseUrl;
  config.drawing.apiKey = p.runpod ?? "";
  config.drawing.openrouterKey = p.openrouter ?? "";
  config.drawing.on = p.drawing ?? true; // DRAWING=on (решение 65); без него рисования нет при любых ключах
  setLiteModel(Boolean(p.lite));
  try {
    return await fn();
  } finally {
    config.llm.baseUrl = keep.llm;
    config.llm.model = keep.model;
    config.stt.baseUrl = keep.stt;
    config.drawing.apiKey = keep.runpod;
    config.drawing.openrouterKey = keep.openrouter;
    config.drawing.on = keep.on;
    setLiteModel(false);
  }
}

test("сервис по адресу: известная компания, свой сервер, прочий хост — именем хоста", () => {
  assert.deepEqual(serviceOf("https://api.openai.com/v1"), { name: "OpenAI", local: false, abroad: true });
  assert.deepEqual(serviceOf("https://openrouter.ai/api/v1"), { name: "OpenRouter", local: false, abroad: true });
  assert.equal(serviceOf("https://api.groq.com/openai/v1").name, "Groq");
  assert.deepEqual(serviceOf("http://127.0.0.1:11434/v1"), { name: "сервер горничной", local: true, abroad: false });
  assert.equal(serviceOf("http://localhost:8080/v1").local, true);
  assert.equal(serviceOf("http://192.168.1.20:8080/v1").local, true);
  assert.deepEqual(serviceOf("https://llm.example.org/v1"), { name: "llm.example.org", local: false, abroad: false });
  assert.equal(serviceOf("https://evil-openai.com/v1").name, "evil-openai.com", "похожее имя — не OpenAI");
});

test("OpenAI напрямую, без рисования: названы сервис и модель, голос — тот же сервис, «зарубежные компании»; без обещаний про обучение", async () => {
  await withServices({}, () => {
    const s = aiServices();
    assert.deepEqual([s.chat.name, s.chat.models, s.voice.same, s.draw], ["OpenAI", ["gpt-4o-mini"], true, null]);
    const terms = aiNote("terms");
    assert.match(terms, /^• <b>ИИ и ваши записи\.<\/b> Чтобы понимать сообщения и отвечать, горничная отправляет ИИ-сервису текст сообщения/);
    for (const part of ["планы, задачи, заметки, важные даты", "что она помнит о вас", "дневник, траты, сон и вес", "время за компьютером",
      "Сейчас это OpenAI (модель gpt-4o-mini)", "Фото уходят той же модели", "голосовые распознаёт тот же сервис", "Это зарубежные компании.",
      "Сервисы выбирает владелец в настройках сервера", "работают без ИИ", "Open-Meteo"]) assert.ok(terms.includes(part), part);
    assert.ok(!/рисует/.test(terms), "рисовать нечем — про рисование ни слова");
    for (const kind of ["terms", "welcome", "site"] as const) assert.ok(!/обуч|учится|не храни/i.test(aiNote(kind)), `${kind}: про обучение не утверждаем`);
    const hi = aiNote("welcome");
    assert.equal(hi, "Чтобы понимать ваши сообщения и отвечать, я отправляю их и нужные для ответа записи ИИ-сервису OpenAI. Голосовые распознаёт он же. Просмотр записей, отметки и кнопки работают без ИИ. Подробнее в /terms.");
    assert.ok(!hi.includes("—"), "реплика горничной — без тире-вставок");
    const site = aiNote("site");
    assert.match(site, /Сейчас это OpenAI \(модель gpt-4o-mini\); голосовые распознаёт тот же сервис\. Это зарубежные компании\./);
    assert.match(site, /\/terms в боте\.$/);
  });
});

test("OpenRouter с дешёвой моделью, голос у Groq, рисует OpenRouter или RunPod — всё по настройкам", async () => {
  await withServices({ llm: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini", stt: "https://api.groq.com/openai/v1", openrouter: "k", lite: true }, () => {
    const s = aiServices();
    assert.deepEqual(s.chat.models, [LITE_MODEL, "openai/gpt-4o-mini"], "дешёвая отвечает, основная — запасная");
    const terms = aiNote("terms");
    assert.ok(terms.includes(`Сейчас это OpenRouter: он передаёт запрос компании, чья модель отвечает (сейчас ${LITE_MODEL}, запасная openai/gpt-4o-mini).`), terms);
    assert.ok(terms.includes("голосовые распознаёт Groq, картинки по просьбе рисует OpenRouter (туда уходит только описание картинки)."));
    assert.ok(terms.includes("Это зарубежные компании."));
    assert.match(aiNote("welcome"), /ИИ-сервису OpenRouter\. Голосовые распознаёт Groq\./);
  });
  await withServices({ runpod: "k", openrouter: "k2" }, () => {
    assert.equal(aiServices().draw?.name, "RunPod", "ключ RunPod главнее OpenRouter — как в draw.ts");
    assert.match(aiNote("site"), /картинки по просьбе рисует RunPod/);
  });
  await withServices({ runpod: "k", openrouter: "k2", drawing: false }, () => {
    assert.equal(aiServices().draw, null, "рисование выключено (нет DRAWING=on) — ключи не в счёт");
    for (const kind of ["terms", "welcome", "site"] as const) assert.ok(!/рисует/.test(aiNote(kind)), `${kind}: про рисование ни слова`);
  });
});

test("свой сервер или неизвестный хост: не врём ни про «наружу», ни про «зарубежные»; имена в HTML экранируются", async () => {
  await withServices({ llm: "http://127.0.0.1:11434/v1", model: "llama3" }, () => {
    assert.match(aiNote("terms"), /модель на самом сервере горничной, наружу записи не уходят/);
    assert.ok(!aiNote("terms").includes("зарубежные"));
    assert.equal(aiNote("welcome"), "Ваши сообщения я разбираю моделью на самом сервере, наружу они не уходят. Подробнее в /terms.");
  });
  await withServices({ llm: "https://llm.example.org/v1", model: "m<1>&" }, () => {
    const terms = aiNote("terms");
    assert.ok(terms.includes("Сейчас это llm.example.org (модель m&lt;1&gt;&amp;)"), terms);
    assert.ok(!terms.includes("зарубежные"), "про неизвестный хост не утверждаем");
    assert.ok(aiNote("site").includes("(модель m<1>&)"), "на сайте — простой текст, React экранирует сам");
  });
});

test("/terms: пункт про ИИ — в условиях, перед вопросами об оплате; сообщение влезает в Telegram", async () => {
  await withServices({}, () => {
    const t = TERMS_TEXT(150, 7);
    const i = t.indexOf("• <b>ИИ и ваши записи.</b>");
    assert.ok(i > 0 && i < t.indexOf("• Вопросы об оплате"), "пункт стоит перед последним");
    assert.ok(t.length < 4096, `длина ${t.length}`);
  });
});

test("бот: приветствие нового по /start и /terms говорят, кому уходят записи", async () => {
  const OWNER = "9001";
  const keepToken = config.telegramToken;
  const keepAllowed = [...config.allowedChatIds], keepAdmin = [...config.adminChatIds];
  config.telegramToken = "123456:test-token";
  config.allowedChatIds.splice(0, Infinity, OWNER);
  config.adminChatIds.splice(0, Infinity);
  const store = await Store.open(":memory:");
  try {
    await withServices({}, async () => {
      const llm: LlmCall = async () => JSON.stringify({ reply: "Записала.", diary: [{ section: "notes", text: "x" }] });
      const pipe = new Pipeline(store, llm);
      pipe.gate = new AiGate(store, { owners: () => [OWNER] });
      const { bot } = createBot(store, pipe, () => null);
      const sent: string[] = [];
      bot.api.config.use(async (_prev, method, payload) => {
        if (method.startsWith("send")) sent.push(String((payload as { text?: string }).text ?? ""));
        const chat = { id: Number((payload as { chat_id?: number }).chat_id ?? 0), type: "private" };
        const result: unknown = method === "getMe" ? { id: 1, is_bot: true, first_name: "Maid", username: "maid_test_bot", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false }
          : method.startsWith("send") ? { message_id: sent.length, date: 0, chat, text: "" } : true;
        return { ok: true, result } as never;
      });
      await bot.init();
      let n = 0;
      const text = (from: number, t: string) => bot.handleUpdate({
        update_id: ++n,
        message: {
          message_id: n, date: Math.floor(Date.now() / 1000), chat: { id: from, type: "private", first_name: "Аня" }, from: { id: from, is_bot: false, first_name: "Аня", username: "anya" },
          text: t, ...(t.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: t.split(" ")[0].length }] } : {}),
        },
      } as never);
      await text(55, "/start");
      const hi = sent.find((x) => x.startsWith("Добро пожаловать"));
      assert.ok(hi, "приветствие пришло");
      assert.ok(hi!.includes(aiNote("welcome")), hi);
      await text(55, "/terms");
      assert.ok(sent.at(-1)!.includes("ИИ и ваши записи") && sent.at(-1)!.includes("OpenAI"));
    });
  } finally {
    await store.close();
    config.telegramToken = keepToken;
    config.allowedChatIds.splice(0, Infinity, ...keepAllowed);
    config.adminChatIds.splice(0, Infinity, ...keepAdmin);
  }
});

test("/api/me: ai_note — абзац для «Настроек → Ваши данные», сервисы из настроек сервера", async () => {
  const store = await Store.open(":memory:");
  await store.createUser({ login: "note", passwordHash: await hashPassword("note-pass-1"), tz: "Europe/Moscow", plan: "friend" });
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}") }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await withServices({ llm: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini" }, async () => {
      const r = await fetch(base + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ login: "note", password: "note-pass-1" }) });
      const { token } = (await r.json()) as { token: string };
      const me = (await (await fetch(base + "/api/me", { headers: { authorization: `Bearer ${token}` } })).json()) as { ai_note?: string };
      assert.equal(me.ai_note, aiNote("site"));
      assert.match(me.ai_note!, /OpenRouter/);
    });
  } finally {
    server.close();
    await store.close();
  }
});
