import { useEffect, useRef, useState } from "react";
import { get, post } from "../api";
import { Card, Chip, Empty, LoadError, NoteBar, Spinner, undoNote, useNote } from "../components";
import { ageText, DATE_TYPES, formOf, type DateForm } from "../dates";
import { dateChanged, datesCalendar, type DateFocus } from "../datesCalendar";
import { addMonths, dateWhen, humanDay, monthGrid, monthTitle, MONTHS, MONTHS_GEN, shortDay, WEEKDAYS } from "../format";
import { Icon } from "../icons";
import { errorText, failNote } from "../notice";
import type { DateItem } from "../types";
import "./dates.css";

// «Планы → Даты». Календарь и список показывают одни и те же ближайшие наступления.
// Нажатие на строку выбирает её день, «Изменить» открывает исходную дату с годом рождения, если он известен.
function DatesMonth({ calendar, onFocus }: {
  calendar: ReturnType<typeof datesCalendar>;
  onFocus: (focus: DateFocus) => void;
}) {
  const { month, firstMonth, lastMonth, today, selected, byDay } = calendar;
  const controls = firstMonth !== lastMonth && (
    <div className="dates-nav">
      <button type="button" className="ghost" disabled={month === firstMonth} aria-label="Предыдущий месяц"
        onClick={() => onFocus({ month: addMonths(month, -1) })}><Icon name="chevron-left" size={18} /></button>
      <button type="button" className="ghost" disabled={month === lastMonth} aria-label="Следующий месяц"
        onClick={() => onFocus({ month: addMonths(month, 1) })}><Icon name="chevron-right" size={18} /></button>
    </div>
  );
  return (
    <Card title={<span aria-live="polite">{monthTitle(month)}</span>} action={controls} className="dates-calendar reveal">
      <div className="dates-grid">
        {WEEKDAYS.map((day) => <span key={day} className="muted small">{day}</span>)}
        {monthGrid(month).map((day, i) => {
          if (!day) return <span key={i} />;
          const events = byDay.get(day);
          const n = Number(day.slice(-2));
          const current = day === today ? "date" : undefined;
          if (!events) return <span key={day} aria-current={current}>{n}</span>;
          const title = events.map((x) => x.title).join(" · ");
          return (
            <button type="button" key={day} data-kind={events[0].type} className="dates-day"
              aria-current={current} aria-pressed={selected === day} aria-label={`${humanDay(day, true)} · ${title}`}
              title={title} onClick={() => onFocus({ id: events[0].id })}>
              {n}
              <span className="dates-dots" aria-hidden="true">
                {events.slice(0, 3).map((x) => <i key={x.id} data-kind={x.type} />)}
              </span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

export function Dates({ version, onChanged }: { version: number; onChanged: () => void }) {
  const [dates, setDates] = useState<DateItem[] | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [focus, setFocus] = useState<DateFocus>(null);
  const [edit, setEdit] = useState<{ original: DateItem | null; f: DateForm } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, say] = useNote();
  const formRef = useRef<HTMLFormElement>(null);
  const layout = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    get<DateItem[]>("/api/dates?all=1").then((d) => {
      if (!alive) return;
      setDates(d);
      setError("");
    }).catch((e) => alive && setError(errorText(e)));
    return () => { alive = false; };
  }, [version, retry]);
  useEffect(() => { formRef.current?.querySelector("input")?.focus(); }, [edit?.original]);

  const original = edit?.original;
  const current = dates?.find((x) => x.id === original?.id);
  const stale = !!original && dateChanged(original, current);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!edit || busy || stale || !edit.f.title.trim()) return;
    const { f } = edit;
    const body = { title: f.title.trim(), day: f.day, month: f.month, year: f.year ? Number(f.year) : null, type: f.type, yearly: f.yearly };
    setBusy(true);
    try {
      const r = await post<{ id: number; undo: number }>(original ? `/api/dates/${original.id}` : "/api/dates", body);
      say({ text: original ? `«${body.title}» — сохранено` : `«${body.title}» — добавлено, ${body.day} ${MONTHS_GEN[body.month - 1]}`, undo: r.undo });
      setFocus({ id: r.id });
      setEdit(null);
      onChanged();
    } catch (err) {
      say(failNote("Не получилось сохранить", err));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!original || busy || stale) return;
    setBusy(true);
    try {
      const r = await post<{ undo: number }>(`/api/dates/${original.id}`, { status: "deleted" });
      say({ text: `«${original.title}» — в корзине`, undo: r.undo });
      setEdit(null);
      onChanged();
    } catch (err) {
      say(failNote("Не получилось удалить", err));
    } finally {
      setBusy(false);
    }
  }

  if (error && !dates) return <LoadError error={error} onRetry={() => setRetry(retry + 1)} />;
  if (!dates) return <Spinner />;
  const calendar = datesCalendar(dates, focus);
  const { soon, months, selected } = calendar;
  const set = (p: Partial<DateForm>) => setEdit((x) => (x ? { ...x, f: { ...x.f, ...p } } : x));
  const yearOk = !edit?.f.year || /^\d{4}$/.test(edit.f.year);

  function choose(next: DateFocus, fromRow = false) {
    setFocus(next);
    // На телефоне календарь над списком, на ПК календарь закреплён рядом с длинным списком.
    if (!next || !("id" in next)) return;
    requestAnimationFrame(() => {
      const target = fromRow ? ".dates-day[aria-pressed=true]" : ".date-pick-row[aria-pressed=true]";
      layout.current?.querySelector(target)?.scrollIntoView({ block: "nearest" });
    });
  }

  const row = (x: DateItem) => {
    const [day, month] = shortDay(x.on).split(" ");
    const type = DATE_TYPES.find((t) => t.id === x.type)?.title;
    const kind = x.type !== "other" && type && !x.title.toLowerCase().includes(type.toLowerCase()) && type;
    const caption = [humanDay(x.on).split(", ")[1], kind, ageText(x)].filter(Boolean).join(" · ");
    return (
      <li key={x.id} data-kind={x.type} className={`date-row ${selected === x.on ? "on" : ""}`}>
        <button type="button" className="date-pick-row" onClick={() => choose({ id: x.id }, true)}
          aria-pressed={selected === x.on} title="Показать в календаре">
          <span className="dates-stamp">{day}<small>{month}</small></span>
          <span className="grow">
            <strong>{x.title}</strong>
            <span className="muted small">{caption}</span>
          </span>
          <Chip tone={x.inDays <= 7 ? "accent" : ""}>{dateWhen(x.inDays)}</Chip>
        </button>
        <button type="button" className="ghost dates-edit" disabled={busy} title="Изменить дату"
          aria-label={`Изменить дату «${x.title}», ${humanDay(x.on, true)}`}
          onClick={() => { setFocus({ id: x.id }); setEdit({ original: x, f: formOf(x) }); }}>
          <Icon name="edit" size={17} />
        </button>
      </li>
    );
  };

  return (
    <div className="dates-tab">
      <div className="dates-top">
        <p className="muted small">Рина напомнит заранее в утреннем списке и в виджете.</p>
        <button type="button" className="btn" onClick={() => setEdit({ original: null, f: formOf(null) })} disabled={busy || edit?.original === null}>
          <Icon name="add" size={16} /> Дата
        </button>
      </div>
      {error && <LoadError error={error} onRetry={() => setRetry(retry + 1)} />}
      {note && <NoteBar note={note} onUndo={(id) => undoNote(id, say, onChanged)} onClose={() => say(null)} />}
      {edit && (
        <Card title={original ? "Поправить дату" : "Новая дата"} className="reveal date-form-card">
          {stale && <p role="alert">{current ? "Дату уже изменили. Для правки нужно открыть её заново." : "Этой даты больше нет в списке."}</p>}
          <form ref={formRef} className="date-form" onSubmit={save} onKeyDown={(e) => e.key === "Escape" && !busy && setEdit(null)}>
            <label className="df-title">Что за дата
              <input value={edit.f.title} maxLength={200} placeholder="День рождения мамы" onChange={(e) => set({ title: e.target.value })} />
            </label>
            <label>День
              <input type="number" min={1} max={31} value={edit.f.day} onChange={(e) => set({ day: Math.max(1, Math.min(31, Number(e.target.value) || 1)) })} />
            </label>
            <label>Месяц
              <select value={edit.f.month} onChange={(e) => set({ month: Number(e.target.value) })}>
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
            </label>
            <label>Год
              <input inputMode="numeric" maxLength={4} value={edit.f.year} placeholder="если знаете" aria-invalid={!yearOk}
                title="Год рождения или начала — тогда будет видно, сколько исполнится" onChange={(e) => set({ year: e.target.value.replace(/\D/g, "") })} />
            </label>
            <label>Вид
              <select value={edit.f.type} onChange={(e) => set({ type: e.target.value, yearly: e.target.value === "deadline" ? false : edit.f.yearly })}>
                {DATE_TYPES.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
              </select>
            </label>
            <label className="row df-yearly"><input type="checkbox" checked={edit.f.yearly} onChange={(e) => set({ yearly: e.target.checked })} /> Каждый год</label>
            <div className="row df-actions">
              <button type="submit" className="primary" disabled={busy || stale || !edit.f.title.trim() || !yearOk}>{original ? "Сохранить" : "Добавить"}</button>
              <button type="button" className="ghost" disabled={busy} onClick={() => setEdit(null)}>Отмена</button>
              {original && <><span className="spacer" /><button type="button" className="ghost danger" disabled={busy || stale} onClick={remove}>Удалить</button></>}
            </div>
          </form>
        </Card>
      )}
      {dates.length ? (
        <div ref={layout} className="dates-layout">
          <DatesMonth calendar={calendar} onFocus={choose} />
          <div className="dates-agenda">
            <Card title={`Скоро · ${soon.length}`} className="reveal">
              {soon.length ? <ul className="list dates">{soon.map(row)}</ul> : <Empty>В ближайшие 30 дней дат нет</Empty>}
            </Card>
            {months.length > 0 && (
              <Card title="Дальше" className="reveal">
                <ul className="list dates">
                  {months.map((m) => [<li key={m.key} className="dates-month">{m.title}</li>, ...m.items.map(row)])}
                </ul>
              </Card>
            )}
          </div>
        </div>
      ) : <Empty>В ближайший год дат нет. Можно добавить дату кнопкой или написать Рине «День рождения мамы 3 мая».</Empty>}
    </div>
  );
}
