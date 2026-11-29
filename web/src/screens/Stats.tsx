import { useEffect, useRef, useState } from "react";
import { get } from "../api";
import { appsWithoutGames, iconKey, prettyName, sumByApp } from "../appnames";
import { Bars, DayPie, NestedBars, Segment, SleepScoreChart } from "../charts";
import { Card, Empty, Spinner } from "../components";
import { dayScores } from "../dayscore";
import { dayFacts } from "../dayrate";
import { dur, humanDay, metricText, monthTitle, shortDay, todayKey } from "../format";
import { STAT_SECTIONS, statSection, type StatSection } from "../nav";
import { STAT_DEFAULT, STAT_RANGES as RANGES, statBuckets, statDays, statStep, statSwitch, statWindow, type Range, type StatBucket } from "../pcday";
import { navigate } from "../router";
import { SleepTimeline, sleepAverages, sleepDays } from "../sleep";
import { sleepScorePairs, sleepScoreTakeaway } from "../sleepscore";
import type { ActivityRow, DiaryRow, MetricRow } from "../types";
import { DayRatings } from "./DayRatings";
import { Money } from "./Money";

// Статистика: компьютер, игры, шаги, сон, спорт — за один день (по умолчанию сегодня, любой день — из календаря у даты),
// по дням (неделя, календарный месяц — с 30.11.2026), по неделям (3 месяца), по месяцам (год). У текущего месяца ось — весь
// месяц, дни после сегодня — пустые места; средние и «дн. с данными» — только по дням до сегодня (statWindow, last). Под периодом — одна строка разделов «Обзора»: Компьютер, Сон,
// Шаги и спорт, Оценка дня, Деньги (STAT_SECTIONS в nav.ts); раздел — в адресе /stats/<раздел>, последний открытый запоминается
// в этом браузере (его открывает просто /stats).

const TAB_KEY = "maid.statTab";
function savedTab(): string | null {
  try { return localStorage.getItem(TAB_KEY); } catch { return null; }
}

export function Stats({ section, version }: { section?: string; version: number }) {
  const today = todayKey();
  const [range, setRange] = useState<Range>(STAT_DEFAULT);
  const [end, setEnd] = useState(today);
  const [activity, setActivity] = useState<ActivityRow[] | null>(null);
  const [metrics, setMetrics] = useState<MetricRow[]>([]);
  const [sleepNotes, setSleepNotes] = useState<DiaryRow[]>([]);
  const [noteDays, setNoteDays] = useState<{ day: string; n: number }[]>([]);
  const tab = statSection(section, savedTab());
  // Переход между разделами не копит историю браузера, как вкладки в шапке.
  const setTab = (t: StatSection) => navigate(`/stats/${t}`, true);
  useEffect(() => {
    try { localStorage.setItem(TAB_KEY, tab); } catch { /* приватный режим — раздел не запомнится */ }
  }, [tab]);
  const [icons, setIcons] = useState<Record<string, string>>({});
  const [error, setError] = useState("");

  const r = RANGES.find((x) => x.id === range)!;
  const { from, to, last } = statWindow(range, end, today);
  const oneDay = range === "day";

  useEffect(() => {
    let alive = true;
    setActivity(null);
    Promise.all([
      get<ActivityRow[]>(`/api/activity?from=${from}&to=${to}`),
      get<{ rows: MetricRow[] }>(`/api/metrics?from=${from}&to=${to}`),
      get<DiaryRow[]>(`/api/diary?section=sleep&from=${from}&to=${to}`),
    ]).then(([a, m, s]) => {
      if (!alive) return;
      setActivity(a); setMetrics(m.rows); setSleepNotes(s);
    }).catch((e) => alive && setError((e as Error).message));
    return () => { alive = false; };
  }, [from, to, version]);
  // Сон исправили на шкале — перечитать только сон и показатели, без мигания всей страницы.
  const reloadSleep = () => Promise.all([
    get<{ rows: MetricRow[] }>(`/api/metrics?from=${from}&to=${to}`),
    get<DiaryRow[]>(`/api/diary?section=sleep&from=${from}&to=${to}`),
  ]).then(([m, s]) => { setMetrics(m.rows); setSleepNotes(s); }).catch((e) => setError((e as Error).message));
  useEffect(() => {
    get<{ day: string; n: number }[]>("/api/diary/days").then(setNoteDays).catch(() => setNoteDays([]));
  }, [version]);
  useEffect(() => {
    get<Record<string, string>>("/api/icons").then(setIcons).catch(() => setIcons({}));
  }, [version]);

  // Строка разделов на телефоне листается: открытый раздел (например, «Деньги» по ссылке) — в видимую часть; у края, за которым
  // есть ещё разделы, строка затухает (more-l, more-r) — видно, что её можно листать (ревью 30.11.2026).
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState("");
  const edges = () => {
    const r = row.current;
    if (!r) return;
    const m = [r.scrollLeft > 1 && "more-l", r.scrollLeft + r.clientWidth < r.scrollWidth - 1 && "more-r"].filter(Boolean).join(" ");
    setMore((v) => (v === m ? v : m));
  };
  const shown = activity !== null;
  useEffect(() => {
    const r = row.current, b = r?.querySelector<HTMLElement>(".on");
    if (!r || !b) return;
    const rb = r.getBoundingClientRect(), bb = b.getBoundingClientRect();
    if (bb.right > rb.right) r.scrollLeft += bb.right - rb.right;
    else if (bb.left < rb.left) r.scrollLeft -= rb.left - bb.left;
    edges();
  }, [tab, shown]);
  useEffect(() => {
    addEventListener("resize", edges);
    return () => removeEventListener("resize", edges);
  }, []);

  if (error) return <Empty>Нет связи: {error}</Empty>;
  if (!activity) return <Spinner />;

  const bs = statBuckets(from, to, r.group, last);
  const allDays = statDays(bs, last);
  const avg = (vals: number[]) => (vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0);
  const byDay = (fn: (d: string) => number | null, how: "sum" | "avg") =>
    bs.map((b) => {
      const vals = statDays([b], last).map(fn).filter((v): v is number => v !== null && v > 0);
      return { label: b.label, title: b.title, future: b.future, value: how === "sum" ? vals.reduce((s, v) => s + v, 0) : avg(vals) };
    });
  const act = (d: string) => activity.filter((a) => a.day_key === d);
  const gamesSec = (d: string) => act(d).reduce((s, a) => s + a.games.reduce((x, g) => x + g.sec, 0), 0);
  const pcSec = (d: string) => act(d).reduce((s, a) => s + a.active_sec, 0);
  const pcBars = bs.map((b) => {
    const days = statDays([b], last).filter((d) => pcSec(d) > 0 || gamesSec(d) > 0);
    const k = r.group === "day" ? 1 : days.length || 1;
    return { label: b.label, title: b.title, future: b.future, back: days.reduce((s, d) => s + pcSec(d), 0) / k, front: days.reduce((s, d) => s + gamesSec(d), 0) / k };
  });
  const pcDays = allDays.filter((d) => pcSec(d) > 0 || gamesSec(d) > 0);
  const pcAvg = pcDays.length ? pcDays.reduce((s, d) => s + pcSec(d), 0) / pcDays.length : 0;
  const gameAvg = pcDays.length ? pcDays.reduce((s, d) => s + gamesSec(d), 0) / pcDays.length : 0;
  const pcShown = Math.min(86400, Math.max(pcAvg, gameAvg)); // за ПК не меньше игр (дни прежнего трекера) и не больше суток
  const pct = (v: number, of: number) => `${Math.round((v / of) * 100)}%`;
  const metric = (key: string, how: "sum" | "avg") => byDay((d) => metrics.find((m) => m.key === key && m.day_key === d)?.value ?? null, how);
  const steps = metric("steps", r.group === "day" ? "sum" : "avg");
  const sport = metric("sport_min", r.group === "day" ? "sum" : "avg");
  const weight = metric("weight", "avg");
  const has = (b: { value: number }[]) => b.some((x) => x.value > 0);
  const perDay = r.group !== "day" ? " в среднем за день" : "";
  const sumText = (b: { value: number }[], f: (v: number) => string) => {
    const vals = b.filter((x) => x.value > 0).map((x) => x.value);
    return vals.length && !oneDay ? `среднее ${f(avg(vals))}` : "";
  };
  // Один день — одно крупное число вместо одного столбика.
  const chart = (bars: { label: string; title?: string; future?: boolean; value: number }[], color: string, format: (v: number) => string, goal?: number) =>
    oneDay ? <DayValue value={bars[0]?.value ?? 0} format={format} goal={goal} color={color} /> : <Bars bars={bars} color={color} format={format} goal={goal} />;
  const h = (v: number) => `${v.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} ч`;
  const n = (v: number) => Math.round(v).toLocaleString("ru-RU");

  const topGames = sumByApp(activity.flatMap((a) => a.games));
  const topApps = sumByApp(appsWithoutGames(activity));

  const sd = sleepDays(sleepNotes, metrics);
  const sleepTexts = new Map<string, string[]>();
  for (const n of sleepNotes) sleepTexts.set(n.day_key, [...(sleepTexts.get(n.day_key) ?? []), n.text]);
  const sleepRows = (r.group === "day" ? allDays : allDays.filter((d) => sd.get(d)?.hours).slice(-31)).map((d) => sd.get(d) ?? { day: d });
  const slept = sleepRows.filter((d) => d.hours);
  const times = sleepAverages(slept);
  const rating = metric("rating_day", "avg");
  // «Сон и оценка дня»: весь период вкладки (не только последние 31 строку шкалы), пара — сон и оценка одного дня.
  const sleepScore = sleepScorePairs(allDays, sd, dayScores(metrics));
  const sleepTakeaway = sleepScoreTakeaway(sleepScore);
  const facts = dayFacts(allDays, { activity, metrics, sleep: sd, notes: noteDays });
  const sleepHead = slept.length ? [`в среднем ${h(avg(slept.map((d) => d.hours!)))}`, times && `отбой ~${times.bed}, подъём ~${times.wake}`].filter(Boolean).join(" · ") : "";

  return (
    <div className="screen">
      <div className="day-nav">
        <button className="ghost" onClick={() => setEnd(statStep(range, last, -1, today))} aria-label="Назад">‹</button>
        {oneDay ? (
          <label className="date-pick" title="Выбрать день">
            <h2 className="screen-title">{end === today ? "Сегодня" : humanDay(end, end.slice(0, 4) !== today.slice(0, 4))}</h2>
            <input type="date" value={end} max={today} aria-label="Выбрать день"
              onClick={(e) => { try { e.currentTarget.showPicker(); } catch { /* старый браузер — календарь откроется своим способом */ } }}
              onChange={(e) => e.target.value && setEnd(e.target.value > today ? today : e.target.value)} />
          </label>
        ) : <h2 className="screen-title">{range === "month" ? monthTitle(from.slice(0, 7)) : `${shortDay(from)} – ${shortDay(end)}`}</h2>}
        <button className="ghost" onClick={() => setEnd(statStep(range, last, 1, today))} disabled={last >= today} aria-label="Вперёд">›</button>
        {last !== today && <button className="link" onClick={() => setEnd(today)}>{oneDay ? "к сегодня" : "до сегодня"}</button>}
        <span className="spacer" />
        <Segment value={range} options={RANGES.map((x) => ({ id: x.id, title: x.title }))} onChange={(v) => { setRange(v); setEnd(statSwitch(range, v, last, today)); }} />
      </div>
      <div className={`stat-tabs ${more}`} role="tablist" ref={row} onScroll={edges}>
        {STAT_SECTIONS.map((t) => (
          <button key={t.id} role="tab" aria-selected={t.id === tab} className={t.id === tab ? "on" : ""} onClick={() => setTab(t.id)}>{t.title}</button>
        ))}
      </div>

      {tab === "money" ? <Money range={range} end={last} version={version} /> : (
      <div className="cards">
        {tab === "pc" && (
        <Card title="Компьютер и игры" className="reveal wide" action={pcDays.length > 0 && !oneDay && <span className="muted small">{pcDays.length} дн. с данными</span>}>
          {pcDays.length > 0 ? (
            <>
              <div className="pc-summary">
                <DayPie pc={pcShown} games={gameAvg} format={dur} />
                <ul className="pc-legend">
                  <li><span className="pc-dot" style={{ background: "var(--grey)" }} /><b>{dur(pcShown)}</b> за ПК{oneDay ? "" : " в день"}</li>
                  <li><span className="pc-dot" style={{ background: "var(--red)" }} /><b>{dur(gameAvg)}</b> в играх</li>
                </ul>
              </div>
              {!oneDay && <NestedBars
                bars={pcBars} back="var(--grey)" front="var(--red)" format={dur} tip={(x) => `за ПК ${dur(Math.max(x.back, x.front))} · ${pct(Math.max(x.back, x.front), 86400)} суток
игры ${dur(x.front)} · ${x.back || x.front ? pct(x.front, Math.max(x.back, x.front)) : "0%"} от ПК`}
              />}
              <div className="app-cols">
                <AppList title="Программы" items={topApps} icons={icons} color="var(--grey)" days={pcDays.length} />
                <AppList title="Игры" items={topGames} icons={icons} color="var(--red)" days={pcDays.length} empty="Игр не было" />
              </div>
            </>
          ) : <Empty>Нет данных трекера</Empty>}
        </Card>
        )}
        {tab === "sleep" && (
        <Card title={`Сон`} className="reveal wide" action={<span className="muted small">{sleepHead}</span>}>
          {sleepRows.length ? <SleepTimeline days={sleepRows} notes={sleepTexts} onChanged={reloadSleep} /> : <Empty>Сон не записан — скажите боту «лёг в 1:30, встал в 9:00»</Empty>}
        </Card>
        )}
        {tab === "sleep" && !oneDay && (
        <Card title="Сон и оценка дня" className="reveal wide">
          {sleepScore.length > 0 && <SleepScoreChart pairs={sleepScore} />}
          <p className={`small ss-takeaway${sleepTakeaway ? "" : " muted"}`}>{sleepTakeaway ?? "Мало дней, где есть и сон, и оценка"}</p>
        </Card>
        )}
        {tab === "body" && (<>
        <Card title={`Шаги${perDay}`} className="reveal" action={<span className="muted small">{sumText(steps, n)}</span>}>
          {has(steps) ? chart(steps, "var(--green)", n, 10000) : <Empty>Шагов нет — подключите Быструю команду на айфоне</Empty>}
        </Card>
        <Card title={`Спорт${perDay}`} className="reveal" action={<span className="muted small">{sumText(sport, (v) => `${n(v)} мин`)}</span>}>
          {has(sport) ? chart(sport, "var(--orange)", (v) => `${n(v)} мин`, 30) : <Empty>Спорта не записано</Empty>}
        </Card>
        {has(weight) && (
          <Card title="Вес" className="reveal" action={<span className="muted small">{sumText(weight, (v) => `${v.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} кг`)}</span>}>
            {chart(weight, "var(--accent)", (v) => `${v.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} кг`)}
          </Card>
        )}
        {metrics.some((m) => !["steps", "sleep_hours", "sport_min", "weight", "rating_day"].includes(m.key)) && (
          <Card title="Другие показатели" className="reveal wide">
            <OtherMetrics metrics={metrics.filter((m) => !["steps", "sleep_hours", "sport_min", "weight", "rating_day"].includes(m.key))} bs={bs} oneDay={oneDay} />
          </Card>
        )}
        </>)}
        {tab === "rating" && <DayRatings rows={facts} bars={rating} oneDay={oneDay} onPick={(d) => { setRange("day"); setEnd(d); }} />}
      </div>
      )}
    </div>
  );
}

/** Значение за один день: крупное число; у шагов и спорта — полоска до цели. */
function DayValue({ value, format, goal, color }: { value: number; format: (v: number) => string; goal?: number; color: string }) {
  return (
    <div className="day-value">
      <b>{format(value)}</b>
      {goal !== undefined && (
        <>
          <span className="day-goal"><i style={{ width: `${Math.min(100, (value / goal) * 100)}%`, background: color }} /></span>
          <span className="muted small">{value >= goal ? "цель выполнена" : `цель ${format(goal)}`}</span>
        </>
      )}
    </div>
  );
}

function OtherMetrics({ metrics, bs, oneDay }: { metrics: MetricRow[]; bs: StatBucket[]; oneDay: boolean }) {
  const keys = [...new Map(metrics.map((m) => [m.key, m])).values()];
  return (
    <div className="metric-grid">
      {keys.map((k) => {
        const bars = bs.map((b) => {
          const vals = b.days.map((d) => metrics.find((m) => m.key === k.key && m.day_key === d)?.value).filter((v): v is number => v !== undefined);
          return { label: b.label, title: b.title, future: b.future, value: vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0 };
        });
        return (
          <div key={k.key}>
            <h4 className="sub">{k.label} <span className="muted">{k.unit}</span></h4>
            {oneDay
              ? <div className="day-value"><b>{bars[0]?.value ? metricText({ value: Math.round(bars[0].value * 10) / 10, unit: k.unit }) : "—"}</b></div>
              : <Bars bars={bars} height={80} format={(v) => metricText({ value: Math.round(v * 10) / 10, unit: k.unit })} />}
          </div>
        );
      })}
    </div>
  );
}

const PALETTE = ["#6b3fd4", "#3d8fe0", "#e0566a", "#2fa86e", "#e98a2e", "#8a6f3b", "#c04fb0", "#4b9a9a"];
function AppIcon({ name, icons }: { name: string; icons: Record<string, string> }) {
  const key = iconKey(name);
  const src = icons[key];
  if (src) return <img className="app-icon" src={src} alt="" />;
  const hue = PALETTE[[...key].reduce((s, c) => s + c.charCodeAt(0), 0) % PALETTE.length];
  return <span className="app-icon letter" style={{ background: hue }}>{(prettyName(name)[0] ?? "?").toUpperCase()}</span>;
}

function AppList({ title, items, icons, color, days, empty }: {
  title: string; items: Map<string, number>; icons: Record<string, string>; color: string; days: number; empty?: string;
}) {
  const list = [...items.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const max = list[0]?.[1] || 1;
  const total = [...items.values()].reduce((s, v) => s + v, 0) || 1;
  return (
    <div>
      <h4 className="sub">{title}</h4>
      {list.length ? (
        <ul className="apps">
          {list.map(([name, sec]) => (
            <li key={name} title={`${prettyName(name)}: ${dur(sec)} за период${days > 1 ? `, ${dur(sec / days)} в день` : ""} · ${Math.round((sec / total) * 100)}%`}>
              <AppIcon name={name} icons={icons} />
              <span className="app-name">{prettyName(name)}</span>
              <span className="app-bar"><i style={{ width: `${(sec / max) * 100}%`, background: color }} /></span>
              <span className="app-time">{dur(sec)}</span>
            </li>
          ))}
        </ul>
      ) : <p className="muted small">{empty ?? "Нет данных"}</p>}
    </div>
  );
}
