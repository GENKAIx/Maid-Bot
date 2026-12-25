import { useEffect, useMemo, useRef, useState } from "react";
import { get, post } from "../api";
import { LoadError, NoteBar, Spinner, undoNote, useNote } from "../components";
import { addDays, humanDay } from "../format";
import { GroupIcon } from "../GroupIcon";
import { Icon } from "../icons";
import { failNote, shortText } from "../notice";
import { taskGroupColor } from "../taskgroups";
import { changeEntry, dateLabel, entryKey, ledgerRows, urgency, type Entry, type Ledger, type View } from "../taskledger";
import type { TaskGroup } from "../types";
import "./ledger.css";

const sections = { yesterday: "Вчера", late: "Раньше", near: "Сегодня и завтра", "": "Остальные", done: "Выполненные" };
const tabs: [View, string][] = [["open", "Открытые"], ["late", "Просроченные"], ["done", "Выполненные"]];
type Edit = { row: Entry; mode: "choose" | "mark" | "move" };
type Props = { version: number; onChanged: () => void; groups: TaskGroup[]; onBack: () => void };

export function TaskLedger({ version, onChanged, groups, onBack }: Props) {
  const [data, setData] = useState<Ledger | null>(null);
  const [view, setView] = useState<View>("late");
  const [text, setText] = useState(""), [kind, setKind] = useState(""), [group, setGroup] = useState("");
  const [error, setError] = useState(""), [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false), [edit, setEdit] = useState<Edit | null>(null);
  const [recent, setRecent] = useState<string | null>(null);
  const [limit, setLimit] = useState(100);
  const [note, say] = useNote();
  const refresh = () => { setRetry(n => n + 1); onChanged(); };
  useEffect(() => {
    let alive = true;
    get<Ledger>("/api/tasks/ledger").then(d => {
      if (alive) { setData(d); setError(""); }
    }).catch(e => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [version, retry]);
  useEffect(() => { setLimit(100); }, [view, text, kind, group]);
  const { counts, sections: lists } = useMemo(() => ledgerRows(data ?? { today: "", rows: [] }, view, group, kind, text), [data, view, group, kind, text]);
  const last = recent && data?.rows.find(r => entryKey(r) === recent && r.status === "done");
  const today = data?.today ?? "";
  const choice = edit && data?.rows.find(r => entryKey(r) === entryKey(edit.row));
  const stale = edit && (!choice || choice.status !== edit.row.status || choice.done_at !== edit.row.done_at ||
    choice.due !== edit.row.due || choice.time !== edit.row.time || choice.end_time !== edit.row.end_time);
  const filtered = !!(group || kind || text.trim());
  let left = limit;
  async function save(r: Entry, action: "done" | "move" | "restore", date?: string, time?: string) {
    if (busy) return;
    setBusy(true);
    const { path, body } = changeEntry(r, action, date, time);
    try {
      const result = await post<{ undo: number }>(path, body);
      const what = action === "restore" ? "Снова в открытых" : action === "move" ? "Новый срок" : r.kind === "plan" ? "Состоялось" : "Сделано";
      say({ text: what + (date ? " · " + dateLabel(date, today) : "") + " · «" + shortText(r.title) + "»", undo: result.undo });
      setRecent(action === "done" ? entryKey(r) : null);
      setEdit(null);
    } catch (e) {
      say(failNote("Не удалось сохранить", e));
      setEdit(null);
    } finally { setBusy(false); refresh(); }
  }
  function row(r: Entry) {
    const done = r.status === "done", g = groups.find(x => x.id === r.group_id);
    const what = done ? "Вернуть в открытые" : r.kind === "plan" ? "Состоялось" : "Сделано";
    const due = r.due ? dateLabel(r.due, today) + (r.time ? " " + r.time : "") : "Без срока";
    return <div key={entryKey(r)} className="ledger-row">
      <button className={"box" + (done ? " on" : "")} disabled={busy} title={what} aria-label={what + " · " + r.title}
        onClick={() => save(r, done ? "restore" : "done")}><Icon name="check" size={14} /></button>
      <button className="ledger-name" disabled={busy} onClick={() => setEdit({ row: r, mode: done ? "mark" : "choose" })}>
        <b>{r.title}</b><small><GroupIcon icon={g?.icon} color={g && taskGroupColor(g.color)} />
        {g?.title ?? "Без группы"} · {r.kind === "plan" ? "План" : "Задача"}{done && r.due && " · Срок " + due.toLowerCase()}</small>
      </button>
      {done ? <button className="ledger-date near" disabled={busy} title="Изменить дату выполнения"
        onClick={() => setEdit({ row: r, mode: "mark" })}><Icon name="check" size={14} />{r.done_day ? dateLabel(r.done_day, today) : "Указать дату"}</button>
        : <span className={"ledger-date " + urgency(r.due, today)}>{r.time && <Icon name="clock" size={14} />}{due}</span>}
      <button className="ghost ledger-icon" disabled={busy} title={done ? what : "Перенести"} aria-label={(done ? what : "Перенести") + " · " + r.title}
        onClick={() => done ? save(r, "restore") : setEdit({ row: r, mode: "move" })}><Icon name={done ? "undo" : "plans"} size={17} /></button>
    </div>;
  }
  return <div className="screen tk ledger">
    <div className="tk-head"><button className="btn tk-h" disabled={busy} onClick={onBack}><Icon name="chevron-left" />К задачам</button></div>
    <section className="card tk-all">
      <header className="card-head"><h3>Все дела</h3><div className="segment">
        {tabs.map(([v,title]) => <button key={v} className={view === v ? "on" : ""} aria-pressed={view === v} onClick={() => setView(v)}>{title} {data && counts[v]}</button>)}
      </div></header>
      <div className="ledger-filters">
        <input type="search" aria-label="Поиск по названию" placeholder="Найти дело" value={text} onChange={e => setText(e.target.value)} />
        <select aria-label="Группа" value={group} onChange={e => setGroup(e.target.value)}><option value="">Все группы</option><option value="0">Без группы</option>
          {groups.map(g => <option key={g.id} value={g.id}>{g.title}</option>)}</select>
        <select aria-label="Вид дела" value={kind} onChange={e => setKind(e.target.value)}><option value="">Все дела</option><option value="task">Задачи</option><option value="plan">Планы</option></select>
      </div>
      {note && <div className="tk-controls"><NoteBar note={note} onClose={() => say(null)}
        onUndo={id => { setRecent(null); void undoNote(id, say, refresh); }} />
        {last && !note.bad && <button className="link" onClick={() => setEdit({ row: last, mode: "mark" })}>Изменить дату</button>}</div>}
      {error ? <LoadError error={error} onRetry={() => setRetry(n => n + 1)} /> : !data ? <Spinner /> :
        !lists.size ? <div className="ledger-empty">{filtered ? <>Ничего не найдено <button className="link" onClick={() => { setText(""); setGroup(""); setKind(""); }}>Сбросить фильтры</button></>
          : view === "late" ? "Просроченных дел нет" : view === "open" ? "Открытых дел нет" : "Пока нет отметок"}</div> :
        <>
        {Object.entries(sections).map(([key,title]) => {
          const list = lists.get(key);
          if (!list?.length || left <= 0) return null;
          const part = list.slice(0, left);
          left -= part.length;
          return <div key={key}><h4 className={"ledger-band " + key}><Icon name={key === "done" ? "check" : key === "near" ? "plans" : key === "late" ? "overdue" : "clock"} size={16}/>{title} · {list.length}</h4>
            {part.map(row)}</div>;
        })}
        {[...lists.values()].reduce((s,a) => s + a.length, 0) > limit && <button className="btn" onClick={() => setLimit(n => n + 100)}>Показать ещё</button>}
        <p className="small muted">{view === "done" ? "Нажмите на дату, чтобы исправить день выполнения." : "Галочка отмечает дело за сегодня. Чтобы выбрать другой день, нажмите на название."}</p>
        </>}
    </section>
    {edit && <LedgerDialog edit={edit} today={today} busy={busy} stale={!!stale} save={save} setEdit={setEdit} />}
  </div>;
}

function LedgerDialog({ edit, today, busy, stale, save, setEdit }: {
  edit: Edit; today: string; busy: boolean; stale: boolean; setEdit: (v: Edit | null) => void;
  save: (r: Entry, action: "move" | "done", date?: string, time?: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { row: r, mode } = edit;
  const move = mode === "move";
  const [date, setDate] = useState(move ? addDays(today, 1) : r.done_day ?? (r.due && r.due < today ? r.due : today));
  const [time, setTime] = useState(r.time ?? "");
  useEffect(() => { const dialog = ref.current!; dialog.showModal(); return () => dialog.close(); }, []);
  const days = move ? [today, addDays(today, 1)] : [today, addDays(today, -1)];
  if (!move && r.due && r.due < today && !days.includes(r.due)) days.push(r.due);
  return <dialog ref={ref} className="ledger-dialog" aria-labelledby="ledger-title" onCancel={e => { e.preventDefault(); if (!busy) setEdit(null); }}>
    <header className="card-head"><b>{move ? "Перенести" : r.kind === "plan" ? "Когда состоялось?" : "Когда сделали?"}</b>
      <button className="ghost ledger-icon" aria-label="Закрыть" disabled={busy} onClick={() => setEdit(null)}><Icon name="close"/></button></header>
    <h3 id="ledger-title">{r.title}</h3>
    <p className="muted small">{r.due ? humanDay(r.due, true) + (r.time ? " · " + r.time + (r.end_time ? "–" + r.end_time : "") : "") : "Без срока"}</p>
    {stale ? <p role="alert">Дело изменилось в другом месте. Откройте его заново.</p> :
    mode === "choose" ? <>
      <button className="btn" disabled={busy} onClick={() => save(r, "done")}>{r.kind === "plan" ? "Состоялось сегодня" : "Сделано сегодня"}</button>
      {r.due && r.due < today && <button className="btn" disabled={busy} onClick={() => save(r, "done", r.due!)}>В день срока · {dateLabel(r.due, today)}</button>}
      <button className="btn" disabled={busy} onClick={() => setEdit({ row: r, mode: "mark" })}>Выбрать день выполнения</button>
      <button className="btn" disabled={busy} onClick={() => { setDate(addDays(today, 1)); setEdit({ row: r, mode: "move" }); }}>Перенести</button>
    </> : <form onSubmit={e => { e.preventDefault(); save(r, move ? "move" : "done", date, time); }}>
      <div className="ledger-options">{days.map(d => <button type="button" className="btn" key={d} aria-pressed={date === d} onClick={() => setDate(d)}>{dateLabel(d, today)}</button>)}</div>
      <label>{move ? "Новая дата" : "Дата выполнения"}<input type="date" required min={move ? today : undefined} max={move ? undefined : today} value={date} onChange={e => setDate(e.target.value)}/></label>
      {move && r.time && !r.end_time && <label>Время<input type="time" required value={time} onChange={e => setTime(e.target.value)}/></label>}
      <button className="primary" disabled={busy || (move && date === r.due && time === r.time)}>{move ? "Перенести" : "Сохранить отметку"}</button>
    </form>}
  </dialog>;
}
