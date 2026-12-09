import { type CSSProperties, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { post } from "../api";
import { type HabitForm, type HabitSource, blankForm, everyHint, formBody, formOf, formProblem, moveStart, pickGroup, toggleDay } from "../habitform";
import { groupColor, groupDaysHint, groupRemindHint } from "../habitgroup";
import { backText } from "../habitview";
import type { HabitGroup, HabitUngrouped } from "../types";

// Окно «Изменить привычку» и «+ Привычка» (03.12.2026, решение 61): лист справа (на телефоне — снизу), как AskSheet. Всё, что
// раньше умела только горничная: название, дни недели или цикл «через день», начало, срок, напоминания, сколько раз в день.
// Новая — POST /api/habits, правка — POST /api/habits/:id только с изменённым; ответ с undo — плашка «↩ Отменить» на «Привычках».
// Группа (09.12.2026, шаг 60): поле «Группа» чипами, как «Категория» у задачи; у привычки в группе над «Когда» и «Напоминания» —
// сегмент «Как у группы · Свои». При «Как у группы» значение группы показано серым, свои поля спрятаны, а на сервер уходит
// только признак (own_days / own_remind) — значение группы привычке не записывается (habitform.ts formBody).

const DAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

export function HabitEditSheet({ habit, id, today, ask, groups = [], onSaved, onClose }: {
  /** Нет — новая привычка. */
  habit?: HabitSource; id?: number; today: string; ask: { first: string; last: string };
  /** Живые группы привычек — чипы поля «Группа»; пусто — поля нет. */
  groups?: HabitGroup[];
  onSaved: (text: string, undo: number | null) => void; onClose: () => void;
}) {
  const start = useRef<HabitForm>(habit ? formOf(habit) : blankForm(today));
  const [f, setF] = useState<HabitForm>(start.current);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState("");
  const box = useRef<HTMLElement>(null);
  const set = (patch: Partial<HabitForm>) => setF((x) => ({ ...x, ...patch }));
  // «Считать от» не трогали — что выберет сервер: идущей привычке, ставшей циклом, — сегодня, новой — день начала.
  const defFrom = habit && f.start < today ? today : f.start;
  const problem = formProblem(f);
  const group = groups.find((g) => g.id === f.group) ?? null;
  // Группа — третьим: у группы «по отдельности» поменянные напоминания уходят как «Свои» (habitform.ts formBody).
  const body = formBody(f, habit ? start.current : undefined, group);
  const nothing = habit !== undefined && Object.keys(body).length === 0;
  // «Как у группы»: свои поля спрятаны, вместо них — что действует у группы.
  const ownDays = !group || f.ownDays, ownRemind = !group || f.ownRemind;
  // Смена группы считается от привычки при открытии листа (start, её группа в базе — home), а не от щелчков по чипам:
  // «в группу и обратно» ничего не меняет (habitform.ts pickGroup).
  const home = groups.find((g) => g.id === start.current.group) ?? null;
  const toGroup = (g: HabitGroup | null) => set(pickGroup(f, g, start.current, home, !habit));
  const own = (label: string, value: boolean, pick: (v: boolean) => void) => (
    <span className="segment he-own" role="group" aria-label={label}>
      <button type="button" className={!value ? "on" : ""} aria-pressed={!value} onClick={() => pick(false)}>Как у группы</button>
      <button type="button" className={value ? "on" : ""} aria-pressed={value} onClick={() => pick(true)}>Свои</button>
    </span>
  );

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

  async function save() {
    if (problem || nothing || busy) return;
    setBusy(true);
    setFail("");
    try {
      const r = await post<{ undo: number | null; ungrouped?: HabitUngrouped }>(habit ? `/api/habits/${id}` : "/api/habits", body);
      // Продлили срок закончившейся привычке, а её группа уже полна — она вернулась без группы: строка сервера в плашке.
      onSaved(backText(habit ? `«${f.title.trim()}» — изменено` : `Привычка «${f.title.trim()}» добавлена`, r), r.undo ?? null);
    } catch (e) {
      // Не записали — так и говорим, окно остаётся с введённым.
      setFail(`Не сохранилось: ${(e as Error).message}`);
      setBusy(false);
    }
  }

  return (
    <div className="sheet-scrim" onClick={onClose}>
      <aside ref={box} className="sheet he" role="dialog" aria-modal="true" aria-labelledby="he-t" onKeyDown={keys} onClick={(e) => e.stopPropagation()}>
        <h4 id="he-t">{habit ? "Изменить привычку" : "Новая привычка"}</h4>
        <form className="he-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <label className="he-field">
            <span className="he-l">Название</span>
            <input value={f.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} placeholder="Например, «Зарядка»" />
          </label>

          {groups.length > 0 && (
            <div className="he-field">
              <span className="he-l" id="he-grp">Группа</span>
              <span className="he-days" role="group" aria-labelledby="he-grp">
                <button type="button" className={`chip-btn ${!group ? "on" : ""}`} aria-pressed={!group} onClick={() => toGroup(null)}>Без группы</button>
                {groups.map((g) => (
                  <button key={g.id} type="button" className={`chip-btn tk-chip ${group?.id === g.id ? "on" : ""}`} aria-pressed={group?.id === g.id} onClick={() => toGroup(g)}>
                    <i className="tk-dot" style={{ "--cc": groupColor(g.color) } as CSSProperties} />{g.title}
                  </button>
                ))}
              </span>
            </div>
          )}

          <div className="he-field">
            <span className="he-l" id="he-when">Когда</span>
            {group && own("Дни: как у группы или свои", f.ownDays, (v) => set({ ownDays: v }))}
            {!ownDays && group && <span className="he-inh">{groupDaysHint(group)}</span>}
            {ownDays && <>
            <span className="segment" role="group" aria-labelledby="he-when">
              <button type="button" className={f.mode === "week" ? "on" : ""} aria-pressed={f.mode === "week"} onClick={() => set({ mode: "week" })}>По дням недели</button>
              <button type="button" className={f.mode === "cycle" ? "on" : ""} aria-pressed={f.mode === "cycle"} onClick={() => set({ mode: "cycle" })}>По циклу</button>
            </span>
            {f.mode === "week" ? (
              <span className="he-days" role="group" aria-label="Дни недели">
                {DAYS.map((d, i) => (
                  <button
                    key={d} type="button" className={`chip-btn ${f.days.includes(String(i + 1)) ? "on" : ""}`}
                    aria-pressed={f.days.includes(String(i + 1))} onClick={() => set({ days: toggleDay(f.days, i + 1) })}
                  >{d}</button>
                ))}
              </span>
            ) : (
              <span className="he-cycle">
                Раз в <input type="number" min={2} max={30} step={1} value={f.every} onChange={(e) => set({ every: e.target.value })} aria-label="Раз в сколько дней" /> дн.
                <span className="muted small">{everyHint(f.every) && `— ${everyHint(f.every)}`}</span>
              </span>
            )}
            {f.mode === "cycle" && (
              <label className="he-cycle">
                Считать от <input type="date" value={f.from || defFrom} onChange={(e) => set({ from: e.target.value })} aria-label="С какого дня считать цикл" />
                <span className="muted small">можно в прошлом — сетка перестроится, дни до него идут тем же циклом</span>
              </label>
            )}
            </>}
          </div>

          <div className="he-row">
            <label className="he-field">
              <span className="he-l">Начало</span>
              <input type="date" value={f.start} onChange={(e) => set(moveStart(f, e.target.value))} />
            </label>
            <label className="he-field">
              <span className="he-l">До</span>
              <input type="date" value={f.end} min={f.start} onChange={(e) => set({ end: e.target.value })} />
            </label>
            {f.end && <button type="button" className="ghost he-x" onClick={() => set({ end: "" })} title="Без срока">× без срока</button>}
          </div>

          <div className="he-field">
            <span className="he-l">Напоминания</span>
            {group && own("Напоминания: как у группы или свои", f.ownRemind, (v) => set({ ownRemind: v }))}
            {!ownRemind && group && <span className="he-inh">{groupRemindHint(group, ask.first)}</span>}
            {ownRemind && <>
            <label className="he-check small">
              <input type="checkbox" checked={f.remind} onChange={(e) => set({ remind: e.target.checked })} />
              Напоминать и спрашивать вечером
            </label>
            {f.remind && (
              <span className="he-times">
                {f.times.map((t, i) => (
                  <span key={i} className="hg-time">
                    <input type="time" value={t} onChange={(e) => set({ times: f.times.map((x, j) => (j === i ? e.target.value : x)) })} aria-label={`Время ${i + 1}`} />
                    <button type="button" className="ghost" onClick={() => set({ times: f.times.filter((_, j) => j !== i) })} aria-label="Убрать время" title="Убрать время">×</button>
                  </span>
                ))}
                {f.times.length < 4 && <button type="button" className="ghost" onClick={() => set({ times: [...f.times, f.times.at(-1) ?? ask.first] })}>+ время</button>}
                {!f.times.length && <span className="muted small">общее время — {ask.first}, не отметите — ещё раз в {ask.last}</span>}
              </span>
            )}
            </>}
            {ownRemind && group?.remind === "together" && <span className="muted small">Своё время — отдельный вопрос; в письмо группы привычка не входит, в счёт группы входит.</span>}
          </div>

          <label className="he-field he-per">
            <span className="he-l">Раз в день</span>
            <input type="number" min={1} max={12} step={1} value={f.perDay} onChange={(e) => set({ perDay: e.target.value })} />
            <span className="muted small">больше 1 — клетка заполняется по отметкам («5/8»)</span>
          </label>

          {(problem || fail) && <p className={`he-msg small ${fail ? "bad" : ""}`} role="status">{fail || problem}</p>}
          <div className="sheet-acts">
            <button type="button" className="sheet-no" onClick={onClose}>Отмена</button>
            <button type="submit" className="primary" disabled={busy || !!problem || nothing}>{busy ? "…" : habit ? "Сохранить" : "Добавить"}</button>
          </div>
        </form>
      </aside>
    </div>
  );
}
