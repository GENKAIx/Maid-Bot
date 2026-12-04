import { useEffect, useState } from "react";
import { get } from "../api";
import { Card, Chip, Empty, NoteBar, Spinner, undoNote, useNote } from "../components";
import { WEEKDAYS, addDays, shortDay, todayKey } from "../format";
import { TaskBox, taskListOrder, useTaskDone } from "../taskdone";
import type { EventRow, TaskRow } from "../types";
import { Dates } from "./Dates";
import { PlanEditSheet } from "./PlanEdit";
import { weekHint } from "../weekview";

// Планы: неделя днями, что дальше, все задачи; «Даты» (screens/Dates.tsx) — по адресу /plans/dates. Вкладки «Неделя», «Привычки»,
// «Даты» — в шапке раздела «Планы» (App.tsx, nav.ts hubs; 27.11.2026, раньше — свой ряд вкладок здесь).

export function Plans({ tab, version, onChanged }: { tab?: string; version: number; onChanged: () => void }) {
  if (tab === "dates") return (
    <div className="screen">
      <h2 className="screen-title">Важные даты</h2>
      <Dates version={version} onChanged={onChanged} />
    </div>
  );
  return <Week version={version} onChanged={onChanged} />;
}

function Week({ version, onChanged }: { version: number; onChanged: () => void }) {
  const today = todayKey();
  const [start, setStart] = useState(addDays(today, -((new Date().getDay() + 6) % 7)));
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [later, setLater] = useState<EventRow[]>([]);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    const end = addDays(start, 6);
    Promise.all([
      get<EventRow[]>(`/api/events?from=${start}&to=${end}`),
      get<EventRow[]>(`/api/events?from=${addDays(end, 1)}&to=${addDays(end, 60)}`),
      get<TaskRow[]>("/api/tasks"),
    ]).then(([e, l, t]) => {
      if (!alive) return;
      setEvents(e); setLater(l); setTasks(taskListOrder(t, today)); // порядок — как в виджете
    }).catch((e) => alive && setError((e as Error).message));
    return () => { alive = false; };
  }, [start, version]);

  // Отметка задачи — та же, что на «Сегодня» (taskdone.tsx): плашка «Отменить» на 8 секунд, при сбое отметка снимается и видна причина.
  const { closing, note, say, close, undo } = useTaskDone(tasks, onChanged);
  // Лист плана (Д-15): щелчок по плану — правка, «+» у дня — новый; итог — своя плашка под неделей с «Отменить».
  const [sheet, setSheet] = useState<{ plan?: EventRow; day: string } | null>(null);
  const [planNote, sayPlan] = useNote();

  if (error) return <Empty>Не загрузилось: {error}</Empty>;
  if (!events) return <Spinner />;
  const week = Array.from({ length: 7 }, (_, i) => addDays(start, i));

  return (
    <div className="screen">
      <div className="day-nav">
        <button className="ghost" onClick={() => setStart(addDays(start, -7))} aria-label="Прошлая неделя">‹</button>
        <h2 className="screen-title">{shortDay(start)} – {shortDay(addDays(start, 6))}</h2>
        <button className="ghost" onClick={() => setStart(addDays(start, 7))} aria-label="Следующая неделя">›</button>
        {!week.includes(today) && <button className="link" onClick={() => setStart(addDays(today, -((new Date().getDay() + 6) % 7)))}>эта неделя</button>}
      </div>

      <div className="week reveal">
        {week.map((d, i) => {
          const list = events.filter((e) => e.date_iso === d);
          return (
            <div key={d} className={`week-day ${d === today ? "today" : ""} ${d < today ? "past" : ""}`}>
              <div className="week-head">
                <span className="muted small">{WEEKDAYS[i]}</span> <b>{Number(d.slice(-2))}</b>
                <button type="button" className="ghost week-add" onClick={() => setSheet({ day: d })} aria-label={`Новый план на ${shortDay(d)}`} title="Новый план">+</button>
              </div>
              {list.length ? list.map((e) => (
                <button type="button" key={e.id} className="week-event" title={weekHint(e)} onClick={() => setSheet({ plan: e, day: d })}>
                  {e.time && <span className="time">{e.time}</span>}{e.title}
                </button>
              )) : <div className="muted small week-empty">—</div>}
            </div>
          );
        })}
      </div>
      {planNote && <NoteBar note={planNote} onUndo={(id) => void undoNote(id, sayPlan, onChanged)} onClose={() => sayPlan(null)} />}
      {sheet && (
        <PlanEditSheet
          plan={sheet.plan} day={sheet.day} onClose={() => setSheet(null)}
          onDone={(n) => { setSheet(null); sayPlan(n); onChanged(); }}
        />
      )}

      <div className="cards">
        <Card title="Дальше" className="reveal">
          {later.length ? (
            <ul className="list">
              {later.slice(0, 20).map((e) => (
                <li key={e.id}><span className="time">{shortDay(e.date_iso)}</span><span className="grow">{e.title}{e.time && <span className="muted small"> · {e.time}</span>}</span></li>
              ))}
            </ul>
          ) : <Empty>Дальше двух месяцев планов нет</Empty>}
        </Card>

        <Card title={`Задачи · ${tasks.length}`} className="reveal">
          {tasks.length ? (
            <ul className="list">
              {tasks.map((t) => (
                <li key={t.id} className={`task ${closing.has(t.id) ? "did" : ""}`}>
                  <TaskBox task={t} done={closing.has(t.id)} onClose={close} />
                  <span className={`grow task-title ${t.priority === "high" ? "high" : ""}`}>{t.title}{t.notes && <span className="muted small"> · {t.notes}</span>}</span>
                  {t.due_date && <Chip tone={t.due_date < today ? "bad" : ""}>до {shortDay(t.due_date)}</Chip>}
                </li>
              ))}
            </ul>
          ) : <Empty>Открытых задач нет</Empty>}
          {note && <NoteBar note={note} onUndo={undo} onClose={() => say(null)} />}
        </Card>

      </div>
    </div>
  );
}
