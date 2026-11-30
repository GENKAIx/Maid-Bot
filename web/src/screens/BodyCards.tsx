import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { get, post } from "../api";
import { bucketPoints, dayMap, kg, lastDay, PERIOD_WORD, stepsLine, stepsText, weightLine, weightScale, type BodyPoint } from "../body";
import { Bars } from "../charts";
import { Card, Empty, NoteBar, undoNote, useNote } from "../components";
import { shortDay, todayKey } from "../format";
import { failNote, type Note } from "../notice";
import { statDays, type Range, type StatBucket } from "../pcday";
import type { MetricRow } from "../types";

// «Обзор → Шаги и спорт»: плитки «Вес» и «Шаги» по макету v6 «d-body» (30.11.2026). Крупное число, строка-вывод, цель с ✎
// (users.steps_goal, users.weight_goal через /api/settings) и «+» — записать за сегодня (POST /api/metrics/day, «Отменить»).
// Вес — линией со шкалой не от нуля и пунктиром цели, шаги — столбиками: ниже цели бледнее. Расчёты — body.ts.

interface Goals { steps_goal: number; weight_goal: number | null }

export function BodyCards({ metrics, bs, last, range, onChanged }: {
  metrics: MetricRow[]; bs: StatBucket[]; last: string; range: Range; onChanged: () => void;
}) {
  const [goals, setGoals] = useState<Goals>({ steps_goal: 10000, weight_goal: null });
  const [note, say] = useNote();
  useEffect(() => {
    get<Partial<Goals>>("/api/me")
      .then((m) => setGoals({ steps_goal: m.steps_goal ?? 10000, weight_goal: m.weight_goal ?? null }))
      .catch(() => { /* цели по умолчанию; сбой связи покажет сам «Обзор» */ });
  }, []);

  const saveGoal = async (patch: Partial<Goals>, text: string) => {
    const prev = goals;
    setGoals({ ...goals, ...patch });
    try {
      const me = await post<Goals>("/api/settings", patch);
      setGoals({ steps_goal: me.steps_goal, weight_goal: me.weight_goal });
      say({ text });
    } catch (e) {
      setGoals(prev);
      say(failNote("Не получилось сохранить цель", e));
    }
  };
  /** Запись за сегодня; сбой — исключение, его показывает форма. */
  const record = async (key: "weight" | "steps", value: number) => {
    const r = await post<{ value: number; undo: number }>("/api/metrics/day", { key, value });
    say({ text: key === "weight" ? `Записано за сегодня: ${kg(r.value)} кг` : `Записано за сегодня: ${stepsText(r.value)} шагов`, undo: r.undo });
    onChanged();
  };

  const oneDay = range === "day";
  const shown = statDays(bs, last);
  const weight = dayMap(metrics, "weight", last);
  const steps = dayMap(metrics, "steps", last);
  return (
    <div className="bc-grid wide">
      <WeightCard days={weight} bs={bs} oneDay={oneDay} period={PERIOD_WORD[range]} goal={goals.weight_goal}
        onGoal={(v) => saveGoal({ weight_goal: v }, v === null ? "Цель по весу убрана" : `Цель по весу: ${kg(v)} кг`)} onRecord={(v) => record("weight", v)} say={say} />
      <StepsCard days={steps} bs={bs} shown={shown} last={last} oneDay={oneDay} goal={goals.steps_goal}
        onGoal={(v) => saveGoal({ steps_goal: v }, `Цель по шагам: ${stepsText(v)} в день`)} onRecord={(v) => record("steps", v)} say={say} />
      {note && <NoteBar note={note} className="note-stick bc-note" onUndo={(id) => undoNote(id, say, onChanged)} onClose={() => say(null)} />}
    </div>
  );
}

type Say = (n: Note | null) => void;

function WeightCard({ days, bs, oneDay, period, goal, onGoal, onRecord, say }: {
  days: Map<string, number>; bs: StatBucket[]; oneDay: boolean; period: string; goal: number | null;
  onGoal: (v: number | null) => void; onRecord: (v: number) => Promise<void>; say: Say;
}) {
  const pts = bucketPoints(bs, days);
  const now = lastDay(days);
  const sub = now ? weightLine(pts, now[1], goal, period) : "";
  const goalBtn = (
    <GoalEdit value={goal} dec label="Цель по весу" text={goal === null ? "задать цель" : `цель ${kg(goal)} кг`} min={20} max={400} allowEmpty
      bad="Цель по весу — от 20 до 400 кг" onSave={onGoal} say={say} />
  );
  return (
    <Plus title="Вес" what="вес" field="Вес, кг" dec min={20} max={400} start={now ? kg(now[1]) : ""} onSave={onRecord}>
      {now ? (
        <>
          <div className="bc-hero"><b className="bc-big">{kg(now[1])}</b><span className="muted">кг{isToday(now[0]) ? "" : ` · ${shortDay(now[0])}`}</span></div>
          <p className="bc-sub muted">{sub}{sub ? " · " : ""}{goalBtn}</p>
          {!oneDay && pts.length > 0 && <WeightLine pts={pts} bs={bs} goal={goal} />}
        </>
      ) : (
        <>
          <Empty>{oneDay ? "Веса за этот день нет" : "Веса нет — напишите Рине «вес 72,4» или нажмите «+»"}</Empty>
          <p className="bc-sub muted">{goalBtn}</p>
        </>
      )}
    </Plus>
  );
}

function StepsCard({ days, bs, shown, last, oneDay, goal, onGoal, onRecord, say }: {
  days: Map<string, number>; bs: StatBucket[]; shown: string[]; last: string; oneDay: boolean; goal: number;
  onGoal: (v: number) => void; onRecord: (v: number) => Promise<void>; say: Say;
}) {
  const today = todayKey();
  const now = days.has(last) ? ([last, days.get(last)!] as [string, number]) : lastDay(days);
  const bars = bs.map((b) => {
    const vals = b.days.map((d) => days.get(d)).filter((v): v is number => v !== undefined && v > 0);
    return { label: b.label, title: b.title, future: b.future, value: vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0 };
  });
  const goalBtn = (
    <GoalEdit value={goal} label="Цель по шагам" text={stepsText(goal)} min={1000} max={100000} bad="Цель по шагам — от 1 000 до 100 000" onSave={(v) => v !== null && onGoal(v)} say={say} />
  );
  const sub = stepsLine(days, shown, goal, today);
  return (
    <Plus title="Шаги" what="шаги" field="Шаги за сегодня" min={0} max={200000} start={days.has(today) ? String(days.get(today)) : ""} onSave={onRecord}>
      <div className="bc-hero">
        <b className="bc-big">{now ? stepsText(now[1]) : "—"}</b>
        <span className="muted">из {goalBtn}{now && !isToday(now[0]) ? ` · ${shortDay(now[0])}` : ""}</span>
      </div>
      {sub && <p className="bc-sub muted">{sub}</p>}
      {oneDay ? (
        now && <span className="day-goal bc-day-goal"><i style={{ width: `${Math.min(100, (now[1] / goal) * 100)}%`, background: "var(--green)" }} /></span>
      ) : bars.some((b) => b.value > 0)
        ? <Bars bars={bars} color="var(--green)" format={stepsText} goal={goal} aim height={128} />
        : <Empty>Шагов нет — подключите Быструю команду на айфоне или нажмите «+»</Empty>}
    </Plus>
  );
}

const isToday = (d: string) => d === todayKey();

/** Карточка с «+» в шапке: форма записи за сегодня раскрывается под числом (макет: .db-plus, .db-f). */
function Plus({ title, what, field, dec = false, min, max, start, onSave, children }: {
  title: string; what: string; field: string; dec?: boolean; min: number; max: number; start: string;
  onSave: (v: number) => Promise<void>; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [val, setVal] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const toggle = () => {
    if (!open) { setVal(start); setErr(""); }
    setOpen(!open);
  };
  const submit = async () => {
    const v = Number(val.replace(/\s/g, "").replace(",", "."));
    if (!val.trim() || !Number.isFinite(v) || v < min || v > max || (!dec && !Number.isInteger(v))) {
      setErr(dec ? `Проверьте число: от ${min} до ${max}` : `Проверьте число: целое, до ${stepsText(max)}`);
      return;
    }
    setBusy(true);
    try {
      await onSave(v);
      setOpen(false);
      btn.current?.focus();
    } catch (e) {
      setErr(failNote("Не записалось", e).text);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title={title} className="bc-card" action={
      <button ref={btn} type="button" className="bc-plus" aria-expanded={open} aria-label={open ? "Закрыть" : `Записать ${what}`} onClick={toggle}>+</button>
    }>
      {children}
      {open && (
        <form className="bc-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <label><span>{field}</span>
            <input autoFocus inputMode={dec ? "decimal" : "numeric"} value={val} onChange={(e) => { setVal(e.target.value); setErr(""); }}
              onFocus={(e) => e.currentTarget.select()} onKeyDown={(e) => e.key === "Escape" && (setOpen(false), btn.current?.focus())} />
          </label>
          <button type="submit" className="primary" disabled={busy}>Сохранить</button>
          <button type="button" className="ghost" onClick={() => { setOpen(false); btn.current?.focus(); }}>Отмена</button>
          {err && <p className="bc-err" role="alert">{err}</p>}
        </form>
      )}
    </Card>
  );
}

/** Цель с ✎: нажали — поле на месте подписи; Enter или уход с поля — сохранить, Esc — отменить. allowEmpty: пусто — убрать цель. */
function GoalEdit({ value, dec = false, label, text, min, max, bad, allowEmpty = false, onSave, say }: {
  value: number | null; dec?: boolean; label: string; text: string; min: number; max: number; bad: string; allowEmpty?: boolean;
  onSave: (v: number | null) => void; say: Say;
}) {
  const [edit, setEdit] = useState<string | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const done = useRef(false);
  const finish = (ok: boolean) => {
    if (done.current || edit === null) return;
    done.current = true;
    const raw = edit.replace(/\s/g, "").replace(",", ".");
    setEdit(null);
    setTimeout(() => btn.current?.focus());
    if (!ok) return;
    if (!raw) { if (allowEmpty && value !== null) onSave(null); return; }
    const v = Number(raw);
    if (!Number.isFinite(v) || v < min || v > max) { say({ text: bad, bad: true }); return; }
    const n = dec ? Math.round(v * 10) / 10 : Math.round(v);
    if (n !== value) onSave(n);
  };
  if (edit !== null) {
    return (
      <input className="bc-goal-in" autoFocus inputMode={dec ? "decimal" : "numeric"} aria-label={`${label}${allowEmpty ? " (пусто — без цели)" : ""}`}
        value={edit} onChange={(e) => setEdit(e.target.value)} onFocus={(e) => e.currentTarget.select()} onBlur={() => finish(true)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); finish(true); } else if (e.key === "Escape") finish(false); }} />
    );
  }
  return (
    <button ref={btn} type="button" className="bc-goal" aria-label={`${label}: ${text}. Изменить`}
      onClick={() => { done.current = false; setEdit(value === null ? "" : dec ? kg(value) : String(value)); }}>{text}</button>
  );
}

/** Ширина элемента (график рисуется в пикселях поля, чтобы подписи не растягивались). */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Линия веса: шкала не от нуля (body.ts weightScale), заливка под линией, пунктир цели с подписью справа, крайние значения
 *  подписаны, последняя точка крупная. Подсказка — наведение, касание и стрелки с клавиатуры. */
function WeightLine({ pts, bs, goal }: { pts: BodyPoint[]; bs: StatBucket[]; goal: number | null }) {
  const [ref, W] = useWidth();
  const [cur, setCur] = useState<number | null>(null);
  const H = 156, T = 18, B = 22, L = 34, R = goal !== null ? 66 : 16;
  const n = bs.length;
  const { lo, hi, ticks } = weightScale(pts.map((p) => p.value), goal);
  const X = (i: number) => L + (n <= 1 ? 0.5 : i / (n - 1)) * Math.max(10, W - L - R);
  const Y = (v: number) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const d = pts.map((p, k) => `${k ? "L" : "M"}${X(p.i).toFixed(1)} ${Y(p.value).toFixed(1)}`).join("");
  const axisDay = (b: StatBucket) => (b.days.length > 7 ? b.label : shortDay(b.days[0]));
  const axis = [...new Set([0, Math.floor((n - 1) / 2), n - 1])].map((i) => ({ i, text: axisDay(bs[i]) }));
  const first = pts[0], end = pts[pts.length - 1];
  const near = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const x = clientX - r.left;
    let best = 0;
    pts.forEach((p, k) => { if (Math.abs(X(p.i) - x) < Math.abs(X(pts[best].i) - x)) best = k; });
    setCur(best);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const k = cur === null ? pts.length - 1 : cur + (e.key === "ArrowRight" ? 1 : -1);
    setCur(Math.max(0, Math.min(pts.length - 1, k)));
  };
  const tip = cur !== null ? pts[cur] : null;
  return (
    <div ref={ref} className="bc-line" tabIndex={0} role="group"
      aria-label={`Вес: ${pts.length} ${pts.length === 1 ? "точка" : "точек"}, от ${kg(first.value)} до ${kg(end.value)} кг. Стрелки — по точкам`}
      onPointerMove={(e) => near(e.clientX)} onPointerDown={(e) => near(e.clientX)}
      onPointerLeave={(e) => e.pointerType === "mouse" && setCur(null)} onBlur={() => setCur(null)} onKeyDown={key}>
      {W > 0 && (
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true">
          {ticks.map((v) => (
            <g key={v}>
              <line className="bc-grid-l" x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} />
              <text className="bc-t" x={L - 6} y={Y(v) + 4} textAnchor="end">{v}</text>
            </g>
          ))}
          {axis.map((a) => <text key={a.i} className="bc-t" x={X(a.i)} y={H - 5} textAnchor={a.i === 0 ? "start" : a.i === n - 1 ? "end" : "middle"}>{a.text}</text>)}
          {goal !== null && (
            <>
              <line className="bc-goal-l" x1={L} x2={W - R} y1={Y(goal)} y2={Y(goal)} />
              <text className="bc-t" x={W - R + 6} y={Y(goal) + 4}>цель {kg(goal)}</text>
            </>
          )}
          {pts.length > 1 && <path className="bc-area" d={`${d}L${X(end.i)} ${Y(lo)}L${X(first.i)} ${Y(lo)}Z`} />}
          {pts.length > 1 && <path className="bc-path" pathLength={1} d={d} />}
          {pts.map((p, k) => k === pts.length - 1
            ? <circle key={k} className="bc-dot-last" cx={X(p.i)} cy={Y(p.value)} r={5} />
            : <circle key={k} className="bc-dot" cx={X(p.i)} cy={Y(p.value)} r={2.6} />)}
          {pts.length > 1 && <text className="bc-tv" x={X(first.i)} y={Y(first.value) - 9} textAnchor="start">{kg(first.value)}</text>}
          <text className="bc-tv" x={X(end.i)} y={Y(end.value) - 10} textAnchor={pts.length > 1 ? "middle" : "start"}>{kg(end.value)}</text>
          {tip && <line className="bc-guide" x1={X(tip.i)} x2={X(tip.i)} y1={6} y2={H - B} />}
        </svg>
      )}
      {tip && (
        <div className="chart-tip bc-tip" style={{ left: Math.max(70, Math.min(W - 70, X(tip.i))) }} aria-live="polite">
          <b>{kg(tip.value)} кг</b> · {tip.title}
        </div>
      )}
    </div>
  );
}
