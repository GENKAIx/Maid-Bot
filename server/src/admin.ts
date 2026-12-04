import crypto from "node:crypto";
import type { Store, User } from "./db.ts";
import { by } from "./password.ts";

// Админка сайта, каркас и доступ (24.11.2026, docs/review/админка-2026-11-24.html, «Порядок работ» → «Каркас и доступ»).
// Кто админ — auth.ts isAdmin (ADMIN_CHAT_IDS и вход по сессии); не админу все /api/admin/* отвечают 404.
// Сам вход в админку подтверждается кодом из Telegram: ключ сайта лежит в localStorage, и чужой скрипт на странице мог бы
// им воспользоваться, а код из Telegram он не увидит. Код действует ADMIN_CODE_MS, вход — ADMIN_PASS_MS, и только на том
// устройстве (сессии), где код ввели. Всё хранится в kv: admin:code:<сессия> и admin:pass:<сессия>; общий счёт кодов и неверных
// попыток человека (ревью Б-36) — admincodes:<id>.
// В ответах админки — только счётчики и номера аккаунтов (#id), без имён, логинов и текстов пользователей (тест admin.test.ts).

export const ADMIN_CODE_MS = 10 * 60_000;
export const ADMIN_PASS_MS = 60 * 60_000;
export const ADMIN_CODE_TRIES = 5;
/** Новый код — не чаще раза в столько (кнопка «Прислать код» не засыпает Telegram). */
export const ADMIN_CODE_GAP_MS = 30_000;

/** Общий предел на коды и неверные попытки по человеку, на все его входы вместе (ревью Б-36, 04.12.2026). Без него тот, у кого
 *  оказался ключ сайта админа, мог бы перебирать код: по 5 попыток на код и код раз в 30 с — до 600 попыток в час. Сверх предела
 *  новый код не выдаётся, начатый сгорает, до конца окна пауза (429), а владельцу (этому же админу) — сообщение в Telegram,
 *  не чаще раза в ADMIN_WARN_GAP_MS. Счёт — метки времени за сутки в kv admincodes:<id>. */
export const ADMIN_CODES_HOUR = 6;
export const ADMIN_CODES_DAY = 20;
export const ADMIN_WRONG_HOUR = 10;
export const ADMIN_WRONG_DAY = 30;
export const ADMIN_WARN_GAP_MS = 60 * 60_000;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

const codeHash = (code: string) => crypto.createHash("sha256").update(`maid-admin:${code}`).digest("hex");

interface CodeRow { hash: string; exp: number; sent: number; tries: number }

async function codeRow(store: Store, sid: string): Promise<CodeRow | null> {
  try {
    return JSON.parse((await store.kvGet(`admin:code:${sid}`)) ?? "null") as CodeRow | null;
  } catch {
    return null;
  }
}

interface Tally { codes: number[]; wrong: number[]; warned?: number }
const tallyKey = (userId: number) => `admincodes:${userId}`;
async function tallyOf(store: Store, userId: number, now: number): Promise<Tally> {
  let t: Partial<Tally> = {};
  try {
    t = (JSON.parse((await store.kvGet(tallyKey(userId))) ?? "{}") ?? {}) as Partial<Tally>;
  } catch {
    t = {};
  }
  const fresh = (xs: unknown) => (Array.isArray(xs) ? xs.filter((x): x is number => typeof x === "number" && now - x < DAY_MS).sort((a, b) => a - b) : []);
  return { codes: fresh(t.codes), wrong: fresh(t.wrong), warned: typeof t.warned === "number" ? t.warned : undefined };
}
const saveTally = (store: Store, userId: number, t: Tally) => store.kvSet(tallyKey(userId), JSON.stringify(t));

/** Через сколько мс снова можно (0 — можно): perHour меток за час или perDay за сутки — ждать, пока старейшая из них выйдет из окна. */
function blockedFor(marks: number[], now: number, perHour: number, perDay: number): number {
  const hour = marks.filter((x) => now - x < HOUR_MS);
  let w = 0;
  if (hour.length >= perHour) w = Math.max(w, hour[hour.length - perHour] + HOUR_MS - now);
  if (marks.length >= perDay) w = Math.max(w, marks[marks.length - perDay] + DAY_MS - now);
  return w;
}
/** Что упёрлось в предел и сколько ждать (мс); не упёрлось — null. */
function limitOf(t: Tally, now: number): { what: AdminLimit; ms: number } | null {
  const wrong = blockedFor(t.wrong, now, ADMIN_WRONG_HOUR, ADMIN_WRONG_DAY);
  if (wrong) return { what: "wrong", ms: wrong };
  const codes = blockedFor(t.codes, now, ADMIN_CODES_HOUR, ADMIN_CODES_DAY);
  return codes ? { what: "codes", ms: codes } : null;
}
export type AdminLimit = "codes" | "wrong";

/** Сколько ждать — словами: до полутора часов в минутах, дальше в часах. */
export const adminWaitText = (ms: number) => (ms >= 90 * 60_000 ? `${Math.ceil(ms / HOUR_MS)} ч` : `${Math.max(1, Math.ceil(ms / 60_000))} мин`);
/** Сообщение владельцу, когда упёрлись в предел (маркер 🔐, «ты/вы» по характеру — ДИЗАЙН, глава 6). Смена пароля снимает
 *  предел (adminCodesReset): чужие входы закрыты, ждать сутки хозяину незачем. */
export const adminLimitText = (what: AdminLimit, ms: number, u: Pick<User, "persona"> = { persona: "" }) =>
  `🔐 ${what === "codes" ? "Слишком много кодов входа в админку" : "Слишком много неверных кодов входа в админку"} за последнее время. ` +
  `Новый код можно будет получить через ${adminWaitText(ms)}. ` +
  by(u, "Если это не вы, смените пароль: на сайте в «Настройках» (раздел «Вход и устройства») или командой /password здесь. " +
    "Чужие входы закроются, и код можно будет получить сразу.",
  "Если это не ты, смени пароль: на сайте в «Настройках» (раздел «Вход и устройства») или командой /password здесь. " +
    "Чужие входы закроются, и код можно будет получить сразу.");

/** Сменили пароль (auth.ts setPassword): счёт кодов и неверных попыток — заново. Иначе посторонний с прежним паролем за пару
 *  часов исчерпывал суточный предел, и хозяин после смены пароля почти сутки не мог войти в админку (проверка пачки 5). */
export const adminCodesReset = (store: Store, userId: number) => store.kvDel(tallyKey(userId));

/** Упёрлись в предел: в журнал админки и владельцу в Telegram, не чаще раза в ADMIN_WARN_GAP_MS. Сбой отправки — в журнал сервера. */
async function warnLimit(store: Store, u: User, t: Tally, lim: { what: AdminLimit; ms: number }, now: number, send: (u: User, text: string) => Promise<void>) {
  if (t.warned !== undefined && now - t.warned < ADMIN_WARN_GAP_MS) return;
  t.warned = now;
  await saveTally(store, u.id, t);
  await store.addAdminLog(u.id, "code_limit", lim.what, new Date(now));
  await send(u, adminLimitText(lim.what, lim.ms, u)).catch((e) => console.error("[admin] сообщение о пределе кодов:", (e as Error)?.message ?? e));
}

/** До какого времени вход в админку на этом устройстве подтверждён (null — нет). */
export async function adminUntil(store: Store, sid: string, now = new Date()): Promise<string | null> {
  const until = await store.kvGet(`admin:pass:${sid}`);
  return until && until > now.toISOString() ? until : null;
}

/** Новый шестизначный код: сохраняется хеш, сам код уходит отправителю (Telegram владельца). wait — через сколько секунд можно
 *  (0 — код отправлен); limit — упёрлись в общий предел (не просто 30 с между кодами). */
export async function issueAdminCode(store: Store, u: User, sid: string, send: (u: User, text: string) => Promise<void>, now = new Date()): Promise<{ wait: number; limit?: AdminLimit }> {
  const t = now.getTime();
  const old = await codeRow(store, sid);
  if (old && t - old.sent < ADMIN_CODE_GAP_MS) return { wait: Math.ceil((ADMIN_CODE_GAP_MS - (t - old.sent)) / 1000) };
  const tally = await tallyOf(store, u.id, t);
  const lim = limitOf(tally, t);
  if (lim) {
    await warnLimit(store, u, tally, lim, t, send);
    return { wait: Math.ceil(lim.ms / 1000), limit: lim.what };
  }
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  await store.kvSet(`admin:code:${sid}`, JSON.stringify({ hash: codeHash(code), exp: t + ADMIN_CODE_MS, sent: t, tries: 0 } satisfies CodeRow));
  tally.codes.push(t);
  await saveTally(store, u.id, tally);
  await send(u, `🔐 Код входа в админку: ${code}\nДействует ${ADMIN_CODE_MS / 60_000} минут. ` +
    by(u, "Если код просили не вы, смените пароль: на сайте в «Настройках» (раздел «Вход и устройства») или командой /password здесь. ",
      "Если код просил не ты, смени пароль: на сайте в «Настройках» (раздел «Вход и устройства») или командой /password здесь. ") +
    "Чужие входы закроются.");
  await store.addAdminLog(u.id, "code", "", now);
  return { wait: 0 };
}

export type ConfirmResult =
  | { ok: true; until: string }
  | { ok: false; why: "none" | "expired" | "locked" | "wrong"; left?: number }
  | { ok: false; why: "limit"; wait: number };

/** Проверить код: верный — вход на ADMIN_PASS_MS; после ADMIN_CODE_TRIES неверных код сгорает. Упёрлись в общий предел неверных
 *  попыток (ADMIN_WRONG_HOUR, ADMIN_WRONG_DAY) — код сгорает, даже верный, wait — через сколько мс можно просить новый. send —
 *  сообщение владельцу о пределе (тот же Telegram, что у кода). */
export async function confirmAdminCode(store: Store, u: User, sid: string, code: string, now = new Date(), send?: (u: User, text: string) => Promise<void>): Promise<ConfirmResult> {
  const row = await codeRow(store, sid);
  if (!row) return { ok: false, why: "none" };
  if (row.exp < now.getTime()) {
    await store.kvDel(`admin:code:${sid}`);
    return { ok: false, why: "expired" };
  }
  const t = now.getTime();
  const tally = await tallyOf(store, u.id, t);
  const before = limitOf(tally, t);
  if (before?.what === "wrong") {
    await store.kvDel(`admin:code:${sid}`);
    return { ok: false, why: "limit", wait: before.ms };
  }
  const want = Buffer.from(row.hash, "hex");
  const got = Buffer.from(codeHash(code.trim()), "hex");
  if (!crypto.timingSafeEqual(want, got)) {
    row.tries++;
    tally.wrong.push(t);
    await saveTally(store, u.id, tally);
    await store.addAdminLog(u.id, "wrong", "", now);
    const lim = limitOf(tally, t);
    if (lim?.what === "wrong") {
      await store.kvDel(`admin:code:${sid}`);
      if (send) await warnLimit(store, u, tally, lim, t, send);
      return { ok: false, why: "limit", wait: lim.ms };
    }
    if (row.tries >= ADMIN_CODE_TRIES) {
      await store.kvDel(`admin:code:${sid}`);
      return { ok: false, why: "locked" };
    }
    await store.kvSet(`admin:code:${sid}`, JSON.stringify(row));
    return { ok: false, why: "wrong", left: ADMIN_CODE_TRIES - row.tries };
  }
  await store.kvDel(`admin:code:${sid}`);
  const until = new Date(now.getTime() + ADMIN_PASS_MS).toISOString();
  await store.kvSet(`admin:pass:${sid}`, until);
  await store.addAdminLog(u.id, "enter", "", now);
  return { ok: true, until };
}

/** Выйти из админки на этом устройстве (сайт остаётся открытым). */
export async function leaveAdmin(store: Store, u: User, sid: string, now = new Date()) {
  await store.kvDel(`admin:pass:${sid}`);
  await store.addAdminLog(u.id, "leave", "", now);
}

/** Действия, которые сервер делает сам (user_id 0): начало выпуска по новому latest.yml и автопауза (releases.ts, этап 5). */
export const SERVER_ACTIONS = new Set(["release_start", "release_autopause"]);

/** Журнал админки: кто — номер аккаунта (#id; 0 — владелец из бота без записи или сам сервер), когда, что, параметры (detail) и
 *  причина. Без имён и логинов (правило приватности, этап 3); Telegram id в старых строках ответа /answer скрыт. */
export async function adminJournal(store: Store, limit = 100) {
  return (await store.adminLog(limit)).map((r) => ({
    at: r.at, who: r.user_id ? `#${r.user_id}` : SERVER_ACTIONS.has(r.action) ? "сервер (сам)" : "владелец (бот)", action: r.action,
    detail: r.detail.replace(/\btg \d+/g, "tg …"), reason: r.reason,
  }));
}
