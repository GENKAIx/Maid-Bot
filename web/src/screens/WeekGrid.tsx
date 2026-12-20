import { type CSSProperties, type MouseEvent, type PointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { get, post } from "../api";
import { LoadError, NoteBar, Spinner, undoNote, useNote } from "../components";
import { addDays, addMonths, hhmm, monthTitle, todayKey } from "../format";
import { Icon } from "../icons";
import { taskListOrder, useTaskDone } from "../taskdone";
import type { EventRow, TaskRow } from "../types";
import {
  DRAG_PX, HOLD_MS, type Moved, type Pending, type Pos, blockLabel, cellLabel, dayShort, keepMoved, layout, minToPx, mondayOf, monthCells,
  monthOfWeek, moveBy, nowMin, posOf, resizeBy, samePos, saveMove, scrollTarget, settle, shownEnd, slotAt, timeLabel, weekDays, weekTitle,
  whenText,
} from "../weekgrid";
import { weekHint } from "../weekview";
import { PlanEditSheet } from "./PlanEdit";
import { TaskMenu } from "./TaskMenu";
import { useTaskGroups } from "./TaskGroups";

// «Планы → Неделя» шкалой времени (решение 76, 06.12.2026; макет `parts/d-plans.html`, вариант А без плиток, Рины и колонки
// «Без времени»). Часы 0–24 в своей прокрутке, планы — блоками по началу и концу, наложившиеся — рядом с рамкой и «!», линия
// «сейчас», сроки задач и планы на весь день — плашками в шапке дня; «Месяц» — клетки с точками. Щелчок по плану — лист «План»,
// по пустому часу — новый с этим началом; перетаскивание (шаг 30 минут) и нижний край — как «Только это занятие» листа
// (POST /api/events/:id), итог — плашкой с «Отменить». Логика без React — weekgrid.ts. Списка задач под шкалой нет (с 06.12.2026,
// решение 77): у задач своя вкладка «Задачи» (screens/Tasks.tsx); здесь только их сроки — плашками в шапке дня и точками месяца.

type View = "week" | "month";
type Sheet = { plan?: EventRow; day: string; time?: string };
// touch — палец или перо: блок берётся только после удержания HOLD_MS (held), до этого жест прокручивает шкалу.
type Drag = { id: number; pointer: number; x: number; y: number; rz: boolean; orig: Pos; pos: Pos; moved: boolean; touch: boolean; held: boolean };

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const WD_HEAD = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"];

export function WeekGrid({ version, onChanged }: { version: number; onChanged: () => void }) {
  // Часы для «сейчас» и «сегодня»: раз в минуту.
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => { const t = window.setInterval(() => setClock(new Date()), 60_000); return () => clearInterval(t); }, []);
  const today = todayKey(clock);
  const now = nowMin(clock);

  const [view, setView] = useState<View>("week");
  const [monday, setMonday] = useState(() => mondayOf(todayKey()));
  const [month, setMonth] = useState(() => todayKey().slice(0, 7));
  const week = useMemo(() => weekDays(monday), [monday]);
  const cells = useMemo(() => monthCells(month), [month]);
  const from = view === "week" ? monday : cells[0].key;
  const to = view === "week" ? week[6] : cells[cells.length - 1].key;
  const key = `${view}:${from}`;

  const [data, setData] = useState<{ key: string; rows: EventRow[] } | null>(null);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  // Перенесённые блоки до ответа сервера (и до нового списка с ним): не записалось — блок возвращается на место.
  // pending — переносы в пути, loadGen — номер последней начатой загрузки (weekgrid.ts keepMoved).
  const [moved, setMoved] = useState<Moved>({});
  const pending = useRef<Pending>(new Map());
  const loadGen = useRef(0);
  const [preview, setPreview] = useState<{ id: number; pos: Pos } | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [planNote, sayPlan] = useNote();

  useEffect(() => {
    let alive = true;
    const gen = ++loadGen.current;
    Promise.all([get<EventRow[]>(`/api/events?from=${from}&to=${to}`), get<TaskRow[]>("/api/tasks")]).then(([e, t]) => {
      if (!alive) return;
      setData({ key, rows: e });
      setTasks(taskListOrder(t, todayKey())); // порядок — как в виджете
      // Перенос, чей запрос ещё в пути (или удался уже после начала этой загрузки), остаётся на новом месте.
      const snap = new Map(pending.current);
      setMoved((m) => keepMoved(m, snap, gen));
      settle(pending.current, gen);
      setError("");
    }).catch((e) => alive && setError((e as Error).message || "нет связи с сервером"));
    return () => { alive = false; };
  }, [key, to, version, retry]); // eslint-disable-line react-hooks/exhaustive-deps -- from входит в key

  // Отметка задачи — та же, что на «Сегодня» (taskdone.tsx): плашка «Отменить» на 8 секунд, при сбое отметка снимается.
  const { closing, note, say, close, undo } = useTaskDone(tasks, onChanged);
  const groups = useTaskGroups({ say, onChanged });
  // Щелчок по плашке срока — меню задачи, как в виджете (TaskMenu.tsx), а не отметка сразу (06.12.2026, владелец).
  const [menu, setMenu] = useState<{ task: TaskRow; at: DOMRect } | null>(null);
  // Задачу убрали или отметили где-то ещё, пока меню открыто, — меню закрывается.
  useEffect(() => { if (menu && !tasks.some((t) => t.id === menu.task.id)) setMenu(null); }, [tasks, menu]);

  const rows = data && data.key === key ? data.rows : null;
  const rowsRef = useRef<EventRow[]>([]);
  rowsRef.current = rows ?? [];

  // Блоки недели: план со временем; перетаскиваемый — там, куда его тянут, перенесённый — там, куда поставили.
  const blocks = useMemo(() => {
    if (view !== "week" || !rows) return [];
    const list: (Pos & { id: number })[] = [];
    for (const e of rows) {
      const p = preview?.id === e.id ? preview.pos : moved[e.id] ?? posOf(e, week);
      if (p) list.push({ ...p, id: e.id });
    }
    return layout(list);
  }, [view, rows, week, preview, moved]);
  const byId = useMemo(() => new Map((rows ?? []).map((e) => [e.id, e])), [rows]);

  // ——— Перетаскивание: мышь — от 6 px (меньше — щелчок); палец и перо — после удержания HOLD_MS без движения, а до него
  // жест прокручивает шкалу (`touch-action: pan-x pan-y`; взятый блок держит прокрутку — touchmove ниже). Шаг 30 минут. ———
  const colsRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [dragId, setDragId] = useState<number | null>(null);
  const lastDrag = useRef(0);
  const holdTimer = useRef(0);
  useEffect(() => () => clearTimeout(holdTimer.current), []);

  // План убрали где-то ещё, пока его тянули, — перетаскивание просто кончается (сервер всё равно ответил бы отказом).
  useEffect(() => {
    if (drag.current && !rows?.some((e) => e.id === drag.current!.id)) { clearTimeout(holdTimer.current); drag.current = null; setDragId(null); setPreview(null); }
  }, [rows]);

  // Палец взял блок (удержание прошло) — страница под ним больше не прокручивается. Слушатель не пассивный, иначе
  // preventDefault не сработает; до удержания он ничего не делает, и прокрутка идёт как обычно.
  const hasGrid = view === "week" && rows !== null;
  useEffect(() => {
    const el = colsRef.current;
    if (!el) return;
    const hold = (ev: TouchEvent) => { if (drag.current?.held) ev.preventDefault(); };
    el.addEventListener("touchmove", hold, { passive: false });
    return () => el.removeEventListener("touchmove", hold);
  }, [hasGrid]);

  function down(e: PointerEvent<HTMLButtonElement>, p: Pos & { id: number }) {
    if (e.button !== 0) return;
    clearTimeout(holdTimer.current);
    const orig: Pos = { day: p.day, start: p.start, end: p.end, ...(p.night !== undefined ? { night: p.night } : {}) };
    const touch = e.pointerType !== "mouse", pointer = e.pointerId;
    drag.current = { id: p.id, pointer, x: e.clientX, y: e.clientY, rz: Boolean((e.target as Element).closest(".wg-rz")), orig, pos: orig, moved: false, touch, held: !touch };
    if (touch) {
      holdTimer.current = window.setTimeout(() => {
        const d = drag.current;
        if (!d || d.pointer !== pointer) return;
        d.held = true;
        setDragId(d.id); // блок приподнимается — его взяли
        navigator.vibrate?.(10);
      }, HOLD_MS);
      return; // палец и так «захвачен» блоком, пока не начнётся прокрутка
    }
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* без захвата тоже работает, пока указатель над блоком */ }
  }
  function move(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current, cols = colsRef.current;
    if (!d || !cols || e.pointerId !== d.pointer) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.held) {
      // Палец повёл до удержания — это прокрутка, блок не берётся.
      if (Math.abs(dx) + Math.abs(dy) >= DRAG_PX) { clearTimeout(holdTimer.current); drag.current = null; }
      return;
    }
    if (!d.moved) {
      if (Math.abs(dx) + Math.abs(dy) < DRAG_PX) return;
      d.moved = true;
      setDragId(d.id);
    }
    let pos: Pos;
    if (d.rz) pos = resizeBy(d.orig, dy);
    else {
      const r = cols.getBoundingClientRect();
      const col = Math.max(0, Math.min(6, Math.floor((e.clientX - r.left) / (r.width / 7))));
      pos = moveBy(d.orig, col - d.orig.day, dy);
    }
    if (samePos(pos, d.pos)) return;
    d.pos = pos;
    setPreview({ id: d.id, pos });
  }
  function up(commit: boolean) {
    clearTimeout(holdTimer.current);
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    // Палец подержал блок и отпустил на месте — ничего не меняется и лист не открывается (для листа — короткое нажатие).
    if (d.touch && d.held && !d.moved) { lastDrag.current = Date.now(); setDragId(null); return; }
    if (!d.moved) return;
    lastDrag.current = Date.now();
    setDragId(null);
    setPreview(null);
    // Как «Только это занятие» листа: у повторяющегося плана переносится только это занятие (решение 66, макет d-plans).
    if (commit && !samePos(d.pos, d.orig)) {
      void saveMove({
        post: (path, body) => post<{ undo?: number | null }>(path, body), setMoved, say: sayPlan, changed: onChanged,
        pending: pending.current, loads: () => loadGen.current,
      }, rowsRef.current.find((x) => x.id === d.id), d.orig, d.pos, week);
    }
  }

  // Щелчок по пустому месту — новый план на этот день и получас (конец не подставляется).
  function emptyClick(e: MouseEvent<HTMLDivElement>) {
    if (Date.now() - lastDrag.current < 350 || (e.target as Element).closest(".wg-b")) return;
    const r = e.currentTarget.getBoundingClientRect();
    const col = Math.max(0, Math.min(6, Math.floor((e.clientX - r.left) / (r.width / 7))));
    setSheet({ day: week[col], time: hhmm(slotAt(e.clientY - r.top)) });
  }

  // ——— Прокрутка шкалы при открытии недели: к 8:00, к «сейчас» или к раннему плану; на телефоне — к сегодняшнему дню ———
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrolled = useRef("");
  const ti = week.indexOf(today);
  useLayoutEffect(() => {
    const sc = scrollRef.current;
    if (view !== "week" || !rows || !sc || scrolled.current === key) return;
    scrolled.current = key;
    sc.scrollTop = Math.max(0, minToPx(scrollTarget(blocks.map((b) => b.start), ti >= 0 ? now : null)) - 6);
    if (ti > 0 && sc.scrollWidth > sc.clientWidth) sc.scrollLeft = Math.max(0, (ti - 1) * ((sc.scrollWidth - 48) / 7));
  }); // каждый показ: сработает один раз на неделю (scrolled)

  // ——— Навигация ———
  const isNow = view === "week" ? ti >= 0 : month === today.slice(0, 7);
  const shift = (n: number) => { if (view === "week") setMonday(addDays(monday, 7 * n)); else setMonth(addMonths(month, n)); };
  const goToday = () => { if (view === "week") setMonday(mondayOf(today)); else setMonth(today.slice(0, 7)); };
  const showWeek = () => { scrolled.current = ""; setView("week"); };
  const showMonth = () => { setMonth(monthOfWeek(monday)); setView("month"); };
  const openWeek = (day: string) => { setMonday(mondayOf(day)); showWeek(); };
  const newPlan = () => setSheet({
    day: view === "week" ? (ti >= 0 ? today : monday) : (month === today.slice(0, 7) ? today : `${month}-01`),
  });

  const allDay = (d: string) => (rows ?? []).filter((e) => e.date_iso === d && !e.time);
  const dues = (d: string) => tasks.filter((t) => t.due_date === d);
  const repeats = (e: EventRow) => Boolean(e.repeat) || e.series != null;

  return (
    <div className="screen">
      <div className="wg-bar">
        <div className="wg-nav">
          <button type="button" className="wg-ib" onClick={() => shift(-1)} aria-label={view === "week" ? "Прошлая неделя" : "Прошлый месяц"}><Icon name="chevron-left" size={18} /></button>
          <button type="button" className="wg-ib" onClick={() => shift(1)} aria-label={view === "week" ? "Следующая неделя" : "Следующий месяц"}><Icon name="chevron-right" size={18} /></button>
          <h2 className="wg-range" aria-live="polite">{view === "week" ? weekTitle(monday) : monthTitle(month)}</h2>
        </div>
        {!isNow && <button type="button" className="ghost wg-today" onClick={goToday}>Сегодня</button>}
        <span className="segment wg-seg" role="group" aria-label="Вид">
          <button type="button" className={view === "week" ? "on" : ""} aria-pressed={view === "week"} onClick={showWeek}>Неделя</button>
          <button type="button" className={view === "month" ? "on" : ""} aria-pressed={view === "month"} onClick={showMonth}>Месяц</button>
        </span>
        <button type="button" className="primary wg-plus" onClick={newPlan}><Icon name="add" size={18} />План</button>
      </div>

      {error && <LoadError error={error} onRetry={() => setRetry((n) => n + 1)} />}
      {!rows ? (!error && <Spinner />) : view === "week" ? (
        <div className="card wg-cal">
          <div className="wg-scroll" ref={scrollRef}>
            <div className="wg-grid">
              <div className="wg-head">
                <div className="wg-corner" />
                {week.map((d) => (
                  <div key={d} className={`wg-dh ${d === today ? "today" : ""} ${d < today ? "past" : ""}`}>
                    <span className="wg-dn">{dayShort(d)} <b>{Number(d.slice(-2))}</b></span>
                    {allDay(d).map((e) => (
                      <button type="button" key={e.id} className="wg-allday" title={weekHint(e)} aria-label={`${e.title}, весь день`} onClick={() => setSheet({ plan: e, day: d })}>
                        <span>{e.title}</span>
                      </button>
                    ))}
                    {dues(d).map((t) => {
                      const done = closing.has(t.id);
                      return (
                        <button type="button" key={t.id} className="wg-due" aria-pressed={done} disabled={done} title={t.title}
                          aria-haspopup="menu" aria-expanded={menu?.task.id === t.id}
                          onContextMenu={ev => { ev.preventDefault(); setMenu({ task: t, at: ev.currentTarget.getBoundingClientRect() }); }}
                          aria-label={done ? `Срок: ${t.title}, сделано` : `Срок: ${t.title}. Действия`}
                          onClick={(ev) => setMenu(menu?.task.id === t.id ? null : { task: t, at: ev.currentTarget.getBoundingClientRect() })}>
                          <Icon name={done ? "check" : "flag"} size={13} /><span>{t.title}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
              <div className="wg-body">
                <div className="wg-times" aria-hidden="true">
                  {HOURS.map((h) => <span key={h} style={{ top: minToPx(h * 60) }}>{h}:00</span>)}
                </div>
                <div className="wg-cols" ref={colsRef} onClick={emptyClick}>
                  {week.map((d) => <div key={d} className={`wg-col ${d === today ? "today" : ""}`} />)}
                  <div className="wg-layer">
                    {blocks.map((b) => {
                      const e = byId.get(b.id);
                      if (!e) return null;
                      const end = shownEnd(b), w = 100 / 7 / b.lanes, height = minToPx(end - b.start) - 2, small = height < 34;
                      const past = week[b.day] < today || (week[b.day] === today && end <= now);
                      const when = whenText(b);
                      const style = {
                        top: minToPx(b.start) + 1, height, left: `calc(${b.day * 100 / 7 + b.lane * w}% + 3px)`, width: `calc(${w}% - 5px)`,
                        "--dl": `${b.day * 50}ms`,
                      } as CSSProperties;
                      return (
                        <button
                          type="button" key={b.id} style={style} title={weekHint(e)}
                          className={`wg-b ${b.clash ? "clash" : ""} ${small ? "sm" : ""} ${past ? "past" : ""} ${dragId === b.id ? "drag" : ""} ${moved[b.id] ? "saving" : ""}`}
                          aria-label={blockLabel(e.title, week[b.day], b, b.clash, repeats(e))}
                          onPointerDown={(ev) => down(ev, b)} onPointerMove={move} onPointerUp={() => up(true)} onPointerCancel={() => up(false)}
                          onLostPointerCapture={() => up(true)} onContextMenu={(ev) => { if (drag.current?.touch) ev.preventDefault(); }}
                          onClick={(ev) => { ev.stopPropagation(); if (Date.now() - lastDrag.current < 350) return; setSheet({ plan: e, day: e.date_iso }); }}
                        >
                          {small ? (
                            <>{b.clash && <i className="wg-bang" aria-hidden="true">!</i>}<b>{e.title}</b><small>{timeLabel(b.start)}</small></>
                          ) : (
                            <><b>{e.title}</b><small>{b.clash && <i className="wg-bang" aria-hidden="true">!</i>}{when}{repeats(e) && <Icon name="repeat" size={12} />}</small></>
                          )}
                          {b.night === undefined && <i className="wg-rz" aria-hidden="true" />}
                        </button>
                      );
                    })}
                    {ti >= 0 && (
                      <div className="wg-now" style={{ top: minToPx(now), left: `calc(${ti * 100 / 7}% + 1px)`, width: `calc(${100 / 7}% - 2px)` }} aria-hidden="true">
                        <span>{timeLabel(now)}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="card wg-month">
          <div className="wg-mwk" aria-hidden="true">{WD_HEAD.map((d) => <span key={d}>{d}</span>)}</div>
          <div className="wg-mgrid">
            {cells.map((c, i) => {
              const np = rows.filter((e) => e.date_iso === c.key).length;
              const nd = tasks.filter((t) => t.due_date === c.key && !closing.has(t.id)).length;
              return (
                <button type="button" key={c.key} style={{ "--dl": `${i * 12}ms` } as CSSProperties} aria-label={cellLabel(c.key, np, nd)} onClick={() => openWeek(c.key)}
                  className={`wg-mc ${c.out ? "out" : ""} ${c.key === today ? "today" : ""} ${mondayOf(c.key) === monday ? "wk" : ""}`}>
                  {Number(c.key.slice(-2))}
                  <span>
                    {Array.from({ length: Math.min(np, 4) }, (_, k) => <i key={`p${k}`} className="wg-md" />)}
                    {Array.from({ length: Math.min(nd, 4) }, (_, k) => <i key={`d${k}`} className="wg-md due" />)}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="muted wg-mleg"><i className="wg-md" /> план <i className="wg-md due" /> срок задачи. Нажмите на день, чтобы открыть его неделю.</p>
        </div>
      )}
      {planNote && <NoteBar note={planNote} onUndo={(id) => void undoNote(id, sayPlan, onChanged)} onClose={() => sayPlan(null)} />}
      {note && <NoteBar note={note} onUndo={undo} onClose={() => say(null)} />}
      {groups.overlay}
      {menu && (
        <TaskMenu task={menu.task} at={menu.at} today={today} onClose={() => setMenu(null)} onDone={(t) => void close(t)}
          onGroup={() => groups.choose([menu.task])}
          onPlan={(plan) => setSheet({ plan, day: plan.date_iso })} say={say} onChanged={onChanged} />
      )}
      {sheet && (
        <PlanEditSheet
          plan={sheet.plan} day={sheet.day} time={sheet.time} onClose={() => setSheet(null)}
          onDone={(n) => { setSheet(null); sayPlan(n); onChanged(); }}
        />
      )}
    </div>
  );
}
