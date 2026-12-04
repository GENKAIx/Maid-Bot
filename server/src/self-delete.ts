import { ownerIds } from "./access.ts";
import { eraseAccount, EraseFailed, isOwner, renewingSub, type AccountDeps } from "./admin-account.ts";
import { markTrialUsed } from "./invite.ts";
import type { Store, User } from "./db.ts";
import { COPY_KEEP_DAYS } from "./snapshot.ts";
import { dayKey, MONTHS_GEN, timeOf } from "./time.ts";
import { quietNow } from "./you.ts";

// Удаление аккаунта самим человеком (ревью Б-20, решение 62 в ДИЗАЙН.md, 04.12.2026). Где: «Настройки → Ваши данные → Удалить
// аккаунт» на сайте (POST /api/account/delete, отмена — POST /api/account/delete/cancel) и /delete_account в боте. С отсрочкой
// SELF_DELETE_DAYS: users.delete_at (шаг 53) — когда стереть; до срока можно отменить там же, сайт и бот показывают, когда.
// В срок (index.ts → SelfDeletes.tick, раз в SELF_DELETE_CHECK_MS) — тот же путь, что у админки (admin-account.ts eraseAccount):
// сперва отменить продление подписки Telegram (не вышло — не удаляем, повтор через SELF_DELETE_RETRY_MS), потом всё одной
// транзакцией, и в ней же проверка, что просьба ещё в силе (отменили за миг до срока — ничего не стёрто). Строки журнала админа
// (карточка аккаунта) — от имени системы (#0): delete_self_request, delete_self_cancel, delete_self, delete_self_fail.
// За SELF_DELETE_WARN_MS до срока — письмо «скоро удалю» (не в тихие часы; перед отправкой снова из базы: отменили — не шлём).
// Владельца и админов (ALLOWED_CHAT_IDS, ADMIN_CHAT_IDS) так не удалить (409). Из копий базы данные уходят через COPY_KEEP_DAYS
// (snapshot.ts pruneOldCopies, pull-backup.ps1 на ПК; ночную копию базы в чате админа бот убирает через DB_COPY_MSG_KEEP_MS —
// password.ts SecretMessages, kind dbcopy); переписку и копии записей в чате самого человека бот удалить не может.

export const SELF_DELETE_DAYS = 7;
/** Как часто сервер смотрит, не пришёл ли срок (и не пора ли предупредить). */
export const SELF_DELETE_CHECK_MS = 10 * 60_000;
/** Не вышло (продление подписки не отменилось, база не ответила) — повтор через столько. */
export const SELF_DELETE_RETRY_MS = 60 * 60_000;
/** Письмо «скоро удалю» — за столько до срока. */
export const SELF_DELETE_WARN_MS = 24 * 3600_000;
/** Кнопка «Удалить» в боте действует столько после вопроса (и один раз). */
export const SELF_DELETE_BUTTON_MS = 10 * 60_000;
const DAY = 86_400_000;

export class SelfDeleteError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface SelfDeleteDeps extends AccountDeps {
  /** Письмо человеку: лента, push и Telegram (send.ts). Нет — только лента уведомлений. */
  say?: (u: User, text: string) => Promise<void>;
}

/** «Вы» у характера «Строгая» (по умолчанию), «ты» у остальных (решение 4 в ДИЗАЙН.md, глава 6). */
const by = (u: Pick<User, "persona">, vy: string, ty: string) => ((u.persona || "strict") === "strict" ? vy : ty);

/** Когда — по поясу человека: «11 декабря в 15:40». */
export function whenText(u: Pick<User, "tz">, iso: string): string {
  const d = new Date(iso);
  const [, m, day] = dayKey(d, u.tz).split("-").map(Number);
  return `${day} ${MONTHS_GEN[m - 1]} в ${timeOf(d, u.tz)}`;
}

const WHERE = "«Настройки → Ваши данные» на сайте или /delete_account в боте";

/** Вопрос перед просьбой (бот; на сайте — свой лист с тем же смыслом). */
export const askText = (u: User, now = new Date()) =>
  `Удалить аккаунт? Через ${SELF_DELETE_DAYS} дней я сотру все записи, настройки и входы на сайте и в программе на ПК.` +
  (renewingSub(u, now) ? " Продление подписки Telegram отменю перед этим." : "") +
  ` До срока удаление можно отменить. Из ночных копий базы записи уйдут не позже чем через ${COPY_KEEP_DAYS} дней.`;
/** Просьба принята (ответ на сайте и в боте, письмо). */
export const requestedText = (u: User, at: string) =>
  `Удалю аккаунт ${whenText(u, at)}. Сотрутся все записи, настройки и входы. ` +
  by(u, `Если передумаете, отменить можно до этого времени: ${WHERE}.`, `Если передумаешь, отменить можно до этого времени: ${WHERE}.`);
/** Просьба отменена. */
export const CANCELLED_TEXT = "Удаление аккаунта отменено. Всё остаётся как было.";
/** Отменять нечего (уже отменили в другом месте). */
export const NOTHING_TO_CANCEL = "Удаление аккаунта не назначено.";
/** Письмо накануне. */
export const warnText = (u: User, at: string) =>
  `Напоминаю: ${whenText(u, at)} удалю аккаунт со всеми записями. Отменить можно до этого времени: ${WHERE}.`;
/** Письмо после удаления (только Telegram: ленты уже нет). */
export const doneText = (u: User) =>
  by(u, "Аккаунт удалён по вашей просьбе, все записи стёрты. ", "Аккаунт удалён по твоей просьбе, все записи стёрты. ") +
  `Из ночных копий базы они уйдут не позже чем через ${COPY_KEEP_DAYS} дней. ` +
  by(u, "Чтобы начать заново, напишите /start.", "Чтобы начать заново, напиши /start.");
/** Отменили за миг до срока, а продление подписки уже успело отмениться. */
const SUB_GONE_TEXT = "Удаление отменено, но продление подписки Telegram я уже успела отменить. Возобновить: /resume_sub в боте.";

const isProtected = (u: User, d: Pick<AccountDeps, "owners">) => isOwner(u, d.owners?.() ?? ownerIds());
/** Можно ли человеку удалить свой аккаунт самому (сайт прячет кнопку владельцу и админам: сервер им ответил бы 409). */
export const canSelfDelete = (u: User, d: Pick<AccountDeps, "owners"> = {}) => !isProtected(u, d);

async function letter(d: SelfDeleteDeps, u: User, text: string) {
  try {
    if (d.say) await d.say(u, text);
    else await d.store.addNotice(u.id, text, "neutral", "", "other");
  } catch (e) {
    console.error("[self-delete] письмо", u.id, (e as Error).message);
  }
}
const logLine = (d: SelfDeleteDeps, action: string, detail: string, now: Date) =>
  d.store.addAdminLog(0, action, detail, now, "просьба самого человека").catch((e: Error) => console.error("[self-delete] журнал", e.message));

/** Попросить удалить свой аккаунт: delete_at = сейчас + SELF_DELETE_DAYS. Уже просил — срок прежний (fresh = false). tell — письмо
 *  (лента, push, Telegram): просьба с сайта; из бота ответ и так в Telegram. Владельца и админа — 409. */
export async function requestSelfDelete(d: SelfDeleteDeps, u: User, o: { now?: Date; tell?: boolean } = {}) {
  const now = o.now ?? d.clock?.() ?? new Date();
  if (isProtected(u, d)) throw new SelfDeleteError(409, "Аккаунт владельца и админа так не удалить.");
  const want = new Date(now.getTime() + SELF_DELETE_DAYS * DAY).toISOString();
  const at = await d.store.requestDelete(u.id, want);
  if (!at) throw new SelfDeleteError(404, "Аккаунта уже нет.");
  const fresh = at === want;
  const text = requestedText(u, at);
  if (fresh) {
    await logLine(d, "delete_self_request", `#${u.id} просит удалить аккаунт, срок ${at.slice(0, 16)}`, now);
    if (o.tell) await letter(d, u, text);
  }
  return { ok: true, delete_at: at, fresh, text };
}

/** Отменить просьбу. Уже отменили в другом месте (или не просил) — cancelled: false, без письма. tell — как у requestSelfDelete. */
export async function cancelSelfDelete(d: SelfDeleteDeps, u: User, o: { now?: Date; tell?: boolean } = {}) {
  const now = o.now ?? d.clock?.() ?? new Date();
  const cancelled = await d.store.cancelDelete(u.id);
  if (!cancelled) return { ok: true, cancelled, delete_at: null, text: NOTHING_TO_CANCEL };
  await logLine(d, "delete_self_cancel", `#${u.id} отменил удаление`, now);
  const text = CANCELLED_TEXT;
  if (o.tell) await letter(d, u, text);
  return { ok: true, cancelled, delete_at: null, text };
}

/** Удаления по сроку и письма накануне: раз в SELF_DELETE_CHECK_MS из такта планировщика (index.ts). Несколько серверов разом
 *  (выкладка) не страшны: стирание проверяет просьбу в своей транзакции, письмо накануне — отметка once. */
export class SelfDeletes {
  private next = 0;
  /** Не вышло стереть (подписка, база) — не раньше этого времени. */
  private wait = new Map<number, number>();
  constructor(private d: SelfDeleteDeps) {}

  async tick(now = new Date()) {
    if (now.getTime() < this.next) return;
    this.next = now.getTime() + SELF_DELETE_CHECK_MS;
    await this.warn(now);
    await this.eraseDue(now);
  }

  /** Письмо «скоро удалю» тем, у кого срок в ближайшие SELF_DELETE_WARN_MS (один раз на срок; не в тихие часы). */
  async warn(now: Date) {
    const { store } = this.d;
    for (const u of await store.usersDeletingBy(new Date(now.getTime() + SELF_DELETE_WARN_MS).toISOString())) {
      if (!u.delete_at || Date.parse(u.delete_at) <= now.getTime() || quietNow(u, now)) continue;
      if (!(await store.once(`selfdel:${u.id}:warn:${u.delete_at}`))) continue;
      // Перед отправкой — снова из базы: отменили, пока шёл обход, — не шлём.
      const fresh = await store.user(u.id);
      if (fresh?.delete_at !== u.delete_at) continue;
      await letter(this.d, fresh, warnText(fresh, fresh.delete_at));
    }
  }

  /** Стереть тех, чей срок пришёл: тот же путь, что у админки (eraseAccount). Ответ — номера стёртых. */
  async eraseDue(now: Date): Promise<number[]> {
    const { store } = this.d;
    const done: number[] = [];
    for (const u of await store.usersDeletingBy(now.toISOString())) {
      if ((this.wait.get(u.id) ?? 0) > now.getTime()) continue;
      if (isProtected(u, this.d)) {
        // Стал владельцем или админом после просьбы: таких не удаляем, просьбу снимаем.
        await store.cancelDelete(u.id);
        await logLine(this.d, "delete_self_fail", `#${u.id} владелец или админ — удаление не делается, просьба снята`, now);
        continue;
      }
      try {
        // Проба этому Telegram уже была: новый /start после удаления — без новой пробы (invite.ts trialUsedKey). До стирания:
        // /start в миг между стиранием и отметкой не успел бы дать пробу. Не стёрлось — отметка ничему не мешает (запись есть).
        await markTrialUsed(store, u.chat_id, now);
        const r = await eraseAccount(this.d, u, {
          now, dueBy: now.toISOString(), letter: doneText(u),
          log: (n, sub) => store.addAdminLog(0, "delete_self",
            `#${u.id} удалён по своей просьбе, строк удалено: ${n.deleted}, отвязано (деньги): ${n.detached}${sub === "canceled" ? ", продление отменено" : ""}`,
            now, "просьба самого человека"),
        });
        if (r.status === "erased") {
          done.push(u.id);
          this.wait.delete(u.id);
        } else if (r.status === "sub-failed") {
          this.wait.set(u.id, now.getTime() + SELF_DELETE_RETRY_MS);
          console.warn("[self-delete]", `#${u.id}`, "продление подписки не отменилось — удаление через час");
          if (await store.once(`selfdel:${u.id}:subfail:${u.delete_at}`)) {
            await logLine(this.d, "delete_self_fail", `#${u.id} продление подписки не отменилось — повтор каждый час`, now);
          }
        } else if (r.sub === "canceled") {
          // Отменили за миг до срока, а продление уже отменилось — сказать, как вернуть.
          const fresh = await store.user(u.id);
          if (fresh) await letter(this.d, fresh, SUB_GONE_TEXT);
        }
      } catch (e) {
        this.wait.set(u.id, now.getTime() + SELF_DELETE_RETRY_MS);
        const sub = e instanceof EraseFailed ? e.sub : "";
        console.error("[self-delete]", `#${u.id}`, "удаление не прошло", (e as Error).message);
        await logLine(this.d, "delete_self_fail", `#${u.id} удаление не прошло (ошибка базы)${sub === "canceled" ? ", продление отменено" : ""}, повтор через час`, now);
      }
    }
    return done;
  }
}
