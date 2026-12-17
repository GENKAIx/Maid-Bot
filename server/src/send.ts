import type { Store, User } from "./db.ts";
import { lessButton, letterOf, type LetterKind } from "./letters.ts";
import { NOTICES_KEEP, type NoticeKind } from "./notices.ts";
import type { Emotion } from "./personas.ts";
import type { Button, NoticeEvent, Send } from "./scheduler.ts";

// Общий Send: всё, что горничная пишет первой, уходит всюду, где человек есть, — строка в ленте (notices: сайт, виджет на ПК),
// Web Push на все подписки браузеров и Telegram, если он привязан. Собирается один раз в index.ts.
// Кнопка-ссылка (Button.url — оплата подписки) показывается только в Telegram: в ленту и push она не идёт.
// «Реже такое» (letters.ts, И-01) у письма Рины: в Telegram — отдельным рядом «🔕 Реже такое», в push — сразу выбор
// («Не присылать», «Раз в неделю»; Push.buttons). В ленту не пишется: облачко виджета ставит свою (widget.js lessButton).

/** Куда письмо на деле легло: лента, сколько push-подписок его приняли, Telegram. */
export interface Delivered {
  feed: boolean;
  push: number;
  telegram: boolean;
}
/** Тот же Send, но без исключений и с ответом, куда письмо легло (письма о подписке, ответы на обращения — billing.notify). */
export type Deliver = (u: User, text: string, emotion: Emotion, buttons?: Button[], kind?: NoticeKind) => Promise<Delivered>;

export interface SendParts {
  store: Pick<Store, "addNotice" | "pruneNotices">;
  push: { send(u: User, text: string, emotion: Emotion, buttons?: Button[], less?: LetterKind | null): Promise<number> };
  /** Отправка в Telegram (bot.ts send); бота нет — null. */
  telegram?: Send | null;
  /** Сбой отправки в Telegram — в счёт правила send_fail (alerts.ts). */
  onTelegramFail?: (e: unknown) => void;
}

export function makeSend(p: SendParts): { send: Send; deliver: Deliver } {
  const own = (buttons?: Button[]) => buttons?.filter((b) => !b.url);
  /** Вид письма для «Реже такое»: вопрос про привычку — нет (у него свои кнопки, выключаются привычки в «Персонализации»);
   *  вопрос «Записать в профиль?» (кнопки you:, pipeline.onAbout) — тоже нет: это ответ на своё сообщение, списком не выключается. */
  const lessOf = (text: string, kind?: NoticeKind, buttons?: Button[]): LetterKind | null => {
    // Письмо группы привычек (кнопки hgroup:, groupletter.ts) — как вопрос про привычку: «Реже такое» нет, каким бы ни пришёл вид.
    if (buttons?.some((b) => b.data?.startsWith("you:") || b.data?.startsWith("hgroup:"))) return null;
    const k = letterOf(kind, text);
    return k && k !== "habit" ? k : null;
  };
  const withLess = (buttons: Button[] | undefined, k: LetterKind | null) => (k ? [...(buttons ?? []), lessButton(k)] : buttons);
  const feed = async (u: User, text: string, emotion: Emotion, buttons?: Button[], kind?: NoticeKind, event?: NoticeEvent) => {
    const b = own(buttons);
    await p.store.addNotice(u.id, text, emotion, b?.length ? JSON.stringify(b) : "", kind ?? "", event);
    await p.store.pruneNotices(u.id, NOTICES_KEEP);
  };
  const telegram = async (u: User, text: string, emotion: Emotion, buttons?: Button[]) => {
    try {
      await p.telegram!(u, text, emotion, buttons);
    } catch (e) {
      p.onTelegramFail?.(e);
      throw e;
    }
  };

  /** Не записалось в ленту или Telegram не принял — исключение (планировщик решает, что с ним делать). */
  const send: Send = async (u, text, emotion, buttons, kind, event) => {
    await feed(u, text, emotion, buttons, kind, event);
    const k = lessOf(text, kind, buttons);
    const jobs: Promise<unknown>[] = [p.push.send(u, text, emotion, own(buttons), k)];
    if (p.telegram && u.chat_id) jobs.push(telegram(u, text, emotion, withLess(buttons, k)));
    await Promise.all(jobs);
  };

  const deliver: Deliver = async (u, text, emotion, buttons, kind) => {
    const fed = await feed(u, text, emotion, buttons, kind).then(() => true, (e) => (console.error("[send] лента", u.id, (e as Error).message), false));
    const k = lessOf(text, kind, buttons);
    const [pushed, tg] = await Promise.all([
      p.push.send(u, text, emotion, own(buttons), k).catch((e) => (console.error("[send] push", u.id, (e as Error).message), 0)),
      p.telegram && u.chat_id
        ? telegram(u, text, emotion, withLess(buttons, k)).then(() => true, (e) => (console.error("[send] telegram", u.id, (e as Error).message), false))
        : false,
    ]);
    return { feed: fed, push: pushed, telegram: tg };
  };

  return { send, deliver };
}
