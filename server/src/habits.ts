import { markFor, stampsOf, type HabitOwn, type HabitRow, type MarkRow, type Store, type User } from "./db.ts";
import { esc, plural } from "./format.ts";
import { addDays, dayKey, daysBetween, timeOf, weekdayOf } from "./time.ts";

// Привычки: расписание (дни недели, время напоминаний, срок), отметки по дням и серии.

/** 1 — понедельник … 7 — воскресенье. */
export const isoWeekday = (day: string) => weekdayOf(day) || 7;

/** Цикл (шаг 50): раз в сколько дней от начала; 1 — по дням недели. 2..30. */
export const everyOf = (h: Pick<HabitRow, "every">) => Math.min(30, Math.max(1, Math.round(Number(h.every ?? 1)) || 1));

/** День попадает в паузу привычки (шаг 60: пауза её группы, HabitRow.pauses) — такой день не по расписанию. */
export const pausedOn = (h: Pick<HabitRow, "pauses">, day: string) => Boolean(h.pauses?.some(([from, to]) => day >= from && (to == null || day <= to)));

/** «Сегодня день привычки» — единственное определение: идёт, в сроке, не на паузе, и день её (дни недели или цикл — действующие:
 *  у привычки «как у группы» Store уже подставил дни группы). */
export function dueOn(h: HabitRow, day: string): boolean {
  if (h.status !== "active" || day < h.start_date || (h.end_date && day > h.end_date)) return false;
  if (pausedOn(h, day)) return false;
  const every = everyOf(h);
  // Цикл считается от дня начала (или от дня, когда его поставили): «через день» с 3 декабря — 3, 5, 7 …;
  // дни до every_from считаются тем же циклом назад.
  return every > 1 ? ((daysBetween(h.every_from ?? h.start_date, day) % every) + every) % every === 0 : h.days.includes(String(isoWeekday(day)));
}

/** Сколько раз в день (per_day, шаг 42): 1..12; у старых строк — 1. */
export const perDayOf = (h: Pick<HabitRow, "per_day">) => Math.min(12, Math.max(1, Math.round(Number(h.per_day ?? 1)) || 1));

/** День закрыт отметкой: «сделано» (отмечено per_day раз) или «пропуск». part (отмечено не всё) — не закрыт: напоминания идут,
 *  «Позже» можно, в сериях и процентах — не сделано. */
export const markClosed = (m: Pick<MarkRow, "status"> | undefined) => m?.status === "done" || m?.status === "skipped";

/** Сколько отмечено за день для показа («5/8»): одна мера везде — число времён отметок (stampsOf), не больше нормы (норму снизили —
 *  отметок может быть больше); пропуск и нет отметки — 0. */
export const dayCount = (m: Pick<MarkRow, "status" | "at"> & { stamps?: string | null } | undefined, need: number) =>
  m && m.status !== "skipped" ? Math.min(stampsOf(m).length, Math.max(1, need)) : 0;

export function timesOf(h: HabitRow): string[] {
  try {
    const t = JSON.parse(h.times);
    return Array.isArray(t) ? t.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Серия смотрит не дальше стольких дней назад. */
export const STREAK_MAX_DAYS = 800;

/** Серия: сколько запланированных дней подряд сделано. Несделанное сегодня серию ещё не рвёт. */
export function streak(h: HabitRow, done: Set<string>, today: string): number {
  return streakWalk(h, done, today).n;
}
/** Серия по отметкам, прочитанным с floor: more — дошла до floor не прервавшись (раньше ещё могут быть сделанные дни —
 *  надо дочитать, habitsOfDay). */
function streakWalk(h: HabitRow, done: Set<string>, today: string, floor = h.start_date): { n: number; more: boolean } {
  let n = 0;
  let day = today;
  if (dueOn(h, day) && !done.has(day)) day = addDays(day, -1);
  const live = { ...h, status: "active" };
  for (let i = 0; i < STREAK_MAX_DAYS && day >= h.start_date; i++, day = addDays(day, -1)) {
    if (day < floor) return { n, more: true };
    if (!dueOn(live, day)) continue;
    if (!done.has(day)) break;
    n++;
  }
  return { n, more: false };
}

/** Привычки не своего дня (решение 58, 03.12.2026): «Бег пн ср пт» в чт. Виджет ставит их внизу «Привычек» бледными, с серым
 *  кружком без отметки и ближайшим днём справа («пн», «завтра», «10 дек»). Только активные и не законченные вручную; день ищем
 *  на LATER_DAYS вперёд (дни недели — в пределах 7, остальное — привычка ещё не началась), не нашли — не показываем. */
export const LATER_DAYS = 31;
export async function habitsLater(store: Store, u: User, day: string, active?: HabitRow[]): Promise<{ id: number; title: string; times: string[]; next: string }[]> {
  const out: { id: number; title: string; times: string[]; next: string }[] = [];
  for (const h of active ?? (await store.activeHabits(u.id))) {
    if (h.finished_at || dueOn(h, day)) continue;
    let next: string | null = null;
    for (let i = 1; i <= LATER_DAYS && !next; i++) if (dueOn(h, addDays(day, i))) next = addDays(day, i);
    if (next) out.push({ id: h.id, title: h.title, times: timesOf(h), next });
  }
  return out.sort((a, b) => a.next.localeCompare(b.next) || a.id - b.id);
}

export interface HabitDay {
  habit: HabitRow;
  times: string[];
  /** done / skipped — день закрыт; null — не отмечен или отмечен не весь (part: count < need). */
  status: "done" | "skipped" | null;
  /** Сколько раз отмечено за день и сколько нужно (per_day); у обычной привычки need 1. */
  count: number;
  need: number;
  streak: number;
  /** Сделано из запланированного за срок (или за 30 дней, если срока нет). */
  doneDays: number;
  plannedDays: number;
  /** Курс со сроком («каждый день месяц»): каждый день срока. Прошедший день без «сделал» — промах. */
  course: CourseDay[] | null;
  /** Вчера по расписанию и не отмечено «сделал» — «none» (можно спасти задним числом), иначе его отметка; не по расписанию — null. */
  yesterday: "done" | "skipped" | "none" | null;
  /** Когда отметили этот день (последняя отметка, markTime): «ЧЧ:ММ» в поясе человека; at_day — день отметки, если задним числом. Нет отметки или
   *  минус в полночь — null. */
  at_time: string | null;
  at_day: string | null;
}

/** done — сделано; miss — прошёл без отметки или «пропуск»; today — сегодня, ещё не отмечено; wait — впереди; rest — не по расписанию. */
export interface CourseDay {
  day: string;
  s: "done" | "miss" | "today" | "wait" | "rest";
}

/** Не больше ~3 месяцев: длиннее — это уже не курс, а привычка, плашка с днями не нужна. */
export const COURSE_MAX_DAYS = 92;

export function courseDays(h: HabitRow, marks: Map<string, MarkRow["status"]>, today: string): CourseDay[] | null {
  if (!h.end_date) return null;
  const out: CourseDay[] = [];
  for (let d = h.start_date; d <= h.end_date && out.length <= COURSE_MAX_DAYS; d = addDays(d, 1)) {
    const m = marks.get(d);
    const s: CourseDay["s"] = !dueOn({ ...h, status: "active" }, d) ? "rest"
      : m === "done" ? "done"
      : m === "skipped" ? "miss"
      : d < today ? "miss"
      : d === today ? "today"
      : "wait";
    out.push({ day: d, s });
  }
  return out.length > COURSE_MAX_DAYS ? null : out;
}

function yesterdayOf(h: HabitRow, own: MarkRow[], day: string): HabitDay["yesterday"] {
  const y = addDays(day, -1);
  if (y < h.start_date || !dueOn({ ...h, status: "active" }, y)) return null;
  const m = own.find((x) => x.day_key === y);
  // Минус, поставленный сам в полночь (без сообщения, autoMinus), и отмеченное не всё (part) — как «не отмечено»: вчера ещё можно спасти.
  return !m || isAutoMinus(m) || m.status === "part" ? "none" : m.status;
}

/** Минус за день без ответа ставит планировщик в полночь — отметка без сообщения. */
export const isAutoMinus = (m: Pick<MarkRow, "status" | "message_id">) => m.status === "skipped" && m.message_id === null;

/** Что видел человек у дня (решение 80, одна формула для «seen» виджета, сверки старых кнопок и ответа /mark): status — закрыт ли день
 *  (минус полуночи — тоже «skipped»), count — сколько отмечено (dayCount), auto — это минус полуночи (isAutoMinus), его можно спасти. */
export function seenOf(m: MarkRow | undefined, need: number): { status: "done" | "skipped" | null; count: number; auto: boolean } {
  return { status: markClosed(m) ? (m!.status as "done" | "skipped") : null, count: dayCount(m, need), auto: !!m && isAutoMinus(m) };
}

/** Сменили расписание (дни, цикл, «считать от», даты) — минусы, которые планировщик поставил в полночь (isAutoMinus) по старому
 *  расписанию на прошлые дни, которые теперь не её, уходят: за такой день и спрашивать было не о чем (решение 79, 07.12.2026).
 *  Свои отметки и пропуски человека (с сообщением) остаются; минусов на днях, ставших её, не дописываем. Возвращает снятые строки —
 *  их пишут в журнал отмены (depMarks). */
export async function dropStrayMinuses(store: Store, habitId: number, today: string): Promise<MarkRow[]> {
  const h = await store.habit(habitId);
  if (!h) return [];
  const gone = (await store.marksOf(h.user_id, "0000-01-01", addDays(today, -1)))
    .filter((m) => m.habit_id === h.id && strayMinus(h, m));
  for (const m of gone) await store.deleteMark(m.id);
  return gone;
}
/** Минус полуночи на дне, который по действующему расписанию привычки не её, — одно правило для dropStrayMinuses и отмены
 *  (fitMark). Статус не в счёт: у привычки в корзине расписание то же — сменили его, пока она там, и минусы на чужих днях не
 *  всплывут, когда её вернут. */
export const strayMinus = (h: HabitRow, m: Pick<MarkRow, "status" | "message_id" | "day_key">) =>
  isAutoMinus(m) && !dueOn({ ...h, status: "active" }, m.day_key);

/** Какой отметка дня m может быть при том, что действует у привычки h сейчас: минус полуночи на дне, который не её, — строки нет
 *  (null, как dropStrayMinuses); статус — под действующий ×N, как пересчитал бы Store.updateHabit (db.ts markFor). Ничего не
 *  мешает — m как есть. Отмена (Pipeline.undo) приводит так отметку-следствие, которую возвращает. */
export function fitMark(h: HabitRow, m: MarkRow, today: string): MarkRow | null {
  if (strayMinus(h, m)) return null;
  const status = markFor(m, perDayOf(h), today);
  return status === m.status ? m : { ...m, status };
}
/** Отметка дня одной строкой для сверки «та же или нет» (Pipeline.undo): статус, время, сообщение, количество, времена отметок.
 *  Номер строки не в счёт: снятую и поставленную заново (в Postgres — с новым номером) сравнивает содержимое. Нет строки — "". */
export const markKey = (m: MarkRow | null | undefined) =>
  m ? JSON.stringify([m.status, String(m.at ?? ""), m.message_id == null ? null : Number(m.message_id), m.amount == null ? null : Number(m.amount), m.unit ?? "", stampsOf(m)]) : "";

/** Отметки, которые правка поменяла не сама, а следствием строки-владельца (пересчёт под ×N, минусы полуночи после смены
 *  расписания или дней группы), — для журнала отмены: строка до правки, dep — чья (привычка или группа этого же сообщения),
 *  if_after — какой правка оставила строку дня (null — сняла). Вызывать сразу после правки. Старая «Отменить» возвращает такую
 *  отметку, только если строка дня сейчас ровно if_after и позже её никто не трогал (Store.laterMarkAction), — и приводит её к
 *  тому, что действует после отката владельца (fitMark); Pipeline.undo, каталог 08. */
export type MarkDep = { tbl: "habits" | "habit_groups"; id: number };
export async function depMarks(store: Store, rows: MarkRow[], tbl: MarkDep["tbl"], id: number): Promise<(MarkRow & { dep: MarkDep; if_after: MarkRow | null })[]> {
  const out = [];
  for (const m of rows) out.push({ ...m, dep: { tbl, id }, if_after: (await store.dayMark(m.habit_id, m.day_key)) ?? null });
  return out;
}

/** Когда отметили, в поясе человека (26.11.2026): at_time — «ЧЧ:ММ»; at_day — день отметки, только если он не день клетки
 *  (отметили задним числом: «отмечено 26 ноя в 10:02»), иначе null. Минус, поставленный сам в полночь, — без времени. */
export function markTime(m: Pick<MarkRow, "status" | "message_id" | "at" | "day_key"> | undefined, tz: string): { at_time: string | null; at_day: string | null } {
  if (!m || isAutoMinus(m)) return { at_time: null, at_day: null };
  const at = new Date(m.at);
  if (Number.isNaN(at.getTime())) return { at_time: null, at_day: null };
  const day = dayKey(at, tz);
  return { at_time: timeOf(at, tz), at_day: day === m.day_key ? null : day };
}

/** Завершённая привычка (26.11.2026) — единственное правило: идёт (status active) и её закончили вручную (finished_at) или срок
 *  прошёл (end_date раньше сегодня в поясе человека — со следующего дня после конца, само, без планировщика). Удалённые
 *  (stopped, deleted) — не завершённые: их нет нигде. */
export function habitFinished(h: Pick<HabitRow, "status" | "end_date" | "finished_at">, today: string): boolean {
  return h.status === "active" && (Boolean(h.finished_at) || (h.end_date != null && h.end_date < today));
}

/** Как было — для журнала отмены: «Отменить» возвращает статус, название, срок, «закончена», ×N, дни и время — каждое поле (пару),
 *  только если его с тех пор не меняли: пометки if_own и if_after о строке после правки дописывает вызывающий (habitgroups.ts
 *  afterNow — после updateHabit).
 *  if_status — статус, который оставила правка (left; по умолчанию прежний): удалили или вернули привычку где-то ещё — отмена
 *  статус не трогает (Pipeline.undo), старая «Отменить» не воскрешает удалённую.
 *  if_group — группа, в которой правка оставляет привычку (обычная правка группу не меняет — та же, что была; null — без группы;
 *  привычку с тех пор положили, вынули или перенесли где-то ещё — отмена не трогает группу с местом и правилами; свои дни и
 *  время возвращает, только если они и тогда, и сейчас действуют как свои и их не меняли (Pipeline.undo). Это журнал правки самой привычки. Правки состава (joinGroup,
 *  leaveGroup, deleteGroup, restoreGroup) пишут не его, а habitgroups.ts memberBefore — только членство: их отмена название,
 *  срок, статус и завершение не трогает. */
export const habitBefore = (h: HabitRow, left: string = h.status) => {
  // Свои значения, как в базе (шаг 60): у привычки «как у группы» в h лежат значения группы — в журнал они не идут, иначе
  // «Отменить» записало бы их привычке. Группа, место и оба правила — тоже в журнале: отмена возвращает состав.
  const own = ownOf(h);
  return {
    if_status: left, if_group: h.group_id ?? null, status: h.status, title: h.title, end_date: h.end_date, finished_at: h.finished_at ?? null, quiet: own.quiet, times: own.times,
    per_day: perDayOf(h),
    days: own.days, every: everyOf(own), every_from: own.every_from, start_date: h.start_date,
    group_id: h.group_id ?? null, group_pos: h.group_pos ?? null, own_days: Number(h.own_days ?? 1), own_remind: Number(h.own_remind ?? 1),
  };
};
/** Свои значения расписания и напоминаний привычки, как в базе (HabitRow.own; у строки не из Store — её же поля). */
export const ownOf = (h: HabitRow): HabitOwn =>
  h.own ?? { days: h.days, every: Number(h.every ?? 1), every_from: h.every_from ?? null, times: h.times, quiet: Number(h.quiet ?? 0) };
/** Строка привычки как в базе — без значений группы и без дописанного Store (own, pauses, in_letter): для копии данных. */
export function rawHabit(h: HabitRow): HabitRow {
  const { own, pauses: _p, in_letter: _l, ...row } = h;
  return own ? { ...row, days: own.days, every: own.every, every_from: own.every_from, times: own.times, quiet: own.quiet } : row;
}

/** Закончить вручную (сайт, виджет, чат — одна логика): конец — сегодня, если сегодня уже отмечена, иначе вчера; не раньше начала
 *  и не позже прежнего конца. Уже завершённая или удалённая — null (ничего не менять: повтор не продлевает прошедший срок). */
export async function finishPatch(store: Store, h: HabitRow, today: string, now = new Date()): Promise<Pick<HabitRow, "end_date" | "finished_at"> | null> {
  if (h.status !== "active" || habitFinished(h, today)) return null;
  // Отмечено не всё (part) — сегодня не в счёт: конец вчера.
  const marked = (await store.marksOf(h.user_id, today, today)).some((x) => x.habit_id === h.id && markClosed(x));
  let end = marked ? today : addDays(today, -1);
  if (end < h.start_date) end = h.start_date;
  if (h.end_date && h.end_date < end) end = h.end_date;
  return { end_date: end, finished_at: now.toISOString() };
}

/** «↺ Вернуть»: снова идёт, без отметки «закончена»; срок, который уже прошёл (или закончили вручную), снимается — будущий конец
 *  курса остаётся. Удалённую тоже возвращает (status active). */
export function reopenPatch(h: HabitRow, today: string): Pick<HabitRow, "status" | "finished_at"> & { end_date?: null } {
  const ended = Boolean(h.finished_at) || (h.end_date != null && h.end_date < today);
  return { status: "active", finished_at: null, ...(ended ? { end_date: null } : {}) };
}

/** Почему этот день не отметить (null — можно): удалённая, после конца срока (завершённая), до начала. Старые кнопки в Telegram
 *  получают этот текст ответом, сайт — ошибкой 409. */
export function markRefusal(h: Pick<HabitRow, "status" | "start_date" | "end_date">, day: string): string | null {
  if (h.status !== "active") return "Этой привычки больше нет.";
  if (h.end_date && day > h.end_date) return "Эта привычка уже завершена.";
  if (day < h.start_date) return "Привычка тогда ещё не началась.";
  return null;
}


/** Какие из строк habitsOn идут в этот день (по расписанию). Закончили вручную сегодня, уже отметив, — конец сегодня, но в списке
 *  сегодняшнего дня её больше нет: она в «Завершённых». Прошлые дни (история /api/day) показывают её как была — с отметкой. */
export function habitsDue(rows: HabitRow[], u: Pick<User, "tz">, day: string, today = dayKey(new Date(), u.tz)): HabitRow[] {
  return rows.filter((h) => dueOn(h, day) && !(day >= today && h.finished_at && dayKey(new Date(h.finished_at), u.tz) <= day));
}

/** Сколько дней отметок читает список дня (ревью С-05, С-07): проценты за 30 дней, вчера и сегодня. Курс со сроком читается
 *  с начала срока, серия длиннее окна — дочитывается (не дальше STREAK_MAX_DAYS), а не вся жизнь привычки каждый раз. */
export const DAY_MARKS_DAYS = 31;

/** Что из привычек идёт в этот день, с отметками и сериями. rows — уже прочитанные habitsOn этого дня (планировщик: без второго
 *  запроса), можно только часть — тогда и в ответе только они. */
export async function habitsOfDay(store: Store, u: User, day: string, today = dayKey(new Date(), u.tz), rows?: HabitRow[]): Promise<HabitDay[]> {
  const list = habitsDue(rows ?? (await store.habitsOn(u.id, day)), u, day, today);
  if (!list.length) return [];
  const first = addDays(list.reduce((m, h) => (h.start_date < m ? h.start_date : m), day), -1);
  const want = list.reduce((m, h) => {
    const f = h.end_date ? h.start_date : addDays(day, -DAY_MARKS_DAYS);
    return f < m ? f : m;
  }, day);
  const from = want < first ? first : want;
  let marks = await store.marksOf(u.id, from, day);
  // Серия дошла до края окна — дочитать раньше (одним запросом на все такие, не дальше, чем серия вообще смотрит).
  const doneOf = (id: number) => new Set(marks.filter((m) => m.habit_id === id && m.status === "done").map((m) => m.day_key));
  const long = list.filter((h) => streakWalk(h, doneOf(h.id), day, from).more);
  if (long.length) {
    const cap = addDays(day, -STREAK_MAX_DAYS - 1);
    const far = long.reduce((m, h) => (h.start_date < m ? h.start_date : m), day);
    marks = [...(await store.marksOf(u.id, far < cap ? cap : far, addDays(from, -1))), ...marks];
  }
  return list.map((h) => {
    const own = marks.filter((m) => m.habit_id === h.id);
    const done = new Set(own.filter((m) => m.status === "done").map((m) => m.day_key));
    const today = own.find((m) => m.day_key === day);
    const byDay = new Map(own.map((m) => [m.day_key, m.status] as const));
    const end = h.end_date ?? day;
    let planned = 0;
    for (let d = h.end_date ? h.start_date : addDays(day, -29); d <= end; d = addDays(d, 1)) if (dueOn(h, d)) planned++;
    return {
      habit: h,
      times: timesOf(h),
      status: markClosed(today) ? (today!.status as "done" | "skipped") : null,
      count: dayCount(today, perDayOf(h)),
      need: perDayOf(h),
      streak: streak(h, done, day),
      doneDays: [...done].filter((d) => d <= end && (h.end_date || d > addDays(day, -30))).length,
      plannedDays: planned,
      course: courseDays(h, byDay, day),
      yesterday: yesterdayOf(h, own, day),
      ...markTime(today, u.tz),
    };
  });
}

/** Сетка месяца для приложения: каждый день — запланирован ли, что и когда отмечено (at_time, at_day — markTime).
 *  Завершённые (habitFinished) в сетку не идут — они в finishedHabits. */
export async function habitMonth(store: Store, u: User, month: string, today = dayKey(new Date(), u.tz)) {
  const from = `${month}-01`;
  let to = from;
  while (addDays(to, 1).slice(0, 7) === month) to = addDays(to, 1);
  return habitRange(store, u, from, to, today);
}

/** Самый длинный промежуток сетки (GET /api/habits from/to): 1830 дней — пять лет, как у статистики. */
export const RANGE_MAX_DAYS = 1830;

/** Начало сетки «Всё» (from=all): самое раннее начало идущих привычек (без завершённых); их нет — первое число месяца to.
 *  Не раньше to − RANGE_MAX_DAYS. */
export async function rangeStart(store: Store, u: User, to: string, today: string): Promise<string> {
  const live = (await store.activeHabits(u.id)).filter((h) => !habitFinished(h, today));
  const first = live.reduce((m, h) => (h.start_date < m ? h.start_date : m), `${to.slice(0, 7)}-01`);
  const cap = addDays(to, -RANGE_MAX_DAYS);
  return first < cap ? cap : first > to ? to : first;
}

/** Сетка привычек за дни [from, to] (выбор «Месяц · 3 месяца · Год · Всё» на сайте) — как habitMonth, клетка на каждый день. */
export async function habitRange(store: Store, u: User, from: string, to: string, today = dayKey(new Date(), u.tz)) {
  const habits = (await store.activeHabits(u.id)).filter((h) => !habitFinished(h, today));
  // Отметки по «привычка:день» — длинный промежуток не ищет каждую клетку по всему списку.
  const marks = new Map((await store.marksOf(u.id, from, to)).map((x) => [`${x.habit_id}:${x.day_key}`, x] as const));
  return habits.map((h) => {
    const need = perDayOf(h);
    const days: { day: string; due: boolean; status: "done" | "skipped" | null; count: number; need: number; amount: number | null; unit: string; at_time: string | null; at_day: string | null }[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const m = marks.get(`${h.id}:${d}`);
      // status — закрыт ли день (markClosed); отмечено не всё — null и count < need (клетка заполнена частично).
      days.push({
        day: d, due: dueOn(h, d), status: markClosed(m) ? (m!.status as "done" | "skipped") : null, count: dayCount(m, need), need,
        amount: m?.amount == null ? null : Number(m.amount), unit: m?.unit ?? "", ...markTime(m, u.tz),
      });
    }
    // week — строка расписания (дни недели): days здесь уже клетки промежутка; нужна окну «Изменить привычку».
    return { ...h, per_day: need, times: timesOf(h), days, week: h.days };
  });
}

/** Карточка завершённой привычки (раздел «Завершённые» на сайте): done из planned — сделано из запланированного за весь срок
 *  [start_date, end_date], best — лучшая серия (считает habitStatsOf, как статистика). */
export interface FinishedHabit {
  id: number;
  title: string;
  start_date: string;
  end_date: string;
  finished_at: string | null;
  /** Когда завели (UTC ISO; страница «История привычек» показывает днём человека). */
  created_at: string;
  done: number;
  planned: number;
  best: number;
}

/** Все завершённые привычки человека, свежие (по концу срока) сверху. */
export async function finishedHabits(store: Store, u: User, today: string): Promise<FinishedHabit[]> {
  const list = (await store.activeHabits(u.id)).filter((h) => habitFinished(h, today));
  if (!list.length) return [];
  const cap = addDays(today, -1830);
  const first = list.reduce((m, h) => (h.start_date < m ? h.start_date : m), today);
  const marks = await store.marksOf(u.id, first < cap ? cap : first, today);
  return list.map((h) => {
    const own = marks.filter((m) => m.habit_id === h.id);
    const st = habitStatsOf(h, new Map(own.map((m) => [m.day_key, m.status] as const)), today);
    // Завершённая всегда со сроком: вручную он ставится (finishPatch), иначе она не завершена; запасной — сегодня.
    // Старые записи (виджет до 26.11.2026 не сверял с началом) бывают с концом раньше начала — конец не раньше начала.
    const end = h.end_date ?? today;
    return { id: h.id, title: h.title, start_date: h.start_date, end_date: end < h.start_date ? h.start_date : end, finished_at: h.finished_at ?? null, created_at: h.created_at ?? "", done: st.total.done, planned: st.total.planned, best: st.best };
  }).sort((a, b) => b.end_date.localeCompare(a.end_date) || b.id - a.id);
}

export function habitLine(d: HabitDay): string {
  const mark = d.status === "done" ? "✅" : d.status === "skipped" ? "➖" : d.count > 0 ? "◐" : "⬜";
  const many = d.need > 1 && d.status !== "skipped" ? ` ${Math.min(d.count, d.need)}/${d.need}` : "";
  const at = d.times.length ? ` <i>${d.times.join(", ")}</i>` : "";
  const fire = d.streak >= 2 ? ` 🔥${d.streak}` : "";
  return `${mark} ${esc(d.habit.title)}${many}${at}${fire}`;
}

const WEEK = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"];
/** «через день», «каждые 3 дня», «каждые 5 дней». */
export function everyText(n: number): string {
  if (n === 2) return "через день";
  const t = plural(n, "день", "дня", "дней");
  return `${t === "день" ? "каждый" : "каждые"} ${n} ${t}`;
}
export function scheduleText(h: Pick<HabitRow, "days" | "start_date" | "end_date" | "every">): string {
  const days = everyOf(h) > 1 ? everyText(everyOf(h))
    : h.days === "1234567" ? "каждый день" : h.days.split("").map((c) => WEEK[Number(c) - 1]).join(", ");
  return `${days}${h.end_date ? `, до ${h.end_date}` : ""}`;
}

/** Клетка тепловой карты: done — сделано; miss — запланировано, прошло, не сделано (или «пропуск»); today — сегодня, ещё
 * не отмечено; wait — впереди; rest — не по расписанию; off — вне срока привычки (до начала или после конца). */
export type StatCell = "done" | "miss" | "today" | "wait" | "rest" | "off";
export interface HabitStats {
  id: number;
  title: string;
  start_date: string;
  end_date: string | null;
  /** Цикл (шаг 50): раз в сколько дней от every_from; 1 — по дням недели. */
  every?: number;
  every_from?: string;
  /** Год клетками: с понедельника 52 недели назад по воскресенье этой недели. k — чем был не сделанный день (habitStats): skip —
   *  пропуск, part — отмечено не всё (p — доля, 0..1, для заливки снизу); нет k — просто не отмечен. */
  year: { day: string; s: StatCell; k?: "skip" | "part"; p?: number }[];
  streak: number;
  best: number;
  /** Сделано / запланировано (сегодня, ещё не отмеченное, не считается) — за 30 дней, 90 и за всё время. */
  rate30: { done: number; planned: number };
  rate90: { done: number; planned: number };
  total: { done: number; planned: number };
  /** По дням недели за всё время: 0 — понедельник … 6 — воскресенье. */
  weekdays: { done: number; planned: number }[];
  /** Последние 12 месяцев (с этим), ГГГГ-ММ. */
  months: { month: string; done: number; planned: number }[];
  /** Сколько сделано — если человек хоть раз называл число («прочитал 35 страниц»); суммы в единице последнего числа.
   *  week — с понедельника, month — с 1-го, best — лучший день, days — последние 30 дней (null — числа нет). */
  amount: { unit: string; week: number; month: number; total: number; best: { day: string; value: number }; days: { day: string; value: number | null }[] } | null;
}

/** Статистика привычки из её отметок. Удалённая или законченная — по своему расписанию, как будто активна. */
export function habitStatsOf(h: HabitRow, marks: Map<string, MarkRow["status"]>, today: string, amounts = new Map<string, { amount: number; unit: string }>()): HabitStats {
  const live = { ...h, status: "active" };
  const cell = (d: string): StatCell => {
    if (d < h.start_date || (h.end_date && d > h.end_date)) return "off";
    if (!dueOn(live, d)) return "rest";
    const m = marks.get(d);
    if (m === "done") return "done";
    if (d > today) return "wait";
    if (m === "skipped" || d < today) return "miss";
    return "today";
  };
  const weekStart = addDays(today, -(isoWeekday(today) - 1));
  const year: HabitStats["year"] = [];
  for (let d = addDays(weekStart, -52 * 7); d <= addDays(weekStart, 6); d = addDays(d, 1)) year.push({ day: d, s: cell(d) });

  const weekdays = Array.from({ length: 7 }, () => ({ done: 0, planned: 0 }));
  const months = new Map<string, { done: number; planned: number }>();
  const [ty, tm] = today.slice(0, 7).split("-").map(Number);
  for (let i = 11; i >= 0; i--) months.set(new Date(Date.UTC(ty, tm - 1 - i, 1)).toISOString().slice(0, 7), { done: 0, planned: 0 });
  const total = { done: 0, planned: 0 };
  const rate30 = { done: 0, planned: 0 };
  const rate90 = { done: 0, planned: 0 };
  let best = 0;
  let run = 0;
  const last = h.end_date && h.end_date < today ? h.end_date : today;
  // Не дальше ~5 лет назад — на случай очень старой даты начала.
  for (let d = h.start_date < addDays(today, -1830) ? addDays(today, -1830) : h.start_date; d <= last; d = addDays(d, 1)) {
    const s = cell(d);
    if (s !== "done" && s !== "miss") continue; // today (ещё не отмечено) — не в счёт
    const ok = s === "done" ? 1 : 0;
    run = ok ? run + 1 : 0;
    best = Math.max(best, run);
    total.done += ok; total.planned++;
    const w = weekdays[isoWeekday(d) - 1];
    w.done += ok; w.planned++;
    const mo = months.get(d.slice(0, 7));
    if (mo) { mo.done += ok; mo.planned++; }
    if (d > addDays(today, -30)) { rate30.done += ok; rate30.planned++; }
    if (d > addDays(today, -90)) { rate90.done += ok; rate90.planned++; }
  }
  const done = new Set([...marks].filter(([, s]) => s === "done").map(([d]) => d));
  return {
    id: h.id, title: h.title, start_date: h.start_date, end_date: h.end_date, year,
    streak: streak(live, done, today), best, rate30, rate90, total, weekdays,
    months: [...months].map(([month, v]) => ({ month, ...v })),
    amount: amountStats(amounts, today),
  };
}

function amountStats(amounts: Map<string, { amount: number; unit: string }>, today: string): HabitStats["amount"] {
  const all = [...amounts].filter(([d]) => d <= today).sort(([a], [b]) => a.localeCompare(b));
  if (!all.length) return null;
  const unit = all.at(-1)![1].unit;
  const mine = new Map(all.filter(([, v]) => v.unit === unit).map(([d, v]) => [d, v.amount] as const));
  const sum = (from: string) => [...mine].filter(([d]) => d >= from).reduce((a, [, v]) => a + v, 0);
  let best = { day: "", value: 0 };
  for (const [day, value] of mine) if (value > best.value) best = { day, value };
  const days: { day: string; value: number | null }[] = [];
  for (let d = addDays(today, -29); d <= today; d = addDays(d, 1)) days.push({ day: d, value: mine.get(d) ?? null });
  return { unit, week: sum(addDays(today, -(isoWeekday(today) - 1))), month: sum(`${today.slice(0, 7)}-01`), total: sum(""), best, days };
}

/** «Во сколько отмечали» (26.11.2026; весь срок и каждая отметка — 27.11.2026) — график под «По дням недели» / «По месяцам».
 *  Окно — весь срок: from — начало привычки, to — сегодня (у законченной — конец срока, не раньше начала); интервалы (7 дней, месяц,
 *  год…) выбирает приложение. points — каждая отметка отдельно, по порядку: у ×N несколько точек в день (n — номер отметки в дне,
 *  с 1), и у отмеченного не всё (part) тоже; time «ЧЧ:ММ» и min (минут с полуночи) в поясе человека. Пропуски, минус в полночь и
 *  отметки задним числом (время другого дня ничего не говорит) — не идут. gap — между первой точкой дня и прошлой был день по
 *  расписанию без отметок: линия на нём рвётся. remind — время напоминаний, как у 🔔 на странице: своё время привычки, нет своего —
 *  общее из настроек (habit_first), «без напоминаний» — пусто. per_day — сколько раз в день. */
export interface MarkTimes {
  from: string;
  to: string;
  per_day: number;
  points: { day: string; time: string; min: number; gap: boolean; n: number }[];
  remind: string[];
}

export function markTimesOf(h: HabitRow, marks: MarkRow[], today: string, tz: string, first: string): MarkTimes {
  const to = h.end_date && h.end_date < today ? h.end_date : today;
  const from = h.start_date < to ? h.start_date : to;
  const byDay = new Map(marks.filter((m) => m.habit_id === h.id).map((m) => [m.day_key, m] as const));
  const live = { ...h, status: "active" };
  const points: MarkTimes["points"] = [];
  let gap = false;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const m = byDay.get(d);
    let n = 0;
    if (m && m.status !== "skipped") {
      for (const iso of stampsOf(m)) {
        const at = new Date(iso);
        // Отметка задним числом (сделана после конца дня) — время другого дня, не идёт. Сравнение «позже», а не «другой день»: после
        // смены пояса (поездка) старые отметки могут сдвинуться за полночь, но остаются отметками этого дня.
        if (Number.isNaN(at.getTime()) || dayKey(at, tz) > d) continue;
        const time = timeOf(at, tz);
        const [hh, mm] = time.split(":").map(Number);
        n++;
        points.push({ day: d, time, min: hh * 60 + mm, gap: n === 1 && points.length > 0 && gap, n });
      }
    }
    if (n) gap = false;
    else if (dueOn(live, d) && d < today) gap = true; // сегодня, ещё не отмеченное, линию не рвёт
  }
  const remind = h.quiet ? [] : timesOf(h).length ? [...timesOf(h)].sort() : [first];
  return { from, to, per_day: perDayOf(h), points, remind };
}

export async function habitStats(store: Store, u: User, h: HabitRow, today: string): Promise<HabitStats & { mark_times: MarkTimes }> {
  return (await habitStatsWithMarks(store, u, h, today)).stats;
}

/** Для интерактивного графика: вид точки и проверка seen берутся из одного снимка. Сырые строки остаются на сервере. */
export async function habitStatsWithMarks(store: Store, u: User, h: HabitRow, today: string) {
  const from = h.start_date < addDays(today, -1830) ? addDays(today, -1830) : h.start_date;
  const yearFrom = addDays(today, -380);
  const marks = (await store.marksOf(u.id, from < yearFrom ? from : yearFrom, addDays(today, 7))).filter((m) => m.habit_id === h.id);
  const amounts = new Map(marks.filter((m) => m.amount != null).map((m) => [m.day_key, { amount: Number(m.amount), unit: m.unit ?? "" }] as const));
  const st = habitStatsOf(h, new Map(marks.map((m) => [m.day_key, m.status] as const)), today, amounts);
  const byDay = new Map(marks.map((m) => [m.day_key, m] as const));
  const need = perDayOf(h);
  // Не сделанный день в годе: пропуск — штриховка, отмечено не всё — заливка снизу (как клетки месяца).
  st.year = st.year.map((c) => {
    const m = c.s === "miss" || c.s === "today" ? byDay.get(c.day) : undefined;
    if (m?.status === "skipped") return { ...c, k: "skip" as const };
    if (m?.status === "part") return { ...c, k: "part" as const, p: Math.round((dayCount(m, need) / need) * 100) / 100 };
    return c;
  });
  const stats = { ...st, every: everyOf(h), every_from: h.every_from ?? h.start_date, mark_times: markTimesOf(h, marks, today, u.tz, u.habit_first) };
  return { stats, byDay };
}
