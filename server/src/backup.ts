import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { config } from "./config.ts";
import { Store, type User } from "./db.ts";
import { rawHabit } from "./habits.ts";
import { dayKey, weekdayOf } from "./time.ts";

// Резервная копия: все записи пользователя одним JSON. На сайте — «Скачать копию», из командной строки — npm run backup.
// В Telegram — сколько человек выбрал (ревью Б-21, решение 62, 04.12.2026; users.backup_every, шаг 53): никогда, раз в неделю
// (в ночь на понедельник) или каждый день, в BACKUP_AT по его поясу (scheduler.ts → sendUserCopy). Новым — никогда, у прежних
// осталось «каждый день». Выбор — «Настройки → Ваши данные» на сайте и /backup в боте. Файл больше BACKUP_MAX_BYTES не шлётся:
// человеку — письмо «скачайте на сайте» (раз в месяц); Telegram не принял — ещё BACKUP_TRIES − 1 попытки через BACKUP_RETRY_MS,
// потом письмо «копия не ушла». Удалённое и стёртое навсегда в копию не идёт.

/** Живая запись: не удалена, не стёрта и не «тень» превращения (план, ставший задачей, — tasked; задача, ставшая планом, — planned). */
const live = (r: { status: string }) => !["deleted", "purged", "tasked", "planned"].includes(r.status);

export async function exportJson(store: Store, userId: number) {
  const u = await store.user(userId);
  if (!u) throw new Error("нет пользователя");
  const { password_hash: _, ...user } = u;
  const all = ["0000-01-01", "9999-12-31"] as const;
  const habits = await store.allHabits(userId);
  // Привычка в корзине (stopped) — удалённая, тоже не идёт (ревью 05.12.2026: раньше утекала в копию с отметками).
  // Строки — как в базе (rawHabit): свои дни и время, а не значения группы (шаг 60); правила «как у группы» — own_days, own_remind.
  const kept = habits.filter((h) => live(h) && h.status !== "stopped").map(rawHabit);
  const liveHabits = new Set(kept.map((h) => Number(h.id)));
  // Группы привычек: только живые (в корзине и стёртые — нет); состав на момент удаления (members) в копию не идёт.
  const groups = (await store.allHabitGroups(userId)).filter((g) => g.status === "active").map(({ members: _m, ...g }) => g);
  const liveGroups = new Set(groups.map((g) => Number(g.id)));
  return {
    format: "maid-backup-1",
    exported_at: new Date().toISOString(),
    user,
    diary: await store.diaryRange(userId, ...all),
    // Удалённое и стёртое навсегда в копию не идёт (ревью 03.12.2026, Н-27); отменённые планы и задачи — часть истории, идут.
    events: (await store.allEvents(userId)).filter(live),
    tasks: (await store.allTasks(userId)).filter(live),
    task_groups: await store.taskGroups(userId),
    notes: (await store.allNotes(userId)).filter(live),
    dates: (await store.allDates(userId)).filter(live),
    memory: await store.allMemory(userId),
    metrics: await store.metricsRange(userId, ...all),
    habits: kept,
    // Отметки удалённых привычек — тоже нет.
    habit_marks: (await store.marksOf(userId, ...all)).filter((m) => liveHabits.has(Number(m.habit_id))),
    habit_groups: groups,
    // Паузы — живых привычек; итоги дней — живых групп.
    habit_pauses: (await store.habitPauses(userId)).filter((p) => liveHabits.has(Number(p.habit_id))),
    habit_group_days: (await store.groupDays(userId, ...all)).filter((d) => liveGroups.has(Number(d.group_id))),
    money: await store.moneyRange(userId, ...all),
    activity: await store.activityRange(userId, ...all),
  };
}

export const backupName = (login: string | null, at = new Date()) =>
  `maid-${login ?? "user"}-${at.toISOString().slice(0, 10)}.json`;

/** Как часто присылать копию записей в Telegram (users.backup_every, шаг 53). */
export const BACKUP_EVERY = ["never", "week", "day"] as const;
export type BackupEvery = (typeof BACKUP_EVERY)[number];
/** Раз в неделю — в ночь на понедельник (день недели по поясу человека: 1 — понедельник). */
export const BACKUP_WEEKDAY = 1;
/** Время копии по поясу человека и сколько минут после него ещё можно прислать (сервер спал). */
export const BACKUP_AT = "03:30";
export const BACKUP_WINDOW_MIN = 300;
/** Самый большой файл, который бот может отправить (sendDocument): 50 МБ. */
export const BACKUP_MAX_BYTES = 50 * 1024 * 1024;
/** Попыток за ночь (Telegram или сеть не ответили) и пауза между ними; все не удались — письмо «копия не ушла». */
export const BACKUP_TRIES = 3;
export const BACKUP_RETRY_MS = 10 * 60_000;

export const backupEveryOf = (u: Pick<User, "backup_every">): BackupEvery =>
  (BACKUP_EVERY as readonly string[]).includes(u.backup_every ?? "") ? (u.backup_every as BackupEvery) : "never";

/** Ночь копии у человека: каждый день — любая, раз в неделю — ночь на понедельник по его поясу, никогда — никакая. */
export function backupNight(u: Pick<User, "backup_every" | "tz">, now: Date): boolean {
  const every = backupEveryOf(u);
  return every === "day" || (every === "week" && weekdayOf(dayKey(now, u.tz)) === BACKUP_WEEKDAY);
}

/** «Вы» у характера «Строгая» (по умолчанию), «ты» у остальных (решение 4 в ДИЗАЙН.md, глава 6). */
const by = (u: Pick<User, "persona">, vy: string, ty: string) => ((u.persona || "strict") === "strict" ? vy : ty);
/** Как часто приходит копия — словами (подпись файла, /backup, письма). */
export const everyText = (e: BackupEvery) =>
  e === "day" ? "каждую ночь" : e === "week" ? "раз в неделю, в ночь на понедельник" : "никогда";

/** Подпись файла копии в Telegram. */
export const copyCaption = (u: Pick<User, "persona" | "backup_every">) =>
  by(u, "📦 Копия ваших записей за всё время. ", "📦 Копия твоих записей за всё время. ") +
  `Присылаю её ${everyText(backupEveryOf(u))}. Изменить: /backup или «Настройки → Ваши данные» на сайте.`;
const WHERE = "Скачать её можно на сайте: «Настройки → Ваши данные → Скачать копию».";
/** Письмо: копия больше BACKUP_MAX_BYTES — Telegram её не примет. */
export const bigCopyText = (u: Pick<User, "persona">, bytes: number) =>
  by(u, "Копия ваших записей", "Копия твоих записей") +
  ` получилась ${Math.ceil(bytes / 1024 / 1024)} МБ, а Telegram принимает от меня файлы до ${BACKUP_MAX_BYTES / 1024 / 1024} МБ. Поэтому в Telegram её не отправила. ${WHERE}`;
/** Письмо: все попытки за ночь не удались. */
export const failedCopyText = (u: Pick<User, "persona">) =>
  by(u, "Не получилось отправить копию ваших записей в Telegram.", "Не получилось отправить копию твоих записей в Telegram.") + ` ${WHERE} ` +
  by(u, "Если копия в Telegram не нужна, выключите её: /backup или «Настройки → Ваши данные» на сайте.",
    "Если копия в Telegram не нужна, выключи её: /backup или «Настройки → Ваши данные» на сайте.");
/** Письмо «копия не ушла» — не чаще раза в месяц (бот заблокирован — каждую ночь одно и то же не нужно). */
const failLetter = async (store: Store, u: User, now: Date) =>
  (await store.once(`backup:${u.id}:fail:${dayKey(now, u.tz).slice(0, 7)}`)) ? failedCopyText(u) : null;
/** Telegram отказал насовсем (400 — чата нет, 403 — бот заблокирован): повторять этой ночью незачем. */
const finalError = (e: unknown) => [400, 403].includes(Number((e as { error_code?: number } | null)?.error_code));

export interface UserCopyDeps {
  store: Store;
  /** Файл человеку в Telegram (bot.ts sendFile). */
  sendFile: (u: User, name: string, data: Buffer, caption: string) => Promise<void>;
  /** Потолок файла (тесты ставят маленький). */
  maxBytes?: number;
  retryMs?: number;
}

/** Код ошибки отправки для журнала — без текста (ревью Б-28: в ошибке grammY лежит то, что отправляли). */
export const errCode = (e: unknown) => {
  const x = e as { error_code?: number; code?: string | number; name?: string } | null;
  return String(x?.error_code ?? x?.code ?? x?.name ?? "ошибка");
};

/** Ночная копия одного человека (scheduler.ts, в окне BACKUP_AT … + BACKUP_WINDOW_MIN). Отметки kv: backup:<id>:<день> — ночь
 *  закрыта (ушла, слишком большая или попытки кончились), backup:<id>:<день>:<n> — n-я попытка (её время). Telegram отказал
 *  насовсем (400, 403: бот заблокирован) — ночь закрыта сразу, без повторов; письмо «не ушла» — не чаще раза в месяц
 *  (backup:<id>:fail:<ГГГГ-ММ>), как и «слишком большая». Перед отправкой —
 *  свежая запись человека: выключил копии или удалил аккаунт в другом месте — не шлём. Ответ — письмо человеку (scheduler
 *  отправит его через say: в тихие часы — утром) или null. */
export async function sendUserCopy(d: UserCopyDeps, u: User, now: Date): Promise<string | null> {
  if (!u.chat_id || !backupNight(u, now)) return null;
  const base = `backup:${u.id}:${dayKey(now, u.tz)}`;
  if (await d.store.kvGet(base)) return null;
  let n = 0;
  let last = "";
  for (let i = 1; i <= BACKUP_TRIES; i++) {
    const v = await d.store.kvGet(`${base}:${i}`);
    if (!v) break;
    n = i;
    last = v;
  }
  // Все попытки были, а ночь не закрыта (сервер перезапустился между последней попыткой и письмом) — закрыть и сказать.
  if (n >= BACKUP_TRIES) return (await d.store.once(base)) ? failLetter(d.store, u, now) : null;
  if (last && now.getTime() - Date.parse(last) < (d.retryMs ?? BACKUP_RETRY_MS)) return null;
  const fresh = await d.store.user(u.id);
  if (!fresh?.chat_id || !backupNight(fresh, now)) return null;
  // Попытку забирает один такт (два сервера разом не пришлют две копии); время попытки — часы такта.
  const key = `${base}:${n + 1}`;
  if (!(await d.store.once(key))) return null;
  await d.store.kvSet(key, now.toISOString());
  const data = Buffer.from(JSON.stringify(await exportJson(d.store, u.id)));
  const max = d.maxBytes ?? BACKUP_MAX_BYTES;
  if (data.length > max) {
    if (!(await d.store.once(base))) return null;
    // Письмо — не чаще раза в месяц: каждую ночь одно и то же не нужно.
    return (await d.store.once(`backup:${u.id}:big:${dayKey(now, u.tz).slice(0, 7)}`)) ? bigCopyText(fresh, data.length) : null;
  }
  try {
    await d.sendFile(fresh, backupName(fresh.login, now), data, copyCaption(fresh));
    await d.store.once(base);
    return null;
  } catch (e) {
    console.error("[backup] копия не ушла", u.id, `попытка ${n + 1}`, errCode(e));
    if (n + 1 < BACKUP_TRIES && !finalError(e)) return null;
    return (await d.store.once(base)) ? failLetter(d.store, fresh, now) : null;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const store = await Store.open(config.databaseUrl || config.dbFile);
  try {
    const dir = path.join(config.dbFile ? path.dirname(config.dbFile) : ".", "backups");
    fs.mkdirSync(dir, { recursive: true });
    for (const u of await store.users()) {
      const file = path.join(dir, backupName(u.login));
      fs.writeFileSync(file, JSON.stringify(await exportJson(store, u.id)));
      console.log(`#${u.id} ${u.login ?? ""} → ${file}`);
    }
  } finally {
    await store.close();
  }
}
