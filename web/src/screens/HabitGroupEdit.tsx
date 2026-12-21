import { type CSSProperties, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { post } from "../api";
import { GroupIconPicker } from "../GroupIcon";
import { NoteBar, undoNote, useNote } from "../components";
import { addDays } from "../format";
import { toggleDay } from "../habitform";
import {
  GROUP_COLOR_NAMES, GROUP_MAX_HABITS, GROUP_TITLE_MAX, type GroupForm, blankGroup, dayWords, deletedNote, groupBody, groupColor, groupFormOf, groupProblem,
  groupSum, joinedNote, leftNote, letterText, moveId, needDefault, needOf, needStep, pauseBody, pausedNote, resumedNote,
} from "../habitgroup";
import { failNote } from "../notice";
import type { HabitGroup } from "../types";

// Лист «Группа» (шаг 60; ревью «группы привычек», модель «В · Набор»): справа, на телефоне снизу, как лист привычки (решение 61).
// Три блока: «Вид» (название, цвет, привычки группы с «выше / ниже / вынуть» и «+ привычка», «В виджете»), «Напоминания»
// (одним письмом · по отдельности · без напоминаний, «Во сколько», окно времени, второй вопрос вечером, «Так напишет Рина»),
// «Правила» (дни, «Группа засчитана, когда», серия, пауза) и «Удалить группу · привычки останутся».
// Поля сохраняет кнопка «Сохранить» — на сервер уходят только отличия (habitgroup.ts groupBody). Состав, порядок, пауза и
// удаление действуют сразу, каждое — своей записью отмены: плашка с «Отменить». Новая группа — всё одним запросом, вместе
// с выбранными привычками. Не записалось — причина в листе, введённое остаётся.

const DAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
/** Привычка для листа: название и правило напоминаний (кого спросит письмо группы). */
export interface SheetHabit { id: number; title: string; times: string[]; quiet?: number; own_days?: number; own_remind?: number }

function Row({ title, hint, col = false, children }: { title: string; hint?: string; col?: boolean; children: ReactNode }) {
  return (
    <div className={`hgs-row${col ? " col" : ""}`}>
      <div className="hgs-rt"><b>{title}</b>{hint && <span>{hint}</span>}</div>
      <div className="hgs-rc">{children}</div>
    </div>
  );
}

export function HabitGroupSheet({ group, groupIcons, members, free, today, ask, onSaved, onChanged, onClose }: {
  groupIcons?: boolean;
  /** Нет — новая группа. */
  group?: HabitGroup;
  /** Привычки группы по порядку и привычки без группы (сетка «Привычки»). */
  members: SheetHabit[]; free: SheetHabit[];
  today: string; ask: { first: string; last: string };
  /** Сохранили поля, добавили или удалили группу — лист закрывается, итог — плашкой экрана. */
  onSaved: (text: string, undo: number | null) => void;
  /** Состав, порядок или пауза поменялись — экран перечитывает данные, лист остаётся. */
  onChanged: () => void; onClose: () => void;
}) {
  const start = useRef<GroupForm>(group ? groupFormOf(group) : blankGroup());
  const [f, setF] = useState<GroupForm>(start.current);
  // Новая группа: кого положить сразу (по порядку) — уйдёт одним запросом с её полями.
  const [picked, setPicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState("");
  const [note, say] = useNote();
  // Пауза: открыт ли выбор «До даты · Пока не верну» и что в нём.
  const [pausing, setPausing] = useState(false);
  const [pauseKind, setPauseKind] = useState<"date" | "open">("date");
  const [until, setUntil] = useState(() => addDays(today, 7));
  const box = useRef<HTMLElement>(null);
  const set = (patch: Partial<GroupForm>) => setF((x) => ({ ...x, ...patch }));

  const list = group ? members : picked.map((id) => free.find((h) => h.id === id)).filter((h): h is SheetHabit => Boolean(h));
  const spare = group ? free : free.filter((h) => !picked.includes(h.id));
  const m = list.length;
  const full = m >= GROUP_MAX_HABITS;
  const problem = groupProblem(f);
  const body = group ? groupBody(f, start.current) : groupBody(f, undefined, picked);
  const nothing = group !== undefined && Object.keys(body).length === 0;
  const need = needOf(f.need, m);
  const name = f.title.trim() || group?.title || "Без названия";
  // Кого спросит письмо группы: у кого напоминания «как у группы» (новая группа — у кого нет своего времени, правило сервера).
  const inLetter = list.filter((h) => (group ? !Number(h.own_remind ?? 1) : !h.times.length && !h.quiet));
  const pauseSend = pauseBody(pauseKind === "open" ? null : until, today);

  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLInputElement>("input")?.focus();
    return () => was?.focus?.();
  }, []);
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
    if (e.key !== "Tab" || !box.current) return;
    const all = [...box.current.querySelectorAll<HTMLElement>("input:not([disabled]), button:not([disabled])")];
    if (!all.length) return;
    const [first, last] = [all[0], all[all.length - 1]];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  /** Действие, что срабатывает сразу (состав, порядок, пауза): итог — плашкой листа с «Отменить», экран перечитывает данные. */
  async function act(path: string, b: Record<string, unknown>, text: string, what: string) {
    if (busy) return;
    setBusy(true);
    setFail("");
    try {
      const r = await post<{ undo?: number | null }>(path, b);
      say(text ? { text, ...(r.undo ? { undo: r.undo } : {}) } : null);
      onChanged();
    } catch (e) {
      say(failNote(what, e));
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (problem || nothing || busy) return;
    setBusy(true);
    setFail("");
    try {
      const r = await post<{ undo: number | null }>(group ? `/api/habit-groups/${group.id}` : "/api/habit-groups", group ? { ...body, if_status: "active" } : body);
      onSaved(group ? `Группа «${name}» — изменено` : `Группа «${name}» добавлена`, r.undo ?? null);
    } catch (e) {
      // Не записали — так и говорим, лист остаётся с введённым.
      setFail(`Не сохранилось: ${(e as Error).message || "нет связи с сервером"}`);
      setBusy(false);
    }
  }
  async function remove() {
    if (!group || busy) return;
    setBusy(true);
    setFail("");
    try {
      const r = await post<{ undo: number | null }>(`/api/habit-groups/${group.id}`, { status: "deleted", if_status: "active" });
      onSaved(deletedNote(group.title), r.undo ?? null);
    } catch (e) {
      setFail(`Не удалилось: ${(e as Error).message || "нет связи с сервером"}`);
      setBusy(false);
    }
  }
  const add = (h: SheetHabit) => {
    if (!group) return setPicked((p) => (p.includes(h.id) || p.length >= GROUP_MAX_HABITS ? p : [...p, h.id]));
    void act(`/api/habits/${h.id}`, { group_id: group.id }, joinedNote(h.title, group.title), `Не получилось положить «${h.title}» в группу`);
  };
  const out = (h: SheetHabit) => {
    if (!group) return setPicked((p) => p.filter((id) => id !== h.id));
    void act(`/api/habits/${h.id}`, { group_id: null }, leftNote(h.title), `Не получилось вынуть «${h.title}»`);
  };
  const move = (h: SheetHabit, dir: -1 | 1) => {
    const ids = moveId(list.map((x) => x.id), h.id, dir);
    if (!ids) return;
    if (!group) return setPicked(ids);
    void act(`/api/habit-groups/${group.id}/order`, { ids }, "", "Порядок не сохранился");
  };
  const pause = () => {
    if (!group || !pauseSend) return;
    setPausing(false);
    void act(`/api/habit-groups/${group.id}`, { ...pauseSend, if_status: "active" }, pausedNote(group.title, pauseSend.pause.until), "Не получилось поставить на паузу");
  };
  const resume = () => group && void act(`/api/habit-groups/${group.id}`, { pause: false, if_status: "active" }, resumedNote(group.title), "Не получилось вернуть группу");

  const seg = <T extends string>(label: string, value: T, options: [T, string][], pick: (v: T) => void, disabled = false) => (
    <span className="segment" role="group" aria-label={label}>
      {options.map(([id, title]) => (
        <button key={id} type="button" className={value === id ? "on" : ""} aria-pressed={value === id} disabled={disabled} onClick={() => pick(id)}>{title}</button>
      ))}
    </span>
  );

  return (
    <div className="sheet-scrim" onClick={onClose}>
      <aside ref={box} className="sheet he hgs" role="dialog" aria-modal="true" aria-labelledby="hgs-t" onKeyDown={keys} onClick={(e) => e.stopPropagation()}>
        <h4 id="hgs-t">{group ? <>Группа <span className="hgs-name" style={{ "--gc": groupColor(f.color) } as CSSProperties}>«{name}»</span></> : "Новая группа"}</h4>
        <p className="hgs-sum">{groupSum(f, m, { first: ask.first, paused: group?.paused })}</p>
        {note && <NoteBar note={note} className="hgs-note" onUndo={(id) => void undoNote(id, say, onChanged)} onClose={() => say(null)} />}
        <form className="he-form hgs-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <h5 className="hgs-blk">Вид</h5>
          <Row title="Название" col>
            <input value={f.title} maxLength={GROUP_TITLE_MAX} onChange={(e) => set({ title: e.target.value })} placeholder="Например, «Утро»" aria-label="Название группы" />
          </Row>
          <Row title="Цвет">
            <span className="hgs-sws" role="group" aria-label="Цвет группы">
              {[1, 2, 3, 4, 5, 0].map((c) => (
                <button key={c} type="button" className={c ? "" : "none"} style={{ "--gc": groupColor(c) } as CSSProperties} aria-pressed={f.color === c}
                  aria-label={GROUP_COLOR_NAMES[c]} title={GROUP_COLOR_NAMES[c]} onClick={() => set({ color: c })} />
              ))}
            </span>
          </Row>
          {groupIcons && <GroupIconPicker icon={f.icon} color={groupColor(f.color)} disabled={busy} onChange={icon => set({ icon })} />}
          <Row title="Привычки группы" hint={full ? `В группе уже ${GROUP_MAX_HABITS} привычек — больше не поместится.` : undefined} col>
            <div className="hgs-list">
              {list.length === 0 && <p className="hgs-empty">Пусто</p>}
              {list.map((h, i) => (
                <div key={h.id} className="hgs-mem">
                  <span className="hgs-mn" title={h.title}>{h.title}</span>
                  {group && Number(h.own_days ?? 1) > 0 && <span className="hgs-own">свои дни</span>}
                  <button type="button" disabled={busy || i === 0} onClick={() => move(h, -1)} aria-label={`Выше: ${h.title}`} title="Выше">↑</button>
                  <button type="button" disabled={busy || i === list.length - 1} onClick={() => move(h, 1)} aria-label={`Ниже: ${h.title}`} title="Ниже">↓</button>
                  <button type="button" disabled={busy} onClick={() => out(h)} aria-label={`Вынуть из группы: ${h.title}`} title="Вынуть из группы">×</button>
                </div>
              ))}
            </div>
            {!full && spare.length > 0 && (
              <div className="hgs-add">
                {spare.map((h) => <button key={h.id} type="button" disabled={busy} onClick={() => add(h)}>+ {h.title}</button>)}
              </div>
            )}
          </Row>
          <Row title="В виджете">
            {seg("В виджете", f.show, [["row", "Строкой"], ["open", "Раскрыта по умолчанию"]], (v) => set({ show: v }))}
          </Row>

          <h5 className="hgs-blk">Напоминания</h5>
          <Row title="Напоминания" col
            hint={f.remind === "each" ? "Вопрос о каждой привычке в её время, как сейчас." : f.remind === "off" ? "Рина о группе не спрашивает. Отмечать можно." : undefined}>
            {seg("Напоминания", f.remind, [["together", "Одним письмом"], ["each", "По отдельности"], ["off", "Без напоминаний"]], (v) => set({ remind: v }))}
          </Row>
          <Row title="Во сколько" hint={f.remind === "together" && !f.time ? `Общее время — ${ask.first}.` : undefined}>
            <input type="time" value={f.time} disabled={f.remind !== "together"} onChange={(e) => set({ time: e.target.value })} aria-label="Время письма" />
            {f.remind === "together" && f.time && <button type="button" className="ghost he-x" onClick={() => set({ time: "" })} title="Общее время из «Настроек»">× общее время</button>}
          </Row>
          <Row title="Окно времени" hint="В окне группа раскрыта в виджете сама.">
            <input type="time" value={f.winFrom} disabled={!f.winOn} onChange={(e) => set({ winFrom: e.target.value })} aria-label="Окно с" />
            <input type="time" value={f.winTo} disabled={!f.winOn} onChange={(e) => set({ winTo: e.target.value })} aria-label="Окно до" />
            <label className="he-check hgs-tog"><input type="checkbox" checked={f.winOn} onChange={(e) => set({ winOn: e.target.checked })} aria-label="Окно времени" /></label>
          </Row>
          <Row title="Второй вопрос вечером" hint="Одно письмо с остатком в общее вечернее время.">
            <label className="he-check hgs-tog"><input type="checkbox" checked={f.late} disabled={f.remind !== "together"} onChange={(e) => set({ late: e.target.checked })} aria-label="Второй вопрос вечером" /></label>
          </Row>
          {f.remind === "together" && (
            <p className="hgs-letter">
              <small>Так напишет Рина</small>
              {m > 0 && inLetter.length === 0 ? "У всех привычек группы своё время — общего письма не будет."
                : letterText(name, inLetter.map((h) => h.title), { need: f.need, total: m, streak: f.streakOn ? group?.streak : 0 })}
            </p>
          )}

          <h5 className="hgs-blk">Правила</h5>
          <Row title="Дни" col>
            <span className="he-days" role="group" aria-label="Дни группы">
              {DAYS.map((d, i) => (
                <button key={d} type="button" className={`chip-btn ${f.days.includes(String(i + 1)) ? "on" : ""}`} aria-pressed={f.days.includes(String(i + 1))}
                  onClick={() => set({ days: toggleDay(f.days, i + 1) })}>{d}</button>
              ))}
            </span>
          </Row>
          <Row title="Группа засчитана, когда" hint={m < 2 ? "нужно хотя бы две привычки" : undefined} col>
            {seg("Группа засчитана, когда", need ? "n" : "all", [["all", "Сделаны все"], ["n", "Достаточно"]], (v) => set({ need: v === "n" ? needDefault(m) : 0 }), m < 2)}
            {need > 0 && (
              <span className="hgs-step">
                <button type="button" disabled={need <= 1} onClick={() => set({ need: needStep(f.need, -1, m) })} aria-label="Меньше">−</button>
                <b aria-live="polite">{need}</b>
                <button type="button" disabled={need >= m - 1} onClick={() => set({ need: needStep(f.need, 1, m) })} aria-label="Больше">+</button>
                {" "}из {m}
              </span>
            )}
          </Row>
          <Row title="Серия группы">
            <label className="he-check hgs-tog"><input type="checkbox" checked={f.streakOn} onChange={(e) => set({ streakOn: e.target.checked })} aria-label="Показывать серию группы" /></label>
          </Row>
          {group && (
            <Row title="Пауза" col={pausing}
              hint={group.paused ? `${group.paused_until ? `До ${dayWords(group.paused_until)}` : "Пока не вернёте"}. Рина о группе молчит, серии стоят.` : "Отпуск, болезнь."}>
              {group.paused ? <button type="button" disabled={busy} onClick={resume}>Вернуть сейчас</button>
                : !pausing ? <button type="button" disabled={busy} onClick={() => setPausing(true)} aria-expanded={false}>Поставить на паузу…</button>
                : (
                  <span className="hgs-pause">
                    {seg("Пауза", pauseKind, [["date", "До даты"], ["open", "Пока не верну"]], setPauseKind)}
                    {pauseKind === "date" && <input type="date" value={until} min={addDays(today, 1)} onChange={(e) => setUntil(e.target.value)} aria-label="День возврата" />}
                    <button type="button" className="primary" disabled={busy || !pauseSend} onClick={pause}>Поставить</button>
                    <button type="button" className="ghost" onClick={() => setPausing(false)}>Не надо</button>
                  </span>
                )}
            </Row>
          )}

          {(problem || fail) && <p className={`he-msg small ${fail ? "bad" : ""}`} role="status">{fail || problem}</p>}
          {group && (
            <div className="hgs-foot">
              <button type="button" className="ghost danger pe-del" disabled={busy} onClick={() => void remove()}>Удалить группу</button>
              <span className="muted small">привычки останутся</span>
            </div>
          )}
          <div className="sheet-acts">
            <button type="button" className="sheet-no" onClick={onClose}>{nothing ? "Закрыть" : "Отмена"}</button>
            <button type="submit" className="primary" disabled={busy || !!problem || nothing}>{busy ? "…" : group ? "Сохранить" : "Добавить"}</button>
          </div>
        </form>
      </aside>
    </div>
  );
}
