import { useEffect, useRef, useState } from "react";
import type { Bar } from "../charts";
import { barLabels } from "../pcday";
import { hoursText, sharePoints, shareScale } from "../sleep";
import { tipLeft, tipTop } from "../timechart";
import { useWidth } from "./HabitMarkChart";

// «Доля суток на сон» (Обзор → Сон, 07.12.2026): линия с точками, как «Во сколько отмечали» (классы .hp-chart). X — столбики
// периода вкладки (день; «3 месяца» — неделя, «Год» — месяц), Y — % суток от среднего сна в нём (шкала — по размаху точек, shareScale); пунктир — среднее за период.
// Дней без записи нет на линии (разрыв). Подсказка по наведению, касанию и стрелкам (глава 8 ДИЗАЙН).

const H = 160, L = 34, R = 40, T = 12, B = 22;

export function SleepShareChart({ bars, avg }: { bars: Bar[]; avg: number }) {
  const [box, w0] = useWidth(320);
  const w = Math.max(200, w0);
  const pts = sharePoints(bars);
  const has = pts.map((p, i) => (p === null ? -1 : i)).filter((i) => i >= 0);
  const [hover, setHover] = useState(-1);
  const tipRef = useRef<HTMLDivElement>(null);
  const [tipW, setTipW] = useState(0);
  useEffect(() => setHover(-1), [bars]);
  useEffect(() => setTipW(tipRef.current?.offsetWidth ?? 0), [hover]);
  const pw = w - L - R, ph = H - T - B;
  const vals = [avg, ...has.map((i) => pts[i]!)];
  const { bottom, top, ticks } = shareScale(Math.min(...vals), Math.max(...vals));
  const n = bars.length;
  const X = (i: number) => L + (n > 1 ? (i / (n - 1)) * pw : pw / 2);
  const Y = (v: number) => T + ph - ((v - bottom) / (top - bottom)) * ph;
  const labels = barLabels(bars.map((b) => b.label), -1);
  // Ближайший столбик с записью — к нему прилипает подсказка.
  const near = (i: number) => has.reduce((best, j) => (Math.abs(j - i) < Math.abs(best - i) ? j : best), has[0] ?? -1);
  const at = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (r && has.length) setHover(near(((clientX - r.left - L) / pw) * (n - 1)));
  };
  // Куски линии между разрывами.
  const runs: number[][] = [];
  has.forEach((i) => (runs.length && runs[runs.length - 1].at(-1) === i - 1 ? runs[runs.length - 1].push(i) : runs.push([i])));
  const pct = (v: number) => `${v.toLocaleString("ru-RU", { maximumFractionDigits: 0 })} %`;
  const pick = hover >= 0 ? bars[hover] : null;
  const label = `Доля суток на сон: ${has.map((i) => `${bars[i].title ?? bars[i].label} — ${pct(pts[i]!)}`).join(", ")}; в среднем ${pct(avg)}`;
  return (
    <div className="hp-chart sleep-share-chart" ref={box} tabIndex={0} role="img" aria-label={label}
      onPointerMove={(e) => at(e.clientX)} onPointerDown={(e) => at(e.clientX)} onPointerLeave={(e) => e.pointerType === "mouse" && setHover(-1)}
      onBlur={() => setHover(-1)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          const k = has.indexOf(hover), d = e.key === "ArrowLeft" ? -1 : 1;
          setHover(has[k < 0 ? has.length - 1 : Math.max(0, Math.min(has.length - 1, k + d))] ?? -1);
        } else if (e.key === "Escape") setHover(-1);
      }}>
      <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} aria-hidden="true">
        {ticks.map((t) => (
          <g key={t}>
            <line className="gr" x1={L} x2={L + pw} y1={Y(t)} y2={Y(t)} />
            <text x={L - 7} y={Y(t) + 4} textAnchor="end">{t} %</text>
          </g>
        ))}
        {labels.map((l, i) => (l ? <text key={i} x={X(i)} y={H - 6} textAnchor="middle">{l}</text> : null))}
        <line className="rm" x1={L} x2={L + pw} y1={Y(avg)} y2={Y(avg)} />
        <text className="rt" x={L + pw + 5} y={Y(avg) + 4}>{pct(avg)}</text>
        {runs.map((r) => r.length > 1 && <polyline key={r[0]} className="ln" points={r.map((i) => `${X(i).toFixed(1)},${Y(pts[i]!).toFixed(1)}`).join(" ")} />)}
        {pick && <line className="cr" x1={X(hover)} x2={X(hover)} y1={T} y2={T + ph} />}
        {has.map((i) => <circle key={i} className="pt" cx={X(i)} cy={Y(pts[i]!)} r={3.5} strokeWidth={2} />)}
        {pick && <circle className="hl" cx={X(hover)} cy={Y(pts[hover]!)} r={6.5} />}
      </svg>
      {pick && (
        <div ref={tipRef} className="hp-tip" style={{ left: tipLeft(X(hover), tipW, w), top: tipTop(Y(pts[hover]!)), visibility: tipW ? undefined : "hidden" }}>
          {pick.title ?? pick.label}: {pct(pts[hover]!)} суток · {hoursText(Math.round(pick.value * 10) / 10)}
        </div>
      )}
    </div>
  );
}
