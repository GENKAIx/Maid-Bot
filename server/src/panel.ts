import type { MetricRow, MoneyRow, Store, User } from "./db.ts";
import { dueOn, everyOf, habitMonth, habitStatsWithMarks, perDayOf, seenOf, timesOf } from "./habits.ts";
import type { Change } from "./pipeline.ts";
import { NIGHT_START, type SleepDay } from "./sleeptime.ts";
import { foldSleep, metricsWithSleep, sleepRange } from "./sleepday.ts";
import { addDays, dayKey } from "./time.ts";

// Контекстная левая панель виджета (ревью docs/review/ревью-левой-панели-v3-2026-11-30.html, решения владельца 30.11.2026):
// записали сон, вес, трату, отметили привычку — слева выезжает график этого показателя; спросили «сколько я прошёл / играл /
// сделал задач» — график ответа. Числа и ряды считает код из базы, модель только отвечает словами (одно облачко у Рины).
// Поле panel (одна) или panels (несколько дел в одном сообщении — очередь, вариант А) — в ответе на сообщение (Reply);
// старые виджеты незнакомое поле не читают. Тихие данные (шаги с айфона, импорт) сюда не идут: они не проходят через разбор.

/** Формат числа на клиенте: hm — минуты «7 ч 20 мин», int — целое с пробелами, rub — «2 288 ₽», kg — «71,8 кг», x10 — «7/10», dec — «1,5 л». */
export type PanelFmt = "hm" | "int" | "rub" | "kg" | "x10" | "dec";
/** a, b — ночь сна (только «полосы ночей»): отбой и подъём в часах от 18:00 накануне (0..24). Нет — времени в записи нет.
 *  k, p — точка привычки, не сделанная (v 0): skip — пропуск (серая штриховка, решение 13), part — отмечено не всё (p — доля
 *  0..1), today — сегодня, ещё не отмечено (не «нет»). Нет k — день прошёл без отметки. */
export interface PanelPoint { day: string; v: number | null; a?: number; b?: number; more?: [number, number][]; k?: "skip" | "part" | "today"; p?: number; seen?: Pick<ReturnType<typeof seenOf>, "status" | "count"> }
/** Привычка, открытая щелчком в виджете (вариант В ревью docs/review/ревью-привычка-в-левой-панели-2026-12-07.html): всё, что
 *  нужно ряду «Сегодня» и строкам «Напоминания», «Дни и срок». due — сегодня её день; next — ближайший её день после
 *  сегодня (null — в ближайшие 60 дней нет); status, count, need — сегодняшняя отметка (как в /api/today); days, every,
 *  every_from (с какого дня цикл: «Считать от», решение 79; у цикла без него — день начала, у дней недели — null),
 *  start_date, end_date, times, quiet — расписание и напоминания (как в окне «Изменить привычку»); ask — общее время вопросов
 *  из настроек (у привычки без своего времени). */
export interface PanelHabit {
  id: number; due: boolean; next: string | null; status: "done" | "skipped" | null; count: number; need: number;
  days: string; every: number; every_from: string | null; start_date: string; end_date: string | null; times: string[]; quiet: boolean; ask: string;
  /** Вчера (решение 80, ряд «Вчера» в панели привычки виджета): что у дня сейчас (habits.ts seenOf; auto — минус полуночи).
   *  null — вчера не по расписанию или привычка тогда ещё не началась. */
  yesterday: { day: string; status: "done" | "skipped" | null; count: number; need: number; auto: boolean } | null;
}
export interface PanelChart {
  /** bars — столбики по дням, line — линия (вес), dots — точки привычки (v: 1 сделано, 0 нет, null — не по расписанию),
   *  nights — полосы ночей сна от отбоя до подъёма на оси времени (решение владельца 01.12.2026). */
  type: "bars" | "line" | "dots" | "nights";
  fmt: PanelFmt;
  points: PanelPoint[];
  today: string;
  /** С какой высоты дорастает сегодняшний столбик (запись): значение дня до этой записи. Нет — столбики встают по очереди (ответ). */
  todayFrom?: number | null;
  goal?: { v: number; label: string };
  /** up — больше лучше (сон, шаги), down — меньше лучше (траты, игры, вес по умолчанию). */
  better: "up" | "down";
  /** Сегодня ещё идёт (игры, шаги к вечеру) — столбик заштрихован, в «обычно» не входит. */
  partial?: boolean;
}
/** of — «из скольких»: «26 из 30». */
export interface PanelNumber { label: string; v: number; fmt: PanelFmt; delta?: "good" | "bad" | "same"; sign?: boolean; of?: number }
export interface Panel {
  mode: "metric" | "money" | "habit" | "activity" | "tasks" | "plans" | "summary";
  /** self — выехать сразу (ваше действие). offer (кнопка в облачке) — для плановых поводов, пока не используется. */
  open: "self" | "offer";
  /** Ключ режима: один режим — один шаг очереди (metric:sleep_hours, money, habit:12, games, steps, tasks, plans). */
  key: string;
  title: string;
  period: { from: string; to: string };
  chart?: PanelChart;
  numbers: PanelNumber[];
  /** Данных меньше 3 дней: вместо графика одно крупное число и эта строка. */
  few?: string;
  /** Данных нет совсем (шаги не приходят): строка вместо графика. */
  empty?: string;
  /** Строка под графиком: категории трат за сегодня («Кафе 350 ₽»). */
  cats?: { name: string; v: number }[];
  /** Огонёк серии привычки: было → стало. */
  streak?: { from: number; to: number; best: number };
  /** ⤢ «Открыть полностью»: раздел сайта (в программе на ПК — главное окно). */
  full: { href: string; label: string };
  /** Ящик свёрнутого виджета: сколько стоять после изменения (запись 2 с, ответ на вопрос 4 с). */
  compact: { hold_ms: number };
  /** Ответ на вопрос (а не запись): столбики встают по очереди, ящик стоит дольше. */
  answer?: boolean;
  /** Чип в облачке для очереди «несколько дел сразу»: что записано. id — запись (для будущей отмены шага). */
  change?: { label: string; value: string; id?: string };
  /** Шаг «Планы» в очереди: день плана и его id (виджет рисует день из своих данных). */
  plan?: { day: string; id: number };
  /** Сон записан часами без времени («спал 7 ч»): виджет спрашивает в облачке, во сколько лёг и встал (без модели,
   *  POST /api/sleep; «Пропустить» — время остаётся пустым). bed, wake — подсказка «ЧЧ:ММ»: обычный отбой (по ночам недели,
   *  иначе из «О себе», иначе 23:00), подъём — отбой + часы записи. note — прежний текст записи о сне (он сохраняется). */
  sleepAsk?: { day: string; bed: string; wake: string; note: string };
  /** Итог (режим summary): строки за день, календарную неделю и месяц; tab — какая вкладка открыта сначала. */
  summary?: { tab: SummaryTab; day: SummaryView; week: SummaryView; month: SummaryView };
  /** Привычка, открытая щелчком (habitPanel calm): спокойный вид без серии, ряд «Сегодня», напоминания и расписание. */
  habit?: PanelHabit;
}

export type SummaryTab = "day" | "week" | "month";
/** Строка итога (ревью левой панели, «Итог дня»): значок · что · сколько · чип · столбики. of — «5 из 7» (привычки);
 *  bars — по дням периода
 *  (null — данных нет или день ещё не наступил), at — номер сегодняшнего столбика (-1 — нет). */
export interface SummaryRow { key: string; icon: string; label: string; v: number; fmt: PanelFmt; of?: number; bars: (number | null)[]; at: number }
/** avg — неделя и месяц: сон, шаги и оценка — в среднем за день с записью (виджет пишет это под периодом). */
export interface SummaryView { from: string; to: string; rows: SummaryRow[]; avg: boolean }

/** Больше шагов очереди не бывает (ревью: «шагов не больше четырёх»). */
export const PANELS_MAX = 4;
const DAYS = 7;
const FEW = 3;
const HOLD = 2_000;
const HOLD_ANSWER = 4_000;
/** После записи панель открывают сон и вес (решение 30.11.2026: оценки дня через диалог нет — её режим не делается). */
const WRITTEN_KEYS = new Set(["sleep_hours", "weight"]);
/** Показатели, что за день складываются (шаги, спорт, вода); остальные — последнее значение дня (сон, вес, оценка). */
const SUM_KEYS = new Set(["steps", "sport_min", "water_l"]);

const METRIC_VIEW: Record<string, { title: string; fmt: PanelFmt; scale?: number; better: "up" | "down"; href: string; site: string }> = {
  sleep_hours: { title: "Сон", fmt: "hm", scale: 60, better: "up", href: "/stats/sleep", site: "Сон" },
  weight: { title: "Вес", fmt: "kg", better: "down", href: "/stats/body", site: "Шаги и спорт" },
  steps: { title: "Шаги", fmt: "int", better: "up", href: "/stats/body", site: "Шаги и спорт" },
  sport_min: { title: "Спорт", fmt: "hm", better: "up", href: "/stats/body", site: "Шаги и спорт" },
  rating_day: { title: "Оценка дня", fmt: "x10", better: "up", href: "/stats/rating", site: "Оценка дня" },
  water_l: { title: "Вода", fmt: "dec", better: "up", href: "/health", site: "Здоровье" },
};

const daysOf = (to: string, n: number) => Array.from({ length: n }, (_, i) => addDays(to, i - n + 1));
const round = (v: number, fmt: PanelFmt) => (fmt === "kg" || fmt === "dec" || fmt === "x10" ? Math.round(v * 10) / 10 : Math.round(v));
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
/** «ещё 2 дня — и покажу 7 дней». */
export function fewText(have: number): string {
  const n = FEW - have;
  return `ещё ${n} ${n === 1 ? "день" : "дня"} — и покажу ${DAYS} дней`;
}
const deltaOf = (d: number, better: "up" | "down"): PanelNumber["delta"] => (Math.abs(d) < 1e-9 ? "same" : (d > 0) === (better === "up") ? "good" : "bad");

/** Значение показателя по дням: сумма (шаги) или последнее записанное (сон, вес). skip — строки, которых «ещё не было». */
function byDay(rows: MetricRow[], key: string, skip = new Set<number>()): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    if (r.key !== key || skip.has(r.id)) continue;
    // Как в дневнике и вечернем письме (dayRating): одна оценка в день, первая неудалённая запись.
    if (key === "rating_day" && out.has(r.day_key)) continue;
    out.set(r.day_key, SUM_KEYS.has(key) ? (out.get(r.day_key) ?? 0) + r.value : r.value);
  }
  return out;
}

/** Показатель после записи (или в ответ на вопрос): 7 дней столбиками, вес — линией за 30 дней. fresh — только что записанные строки. */
export async function metricPanel(s: Store, u: User, key: string, today: string, fresh: number[] = [], answer = false): Promise<Panel> {
  const view = METRIC_VIEW[key] ?? { title: key, fmt: "dec" as PanelFmt, better: "up" as const, href: "/health", site: "Здоровье" };
  const scale = view.scale ?? 1;
  const line = key === "weight";
  const n = line ? 30 : DAYS;
  const from = addDays(today, -(n - 1));
  const raw = await s.metricsRange(u.id, from, today, key);
  // Сон за сутки — сумма отрезков (sleepday.ts): дневной сон складывается с ночным.
  const sleep = key === "sleep_hours" ? await sleepRange(s, u.id, from, today) : [];
  const rows = key === "sleep_hours" ? foldSleep(raw, sleep, u.id) : raw;
  const now = byDay(rows, key);
  const before = key === "sleep_hours" ? sleepBefore(now, raw, today, new Set(fresh)) : byDay(rows, key, new Set(fresh));
  const val = (v: number | undefined) => (v == null ? null : round(v * scale, view.fmt));
  const points = daysOf(today, n).map((day) => ({ day, v: val(now.get(day)) }));
  const have = points.filter((p) => p.v != null);
  const todayV = val(now.get(today));
  const better = line && u.weight_goal != null && todayV != null && u.weight_goal > todayV ? "up" : view.better;
  const goal = key === "sleep_hours" ? { v: 480, label: "норма 8 ч" }
    : key === "steps" ? { v: u.steps_goal || 10_000, label: "цель" }
    : key === "weight" && u.weight_goal != null ? { v: u.weight_goal, label: "цель" } : undefined;
  const base: Panel = {
    mode: "metric", open: "self", key: `metric:${key}`, title: `${view.title} · ${line ? "30 дней" : `${DAYS} дней`}`,
    period: { from, to: today }, numbers: [], full: { href: view.href, label: `${view.site} на сайте` },
    compact: { hold_ms: answer ? HOLD_ANSWER : HOLD }, ...(answer ? { answer: true } : {}),
  };
  // Сон: ночи недели со временем (полосы ночей ниже). Сегодня записаны только часы — облачко спросит время (Panel.sleepAsk,
  // решение владельца 01.12.2026); и когда данных ещё мало.
  const sleepNightsOf = Promise.resolve(sleepNights(sleep));
  const hours = now.get(today);
  if (key === "sleep_hours" && !answer && hours && !(await sleepNightsOf).has(today)) {
    base.sleepAsk = await sleepAskOf(s, u, today, hours, [...(await sleepNightsOf).values()].map((x) => x[0][0]));
  }
  if (!have.length) return { ...base, empty: key === "steps" ? "Шагов за эти дни нет: телефон их не присылал." : "За эти дни записей нет." };
  const last = have.at(-1)!.v!;
  if (have.length < FEW) return { ...base, numbers: [{ label: todayV != null ? "Сегодня" : "Последнее", v: last, fmt: view.fmt }], few: fewText(have.length) };
  const others = have.filter((p) => p.day !== today).map((p) => p.v!);
  const numbers: PanelNumber[] = [];
  if (line) {
    // Вес: последнее, чип — против записи неделю назад (или ближайшей раньше).
    const weekAgo = [...have].reverse().find((p) => p.day <= addDays(today, -7));
    numbers.push({ label: "Сейчас", v: last, fmt: view.fmt });
    if (weekAgo) numbers.push({ label: "За 7 дней", v: round(last - weekAgo.v!, view.fmt), fmt: view.fmt, sign: true, delta: deltaOf(last - weekAgo.v!, better) });
    if (goal) numbers.push({ label: "До цели", v: round(Math.abs(last - goal.v), view.fmt), fmt: view.fmt });
  } else {
    const all = have.map((p) => p.v!);
    numbers.push({ label: "В среднем", v: round(avg(all), view.fmt), fmt: view.fmt });
    // Сон — без «К обычному» (решение владельца 01.12.2026: непонятно, что значит «+9 мин»).
    if (todayV != null && others.length && key !== "sleep_hours") {
      const d = todayV - avg(others);
      numbers.push({ label: "К обычному", v: round(d, view.fmt), fmt: view.fmt, sign: true, delta: deltaOf(d, better) });
    } else if (!answer && key !== "sleep_hours") numbers.push({ label: "Лучший", v: Math.max(...all), fmt: view.fmt });
    if (answer) numbers.push({ label: "Всего", v: round(all.reduce((a, b) => a + b, 0), view.fmt), fmt: view.fmt });
  }
  // Сон: где в записях есть время отбоя и подъёма — полосы ночей (после записи — если оно есть у сегодняшней ночи,
  // в ответе — хотя бы у трёх ночей); иначе — столбики часов, как раньше.
  if (key === "sleep_hours") {
    const nights = await sleepNightsOf;
    const known = points.filter((p) => nights.has(p.day));
    if (answer ? known.length >= FEW : nights.has(today)) {
      return {
        ...base, numbers,
        chart: {
          type: "nights", fmt: view.fmt, today, better, ...(answer ? {} : { todayFrom: val(before.get(today)) ?? 0 }),
          points: points.map((p) => { const x = nights.get(p.day); return x ? { ...p, a: x[0][0], b: x[0][1], ...(x.length > 1 ? { more: x.slice(1) } : {}) } : p; }),
        },
      };
    }
  }
  return {
    ...base, numbers,
    chart: { type: line ? "line" : "bars", fmt: view.fmt, points, today, ...(answer ? {} : { todayFrom: val(before.get(today)) ?? 0 }), ...(goal ? { goal } : {}), better, ...(key === "steps" ? { partial: true } : {}) },
  };
}

const clockOf = (h: number) => {
  const m = ((Math.round(h * 12) * 5) % 1440 + 1440) % 1440; // до 5 минут
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
/** Подсказка для вопроса о времени сна (Panel.sleepAsk). beds — отбои ночей недели в часах от 18:00 (берётся середина). */
async function sleepAskOf(s: Store, u: User, day: string, hours: number, beds: number[]): Promise<NonNullable<Panel["sleepAsk"]>> {
  const sorted = [...beds].sort((a, b) => a - b);
  const mid = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] + NIGHT_START : undefined;
  const own = /^\d{1,2}:\d{2}$/.test(u.bed) ? Number(u.bed.split(":")[0]) + Number(u.bed.split(":")[1]) / 60 : undefined;
  const bed = mid ?? own ?? 23;
  const note = (await s.diaryOf(u.id, day)).filter((r) => r.section === "sleep").map((r) => r.text.trim()).filter(Boolean).join(". ").slice(0, 300);
  return { day, bed: clockOf(bed), wake: clockOf(bed + hours), note };
}

/** Ночи за дни: день → отрезки сна со временем [отбой, подъём] от 18:00 (sleeptime.ts daySleep), первым — самый долгий
 *  (основная полоса ночи), за ним — остальные (дневной сон: PanelPoint.more). День без времени в записях в ряд не попадает. */
function sleepNights(days: SleepDay[]): Map<string, [number, number][]> {
  const out = new Map<string, [number, number][]>();
  for (const d of days) {
    const timed = d.segs.filter((x) => x.a !== undefined && x.b !== undefined).sort((x, y) => (y.b! - y.a!) - (x.b! - x.a!));
    if (timed.length) out.set(d.day, timed.map((x) => [x.a!, x.b!]));
  }
  return out;
}

/** Сон до только что записанного: сегодняшняя сумма без свежих строк sleep_hours (рост полосы «было → стало»). */
function sleepBefore(now: Map<string, number>, raw: MetricRow[], today: string, fresh: Set<number>): Map<string, number> {
  const out = new Map(now);
  const added = raw.filter((r) => r.day_key === today && fresh.has(r.id)).reduce((t, r) => t + r.value, 0);
  if (added && now.has(today)) out.set(today, Math.max(0, now.get(today)! - added));
  return out;
}

/** Траты за 7 дней (расходы в рублях; другие валюты в график не идут). fresh — только что записанные строки. */
export async function moneyPanel(s: Store, u: User, today: string, fresh: number[] = []): Promise<Panel> {
  const from = addDays(today, -(DAYS - 1));
  const prevFrom = addDays(from, -DAYS);
  const rows = (await s.moneyRange(u.id, prevFrom, today)).filter((m) => m.kind === "expense" && (m.currency || "RUB").toUpperCase() === "RUB");
  const sumDay = (list: MoneyRow[], day: string) => list.filter((m) => m.day_key === day).reduce((a, m) => a + m.amount, 0);
  const points = daysOf(today, DAYS).map((day) => ({ day, v: Math.round(sumDay(rows, day)) }));
  const skip = new Set(fresh);
  const week = points.reduce((a, p) => a + (p.v ?? 0), 0);
  const prev = rows.filter((m) => m.day_key < from).reduce((a, m) => a + m.amount, 0);
  const cats = new Map<string, number>();
  for (const m of rows.filter((x) => x.day_key === today)) cats.set(m.category || "другое", (cats.get(m.category || "другое") ?? 0) + m.amount);
  const numbers: PanelNumber[] = [{ label: "За 7 дней", v: Math.round(week), fmt: "rub" }];
  if (prev > 0) numbers.push({ label: "К прошлым 7", v: Math.round(week - prev), fmt: "rub", sign: true, delta: deltaOf(week - prev, "down") });
  return {
    mode: "money", open: "self", key: "money", title: `Траты · ${DAYS} дней`, period: { from, to: today }, numbers,
    chart: { type: "bars", fmt: "rub", points, today, todayFrom: Math.round(sumDay(rows.filter((m) => !skip.has(m.id)), today)), better: "down" },
    cats: [...cats].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, v]) => ({ name: name.charAt(0).toUpperCase() + name.slice(1), v: Math.round(v) })),
    full: { href: "/stats/money", label: "Деньги на сайте" }, compact: { hold_ms: HOLD },
  };
}

/** Привычка отмечена: серия (было → стало), две недели точками, «N из M за 30 дней».
 *  calm — открыли щелчком в виджете (GET /api/habits/:id/panel): ничего не «бежит» и не вспыхивает, серии нет (решение владельца
 *  07.12.2026: в такой панели ни строки расписания, ни «N подряд»), зато поле habit — ряд «Сегодня», напоминания, расписание. */
export async function habitPanel(s: Store, u: User, habitId: number, today: string, { calm = false } = {}): Promise<Panel | null> {
  const h = await s.habit(habitId);
  if (!h || h.user_id !== u.id) return null;
  const { stats: st, byDay: marks } = await habitStatsWithMarks(s, u, h, today);
  const cells = new Map(st.year.map((c) => [c.day, c] as const));
  const from = addDays(today, -13);
  const points = daysOf(today, 14).map((day): PanelPoint => {
    const c = cells.get(day);
    const s = c?.s;
    if (s === "done") return { day, v: 1 };
    if (!c || s === "rest" || s === "off" || s === "wait") return { day, v: null };
    if (c.k === "skip") return { day, v: 0, k: "skip" };
    if (c.k === "part") return { day, v: 0, k: "part", p: c.p ?? 0 };
    return s === "today" ? { day, v: 0, k: "today" } : { day, v: 0 };
  });
  const doneToday = cells.get(today)?.s === "done";
  const base: Panel = {
    mode: "habit", open: "self", key: `habit:${h.id}`, title: h.title, period: { from, to: today },
    chart: { type: "dots", fmt: "int", points, today, todayFrom: doneToday && !calm ? 0 : null, better: "up" },
    numbers: [
      { label: "Рекорд", v: st.best, fmt: "int" },
      { label: "За 30 дней", v: st.rate30.done, of: st.rate30.planned, fmt: "int" },
    ],
    full: { href: `/habits?h=${h.id}`, label: "Привычка на сайте" }, compact: { hold_ms: HOLD },
  };
  if (!calm) return { ...base, streak: { from: doneToday ? Math.max(0, st.streak - 1) : st.streak, to: st.streak, best: st.best } };
  const need = perDayOf(h);
  const y = addDays(today, -1);
  const current = seenOf(marks.get(today), need);
  const live = { ...h, status: "active" };
  // Доля дуги округлена. Для кнопок в истории нужен точный снимок дня, включая автоматический пропуск.
  for (const point of points) {
    if (point.v == null || !dueOn(live, point.day)) continue;
    const { status, count } = seenOf(marks.get(point.day), need);
    point.seen = { status, count };
  }
  const yesterday = y >= h.start_date && dueOn(live, y)
    ? { day: y, need, ...seenOf(marks.get(y), need) }
    : null;
  let next: string | null = null;
  for (let i = 1; i <= 60 && !next; i++) if (dueOn(live, addDays(today, i))) next = addDays(today, i);
  return {
    ...base,
    habit: {
      id: h.id, due: dueOn(live, today), next, status: current.status,
      count: current.count, need, days: h.days, every: everyOf(h),
      every_from: everyOf(h) > 1 ? h.every_from ?? h.start_date : null, start_date: h.start_date, end_date: h.end_date,
      times: timesOf(h), quiet: Boolean(h.quiet), ask: u.habit_first, yesterday,
    },
  };
}

/** Игры за 7 дней — ответ на вопрос «сколько я играл?» (трекер программы на ПК пишет итог дня целиком). */
export async function gamesPanel(s: Store, u: User, today: string): Promise<Panel> {
  const from = addDays(today, -(DAYS - 1));
  const prevFrom = addDays(from, -DAYS);
  const rows = await s.activityRange(u.id, prevFrom, today);
  const min = (day: string) => {
    const list = rows.filter((r) => r.day_key === day);
    return list.length ? Math.round(list.reduce((a, r) => a + r.games.reduce((x, g) => x + g.sec, 0), 0) / 60) : null;
  };
  const points = daysOf(today, DAYS).map((day) => ({ day, v: min(day) }));
  const prev = daysOf(addDays(from, -1), DAYS).map(min);
  const week = points.reduce((a, p) => a + (p.v ?? 0), 0);
  const base: Panel = {
    mode: "activity", open: "self", key: "games", title: `Игры · ${DAYS} дней`, period: { from, to: today }, numbers: [],
    full: { href: "/stats/pc", label: "Компьютер на сайте" }, compact: { hold_ms: HOLD_ANSWER }, answer: true,
  };
  if (!points.some((p) => p.v != null)) return { ...base, empty: "Программа на ПК за эти дни игр не видела." };
  const numbers: PanelNumber[] = [{ label: "За 7 дней", v: week, fmt: "hm" }];
  if (prev.some((v) => v != null)) {
    const p = prev.reduce<number>((a, v) => a + (v ?? 0), 0);
    numbers.push({ label: "К прошлым 7", v: week - p, fmt: "hm", sign: true, delta: deltaOf(week - p, "down") });
  }
  return { ...base, numbers, chart: { type: "bars", fmt: "hm", points, today, better: "down", partial: true } };
}

/** Сделано задач по дням за 7 дней — ответ на «сколько я сделал?». */
export async function tasksPanel(s: Store, u: User, today: string, at: Date): Promise<Panel> {
  const from = addDays(today, -(DAYS - 1));
  // С запасом в сутки по обе стороны: день считается по часовому поясу человека.
  const rows = await s.doneTasksBetween(u.id, new Date(at.getTime() - (DAYS + 1) * 86_400_000), new Date(at.getTime() + 86_400_000));
  const count = new Map<string, number>();
  for (const t of rows) if (t.done_at) { const d = t.done_day ?? dayKey(new Date(t.done_at), u.tz); count.set(d, (count.get(d) ?? 0) + 1); }
  const points = daysOf(today, DAYS).map((day) => ({ day, v: count.get(day) ?? 0 }));
  const week = points.reduce((a, p) => a + (p.v ?? 0), 0);
  const base: Panel = {
    mode: "tasks", open: "self", key: "tasks", title: `Задачи · ${DAYS} дней`, period: { from, to: today }, numbers: [],
    full: { href: "/plans", label: "Планы на сайте" }, compact: { hold_ms: HOLD_ANSWER }, answer: true,
  };
  if (!week) return { ...base, empty: "За эти дни сделанных задач нет." };
  return {
    ...base,
    numbers: [{ label: "Сделано за 7 дней", v: week, fmt: "int" }, { label: "Лучший день", v: Math.max(...points.map((p) => p.v ?? 0)), fmt: "int" }],
    chart: { type: "bars", fmt: "int", points, today, better: "up", partial: true },
  };
}

/** О чём вопрос — по словам самого вопроса (поля «о каком числе» в разборе пока нет; ревью, волна 3). null — без графика. */
export function askTopic(text: string): "steps" | "games" | "tasks" | "sleep" | "summary" | "weight" | null {
  const t = text.toLowerCase().replace(/ё/g, "е");
  if (/(^|[^а-я])итог(и|а)?([^а-я]|$)|как прош(ел|ла|ло)\s+(мой\s+|моя\s+|этот\s+|эта\s+)?(день|недел|месяц)/.test(t)) return "summary";
  // \b в JS не знает кириллицы — граница слова вручную.
  if (/(^|[^а-я])шаг|прош[её]л|находил/.test(t)) return "steps";
  if (/игра(л|ла|ю|ешь)|(^|[^а-я])игр(ы|ах|ам)([^а-я]|$)|в игр/.test(t)) return "games";
  if (/задач/.test(t) && /(сделал|выполнил|закрыл|сделано|выполнено)/.test(t)) return "tasks";
  if (/(как|сколько).{0,20}(спал|сон|сплю)/.test(t)) return "sleep";
  if (/(^|[^а-я])вес([^а-я]|$)|сколько.{0,12}вешу|похудел|поправил(ся|ась)/.test(t)) return "weight";
  return null;
}

/** График к ответу на вопрос: шаги, игры, задачи, сон, вес, итог. Не о них — без панели. */
export async function answerPanel(s: Store, u: User, text: string, today: string, at: Date): Promise<Panel | null> {
  const topic = askTopic(text);
  if (topic === "steps") return metricPanel(s, u, "steps", today, [], true);
  if (topic === "sleep") return metricPanel(s, u, "sleep_hours", today, [], true);
  if (topic === "weight") return metricPanel(s, u, "weight", today, [], true);
  if (topic === "games") return gamesPanel(s, u, today);
  if (topic === "tasks") return tasksPanel(s, u, today, at);
  if (topic === "summary") return summaryPanel(s, u, today, at, summaryTabOf(text), true);
  return null;
}

// --- итог дня, недели, месяца ---
// Цифры итога строит код из базы, слова — у Рины в облачке (вечерний итог, scheduler.ts). Вкладки «День · Неделя · Месяц»:
// неделя и месяц — календарные (пн–вс, 1-е–последнее); без сравнений (решение владельца 01.12.2026).

/** Строки итога: в этом порядке; «только то, что было» — показатель без данных за период строки не получает. */
const SUMMARY_ROWS: { key: string; icon: string; label: string; fmt: PanelFmt; avg: boolean }[] = [
  { key: "sleep", icon: "😴", label: "Сон", fmt: "hm", avg: true },
  { key: "steps", icon: "👣", label: "Шаги", fmt: "int", avg: true },
  { key: "habits", icon: "🔁", label: "Привычки", fmt: "int", avg: false },
  { key: "tasks", icon: "✔", label: "Задачи", fmt: "int", avg: false },
  { key: "games", icon: "🎮", label: "Игры", fmt: "hm", avg: false },
  { key: "money", icon: "💸", label: "Траты", fmt: "rub", avg: false },
  { key: "rating", icon: "⭐", label: "Оценка дня", fmt: "x10", avg: true },
];
const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
function monthEnd(d: string): string {
  let x = d;
  while (addDays(x, 1).slice(0, 7) === d.slice(0, 7)) x = addDays(x, 1);
  return x;
}
const weekStart = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
function span(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Итог: строки за сегодня, эту неделю и этот месяц (Panel.summary). tab — вкладка сначала; по умолчанию в воскресенье —
 *  «Неделя» (ревью: вечером воскресенья — неделя против прошлой вместо итога дня). */
export async function summaryPanel(s: Store, u: User, today: string, at: Date, tab?: SummaryTab, answer = false): Promise<Panel> {
  const from = [monthStart(today), addDays(today, -(DAYS - 1)), weekStart(today)].sort()[0];
  const metrics = await metricsWithSleep(s, u.id, from, today);
  const sleep = byDay(metrics, "sleep_hours"), steps = byDay(metrics, "steps"), rating = byDay(metrics, "rating_day");
  const money = new Map<string, number>();
  for (const m of await s.moneyRange(u.id, from, today)) {
    if (m.kind === "expense" && (m.currency || "RUB").toUpperCase() === "RUB") money.set(m.day_key, (money.get(m.day_key) ?? 0) + m.amount);
  }
  const games = new Map<string, number>();
  for (const a of await s.activityRange(u.id, from, today)) games.set(a.day_key, (games.get(a.day_key) ?? 0) + a.games.reduce((x, g) => x + g.sec, 0) / 60);
  // Сделанные задачи: с запасом в сутки по обе стороны — день считается по часовому поясу человека.
  const tasks = new Map<string, number>();
  for (const t of await s.doneTasksBetween(u.id, new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000), new Date(at.getTime() + 86_400_000))) {
    if (!t.done_at) continue;
    const d = t.done_day ?? dayKey(new Date(t.done_at), u.tz);
    if (d >= from && d <= today) tasks.set(d, (tasks.get(d) ?? 0) + 1);
  }
  // Привычки по дням: сколько шло и сколько сделано (сетка месяца — та же, что у сайта).
  const due = new Map<string, number>(), done = new Map<string, number>();
  for (let m = monthStart(from); m <= today; m = addDays(monthEnd(m), 1)) {
    for (const h of await habitMonth(s, u, m.slice(0, 7), today)) {
      for (const d of h.days) {
        if (!d.due || d.day < from || d.day > today || d.day < h.start_date) continue;
        due.set(d.day, (due.get(d.day) ?? 0) + 1);
        if (d.status === "done") done.set(d.day, (done.get(d.day) ?? 0) + 1);
      }
    }
  }
  // Значение дня (null — данных нет): сон и игры — в минутах; траты и задачи — 0, если в день ничего не было; привычки — % дня.
  const dayV = (key: string, d: string): number | null => {
    if (d > today) return null;
    if (key === "sleep") return sleep.has(d) ? sleep.get(d)! * 60 : null;
    if (key === "steps") return steps.get(d) ?? null;
    if (key === "rating") return rating.get(d) ?? null;
    if (key === "games") return games.get(d) ?? null;
    if (key === "money") return money.get(d) ?? 0;
    if (key === "tasks") return tasks.get(d) ?? 0;
    if (key === "habits") return due.get(d) ? Math.round(((done.get(d) ?? 0) / due.get(d)!) * 100) : null;
    return null;
  };
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const known = (key: string, days: string[]) => days.map((d) => dayV(key, d)).filter((v): v is number => v != null);
  // Без сравнений и пометок «+18 мин» (решение владельца 01.12.2026): только сколько и столбики по дням.
  const view = (cur: string[], bars: string[], perDay: boolean): SummaryView => {
    const rows: SummaryRow[] = [];
    for (const row of SUMMARY_ROWS) {
      let v: number, of: number | undefined;
      if (row.key === "habits") {
        of = sum(cur.map((d) => due.get(d) ?? 0));
        if (!of) continue;
        v = sum(cur.map((d) => done.get(d) ?? 0));
      } else {
        const xs = known(row.key, cur);
        v = row.avg ? avg(xs) : sum(xs);
        if (!xs.length || (!row.avg && v <= 0)) continue;
      }
      rows.push({
        key: row.key, icon: row.icon, label: row.label, v: round(v, row.fmt), fmt: row.fmt, ...(of != null ? { of } : {}),
        bars: bars.map((d) => { const x = dayV(row.key, d); return x == null ? null : round(x, row.fmt); }), at: bars.indexOf(today),
      });
    }
    return { from: cur[0], to: cur.at(-1)!, rows, avg: !perDay };
  };
  const wk = weekStart(today), mo = monthStart(today);
  const summary: NonNullable<Panel["summary"]> = {
    tab: tab ?? (new Date(`${today}T12:00:00Z`).getUTCDay() === 0 ? "week" : "day"),
    day: view([today], daysOf(today, DAYS), true),
    week: view(span(wk, today), span(wk, addDays(wk, 6)), false),
    month: view(span(mo, today), span(mo, monthEnd(today)), false),
  };
  return {
    mode: "summary", open: "self", key: "summary", title: "Итог", period: { from: today, to: today }, numbers: [],
    full: { href: `/diary/${today}`, label: "Дневник дня на сайте" }, compact: { hold_ms: HOLD_ANSWER }, summary, ...(answer ? { answer: true } : {}),
  };
}

/** Вкладка итога по словам вопроса: «итог недели», «как прошёл месяц». */
export function summaryTabOf(text: string): SummaryTab {
  const t = text.toLowerCase();
  return /недел/.test(t) ? "week" : /месяц/.test(t) ? "month" : "day";
}

/** Шаги панели после записи — в порядке карточек ответа, один режим — один шаг, не больше PANELS_MAX.
 *  Сон, вес, оценка (показатели METRIC_VIEW), траты, отметки привычек; планы — шагом только в очереди с другими делами. */
export async function writtenPanels(s: Store, u: User, today: string, changes: Change[], marks: { habitId: number; status: string }[]): Promise<Panel[]> {
  const out: Panel[] = [];
  const seen = new Set<string>();
  const metricFresh = new Map<string, number[]>();
  const moneyFresh: number[] = [];
  const order: { key: string; make: () => Promise<Panel | null>; change: Panel["change"] }[] = [];
  const habits = new Map<string, number>();
  for (const m of marks) if (m.status === "done") {
    const h = await s.habit(m.habitId);
    if (h && h.user_id === u.id) habits.set(h.title, h.id);
  }
  for (const c of changes) {
    if (c.kind === "metric" && c.ref) {
      const row = await s.metric(c.ref.id);
      if (!row || !WRITTEN_KEYS.has(row.key)) continue;
      const fresh = metricFresh.get(row.key) ?? [];
      fresh.push(row.id);
      metricFresh.set(row.key, fresh);
      const slot = `metric:${row.key}`;
      if (!seen.has(slot)) { seen.add(slot); order.push({ key: slot, make: () => metricPanel(s, u, row.key, today, metricFresh.get(row.key)), change: { label: c.title, value: c.detail ?? "", id: `metrics:${row.id}` } }); }
    } else if (c.kind === "money" && c.ref) {
      const row = await s.money(c.ref.id);
      if (!row || row.kind !== "expense") continue;
      moneyFresh.push(row.id);
      if (!seen.has("money")) { seen.add("money"); order.push({ key: "money", make: () => moneyPanel(s, u, today, moneyFresh), change: { label: c.title, value: c.detail ?? "", id: `money:${row.id}` } }); }
    } else if (c.kind === "mark" && habits.has(c.title) && /отмечено/.test(c.detail ?? "")) {
      const id = habits.get(c.title)!;
      const slot = `habit:${id}`;
      if (!seen.has(slot)) { seen.add(slot); order.push({ key: slot, make: () => habitPanel(s, u, id, today), change: { label: c.title, value: "отмечено" } }); }
    } else if (c.kind === "event" && c.ref && !seen.has("plans")) {
      const ev = await s.event(c.ref.id);
      if (!ev) continue;
      seen.add("plans");
      const p: Panel = {
        mode: "plans", open: "self", key: "plans", title: "Планы", period: { from: ev.date_iso, to: ev.date_iso }, numbers: [],
        full: { href: "/plans", label: "Планы на сайте" }, compact: { hold_ms: HOLD }, plan: { day: ev.date_iso, id: ev.id },
      };
      order.push({ key: "plans", make: async () => p, change: { label: ev.title, value: ev.time || "", id: `events:${ev.id}` } });
    }
  }
  for (const o of order.slice(0, PANELS_MAX)) {
    const p = await o.make();
    if (p) out.push({ ...p, change: o.change });
  }
  // Один план — не очередь: «Планы» выезжают сами, как раньше (clock.js watchPlans).
  return out.length === 1 && out[0].mode === "plans" ? [] : out;
}
