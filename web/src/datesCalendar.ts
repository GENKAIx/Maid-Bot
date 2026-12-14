import { dateGroups } from "./dates";
import { addDays, todayKey } from "./format";
import type { DateItem } from "./types";

// Выбор по id следует за датой при переносе с другого устройства. Месяц можно перелистнуть и на пустой.
export type DateFocus = { id: number } | { month: string } | null;

/** При обновлении меняется и отсчёт дней. Сам по себе он не должен прерывать правку. */
export function dateChanged(original: DateItem, current?: DateItem) {
  return !current || current.title !== original.title || current.type !== original.type ||
    current.date_iso !== original.date_iso || current.yearly !== original.yearly;
}

/** У ежегодных дат date_iso содержит исходный год. И день на сетке, и «сегодня» берём из ближайшего
 *  наступления на сервере, чтобы они совпадали с «через N дней» даже в другом часовом поясе. */
export function datesCalendar(dates: DateItem[], focus: DateFocus) {
  const today = dates.length ? addDays(dates[0].on, -dates[0].inDays) : todayKey();
  const { soon, months } = dateGroups(dates, Number(today.slice(0, 4)));
  const ordered = [...soon, ...months.flatMap((m) => m.items)];
  const byDay = new Map<string, DateItem[]>();
  for (const item of ordered) {
    const sameDay = byDay.get(item.on);
    if (sameDay) sameDay.push(item);
    else byDay.set(item.on, [item]);
  }
  const firstMonth = today.slice(0, 7);
  const lastMonth = ordered.at(-1)?.on.slice(0, 7) ?? firstMonth;
  const picked = focus && "id" in focus ? dates.find((x) => x.id === focus.id) : null;
  const month = focus && "month" in focus && focus.month >= firstMonth && focus.month <= lastMonth
    ? focus.month : (picked ?? ordered[0])?.on.slice(0, 7) ?? firstMonth;
  const selected = picked?.on ?? ordered.find((x) => x.on.startsWith(month))?.on;
  return { today, soon, months, byDay, month, firstMonth, lastMonth, selected };
}
