import { addDays, MONTHS_GEN, shortDay, todayKey } from "./format";

// Корзина (screens/Trash.tsx, 27.11.2026 — дизайн v2): сколько записи ещё лежать, подпись «удалится через N дней»,
// полоска срока и самая срочная запись для строки Рины. Сервер держит удалённое TRASH_DAYS дней, считая от времени удаления.

const DAY = 86_400_000;

/** «день / дня / дней» по числу. */
export function daysWord(n: number) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a >= 11 && a <= 14) return "дней";
  if (b === 1) return "день";
  if (b >= 2 && b <= 4) return "дня";
  return "дней";
}

/** Сколько ещё пролежит: целые дни вверх (не меньше 1) и доля оставшегося срока 0…1 для полоски. Без даты — null. */
export function trashLeft(iso: string | null, days: number, now = Date.now()): { n: number; part: number } | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime() + days * DAY - now;
  return { n: Math.max(1, Math.ceil(ms / DAY)), part: days > 0 ? Math.min(1, Math.max(0, ms / (days * DAY))) : 0 };
}

/** Подпись срока: «удалится в течение суток», «удалится завтра», «удалится через 12 дней». */
export function leftText(n: number) {
  if (n <= 1) return "удалится в течение суток";
  if (n === 2) return "удалится завтра";
  return `удалится через ${n} ${daysWord(n)}`;
}

/** Меньше 3 дней до исчезновения — пора предупредить (красная полоска, строка Рины). */
export const soon = (n: number) => n <= 3;

/** Когда удалено: «сегодня 14:05», «вчера», «8 ноя». */
export function deletedWhen(iso: string | null, now = new Date()) {
  if (!iso) return "";
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(now) - day(d)) / DAY);
  if (ago === 0) return `сегодня ${d.toTimeString().slice(0, 5)}`;
  if (ago === 1) return "вчера";
  return shortDay(todayKey(d));
}

/** Самая срочная запись (меньше всего осталось), если ей осталось не больше 3 дней, — для строки Рины. */
export function soonest<T extends { title: string; at: string | null }>(items: T[], days: number, now = Date.now()): (T & { n: number }) | null {
  let best: (T & { n: number }) | null = null;
  for (const x of items) {
    const l = trashLeft(x.at, days, now);
    if (l && soon(l.n) && (!best || new Date(x.at!).getTime() < new Date(best.at!).getTime())) best = { ...x, n: l.n };
  }
  return best;
}

export type TrashKind = "task" | "event" | "note" | "date" | "habit" | "habitGroup";
type BinRecord = { kind: TrashKind; id: number; at: string | null };

/** Номера у разных разделов могут совпасть. Повторно удалённое в старый выбор не попадает. */
export const trashKey = (x: BinRecord) => `${x.kind}:${x.id}:${x.at}`;

/** Время хранения сервер считает ровно по 24 часа, а заголовки — дни по местному календарю. */
export function trashDays<T extends BinRecord>(items: T[], days: number, now: number, onlySoon: boolean) {
  const today = todayKey(new Date(now)), tomorrow = addDays(today, 1);
  const groups = new Map<string, { day: string; label: string; urgent: boolean; rows: T[] }>();
  const sorted = items.map(x => ({ x, expiry: x.at ? Date.parse(x.at) + days * DAY : NaN }))
    .filter(({ expiry }) => Number.isFinite(expiry) && expiry >= now).sort((a, b) => a.expiry - b.expiry);
  let urgentCount = 0;
  for (const { x, expiry } of sorted) {
    const urgent = soon(Math.ceil((expiry - now) / DAY));
    if (urgent) urgentCount++;
    if (onlySoon && !urgent) continue;
    const date = new Date(expiry), day = todayKey(date);
    if (!groups.has(day)) {
      const prefix = day === today ? "Сегодня, " : day === tomorrow ? "Завтра, " : "";
      const label = `${prefix}${date.getDate()} ${MONTHS_GEN[date.getMonth()]}`;
      groups.set(day, { day, label, urgent, rows: [] });
    }
    groups.get(day)!.rows.push(x);
  }
  return { total: sorted.length, urgentCount, groups: [...groups.values()] };
}
export type Purge = { all: true } | { tasks: number[] } | { events: number[] } | { notes: number[] } | { dates: number[] } | { habits: number[] } | { habit_groups: number[] };
/** Тело POST /api/trash/purge — «удалить навсегда» одну запись. */
export function purgeBody(kind: TrashKind, id: number): Purge {
  if (kind === "habitGroup") return { habit_groups: [id] };
  return kind === "task" ? { tasks: [id] } : kind === "note" ? { notes: [id] } : kind === "date" ? { dates: [id] } : kind === "habit" ? { habits: [id] } : { events: [id] };
}
/** «Вернуть»: куда и что слать. Задача и заметка — снова open, план, дата и привычка — снова active (привычка — со всеми отметками).
 *  Группа привычек (шаг 60) — POST /api/habit-groups/:id {status:"active"}: возвращаются состав (привычки, что живы и всё ещё
 *  без группы), порядок и настройки. */
export function restoreCall(kind: TrashKind, id: number): { url: string; body: { status: "open" | "active" } } {
  if (kind === "habitGroup") return { url: `/api/habit-groups/${id}`, body: { status: "active" } };
  const base = kind === "task" ? "tasks" : kind === "note" ? "notes" : kind === "date" ? "dates" : kind === "habit" ? "habits" : "events";
  return { url: `/api/${base}/${id}`, body: { status: kind === "task" || kind === "note" ? "open" : "active" } };
}

/** Подпись удалённой группы привычек: «группа привычек · 4 привычки»; пустая — без числа. */
export function trashGroupSub(habits: number): string {
  const a = Math.abs(habits) % 100, b = a % 10;
  const word = a >= 11 && a <= 14 ? "привычек" : b === 1 ? "привычка" : b >= 2 && b <= 4 ? "привычки" : "привычек";
  return habits > 0 ? `группа привычек · ${habits} ${word}` : "группа привычек · пустая";
}

/** Строка Рины про самую срочную запись. */
export function soonestText(n: number) {
  return n <= 1 ? "сотрётся уже в течение суток" : n === 2 ? "сотрётся уже завтра" : `сотрётся через ${n} ${daysWord(n)}`;
}
