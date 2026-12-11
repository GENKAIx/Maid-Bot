// Общие части двух копий виджета на сайте (screens/Widget.tsx и widgetdemo/WidgetDemo.tsx): значки шапки и строки ввода,
// отметка привычки, вторая строка и планы свёрнутой карточки. Рисуются общими классами .wv-* (web/src/styles.css).
import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";

/** Вторая строка свёрнутой карточки — варианты от полного к короткому, как miniSubLines в desktop/renderer/mini.js (в копиях
 *  просрочки нет): «через 2 мин · осталось 4 из 5» → «через 2 мин · 4 из 5» → «через 2 мин». Без плана счёта нет. */
export function miniSubLines(rel: string, left: number, total: number): string[] {
  const rest = rel && total > 0 ? (left > 0 ? `осталось ${left} из ${total}` : "всё сделано") : "";
  const short = rel && total > 0 ? (left > 0 ? `${left} из ${total}` : "всё сделано") : "";
  return [...new Set([[rel, rest], [rel, short], [rel]].map((w) => w.filter(Boolean).join(" · ")))].filter(Boolean);
}
/** Ставит первый вариант, что влезает в строку целиком, — как fitMiniSub в программе. Без DOM (тест, сервер) — полный. */
export function MiniSub({ lines }: { lines: string[] }) {
  const ref = useRef<HTMLElement>(null);
  const all = lines.join(" | ");
  const [at, setAt] = useState({ all, i: 0 });
  const i = at.all === all ? at.i : 0;
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && el.clientWidth && el.scrollWidth > el.clientWidth && i < lines.length - 1) setAt({ all, i: i + 1 });
  });
  return <small ref={ref}>{lines[i] ?? ""}</small>;
}

type MiniPlan = { time: string; title: string; color: string };

/** До двух предстоящих планов с временем из списка дня, как в настольном виджете. */
export function MiniPlans({ plans, clock }: { plans: readonly MiniPlan[]; clock: string }) {
  const ahead = plans.filter((plan) => plan.time > clock).slice(0, 2);
  if (!ahead.length) return null;

  return (
    <span className="wv-mini-plans">
      {ahead.map(({ time, title, color }, i) => (
        <span key={`${time}:${title}:${i}`} title={`${time} ${title}`} style={{ "--c": color } as CSSProperties}>
          <b>{time}</b>{title}
        </span>
      ))}
    </span>
  );
}

/** Залитая отметка привычки — как HABIT_TICK в desktop/renderer/habitmark.js. */
export const HABIT_TICK = <svg viewBox="0 0 18 18" aria-hidden="true"><circle className="bg" cx="9" cy="9" r="8" /><path className="fg" d="M5.5 9.2l2.3 2.3 4.6-4.8" /></svg>;

/** Привычка «несколько раз в день»: кольцо из need долей, отмеченные — зелёные (как HABIT_RING в widget.js). */
export function HabitRing({ n, need }: { n: number; need: number }) {
  const r = 8, c = 2 * Math.PI * r, seg = c / need;
  return (
    <svg viewBox="0 0 18 18" aria-hidden="true" style={{ transform: "rotate(-90deg)" }}>
      {Array.from({ length: need }, (_, i) => <circle key={i} cx="9" cy="9" r={r} className={i < n ? "on" : "off"} strokeDasharray={`${seg - 1.6} ${c - seg + 1.6}`} strokeDashoffset={-i * seg} />)}
    </svg>
  );
}

/** Группа привычек в примере (шаг 60): цвет 0..5 (токены --hgrp-N), час строки, сделано из скольких, порог, серия, раскрыта ли. */
export interface GroupLook { t: string; color: number; at?: string; done: number; total: number; need?: number; streak?: number; open?: boolean }
/** Цвет группы для строк примера — переменная --gc. */
export const groupVar = (color: number) => ({ "--gc": color >= 1 && color <= 5 ? `var(--hgrp-${color})` : undefined }) as CSSProperties;
/** Строка группы — как li.grow в desktop/renderer/panel.js (groupItem): кольцо долями в цвете группы (засчитана — галочка),
 *  час, название, «2/4», при пороге «достаточно N», серия и шеврон. Кружка «отметить всю группу» в строке нет. */
export function GroupRow({ g, k, cls = "" }: { g: GroupLook; k?: string; cls?: string }) {
  const need = g.need && g.need < g.total ? g.need : g.total;
  const closed = g.total > 0 && g.done >= need;
  return (
    <li className={`wv-grow${g.open ? " open" : ""}${cls ? ` ${cls}` : ""}`} data-k={k} style={groupVar(g.color)} title={`${g.t}: сделано ${g.done} из ${g.total}`}>
      <span className={`wv-mark ${closed ? "done" : "multi"}`}>{closed ? HABIT_TICK : <HabitRing n={Math.min(g.done, g.total)} need={Math.max(1, g.total)} />}</span>
      {g.at && <b className="wv-gtm">{g.at}</b>}
      <span className="t"><b>{g.t}</b></span>
      <span className="wv-gmeta">
        <span>{g.done}/{g.total}</span>
        {!closed && need < g.total && <span>достаточно {need}</span>}
        {(g.streak ?? 0) >= 2 && <span>🔥{g.streak}</span>}
      </span>
      <span className="wv-chev" aria-hidden="true">▾</span>
    </li>
  );
}

/** Две кнопки шапки панели: «свернуть» и «полная версия» (desktop/renderer/widget.html, .gear). */
export const HEAD_GEARS = <>
  <span className="wv-gear"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 12h12" /></svg></span>
  <span className="wv-gear"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M14 4h6v6M20 4l-8 8M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" /></svg></span>
</>;

/** Значки строки ввода: «+» слева, история (часы) справа, микрофон и «отправить» на круглой кнопке. */
export const ICON_PLUS = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>;
export const ICON_HISTORY = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
export const ICON_MIC = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>;
export const ICON_SEND = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5.5 11.5L12 5l6.5 6.5" /></svg>;
