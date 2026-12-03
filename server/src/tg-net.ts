import { GrammyError, HttpError } from "grammy";

// Связь с Telegram, которая не роняет сервер и не теряет письма (ревью 03.12.2026, Н-03 и Н-11).

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Сколько раз пробовать отправить одно письмо в Telegram и сколько ждать между попытками (мс). */
export const SEND_TRIES = 3;
export const SEND_PAUSE_MS = [1_000, 3_000];
/** «Слишком часто» (429) дольше этого (с) не ждём: письмо уходит в ленту и push, Telegram его пропустит. */
export const RETRY_AFTER_MAX_S = 30;

/** Сбой, после которого есть смысл попробовать ещё раз: нет сети, Telegram перегружен (5xx) или просит подождать (429).
 *  Возвращает, сколько ждать (мс), или null — ошибка окончательная (бот заблокирован, чат не найден, неверный текст). */
export function retryDelay(e: unknown, attempt: number): number | null {
  const step = SEND_PAUSE_MS[Math.min(attempt, SEND_PAUSE_MS.length - 1)];
  if (e instanceof HttpError) return step;
  if (e instanceof GrammyError) {
    if (e.error_code === 429) {
      const s = e.parameters?.retry_after ?? 1;
      return s <= RETRY_AFTER_MAX_S ? Math.max(1, s) * 1000 : null;
    }
    if (e.error_code >= 500) return step;
  }
  return null;
}

/** Отправить в Telegram с повтором при временном сбое (до SEND_TRIES попыток); окончательная ошибка — сразу наружу. */
export async function tgRetry<T>(fn: () => Promise<T>, sleep: (ms: number) => Promise<void> = pause): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const wait = attempt + 1 < SEND_TRIES ? retryDelay(e, attempt) : null;
      if (wait === null) throw e;
      await sleep(wait);
    }
  }
}

/** Пауза между попытками связаться с Telegram при запуске: 5 с, 10 с, 20 с… не больше 5 минут. */
export const START_PAUSE_MS = 5_000;
export const START_PAUSE_MAX_MS = 5 * 60_000;

/** Делать, пока не выйдет (запуск бота: setWebhook, deleteWebhook + long polling). Telegram недоступен — ошибка в журнал,
 *  пауза и ещё раз; сервер при этом работает (сайт и виджет Telegram не нужен). alive() = false — бросить (сервер останавливается). */
export async function keepTrying(
  what: string,
  fn: () => Promise<unknown>,
  opts: { sleep?: (ms: number) => Promise<void>; alive?: () => boolean; fatal?: (e: unknown) => boolean } = {},
): Promise<boolean> {
  const sleep = opts.sleep ?? pause;
  for (let wait = START_PAUSE_MS; ; wait = Math.min(wait * 2, START_PAUSE_MAX_MS)) {
    if (opts.alive && !opts.alive()) return false;
    try {
      await fn();
      return true;
    } catch (e) {
      if (opts.fatal?.(e)) {
        console.error(`[start] ${what}: ${(e as Error).message ?? e} — повтор не поможет, бросаю (сайт и виджет работают)`);
        return false;
      }
      console.error(`[start] ${what}: ${(e as Error).message ?? e} — ещё раз через ${Math.round(wait / 1000)} с`);
    }
    await sleep(wait);
  }
}
