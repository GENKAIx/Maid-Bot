import { useMemo, useState } from "react";
import { readFold, saveFold, toggleFold } from "../habitgroup";
import { Icon } from "../icons";
import { GroupIcon } from "../GroupIcon";
import { TaskBox } from "../taskdone";
import { dateLabel, urgency } from "../taskledger";
import { buckets, type LOOSE_GROUP, withLoose } from "../taskgroups";
import { type boardPlans, canEdit, canReopen, planWhen, statusChips, type TaskItem } from "../tasksview";
import type { EventRow, TaskGroup, TaskGroupsData, TaskRow } from "../types";
import { colorVars, type GroupControls } from "./TaskGroups";
import { useGroupDrag } from "./useGroupDrag";

const FOLD = "maid.taskBoardFold";
// В хранилище допустимы только положительные номера. 1 отведена колонке «Без группы».
const foldId = (id: number) => id + 1;

export function TaskBoard({ groups, rows, plans, ungrouped, api, today, closing, selected, batch, busy, filtered,
  onPick, onEdit, onClose, onReopen, onAdd, onPlan }: {
  groups: TaskGroup[]; rows: TaskItem[]; ungrouped?: TaskGroupsData["ungrouped_tasks"]; api: GroupControls;
  plans: ReturnType<typeof boardPlans>["cards"]; onPlan: (e: EventRow) => void;
  today: string; closing: Set<number>; selected: ReadonlyMap<number, unknown> | null; batch: TaskItem[];
  busy: boolean; filtered: boolean; onPick: (t: TaskItem) => void; onEdit: (t: TaskItem) => void;
  onClose: (t: TaskRow) => void; onReopen: (t: TaskItem) => void; onAdd: (id: number) => void;
}) {
  const [fold, setFold] = useState(() => readFold(FOLD));
  const lists = useMemo(() => buckets(groups, rows), [groups, rows]);
  const { begin, taken } = useGroupDrag(groups, lists, api);
  function updateFold(next: Set<number>) { setFold(next); saveFold(next, FOLD); }
  const expanded = [...lists.keys()].some(id => !fold.has(foldId(id)));
  const idsFor = (t: TaskItem) => selected?.has(t.id) ? batch : [t];

  function task(t: TaskItem) {
    const open = t.status === "open", done = closing.has(t.id), checked = !!selected?.has(t.id);
    const canMove = open && !done && !busy;
    const metadata = statusChips(t, today).filter(c => c.icon !== "flag");
    return <div key={t.id} data-tid={t.id} className={`tgroup-row${checked ? " picked" : ""}${!open || done ? " did" : ""}${canMove ? " movable" : ""}`}
      onPointerDown={e => { if (canMove) begin(e, { tasks: idsFor(t) }); }}
      onContextMenu={e => {
        if (taken.current) e.preventDefault();
        else if (canMove) api.menu(e, idsFor(t), selected ? undefined : () => onEdit(t));
      }}>
      {selected ? <button type="button" className="box tk-select" aria-label={`Выбрать · ${t.title}`} aria-pressed={checked} disabled={busy} onClick={() => onPick(t)}>
        <Icon name="check" size={14} /></button> :
        open ? <TaskBox task={t} done={done} onClose={onClose} /> :
          canReopen(t) ? <button type="button" className={`box ${t.status === "done" ? "on" : ""}`} aria-label={`Вернуть в открытые: ${t.title}`} title="Вернуть в открытые" onClick={() => onReopen(t)}>
            <Icon name={t.status === "done" ? "check" : "undo"} size={14} /></button> : <span className="box tk-nobox" />}
      <button type="button" className="tgroup-name" disabled={!canEdit(t) || done || busy}
        onClick={() => selected ? onPick(t) : onEdit(t)}>
        {open && t.priority === "high" && <span className="high" aria-label="Важная"><Icon name="flag" size={15} /></span>}
        {t.title}
      </button>
      {open && t.due_date
        ? <span className={"tgroup-due " + urgency(t.due_date, today)}>{dateLabel(t.due_date, today)}</span>
        : metadata.map(c => <span key={c.text} className={`tgroup-due ${c.tone}`}>{c.text}</span>)}
      {open && <button type="button" className="ghost tgroup-icon" aria-label={`Действия · ${t.title}`} disabled={!canMove}
        onClick={e => api.menu(e, idsFor(t), selected ? undefined : () => onEdit(t))}><Icon name="more" size={19} /></button>}
    </div>;
  }

  function plan(e: EventRow) {
    const done = e.status === "done", movable = !done && !busy;
    const { day, time } = planWhen(e, today);
    const action = done ? "Снять отметку" : "Состоялось";
    return <div key={`plan-${e.id}`} data-plan-id={e.id} className={`tgroup-row${done ? " did" : movable ? " movable" : ""}`}
      onPointerDown={ev => { if (movable) begin(ev, { plan: e }); }}
      onContextMenu={ev => { ev.preventDefault(); if (!taken.current && movable) onPlan(e); }}>
      <button type="button" className={`box${done ? " on" : ""}`} disabled={busy}
        aria-label={`${action} · ${e.title}`} title={action} aria-pressed={done} onClick={() => api.markPlan(e)}>
        <Icon name="check" size={14} />
      </button>
      <button type="button" className="tgroup-name" disabled={!movable} onClick={() => onPlan(e)} aria-label={`План · ${e.title} · ${day} ${time}`}>
        <span className="tgroup-plan"><Icon name="plans" size={15} /></span>{e.title}
      </button>
      <span className={"tgroup-due " + (done ? "" : urgency(e.date_iso, today))}>{day}{time && <> <span className="tgroup-time">{time}</span></>}</span>
      {!done && <button type="button" className="ghost tgroup-icon" disabled={busy} title="Изменить план и группу"
        aria-label={`Изменить план и группу · ${e.title}`} onClick={() => onPlan(e)}><Icon name="edit" size={16} /></button>}
    </div>;
  }

  function card(group: TaskGroup | typeof LOOSE_GROUP) {
    const { id, title, color } = group, items = lists.get(id)!;
    const events = selected ? undefined : plans.get(id);
    const dates = [...(events?.active ?? []).map(e => e.date_iso),
      ...items.flatMap(t => t.status === "open" && !closing.has(t.id) && t.due_date ? [t.due_date] : [])];
    const first = dates.sort()[0];
    const badge = first && urgency(first, today);
    const g = "style" in group ? group : undefined;
    const movable = !busy && groups.length > 0;
    const closed = fold.has(foldId(id));
    const total = g ?? ungrouped;
    const edit = g ? () => api.appearance(g) : api.looseAppearance;
    const editLabel = g ? "Оформление группы" : "Значок группы";
    const count = total ? `${total.done}/${total.done + total.open}` : String(items.length);
    return <section key={id} data-gid={id} className={`tgroup-card is-${g?.style ?? "tint"}`} style={colorVars(color)}>
      <div className="tgroup-top" onContextMenu={e => {
        e.preventDefault();
        if (!taken.current && !busy) edit?.();
      }}>
        <button type="button" className={`tgroup-heading${movable ? " movable" : ""}`} aria-expanded={!closed}
          onClick={() => updateFold(toggleFold(fold, foldId(id)))}
          onPointerDown={e => { if (movable) begin(e, { group }); }}>
          <Icon name="chevron-right" size={16} /><GroupIcon icon={total?.icon} open={!closed} size={18} />
          <span className="grow">{title}</span>
          {badge && <span className={badge} title={dateLabel(first, today)} aria-label={"Срок · " + dateLabel(first, today)}>
            <Icon name={badge === "near" ? "plans" : badge === "late" ? "overdue" : "clock"} size={15} />
          </span>}
          <small title="Выполнено дел в группе из общего числа">{count}</small>
        </button>
        {!selected && <button type="button" className="ghost tgroup-icon" aria-label={`Добавить задачу · ${title}`} title="Добавить задачу"
          onClick={() => { if (closed) updateFold(toggleFold(fold, foldId(id))); onAdd(id); }}><Icon name="add" size={17} /></button>}
        {edit && <button type="button" className="ghost tgroup-icon" disabled={busy} title={editLabel}
          aria-label={`${editLabel} · ${title}`} onClick={edit}><Icon name="more" size={19} /></button>}
      </div>
      <div className="tgroup-body" aria-hidden={closed} ref={el => { if (el) el.inert = closed; }}>
        <div>
          {events?.active.map(plan)}
          {items.map(task)}
          {events?.done.map(plan)}
          {!items.length && !events && <div className="tgroup-empty">{selected ? "Нет задач для выбора" : filtered ? "Нет дел по этому фильтру" :
            total?.open ? "Дела за пределами списка" : total?.done ? "Все дела выполнены" : "Перетащите сюда задачу"}</div>}
        </div>
      </div>
    </section>;
  }
  return <>
    <div className="tgroup-hint">
      <span>{groups.length ? "Перетащите задачу в группу. Чтобы поменять порядок групп, перетащите заголовок на другую карточку." : "Перетащите одну задачу на середину другой, чтобы объединить их."}</span>
      <button type="button" className="link" onClick={() => updateFold(expanded ? new Set([...lists.keys()].map(foldId)) : new Set())}>
        <Icon name={expanded ? "fold" : "unfold"} size={15} />{expanded ? "Свернуть все" : "Развернуть все"}
      </button>
    </div>
    <div className="tgroup-board">{withLoose(groups).map(card)}</div>
  </>;
}
