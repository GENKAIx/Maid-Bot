import { type CSSProperties, type PointerEvent as ReactPointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { get, post } from "../api";
import { Segment } from "../charts";
import { Card, Empty, LoadError, NoteBar, Spinner, undoNote, useNote } from "../components";
import { salute } from "../fireworks";
import { WEEKDAYS, plainReply, shortDay, todayKey } from "../format";
import { failNote } from "../notice";
import { navigate } from "../router";
import { cellFill, cellKind, clickMark, daysText, everyText, fireTier, monthTally, perDayText, scheduleFrom, timesText } from "../habitpanel";
import { RANGES, RANGE_KEY, type HabitRange, monthStarts, parseRange, rangeQuery, rangeTitle, rangeWord, stepEnd } from "../habitperiod";
import { groupCellTitle, groupColor, groupFromSearch, groupSub, groupTally, memberSub, readFold, saveFold, splitByGroup, toggleFold } from "../habitgroup";
import { cellTitle, daysBetween, finishEffects, habitPlace } from "../habitview";
import type { HabitGroupCell, HabitGroupRow, HabitMarkReply, HabitMonth } from "../types";
import { HabitEditSheet } from "./HabitEdit";
import { HabitGroupSheet } from "./HabitGroupEdit";
import { GroupIcon } from "../GroupIcon";
import { HabitStatsPanel } from "./HabitStats";

// Привычки (27.11.2026 — макет «Привычки: месяц сеткой», цвета — зелёный и красный с 28.11.2026, в сделанных клетках ✓): сетка месяца (строка — привычка, столбец — день),
// у клетки три состояния — сделано (залита), пропуск (штриховка), отмечено не всё (×N: заполнена снизу, «5/8»). Щелчок отмечает
// (обычная: сделал → пропуск → сделал; ×N: всегда +1 — пропуск только кнопкой в панели), правый клик или долгое нажатие — минус
// одна отметка.
// Название раскрывает привычку строкой под ней (одна за раз, HabitStats.tsx): отметка за сегодня, 🔔 время и «раз в день»,
// 🏁 Завершить, «Во сколько отмечали» и остальные блоки. Адрес «/habits?h=12» (из виджета на ПК) — привычка раскрыта сразу,
// строка подсвечена волной. «🏁 Завершить» уносит привычку в «Историю привычек» (/habits/history, ссылка внизу) с салютом
// (fireworks.ts) и «↩ Отменить»; «Удалить» — в корзину на 14 дней, тоже с «↩ Отменить». Период сетки (05.12.2026) — «Месяц ·
// 3 месяца · Год · Всё» (habitperiod.ts): длинное окно прокручивается вбок внутри таблицы, итоги — за всё окно до сегодня.
// Группы привычек (09.12.2026, шаг 60; habitgroup.ts): строка группы — стрелка (сворачивает её привычки, браузер помнит), точка
// цвета, название, подпись «сегодня 2 из 4 · серия 12 · по будням», кнопка настройки (лист «Группа», HabitGroupEdit.tsx), клетки
// дней группы и итог; под ней её привычки с отступом и линией цвета, ниже — «Без группы». «+ Группа» — рядом с «+ Привычка».
// Адрес «/habits?g=7» (виджет: «Изменить…» у строки группы) сразу открывает лист этой группы. Групп нет — сетка прежняя.

const WEEK_SHORT = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"];
/** Срок привычки с концом: «день 3 из 7 · до 18 ноя»; ещё не началась — «с …». Бессрочная — пусто. Закончившиеся в сетку
 *  не приходят — они в «Истории привычек». */
function spanText(h: { start_date: string; end_date: string | null }, today: string): string {
  if (!h.end_date) return "";
  if (today < h.start_date) return `с ${shortDay(h.start_date)} до ${shortDay(h.end_date)}`;
  return `день ${daysBetween(h.start_date, today) + 1} из ${daysBetween(h.start_date, h.end_date) + 1} · до ${shortDay(h.end_date)}`;
}
/** Расписание словами: «каждый день», «по будням», «по выходным», «пн, ср, пт»; не видно по месяцу — пусто. */
function scheduleWords(days: string | null): string {
  if (!days) return "";
  if (days === "1234567") return "каждый день";
  if (days === "12345") return "по будням";
  if (days === "67") return "по выходным";
  return days.split("").map((c) => WEEK_SHORT[Number(c) - 1]).join(", ");
}
const HINT = "Наведите или коснитесь клетки, чтобы увидеть день. Щелчок отмечает (у ×N — ещё одна отметка), правый клик или долгое нажатие убирает последнюю.";
/** Период сетки — запоминается в браузере. */
const readRange = () => { try { return parseRange(localStorage.getItem(RANGE_KEY)); } catch { return "month" as const; } };
const saveRange = (v: HabitRange) => { try { localStorage.setItem(RANGE_KEY, v); } catch { /* браузер не даёт хранить — не страшно */ } };
type Row = HabitMonth["habits"][number];
type Day = Row["days"][number];
/** Привычка из адреса «?h=12» — какую раскрыть и подсветить; нет или мусор — null. */
export function habitFromSearch(search: string): number | null {
  const m = /^\d{1,9}$/.exec(new URLSearchParams(search).get("h") ?? "");
  return m ? Number(m[0]) : null;
}
/** Число в клетке: 35, 1,2к — чтобы влезло в квадрат. */
export const shortNum = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1).replace(".", ",")}к` : String(Math.round(v * 10) / 10).replace(".", ","));
/** Полное число для итогов: 1 542, 2,5. */
export const fullNum = (v: number) => (Math.round(v * 10) / 10).toLocaleString("ru-RU");
/** Итог окна по числам из слов человека («прочитал 35 страниц») — в единице последнего числа; чисел нет — null. */
function monthAmount(days: Day[]): { sum: number; unit: string } | null {
  const withNum = days.filter((x) => x.amount != null);
  if (!withNum.length) return null;
  const unit = withNum.at(-1)!.unit ?? "";
  return { sum: withNum.filter((x) => (x.unit ?? "") === unit).reduce((a, x) => a + (x.amount ?? 0), 0), unit };
}
/** Ближайший предок, который прокручивается по вертикали (у приложения это не всегда окно). */
function scroller(el: HTMLElement | null): HTMLElement | Window {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === "auto" || o === "scroll") && p.scrollHeight > p.clientHeight) return p;
  }
  return window;
}
/** Строка-подсказка над сеткой со своим состоянием: наведение на клетку не перерисовывает всю сетку и раскрытую панель. */
function InfoLine({ api }: { api: { current: (t: string) => void } }) {
  const [text, setText] = useState("");
  useEffect(() => { api.current = setText; return () => { api.current = () => {}; }; }, [api]);
  return <p className="hg-info" aria-live="polite">{text || HINT}</p>;
}
const FIRE = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5c.8 3.6 5.5 5.8 5.5 11a5.5 5.5 0 0 1-11 0c0-2.4 1.1-4 2.4-5.3.2 1.7 1 2.8 2.2 3.3-.1-3.4.9-6.2.9-9z" /></svg>;

export function Habits({ month, version, onChanged }: { month?: string; version: number; onChanged: () => void }) {
  const today = todayKey();
  const now = today.slice(0, 7);
  // Последний месяц окна из адреса «/habits/2026-11»; чужое («history») — текущий.
  const current = month && /^\d{4}-\d{2}$/.test(month) ? month : now;
  const [range, setRange] = useState<HabitRange>(readRange);
  const [data, setData] = useState<HabitMonth | null>(null);
  const [error, setError] = useState("");
  const [again, setAgain] = useState(0);
  // Окно «Изменить привычку» (решение 61): id привычки, -1 — новая («+ Привычка»), null — закрыто.
  const [editing, setEditing] = useState<number | null>(null);
  const [stats, setStats] = useState<number | null>(null);
  const [flash, setFlash] = useState<number | null>(null);
  // Лист «Группа»: id группы, -1 — новая («+ Группа»), null — закрыт. fold — свёрнутые группы (помнит браузер).
  const [groupEdit, setGroupEdit] = useState<number | null>(null);
  const [fold, setFold] = useState<Set<number>>(() => readFold());
  const [flashGroup, setFlashGroup] = useState<number | null>(null);
  const wantGroup = useRef(groupFromSearch(location.search));
  const info = useRef<(t: string) => void>(() => {});
  const setInfo = (t: string) => info.current(t);
  const want = useRef(habitFromSearch(location.search));
  // «?edit=1» (виджет: правый щелчок → «Изменить…») — сразу открыть окно «Изменить привычку».
  const wantEdit = useRef(new URLSearchParams(location.search).get("edit") === "1");
  // Плашка над сеткой (NoteBar, прилипает к верху): итог с «↩ Отменить» гаснет через 8 с, сбой висит до крестика.
  const [note, say] = useNote();
  const [busy, setBusy] = useState<number | null>(null);
  const [bump, setBump] = useState<string | null>(null);
  // Долгое нажатие пальцем — минус одна отметка; следующий за ним щелчок не считается.
  const press = useRef(0);
  const pressedAt = useRef(0);
  // Раскрыли другую привычку — строка, по которой щёлкнули, остаётся на месте экрана (прежняя панель над ней сворачивается).
  const keep = useRef<{ id: number; top: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  // Для какого окна («период:месяц») сетку уже прокрутили к сегодня — новое окно прокручивается снова.
  const seenToday = useRef("");
  useEffect(() => () => clearTimeout(press.current), []);

  useEffect(() => {
    let alive = true;
    get<HabitMonth>(rangeQuery(range, current, now)).then((d) => { if (alive) { setData(d); setError(""); } }).catch((e) => alive && setError((e as Error).message));
    return () => { alive = false; };
  }, [range, current, now, version, again]);

  // Щелчок: обычная — пусто → сделал → пропуск → сделал …; ×N — всегда ещё одна отметка (clickMark).
  // minus — правый клик или долгое нажатие: снять последнюю отметку (или пропуск). Сервер не даёт отметить удалённую, завершённую
  // и день до начала — показываем его ответ.
  function mark(h: Row, x: Day, minus = false) {
    return send(h, minus ? { step: -1, day: x.day } : { ...clickMark({ status: x.status, need: x.need ?? h.per_day }), day: x.day });
  }
  /** Отметка с явным телом (кнопки панели: «Сделано», «Пропуск», +1 — без угадывания по щелчку). */
  async function send(h: Row, body: { status: "done" | "skipped"; day: string } | { step: 1 | -1; day: string }) {
    try {
      const r = await post<HabitMarkReply>(`/api/habits/${h.id}/mark`, body);
      setInfo(plainReply(r.text));
      // ×N: норма набрана этой отметкой — клетка «вздрагивает» (hg-bump в styles.css).
      if ("step" in body && body.step === 1 && r.need > 1 && r.status === "done" && r.count >= r.need) {
        setBump(`${h.id}:${body.day}`);
        window.setTimeout(() => setBump(null), 700);
      }
      onChanged();
    } catch (e) {
      say(failNote("Не отметилось", e));
    }
  }
  function longPress(e: ReactPointerEvent<HTMLButtonElement>, h: Row, x: Day) {
    clearTimeout(press.current);
    if (e.pointerType === "mouse") return;
    press.current = window.setTimeout(() => { pressedAt.current = Date.now(); mark(h, x, true); }, 550);
  }
  const endPress = () => clearTimeout(press.current);

  // «🏁 Завершить» и «Удалить» — без вопроса, но с «↩ Отменить» (сервер пишет правку в журнал отмены). Завершили кнопкой —
  // салют от неё (fireworks.ts; без движения — без частиц); кончившиеся по сроку уходят в историю тихо.
  async function edit(h: { id: number; title: string }, body: { finish: true } | { status: "stopped" }, from?: Element | null) {
    if (busy !== null) return;
    setBusy(h.id);
    try {
      const r = await post<{ undo: number | null }>(`/api/habits/${h.id}`, body);
      const fx = finishEffects("finish" in body ? "finish" : "delete", h.title, r);
      if (fx.salute) salute(from);
      if (stats === h.id) setStats(null);
      if (editing === h.id) setEditing(null);
      say({ text: fx.text, ...(fx.undo ? { undo: fx.undo } : {}) });
      onChanged();
    } catch (e) {
      say(failNote("Не получилось", e));
    } finally {
      setBusy(null);
    }
  }
  /** Сменили период — окно снова кончается текущим месяцем (иначе «Год» с /habits/2026-11 не покажет сегодня). */
  function pickRange(v: HabitRange) {
    setRange(v);
    saveRange(v);
    navigate("/habits");
  }
  /** Раскрыть привычку (одна за раз) или свернуть (null). */
  function expand(id: number | null, from?: HTMLElement) {
    if (id !== null && from) keep.current = { id, top: from.getBoundingClientRect().top };
    if (id !== stats) setEditing(null);
    setStats(id);
  }
  useLayoutEffect(() => {
    const k = keep.current;
    keep.current = null;
    if (!k || stats !== k.id) return;
    const row = document.querySelector<HTMLElement>(`[data-habit-row="${k.id}"]`);
    if (!row) return;
    const dy = row.getBoundingClientRect().top - k.top;
    if (Math.abs(dy) > 1) scroller(row).scrollBy(0, dy);
  }, [stats]);
  // Esc сворачивает раскрытую привычку и возвращает фокус на её название.
  useEffect(() => {
    if (stats === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const id = stats;
      setStats(null);
      setEditing(null);
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-habit-row="${id}"]`)?.focus());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stats]);
  // Сетка шире экрана (телефон, длинный период) — открыть её на сегодняшнем дне (раз на окно).
  useLayoutEffect(() => {
    const el = wrap.current;
    const key = `${range}:${current}`;
    if (!el || seenToday.current === key || el.scrollWidth <= el.clientWidth) return;
    const td = el.querySelector<HTMLElement>(".hg-day.today");
    const nm = el.querySelector<HTMLElement>(".hg-corner");
    if (!td) return;
    seenToday.current = key;
    el.scrollLeft += td.getBoundingClientRect().left - el.getBoundingClientRect().left - (nm?.offsetWidth ?? 150) - 24 * 4;
  }, [data]);

  // Пришли из виджета по «?h=12»: раскрыть привычку, прокрутить к строке и подсветить её; адрес — снова чистый «/habits».
  // Завершённая — в «Историю привычек» на неё (/habits/history?h=12: там раскрывается её статистика).
  useEffect(() => {
    const id = want.current;
    if (!data || id == null) return;
    want.current = null;
    history.replaceState(null, "", location.pathname);
    const place = habitPlace(data, id);
    if (place === "finished") {
      navigate(`/habits/history?h=${id}`, true);
      return;
    }
    if (place !== "grid") return;
    setStats(id);
    setFlash(id);
    if (wantEdit.current) setEditing(id);
    wantEdit.current = false;
    requestAnimationFrame(() => document.querySelector(`[data-habit-row="${id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }));
    const t = setTimeout(() => setFlash(null), 2600);
    return () => clearTimeout(t);
  }, [data]);

  // Пришли из виджета по «?g=7» («Изменить…» у строки группы): открыть лист группы, прокрутить к её строке; адрес — снова чистый.
  useEffect(() => {
    const id = wantGroup.current;
    if (!data || id == null) return;
    wantGroup.current = null;
    history.replaceState(null, "", location.pathname);
    if (!data.groups?.some((g) => g.id === id)) return;
    setGroupEdit(id);
    setFlashGroup(id);
    requestAnimationFrame(() => document.querySelector(`[data-group-row="${id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }));
    const t = setTimeout(() => setFlashGroup(null), 2600);
    return () => clearTimeout(t);
  }, [data]);
  const flipGroup = (id: number) => setFold((f) => { const next = toggleFold(f, id); saveFold(next); return next; });

  const go = (m: string) => navigate(m === now ? "/habits" : `/habits/${m}`);
  const retry = () => { setError(""); setAgain((n) => n + 1); };
  // Шапка — ‹ ›, заголовок и период: видна и при сбое, чтобы с неудачного окна можно было уйти.
  const head = (
    <>
      <div className="day-nav">
        {range !== "all" && <button className="ghost" onClick={() => go(stepEnd(range, current, -1, now))} aria-label={range === "month" ? "Прошлый месяц" : "Раньше"}>‹</button>}
        <h2 className="screen-title">{rangeTitle(range, current)}</h2>
        {range !== "all" && <button className="ghost" onClick={() => go(stepEnd(range, current, 1, now))} aria-label={range === "month" ? "Следующий месяц" : "Позже"}>›</button>}
      </div>
      <div className="hg-range">
        <Segment value={range} options={RANGES} onChange={pickRange} />
      </div>
    </>
  );
  if (error) return <div className="screen habits">{head}<LoadError error={error} onRetry={retry} /></div>;
  if (!data) return <Spinner />;

  const groups: HabitGroupRow[] = data.groups ?? [];
  const split = splitByGroup(data.habits, groups);
  const days = data.habits[0]?.days.map((d) => d.day) ?? groups[0]?.cells.map((c) => c.day) ?? [];
  const doneToday = data.today.filter((t) => t.status === "done").length;
  const all = data.habits.reduce((n, h) => { const t = monthTally(h.days, today); return { done: n.done + t.done, due: n.due + t.due }; }, { done: 0, due: 0 });
  // В окне есть сегодня — «до сегодня выполнено», «Сегодня сделано», отметка за сегодня в панели.
  const isNow = days.includes(today);
  const word = rangeWord(range);
  const starts = monthStarts(days);
  const long = days.length > 31;
  // Колонки: на ПК клетки месяца тянутся, длинного окна — по 22 px (таблица прокручивается вбок); на телефоне (styles.css,
  // до 720 px) — по 24 px, сегодня шире (40 px), чтобы попадать пальцем.
  const cols = {
    "--hg-wide": `minmax(170px, 240px) repeat(${days.length}, ${long ? "22px" : "minmax(18px, 1fr)"}) 64px`,
    "--hg-narrow": `150px ${days.map((d) => (d === today ? "40px" : "24px")).join(" ")} 56px`,
  } as CSSProperties;

  return (
    <div className="screen habits">
      {head}

      <div className="hg-sum">
        {isNow && data.today.length > 0 && <span>Сегодня сделано <b>{doneToday} из {data.today.length}</b></span>}
        <button className="ghost hg-add" onClick={() => setGroupEdit(-1)} title="Новая группа привычек: общее название и цвет, одно письмо вместо нескольких вопросов, общие дни и пауза">+ Группа</button>
        <button className="ghost hg-add hg-add2" onClick={() => setEditing(-1)} title="Новая привычка: название, дни или цикл «через день», срок, напоминания. Можно и словами горничной: «каждый день в 8:00 зарядка»">+ Привычка</button>
      </div>

      {note && <NoteBar note={note} className="hg-note note-stick-top" onUndo={(id) => void undoNote(id, say, onChanged)} onClose={() => say(null)} />}

      {data.habits.length === 0 && groups.length === 0 ? (
        <Card className="reveal"><Empty>{data.finished?.length ? "Идущих привычек нет — завершённые в «Истории привычек» внизу." : "Привычек пока нет."} Напишите, например: «каждый будний день в 7:30 зарядка до конца года»</Empty></Card>
      ) : (
        <Card className="reveal wide hg-card">
          <div className="hg-head">
            <p className="hg-month">
              <b>{rangeTitle(range, current)}</b>
              {all.due > 0 && <span className="muted"> · {isNow ? "до сегодня выполнено" : "выполнено"} <b className="num">{Math.round((all.done / all.due) * 100)} %</b></span>}
            </p>
            <ul className="hg-leg" aria-label="Обозначения">
              <li><i className="hg-cell" data-s="done"><b className="hg-ok">✓</b></i>сделано</li>
              <li><i className="hg-cell" data-s="skip" />пропуск</li>
              <li><i className="hg-cell" data-s="part"><i className="hg-fill" style={{ height: "50%" }} /></i>отмечено не всё</li>
              <li><i className="hg-cell" data-s="rest" />не по расписанию</li>
            </ul>
          </div>
          <InfoLine api={info} />
          <div className="hg-wrap" ref={wrap}>
            <div className="habit-grid" style={cols}>
              <span className="hg-corner">Привычка</span>
              {days.map((d) => {
                const wd = WEEK_SHORT[(new Date(d).getDay() + 6) % 7];
                // Окно длиннее месяца: с начала месяца вместо дня недели — его имя и черта слева.
                const mon = starts.get(d);
                return (
                  <span key={d} className={`hg-day ${d === today ? "today" : ""} ${wd === "сб" || wd === "вс" ? "weekend" : ""} ${mon ? "hg-m1" : ""}`} title={`${WEEKDAYS[(new Date(d).getDay() + 6) % 7]}, ${shortDay(d)}`}>
                    {mon ? <i className="hg-mon">{mon}</i> : <i>{wd}</i>}{Number(d.slice(-2))}
                  </span>
                );
              })}
              <span className="hg-day hg-tot-h">Итог</span>
              {(() => {
              const habitRow = (h: Row, g?: HabitGroupRow) => {
                const per = h.per_day ?? 1;
                const tally = monthTally(h.days, today);
                const fire = data.today.find((t) => t.habit.id === h.id)?.streak ?? 0;
                const ask = data.ask ?? { first: "12:00", last: "23:00" };
                const shown = h.times.length ? h.times : [ask.first];
                const span = spanText(h, today);
                const much = monthAmount(h.days);
                const sub = [g ? memberSub(h, g) : "", perDayText(per), span, much ? `${word} ${fullNum(much.sum)}${much.unit && ` ${much.unit}`}` : ""].filter(Boolean);
                // Строки расписания в ответе нет (days — клетки окна): берём по клеткам срока.
                const schedule = scheduleFrom(h.days.filter((x) => x.day >= h.start_date && (!h.end_date || x.day <= h.end_date)));
                // Цикл «через день» — словами цикла: по клеткам месяца он выглядит как случайные дни недели.
                const words = (h.every ?? 1) > 1 ? everyText(h.every!) : scheduleWords(schedule);
                const tx = isNow ? h.days.find((x) => x.day === today) : undefined;
                const opened = stats === h.id;
                return [
                  <button
                    key={`t${h.id}`} type="button" className={`hg-title ${g ? "hg-in" : ""} ${flash === h.id ? "hg-flash" : ""}`} data-habit-row={h.id} data-t={fireTier(fire)}
                    style={g ? ({ "--gc": groupColor(g.color) } as CSSProperties) : undefined}
                    aria-expanded={opened} aria-controls={opened ? `hp-${h.id}` : undefined} onClick={(e) => expand(opened ? null : h.id, e.currentTarget)}
                    aria-label={`${h.title}${per > 1 ? `, ${timesText(per)} в день` : ""}. Серия ${daysText(fire)}, ${word} ${tally.done} из ${tally.due}. ${opened ? "Свернуть" : "Показать подробности"}`}
                  >
                    <svg className="hg-ar" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
                    <span className="hg-nt">
                      <span className="hg-tl"><b title={h.title}>{h.title}</b>{per > 1 && <span className="hg-x" aria-hidden="true">×{per}</span>}</span>
                      <small title={sub.join(" · ")}><span className="hg-fr">{FIRE}{daysText(fire)}</span>{sub.map((x) => ` · ${x}`).join("")}</small>
                    </span>
                  </button>,
                  ...h.days.map((x, k) => {
                    const one = { ...x, need: x.need ?? per };
                    const kind = cellKind(one, today, h.start_date);
                    const label = kind === "part" ? `${x.count}/${one.need}` : kind === "done" && x.amount != null ? shortNum(x.amount) : "";
                    const title = cellTitle(one);
                    // Сегодня — что сделает нажатие (как в макете): у ×N — ещё отметка, у обычной — отметить или сменить отметку.
                    const now = x.day === today ? `Сегодня. ${title}. Нажмите, чтобы ${per > 1 ? "добавить отметку" : x.status ? "сменить отметку" : "отметить"}` : title;
                    return (
                      <button
                        key={`${h.id}-${x.day}`} type="button" data-s={kind}
                        style={flash === h.id ? { animationDelay: `${Math.min(k, 40) * 22}ms` } : undefined}
                        className={`hg-cell ${flash === h.id ? "hg-flash" : ""} ${x.day === today ? "today" : ""} ${kind === "part" ? "pt" : ""} ${bump === `${h.id}:${x.day}` ? "pt-full" : ""}`}
                        disabled={x.day > today || x.day < h.start_date}
                        onClick={() => { if (Date.now() - pressedAt.current > 800) mark(h, x); }}
                        onContextMenu={(e) => { e.preventDefault(); endPress(); if (Date.now() - pressedAt.current < 1000) return; pressedAt.current = Date.now(); mark(h, x, true); }}
                        onPointerDown={(e) => longPress(e, h, x)} onPointerUp={endPress} onPointerLeave={endPress} onPointerCancel={endPress}
                        onMouseEnter={() => setInfo(`${h.title} · ${title}`)} onFocus={() => setInfo(`${h.title} · ${title}`)}
                        title={title} aria-label={`${h.title} · ${now}`}
                      >
                        {per > 1 && <i className="hg-fill" style={{ height: `${cellFill(one) * 100}%` }} />}
                        {label ? <em>{label}</em> : kind === "done" && <b className="hg-ok" aria-hidden="true">✓</b>}
                      </button>
                    );
                  }),
                  <span key={`n${h.id}`} className="hg-tot"><b>{tally.done}</b> из {tally.due}</span>,
                  ...(opened ? [
                    <HabitStatsPanel
                      key={`s${h.id}`} id={h.id} version={version} habit={{ days: schedule, per_day: per, count: tx?.count ?? 0 }} onChanged={onChanged}
                      head={
                        <>
                          <div className="hp-top">
                            <p className="hp-subl">
                              <b>{h.title}</b>{words && ` · ${words}`}{per > 1 && ` · ${timesText(per)} в день`}
                              {" · "}{h.quiet ? "без напоминаний" : `${shown.length > 1 ? "напоминания" : "напоминание"} в ${shown.join(", ")}`}
                              {span && ` · ${span}`}
                            </p>
                            <div className="hp-acts">
                              {tx && today >= h.start_date && (per > 1 ? (
                                <span className="hp-step" role="group" aria-label="Отметки за сегодня">
                                  <button disabled={!tx.count && tx.status !== "skipped"} onClick={() => mark(h, tx, true)} aria-label="Убрать последнюю отметку">−1</button>
                                  <span className="hp-cnt" aria-live="polite">{tx.status === "skipped" ? "пропуск" : `${tx.count ?? 0} из ${per}`}</span>
                                  <button className="primary" disabled={tx.status === "done"} onClick={() => send(h, { step: 1, day: tx.day })} aria-label="Добавить отметку">+1</button>
                                  {!tx.count && tx.status !== "skipped" && <button onClick={() => send(h, { status: "skipped", day: tx.day })} title="Сегодня не буду: пропуск, серия прервётся">Пропуск</button>}
                                </span>
                              ) : (
                                <span className="segment" role="group" aria-label="Отметка за сегодня">
                                  <button className={tx.status === "done" ? "on" : ""} aria-pressed={tx.status === "done"} onClick={() => tx.status !== "done" && send(h, { status: "done", day: tx.day })}>Сделано</button>
                                  <button className={tx.status === "skipped" ? "on" : ""} aria-pressed={tx.status === "skipped"} onClick={() => tx.status !== "skipped" && send(h, { status: "skipped", day: tx.day })}>Пропуск</button>
                                  <button className={!tx.status ? "on" : ""} aria-pressed={!tx.status} onClick={() => tx.status && mark(h, tx, true)}>Не отмечено</button>
                                </span>
                              ))}
                              <button
                                className={`hg-bell ${editing === h.id ? "on" : ""}`} aria-haspopup="dialog"
                                onClick={() => setEditing(h.id)}
                                title={h.quiet ? "Без напоминаний" : `Напомнит в ${shown.join(", ")}${h.times.length ? "" : " (общее время из «Настроек»)"}${shown.some((t) => t >= ask.last) ? "" : `; не отметите — ещё раз в ${ask.last}`}. Щелчок — изменить привычку`}
                              >
                                {h.quiet ? "🔕 без напоминаний" : `🔔 ${shown.join(", ")}`}
                              </button>
                              <button className="hg-bell" aria-haspopup="dialog" onClick={() => setEditing(h.id)} title="Изменить: название, дни или цикл, начало и срок, напоминания, сколько раз в день">✎ Изменить</button>
                              <button className="hg-bell" disabled={busy === h.id} onClick={(e) => edit(h, { finish: true }, e.currentTarget)} title="Завершить привычку: уйдёт из сетки в «Историю привычек» со всеми отметками" aria-label="Завершить привычку">
                                🏁
                              </button>
                              <button className="hg-bell hg-del" disabled={busy === h.id} onClick={() => edit(h, { status: "stopped" })} title="Удалить привычку: уйдёт в корзину на 14 дней со всеми отметками, оттуда можно вернуть">Удалить</button>
                              <button className="ghost hp-close" onClick={() => expand(null)} aria-label="Свернуть привычку" title="Свернуть (Esc)">
                                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
                              </button>
                            </div>
                          </div>
                        </>
                      }
                    />,
                  ] : []),
                ];
              };
              // Строка группы: название со стрелкой и кнопкой настройки, клетки её дней (засчитана — залита цветом группы, сделано
              // не всё — доля снизу, не её день — точка), итог «засчитана N из M дней»; раскрыта — под ней её привычки.
              const groupRow = (g: HabitGroupRow, rows: Row[]) => {
                const open = !fold.has(g.id);
                const tally = groupTally(g.cells, today);
                const gc = { "--gc": groupColor(g.color) } as CSSProperties;
                const byDay = new Map(g.cells.map((c) => [c.day, c] as const));
                const sub = groupSub(g);
                return [
                  <div key={`g${g.id}`} className={`hg-title hg-g ${groupEdit === g.id ? "sel" : ""} ${flashGroup === g.id ? "hg-flash" : ""}`} data-group-row={g.id} style={gc}>
                    <button type="button" className="hg-gbtn" aria-expanded={open} onClick={() => flipGroup(g.id)}
                      aria-label={`Группа «${g.title}»: ${sub}. ${open ? "Свернуть её привычки" : "Показать её привычки"}`}>
                      <svg className="hg-ar" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
                      <GroupIcon icon={g.icon} open={open} />
                      <span className="hg-nt">
                        <span className="hg-tl"><b title={g.title}>{g.title}</b></span>
                        <small title={sub}>{sub}</small>
                      </span>
                    </button>
                    <button type="button" className="hg-tune" aria-haspopup="dialog" onClick={() => setGroupEdit(g.id)} title="Настроить группу" aria-label={`Настроить группу «${g.title}»`}>
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="17" cy="17" r="2" /></svg>
                    </button>
                  </div>,
                  ...days.map((d) => {
                    const c: HabitGroupCell = byDay.get(d) ?? { day: d, state: "rest", done: 0, total: 0 };
                    const kind = c.state === "none" ? (d > today ? "future" : "empty") : c.state;
                    const title = `${shortDay(d)}: ${groupCellTitle(c)}`;
                    return (
                      <span key={`g${g.id}-${d}`} className={`hg-cell hg-gc ${d === today ? "today" : ""}`} data-s={kind} style={gc} title={title} role="img" aria-label={`${g.title} · ${title}`}
                        onMouseEnter={() => setInfo(`${g.title} · ${title}`)}>
                        {kind === "part" && <i className="hg-fill" style={{ height: `${Math.round((c.done / Math.max(1, c.total)) * 100)}%` }} />}
                        {kind === "done" && <b className="hg-ok" aria-hidden="true">✓</b>}
                      </span>
                    );
                  }),
                  <span key={`gn${g.id}`} className="hg-tot" title="Сколько дней группа засчитана"><b>{tally.done}</b> из {tally.due}</span>,
                  ...(!open ? [] : rows.length ? rows.flatMap((h) => habitRow(h, g)) : [<p key={`ge${g.id}`} className="hg-gempty">В группе пока пусто. Добавьте привычку в листе справа.</p>]),
                ];
              };
              return [
                ...split.groups.flatMap(({ g, rows }) => groupRow(g, rows)),
                ...(groups.length > 0 && split.free.length > 0 ? [<p key="free" className="hg-gsub">Без группы</p>] : []),
                ...split.free.flatMap((h) => habitRow(h)),
              ];
              })()}
            </div>
          </div>
          <p className="muted small hg-foot">Щелчок по клетке — «сделал», ещё раз — «пропуск»; у «несколько раз в день» (×N) — ещё одна отметка (пропуск у ×N — кнопкой в раскрытой привычке, пока отметок нет). Правый клик или долгое нажатие — убрать последнюю. Огонёк — серия: сколько запланированных дней подряд сделано. Название раскрывает привычку: время отметок, серия, 🔔 напоминания и «раз в день», 🏁 завершить. Число в клетке — сколько сделали, если написали горничной: «прочитал 35 страниц».</p>
        </Card>
      )}

      {editing !== null && (() => {
        const h = editing > 0 ? data.habits.find((x) => x.id === editing) : undefined;
        if (editing > 0 && !h) return null;
        return (
          <HabitEditSheet
            key={editing} id={h?.id} today={today} ask={data.ask ?? { first: "12:00", last: "23:00" }}
            habit={h && {
              title: h.title, week: h.week, every: h.every, every_from: h.every_from, start_date: h.start_date, end_date: h.end_date, times: h.times, quiet: h.quiet, per_day: h.per_day,
              // Группа — только живая (удалённая группа привычку не держит): тогда форма берёт её свои дни и время (own).
              ...(groups.some((g) => g.id === h.group_id) ? { group_id: h.group_id, own_days: h.own_days, own_remind: h.own_remind, own: h.own } : {}),
            }}
            groups={groups}
            onSaved={(text, undo) => { setEditing(null); say({ text, ...(undo ? { undo } : {}) }); onChanged(); }}
            onClose={() => setEditing(null)}
          />
        );
      })()}
      {groupEdit !== null && (() => {
        const at = groupEdit > 0 ? split.groups.find((x) => x.g.id === groupEdit) : undefined;
        if (groupEdit > 0 && !at) return null;
        return (
          <HabitGroupSheet
            groupIcons={data.group_icons}
            key={groupEdit} group={at?.g} members={at?.rows ?? []} free={split.free} today={today} ask={data.ask ?? { first: "12:00", last: "23:00" }}
            onSaved={(text, undo) => { setGroupEdit(null); say({ text, ...(undo ? { undo } : {}) }); onChanged(); }}
            onChanged={onChanged} onClose={() => setGroupEdit(null)}
          />
        );
      })()}
      {/* Завершённые — на своей странице; ссылка видна всегда, число — когда они есть. */}
      <p className="hg-history">
        <button className="link" onClick={() => navigate("/habits/history")}>История привычек{data.finished?.length ? ` (${data.finished.length})` : ""} →</button>
      </p>
    </div>
  );
}
