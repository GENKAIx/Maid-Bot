// Даты, длительности, названия разделов — то же, что показывает бот.

export const MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
export const MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
export const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const WD = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];

export const SECTIONS: Record<string, string> = {
  notes: "Заметки", sleep: "Сон", food: "Еда", sport: "Спорт", health: "Здоровье", hobby: "Хобби", mood: "Настроение",
  summary: "Итог", tags: "Теги", pc: "Компьютер", games: "Игры",
};
export const SECTION_ORDER = ["summary", "sleep", "sport", "food", "health", "mood", "hobby", "notes", "tags"];
export const HEALTH_TOPICS: Record<string, string> = {
  pressure: "Давление", heart: "Сердце", head: "Голова", stomach: "Живот", teeth: "Зубы", skin: "Кожа",
  meds: "Таблетки", doctor: "Врачи", cold: "Простуда", injury: "Травмы", back: "Спина", eyes: "Глаза",
  allergy: "Аллергия", weight: "Вес", sleep: "Сон", other: "Другое",
};

export function parts(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  return { y, m, d, date: new Date(y, m - 1, d) };
}
/** «8 ноября, суббота» */
export function humanDay(key: string, withYear = false) {
  const { y, m, d, date } = parts(key);
  return `${d} ${MONTHS_GEN[m - 1]}${withYear ? ` ${y}` : ""}, ${WD[date.getDay()]}`;
}
/** «8 ноя» */
export function shortDay(key: string) {
  const { m, d } = parts(key);
  return `${d} ${MONTHS_GEN[m - 1].slice(0, 3)}`;
}
export function todayKey(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function addDays(key: string, n: number) {
  const { date } = parts(key);
  date.setDate(date.getDate() + n);
  return todayKey(date);
}
export function addMonths(month: string, n: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
export function daysInMonth(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m, 0).getDate();
}
/** Дни месяца сеткой по неделям, начиная с понедельника; null — пустая клетка. */
export function monthGrid(month: string): (string | null)[] {
  const [y, m] = month.split("-").map(Number);
  const first = new Date(y, m - 1, 1).getDay() || 7;
  const cells: (string | null)[] = Array(first - 1).fill(null);
  for (let d = 1; d <= daysInMonth(month); d++) cells.push(`${month}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7) cells.push(null);
  return cells;
}
export function monthTitle(month: string) {
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}
/** Слово по числу: plural(3, "задача", "задачи", "задач") → «задачи». Одно на сайт (ревью К-05); то же у сервера
 *  (server/src/format.ts) и программы на ПК (desktop/renderer/common.js) — сверка web/test/same-rules.test.ts. */
export function plural(n: number, one: string, few: string, many: string): string {
  const m = n % 10, h = n % 100;
  return m === 1 && h !== 11 ? one : m >= 2 && m <= 4 && (h < 12 || h > 14) ? few : many;
}
/** Минуты от полуночи → «ЧЧ:ММ»: округляется до минуты, вне суток — по кругу (1500 → «01:00», −10 → «23:50»). */
export function hhmm(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
/** Минуты → «40 мин», «1 ч 5 мин», «2 ч», «0 мин» (знак не пишется). Так же — durText виджета (common.js). */
export function durText(min: number): string {
  const m = Math.round(Math.abs(min)), h = Math.floor(m / 60), x = m % 60;
  return h ? `${h} ч${x ? ` ${x} мин` : ""}` : `${x} мин`;
}
/** Секунды → как durText. */
export const dur = (sec: number) => durText(sec / 60);
export function dateWhen(inDays: number) {
  return inDays === 0 ? "сегодня" : inDays === 1 ? "завтра" : inDays === 2 ? "послезавтра" : `через ${inDays} дн.`;
}
export function money(n: number, cur: string) {
  const s = Math.round(n).toLocaleString("ru-RU");
  return `${s} ${cur === "RUB" ? "₽" : cur === "USD" ? "$" : cur === "EUR" ? "€" : cur}`;
}
/** Ответ бота приходит в HTML Telegram — оставляем только текст. */
export function plainReply(s: string) {
  return s.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
export function metricText(m: { value: number; unit: string }) {
  const v = Number.isInteger(m.value) ? m.value.toLocaleString("ru-RU") : m.value.toLocaleString("ru-RU", { maximumFractionDigits: 1 });
  return m.unit.startsWith("/") ? `${v}${m.unit}` : `${v} ${m.unit}`.trim();
}
