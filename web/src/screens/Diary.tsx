import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { del, get } from "../api";
import { Card, Chip, Empty, LoadError, NoteBar, Spinner, undoNote, useNote } from "../components";
import { Icon } from "../icons";
import { failNote, shortText } from "../notice";
import { HEALTH_TOPICS, SECTIONS, SECTION_ORDER, WEEKDAYS, addDays, addMonths, humanDay, metricText, money, monthGrid, monthTitle, shortDay, todayKey } from "../format";
import { reloader } from "../reload";
import { navigate } from "../router";
import { dayEmojis, emojiIcon, planState, type DayEmoji, type Why } from "../dayEmoji";
import { daysWord, monthCounts, yearMonths } from "../emojistats";
import { avgText, clearBadge, dayScores, monthAverage, scoreNum, scoreTip, scoreTone, scoreNudge } from "../dayscore";
import type { ActivityRow, DayData, DiaryPlan, DiaryRow, MetricRow } from "../types";
import { DayPc } from "./DayPc";
import { EmojiYear } from "./EmojiYear";
import { EventList } from "./Today";
import { PlanEditSheet } from "./PlanEdit";

// Дневник по дням: календарь с эмодзи дня (чем занимался — dayEmoji.ts) и оценкой дня (кружок справа сверху — dayscore.ts), день — по разделам, показатели, деньги, компьютер.

/** Эмодзи картинкой (Emoji Kitchen), без картинки — символом. */
function Sticker({ emoji, style, data }: { emoji: string; style?: CSSProperties; data?: string }) {
  const src = emojiIcon(emoji);
  return src
    ? <img className="sticker" src={src} alt={emoji} draggable={false} style={style} data-emoji={data} />
    : <span className="sticker" style={style} data-emoji={data}>{emoji}</span>;
}

// Наклейки вразброс: у каждого дня свой разброс (от даты — не прыгает при обновлении). Первая — крупнее, чем больше — тем мельче.
// Места [x, y, размер] в % клетки разнесены так, что наклейки не наезжают друг на друга и на число дня.
const SPOTS: [number, number, number][][] = [
  [[52, 56, 62]],
  [[34, 64, 46], [72, 36, 38]],
  [[32, 68, 42], [72, 34, 34], [74, 76, 30]],
  [[28, 70, 36], [70, 30, 32], [72, 72, 32], [42, 42, 26]],
  [[26, 72, 32], [66, 26, 28], [74, 58, 26], [52, 78, 26], [40, 44, 24]],
  [[24, 74, 28], [56, 26, 24], [82, 30, 22], [78, 64, 24], [52, 80, 22], [44, 50, 22]],
];
/** Больше наклеек в клетке не помещается — остальные видны в подсказке, в дне и в счёте месяца. */
const CELL_MAX = SPOTS.length;
function scatter(day: string, n: number) {
  let h = 2166136261;
  for (const c of day) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const rnd = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296;
  const flip = n > 1 && rnd() < 0.5; // крупная то слева, то справа
  if (n <= 0) return []; // пустая клетка (будущий или пустой день): наклеек нет, SPOTS[-1] уронил бы экран
  return SPOTS[Math.min(n, CELL_MAX) - 1].map(([x, y, s]) => ({
    x: (flip ? 100 - x : x) + (rnd() - 0.5) * 6,
    y: (flip && y < 50 ? y + 4 : y) + (rnd() - 0.5) * 6, // слева сверху — число дня
    s: s * (0.94 + rnd() * 0.1),
    r: (rnd() - 0.5) * 36,
  }));
}

/** Запись, на которую сработал эмодзи, — слово-причина выделено. */
function WhyLine({ why }: { why: Why }) {
  const i = why.hit ? why.text.indexOf(why.hit) : -1;
  if (i < 0) return <>{why.text}</>;
  return <>{why.text.slice(0, i)}<mark>{why.hit}</mark>{why.text.slice(i + why.hit!.length)}</>;
}

/** Причина эмодзи строкой списка. От плана (решение 86): строка плана — кнопка (открыть план; у даты — «Даты»), пометка
 *  «запланировано» / «состоялся», ниже мелко — каким сообщением записали. */
function WhyItem({ why, today, onPlan }: { why: Why; today: string; onPlan?: (p: DiaryPlan) => void }) {
  const p = why.plan;
  if (!p) return <li><WhyLine why={why} /></li>;
  const state = planState(p, today);
  return (
    <li className="why-plan">
      {onPlan
        ? <button type="button" className="link why-open" onClick={() => onPlan(p)} title={p.kind === "plan" ? "Открыть план" : "Открыть «Даты»"}><WhyLine why={why} /></button>
        : <WhyLine why={why} />}
      {state && <> <Chip>{state}</Chip></>}
      {p.said && <span className="muted small why-said">записано {shortDay(p.said.day)}: «{shortText(p.said.text, 140)}»</span>}
    </li>
  );
}

/** Сверху итога дня: эмодзи дня и что они значат; щелчок — почему он здесь. */
function DayStickers({ list, picked, onPick, today, onPlan, future }: {
  list: DayEmoji[]; picked: string | null; onPick: (e: string | null) => void; today: string; onPlan: (p: DiaryPlan) => void;
  /** День впереди: значки бледные, как в календаре (решение 86). */ future?: boolean;
}) {
  const open = list.find((e) => e.emoji === picked);
  return (
    <div className={`day-stickers ${future ? "future" : ""}`}>
      <div className="ds-row">
        {list.map((e) => (
          <button
            key={e.emoji}
            className={`ds-item ${e.emoji === picked ? "on" : ""}`}
            onClick={() => onPick(e.emoji === picked ? null : e.emoji)}
            aria-expanded={e.emoji === picked}
            title="Почему этот эмодзи"
          >
            <Sticker emoji={e.emoji} /><span>{e.what}</span>
          </button>
        ))}
      </div>
      {open && (
        <div className="ds-why">
          <span className="muted small">Почему {open.emoji} «{open.what}»:</span>
          <ul>{open.why.map((w, i) => <WhyItem key={i} why={w} today={today} onPlan={onPlan} />)}</ul>
        </div>
      )}
    </div>
  );
}

/** Выбран значок внизу календаря: дни месяца с ним и записи, из-за которых он там. Щелчок по дню — открыть день. */
function OnlyDays({ emoji, days, year, today, onOpen, onClose }: {
  emoji: string; days: [string, DayEmoji][];
  /** Дни со значком по 12 месяцам (последний — этот); null — ещё грузится, «error» — не загрузилось. */ year: { month: string; n: number }[] | null | "error";
  today: string; onOpen: (d: string) => void; onClose: () => void;
}) {
  const total = Array.isArray(year) ? year.reduce((s, c) => s + c.n, 0) : 0;
  // Считаются прожитые дни; запланированные (впереди) — отдельно, в списке они тоже есть (решение 86).
  const past = days.filter(([d]) => d <= today).length, ahead = days.length - past;
  return (
    <Card className="reveal wide only-days">
      <div className="od-head">
        <b className="grow">Дни с <Sticker emoji={emoji} /> в этом месяце: {past}{ahead > 0 && <span className="muted"> + {ahead} впереди</span>}</b>
        <button className="ghost" onClick={onClose} aria-label="Закрыть">✕</button>
      </div>
      <div className="od-stats">
        <div className="od-nums">
          <span><b>{daysWord(past)}</b> в этом месяце</span>
          {ahead > 0 && <span className="muted"><b>{daysWord(ahead)}</b> впереди (запланировано)</span>}
          {Array.isArray(year) && <span><b>{daysWord(total)}</b> за год</span>}
          {Array.isArray(year) && <span><b>{(total / year.length).toLocaleString("ru-RU", { maximumFractionDigits: 1 })}</b> в среднем за месяц</span>}
        </div>
        {year === null && <p className="muted small">Считаю за год…</p>}
        {year === "error" && <p className="muted small">Год не загрузился — видно только этот месяц.</p>}
        {Array.isArray(year) && <EmojiYear counts={year} />}
      </div>
      <ul className="od-list">
        {days.map(([d, e]) => (
          <li key={d}>
            <button className="link od-day" onClick={() => onOpen(d)}>{humanDay(d)}</button>
            <span className="muted small"> · {e.what}</span>
            <ul>{e.why.map((w, i) => <WhyItem key={i} why={w} today={today} />)}</ul>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function Diary({ day, version, onChanged }: { day?: string; version: number; onChanged: () => void }) {
  const today = todayKey();
  const current = day ?? today;
  const [month, setMonth] = useState(current.slice(0, 7));
  const [days, setDays] = useState<Map<string, number>>(new Map());
  const [data, setData] = useState<DayData | null>(null);
  const [error, setError] = useState("");
  // Сбой календаря (дни с записями, наклейки и оценки месяца) — отдельно от сбоя дня; again — «Повторить».
  const [daysError, setDaysError] = useState("");
  const [monthError, setMonthError] = useState("");
  const [again, setAgain] = useState(0);
  const [note, say] = useNote();
  // Удаляемая запись пропадает сразу; пришёл новый день с сервера — список снова по нему.
  const [gone, setGone] = useState<Set<number>>(new Set());

  useEffect(() => setMonth(current.slice(0, 7)), [current]);
  const [emojis, setEmojis] = useState<Map<string, DayEmoji[]>>(new Map());
  const [scores, setScores] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    let alive = true;
    get<{ day: string; n: number }[]>("/api/diary/days")
      .then((rows) => { if (alive) { setDays(new Map(rows.map((r) => [r.day, r.n]))); setDaysError(""); } })
      .catch((e) => alive && setDaysError((e as Error).message));
    return () => { alive = false; };
  }, [version, again]);
  // Эмодзи дней месяца — по записям, играм и шагам (dayEmoji.ts).
  useEffect(() => {
    let alive = true;
    const from = `${month}-01`, to = `${month}-31`;
    Promise.all([
      get<DiaryRow[]>(`/api/diary?from=${from}&to=${to}`),
      get<ActivityRow[]>(`/api/activity?from=${from}&to=${to}`).catch(() => []),
      get<{ rows: MetricRow[] }>(`/api/metrics?from=${from}&to=${to}`).then((m) => m.rows).catch(() => []),
      get<DiaryPlan[]>(`/api/diary/plans?from=${from}&to=${to}`).catch(() => []), // планы и даты — эмодзи на их день (решение 86)
    ])// Все — для итога дня и счёта месяца; календарь показывает первые CELL_MAX.
      .then(([d, a, m, pl]) => { if (alive) { setEmojis(dayEmojis(d, a, m, 99, pl)); setScores(dayScores(m)); setMonthError(""); } })
      .catch((e) => { if (alive) { setEmojis(new Map()); setScores(new Map()); setMonthError((e as Error).message); } });
    return () => { alive = false; };
  }, [month, version, again]);
  // День: другой день — крутилка; перечитали тот же (version) — прежний на экране до ответа, без мигания (reload.ts).
  const loadDay = useRef(reloader()).current;
  useEffect(() => {
    setError(""); // ошибка прошлого дня не висит над новым
    return loadDay(current, () => get<DayData>(`/api/day?day=${current}`), {
      blank: () => setData(null),
      done: (d) => { setData(d); setError(""); },
      fail: (e) => setError(e.message),
    });
  }, [current, version, again]);
  useEffect(() => setGone(new Set()), [data]);

  const grid = useMemo(() => monthGrid(month), [month]);
  const avg = useMemo(() => monthAverage(scores, month), [scores, month]);
  // Значки месяца: [эмодзи, прожитых дней, дней впереди] — запланированное (дни после сегодня) в счёт не идёт, показано «+N» (решение 86).
  const top = useMemo(() => {
    const c = new Map<string, [number, number]>();
    for (const [d, list] of emojis) {
      if (!d.startsWith(month)) continue;
      for (const e of list) { const v = c.get(e.emoji) ?? [0, 0]; v[d > today ? 1 : 0]++; c.set(e.emoji, v); }
    }
    return [...c.entries()].map(([e, [n, a]]) => [e, n, a] as const).sort((a, b) => b[1] - a[1] || b[2] - a[2]);
  }, [emojis, month, today]);
  // Выбранный внизу значок: дни с ним подсвечены, остальные приглушены; щелчок ещё раз — снять.
  const [only, setOnly] = useState<string | null>(null);
  const onlyDays = only ? (top.find(([e]) => e === only)?.[1] ?? 0) : 0;
  const onlyList = useMemo(() => {
    if (!only) return [];
    const out: [string, DayEmoji][] = [];
    for (const [d, list] of emojis) {
      const e = d.startsWith(month) ? list.find((x) => x.emoji === only) : undefined;
      if (e) out.push([d, e]);
    }
    return out.sort((a, b) => a[0].localeCompare(b[0]));
  }, [emojis, month, only]);
  // Выбран значок — значки дней за 12 месяцев (по этот), для «за год» и графика по месяцам; грузятся один раз на месяц.
  const [yearEmojis, setYearEmojis] = useState<{ key: string; map: Map<string, DayEmoji[]> | "error" } | null>(null);
  const yearKey = `${month}|${version}|${again}`;
  useEffect(() => {
    if (!only || yearEmojis?.key === yearKey) return;
    let alive = true;
    const from = `${yearMonths(month)[0]}-01`, to = `${month}-31`;
    Promise.all([
      get<DiaryRow[]>(`/api/diary?from=${from}&to=${to}`),
      get<ActivityRow[]>(`/api/activity?from=${from}&to=${to}`).catch(() => []),
      get<{ rows: MetricRow[] }>(`/api/metrics?from=${from}&to=${to}`).then((m) => m.rows).catch(() => []),
      get<DiaryPlan[]>(`/api/diary/plans?from=${from}&to=${to}`).catch(() => []),
    ])
      .then(([d, a, m, pl]) => alive && setYearEmojis({ key: yearKey, map: dayEmojis(d, a, m, 99, pl) }))
      .catch(() => alive && setYearEmojis({ key: yearKey, map: "error" }));
    return () => { alive = false; };
  }, [only, yearKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const year = useMemo(() => {
    if (!only || !yearEmojis || yearEmojis.key !== yearKey) return null;
    if (yearEmojis.map === "error") return "error" as const;
    return monthCounts(yearEmojis.map, only, yearMonths(month), today);
  }, [only, yearEmojis, yearKey, month, today]);
  const go = (d: string) => navigate(`/diary/${d}`);
  // Открытое пояснение эмодзи: день и эмодзи; на другом дне закрыто.
  const [pick, setPick] = useState<{ day: string; emoji: string } | null>(null);
  const picked = pick?.day === current ? pick.emoji : null;
  // Щелчок по строке плана в пояснении эмодзи: план — лист «План», как в «Планах → Неделя»; важная дата — «Планы → Даты».
  const [sheet, setSheet] = useState<DiaryPlan | null>(null);
  const openPlan = (p: DiaryPlan) => (p.kind === "plan" ? setSheet(p) : navigate("/plans/dates"));

  // Удаление без вопроса: запись пропадает сразу, плашка «Отменить» на 8 секунд (сервер отдаёт undo — DELETE /api/diary/:id).
  // Не вышло — запись снова на месте и красная плашка с причиной.
  async function remove(r: { id: number; text: string }) {
    if (gone.has(r.id)) return;
    setGone((g) => new Set(g).add(r.id));
    try {
      const x = await del<{ undo?: number }>(`/api/diary/${r.id}`);
      say({ text: `Запись «${shortText(r.text, 40)}» удалена`, undo: x.undo });
      onChanged();
    } catch (e) {
      setGone((g) => { const n = new Set(g); n.delete(r.id); return n; });
      say(failNote("Не получилось удалить запись", e));
    }
  }

  const bySection = new Map<string, DayData["diary"]>();
  for (const r of data?.diary ?? []) if (!gone.has(r.id)) bySection.set(r.section, [...(bySection.get(r.section) ?? []), r]);
  const sections = [...bySection.keys()].sort((a, b) => SECTION_ORDER.indexOf(a) - SECTION_ORDER.indexOf(b));

  return (
    <div className="screen diary">
      <div className="diary-layout">
        <aside className="calendar reveal">
          <div className="cal-head">
            <button className="ghost" onClick={() => setMonth(addMonths(month, -1))} aria-label="Прошлый месяц">‹</button>
            <b>{monthTitle(month)}</b>
            <button className="ghost" onClick={() => setMonth(addMonths(month, 1))} aria-label="Следующий месяц">›</button>
          </div>
          <div className={`cal-grid ${only ? "filtering" : ""}`}>
            {WEEKDAYS.map((w) => <span key={w} className="cal-wd">{w}</span>)}
            {grid.map((k, i) => {
              if (!k) return <span key={`e${i}`} />;
              const all = emojis.get(k) ?? [];
              const match = only !== null && all.some((e) => e.emoji === only);
              // У подсвеченного дня выбранный значок — первым (крупным), даже если он не в первых CELL_MAX.
              const em = (match ? [...all.filter((e) => e.emoji === only), ...all.filter((e) => e.emoji !== only)] : all).slice(0, CELL_MAX);
              const n = days.get(k) ?? 0;
              const score = scores.get(k);
              const tip = [all.length ? all.map((e) => `${e.emoji} ${e.what}${k > today ? " (запланировано)" : ""}`).join("\n") : n ? `записей: ${n}` : "", score !== undefined ? scoreTip(score) : ""].filter(Boolean).join("\n");
              // Выбранный в фильтре значок крупнее (×1,3) — увеличение до clearBadge, чтобы и крупная наклейка обходила кружок оценки.
              const grow = (j: number) => (match && j === 0 ? 1.3 : 1);
              const spots = scatter(k, em.length).map((p, j) => ({ ...p, s: p.s * grow(j) }));
              return (
                <button
                  key={k}
                  className={`cal-day ${k === current ? "on" : ""} ${k === today ? "today" : ""} ${k > today ? "future" : ""} ${em.length ? "has" : ""} ${match ? "match" : ""} ${score !== undefined ? "rated" : ""}`}
                  onClick={(ev) => {
                    // Щелчок по наклейке — открыть, почему она здесь.
                    const hit = (ev.target as HTMLElement).closest<HTMLElement>("[data-emoji]")?.dataset.emoji;
                    setPick(hit ? { day: k, emoji: hit } : null);
                    setOnly(null);
                    go(k);
                  }}
                  title={tip || undefined}
                >
                  <span className="cal-num">{Number(k.slice(-2))}</span>
                  {score !== undefined && <span className={`cal-score ${scoreTone(score)}`} aria-label={scoreTip(score)}><span className="cal-score-n" style={{ transform: scoreNudge(score) }}>{scoreNum(score)}</span></span>}
                  {em.length > 0 ? (
                    <span className="cal-stickers">
                      {(score !== undefined ? clearBadge(spots) : spots).map((p, j) => (
                        <Sticker key={em[j].emoji} emoji={em[j].emoji} data={em[j].emoji} style={{ left: `${p.x}%`, top: `${p.y}%`, width: `${p.s}%`, rotate: `${p.r}deg`, zIndex: CELL_MAX - j, fontSize: `${(p.s / grow(j)) * 0.7}cqw` }} />
                      ))}
                    </span>
                  ) : n > 0 && <i className="dot" style={{ opacity: Math.min(1, 0.35 + n / 6) }} />}
                </button>
              );
            })}
          </div>
          <div className="cal-foot muted small">
            {top.length > 0 && (
              <span className="cal-top">
                {top.map(([e, c, a]) => (
                  <button key={e} className={`ghost ${e === only ? "on" : ""}`} aria-pressed={e === only}
                    title={`${e}: дней в этом месяце — ${c}${a ? `, впереди (запланировано) — ${a}` : ""}. Щелчок — показать эти дни`} onClick={() => setOnly(e === only ? null : e)}>
                    <Sticker emoji={e} /><small>{c}</small>{a > 0 && <small className="cal-ahead">+{a}</small>}
                  </button>
                ))}
              </span>
            )}
            {only
              ? <span className="cal-only">Дней с <Sticker emoji={only} />: {onlyDays} <button className="ghost" onClick={() => setOnly(null)} aria-label="Показать все дни">✕</button></span>
              : <span>Дней с записями: {days.size}{avg !== undefined && <>, средняя оценка за месяц: {avgText(avg)}</>}</span>}
          </div>
          {(daysError || monthError) && <LoadError error={daysError || monthError} onRetry={() => setAgain((n) => n + 1)} />}
        </aside>

        <div className="diary-day">
          {!only && <div className="day-nav">
            <button className="ghost" onClick={() => go(addDays(current, -1))} aria-label="Вчера">‹</button>
            <h2 className="screen-title">{humanDay(current, current.slice(0, 4) !== today.slice(0, 4))}</h2>
            <button className="ghost" onClick={() => go(addDays(current, 1))} aria-label="Завтра">›</button>
            {current !== today && <button className="link" onClick={() => go(today)}>сегодня</button>}
          </div>}

          {only && <OnlyDays emoji={only} days={onlyList} year={year} today={today} onClose={() => setOnly(null)} onOpen={(d) => { setOnly(null); go(d); }} />}
          {!only && error && !data && <LoadError error={error} onRetry={() => setAgain((n) => n + 1)} />}
          {!only && !data && !error && <Spinner />}
          {!only && data && (
            <div className="cards" key={current}>
              <Card className="reveal wide">
                {(emojis.get(current)?.length ?? 0) > 0 && <DayStickers list={emojis.get(current)!} picked={picked} onPick={(e) => setPick(e ? { day: current, emoji: e } : null)} today={today} onPlan={openPlan} future={current > today} />}
                {sections.length ? (
                  <div className="diary-sections">
                    {sections.map((s) => (
                      <div key={s} className="diary-section">
                        <b>{SECTIONS[s] ?? s}</b>
                        <ul>
                          {bySection.get(s)!.map((r) => (
                            <li key={r.id} className="entry">
                              <span className="grow">
                                {r.section === "health" && r.topic && <Chip tone="accent">{HEALTH_TOPICS[r.topic] ?? r.topic}</Chip>}
                                {r.text}
                                {r.gone && r.gone.length > 0 && <> <Chip tone="gone">отменено: {r.gone.join(", ")}</Chip></>}
                              </span>
                              <button type="button" className="ghost tiny entry-del" onClick={() => void remove(r)} title="Удалить" aria-label={`Удалить запись: ${shortText(r.text, 40)}`}><Icon name="close" size={14} /></button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                ) : <Empty>{current > today ? "Этот день ещё не наступил" : "В этот день записей нет"}</Empty>}
              </Card>

              {(data.metrics.length > 0 || data.money.length > 0) && (
                <Card title="Показатели и деньги" className="reveal">
                  <div className="chips">
                    {data.metrics.map((m) => <Chip key={m.id}>{m.label}: <b>{metricText(m)}</b></Chip>)}
                    {data.money.map((m) => (
                      <Chip key={m.id} tone={m.kind === "income" ? "good" : "bad"}>
                        {m.kind === "income" ? "+" : "−"}{money(m.amount, m.currency)}{m.category ? ` · ${m.category}` : ""}
                      </Chip>
                    ))}
                  </div>
                </Card>
              )}

              {data.activity.length > 0 && <DayPc activity={data.activity} day={current} />}

              {data.events.length > 0 && (
                <Card title="Планы этого дня" className="reveal"><EventList events={data.events} /></Card>
              )}

              {data.habits.length > 0 && (
                <Card title="Привычки" className="reveal">
                  <ul className="list">
                    {data.habits.map((h) => (
                      <li key={h.id}>
                        <span className={`mark-dot ${h.status ?? "none"}`} />
                        <span className="grow">{h.title}</span>
                        {h.streak >= 2 && <Chip tone="fire">🔥 {h.streak}</Chip>}
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </div>
          )}
          {note && <NoteBar note={note} className="note-stick" onUndo={(id) => void undoNote(id, say, onChanged)} onClose={() => say(null)} />}
          {sheet && (
            <PlanEditSheet plan={{ id: sheet.id, title: sheet.title, date_iso: sheet.day, time: sheet.time, end_time: sheet.end_time, remind: sheet.remind }} day={sheet.day}
              onClose={() => setSheet(null)} onDone={(n) => { setSheet(null); say(n); onChanged(); }} />
          )}
        </div>
      </div>
    </div>
  );
}
