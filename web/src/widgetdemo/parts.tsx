// Общие части двух копий виджета на сайте (screens/Widget.tsx и widgetdemo/WidgetDemo.tsx): значки шапки и строки ввода,
// строки планов, отметка привычки, прогресс курса и свёрнутая карточка. Рисуются общими классами .wv-* (web/src/styles.css).
import type { CSSProperties } from "react";
import { toMin } from "../timechart";
import type { Plan } from "./engine";

/** Вариант В. Только у ближайшего плана время перед названием и залитая точка цвета плана. */
export function PlanRows({ plans, sub, now, hover }: { plans: Plan[]; sub: string; now?: boolean; hover?: string | null }) {
  if (!plans.length) return null;
  return <div className="wv-next"><div className="wv-rows">
    {plans.map((p, index) => {
      const current = index === 0;
      const k = `plan:${p.title}`;
      const cls = ["wv-row", current && "wv-hero", p.fresh && "arrive", hover === k && "hov"].filter(Boolean).join(" ");
      const title = <span data-k={`${k}:t`}>{p.title}</span>;
      return (
        <div key={`${p.title}|${p.time}`} className={cls} data-k={k} style={current ? { "--c": p.color } as CSSProperties : undefined}>
          <i />
          {current ? <><b>{p.time}</b><span>{title}<em className={now ? "now" : /\sч/.test(sub) ? "far" : undefined}>{sub}</em></span></>
            : <>{title}{p.time && <b>{p.time}</b>}</>}
        </div>
      );
    })}
  </div></div>;
}

/** Дни курса считаются отдельно от повторов за сегодня. */
export function CourseMeter({ days, total }: { days: number; total: number }) {
  return <span className={`wv-course${days === total ? " done" : ""}`} title={`Пройдено дней курса · ${days} из ${total}`}>
    <span><i style={{ width: `${100 * days / total}%` }} /></span>{days}/{total}
  </span>;
}

type MiniPlan = { time: string; endTime?: string; title: string; color: string; done?: boolean };
type MiniWidgetProps = { plans: readonly MiniPlan[]; clock: string; day: string; habitDone: number; habitTotal: number };
const MINI_EMPTY = ["Сегодня отдыхаем", "День без спешки", "Свободный день", "Сегодня спокойно",
  "Сегодня без дел", "Можно выдохнуть", "На сегодня пусто", "День в своём ритме"];
const MINI_DONE = ["Всё выполнено", "На сегодня всё", "Всё на сегодня", "День закрыт"];

// Обе копии только показывают галочку. Нажатие ничего не меняет.
const MINI_CHECK = <svg className="wv-mini-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" /></svg>;

/** Соседние даты выбирают из разных половин пула, как на ПК. */
function miniDayPhrase(day: string, phrases: readonly string[]): string {
  const date = Date.parse(day) / 86_400_000;
  const half = phrases.length / 2;
  let hash = Math.imul(date ^ (date >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return phrases[(date & 1) * half + ((hash ^ (hash >>> 16)) >>> 0) % half];
}

/** Свёрнутая карточка в обеих копиях программы: каждый план и привычка дня дают один шаг, задачи в счёт не входят. */
export function MiniWidget({ plans, clock, day, habitDone, habitTotal }: MiniWidgetProps) {
  const done = habitDone + plans.filter((plan) => plan.done).length;
  const total = habitTotal + plans.length;
  const full = total > 0 && done === total;
  const quiet = !total || full;
  const now = toMin(clock);
  const timed = plans.filter((plan) => !plan.done && plan.time).sort((a, b) => a.time.localeCompare(b.time));
  const current = timed.find((plan) => plan.time <= clock && now < (plan.endTime ? toMin(plan.endTime) : toMin(plan.time) + 30));
  const ahead = timed.filter((plan) => plan.time > clock).slice(0, 2);
  const minutes = ahead.length ? toMin(ahead[0].time) - now : 0;
  const countdown = current || minutes > 60 || !minutes ? "" : minutes === 60 ? "через 1 ч" : `через ${minutes} мин`;
  const label = !total ? miniDayPhrase(day, MINI_EMPTY)
    : full ? miniDayPhrase(day, MINI_DONE)
    : !current && !countdown && clock < "11:00" ? "Доброе утро ☀" : "Дела на сегодня";
  return (
    <div className="wv-mini">
      <span className="mc">{clock}</span>
      <span className="mt">
        <span className={quiet ? "wv-mini-quiet" : undefined}>{label}</span>
        {!quiet && <small>{done} из {total}</small>}
      </span>
      <span className={`ring${total ? "" : " empty"}`} title={total ? `Сделано ${done} из ${total}` : "Сегодня без дел"}>
        <svg viewBox="0 0 40 40" aria-hidden="true">
          {full ? <>
            <circle className="finish-outline" cx="20" cy="20" r="13" />
            <path className="tick" d="M15 20.3l3.3 3.3 6.7-7.1" />
          </> : <>
            <circle className="track" cx="20" cy="20" r="16.5" />
            {done > 0 && <circle className="arc" cx="20" cy="20" r="16.5" pathLength="100" strokeDasharray={`${done / total * 100} 100`} />}
          </>}
        </svg>
      </span>
      {current && <span className="wv-mini-current" title={current.title}>
        <b>{current.endTime ? `${current.time}–${current.endTime}` : current.time}</b>
        <span>{current.title}</span>
        {MINI_CHECK}
      </span>}
      {ahead.length > 0 && <span className="wv-mini-plans">
        {ahead.map(({ time, title, color }, i) => {
          const nearest = i === 0 && countdown;
          return (
            <span key={`${time}:${title}:${i}`} title={`${time} ${title}`} className={nearest ? "nearest" : undefined} style={{ "--c": color } as CSSProperties}>
              <span className="wv-mini-when"><b>{time}</b>{nearest && <span>{countdown}</span>}</span>
              <span className="wv-mini-title">{title}</span>
              {nearest && MINI_CHECK}
            </span>
          );
        })}
      </span>}
    </div>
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

/** Группа привычек в примере (шаг 60): цвет 0..5 (токены --hgrp-N), сделано из скольких, порог, серия, раскрыта ли. */
export interface GroupLook { t: string; color: number; done: number; total: number; need?: number; streak?: number; open?: boolean }
/** Цвет группы для строк примера — переменная --gc. */
export const groupVar = (color: number) => ({ "--gc": color >= 1 && color <= 5 ? `var(--hgrp-${color})` : undefined }) as CSSProperties;
/** Заголовок группы в обеих копиях виджета. Галочка у счётчика означает зачёт группы, порог есть в подсказке. */
export function GroupRow({ g, k, cls = "" }: { g: GroupLook; k?: string; cls?: string }) {
  const need = g.need && g.need < g.total ? g.need : g.total;
  const closed = g.total > 0 && g.done >= need;
  return (
    <li className={`wv-grow${g.open ? " open" : ""}${cls ? ` ${cls}` : ""}`} data-k={k} style={groupVar(g.color)}
      title={`${g.t}: сделано ${g.done} из ${g.total}${need < g.total ? `, достаточно ${need}` : ""}`}>
      <span className="t"><b>{g.t}</b>{(g.streak ?? 0) >= 2 && <span className="wv-flame">🔥{g.streak}</span>}</span>
      <span className={closed ? "wv-gmeta done" : "wv-gmeta"}>
        {closed && HABIT_TICK}{g.done}/{g.total}
      </span>
      <svg className="wv-chev" aria-hidden="true" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" /></svg>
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
