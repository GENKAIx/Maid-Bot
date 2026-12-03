import crypto from "node:crypto";
import { type Bot, webhookCallback } from "grammy";

// Секрет адреса /webhook (24.11.2026, ревью архитектуры). Раньше /webhook принимал любой POST: зная chat id владельца,
// можно было прислать поддельное обновление, и бот выполнил бы его как сообщение владельца (записи, /undo, характер).
// Теперь Telegram при setWebhook получает secret_token и шлёт его в заголовке X-Telegram-Bot-Api-Secret-Token,
// а webhookCallback отвечает 401 на запрос без него. Секрет выводится из токена бота — в .env ничего добавлять не надо,
// сменили токен — сменился и секрет (setWebhook при запуске передаёт новый). Telegram разрешает 1–256 символов A-Z a-z 0-9 _ -.
export function webhookSecret(botToken: string): string {
  return crypto.createHmac("sha256", botToken).update("maid-webhook-secret").digest("hex");
}

/** Сколько ждать обработки обновления, прежде чем ответить Telegram «принято» (мс). */
export const WEBHOOK_WAIT_MS = 10_000;

/** Приём обновлений Telegram по /webhook: с секретом, и долгая обработка (голосовое, длинный разбор моделью) не превращается
 *  в ошибку 500 — через WEBHOOK_WAIT_MS Telegram получает «принято», а разбор доделывается сам (ревью 03.12.2026, Н-12).
 *  Раньше grammY бросал ошибку по таймауту: Telegram видел 500 и присылал то же сообщение ещё раз. */
export function botWebhook(bot: Bot, botToken: string, waitMs = WEBHOOK_WAIT_MS) {
  return webhookCallback(bot, "http", { secretToken: webhookSecret(botToken), onTimeout: "return", timeoutMilliseconds: waitMs });
}

/** Обновления, что ещё разбираются, и ошибки разбора (ревью 03.12.2026). Ранняя ошибка в режиме вебхука идёт наверх, как раньше:
 *  grammY отвечает 500, и Telegram присылает обновление снова. Поздняя — после того как Telegram уже получил «принято» (botWebhook) —
 *  только в журнал: её никто не ждёт, и необработанная ошибка выключила бы сервер (log-redact.ts). В long polling (без envelope) —
 *  наверх, к bot.catch. drain(ms) — дождаться идущих разборов (остановка сервера), не дольше ms. */
export function trackUpdates(bot: Bot, opts: { waitMs?: number; onUpdate?: () => void } = {}) {
  const pending = new Set<Promise<void>>();
  const handle = bot.handleUpdate.bind(bot);
  // С запасом: ошибка у самой границы ожидания уже не дойдёт до ответа Telegram.
  const early = (opts.waitMs ?? WEBHOOK_WAIT_MS) * 0.9;
  bot.handleUpdate = (update, envelope) => {
    opts.onUpdate?.();
    const t0 = Date.now();
    const job = handle(update, envelope).catch((e: unknown) => {
      if (!envelope || Date.now() - t0 < early) throw e;
      console.error("[bot] после ответа Telegram:", (e as { error?: unknown })?.error ?? e);
    });
    pending.add(job);
    const done = () => void pending.delete(job);
    job.then(done, done);
    return job;
  };
  return {
    get size() { return pending.size; },
    drain: (ms: number) => Promise.race([Promise.allSettled([...pending]), new Promise((done) => setTimeout(done, ms))]),
  };
}
