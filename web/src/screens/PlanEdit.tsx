import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { get, post } from "../api";
import { plural } from "../format";
import type { Note } from "../notice";
import { shortText } from "../notice";
import { withLoose } from "../taskgroups";
import type { TaskGroupsData } from "../types";
import { type PlanForm, type PlanSource, blankPlan, planBody, planOf, planProblem, repeatChanged, scopeOf, seriesBody } from "../planform";
import {
  REMIND_CHOICES, type RepeatForm, type RepeatSpec, WD_SHORT, WEEK_ORDER, howOften, remindFlip, remindName, remindTokens, repeatSummary, specFrom, specOfForm,
} from "../planrepeat";

// Лист «План» (Д-15, 04.12.2026): щелчок по плану в «Планах → Неделя» и в «Плане дня» на «Сегодня»; «+ План» и щелчок по
// пустому часу шкалы недели (решение 76: начало — этот получас, конец пустой) — новый.
// Лист справа (на телефоне — снизу), как «Изменить привычку» (решение 61): название, день, начало и конец, повтор и своё
// напоминание (решение 66, 05.12.2026); «Сохранить», «Удалить» — сразу, без «Вы уверены?»: план уходит в корзину, плашка «Отменить».
// Занятие повторяющегося плана (как в календарях): «Сохранить» и «Удалить» спрашивают «Только это занятие / Вся серия»
// (POST /api/events/:id или /api/events/:id/series). Сменили сам повтор — он меняется с этого занятия (/repeat), без вопроса.
// Правка и удаление — с if_active: план убрали или отметили где-то ещё, пока лист был открыт, — сервер отвечает 409, причина
// остаётся в листе, ничего не переписывается. Не записалось — так и говорим, введённое остаётся.

/** Что лист узнаёт о плане с сервера (GET /api/events/:id): повтор серии и сколько её занятий впереди. */
type PlanInfo = { remind?: string; group_id?: number | null; spec: RepeatSpec | null; ahead: number; head?: { start?: string; date_iso: string } | null };

const KINDS: [RepeatForm["kind"], string][] = [["none", "Нет"], ["day", "Дни"], ["week", "Неделя"], ["month", "Месяц"]];
const ENDS: [RepeatForm["end"], string][] = [["never", "Без конца"], ["count", "Раз"], ["until", "До даты"]];
const unitOf = (r: RepeatForm) => r.kind === "day" ? plural(r.every, "день", "дня", "дней") : r.kind === "week" ? plural(r.every, "неделю", "недели", "недель") : plural(r.every, "месяц", "месяца", "месяцев");
const times = (n: number) => `${n} ${plural(n, "занятие", "занятия", "занятий")}`;

export function PlanEditSheet({ plan, day, time, groupData, onDone, onClose }: {
  /** Нет — новый план на день day. */
  plan?: PlanSource & { id: number }; day: string;
  /** Новый план: начало, если его выбрали щелчком по часу на шкале недели («ЧЧ:ММ»). Конец не подставляется. */
  time?: string;
  groupData?: TaskGroupsData;
  onDone: (note: Note) => void; onClose: () => void;
}) {
  const start = useRef<PlanForm>(plan ? planOf(plan) : { ...blankPlan(day), time: time ?? "" });
  const [f, setF] = useState<PlanForm>(start.current);
  // Повтор и своё напоминание плана — с сервера (у копии серии повтор хранится в первом плане). Пока не пришло — их не правим.
  const [info, setInfo] = useState<PlanInfo | null>(plan ? null : { spec: null, ahead: 0 });
  const [infoFail, setInfoFail] = useState("");
  const [loadedGroups, setLoadedGroups] = useState<TaskGroupsData>();
  const [groupFail, setGroupFail] = useState(false);
  const board = groupData ?? loadedGroups;
  const groups = board?.event_groups ? board.task_groups : undefined;
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState("");
  const [ask, setAsk] = useState<{ what: "save" | "delete"; seriesOk: boolean } | null>(null);
  const box = useRef<HTMLElement>(null);
  const set = (patch: Partial<PlanForm>) => { setF((x) => ({ ...x, ...patch })); setAsk(null); };
  const setRep = (patch: Partial<RepeatForm>) => set({ rep: { ...f.rep, ...patch } });
  const missingGroup = groups && f.groupId != null && !groups.some(g => g.id === f.groupId);
  const problem = missingGroup ? "Группа расформирована. Выберите другую группу или «Без группы»." : planProblem(f, plan ? start.current : undefined);
  const body = plan ? planBody(f, start.current) : planBody(f);
  const repMoved = plan !== undefined && repeatChanged(f, start.current);
  const nothing = plan !== undefined && Object.keys(body).length === 0 && !repMoved;
  const name = shortText(f.title.trim() || plan?.title || "");
  const inSeries = Boolean(info?.spec);

  // На «Сегодня» и доске список уже загружен. На шкале недели он нужен только при открытии листа.
  useEffect(() => {
    if (groupData) return;
    let active = true;
    get<TaskGroupsData>("/api/task-groups").then(d => { if (active) setLoadedGroups(d); })
      .catch(() => { if (active) setGroupFail(true); });
    return () => { active = false; };
  }, [groupData]);

  useEffect(() => {
    if (!plan) return;
    let alive = true;
    get<PlanInfo>(`/api/events/${plan.id}`).then((x) => {
      if (!alive) return;
      // У копии серии с «N раз» — остаток с этого занятия (specFrom), а не число всей серии.
      const was = planOf({ ...plan, remind: x.remind ?? "", group_id: x.group_id === undefined ? plan.group_id : x.group_id },
        x.head ? specFrom(x.spec, x.head.start ?? x.head.date_iso, plan.date_iso) : x.spec);
      start.current = was;
      setF((cur) => ({ ...cur, remind: was.remind, rep: was.rep, groupId: was.groupId }));
      setInfo(x);
    }).catch((e) => alive && setInfoFail((e as Error).message || "нет связи с сервером"));
    return () => { alive = false; };
  }, [plan?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- один раз на открытый план

  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLInputElement>("input")?.focus();
    return () => was?.focus?.();
  }, []);
  // Вопрос «Только это занятие / Вся серия» — фокус на первый ответ.
  useEffect(() => { if (ask) box.current?.querySelector<HTMLButtonElement>(".pe-ask button")?.focus(); }, [ask]);
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); if (ask) setAsk(null); else onClose(); return; }
    if (e.key !== "Tab" || !box.current) return;
    const all = [...box.current.querySelectorAll<HTMLElement>("input:not([disabled]), select:not([disabled]), button:not([disabled])")];
    if (!all.length) return;
    const [first, last] = [all[0], all[all.length - 1]];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  async function send(path: string, b: Record<string, unknown>, text: string | ((r: { changed?: number }) => string), what: string) {
    setBusy(true);
    setFail("");
    try {
      const r = await post<{ undo?: number | null; changed?: number }>(path, b);
      onDone({ text: typeof text === "string" ? text : text(r), ...(r.undo ? { undo: r.undo } : {}) });
    } catch (e) {
      setFail(`${what}: ${(e as Error).message || "нет связи с сервером"}`);
      setAsk(null);
      setBusy(false);
    }
  }
  // Сменили повтор: сначала поля этого занятия, затем повтор с него (как окно «Повтор» в виджете). «Отменить» у повтора нет —
  // его снимают или меняют тем же листом. Поля записались, а повтор нет — так и говорим, повтор можно сохранить ещё раз.
  async function saveRepeat(id: number) {
    setBusy(true);
    setFail("");
    let fieldsSaved = false;
    try {
      if (Object.keys(body).length) {
        await post(`/api/events/${id}`, body);
        fieldsSaved = true;
        start.current = { ...f, rep: start.current.rep };
      }
      const spec = specOfForm(f.rep);
      await post(`/api/events/${id}/repeat`, { repeat: spec });
      onDone({ text: spec ? `Повтор «${name}»: ${howOften(spec, f.date)}` : `«${name}» больше не повторяется` });
    } catch (e) {
      setFail(`${fieldsSaved ? "План изменён, а повтор не сохранился" : "Не сохранилось"}: ${(e as Error).message || "нет связи с сервером"}`);
      setBusy(false);
    }
  }
  const save = () => {
    if (problem || nothing || busy) return;
    if (!plan) {
      const spec = specOfForm(f.rep);
      return void send("/api/events", body, `План «${name}» добавлен${spec ? `: ${howOften(spec, f.date)}` : ""}`, "Не сохранилось");
    }
    const sc = scopeOf(f, start.current, inSeries);
    if (sc.kind === "ask") return setAsk({ what: "save", seriesOk: sc.seriesOk });
    if (sc.kind === "repeat") return void saveRepeat(plan.id);
    void send(`/api/events/${plan.id}`, body, `План «${name}» изменён`, "Не сохранилось");
  };
  const removeOne = () => {
    if (!plan) return;
    const t = shortText(plan.title);
    void send(`/api/events/${plan.id}`, { status: "cancelled", if_active: true }, inSeries ? `Занятие «${t}» удалено` : `План «${t}» удалён`, "Не удалилось");
  };
  const remove = () => {
    if (!plan || busy) return;
    if (inSeries) setAsk({ what: "delete", seriesOk: true });
    else removeOne();
  };
  const choose = (scope: "one" | "all") => {
    if (!plan || !ask || busy) return;
    if (ask.what === "delete") {
      if (scope === "one") return removeOne();
      return void send(`/api/events/${plan.id}/series`, { status: "deleted", if_active: true },
        (r) => `Серия «${shortText(plan.title)}» удалена${r.changed ? `: ${times(r.changed)}` : ""}`, "Не удалилось");
    }
    if (scope === "one") return void send(`/api/events/${plan.id}`, body, `Занятие «${name}» изменено`, "Не сохранилось");
    void send(`/api/events/${plan.id}/series`, seriesBody(body), (r) => `Серия «${name}» изменена${r.changed ? `: ${times(r.changed)}` : ""}`, "Не сохранилось");
  };

  const sum = repeatSummary(f.rep, f.date, f.time);
  const tokens = remindTokens(f.remind);
  const own = tokens.filter((t) => !REMIND_CHOICES.some(([k]) => k === t));
  const remindHint = !f.remind ? "Как в «Рина → Персонализация → Когда напоминать о событиях»"
    : f.remind === "off" ? "Об этом плане напоминаний не будет"
    : `Напоминание: ${tokens.map((t) => remindName(t).toLowerCase()).join(", ")}`;

  return (
    <div className="sheet-scrim" onClick={onClose}>
      <aside ref={box} className="sheet he" role="dialog" aria-modal="true" aria-labelledby="pe-t" onKeyDown={keys} onClick={(e) => e.stopPropagation()}>
        <h4 id="pe-t">{plan ? (inSeries ? "Повторяющийся план" : "План") : "Новый план"}</h4>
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

          {info && groups && (groups.length > 0 || f.groupId != null) && <label className="he-field">
            <span className="he-l">Группа</span>
            <select className="tgroup-select" value={f.groupId ?? 0} onChange={e => set({ groupId: Number(e.target.value) || null })}>
              {missingGroup && <option value={f.groupId!} disabled>Группа расформирована</option>}
              {withLoose(groups).map(g => <option key={g.id} value={g.id}>{g.title}</option>)}
            </select>
            {inSeries && f.groupId !== start.current.groupId && !repMoved &&
              <span className="muted small">Изменения коснутся только этого занятия.</span>}
          </label>}
          {groupFail && <p className="he-msg small" role="status">Не удалось загрузить группы. Можно сохранить план без изменения группы.</p>}

          <div className="he-field">
            <span className="he-l" id="pe-rp">Повтор</span>
            {!info ? (
              infoFail ? <span className="he-msg small bad">Повтор не загрузился: {infoFail}</span> : <span className="muted small">Загружаю повтор…</span>
            ) : (
              <>
                <span className="segment" role="group" aria-labelledby="pe-rp">
                  {KINDS.map(([k, t]) => (
                    <button key={k} type="button" className={f.rep.kind === k ? "on" : ""} aria-pressed={f.rep.kind === k} onClick={() => setRep({ kind: k })}>{t}</button>
                  ))}
                </span>
                {f.rep.kind !== "none" && (
                  <>
                    <span className="he-cycle">
                      Каждые <input type="number" min={1} max={12} step={1} value={f.rep.every || ""} aria-label="Каждые сколько"
                        onChange={(e) => setRep({ every: Math.trunc(Number(e.target.value)) })} /> {unitOf(f.rep)}
                    </span>
                    {f.rep.kind === "week" && (
                      <>
                        <span className="he-days" role="group" aria-label="Дни недели">
                          {WEEK_ORDER.map((d) => (
                            <button key={d} type="button" className={`chip-btn ${f.rep.days.includes(d) ? "on" : ""}`} aria-pressed={f.rep.days.includes(d)}
                              onClick={() => setRep({ days: f.rep.days.includes(d) ? f.rep.days.filter((x) => x !== d) : [...f.rep.days, d] })}>{WD_SHORT[d]}</button>
                          ))}
                        </span>
                        <span className="pe-quick">
                          <button type="button" className="ghost" onClick={() => setRep({ days: [1, 2, 3, 4, 5] })}>будни</button>
                          <button type="button" className="ghost" onClick={() => setRep({ days: [6, 0] })}>выходные</button>
                          <button type="button" className="ghost" onClick={() => setRep({ days: [...WEEK_ORDER] })}>все дни</button>
                        </span>
                      </>
                    )}
                    <span className="segment" role="group" aria-label="Сколько раз">
                      {ENDS.map(([k, t]) => (
                        <button key={k} type="button" className={f.rep.end === k ? "on" : ""} aria-pressed={f.rep.end === k} onClick={() => setRep({ end: k })}>{t}</button>
                      ))}
                    </span>
                    {f.rep.end === "count" && (
                      <span className="he-cycle">
                        <input type="number" min={2} max={100} step={1} value={f.rep.count || ""} aria-label="Сколько раз"
                          onChange={(e) => setRep({ count: Math.trunc(Number(e.target.value)) })} /> {plural(f.rep.count, "раз", "раза", "раз")} вместе с этим
                      </span>
                    )}
                    {f.rep.end === "until" && (
                      <span className="he-cycle">по <input type="date" className="pe-until" value={f.rep.until} aria-label="Последний день повтора" onChange={(e) => setRep({ until: e.target.value })} /></span>
                    )}
                    {sum && <span className="muted small">{sum.head}.{sum.next ? ` ${sum.next}` : ""}</span>}
                  </>
                )}
                {repMoved && inSeries && (
                  <span className="muted small">
                    {f.rep.kind === "none" ? "Будущие занятия серии уберутся, прошедшие останутся." : "Повтор поменяется с этого занятия: будущие занятия серии разложатся заново."}
                  </span>
                )}
              </>
            )}
          </div>

          <div className="he-field">
            <span className="he-l" id="pe-rm">Напоминание</span>
            {!f.time ? <span className="muted small">Напоминание — у плана со временем</span> : !info ? <span className="muted small">{infoFail ? "Не загрузилось" : "…"}</span> : (
              <>
                <span className="he-days" role="group" aria-labelledby="pe-rm">
                  <button type="button" className={`chip-btn ${!f.remind ? "on" : ""}`} aria-pressed={!f.remind} onClick={() => set({ remind: "" })}>Как в настройках</button>
                  {REMIND_CHOICES.map(([k, t]) => (
                    <button key={k} type="button" className={`chip-btn ${tokens.includes(k) ? "on" : ""}`} aria-pressed={tokens.includes(k)} onClick={() => set({ remind: remindFlip(f.remind, k) })}>{t}</button>
                  ))}
                  {own.map((k) => (
                    <button key={k} type="button" className="chip-btn on" aria-pressed onClick={() => set({ remind: remindFlip(f.remind, k) })}>{remindName(k)}</button>
                  ))}
                  <button type="button" className={`chip-btn ${f.remind === "off" ? "on" : ""}`} aria-pressed={f.remind === "off"} onClick={() => set({ remind: "off" })}>Не напоминать</button>
                </span>
                <span className="muted small">{remindHint}</span>
              </>
            )}
          </div>

          {(problem || fail) && <p className={`he-msg small ${fail ? "bad" : ""}`} role="status">{fail || problem}</p>}
          {ask ? (
            <div className="pe-ask" role="group" aria-labelledby="pe-ask-t">
              <p id="pe-ask-t" className="he-l">{ask.what === "delete" ? "Удалить повторяющийся план" : "Изменить повторяющийся план"}</p>
              <div className="pe-ask-acts">
                <button type="button" disabled={busy} onClick={() => choose("one")}>Только это занятие</button>
                <button type="button" className={ask.what === "delete" ? "ghost danger" : "primary"} disabled={busy || !ask.seriesOk} onClick={() => choose("all")}>Вся серия</button>
                <button type="button" className="sheet-no ghost" disabled={busy} onClick={() => setAsk(null)}>Назад</button>
              </div>
              <p className="he-msg small">
                {ask.seriesOk
                  ? `«Вся серия» — ${info?.ahead ? times(info.ahead) : "занятия"} с сегодняшнего дня; прошедшие и отмеченные остаются как были.`
                  : "День меняется только у одного занятия: дни серии задаёт повтор."}
              </p>
            </div>
          ) : (
            <div className="sheet-acts">
              {plan && <button type="button" className="ghost danger pe-del" disabled={busy} onClick={remove}>Удалить</button>}
              <button type="button" className="sheet-no" onClick={onClose}>Отмена</button>
              <button type="submit" className="primary" disabled={busy || !!problem || nothing || (plan !== undefined && !info && !infoFail)}>{busy ? "…" : plan ? "Сохранить" : "Добавить"}</button>
            </div>
          )}
        </form>
      </aside>
    </div>
  );
}
