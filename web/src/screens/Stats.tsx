import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { get } from "../api";
import { Bars, Segment } from "../charts";
import { Card, Empty, Spinner } from "../components";
import { dayFacts } from "../dayrate";
import { humanDay, monthTitle, shortDay, todayKey } from "../format";
import { statSection } from "../nav";
import { STAT_DEFAULT, STAT_RANGES as RANGES, statBuckets, statDays, statStep, statSwitch, statWindow, type Range } from "../pcday";
import { reloader } from "../reload";
import { navigate } from "../router";
import { dayShareText, hoursHead, hoursText, shareHead, SleepTimeline, sleepAverages, sleepShare, type SleepDay } from "../sleep";
import { SleepShareChart } from "./SleepShareChart";
import type { ActivityRow, MetricRow } from "../types";
import { BodyCards } from "./BodyCards";
import { DayRatings } from "./DayRatings";
import { Money } from "./Money";
import { PcCard } from "./PcCard";

// Статистика: компьютер, игры, шаги, сон, спорт — за один день (по умолчанию сегодня, любой день — из календаря у даты),
// по дням (неделя, календарный месяц — с 30.11.2026), по неделям (3 месяца), по месяцам (год). У текущего месяца ось — весь
// месяц, дни после сегодня — пустые места; все числа, списки и графики — только по дням до сегодня (statWindow, last; statDays и statRows). Разделы «Обзора» — Компьютер, Сон,
// Шаги и спорт, Оценка дня, Деньги (STAT_SECTIONS в nav.ts) — вкладки шапки (с 30.11.2026); раздел — в адресе /stats/<раздел>,
// последний открытый запоминается в этом браузере (просто /stats сразу переводит на него). Период при смене раздела держится.

const TAB_KEY = "maid.statTab";
function savedTab(): string | null {
  try { return localStorage.getItem(TAB_KEY); } catch { return null; }
}

export function Stats({ section, version }: { section?: string; version: number }) {
  const today = todayKey();
  const [range, setRange] = useState<Range>(STAT_DEFAULT);
  // PcCard пересоздаётся при загрузке другого периода. Сохраняем выбор, пока открыт обзор.
  const [pcAmount, setPcAmount] = useState<"average" | "total">("average");
  const [end, setEnd] = useState(today);
  const [activity, setActivity] = useState<ActivityRow[] | null>(null);
  const [metrics, setMetrics] = useState<MetricRow[]>([]);
  const [sleep, setSleep] = useState<SleepDay[]>([]);
  const [noteDays, setNoteDays] = useState<{ day: string; n: number }[]>([]);
  const tab = statSection(section, savedTab());
  // Голый /stats (меню «Обзор») — на запомненный раздел, до отрисовки: вкладка в шапке подсвечивается по адресу. Без истории браузера.
  useLayoutEffect(() => {
    if (section !== tab) navigate(`/stats/${tab}`, true);
  }, [section, tab]);
  useEffect(() => {
    try { localStorage.setItem(TAB_KEY, tab); } catch { /* приватный режим — раздел не запомнится */ }
  }, [tab]);
  const [icons, setIcons] = useState<Record<string, string>>({});
  const [error, setError] = useState("");

  const r = RANGES.find((x) => x.id === range)!;
  const { from, to, last } = statWindow(range, end, today);
  const oneDay = range === "day";

  // Другой период — крутилка; перечитали тот же (version: запись в строке ввода, виджете ПК, Telegram) — прежние данные на экране
  // до ответа и тихо заменяются: карточки не пересоздаются, .reveal не играет заново, выбранный столбик остаётся (reload.ts).
  const load = useRef(reloader()).current;
  useEffect(() => load(`${from}|${to}`, () => Promise.all([
    get<ActivityRow[]>(`/api/activity?from=${from}&to=${to}`),
    get<{ rows: MetricRow[] }>(`/api/metrics?from=${from}&to=${to}`),
    get<SleepDay[]>(`/api/sleep?from=${from}&to=${to}`),
  ]), {
    blank: () => { setActivity(null); setError(""); },
    done: ([a, m, s]) => { setActivity(a); setMetrics(m.rows); setSleep(s); setError(""); },
    fail: (e) => setError(e.message),
  }), [from, to, version]);
  // Вес или шаги записали «+» (или отменили) — перечитать только показатели.
  const reloadMetrics = () => get<{ rows: MetricRow[] }>(`/api/metrics?from=${from}&to=${to}`).then((m) => setMetrics(m.rows)).catch((e) => setError((e as Error).message));
  // Сон исправили на шкале — перечитать только сон и показатели, без мигания всей страницы.
  const reloadSleep = () => Promise.all([
    get<{ rows: MetricRow[] }>(`/api/metrics?from=${from}&to=${to}`),
    get<SleepDay[]>(`/api/sleep?from=${from}&to=${to}`),
  ]).then(([m, s]) => { setMetrics(m.rows); setSleep(s); }).catch((e) => setError((e as Error).message));
  useEffect(() => {
    get<{ day: string; n: number }[]>("/api/diary/days").then(setNoteDays).catch(() => setNoteDays([]));
  }, [version]);
  useEffect(() => {
    get<Record<string, string>>("/api/icons").then(setIcons).catch(() => setIcons({}));
  }, [version]);

  // Не перечиталось, а прежние данные есть — они и остаются (reload.ts уже повторил запрос один раз; пропала связь — App.tsx покажет «Нет связи»).
  if (!activity) return error ? <Empty>Не загрузилось: {error}</Empty> : <Spinner />;

  const bs = statBuckets(from, to, r.group, last);
  const allDays = statDays(bs, last);
  const avg = (vals: number[]) => (vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0);
  const byDay = (fn: (d: string) => number | null, how: "sum" | "avg") =>
    bs.map((b) => {
      const vals = statDays([b], last).map(fn).filter((v): v is number => v !== null && v > 0);
      return { label: b.label, title: b.title, future: b.future, value: how === "sum" ? vals.reduce((s, v) => s + v, 0) : avg(vals) };
    });
  const metric = (key: string, how: "sum" | "avg") => byDay((d) => metrics.find((m) => m.key === key && m.day_key === d)?.value ?? null, how);
  const h = (v: number) => `${v.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} ч`;

  // Сон с сервера (GET /api/sleep): у дня отрезки (ночь, дневной сон), часы дня — их сумма.
  const sd = new Map(sleep.map((d) => [d.day, d]));
  const sleepRows = (r.group === "day" ? allDays : allDays.filter((d) => sd.get(d)?.segs.length).slice(-31)).map((d) => sd.get(d) ?? { day: d, hours: 0, segs: [] });
  const slept = sleepRows.filter((d) => d.hours);
  const times = sleepAverages(slept);
  const rating = metric("rating_day", "avg");
  // «Часы сна» (07.12.2026, вместо «Сон и оценка дня»): весь период вкладки — столбик на день (3 месяца — на неделю, год — на месяц,
  // среднее в сутки); среднее в шапке — только у «3 месяцев» и «Года» (у дня, недели и месяца оно уже в шапке «Сна»).
  // Ниже — «Доля суток на сон» точками по тем же столбикам (SleepShareChart), среднее % — в её шапке и пунктиром; текст не повторяется.
  const sleepBars = byDay((d) => sd.get(d)?.hours || null, "avg");
  const share = sleepShare(allDays.map((d) => sd.get(d)).filter((d): d is SleepDay => !!d));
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

      {tab === "money" ? <Money range={range} end={last} version={version} /> : (
      <div className="cards">
        {tab === "pc" && <PcCard activity={activity} bs={bs} last={last} oneDay={oneDay} icons={icons}
          amount={pcAmount} onAmount={setPcAmount} periodWord={range === "month" ? monthTitle(from.slice(0, 7)).split(" ")[0] : r.title} />}
        {tab === "sleep" && (
        <Card title={`Сон`} className="reveal wide" action={<span className="muted small">{sleepHead}</span>}>
          {sleepRows.length ? <SleepTimeline days={sleepRows} onChanged={reloadSleep} /> : <Empty>Сон не записан — скажите боту «лёг в 1:30, встал в 9:00»</Empty>}
        </Card>
        )}
        {tab === "sleep" && (
        <Card title="Часы сна" className="reveal wide" action={share && r.group !== "day" ? <span className="muted small">{hoursHead(share)}</span> : undefined}>
          {share && !oneDay && <Bars bars={sleepBars} color="var(--c-sleep)" format={hoursText} />}
          {(!share || oneDay) && <p className={`small sleep-share${share ? "" : " muted"}`}>{share ? dayShareText(share) : "Сна за этот период нет"}</p>}
        </Card>
        )}
        {tab === "sleep" && share && !oneDay && (
        <Card title="Доля суток на сон" className="reveal wide" action={<span className="muted small">{shareHead(share)}</span>}>
          <SleepShareChart bars={sleepBars} avg={(share.avg / 24) * 100} />
        </Card>
        )}
        {tab === "body" && <BodyCards metrics={metrics} bs={bs} last={last} range={range} onChanged={reloadMetrics} />}
        {tab === "rating" && <DayRatings rows={facts} bars={rating} oneDay={oneDay} onPick={(d) => { setRange("day"); setEnd(d); }} />}
      </div>
      )}
    </div>
  );
}
