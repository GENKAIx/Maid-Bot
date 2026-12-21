import { type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ApiError, get, post } from "../api";
import { Icon } from "../icons";
import { GroupIcon, GroupIconPicker } from "../GroupIcon";
import { errorText, type Note, shortText } from "../notice";
import { groupFields, groupProblem, LOOSE, taskGroupColor, taskIds, TASK_COLORS, TASK_STYLES, withLoose } from "../taskgroups";
import type { EventRow, TaskGroup, TaskGroupsData, TaskRow } from "../types";
import "./taskgroups.css";

type Popup =
  | { kind: "menu"; x: number; y: number; edit?: () => void }
  | { kind: "move" }
  | { kind: "loose"; icon: string }
  | { kind: "form"; group?: TaskGroup };
type Sheet = Popup & { tasks: TaskRow[] };
type Options = {
  groups?: TaskGroup[];
  groupIcons?: boolean;
  looseIcon?: string;
  say: (note: Note) => void;
  onChanged: () => void;
  onSuccess?: (created?: number) => void;
};
const path = "/api/task-groups";

/** Общее меню для таблицы, доски, «Сегодня» и «Недели». Передаём снимок привязки, не копируем сроки/категории. */
export function useTaskGroups({ groups, groupIcons, looseIcon, say, onChanged, onSuccess }: Options) {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [loaded, setLoaded] = useState<TaskGroupsData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const loading = useRef(false);
  const current = groups ?? loaded?.task_groups ?? [];
  const icons = groups ? groupIcons : loaded?.group_icons;
  const loose = (groups ? looseIcon : loaded?.ungrouped_tasks?.icon) ?? "folder";
  const close = () => { if (!loading.current) setSheet(null); };
  function show(next: Sheet) { setError(""); setSheet(next); }
  const create = (tasks: TaskRow[] = []) => show({ kind: "form", tasks });
  const appearance = (group: TaskGroup) => show({ kind: "form", group, tasks: [] });
  const looseAppearance = icons ? () => show({ kind: "loose", icon: loose, tasks: [] }) : undefined;
  const choose = (tasks: TaskRow[]) => show({ kind: "move", tasks });

  // На неделе загружены только сами задачи. Список для выбора подгружаем при открытии меню.
  useEffect(() => {
    if (groups || (sheet?.kind !== "move" && sheet?.kind !== "form")) return;
    let live = true;
    if (sheet.kind === "move") setLoaded(null);
    get<TaskGroupsData>(path).then(d => { if (live) setLoaded(d); })
      .catch(e => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [sheet, groups]);

  async function save(suffix: string, body: object, text: string) {
    return submit(path + suffix, body, text);
  }
  async function submit(url: string, body: object, text: string) {
    if (loading.current) return;
    loading.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await post<{ id?: number; undo?: number }>(url, body);
      setSheet(null);
      say({ text, undo: result.undo });
      onSuccess?.(url === path ? result.id : undefined);
      onChanged();
    } catch (e) {
      const message = `Не удалось сохранить изменения. ${errorText(e)}`;
      if (e instanceof ApiError && [404, 409].includes(e.status)) {
        setSheet(null);
        say({ text: message, bad: true });
        onChanged();
      } else if (sheet) setError(message);
      else say({ text: message, bad: true });
    } finally {
      loading.current = false;
      setBusy(false);
    }
  }

  function move(tasks: TaskRow[], id: number, before: number | null = null) {
    const target = current.find(g => g.id === id);
    if (!tasks.length || (id && !target)) return;
    const same = tasks.every(t => (t.group_id ?? 0) === id);
    const text = same ? "Порядок задач изменён" : `${tasks.length === 1 ? "Задача перенесена" : "Перенесено задач · " + tasks.length} в «${shortText(target?.title ?? LOOSE)}»`;
    void save("/move", { ...taskIds(tasks), group_id: id || null, before_id: before }, text);
  }
  function movePlan(plan: EventRow, id: number) {
    const target = current.find(g => g.id === id);
    if (plan.status !== "active" || (id && !target) || (plan.group_id ?? 0) === id) return;
    void submit(`/api/events/${plan.id}/group`, { group_id: id || null, if_group: plan.group_id ?? null },
      target ? `План перенесён в «${shortText(target.title)}»` : "План убран из группы и остался в расписании");
  }
  function markPlan(plan: EventRow) {
    const done = plan.status === "done";
    if (!done && plan.status !== "active") return;
    const status = done ? { status: "active", if_done: true } : { status: "done", if_active: true };
    const slot = plan.time ? { if_slot: { date_iso: plan.date_iso, time: plan.time, end_time: plan.end_time } } : {};
    void submit(`/api/events/${plan.id}`, { ...status, ...slot },
      done ? `«${shortText(plan.title)}» — отметка снята` : `«${shortText(plan.title)}» — состоялось`);
  }
  function menu(e: MouseEvent, tasks: TaskRow[], edit?: () => void) {
    if (busy || !tasks.length) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const byPointer = e.type === "contextmenu" && (e.clientX || e.clientY);
    show({ kind: "menu", tasks, edit, x: byPointer ? e.clientX : rect.left, y: byPointer ? e.clientY : rect.bottom });
  }
  const reorder = (ids: number[]) => void save("/order", { ids, if_ids: withLoose(current).map(g => g.id) }, "Порядок групп изменён");
  const overlay = sheet && (sheet.kind === "menu" ? (
    <TaskActions sheet={sheet} close={close} choose={() => choose(sheet.tasks)} create={() => create(sheet.tasks)} />
  ) : (
    <GroupDialog key={sheet.kind} title={sheet.kind === "move" ? "Перенести в группу" : sheet.kind === "loose" ? LOOSE : sheet.group ? "Оформление группы" : "Новая группа"} close={close}>
      {sheet.kind === "move" ? <>
        <p className="muted small">{sheet.tasks.length === 1 ? sheet.tasks[0].title : `Выбрано задач · ${sheet.tasks.length}`}</p>
        <div className="tgroup-options">
          {!groups && !loaded ? (!error && <span role="status">Загружаем группы…</span>) :
            withLoose(current).map(g => {
              const here = sheet.tasks.every(t => (t.group_id ?? 0) === g.id);
              return <button type="button" key={g.id} disabled={busy || here} onClick={() => move(sheet.tasks, g.id)}>
                <GroupIcon icon={"style" in g ? g.icon : loose} color={taskGroupColor(g.color)} size={18} />
                <span className="grow">{g.title}</span>{here && <Icon name="check" size={16} />}
              </button>;
            })}
          <button type="button" className="link" disabled={busy} onClick={() => create(sheet.tasks)}><Icon name="add" size={17} />Новая группа</button>
        </div>
      </> : sheet.kind === "loose" ? <LooseIconForm icon={sheet.icon} busy={busy} save={icon =>
        void save("/0", { icon, if_icon: sheet.icon }, "Значок изменён")} /> :
        <GroupForm groups={current} group={sheet.group} groupIcons={icons} tasks={sheet.tasks} busy={busy} save={save} />}
      {error && <p className="bad small" role="alert">{error}</p>}
    </GroupDialog>
  ));
  return { busy, menu, choose, create, appearance, looseAppearance, move, movePlan, markPlan, reorder, overlay };
}

export type GroupControls = ReturnType<typeof useTaskGroups>;

function TaskActions({ sheet, close, choose, create }: {
  sheet: Extract<Sheet, {kind: "menu"}>; close: () => void; choose: () => void; create: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    el.style.left = Math.max(8, Math.min(sheet.x, innerWidth - el.offsetWidth - 8)) + "px";
    el.style.top = Math.max(8, Math.min(sheet.y, innerHeight - el.offsetHeight - 8)) + "px";
    const was = document.activeElement as HTMLElement | null;
    el.querySelector("button")?.focus({ preventScroll: true });
    const outside = (e: Event) => { if (!el.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); close(); was?.focus({ preventScroll: true }); }
    };
    document.addEventListener("pointerdown", outside, true);
    // Прокрутка к строке после появления плашки «Отменить» не должна закрывать только что открытое меню.
    document.addEventListener("wheel", outside, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("wheel", outside, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [sheet]);
  return createPortal(
    <div ref={box} role="dialog" aria-label="Действия с задачей" className="task-menu tgroup-actions"
      onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close(); }}>
      <button type="button" onClick={choose}><Icon name="folder" size={17} />Перенести в группу</button>
      <button type="button" onClick={create}><Icon name="add" size={17} />Создать группу</button>
      {sheet.edit && <button type="button" onClick={() => { close(); sheet.edit?.(); }}><Icon name="edit" size={17} />Изменить задачу</button>}
    </div>, document.body);
}

function GroupDialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    el.querySelector("input")?.focus();
    return () => el.close();
  }, []);
  return createPortal(
    <dialog className="tgroup-dialog" ref={ref} aria-label={title} onCancel={e => { e.preventDefault(); close(); }}
      onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div>
        <header><h3>{title}</h3><button type="button" className="ghost tgroup-icon" aria-label="Закрыть" onClick={close}><Icon name="close" size={18} /></button></header>
        {children}
      </div>
    </dialog>, document.body);
}

function LooseIconForm({ icon, busy, save }: { icon: string; busy: boolean; save: (next: string) => void }) {
  const [next, setNext] = useState(icon);
  return <>
    <GroupIconPicker icon={next} onChange={setNext} disabled={busy} />
    <div className="tgroup-buttons">
      <button type="button" className="primary" disabled={busy || next === icon} onClick={() => save(next)}>Сохранить</button>
    </div>
  </>;
}

function GroupForm({ groups, group, groupIcons, tasks, busy, save }: {
  groupIcons?: boolean;
  groups: TaskGroup[]; group?: TaskGroup; tasks: TaskRow[]; busy: boolean;
  save: (url: string, data: object, text: string) => Promise<void>;
}) {
  const [title, setTitle] = useState(group?.title ?? "");
  const initialIcon = group?.icon ?? "folder";
  const [icon, setIcon] = useState(initialIcon);
  const [color, setColor] = useState(group?.color ?? ([1, 2, 3, 4, 5].find(n => !groups.some(g => g.color === n)) ?? 1));
  const [style, setStyle] = useState<TaskGroup["style"]>(group?.style ?? "tint");
  const problem = groupProblem(title, groups, group);
  const stale = group && !groups.some(g => g.id === group.id && g.title === group.title && g.color === group.color && g.style === group.style && g.icon === group.icon);
  const change = (params: object, text: string) => {
    if (group && !stale) void save("/" + group.id, { ...params, if_group: { ...groupFields(group), ...(groupIcons ? { icon: initialIcon } : {}) } }, text);
  };
  return <form onSubmit={e => {
    e.preventDefault();
    if (problem || stale || busy) return;
    const fields = { title: title.trim(), color, style, ...(groupIcons && icon !== initialIcon ? { icon } : {}) };
    if (group) change(fields, "Группа изменена");
    else void save("", { ...fields, ...(tasks.length ? taskIds(tasks) : {}) }, `Создана группа «${shortText(fields.title)}»`);
  }}>
    <label>Название группы<input value={title} onChange={e => setTitle(e.target.value)} maxLength={80} placeholder="Например, поездка в Петербург" required /></label>
    <div className="tgroup-palette" role="group" aria-label="Цвет группы">
      {TASK_COLORS.map((name, n) => <button type="button" key={name} title={name} aria-label={name} aria-pressed={color === n}
        onClick={() => setColor(n)} style={{ color: taskGroupColor(n) }}><span>{color === n && <Icon name="check" size={16} />}</span></button>)}
    </div>
    {groupIcons && <GroupIconPicker icon={icon} color={taskGroupColor(color)} onChange={setIcon} disabled={busy} />}
    <div className="segment" role="group" aria-label="Стиль группы">
      {(Object.keys(TASK_STYLES) as TaskGroup["style"][]).map(k =>
        <button key={k} type="button" aria-pressed={style === k} className={style === k ? "on" : ""} onClick={() => setStyle(k)}>{TASK_STYLES[k]}</button>)}
    </div>
    <div className={`tgroup-card is-${style}`} style={colorVars(color)}>
      <div className="tgroup-top tgroup-sample"><GroupIcon icon={icon} size={18} /><b className="grow">{title.trim() || "Название группы"}</b></div>
      {tasks.slice(0, 4).map(t => <div key={t.id} className="tgroup-sample"><span className="box" />{t.title}</div>)}
      {tasks.length > 4 && <div className="tgroup-sample">Ещё {tasks.length - 4}</div>}
    </div>
    {title && problem && <p role="alert" className="bad small">{problem}</p>}
    {stale && <p role="alert" className="bad small">Группа уже изменилась. Откройте её заново.</p>}
    {group && <p className="small muted">При расформировании задачи останутся в разделе «Без группы», а планы в расписании.</p>}
    <div className="tgroup-buttons">
      {group && <button type="button" className="ghost danger" disabled={busy || stale}
        onClick={() => change({ dissolve: true }, "Группа расформирована. Все дела сохранены.")}>Расформировать</button>}
      <button type="submit" className="primary" disabled={busy || !!problem || stale}>{group ? "Сохранить" : "Создать группу"}</button>
    </div>
  </form>;
}

export const colorVars = (color: number) => ({ "--tg-color": taskGroupColor(color) } as React.CSSProperties);
