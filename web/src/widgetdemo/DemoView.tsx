// Отрисовка копии виджета на «Возможностях» по состоянию движка (engine.ts). Панель, шапка с полоской опыта, списки и строка
// ввода — теми же классами .wv-*, что копия в «Настройки → Виджет» (web/src/styles.css); всё, чего там нет (карточки облачка,
// левая панель, меню, курсор, искры), — классы .wd-* из demo.css, числа взяты из desktop/renderer/style.css.
// Без импорта стилей и картинок: файл рисуется и в тестах (react-dom/server).
import { type CSSProperties, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../icons";
import { CARD_KIND, type Card, type LpKind } from "./demos";
import { planCount, type AlRow, type Bubble, type DemoState, type Habit, type Lp, type Menu, type Plan } from "./engine";
import { MAID_W, typeTimes, WIDGET_ACCENT } from "./look";
import { otherHabits } from "./group";
import { CourseMeter, GroupRow, HABIT_TICK, HEAD_GEARS, HabitRing, HabitTime, ICON_HISTORY, ICON_MIC, ICON_PLUS, ICON_SEND, LaterHabits, MiniWidget, PlanRows, WidgetFlame } from "./parts";
import { WidgetSection } from "./WidgetSection";
import { TaskAppearance, TaskLists } from "./TaskLists";

/** Размеры сцены: широкая — с левой панелью рядом (как окно виджета 620 px), узкая — одна панель, левая выезжает поверх неё. */
export const STAGE = { wide: { w: 620, h: 730 }, solo: { w: 400, h: 760 } };

const q = (k: string) => `[data-k="${k.replace(/["\\]/g, "\\$&")}"]`;
const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/** Искры отметки: кольцо и семь точек, как у галочки в программе (style.css .ring, .spark). */
function Sparks() {
  return <>
    <b className="wd-ring" />
    {Array.from({ length: 7 }, (_, i) => {
      const a = (i / 7) * 6.283, d = 15 + (i % 3) * 4.5;
      return <b key={i} className="wd-spark" style={{ "--dx": `${(Math.cos(a) * d).toFixed(1)}px`, "--dy": `${(Math.sin(a) * d).toFixed(1)}px` } as CSSProperties} />;
    })}
  </>;
}

/** Рина: поза подгружается, когда понадобилась; пока грузится — прежняя, не нашлась — неподвижный кадр. */
function Maid({ pose }: { pose: string }) {
  const [shown, setShown] = useState(pose);
  useEffect(() => {
    if (pose === shown) return;
    const im = new Image();
    im.onload = () => setShown(pose);
    im.onerror = () => setShown("idle-still");
    im.src = `/maid/${pose}.webp`;
    return () => { im.onload = im.onerror = null; };
  }, [pose]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="wv-maid" data-k="maid">
      <img src={`/maid/${shown}.webp`} alt="" onError={(e) => { const im = e.currentTarget; if (!im.src.endsWith("/maid/idle-still.webp")) im.src = "/maid/idle-still.webp"; }} />
      <span className="wv-zz">z</span><span className="wv-zz b">z</span>
    </div>
  );
}

/** Карточка записи — разметка bubbleCard из desktop/renderer/bubble.js: значок вида, «Вид название», подробность второй строкой. */
const cardIcons = { event: "plans", task: "check", habit: "repeat", date: "features", diary: "diary", note: "notes",
  memory: "profile", trait: "profile", metric: "stats", money: "money", mark: "check", edit: "edit" };
function CardRow({ c, i, rail }: { c: Card; i: number; rail: boolean }) {
  const week = !rail && c.kind === "habit";
  const quote = !rail && (c.kind === "diary" || c.kind === "trait");
  const value = !rail && c.kind === "metric";
  const steps = !rail && c.kind === "mark" && c.detail;
  return (
    <div title={CARD_KIND[c.kind][1]} className={cx("wd-card", `k-${c.kind}`, rail && "rail", c.flash && "flash")} style={{ animationDelay: `${160 + i * 140}ms` }}>
      {!week && !quote && !steps && <span className="wd-card-icon"><Icon name={cardIcons[c.kind]} size={15} /></span>}
      <div className="wd-card-body">
        {c.time && <em className="wd-time">{c.time}</em>}
        {value && <strong>{c.detail}</strong>}
        <b>{quote ? `«${c.title}»` : c.title}</b>
        {week && <div className="wd-week">{["Пн","Вт","Ср","Чт","Пт","Сб","Вс"].map((day, i) =>
          <span key={day} className={(c.days ?? "1234567").includes(String(i + 1)) ? "chosen" : ""}>{day}</span>)}</div>}
        {steps && <div className="wd-step" />}
        {c.annual && <div className="wd-repeat"><em>{c.annual}</em><em>Каждый год</em></div>}
        {c.detail && !value && <em>{c.detail}</em>}
        {c.sum && <div className="wd-sum">Сегодня <strong>{c.sum}</strong></div>}
      </div>
    </div>
  );
}

/** Меню ответа и напоминания. Как и в остальных сценах, нажимает только курсор примера. */
function AnswerMenu({ b, hit }: { b: Bubble; hit: string | null }) {
  const edit = b.edit;
  if (!edit) return null;
  const when = b.hero ? "Перенести" : "Поправить время";
  if (edit.kind === "menu") {
    const card = b.cards?.[0], task = card?.kind === "task";
    return <div className="wd-answer">
      <div data-k="bub:time"><Icon name={task ? "plans" : "clock"} size={16} />{task ? "Изменить срок" : when}
        {!task && <small>{b.hero?.time ?? card?.detail?.slice(-5)}</small>}</div>
      <div><Icon name="edit" size={16} />Изменить название</div>
      <div data-k="bub:rina"><Icon name="features" size={16} />Попросить Рину</div>
      {b.hero ? <div className="wd-skip"><Icon name="skip" size={16} />Пропустить план</div>
        : <div data-k="bub:undo" className={cx("wd-undo", hit === "bub:undo" && "hit")}><Icon name="undo" size={16} />Отменить запись</div>}
    </div>;
  }
  const time = edit.kind === "time";
  return <div className="wd-answer wd-edit">
    <div><Icon name="chevron-left" size={16} />{time ? when : "Попросить Рину"}</div>
    {time && b.hero && <>
      <div className="wd-move-week">
        {["пн", "вт", "ср", "чт", "пт", "сб", "вс"].map((day, i) =>
          <span key={day} className={cx("wd-move-day", i === 0 && "on", i > 4 && "off")}>
            <b>{i + 7}</b>{day}{i === 0 && <span>({b.hero?.todayCount})</span>}
          </span>)}
        <span><Icon name="plans" size={15} /></span>
      </div>
      <div className="wd-move-when">Сегодня, 7 декабря, Пн</div>
    </>}
    {time ? <div className="wd-time-edit"><span>−15</span><strong>{edit.value}</strong><span data-k="bub:later">+15</span></div>
      : <div className="wd-ask">{edit.value}<i className="wd-car" /></div>}
    <div className="wd-apply">
      <span data-k="bub:save" className={hit === "bub:save" ? "hit" : undefined}>{time ? b.hero ? "Перенести" : "Сохранить" : "Попросить"}</span>
    </div>
  </div>;
}

/** Пока печатается текст, кнопки прозрачны, как в программе. */
function Bub({ b, still, hit, bubRef }: { b: Bubble; still: boolean; hit: string | null; bubRef: RefObject<HTMLDivElement> }) {
  const chars = [...b.text];
  const typed = b.type && !still;
  const [n, setN] = useState(typed ? 0 : chars.length);
  const [done, setDone] = useState(!typed);
  useEffect(() => {
    if (!typed) return;
    const ids = typeTimes(chars).map((t, k) => window.setTimeout(() => { setN(k + 1); if (k === chars.length - 1) setDone(true); }, t));
    return () => ids.forEach(clearTimeout);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const on = (i: number) => done || !b.type || i < n;
  const letters = chars.map((ch, i) => <i key={i} className={on(i) ? "tw on" : "tw"}>{ch}</i>);
  const mark = b.marker ? b.text.indexOf(b.marker) : -1;
  const from = mark < 0 ? 0 : [...b.text.slice(0, mark)].length;
  const to = from + (b.marker ? [...b.marker].length : 0);
  const ex = b.extra;
  // Сохранить исходные номера для курсора примера. В самом облачке главная кнопка справа.
  const main = b.auto === 0 ? 1 : 0;
  const actions = (b.acts ?? []).map((a, i) => <span key={a} data-k={`bub:act${i}`} className={cx(i === main && "main", i === b.auto && "auto", hit === `bub:act${i}` && "hit")}>
    {a.replace(/^(?:✅|✖|⏰)\s*/u, "")}
  </span>);
  const acts = <>{actions.filter((_, i) => i !== main)}{actions[main]}</>;
  const saved = b.undo && !!b.cards?.length;
  return (
    <div ref={bubRef} className={cx("wv-bubble wd-bubble", !done && b.type && "typing")}>
      {b.label && <div className="wv-label">{b.label}</div>}
      {b.hero && <div className="wd-hero"><span className="wd-time">{b.hero.time}</span><span className="wd-what">{b.hero.what}</span></div>}
      {b.hero && <div className="wd-sub">{b.hero.sub}</div>}
      {(b.text || b.heard) && <div className="wd-text">
        {b.heard && <div className="wd-heard">🎙 {b.heard}</div>}
        {mark < 0 ? letters : <>{letters.slice(0, from)}<span className={cx("wd-marker", on(to - 1) && "go")}>{letters.slice(from, to)}</span>{letters.slice(to)}</>}
      </div>}
      {ex?.kind === "morning" && <div className="wd-block">
        <div className="wd-plans">{ex.plans.map(([t, w]) => <div key={t}><b>{t}</b><span>{w}</span></div>)}</div>
        <div className="wd-note">{ex.note}</div>
      </div>}
      {ex?.kind === "made" && <div className="wd-block"><div className="wd-pills"><span>{ex.text}</span></div></div>}
      {b.cards && <div className="wd-cards">{b.cards.map((c, i, cards) => <CardRow key={`${c.title}|${c.detail ?? ""}`} c={c} i={i} rail={cards.length > 1} />)}</div>}
      {!b.hero && (actions.length > 0 || !saved && (b.undo || b.close)) && <div className="wd-acts">
        {!saved && b.close !== false && <span className={cx("ghost life", b.undo && "timed")} data-k="bub:x">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle className="life-ring" cx="12" cy="12" r="10" /><path className="x" d="M8.5 8.5l7 7M15.5 8.5l-7 7" /></svg>
        </span>}
        {!saved && b.undo && <span data-k="bub:undo">↩ Отменить</span>}
        {acts}
      </div>}
      {(saved || b.hero) && <div className="wd-acts wd-saved">
        <span data-k="bub:more" className={cx("wd-more", b.edit && "active")}><Icon name="more" size={20} /></span>
        {b.hero ? acts : <span data-k="bub:x" className="main life timed">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle className="life-ring" cx="12" cy="12" r="10" style={{ animationDuration: `${16 + b.cards!.length * .9}s` }} /><path className="x" d="M8 12l2.5 2.5L16 9" /></svg>
          Закрыть
        </span>}
      </div>}
      {(saved || b.hero) && <AnswerMenu b={b} hit={hit} />}
    </div>
  );
}

// ===== Левая панель: графики (desktop/renderer/charts.js), привычка (leftpanel.js lpHabitHtml), «Планы дня» (clock.js),
// панель дел под ⏰ (alarmside.js) =====
const IC = {
  full: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" /></svg>,
  x: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>,
  bell: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 11.5V7a4 4 0 0 1 8 0v4.5l1 1H3l1-1ZM6.6 14a1.6 1.6 0 0 0 2.8 0" /></svg>,
  cal: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h11v9h-11zM2.5 7.5h11M5.5 2.5v3M10.5 2.5v3" /></svg>,
  chev: <svg className="wd-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg>,
  tick: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" /></svg>,
  flame: <svg className="wd-flame" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5c.5 2.5 3.5 4 3.5 7.5a3.5 3.5 0 0 1-7 0c0-1.5.7-2.5 1.5-3.3.2 1 .7 1.6 1.3 1.8C7 5.5 7 3.5 8 1.5z" /></svg>,
  calDay: <svg className="wd-calico" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="2.2" /><path d="M2 6.5h12M5.5 1.6v3M10.5 1.6v3" /><circle cx="5.4" cy="9.4" r=".9" /><circle cx="8" cy="9.4" r=".9" /><circle cx="10.6" cy="9.4" r=".9" /></svg>,
  trash: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5v-2h3v2M4.5 4.5l.5 9h6l.5-9" /></svg>,
};
const DAYS7 = ["вт", "ср", "чт", "пт", "сб", "вс", "сег"];

function LpHead({ color, title }: { color: string; title: string }) {
  return <div className="wd-lp-head"><i className="wd-mdot" style={{ background: color }} /><b className="wd-lp-title">{title}</b><span className="wd-lp-btn">{IC.full}</span><span className="wd-lp-btn x">{IC.x}</span></div>;
}
function LpNums({ rows, chip }: { rows: [string, string][]; chip?: string }) {
  return <div className="wd-nums">{rows.map(([label, v], i) => <div key={label}><small>{label}</small><b>{v}</b>{chip && i === 0 && <span className="wd-chip"><i>✓</i>{chip}</span>}</div>)}</div>;
}
/** Столбики за 7 дней: серые, сегодняшний — цветом акцента. */
function LpBars({ v, rise }: { v: number[]; rise?: boolean }) {
  const mx = Math.max(...v), st = 254 / 7;
  return (
    <div className="wd-graph"><svg viewBox="0 0 254 118">
      {v.map((x, i) => {
        const h = Math.max(3, (x / mx) * 74), c = st * i + st / 2, today = i === 6;
        return <g key={i}>
          <rect className={cx("wd-bar", today && "today", rise ? "rise" : today && "grow")} style={{ "--i": i } as CSSProperties} x={c - 11} y={96 - h} width="22" height={h} rx="4" />
          <text className={today ? "today" : undefined} x={c} y="112">{DAYS7[i]}</text>
          {(today || x === mx) && <text className={today ? "today" : undefined} x={c} y={90 - h}>{String(x).replace(".", ",")}</text>}
        </g>;
      })}
    </svg></div>
  );
}
/** Шесть прошлых ночей графика сна: [отбой, подъём] в часах. */
const PAST_NIGHTS: [number, number][] = [[0.5, 8], [23.5, 7], [1, 8.5], [0, 7.5], [23, 6.5], [1.5, 9]];
/** «В среднем» за 7 ночей — считается из нарисованных полос, чтобы число сходилось с графиком. */
export function sleepAvg(last: [number, number]): string {
  const all = [...PAST_NIGHTS, last], min = Math.round((all.reduce((a, [from, to]) => a + ((to - from + 24) % 24), 0) / all.length) * 60);
  return `${Math.floor(min / 60)} ч ${min % 60} мин`;
}
/** Ночи сна: строка на день, шкала 24 часов, полоса от отбоя до подъёма; сегодняшняя — цветом акцента. */
function LpNights({ last }: { last: [number, number] }) {
  const nights: [number, number][] = [...PAST_NIGHTS, last];
  const X = (h: number) => 28 + (((h + 6) % 24) / 24) * 222;
  return (
    <div className="wd-graph"><svg viewBox="0 0 254 130">
      {[0, 1, 2, 3, 4].map((k) => { const x = 28 + (222 * k) / 4; return <g key={k}><line className="wd-axis" x1={x} y1="0" x2={x} y2="112" /><text x={x} y="126">{["18:00", "0:00", "6:00", "12:00", "18:00"][k]}</text></g>; })}
      {nights.map((n, i) => { const y = 4 + i * 16, today = i === 6; return <g key={i}>
        <text className={today ? "today" : undefined} x="12" y={y + 9}>{DAYS7[i]}</text>
        <rect className={cx("wd-night", today && "today")} x={X(n[0])} y={y} width={X(n[1]) - X(n[0])} height="10" rx="5" />
      </g>; })}
    </svg></div>
  );
}
/** Линия веса за 30 дней: последняя точка залита акцентом. */
function LpLine() {
  const p: [number, number][] = [];
  for (let i = 0; i < 30; i++) { const v = i === 29 ? 74.5 : 75.9 - i * 0.045 + Math.sin(i * 1.3) * 0.22; p.push([6 + (i * 242) / 29, 14 + ((76.4 - v) / 2.2) * 72]); }
  const l = p[29];
  return (
    <div className="wd-graph"><svg viewBox="0 0 254 112">
      <path className="wd-path" pathLength="1" d={`M${p.map((z) => `${z[0].toFixed(1)} ${z[1].toFixed(1)}`).join("L")}`} />
      <circle className="wd-pt" cx={l[0]} cy={l[1].toFixed(1)} r="4" />
      <text className="today" x={l[0] - 16} y={(l[1] - 10).toFixed(1)}>74,5</text><text x="18" y="108">8 ноя</text><text x="238" y="108">сег</text>
    </svg></div>
  );
}
/** Привычка за 14 дней точками: сделано, пропуск, выходной, сегодня. */
function LpDots({ st, flash }: { st: string[]; flash?: boolean }) {
  const step = 254 / 14;
  return (
    <div className="wd-graph"><svg viewBox="0 0 254 44">
      {st.map((c, i) => { const x = step * i + step / 2; return <g key={i}>
        <circle className={cx("wd-dot", c, i === 13 && "today", i === 13 && flash && "flash")} cx={x} cy="14" r={c === "rest" ? 2.5 : 7} />
        {(i % 7 === 0 || i === 13) && <text x={x} y="40">{i === 13 ? "сег" : i ? "1" : "24"}</text>}
      </g>; })}
    </svg></div>
  );
}
function PlanCard({ p, cls }: { p: Plan; cls?: string }) {
  return <div className={cx("wd-plcard", cls)} style={{ "--c": p.color } as CSSProperties}><span className="wd-pltext"><b>{p.time}</b> {p.title}</span><span className="wd-plcheck" /></div>;
}
/** «Планы дня» списком: заголовок с календариком, полоса дней со стрелками, карточки планов, «+». */
function LpDay({ day, title, count, children }: { day: number; title: string; count: string; children: ReactNode }) {
  const n: Record<number, number> = { 0: 4, 1: 1, 2: 2, 4: 1 };
  if (day > 4) n[day] = 1;
  return <>
    <div className="wd-pc-head"><span className="wd-pc-title"><b>{title}</b>{IC.calDay}</span><span>{count}</span></div>
    <div className="wd-pc-strip">
      <span className="wd-pc-arrow">‹</span>
      <div className="wd-pc-days">{["пн", "вт", "ср", "чт", "пт", "сб", "вс"].map((d, i) => <span key={d} className={cx("wd-daychip", i === day && "on", !n[i] && "empty")}><b>{7 + i}</b>{d}<u>{n[i] ? `(${n[i]})` : "–"}</u></span>)}</div>
      <span className="wd-pc-arrow">›</span>
    </div>
    <div className="wd-pllist">{children}<div className="wd-pladd" /></div>
  </>;
}
/** Панель дел под ⏰ — разметка alHeadHtml / alPageHtml / alRowHtml из desktop/renderer/alarmside.js: вкладки «Вчера N · Сегодня N»
 *  и ✕. В ряду слева срок или «сделано», справа название, «↩» и отметка под крестиком закрытия. В раскрытом ряду справа
 *  [Перенести] [Пропустить] [✕]: первый неразобранный раскрыт сразу, после отметки — следующий (решение 82). Хвосты лежат во «Вчера».
 *  Внизу справа тихая «Прочитать все» (решения 83 и 97, alFootHtml) — пока неразобранных рядов два и больше; в примере её не нажимают. */
function LpAlarm({ rows, focus }: { rows: AlRow[]; focus: number | null }) {
  const left = rows.filter((r) => !r.res).length;
  return <>
    <div className="wd-lp-head wd-al-head">
      <div className="wd-al-tabs"><span className="on">Вчера <i className={left ? undefined : "z"}>{left}</i></span><span>Сегодня <i className="z">0</i></span></div>
      <span className="wd-lp-btn x">{IC.x}</span>
    </div>
    <div className="wd-al-list">{rows.map((r, i) => {
      const on = !r.res && focus === i;
      return (
        <div key={r.t} className={cx("wd-al-row", on && "on", r.res && "res")}>
          <div className="wd-al-top" data-k={`al:${i}`}>
            {r.res ? <span className="wd-al-rs">{r.res}</span> : <span className="wd-al-wh">{r.when}</span>}
            <span className="wd-al-nm">{r.t}</span>
            {r.res && <span className="wd-al-un">↩</span>}
            <span className={cx("wd-al-ki", r.res && "d")} data-k={`al:${i}:ki`}>{r.res && IC.tick}</span>
          </div>
          {on && <div className="wd-al-btns"><span className="wd-al-lb">Перенести</span><span className="wd-al-lb">Пропустить</span><span className="wd-al-lb del">✕</span></div>}
        </div>
      );
    })}{left === 0 && <div className="wd-al-empty">Здесь всё разобрано</div>}</div>
    {left >= 2 && <div className="wd-al-foot"><span className="wd-al-all">Прочитать все</span></div>}
  </>;
}
const TRAINING: Plan = { time: "12:00–14:00", title: "Тренировка", color: "#3987e5" };
const isDay = (k: LpKind) => k === "tod" || k === "sat" || k === "sun";

function LpBody({ lp, plans, hit, burst }: { lp: Lp; plans: Plan[]; hit: string | null; burst: DemoState["burst"] }) {
  const timer = <div className="wd-lp-timer"><i /></div>;
  const week = <div className="wd-period">1 – 7 декабря</div>;
  switch (lp.kind) {
    case "spend": return <><LpHead color="#c98500" title="Траты · 7 дней" />{week}<LpBars v={[620, 0, 1340, 280, 2150, 760, 450]} /><div className="wd-cats"><span>транспорт <b>450 ₽</b></span></div><LpNums rows={[["За 7 дней", "5 600 ₽"], ["К прошлым 7", "−840 ₽"]]} />{timer}</>;
    case "sleep7": return <><LpHead color="#9085e9" title="Сон · 7 дней" />{week}<LpNights last={[1, 8]} /><LpNums rows={[["В среднем", sleepAvg([1, 8])]]} />{timer}</>;
    case "sleep8": return <><LpHead color="#9085e9" title="Сон · 7 дней" />{week}<LpNights last={[1, 9]} /><LpNums rows={[["В среднем", sleepAvg([1, 9])]]} />{timer}</>;
    case "weight": return <><LpHead color="#b79cff" title="Вес · 30 дней" /><div className="wd-period">8 ноября – 7 декабря</div><LpLine /><LpNums rows={[["Сейчас", "74,5 кг"], ["За 7 дней", "−0,4 кг"]]} />{timer}</>;
    case "games": return <><LpHead color="#d95926" title="Игры · 7 дней" />{week}<LpBars v={[1.5, 0.5, 2, 1, 1.5, 2, 0.5]} rise /><LpNums rows={[["За 7 дней", "9 ч"], ["К прошлым 7", "−2 ч"]]} />{timer}</>;
    case "hmark": return <><LpHead color="#199e70" title="Зарядка" /><div className="wd-period">24 ноября – 7 декабря</div><div className="wd-streak">{IC.flame}<b>6</b>подряд</div>
      <LpDots st={["done", "done", "done", "miss", "rest", "rest", "done", "done", "done", "done", "done", "rest", "rest", "done"]} flash /><LpNums rows={[["Рекорд", "9"], ["За 30 дней", "18 из 22"]]} chip="серия" />{timer}</>;
    case "hside": return <><LpHead color="#199e70" title="Чтение" /><div className="wd-period">24 ноября – 7 декабря</div>
      <LpDots st={["done", "done", "miss", "done", "done", "done", "done", "miss", "done", "done", "done", "done", "done", lp.done ? "done" : "todo"]} />
      <LpNums rows={[["Рекорд", "12"], ["За 30 дней", lp.done ? "26 из 30" : "25 из 30"]]} />
      <div className="wd-today">{lp.done
        ? <><span className="wd-tstate">{IC.tick}Сделано</span><span className="wd-lpb">Снять отметку</span></>
        : <><span className={cx("wd-lpb main", hit === "lp:do" && "hit")} data-k="lp:do">{IC.tick}Сделано{burst?.k === "lp:do" && <Sparks key={burst.n} />}</span><span className="wd-lpb">Пропустить</span></>}</div>
      <div className="wd-hrows"><div className="wd-hrow">{IC.bell}<span>Напоминания</span><em>09:00</em>{IC.chev}</div><div className="wd-hrow">{IC.cal}<span>Дни и срок</span><em>Каждый день</em>{IC.chev}</div></div></>;
    case "tod": return <LpDay day={0} title="Сегодня" count={planCount(plans.length)}>{plans.map((p) => <PlanCard key={p.title} p={p} cls={lp.spot && p.title === "Врач" ? "spot" : undefined} />)}</LpDay>;
    case "sat": return <LpDay day={5} title="Суббота, 12 декабря" count="1 план"><PlanCard p={TRAINING} cls="fresh" /></LpDay>;
    case "alarm": return <LpAlarm rows={lp.al?.rows ?? []} focus={lp.al?.focus ?? null} />;
    case "sun": return <LpDay day={6} title="Воскресенье, 13 декабря" count="1 план"><PlanCard p={TRAINING} cls="fresh" /></LpDay>;
  }
}

/** Окно «Серия планов» — разметка openRepeat из desktop/renderer/clock.js. */
function RepeatBox({ m, hit }: { m: Extract<Menu, { kind: "repeat" }>; hit: string | null }) {
  return <>
    <div className="wd-rp-top"><b>🔁 Серия планов</b><span>«{m.name}»</span><i>✕</i></div>
    <div className="wd-rp-row"><span>Время</span><span className="wd-rp-time"><i className="wd-rp-in">{m.time}</i> – <i className="wd-rp-in">--:--</i></span></div>
    <div className="wd-rp-row"><span>Как часто</span><span className="wd-rp-seg"><i>Дни</i><i className="on">Неделя</i><i>Месяц</i></span></div>
    <div className="wd-rp-row"><span>Каждые</span><span className="wd-rp-step"><i>−</i><b>1</b><i>+</i> неделю</span></div>
    <div className="wd-rp-row"><span>Дни</span><span className="wd-rp-days">{["пн", "вт", "ср", "чт", "пт", "сб", "вс"].map((d) => <i key={d} data-k={`rp:${d}`} className={m.days.includes(d) ? "on" : undefined}>{d}</i>)}</span></div>
    <div className="wd-rp-row wd-rp-quick"><span /><span><i>будни</i><i>выходные</i><i>все</i></span></div>
    <div className="wd-rp-row"><span>Сколько</span><span className="wd-rp-seg"><i className="on">Без конца</i><i>Раз</i><i>До даты</i></span></div>
    <div className="wd-rp-sum"><b>{m.sum}</b> · без конца<div>Дальше: {m.next}</div></div>
    <div className="wd-rp-btns"><span /><i className="ghost">Отмена</i><i className={cx("ok", hit === "rp:go" && "hit")} data-k="rp:go">Создать серию</i></div>
  </>;
}

function VoiceBar({ seconds }: { seconds: number }) {
  return <div className="wd-rec">
    <span className="wd-rec-trash">{IC.trash}</span><i className="wd-rec-dot" /><em>0:{String(seconds).padStart(2, "0")}</em>
    <span className="wd-wave">{Array.from({ length: 18 }, (_, i) => <i key={i} style={{ animationDelay: `${(i * 137) % 700}ms` }} />)}</span>
  </div>;
}

function HabitRow({ h, s }: { h: Habit; s: DemoState }) {
  const k = `habit:${h.t}`;
  return (
    <li className={cx("wd-habit", h.done && "did", h.fresh && "arrive", s.hover === k && "hov")} data-k={k}>
      <span className={cx("wv-mark", h.done ? "done" : h.need ? "multi" : "", s.pressed === `${k}:mark` && "pressed")} data-k={`${k}:mark`}>
        {h.done ? HABIT_TICK : h.need ? <HabitRing n={h.n ?? 0} need={h.need} /> : null}
        {s.burst?.k === `${k}:mark` && <Sparks key={s.burst.n} />}
      </span>
      <span className="t" data-k={`${k}:t`}>{h.t}{h.need ? <span className="wv-n">{h.n ?? 0}/{h.need}</span> : null}{h.streak && <WidgetFlame streak={h.streak + Number(!!h.done)} />}</span>
      {h.course && <CourseMeter days={Number(!!h.done)} total={h.course} />}
      <HabitTime time={h.time} clock={s.clock} />
    </li>
  );
}

/** Копия виджета по состоянию. solo — узкий вид: левая панель поверх панели дел; still — без печати и движения;
 *  alarm — адрес картинки будильника (desktop/assets/inbox/alarm.png). */
export function DemoView({ s, solo, still, alarm, winRef }: { s: DemoState; solo: boolean; still: boolean; alarm: string; winRef?: RefObject<HTMLDivElement> }) {
  const own = useRef<HTMLDivElement>(null);
  const win = winRef ?? own;
  const col = useRef<HTMLDivElement>(null), perch = useRef<HTMLDivElement>(null), bub = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null), cur = useRef<HTMLElement>(null), fly = useRef<HTMLElement>(null);
  const curAt = useRef<[number, number] | null>(null), menuAt = useRef<[number, number] | null>(null);
  // Закрытая панель ещё уезжает — рисуется прежняя. Пример начат заново (стартовый кадр, seq === 1) — прежней нет: панель
  // размонтируется, и при новом открытии её графики и полоска возврата играют с начала.
  const lastLp = useRef<Lp | null>(null);
  if (s.lp) lastLp.current = s.lp;
  else if (s.seq === 1) lastLp.current = null;
  const lp = s.lp ?? lastLp.current;

  // Тот же перелёт строки, что в desktop/renderer/rowfx.js. Снимаем позиции только перед переносом и после него.
  const move = !still && s.taskGroups ? s.movedTask ?? "" : null;
  const before = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const root = win.current?.querySelector<HTMLElement>(".wv-task-groups");
    if (move === null || !root?.animate) { before.current.clear(); return; }
    const rect = root.getBoundingClientRect(), scale = rect.width / root.offsetWidth || 1;
    const items = root.querySelectorAll<HTMLElement>(".wv-tg-head, li[data-k]");
    if (!move) {
      before.current = new Map(Array.from(items, el => [el.dataset.k!, (el.getBoundingClientRect().top - rect.top) / scale]));
      return;
    }
    const row = root.querySelector<HTMLElement>(q(`task:${move}`));
    if (!row || !before.current.size) return;
    const head = row.closest(".wv-task-group")?.querySelector(".wv-tg-head");
    const animations: Animation[] = [];
    for (const el of items) {
      const dy = (before.current.get(el.dataset.k!) ?? NaN) - (el.getBoundingClientRect().top - rect.top) / scale;
      if (Math.abs(dy) > 1) {
        const frames: Keyframe[] = [{ transform: `translateY(${dy}px)` }];
        if (el === row) frames.push({ transform: `translate(7px, ${dy / 2}px)` });
        frames.push({ transform: "none" });
        animations.push(el.animate(frames, el === row
          ? { duration: 400, easing: "cubic-bezier(.45,0,.2,1)" }
          : { duration: 250, easing: "cubic-bezier(.2,.8,.2,1)" }));
      }
      if (el === row || el === head) animations.push(el.animate([{}, {
        boxShadow: "inset 0 0 0 60px color-mix(in srgb, var(--gc) 25%, transparent)", offset: el === row ? .55 : .32,
      }, {}], 650));
    }
    row.classList.add("wd-tg-flight");
    const settle = () => row.classList.remove("wd-tg-flight");
    Promise.all(animations.map(a => a.finished)).then(settle, settle);
    return () => animations.forEach(a => a.cancel());
  }, [move, win]);

  /** Место цели в координатах сцены: с учётом масштаба копии (transform: scale у .wv-win). */
  const at = (k: string, fx = 0.5, fy = 0.5): [number, number] | null => {
    const w = win.current, e = w?.querySelector(q(k));
    if (!w || !e) return null;
    const a = e.getBoundingClientRect(), o = w.getBoundingClientRect(), sc = o.width / w.offsetWidth || 1;
    return [(a.left - o.left + a.width * fx) / sc, (a.top - o.top + a.height * fy) / sc];
  };

  // Облачку некуда выше верха сцены — опускается, но не ниже верха панели (как fitBubble в программе).
  useLayoutEffect(() => {
    const b = bub.current;
    if (!b || !col.current || !perch.current) return;
    const top = col.current.offsetTop + perch.current.offsetTop + b.offsetTop;
    b.style.translate = top < 6 ? `0 ${Math.min(6 - top, 96)}px` : "";
  });

  // Курсор едет к цели; первый раз появляется чуть в стороне.
  useLayoutEffect(() => {
    const c = cur.current;
    if (!c) return;
    if (!s.cur) { c.hidden = true; curAt.current = null; return; }
    const p = at(s.cur.k, s.cur.fx, s.cur.fy);
    if (!p) return;
    if (c.hidden) {
      c.hidden = false;
      c.style.transition = "none";
      c.style.transform = `translate(${p[0] - 70}px, ${p[1] + 60}px)`;
      void c.offsetWidth;
      c.style.transition = "";
    }
    c.style.transform = `translate(${p[0]}px, ${p[1]}px)`;
    curAt.current = p;
  }, [s.cur?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  // Меню встаёт у курсора (вложенное — на место первого), окно «Серия планов» — слева от панели; за край сцены не выходит.
  useLayoutEffect(() => {
    const m = menu.current, w = win.current, c = col.current;
    if (!m || !w || !s.menu) return;
    // Вложенное меню встаёт на место первого; первого не было (кадр без хода сценария) — у курсора.
    let [x, y] = menuAt.current ?? (curAt.current ? [curAt.current[0] + 8, curAt.current[1] + 8] : [6, 6]);
    if (s.menu.kind === "repeat") { x = solo ? (w.offsetWidth - m.offsetWidth) / 2 : 6; y = (c?.offsetTop ?? 0) + 10; }
    else if (s.menu.at === "cursor" && curAt.current) { x = curAt.current[0] + 8; y = curAt.current[1] + 8; }
    x = Math.max(6, Math.min(x, w.offsetWidth - m.offsetWidth - 6));
    y = Math.max(6, Math.min(y, w.offsetHeight - m.offsetHeight - 6));
    m.style.left = `${x}px`;
    m.style.top = `${y}px`;
    menuAt.current = [x, y];
  }, [s.menu?.id, solo]); // eslint-disable-line react-hooks/exhaustive-deps

  // «+N ✦» летит дугой от отметки к концу заполненной части полоски в шапке — как xpFly в desktop/renderer/xp.js.
  useLayoutEffect(() => {
    const f = fly.current, w = win.current, bar = w?.querySelector<HTMLElement>(".wv-xp-bar");
    if (!f || !w || !bar || !s.xp.fly) return;
    const a = at(s.xp.fly.k), o = w.getBoundingClientRect(), r = bar.getBoundingClientRect(), sc = o.width / w.offsetWidth || 1;
    if (!a || !r.width) return;
    const x1 = (r.left - o.left + Math.max(6 * sc, (r.width * s.xp.pct) / 100)) / sc, y1 = (r.top - o.top + r.height / 2) / sc;
    const lift = Math.min(70, 26 + Math.abs(a[1] - y1) * 0.25), mx = (x1 - a[0]) * 0.35, my = Math.min(a[1], y1) - a[1] - lift;
    f.style.left = `${a[0]}px`;
    f.style.top = `${a[1]}px`;
    if (!f.animate) return;
    const an = f.animate([
      { transform: "translate(-50%, -50%) scale(.6)", opacity: 0 },
      { transform: "translate(-50%, -50%) scale(1.05)", opacity: 1, offset: 0.18 },
      { transform: `translate(calc(-50% + ${mx}px), calc(-50% + ${my}px)) scale(1)`, opacity: 1, offset: 0.55 },
      { transform: `translate(calc(-50% + ${x1 - a[0]}px), calc(-50% + ${y1 - a[1]}px)) scale(.35)`, opacity: 0.2 },
    ], { duration: 720, easing: "cubic-bezier(.45, 0, .55, 1)", fill: "forwards" });
    return () => an.cancel();
  }, [s.xp.fly?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  const [a1, a2] = WIDGET_ACCENT.violet;
  const maidW = solo ? MAID_W.s : MAID_W.m;
  // Привычки группы входят в счёт «Привычки N/M» поштучно, как свободные.
  const gRows = s.group?.rows ?? [], gDone = gRows.filter((h) => h.done).length;
  const open = s.tasks.filter((t) => !t.done), hDone = s.habits.filter((h) => h.done).length + gDone, hAll = s.habits.length + gRows.length;
  // Набранное длиннее поля — видно конец строки, как в настоящем поле ввода.
  const typedTail = s.input.length > 27 ? s.input.slice(-27) : s.input;
  const vars = { "--accent": a1, "--accent-2": a2, "--maid-w": `${maidW}px`, "--peek": `${Math.round(maidW * 0.13)}px` } as CSSProperties;
  return (
    <div ref={win} className={cx("wv-win wd-win", solo && "solo", s.folded && "folded", (s.pose === "sleep" || s.pose === "snooze") && "sleeping", !still && s.joinPlans && "wv-join-plans")} style={vars}>
      <div className="wv-col" ref={col}>
        <div className={cx("wd-lp", !s.lp && "hidden", lp && isDay(lp.kind) && "pc")}>
          {lp && <LpBody key={lp.n} lp={lp} plans={s.plans} hit={s.hit} burst={s.burst} />}
        </div>
        <div className="wv-perch" ref={perch}>
          {s.bubble && <Bub key={s.bubble.id} b={s.bubble} still={still} hit={s.hit} bubRef={bub} />}
          <div className={cx("wd-inbox", s.bubble && "away")}>
            {s.inbox > 0 && <span className="wd-ib" data-k="ib"><img src={alarm} alt="" />{s.inbox > 1 && <b>{s.inbox}</b>}</span>}
          </div>
          <Maid pose={s.pose} />
        </div>
        <div className={cx("wv-w", s.xp.show && "xp-show")}>
          {/* Шапка как в программе (.w .head.has-xp): часы, дата, две кнопки; полоска опыта и «ур. N» — здесь же, под часами. */}
          <div className="wv-head">
            <span className="wv-clock">{s.clock}</span>
            <span className="wv-date"><span className="wv-day">7 декабря, Пн</span></span>
            {HEAD_GEARS}
            <span className={cx("wv-xp-tag", s.xp.tag && "gain")}>{s.xp.tag ?? `ур. ${s.xp.lvl}`}</span>
            <i className={cx("wv-xp-bar", s.xp.glow > 0 && "glow")}><b style={{ width: `${s.xp.pct}%` }} /></i>
          </div>
          <div className="wv-zoom">
            <PlanRows plans={s.plans} clock={s.clock} sub={s.sub} now={s.now} hover={s.hover} />
            {hAll > 0 && <WidgetSection kind="habits" done={hDone} total={hAll} still={still} afterGroup={s.group?.celebrating}
              bump={s.bump?.which === "habits" ? s.bump.n : undefined}>
            <ul className="wv-list">
              {s.habits.map((h) => <HabitRow key={h.t} h={h} s={s} />)}
              {s.group && <GroupRow g={{ ...s.group, done: gDone, total: gRows.length }} k="group:row" cls={s.hover === "group:row" ? "hov" : ""}
                clock={s.clock} pressed={s.pressed} sparks={s.burst && <Sparks key={s.burst.n} />} />}
              {s.laterOpen !== undefined && <LaterHabits items={otherHabits()} open={s.laterOpen} />}
            </ul>
            </WidgetSection>}
            <WidgetSection kind="tasks" grouped={!!s.taskGroups?.length} done={s.tasks.length - open.length} total={s.tasks.length} still={still}
              bump={s.bump?.which === "tasks" ? s.bump.n : undefined}>
            <TaskLists tasks={s.tasks} groups={s.taskGroups}>{(t) => {
              const k = `task:${t.t}`;
              return (
                <li key={t.t} data-k={k} className={cx(t.done && "did", t.fresh && "arrive", t.sunk && "sunk", s.hover === k && "hov")}>
                  <i className={cx("wv-check", t.done && "done", s.pressed === `${k}:mark` && "pressed")} data-k={`${k}:mark`}>{t.done ? "✓" : ""}{s.burst?.k === `${k}:mark` && <Sparks key={s.burst.n} />}</i>
                  <span className="t">{t.t}</span>
                  {t.due && <span key={t.due} className={cx("wv-due", t.flash && "flash")}>{t.due}</span>}
                </li>
              );
            }}</TaskLists>
            </WidgetSection>
          </div>
          <div className="wv-spacer" />
          <div className="wv-chat">
            {s.rec && !s.folded
              ? <VoiceBar seconds={2} />
              : <div className={cx("wv-field", s.input && "has")}>{ICON_PLUS}<span>{s.input ? <>{typedTail}<i className="wd-car" /></> : "Скажи горничной…"}</span>{ICON_HISTORY}</div>}
            <span className={cx("wv-mic", s.rec && !s.folded && "pulse")}>{s.input || (s.rec && !s.folded) ? ICON_SEND : ICON_MIC}</span>
          </div>
          <span className="wv-grip" aria-hidden="true" />
        </div>
        <MiniWidget plans={s.plans} clock={s.clock} day="2026-12-07" habitDone={hDone} habitTotal={hAll}>
          {s.miniVoiceSeconds != null && <div className="wd-mini-ask">
            {s.rec ? <VoiceBar seconds={s.miniVoiceSeconds} /> : <span className="wv-field">Скажи горничной…</span>}
            <span className="wv-mic" data-k="mini:mic">{s.rec ? ICON_SEND : ICON_MIC}</span>
          </div>}
        </MiniWidget>
      </div>
      {s.menu && <div ref={menu} key={s.menu.id} className={cx("wd-menu", s.menu.kind === "repeat" && "wd-rp")}>
        {s.menu.kind === "repeat" ? <RepeatBox m={s.menu} hit={s.hit} />
          : s.menu.kind === "taskGroup" ? <TaskAppearance group={s.menu.draft} />
          : s.menu.items.map((it, i) => it === "hr" ? <hr key={i} />
          : <div key={i} className={cx("mi", it.k && s.hit === `menu:${it.k}` && "hit")} data-k={it.k ? `menu:${it.k}` : undefined}>{it.text}{it.tail && <span>{it.tail}</span>}</div>)}
      </div>}
      {s.xp.fly && <i ref={fly} key={s.xp.fly.n} className="wd-xpfly">{s.xp.fly.text}</i>}
      <i ref={cur} className="wd-cur" hidden>
        <span key={s.click?.n ?? 0} className={cx(s.click && "down", s.click?.rc && "rc")}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 2l5 14 2.2-5.8L16 8z" fill="#fff" stroke="#1d1830" strokeWidth="1.2" strokeLinejoin="round" /></svg><u />
        </span>
      </i>
    </div>
  );
}
