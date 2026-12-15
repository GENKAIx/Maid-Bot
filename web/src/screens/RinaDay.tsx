import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { get, post } from "../api";
import { Card, NoteBar, useNote } from "../components";
import type { Note } from "../notice";
import { BED_AUTO, bounds, fromScale, hhmm, MARKS, minutes, pct, place, quietText, STEP, TIER, toScale, type DayKey } from "../rinaday";

// «День Рины» (30.11.2026, макет v6 «d-persona», docs/ДИЗАЙН.md глава 6): шесть времён Рины — метками на одной шкале суток.
// Тянуть мышью или пальцем, стрелками с клавиатуры (шаг 15 минут, Shift и PageUp/PageDown — час), − и + в строках под шкалой.
// Подъём и отбой хранятся в «О вас» (/api/you), остальное — в настройках Рины (/api/settings); тихие часы — users.quiet_hours.
// Каждое изменение сохраняется сразу и даёт плашку «Отменить» (решение 18). Расчёты — rinaday.ts.

/** Поля настроек, которые правит шкала. */
export interface DayMe {
  morning_time: string; tomorrow_time: string; evening_time: string; habit_first: string; habit_last: string; quiet_hours?: number;
}
interface YouTimes { wake: string; bed: string }
type Snap = { me: DayMe; you: YouTimes };

/** Событие окна: подъём или отбой сохранены — «О вас» и «День Рины» на одном экране перечитывают их. */
export const YOU_CHANGED = "maid:you-changed";

const valueOf = (key: DayKey, me: DayMe, you: YouTimes) =>
  key === "wake" ? you.wake : key === "bed" ? (you.bed === "auto" ? BED_AUTO : you.bed) : me[key];
const scaleOf = (me: DayMe, you: YouTimes) => MARKS.map((m) => toScale(valueOf(m.key, me, you)));

export function RinaDay({ me, onMe }: { me: DayMe; onMe: (fresh: DayMe) => void }) {
  const [you, setYou] = useState<YouTimes | null>(null);
  const [error, setError] = useState("");
  const [t, setT] = useState<number[] | null>(null);
  const [active, setActive] = useState(-1);
  // Показ: 0 — метки ещё у 04:00, 1 — разъезжаются по местам (с переходом), 2 — стоят (без перехода: тянуть без запаздывания).
  const [intro, setIntro] = useState(0);
  const [note, say] = useNote();
  const drag = useRef<{ i: number; snap: Snap } | null>(null);
  const track = useRef<HTMLDivElement>(null);
  // Сохранения — по очереди: быстрые нажатия стрелок не обгоняют друг друга на сервере.
  const chain = useRef<Promise<void>>(Promise.resolve());
  const undos = useRef(new Map<number, Snap>());
  const undoSeq = useRef(0);

  const loadYou = () => get<YouTimes>("/api/you").then((v) => setYou({ wake: v.wake, bed: v.bed })).catch((e) => setError((e as Error).message));
  useEffect(() => {
    void loadYou();
    const again = () => void loadYou();
    window.addEventListener(YOU_CHANGED, again);
    return () => window.removeEventListener(YOU_CHANGED, again);
  }, []);
  // Пока метку не тянут, шкала стоит по сохранённому.
  useEffect(() => { if (you && !drag.current) setT(scaleOf(me, you)); }, [me, you]);
  // Метки разъезжаются от 04:00 по своим местам при первом показе (без движения — сразу, styles.css).
  useEffect(() => {
    if (!t || intro) return;
    const raf = requestAnimationFrame(() => setIntro(1));
    return () => cancelAnimationFrame(raf);
  }, [t, intro]);
  useEffect(() => {
    if (intro !== 1) return;
    const id = setTimeout(() => setIntro(2), 1000);
    return () => clearTimeout(id);
  }, [intro]);

  if (error) return <Card title="День Рины"><NoteBar note={{ text: `Не загрузилось: ${error}`, bad: true }} /></Card>;
  if (!you || !t) return null;

  const quiet = (me.quiet_hours ?? 1) === 1;
  const lastScale = toScale(me.habit_last);
  const boundsOf = (i: number, list = t) => bounds(i, list, MARKS[i].key === "habit_first" ? lastScale - STEP : undefined);

  /** Сохранить отличия next от сохранённого; label — что сказать в плашке. undoable — дать «Отменить» к snap. */
  function save(next: Snap, label: string, snap: Snap | null) {
    chain.current = chain.current.then(async () => {
      const set: Partial<DayMe> = {}, yp: Partial<YouTimes> = {};
      for (const k of ["morning_time", "tomorrow_time", "evening_time", "habit_first", "habit_last", "quiet_hours"] as const) {
        if (next.me[k] !== me[k]) (set as Record<string, unknown>)[k] = next.me[k];
      }
      if (next.you.wake !== you!.wake) yp.wake = next.you.wake;
      if (next.you.bed !== you!.bed) yp.bed = next.you.bed;
      try {
        // Второй вопрос про привычки сервер проверяет против первого — при откате оба уходят одним запросом.
        if (Object.keys(set).length) onMe(await post<DayMe>("/api/settings", set));
        if (Object.keys(yp).length) {
          const v = await post<YouTimes>("/api/you", yp);
          setYou({ wake: v.wake, bed: v.bed });
          window.dispatchEvent(new Event(YOU_CHANGED));
        }
        let undo: number | undefined;
        if (snap) { undo = ++undoSeq.current; undos.current.set(undo, snap); }
        say({ text: `Сохранено · ${label}`, undo } satisfies Note);
      } catch (e) {
        setT(scaleOf(me, you!));
        say({ text: `Не сохранилось: ${(e as Error).message}`, bad: true });
      }
    });
  }
  const snapNow = (): Snap => ({ me: { ...me }, you: { ...you! } });
  /** Метка i встала на v (место на шкале): сохранить. */
  function commit(i: number, v: number, snap: Snap) {
    const m = MARKS[i], time = fromScale(v), next: Snap = { me: { ...me }, you: { ...you! } };
    if (m.api === "you") next.you[m.key as keyof YouTimes] = time;
    else (next.me as unknown as Record<string, string>)[m.key] = time;
    if (valueOf(m.key, next.me, next.you) === valueOf(m.key, me, you!) && !(m.key === "bed" && you!.bed === "auto")) return;
    save(next, `${m.name.toLowerCase()} ${time}`, snap);
  }
  function move(i: number, v: number) {
    const nv = place(v, boundsOf(i));
    setT((old) => old && old.map((x, j) => (j === i ? nv : x)));
    return nv;
  }
  function step(i: number, d: number) {
    setActive(i);
    const nv = place(t![i] + d, boundsOf(i));
    if (nv === t![i]) return;
    setT(t!.map((x, j) => (j === i ? nv : x)));
    commit(i, nv, snapNow());
  }
  function onKey(i: number, e: KeyboardEvent) {
    const [lo, hi] = boundsOf(i);
    const d = ({ ArrowLeft: -STEP, ArrowDown: -STEP, ArrowRight: STEP, ArrowUp: STEP, PageDown: -60, PageUp: 60 } as Record<string, number>)[e.key];
    if (e.key === "Home" || e.key === "End") { e.preventDefault(); step(i, (e.key === "Home" ? lo : hi) - t![i]); return; }
    if (!d) return;
    e.preventDefault();
    step(i, e.shiftKey && Math.abs(d) === STEP ? d * 4 : d);
  }
  const valAt = (x: number) => { const r = track.current!.getBoundingClientRect(); return ((x - r.left) / r.width) * 1440; };
  function down(i: number, e: PointerEvent<HTMLDivElement>) {
    if (!(e.target as HTMLElement).closest(".rd-knob, .rd-tag")) return;
    e.preventDefault();
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { i, snap: snapNow() };
    setActive(i);
  }
  function up(i: number, e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.i !== i) return;
    drag.current = null;
    const nv = place(valAt(e.clientX), boundsOf(i));
    setT(t!.map((x, j) => (j === i ? nv : x)));
    // Нажали и отпустили на месте — ничего не меняем (и отбой «сама» не становится 23:00).
    if (nv !== scaleOf(d.snap.me, d.snap.you)[i]) commit(i, nv, d.snap);
  }
  function undo(id: number) {
    const snap = undos.current.get(id);
    if (!snap) return;
    undos.current.delete(id);
    setT(scaleOf(snap.me, snap.you));
    save(snap, "вернула как было", null);
  }
  function setLast(d: number) {
    const lo = (minutes(me.habit_first) ?? 0) + STEP, cur = minutes(me.habit_last) ?? 0;
    const nv = Math.max(lo, Math.min(23 * 60 + 59, Math.round((cur + d) / STEP) * STEP));
    if (nv === cur) return;
    save({ me: { ...me, habit_last: hhmm(nv) }, you: { ...you! } }, `второй вопрос о привычках ${hhmm(nv)}`, snapNow());
  }
  const lastMin = minutes(me.habit_last) ?? 0, firstMin = minutes(me.habit_first) ?? 0;
  const bedAuto = you.bed === "auto";
  const timeText = (i: number) => fromScale(t[i]);

  const toggle = (
    <button type="button" className="rd-quiet" aria-pressed={quiet}
      onClick={() => save({ me: { ...me, quiet_hours: quiet ? 0 : 1 }, you: { ...you } }, quiet ? "тихие часы выключены" : bedAuto ? "для тихих часов нужен свой отбой" : "тихие часы включены", snapNow())}>
      <span className="rd-tg" aria-hidden="true" />
      <span><b>Тихие часы</b><small>{quietText(quiet, you.wake, you.bed)}</small></span>
    </button>
  );

  return (
    <Card title="День Рины" className="reveal rina-day" action={toggle}>
      <p className="muted small rd-help">Тяните метку или нажмите на неё и двигайте стрелками. Шаг 15 минут.</p>
      <div className="rd-scroll">
        <div className={`rd-tl${quiet && !bedAuto ? "" : " rd-off"}${intro === 1 ? " rd-intro" : ""}`}>
          <div className="rd-track" ref={track}>
            <span className="rd-night" style={{ left: 0, width: `${intro ? pct(t[0]) : 0}%` }} />
            {!bedAuto && <span className="rd-night" style={{ right: 0, width: `${intro ? pct(1440 - t[5]) : 0}%` }} />}
            {quiet && !bedAuto && <span className="rd-nlab">тихие часы</span>}
            {MARKS.map((m, i) => {
              const [lo, hi] = boundsOf(i), p = intro ? pct(t[i]) : 0;
              return (
                <div key={m.key} className={`rd-h${m.sleep ? " sleep" : ""}${i === active ? " on" : ""}${m.key === "bed" && bedAuto ? " auto" : ""}`}
                  style={{ left: `${p}%` }} role="slider" tabIndex={0} aria-label={m.name}
                  aria-valuemin={lo} aria-valuemax={hi} aria-valuenow={t[i]} aria-valuetext={`${m.name}, ${timeText(i)}`}
                  onFocus={() => setActive(i)} onKeyDown={(e) => onKey(i, e)}
                  onPointerDown={(e) => down(i, e)} onPointerMove={(e) => drag.current?.i === i && move(i, valAt(e.clientX))}
                  onPointerUp={(e) => up(i, e)} onPointerCancel={(e) => up(i, e)}>
                  <span className="rd-stem" style={{ height: 17 + TIER[i] * 38 }} />
                  <span className={`rd-tag${p < 7 ? " l" : p > 93 ? " r" : ""}`} style={{ bottom: 26 + TIER[i] * 38 }}>
                    <span>{m.name}</span><b>{timeText(i)}</b>
                  </span>
                  <span className="rd-knob">{i + 1}</span>
                </div>
              );
            })}
          </div>
          <div className="rd-ticks" aria-hidden="true">
            {[0, 240, 480, 720, 960, 1200, 1440].map((v) => <span key={v} style={{ left: `${pct(v)}%` }}>{fromScale(v)}</span>)}
          </div>
        </div>
      </div>
      <div className="rd-legend">
        {MARKS.map((m, i) => {
          const [lo, hi] = boundsOf(i);
          return (
            <div key={m.key} className={`rd-li${m.sleep ? " sleep" : ""}${i === active ? " on" : ""}`}>
              <i>{i + 1}</i>
              <span>{m.name}
                {m.key === "bed" && !bedAuto
                  ? <button type="button" className="link rd-auto" onClick={() => save({ me: { ...me }, you: { ...you, bed: "auto" } }, `Рина засыпает в ${BED_AUTO}, без тихих часов`, snapNow())}>Вернуть «Сама»</button>
                  : <small>{m.key === "bed" ? "Сама · без тихих часов" : m.hint}</small>}
              </span>
              <b>{timeText(i)}</b>
              <button type="button" className="rd-st" disabled={t[i] <= lo && !(m.key === "bed" && bedAuto)} aria-label={`${m.name}: на 15 минут раньше`} onClick={() => step(i, -STEP)}>−</button>
              <button type="button" className="rd-st" disabled={t[i] >= hi && !(m.key === "bed" && bedAuto)} aria-label={`${m.name}: на 15 минут позже`} onClick={() => step(i, STEP)}>+</button>
            </div>
          );
        })}
        <div className="rd-li rd-extra">
          <i aria-hidden="true">+</i>
          <span>Привычки, ещё раз<small>если не ответили</small></span>
          <b>{me.habit_last}</b>
          <button type="button" className="rd-st" disabled={lastMin - STEP < firstMin + STEP} aria-label="Второй вопрос о привычках: на 15 минут раньше" onClick={() => setLast(-STEP)}>−</button>
          <button type="button" className="rd-st" disabled={lastMin >= 23 * 60 + 45} aria-label="Второй вопрос о привычках: на 15 минут позже" onClick={() => setLast(STEP)}>+</button>
        </div>
      </div>
      <p className="muted small">
        Привычки без своего времени Рина спрашивает в «Привычки», неотмеченные — ещё раз. Не ответили до 00:00 — день с минусом.
        {quiet && !bedAuto ? " В тихие часы приходят только напоминания о планах со временем, остальное — после подъёма." : ""}
      </p>
      {note && <NoteBar note={note} className="note-stick" onUndo={undo} onClose={() => say(null)} />}
    </Card>
  );
}
