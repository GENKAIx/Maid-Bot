import crypto from "node:crypto";
import { promisify } from "node:util";
import { adminCodesReset } from "./admin.ts";
import { config } from "./config.ts";
import type { Store, User } from "./db.ts";
import { dayKey, timeOf } from "./time.ts";

// Учётные записи: логин и пароль (scrypt), вход выдаёт ключ. В базе лежит только хеш ключа —
// утечка базы не даёт войти. Ключ один и тот же для веб-приложения, десктопа и айфона.

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password.normalize("NFKC"), salt, 32);
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const [kind, salt, hash] = (stored ?? "").split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const key = await scrypt(password.normalize("NFKC"), Buffer.from(salt, "hex"), 32);
  const want = Buffer.from(hash, "hex");
  return key.length === want.length && crypto.timingSafeEqual(key, want);
}

export const tokenHash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

/** Какой клиент пришёл (заголовок X-Maid-Client) и его версия (X-Maid-Version). Только из белого списка — сырое не хранится. */
export const MAID_CLIENTS = ["web", "desktop", "widget", "quick", "iphone", "telegram-widget"] as const;
export interface ClientMeta { client: string; version: string }
export function clientMeta(headers: Record<string, string | string[] | undefined>): ClientMeta {
  const hdr = (k: string) => String(headers[k] ?? "").trim();
  const c = hdr("x-maid-client");
  const v = hdr("x-maid-version");
  return { client: MAID_CLIENTS.find((x) => x === c) ?? "", version: /^\d{1,3}\.\d{1,3}\.\d{1,4}$/.test(v) ? v : "" };
}
/** Метка входа по ключу из /token в боте (виджет на айфоне). Видна в «Настройках → Вход и устройства»; новый /token закрывает
 *  прежние входы с этой меткой (bot.ts). */
export const TOKEN_LABEL = "telegram /token";
/** Старые клиенты без заголовка: клиент по метке входа. */
export function clientFromLabel(label: string): string {
  if (label === "web" || label === "iphone" || label === "desktop") return label;
  if (label === "Программа на ПК") return "desktop";
  if (label === TOKEN_LABEL) return "iphone";
  return "other";
}
/** Окна программы на ПК (виджет, быстрая запись) — одна программа: вход и присутствие пишутся как «desktop». */
export const familyOf = (client: string) => (client === "widget" || client === "quick" ? "desktop" : client);
/** Что записать входу из заголовков. Сайт в главном окне программы ходит с её ключом и шлёт «web» и версию сайта:
 *  вход программы остаётся «desktop», версия сайта ему не пишется (иначе клиент и версия скачут между сайтом и программой). */
function sessionMeta(known: string, meta: ClientMeta): ClientMeta {
  if (meta.client === "web" && known === "desktop") return { client: "", version: "" };
  return { client: familyOf(meta.client), version: meta.version };
}
/** Последняя минута присутствия по человеку и клиенту — в памяти: два входа одного человека с одного клиента
 *  (сайт на телефоне и на ПК) дают одну минуту, и одновременные запросы не прибавляют дважды. */
const presenceSeen = new Map<string, number>();
/** Минута присутствия в час человека по его поясу (таблица presence), не чаще раза в минуту на человека и клиента.
 *  Ошибка учёта ответу не мешает. */
export async function notePresence(store: Store, user: User, client: string, at = new Date()) {
  const key = `${user.id} ${client}`;
  const t = at.getTime();
  if (t - (presenceSeen.get(key) ?? -Infinity) < 60_000) return;
  presenceSeen.set(key, t);
  await store.bumpPresence(user.id, dayKey(at, user.tz), Number(timeOf(at, user.tz).slice(0, 2)), client)
    .catch((e) => console.error("[presence]", e));
}

/** Забыть минуты присутствия человека (аккаунт удалён, admin-account.ts). */
export function forgetPresence(userId: number) {
  for (const k of presenceSeen.keys()) if (k.startsWith(`${userId} `)) presenceSeen.delete(k);
}

/** Новый ключ входа для устройства. Сам ключ показывается один раз. */
export async function issueToken(store: Store, userId: number, label: string, meta?: ClientMeta): Promise<string> {
  const token = crypto.randomBytes(32).toString("base64url");
  await store.addSession(tokenHash(token), userId, label.slice(0, 80), meta && sessionMeta(clientFromLabel(label), meta));
  return token;
}

/** Хеш случайного пароля — для проверки «впустую», когда логина нет (login). Считается один раз. */
let dummy: Promise<string> | null = null;
const dummyHash = () => (dummy ??= hashPassword(crypto.randomBytes(16).toString("hex")));

/** null — неверный логин или пароль; { frozen } — пароль верный, но аккаунт заморожен (admin-account.ts): входа нет.
 *  Удачно — ключ и сам человек (вошёл паролем — бот убирает своё сообщение с паролем, password.ts SecretMessages). */
export async function login(store: Store, loginName: string, password: string, label: string, meta?: ClientMeta): Promise<{ token: string; user: User } | null | { frozen: true }> {
  const u = await store.userByLogin(loginName.trim());
  // Нет такого логина (или у человека нет пароля) — scrypt всё равно считается: по времени ответа не узнать, есть ли логин.
  if (!u?.password_hash) {
    await verifyPassword(password, await dummyHash());
    return null;
  }
  if (!(await verifyPassword(password, u.password_hash))) return null;
  if (u.frozen_at) return { frozen: true };
  return { token: await issueToken(store, u.id, label, meta), user: u };
}

/** Пароль, который человек задаёт сам (сайт, user.ts), — не короче и не длиннее. */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;

/** kv: когда человеку последний раз меняли пароль (мс). Кнопки push, подписанные раньше, не действуют (api/notify.ts /api/push/act). */
export const pwChangedKey = (userId: number) => `pwchanged:${userId}`;

/** Новый пароль человека (ревью Б-09, 04.12.2026): хеш в базу и все его входы закрыты — кроме keepHash (хеш ключа, с которым
 *  меняют пароль на сайте: там человек остаётся). Старый ключ после смены не пускает, старый пароль — тоже. Push-подписки
 *  человека тоже убираются (подписка — на человека, не на вход: иначе браузер постороннего получал бы уведомления и дальше),
 *  кроме keepEndpoint — подписки браузера, где меняли пароль; кнопки уже пришедших push перестают действовать (pwChangedKey).
 *  Сколько входов закрыто. */
export async function setPassword(store: Store, userId: number, password: string, keepHash?: string, keepEndpoint?: string): Promise<number> {
  await store.updateUser(userId, { password_hash: await hashPassword(password) });
  await store.kvSet(pwChangedKey(userId), String(Date.now()));
  await store.dropPushSubsOf(userId, keepEndpoint ?? "");
  await adminCodesReset(store, userId); // предел кодов админки — заново: чужие входы закрыты (admin.ts)
  return keepHash ? store.dropOtherSessions(userId, keepHash) : store.dropSessionsOf(userId);
}

/** Вход, которым не пользовались столько дней, перестаёт действовать (потерянный телефон не открывает дневник вечно). */
export const SESSION_IDLE_DAYS = 90;

/** Ограничение подбора пароля (вход и смена пароля; ревью Б-10, 04.12.2026). Логин целиком не запирается: логин — это @username
 *  из Telegram, его легко узнать, и запертый по логину вход держал бы чужого человека снаружи сколько угодно.
 *  - Пара «логин + адрес»: LOGIN_MAX_FAILS неудач за LOGIN_WINDOW_MS — с этого адреса на этот логин вход закрыт до конца окна (429).
 *  - Один адрес на любые логины: LOGIN_IP_MAX_FAILS неудач — закрыт так же (перебор логинов с одного места). Ждёт тот, кто ошибается.
 *  - Один логин с любых адресов: не запирается, а замедляется — с LOGIN_SLOW_FROM-й неудачи за окно каждая проверка пароля
 *    ждёт (loginPause: 0,5 с, 1 с, 2 с, 4 с, дальше LOGIN_SLOW_MAX_MS); верный пароль проходит после паузы.
 *    LOGIN_ALERT_FAILS неудач за окно — failed() отвечает true: хозяину логина письмо «кто-то подбирает пароль» (api/ctx.ts guessAlert),
 *    не чаще раза в LOGIN_ALERT_GAP_MS.
 *  Удачный вход сбрасывает только счёт пары: счёт адреса и логина живёт до конца окна (иначе свой удачный вход обнулял бы
 *  чужой перебор). Хранится в памяти: перезапуск сбрасывает. sleep — подменяют тесты. */
export const LOGIN_MAX_FAILS = 5;
export const LOGIN_IP_MAX_FAILS = 20;
export const LOGIN_SLOW_FROM = 3;
export const LOGIN_SLOW_MAX_MS = 5_000;
export const LOGIN_ALERT_FAILS = 10;
export const LOGIN_ALERT_GAP_MS = 60 * 60_000;
export const LOGIN_WINDOW_MS = 15 * 60_000;
/** Одновременных проверок пароля одного логина — не больше (залп с многих адресов ждёт паузу по очереди, а не весь разом). */
export const LOGIN_INFLIGHT_MAX = 4;
/** Сколько ждать, когда проверок этого логина уже LOGIN_INFLIGHT_MAX. */
export const LOGIN_BUSY_MS = 5_000;
/** Начатая проверка пароля (LoginGate.begin). */
export interface LoginAttempt { pause(): Promise<number>; ok(): void; fail(): boolean; cancel(): void }
/** Текст 429 для входа и смены пароля. */
export const loginWaitText = (ms: number) =>
  `слишком много попыток, попробуйте через ${ms < 60_000 ? "несколько секунд" : `${Math.ceil(ms / 60_000)} мин`}`;
/** Пауза перед проверкой пароля, когда по логину уже n неудач за окно. */
export const loginPause = (n: number) => (n < LOGIN_SLOW_FROM ? 0 : Math.min(LOGIN_SLOW_MAX_MS, 500 * 2 ** (n - LOGIN_SLOW_FROM)));
const loginKey = (login: string) => login.trim().toLowerCase();
export class LoginGate {
  private fails = new Map<string, { n: number; since: number; until: number }>();
  /** Логин → сколько проверок его пароля идёт сейчас (begin). */
  private inflight = new Map<string, number>();
  /** Логин → когда хозяину последний раз писали о подборе. */
  private alerted = new Map<string, number>();
  constructor(private clock = () => Date.now(), private sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {}
  /** Ключи, которые запирают: пара «адрес + логин» и сам адрес. */
  private locks = (ip: string, login: string) => [[`pair:${ip} ${loginKey(login)}`, LOGIN_MAX_FAILS], [`ip:${ip}`, LOGIN_IP_MAX_FAILS]] as const;
  /** Через сколько мс можно снова пробовать с этого адреса этот логин (0 — можно сейчас). */
  wait(ip: string, login: string): number {
    const t = this.clock();
    let w = 0;
    for (const [k] of this.locks(ip, login)) {
      const f = this.fails.get(k);
      if (f && f.until > t) w = Math.max(w, f.until - t);
    }
    return w;
  }
  /** Сколько неудач по логину за окно — со всех адресов. */
  failsOf(login: string): number {
    const f = this.fails.get(`login:${loginKey(login)}`);
    return f && this.clock() - f.since <= LOGIN_WINDOW_MS ? f.n : 0;
  }
  /** Пауза перед проверкой пароля (растёт с неудачами по логину): ждёт сама. Сколько ждали, мс. */
  async pause(login: string): Promise<number> {
    const ms = loginPause(this.failsOf(login));
    if (ms) await this.sleep(ms);
    return ms;
  }
  /** Неудача: в счёт паре, адресу и логину. true — пора написать хозяину логина «кто-то подбирает пароль». */
  failed(ip: string, login: string): boolean {
    this.count(ip, login, 1);
    return this.alertDue(login);
  }
  /** +1 или −1 к счёту пары, адреса и логина (−1 — отменить заранее засчитанную попытку, begin). */
  private count(ip: string, login: string, d: 1 | -1) {
    const t = this.clock();
    for (const [k, max] of [...this.locks(ip, login), [`login:${loginKey(login)}`, Infinity] as const]) {
      let f = this.fails.get(k);
      if (d < 0) {
        if (!f || t - f.since > LOGIN_WINDOW_MS) continue;
        f.n = Math.max(0, f.n - 1);
        if (f.n < max) f.until = 0;
        continue;
      }
      if (!f || t - f.since > LOGIN_WINDOW_MS) f = { n: 0, since: t, until: 0 };
      f.n++;
      if (f.n >= max) f.until = t + LOGIN_WINDOW_MS;
      this.fails.set(k, f);
    }
    if (this.fails.size > 10_000) for (const [k, f] of this.fails) if (t - f.since > LOGIN_WINDOW_MS && f.until < t) this.fails.delete(k);
  }
  private alertDue(login: string): boolean {
    const t = this.clock();
    for (const [k, at] of this.alerted) if (t - at >= LOGIN_ALERT_GAP_MS) this.alerted.delete(k);
    if (this.failsOf(login) < LOGIN_ALERT_FAILS || this.alerted.has(loginKey(login))) return false;
    this.alerted.set(loginKey(login), t);
    return true;
  }
  /** Начать проверку пароля (вход и смена пароля). Число — нельзя, через сколько мс (429). Иначе попытка уже засчитана
   *  неудачей — заранее, в том же такте, что и проверка запрета: одновременные запросы (залп) видят друг друга, и пара,
   *  адрес и пауза по логину работают и на них (до этого неудача считалась после scrypt, и залп проверялся весь).
   *  На один логин одновременно идёт не больше LOGIN_INFLIGHT_MAX проверок; остальным — 429 на LOGIN_BUSY_MS
   *  (на секунды, не запирание: проверки идут, верный пароль проходит). Итог — ровно один из ok / fail / cancel:
   *  ok — пароль верный (засчитанное снимается, счёт пары — заново), fail — неверный (true — пора письмо хозяину),
   *  cancel — проверка не состоялась (ошибка базы): засчитанное снимается. */
  begin(ip: string, login: string): number | LoginAttempt {
    const w = this.wait(ip, login);
    if (w) return w;
    const lk = loginKey(login);
    const busy = this.inflight.get(lk) ?? 0;
    if (busy >= LOGIN_INFLIGHT_MAX) return LOGIN_BUSY_MS;
    const before = this.failsOf(login);
    this.count(ip, login, 1);
    this.inflight.set(lk, busy + 1);
    let done = false;
    const settle = () => {
      if (done) return false;
      done = true;
      const n = (this.inflight.get(lk) ?? 1) - 1;
      if (n > 0) this.inflight.set(lk, n);
      else this.inflight.delete(lk);
      return true;
    };
    return {
      pause: async () => {
        const ms = loginPause(before);
        if (ms) await this.sleep(ms);
        return ms;
      },
      ok: () => {
        if (!settle()) return;
        this.count(ip, login, -1);
        this.passed(ip, login);
      },
      fail: () => settle() && this.alertDue(login),
      cancel: () => {
        if (settle()) this.count(ip, login, -1);
      },
    };
  }
  /** Удачно: счёт пары с этого адреса — заново. */
  passed(ip: string, login: string) {
    this.fails.delete(this.locks(ip, login)[0][0]);
  }
}

/** Как вошёл: по ключу входа из таблицы sessions (логин и пароль, /token, user.ts token). Запасного DESKTOP_TOKEN больше нет
 *  (ревью Б-11, 04.12.2026); тип оставлен, чтобы isAdmin не путал вход с чем-то другим, если такое появится. */
export type Via = "session";

/** Кто пришёл с этим ключом. */
export async function userByToken(store: Store, token: string): Promise<User | undefined> {
  return (await authByToken(store, token))?.user;
}

/** Админ сайта (24.11.2026, docs/review/админка-2026-11-24.html): chat id из ADMIN_CHAT_IDS (пусто — первый из ALLOWED_CHAT_IDS)
 *  и вход по сессии. Тестовый аккаунт (users.is_test, admin-tests.ts) — никогда не админ, даже с chat id админа. */
export function isAdmin(u: User, via: Via): boolean {
  const admins = config.adminChatIds.length ? config.adminChatIds : config.allowedChatIds.slice(0, 1);
  return via === "session" && !Number(u.is_test ?? 0) && Boolean(u.chat_id) && admins.includes(String(u.chat_id));
}

/** Строка в журнал при запуске, если в .env остался DESKTOP_TOKEN (config.desktopTokenLeft): ключ больше не действует.
 *  Самого ключа в строке нет. Не задан — null. */
export const desktopTokenNote = (left: boolean): string | null => left
  ? "[start] DESKTOP_TOKEN в .env больше не действует (ревью Б-11): по нему сервер не пускает. Программа на ПК входит логином и паролем, " +
    "виджет на айфоне — ключом из /token в боте. Строку DESKTOP_TOKEN из .env можно удалить."
  : null;

/** Для тестов: забыть память минут присутствия — между базами и «через минуту». */
export function resetSeen() {
  presenceSeen.clear();
}

/** Кто пришёл с этим ключом и как вошёл. meta — клиент и версия из заголовков (пусто — неизвестно).
 *  quiet — служебный запрос (пачка счётчиков фич): ни last_seen, ни минуты присутствия — человека может уже не быть. */
export async function authByToken(store: Store, token: string, meta: ClientMeta = { client: "", version: "" }, opts: { quiet?: boolean } = {}): Promise<{ user: User; via: Via } | undefined> {
  if (!token) return undefined;
  const h = tokenHash(token);
  const u = await store.sessionUser(h);
  if (u) {
    if (Date.now() - new Date(u.last_seen).getTime() > SESSION_IDLE_DAYS * 86_400_000) {
      await store.dropSession(h);
      return undefined;
    }
    const { last_seen, session_label, session_client, ...user } = u;
    // Заморожен (admin-account.ts; входы закрываются при заморозке, это — на случай ключа, выданного в обход): вход закрыт.
    if (user.frozen_at) {
      await store.dropSession(h);
      return undefined;
    }
    // last_seen, клиент, версию и минуту присутствия пишем не чаще раза в минуту.
    if (!opts.quiet && Date.now() - new Date(last_seen).getTime() > 60_000) {
      const known = session_client || clientFromLabel(session_label);
      const m = sessionMeta(known, meta);
      await store.touchSession(h, m.client, m.version);
      await notePresence(store, user, m.client || known);
    }
    return { user, via: "session" };
  }
  return undefined;
}
