import { type CSSProperties, useEffect, useRef, useState } from "react";
import { get, post } from "../api";
import { Card, Chip, Empty, NoteBar, Spinner, undoNote, useNote } from "../components";
import { failNote } from "../notice";
import { TASK_WAKE, TaskBox, daysFrom, taskDueText, taskListOrder, useTaskDone } from "../taskdone";
import { SECTIONS, SECTION_ORDER, dateWhen, dur, durText, hhmm, metricText, money, plainReply, shortDay } from "../format";
import { dayClock, dayLine, dayTitle, live, slotInfo, type DaySlot } from "../todayline";
import { Icon } from "../icons";
import { TODAY_FOLD_KEY, groupColor, groupCountText, pauseWords, readFold, saveFold, splitByGroup, toggleFold } from "../habitgroup";
import { markTip } from "../habitview";
import { navigate } from "../router";
import type { EventRow, HabitGroup, HabitMarkReply, HabitToday, TaskRow, TodayData } from "../types";
import { PlanEditSheet } from "./PlanEdit";
import { useTaskGroups } from "./TaskGroups";
import { GroupIcon } from "../GroupIcon";
import { taskGroupColor } from "../taskgroups";

// Шапка и шкала используют один расчёт, в том числе для пересекающихся и ночных планов.

export function Today({ version, onChanged }: { version: number; onChanged: () => void }) {
  const [data, setData] = useState<TodayData | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => new Date());

  const clock = dayClock(now, data?.tz);
  useEffect(() => {
    let alive = true;
    get<TodayData>("/api/today").then((d) => {
      if (alive) { setData(d); setError(""); }
    }).catch((e) => alive && setError((e as Error).message));
    return () => { alive = false; };
  }, [version, clock.day]);
  useEffect(() => {
    const update = () => setNow(new Date());
    const t = window.setInterval(update, 15_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  if (error && !data) return <Empty>Не загрузилось: {error}</Empty>;
  if (!data) return <Spinner />;
  const d = data;
  const line = dayLine(d.events, clock.minute, d.overnight);

  const bySection = new Map<string, typeof d.diary>();
  for (const r of d.diary) bySection.set(r.section, [...(bySection.get(r.section) ?? []), r]);
  const sections = [...bySection.keys()].sort((a, b) => SECTION_ORDER.indexOf(a) - SECTION_ORDER.indexOf(b));

  return (
    <div className="screen today">
      <NowCard d={d} nowMin={clock.minute} line={line} />
      <div className="today-grid">
        <DayPlan d={d} nowMin={clock.minute} line={line} onChanged={onChanged} />
        <div className="day-side">
          <Tasks d={d} onChanged={onChanged} />
          <Card className="reveal">
            <Daily habits={d.habits} groups={d.habit_groups} day={d.day} onChanged={onChanged} />
          </Card>
        </div>
      </div>
      <Facts d={d} />

      {(d.dates.length > 0 || sections.length > 0) && (
        <div className="cards">
          {d.dates.length > 0 && (
            <Card title="Важные даты" className="reveal">
              <ul className="list">
                {d.dates.slice(0, 8).map((x) => (
                  <li key={x.id}>
                    <span className="time">{shortDay(x.on)}</span>
                    <span className="grow">{x.title}{x.age ? <span className="muted"> · {x.age}</span> : null}</span>
                    <Chip tone={x.inDays <= 1 ? "accent" : ""}>{dateWhen(x.inDays)}</Chip>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {sections.length > 0 && (
            <Card title="Дневник" className="reveal wide" action={<button className="link" onClick={() => navigate(`/diary/${d.day}`)}>Все дни</button>}>
              <div className="diary-sections">
                {sections.map((s) => (
                  <div key={s} className="diary-section">
                    <b>{SECTIONS[s] ?? s}</b>
                    <ul>{bySection.get(s)!.map((r) => <li key={r.id}>{r.text}{r.gone && r.gone.length > 0 && <> <Chip tone="gone">отменено: {r.gone.join(", ")}</Chip></>}</li>)}</ul>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

type DayView = { d: TodayData; nowMin: number; line: ReturnType<typeof dayLine> };

function NowCard({ d, nowMin, line }: DayView) {
  const { date, weekday } = dayTitle(d.day);
  const soon = d.upcoming.find(live);
  const title = line.caption || (line.untimed.length ? "Без времени · " + line.untimed[0].title
    : soon ? `${daysFrom(d.day, soon.date_iso) === 1 ? "Завтра" : shortDay(soon.date_iso)}${soon.time ? ` в ${soon.time}` : ""} · ${soon.title}`
    : line.past.length ? "На сегодня больше нет планов" : "Свободный день");
  const open = awakeTasks(d.tasks, d.day, d.task_wake);
  const mood = nowMin >= 23 * 60 || nowMin < 6 * 60 ? "sleep"
    : open.some((t) => t.due_date && t.due_date < d.day) ? "remind"
    : !open.length && d.habits.every((h) => h.status === "done") ? "happy"
    : line.current.length || (line.gap !== null && line.gap <= 60) ? "listen" : "write";

  return (
    <section className="now-card reveal">
      <div className="now-body">
        <div className="now-stamp"><Icon name="clock" size={16} /><time>{hhmm(nowMin)}</time><i />{weekday}</div>
        <h2 className="now-title"><time dateTime={d.day}>{date}</time></h2>
        <p className="now-line">{title}</p>
      </div>
      <img className="now-maid" src={`/maid/${mood}.webp`} alt="" />
    </section>
  );
}

// --- задачи ---

/** Не спящие задачи: без срока или со сроком не дальше task_wake дней (число с сервера; старый сервер — TASK_WAKE сайта). */
function awakeTasks(tasks: TaskRow[], day: string, wake = TASK_WAKE) {
  return tasks.filter((t) => !t.due_date || daysFrom(day, t.due_date) <= wake);
}

/** Метка срока: текст — готовый с сервера (due_text) или по тем же правилам (taskorder.ts dueLabel), цвет — по дню. */
function dueTag(t: TaskRow, day: string) {
  const n = daysFrom(day, t.due_date!);
  return <span className={`due ${n < 0 ? "over" : n === 0 ? "today" : ""}`}>{taskDueText(t, day)}</span>;
}

function Tasks({ d, onChanged }: { d: TodayData; onChanged: () => void }) {
  // Отметка задачи — общая с «Планами» (taskdone.tsx): плашка «Отменить», при сбое отметка снимается.
  const { closing, note, say, close, undo } = useTaskDone(d.tasks, onChanged);
  const taskGroups = useTaskGroups({ groups: d.task_groups, groupIcons: d.group_icons, looseIcon: d.ungrouped_tasks?.icon, say, onChanged });
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { if (adding) input.current?.focus(); }, [adding]);

  async function add() {
    const t = title.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      const r = await post<{ undo: number }>("/api/tasks", { title: t });
      setTitle("");
      say({ text: `Добавила «${t}»`, undo: r.undo });
      onChanged();
    } catch (e) {
      say(failNote("Не получилось добавить задачу", e));
    } finally {
      setBusy(false);
      requestAnimationFrame(() => input.current?.focus());
    }
  }

  const awake = taskListOrder(awakeTasks(d.tasks, d.day, d.task_wake), d.day); // порядок с сервера (rank), без него — как в виджете
  const later = d.tasks.length - awake.length;
  const shown = all ? taskListOrder(d.tasks, d.day) : awake.slice(0, 8);
  const hidden = d.tasks.length - shown.length;
  const completed = d.done_today ?? [];
  const finished = all ? completed : completed.slice(0, Math.max(0, 8 - shown.length));

  return (
    <Card title={<>Задачи <small>{completed.length}/{completed.length + (all ? d.tasks.length : awake.length)}</small></>}
      action={<button className="link" onClick={() => navigate("/plans/tasks")}>Все задачи <Icon name="arrow-right" size={15} /></button>} className="reveal tasks-card">
      {(shown.length > 0 || finished.length > 0) && (
        <ul className="list task-list">
          {shown.map((t) => {
            const done = closing.has(t.id);
            const group = d.task_groups?.find(g => g.id === t.group_id);
            return (
              <li key={t.id} className={`task ${done ? "did" : ""}`}
                onContextMenu={d.task_groups && !done ? e => taskGroups.menu(e, [t]) : undefined}>
                <TaskBox task={t} done={done} onClose={close} />
                <span className={`grow task-title ${t.priority === "high" ? "high" : ""}`}>{t.title}
                  {group && <button type="button" className="link tgroup-table" style={{ color: taskGroupColor(group.color) }}
                    onClick={() => taskGroups.choose([t])}
                    onContextMenu={e => { e.preventDefault(); e.stopPropagation(); taskGroups.appearance(group); }}>
                    <GroupIcon icon={group.icon} size={14} />{group.title}
                  </button>}
                </span>
                {t.due_date && dueTag(t, d.day)}
                {d.task_groups && <button type="button" className="ghost tgroup-icon" aria-label={`Действия · ${t.title}`} disabled={done}
                  onClick={e => taskGroups.menu(e, [t])}><Icon name="more" size={18} /></button>}
              </li>
            );
          })}
          {finished.map((t) => (
            <li key={t.id} className="task did">
              <span className="day-done" aria-label="Выполнено"><Icon name="check" size={14} /></span>
              <span className="grow task-title">{t.title}</span>
            </li>
          ))}
        </ul>
      )}
      {!shown.length && !finished.length && !adding && <Empty>Открытых задач нет</Empty>}
      {hidden > 0 && (
        <button className="link task-more" onClick={() => setAll(true)}>
          и ещё {hidden}{later ? ` — ${later === hidden ? "сроки позже недели" : `из них ${later} позже недели`}` : ""}
        </button>
      )}
      {!hidden && !all && finished.length < completed.length &&
        <button className="link task-more" onClick={() => setAll(true)}>Ещё выполнено · {completed.length - finished.length}</button>}
      {all && <button className="link task-more" onClick={() => setAll(false)}>Свернуть</button>}
      {taskGroups.overlay}

      {adding ? (
        <form className="task-new" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <span className="box" aria-hidden="true" />
          <input
            ref={input} value={title} maxLength={200} placeholder="Новая задача — Enter" disabled={busy} aria-label="Новая задача"
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") { setTitle(""); setAdding(false); } }}
            onBlur={() => { if (!title.trim() && !busy) setAdding(false); }}
          />
        </form>
      ) : (
        <button className="task-add" onClick={() => setAdding(true)}>+ Новая задача</button>
      )}

      {note && <NoteBar note={note} onUndo={undo} onClose={() => say(null)} />}
    </Card>
  );
}

// --- план дня и привычки ---

function DayPlan({ d, nowMin, line, onChanged }: DayView & { onChanged: () => void }) {
  const [sheet, setSheet] = useState<{ plan?: EventRow; day: string } | null>(null);
  const [note, say] = useNote();
  const soon = d.upcoming.filter(live).slice(0, 3);
  const edit = (plan: EventRow) => setSheet({ plan, day: plan.date_iso });

  function slot({ event, start, end }: DaySlot, phase: "past" | "active" | "future", index: number) {
    const info = slotInfo({ event, start, end });
    const icon = event.repeat || event.series ? "repeat" : end === null ? "clock" : "plans";
    return (
      <button type="button" className={`day-slot ${phase}`} data-tone={index % 4} key={event.id} onClick={() => edit(event)} title="Изменить план">
        <time>{event.time}</time><i className="day-pin" />
        <span className="day-block">
          <Icon name={icon} size={18} />
          <span><b>{event.title}</b>{info && <small>{info}</small>}</span>
        </span>
      </button>
    );
  }

  return (
    <Card className="reveal day-plan">
      <div className="side-head">
        <h3>План дня</h3>
        <button type="button" className="ghost week-add" onClick={() => setSheet({ day: d.day })} aria-label="Новый план на сегодня" title="Новый план"><Icon name="add" size={17} /></button>
        <button className="link" onClick={() => navigate("/plans")}>Неделя <Icon name="arrow-right" size={15} /></button>
      </div>
      <div className="day-axis">
        {line.past.map((e, i) => slot(e, "past", i))}
        <div className="day-now"><time>{hhmm(nowMin)}</time><i className="day-pin" /><span>Сейчас</span></div>
        {line.current.map((e, i) => slot(e, "active", i))}
        {line.gap !== null && <div className="day-gap"><Icon name="clock" size={16} />{durText(line.gap)} свободно</div>}
        {line.future.map((e, i) => slot(e, "future", line.current.length + i))}
      </div>
      {!line.current.length && !line.future.length && <p className="muted small day-empty">
        {line.past.length ? "Дальше свободно" : line.untimed.length ? "Нет планов с точным временем" : "На сегодня планов нет"}
      </p>}
      {line.untimed.length > 0 && (
        <div className="day-extras">
          <h4>Без времени</h4>
          {line.untimed.map((e) => <button type="button" className="plan-open" key={e.id} onClick={() => edit(e)}>
            <Icon name="plans" size={16} /><span className="grow">{e.title}</span>
          </button>)}
        </div>
      )}
      {soon.length > 0 && (
        <div className="day-extras">
          <h4>В ближайшие дни</h4>
          {soon.map((e) => <button type="button" className="plan-open" key={e.id} onClick={() => edit(e)}>
            <span className="grow">{e.title}</span>
            <span className="due">{daysFrom(d.day, e.date_iso) === 1 ? "завтра" : shortDay(e.date_iso)}{e.time && ` ${e.time}`}</span>
          </button>)}
        </div>
      )}
      {note && <NoteBar note={note} onUndo={(id) => void undoNote(id, say, onChanged)} onClose={() => say(null)} />}
      {sheet && <PlanEditSheet plan={sheet.plan} day={sheet.day} groupData={d} onClose={() => setSheet(null)} onDone={(n) => { setSheet(null); say(n); onChanged(); }} />}
    </Card>
  );
}

/** Курс («пить Аевит месяц»): сколько сделано из дней по расписанию и какой сегодня день срока. */
function courseOf(h: HabitToday, day: string) {
  if (!h.course?.length) return null;
  const due = h.course.filter((x) => x.s !== "rest");
  const at = h.course.findIndex((x) => x.day === day || x.s === "today");
  return { done: due.filter((x) => x.s === "done").length, total: due.length, len: h.course.length, dayNo: at >= 0 ? at + 1 : null };
}

/** «Каждый день». Группы привычек (09.12.2026, шаг 60): сначала привычки без группы, ниже — группы подзаголовками (точка цвета,
 *  название, счёт «2/4»); щелчок по подзаголовку сворачивает группу (браузер помнит), счёт у свёрнутой остаётся на виду. */
function Daily({ habits, groups = [], day, onChanged }: { habits: HabitToday[]; groups?: HabitGroup[]; day: string; onChanged: () => void }) {
  const [note, say] = useNote();
  const [busy, setBusy] = useState<number | null>(null);
  const [fold, setFold] = useState<Set<number>>(() => readFold(TODAY_FOLD_KEY));
  const flip = (id: number) => setFold((f) => { const next = toggleFold(f, id); saveFold(next, TODAY_FOLD_KEY); return next; });
  const split = splitByGroup(habits, groups);
  const shown = split.groups.filter((x) => x.rows.length > 0);

  // Щелчок по кружку: не отмечено — «сделал»; отмечено (или пропуск) — снять отметку, с «↩ Отменить».
  // ×N (несколько раз в день): щелчок — ещё одна отметка («2/8»), у полного дня — минус одна (не все N сразу); пропуск — снять.
  async function toggle(h: HabitToday) {
    if (busy !== null) return;
    setBusy(h.id);
    try {
      if ((h.need ?? 1) > 1 && h.status !== "skipped") {
        const r = await post<HabitMarkReply>(`/api/habits/${h.id}/mark`, { step: h.status === "done" ? -1 : 1 });
        say({ text: plainReply(r.text) });
      } else if (h.status) {
        const r = await post<{ undo: number | null }>(`/api/habits/${h.id}/unmark`, {});
        if (r.undo) say({ text: `«${h.title}» — отметка снята`, undo: r.undo });
      } else {
        // Отметка закрыла группу привычки — тихая строка Рины («„Утро“: 4 из 4, всё сделано.»), раз в день на группу.
        const r = await post<HabitMarkReply>(`/api/habits/${h.id}/mark`, { status: "done" });
        say(r.group_line ? { text: plainReply(r.group_line) } : null);
      }
      onChanged();
    } catch (e) {
      say(failNote(`Не получилось ${h.status ? "снять отметку" : "отметить"} «${h.title}»`, e));
    } finally {
      setBusy(null);
    }
  }
  const undo = (id: number) => void undoNote(id, say, onChanged);

  return (
    <div className="side-block">
      <div className="side-head">
        <h3>Привычки <small>{habits.filter((h) => h.status === "done").length}/{habits.length}</small></h3>
        <button className="link" onClick={() => navigate("/habits")}>Календарь <Icon name="arrow-right" size={15} /></button>
      </div>
      {habits.length ? (<>
        {split.free.length > 0 && <ul className="list habit-list">{split.free.map(item)}</ul>}
        {shown.map(({ g, rows }) => {
          const open = !fold.has(g.id);
          const count = g.due ? groupCountText(g) : g.paused ? pauseWords(g.paused_until) : "";
          return (
            <div key={g.id} className={`hgt ${g.closed ? "closed" : ""}`} style={{ "--gc": groupColor(g.color) } as CSSProperties}>
              <button type="button" className="hgt-head" aria-expanded={open} onClick={() => flip(g.id)}
                aria-label={`Группа «${g.title}»${count ? `: ${count}` : ""}. ${open ? "Свернуть" : "Развернуть"}`}>
                <svg className="hgt-ar" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
                <GroupIcon icon={g.icon} open={open} /><b>{g.title}</b>{count && <span className="hgt-n">{count}</span>}
                {g.streak_on && g.streak >= 2 && <span className="hgt-s" aria-label={`Серия ${g.streak}`}><Icon name="flame" size={15} />{g.streak}</span>}
              </button>
              {open && <ul className="list habit-list hgt-list">{rows.map(item)}</ul>}
            </div>
          );
        })}
      </>) : <p className="muted small side-empty">Привычек нет. Напишите, например: «каждый день в 9 пить витамины»</p>}
      {note && <NoteBar note={note} onUndo={undo} onClose={() => say(null)} />}
    </div>
  );

  function item(h: HabitToday) {
            const c = courseOf(h, day);
            const need = h.need ?? 1, cnt = h.count ?? 0;
            const many = need > 1 && h.status !== "skipped";
            const part = many && !h.status && cnt > 0;
            const act = many ? (h.status === "done" ? "Убрать одну отметку" : `Ещё отметка (${cnt} из ${need})`) : h.status ? "Снять отметку" : "Отметить";
            return (
              <li key={h.id} className={`habit ${h.status ?? ""}`}>
                <button className={`dot ${h.status ?? ""} ${part ? "part" : ""}`} onClick={() => toggle(h)} disabled={busy === h.id}
                  style={part ? ({ "--p": `${Math.round((cnt / need) * 100)}%` } as CSSProperties) : undefined}
                  title={many ? act : h.status ? "Снять отметку" : "Сделал"} aria-label={`${act}: ${h.title}`} aria-pressed={h.status === "done"}>
                  {h.status === "done" && <Icon name="check" size={14} />}
                </button>
                <span className="grow">{h.title}</span>
                {many && <span className="count">{Math.min(cnt, need)}/{need}</span>}
                {c ? <span className="count" title={c.dayNo ? `День ${c.dayNo} из ${c.len}` : undefined}>{c.done}/{c.total}</span>
                  : h.streak >= 2 ? <span className="count fire" aria-label={`Серия ${h.streak}`}><Icon name="flame" size={15} />{h.streak}</span> : null}
                {h.status === "done" && h.at_time && <span className="habit-at" title={markTip(h)}>{h.at_time}</span>}
                {!(h.status === "done" && h.at_time) && h.times.length > 0 && <span className="habit-at" title={h.times.join(", ")}>{h.times[0]}{h.times.length > 1 && ` +${h.times.length - 1}`}</span>}
              </li>
            );
  }
}

// --- строка фактов ---

function Facts({ d }: { d: TodayData }) {
  const metric = (k: string) => d.metrics.find((m) => m.key === k);
  const pcSec = d.activity.reduce((s, a) => s + a.active_sec, 0);
  const gameSec = d.activity.reduce((s, a) => s + a.games.reduce((x, g) => x + g.sec, 0), 0);
  const spent = d.money.filter((m) => m.kind === "expense");
  const facts: [string, string][] = [];
  const sleep = metric("sleep_hours");
  if (sleep) facts.push(["сон", metricText(sleep)]);
  const steps = metric("steps");
  if (steps) facts.push(["шаги", metricText(steps)]);
  const sport = metric("sport_min");
  if (sport) facts.push(["спорт", metricText(sport)]);
  if (pcSec) facts.push(["за ПК", dur(pcSec)]);
  if (gameSec) facts.push(["игры", dur(gameSec)]);
  if (spent.length) facts.push(["потрачено", money(spent.reduce((s, m) => s + m.amount, 0), spent[0].currency)]);
  return (
    <div className="facts reveal">
      {facts.length ? facts.map(([k, v]) => <span key={k} className="fact"><span className="muted">{k}</span> <b>{v}</b></span>)
        : <span className="muted">Сон, шаги и время за ПК появятся, когда вы их запишете</span>}
      <span className="spacer" />
      <button className="link" onClick={() => navigate("/stats")}>Вся статистика</button>
    </div>
  );
}

export function EventList({ events, withDay = false }: { events: EventRow[]; withDay?: boolean }) {
  return (
    <ul className="list">
      {events.map((e) => (
        <li key={e.id}>
          <span className="time">{withDay ? shortDay(e.date_iso) : e.time ? `${e.time}${e.end_time ? `–${e.end_time}` : ""}` : "весь день"}</span>
          <span className="grow">
            {e.title}
            {withDay && e.time && <span className="muted small"> · {e.time}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
