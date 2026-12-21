import { type CSSProperties, type HTMLAttributes, type MouseEventHandler, type ReactNode, useEffect, useRef, useState } from "react";
import { reorderCards, TASK_COLORS, TASK_STYLES, taskGroupColor } from "../taskgroups";
import { GroupIcon, GroupIconPicker } from "../GroupIcon";
import { Icon } from "../icons";
import type { DemoTaskGroup } from "./taskGroups";

type Row = { t: string; done?: boolean; group_id?: number; hidden?: boolean };
type Action = { group: DemoTaskGroup } | { move: string; from: number };
const paint = (color: number) => ({ "--gc": taskGroupColor(color) } as CSSProperties);

/** В сценарии курсор выбирает цвет и стиль сам. В настройках их можно менять вручную. */
export function TaskAppearance({ group, change, save }: {
  group: DemoTaskGroup; change?: (draft: DemoTaskGroup) => void; save?: () => void;
}) {
  const choice = (k: string, label: string, draft: DemoTaskGroup, active: boolean, color?: number) => {
    const style = color === undefined ? undefined : paint(color);
    const text = color === undefined ? label : null;
    return change
      ? <button type="button" key={k} style={style} aria-pressed={active} aria-label={label} title={label} onClick={() => change(draft)}>{text}</button>
      : <span key={k} data-k={k} style={style} data-active={active}>{text}</span>;
  };
  return <div className="wv-tg-edit">
    {change ? <strong>{group.title}</strong> : <>Название группы<span>{group.title}</span></>}
    {change && <GroupIconPicker icon={group.icon} color={taskGroupColor(group.color)} onChange={icon => change({ ...group, icon })} />}
    {group.id !== 0 && <div className="wv-tg-colors">{TASK_COLORS.map((label, color) =>
      choice(`tg:color:${color}`, label, { ...group, color }, group.color === color, color))}</div>}
    {group.id !== 0 && <div className="wv-tg-styles">{(Object.keys(TASK_STYLES) as DemoTaskGroup["style"][]).map((style) =>
      choice(`tg:style:${style}`, TASK_STYLES[style], { ...group, style }, group.style === style))}</div>}
    {save ? <button type="button" onClick={save}>Сохранить</button>
      : <div className="wv-tg-styles"><span>Расформировать</span><span data-k="tg:save">Сохранить</span></div>}
  </div>;
}

/** Эти изменения живут только до следующей сцены. Пример не обращается к списку задач пользователя. */
export function TaskLists<T extends Row>({ tasks, groups, interactive, children }: {
  tasks: T[]; groups?: DemoTaskGroup[]; interactive?: boolean; children: (task: T, events?: HTMLAttributes<HTMLLIElement>) => ReactNode;
}) {
  const [edits, setEdits] = useState<Record<number, DemoTaskGroup>>({});
  const [moved, setMoved] = useState<Record<string, number>>({});
  const [action, setAction] = useState<Action>();
  const [all, setAll] = useState(false);
  const [order, setOrder] = useState<number[]>();
  const drag = useRef<string | number>(); // строка — название задачи, число — номер группы, включая 0
  const [target, setTarget] = useState<number>();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (action && !dialog.current?.open) dialog.current?.showModal(); }, [action]);
  const menu = (target: Action): MouseEventHandler | undefined => interactive ? (e) => {
    e.preventDefault();
    setAction(target);
  } : undefined;
  if (!groups?.length) return <ul className="wv-list">{tasks.filter(t => !t.hidden).map(t => children(t))}</ul>;
  const current = groups.map(g => edits[g.id] ?? g);
  if (order) current.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const placement = typeof drag.current === "number" && target !== undefined ? reorderCards(current, drag.current, target) : null;
  const endDrag = () => { drag.current = undefined; setTarget(undefined); };
  const update = (g: DemoTaskGroup) => setEdits(prev => ({ ...prev, [g.id]: g }));
  const move = (task: string, g: DemoTaskGroup) => {
    setMoved(prev => ({ ...prev, [task]: g.id }));
    update({ ...g, folded: false });
    endDrag();
  };
  return <div className="wv-task-groups">
    {current.map(g => {
      const rows = tasks.filter(t => (moved[t.t] ?? t.group_id ?? 0) === g.id);
      const done = rows.filter(t => t.done).length;
      const visible = rows.filter(t => !t.hidden || (all && !t.done));
      const more = all ? 0 : rows.filter(t => t.hidden && !t.done).length;
      const left = rows.length - done;
      const head = <><GroupIcon icon={g.icon} open={!g.folded} />{g.title}
        {rows.length > 0 && <span data-full={left === 0} aria-label={left ? `Осталось ${left}` : "Всё готово"}>
          {left || <Icon name="check" size={16} />}
        </span>}</>;
      return <div key={g.id} style={paint(g.color)} className={`wv-task-group ${g.style}`} data-folded={!!g.folded}
        data-target={target === g.id && typeof drag.current === "string" || undefined}
        data-insert={target === g.id && placement ? (placement.after ? "after" : "before") : undefined}
        onDragOver={e => { if (drag.current !== undefined) { e.preventDefault(); setTarget(g.id); } }}
        onDrop={e => {
          if (drag.current === undefined) return;
          e.preventDefault();
          if (typeof drag.current === "string") return move(drag.current, g);
          const next = reorderCards(current, drag.current, g.id);
          if (next) setOrder(next.ids);
          endDrag();
        }}>
        {interactive ? <button type="button" className="wv-tg-head" aria-expanded={!g.folded}
          draggable onDragStart={e => { drag.current = g.id; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", g.title); }}
          onDragEnd={endDrag} title={g.id ? "Потяните, чтобы поменять порядок. Правый щелчок — значок, цвет и стиль." : "Потяните, чтобы поменять порядок. Правый щелчок — значок."}
          onContextMenu={menu({ group: g })}
          onClick={() => update({ ...g, folded: !g.folded })}>{head}</button>
          : <div className="wv-tg-head" data-k={`tg:${g.id}`}>{head}</div>}
        <div className="wv-section-body" ref={el => { if (el) el.inert = !!g.folded; }} aria-hidden={!!g.folded}>
          <div><ul className="wv-list">
            {visible.map(t => children(t, !interactive || t.done ? undefined : {
              draggable: true, onContextMenu: menu({ move: t.t, from: g.id }),
              onDragStart: e => { drag.current = t.t; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", t.t); },
              onDragEnd: endDrag,
            }))}
            {interactive && more > 0 && <li><button type="button" className="wv-more" onClick={() => setAll(true)}>Показать ещё {more}</button></li>}
            {!visible.length && !more && <li className="wv-more">{done ? "Все задачи выполнены" : "Перетащите задачу сюда"}</li>}
          </ul></div>
        </div>
      </div>;
    })}
    {interactive && action && <dialog ref={dialog} className="wv-tg-dialog" aria-label={"group" in action ? "Оформление группы" : "Перенести в группу"}
      onClose={() => setAction(undefined)} onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
      {"group" in action
        ? <TaskAppearance group={action.group} change={group => setAction({ group })} save={() => { update(action.group); dialog.current?.close(); }} />
        : <div className="wv-tg-edit">
          <strong>Перенести в группу</strong>
          {current.map(g => <button type="button" key={g.id} disabled={g.id === action.from} onClick={() => {
            move(action.move, g);
            dialog.current?.close();
          }}><GroupIcon icon={g.icon} color={taskGroupColor(g.color)} /> {g.title}</button>)}
        </div>}
      <button type="button" onClick={() => dialog.current?.close()}>Отмена</button>
    </dialog>}
  </div>;
}
