import { useEffect, useRef, useState } from "react";
import { MONTHS } from "../format";
import { daysWord, monthName } from "../emojistats";
import { tipLeft, tipTop } from "../timechart";
import { useWidth } from "./HabitMarkChart";

// График «по месяцам» у выбранного значка дня (Дневник → Дни): линия с точками, как «Во сколько отмечали» (классы .hp-chart),
// X — 12 месяцев, Y — дней со значком. Подсказка по наведению, касанию и стрелкам: месяц и число дней (глава 8 ДИЗАЙН).

const H = 150, L = 26, R = 10, T = 12, B = 22;

export function EmojiYear({ counts }: { counts: { month: string; n: number }[] }) {
  const [box, w0] = useWidth(320);
  const w = Math.max(160, w0);
  const [hover, setHover] = useState(-1);
  const tipRef = useRef<HTMLDivElement>(null);
  const [tipW, setTipW] = useState(0);
  useEffect(() => setHover(-1), [counts]);
  useEffect(() => setTipW(tipRef.current?.offsetWidth ?? 0), [hover]);
  const pw = w - L - R, ph = H - T - B;
  const max = Math.max(1, ...counts.map((c) => c.n));
  const top = max <= 4 ? max : Math.ceil(max / 2) * 2;
  const ticks = top <= 4 ? Array.from({ length: top + 1 }, (_, i) => i) : [0, top / 2, top];
  const X = (i: number) => L + (counts.length > 1 ? (i / (counts.length - 1)) * pw : pw / 2);
  const Y = (v: number) => T + ph - (v / top) * ph;
  const last = counts.at(-1)?.month.slice(0, 4) ?? "";
  const pick = hover >= 0 ? counts[hover] : null;
  const at = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const i = Math.round(((clientX - r.left - L) / pw) * (counts.length - 1));
    setHover(Math.max(0, Math.min(counts.length - 1, i)));
  };
  const label = `Дней со значком по месяцам: ${counts.map((c) => `${monthName(c.month, last)} — ${c.n}`).join(", ")}`;
  return (
    <div className="hp-chart emoji-year" ref={box} tabIndex={0} role="img" aria-label={label}
      onPointerMove={(e) => at(e.clientX)} onPointerDown={(e) => at(e.clientX)} onPointerLeave={(e) => e.pointerType === "mouse" && setHover(-1)}
      onBlur={() => setHover(-1)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          const d = e.key === "ArrowLeft" ? -1 : 1;
          setHover((h) => Math.max(0, Math.min(counts.length - 1, (h < 0 ? counts.length - 1 : h + d))));
        } else if (e.key === "Escape") setHover(-1);
      }}>
      <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} aria-hidden="true">
        {ticks.map((t) => (
          <g key={t}>
            <line className="gr" x1={L} x2={L + pw} y1={Y(t)} y2={Y(t)} />
            <text x={L - 7} y={Y(t) + 4} textAnchor="end">{t}</text>
          </g>
        ))}
        {counts.map((c, i) => (i % (w < 360 ? 2 : 1) === (counts.length - 1) % (w < 360 ? 2 : 1)
          ? <text key={c.month} x={X(i)} y={H - 6} textAnchor="middle">{MONTHS[Number(c.month.slice(5)) - 1].slice(0, 3).toLowerCase()}</text>
          : null))}
        <polyline className="ln" points={counts.map((c, i) => `${X(i).toFixed(1)},${Y(c.n).toFixed(1)}`).join(" ")} />
        {pick && <line className="cr" x1={X(hover)} x2={X(hover)} y1={T} y2={T + ph} />}
        {counts.map((c, i) => <circle key={c.month} className={`pt ${i === counts.length - 1 ? "now" : ""}`} cx={X(i)} cy={Y(c.n)} r={3.5} strokeWidth={2} />)}
        {pick && <circle className="hl" cx={X(hover)} cy={Y(pick.n)} r={6.5} />}
      </svg>
      {pick && (
        <div ref={tipRef} className="hp-tip" style={{ left: tipLeft(X(hover), tipW, w), top: tipTop(Y(pick.n)), visibility: tipW ? undefined : "hidden" }}>
          {monthName(pick.month, last)}: {daysWord(pick.n)}
        </div>
      )}
    </div>
  );
}
