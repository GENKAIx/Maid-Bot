import { Fragment, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { post } from "./api";
import { NoteBar, undoNote, useNote } from "./components";
import { shortDay } from "./format";
import { failNote } from "./notice";
import { useWidth } from "./screens/HabitMarkChart";

// Сон по часам суток — с сервера (GET /api/sleep, server/src/sleeptime.ts daySleep): у дня отрезки (ночь, дневной сон…),
// каждый — полоса на шкале от 18:00 вечера накануне до 18:00 дня записи; часы дня — сумма отрезков (07.12.2026).

/** Отрезок сна: запись «сон» (id) или только часы (metric); a, b — место на шкале 0..24 от 18:00, если время известно. */
export interface SleepSeg { id: number | null; metric?: number; text: string; hours: number; a?: number; b?: number }
export interface SleepDay { day: string; hours: number; segs: SleepSeg[] }

const START = 18; // шкала: 18:00 накануне → 18:00
const off = (h: number) => (h - START + 24) % 24;
const timed = (s: SleepSeg): s is SleepSeg & { a: number; b: number } => s.a !== undefined && s.b !== undefined;
/** Основная полоса дня — самая долгая со временем (по ней — среднее время отбоя и подъёма). */
export function mainSeg(d: SleepDay): (SleepSeg & { a: number; b: number }) | null {
  return d.segs.filter(timed).sort((x, y) => (y.b - y.a) - (x.b - x.a))[0] ?? null;
}
export const clock = (h: number) => {
  const v = ((h % 24) + 24) % 24;
  const m = Math.round((v % 1) * 60);
  return `${Math.floor(v) + (m === 60 ? 1 : 0)}:${String(m % 60).padStart(2, "0")}`;
};
export const hoursText = (h: number) => `${h.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} ч`;
/** «1:00 – 9:00» отрезка или его часы, если времени нет. */
export const segText = (s: SleepSeg) => (timed(s) ? `${clock(s.a + START)} – ${clock(s.b + START)}` : hoursText(s.hours));

/** Шкала сна всегда одна: 18:00 накануне → 18:00 (0..24), отметки через 3 ч. */
export const SLEEP_AXIS = { lo: 0, hi: 24, ticks: [0, 3, 6, 9, 12, 15, 18, 21, 24] };
/** Куски полосы на шкале 0..24: сон за правым краем (дневной 17:00–20:30, подъём после 18:00) продолжается с левого края той же
 *  строки — шкала не растягивается и не сжимается (08.12.2026, владелец: «то ужимается, то растягивается… пусть переносится и
 *  выходит слева»). Дольше суток — вся строка. */
export function segPieces(s: { a: number; b: number }): [number, number][] {
  const len = Math.min(24, s.b - s.a);
  const a = ((s.a % 24) + 24) % 24, b = a + len;
  return b <= 24 ? [[a, b]] : [[a, 24], [0, b - 24]];
}
/** Какие отметки шкалы подписать на дорожке шириной px: шаг 3 ч, если подписи помещаются, иначе 6 или 12 ч; края подписаны всегда,
 *  подпись ближе 52 px к краю убирается (крайние прижаты к краю и заходят внутрь) (на телефоне «18:00» и «0:00» слипались). Черты сетки — на всех отметках. */
export function scaleLabels(ax: { lo: number; hi: number }, px: number): number[] {
  const per = px / (ax.hi - ax.lo);
  const step = 3 * per >= 40 ? 3 : 6 * per >= 44 ? 6 : 12;
  const out = [ax.lo];
  for (let t = Math.ceil((ax.lo + 0.01) / step) * step; t < ax.hi; t += step) if ((t - ax.lo) * per >= 52 && (ax.hi - t) * per >= 52) out.push(t);
  return [...out, ax.hi];
}
/** Подпись полосы шириной px: хватает места — «17:00 – 20:30», уже — «17–20:30» («14–16»), ещё уже — без подписи (время — в подсказке
 *  строки). Место под подпись — по её длине: ~6,4 px на знак шрифта 11 px и поля по краям. */
export function segLabel(s: SleepSeg, px: number): string {
  if (!timed(s)) return "";
  const fits = (t: string) => px >= t.length * 6.4 + 12;
  const c = (h: number) => clock(h + START).replace(/:00$/, "");
  return [segText(s), `${c(s.a)}–${c(s.b)}`].find(fits) ?? "";
}

/** Среднее время отбоя и подъёма по основной полосе дня (по шкале от 18:00, чтобы 23:00 и 1:00 давали полночь). */
export function sleepAverages(days: SleepDay[]) {
  const spans = days.map(mainSeg).filter((s): s is SleepSeg & { a: number; b: number } => !!s);
  const avg = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  return spans.length ? { bed: clock(avg(spans.map((s) => s.a)) + START), wake: clock(avg(spans.map((s) => s.b)) + START) } : null;
}

/** Часы сна за период: среднее в сутки по дням с записью сна и какая это доля суток (24 ч), в процентах. */
export function sleepShare(days: SleepDay[]): { avg: number; pct: number; days: number } | null {
  const xs = days.filter((d) => d.hours > 0).map((d) => d.hours);
  if (!xs.length) return null;
  const avg = xs.reduce((s, x) => s + x, 0) / xs.length;
  return { avg, pct: Math.round((avg / 24) * 100), days: xs.length };
}

/** Шапка карточки «Часы сна»: «в среднем 7,8 ч в сутки» (доля суток — в своей карточке ниже, без повтора). */
export const hoursHead = (s: { avg: number }) => `в среднем ${hoursText(Math.round(s.avg * 10) / 10)} в сутки`;
/** Шапка карточки «Доля суток на сон»: «в среднем 33 % суток (7,8 ч) · по 21 дню с записью» (дни без записи в среднее не входят;
 *  часы рядом с процентом — 08.12.2026, владелец). */
export function shareHead(s: { avg: number; pct: number; days: number }): string {
  const n = s.days;
  return `в среднем ${s.pct} % суток (${hoursText(Math.round(s.avg * 10) / 10)}) · по ${n} ${n % 10 === 1 && n % 100 !== 11 ? "дню" : "дням"} с записью`;
}
/** Один день: одна строка вместо графиков. */
export const dayShareText = (s: { avg: number; pct: number }) => `Сон за день — ${hoursText(Math.round(s.avg * 10) / 10)}, это ${s.pct} % суток.`;
/** Точки графика «Доля суток на сон»: на столбик периода (день, неделя, месяц) — % суток от среднего сна в нём;
 *  нет записи или ещё не наступил — null (разрыв линии). */
export const sharePoints = (bars: { value: number; future?: boolean }[]) =>
  bars.map((b) => (b.future || !b.value ? null : Math.round((b.value / 24) * 1000) / 10));
/** Шкала оси %: от ближайшего деления под наименьшей точкой (с запасом, не ниже 0) до ближайшего над наибольшей — чтобы разница
 *  между днями была видна, а не сплющивалась у верха; шаг 10 (размах до 50 %) или 20. */
export function shareScale(min: number, max: number) {
  const step = max - min > 40 ? 20 : 10;
  const bottom = Math.max(0, Math.floor((min - 2) / step) * step);
  const top = Math.max(bottom + step, Math.ceil((max + 2) / step) * step);
  return { bottom, top, ticks: Array.from({ length: (top - bottom) / step + 1 }, (_, i) => bottom + i * step) };
}


const hhmm = (h: number) => clock(h).padStart(5, "0");
/** С чем открывается форма: время с полосы; отрезок без времени и новый на пустом дне — 23:00–07:00, ещё один сон в день — 14:00–16:00. */
export function sleepDraft(s: SleepSeg | null, more = false): { bed: string; wake: string } {
  if (s && timed(s)) return { bed: hhmm(s.a + START), wake: hhmm(s.b + START) };
  return more ? { bed: "14:00", wake: "16:00" } : { bed: "23:00", wake: "07:00" };
}

// Перетаскивание сна на другой день (POST /api/sleep/swap, 27.11.2026): мышью — сдвинуть больше чем на DRAG_PX, пальцем —
// подержать LONG_PRESS_MS (иначе палец прокручивает страницу). Отпустить на строке дня — перенос или обмен, мимо строк или Esc — отмена.
export const DRAG_PX = 6;
export const LONG_PRESS_MS = 300;
/** Палец сдвинулся до долгого нажатия больше этого — это прокрутка, не перетаскивание. */
export const TOUCH_SLOP_PX = 10;

/** Что с нажатием: ещё ждём, началось перетаскивание или это не оно (прокрутка пальцем). */
export function pressOutcome(p: { dx: number; dy: number; ms: number; touch: boolean }): "wait" | "drag" | "cancel" {
  const moved = Math.hypot(p.dx, p.dy);
  if (!p.touch) return moved >= DRAG_PX ? "drag" : "wait";
  if (moved >= TOUCH_SLOP_PX) return p.ms >= LONG_PRESS_MS ? "drag" : "cancel";
  return p.ms >= LONG_PRESS_MS ? "drag" : "wait";
}

/** Строка дня под указателем: и по высоте, и по ширине строки; мимо (в щели, сбоку над меню) — null. */
export function rowAt(x: number, y: number, rows: { day: string; top: number; bottom: number; left: number; right: number }[]): string | null {
  return rows.find((r) => y >= r.top && y < r.bottom && x >= r.left && x < r.right)?.day ?? null;
}

/** Строка после переноса: «Сон 8 ноя ⇄ 12 ноя» или «Сон перенесён на 12 ноя». */
export function sleepMoveText(from: string, to: string, swapped: boolean): string {
  return swapped ? `Сон ${shortDay(from)} ⇄ ${shortDay(to)}` : `Сон перенесён на ${shortDay(to)}`;
}

/** Тело POST /api/sleep и /api/sleep/swap для одного отрезка: запись «сон» (id) или только часы (metric). */
export const segRef = (s: SleepSeg) => (s.id !== null ? { id: s.id } : s.metric ? { metric: s.metric } : {});

/** Форма одного отрезка: «Лёг», «Встал», заметка. seg — исправить его, null — ещё один сон за день (add). */
function SegForm({ day, seg, more, onSaved, onCancel }: { day: string; seg: SleepSeg | null; more: boolean; onSaved: () => void; onCancel: () => void }) {
  const [draft, setDraft] = useState(() => ({ ...sleepDraft(seg, more), note: "" }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function send() {
    setBusy(true); setErr("");
    try {
      await post("/api/sleep", { day, bed: draft.bed, wake: draft.wake, note: draft.note, ...(seg ? segRef(seg) : { add: true }) });
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <form className="sleep-seg-form" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {seg?.text ? <p className="muted small">Сейчас записано: «{seg.text}» — заменится.</p> : null}
      <div className="row">
        <label>Лёг <input type="time" required value={draft.bed} onChange={(e) => setDraft({ ...draft, bed: e.target.value })} /></label>
        <label>Встал <input type="time" required value={draft.wake} onChange={(e) => setDraft({ ...draft, wake: e.target.value })} /></label>
        <input className="grow" placeholder={more ? "Заметка: дневной сон…" : "Заметка: просыпался ночью, снились кошмары…"} maxLength={300} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
      </div>
      <div className="row">
        <button type="submit" className="primary" disabled={busy}>Сохранить</button>
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>Отмена</button>
        {err && <span className="small err" role="alert">{err}</span>}
      </div>
    </form>
  );
}

/** Правка сна за день: отрезки списком — «Исправить» и «Удалить» у каждого, «+ Ещё сон» (дневной), «Удалить весь сон».
 *  Удаление — без вопроса: сервер отдаёт undo, шкала показывает плашку «Отменить». Не вышло — сон на месте, причина здесь же. */
function SleepEditor({ day, onDone }: { day: SleepDay; onDone: (saved: boolean, undo?: { id: number | null; text: string }) => void }) {
  const [form, setForm] = useState<SleepSeg | "new" | null>(day.segs.length ? null : "new");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function clear(seg: SleepSeg | null) {
    setBusy(true); setErr("");
    try {
      const r = await post<{ undo?: number | null }>("/api/sleep", { day: day.day, clear: true, ...(seg ? segRef(seg) : {}) });
      onDone(true, { id: r.undo ?? null, text: seg ? `Сон ${segText(seg)} за ${shortDay(day.day)} убран` : `Сон за ${shortDay(day.day)} убран` });
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <div className="sleep-edit">
      {day.segs.length > 0 && (
        <ul className="sleep-segs">
          {day.segs.map((s, i) => (
            <li key={s.id ?? `m${s.metric ?? i}`} className={form === s ? "on" : ""}>
              <b>{segText(s)}</b>
              {timed(s) && <span className="muted">{hoursText(s.hours)}</span>}
              {!timed(s) && <span className="muted">время не записано</span>}
              {s.text && <span className="muted small sleep-seg-text">«{s.text}»</span>}
              <span className="spacer" />
              <button type="button" className="ghost small" disabled={busy} onClick={() => setForm(form === s ? null : s)}>Исправить</button>
              <button type="button" className="ghost small" disabled={busy} onClick={() => void clear(s)}>Удалить</button>
            </li>
          ))}
        </ul>
      )}
      {form && <SegForm key={form === "new" ? "new" : form.id ?? form.metric} day={day.day} seg={form === "new" ? null : form} more={form === "new" && day.segs.length > 0}
        onSaved={() => onDone(true)} onCancel={() => (day.segs.length ? setForm(null) : onDone(false))} />}
      {!form && (
        <div className="row">
          <button type="button" disabled={busy} onClick={() => setForm("new")}>+ Ещё сон</button>
          {day.segs.length > 1 && <button type="button" className="ghost" disabled={busy} onClick={() => void clear(null)}>Удалить весь сон</button>}
          <button type="button" className="ghost" disabled={busy} onClick={() => onDone(false)}>Закрыть</button>
          {err && <span className="small err" role="alert">{err}</span>}
        </div>
      )}
    </div>
  );
}

type Drag = { from: string; seg: SleepSeg | null; label: string; y: number; dy: number; left: number; width: number; height: number; over: string | null };
type Press = { day: string; seg: SleepSeg | null; x: number; y: number; t: number; touch: boolean; id: number; timer: number };
/** onChanged — после правки сна (без него шкала только для просмотра). У дня может быть несколько полос (ночь и дневной сон).
 *  С onChanged полосу сна можно перетащить на другой день: схваченная полоса — только этот отрезок (добавится к сну того дня),
 *  строка без полосы — весь сон дня (перенос или обмен); «↩ Отменить». */
export function SleepTimeline({ days, onChanged }: { days: SleepDay[]; onChanged?: () => void }) {
  const [hover, setHover] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [drag, setDragState] = useState<Drag | null>(null);
  const [note, say] = useNote();
  const dragRef = useRef<Drag | null>(null);
  const press = useRef<Press | null>(null);
  const dragged = useRef(false); // перетаскивание кончилось — щелчок за ним не открывает правку
  const rowEls = useRef(new Map<string, HTMLDivElement>());
  const [scaleBox, trackW] = useWidth(600);
  const { lo, hi, ticks } = SLEEP_AXIS;
  const pos = (h: number) => `${((h - lo) / (hi - lo)) * 100}%`;
  const len = (h: number) => `${(h / (hi - lo)) * 100}%`;
  const setDrag = (d: Drag | null) => { dragRef.current = d; setDragState(d); };

  const undo = (id: number) => void undoNote(id, say, onChanged);
  function rows() {
    return [...rowEls.current].map(([day, el]) => { const r = el.getBoundingClientRect(); return { day, top: r.top, bottom: r.bottom, left: r.left, right: r.right }; });
  }
  function start(p: Press, y: number) {
    const el = rowEls.current.get(p.day);
    const sd = days.find((d) => d.day === p.day);
    const idx = p.seg && sd ? sd.segs.indexOf(p.seg) : -1;
    const bar = (idx >= 0 ? el?.querySelector<HTMLElement>(`[data-seg="${idx}"]`) : null)
      ?? el?.querySelector<HTMLElement>(".sleep-bar, .sleep-unknown") ?? el?.querySelector<HTMLElement>(".sleep-track");
    if (!bar) return;
    const r = bar.getBoundingClientRect();
    const label = p.seg ? segText(p.seg) : sd?.hours ? hoursText(sd.hours) : shortDay(p.day);
    setHover(null);
    setDrag({ from: p.day, seg: p.seg, label, y, dy: p.y - r.top, left: r.left, width: Math.max(r.width, 40), height: r.height, over: p.day });
  }
  function stopPress() {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  }
  function cancel() {
    stopPress();
    if (!dragRef.current) return;
    dragged.current = true; // сбрасывается следующим нажатием на шкалу: щелчок после касания приходит позже pointerup отдельной задачей
    setDrag(null);
  }
  async function drop() {
    const d = dragRef.current;
    cancel();
    if (!d || !d.over || d.over === d.from) return;
    try {
      const r = await post<{ swapped: boolean; undo: number }>("/api/sleep/swap", { from: d.from, to: d.over, ...(d.seg ? segRef(d.seg) : {}) });
      say({ text: sleepMoveText(d.from, d.over, r.swapped), undo: r.undo });
      onChanged?.();
    } catch (e) {
      say(failNote("Не получилось перенести", e));
    }
  }
  // Слушатели на окне берут свежие функции через ref (иначе замкнутся на первый рендер).
  const live = useRef({ start, cancel, drop, rows, stopPress });
  live.current = { start, cancel, drop, rows, stopPress };
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const p = press.current;
      if (!p || p.id !== e.pointerId) return;
      if (!dragRef.current) {
        const o = pressOutcome({ dx: e.clientX - p.x, dy: e.clientY - p.y, ms: Date.now() - p.t, touch: p.touch });
        if (o === "cancel") return live.current.stopPress();
        if (o === "wait") return;
        live.current.start(p, e.clientY);
        if (!dragRef.current) return;
      }
      setDrag({ ...dragRef.current!, y: e.clientY, over: rowAt(e.clientX, e.clientY, live.current.rows()) });
    };
    const up = (e: PointerEvent) => {
      if (press.current?.id !== e.pointerId) return;
      if (dragRef.current) void live.current.drop();
      else live.current.stopPress();
    };
    const lost = (e: PointerEvent) => { if (press.current?.id === e.pointerId) live.current.cancel(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && dragRef.current) { e.preventDefault(); live.current.cancel(); } };
    // Пальцем: пока тащим — страница не прокручивается.
    const touch = (e: TouchEvent) => { if (dragRef.current && e.cancelable) e.preventDefault(); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", lost);
    window.addEventListener("keydown", key);
    window.addEventListener("touchmove", touch, { passive: false });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", lost);
      window.removeEventListener("keydown", key);
      window.removeEventListener("touchmove", touch);
      live.current.stopPress();
    };
  }, []);

  return (
    <div className={`sleep${drag ? " dragging" : ""}`} onPointerDownCapture={() => { dragged.current = false; }}>
      <div className="sleep-row sleep-head">
        <span />
        <div className="sleep-scale" ref={scaleBox}>
          {scaleLabels({ lo, hi }, trackW).map((t) => <span key={t} style={{ left: pos(t) }}>{clock(t + START)}</span>)}
        </div>
        <span />
      </div>
      {days.map((d, i) => {
        const bars = d.segs.filter(timed);
        const loose = d.segs.filter((s) => !timed(s) && s.hours > 0);
        const looseH = loose.reduce((t, s) => t + s.hours, 0);
        const tip = d.hours
          ? `${shortDay(d.day)}: ${d.segs.filter((s) => s.hours).map((s) => (timed(s) ? segText(s) : `${hoursText(s.hours)} без времени`)).join(", ")} · всего ${hoursText(d.hours)}`
          : `${shortDay(d.day)}: нет записи`;
        const toggle = () => setOpen(open === d.day ? null : d.day);
        const movable = !!onChanged && d.segs.length > 0;
        const edit = onChanged ? {
          role: "button", tabIndex: 0,
          onClick: () => { if (!dragged.current) toggle(); },
          onKeyDown: (e: { key: string }) => e.key === "Enter" && toggle(),
        } : {};
        const grab = movable ? {
          onPointerDown: (e: React.PointerEvent) => {
            if (dragRef.current || (e.pointerType === "mouse" && e.button !== 0)) return;
            stopPress();
            // Схватили полосу — переносится этот отрезок; строку мимо полос — весь сон дня (если отрезок один — он и есть весь сон).
            const at = (e.target as HTMLElement).closest<HTMLElement>("[data-seg]")?.dataset.seg;
            const seg = at !== undefined ? d.segs[Number(at)] ?? null : null;
            const p: Press = { day: d.day, seg: d.segs.length > 1 ? seg : null, x: e.clientX, y: e.clientY, t: Date.now(), touch: e.pointerType === "touch", id: e.pointerId, timer: 0 };
            if (p.touch) p.timer = window.setTimeout(() => { if (press.current === p && !dragRef.current) live.current.start(p, p.y); }, LONG_PRESS_MS);
            press.current = p;
          },
          onContextMenu: (e: React.MouseEvent) => { if (press.current || dragRef.current) e.preventDefault(); },
        } : {};
        const cls = [
          "sleep-row",
          !drag && (hover === d.day || open === d.day) ? "on" : "",
          onChanged ? "editable" : "",
          movable ? "movable" : "",
          drag?.from === d.day && !drag.seg ? "drag-from" : "",
          drag && drag.over === d.day && drag.from !== d.day ? "drop" : "",
        ].filter(Boolean).join(" ");
        return (
          <Fragment key={d.day}>
          <div
            ref={(el) => { if (el) rowEls.current.set(d.day, el); else rowEls.current.delete(d.day); }}
            className={cls} onMouseEnter={() => setHover(d.day)} onMouseLeave={() => setHover(null)}
            title={onChanged ? `${tip} · щёлкните, чтобы исправить или добавить сон${movable ? ", перетащите полосу на другой день" : ""}` : tip} {...edit} {...grab}
          >
            <span className="sleep-day">{shortDay(d.day)}</span>
            <div className="sleep-track">
              <i className="sleep-night" style={{ left: pos(off(22)), width: len(9) }} />
              {ticks.slice(1, -1).map((t) => <i key={t} className="sleep-tick" style={{ left: pos(t) }} />)}
              {bars.flatMap((s) => {
                // Сон за краем — два куска: до правого края и с левого; подпись — на более широком, срез у края — прямой.
                const parts = segPieces(s);
                const wide = parts.reduce((w, p, k) => (p[1] - p[0] > parts[w][1] - parts[w][0] ? k : w), 0);
                return parts.map(([a, b], k) => (
                  <div key={`${s.id ?? `m${s.metric}`}-${k}`} data-seg={d.segs.indexOf(s)}
                    className={`sleep-bar${drag?.from === d.day && drag.seg === s ? " drag-seg" : ""}${parts.length > 1 ? (k === 0 ? " cut-r" : " cut-l") : ""}`}
                    style={{ left: pos(a), width: len(b - a), animationDelay: `${i * 25}ms` }}>
                    {k === wide && ((t) => t && <span>{t}</span>)(segLabel(s, ((b - a) / (hi - lo)) * trackW))}
                  </div>
                ));
              })}
              {!bars.length && d.hours ? <div className="sleep-unknown" data-seg={d.segs.indexOf(loose[0])}>{hoursText(d.hours)} — время не записано</div> : null}
              {bars.length > 0 && looseH > 0 ? <div className="sleep-extra" data-seg={d.segs.indexOf(loose[0])}>+{hoursText(looseH)}<span> без времени</span></div> : null}
            </div>
            <span className="sleep-hours">{d.hours ? hoursText(d.hours) : "—"}</span>
          </div>
          {open === d.day && onChanged && <SleepEditor day={d} onDone={(saved, undone) => {
            setOpen(null);
            if (!saved) return;
            if (undone) say({ text: undone.text, undo: undone.id ?? undefined });
            onChanged();
          }} />}
          </Fragment>
        );
      })}
      {/* Призрак — в body: у карточки после появления остаётся transform, и position: fixed внутри неё считался бы от карточки. */}
      {drag && createPortal(
        <div className="sleep-ghost" aria-hidden style={{ top: drag.y - drag.dy, left: drag.left, width: drag.width, height: drag.height }}>
          <span>{drag.label}</span>
        </div>,
        document.body,
      )}
      {/* Плашка — под строками и прилипает к низу экрана: после переноса нижнего дня «↩ Отменить» видно и на телефоне. */}
      {note && <NoteBar note={note} className="sleep-note" onUndo={undo} onClose={() => say(null)} />}
      <p className="muted small sleep-legend"><i className="sleep-night-dot" /> 22:00–7:00 — ночное время{onChanged ? " · щёлкните по дню, чтобы записать, исправить или добавить ещё сон (днём), перетащите полосу на другой день — перенести" : ""}</p>
    </div>
  );
}
