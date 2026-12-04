import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { post } from "../api";
import type { Note } from "../notice";
import { shortText } from "../notice";
import { type PlanForm, type PlanSource, blankPlan, planBody, planOf, planProblem } from "../planform";

// Лист «План» (Д-15, 04.12.2026): щелчок по плану в «Планах → Неделя» и в «Плане дня» на «Сегодня», «+» у дня недели — новый.
// Лист справа (на телефоне — снизу), как «Изменить привычку» (решение 61): название, день, начало и конец; «Сохранить»,
// «Удалить» — сразу, без вопроса: план уходит в корзину (status cancelled, как «× Убрать из планов» в виджете), плашка «Отменить».
// Правка и удаление — с if_active: план убрали или отметили где-то ещё, пока лист был открыт, — сервер отвечает 409, причина
// остаётся в листе, ничего не переписывается. Не записалось — так и говорим, введённое остаётся.

export function PlanEditSheet({ plan, day, onDone, onClose }: {
  /** Нет — новый план на день day. */
  plan?: PlanSource & { id: number }; day: string;
  onDone: (note: Note) => void; onClose: () => void;
}) {
  const start = useRef<PlanForm>(plan ? planOf(plan) : blankPlan(day));
  const [f, setF] = useState<PlanForm>(start.current);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState("");
  const box = useRef<HTMLElement>(null);
  const set = (patch: Partial<PlanForm>) => setF((x) => ({ ...x, ...patch }));
  const problem = planProblem(f);
  const body = plan ? planBody(f, start.current) : planBody(f);
  const nothing = plan !== undefined && Object.keys(body).length === 0;
  const name = shortText(f.title.trim() || plan?.title || "");

  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLInputElement>("input")?.focus();
    return () => was?.focus?.();
  }, []);
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
    if (e.key !== "Tab" || !box.current) return;
    const all = [...box.current.querySelectorAll<HTMLElement>("input, button:not([disabled])")];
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
      onDone({ text, ...(r.undo ? { undo: r.undo } : {}) });
    } catch (e) {
      setFail(`${what}: ${(e as Error).message || "нет связи с сервером"}`);
      setBusy(false);
    }
  }
  const save = () => {
    if (problem || nothing || busy) return;
    void (plan
      ? send(`/api/events/${plan.id}`, body, `План «${name}» изменён`, "Не сохранилось")
      : send("/api/events", body, `План «${name}» добавлен`, "Не сохранилось"));
  };
  const remove = () => {
    if (!plan || busy) return;
    void send(`/api/events/${plan.id}`, { status: "cancelled", if_active: true }, `План «${shortText(plan.title)}» удалён`, "Не удалилось");
  };

  return (
    <div className="sheet-scrim" onClick={onClose}>
      <aside ref={box} className="sheet he" role="dialog" aria-modal="true" aria-labelledby="pe-t" onKeyDown={keys} onClick={(e) => e.stopPropagation()}>
        <h4 id="pe-t">{plan ? "План" : "Новый план"}</h4>
        <form className="he-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <label className="he-field">
            <span className="he-l">Название</span>
            <input value={f.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} placeholder="Например, «Врач»" />
          </label>
          <label className="he-field">
            <span className="he-l">День</span>
            <input type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} />
          </label>
          <div className="he-row">
            <label className="he-field">
              <span className="he-l">Начало</span>
              <input type="time" value={f.time} onChange={(e) => set({ time: e.target.value, ...(e.target.value ? {} : { end: "" }) })} />
            </label>
            <label className="he-field">
              <span className="he-l">Конец</span>
              <input type="time" value={f.end} min={f.time || undefined} disabled={!f.time} onChange={(e) => set({ end: e.target.value })} />
            </label>
            {f.time && <button type="button" className="ghost he-x" onClick={() => set({ time: "", end: "" })} title="План на весь день, без часа">× без времени</button>}
          </div>
          {!f.time && <p className="he-msg small">Без времени — план на весь день</p>}

          {(problem || fail) && <p className={`he-msg small ${fail ? "bad" : ""}`} role="status">{fail || problem}</p>}
          <div className="sheet-acts">
            {plan && <button type="button" className="ghost danger pe-del" disabled={busy} onClick={remove}>Удалить</button>}
            <button type="button" className="sheet-no" onClick={onClose}>Отмена</button>
            <button type="submit" className="primary" disabled={busy || !!problem || nothing}>{busy ? "…" : plan ? "Сохранить" : "Добавить"}</button>
          </div>
        </form>
      </aside>
    </div>
  );
}
