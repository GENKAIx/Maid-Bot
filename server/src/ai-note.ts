import { config } from "./config.ts";
import { esc } from "./format.ts";
import { activeModel, isOpenRouter } from "./llm.ts";

// Кому уходят записи (ревью Б-07, решение 62, 04.12.2026): короткий честный абзац в трёх местах — условия (/terms, billing.ts
// TERMS_TEXT), приветствие бота (bot.ts welcome) и «Настройки → Ваши данные» на сайте (/api/me ai_note). Названия сервисов берутся
// из настроек сервера при каждом показе (LLM_BASE_URL и модель, дешёвая модель /model, STT_BASE_URL, ключи рисования), а не
// вписаны в текст: поменяли сервис — текст поменялся сам и не врёт. «Сервис не учится на ваших данных» не пишем: у OpenRouter
// это зависит от настроек аккаунта владельца и провайдера модели, подтвердить в коде нечем.

export interface AiService {
  /** Как назвать человеку: компания (OpenAI, OpenRouter…), иначе имя хоста. */
  name: string;
  /** Сервис на самом сервере или в его локальной сети: наружу ничего не уходит. */
  local: boolean;
  /** Известная зарубежная компания (для фразы «Это зарубежные компании»; неизвестный хост — false, ничего не утверждаем). */
  abroad: boolean;
}
export interface AiServices {
  /** Понимает сообщения, отвечает, видит фото: LLM_BASE_URL; models — кто отвечает сейчас (дешёвая модель — и запасная основная). */
  chat: AiService & { models: string[]; openrouter: boolean };
  /** Распознаёт голосовые: STT_BASE_URL (не задан — тот же сервис, что у модели). */
  voice: AiService & { same: boolean };
  /** Рисует по просьбе: RunPod (RUNPOD_API_KEY) главнее OpenRouter; ни того ни другого — null, горничная не рисует. */
  draw: (AiService & { model: string }) | null;
}

/** Известные сервисы по хосту. Все — зарубежные компании. */
const KNOWN: [RegExp, string][] = [
  [/(^|\.)openrouter\.ai$/, "OpenRouter"],
  [/(^|\.)openai\.com$/, "OpenAI"],
  [/(^|\.)groq\.com$/, "Groq"],
  [/(^|\.)anthropic\.com$/, "Anthropic"],
  [/(^|\.)deepseek\.com$/, "DeepSeek"],
  [/(^|\.)mistral\.ai$/, "Mistral AI"],
  [/(^|\.)googleapis\.com$/, "Google"],
  [/(^|\.)x\.ai$/, "xAI"],
  [/(^|\.)together\.(ai|xyz)$/, "Together AI"],
  [/(^|\.)runpod\.ai$/, "RunPod"],
];
const LOCAL = /^(localhost|.*\.localhost|.*\.local|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/i;

/** Сервис по адресу: известная компания, свой сервер или имя хоста. */
export function serviceOf(url: string): AiService {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return { name: url.trim() || "не задан", local: false, abroad: false };
  }
  if (LOCAL.test(host)) return { name: "сервер горничной", local: true, abroad: false };
  for (const [re, name] of KNOWN) if (re.test(host)) return { name, local: false, abroad: true };
  return { name: host, local: false, abroad: false };
}

/** Какие ИИ-сервисы стоят сейчас (по config и выбору /model). */
export function aiServices(): AiServices {
  const chat = serviceOf(config.llm.baseUrl);
  const model = activeModel();
  const models = model === config.llm.model ? [model] : [model, config.llm.model];
  const voice = serviceOf(config.stt.baseUrl);
  const d = config.drawing;
  // Рисование выключено (DRAWING=on не задано, решение 65) — про него ни слова, как без ключей.
  const draw = !d.on ? null : d.apiKey ? { ...serviceOf("https://api.runpod.ai"), model: d.model }
    : d.openrouterKey ? { ...serviceOf("https://openrouter.ai"), model: d.openrouterModel }
    : null;
  return {
    chat: { ...chat, models, openrouter: isOpenRouter(config.llm.baseUrl) },
    voice: { ...voice, same: voice.name === chat.name && voice.local === chat.local },
    draw,
  };
}


/** Куда — для «Сейчас это …»: компания и модель; у OpenRouter модель называет компанию, которой он передаёт запрос. */
function chatText(c: AiServices["chat"], e: (s: string) => string): string {
  if (c.local) return "модель на самом сервере горничной, наружу записи не уходят";
  const [now, spare] = c.models.map(e);
  if (c.openrouter) {
    return `OpenRouter: он передаёт запрос компании, чья модель отвечает (сейчас ${now}${spare ? `, запасная ${spare}` : ""})`;
  }
  return `${e(c.name)} (модель ${now}${spare ? `, запасная ${spare}` : ""})`;
}
const voiceText = (s: AiServices) => (s.voice.local ? "сам сервер горничной" : s.voice.same ? "тот же сервис" : s.voice.name);

/** Все сервисы, куда что-то уходит, — известные зарубежные компании (тогда это и говорим). */
const allAbroad = (s: AiServices) => [s.chat, s.voice, ...(s.draw ? [s.draw] : [])].every((x) => x.abroad);

export type AiNoteKind = "terms" | "welcome" | "site";

/** Абзац для человека. terms — пункт условий (HTML, /terms), welcome — слова горничной в приветствии бота (HTML, «вы»),
 *  site — строка «Настроек» сайта (простой текст). */
export function aiNote(kind: AiNoteKind, s: AiServices = aiServices()): string {
  const e = kind === "site" ? (x: string) => x : esc;
  const voice = e(voiceText(s));
  const draw = s.draw ? `картинки по просьбе рисует ${e(s.draw.name)}${s.draw.local ? "" : " (туда уходит только описание картинки)"}` : "";
  const abroad = allAbroad(s) ? " Это зарубежные компании." : "";
  if (kind === "welcome") {
    if (s.chat.local) return "Ваши сообщения я разбираю моделью на самом сервере, наружу они не уходят. Подробнее в /terms.";
    return `Чтобы понимать ваши сообщения и отвечать, я отправляю их и нужные для ответа записи ИИ-сервису ${e(s.chat.name)}. ` +
      `Голосовые распознаёт ${s.voice.same ? "он же" : voice}. Просмотр записей, отметки и кнопки работают без ИИ. Подробнее в /terms.`;
  }
  if (kind === "site") {
    return "Чтобы понимать сообщения и отвечать, горничная отправляет ИИ-сервису текст сообщения и записи, нужные для ответа: " +
      "планы, задачи, даты, что она помнит о вас, при вопросах о прошлом и дневник. Утренние и вечерние сообщения ИИ тоже пишет по вашим записям. " +
      `Сейчас это ${chatText(s.chat, e)}; голосовые распознаёт ${voice}${draw ? `, ${draw}` : ""}.${abroad} ` +
      "Просмотр, отметки, кнопки и ручные правки работают без ИИ. Подробно — /terms в боте.";
  }
  return "• <b>ИИ и ваши записи.</b> Чтобы понимать сообщения и отвечать, горничная отправляет ИИ-сервису текст сообщения и записи, " +
    "нужные для ответа: планы, задачи, заметки, важные даты, что она помнит о вас, ваши особенности из профиля, а при вопросах о прошлом " +
    "ещё дневник, траты, сон и вес. Утренние и вечерние сообщения и закономерности самочувствия ИИ пишет по вашим записям, вечером " +
    "учитывает и время за компьютером. " +
    `Сейчас это ${chatText(s.chat, e)}. Фото уходят той же модели, голосовые распознаёт ${voice}${draw ? `, ${draw}` : ""}.${abroad} ` +
    "Сервисы выбирает владелец в настройках сервера, здесь названы нынешние. Просмотр записей, отметки, кнопки, напоминания и ручные " +
    "правки работают без ИИ: ИИ-сервису от них ничего не уходит. Погоду горничная узнаёт у Open-Meteo: туда уходят только город и его координаты.\n";
}
