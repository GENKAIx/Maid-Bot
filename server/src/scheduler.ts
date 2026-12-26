import { BACKUP_AT, BACKUP_WINDOW_MIN } from "./backup.ts";
import { letterAllowed, letterOf } from "./letters.ts";
import type { EventRow, HabitRow, ReminderRow, Store, User } from "./db.ts";
import { dayCount, perDayOf, dueOn, habitLine, habitsDue, habitsOfDay, markClosed, markRefusal, timesOf } from "./habits.ts";
import { groupViews, recordGroupDays } from "./habitgroups.ts";
import { groupButtons, groupLetter, groupLetterText, groupOf, groupSettled } from "./groupletter.ts";
import { asUser, errLine, type LlmCall } from "./llm.ts";
import { persona, type Emotion } from "./personas.ts";
import {
  activityLines, dateLine, diaryBySection, esc, eventLine, metricLine, moneyLine, moneyTotals, plansText, sectionName,
  tomorrowText, upcomingDates,
  wholeSentences,
} from "./report.ts";
import { escapesText } from "./escapes.ts";
import { plural } from "./format.ts";
import { morningText } from "./morning.ts";
import { badWeatherLetter } from "./weather.ts";
import { reminderKind, type NoticeKind } from "./notices.ts";
import { METRICS } from "./parse.ts";
import { findPatterns, patternText, traitButtons } from "./profile.ts";
import { prompt } from "./prompts.ts";
import { extendSeries } from "./repeat.ts";
import { TRASH_DAYS } from "./pipeline.ts";
import { bumpSync } from "./sync.ts";
import { addDays, dayKey, durationHuman, humanDay, timeOf, zonedToUtc } from "./time.ts";
import { cityOf, quietEnd, quietNow } from "./you.ts";
import { metricsWithSleep } from "./sleepday.ts";

/** Слова горничной в вечернем итоге — не длиннее (знаков); длиннее в полтора раза — обрезаем по слову. */
export const EVENING_MAX = 300;


/** Цифры дня по пунктам, каждый своей строкой — только то, что было: «✔ 3 задачи», «🔁 привычки 3 из 3», «🎮 2 ч», «📝 4 записи», «💸 1 200 ₽»
 *  (ревью облачков 30.11.2026: трата без минуса, рубли знаком, привычки «из»). */
export function dayNumbers(d: { tasks: number; habitsDone: number; habits: number; gameSec: number; notes: number; spent: string[] }): string {
  return [
    d.tasks ? `✔ ${d.tasks} ${plural(d.tasks, "задача", "задачи", "задач")}` : "",
    d.habits ? `🔁 привычки ${d.habitsDone} из ${d.habits}` : "",
    d.gameSec >= 60 ? `🎮 ${durationHuman(d.gameSec)}` : "",
    d.notes ? `📝 ${d.notes} ${plural(d.notes, "запись", "записи", "записей")}` : "",
    ...d.spent.map((x) => `💸 ${x}`),
  ].filter(Boolean).join("\n");
}

// Напоминания и итоги. Всё состояние — в базе (reminders, kv), поэтому перезапуск ничего не теряет,
// а повторный запуск не шлёт то же самое дважды.

/** Кнопка под уведомлением: текст и что вернуть боту (callback) или приложению. */
export interface Button {
  text: string;
  data: string;
  /** Кнопка-ссылка (оплата подписки, billing.ts): показывается только в Telegram; в ленту (notices) и в push не идёт (send.ts). */
  url?: string;
}
/** kind — вид письма для «Истории» (notices.ts); без него письмо попадёт в «Прочее». */
export type NoticeEvent = Pick<EventRow, "id" | "date_iso">;
export type Send = (u: User, text: string, emotion: Emotion, buttons?: Button[], kind?: NoticeKind, event?: NoticeEvent) => Promise<void>;

/** Кнопки вопроса про привычку на день: «Да», «Позже», «Нет» (пропуск — в курсе крестик за день). «⏰ Позже» (later) открывает
 *  второй шаг (habitLaterRows); later = false — до полуночи не успеть даже 15 минут (snoozeOptions), «Позже» нет.
 *  Старые клиенты (виджеты 0.1.96/97, старые сообщения Telegram с «⏳ Ещё нет») шлют тот же later: виджет получает прежний ответ
 *  habitLater, Telegram — второй шаг. В push на месте «Позже» — «⏰ Через 30 мин» (шаг s30, push.ts buttons); later из старого
 *  push-уведомления откладывает на те же 30 минут (api/buttons.ts runButton). */
export const habitButtons = (habitId: number, day: string, later = true, repeat?: number): Button[] => [
  { text: "✅ Да", data: `habit:${habitId}:${day}:done${repeatSuffix(repeat)}` },
  ...(later ? [{ text: "⏰ Позже", data: `habit:${habitId}:${day}:later${repeatSuffix(repeat)}` }] : []),
  { text: "✖ Нет", data: `habit:${habitId}:${day}:skipped${repeatSuffix(repeat)}` },
];

/** На сколько минут можно отложить вопрос про привычку (второй шаг «Позже»): «15 мин», «30 мин», «1 ч», «2 ч». */
export const SNOOZE_STEPS = [15, 30, 60, 120];
/** Колбэк кнопок вопроса про привычку (в Telegram не длиннее 64 байт): done / skipped / later; второй шаг — s<минут> (через столько
 *  от нажатия), pick (сетка часов), t<ЧЧММ> (к этому времени сегодня), back (вернуть первый ряд), step (из сетки часов — обратно
 *  ко второму шагу: не later, чтобы «←» не считался новым нажатием «Позже»). */
export const HABIT_DATA = /^habit:(\d+):(\d{4}-\d{2}-\d{2}):(done|skipped|later|back|pick|step|s\d{1,4}|t\d{4})(?::r([1-9]|1[0-2]))?$/;
// Номер следующей отметки на момент вопроса. Кнопки старых писем без номера по-прежнему читаются.
export const repeatSuffix = (repeat?: number) => repeat ? `:r${repeat}` : "";
export const habitRepeat = (buttons?: Button[]) => Number(buttons?.find(b => b.data.startsWith("habit:"))?.data.match(HABIT_DATA)?.[4]) || undefined;
/** Отложить вопрос можно только сегодня: за прошедший или будущий день — почему нельзя, иначе null. */
export function snoozeDayRefusal(day: string, today: string): string | null {
  if (day < today) return "Этот день уже закончился — отложить нельзя.";
  if (day > today) return "Отложить можно только на сегодня.";
  return null;
}
export interface SnoozeOptions {
  /** Какие из SNOOZE_STEPS ещё успевают до 00:00. */
  steps: number[];
  /** Полные часы, что ещё впереди сегодня: от следующего до "23:00" («Выбрать» в Telegram). */
  hours: string[];
  /** Сейчас у человека, ЧЧ:ММ (виджету — нижняя граница поля времени). */
  now: string;
}
/** Что можно выбрать в «Позже» на этот день сейчас (в поясе человека). Не сегодняшний день — ничего. */
export function snoozeOptions(u: Pick<User, "tz">, day: string, now = new Date()): SnoozeOptions {
  const t = timeOf(now, u.tz), m = minutesOf(t);
  if (day !== dayKey(now, u.tz)) return { steps: [], hours: [], now: t };
  const hours: string[] = [];
  for (let h = Math.floor(m / 60) + 1; h <= 23; h++) hours.push(`${String(h).padStart(2, "0")}:00`);
  return { steps: SNOOZE_STEPS.filter((x) => m + x < 1440), hours, now: t };
}
/** Второй шаг «Позже» рядами: подходящие из «15 мин | 30 мин | 1 ч | 2 ч», потом «Выбрать» (если остались полные часы) и «←». */
export function habitLaterRows(habitId: number, day: string, opt: SnoozeOptions, repeat?: number): Button[][] {
  const at = (x: string) => `habit:${habitId}:${day}:${x}${repeatSuffix(repeat)}`;
  return [
    opt.steps.map((x) => ({ text: leadText(x), data: at(`s${x}`) })),
    [...(opt.hours.length ? [{ text: "Выбрать", data: at("pick") }] : []), { text: "←", data: at("back") }],
  ].filter((r) => r.length);
}
/** «Выбрать» в Telegram: полные часы, что остались сегодня, по четыре в ряд, и «←» (обратно ко второму шагу). */
export function habitPickRows(habitId: number, day: string, hours: string[], repeat?: number): Button[][] {
  const rows: Button[][] = [];
  hours.forEach((h, i) => {
    if (i % 4 === 0) rows.push([]);
    rows.at(-1)!.push({ text: h, data: `habit:${habitId}:${day}:t${h.replace(":", "")}${repeatSuffix(repeat)}` });
  });
  return [...rows, [{ text: "←", data: `habit:${habitId}:${day}:step${repeatSuffix(repeat)}` }]];
}
/** День вопроса про привычку из его кнопок (habit:ID:день:…; у письма группы — и hgroup:GID:день:…) или undefined. */
export function habitDayOf(buttons: Button[] | undefined): string | undefined {
  return buttons?.map((b) => /^(?:habit|hgroup):\d+:(\d{4}-\d{2}-\d{2}):/.exec(b.data)?.[1]).find(Boolean);
}

/** Оценка дня под вечерним итогом: от 1 до 10 → показатель «Оценка дня» (rating_day, /10), одна на день.
 *  В виджете это ряд из десяти звёзд, в Telegram — кнопки с числами в два ряда. */
export const RATE_MAX = 10;
export const RATE = /^rate:(\d{4}-\d{2}-\d{2}):(\d+)$/;
export const rateButtons = (day: string): Button[] => Array.from({ length: RATE_MAX }, (_, i) => ({ text: String(i + 1), data: `rate:${day}:${i + 1}` }));
/** Записать оценку (повторное нажатие заменяет прежнюю). */
export async function rateDay(store: Store, u: User, day: string, value: number): Promise<string> {
  if (!Number.isInteger(value) || value < 1 || value > RATE_MAX) throw new Error(`нет такой оценки: ${value}`);
  const { label, unit } = METRICS.rating_day;
  await store.setDayMetric({ user_id: u.id, day_key: day, key: "rating_day", label, value, unit, source: "evening" });
  return `Записала: день на ⭐ ${value}/10.`;
}
/** Оценка дня — та же, что на сайте (web/src/dayrate.ts, dayFacts): первая неудалённая строка rating_day за день по порядку базы
 *  (номер строки), откуда бы она ни была — звёзды и кнопки (evening) или слова в чате (text). Повторная звезда меняет свою строку
 *  на месте. Виджету в data.metrics брать так же: первую строку rating_day. Нет оценки — undefined. */
export async function dayRating(store: Store, userId: number, day: string): Promise<number | undefined> {
  return (await store.metricsRange(userId, day, day, "rating_day"))[0]?.value;
}

/** Когда спросить про привычку: в её время (или habit_first, 12:00), и ещё раз в habit_last (23:00), если тот позже. */
export function habitAskTimes(u: Pick<User, "habit_first" | "habit_last">, own: string[]): string[] {
  const first = own.length ? own : [u.habit_first];
  return first.some((t) => t >= u.habit_last) ? first : [...first, u.habit_last];
}

/** Вопрос горничной про привычку: «Витамины — сегодня сделали?», с серией, если есть. */
export const habitQuestion = (title: string, streak: number) =>
  `🔁 ${esc(title)} — сегодня сделали?${streak >= 2 ? ` (серия ${streak} 🔥)` : ""}`;

/** Самое раннее «за сколько» в своём варианте — неделя. */
export const REMIND_MAX_MIN = 7 * 24 * 60;
/** Когда напоминать о плане со временем (настройка «Когда напоминать о событиях», users.event_reminders, через запятую):
 * «day» — в начале дня (в час утренней сводки), число — за столько минут до начала, 0 — в момент начала, «off» — никогда.
 * Пусто (старые пользователи) — за event_lead_min и в момент начала. */
export function remindPlan(u: Pick<User, "event_reminders" | "event_lead_min">): ("day" | number)[] {
  const raw = (u.event_reminders ?? "").trim() || `${u.event_lead_min},0`;
  const out: ("day" | number)[] = [];
  for (const t of raw.split(",").map((x) => x.trim())) {
    const v = t === "day" ? "day" : /^\d+$/.test(t) && Number(t) <= REMIND_MAX_MIN ? Number(t) : null;
    if (v !== null && !out.includes(v)) out.push(v);
  }
  return out;
}
/** Настройка как её хранить: без повторов и непонятного, по порядку — «day», потом от раннего к позднему; ничего — «off». */
export function remindText(raw: string): string {
  if (raw.trim() === "off") return "off";
  const plan = remindPlan({ event_reminders: raw, event_lead_min: 60 });
  const mins = plan.filter((x): x is number => x !== "day").sort((a, b) => b - a);
  const out = [...(plan.includes("day") ? ["day"] : []), ...mins.map(String)];
  return out.length ? out.join(",") : "off";
}
/** «Через 5 мин», «Через 1 ч», «Через 2 ч 30 мин», «Через 1 дн.». */
export function leadText(min: number): string {
  if (min >= 1440 && min % 1440 === 0) return `${min / 1440} дн.`;
  if (min < 60) return `${min} мин`;
  return min % 60 ? `${Math.floor(min / 60)} ч ${min % 60} мин` : `${min / 60} ч`;
}

/** Запланировать напоминания о плане со временем — по настройке пользователя (remindPlan); уже прошедшие моменты пропускаются. */
/** Напоминания о будущих планах — заново (сменили, когда напоминать, или часовой пояс). */
export async function replanEvents(store: Store, u: User) {
  const at = new Date(), today = dayKey(at, u.tz);
  for (const e of await store.eventsBetween(u.id, today, addDays(today, 400))) {
    if (!e.time) continue;
    await store.cancelReminders("event", e.id);
    await planEventReminders(store, u, e, at);
  }
}

export async function planEventReminders(store: Store, u: User, e: EventRow, now: Date) {
  if (!e.time || e.status !== "active") return;
  const start = zonedToUtc(e.date_iso, e.time, u.tz);
  // Своё напоминание плана (events.remind, лист плана на сайте) главнее общей настройки; '' — по общей.
  for (const r of remindPlan(e.remind ? { event_reminders: e.remind, event_lead_min: u.event_lead_min } : u)) {
    const due = r === "day" ? zonedToUtc(e.date_iso, u.morning_time, u.tz) : new Date(start.getTime() - r * 60_000);
    if (due <= now || due > start || (r === "day" && +due === +start)) continue;
    const text = r === "day" ? `📅 Сегодня: ${eventLine(e)}` : r === 0 ? `⏰ Пора: ${eventLine(e)}` : `⏰ Через ${leadText(r)}: ${eventLine(e)}`;
    await store.addReminder(u.id, "event", e.id, due, text);
  }
}

/** Отложить уведомление: то же самое через N минут (кнопка «Через 30 мин» в push). */
let letters = 0;
/** Свой номер письма для reminders.ref_id (у «Через 30 мин» и писем, ждущих конца тихих часов, своей записи нет): секунды и
 *  счётчик — в пределах INTEGER Postgres (до 999 999 999). Время в миллисекундах туда не влезает (ошибка на Render). */
export function letterRef(now: Date): number {
  return (Math.floor(now.getTime() / 1000) % 1_000_000) * 1000 + (letters++ % 1000);
}

export async function snooze(store: Store, u: User, text: string, buttons: Button[], minutes: number, now = new Date()) {
  const due = new Date(now.getTime() + minutes * 60_000);
  await store.addReminder(u.id, "snooze", letterRef(now), due, text, buttons.length ? JSON.stringify(buttons) : "");
}

/** У напоминания кнопки вопроса про привычку (habit:ID:день:…), а на этот день она уже отмечена, привычки больше нет,
 *  она завершена до этого дня (markRefusal), этот день у неё не запланирован или она стала тихой (quiet) — вопрос не нужен. */
export async function habitAnswered(store: Store, buttons: Button[] | undefined): Promise<boolean> {
  // Письмо группы (кнопка hgroup:GID:день:…, groupletter.ts): в нём несколько привычек — отвечено оно по правилу группы (засчитана,
  // всё отмечено, пауза, не её день, удалена, уже не «одним письмом»), а не по первой отметке.
  const grp = groupOf(buttons);
  if (grp) {
    const g = await store.habitGroup(grp.gid);
    const owner = g ? await store.user(g.user_id) : undefined;
    return !owner || (await groupSettled(store, owner, grp.gid, grp.day));
  }
  const m = buttons?.map((b) => /^habit:(\d+):(\d{4}-\d{2}-\d{2}):/.exec(b.data)).find(Boolean);
  if (!m) return false;
  const h = await store.habit(Number(m[1]));
  // in_letter — привычку теперь спрашивает письмо её группы («одним письмом»): отдельный вопрос о ней больше не нужен.
  if (!h || markRefusal(h, m[2]) || !dueOn(h, m[2]) || h.quiet || h.in_letter) return true;
  const mark = (await store.marksOf(h.user_id, m[2], m[2])).find((x) => x.habit_id === h.id);
  const repeat = habitRepeat(buttons), need = perDayOf(h);
  return markClosed(mark) || (repeat != null && (repeat > need || dayCount(mark, need) + 1 !== repeat));
}

/** Письмо с кнопками решения (закономерность trait:ID, вопрос «добавить?» prop:ID), отложенное «⏰ Через 30 мин» или тихими
 *  часами, а решение уже приняли где-то ещё (сайт, Telegram, виджет) — повторять его незачем (01.12.2026, синхронизация). */
export async function letterSettled(store: Store, userId: number, buttons: Button[] | undefined): Promise<boolean> {
  for (const b of buttons ?? []) {
    const trait = /^trait:(\d+):/.exec(b.data ?? "");
    if (trait) {
      const t = await store.trait(Number(trait[1]));
      return !t || t.user_id !== userId || t.status !== "suggested";
    }
    const prop = /^prop:(\d+)(?::|$)/.exec(b.data ?? "");
    if (prop) {
      const p = await store.proposal(Number(prop[1]));
      return !p || p.user_id !== userId || p.status !== "open";
    }
  }
  return false;
}

/** Вид напоминания для письма, придержанного тихими часами до подъёма (Scheduler.say); после двоеточия — вид письма (notices.ts). */
export const QUIET_REF = "quiet:";

/** Окно, в котором ещё не поздно прислать дайджест после простоя сервера. */
const LATE_MIN = 180;
/** Напоминание о привычке позже часа уже не шлём. */
const HABIT_LATE_MIN = 60;

/** Утро, итог дня и закономерности с моделью у тестового аккаунта (users.is_test, admin-tests.ts) — пока его входом пользовались
 *  не раньше стольких часов назад; иначе — как без доступа к ИИ (без слов горничной): расход ИИ — настоящие деньги. */
export const TEST_AI_IDLE_HOURS = 24;

/** Как часто таймер (start) обходит людей — утро, итог дня, вопросы про привычки, минусы, дожди, копии (ревью С-07): раз в минуту.
 *  Напоминания «⏰ Пора» и повтор разбора — каждый такт (30 с). */
export const USERS_EVERY_MS = 60_000;
/** Ключ once, занятый не этим процессом (другой сервер при выкладке, прошлый запуск), перепроверяется в базе не чаще этого:
 *  тот мог не собрать письмо и снять ключ (onceTry, abandon) — тогда письмо придёт отсюда, но не позже чем через столько. */
export const ONCE_RECHECK_MS = 5 * 60_000;

function minutesOf(t: string) {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

export class Scheduler {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  /** Ещё работа на каждый такт (фоновый повтор разбора — Pipeline.retryFailed). */
  extra: ((now: Date) => Promise<void>) | null = null;
  /** Платный доступ (access.ts): можно ли тратить ИИ на человека. Нельзя — утро и итог дня без слов горничной, без закономерностей;
   *  напоминания, вопросы про привычки, даты и копия — как всегда (бесплатно). null — всем можно (тесты); index.ts ставит его всегда. */
  aiFor: ((u: User, now: Date) => boolean) | null = null;
  /** Тестовые аккаунты без входа за TEST_AI_IDLE_HOURS (считается в начале такта): им модель планировщика не зовётся. */
  private idleTests = new Set<number>();
  /** Модель для этого человека сейчас или null (нет ключа, нет доступа или тестовый без входа за сутки). */
  private llmOf(u: User, now: Date): LlmCall | null {
    if (this.idleTests.has(u.id)) return null;
    return this.llm && (!this.aiFor || this.aiFor(u, now)) ? this.llm : null;
  }

  /** backup — копия записей человека в Telegram (backup.ts sendUserCopy): зовётся в окне BACKUP_AT по его поясу, сама решает,
   *  его ли это ночь (никогда, раз в неделю, каждый день) и не ушла ли уже; ответ — письмо человеку (копия слишком большая или
   *  не ушла) — уходит через say: в тихие часы — утром. */
  constructor(private store: Store, private llm: LlmCall | null, private send: Send, private backup?: (u: User, now: Date) => Promise<string | null>) {}

  /** Идёт остановка сервера: новые такты не начинаются, идущий бросает очередь людей (их письма придут после перезапуска). */
  private stopping = false;
  /** Такт, что идёт сейчас (stop ждёт его конца, прежде чем сервер закроет базу). */
  private running: Promise<void> | null = null;

  /** Когда (Date.now) такт последний раз обходил людей. */
  private usersAt = 0;

  start(everyMs = 30_000, usersEveryMs = USERS_EVERY_MS) {
    this.stopping = false;
    // Ошибка такта — в журнал: необработанная ошибка выключила бы весь сервер (log-redact.ts) — ревью 03.12.2026, Н-01.
    // Людей — через такт (USERS_EVERY_MS), напоминания — каждый.
    const go = () => void this.tick(new Date(), { users: Date.now() - this.usersAt >= usersEveryMs - everyMs / 2 }).catch((e) => console.error("[tick]", e));
    this.timer = setInterval(go, everyMs);
    go();
  }
  /** Снять таймер и дождаться такта, который уже идёт. */
  async stop() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
  }

  /** Один такт. users false — только напоминания, повтор разбора и ночная чистка, без обхода людей (start: через такт). */
  async tick(now = new Date(), o: { users?: boolean } = {}) {
    if (this.busy || this.stopping) return;
    this.busy = true;
    const run = this.pass(now, o.users !== false);
    this.running = run.then(() => undefined, () => undefined);
    try {
      await run;
    } finally {
      this.busy = false;
      this.running = null;
    }
  }

  private async pass(now: Date, users = true) {
    // Напоминания о планах, опоздавшие больше чем на час (сервер спал): одним письмом на человека — «⏰ Не успела напомнить вовремя».
    const missed = new Map<number, { u: User; lines: Map<number, [string, string]> }>();
    // Планы, о которых в этом такте ушло напоминание вовремя: «не успела» о них было бы неправдой.
    const timely = new Set<number>();
    for (const r of await this.store.dueReminders(now)) {
      // Остановка: забранные опоздавшие ещё уйдут письмом ниже, остальное — после перезапуска.
      if (this.stopping) break;
      // Сбой на одном напоминании (испорченная запись, база на миг не ответила) не останавливает остальные: оно останется
      // ждущим и попробуется следующим тактом.
      await this.remind(r, now, missed, timely).catch((e) => console.error("[remind]", r.id, e));
    }
    for (const { u, lines } of missed.values()) {
      for (const id of timely) lines.delete(id);
      if (!lines.size) continue;
      // Строки — по дню и времени плана, а не в порядке напоминаний.
      const text = [...lines.values()].sort((a, b) => a[0].localeCompare(b[0])).map((x) => x[1]).join("\n");
      await this.say(u, now, `⏰ Не успела напомнить вовремя:\n${text}`, "worried", undefined, "plan")
        .catch((e) => console.error("[remind] опоздавшие", u.id, e));
    }
    if (users) await this.everyone(now);
    if (this.stopping) return;
    await this.extra?.(now).catch((e) => console.error("[tick]", e));
    // Раз в сутки — убрать отметки «уже отправлено» старше 60 дней.
    if (await this.store.once(`prune:${now.toISOString().slice(0, 10)}`)) {
      await this.store.pruneOnce(new Date(now.getTime() - 60 * 86_400_000)).catch((e) => console.error("[prune]", e));
      // И статистику админки по сроку: присутствие — 90 дней, журнал попыток модели — 30.
      await this.store.pruneStats(now).catch((e) => console.error("[prune stats]", e));
      // Служебное старше 90 дней (решение 63): отправленные и отменённые напоминания, закрытые «добавить?», ключи повтора разбора.
      await this.store.pruneService(now).catch((e) => console.error("[prune service]", e));
      // Файлы картинок без строки в базе и недописанные (шаг 55, Store.sweepDrawFiles).
      await this.store.sweepDrawFiles(now.getTime()).catch((e) => console.error("[prune drawings]", e));
      // Хвосты удалённых аккаунтов (Store.sweepOrphans): что дописали начатые до удаления дела.
      await this.store.sweepOrphans().catch((e) => console.error("[prune gone]", e));
      // Корзина «потом стирается сама»: пролежавшее дольше TRASH_DAYS и удалённые записи дневника — стереть (ревью 03.12.2026, Н-27).
      await this.store.wipeOldTrash(new Date(now.getTime() - TRASH_DAYS * 86_400_000).toISOString()).catch((e) => console.error("[prune trash]", e));
    }
  }

  /** Обход людей: утро, итог дня, привычки, погода, копии — у каждого своё. */
  private async everyone(now: Date) {
    this.usersAt = Date.now();
    this.forgetOld();
    const idleSince = new Date(now.getTime() - TEST_AI_IDLE_HOURS * 3600_000).toISOString();
    this.idleTests = new Set((await this.store.testAccounts()).filter((t) => !t.last_seen || t.last_seen < idleSince).map((t) => t.id));
    for (const u of await this.store.users()) {
      if (this.stopping) return;
      // Утро, итог дня и прочее — для этого человека: расход ИИ на его счёт. Сбой у одного не мешает остальным (Н-01).
      // Каждый блок — сам по себе: сбой утра не задерживает до конца окна итог дня, вопросы про привычки и остальное.
      const guard = (what: string, p: Promise<unknown>) => p.catch((e) => console.error(`[${what}]`, u.id, e));
      await asUser(u.id, async () => {
        await this.daily(u, now, guard);
        await guard("habits", this.habits(u, now));
        if (u.weather_morning) await guard("weather", this.weather(u, now));
        if (this.backup && this.due(u, BACKUP_AT, now, BACKUP_WINDOW_MIN)) {
          const backup = this.backup;
          await guard("backup", (async () => {
            const letter = await backup(u, now);
            if (letter) await this.say(u, now, letter, "worried", undefined, "other");
          })());
        }
      }).catch((e) => console.error("[tick]", u.id, e));
    }
  }

  /** Одно напоминание, чей срок настал: отправить, снять как ненужное или (план, опоздавший больше чем на час) — в общее письмо. */
  private async remind(r: ReminderRow, now: Date, missed: Map<number, { u: User; lines: Map<number, [string, string]> }>, timely: Set<number>) {
    const u = await this.store.user(r.user_id);
    if (!u) return;
    // Устарело больше чем на час (сервер спал) — не будим зря.
    const late = now.getTime() - new Date(r.due_at).getTime() > 60 * 60_000;
    let buttons: Button[] | undefined;
    try {
      buttons = r.buttons ? (JSON.parse(r.buttons) as Button[]) : undefined;
    } catch {
      buttons = undefined;
    }
    // Отложенный вопрос про привычку («⏰ Через 30 мин»), а её за это время уже отметили (виджет, сайт, чат) — не шлём.
    // И вопрос за день, который у человека уже кончился (отложили на «Позже», а сервер спал за полночь), — тоже нет.
    const day = habitDayOf(buttons);
    // Два «Позже» разом (виджет и Telegram) на Postgres могут оставить два ждущих — остаётся последнее (больший id):
    // этот не шлём, если есть новее, а ушёл этот — прежние снимаются.
    // Отложенное письмо группы (ref_kind "hgroup", pipeline.groupSnooze) — то же правило.
    const snoozed = r.ref_kind === "habit" || r.ref_kind === "hgroup";
    const others = snoozed ? (await this.store.pendingReminders(r.ref_kind, r.ref_id)).filter((x) => Number(x.id) !== Number(r.id)) : [];
    // Напоминание о плане, который уже отметили, удалили или сделали задачей: отметка снимает ждущие (cancelReminders), но
    // путь без этого (или гонка с тактом) не должен прислать «⏰ Пора» о закрытом плане.
    const plan = r.ref_kind === "event" ? await this.store.event(r.ref_id) : undefined;
    const planClosed = r.ref_kind === "event" && plan?.status !== "active";
    const decided = !snoozed && (await letterSettled(this.store, r.user_id, buttons));
    // Письмо группы (отложенное «Позже» или придержанное тихими часами): перед отправкой сверяется с базой — группа засчитана
    // или всё отмечено, на паузе, удалена, не её день, уже не «одним письмом» — не уходит; иначе уходит с остатком (ниже).
    const grp = r.ref_kind === "hgroup" && day ? { gid: r.ref_id, day } : groupOf(buttons);
    const letter = grp ? await groupLetter(this.store, u, grp.gid, grp.day, now) : null;
    const answered = r.ref_kind === "hgroup" ? !letter?.open : letter ? !letter.open : await habitAnswered(this.store, buttons);
    const stale = late || planClosed || decided || (day !== undefined && day < dayKey(now, u.tz)) || answered ||
      others.some((x) => Number(x.id) > Number(r.id));
    if (stale) {
      // Забрать (pending → cancelled) может только один такт: второй сервер или повтор не добавит его в письмо ещё раз.
      if (!(await this.store.claimReminder(r.id, "cancelled"))) return;
      // План ещё впереди или идёт сегодня, а напомнить вовремя не вышло (сервер спал больше часа) — сказать одним письмом (Н-02).
      // Прошедший день и закрытый план — молча.
      // Ещё ждёт напоминание о нём не опоздавшее (скоро «⏰ Пора» или оно в этом же такте) — его хватит, «не успела» не нужно.
      const soon = plan ? (await this.store.pendingReminders("event", plan.id)).some((x) => Number(x.id) !== Number(r.id) && now.getTime() - new Date(x.due_at).getTime() <= 60 * 60_000) : false;
      // Отметка на план и день: два такта разом, забравшие разные опоздавшие напоминания одного плана, скажут о нём один раз.
      if (late && plan && !planClosed && !decided && !soon && plan.date_iso >= dayKey(now, u.tz) &&
        (await this.store.once(`late:${u.id}:${plan.id}:${dayKey(now, u.tz)}`))) {
        const m = missed.get(u.id) ?? { u, lines: new Map<number, [string, string]>() };
        // Напоминание бывает и за несколько дней — план не на сегодня идёт с днём («завтра, 12:00 — Врач»).
        m.lines.set(plan.id, [`${plan.date_iso} ${plan.time ?? ""}`, eventLine(plan, plan.date_iso !== dayKey(now, u.tz))]);
        missed.set(u.id, m);
      }
      return;
    }
    for (const x of others) await this.store.markReminder(x.id, "cancelled");
    // Отложенный «Позже» вопрос: кнопки — по часам отправки (сервер мог опоздать, и 15 минут до полуночи уже не успеть).
    if (r.ref_kind === "habit" && day) buttons = habitButtons(r.ref_id, day, snoozeOptions(u, day, now).steps.length > 0, habitRepeat(buttons));
    // Письмо группы — текст и кнопки заново, по тому, что отмечено сейчас: отложенное — с остатком («Утро: 2 из 4. Осталось: …»),
    // придержанное тихими часами — первое письмо, если с тех пор ничего не отметили.
    let text = r.text;
    if (letter?.open) {
      text = groupLetterText(letter, r.ref_kind !== "hgroup");
      buttons = groupButtons(letter.gid, letter.day, letter.ask, snoozeOptions(u, letter.day, now).steps.length > 0);
    }
    // Письмо, придержанное тихими часами (say), идёт со своим видом для «Истории».
    const kind = r.ref_kind.startsWith(QUIET_REF) ? ((r.ref_kind.slice(QUIET_REF.length) || reminderKind(buttons)) as NoticeKind) : reminderKind(buttons);
    // Сначала забрать (pending → sent), потом слать: два такта или два сервера разом не пришлют одно напоминание дважды (Н-29).
    if (await this.store.claimReminder(r.id, "sent")) {
      if (r.ref_kind === "event") timely.add(r.ref_id);
      await this.safeSend(u, text, "neutral", buttons, kind, plan && { id: plan.id, date_iso: plan.date_iso });
    }
  }

  /** Отметки «уже отправлено», чьё письмо собирается прямо сейчас (onceTry). */
  private holding = new Set<string>();
  /** Остановка не дождалась такта (index.ts shutdown): снять отметки писем, что не успели собраться, — после перезапуска они придут,
   *  а не пропадут на день. Зовётся до закрытия базы. */
  async abandon() {
    for (const key of this.holding) await this.store.kvDel(key).catch(() => undefined);
    this.holding.clear();
  }

  /** Отметка «уже отправлено» ставится до сборки письма (два такта разом не пришлют его дважды); сборка не удалась (база
   *  не ответила, испорченная запись) — отметка снимается, и следующий такт попробует снова (ревью 03.12.2026, Н-01). */
  private async onceTry(key: string, fn: () => Promise<void>) {
    if (this.known(key)) return;
    if (!(await this.store.once(key))) return this.taken(key);
    this.holding.add(key);
    try {
      await fn();
      this.mine(key);
    } catch (e) {
      await this.store.kvDel(key).catch(() => undefined);
      throw e;
    } finally {
      this.holding.delete(key);
    }
  }

  /** Ключи once, про которые этот процесс уже знает (ревью С-07): такт не ходит за ними в базу каждый раз. until — до какого
   *  Date.now() не спрашивать (своё сделанное — всегда, занятое другим — ONCE_RECHECK_MS); at — когда запомнили (forgetOld). */
  private seen = new Map<string, { until: number; at: number }>();
  private known(key: string) {
    return (this.seen.get(key)?.until ?? 0) > Date.now();
  }
  private mine(key: string) {
    this.seen.set(key, { until: Infinity, at: Date.now() });
  }
  private taken(key: string) {
    this.seen.set(key, { until: Date.now() + ONCE_RECHECK_MS, at: Date.now() });
  }
  /** once без сборки письма: взяли — запомнить навсегда, занят — перепроверить позже. */
  private async onceHere(key: string): Promise<boolean> {
    if (this.known(key)) return false;
    if (!(await this.store.once(key))) {
      this.taken(key);
      return false;
    }
    this.mine(key);
    return true;
  }
  /** Ключи в них со днём: запомненное двое суток назад больше не спросится — забыть, чтобы память не росла. */
  private forgetOld() {
    const old = Date.now() - 2 * 86_400_000;
    for (const [k, v] of this.seen) if (v.at < old) this.seen.delete(k);
  }

  /** Одно письмо о плохой погоде за день в часовом поясе города. В тихие часы ждём и сверяем прогноз заново после подъёма. */
  private async weather(u: User, now: Date) {
    if (u.frozen_at || quietNow(u, now)) return;
    const city = cityOf(u);
    if (!city) return;
    // Сохраняем ключ прежнего письма, чтобы в день обновления не было второго предупреждения.
    const key = `rain:${u.id}:${dayKey(now, city.tz)}`;
    if (this.known(key)) return;
    const letter = await badWeatherLetter(u, city, now);
    if (!letter) return;
    const fresh = await this.store.user(u.id);
    if (!fresh?.weather_morning || fresh.city !== u.city || fresh.frozen_at || quietNow(fresh, now)) return;
    if (await this.onceHere(key)) await this.safeSend(fresh, letter.text, letter.emotion, undefined, "weather");
  }

  private due(u: User, at: string, now: Date, late = LATE_MIN) {
    const m = minutesOf(timeOf(now, u.tz)) - minutesOf(at);
    return m >= 0 && m <= late;
  }

  /** Привычки: спросить в своё время (или в habit_first), ещё раз в habit_last, пока не отмечена; в полночь — минус (daily). */
  private async habits(u: User, now: Date) {
    const today = dayKey(now, u.tz);
    // Сначала по одному расписанию (без отметок): у кого сейчас окно вопроса, ещё не заданного отсюда. Нет таких — отметки
    // не читаем (ревью С-07). Отметки, серии и «уже отмечена» — дальше, как раньше, только для них.
    // Привычку группы «одним письмом» (in_letter) отдельно не спрашиваем — о ней письмо группы (groupLetters); привычка группы
    // со «своим временем» спрашивается как обычная.
    const due = habitsDue(await this.store.habitsOn(u.id, today), u, today);
    await this.groupLetters(u, now, today, due.filter((h) => h.in_letter));
    const rows = due.filter((h) => !h.quiet && !h.in_letter &&
      habitAskTimes(u, timesOf(h)).some((t) => this.due(u, t, now, HABIT_LATE_MIN) && !this.known(`habit:${h.id}:${today}:${t}`)));
    if (!rows.length) return;
    for (const d of await habitsOfDay(this.store, u, today, undefined, rows)) {
      if (d.status || d.habit.quiet) continue;
      // Отметки закрывают часы по порядку. Если часов меньше, чем повторов,
      // последний вопрос (в том числе единственный поздний) напоминает об остатке.
      const repeat = d.need > 1 ? d.count + 1 : undefined;
      const times = habitAskTimes(u, d.times);
      for (const [i, t] of times.entries()) {
        if (i < d.count && i < times.length - 1) continue;
        if (!this.due(u, t, now, HABIT_LATE_MIN)) continue;
        // Отложили («⏰ Позже») — вопрос придёт тогда (напоминание ref_kind "habit"). Второй вопрос в habit_last (его добавил
        // habitAskTimes) он заменяет, если отложили на это время или позже; вопрос в своё время привычки — только если отложили
        // ровно на ту же минуту (не два вопроса разом). Ключ once не тратим: передумают — этот вопрос ещё придёт в своё окно.
        const last = t === u.habit_last && !d.times.includes(t);
        if (await this.snoozedPast(u, "habit", d.habit.id, today, t, !last, repeat)) continue;
        await this.onceTry(`habit:${d.habit.id}:${today}:${t}`, async () => {
          const later = snoozeOptions(u, today, now).steps.length > 0;
          await this.say(u, now, habitQuestion(d.habit.title, d.streak), "neutral", habitButtons(d.habit.id, today, later, repeat), "habit");
        });
      }
    }
  }

  /** Есть отложенный вопрос (ждёт или уже ушёл) про эту привычку на этот день — на время t или позже, до конца дня
   *  (exact — ровно на t). Конец дня — по местному дню (dayKey), а не через UTC: в поясах, где летнее время начинается
   *  в полночь, «00:00 завтра» не существует. */
  private async snoozedPast(u: User, kind: "habit" | "hgroup", refId: number, day: string, t: string, exact = false, repeat?: number) {
    const from = zonedToUtc(day, t, u.tz);
    const to = new Date(from.getTime() + (exact ? 60_000 : 26 * 3600_000));
    return (await this.store.liveReminders(kind, refId, from, to)).some((r) => {
      if (dayKey(new Date(r.due_at), u.tz) !== day) return false;
      const target = kind === "habit" && /:r(\d+)"/.exec(r.buttons)?.[1];
      return !target || Number(target) === repeat;
    });
  }

  /** Письмо группы привычек («Напоминания: одним письмом», groupletter.ts): в час группы (нет его — общий habit_first) — одно
   *  письмо обо всех её привычках «как у группы», и ещё раз в habit_last с остатком, если у группы включён «второй вопрос вечером»
   *  (late) и тот час позже. Не уходит, когда группа засчитана или всё отмечено (over), на паузе, сегодня не её день.
   *  Ключ «раз в день» — hgroup:<группа>:<день>:<ЧЧ:ММ>. Вид письма — habit (без «Реже такое»), тихие часы — как у вопросов (say).
   *  rows — привычки дня с in_letter (у них время уже от группы): нет таких — ни одного запроса. Отложенное («Позже»,
   *  напоминание ref_kind "hgroup") заменяет письмо так же, как у привычки (snoozedPast). */
  private async groupLetters(u: User, now: Date, today: string, rows: HabitRow[]) {
    const times = new Map<number, string>();
    for (const h of rows) if (h.group_id != null && !times.has(Number(h.group_id))) times.set(Number(h.group_id), timesOf(h)[0] ?? u.habit_first);
    for (const [gid, first] of times) {
      const key = (t: string) => `hgroup:${gid}:${today}:${t}`;
      const asks = (late: boolean) => (late && first < u.habit_last ? [first, u.habit_last] : [first]);
      // Сначала по часам (без базы): сейчас окно письма, ещё не отправленного отсюда?
      if (!asks(true).some((t) => this.due(u, t, now, HABIT_LATE_MIN) && !this.known(key(t)))) continue;
      const letter = await groupLetter(this.store, u, gid, today, now);
      // Вечернего повтора у группы нет — не спрашивать базу о нём каждую минуту окна (включат — письмо придёт через ONCE_RECHECK_MS).
      if (letter.view && !letter.view.late && first < u.habit_last) this.taken(key(u.habit_last));
      if (!letter.open || !letter.view) continue;
      for (const t of asks(letter.view.late)) {
        if (!this.due(u, t, now, HABIT_LATE_MIN)) continue;
        const evening = t !== first;
        if (await this.snoozedPast(u, "hgroup", gid, today, t, !evening)) continue;
        await this.onceTry(key(t), async () => {
          const later = snoozeOptions(u, today, now).steps.length > 0;
          await this.say(u, now, groupLetterText(letter, !evening), "neutral", groupButtons(gid, today, letter.ask, later), "habit");
        });
      }
    }
  }

  private async daily(u: User, now: Date, guard: (what: string, p: Promise<unknown>) => Promise<unknown> = (_w, p) => p) {
    const today = dayKey(now, u.tz);
    const s = this.store;
    // Каждое письмо — своей отметкой (onceTry): не собралось — придёт следующим тактом, а уже ушедшее не повторится.
    if (this.due(u, u.morning_time, now)) {
      await guard("morning", this.onceTry(`morning:${u.id}:${today}`, async () => {
        if (!(await letterAllowed(s, u, "morning", now))) return; // выключено — не собирать (модель не зовём)
        await this.say(u, now, await morningText(s, this.llmOf(u, now), u, today), "happy", undefined, "morning");
      }));
      // Даты (дни рождения) — после утра, раз в день; у каждой ещё своя отметка, так что повтор после сбоя не пришлёт их дважды.
      await guard("dates", this.onceTry(`dates:${u.id}:${today}`, async () => {
        for (const d of upcomingDates(await s.activeDates(u.id), today, 7)) {
          if (![7, 1, 0].includes(d.inDays)) continue;
          await this.onceTry(`date:${d.row.id}:${d.on}:${d.inDays}`, () =>
            this.say(u, now, `🎂 ${dateLine(d)}`, d.inDays === 0 ? "happy" : "neutral", undefined, "date"));
        }
      }));
    }
    if (this.due(u, u.tomorrow_time, now)) {
      await guard("tomorrow", this.onceTry(`tomorrow:${u.id}:${today}`, async () => {
        const tomorrow = addDays(today, 1);
        const evs = await s.eventsBetween(u.id, tomorrow, tomorrow);
        if (evs.length) {
          await this.say(u, now, tomorrowText(evs, tomorrow, persona(u.persona, u).tomorrow), "neutral", undefined, "tomorrow");
        }
      }));
    }
    if (this.due(u, u.evening_time, now)) {
      await guard("evening", this.onceTry(`evening:${u.id}:${today}`, async () => {
        // Под итогом — вопрос голосом характера и оценка дня от 1 до 10. День уже оценён (звёздами в виджете или словами в чате) —
        // вместо вопроса его оценка и без кнопок.
        if (!(await letterAllowed(s, u, "evening", now))) return; // выключено — не собирать
        const summary = await this.eveningText(u, today, now);
        const rated = await dayRating(s, u.id, today);
        if (rated === undefined) await this.say(u, now, `${summary}\n\n${persona(u.persona, u).rate}`, "proud", rateButtons(today), "evening");
        else await this.say(u, now, `${summary}\n\n⭐ Оценка дня: ${rated}/10`, "proud", undefined, "evening");
      }));
      // В воскресенье вечером, после итога, — мягко о задачах, от которых сбежали за неделю.
      if (new Date(`${today}T12:00:00Z`).getUTCDay() === 0) {
        await guard("escapes", this.onceTry(`escapes:${u.id}:${today}`, async () => {
          const text = escapesText(await s.allTasks(u.id), today, u.tz);
          if (text) await this.say(u, now, text, "worried", undefined, "note");
        }));
      }
    }
    // Привычки вчерашнего дня, на которые так и не ответили, — минус (без сообщения: попросив горничную, его ещё можно исправить задним числом).
    await guard("habitMinus", this.onceTry(`habitMinus:${u.id}:${today}`, async () => {
      const y = addDays(today, -1);
      // Отмеченное не всё (×N) остаётся как есть: не сделано, но отметки дня не стираются.
      for (const d of await habitsOfDay(s, u, y)) if (!d.status && !d.count) await s.markHabit(d.habit.id, y, "skipped", null);
      bumpSync(u.id); // минусы видны на сайте и в виджете сразу (sync.ts)
    }));
    // Итог вчерашнего дня групп привычек (шаг 60): «сделано из скольких, засчитана ли» — пишется один раз и позже не
    // пересчитывается; по этим записям считается серия группы (habitgroups.ts recordGroupDays, groupStreak).
    await guard("hgroupDay", this.onceTry(`hgroupDay:${u.id}:${today}`, async () => {
      if (await recordGroupDays(s, u, addDays(today, -1), today)) bumpSync(u.id);
    }));
    // Закономерности в самочувствии: раз в день днём — предложить дебаф (добавится, только если человек согласится).
    const llm = this.llmOf(u, now);
    // Наблюдения выключены или «раз в неделю» уже было — модель не зовём и закономерностей не ищем (letters.ts).
    if (llm && this.due(u, "13:00", now) && (await letterAllowed(s, u, "note", now)) && (await this.onceHere(`patterns:${u.id}:${today}`))) {
      try {
        for (const t of await findPatterns(s, llm, u, today)) await this.say(u, now, patternText(t, esc), "worried", traitButtons(t.id), "note");
      } catch (err) { console.error("[patterns]", u.id, errLine(err, { stack: true })); }
    }
    // Повторяющиеся планы: раз в день разложить серии дальше.
    if (await this.onceHere(`series:${u.id}:${today}`)) {
      for (const e of await s.allEvents(u.id)) {
        if (e.repeat) await extendSeries(s, u, e, today, now).catch((err) => console.error("[series]", e.id, err));
      }
      bumpSync(u.id); // новые повторы — сайт и виджет перечитают
    }
  }

  /** Вечерний итог — коротко: цифры дня по пунктам («✔ 3 задачи», «🔁 привычки 3/3», «🎮 2 ч») и 2–3 предложения горничной — одна
   * неочевидная связь (по записям за неделю) и один маленький совет на завтра. Сами записи дня не пересказываем: они в «Дневнике». */
  async eveningText(u: User, today: string, now = new Date()): Promise<string> {
    const llm = this.llmOf(u, now);
    const s = this.store;
    const diary = diaryBySection(await s.diaryOf(u.id, today));
    const facts: string[] = [];
    for (const [sec, lines] of diary) {
      if (sec === "summary" || sec === "tags") continue;
      facts.push(`${sectionName(sec)}: ${lines.join(" / ")}`);
    }
    const activity = await s.activityOf(u.id, today);
    const act = activityLines(activity).map((l) => l.replace(/<[^>]+>/g, ""));
    const done = (await s.allTasks(u.id)).filter((t) => t.done_at && (t.done_day ?? dayKey(new Date(t.done_at), u.tz)) === today);
    const plans = (await s.allEvents(u.id)).filter((e) => e.date_iso === today && e.status !== "deleted" && e.status !== "purged");
    const habits = await habitsOfDay(s, u, today);
    const metrics = metricLine(await metricsWithSleep(s, u.id, today, today));
    const money = await s.moneyRange(u.id, today, today);
    const head = `<b>Итог дня, ${humanDay(today)}</b>`;
    const numbers = dayNumbers({
      tasks: done.length,
      habitsDone: habits.filter((h) => h.status === "done").length,
      habits: habits.length,
      gameSec: activity.reduce((sum, a) => sum + a.games.reduce((g, x) => g + x.sec, 0), 0),
      notes: [...diary].filter(([sec]) => sec !== "summary" && sec !== "tags").reduce((n, [, l]) => n + l.length, 0),
      spent: moneyTotals(money).filter((t) => t.expense > 0).map((t) => `${t.expense.toLocaleString("ru-RU")} ${t.currency === "RUB" ? "₽" : t.currency}`),
    });
    const short = `${head}\n${numbers ? esc(numbers) : "Сегодня записей нет."}`;
    if (!llm) return short;
    // Горничной — всё подробно (за сегодня и записи за прошлые 6 дней, чтобы видеть повторы), человеку — только её вывод.
    const todayFacts = [
      ...facts, ...act, metrics ? `Показатели: ${metrics.replace(/<[^>]+>/g, "")}` : "",
      ...money.map((m) => "Деньги: " + moneyLine(m).replace(/<[^>]+>/g, "")),
      ...habits.map((h) => habitLine(h).replace(/<[^>]+>/g, "")),
      // Группы привычек дня (шаг 60): счёт и «засчитана» — модели, чтобы могла назвать группу; недобор — просто числа.
      ...(await groupViews(s, u, { day: today, now })).filter((g) => g.due).map((g) => `Группа привычек «${g.title}»: ${g.done} из ${g.total}${g.closed ? ", засчитана" : ""}`),
      `Сделано задач: ${done.length}`, plans.length ? `Планов было: ${plans.length}` : "",
    ].filter(Boolean);
    const week = (await s.diaryRange(u.id, addDays(today, -6), addDays(today, -1)))
      .filter((r) => r.section !== "tags" && r.section !== "summary").slice(-80)
      .map((r) => `${r.day_key} ${sectionName(r.section)}: ${r.text}`)
      .concat((await s.metricsRange(u.id, addDays(today, -6), addDays(today, -1), "rating_day")).map((m) => `${m.day_key} ${m.label}: ${m.value}${m.unit}`));
    try {
      const words = await llm([
        {
          role: "system",
          // Текст — промпт evening.summary (админка → «Промпты»).
          content: `${persona(u.persona, u).voice}\n${prompt("evening.summary", { max: String(EVENING_MAX) })}`,
        },
        {
          role: "user",
          content: `Сегодня, ${today}:\n${todayFacts.join("\n") || "записей нет"}\n\nПрошлые 6 дней:\n${week.join("\n") || "записей нет"}` +
            `\n\nЗавтра:\n${(await plansText(s, u, addDays(today, 1), 0)).replace(/<[^>]+>/g, "")}`,
        },
      ], { temperature: 0.6, kind: "summary" });
      const text = words.trim().replace(/\s*\n+\s*/g, " ");
      const cut = text.length > EVENING_MAX * 1.5 ? `${text.slice(0, EVENING_MAX * 1.5).replace(/\s+\S*$/, "")}…` : wholeSentences(text);
      return cut ? `${short}\n\n${esc(cut)}` : short;
    } catch (e) {
      console.error("[evening]", errLine(e, { stack: true }));
      return short;
    }
  }

  /** Письмо планировщика с учётом тихих часов (решение 29, users.quiet_hours): ночью, от отбоя до подъёма, оно не уходит, а ждёт
   *  подъёма — напоминанием QUIET_REF+вид на час подъёма (у вопроса про привычку за прошедший день оно там же снимется: tick, stale).
   *  Напоминания о планах со временем и отложенное самим человеком («Через 30 мин», «Позже») идут через tick и молчанию не подчиняются. */
  private async say(u: User, now: Date, text: string, emotion: Emotion, buttons?: Button[], kind?: NoticeKind) {
    if (!quietNow(u, now)) return this.safeSend(u, text, emotion, buttons, kind);
    // ref_id — свой номер письма (letterRef): ключ (вид, номер, срок) не сливает два письма.
    await this.store.addReminder(u.id, QUIET_REF + (kind ?? ""), letterRef(now), quietEnd(u, now), text, buttons?.length ? JSON.stringify(buttons) : "");
  }

  private async safeSend(u: User, text: string, emotion: Emotion, buttons?: Button[], kind?: NoticeKind, event?: NoticeEvent) {
    // Замороженному аккаунту (admin-account.ts) горничная не пишет: ни напоминаний, ни утра, ни итога дня.
    if (u.frozen_at) return;
    // Вид выключен или «раз в неделю», а такое уже было за 7 дней (letters.ts, И-01) — не шлём. Проверка здесь, в момент отправки:
    // письмо, придержанное тихими часами или отложенное «Через 30 мин», тоже сверяется с тем, что выбрано сейчас.
    if (!(await letterAllowed(this.store, u, letterOf(kind, text)).catch(() => true))) return;
    try {
      await this.send(u, text, emotion, buttons, kind, event);
    } catch (e) {
      console.error("[send]", u.id, e);
    }
  }
}
