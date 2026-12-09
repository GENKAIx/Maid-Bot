import crypto from "node:crypto";
import * as webpush from "web-push";
import type { Store, User } from "./db.ts";
import type { Emotion } from "./personas.ts";
import { lessChoices, type LetterKind } from "./letters.ts";
import { snoozeOptions, type Button } from "./scheduler.ts";
import { groupOf } from "./groupletter.ts";
import { copyKey } from "./settled.ts";
import { switchOn } from "./switches.ts";

// Web Push на телефон и ПК: сервер шлёт короткий JSON, service worker показывает уведомление с кнопками.
// Кнопка без открытого приложения — подписанная ссылка (HMAC): браузер шлёт её на /api/push/act без входа,
// сервер проверяет подпись, срок и что кнопка была в этом уведомлении.

export interface PushKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface PushPayload {
  title: string;
  body: string;
  tag: string;
  url: string;
  actions: { action: string; title: string }[];
  /** Подписанный список кнопок; действие — номер в нём. */
  act: string;
}

const ACTION_TTL_MS = 36 * 60 * 60_000;
const SNOOZE_MIN = 30;

export const stripHtml = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

export class Push {
  constructor(private store: Store, private keys: PushKeys) {
    if (this.ready) webpush.setVapidDetails(keys.subject, keys.publicKey, keys.privateKey);
  }

  get ready() {
    return Boolean(this.keys.publicKey && this.keys.privateKey);
  }
  get publicKey() {
    return this.keys.publicKey;
  }

  /** Подпись действий для кнопок: кому, до какого времени, список data кнопок. */
  sign(userId: number, buttons: Button[], now = Date.now()): string {
    const body = Buffer.from(JSON.stringify({ u: userId, e: now + ACTION_TTL_MS, b: buttons.map((b) => b.data) })).toString("base64url");
    return `${body}.${this.mac(body)}`;
  }
  verify(token: string, now = Date.now()): { userId: number; buttons: string[]; issued: number } | null {
    const [body, mac] = token.split(".");
    if (!body || !mac || mac.length !== this.mac(body).length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(this.mac(body)))) return null;
    try {
      const d = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { u: number; e: number; b: string[] };
      if (typeof d.u !== "number" || typeof d.e !== "number" || !Array.isArray(d.b) || d.e < now) return null;
      return { userId: d.u, buttons: d.b, issued: d.e - ACTION_TTL_MS };
    } catch {
      return null;
    }
  }
  private mac(body: string) {
    return crypto.createHmac("sha256", this.keys.privateKey || "no-key").update(body).digest("base64url");
  }

  /** Кнопки уведомления. Отложить — всегда одна:
   *  - вопрос про привычку: вместо «⏰ Позже» (в push второго шага с выбором времени нет) — «⏰ Через 30 мин», тот же шаг s30, что
   *    в Telegram и виджете (pipeline.habitSnooze). До 00:00 полчаса уже не помещаются — «Через 15 мин»; не помещаются и они
   *    (или вопрос не за сегодня) — кнопки отложить нет. Общая «snooze» сюда не дописывается;
   *  - остальные письма с кнопками: общая «⏰ Через 30 мин» (snooze) последней;
   *  - оценка дня (десять чисел, в уведомление помещаются три) — без кнопок вовсе: оценить — в приложении.
   *  Кнопки-ссылки (url, только Telegram) в push не идут.
   *  less — письмо Рины этого вида (letters.ts, И-01): у письма без своих кнопок (и у итога дня с оценкой) — сразу выбор
   *  «🔕 Не присылать» / «Раз в неделю» (второго шага в push нет), без «Через 30 мин». */
  buttons(u: Pick<User, "tz">, buttons: Button[] = [], now = new Date(), less: LetterKind | null = null): Button[] {
    const own = buttons.filter((b) => !b.url);
    if (!own.length || own.some((b) => b.data.startsWith("rate:"))) return less ? lessChoices(less) : [];
    // Письмо группы привычек (groupletter.ts): в уведомление идут только «Всё сделано» и отложить — «⏰ Через 30 мин» (шаг s30
    // группы; под полночь — s15 или без неё). Кнопки отдельных привычек — нет: их может быть до 12, а в уведомлении три места;
    // отметить часть — открыв «Сегодня».
    const grp = groupOf(own);
    if (grp) {
      const step = snoozeOptions(u, grp.day, now).steps.filter((x) => x <= SNOOZE_MIN).at(-1);
      return [
        ...own.filter((b) => b.data === `hgroup:${grp.gid}:${grp.day}:all`),
        ...(step && own.some((b) => b.data.endsWith(":later")) ? [{ text: `⏰ Через ${step} мин`, data: `hgroup:${grp.gid}:${grp.day}:s${step}` }] : []),
      ];
    }
    if (!own.some((b) => b.data.startsWith("habit:"))) return [...own, { text: `⏰ Через ${SNOOZE_MIN} мин`, data: "snooze" }];
    return own.flatMap((b) => {
      const later = /^habit:(\d+):(\d{4}-\d{2}-\d{2}):later$/.exec(b.data);
      if (!later) return [b];
      const step = snoozeOptions(u, later[2], now).steps.filter((x) => x <= SNOOZE_MIN).at(-1);
      return step ? [{ text: `⏰ Через ${step} мин`, data: `habit:${later[1]}:${later[2]}:s${step}` }] : [];
    });
  }

  /** Что показать: заголовок — первая строка, остальное — тело; кнопки — buttons() выше. */
  payload(u: User, text: string, buttons: Button[] = [], now = new Date(), less: LetterKind | null = null): PushPayload {
    const plain = stripHtml(text).trim();
    const nl = plain.indexOf("\n");
    const title = (nl > 0 ? plain.slice(0, nl) : plain).slice(0, 80) || "Горничная";
    const body = (nl > 0 ? plain.slice(nl + 1).trim() : "").slice(0, 600);
    const all = this.buttons(u, buttons, now, less);
    return {
      // Метка — о чём письмо (settled.ts): повтор о том же («Через 1 ч» → «Пора», отложенный вопрос) заменяет прежнее уведомление,
      // а сайт закрывает уже решённые. Письмо ни о чём — своя метка.
      title, body, tag: `maid-${copyKey(text, buttons) || Date.now()}`, url: "/",
      actions: all.slice(0, 3).map((b, i) => ({ action: String(i), title: b.text })),
      act: all.length ? this.sign(u.id, all) : "",
    };
  }

  /** Разослать на все подписки пользователя; мёртвые (404/410) удалить. Выключено в админке (switches.ts push) — никому, 0. */
  async send(u: User, text: string, _emotion: Emotion, buttons?: Button[], less: LetterKind | null = null): Promise<number> {
    if (!this.ready || !switchOn("push")) return 0;
    const subs = await this.store.pushSubsOf(u.id);
    if (!subs.length) return 0;
    const payload = JSON.stringify(this.payload(u, text, buttons, new Date(), less));
    let sent = 0;
    for (const s of subs) {
      try {
        // Письмо группы привычек — обычной срочности (решение 30: привычка не будит телефон), остальное — как было.
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys_json) }, payload, { TTL: 6 * 3600, urgency: groupOf(buttons) ? "normal" : "high" });
        await this.store.touchPushSub(s.endpoint);
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await this.store.dropPushSub(s.endpoint);
        else console.error("[push]", u.id, s.label, code ?? e);
      }
    }
    return sent;
  }

  /** Кнопка из уведомления: data выбранной кнопки, если подпись верна. */
  action(token: string, index: number): { userId: number; data: string; all: string[]; issued: number } | null {
    const v = this.verify(token);
    if (!v || !v.buttons[index]) return null;
    return { userId: v.userId, data: v.buttons[index], all: v.buttons, issued: v.issued };
  }

  static readonly snoozeMinutes = SNOOZE_MIN;
}
