import { useEffect, useState } from "react";
import { get } from "../api";
import { Shares, StackedBars } from "../charts";
import { Card, Chip, Empty, Spinner } from "../components";
import { addDays, humanDay, money, todayKey } from "../format";
import { catColor, catKey, catTotals, dayGroups, moneyWindow, monthForecast, spendBars, spendTitle } from "../moneyview";
import { STAT_RANGES, type Range } from "../pcday";
import type { MoneyRow } from "../types";

// «Обзор → Деньги» — раздел статистики (Stats.tsx), с 29.11.2026 с общим периодом и общими ‹ ›: доходы и расходы по валютам,
// расходы столбиками из категорий — по дням (неделя, месяц), по неделям (3 месяца), по месяцам (год), у дня столбиков нет;
// прогноз до конца месяца — только у «Месяца», который кончается сегодня; категории (щелчок — показать только её), записи
// по дням. У категории везде один цвет (moneyview.ts).

export function Money({ range, end, version }: { range: Range; end: string; version: number }) {
  const today = todayKey();
  const [rows, setRows] = useState<MoneyRow[] | null>(null);
  const [cur, setCur] = useState("");
  const [pick, setPick] = useState<string | null>(null);
  const [error, setError] = useState("");

  const { from, to, load, month } = moneyWindow(range, end, today);
  const group = STAT_RANGES.find((r) => r.id === range)!.group;

  useEffect(() => {
    let alive = true;
    setRows(null);
    get<{ rows: MoneyRow[] }>(`/api/money?from=${load}&to=${to}`).then((r) => alive && setRows(r.rows)).catch((e) => alive && setError((e as Error).message));
    return () => { alive = false; };
  }, [load, to, version]);

  if (error) return <Empty>Нет связи: {error}</Empty>;
  if (!rows) return <Spinner />;

  // load бывает раньше from (начало месяца — для прогноза); на экране только сам период.
  const inPeriod = rows.filter((r) => r.day_key >= from && r.day_key <= to);
  const currencies = [...new Set(inPeriod.map((r) => r.currency))];
  const c = currencies.includes(cur) ? cur : currencies[0] ?? "RUB";
  const mine = inPeriod.filter((r) => r.currency === c);
  const spent = mine.filter((r) => r.kind === "expense");
  const income = mine.filter((r) => r.kind === "income").reduce((s, r) => s + r.amount, 0);
  const expense = spent.reduce((s, r) => s + r.amount, 0);
  const fmt = (v: number) => money(v, c);

  const order = catTotals(spent);
  const cats = new Map(order);
  const shares = order.map(([label, value]) => ({ label, value, color: catColor(label) }));
  // Выбранная категория пропала (другой период или валюта) — выбора нет.
  const sel = pick && cats.has(pick) ? pick : null;
  const shown = sel ? spent.filter((r) => catKey(r.category) === sel) : mine;
  const shownExpense = sel ? cats.get(sel) ?? 0 : expense;

  const forecast = month ? monthForecast(rows.filter((r) => r.currency === c && (!sel || catKey(r.category) === sel)), month, today) : null;
  const bars = range === "day" ? [] : spendBars(spent, from, to, group, today);

  const groups = dayGroups(shown);
  let left = 100;
  const dayTitle = (d: string) => d === today ? "Сегодня" : d === addDays(today, -1) ? "Вчера" : humanDay(d);

  return (
    <>
      <div className="totals reveal">
        <div className="total good"><span className="muted small">Доходы</span><b>{fmt(income)}</b></div>
        <div className="total bad"><span className="muted small">{sel ? `Расходы · ${sel}` : "Расходы"}</span><b>{fmt(shownExpense)}</b></div>
        {forecast
          ? <div className="total warn"><span className="muted small">К концу месяца{sel ? ` · ${sel}` : ""}</span><b>≈ {fmt(forecast.total)}</b></div>
          : <div className="total"><span className="muted small">Итог</span><b>{(income - expense >= 0 ? "+" : "−") + fmt(Math.abs(income - expense))}</b></div>}
        {currencies.length > 1 && (
          <div className="chips">{currencies.map((x) => <button key={x} className={`chip-btn ${x === c ? "on" : ""}`} onClick={() => setCur(x)}>{x}</button>)}</div>
        )}
      </div>

      <div className="cards">
        {bars.length > 0 && (
          <Card title={spendTitle(group)} className="reveal wide">
            {expense ? (
              <StackedBars
                bars={bars}
                format={fmt}
                highlight={sel}
                avg={forecast ? { value: forecast.perDay, label: `в среднем ${fmt(forecast.perDay)} в день` } : undefined}
              />
            ) : <Empty>Расходов не записано</Empty>}
          </Card>
        )}
        <Card title="По категориям" className="reveal">
          {shares.length ? <Shares items={shares} format={fmt} active={sel} onPick={setPick} /> : <Empty>Расходов нет</Empty>}
        </Card>
        <Card title={sel ? `Записи · ${sel} · ${shown.length}` : `Записи · ${mine.length}`} className="reveal">
          {shown.length ? (
            <ul className="list">
              {groups.map((g) => {
                if (left <= 0) return null;
                const items = g.rows.slice(0, left);
                left -= items.length;
                return [
                  <li key={g.day} className="money-day">
                    <span>{dayTitle(g.day)}</span>
                    <b className={g.total >= 0 ? "good" : "bad"}>{g.total >= 0 ? "+" : "−"}{fmt(Math.abs(g.total))}</b>
                  </li>,
                  ...items.map((r) => (
                    <li key={r.id}>
                      {r.kind === "expense" ? <i className="share-dot" style={{ background: catColor(r.category) }} /> : <i className="share-dot" style={{ background: "var(--green)" }} />}
                      <span className="grow">{r.note || r.category || (r.kind === "income" ? "доход" : "расход")}{r.note && r.category && <span className="muted small"> · {r.category}</span>}</span>
                      <Chip tone={r.kind === "income" ? "good" : "bad"}>{r.kind === "income" ? "+" : "−"}{fmt(r.amount)}</Chip>
                    </li>
                  )),
                ];
              })}
            </ul>
          ) : <Empty>Напишите, например: «потратил 1200 на продукты» или «получил зарплату 90 000»</Empty>}
        </Card>
      </div>
    </>
  );
}
