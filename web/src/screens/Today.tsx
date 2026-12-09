import { type CSSProperties, useEffect, useRef, useState } from "react";
import { get, post } from "../api";
import { Card, Chip, Empty, NoteBar, Spinner, undoNote, useNote } from "../components";
import { failNote } from "../notice";
import { TASK_WAKE, TaskBox, daysFrom, taskDueText, taskListOrder, useTaskDone } from "../taskdone";
import { SECTIONS, SECTION_ORDER, dateWhen, dur, metricText, money, plainReply, plural, shortDay } from "../format";
import { TODAY_FOLD_KEY, groupColor, groupCountText, pauseWords, readFold, saveFold, splitByGroup, toggleFold } from "../habitgroup";
import { markTip } from "../habitview";
import { navigate } from "../router";
import type { EventRow, HabitGroup, HabitMarkReply, HabitToday, TaskRow, TodayData } from "../types";
import { PlanEditSheet } from "./PlanEdit";

// «Сегодня» — как панель виджета ПК: сверху «что сейчас» с горничной и полосой дня; задачи (квадратная галочка, срок справа,
// просроченное сверху, дальние спят до недели, «+ Новая задача»); план дня и привычки; строка фактов. Ниже — даты и дневник.

const hm = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const live = (e: EventRow) => e.status !== "cancelled" && e.status !== "deleted";

export function Today({ version, onChanged }: { version: number; onChanged: () => void }) {
  const [data, setData] = useState<TodayData | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let alive = true;
    get<TodayData>("/api/today").then((d) => alive && setData(d)).catch((e) => alive && setError((e as Error).message));
    return () => { alive = false; };
  }, [version]);
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  if (error && !data) return <Empty>Не загрузилось: {error}</Empty>;
  if (!data) return <Spinner />;
  const d = data;
  const nowMin = now.getHours() * 60 + now.getMinutes();

  const bySection = new Map<string, typeof d.diary>();
  for (const r of d.diary) bySection.set(r.section, [...(bySection.get(r.section) ?? []), r]);
  const sections = [...bySection.keys()].sort((a, b) => SECTION_ORDER.indexOf(a) - SECTION_ORDER.indexOf(b));

  return (
    <div className="screen today">
      <NowCard d={d} nowMin={nowMin} />
      <div className="today-grid">
        <Tasks d={d} onChanged={onChanged} />
        <Card className="reveal day-side">
          <DayPlan d={d} nowMin={nowMin} onChanged={onChanged} />
          <Daily habits={d.habits} groups={d.habit_groups} day={d.day} onChanged={onChanged} />
        </Card>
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

// --- «что сейчас» ---

function NowCard({ d, nowMin }: { d: TodayData; nowMin: number }) {
  const timed = d.events.filter((e) => live(e) && e.time).sort((a, b) => hm(a.time!) - hm(b.time!));
  const running = timed.find((e) => hm(e.time!) <= nowMin && e.end_time && hm(e.end_time) > nowMin);
  const next = timed.find((e) => hm(e.time!) > nowMin);
  const soon = d.upcoming.find(live);

  const title = running ? `Сейчас: ${running.title}`
    : next ? `${next.title} через ${until(hm(next.time!) - nowMin)}`
    : soon ? `${daysFrom(d.day, soon.date_iso) === 1 ? "Завтра" : shortDay(soon.date_iso)}${soon.time ? ` в ${soon.time}` : ""} — ${soon.title}`
    : "Свободный день";

  const open = awakeTasks(d.tasks, d.day, d.task_wake);
  const overdue = open.filter((t) => t.due_date && t.due_date < d.day);
  const doneHabits = d.habits.filter((h) => h.status === "done").length;
  const bits: string[] = [];
  if (open.length) {
    let s = `Осталось ${open.length} ${plural(open.length, "дело", "дела", "дел")}`;
    if (overdue.length) s += overdue.length === 1 && daysFrom(d.day, overdue[0].due_date!) === -1 ? ", одно со вчера" : `, просрочено ${overdue.length}`;
    bits.push(s);
  } else bits.push("Открытых дел нет");
  if (d.habits.length) bits.push(doneHabits === d.habits.length ? "Все привычки отмечены" : `Привычки ${doneHabits} из ${d.habits.length}`);
  for (const h of d.habits) {
    const c = courseOf(h, d.day);
    if (c?.dayNo) bits.push(`«${h.title}» — день ${c.dayNo} из ${c.len}`);
  }

  const mood = nowMin >= 23 * 60 || nowMin < 6 * 60 ? "sleep"
    : overdue.length ? "remind"
    : !open.length && doneHabits === d.habits.length ? "happy"
    : running || (next && hm(next.time!) - nowMin <= 60) ? "listen" : "idle";

  return (
    <section className="now-card reveal">
      <img className="now-maid" src={`/maid/${mood}.webp`} alt="" />
      <div className="now-body">
        <h2 className="now-title">{title}</h2>
        <p className="now-line">{bits.join(". ")}.</p>
        <DayBar events={timed} nowMin={nowMin} next={next} />
      </div>
    </section>
  );
}

/** Полоса дня: прошедшее закрашено, отметки — планы со временем, ближайший ярче. */
function DayBar({ events, nowMin, next }: { events: EventRow[]; nowMin: number; next?: EventRow }) {
  const from = Math.min(7 * 60, ...events.map((e) => hm(e.time!)));
  const to = 24 * 60;
  const at = (m: number) => `${Math.max(0, Math.min(100, ((m - from) / (to - from)) * 100))}%`;
  return (
    <div className="day-bar" aria-hidden="true">
      <i className="day-bar-past" style={{ width: at(nowMin) }} />
      {events.map((e) => (
        <b key={e.id} className={`day-bar-mark ${e === next ? "next" : hm(e.time!) < nowMin ? "past" : ""}`} style={{ left: at(hm(e.time!)) }} title={`${e.time} ${e.title}`} />
      ))}
      <i className="day-bar-now" style={{ left: at(nowMin) }} />
    </div>
  );
}

function until(min: number) {
  if (min < 60) return `${min} ${plural(min, "минуту", "минуты", "минут")}`;
  const h = Math.round(min / 60);
  return `${h} ${plural(h, "час", "часа", "часов")}`;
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

  return (
    <Card title="Задачи" className="reveal tasks-card">
      {shown.length > 0 && (
        <ul className="list task-list">
          {shown.map((t) => {
            const done = closing.has(t.id);
            return (
              <li key={t.id} className={`task ${done ? "did" : ""}`}>
                <TaskBox task={t} done={done} onClose={close} />
                <span className={`grow task-title ${t.priority === "high" ? "high" : ""}`}>{t.title}</span>
                {t.due_date && dueTag(t, d.day)}
              </li>
            );
          })}
        </ul>
      )}
      {!shown.length && !adding && <Empty>Открытых задач нет</Empty>}
      {hidden > 0 && (
        <button className="link task-more" onClick={() => setAll(true)}>
          и ещё {hidden}{later ? ` — ${later === hidden ? "сроки позже недели" : `из них ${later} позже недели`}` : ""}
        </button>
      )}
      {all && <button className="link task-more" onClick={() => setAll(false)}>свернуть</button>}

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

function DayPlan({ d, nowMin, onChanged }: { d: TodayData; nowMin: number; onChanged: () => void }) {
  // Щелчок по плану — лист «План» (Д-15, PlanEdit.tsx): название, день, время, «Удалить»; итог — плашкой с «Отменить».
  const [sheet, setSheet] = useState<{ plan?: EventRow; day: string } | null>(null);
  const [note, say] = useNote();
  const today = d.events.filter(live).sort((a, b) => (a.time ? hm(a.time) : -1) - (b.time ? hm(b.time) : -1));
  const next = today.find((e) => e.time && hm(e.time) > nowMin);
  const running = today.find((e) => e.time && e.end_time && hm(e.time) <= nowMin && hm(e.end_time) > nowMin);
  const free = running ? `сейчас — до ${running.end_time}` : next ? `свободно до ${next.time}` : today.some((e) => e.time) ? "дальше свободно" : "";
  const soon = d.upcoming.filter(live).slice(0, 3);
  return (
    <div className="side-block">
      <div className="side-head">
        <h3>План дня</h3>
        <button type="button" className="ghost week-add" onClick={() => setSheet({ day: d.day })} aria-label="Новый план на сегодня" title="Новый план">+</button>
        <button className="link" onClick={() => navigate("/plans")}>Все</button>
      </div>
      {free && <p className="side-free">{free}</p>}
      {today.length ? (
        <ul className="list plan-list">
          {today.map((e) => (
            <li key={e.id} className={e.time && hm(e.end_time ?? e.time) < nowMin ? "past" : ""}>
              <button type="button" className="plan-open" onClick={() => setSheet({ plan: e, day: e.date_iso })} title="Изменить план">
                <span className="time">{e.time ?? "день"}</span>
                <span className="grow">{e.title}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="muted small side-empty">На сегодня планов нет</p>}
      {soon.length > 0 && (
        <ul className="list plan-list soon">
          {soon.map((e) => (
            <li key={e.id}>
              <button type="button" className="plan-open" onClick={() => setSheet({ plan: e, day: e.date_iso })} title="Изменить план">
                <span className="time">{daysFrom(d.day, e.date_iso) === 1 ? "завтра" : shortDay(e.date_iso)}</span>
                <span className="grow">{e.title}{e.time && <span className="muted small"> · {e.time}</span>}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {note && <NoteBar note={note} onUndo={(id) => void undoNote(id, say, onChanged)} onClose={() => say(null)} />}
      {sheet && <PlanEditSheet plan={sheet.plan} day={sheet.day} onClose={() => setSheet(null)} onDone={(n) => { setSheet(null); say(n); onChanged(); }} />}
    </div>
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
      <div className="side-head"><h3>Каждый день</h3><button className="link" onClick={() => navigate("/habits")}>Месяц</button></div>
      {habits.length ? (<>
        {split.free.length > 0 && <ul className="list habit-list">{split.free.map(item)}</ul>}
        {shown.map(({ g, rows }) => {
          const open = !fold.has(g.id);
          const count = g.due ? groupCountText(g) : g.paused ? pauseWords(g.paused_until) : "";
          return (
            <div key={g.id} className={`hgt ${g.closed ? "closed" : ""}`} style={{ "--gc": groupColor(g.color) } as CSSProperties}>
              <button type="button" className="hgt-head" aria-expanded={open} onClick={() => flip(g.id)}
                aria-label={`Группа «${g.title}»${count ? `: ${count}` : ""}. ${open ? "Свернуть" : "Развернуть"}`}>
                <i className="hg-gdot" /><b>{g.title}</b>{count && <span className="hgt-n">{count}</span>}
                {g.streak_on && g.streak >= 2 && <span className="hgt-s">серия {g.streak}</span>}
                <i className="hgt-ln" /><svg className="hgt-ar" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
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
                  title={many ? act : h.status ? "Снять отметку" : "Сделал"} aria-label={`${act}: ${h.title}`} />
                {h.status === "done" && h.at_time && <span className="habit-at" title={markTip(h)}>{h.at_time}</span>}
                <span className="grow">{h.title}</span>
                {many && <span className="count">{Math.min(cnt, need)}/{need}</span>}
                {c ? <span className="count">{c.done}/{c.total}</span> : h.streak >= 2 ? <span className="count fire">🔥 {h.streak}</span> : null}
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
