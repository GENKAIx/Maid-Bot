// Общие части двух копий виджета на сайте (screens/Widget.tsx и widgetdemo/WidgetDemo.tsx): значки шапки и строки ввода,
// строки планов, отметка привычки, прогресс курса и свёрнутая карточка. Рисуются общими классами .wv-* (web/src/styles.css).
import { type CSSProperties, type ReactNode, type Ref, useId, useLayoutEffect, useRef, useState } from "react";
import type { DemoGroup, GroupAction } from "./group";
import { GroupIcon } from "../GroupIcon";
import { WidgetSection } from "./WidgetSection";
import { plural } from "../format";
import { toMin } from "../timechart";
import type { Plan } from "./engine";

/** В обоих примерах подаётся расписание одного дня. Берём общий старт только у текущих
 *  или, если ничего не идёт, у ближайших в пределах часа. Конец у каждого плана свой. */
function schedule(plans: readonly Plan[], clock: string) {
  const now = toMin(clock);
  const open = plans.filter((p) => {
    if (p.done) return false;
    if (!p.time || p.time > clock) return true;
    const end = p.endTime ? toMin(p.endTime) : toMin(p.time) + 30;
    return end < toMin(p.time) || now < end;
  });
  const timed = open.filter((p) => p.time).sort((a, b) => a.time.localeCompare(b.time));
  const first = timed[0];
  const minutes = first ? toMin(first.time) - now : Infinity;
  const current = minutes <= 0 ? first : null;
  const countdown = current || minutes > 60 ? "" : minutes === 60 ? "через 1 ч" : `через ${minutes} мин`;
  // Как в mini.js jointPlans, более раннее длинное дело не заслоняет начавшуюся вместе пару.
  let group: Plan[] | null = null;
  for (let i = 0; i < timed.length; ) {
    const time = timed[i].time;
    if (time > clock && (i > 0 || !countdown)) break;
    let end = i + 1;
    while (timed[end]?.time === time) end++;
    if (end - i > 1) group = timed.slice(i, end);
    i = end;
  }
  const ahead = timed.filter((p) => p.time > clock && !group?.includes(p)).slice(0, 2);
  return { open, current, countdown, group, ahead };
}

const dealCount = (n: number) => `${n} ${plural(n, "дело", "дела", "дел")}`;

function Together({ plans, countdown, mini }: { plans: Plan[]; countdown: string; mini?: boolean }) {
  const [all, setAll] = useState(false);
  const more = plans.length - 3;
  return <div className={`wv-together${countdown ? " soon" : ""}`}>
    <div className="wv-together-head">
      <svg viewBox="0 0 16 16" aria-hidden="true">{countdown
        ? <><circle cx="8" cy="8" r="6" /><path d="M8 4v4l3 2" /></>
        : <path d="M1 8h4l2-5 3 10 2-5h3" />}</svg>
      <span>{countdown || "Сейчас"} · {dealCount(plans.length)}</span>
      <b>{plans[0].time}</b>
    </div>
    {(all ? plans : plans.slice(0, 3)).map((p, i) =>
      <div className="wv-together-row" key={i}>
        <i style={{ backgroundColor: p.color }} />
        <span>{p.title}</span>
        {p.endTime && <small>до {p.endTime}</small>}
        {mini && MINI_CHECK}
      </div>
    )}
    {more > 0 && <button type="button" aria-expanded={all} onClick={() => setAll(!all)}>
      {all ? "− Свернуть" : `+ Ещё ${dealCount(more)}`}
    </button>}
  </div>;
}

/** У всех планов время справа. У ближайшего полное название, отсчёт под ним и залитая точка цвета плана. */
export function PlanRows({ plans, clock, sub, now, hover, interactive }: { plans: Plan[]; clock: string; sub: string; now?: boolean; hover?: string | null; interactive?: boolean }) {
  const { open, group, countdown } = schedule(plans, clock);
  if (!open.length) return null;
  return <WidgetSection kind="plans" done={0} total={open.length} interactive={interactive}>
    <div className="wv-next"><div className="wv-rows">
    {group && <Together key={group[0].time} plans={group} countdown={countdown} />}
    {open.map((p, index) => {
      if (group?.includes(p)) return null;
      const current = !group && index === 0;
      const k = `plan:${p.title}`;
      const cls = ["wv-row", current && "wv-hero", p.fresh && "arrive", hover === k && "hov"].filter(Boolean).join(" ");
      const title = <span data-k={`${k}:t`}>{p.title}</span>;
      return (
        <div key={`${p.title}|${p.time}|${index}`} className={cls} data-k={k} style={current ? { "--c": p.color } as CSSProperties : undefined}>
          <i />
          {current ? <span>{title}<em className={now ? "now" : /\sч/.test(sub) ? "far" : undefined}>{sub}</em></span> : title}
          {p.time && <b>{p.time}</b>}
        </div>
      );
    })}
    </div></div>
  </WidgetSection>;
}

const canMove = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Серию подсвечиваем только при увеличении числа, не при повторном открытии. */
export function WidgetFlame({ streak }: { streak: number }) {
  const fire = useRef<HTMLElement>(null);
  const previous = useRef(streak);
  useLayoutEffect(() => {
    if (streak > previous.current && fire.current && canMove()) {
      fire.current.animate([
        { transform: "scale(1)" },
        { transform: "scale(1.46) rotate(-8deg)", filter: "brightness(1.4) drop-shadow(0 0 3px var(--warn))", offset: .38 },
        { transform: "scale(.96) rotate(5deg)", offset: .76 },
        { transform: "scale(1)" },
      ], { duration: 570, easing: "cubic-bezier(.2,.8,.2,1)" });
      fire.current.nextElementSibling?.animate([{ transform: "translateY(50%)", opacity: 0 }, { transform: "translateY(0)", opacity: 1 }], 380);
    }
    previous.current = streak;
  }, [streak]);
  return streak >= 2 ? <span className="wv-flame"><i ref={fire}>🔥</i><span>{streak}</span></span> : null;
}

/** Дни курса считаются отдельно от повторов за сегодня. */
export function CourseMeter({ days, total }: { days: number; total: number }) {
  const sheen = useRef<HTMLElement>(null);
  const previous = useRef(days);
  useLayoutEffect(() => {
    if (days > previous.current && canMove()) {
      sheen.current?.animate([{ transform: "translateX(-100%)" }, { transform: "translateX(100%)" }], { duration: 760, easing: "ease-out" });
    }
    previous.current = days;
  }, [days]);
  return <span className={`wv-course${days === total ? " done" : ""}`} title={`Пройдено дней курса · ${days} из ${total}`}>
    <span><i style={{ width: `${100 * days / total}%` }} /><em ref={sheen} /></span>{days}/{total}
  </span>;
}

type MiniWidgetProps = { plans: readonly Plan[]; clock: string; day: string; habitDone: number; habitTotal: number; children?: ReactNode };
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
export function MiniWidget({ plans, clock, day, habitDone, habitTotal, children }: MiniWidgetProps) {
  const done = habitDone + plans.filter((plan) => plan.done).length;
  const total = habitTotal + plans.length;
  const full = total > 0 && done === total;
  const quiet = !total || full;
  const { current, ahead, countdown, group } = schedule(plans, clock);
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
      {group ? <Together key={group[0].time} plans={group} countdown={countdown} mini /> : current && <span className="wv-mini-current" title={current.title}>
        <b>{current.endTime ? `${current.time}–${current.endTime}` : current.time}</b>
        <span>{current.title}</span>
        {MINI_CHECK}
      </span>}
      {ahead.length > 0 && <span className="wv-mini-plans">
        {ahead.map(({ time, title, color }, i) => {
          const nearest = !group && i === 0 && countdown;
          return (
            <span key={`${time}:${title}:${i}`} title={`${time} ${title}`} className={nearest ? "nearest" : undefined} style={{ "--c": color } as CSSProperties}>
              <span className="wv-mini-when"><b>{time}</b>{nearest && <span>{countdown}</span>}</span>
              <span className="wv-mini-title">{title}</span>
              {nearest && MINI_CHECK}
            </span>
          );
        })}
      </span>}
      {children}
    </div>
  );
}

/** Залитая отметка привычки — как HABIT_TICK в desktop/renderer/habitmark.js. */
export const HABIT_TICK = <svg viewBox="0 0 18 18" aria-hidden="true"><circle className="bg" cx="9" cy="9" r="8" /><path className="fg" d="M5.5 9.2l2.3 2.3 4.6-4.8" /></svg>;


/** В обоих примерах сравниваем напоминание с часами виджета, в том числе для записи «7:30». */
export function HabitTime({ time, clock }: { time?: string; clock?: string }) {
  if (!time) return null;
  const past = clock && toMin(time) < toMin(clock);
  return <span className={past ? "wv-mtm past" : "wv-mtm"}>{time}</span>;
}

/** Привычка «несколько раз в день»: кольцо из need долей, отмеченные — зелёные (как HABIT_RING в widget.js). */
export function HabitRing({ n, need }: { n: number; need: number }) {
  const r = 8, c = 2 * Math.PI * r, seg = c / need;
  return (
    <svg viewBox="0 0 18 18" aria-hidden="true" style={{ transform: "rotate(-90deg)" }}>
      {Array.from({ length: need }, (_, i) => <circle key={i} cx="9" cy="9" r={r} className={i < n ? "on" : "off"} strokeDasharray={`${seg - 1.6} ${c - seg + 1.6}`} strokeDashoffset={-i * seg} />)}
    </svg>
  );
}

/** Вне группы одну дату показываем сразу. В группе даже один будущий шаг остаётся за плюсом. */
export function LaterHabits({ items, open, onToggle, group, disabled }: {
  items: DemoGroup["later"]; open: boolean; onToggle?: () => void; group?: string; disabled?: boolean;
}) {
  const panelId = useId();
  if (!items.length) return null;
  const rows = items.map((h) => (
    <li key={h.t} className="wv-mem wv-later">
      <i className="wv-dot" aria-hidden="true" />
      <span className="t">{h.t}</span>
      <span className="wv-when">{[h.when, h.at].filter(Boolean).join(" ")}</span>
    </li>
  ));
  if (!group && items.length === 1) return rows;
  const label = open ? "Скрыть другие дни" : `Ещё ${items.length} в другие дни`;
  return <>
    <li className="wv-mem wv-other">
      <span className="wv-switch" data-k={group ? "group:later" : "habits:later"} aria-hidden="true">
        {open ? <svg viewBox="0 0 24 24"><path d="M5 12h14" /></svg> : ICON_PLUS}
      </span>
      <span className="t">{label}</span>
      {onToggle && <button type="button" className="wv-group-action" disabled={disabled}
        aria-label={`${label} · ${group ?? "Без группы"}`} aria-expanded={open} aria-controls={group ? undefined : panelId} onClick={onToggle} />}
    </li>
    {group ? open && rows : (
      <li id={panelId} className="wv-section-body wv-free-days" aria-hidden={!open}>
        <div><ul className="wv-list">{rows}</ul></div>
      </li>
    )}
  </>;
}

/** Группа привычек в примере (шаг 60): цвет 0..5 (токены --hgrp-N), сделано из скольких, порог, серия, раскрыта ли. */
export interface GroupLook extends DemoGroup { done: number; total: number; need?: number }
/** Цвет группы для строк примера — переменная --gc. */
export const groupVar = (color: number) => ({ "--gc": color >= 1 && color <= 5 ? `var(--hgrp-${color})` : undefined }) as CSSProperties;
/** Один отрезок на сегодняшнюю привычку. При досрочном зачёте сохраняем шкалу рядом с галочкой. */
export function GroupRow({ g, k, cls = "", clock, pressed, sparks, onAction, toggleRef }: {
  g: GroupLook; k?: string; cls?: string; clock?: string; pressed?: string | null; sparks?: ReactNode;
  onAction?: (action: GroupAction) => void; toggleRef?: Ref<HTMLButtonElement>;
}) {
  const need = g.need && g.need < g.total ? g.need : g.total;
  const closed = g.total > 0 && g.done >= need;
  const next = g.rows.find((h) => !h.done);
  const highlight = useRef<HTMLSpanElement>(null);
  const previous = useRef<number | null>(null);
  useLayoutEffect(() => {
    const strip = highlight.current;
    const top = g.open && strip?.parentElement ? strip.parentElement.offsetTop + strip.offsetTop : null;
    if (strip && top !== null && previous.current !== null && previous.current !== top && canMove()) {
      strip.animate([{ transform: `translateY(${previous.current - top}px)`, opacity: 0 }, { transform: "translateY(0)", opacity: 1 }],
        { duration: 400, easing: "cubic-bezier(.2,.8,.2,1)" });
    }
    previous.current = top;
  }, [g.open, next?.t]);
  return (<>
    <li className={`wv-grow${g.open ? " open" : ""}${g.celebrating ? " celebrate" : ""}${cls ? ` ${cls}` : ""}`} data-k={k} style={groupVar(g.color)}
      title={`${g.t}: сделано ${g.done} из ${g.total}${need < g.total ? `, достаточно ${need}` : ""}`}>
      <GroupIcon icon={g.icon} open={g.open} />
      <span className="t"><b>{g.t}</b><WidgetFlame streak={g.streak} /></span>
      <span className={closed ? "wv-gmeta done" : "wv-gmeta"}>
        {closed && HABIT_TICK}
        {g.total === 0 ? g.later[0]?.when : g.done < g.total &&
          <span className="wv-steps" role="img" aria-label={`Выполнено ${g.done} из ${g.total}`}>
            {Array.from({ length: g.total }, (_, i) => <i key={i} data-filled={i < g.done || undefined} />)}
          </span>}
      </span>
      {onAction && <button type="button" className="wv-group-action" ref={toggleRef} aria-expanded={g.open}
        aria-label={`${g.t}, сделано ${g.done} из ${g.total}`} onClick={() => onAction("fold")} />}
    </li>
    <li className="wv-group-body" aria-hidden={!g.open}>
      <ul className="wv-list" style={groupVar(g.color)}>
        {g.rows.map((h) => {
          const key = `gmem:${h.t}`, mark = `${key}:mark`;
          return (
            <li key={key} className={`wd-habit wv-mem${h.done ? " hdone" : ""}`} data-k={key} data-next={h === next || undefined}>
              {h === next && <span ref={highlight} className="wv-next-strip" aria-hidden="true" />}
              <span className={`wv-mark${h.done ? " done" : ""}${pressed === mark ? " pressed" : ""}`} data-k={mark}>
                {h.done ? HABIT_TICK : null}
                {pressed === mark && sparks}
              </span>
              <span className="t" data-k={`${key}:t`}>{h.t}</span>
              <HabitTime time={h.at} clock={clock} />
              {onAction && <button type="button" className="wv-group-action" disabled={!g.open} aria-label={h.t}
                aria-pressed={!!h.done} onClick={() => onAction({ mark: h.t })} />}
            </li>
          );
        })}
        <LaterHabits items={g.later} open={g.laterOpen} group={g.t} disabled={!g.open}
          onToggle={onAction && (() => onAction("later"))} />
      </ul>
    </li>
  </>);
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
