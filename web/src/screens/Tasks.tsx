import { type CSSProperties, type FormEvent, type MouseEvent, useEffect, useMemo, useState } from "react";
import { get, post } from "../api";
import { Empty, LoadError, NoteBar, Spinner } from "../components";
import { shortDay } from "../format";
import { Icon } from "../icons";
import { failNote, shortText } from "../notice";
import { navigate } from "../router";
import { TaskBox, useTaskDone } from "../taskdone";
import type { EventRow } from "../types";
import { dueChange, dueChoices, liveSelection, type DueSelection } from "../tasksdue";
import {
  DAYPARTS, DEFAULT_SORT, type MonthBar, type Sort, type SortKey, type TaskFilter, type TaskItem, type TaskStatsData, type TasksAll, TITLE_MAX,
  agoText, ariaSort, boardPlans, canEdit, canReopen, catChips, catColor, matchTask, monthBars, monthsText, monthTip, nextSort, sortHint, sortTasks, statusChips, whenView,
} from "../tasksview";
import { PlanEditSheet } from "./PlanEdit";
import { MonthChart, WeekdayBars } from "./TaskCharts";
import { TaskEditSheet } from "./TaskEdit";
import { TaskBoard } from "./TaskBoard";
import { TaskLedger } from "./TaskLedger";
import { useTaskGroups } from "./TaskGroups";
import { GroupIcon } from "../GroupIcon";
import { boardOrder, taskGroupColor } from "../taskgroups";
import "./tasks.css";

// «Планы → Задачи» (/plans/tasks): под сводкой месяца открываются «Добавлено и сделано по месяцам» и «Когда закрываете».
// Выбор нескольких открытых строк меняет общий срок или группу (одна отмена). Справа сверху —
// «Подробная статистика» (/plans/tasks/stats, screens/TaskStats.tsx). Задача руками — без горничной: строка «＋ Новая задача»
// пишет название как есть (POST /api/tasks), «Параметры» и щелчок по названию — лист TaskEdit.tsx. Отметка — общий квадрат
// (taskdone.tsx, «Отменить» 8 секунд). Данные — GET /api/tasks/all и /api/tasks/stats; перечитываются при смене версии
// синхронизации: отмеченная или убранная где-то ещё задача меняется и уходит здесь. Логика без React — tasksview.ts.

type SheetState = { task?: TaskItem; init?: { title?: string; category?: string }; groupId?: number };
const FILTERS: { id: TaskFilter; title: string }[] = [{ id: "open", title: "Открытые" }, { id: "closed", title: "Закрытые" }, { id: "all", title: "Все" }];
const COLS: { key: SortKey; title: string }[] = [{ key: "title", title: "Задача" }, { key: "cat", title: "Категория" }, { key: "added", title: "Добавлена" }, { key: "due", title: "Срок и статус" }];
/** Порядок на телефоне: шапки таблицы там нет — тот же sort выбирается сегментом над списком (ДИЗАЙН 5.6). */
const PHONE_SORT: { key: SortKey; title: string }[] = [{ key: "added", title: "Добавлена" }, { key: "due", title: "Срок" }, { key: "title", title: "Название" }];
const EXAMPLES = ["купить корм", "позвонить в сервис"];

function TaskSummary({ bars, expanded, toggle }: { bars: MonthBar[]; expanded: boolean; toggle: () => void }) {
  const month = bars.at(-1);
  if (!month) return null;
  const recent = bars.slice(-6);
  const max = Math.max(1, ...recent.map((m) => m.done));
  return (
    <button type="button" className="card tk-summary" aria-expanded={expanded} aria-controls="tk-charts" onClick={toggle}>
      <Icon name="stats" size={20} />
      <span className="tk-summary-text"><b>{month.name}</b><span>{month.added} добавлено · {month.done} сделано</span></span>
      <span className="tk-summary-bars" aria-hidden="true">
        {recent.map((m) => <i key={m.month} title={monthTip(m, Number(month.month.slice(0, 4)))}
          style={{ height: m.done ? Math.max(3, Math.round(28 * m.done / max)) : 2 }} />)}
      </span>
      <span className="tk-summary-end"><span>{expanded ? "Скрыть" : "Статистика"}</span><Icon name="chevron-right" size={18} /></span>
    </button>
  );
}

function DueBar({ today, selection, total, busy, onSelectAll, onMove, onGroup }: {
  today: string; selection: DueSelection; total: number; busy: boolean;
  onGroup?: () => void;
  onSelectAll: () => void; onMove: (date: string | null) => void;
}) {
  const [custom, setCustom] = useState("");
  const canMove = (date: string | null) => !busy && Array.from(selection.values()).some((d) => d !== date);
  return (
    <div className="tk-due-bar">
      <div className="tk-ch">
        <b role="status">{busy ? "Сохраняем…" : `Выбрано · ${selection.size} из ${total}`}</b>
        {onGroup && <button type="button" className="btn tgroup-to" onClick={onGroup} disabled={!selection.size || busy}>
          <Icon name="folder" size={16} />Перенести в группу
        </button>}
        <button type="button" className="link" onClick={onSelectAll} disabled={busy || !total}>
          {selection.size && selection.size === total ? "Снять все" : "Выбрать все"}
        </button>
      </div>
      <form className="tk-due-actions" onSubmit={(e) => { e.preventDefault(); if (custom && canMove(custom)) onMove(custom); }}>
        <span><Icon name="plans" size={16} />Срок</span>
        {dueChoices(today).map(({ date, title }) => (
          <button type="button" key={title} className="btn" disabled={!canMove(date)} onClick={() => onMove(date)}>{title}</button>
        ))}
        <input type="date" value={custom} aria-label="Другая дата" max="9999-12-31" disabled={busy}
          onChange={(e) => setCustom(e.target.value)} />
        {custom && <button type="submit" className="primary" disabled={!canMove(custom)}>Применить</button>}
      </form>
    </div>
  );
}

export function Tasks({ version, onChanged }: { version: number; onChanged: () => void }) {
  const [filter, setFilter] = useState<TaskFilter>("open");
  const [list, setList] = useState<TasksAll | null>(null);
  const [listError, setListError] = useState("");
  const [stats, setStats] = useState<TaskStatsData | null>(null);
  const [statsError, setStatsError] = useState("");
  const [retry, setRetry] = useState(0);
  const [cat, setCat] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>(DEFAULT_SORT);
  const [months, setMonths] = useState<6 | 12>(6);
  const [expanded, setExpanded] = useState(false);
  const [selection, setSelection] = useState<DueSelection | null>(null);
  const [moving, setMoving] = useState(false);
  const [text, setText] = useState("");
  const [adding, setAdding] = useState(false);
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [plan, setPlan] = useState<EventRow | null>(null);
  const [board, setBoard] = useState<boolean | null>(null);
  const [ledger, setLedger] = useState(false);

  useEffect(() => {
    let alive = true;
    get<TasksAll>(`/api/tasks/all?status=${filter}`).then((d) => {
      if (!alive) return;
      setList(d);
      setListError("");
    }).catch((e) => alive && setListError((e as Error).message || "нет связи с сервером"));
    return () => { alive = false; };
  }, [filter, version, retry]);
  useEffect(() => {
    let alive = true;
    // Главной нужны месяцы, дни недели и части суток — без каждого дня и календаря (view=summary).
    get<TaskStatsData>("/api/tasks/stats?view=summary").then((d) => {
      if (!alive) return;
      setStats(d);
      setStatsError("");
    }).catch((e) => alive && setStatsError((e as Error).message || "нет связи с сервером"));
    return () => { alive = false; };
  }, [version, retry]);

  const rows = useMemo(() => (list && list.status === filter ? list.tasks : null), [list, filter]);
  const open = useMemo(() => (rows ?? []).filter((t) => t.status === "open"), [rows]);
  // Отметка — та же, что на «Сегодня» и в «Неделе»: квадрат, плашка «Отменить» 8 секунд, при сбое отметка снимается.
  const { closing, note, say, close, undo } = useTaskDone(open, onChanged);
  const groups = list?.task_groups;
  const groupById = useMemo(() => new Map(groups?.map(g => [g.id, g])), [groups]);
  const asBoard = !!groups && (board ?? groups.length > 0);
  const plans = useMemo(() => boardPlans(asBoard ? list : null, cat, q), [asBoard, list, cat, q]);
  // После преобразования в план строка «стала планом» остаётся в истории таблицы, но не дублирует дело на доске.
  const mixed = asBoard && list?.grouped_events !== undefined;
  const counts = mixed && list ? {
    open: list.counts.open + plans.counts.open,
    closed: list.counts.closed - (list.planned_count ?? 0) + plans.counts.closed,
  } : list?.counts;
  const groupApi = useTaskGroups({ groups, groupIcons: list?.group_icons, looseIcon: list?.ungrouped_tasks?.icon, say, onChanged, onSuccess: created => {
    setSelection(null);
    if (created) setBoard(true);
  } });
  const locked = moving || groupApi.busy;
  const today = list?.today ?? stats?.today ?? "";
  const shown = useMemo(() => {
    const matches = (rows ?? []).filter(t => (!mixed || t.status !== "planned") && matchTask(t, cat, q));
    return asBoard ? boardOrder(matches, today) : sortTasks(matches, sort);
  }, [rows, cat, q, sort, asBoard, mixed, today]);
  const selectable = useMemo(() => shown.filter((t) => t.status === "open" && !closing.has(t.id)), [shown, closing]);
  const picked = useMemo(() => selection && liveSelection(selection, selectable), [selection, selectable]);
  const batch = selectable.filter(t => picked?.has(t.id));
  useEffect(() => {
    if (locked || picked === selection) return;
    setSelection(picked);
    say({ text: "Изменённые в другом месте задачи убраны из выбора." });
  }, [locked, picked, selection, say]);
  const chips = useMemo(() => catChips(rows ?? [], list?.categories ?? []), [rows, list]);
  const catNames = useMemo(() => (list?.categories ?? []).map((c) => c.name), [list]);
  // Категорию, которой больше нет ни у одной задачи, отбор не держит.
  useEffect(() => { if (cat !== null && list && !chips.some((c) => c.name === cat)) setCat(null); }, [chips, cat, list]);

  function toggleRow(t: TaskItem) {
    if (locked || !picked) return;
    const next = new Map(picked);
    if (next.has(t.id)) next.delete(t.id);
    else next.set(t.id, t.due_date);
    setSelection(next);
  }
  async function moveDue(date: string | null) {
    if (!picked || moving) return;
    const body = dueChange(picked, date);
    if (!body.tasks.length) return;
    setMoving(true);
    try {
      const { changed, undo } = await post<{ changed: number; undo: number }>("/api/tasks/due", body);
      setSelection(null);
      const day = date ? shortDay(date) + (today.slice(0, 4) === date.slice(0, 4) ? "" : ` ${date.slice(0, 4)}`) : "без срока";
      say({ text: `Обновлено задач · ${changed} · ${day}`, undo });
    } catch (e) {
      say(failNote("Не удалось сменить срок", e));
    } finally {
      setMoving(false);
      onChanged();
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    const title = text.trim().slice(0, TITLE_MAX);
    if (!title || adding) return;
    setAdding(true);
    try {
      // Название — как написано, без разбора горничной. Выбрана категория — новая задача ложится в неё, иначе ушла бы из отбора.
      const r = await post<{ undo?: number | null }>("/api/tasks", { title, ...(cat ? { category: cat } : {}) });
      setText("");
      setQ("");
      if (filter === "closed") setFilter("open");
      say({ text: `Задача «${shortText(title)}» добавлена${cat ? ` в «${cat}»` : ""}`, ...(r.undo ? { undo: r.undo } : {}) });
      onChanged();
    } catch (err) {
      say(failNote("Не добавилась задача", err));
    } finally {
      setAdding(false);
    }
  }
  async function reopen(t: TaskItem) {
    try {
      const r = await post<{ undo?: number | null }>(`/api/tasks/${t.id}`, { status: "open", if_status: t.status });
      say({ text: `«${shortText(t.title)}» снова в открытых`, ...(r.undo ? { undo: r.undo } : {}) });
      onChanged();
    } catch (e) {
      say(failNote(`Не получилось вернуть «${shortText(t.title)}»`, e));
      onChanged(); // 409: задачу изменили где-то ещё — показать, как она есть
    }
  }
  const go = (to: string) => (e: MouseEvent) => { e.preventDefault(); navigate(to); };

  const empty = list && list.counts.open + list.counts.closed === 0;
  const thisYear = Number((today || "2000").slice(0, 4));
  const bars = stats ? monthBars(stats.months, stats.first, months) : [];
  const when = stats ? whenView(stats.weekdays, stats.dayparts) : null;
  const visible = picked ? selectable : shown;
  if (ledger) return <TaskLedger groups={groups ?? []} version={version} onChanged={onChanged} onBack={() => setLedger(false)} />;

  return (
    <div className="screen tk">
      <div className="tk-head">
        <h2 className="tk-h">Задачи</h2>
        {!picked && <button className="btn" disabled={locked || adding} onClick={() => setLedger(true)}>
          <Icon name="clock" size={17} />Просроченные {list?.overdue_count ?? ""}
        </button>}
        <a className="btn tk-go" href="/plans/tasks/stats" onClick={go("/plans/tasks/stats")}><Icon name="stats" size={18} />Подробная статистика</a>
        {(picked || selectable.length > 0) && (
          <button type="button" className="btn tk-choose" aria-pressed={!!picked} disabled={locked || adding}
            onClick={() => { if (!picked) setExpanded(false); setSelection(picked ? null : new Map()); }}>
            <Icon name={picked ? "close" : "habits"} size={18} />{picked ? "Отменить выбор" : "Выбрать"}
          </button>
        )}
      </div>
      {statsError && <LoadError error={statsError} onRetry={() => setRetry((n) => n + 1)} />}
      {!stats && !statsError && <Spinner />}
      <TaskSummary bars={bars} expanded={expanded} toggle={() => setExpanded(!expanded)} />

      <div className="tk-top" id="tk-charts" hidden={!expanded}>
        <section className="card tk-card">
          <header className="tk-ch">
            <h3>Добавлено и сделано по месяцам</h3>
            <span className="segment" role="group" aria-label="Сколько месяцев">
              <button type="button" className={months === 6 ? "on" : ""} aria-pressed={months === 6} onClick={() => setMonths(6)}>6 мес</button>
              <button type="button" className={months === 12 ? "on" : ""} aria-pressed={months === 12} onClick={() => setMonths(12)}>Год</button>
            </span>
          </header>
          {!stats ? (!statsError && <Spinner />) : (
            <>
              {bars.some((m) => !m.none) && (
                <>
                  <MonthChart bars={bars} year={thisYear} />
                  <p className="tk-leg"><span><i className="tk-sw done" />сделано</span><span><i className="tk-sw add" />добавлено</span></p>
                </>
              )}
              <p className="tk-concl">{monthsText(bars)}</p>
            </>
          )}
        </section>
        <section className="card tk-card">
          <header className="tk-ch"><h3>Когда закрываете</h3></header>
          {!stats || !when ? (!statsError && <Spinner />) : when.enough ? (
            <>
              <WeekdayBars values={stats.weekdays} top={when.wd} />
              <ul className="tk-pod" aria-label="Сделано по времени суток">
                {DAYPARTS.map((p, i) => (
                  <li key={p.id} className={when.dp === i ? "max" : ""}><b>{when.parts[i]}</b>{p.title}</li>
                ))}
              </ul>
              <p className="tk-concl">{when.text}</p>
            </>
          ) : <p className="tk-concl">{when.text}</p>}
        </section>
      </div>

      <section className="card tk-all">
        {(note || picked) && (
          <div className="tk-controls">
            {note && <NoteBar note={note} onUndo={undo} onClose={() => say(null)} />}
            {picked && <DueBar today={today} selection={picked} total={selectable.length} busy={locked} onMove={moveDue}
              onGroup={groups ? () => groupApi.choose(batch) : undefined}
              onSelectAll={() => setSelection(picked.size === selectable.length ? new Map() : new Map(selectable.map((t) => [t.id, t.due_date])))} />}
          </div>
        )}
        {!picked && <>
        <header className="card-head tgroup-toolbar">
          <h3>Все задачи</h3>
          {groups && <>
            <div className="segment" role="group" aria-label="Вид задач">
              <button type="button" className={!asBoard ? "on" : ""} aria-pressed={!asBoard} onClick={() => setBoard(false)}>Таблица</button>
              <button type="button" className={asBoard ? "on" : ""} aria-pressed={asBoard} onClick={() => setBoard(true)}><Icon name="board" size={15} />Доска</button>
            </div>
            <button type="button" className="primary" data-new-group="" onClick={() => groupApi.create()} disabled={locked}>
              <Icon name="add" size={16} />Новая группа
            </button>
          </>}
        </header>
        <form className="tk-add" onSubmit={add} autoComplete="off">
          <Icon name="add" size={18} />
          <input value={text} maxLength={TITLE_MAX} onChange={(e) => setText(e.target.value)} placeholder="Новая задача: купить корм" aria-label="Новая задача" />
          <button type="button" className="ghost tk-par" onClick={() => setSheet({ init: { title: text.trim(), ...(cat ? { category: cat } : {}) } })}>Параметры</button>
          <button type="submit" className="primary" disabled={!text.trim() || adding}>{adding ? "…" : "Добавить"}</button>
        </form>
        <div className="tk-bar">
          <span className="segment tk-seg" role="group" aria-label="Какие задачи">
            {FILTERS.map((x) => {
              const n = x.id === "all" || (mixed && list?.grouped_events_more) ? undefined : counts?.[x.id];
              return (
                <button key={x.id} type="button" className={filter === x.id ? "on" : ""} aria-pressed={filter === x.id} onClick={() => setFilter(x.id)}>
                  {x.title}{n !== undefined && <small>{n}</small>}
                </button>
              );
            })}
          </span>
          <label className="tk-find">
            <Icon name="search" size={16} />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Найти в задачах" aria-label="Найти в задачах" />
          </label>
        </div>
        {chips.length > 0 && (
          <div className="tk-cats" role="group" aria-label="Категория">
            <button type="button" className={`chip-btn ${cat === null ? "on" : ""}`} aria-pressed={cat === null} onClick={() => setCat(null)}>Все</button>
            {chips.map((c) => (
              <button key={c.name} type="button" className={`chip-btn tk-chip ${cat === c.name ? "on" : ""}`} aria-pressed={cat === c.name} onClick={() => setCat(cat === c.name ? null : c.name)}>
                <i className="tk-dot" style={{ background: catColor(c.name) }} />{c.name}{c.n > 0 && <small>{c.n}</small>}
              </button>
            ))}
          </div>
        )}
        </>}

        {listError && <LoadError error={listError} onRetry={() => setRetry((n) => n + 1)} />}
        {!rows ? (!listError && <Spinner />) : picked && !visible.length ? (
          <Empty>В этом списке больше нет открытых задач.</Empty>
        ) : asBoard && groups ? (
          <TaskBoard groups={groups} rows={visible} plans={plans.cards} onPlan={setPlan} ungrouped={list?.ungrouped_tasks} api={groupApi} today={today}
            closing={closing} selected={picked} batch={batch} busy={locked} filtered={!!q.trim() || cat !== null || filter === "closed"}
            onPick={toggleRow} onEdit={task => setSheet({ task })} onClose={close} onReopen={reopen}
            onAdd={groupId => setSheet({ groupId, init: { category: cat || "" } })} />
        ) : empty ? (
          <div className="tk-empty">
            <Empty>Здесь будут все дела без времени: когда добавили, что уже сделано и сколько за месяц. Напишите задачу в строке выше, например:</Empty>
            <div className="chips">{EXAMPLES.map((x) => <button key={x} type="button" className="chip-btn" onClick={() => setText(x)}>{x}</button>)}</div>
          </div>
        ) : !shown.length ? (
          <Empty>{q.trim() ? `Ничего не нашлось по «${shortText(q.trim(), 40)}».`
            : cat !== null ? `В «${cat}» ${filter === "open" ? "открытых " : filter === "closed" ? "закрытых " : ""}задач нет.`
            : filter === "open" ? "Открытых задач нет — всё сделано." : "Закрытых задач пока нет."}</Empty>
        ) : (
          <>
          <span className="segment tk-psort" role="group" aria-label="Порядок">
            {PHONE_SORT.map((c) => (
              <button key={c.key} type="button" className={sort.key === c.key ? "on" : ""} aria-pressed={sort.key === c.key}
                onClick={() => setSort(nextSort(sort, c.key))} title={sort.key === c.key ? sortHint(sort) : `Сортировать: ${c.title.toLowerCase()}`}>
                {c.title}{sort.key === c.key && <Icon name={sort.dir === 1 ? "sort-up" : "sort-down"} size={14} />}
              </button>
            ))}
          </span>
          <table className="tk-t">
            <thead>
              <tr>
                <th className="tk-w" aria-label={picked ? "Выбор" : "Отметка"} />
                {COLS.map((c) => (
                  <th key={c.key} aria-sort={ariaSort(sort, c.key)}>
                    <button type="button" className={sort.key === c.key ? "on" : ""} onClick={() => setSort(nextSort(sort, c.key))}
                      title={sort.key === c.key ? sortHint(sort) : `Сортировать: ${c.title.toLowerCase()}`}>
                      {c.title}<Icon name={sort.key !== c.key ? "sort" : sort.dir === 1 ? "sort-up" : "sort-down"} size={14} />
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((t) => {
                const isOpen = t.status === "open", did = closing.has(t.id);
                const group = groupById.get(t.group_id ?? 0);
                const checked = picked?.has(t.id) ?? false;
                const cls = `${isOpen ? "" : t.status === "done" ? "done" : "closed"} ${did ? "did" : ""} ${t.priority === "high" && isOpen ? "imp" : ""}`;
                return (
                  <tr key={t.id} className={cls + (picked ? " tk-selectable" : "") + (checked ? " tk-selected" : "")}
                    onContextMenu={groups && isOpen && !did && !locked ? e =>
                      groupApi.menu(e, checked ? batch : [t], picked ? undefined : () => setSheet({ task: t })) : undefined}
                    onClick={picked && !moving ? () => toggleRow(t) : undefined}>
                    <td className="tk-w">
                      {picked ? (
                        <button type="button" className="box tk-select" aria-label={`Выбрать · ${t.title}`} aria-pressed={checked} disabled={moving}>
                          <Icon name="check" size={14} />
                        </button>
                      ) : isOpen ? <TaskBox task={t} done={did} onClose={close} />
                        : t.status === "done" ? (
                          <button type="button" className="box on" aria-pressed="true" aria-label={`Вернуть в открытые: ${t.title}`} title="Вернуть в открытые" onClick={() => void reopen(t)}>
                            <Icon name="check" size={12} />
                          </button>
                        ) : <span className="box tk-nobox" aria-hidden="true" />}
                    </td>
                    <td className="tk-tt">
                      {!picked && canEdit(t)
                        ? <button type="button" className="tk-name" onClick={() => setSheet({ task: t })} aria-label={`Изменить: ${t.title}`}>{t.title}</button>
                        : <span className="tk-name">{t.title}</span>}
                      {t.notes && <span className="tk-notes">{t.notes}</span>}
                      {groups && isOpen && !picked && (
                        <button type="button" className="link tgroup-table" disabled={did || locked}
                          style={group && { color: taskGroupColor(group.color) }}
                          onContextMenu={group ? e => { e.preventDefault(); e.stopPropagation(); groupApi.appearance(group); } : undefined}
                          aria-label={`Перенести в группу · ${t.title}`} onClick={() => groupApi.choose([t])}>
                          <GroupIcon icon={group?.icon} size={14} />{group?.title ?? "В группу"}
                        </button>
                      )}
                    </td>
                    <td className="tk-c tk-cat">{t.category.trim() && <span className="tk-catn" style={{ "--cc": catColor(t.category) } as CSSProperties}><i className="tk-dot" />{t.category.trim()}</span>}</td>
                    <td className="tk-c tk-added" title={`Добавлена ${t.added_date_text}`}>
                      <span className="tk-ad">{t.added_date_text}</span><span className="tk-ago">{agoText(t.age_days)}</span>
                    </td>
                    <td className="tk-c tk-st">
                      {statusChips(t, today).map((c) => (
                        <span key={c.text} className={`chip ${c.tone}`}>{c.icon && <Icon name={c.icon} size={12} />}{c.text}</span>
                      ))}
                      {canReopen(t) && t.status !== "done" && <button type="button" className="link tk-back" onClick={() => void reopen(t)}>Вернуть</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </>
        )}
        {list?.more && <p className="muted small">Показаны {list.limit} последних по записи. Остальные найдутся в «Поиске».</p>}
        {asBoard && list?.grouped_events_more && !picked && <p className="muted small">Показаны ближайшие планы и последние отметки. Остальные планы можно открыть в календаре.</p>}
      </section>

      {groupApi.overlay}
      {plan && <PlanEditSheet plan={plan} day={plan.date_iso} groupData={list ?? undefined}
        onClose={() => setPlan(null)} onDone={n => { setPlan(null); say(n); onChanged(); }} />}
      {sheet && (
        <TaskEditSheet
          task={sheet.task} init={sheet.init} categories={catNames} groups={groups} groupId={sheet.groupId}
          live={sheet.task ? (rows ?? []).find((x) => x.id === sheet.task!.id) ?? (rows ? undefined : sheet.task) : undefined}
          onClose={() => setSheet(null)}
          onDone={(n, category) => {
            // Новая задача должна быть видна: поиск сбрасывается, чип другой категории — тоже (как у строки добавления).
            if (!sheet.task) {
              setText("");
              setQ("");
              if (cat !== null && (category ?? "").trim() !== cat) setCat(null);
              if (filter === "closed") setFilter("open");
            }
            setSheet(null);
            say(n);
            onChanged();
          }}
        />
      )}
    </div>
  );
}
