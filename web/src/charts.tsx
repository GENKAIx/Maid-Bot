import { useLayoutEffect, useRef, useState } from "react";
import { barLabels } from "./pcday";
import { barTip } from "./timechart";

// Графики без библиотек: столбики по дням/неделям/месяцам, подпись при наведении.

/** Подсказка столбикового графика: меряет поле и саму подсказку и ставит её через barTip (timechart.ts) — не вылезает за
 *  края, не сжимается, не ложится на высокий столбик. frac — высота столбика под указателем в долях поля (0…1). */
function useBarTip(hover: number | null, count: number, frac: number) {
  const area = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [m, setM] = useState({ w: 0, h: 0, tw: 0, th: 0 });
  useLayoutEffect(() => {
    const a = area.current, t = tip.current;
    if (!a || !t) return;
    const n = { w: a.clientWidth, h: a.clientHeight, tw: t.offsetWidth, th: t.offsetHeight };
    if (n.w !== m.w || n.h !== m.h || n.tw !== m.tw || n.th !== m.th) setM(n);
  });
  const col = m.w / Math.max(1, count);
  const pos = barTip({ x: ((hover ?? 0) + 0.5) * col, barW: Math.max(0, Math.min(col - 2, 28)), barTop: m.h * (1 - Math.min(1, frac)), tipW: m.tw, tipH: m.th, w: m.w });
  return { area, tip, style: { left: pos.left, top: pos.top, visibility: m.tw ? undefined : "hidden" } as const };
}

export interface Bar {
  label: string;
  value: number;
  /** Подпись в подсказке (день или период). */
  title?: string;
  /** День ещё не наступил (текущий «Месяц» после сегодня): бледное пустое место, без подсказки. */
  future?: boolean;
}

/** Место столбика — одно на все столбиковые графики: наведение и щелчок показывают подсказку; будущий день — бледное
 *  пустое место (chart-col future) без подсказки и без столбика. */
function Col({ i, w, hover, setHover, future, children }: {
  i: number; w: number; hover: number | null; setHover: (i: number | null) => void; future?: boolean; children: React.ReactNode;
}) {
  if (future) return <div className="chart-col future" style={{ width: `${w}%` }} onMouseEnter={() => setHover(null)}><div className="chart-slot" /></div>;
  return (
    <div className={`chart-col ${hover === i ? "on" : ""}`} style={{ width: `${w}%` }} onMouseEnter={() => setHover(i)} onClick={() => setHover(hover === i ? null : i)}>
      {children}
    </div>
  );
}

/** Столбики по дням или периодам. goal — пунктир на этой высоте. aim — goal это цель (шаги): у пунктира подпись «цель …»,
 *  столбик ниже цели бледнее, в подсказке «✓ цель есть» или «до цели …» (30.11.2026, макет v6 «d-body»). */
export function Bars({ bars, color = "var(--accent)", format = (v: number) => String(v), height = 140, goal, aim = false }: {
  bars: Bar[]; color?: string; format?: (v: number) => string; height?: number; goal?: number; aim?: boolean;
}) {
  const target = aim ? goal : undefined;
  const [hover, setHover] = useState<number | null>(null);
  // У цели запас сверху: подпись «цель …» над пунктиром не вылезает из поля.
  const max = Math.max(goal ?? 0, ...bars.map((b) => b.value), 1) * (target !== undefined ? 1.15 : 1);
  const w = 100 / bars.length;
  const labels = barLabels(bars.map((b) => b.label), -1);
  const bt = useBarTip(hover, bars.length, hover !== null && bars[hover] ? bars[hover].value / max : 0);
  return (
    <div className="chart">
      <div ref={bt.area} className="chart-area" style={{ height }} onMouseLeave={() => setHover(null)}>
        {goal !== undefined && <div className={`chart-goal${target !== undefined ? " labeled" : ""}`} style={{ bottom: `${(goal / max) * 100}%` }}>{target !== undefined && <span>цель {format(target)}</span>}</div>}
        {bars.map((b, i) => (
          <Col key={i} i={i} w={w} hover={hover} setHover={setHover} future={b.future}>
            <div className="chart-bar" style={{
              height: `${(b.value / max) * 100}%`, animationDelay: `${i * 12}ms`,
              background: !b.value ? "transparent" : target !== undefined && b.value < target ? `color-mix(in srgb, ${color} 40%, transparent)` : color,
            }} />
          </Col>
        ))}
        {hover !== null && bars[hover] && (
          <div ref={bt.tip} className="chart-tip" style={bt.style}>
            <b>{format(bars[hover].value)}</b> · {bars[hover].title ?? bars[hover].label}
            {target !== undefined && `\n${bars[hover].value >= target ? "✓ цель есть" : `до цели ${format(target - bars[hover].value)}`}`}
          </div>
        )}
      </div>
      <div className="chart-labels">
        {bars.map((b, i) => (
          <span key={i} style={{ width: `${w}%` }}>{labels[i]}</span>
        ))}
      </div>
    </div>
  );
}

/** Столбики из частей (расходы дня, недели или месяца по категориям).
 *  highlight — выбранная часть: остальные бледнеют. mark — сегодняшний столбик: подпись видна всегда и выделена
 *  (класс bar-today: общий .mark — отметки привычек — сдвигал её влево и выпускал за рамку); подписи оси — barLabels.
 *  avg — линия среднего; у самого верха поля (выше 80 %) подпись — под линией, а не над ней, вплотную к заголовку. */
export function StackedBars({ bars, format, height = 150, avg, highlight }: {
  bars: { label: string; title?: string; mark?: boolean; future?: boolean; parts: { key: string; value: number; color: string }[] }[];
  format: (v: number) => string; height?: number; avg?: { value: number; label: string }; highlight?: string | null;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const sum = (b: (typeof bars)[number]) => b.parts.reduce((s, p) => s + p.value, 0);
  const max = Math.max(avg?.value ?? 0, ...bars.map(sum), 1);
  const w = 100 / bars.length;
  const labels = barLabels(bars.map((b) => b.label), bars.findIndex((b) => b.mark));
  const tip = (b: (typeof bars)[number]) => {
    const ps = b.parts.filter((p) => p.value && (!highlight || p.key === highlight)).sort((a, z) => z.value - a.value);
    const total = ps.reduce((s, p) => s + p.value, 0);
    return `${b.title ?? b.label}: ${format(total)}${ps.length > 1 ? "\n" + ps.map((p) => `${p.key} — ${format(p.value)}`).join("\n") : ""}`;
  };
  const bt = useBarTip(hover, bars.length, hover !== null && bars[hover] ? sum(bars[hover]) / max : 0);
  return (
    <div className="chart">
      <div ref={bt.area} className={`chart-area ${highlight ? "dim" : ""}`} style={{ height }} onMouseLeave={() => setHover(null)}>
        {avg && <div className={`chart-avg${avg.value / max > 0.8 ? " under" : ""}`} style={{ bottom: `${(avg.value / max) * 100}%` }}><span>{avg.label}</span></div>}
        {bars.map((b, i) => (
          <Col key={i} i={i} w={w} hover={hover} setHover={setHover} future={b.future}>
            <div className="chart-bar stack" style={{ height: `${(sum(b) / max) * 100}%`, animationDelay: `${i * 12}ms` }}>
              {b.parts.filter((p) => p.value).map((p) => (
                <i key={p.key} className={highlight === p.key ? "hl" : ""} style={{ flexGrow: p.value, background: p.color }} />
              ))}
            </div>
          </Col>
        ))}
        {hover !== null && bars[hover] && (
          <div ref={bt.tip} className="chart-tip" style={bt.style}>{tip(bars[hover])}</div>
        )}
      </div>
      <div className="chart-labels">
        {bars.map((b, i) => (
          <span key={i} className={b.mark ? "bar-today" : ""} style={{ width: `${w}%` }}>{labels[i]}</span>
        ))}
      </div>
    </div>
  );
}

/** Горизонтальные полосы долей (категории расходов). */
export function Shares({ items, format, active, onPick }: {
  items: { label: string; value: number; color?: string }[]; format: (v: number) => string;
  /** Щелчок по строке выбирает её (повторный — снимает выбор). */ active?: string | null; onPick?: (label: string | null) => void;
}) {
  const total = items.reduce((s, i) => s + i.value, 0) || 1;
  return (
    <ul className="shares">
      {items.map((i) => (
        <li
          key={i.label}
          className={`${onPick ? "pick" : ""} ${active === i.label ? "on" : ""} ${active && active !== i.label ? "off" : ""}`}
          onClick={onPick && (() => onPick(active === i.label ? null : i.label))}
          {...(onPick ? {
            role: "button", tabIndex: 0, "aria-pressed": active === i.label,
            onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(active === i.label ? null : i.label); } },
          } : {})}
        >
          <span className="share-label">{i.color && onPick && <i className="share-dot" style={{ background: i.color }} />}{i.label}</span>
          <span className="share-bar"><i style={{ width: `${(i.value / total) * 100}%`, background: i.color ?? "var(--accent)" }} /></span>
          <span className="share-value">{format(i.value)} <span className="muted small">{Math.round((i.value / total) * 100)}%</span></span>
        </li>
      ))}
    </ul>
  );
}

export function Segment<T extends string>({ value, options, onChange }: { value: T; options: { id: T; title: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="segment">
      {options.map((o) => (
        <button key={o.id} className={o.id === value ? "on" : ""} onClick={() => onChange(o.id)}>{o.title}</button>
      ))}
    </div>
  );
}
