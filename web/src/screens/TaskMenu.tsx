import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { post } from "../api";
import { failNote, type Note } from "../notice";
import { copyDay, TASK_MENU, taskSaid, timeOf, type TaskAct } from "../taskmenu";
import type { EventRow, TaskRow } from "../types";

// Меню задачи по щелчку на плашку срока (Планы → Неделя; 06.12.2026, владелец: «не завершай сразу, а дай выбор, как в
// виджете»). Пункты — taskmenu.ts TASK_MENU, как ПКМ по задаче в виджете. «Перенести…», «Переименовать» и «Задать время»
// раскрывают поле прямо в меню. Все правки задачи — с if_status: "open": задачу отметили, убрали или сделали планом где-то
// ещё — сервер отвечает 409, а старое меню ничего не переписывает (каталог 01, «Одна запись — много копий»).

type Mode = "list" | "move" | "rename" | "time";

export function TaskMenu({ task, at, today, onClose, onDone, onPlan, onGroup, say, onChanged }: {
  onGroup: () => void;
  task: TaskRow;
  /** Плашка, у которой открыто меню: меню встаёт под ней (у края окна — сдвигается внутрь). */
  at: DOMRect;
  today: string;
  onClose: () => void;
  /** «Сделано» — та же отметка, что раньше по щелчку (useTaskDone). */
  onDone: (t: TaskRow) => void;
  /** «Создать серию планов…»: задача стала планом — открыть его лист (там повтор). */
  onPlan: (plan: EventRow) => void;
  say: (n: Note) => void;
  onChanged: () => void;
}) {
  const [mode, setMode] = useState<Mode>("list");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [day, setDay] = useState(task.due_date ?? today);
  const [title, setTitle] = useState(task.title);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.left, top: at.bottom + 6 });

  // Под плашкой; не влезает справа или снизу — сдвинуть внутрь окна (снизу — над плашкой).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    const left = Math.max(8, Math.min(at.left, innerWidth - w - 8));
    const top = at.bottom + 6 + h > innerHeight - 8 ? Math.max(8, at.top - 6 - h) : at.bottom + 6;
    setPos({ left, top });
  }, [at, mode, err]);

  // Esc и щелчок мимо — закрыть; первый пункт или поле — в фокус.
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    addEventListener("keydown", key, true);
    addEventListener("pointerdown", away, true);
    return () => { removeEventListener("keydown", key, true); removeEventListener("pointerdown", away, true); };
  }, [onClose]);
  useEffect(() => { box.current?.querySelector<HTMLElement>("input, button")?.focus(); }, [mode]);

  /** Запрос; не вышло — причина в меню (меню остаётся), вышло — плашка и меню закрывается. */
  async function run(fn: () => Promise<Note | null>) {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      const n = await fn();
      onClose();
      if (n) say(n);
      onChanged();
    } catch (e) {
      setBusy(false);
      const n = failNote("Не вышло", e);
      // 409 — задачу изменили в другом месте: меню закрыть, список перечитать (старая копия не воскрешает убранное).
      if (/409|уже/.test(n.text)) { onClose(); say(n); onChanged(); } else setErr(n.text);
    }
  }
  const patch = (body: Record<string, unknown>) => post<{ undo?: number }>(`/api/tasks/${task.id}`, { ...body, if_status: "open" });

  function act(a: TaskAct) {
    if (a === "move" || a === "rename" || a === "time") return setMode(a);
    if (a === "done") { onClose(); return onDone(task); }
    if (a === "group") { onClose(); return onGroup(); }
    if (a === "copy") return run(async () => {
      const d = copyDay(task.due_date, today);
      const r = await post<{ duplicate?: boolean }>(`/api/tasks/${task.id}/copy`, { date: d });
      return { text: r.duplicate ? taskSaid.copyDupe(task.title, d) : taskSaid.copied(task.title, d) };
    });
    if (a === "delete") return run(async () => {
      const r = await patch({ status: "deleted" });
      return { text: taskSaid.deleted(task.title), undo: r.undo };
    });
    // «Создать серию планов…»: задача становится планом на свой день (как в виджете), повтор ставится в его листе.
    return run(async () => {
      const plan = await post<EventRow>(`/api/tasks/${task.id}/plan`, { date: task.due_date ?? today });
      onPlan(plan);
      return null;
    });
  }

  const name = <span className="tm-name">{task.title}</span>;
  return (
    <div ref={box} className="task-menu" role={mode === "list" ? "menu" : "dialog"} aria-label={`Задача: ${task.title}`}
      style={{ left: pos.left, top: pos.top }}>
      {mode === "list" && (
        <>
          <div className="tm-head">{name}</div>
          <button type="button" role="menuitem" className="primary tm-done" disabled={busy} onClick={() => act("done")}>✓ Сделано</button>
          <hr />
          {TASK_MENU.map((x, i) => x
            ? <button key={x.act} type="button" role="menuitem" className={x.act === "delete" ? "danger" : ""} disabled={busy} onClick={() => act(x.act)}>{x.text}</button>
            : <hr key={`hr${i}`} />)}
        </>
      )}
      {mode === "move" && (
        <form onSubmit={(e) => { e.preventDefault(); if (day) void run(async () => { const r = await patch({ due_date: day }); return { text: taskSaid.moved(task.title, day), undo: r.undo }; }); }}>
          <div className="tm-head"><b>Перенести</b>{name}</div>
          <label className="tm-row"><span>День</span><input type="date" value={day} onChange={(e) => setDay(e.target.value)} required /></label>
          <Foot busy={busy} err={err} ok="Перенести" back={() => setMode("list")} />
        </form>
      )}
      {mode === "rename" && (
        <form onSubmit={(e) => {
          e.preventDefault();
          const t = title.trim();
          if (!t) return setErr("Название не может быть пустым");
          if (t === task.title) return onClose();
          void run(async () => { const r = await patch({ title: t }); return { text: taskSaid.renamed(t), undo: r.undo }; });
        }}>
          <div className="tm-head"><b>Переименовать</b></div>
          <input className="tm-input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} aria-label="Название задачи" />
          <Foot busy={busy} err={err} ok="Сохранить" back={() => setMode("list")} />
        </form>
      )}
      {mode === "time" && (
        <form onSubmit={(e) => {
          e.preventDefault();
          const t = timeOf(start, end);
          if ("error" in t) return setErr(t.error);
          void run(async () => {
            await post(`/api/tasks/${task.id}/plan`, { date: task.due_date ?? today, ...t });
            return { text: taskSaid.timed(task.title, t.end_time ? `${t.time}–${t.end_time}` : t.time) };
          });
        }}>
          <div className="tm-head"><b>Задать время</b>{name}</div>
          <label className="tm-row"><span>Начало</span><input type="time" value={start} onChange={(e) => setStart(e.target.value)} /></label>
          <label className="tm-row"><span>Конец</span><input type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
          <p className="muted small tm-hint">Задача станет планом на этот день; конец — по желанию.</p>
          <Foot busy={busy} err={err} ok="Сохранить" back={() => setMode("list")} />
        </form>
      )}
      {mode === "list" && err && <p className="tm-err">{err}</p>}
    </div>
  );
}

function Foot({ busy, err, ok, back }: { busy: boolean; err: string; ok: string; back: () => void }) {
  return (
    <>
      {err && <p className="tm-err">{err}</p>}
      <div className="tm-act">
        <button type="button" className="ghost" onClick={back} disabled={busy}>Назад</button>
        <button type="submit" className="primary" disabled={busy}>{ok}</button>
      </div>
    </>
  );
}
