import type { Store, User } from "./db.ts";
import type { NoticeKind } from "./notices.ts";
import type { Button } from "./scheduler.ts";
import { bumpSync } from "./sync.ts";

// Какие письма Рина присылает (04.12.2026, ревью И-01, решение 64). У каждого вида — режим: on (как раньше), week (не чаще раза
// в 7 дней — только где это имеет смысл, WEEKLY), off (не присылать). Хранится в users.letters («вид:режим» через запятую, шаг 56);
// игры — game_alerts (выкл.) и letters «game:week», плохая погода — weather_morning (наследует настройку прежней погоды утром).
// Напоминания о планах («Через N», «Пора») — не письма Рины, а напоминания: у них своя настройка event_reminders, здесь их нет.
// Прочее (подписка, вход, аккаунт, объявления) не выключается: это письма о доступе и безопасности.
// Проверка — в момент отправки (Scheduler.safeSend, activity.ts): отложенное тихими часами или «Через 30 мин» тоже сверяется.

export const LETTERS = ["morning", "tomorrow", "evening", "habit", "date", "game", "note", "rain"] as const;
export type LetterKind = (typeof LETTERS)[number];
export type LetterMode = "on" | "week" | "off";
export const LETTER_MODES: readonly LetterMode[] = ["on", "week", "off"];
/** Виды, у которых есть «раз в неделю»: утро, итог, «завтра», привычки и погода привязаны к дню. */
export const WEEKLY: readonly LetterKind[] = ["date", "game", "note"];
/** «Раз в неделю» с запасом в полсуток: письма по дням (даты, «сбежавшие задачи») уходят в такт с разбросом в секунды-минуты,
 *  и письмо ровно через 7 суток должно пройти, даже если такт в этот раз чуть раньше (ревью пачки 9). */
const WEEK_MS = 7 * 86_400_000 - 12 * 3_600_000;

/** Как вид называется в ответах кнопки «Реже такое» (именительный падеж, без кавычек вокруг всего). */
export const LETTER_NAMES: Record<LetterKind, string> = {
  morning: "утренний список", tomorrow: "«что завтра»", evening: "итог дня", habit: "вопросы о привычках",
  date: "важные даты", game: "предупреждения об играх", note: "наблюдения", rain: "письма о плохой погоде",
};

export const isLetter = (k: string): k is LetterKind => (LETTERS as readonly string[]).includes(k);

/** Вид письма Рины по виду в ленте и тексту; напоминание о плане и прочее — null (не выключаются этим списком).
 *  Прежние письма о дожде в «other» узнаются по ☂ в начале. */
export function letterOf(kind: NoticeKind | string | undefined, text = ""): LetterKind | null {
  if (kind === "weather") return "rain";
  if (kind === "other" || !kind) return /^\s*☂/.test(text) ? "rain" : null;
  return kind !== "plan" && isLetter(kind) ? kind : null;
}

/** users.letters → режимы видов, записанных там (остальные — on). Незнакомое молча пропускается. */
export function parseLetters(raw: string | undefined): Partial<Record<LetterKind, LetterMode>> {
  const out: Partial<Record<LetterKind, LetterMode>> = {};
  for (const part of String(raw ?? "").split(",")) {
    const [k, m] = part.trim().split(":");
    if (k && isLetter(k) && (m === "off" || (m === "week" && WEEKLY.includes(k)))) out[k] = m;
  }
  return out;
}

type LetterUser = Pick<User, "letters" | "game_alerts" | "weather_morning">;

/** Режим каждого вида у человека. */
export function lettersOf(u: LetterUser): Record<LetterKind, LetterMode> {
  const set = parseLetters(u.letters);
  const out = {} as Record<LetterKind, LetterMode>;
  for (const k of LETTERS) out[k] = set[k] ?? "on";
  out.game = !u.game_alerts ? "off" : set.game === "week" ? "week" : "on";
  out.rain = u.weather_morning ? "on" : "off";
  return out;
}

/** Поля users, которые надо записать, чтобы вид k стал режимом mode (week там, где его нет, — on). */
export function letterPatch(u: LetterUser, k: LetterKind, mode: LetterMode): Partial<LetterUser> {
  const m: LetterMode = mode === "week" && !WEEKLY.includes(k) ? "on" : mode;
  if (k === "rain") return { weather_morning: m === "off" ? 0 : 1 };
  const set = parseLetters(u.letters);
  delete set[k];
  const patch: Partial<LetterUser> = {};
  if (k === "game") {
    patch.game_alerts = m === "off" ? 0 : 1;
    if (m === "week") set.game = "week";
  } else if (m !== "on") set[k] = m;
  patch.letters = LETTERS.filter((x) => set[x]).map((x) => `${x}:${set[x]}`).join(",");
  return patch;
}

/** Можно ли сейчас прислать письмо вида k: выключено — нет; раз в неделю — если за 7 дней такого не было. null (план, прочее) — да. */
export async function letterAllowed(store: Pick<Store, "lastNoticeAt">, u: LetterUser & Pick<User, "id">, k: LetterKind | null, now = new Date()): Promise<boolean> {
  if (!k) return true;
  const mode = lettersOf(u)[k];
  if (mode === "off") return false;
  if (mode === "on") return true;
  const last = await store.lastNoticeAt(u.id, k);
  return !last || now.getTime() - Date.parse(last) >= WEEK_MS;
}

// --- кнопка «Реже такое» (Telegram, push, облачко виджета) ---
// less:<вид>              — Telegram и виджет: показать выбор (ничего не меняет);
// less:<вид>:off|week     — выбор; ставит именно его (не переключает): старая кнопка не перевернёт выбор, сделанный на сайте;
// less:<вид>:u:<было>:<стало> — «Отменить»: вернуть «было», только если сейчас ещё «стало» (поменяли где-то ещё — не трогаем);
// less:<вид>:back         — Telegram: убрать выбор, вернуть «Реже такое».
export const LESS = /^less:([a-z]+)(?::(off|week|back|u:(on|week|off):(on|week|off)))?$/;

export const lessButton = (k: LetterKind): Button => ({ text: "🔕 Реже такое", data: `less:${k}` });
/** Выбор после «Реже такое»: «Не присылать» и, где имеет смысл, «Раз в неделю». */
export const lessChoices = (k: LetterKind): Button[] => [
  { text: "🔕 Не присылать", data: `less:${k}:off` },
  ...(WEEKLY.includes(k) ? [{ text: "Раз в неделю", data: `less:${k}:week` }] : []),
];

const capital = (s: string) => s.replace(/^([«]?)(\S)/, (_m, q: string, c: string) => q + c.toUpperCase());
/** Что сейчас с видом — словами, без обращения на ты или вы (характер тут не нужен). */
export const modeText = (k: LetterKind, m: LetterMode) =>
  m === "off" ? `${capital(LETTER_NAMES[k])} больше не присылаю.`
  : m === "week" ? `${capital(LETTER_NAMES[k])} присылаю не чаще раза в неделю.`
  : `${capital(LETTER_NAMES[k])} присылаю как обычно.`;
const WHERE = "Поменять можно в «Рина → Персонализация» на сайте.";

export interface LessReply {
  text: string;
  /** Кнопки после ответа: выбор (шаг less:<вид>) или «↩ Отменить». */
  buttons?: Button[];
  /** Что-то поменялось (сайт и виджет перечитают). */
  changed?: boolean;
}

/** Кнопка less:… — одна для Telegram, push и виджета (api/buttons.ts runButton, api/settings.ts /api/letters/less, bot.ts). */
export async function runLess(store: Pick<Store, "user" | "updateUser" | "kvSet">, u: Pick<User, "id">, data: string): Promise<LessReply> {
  const m = LESS.exec(data);
  if (!m || !isLetter(m[1])) throw new Error("неизвестная кнопка");
  const k = m[1];
  const me = await store.user(u.id);
  if (!me) throw new Error("нет пользователя");
  const now = lettersOf(me)[k];
  if (!m[2] || m[2] === "back") return { text: `${capital(LETTER_NAMES[k])}: как реже?`, buttons: lessChoices(k) };
  const set = async (mode: LetterMode) => {
    await store.updateUser(me.id, letterPatch(me, k, mode));
    if (k === "rain") await store.kvSet(`wxmorning:${me.id}`, "1");
    bumpSync(me.id);
  };
  if (m[3]) {
    const was = m[3] as LetterMode, to = m[4] as LetterMode;
    // «Отменить» со старого сообщения: вид уже поменяли где-то ещё — не перезаписываем.
    if (now !== to) return { text: `Уже поменяли в другом месте. ${modeText(k, now)}` };
    if (was === now) return { text: modeText(k, now) };
    await set(was);
    return { text: `Вернула как было. ${modeText(k, was)}`, changed: true };
  }
  const want = m[2] as LetterMode;
  if (want === "week" && !WEEKLY.includes(k)) throw new Error("неизвестная кнопка");
  if (now === want) return { text: `Так и есть: ${modeText(k, now).replace(/^./, (c) => c.toLowerCase())} ${WHERE}` };
  await set(want);
  return {
    text: `Хорошо. ${modeText(k, want)} ${WHERE}`,
    buttons: [{ text: "↩ Отменить", data: `less:${k}:u:${now}:${want}` }],
    changed: true,
  };
}
