import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { get } from "../api";
import { Empty, LoadError, Spinner } from "../components";
import { shortDay } from "../format";
import { PRESETS, type Span, fixSpan, presetSpan, rangeText } from "../habitpanel";
import { Icon } from "../icons";
import { navigate } from "../router";
import { type TaskStatsData, catText, catRows, daysText, dayChartText, doneText, heatText, heatWeeks, kpiTiles, overviewPath, tasksText } from "../tasksview";
import { RangeBrush } from "./HabitMarkChart";
import { CatBars, DayChart, HeatCalendar } from "./TaskCharts";

// «Подробная статистика» задач (/plans/tasks/stats; решение 77, 06.12.2026): всё, что не вошло на главную «Задач», — четыре плитки
// (открыто и просрочено, сделано в этом и прошлом месяце, от записи до дела, неделя за неделей), «Динамика по дням» с отрезком
// «7 дней · 30 дней · 3 месяца · Год · Всё» и полосой обзора с рамкой (как график привычки: RangeBrush, habitpanel.ts),
// «Календарь закрытий» за полгода и «По категориям» на выбранном отрезке. Вкладкой не стоит — подсвечены «Задачи», назад —
// «‹ К задачам». Данные — GET /api/tasks/stats (from=all: каждый день с первой задачи); категории отрезка — тот же запрос с from/to.

/** Пауза перед запросом категорий нового отрезка (рамку тянут — не спрашивать сервер на каждый день). */
const CATS_WAIT_MS = 350;

export function TaskStats({ version }: { version: number }) {
  const [s, setS] = useState<TaskStatsData | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let alive = true;
    get<TaskStatsData>("/api/tasks/stats").then((d) => { if (alive) { setS(d); setError(""); } })
      .catch((e) => alive && setError((e as Error).message || "нет связи с сервером"));
    return () => { alive = false; };
  }, [version, retry]);
  const go = (e: MouseEvent) => { e.preventDefault(); navigate("/plans/tasks"); };

  return (
    <div className="screen tk">
      <div className="tk-head st">
        <a className="btn ghost tk-back-link" href="/plans/tasks" onClick={go}><Icon name="chevron-left" size={18} />К задачам</a>
        <h2 className="tk-h">Статистика задач</h2>
        {s && <span className="muted small">{s.first ? `с ${shortDay(s.first)}${s.first.slice(0, 4) !== s.today.slice(0, 4) ? ` ${s.first.slice(0, 4)}` : ""}` : "задач пока нет"}</span>}
      </div>
      {error && <LoadError error={error} onRetry={() => setRetry((n) => n + 1)} />}
      {!s ? (!error && <Spinner />) : <Body s={s} version={version} />}
    </div>
  );
}

function Body({ s, version }: { s: TaskStatsData; version: number }) {
  const year = Number(s.today.slice(0, 4));
  const total = s.days.length;
  const [pre, setPre] = useState<number | null>(30);
  const [span, setSpan] = useState<Span>(() => presetSpan(total, 30));
  // Наступил новый день или появились дни раньше — отрезок кнопкой пересчитывается, протянутый вручную — поджимается в окно.
  useEffect(() => { setSpan((x) => (pre !== null ? presetSpan(total, pre) : fixSpan(x, total))); }, [total]); // eslint-disable-line react-hooks/exhaustive-deps
  const a = Math.max(0, Math.min(span.a, total - 1)), b = Math.max(a, Math.min(span.b, total - 1));
  const setBy = (v: number) => { setPre(v); setSpan(presetSpan(total, v)); };
  // Протягивание рамки: не чаще кадра.
  const raf = useRef(0);
  const next = useRef<Span | null>(null);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const onSpan = (x: Span) => {
    setPre(null);
    next.current = x;
    if (!raf.current) raf.current = requestAnimationFrame(() => { raf.current = 0; if (next.current) setSpan(next.current); });
  };
  const path = useMemo(() => overviewPath(s.days), [s.days]);
  const from = s.days[a]?.day ?? s.from, to = s.days[b]?.day ?? s.to;
  const sum = useMemo(() => s.days.slice(a, b + 1).reduce((n, d) => n + d.done, 0), [s.days, a, b]);

  // «По категориям» — на выбранном отрезке: весь срок — из того же ответа, иначе свой запрос (с паузой, пока тянут рамку).
  const whole = a === 0 && b === total - 1;
  const [cats, setCats] = useState<{ key: string; list: TaskStatsData["categories"] } | null>(null);
  const [catsError, setCatsError] = useState("");
  const [catsRetry, setCatsRetry] = useState(0);
  const catKey = `${from}:${to}:${version}:${catsRetry}`;
  useEffect(() => {
    if (whole) return;
    let alive = true;
    const t = window.setTimeout(() => {
      get<TaskStatsData>(`/api/tasks/stats?from=${from}&to=${to}`).then((d) => { if (alive) { setCats({ key: catKey, list: d.categories }); setCatsError(""); } })
        .catch((e) => alive && setCatsError((e as Error).message || "нет связи с сервером"));
    }, CATS_WAIT_MS);
    return () => { alive = false; clearTimeout(t); };
  }, [catKey, whole]); // eslint-disable-line react-hooks/exhaustive-deps
  const catList = whole ? s.categories : cats?.key === catKey ? cats.list : null;
  const heat = useMemo(() => heatWeeks(s.calendar, s.first), [s.calendar, s.first]);

  if (!s.first) {
    return <Empty>Задач пока нет. Плитки и графики появятся после первой записанной задачи: напишите её в «Задачах» или горничной.</Empty>;
  }
  const rng = rangeText(from, to, year);
  return (
    <>
      <div className="tk-kpis">
        {kpiTiles(s.kpis, s.first).map((k) => (
          <div key={k.id} className="card tk-kpi">
            <small>{k.label}</small>
            <b>{k.big}</b>
            <p className={k.bad ? "bad" : ""}>{k.sub}</p>
          </div>
        ))}
      </div>

      <section className="card tk-card">
        <div className="hp-chh">
          <div>
            <h3>Динамика по дням</h3>
            <p className="hp-rng" aria-live="polite"><b>{rng}</b> · {daysText(b - a + 1)} · {doneText(sum)}</p>
          </div>
          <div className="segment hp-seg" role="group" aria-label="Отрезок">
            {PRESETS.map(([v, name]) => <button key={v} type="button" className={pre === v ? "on" : ""} aria-pressed={pre === v} onClick={() => setBy(v)}>{name}</button>)}
          </div>
        </div>
        <p className="tk-concl">{dayChartText(s.days, a, b, year)}</p>
        <DayChart days={s.days} a={a} b={b} year={year} label={`Сделано задач по ${b - a + 1 > 120 ? "неделям" : "дням"}, ${rng}: ${tasksText(sum)}. Стрелки влево и вправо переходят по столбикам`} />
        {total > 1 && (
          <>
            <RangeBrush path={path} pathClass="q" from={s.days[0].day} total={total} span={{ a, b }} onSpan={onSpan} today={s.today} />
            <p className="hp-ovx">
              <span>с {shortDay(s.days[0].day)}{Number(s.days[0].day.slice(0, 4)) !== year ? ` ${s.days[0].day.slice(0, 4)}` : ""}</span>
              <span>Протяните по полосе, чтобы выбрать свой отрезок; рамку можно двигать и растягивать за края.</span>
              <span>сегодня</span>
            </p>
          </>
        )}
      </section>

      <div className="tk-row">
        <section className="card tk-card">
          <header className="tk-ch"><h3>Календарь закрытий</h3><span className="muted small">полгода</span></header>
          <HeatCalendar cal={s.calendar} first={s.first} year={year} />
          <p className="tk-leg tk-heat-leg" aria-hidden="true">меньше <i className="tk-hc l0" /><i className="tk-hc l1" /><i className="tk-hc l2" /><i className="tk-hc l3" /> больше</p>
          <p className="tk-concl">{heatText(heat.total, heat.active)}</p>
        </section>
        <section className="card tk-card">
          <header className="tk-ch"><h3>По категориям</h3><span className="muted small">{whole ? "за всё время" : rng}</span></header>
          {catsError && !catList ? <LoadError error={catsError} onRetry={() => { setCatsError(""); setCatsRetry((n) => n + 1); }} />
            : !catList ? <Spinner /> : (
              <>
                <CatBars cats={catList} />
                <p className="tk-concl">{catText(catRows(catList))}</p>
              </>
            )}
        </section>
      </div>
    </>
  );
}
