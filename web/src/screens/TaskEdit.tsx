import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { post } from "../api";
import type { TaskGroup } from "../types";
import type { Note } from "../notice";
import { shortText } from "../notice";
import { withLoose } from "../taskgroups";
import {
  CATEGORY_MAX, NOTES_MAX, TITLE_MAX, type TaskForm, type TaskItem, catColor, staleTask, taskBody, taskFormOf, taskProblem,
} from "../tasksview";

// Лист «Задача» (решение 77, 06.12.2026): задача руками, без горничной — новая («Параметры» у строки «＋ Новая задача» в таблице
// «Все задачи») и правка (щелчок по названию в таблице). Справа, на телефоне снизу, как «План» (PlanEdit.tsx) и «Изменить
// привычку» (решение 61): название, категория (чипы своих категорий и своё слово), срок (дата, «× без срока»), «Важная», заметка.
// Внизу «Удалить» (`ghost danger`, слева, без вопроса — в корзину), «Отмена», «Сохранить» («Добавить» у новой); пока ничего не
// изменено — «Сохранить» серая. Итог — плашкой экрана с «Отменить». Не записалось — причина в листе, введённое остаётся.
// Правка и удаление идут с if_status: задачу отметили, вернули или убрали где-то ещё — сервер отвечает 409, ничего не
// переписывается; свежий список экрана (live) показывает это сразу, ещё до нажатия.

/** Сколько своих категорий показать чипами (остальные — словом в поле). */
const CHIPS_MAX = 12;

export function TaskEditSheet({ task, live, init, categories, onDone, onClose, groups, groupId }: {
  groups?: TaskGroup[];
  groupId?: number;
  /** Нет — новая задача. */
  task?: TaskItem;
  /** Эта же задача в свежем списке экрана (перечитан после правки где-то ещё); undefined — в показанном списке её больше нет. */
  live?: TaskItem;
  /** Новая: что уже набрано в строке «＋ Новая задача» и выбранная категория. */
  init?: Partial<TaskForm>;
  categories: string[];
  /** category — у новой задачи: в какую категорию она легла (экран сбрасывает отбор, если она в него не попадает). */
  onDone: (note: Note, category?: string) => void; onClose: () => void;
}) {
  const [f, setF] = useState<TaskForm>(() => taskFormOf(task, task ? {} : init));
  const [destination, setDestination] = useState(groupId ?? 0);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState("");
  const box = useRef<HTMLElement>(null);
  const set = (patch: Partial<TaskForm>) => setF((x) => ({ ...x, ...patch }));
  const problem = taskProblem(f);
  const body = taskBody(f, task);
  const nothing = task !== undefined && Object.keys(body).length === 0;
  const stale = task ? staleTask(task, live) : destination && !groups?.some(g => g.id === destination) ? "группа уже расформирована" : null;
  const name = shortText(f.title.trim() || task?.title || "");
  const chips = categories.filter(Boolean).slice(0, CHIPS_MAX);
  const cat = f.category.trim();

  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLInputElement>("input")?.focus();
    return () => was?.focus?.();
  }, []);
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
    if (e.key !== "Tab" || !box.current) return;
    const all = [...box.current.querySelectorAll<HTMLElement>("input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])")];
    if (!all.length) return;
    const [first, last] = [all[0], all[all.length - 1]];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  async function send(path: string, b: Record<string, unknown>, text: string, what: string) {
    setBusy(true);
    setFail("");
    try {
      const r = await post<{ undo?: number | null }>(path, b);
      onDone({ text, ...(r.undo ? { undo: r.undo } : {}) }, task ? undefined : String(b.category ?? ""));
    } catch (e) {
      setFail(`${what}: ${(e as Error).message || "нет связи с сервером"}`);
      setBusy(false);
    }
  }
  const save = () => {
    if (problem || nothing || busy || stale) return;
    if (!task) return void send("/api/tasks", { ...body, ...(destination ? { group_id: destination } : {}) }, `Задача «${name}» добавлена`, "Не сохранилось");
    void send(`/api/tasks/${task.id}`, { ...body, if_status: task.status }, `Задача «${name}» изменена`, "Не сохранилось");
  };
  const remove = () => {
    if (!task || busy) return;
    void send(`/api/tasks/${task.id}`, { status: "deleted", if_status: task.status }, `«${shortText(task.title)}» — в корзине`, "Не удалилось");
  };

  return (
    <div className="sheet-scrim" onClick={onClose}>
      <aside ref={box} className="sheet he" role="dialog" aria-modal="true" aria-labelledby="te-t" onKeyDown={keys} onClick={(e) => e.stopPropagation()}>
        <h4 id="te-t">{task ? "Задача" : "Новая задача"}</h4>
        <form className="he-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <label className="he-field">
            <span className="he-l">Название</span>
            <input value={f.title} maxLength={TITLE_MAX} onChange={(e) => set({ title: e.target.value })} placeholder="Например, «Купить корм»" />
          </label>

          {!task && (!!groups?.length || !!destination) && <label className="he-field">
            <span className="he-l">Группа</span>
            <select className="tgroup-select" value={destination} onChange={e => setDestination(Number(e.target.value))}>
              {!!destination && stale && <option value={destination} disabled>Группа расформирована</option>}
              {withLoose(groups ?? []).map(g => <option key={g.id} value={g.id}>{g.title}</option>)}
            </select>
          </label>}
          <div className="he-field">
            <span className="he-l" id="te-cat">Категория</span>
            <span className="he-days" role="group" aria-labelledby="te-cat">
              <button type="button" className={`chip-btn ${!cat ? "on" : ""}`} aria-pressed={!cat} onClick={() => set({ category: "" })}>Без категории</button>
              {chips.map((c) => (
                <button key={c} type="button" className={`chip-btn tk-chip ${cat === c ? "on" : ""}`} aria-pressed={cat === c} onClick={() => set({ category: c })}>
                  <i className="tk-dot" style={{ background: catColor(c) }} />{c}
                </button>
              ))}
            </span>
            <input value={f.category} maxLength={CATEGORY_MAX} onChange={(e) => set({ category: e.target.value })} placeholder="Или своя: например, «Дом»" aria-label="Своя категория" />
          </div>

          <div className="he-row">
            <label className="he-field">
              <span className="he-l">Срок</span>
              <input type="date" value={f.due} onChange={(e) => set({ due: e.target.value })} />
            </label>
            {f.due && <button type="button" className="ghost he-x" onClick={() => set({ due: "" })}>× без срока</button>}
          </div>
          {!f.due && <p className="he-msg small">Без срока — задача ждёт в списке, пока её не сделают</p>}

          <label className="he-check">
            <input type="checkbox" checked={f.high} onChange={(e) => set({ high: e.target.checked })} />
            <span>Важная</span>
          </label>

          <label className="he-field">
            <span className="he-l">Заметка</span>
            <textarea value={f.notes} maxLength={NOTES_MAX} rows={3} onChange={(e) => set({ notes: e.target.value })} placeholder="Что важно не забыть" />
          </label>

          {(stale || problem || fail) && (
            <p className={`he-msg small ${fail || stale ? "bad" : ""}`} role="status">{fail || (stale ? `Не сохранится: ${stale}` : problem)}</p>
          )}
          <div className="sheet-acts">
            {task && <button type="button" className="ghost danger pe-del" disabled={busy || Boolean(stale)} onClick={remove}>Удалить</button>}
            <button type="button" className="sheet-no" onClick={onClose}>Отмена</button>
            <button type="submit" className="primary" disabled={busy || !!problem || nothing || Boolean(stale)}>{busy ? "…" : task ? "Сохранить" : "Добавить"}</button>
          </div>
        </form>
      </aside>
    </div>
  );
}
