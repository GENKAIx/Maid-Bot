import { dayLong, toMin } from "./weekgrid";
import { durText, hhmm, todayKey } from "./format";
import type { EventRow } from "./types";

/** Устройство и профиль могут быть в разных поясах. Со старым сервером остаются местные часы. */
export function dayClock(now: Date, tz?: string) {
  if (tz) {
    try {
      const f = new Intl.DateTimeFormat("sv-SE", {
        timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      });
      const fields = Object.fromEntries(f.formatToParts(now).map(({ type, value }) => [type, value]));
      return { day: `${fields.year}-${fields.month}-${fields.day}`, minute: +fields.hour * 60 + +fields.minute };
    } catch { /* Пояс ещё неизвестен этому браузеру. */ }
  }
  return { day: todayKey(now), minute: now.getHours() * 60 + now.getMinutes() };
}

export function dayTitle(day: string) {
  const [weekday, date] = dayLong(day).split(", ");
  return { weekday: weekday[0].toUpperCase() + weekday.slice(1), date };
}

export const live = (event: EventRow) => event.status === "active";
export type DaySlot = { event: EventRow; start: number; end: number | null };

/** Начало вчерашнего плана отрицательно. Не подставляем длительность, если указан только час начала. */
export function dayLine(events: EventRow[], now: number, overnight: EventRow[] = []) {
  const timed: DaySlot[] = [], untimed: EventRow[] = [];
  for (const event of events.filter(live)) {
    const start = toMin(event.time), end = toMin(event.end_time);
    if (start === null) untimed.push(event);
    else timed.push({ event, start, end: end !== null && end <= start ? end + 1440 : end });
  }
  for (const event of overnight.filter(live)) {
    const start = toMin(event.time), end = toMin(event.end_time);
    if (start !== null && end !== null && end > now && end <= start) timed.push({ event, start: start - 1440, end });
  }
  timed.sort((a, b) => a.start - b.start);
  const past: DaySlot[] = [], current: DaySlot[] = [], future: DaySlot[] = [];
  for (const item of timed) {
    if (item.start > now) future.push(item);
    else if (item.end !== null ? now < item.end : now === item.start) current.push(item);
    else past.push(item);
  }
  const next = future[0];
  const gap = !current.length && next ? next.start - now : null;
  const caption = current.length ? `Сейчас · ${current[0].event.title}${current.length > 1 ? ` и ещё ${current.length - 1}` : ""}`
    : next ? `Через ${durText(next.start - now)} · ${next.event.title}` : "";
  return { past, current, future, untimed, gap, caption };
}

export function slotInfo({ start, end }: DaySlot) {
  if (start < 0 && end !== null) return `Со вчера до ${hhmm(end)}`;
  return end === null ? "" : durText(end - start);
}
