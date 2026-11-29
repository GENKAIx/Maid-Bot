import { daysInMonth } from "./format";
import { daysText } from "./habitpanel";
import { statBuckets, statRows, statWindow, type Range } from "./pcday";
import type { MoneyRow } from "./types";

// «Обзор → Деньги» без React: цвет категории, прогноз до конца месяца, записи по дням (ревью 18.11.2026); с 29.11.2026 —
// общий период статистики: окно периода, столбики трат по дням / неделям / месяцам (statBuckets, как у остальных разделов).

export const OTHER_COLOR = "#9aa0aa";

/** Цвета частых категорий: один и тот же в столбиках, в списке категорий и в записях. Красного нет — он для перерасхода. */
const KNOWN: Record<string, string> = {
  продукты: "#8b6cf0",
  дом: "#2fa86e",
  кафе: "#e98a2e",
  транспорт: "#3d8fe0",
  развлечения: "#e86aa8",
  подписки: "#d9a92c",
  еда: "#c9733f",
  связь: "#2bb3b1",
  здоровье: "#6fbf4a",
  одежда: "#b072d6",
  игры: "#5b6fd8",
  обучение: "#3fa0a8",
  подарки: "#d6609b",
  долг: "#8a7a6a",
  перевод: "#7a8aa0",
  заказ: "#a88b3c",
  другое: OTHER_COLOR,
};
const SPARE = ["#5aa36b", "#c78a55", "#6a8fd0", "#a46fc0", "#3e9e9a", "#b8913a", "#d07a8f", "#7f9a45"];

export function catKey(category: string) {
  return category.trim().toLowerCase() || "другое";
}

export function catColor(category: string) {
  const k = catKey(category);
  if (KNOWN[k]) return KNOWN[k];
  let h = 0;
  for (const ch of k) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return SPARE[h % SPARE.length];
}

/** Окно периода статистики (statWindow): from–to, last; прогноз до конца месяца (month) — у «Месяца» текущего календарного
 *  месяца всегда, у прошлого — нет (там итог). До 30.11.2026 «Месяц» был последними 30 днями, и прогноз появлялся,
 *  только когда окно совпадало с текущим месяцем. */
export function moneyWindow(range: Range, end: string, today: string) {
  const w = statWindow(range, end, today);
  return { ...w, month: range === "month" && w.from.slice(0, 7) === today.slice(0, 7) ? today.slice(0, 7) : null };
}

/** Сумма со знаком для итога: «+1 500 ₽», «−2 808 ₽»; ноль — без знака. */
export function signed(v: number, fmt: (v: number) => string) {
  return v > 0 ? `+${fmt(v)}` : v < 0 ? `−${fmt(-v)}` : fmt(0);
}

/** Расходы по категориям (catKey): [категория, сумма], крупные первыми. */
export function catTotals(rows: MoneyRow[]): [string, number][] {
  const cats = new Map<string, number>();
  for (const r of rows) if (r.kind === "expense") cats.set(catKey(r.category), (cats.get(catKey(r.category)) ?? 0) + r.amount);
  return [...cats.entries()].sort((a, b) => b[1] - a[1]);
}

/** Столбики трат периода from–to: на день, неделю или месяц (statBuckets), каждый — из категорий (крупные первыми);
 *  подпись — число дня, как у остальных разделов, сегодняшний выделен (mark; до 30.11.2026 было «сегодня, N» и вылезало
 *  за рамку). Деньги в столбике — сумма, поэтому у неполной
 *  крайней недели или месяца в подсказке — сколько в нём дней («Ноябрь 2025 · 1 день из 30»). Доходы и траты вне периода
 *  не считаются; дни после last (у текущего месяца — после сегодня) — future: пустые места. */
export function spendBars(rows: MoneyRow[], from: string, to: string, group: "day" | "week" | "month", today: string, last = to) {
  const spent = rows.filter((r) => r.kind === "expense" && r.day_key >= from && r.day_key <= to);
  const order = catTotals(spent).map(([k]) => k);
  return statBuckets(from, to, group, last).map((b) => {
    const mine = spent.filter((r) => b.days.includes(r.day_key));
    const full = group === "week" ? 7 : group === "month" ? daysInMonth(b.key) : 1;
    return {
      label: b.label, mark: group === "day" && b.key === today, future: b.future,
      title: b.days.length < full ? `${b.title} · ${daysText(b.days.length)} из ${full}` : b.title,
      parts: order.map((key) => ({ key, color: catColor(key), value: mine.filter((r) => catKey(r.category) === key).reduce((s, r) => s + r.amount, 0) })),
    };
  });
}

/** Заголовок столбиков трат по группе периода. */
export function spendTitle(group: "day" | "week" | "month") {
  return group === "day" ? "Расходы по дням" : group === "week" ? "Расходы по неделям" : "Расходы по месяцам";
}

/** Прогноз расходов текущего месяца при нынешнем темпе: траты с 1-го по сегодня (statRows — записи с будущей датой не
 *  считаются; трат ещё нет — ноль), делённые на прошедшие дни; для прошлых и будущих месяцев — null. */
export function monthForecast(rows: MoneyRow[], month: string, today: string) {
  if (today.slice(0, 7) !== month) return null;
  const spent = statRows(rows, today).filter((r) => r.kind === "expense" && r.day_key.startsWith(month)).reduce((s, r) => s + r.amount, 0);
  const day = Number(today.slice(8, 10));
  const perDay = spent / day;
  return { today: day, perDay, total: perDay * daysInMonth(month) };
}

/** Всё, что показывает «Деньги» (Money.tsx), из загруженных строк периода: только дни до last (statRows — у текущего месяца
 *  до сегодня, запрос же идёт за весь месяц), валюта cur (нет такой — первая), выбранная категория pick (пропала — выбора
 *  нет). Доходы, расходы, «По категориям», «Записи» и прогноз month (moneyWindow) — по одним и тем же строкам. */
export function moneyTotals(rows: MoneyRow[], o: { last: string; today: string; month: string | null; cur: string; pick: string | null }) {
  const past = statRows(rows, o.last);
  const currencies = [...new Set(past.map((r) => r.currency))];
  const c = currencies.includes(o.cur) ? o.cur : currencies[0] ?? "RUB";
  const mine = past.filter((r) => r.currency === c);
  const spent = mine.filter((r) => r.kind === "expense");
  const income = mine.filter((r) => r.kind === "income").reduce((s, r) => s + r.amount, 0);
  const expense = spent.reduce((s, r) => s + r.amount, 0);
  const order = catTotals(spent);
  const cats = new Map(order);
  const sel = o.pick && cats.has(o.pick) ? o.pick : null;
  const shown = sel ? spent.filter((r) => catKey(r.category) === sel) : mine;
  const shownExpense = sel ? cats.get(sel) ?? 0 : expense;
  const forecast = o.month ? monthForecast(mine.filter((r) => !sel || catKey(r.category) === sel), o.month, o.today) : null;
  return { currencies, c, mine, spent, income, expense, order, sel, shown, shownExpense, forecast };
}

/** Записи по дням: свежий день сверху, внутри — последняя запись сверху; total — доходы минус расходы. */
export function dayGroups(rows: MoneyRow[]) {
  const sorted = [...rows].sort((a, b) => b.day_key.localeCompare(a.day_key) || b.id - a.id);
  const out: { day: string; total: number; rows: MoneyRow[] }[] = [];
  for (const r of sorted) {
    let g = out[out.length - 1];
    if (!g || g.day !== r.day_key) out.push((g = { day: r.day_key, total: 0, rows: [] }));
    g.rows.push(r);
    g.total += r.kind === "income" ? r.amount : -r.amount;
  }
  return out;
}
