import { addDays, addMonths, daysInMonth, humanDay, monthTitle, parts, shortDay } from "./format";

// Статистика (Stats.tsx): периоды, столбики периода (statBuckets — и у «Денег», moneyview.ts) и круг суток «за ПК / из них игры / не за ПК».

export type Range = "day" | "week" | "month" | "quarter" | "year";
/** Периоды статистики; стрелки листают на длину периода, «Месяц» — календарный, листается целыми месяцами (statStep).
 *  days у «Месяца» не используется. Открывается на STAT_DEFAULT. */
export const STAT_RANGES: { id: Range; title: string; days: number; group: "day" | "week" | "month" }[] = [
  { id: "day", title: "День", days: 1, group: "day" },
  { id: "week", title: "Неделя", days: 7, group: "day" },
  { id: "month", title: "Месяц", days: 30, group: "day" },
  { id: "quarter", title: "3 месяца", days: 91, group: "week" },
  { id: "year", title: "Год", days: 365, group: "month" },
];

/** С какого периода открывается статистика (до 17.11.2026 — «День»). */
export const STAT_DEFAULT: Range = "month";

/** Окно периода по дню end («ГГГГ-ММ-ДД»): from–to — дни на оси, last — последний показанный день (дальше — будущее).
 *  «Месяц» — календарный месяц дня end, с 1-го по последнее число; у текущего last — сегодня (с 30.11.2026; до того —
 *  последние 30 дней, кончающиеся end). Остальные периоды кончаются днём end. */
export function statWindow(range: Range, end: string, today: string) {
  if (range === "month") {
    const to = `${end.slice(0, 7)}-${daysInMonth(end.slice(0, 7))}`;
    return { from: `${end.slice(0, 7)}-01`, to, last: to < today ? to : today };
  }
  const r = STAT_RANGES.find((x) => x.id === range)!;
  return { from: addDays(end, -(r.days - 1)), to: end, last: end };
}

/** Последний день месяца month («ГГГГ-ММ»), но не позже сегодня — так хранится показанный «Месяц». */
function monthEnd(month: string, today: string) {
  const d = `${month}-${daysInMonth(month)}`;
  return d < today ? d : today;
}

/** ‹ › (dir −1 / 1): «Месяц» — на календарный месяц, остальные — на длину периода. */
export function statStep(range: Range, end: string, dir: -1 | 1, today: string) {
  if (range === "month") return monthEnd(addMonths(end.slice(0, 7), dir), today);
  return addDays(end, dir * STAT_RANGES.find((x) => x.id === range)!.days);
}

/** День end после щелчка по периоду range (был prev; end — последний показанный день, last у statWindow): тот же период —
 *  к сегодня, как до 30.11.2026; другой — показанный день остаётся (не позже сегодня); в «Месяц» — месяц этого дня;
 *  из «Месяца» неделя — та, что кончается его последним показанным днём. */
export function statSwitch(prev: Range, range: Range, end: string, today: string) {
  if (prev === range) return today;
  const d = end < today ? end : today;
  return range === "month" ? monthEnd(d.slice(0, 7), today) : d;
}

/** Столбик периода: день, неделя (key — её понедельник) или месяц (key — «ГГГГ-ММ»); days — дни периода в нём;
 *  future — все его дни позже last (у текущего «Месяца» — дни после сегодня): пустое место без данных. */
export interface StatBucket { key: string; label: string; title: string; days: string[]; future: boolean }

/** Дни с from по to (строки «ГГГГ-ММ-ДД», местный календарь) столбиками: по дням, неделям с понедельника или месяцам;
 *  крайние недели и месяцы бывают неполными. */
export function statBuckets(from: string, to: string, group: "day" | "week" | "month", last = to): StatBucket[] {
  const out: StatBucket[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const key = group === "day" ? d : group === "month" ? d.slice(0, 7) : addDays(d, -((parts(d).date.getDay() + 6) % 7));
    let b = out[out.length - 1];
    if (!b || b.key !== key) {
      b = {
        key,
        label: group === "day" ? String(Number(d.slice(-2))) : group === "month" ? monthTitle(key).slice(0, 3) : shortDay(key),
        title: group === "day" ? humanDay(d) : group === "month" ? monthTitle(key) : `неделя с ${shortDay(key)}`,
        days: [],
        future: d > last,
      };
      out.push(b);
    }
    b.days.push(d);
  }
  return out;
}

/** Одно правило «Обзора» для всех разделов: день считается, только если он не позже last (последнего показанного дня,
 *  у текущего месяца — сегодня). Запрос идёт за весь календарный месяц, поэтому данные с будущей датой (запись денег
 *  «завтра заплачу за квартиру», импорт) приходят, но не попадают ни в числа, ни в списки, ни в графики. */
const shownDay = (d: string, last: string) => d <= last;

/** Дни столбиков bs до last включительно: по ним средние, суммы, «N дн. с данными», сон и оценки — дни текущего месяца
 *  после сегодня не считаются, даже если за них есть данные. У будущего столбика — пусто. */
export function statDays(bs: StatBucket[], last: string) {
  return bs.flatMap((b) => b.days).filter((d) => shownDay(d, last));
}

/** Строки данных (деньги, трекер, показатели) за дни до last включительно — то же правило, что statDays (с 30.11.2026:
 *  до того будущие записи денег попадали в итоги, прогноз, категории и записи текущего месяца). */
export function statRows<T extends { day_key: string }>(rows: T[], last: string): T[] {
  return rows.filter((r) => shownDay(r.day_key, last));
}

/** Столбики «Других показателей» (Stats.tsx OtherMetrics): среднее показателя key по дням столбика до last (statDays);
 *  у будущего столбика — ноль и пустое место. */
export function metricBars(metrics: { day_key: string; key: string; value: number }[], key: string, bs: StatBucket[], last: string) {
  return bs.map((b) => {
    const vals = statDays([b], last).map((d) => metrics.find((m) => m.key === key && m.day_key === d)?.value).filter((v): v is number => v !== undefined);
    return { label: b.label, title: b.title, future: b.future, value: vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0 };
  });
}

/** Подписи оси столбиков (одни на все графики, charts.tsx): обычные — с первого столбика через шаг (не больше 10);
 *  mark — сегодняшний столбик (−1 — нет): его подпись видна всегда; при шаге больше 1 обычная вплотную к ней прячется,
 *  кроме первой (подписан каждый столбик — видны все). */
export function barLabels(labels: string[], mark: number) {
  const step = Math.max(1, Math.ceil(labels.length / 10));
  return labels.map((l, i) => (i === mark || (i % step === 0 && (step === 1 || i === 0 || Math.abs(i - mark) !== 1)) ? l : ""));
}

export const DAY_SEC = 86400;
/** Доли суток в секундах: игры, остальное время за ПК, не за ПК; вместе — ровно сутки. За ПК не меньше игр
 *  (в днях прежнего трекера игры бывали дольше «за ПК») и не больше суток. */
export function dayParts(pc: number, games: number) {
  const g = Math.min(Math.max(0, games), DAY_SEC);
  const p = Math.min(Math.max(pc, g), DAY_SEC);
  return { pc: p, games: g, pcRest: p - g, off: DAY_SEC - p };
}
