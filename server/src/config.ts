import fs from "node:fs";
import path from "node:path";

/** Корень проекта, откуда читаются .env и относительные пути. */
export const ROOT = path.resolve(import.meta.dirname, "..", "..");

function loadEnv(file: string) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i < 0) continue;
    const k = t.slice(0, i).trim();
    if (k && process.env[k] === undefined) process.env[k] = t.slice(i + 1).trim();
  }
}

loadEnv(path.join(ROOT, ".env"));

const env = (k: string, d = "") => process.env[k]?.trim() || d;
const fromRoot = (p: string) => (p ? path.resolve(ROOT, p) : "");

export const config = {
  telegramToken: env("TELEGRAM_BOT_TOKEN"),
  allowedChatIds: env("ALLOWED_CHAT_IDS")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  /** Кто входит в админку сайта (/admin, admin.ts). Пусто — первый из ALLOWED_CHAT_IDS: если в ALLOWED_CHAT_IDS несколько человек,
   *  админом становится только первый, остальные — лишь через этот список. */
  adminChatIds: env("ADMIN_CHAT_IDS")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  publicUrl: env("PUBLIC_URL").replace(/\/$/, ""),
  llm: {
    baseUrl: env("LLM_BASE_URL", "https://api.openai.com/v1").replace(/\/$/, ""),
    apiKey: env("LLM_API_KEY"),
    model: env("LLM_MODEL", "gpt-4o-mini"),
    /** Потолок провайдера модели — запросов в минуту (LLM_RPM); 0 — не известен. Только для оценки «Сколько выдержит» в админке
     *  («Здоровье сервера», server-metrics.ts serverCapacity): сам сервер запросы по нему не придерживает. */
    rpm: Math.max(0, Number(env("LLM_RPM", "0")) || 0),
  },
  /** Распознавание голоса (/audio/transcriptions). Пусто — те же адрес и ключ, что у LLM. */
  stt: {
    baseUrl: env("STT_BASE_URL", env("LLM_BASE_URL", "https://api.openai.com/v1")).replace(/\/$/, ""),
    apiKey: env("STT_API_KEY", env("LLM_API_KEY")),
    model: "",
  },
  /** Картинки по просьбе («нарисуй кота»): RunPod, модель Z-Image Turbo ($0,005 за картинку); нет ключа RunPod — OpenRouter
   *  (по умолчанию Gemini 2.5 Flash Image, ~$0,04 за картинку; ключ — OPENROUTER_API_KEY или ключ LLM, если LLM идёт через OpenRouter).
   *  Нет ни того, ни другого — горничная не рисует. Решение 65 (05.12.2026): рисование выключено, пока не задано DRAWING=on,
   *  даже при ключах; код рисования, картинки и ручка /api/drawings остаются — вернуть одной переменной. */
  drawing: {
    on: env("DRAWING").toLowerCase() === "on",
    apiKey: env("RUNPOD_API_KEY"),
    model: env("RUNPOD_DRAW_MODEL", "z-image-turbo"),
    openrouterKey: env("OPENROUTER_API_KEY"),
    openrouterModel: env("OPENROUTER_DRAW_MODEL", "google/gemini-2.5-flash-image"),
  },
  /** Управляющий ключ OpenRouter (Management key) — только для «Счёта OpenRouter» в админке (openrouter-bill.ts): /api/v1/activity и
   *  /api/v1/credits. Пусто — блок показывает «ключ не задан». Обычный ключ LLM сюда не подходит (OpenRouter отвечает 403). */
  openrouterManagementKey: env("OPENROUTER_MANAGEMENT_KEY"),
  port: Number(env("PORT", "3000")),
  /** Postgres (Render). Если задан — главнее файла SQLite. */
  databaseUrl: env("DATABASE_URL"),
  dbFile: fromRoot(env("DB_FILE", "data/maid.sqlite")),
  /** Папка нарисованных картинок (шаг 55, drawfiles.ts; ревью Н-14): как задано в DRAW_DIR — путь или «db» (картинки в базе, как
   *  раньше). Пусто — по умолчанию (drawDirOf). */
  drawDirEnv: env("DRAW_DIR"),
  /** Открытый ключ шифрования копий базы, что уходят с сервера (ревью Б-13; backup-crypt.ts, snapshot.ts): строка из
   *  «npm --workspace server run backup-key -- new <файл>». Закрытого ключа на сервере нет. Пусто — копии без шифрования, с предупреждением. */
  backupPublicKey: env("BACKUP_PUBLIC_KEY"),
  defaultTimezone: env("DEFAULT_TIMEZONE", "Europe/Moscow"),
  /** Запасного ключа DESKTOP_TOKEN больше нет (ревью Б-11, 04.12.2026): вписан в .env — сервер при запуске пишет одну строку, что
   *  ключ не действует (auth.ts desktopTokenNote), и по нему не пускает. Сам ключ нигде не хранится. */
  desktopTokenLeft: Boolean(env("DESKTOP_TOKEN")),
  /** Web Push: ключи VAPID (npm --workspace server run vapid), subject — mailto: или https://. Пусто — push выключен. */
  push: {
    publicKey: env("VAPID_PUBLIC_KEY"),
    privateKey: env("VAPID_PRIVATE_KEY"),
    subject: env("VAPID_SUBJECT", "mailto:maid@example.com"),
  },
  /** Собранное веб-приложение (npm --workspace web run build); сервер отдаёт его с корня. */
  webDir: fromRoot(env("WEB_DIR", "web/dist")),
  /** Установщик программы для ПК и latest.yml (tools/release-desktop.py кладёт их сюда); программа обновляется отсюда — /desktop/. */
  desktopDir: fromRoot(env("DESKTOP_DIR", "data/desktop")),
  // Числа платного доступа (цена, сроки, регистрация, частота и потолки ИИ, оценки цены, курс ⭐→$) с 24.11.2026 — в базе:
  // tariffs.ts (таблица tariff_settings, админка → «Тарифы» и «Общие потолки»); значения по умолчанию — там же (tariffDefaults),
  // STAR_USD из .env — значение по умолчанию курса; SIGNUPS_OPEN=0 закрывает регистрацию поверх тарифа (tariffs.ts signupsOpenNow).
};

// Имя модели распознавания у каждого сервиса своё: OpenRouter — «openai/whisper-large-v3», Groq — «whisper-large-v3», OpenAI — «whisper-1».
config.stt.model = env(
  "STT_MODEL",
  /openrouter\.ai/.test(config.stt.baseUrl) ? "openai/whisper-large-v3" : /groq\.com/.test(config.stt.baseUrl) ? "whisper-large-v3" : "whisper-1",
);

if (!config.drawing.openrouterKey && /openrouter\.ai/.test(config.llm.baseUrl)) config.drawing.openrouterKey = config.llm.apiKey;

export type Config = typeof config;

/** Куда класть картинки: DRAW_DIR — путь (от корня проекта) или «db» — в базе. Пусто: у SQLite — папка drawings рядом с файлом базы
 *  (на VPS это /data/drawings в томе), у Postgres — в базе (на Render у сервиса нет постоянного диска: файлы пропали бы при выкладке). */
export function drawDirOf(c: { drawDirEnv: string; databaseUrl: string; dbFile: string }): string | null {
  if (c.drawDirEnv.toLowerCase() === "db") return null;
  if (c.drawDirEnv) return fromRoot(c.drawDirEnv);
  if (c.databaseUrl || !c.dbFile || c.dbFile.endsWith(":memory:")) return null;
  return path.join(path.dirname(c.dbFile), "drawings");
}

/** Откуда читать картинки, уже лежащие файлами, когда новые пишутся в базу: при DRAW_DIR=db у SQLite — папка по умолчанию
 *  (drawings рядом с базой), чтобы переключение «файлы → база» не прятало прежние картинки (index.ts переносит их обратно,
 *  Store.moveDrawingsToDb). В остальных случаях — то же, что drawDirOf. */
export function drawReadDirOf(c: { drawDirEnv: string; databaseUrl: string; dbFile: string }): string | null {
  if (c.drawDirEnv.toLowerCase() === "db") return drawDirOf({ ...c, drawDirEnv: "" });
  return drawDirOf(c);
}
