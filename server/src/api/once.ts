import http from "node:http";
import type { Store } from "../db.ts";
import { HttpError } from "./http.ts";

// Защита от дублей при повторе (ревью Н-08, шаг 52): меняющий запрос с номером (Idempotency-Key) выполняется один раз.

/** Номер запроса (Idempotency-Key, защита от дублей при повторе): печатные ASCII без пробела, 8–100 знаков (UUID — 36). */
export const REQUEST_KEY_RE = /^[\x21-\x7e]{8,100}$/;
/** Ответ длиннее (знаков JSON) не запоминается под номером: повтор такого выполнится заново. */
const REQUEST_KEY_MAX_BODY = 256_000;

/** Номер запроса из заголовка Idempotency-Key: печатные ASCII без пробелов, до 100 знаков; нет — null; испорченный — 400. */
export function requestKeyOf(h: http.IncomingHttpHeaders): string | null {
  const v = h["idempotency-key"];
  if (v === undefined) return null;
  if (typeof v !== "string" || !REQUEST_KEY_RE.test(v)) throw new HttpError(400, "неверный номер запроса (Idempotency-Key)");
  return v;
}

/** Состояние once — своё у каждого createApi. */
export function createOnce(store: Store) {
  /** Идущие запросы с номером (человек + ключ → итог): одновременный повтор ждёт первый, а не выполняется второй раз. */
  const running = new Map<string, Promise<{ out: unknown; again: boolean }>>();
  /** Ответ взят из запомненного (повтор): не считать использование фичи и не менять версию данных. */
  const replayed = new WeakSet<http.IncomingMessage>();
  /** Выполнить меняющий запрос один раз на номер (шаг 52, request_keys). Повтор с тем же номером — прежний ответ из базы (переживает
   *  перезапуск сервера при выкладке); пришёл, пока первый ещё идёт, — ждёт его итог. Запоминается только удачный ответ: ошибка
   *  (4xx, 5xx) ничего не держит — повтор выполнится заново. Ответ больше REQUEST_KEY_MAX_BODY не запоминается. */
  async function once(req: http.IncomingMessage, userId: number, key: string, run: () => Promise<unknown>): Promise<unknown> {
    const id = `${userId}\n${key}`;
    const busy = running.get(id);
    if (busy) {
      const r = await busy;
      if (r.out === undefined) throw new HttpError(409, "этот запрос уже выполнен");
      replayed.add(req);
      return r.out;
    }
    const job = (async () => {
      const saved = await store.requestKey(userId, key);
      if (saved) return { out: JSON.parse(saved.body) as unknown, again: true };
      const out = await run();
      if (out !== undefined) {
        const body = JSON.stringify(out);
        if (body.length <= REQUEST_KEY_MAX_BODY) await store.saveRequestKey(userId, key, body).catch((e) => console.error("[request key]", e));
      }
      return { out, again: false };
    })();
    running.set(id, job);
    try {
      const r = await job;
      if (r.again) replayed.add(req);
      return r.out;
    } finally {
      running.delete(id);
    }
  }

  return { once, replayed };
}
