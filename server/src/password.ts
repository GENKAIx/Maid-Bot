import crypto from "node:crypto";
import type { Store, User } from "./db.ts";

// Пароль и ключи в Telegram (ревью Б-08 и Б-09, 04.12.2026): «Забыл пароль» через бота (/password), сообщения бота с паролем
// (регистрация, /password) и с ключом /token, которые бот убирает сам, тексты писем о входе. Смена пароля на сайте —
// POST /api/password (api/auth.ts), сама смена и закрытие входов — auth.ts setPassword.

/** Случайный пароль из 10 знаков — как при регистрации (invite.ts). */
export const randomPassword = () => crypto.randomBytes(9).toString("base64url").slice(0, 10);

/** «Вы» у характера «Строгая» (strict, он же по умолчанию), «ты» — у остальных (решение 4 в ДИЗАЙН.md, глава 6). */
export const formal = (u: Pick<User, "persona">) => (u.persona || "strict") === "strict";
export const by = (u: Pick<User, "persona">, vy: string, ty: string) => (formal(u) ? vy : ty);

// ——— Тексты (голос и обращение — ДИЗАЙН.md, главы 6 и 7: без тире-вставок, «ты/вы» по характеру, без выдуманного). ———

/** Регистрация: пароль отдельным сообщением — его бот уберёт; приветствие с логином и адресом остаётся в чате. */
export const welcomePasswordText = (u: Pick<User, "persona">, password: string) =>
  `🔑 Пароль: <code>${password}</code>\n` +
  by(u,
    "Никому его не показывайте. Это сообщение я удалю через сутки или сразу после первого входа, поэтому сохраните пароль. " +
      "Если забудете, напишите /password, и я пришлю новый.",
    "Никому его не показывай. Это сообщение я удалю через сутки или сразу после первого входа, поэтому сохрани пароль. " +
      "Если забудешь, напиши /password, и я пришлю новый.");

/** /password: вопрос перед новым паролем (входы закроются, это не отменить). */
export const PASSWORD_ASK =
  "Выдать новый пароль для сайта и программы на ПК? Старый перестанет работать, и закроются все входы: сайт, программа на ПК, " +
  "виджет на айфоне. Записи останутся.";

/** Новый пароль из /password. Входы уже закрыты (setPassword) — пишется после этого. */
export const newPasswordText = (u: Pick<User, "persona">, login: string, password: string) =>
  `🔑 Новый пароль: <code>${password}</code>\nЛогин: <code>${login}</code>\n\n` +
  by(u,
    "Все прежние входы закрыты, войдите заново на сайте и в программе на ПК. Никому не показывайте пароль. " +
      "Это сообщение я удалю через сутки или сразу после первого входа, поэтому сохраните пароль.",
    "Все прежние входы закрыты, войди заново на сайте и в программе на ПК. Никому не показывай пароль. " +
      "Это сообщение я удалю через сутки или сразу после первого входа, поэтому сохрани пароль.");

export const passwordKeptText = "Хорошо, пароль остался прежним.";
export const passwordStaleText = (u: Pick<User, "persona">) =>
  by(u, "Этот вопрос уже устарел. Напишите /password ещё раз.", "Этот вопрос уже устарел. Напиши /password ещё раз.");
export const passwordPrivateText = (u: Pick<User, "persona">) =>
  by(u, "Пароль присылаю только в личных сообщениях. Напишите мне /password там.", "Пароль присылаю только в личных сообщениях. Напиши мне /password там.");

/** /token: ключ для виджета на айфоне. closed — сколько прежних ключей /token закрыто (один ключ на человека). */
export const tokenText = (u: Pick<User, "persona">, token: string, closed: number) =>
  by(u, "Ключ для виджета на айфоне (никому не показывайте):", "Ключ для виджета на айфоне (никому не показывай):") +
  `\n<code>${token}</code>\n\n` +
  (closed ? by(u, "Прежний ключ /token закрыт: если он стоял в виджете на другом айфоне, вставьте туда этот. ",
    "Прежний ключ /token закрыт: если он стоял в виджете на другом айфоне, вставь туда этот. ") : "") +
  by(u, "Это сообщение я удалю через сутки, поэтому сохраните ключ в виджете.", "Это сообщение я удалю через сутки, поэтому сохрани ключ в виджете.");

/** Письмо после смены пароля на сайте (Send: лента, push, Telegram). */
export const passwordChangedText = (u: Pick<User, "persona">) =>
  "🔐 Пароль для сайта и программы на ПК изменён, остальные входы закрыты. " +
  by(u, "Если пароль сменили без вашего ведома, напишите мне /password в Telegram: я пришлю новый пароль и закрою все входы.",
    "Если пароль сменили без твоего ведома, напиши мне /password в Telegram: я пришлю новый пароль и закрою все входы.");

/** Письмо хозяину логина, когда по нему много неудачных входов (auth.ts LoginGate, LOGIN_ALERT_FAILS). */
export const guessingText = (u: Pick<User, "persona">) =>
  by(u,
    "🔐 Кто-то подбирает пароль к вашему аккаунту: за последние 15 минут много неудачных попыток входа. Вход не заперт, ваш пароль " +
      "работает. Если пароль простой, смените его в «Настройках» сайта (раздел «Вход и устройства») или напишите мне /password в " +
      "Telegram, и я пришлю новый.",
    "🔐 Кто-то подбирает пароль к твоему аккаунту: за последние 15 минут много неудачных попыток входа. Вход не заперт, твой пароль " +
      "работает. Если пароль простой, смени его в «Настройках» сайта (раздел «Вход и устройства») или напиши мне /password в " +
      "Telegram, и я пришлю новый.");

// ——— Сообщения бота с паролем и ключом: бот убирает их сам. ———

/** Сообщение бота с паролем или ключом /token. at — когда отправлено (мс). ph — хвост хеша пароля на момент отправки: пароль
 *  с тех пор сменили — в сообщении уже не он, убрать сразу. sid — вход, который открывает ключ /token: его закрыли — убрать сразу. */
export interface SecretMsg { user: number; chat: string; msg: number; at: number; kind: "password" | "token" | "dbcopy"; ph?: string; sid?: string }
/** Ночная копия всей базы у админа в Telegram (kind dbcopy, index.ts) живёт столько, потом бот её убирает: следующая ночная
 *  к этому времени уже пришла. Иначе удалённый аккаунт лежал бы в старых копиях в чате бессрочно (Telegram даёт удалять
 *  только сообщения моложе 48 ч), а правила обещают «из копий базы — не позже чем через 30 дней» (ревью пачки 5, решение 62). */
export const DB_COPY_MSG_KEEP_MS = 30 * 3600_000;

/** Ждущие удаления — один ключ kv на весь сервер: их немного (регистрации, /password, /token за последние сутки). Человека нет
 *  (аккаунт удалён) — уборка забывает его записи сама. */
export const SECRET_MSGS_KEY = "secret-msgs";
/** Через сколько после отправки бот убирает сообщение сам, если человек раньше не вошёл паролем. */
export const SECRET_MSG_KEEP_MS = 24 * 3600_000;
/** Telegram даёт боту удалять свои сообщения в личке не позже 48 ч: не вышло до этого срока — запись забывается. */
export const SECRET_MSG_GIVE_UP_MS = 47 * 3600_000;
const SECRET_MSGS_MAX = 2000;

/** Хвост хеша пароля — сменился ли пароль после сообщения (сам пароль по нему не узнать). */
export const passwordMark = (hash: string | null | undefined) => (hash ?? "").slice(-12);

/** Удалить сообщение в Telegram (bot.api.deleteMessage). Ошибка с error_code 400 или 403 (уже удалено, старше 48 ч, бот
 *  заблокирован) — окончательная; остальные (нет сети, 429, 5xx) — попробовать на следующем такте. */
export type DeleteMessage = (chat: string, msg: number) => Promise<unknown>;

type Verdict = "keep" | "delete" | "forget";

export class SecretMessages {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private store: Store, private remove: DeleteMessage) {}

  /** Правки списка — по одной: чтение и запись kv подряд, иначе одновременные запись и уборка теряли бы друг друга. */
  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }
  async list(): Promise<SecretMsg[]> {
    try {
      const v = JSON.parse((await this.store.kvGet(SECRET_MSGS_KEY)) ?? "[]") as unknown;
      return Array.isArray(v) ? (v as SecretMsg[]) : [];
    } catch {
      return [];
    }
  }

  /** Запомнить отправленное сообщение с паролем или ключом. */
  add(m: SecretMsg): Promise<void> {
    return this.locked(async () => this.store.kvSet(SECRET_MSGS_KEY, JSON.stringify([...(await this.list()), m].slice(-SECRET_MSGS_MAX))));
  }

  /** Убрать сейчас сообщения человека (kind — только такие): вошёл паролем, сменил пароль, новый пароль или ключ. Сколько убрано. */
  drop(userId: number, kind?: SecretMsg["kind"], now = Date.now()): Promise<number> {
    return this.locked(() => this.walk(now, async (m) => (m.user === userId && (!kind || m.kind === kind) ? "delete" : "keep")));
  }

  /** Раз в такт планировщика (index.ts): прошли сутки — убрать. Перед удалением — сверка с базой: человека нет — запись забывается
   *  (Telegram не трогаем); пароль уже сменили или вход ключа закрыли — убрать сразу, не дожидаясь суток. Сколько убрано. */
  sweep(now = Date.now()): Promise<number> {
    return this.locked(() => this.walk(now, async (m) => {
      const u = await this.store.user(m.user);
      if (!u) return "forget";
      if (m.kind === "dbcopy") return now - m.at >= DB_COPY_MSG_KEEP_MS ? "delete" : "keep";
      if (now - m.at >= SECRET_MSG_KEEP_MS) return "delete";
      if (m.kind === "password" && m.ph !== undefined && passwordMark(u.password_hash) !== m.ph) return "delete";
      if (m.kind === "token" && m.sid && !(await this.store.sessionsOf(u.id)).some((s) => s.id === m.sid)) return "delete";
      return "keep";
    }));
  }

  /** Пройти список: удалить решённые, оставить остальные и те, что не удалились из-за временного сбоя. */
  private async walk(now: number, decide: (m: SecretMsg) => Promise<Verdict>): Promise<number> {
    const list = await this.list();
    if (!list.length) return 0;
    const keep: SecretMsg[] = [];
    let removed = 0;
    for (const m of list) {
      const v = await decide(m);
      if (v === "keep") keep.push(m);
      else if (v === "delete") {
        const r = await this.tryRemove(m, now);
        if (r === "retry") keep.push(m);
        else if (r === "done") removed++;
      }
    }
    if (keep.length !== list.length) await this.store.kvSet(SECRET_MSGS_KEY, JSON.stringify(keep));
    return removed;
  }

  /** done — удалено; gone — удалить уже нельзя (запись забывается); retry — временный сбой. В журнал — без текста сообщения. */
  private async tryRemove(m: SecretMsg, now: number): Promise<"done" | "gone" | "retry"> {
    try {
      await this.remove(m.chat, m.msg);
      return "done";
    } catch (e) {
      const code = (e as { error_code?: number }).error_code;
      const final = code === 400 || code === 403 || now - m.at >= SECRET_MSG_GIVE_UP_MS;
      console.error(`[secret msg] сообщение ${m.kind === "token" ? "с ключом" : m.kind === "dbcopy" ? "с копией базы" : "с паролем"} у #${m.user} не удалено` +
        `${final ? "" : ", попробую позже"}: ${String((e as Error)?.message ?? e).slice(0, 160)}`);
      return final ? "gone" : "retry";
    }
  }
}

// ——— /password в боте: вопрос с кнопкой одноразовый (kv pwask:<id>), старая кнопка ничего не делает. ———

/** Сколько живёт вопрос «Выдать новый пароль?» — потом кнопка устаревает. */
export const PASSWORD_ASK_MS = 10 * 60_000;
const askKey = (userId: number) => `pwask:${userId}`;

/** Новый вопрос: метка для кнопки (callback_data pw:<метка>), прежний вопрос этим устаревает. */
export async function askNewPassword(store: Store, userId: number, now = Date.now()): Promise<string> {
  const nonce = crypto.randomBytes(6).toString("base64url");
  await store.kvSet(askKey(userId), JSON.stringify({ n: nonce, exp: now + PASSWORD_ASK_MS }));
  return nonce;
}

/** Нажали «✅ Новый пароль» или «✖ Не надо»: true — вопрос этот, свежий и ещё не отвечен (метка тут же гасится: второй раз не
 *  сработает). Кнопка старого вопроса (задали новый, прошло PASSWORD_ASK_MS, уже ответили) — false, ничего не меняется. */
export async function takePasswordAsk(store: Store, userId: number, nonce: string, now = Date.now()): Promise<boolean> {
  let row: { n?: string; exp?: number } | null = null;
  try { row = JSON.parse((await store.kvGet(askKey(userId))) ?? "null"); } catch { row = null; }
  if (!row?.n || row.n !== nonce || !(Number(row.exp) > now)) return false;
  await store.kvDel(askKey(userId));
  return true;
}
