import { type CSSProperties, type KeyboardEvent, type PointerEvent, type SyntheticEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { xLabels } from "../habitpanel";
import {
  type MonthBar, type TaskDay, type TaskStatsData, WEEK_SHORT, binTip, catColor, catRows, countScale, dayBins, heatTip, heatWeeks, monthTip, weekdayTip,
} from "../tasksview";
import { tipLeft, tipTop } from "../timechart";
import { useWidth } from "./HabitMarkChart";

// Графики страницы «Планы → Задачи» и её «Подробной статистики» (решение 77, глава 8 docs/ДИЗАЙН.md): столбики месяцев
// («сделано» — сплошные с числом, «добавлено» — пунктирной рамкой рядом), дни недели, столбики по дням, календарь закрытий,
// категории. Подсказка — наведением, касанием и фокусом (значение и дата), у краёв прижата (timechart.ts tipLeft). Цвета — токены.
// Расчёты и тексты — tasksview.ts.

/** Подсказка над столбиком: x — середина столбика в блоке шириной w, top — верх. */
function FloatTip({ x, w, top = 0, text }: { x: number; w: number; top?: number; text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [tw, setTw] = useState(0);
  useLayoutEffect(() => { const el = ref.current; if (el && el.offsetWidth !== tw) setTw(el.offsetWidth); });
  return <div ref={ref} className="hp-tip tk-tip" style={{ left: tipLeft(x, tw, w), top, visibility: tw ? undefined : "hidden" }}>{text}</div>;
}

/** Выбранный столбик-кнопка: мышь — наведением, палец — касанием, клавиатура — фокусом. x — его середина в блоке. */
function usePick() {
  const box = useRef<HTMLDivElement>(null);
  const [pick, setPick] = useState<{ i: number; x: number } | null>(null);
  const show = (i: number, el: HTMLElement) => setPick({ i, x: el.offsetLeft + el.offsetWidth / 2 });
  const bind = (i: number) => ({
    onPointerEnter: (e: PointerEvent<HTMLElement>) => { if (e.pointerType === "mouse") show(i, e.currentTarget); },
    onPointerLeave: (e: PointerEvent<HTMLElement>) => { if (e.pointerType === "mouse") setPick((p) => (p?.i === i ? null : p)); },
    onFocus: (e: SyntheticEvent<HTMLElement>) => show(i, e.currentTarget),
    onBlur: () => setPick(null),
    onClick: (e: SyntheticEvent<HTMLElement>) => show(i, e.currentTarget),
  });
  return { box, pick, bind };
}

/** Высота столбика месяца и дня недели (px) при самом большом значении. */
const BAR_PX = 96, WEEK_PX = 60;
const barH = (v: number, mx: number, px = BAR_PX) => (v ? Math.max(3, Math.round((v / mx) * px)) : 0);

/** «Добавлено и сделано по месяцам»: у месяца два столбика — «сделано» (сплошной, число сверху) и «добавлено» (пунктирная
 *  рамка); месяц до первой записи — черта у оси. Текущий месяц — подпись жирнее. */
export function MonthChart({ bars, year }: { bars: MonthBar[]; year: number }) {
  const { box, pick, bind } = usePick();
  const mx = Math.max(1, ...bars.map((m) => Math.max(m.done, m.added)));
  return (
    <div className="tk-mb" ref={box} role="group" aria-label="Добавлено и сделано по месяцам">
      {bars.map((m, i) => (
        <button type="button" key={m.month} className={`tk-mc ${m.cur ? "cur" : ""} ${m.none ? "none" : ""}`} aria-label={monthTip(m, year)} {...bind(i)}>
          <span className="tk-pair">
            {m.none ? <i className="tk-nil" /> : (
              <>
                <span className="tk-col"><b>{m.done || ""}</b><i className="tk-done" style={{ height: barH(m.done, mx) }} /></span>
                <span className="tk-col"><i className="tk-addb" style={{ height: barH(m.added, mx) }} /></span>
              </>
            )}
          </span>
          <span className="tk-ml">{m.short}</span>
        </button>
      ))}
      {pick && bars[pick.i] && <FloatTip x={pick.x} w={box.current?.clientWidth ?? 0} text={monthTip(bars[pick.i], year)} />}
    </div>
  );
}

/** Сделано по дням недели (пн…вс): число над столбиком, top — выделенный (единственный максимум) или -1. */
export function WeekdayBars({ values, top }: { values: number[]; top: number }) {
  const { box, pick, bind } = usePick();
  const mx = Math.max(1, ...values);
  return (
    <div className="tk-mb tk-wk" ref={box} role="group" aria-label="Сделано по дням недели">
      {values.map((v, i) => (
        <button type="button" key={i} className={`tk-mc ${top === i ? "max" : top >= 0 ? "dim" : ""}`} aria-label={weekdayTip(i, v)} {...bind(i)}>
          <span className="tk-pair"><span className="tk-col"><b>{v}</b><i className="tk-done" style={{ height: barH(v, mx, WEEK_PX) }} /></span></span>
          <span className="tk-ml">{WEEK_SHORT[i]}</span>
        </button>
      ))}
      {pick && <FloatTip x={pick.x} w={box.current?.clientWidth ?? 0} text={weekdayTip(pick.i, values[pick.i])} />}
    </div>
  );
}

/** «Динамика по дням»: столбики сделанного на отрезке [a, b] (индексы days); длиннее 120 дней — по неделям. Наведение, касание
 *  и стрелки (после фокуса) — подсказка столбика. Рисуется в пикселях по ширине блока, как график привычки (MarkChart). */
export function DayChart({ days, a, b, year, label }: { days: TaskDay[]; a: number; b: number; year: number; label: string }) {
  const [box, w0] = useWidth(320);
  const w = Math.max(200, w0);
  const bins = useMemo(() => dayBins(days, a, b), [days, a, b]);
  const [hover, setHover] = useState(-1);
  useEffect(() => setHover(-1), [a, b]);
  const n = b - a + 1, H = w < 480 ? 190 : 220, L = 30, R = 8, T = 12, B = 24, pw = w - L - R, ph = H - T - B;
  const { step, top } = countScale(Math.max(0, ...bins.map((x) => x.done)));
  const X = (k: number) => L + ((k - a) / n) * pw;
  const Y = (v: number) => T + ph - (v / top) * ph;
  const ticks: number[] = [];
  for (let t = 0; t <= top; t += step) ticks.push(t);
  const labels = xLabels(days[a].day, n, pw);
  const sum = bins.reduce((s, x) => s + x.done, 0);
  function at(e: PointerEvent<HTMLDivElement>) {
    const rc = e.currentTarget.getBoundingClientRect();
    const k = Math.max(a, Math.min(b, a + Math.floor(((e.clientX - rc.left - L) / pw) * n)));
    const i = bins.findIndex((x) => k >= x.a && k <= x.b);
    if (i !== hover) setHover(i);
  }
  function key(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const i = (hover < 0 ? bins.length : hover) + (e.key === "ArrowLeft" ? -1 : 1);
    setHover(Math.max(0, Math.min(bins.length - 1, i)));
  }
  const hb = hover >= 0 ? bins[hover] : null;
  return (
    <div className="hp-chart tk-dc" ref={box} tabIndex={0} role="img" aria-label={label}
      onPointerMove={at} onPointerDown={at} onPointerLeave={(e) => e.pointerType === "mouse" && setHover(-1)}
      onFocus={() => setHover(bins.length - 1)} onBlur={() => setHover(-1)} onKeyDown={key}>
      <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} aria-hidden="true">
        {ticks.map((t) => (
          <g key={t}>
            <line className="gr" x1={L} x2={L + pw} y1={Y(t)} y2={Y(t)} />
            <text x={L - 6} y={Y(t) + 3.5} textAnchor="end">{t}</text>
          </g>
        ))}
        {hb && <rect className="tk-hl" x={X(hb.a)} y={T} width={((hb.b - hb.a + 1) / n) * pw} height={ph} rx={3} />}
        {bins.map((x) => {
          if (!x.done) return null;
          const cw = ((x.b - x.a + 1) / n) * pw, bw = Math.max(1, Math.min(22, cw * 0.7));
          return <rect key={x.a} className="tk-dbar" x={X(x.a) + (cw - bw) / 2} y={Y(x.done)} width={bw} height={Y(0) - Y(x.done)} rx={Math.min(3, bw / 2)} />;
        })}
        {labels.map((l, i) => {
          const anc = l.month || i === 0 ? "start" : i === labels.length - 1 ? "end" : "middle";
          const x = l.month ? L + (l.k / n) * pw : anc === "start" ? L : anc === "end" ? L + pw : L + ((l.k + 0.5) / n) * pw;
          return <text key={l.k} x={x} y={H - 6} textAnchor={anc}>{l.label}</text>;
        })}
      </svg>
      {!sum && <p className="hp-empty">На этом отрезке сделанных задач нет.</p>}
      {hb && <FloatTip x={X(hb.a) + (((hb.b - hb.a + 1) / n) * pw) / 2} w={w} top={tipTop(Y(hb.done))} text={binTip(days, hb, year)} />}
    </div>
  );
}

/** «Календарь закрытий» за полгода: неделя — колонка (пн сверху), клетка — день, цвет — сколько сделано. Один элемент с фокусом:
 *  стрелки ← → — на неделю, ↑ ↓ — на день; наведение и касание — подсказка дня. Открывается на сегодняшней неделе. */
export function HeatCalendar({ cal, first, year }: { cal: TaskStatsData["calendar"]; first: string | null; year: number }) {
  const { weeks } = useMemo(() => heatWeeks(cal, first), [cal, first]);
  const flat = useMemo(() => weeks.flatMap((w) => w.cells).map((c, i) => ({ c, i })).filter((x) => x.c !== null), [weeks]);
  const box = useRef<HTMLDivElement>(null);
  const [pick, setPick] = useState<{ i: number; x: number; y: number } | null>(null);
  useLayoutEffect(() => { const el = box.current; if (el) el.scrollLeft = el.scrollWidth; }, [weeks.length]);
  const show = (i: number) => {
    const el = box.current?.querySelector<HTMLElement>(`[data-i="${i}"]`);
    if (el) setPick({ i, x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop });
  };
  const fromEvent = (e: PointerEvent<HTMLDivElement>) => {
    const i = Number((e.target as HTMLElement).dataset?.i);
    if (Number.isInteger(i)) show(i); else if (e.pointerType === "mouse") setPick(null);
  };
  function key(e: KeyboardEvent<HTMLDivElement>) {
    const d = e.key === "ArrowLeft" ? -7 : e.key === "ArrowRight" ? 7 : e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (!d) return;
    e.preventDefault();
    const cur = pick?.i ?? flat.at(-1)?.i ?? 0, next = cur + d;
    if (flat.some((x) => x.i === next)) show(next);
  }
  const cellAt = (i: number) => weeks[Math.floor(i / 7)]?.cells[i % 7] ?? null;
  const picked = pick ? cellAt(pick.i) : null;
  return (
    <div className="tk-heat-w">
      <div className="tk-heat-wd" aria-hidden="true"><span />{WEEK_SHORT.map((d, i) => <span key={d}>{i % 2 ? "" : d}</span>)}</div>
      <div className="tk-heat" ref={box} tabIndex={0} role="img"
        aria-label="Календарь закрытий за полгода. Стрелки переходят по дням"
        onPointerMove={fromEvent} onPointerDown={fromEvent} onPointerLeave={(e) => e.pointerType === "mouse" && setPick(null)}
        onFocus={() => !pick && flat.length && show(flat.at(-1)!.i)} onBlur={() => setPick(null)} onKeyDown={key}>
        {weeks.map((w, wi) => (
          <div key={wi} className="tk-hw">
            <span className="tk-hm">{w.month ?? ""}</span>
            {w.cells.map((c, di) => c
              ? <i key={di} data-i={wi * 7 + di} className={`tk-hc l${c.level} ${c.none ? "none" : ""} ${pick?.i === wi * 7 + di ? "on" : ""}`} />
              : <i key={di} className="tk-hc out" />)}
          </div>
        ))}
        {pick && picked && <FloatTip x={pick.x} w={box.current?.scrollWidth ?? 0} top={tipTop(pick.y)} text={heatTip(picked, year)} />}
      </div>
    </div>
  );
}

/** «По категориям»: точка цвета категории, название, полоса доли от самой большой, число сделанного. */
export function CatBars({ cats }: { cats: TaskStatsData["categories"] }) {
  const rows = catRows(cats);
  return (
    <ul className="tk-cb">
      {rows.map((r) => (
        <li key={r.key} style={{ "--cc": catColor(r.key) } as CSSProperties}>
          <span className="tk-catn"><i className="tk-dot" />{r.name}</span>
          <span className="tk-cbar" aria-hidden="true"><i style={{ width: `${r.pct}%` }} /></span>
          <b>{r.done}</b>
        </li>
      ))}
    </ul>
  );
}
