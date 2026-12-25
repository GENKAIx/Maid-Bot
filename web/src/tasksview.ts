import { MONTHS, MONTHS_GEN, addDays, plural, shortDay } from "./format";
import { rangeText } from "./habitpanel";
import type { EventRow, TaskGroupsData } from "./types";

// Страница «Планы → Задачи» и её «Подробная статистика» (решения владельца 06.12.2026, ревью страницы задач, вариант Б; решение 77
// в docs/ДИЗАЙН.md): расчёты без React — подписи таблицы, сортировка и отбор, модели графиков и выводы словами, форма листа задачи.
// Данные — GET /api/tasks/all и GET /api/tasks/stats (сервер: api/tasks.ts, taskstats.ts; каталог 08 «Итоги задач»).
// Проверка — web/test/tasks-view.test.ts.

/** Строка таблицы «Все задачи» (GET /api/tasks/all). */
export interface TaskItem {
  group_id?: number | null;
  id: number;
  title: string;
  category: string;
  priority: string;
  due_date: string | null;
  notes: string;
  status: string;
  pos: number | null;
  created_at: string;
  done_at: string | null;
  closed_at: string | null;
  /** Местный день записи и сколько календарных дней с него прошло. */
  added_day: string;
  age_days: number;
  added_text: string;
  /** Только дата: «28 ноя» (другой год — «28 ноя 2025»). */
  added_date_text: string;
  /** Местные дни отметки и закрытия в поясе человека (сервер, users.tz); нет — null. */
  done_day: string | null;
  closed_day: string | null;
  due_text: string | null;
  overdue: boolean;
}
export type TaskFilter = "open" | "closed" | "all";
export interface TasksAll extends TaskGroupsData {
  grouped_events?: EventRow[];
  grouped_events_more?: boolean;
  planned_count?: number;
  overdue_count?: number;
  status: TaskFilter;
  today: string;
  more: boolean;
  limit: number;
  counts: { open: number; closed: number };
  categories: { name: string; n: number }[];
  tasks: TaskItem[];
}
export interface TaskDay { day: string; done: number; added: number }
export interface TaskStatsData {
  today: string;
  from: string;
  to: string;
  first: string | null;
  months: { month: string; done: number; added: number }[];
  days: TaskDay[];
  weekdays: number[];
  dayparts: { morning: number; day: number; evening: number; night: number };
  categories: { name: string; done: number }[];
  range: { done: number; added: number; addedOpen: number };
  kpis: {
    open: number; overdue: number; month: string; doneThisMonth: number; prevMonth: string; donePrevMonth: number;
    avgDays: number | null; medianDays: number | null; n: number; weekStreak: number; weekCounted: boolean;
  };
  calendar: { from: string; to: string; days: { day: string; done: number }[] };
}

const MONTH_PREP = ["январе", "феврале", "марте", "апреле", "мае", "июне", "июле", "августе", "сентябре", "октябре", "ноябре", "декабре"];
const MONTH_SHORT = MONTHS_GEN.map((m) => m.slice(0, 3));
const WD_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const monthIdx = (month: string) => Number(month.slice(5, 7)) - 1;
/** «в декабре» — предложный падеж месяца ГГГГ-ММ. */
export const inMonth = (month: string) => `в ${MONTH_PREP[monthIdx(month)]}`;
export const tasksText = (n: number) => `${n} ${plural(n, "задача", "задачи", "задач")}`;
/** «сделана 1 задача», «сделаны 2 задачи», «сделано 5 задач» — глагол согласован с числом (21 — «сделана», 11 — «сделано»). */
export const doneText = (n: number) => `${plural(n, "сделана", "сделаны", "сделано")} ${tasksText(n)}`;
export const daysText = (n: number) => `${n} ${plural(n, "день", "дня", "дней")}`;
/** Число с одной десятой через запятую: 2.5 → «2,5», 3 → «3». */
export const num1 = (x: number) => String(Math.round(x * 10) / 10).replace(".", ",");

// ——— Таблица «Все задачи» ———

/** Вторая строка колонки «Добавлена»: «сегодня», «вчера», «8 дней назад» (решение владельца: видно, сколько дней прошло). */
export function agoText(age: number): string {
  return age <= 0 ? "сегодня" : age === 1 ? "вчера" : `${age} ${plural(age, "день", "дня", "дней")} назад`;
}

export type SortKey = "title" | "cat" | "added" | "due";
export interface Sort { key: SortKey; dir: 1 | -1 }
/** По умолчанию — «Добавлена», новые сверху (как на снимке владельца, вариант Б). */
export const DEFAULT_SORT: Sort = { key: "added", dir: -1 };
/** Направление, с которого начинается колонка: даты записи — новые сверху, остальное — по алфавиту и по сроку. */
const FIRST_DIR: Record<SortKey, 1 | -1> = { title: 1, cat: 1, added: -1, due: 1 };
/** Щелчок по заголовку колонки: та же колонка — направление наоборот, другая — её первое направление. */
export function nextSort(cur: Sort, key: SortKey): Sort {
  return cur.key === key ? { key, dir: cur.dir === 1 ? -1 : 1 } : { key, dir: FIRST_DIR[key] };
}
/** Для aria-sort у заголовка колонки. */
export const ariaSort = (s: Sort, key: SortKey): "ascending" | "descending" | "none" => (s.key !== key ? "none" : s.dir === 1 ? "ascending" : "descending");
/** Подпись направления: «новые сверху», «А–Я»… — в подсказке кнопки колонки. */
export function sortHint(s: Sort): string {
  if (s.key === "added") return s.dir === -1 ? "новые сверху" : "старые сверху";
  if (s.key === "due") return s.dir === 1 ? "ближний срок сверху" : "дальний срок сверху";
  return s.dir === 1 ? "от А до Я" : "от Я до А";
}

const byAdded = (a: TaskItem, b: TaskItem) => a.created_at.localeCompare(b.created_at) || a.id - b.id;
/** День, который колонка «Срок и статус» показывает у закрытой: отметки у сделанной, закрытия у остальных. */
const statusDay = (t: TaskItem) => (t.status === "done" ? t.done_day ?? t.closed_day : t.closed_day) ?? "";
/** Сортировка таблицы. Пустое (нет категории, нет срока) — всегда внизу, в любом направлении; равные — новые сверху.
 *  «Срок и статус»: у закрытой срок не виден, поэтому сначала открытые со сроком (по сроку), потом открытые без срока, внизу
 *  закрытые — по показанному дню («сделана 5 дек»), свежие сверху, в любом направлении. */
export function sortTasks(rows: TaskItem[], s: Sort): TaskItem[] {
  const rank = (t: TaskItem) => (s.key === "cat" ? (t.category.trim() ? 0 : 1)
    : s.key === "due" ? (t.status !== "open" ? 2 : t.due_date ? 0 : 1) : 0);
  const cmp = (a: TaskItem, b: TaskItem): number => {
    if (s.key === "added") return byAdded(a, b);
    if (s.key === "title") return a.title.localeCompare(b.title, "ru", { sensitivity: "base" });
    if (s.key === "cat") return a.category.localeCompare(b.category, "ru", { sensitivity: "base" });
    return a.due_date!.localeCompare(b.due_date!);
  };
  return [...rows].sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    if (ra !== rb) return ra - rb;
    if (ra === 2) return statusDay(b).localeCompare(statusDay(a)) || byAdded(b, a);
    return (ra ? 0 : cmp(a, b) * s.dir) || byAdded(b, a);
  });
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, "е");
/** Отбор: категория (null — все) и поиск — все слова запроса в названии или заметке, без учёта регистра и «ё». */
export function matchTask(t: Pick<TaskItem, "category" | "title" | "notes">, cat: string | null, q: string): boolean {
  if (cat !== null && t.category.trim() !== cat) return false;
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = norm(`${t.title} ${t.notes}`);
  return words.every((w) => hay.includes(w));
}

/** У планов свои номера, расписание и отметки. Их нет среди задач, доступных для массовой смены срока. */
export function boardPlans(data: TasksAll | null, cat: string | null, q: string) {
  const cards = new Map<number, { active: EventRow[]; done: EventRow[] }>();
  const counts = { open: 0, closed: 0 };
  if (!data?.grouped_events) return { cards, counts };
  const groups = new Set(data.task_groups?.map(g => g.id));
  for (const e of data.grouped_events) {
    if (!e.group_id || !groups.has(e.group_id)) continue;
    const done = e.status === "done";
    if (!done && e.status !== "active") continue;
    const key = done ? "closed" : "open";
    counts[key]++;
    if (data.status !== "all" && data.status !== key) continue;
    if (!matchTask({ category: "", title: e.title, notes: e.details ?? "" }, cat, q)) continue;
    let card = cards.get(e.group_id);
    if (!card) { card = { active: [], done: [] }; cards.set(e.group_id, card); }
    (done ? card.done : card.active).push(e);
  }
  return { cards, counts };
}

export function planWhen(e: EventRow, today: string) {
  const day = e.date_iso === today ? "сегодня" : e.date_iso === addDays(today, 1) ? "завтра" :
    e.date_iso === addDays(today, -1) ? "вчера" : dayText(e.date_iso, today);
  return { day, time: e.time ? e.time + (e.end_time ? "–" + e.end_time : "") : "" };
}

/** Чипы категорий: порядок — как у сервера (частые первыми), число — сколько таких в показанном списке (открытых, закрытых
 *  или всех); категории, которых нет в списке сервера, но есть в строках, — в конце. Пустая категория чипа не даёт. */
export function catChips(rows: TaskItem[], categories: { name: string }[]): { name: string; n: number }[] {
  const n = new Map<string, number>();
  for (const t of rows) { const c = t.category.trim(); if (c) n.set(c, (n.get(c) ?? 0) + 1); }
  const names = categories.map((c) => c.name.trim()).filter(Boolean);
  for (const c of n.keys()) if (!names.includes(c)) names.push(c);
  return [...new Set(names)].map((name) => ({ name, n: n.get(name) ?? 0 }));
}

/** Цвет точки категории. Категория — свободный текст (её ставит горничная или человек в листе): цвет берётся по имени из пяти
 *  своих токенов категорий задач `--tcat-1…5` (styles.css, пара для тёмной темы; ДИЗАЙН, глава 2) — не из статусных (`--green`,
 *  `--red`, `--orange`) и не из чужих сущностей (`--c-work`, `--c-game`…). У одной категории цвет один на всех экранах и не скачет,
 *  когда меняется частота. Двум категориям может выпасть один цвет — название всегда рядом. Без категории — серый. */
export const CAT_TOKENS = ["--tcat-1", "--tcat-2", "--tcat-3", "--tcat-4", "--tcat-5"];
export function catColor(name: string): string {
  const s = name.trim();
  if (!s) return "var(--grey)";
  // Начало 5 и множитель 43 подобраны так, что частые «Дом, Покупки, Здоровье, Работа, Личное» получают пять разных цветов.
  let h = 5;
  for (const ch of s.toLowerCase()) h = (h * 43 + ch.codePointAt(0)!) >>> 0;
  return `var(${CAT_TOKENS[h % CAT_TOKENS.length]})`;
}

const dayText = (day: string, today: string) => shortDay(day) + (day.slice(0, 4) !== today.slice(0, 4) ? ` ${day.slice(0, 4)}` : "");

export type StatusChip = { text: string; tone: "" | "bad" | "accent" | "fire" | "good"; icon?: "flag" | "check" };
/** Колонка «Срок и статус». Открытая: срок («сегодня» — акцентом, «завтра», «до 20 дек», «просрочено, до 1 дек» — красным) и
 *  «важно»; без срока — пусто. Закрытая: «сделана 4 дек», «стала планом», «не буду · 4 дек», «пропущена · 4 дек». */
export function statusChips(t: TaskItem, today: string): StatusChip[] {
  const out: StatusChip[] = [];
  if (t.status === "open") {
    const d = t.due_date;
    if (d) {
      if (d < today) out.push({ text: `просрочено, до ${dayText(d, today)}`, tone: "bad" });
      else if (d === today) out.push({ text: "сегодня", tone: "accent" });
      else if (d === addDays(today, 1)) out.push({ text: "завтра", tone: "" });
      else out.push({ text: `до ${dayText(d, today)}`, tone: "" });
    }
    if (t.priority === "high") out.push({ text: "важно", tone: "fire", icon: "flag" });
    return out;
  }
  // День — с сервера, в поясе человека (done_day, closed_day), как «Добавлена» и итоги, а не в поясе браузера.
  const day = statusDay(t) || null;
  const at = day ? ` · ${dayText(day, today)}` : "";
  if (t.status === "done") out.push({ text: day ? `сделана ${dayText(day, today)}` : "сделана", tone: "good", icon: "check" });
  else if (t.status === "planned") out.push({ text: "стала планом", tone: "" });
  else if (t.status === "failed") out.push({ text: `не буду${at}`, tone: "" });
  else if (t.status === "dodged") out.push({ text: `пропущена${at}`, tone: "" });
  return out;
}
/** Закрытую можно вернуть в открытые (POST /api/tasks/:id {status: "open"}), кроме ставшей планом — она живёт планом. */
export const canReopen = (t: TaskItem) => t.status === "done" || t.status === "failed" || t.status === "dodged";
/** Править в листе можно всё, кроме ставшей планом (сервер отвечает 409). */
export const canEdit = (t: TaskItem) => t.status !== "planned";

/** Лист открыт, а задачу тем временем отметили, вернули или убрали где-то ещё (свежий список с сервера): причина — или null.
 *  fresh — та же задача в новом списке; нет её (ушла из показанного отбора, в корзину) — тоже «изменили». */
export function staleTask(orig: Pick<TaskItem, "status">, fresh: Pick<TaskItem, "status"> | undefined): string | null {
  if (!fresh) return "задачу уже отметили или убрали в другом месте";
  if (fresh.status === orig.status) return null;
  return fresh.status === "done" ? "задачу уже отметили сделанной в другом месте" : fresh.status === "open" ? "задачу уже вернули в другом месте" : "задачу уже изменили в другом месте";
}

// ——— Лист задачи (screens/TaskEdit.tsx) ———

export const TITLE_MAX = 200, CATEGORY_MAX = 40, NOTES_MAX = 2000;
export interface TaskForm { title: string; category: string; due: string; high: boolean; notes: string }
export function taskFormOf(t?: Pick<TaskItem, "title" | "category" | "due_date" | "priority" | "notes">, init: Partial<TaskForm> = {}): TaskForm {
  return {
    title: t?.title ?? "", category: t?.category ?? "", due: t?.due_date ?? "", high: t?.priority === "high", notes: t?.notes ?? "", ...init,
  };
}
/** Что мешает сохранить — словами; null — можно. */
export function taskProblem(f: TaskForm): string | null {
  if (!f.title.trim()) return "Напишите, что нужно сделать";
  if (f.title.trim().length > TITLE_MAX) return `Название — не длиннее ${TITLE_MAX} знаков`;
  if (f.category.trim().length > CATEGORY_MAX) return `Категория — не длиннее ${CATEGORY_MAX} знаков`;
  if (f.notes.trim().length > NOTES_MAX) return `Заметка — не длиннее ${NOTES_MAX} знаков`;
  if (f.due && !/^\d{4}-\d{2}-\d{2}$/.test(f.due)) return "Срок — дата целиком";
  return null;
}
/** Тело запроса: новой задачи (POST /api/tasks) — все поля; правки (POST /api/tasks/:id) — только изменённые. «Важно» снято —
 *  normal (у «неважной» low — low остаётся, пока «важно» не трогали). */
export function taskBody(f: TaskForm, orig?: Pick<TaskItem, "title" | "category" | "due_date" | "priority" | "notes">): Record<string, unknown> {
  const title = f.title.trim(), category = f.category.trim(), notes = f.notes.trim(), due = f.due || null;
  const priority = f.high ? "high" : orig?.priority === "low" ? "low" : "normal";
  if (!orig) return { title, category, due_date: due, priority, notes };
  const b: Record<string, unknown> = {};
  if (title !== orig.title) b.title = title;
  if (category !== orig.category.trim()) b.category = category;
  if (due !== orig.due_date) b.due_date = due;
  if (f.high !== (orig.priority === "high")) b.priority = priority;
  if (notes !== orig.notes.trim()) b.notes = notes;
  return b;
}

// ——— «Добавлено и сделано по месяцам» ———

export interface MonthBar { month: string; short: string; name: string; done: number; added: number; cur: boolean; none: boolean }
/** Последние n месяцев (6 или 12) из months сервера. none — месяц раньше первой записи («записей ещё не было»). */
export function monthBars(months: TaskStatsData["months"], first: string | null, n: number): MonthBar[] {
  const cur = months.at(-1)?.month ?? "";
  return months.slice(-n).map((m) => ({
    month: m.month, short: MONTH_SHORT[monthIdx(m.month)], name: MONTHS[monthIdx(m.month)], done: m.done, added: m.added,
    cur: m.month === cur, none: first === null || m.month < first.slice(0, 7),
  }));
}
/** Подсказка столбика месяца. */
export function monthTip(m: MonthBar, thisYear: number): string {
  const name = `${m.name}${Number(m.month.slice(0, 4)) !== thisYear ? ` ${m.month.slice(0, 4)}` : ""}`;
  return m.none ? `${name}: записей ещё не было` : `${name}${m.cur ? " (идёт)" : ""}: сделано ${m.done}, добавлено ${m.added}`;
}
/** Вывод словами под графиком месяцев. */
export function monthsText(bars: MonthBar[]): string {
  const real = bars.filter((m) => !m.none);
  if (!real.length) return "Задач пока нет. Столбики появятся после первой записи.";
  const cur = bars.at(-1)!;
  if (!real.some((m) => m.done)) return "Пока ни одной сделанной задачи: столбик «сделано» появится после первой.";
  if (real.length === 1) {
    const next = MONTH_PREP[(monthIdx(cur.month) + 1) % 12];
    return `Пока виден один месяц: ${inMonth(cur.month)} ${doneText(cur.done)}. Сравнение появится в ${next}.`;
  }
  const prev = bars.at(-2)!;
  let t = `${cap(inMonth(cur.month))} пока ${cur.done}, ${inMonth(prev.month)} было ${prev.done}.`;
  const best = real.filter((m) => !m.cur).reduce<MonthBar | null>((a, m) => (!a || m.done > a.done ? m : a), null);
  if (best && best !== prev && best.done > prev.done) t += ` Больше всего — ${inMonth(best.month)}: ${best.done}.`;
  if (real.length >= 3) {
    const last3 = real.slice(-3), more = last3.reduce((s, m) => s + m.added - m.done, 0);
    t += more > 0 ? ` За 3 месяца добавили на ${more} больше, чем сделали, — список растёт.` : " За 3 месяца сделали не меньше, чем добавили.";
  }
  return t;
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ——— «Когда закрываете» ———

/** Части суток по местному часу отметки (как сервер, taskstats.ts daypartOf): утро 5–12, день 12–17, вечер 17–23, ночь 23–5. */
export const DAYPARTS = [
  { id: "morning", title: "Утро", when: "утром" }, { id: "day", title: "День", when: "днём" },
  { id: "evening", title: "Вечер", when: "вечером" }, { id: "night", title: "Ночь", when: "ночью" },
] as const;
export const WEEK_SHORT = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"];
const WEEK_DAT = ["по понедельникам", "по вторникам", "по средам", "по четвергам", "по пятницам", "по субботам", "по воскресеньям"];
const WEEK_NAME = ["понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"];
/** Сколько сделанных нужно, чтобы говорить «чаще всего». */
export const WHEN_MIN = 3;
/** Единственный максимум (индекс) или -1: все нули или максимум у нескольких — «чаще всего» не говорим. */
export function soleMax(xs: number[]): number {
  const mx = Math.max(0, ...xs);
  if (!mx) return -1;
  const at = xs.indexOf(mx);
  return xs.indexOf(mx, at + 1) >= 0 ? -1 : at;
}
/** «Когда закрываете»: дни недели (пн…вс) и части суток; выделяется единственный максимум; вывод «Чаще всего — по четвергам
 *  и утром.» Меньше WHEN_MIN сделанных — только просьба подождать. */
export function whenView(weekdays: number[], dayparts: TaskStatsData["dayparts"]) {
  const total = weekdays.reduce((s, v) => s + v, 0);
  const parts = DAYPARTS.map((p) => dayparts[p.id]);
  const wd = soleMax(weekdays), dp = soleMax(parts);
  const enough = total >= WHEN_MIN;
  let text: string;
  if (!enough) text = `Нужно хотя бы ${WHEN_MIN} сделанные задачи — тогда станет видно, когда вы их закрываете.`;
  else if (wd >= 0 && dp >= 0) text = `Чаще всего — ${WEEK_DAT[wd]} и ${DAYPARTS[dp].when}.`;
  else if (wd >= 0) text = `Чаще всего — ${WEEK_DAT[wd]}.`;
  else if (dp >= 0) text = `Чаще всего — ${DAYPARTS[dp].when}.`;
  else text = "Явного любимого дня и времени пока нет: поровну.";
  return { total, enough, wd, dp, parts, text };
}
export const weekdayTip = (i: number, n: number) => `${cap(WEEK_NAME[i])}: ${tasksText(n)}`;

// ——— «Динамика по дням» (подробная статистика) ———

export interface DayBin { a: number; b: number; done: number; added: number }
/** Длиннее стольких дней — столбик это неделя (с понедельника), а не день. */
export const DAY_BINS_MAX = 120;
/** Столбики отрезка [a, b] (индексы days): по дням, а длиннее DAY_BINS_MAX — по неделям с понедельника (крайние недели — неполные). */
export function dayBins(days: TaskDay[], a: number, b: number): DayBin[] {
  const out: DayBin[] = [];
  if (b - a + 1 <= DAY_BINS_MAX) {
    for (let k = a; k <= b; k++) out.push({ a: k, b: k, done: days[k].done, added: days[k].added });
    return out;
  }
  let k = a;
  while (k <= b) {
    const wd = (new Date(`${days[k].day}T12:00:00`).getDay() + 6) % 7;
    const e = Math.min(b, k + 6 - wd);
    let done = 0, added = 0;
    for (let j = k; j <= e; j++) { done += days[j].done; added += days[j].added; }
    out.push({ a: k, b: e, done, added });
    k = e + 1;
  }
  return out;
}
const wdOf = (day: string) => WD_SHORT[new Date(`${day}T12:00:00`).getDay()];
/** Подсказка столбика: «чт 4 декабря · сделано 2 задачи» или «1 — 7 декабря · ничего не сделано». */
export function binTip(days: TaskDay[], x: DayBin, thisYear: number): string {
  const a = days[x.a].day, b = days[x.b].day;
  const when = x.a === x.b ? `${wdOf(a)} ${rangeText(a, a, thisYear)}` : rangeText(a, b, thisYear);
  return `${when} · ${x.done ? doneText(x.done) : "ничего не сделано"}`;
}
/** Вывод над графиком по дням: среднее в день, лучший день (неделя), сравнение с таким же отрезком до него. */
export function dayChartText(days: TaskDay[], a: number, b: number, thisYear: number): string {
  const len = b - a + 1;
  let sum = 0;
  for (let k = a; k <= b; k++) sum += days[k].done;
  if (!sum) return "На этом отрезке сделанных задач нет. Выберите отрезок длиннее или протяните рамку.";
  const bins = dayBins(days, a, b), weekly = len > DAY_BINS_MAX;
  const top = bins.reduce((x, y) => (y.done > x.done ? y : x), bins[0]);
  let t = `В среднем ${num1(sum / len)} в день. Больше всего ${weekly
    ? `за неделю — ${top.done}, ${rangeText(days[top.a].day, days[top.b].day, thisYear)}`
    : `— ${top.done}, ${wdOf(days[top.a].day)} ${shortDay(days[top.a].day)}`}.`;
  if (a - len >= 0) {
    let prev = 0;
    for (let k = a - len; k < a; k++) prev += days[k].done;
    const df = sum - prev;
    t += df > 0 ? ` На ${df} больше, чем за столько же дней до этого.` : df < 0 ? ` На ${-df} меньше, чем за столько же дней до этого.` : " Столько же, сколько за столько же дней до этого.";
  }
  if (weekly) t += ` Отрезок длиннее ${DAY_BINS_MAX} дней — здесь столбик это неделя.`;
  return t;
}
/** Шкала Y столбиков: шаг подписей и верх (кратный шагу, не меньше 2). */
export function countScale(max: number): { step: number; top: number } {
  const step = max <= 5 ? 1 : max <= 12 ? 2 : max <= 30 ? 5 : max <= 60 ? 10 : Math.ceil(max / 50) * 10;
  return { step, top: Math.max(max <= 5 ? 2 : step, Math.ceil(max / step) * step) };
}
/** Путь полосы обзора (viewBox 600×46): столбик на каждый день со сделанными, высота — от самого большого дня. */
export function overviewPath(days: TaskDay[]): string {
  const N = Math.max(1, days.length), mx = Math.max(1, ...days.map((d) => d.done)), bw = Math.max(1.6, (600 / N) * 0.7);
  let d = "";
  days.forEach((x, k) => {
    if (!x.done) return;
    const cx = ((k + 0.5) / N) * 600, h = Math.max(4, (x.done / mx) * 36);
    d += `M${(cx - bw / 2).toFixed(1)} 42v${(-h).toFixed(1)}h${bw.toFixed(1)}V42Z`;
  });
  return d;
}

// ——— Плитки ———

export interface Kpi { id: string; label: string; big: string; sub: string; bad?: boolean }
/** Четыре плитки «Подробной статистики». «От записи до дела» — с трёх сделанных; «Неделя за неделей» — текущая неделя без
 *  сделанных серию не рвёт (сервер её просто не считает, weekCounted: false). first — день первой задачи: прошлый месяц раньше
 *  него — «первый месяц», а не «в ноябре — 0» (записей тогда ещё не было; глава 8.3). */
export function kpiTiles(k: TaskStatsData["kpis"], first: string | null): Kpi[] {
  const s = k.weekStreak;
  const before = first === null || k.prevMonth < first.slice(0, 7);
  return [
    { id: "open", label: "Открыто", big: String(k.open), sub: k.overdue ? `просрочено ${k.overdue}` : "просроченных нет", bad: k.overdue > 0 },
    { id: "month", label: `Сделано ${inMonth(k.month)}`, big: String(k.doneThisMonth), sub: before ? "первый месяц" : `${inMonth(k.prevMonth)} — ${k.donePrevMonth}` },
    k.n >= WHEN_MIN && k.avgDays !== null
      ? { id: "age", label: "От записи до дела", big: `${num1(k.avgDays)} дн.`, sub: `в среднем, обычно ${num1(k.medianDays ?? k.avgDays)}` }
      : { id: "age", label: "От записи до дела", big: "—", sub: `нужно хотя бы ${WHEN_MIN} сделанные задачи` },
    {
      id: "weeks", label: "Неделя за неделей", big: String(s),
      sub: s ? `${plural(s, "неделя", "недели", "недель")} подряд с закрытой задачей${k.weekCounted ? "" : "; эта неделя ещё идёт"}`
        : "серия начнётся с первой закрытой задачи",
    },
  ];
}

// ——— «Календарь закрытий» ———

export interface HeatCell { day: string; done: number; level: 0 | 1 | 2 | 3; none: boolean }
export interface HeatWeek { month: string | null; cells: (HeatCell | null)[] }
/** Недели календаря (с понедельника cal.from по сегодня): клетка — день, уровень 0 (ничего), 1 (одна), 2 (две-три), 3 (четыре
 *  и больше); раньше первой записи — none («записей ещё не было»); после сегодня — null (клетки нет). Над неделей, где начинается
 *  месяц, — его имя. */
export function heatWeeks(cal: TaskStatsData["calendar"], first: string | null): { weeks: HeatWeek[]; total: number; active: number } {
  const at = new Map(cal.days.map((d) => [d.day, d.done]));
  const weeks: HeatWeek[] = [];
  let total = 0, active = 0, lastMonth = "";
  for (let w = cal.from; w <= cal.to; w = addDays(w, 7)) {
    let month: string | null = null;
    const cells: (HeatCell | null)[] = [];
    for (let i = 0; i < 7; i++) {
      const day = addDays(w, i);
      if (day > cal.to) { cells.push(null); continue; }
      const m = day.slice(0, 7);
      if (m !== lastMonth && (day.endsWith("-01") || !lastMonth)) { month = MONTH_SHORT[monthIdx(m)]; lastMonth = m; }
      const done = at.get(day) ?? 0;
      total += done;
      if (done) active++;
      cells.push({ day, done, level: done >= 4 ? 3 : done >= 2 ? 2 : done ? 1 : 0, none: first === null || day < first });
    }
    weeks.push({ month, cells });
  }
  return { weeks, total, active };
}
export function heatTip(c: HeatCell, thisYear: number): string {
  return `${wdOf(c.day)} ${rangeText(c.day, c.day, thisYear)}: ${c.none ? "записей ещё не было" : c.done ? doneText(c.done) : "ничего не сделано"}`;
}
export function heatText(total: number, active: number): string {
  if (!total) return "За полгода сделанных задач нет. Клетки закрасятся, когда появятся сделанные.";
  return `За полгода ${doneText(total)}. Дней, когда что-то сделано: ${active}.`;
}

// ——— «По категориям» ———

/** Строки «По категориям»: имя («Без категории» для пустой), сделано и доля от самой большой. */
export function catRows(cats: TaskStatsData["categories"]): { name: string; key: string; done: number; pct: number }[] {
  const mx = Math.max(1, ...cats.map((c) => c.done));
  return cats.filter((c) => c.done > 0).map((c) => ({ name: c.name.trim() || "Без категории", key: c.name, done: c.done, pct: Math.round((c.done / mx) * 100) }));
}
export function catText(rows: { name: string; done: number }[]): string {
  if (!rows.length) return "На этом отрезке сделанных задач нет.";
  const sum = rows.reduce((s, r) => s + r.done, 0), top = rows[0];
  if (rows.length === 1) return `Все сделанные на отрезке — «${top.name}».`;
  if (rows[1].done === top.done) return `Поровну в нескольких категориях: по ${top.done}.`;
  return `Больше всего — «${top.name}»: ${top.done} из ${sum}.`;
}
