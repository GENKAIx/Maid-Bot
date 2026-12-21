import type { HabitGroupDayRow, HabitGroupRow, HabitOwn, HabitRow, MarkRow, Store, Table, User } from "./db.ts";
import { GROUP_ICONS, type GroupIcon } from "./groupicons.ts";
import { depMarks, dropStrayMinuses, dueOn, everyOf, habitFinished, habitsDue, LATER_DAYS, markClosed, ownOf, STREAK_MAX_DAYS, timesOf } from "./habits.ts";
import { addDays, dayKey, isDayKey, isTime, timeOf } from "./time.ts";

// Группы привычек (шаг схемы 60, модель «Набор»): счёт группы на день, серия по записанным итогам, пауза, состав.
// Без HTTP и без писем: ручки (api), письмо группы и кнопки зовут эти функции. «Что действует для привычки» (дни и время
// «как у группы») — в Store (db.ts habitEffective): сюда привычки приходят уже с действующими значениями.

/** Сколько групп у человека, привычек в группе и букв в названии. */
export const GROUP_MAX = 20;
export const GROUP_MAX_HABITS = 12;
export const GROUP_TITLE_MAX = 40;
export const GROUP_COLORS = 5;
export const GROUP_SHOW = ["row", "open"] as const;
export const GROUP_REMIND = ["together", "each", "off"] as const;

/** Отказ операции над группой (предел, нет группы, неверное поле): ручка отдаёт текст человеку (400 / 409). */
export class GroupError extends Error {
  constructor(readonly code: "limit_groups" | "limit_habits" | "gone" | "bad", message: string) {
    super(message);
  }
}

/** Запись в журнал отмены — как log у Pipeline.manual: (таблица, номер строки, как было). */
export type GroupLog = (tbl: Table, id: number, before: unknown) => Promise<void>;
const noLog: GroupLog = async () => {};

/** Группа на паузе в этот день: с paused_from до дня возврата (paused_until — исключительно; null — «пока не верну»).
 *  День возврата наступил — сама не на паузе, поля можно не чистить. */
export const groupPaused = (g: Pick<HabitGroupRow, "paused_from" | "paused_until">, day: string) =>
  Boolean(g.paused_from) && day >= g.paused_from! && (g.paused_until == null || day < g.paused_until);

const byPos = (a: HabitRow, b: HabitRow) =>
  (a.group_pos == null ? 1 : 0) - (b.group_pos == null ? 1 : 0) || Number(a.group_pos ?? 0) - Number(b.group_pos ?? 0) || a.id - b.id;
/** Привычки группы из списка, в порядке человека (group_pos; без места — в конце, по номеру). */
export const habitsOfGroup = (habits: HabitRow[], groupId: number) => habits.filter((h) => Number(h.group_id ?? 0) === groupId).sort(byPos);
/** Живые привычки группы: идут (active) и не завершены — их число и есть «из M» в листе группы. */
export const groupMembers = (habits: HabitRow[], groupId: number, today: string) =>
  habitsOfGroup(habits, groupId).filter((h) => h.status === "active" && !habitFinished(h, today));

/** Счёт группы на день. total — сколько её привычек в этот день по расписанию; done — «сделано» (×N — норма набрана; пропуск и
 *  отмечено не всё — нет); marked — день закрыт (сделано или пропуск); need — сколько нужно: порог, но не больше total;
 *  closed — группа засчитана; over — спрашивать больше не о чем (засчитана или всё отмечено); left — неотмеченные (номера,
 *  по порядку); ids — все члены дня по порядку. */
export interface GroupCount {
  total: number;
  done: number;
  marked: number;
  need: number;
  closed: boolean;
  over: boolean;
  left: number[];
  ids: number[];
}

/** due — привычки группы, у которых этот день по расписанию (habitsDue), в порядке группы; marks — отметки этого дня по привычке. */
export function groupCount(g: Pick<HabitGroupRow, "need">, due: HabitRow[], marks: Map<number, Pick<MarkRow, "status">>): GroupCount {
  const total = due.length;
  const done = due.filter((h) => marks.get(h.id)?.status === "done").length;
  const left = due.filter((h) => !markClosed(marks.get(h.id))).map((h) => h.id);
  const marked = total - left.length;
  const want = Math.max(0, Math.round(Number(g.need ?? 0)) || 0);
  const need = want > 0 ? Math.min(want, total) : total;
  const closed = total > 0 && done >= need;
  return { total, done, marked, need, closed, over: closed || marked === total, left, ids: due.map((h) => h.id) };
}

/** Отметки одного дня по номеру привычки. */
export const marksByHabit = (marks: MarkRow[], day: string) => new Map(marks.filter((m) => m.day_key === day).map((m) => [Number(m.habit_id), m] as const));

/** Счёт группы на день из списка привычек человека (уже с действующими значениями) и отметок дня. */
export function groupCountOn(g: HabitGroupRow, habits: HabitRow[], marks: Map<number, Pick<MarkRow, "status">>, u: Pick<User, "tz">, day: string, today: string): GroupCount {
  return groupCount(g, habitsDue(habitsOfGroup(habits, g.id), u, day, today), marks);
}

/** Серия группы: записанные дни (habit_group_days) подряд с counted = 1, от вчера назад; дни без записи (не её день, пауза,
 *  сервер не работал) пропускаются. Сегодня — плюс один, если уже засчитана; несделанное сегодня серию не рвёт. */
export function groupStreak(rows: Pick<HabitGroupDayRow, "day_key" | "counted">[], today: string, closedToday: boolean): number {
  let n = closedToday ? 1 : 0;
  for (const r of rows.filter((x) => x.day_key < today).sort((a, b) => b.day_key.localeCompare(a.day_key))) {
    if (!Number(r.counted)) break;
    n++;
  }
  return n;
}

/** Час строки группы (решение 58: группа стоит в списке по своему часу). Одним письмом — время группы, нет его — общее время
 *  вопросов (habit_first). Иначе — самое раннее время среди оставшихся привычек (своё время, нет — общее; «без напоминаний» —
 *  времени нет); все без времени — null: час не выдумываем. */
export function groupAt(g: Pick<HabitGroupRow, "remind" | "time">, u: Pick<User, "habit_first">, pool: HabitRow[]): string | null {
  if (g.remind === "together") return g.time || u.habit_first;
  const ts = pool.flatMap((h) => (h.quiet ? [] : timesOf(h).length ? [[...timesOf(h)].sort()[0]] : [u.habit_first]));
  return ts.length ? ts.sort()[0] : null;
}

/** Сейчас окно группы (win_from ≤ время < win_to; окна нет — нет). */
export const groupInWindow = (g: Pick<HabitGroupRow, "win_from" | "win_to">, time: string) =>
  Boolean(g.win_from && g.win_to) && g.win_from <= time && time < g.win_to;

/** Ближайший день после day, когда группа в расписании (не на паузе и у какой-то её привычки день); не дальше LATER_DAYS — null
 *  (пауза «пока не верну», пустая группа). */
export function groupNext(g: HabitGroupRow, members: HabitRow[], day: string): string | null {
  for (let i = 1; i <= LATER_DAYS; i++) {
    const d = addDays(day, i);
    if (!groupPaused(g, d) && members.some((h) => dueOn(h, d))) return d;
  }
  return null;
}

/** Группа для сайта и виджета (GET /api/habits groups, GET /api/today habit_groups): настройки и счёт дня.
 *  late, streak_on, paused, due, closed, over, open_now — логические. paused_until — только когда на паузе (null — «пока не верну»
 *  или паузы нет: смотрите paused). due — сегодня в расписании: не на паузе и хотя бы у одной привычки день. Не due: closed false,
 *  over true, next — ближайший день (null — не нашёлся). need_today — сколько нужно сегодня (порог, не больше total).
 *  streak — серия группы (0, если серию выключили). at — час строки (groupAt; null — времени нет). open_now — сейчас окно и
 *  группа не over. members — все живые привычки по порядку; left — неотмеченные сегодня (по порядку); marked — отмеченные. */
export interface GroupView {
  id: number;
  title: string;
  icon: GroupIcon;
  color: number;
  pos: number | null;
  show: "row" | "open";
  remind: "together" | "each" | "off";
  time: string;
  win_from: string;
  win_to: string;
  late: boolean;
  days: string;
  need: number;
  streak_on: boolean;
  paused: boolean;
  paused_until: string | null;
  due: boolean;
  total: number;
  done: number;
  marked: number;
  need_today: number;
  closed: boolean;
  over: boolean;
  streak: number;
  next: string | null;
  at: string | null;
  open_now: boolean;
  members: number[];
  left: number[];
}

/** Одна группа на день: habits — привычки человека (activeHabits: с действующими значениями), marks — отметки дня по привычке,
 *  dayRows — записанные итоги этой группы (для серии), time — «ЧЧ:ММ» сейчас в поясе человека (окно; только для сегодня). */
export function groupView(g: HabitGroupRow, habits: HabitRow[], marks: Map<number, Pick<MarkRow, "status">>, dayRows: Pick<HabitGroupDayRow, "day_key" | "counted">[],
  u: Pick<User, "tz" | "habit_first">, day: string, today: string, time: string): GroupView {
  const members = groupMembers(habits, g.id, today);
  const dueRows = habitsDue(members, u, day, today);
  const c = groupCount(g, dueRows, marks);
  const paused = groupPaused(g, day);
  const due = !paused && c.total > 0;
  const closed = due && c.closed;
  const over = !due || c.over;
  const left = dueRows.filter((h) => c.left.includes(h.id));
  return {
    id: g.id, title: g.title, icon: g.icon ?? "folder", color: Number(g.color ?? 0), pos: g.pos == null ? null : Number(g.pos), show: g.show === "open" ? "open" : "row",
    remind: (GROUP_REMIND as readonly string[]).includes(g.remind) ? g.remind : "each", time: g.time ?? "", win_from: g.win_from ?? "", win_to: g.win_to ?? "",
    late: Boolean(Number(g.late ?? 1)), days: g.days, need: Number(g.need ?? 0), streak_on: Boolean(Number(g.streak_on ?? 1)),
    paused, paused_until: paused ? g.paused_until ?? null : null,
    due, total: c.total, done: c.done, marked: c.marked, need_today: c.need, closed, over,
    streak: Number(g.streak_on ?? 1) ? groupStreak(dayRows, day, closed) : 0,
    next: due ? null : groupNext(g, members, day),
    at: groupAt(g, u, left.length ? left : dueRows.length ? dueRows : members),
    open_now: day === today && due && !over && groupInWindow(g, time),
    members: members.map((h) => h.id), left: due ? c.left : [],
  };
}

/** Все живые группы человека на день (по порядку групп). Групп нет — один запрос и пустой список. habits / marks — уже
 *  прочитанные activeHabits и отметки этого дня (чтобы не читать второй раз). */
export async function groupViews(store: Store, u: User, o: { day?: string; now?: Date; habits?: HabitRow[]; marks?: MarkRow[] } = {}): Promise<GroupView[]> {
  const groups = await store.habitGroups(u.id);
  if (!groups.length) return [];
  const now = o.now ?? new Date();
  const today = dayKey(now, u.tz);
  const day = o.day ?? today;
  const habits = o.habits ?? (await store.activeHabits(u.id));
  const marks = marksByHabit(o.marks ?? (await store.marksOf(u.id, day, day)), day);
  const rows = await store.groupDays(u.id, addDays(day, -STREAK_MAX_DAYS), addDays(day, -1));
  const time = timeOf(now, u.tz);
  return groups.map((g) => groupView(g, habits, marks, rows.filter((r) => Number(r.group_id) === g.id), u, day, today, time));
}

/** Одна живая группа на день; нет её (чужая, удалена) — undefined. */
export async function groupViewOf(store: Store, u: User, groupId: number, o: { day?: string; now?: Date } = {}): Promise<GroupView | undefined> {
  return (await groupViews(store, u, o)).find((g) => g.id === groupId);
}

/** Записать итог дня каждой живой группы (планировщик, в полночь за вчера, рядом с минусом привычек): только если группа была
 *  в расписании (не на паузе, хоть у одной привычки день) и уже существовала. Запись одна на «группа + день» и позже не
 *  пересчитывается (Store.addGroupDay): перенос привычки и смена порога серию задним числом не меняют. Сколько записано. */
export async function recordGroupDays(store: Store, u: User, day: string, today = dayKey(new Date(), u.tz)): Promise<number> {
  const groups = await store.habitGroups(u.id);
  if (!groups.length) return 0;
  const habits = await store.habitsOn(u.id, day);
  const marks = marksByHabit(await store.marksOf(u.id, day, day), day);
  let n = 0;
  for (const g of groups) {
    if (groupPaused(g, day) || dayKey(new Date(g.created_at), u.tz) > day) continue;
    const c = groupCountOn(g, habits, marks, u, day, today);
    if (!c.total) continue;
    if (await store.addGroupDay({ user_id: u.id, group_id: g.id, day_key: day, done: c.done, total: c.total, need: c.need, counted: c.closed ? 1 : 0 })) n++;
  }
  return n;
}

// ——— правки: поля группы ———

// Журнал отмены группы (Pipeline.undo, таблица habit_groups) помнит только то, что правка поменяла, — отмена старой правки не
// переписывает сделанное позже в другом месте (каталог 01, «Одна запись — много копий»):
//   editGroup — прежние значения изменённых полей и if_after — какими их оставила правка (по связкам GROUP_LINKED): поле
//     (связку) с тех пор сменили где-то ещё — отмена его не трогает; вернуть нечего — ответ UNDO_STALE, не «Убрала». Минусы
//     полуночи, снятые сменой дней, — с пометкой dep (habits.ts depMarks): возвращаются, если строку дня с тех пор не трогали
//     и день снова её по расписанию, что действует после отката;
//   порядок групп (api/habitgroups.ts) — прежнее место pos и if_after.pos — какое поставила правка;
//   pauseGroup, resumeGroup — прежние paused_from / paused_until и if_paused (pauseKey: какую паузу оставила правка) — паузу с тех
//     пор сняли, поставили или сменили где-то ещё — отмена её не трогает;
//   deleteGroup, restoreGroup — прежние status и members (настройки удаление не меняет).
// У всех — if_status: статус, который оставила правка; группу с тех пор удалили или вернули где-то ещё — отмена статус (и состав
// members) не трогает (как habitBefore); у удаления и «Вернуть» — и когда статус с тех пор менялся, а теперь опять тот же
// (вернули и удалили снова: Store.laterStatusAction). Состав группы помнят строки привычек (memberBefore: group_id, group_pos,
// own_days, own_remind, if_own).

/** Пауза группы одной строкой — для сверки в журнале отмены (if_paused). */
export const pauseKey = (g: Pick<HabitGroupRow, "paused_from" | "paused_until">) => `${g.paused_from ?? ""}|${g.paused_until ?? ""}`;
/** Поля группы для сверки if_after в журнале отмены: связка возвращается целиком или не возвращается вовсе — окно (начало и
 *  конец имеют смысл только вместе) и «напоминать» со временем общего напоминания. */
export const GROUP_LINKED: readonly (readonly string[])[] = [
  ["title"], ["icon"], ["color"], ["pos"], ["show"], ["remind", "time"], ["win_from", "win_to"], ["late"], ["days"], ["need"], ["streak_on"],
];

/** Поля группы, которые правит человек. */
export type GroupFields = Partial<Pick<HabitGroupRow, "title" | "icon" | "color" | "show" | "remind" | "time" | "win_from" | "win_to" | "late" | "days" | "need" | "streak_on">>;

/** Привести поля к виду базы и проверить (cur — как сейчас: окно проверяется целиком). Неверное — GroupError("bad"). */
export function groupFields(patch: GroupFields, cur?: Pick<HabitGroupRow, "win_from" | "win_to">): GroupFields {
  const bad = (t: string): never => { throw new GroupError("bad", t); };
  const out: GroupFields = {};
  if (patch.title !== undefined) {
    const t = String(patch.title).trim();
    if (!t || t.length > GROUP_TITLE_MAX) bad(`название — от 1 до ${GROUP_TITLE_MAX} знаков`);
    out.title = t;
  }
  if (patch.icon !== undefined) out.icon = GROUP_ICONS.includes(patch.icon) ? patch.icon : bad("выберите значок группы из списка");
  if (patch.color !== undefined) {
    const c = Number(patch.color);
    if (!Number.isInteger(c) || c < 0 || c > GROUP_COLORS) bad(`color: 0–${GROUP_COLORS}`);
    out.color = c;
  }
  if (patch.show !== undefined) out.show = (GROUP_SHOW as readonly string[]).includes(patch.show) ? patch.show : bad("show: row или open");
  if (patch.remind !== undefined) out.remind = (GROUP_REMIND as readonly string[]).includes(patch.remind) ? patch.remind : bad("remind: together, each или off");
  if (patch.time !== undefined) out.time = patch.time === "" || isTime(patch.time) ? patch.time : bad("time: ЧЧ:ММ или пусто");
  for (const k of ["win_from", "win_to"] as const) {
    if (patch[k] !== undefined) out[k] = patch[k] === "" || isTime(patch[k]) ? patch[k] : bad(`${k}: ЧЧ:ММ или пусто`);
  }
  if (out.win_from !== undefined || out.win_to !== undefined) {
    const from = out.win_from ?? cur?.win_from ?? "", to = out.win_to ?? cur?.win_to ?? "";
    // Оба пусто — окна нет; иначе оба заданы и начало раньше конца (через полночь нельзя).
    if ((from === "") !== (to === "") || (from !== "" && from >= to)) bad("окно: начало раньше конца, оба времени или ни одного");
  }
  if (patch.late !== undefined) out.late = Number(patch.late) ? 1 : 0;
  if (patch.streak_on !== undefined) out.streak_on = Number(patch.streak_on) ? 1 : 0;
  if (patch.days !== undefined) {
    if (!/^[1-7]{1,7}$/.test(String(patch.days))) bad("days: дни недели цифрами 1–7");
    out.days = [...new Set(String(patch.days).split(""))].sort().join("");
  }
  if (patch.need !== undefined) {
    const n = Number(patch.need);
    if (!Number.isInteger(n) || n < 0 || n > GROUP_MAX_HABITS) bad(`need: 0–${GROUP_MAX_HABITS}`);
    out.need = n;
  }
  return out;
}

/** Новая группа (по умолчанию: «по отдельности», строкой, все дни, порога нет, серия есть, вечерний повтор есть, без цвета) —
 *  в конец списка. Больше GROUP_MAX живых групп — GroupError. В журнал — как создание привычки мышью: «Отменить» уберёт в корзину. */
export async function createGroup(store: Store, u: Pick<User, "id">, fields: GroupFields & { title: string }, log: GroupLog = noLog): Promise<number> {
  const f = groupFields(fields);
  if ((await store.habitGroups(u.id)).length >= GROUP_MAX) throw new GroupError("limit_groups", `Групп уже ${GROUP_MAX} — больше не завести.`);
  const id = await store.addHabitGroup({ user_id: u.id, ...f, title: f.title! });
  await log("habit_groups", id, { status: "deleted" });
  return id;
}

/** Правка полей группы: пишется только то, что отличается (ничего — null, журнал не трогается); в журнал — прежние значения
 *  только этих полей. Сменили дни — у привычек «как у
 *  группы» уходят минусы полуночи на днях, которые теперь не их (решение 79; в журнал с dep — отмена вернёт их, если день снова их). Напоминания больше не
 *  одним письмом — ждущие отложенные письма группы снимаются. */
export async function editGroup(store: Store, u: Pick<User, "id">, g: HabitGroupRow, patch: GroupFields, today: string, log: GroupLog = noLog): Promise<GroupFields | null> {
  if (g.status !== "active") throw new GroupError("gone", "Этой группы больше нет.");
  const f = groupFields(patch, g);
  const diff = Object.fromEntries(Object.entries(f).filter(([k, v]) => v !== (g as unknown as Record<string, unknown>)[k])) as GroupFields;
  if (!Object.keys(diff).length) return null;
  const cur = g as unknown as Record<string, unknown>;
  // if_after — значения после правки, по связке (GROUP_LINKED: окно — пара, «напоминать» и время — пара): поле с тех пор сменили
  // где-то ещё — отмена не трогает ни его, ни его пару.
  const after = { ...cur, ...diff } as Record<string, unknown>;
  const ifAfter = Object.fromEntries(GROUP_LINKED.filter((keys) => keys.some((k) => k in diff)).flat().map((k) => [k, after[k] ?? null]));
  await log("habit_groups", g.id, { if_status: g.status, if_after: ifAfter, ...Object.fromEntries(Object.keys(diff).map((k) => [k, cur[k]])) });
  await store.updateHabitGroup(g.id, diff);
  if (diff.days !== undefined) {
    for (const h of await store.groupHabits(g.id)) {
      if (Number(h.own_days ?? 1)) continue;
      for (const m of await depMarks(store, await dropStrayMinuses(store, h.id, today), "habit_groups", g.id)) await log("habit_marks", m.id, m);
    }
  }
  if (diff.remind !== undefined && g.remind === "together") await store.cancelReminders("hgroup", g.id);
  return diff;
}

// ——— пауза ———

/** Привести строки паузы привычки к тому, что сейчас у её группы. Группа жива и на паузе — у привычки открытая строка этой группы
 *  (с сегодня; сегодня уже отмечена — с завтра, отметка остаётся в сегодняшнем списке; до дня перед возвратом или без конца).
 *  Иначе открытые строки закрываются вчерашним днём (начатые сегодня — удаляются). Зовётся после любой смены группы привычки
 *  (положили, вынули, отмена, новая привычка сразу в группе) — сколько раз ни позови, итог один. */
export async function syncPause(store: Store, userId: number, habitId: number, today: string): Promise<void> {
  const h = await store.habit(habitId);
  if (!h || h.user_id !== userId) return;
  const g = h.group_id != null ? await store.habitGroup(Number(h.group_id)) : undefined;
  const want = g && g.user_id === userId && g.status === "active" && groupPaused(g, today) ? g : null;
  const to = want?.paused_until ? addDays(want.paused_until, -1) : null;
  const open = (await store.habitPausesOf(habitId)).filter((p) => p.to_day == null || p.to_day >= today);
  if (want && open.length === 1 && Number(open[0].group_id) === want.id && (open[0].to_day ?? null) === to) return;
  if (open.length) await store.endHabitPauses(userId, { habit_id: habitId }, addDays(today, -1));
  if (!want) return;
  const marked = (await store.marksOf(userId, today, today)).some((m) => Number(m.habit_id) === habitId);
  const from = marked ? addDays(today, 1) : today;
  if (to == null || from <= to) await store.addHabitPause({ user_id: userId, habit_id: habitId, group_id: want.id, from_day: from, to_day: to });
}

/** То же для всех привычек группы (и тех, что в корзине: вернут — пауза уже на месте). Группа не на паузе, удалена — её открытые
 *  строки закрываются. Зовётся после паузы, возврата, «Вернуть» из корзины и отмены правки группы. */
export async function syncGroupPauses(store: Store, userId: number, groupId: number, today: string): Promise<void> {
  const g = await store.habitGroup(groupId);
  if (!g || g.user_id !== userId) return;
  if (g.status !== "active" || !groupPaused(g, today)) {
    await store.endHabitPauses(userId, { group_id: groupId }, addDays(today, -1));
    return;
  }
  for (const h of await store.groupHabits(groupId, { all: true })) await syncPause(store, userId, h.id, today);
}

/** Поставить группу на паузу: until — день возврата (с него группа снова идёт; позже сегодня) или null — «пока не верну».
 *  Дни паузы у привычек группы — дни не по расписанию (dueOn): серии перешагивают, минус в полночь не ставится, вопросов нет.
 *  Отмеченное сегодня остаётся. Ждущие отложенные письма группы и вопросы её привычек снимаются. */
export async function pauseGroup(store: Store, u: Pick<User, "id">, g: HabitGroupRow, until: string | null, today: string, log: GroupLog = noLog): Promise<void> {
  if (g.status !== "active") throw new GroupError("gone", "Этой группы больше нет.");
  if (until !== null && (!isDayKey(until) || until <= today)) throw new GroupError("bad", "день возврата — позже сегодняшнего");
  await log("habit_groups", g.id, {
    if_status: g.status, if_paused: pauseKey({ paused_from: today, paused_until: until }), paused_from: g.paused_from ?? null, paused_until: g.paused_until ?? null,
  });
  await store.updateHabitGroup(g.id, { paused_from: today, paused_until: until });
  await syncGroupPauses(store, u.id, g.id, today);
  await store.cancelReminders("hgroup", g.id);
  for (const h of await store.groupHabits(g.id)) await store.cancelReminders("habit", h.id);
}

/** «Вернуть сейчас»: строки паузы закрываются вчерашним днём (начатые сегодня — удаляются), поля группы чистятся. */
export async function resumeGroup(store: Store, u: Pick<User, "id">, g: HabitGroupRow, today: string, log: GroupLog = noLog): Promise<void> {
  if (g.status !== "active") throw new GroupError("gone", "Этой группы больше нет.");
  if (!g.paused_from && !g.paused_until) return;
  await log("habit_groups", g.id, {
    if_status: g.status, if_paused: pauseKey({ paused_from: null, paused_until: null }), paused_from: g.paused_from ?? null, paused_until: g.paused_until ?? null,
  });
  await store.updateHabitGroup(g.id, { paused_from: null, paused_until: null });
  await syncGroupPauses(store, u.id, g.id, today);
}

// ——— состав ———

/** Как было — для журнала отмены правок членства (joinGroup, leaveGroup, deleteGroup, restoreGroup): только то, что такая правка
 *  меняет, — группа, место и оба правила; свои дни и время с «без напоминаний» — только если правка их пишет (wrote — её патч).
 *  Названия, срока, статуса, «закончена», ×N здесь нет: их с тех пор могли сменить в другом месте (переименовали, вернули из
 *  «Завершённых», убрали в корзину) — «Отменить» правки состава их не переписывает (каталог 01, «Одна запись — много копий»).
 *  if_group — в какой группе правка оставляет привычку (left; null — без группы): её с тех пор положили, вынули или перенесли
 *  где-то ещё — отмена не трогает и это (Pipeline.undo). if_own — какие свои дни и время лежат в столбцах после правки (у
 *  каждой правки состава, обе пары; patch записывает их с флагами own_*, так что итог известен заранее): их с тех пор сменили
 *  где-то ещё — отмена возвращает группу и место, а эту пару не трогает вовсе: ни столбцы, ни флаг «как у группы» (иначе
 *  поставленное позже стало бы недействующим). was_live — была ли привычка тогда живой (шла и не завершена): кому остаться,
 *  когда после отмены в группе больше GROUP_MAX_HABITS. if_own и was_live — пометки журнала, в строку привычки не пишутся. */
export const memberBefore = (h: HabitRow, left: number | null, today: string, wrote: Partial<HabitRow> = {}) => {
  const own = ownOf(h);
  const days = wrote.days !== undefined, remind = wrote.times !== undefined;
  return {
    if_group: left, group_id: h.group_id ?? null, group_pos: h.group_pos ?? null, own_days: Number(h.own_days ?? 1), own_remind: Number(h.own_remind ?? 1),
    was_live: h.status === "active" && !habitFinished(h, today) ? 1 : 0,
    ...(days ? { days: own.days, every: everyOf(own), every_from: own.every_from ?? null } : {}),
    ...(remind ? { times: own.times, quiet: Number(own.quiet ?? 0) } : {}),
    if_own: ownKey({
      ...(days ? { days: wrote.days, every: Number(wrote.every ?? 1), every_from: wrote.every_from ?? null } : { days: own.days, every: everyOf(own), every_from: own.every_from ?? null }),
      ...(remind ? { times: wrote.times, quiet: Number(wrote.quiet ?? 0) } : { times: own.times, quiet: Number(own.quiet ?? 0) }),
    }),
  };
};
/** Пометки журнала обычной правки привычки (habitBefore) — что лежит в строке после правки: if_own — свои дни и время (ownKey),
 *  if_after — название, ×N, начало, срок с «закончена». Пишутся после updateHabit: Store сам решает, что записать (то же, что у
 *  группы, — не пишет, флаг ставит «Свои»). «Отменить» возвращает поле (пару), только если оно с тех пор такое же (Pipeline.undo). */
export const afterNow = async (store: Store, id: number) => {
  const h = await store.habit(id);
  return h ? {
    if_own: ownKey(ownOf(h)),
    if_after: { title: h.title, per_day: Number(h.per_day ?? 1), start_date: h.start_date, end_date: h.end_date ?? null, finished_at: h.finished_at ?? null },
  } : {};
};
/** Свои дни и своё время одной строкой каждое — для сверки в журнале отмены (if_own): { days?: "дни|цикл|считать от", remind?: "время|тихо" }. */
export const ownKey = (o: Partial<HabitOwn>) => ({
  ...(o.days !== undefined ? { days: `${o.days}|${Number(o.every ?? 1)}|${o.every_from ?? ""}` } : {}),
  ...(o.times !== undefined ? { remind: `${timesKey(o.times)}|${Number(o.quiet ?? 0)}` } : {}),
});

const timesKey = (json: string) => timesOf({ times: json } as HabitRow).slice().sort().join(",");

/** Положить привычку в группу (или перенести из другой) — без потери расписания. Правило, если не сказано явно (o.own_days,
 *  o.own_remind): дни «как у группы» — только когда её дни совпадают с днями группы и цикла нет; напоминания «как у группы» —
 *  только когда своего времени нет и она не «без напоминаний». Переносят из другой живой группы: дни, которые она брала у той,
 *  записываются ей как свои, если у новой группы другие (расписание не скачет); напоминания «как у группы» остаются «как у группы».
 *  Встаёт последней. Группа на паузе — привычка получает строку паузы. В журнал — memberBefore: группа, место, оба правила (и
 *  свои дни, если правка их записала) — «Отменить» вернёт состав, а название, срок, статус и завершение не тронет; if_group —
 *  в какой группе правка её оставила (и у leaveGroup, deleteGroup, restoreGroup; null — без группы): привычку с тех пор
 *  перенесли где-то ещё — отмена её группу не трогает (Pipeline.undo).
 *  Группы нет — GroupError("gone"), в группе уже GROUP_MAX_HABITS живых — GroupError("limit_habits"). */
export async function joinGroup(store: Store, u: Pick<User, "id">, h: HabitRow, g: HabitGroupRow, today: string,
  o: { own_days?: boolean | number; own_remind?: boolean | number; log?: GroupLog } = {}): Promise<void> {
  if (g.status !== "active" || g.user_id !== u.id || h.user_id !== u.id) throw new GroupError("gone", "Этой группы больше нет.");
  const log = o.log ?? noLog;
  const flag = (v: boolean | number | undefined) => (v === undefined ? undefined : Number(v) ? 1 : 0);
  const same = Number(h.group_id ?? 0) === g.id;
  const members = (await store.groupHabits(g.id)).filter((m) => m.id !== h.id);
  if (!same && members.filter((m) => !habitFinished(m, today)).length >= GROUP_MAX_HABITS) {
    throw new GroupError("limit_habits", `В группе уже ${GROUP_MAX_HABITS} привычек — больше не поместится.`);
  }
  const old = !same && h.group_id != null ? await store.habitGroup(Number(h.group_id)) : undefined;
  const oldLive = old?.status === "active";
  const own = h.own ?? { days: h.days, every: everyOf(h), every_from: h.every_from ?? null, times: h.times, quiet: h.quiet ?? 0 };
  const patch: Partial<HabitRow> = {};
  if (same) {
    if (flag(o.own_days) !== undefined) patch.own_days = flag(o.own_days);
    if (flag(o.own_remind) !== undefined) patch.own_remind = flag(o.own_remind);
    if (!Object.keys(patch).length) return;
  } else {
    patch.group_id = g.id;
    patch.group_pos = members.length;
    const tookDays = oldLive && !Number(h.own_days ?? 1), tookRemind = oldLive && !Number(h.own_remind ?? 1);
    // Что действует сейчас: h — строка Store, значения прежней группы уже подставлены.
    const fits = everyOf(h) === 1 && h.days === g.days;
    patch.own_days = flag(o.own_days) ?? (fits ? 0 : 1);
    if (patch.own_days === 1 && tookDays && flag(o.own_days) === undefined) Object.assign(patch, { days: h.days, every: everyOf(h), every_from: h.every_from ?? null });
    patch.own_remind = flag(o.own_remind) ?? (tookRemind ? 0 : !timesKey(own.times) && !own.quiet ? 0 : 1);
  }
  await log("habits", h.id, memberBefore(h, g.id, today, patch));
  await store.updateHabit(h.id, patch);
  // Места остальных — подряд (у кого места не было — после расставленных), новая — последней.
  if (!same) await store.orderGroupHabits(u.id, g.id, [...members.map((m) => m.id), h.id]);
  await syncPause(store, u.id, h.id, today);
}

/** Поля «без группы, со своими действующими днями и временем»: h — строка Store (в ней уже действующие значения). */
export const ungroupPatch = (h: HabitRow) => ({
  group_id: null, group_pos: null, own_days: 1, own_remind: 1,
  days: h.days, every: everyOf(h), every_from: h.every_from ?? null, times: h.times, quiet: h.quiet ?? 0,
});

/** Вынуть привычку из группы: дни и время, которые действовали, записываются ей как свои (расписание не скачет), оба правила —
 *  «свои». Строка паузы закрывается. Не в группе — false. */
export async function leaveGroup(store: Store, u: Pick<User, "id">, h: HabitRow, today: string, log: GroupLog = noLog): Promise<boolean> {
  if (h.group_id == null || h.user_id !== u.id) return false;
  const patch = ungroupPatch(h);
  await log("habits", h.id, memberBefore(h, null, today, patch));
  await store.updateHabit(h.id, patch);
  await syncPause(store, u.id, h.id, today);
  return true;
}

/** Привычка — живой член живой группы (идёт, не завершена; группа не в корзине): она в счёте «из M» и занимает место. */
export const liveIn = (h: HabitRow | undefined, g: HabitGroupRow | undefined, today: string) =>
  Boolean(h && g && g.status === "active" && Number(h.group_id ?? 0) === g.id && h.status === "active" && !habitFinished(h, today));

/** Привычка h возвращается в строй (из корзины, из «Завершённых», отменой удаления или завершения), а её группа жива и уже
 *  полна (GROUP_MAX_HABITS живых без неё) — эта группа; иначе (группы нет, она в корзине, место есть) — null. Тогда привычку
 *  возвращают без группы, со своими действующими днями и временем (ungroupPatch): «Вернуть» не отказывает, предел цел. */
export async function fullGroupOf(store: Store, h: HabitRow, today: string): Promise<HabitGroupRow | null> {
  if (h.group_id == null) return null;
  const g = await store.habitGroup(Number(h.group_id));
  if (!g || g.status !== "active" || g.user_id !== h.user_id) return null;
  const others = (await store.groupHabits(g.id)).filter((m) => m.id !== h.id && !habitFinished(m, today)).length;
  return others >= GROUP_MAX_HABITS ? g : null;
}
/** Что сказать человеку, когда привычка вернулась без группы (ответ ручки, строка ответа в чате, ответ отмены). */
export const groupFullLine = (habitTitle: string, groupTitle: string) =>
  `«${habitTitle}» — без группы: в группе „${groupTitle}“ уже ${GROUP_MAX_HABITS} привычек.`;

/** Состав группы на момент удаления (habit_groups.members, JSON) — для «Вернуть» из корзины. live — привычка тогда была живой
 *  (шла и не завершена: занимала место «из M»); 0 — лежала в корзине или в «Завершённых» (поля нет — считается живой). */
interface GroupMember { id: number; pos: number | null; own_days: number; own_remind: number; live?: number }
const memberOf = (h: HabitRow, today: string): GroupMember => ({
  id: h.id, pos: h.group_pos ?? null, own_days: Number(h.own_days ?? 1), own_remind: Number(h.own_remind ?? 1),
  live: h.status === "active" && !habitFinished(h, today) ? 1 : 0,
});
/** Записанный состав удалённой группы (нет или испорчен — пусто). */
const membersOf = (g: Pick<HabitGroupRow, "members">): GroupMember[] => {
  try {
    const t = JSON.parse(g.members ?? "[]");
    return Array.isArray(t) ? t.filter((x) => x && Number.isInteger(x.id)) : [];
  } catch {
    return [];
  }
};

/** Удалить группу: привычки остаются и уходят в «без группы» со своими днями и временем (что лежит в их столбцах; оба правила —
 *  «свои»); o.keepSchedule — вместо этого записать им действующие дни и время группы (как leaveGroup). Группа — в корзину
 *  (status deleted, 14 дней), состав запоминается (members). Строки паузы закрываются, ждущие отложенные письма группы снимаются.
 *  В журнал — группа и членство каждой привычки (memberBefore): «Отменить» вернёт группу и состав; что с привычкой сделали с тех
 *  пор в другом месте (переименовали, завершили, вернули, убрали в корзину, сменили дни или время — if_own) — остаётся как есть. */
export async function deleteGroup(store: Store, u: Pick<User, "id">, g: HabitGroupRow, today: string, log: GroupLog = noLog, o: { keepSchedule?: boolean } = {}): Promise<void> {
  if (g.status !== "active" || g.user_id !== u.id) throw new GroupError("gone", "Этой группы больше нет.");
  const rows = await store.groupHabits(g.id, { all: true });
  const members = rows.map((h) => memberOf(h, today));
  await log("habit_groups", g.id, { if_status: "deleted", status: g.status, members: g.members ?? null });
  for (const h of rows) {
    const patch = o.keepSchedule ? ungroupPatch(h) : { group_id: null, group_pos: null, own_days: 1, own_remind: 1 };
    await log("habits", h.id, memberBefore(h, null, today, patch));
    await store.updateHabit(h.id, patch);
  }
  await store.updateHabitGroup(g.id, { status: "deleted", members: JSON.stringify(members) });
  await store.endHabitPauses(u.id, { group_id: g.id }, addDays(today, -1));
  await store.cancelReminders("hgroup", g.id);
}

/** Группа ушла в корзину отменой (создания или «Вернуть» — Pipeline.undo), а в ней остались привычки, которых журнал этой
 *  правки не знает: их положили позже в другом месте. С ними — как при удалении группы (deleteGroup): без группы, со своими
 *  днями и временем из столбцов, оба правила — «свои»; в состав (members) они дописываются — «Вернуть» из корзины вернёт и их.
 *  Иначе привычка осталась бы с номером группы, которой нет: ни в группе, ни «без группы». Ждущие письма группы снимаются. */
export async function ungroupLeft(store: Store, u: Pick<User, "id">, groupId: number, today: string): Promise<void> {
  const g = await store.habitGroup(groupId);
  if (!g || g.user_id !== u.id || g.status !== "deleted") return;
  await store.cancelReminders("hgroup", g.id);
  const rows = await store.groupHabits(g.id, { all: true });
  if (!rows.length) return;
  const ids = new Set(rows.map((h) => h.id));
  const members = [...membersOf(g).filter((m) => !ids.has(m.id)), ...rows.map((h) => memberOf(h, today))];
  for (const h of rows) await store.updateHabit(h.id, { group_id: null, group_pos: null, own_days: 1, own_remind: 1 });
  await store.updateHabitGroup(g.id, { members: JSON.stringify(members) });
}

/** Итог «Вернуть» группу: back — сколько привычек вернулось в неё, ungrouped — кому места не хватило (остались без группы). */
export interface GroupRestored { back: number; ungrouped: Pick<HabitRow, "id" | "title">[] }

/** «Вернуть» группу из корзины: настройки и порядок как были; состав — те привычки, что живы (не стёрты, не отменены) и всё ещё
 *  без группы (правила «как у группы / свои» — как были в группе; столбцы расписания не трогаются). Живых в группе после возврата
 *  — не больше GROUP_MAX_HABITS: состав мог вырасти, пока группа лежала в корзине (привычку из корзины или «Завершённых» вернули).
 *  Место — сначала тем, кто был живым на момент удаления, в прежнем порядке; кому не хватило — остаются без группы, как есть
 *  (ungrouped: о них говорит ответ, groupFullLine). Привычка сейчас в корзине или завершена места не занимает и возвращается в
 *  состав (вернут её — место проверит fullGroupOf). Живых групп уже GROUP_MAX — GroupError. */
export async function restoreGroup(store: Store, u: Pick<User, "id">, g: HabitGroupRow, today: string, log: GroupLog = noLog): Promise<GroupRestored> {
  if (g.status !== "deleted" || g.user_id !== u.id) throw new GroupError("gone", "Этой группы больше нет.");
  if ((await store.habitGroups(u.id)).length >= GROUP_MAX) throw new GroupError("limit_groups", `Групп уже ${GROUP_MAX} — больше не завести.`);
  const list = membersOf(g); // состава нет — группа вернётся пустой
  await log("habit_groups", g.id, { if_status: "active", status: g.status, members: g.members ?? null });
  await store.updateHabitGroup(g.id, { status: "active", members: null });
  const wasLive = (m: GroupMember) => m.live === undefined || Number(m.live) !== 0;
  let room = GROUP_MAX_HABITS - (await store.groupHabits(g.id)).filter((h) => !habitFinished(h, today)).length;
  const out: GroupRestored = { back: 0, ungrouped: [] };
  for (const m of [...list.filter(wasLive), ...list.filter((x) => !wasLive(x))]) {
    const h = await store.habit(m.id);
    if (!h || h.user_id !== u.id || h.group_id != null || h.status === "purged" || h.status === "deleted") continue;
    if (h.status === "active" && !habitFinished(h, today)) {
      if (room <= 0) {
        out.ungrouped.push({ id: h.id, title: h.title });
        continue;
      }
      room--;
    }
    await log("habits", h.id, memberBefore(h, g.id, today));
    await store.updateHabit(h.id, { group_id: g.id, group_pos: m.pos ?? null, own_days: Number(m.own_days) ? 1 : 0, own_remind: Number(m.own_remind) ? 1 : 0 });
    out.back++;
  }
  await syncGroupPauses(store, u.id, g.id, today);
  return out;
}

// ——— клетки периода (GET /api/habits) ———

/** Клетка группы в сетке: done — группа засчитана; part — что-то сделано, но меньше нужного; none — её день, ничего не сделано
 *  (или день впереди); rest — не её день (не в расписании, пауза, группы ещё не было, итог не записан). done из total — сколько
 *  привычек сделано из тех, у кого был день. */
export interface GroupCell {
  day: string;
  state: "done" | "part" | "rest" | "none";
  done: number;
  total: number;
}

/** Живые группы человека со счётом сегодняшнего дня (как groupViews) и клетками дней [from, to]: прошлое — из записанных итогов
 *  (habit_group_days, не пересчитывается), сегодня — живьём, будущее — по расписанию (none / rest). Групп нет — один запрос и [].
 *  Иначе ещё три: привычки, отметки сегодня, итоги дней (одним запросом на клетки и серию). */
export async function groupGrid(store: Store, u: User, from: string, to: string, now = new Date()): Promise<(GroupView & { cells: GroupCell[] })[]> {
  const groups = await store.habitGroups(u.id);
  if (!groups.length) return [];
  const today = dayKey(now, u.tz);
  const habits = await store.activeHabits(u.id);
  const marks = marksByHabit(await store.marksOf(u.id, today, today), today);
  const floor = addDays(today, -STREAK_MAX_DAYS);
  const rows = await store.groupDays(u.id, from < floor ? from : floor, to > today ? to : today);
  const time = timeOf(now, u.tz);
  return groups.map((g) => {
    const own = rows.filter((r) => Number(r.group_id) === g.id);
    const view = groupView(g, habits, marks, own.filter((r) => r.day_key >= floor), u, today, today, time);
    const byDay = new Map(own.map((r) => [r.day_key, r] as const));
    const members = groupMembers(habits, g.id, today);
    const cells: GroupCell[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      if (d < today) {
        const r = byDay.get(d);
        cells.push(r
          ? { day: d, state: Number(r.counted) ? "done" : Number(r.done) > 0 ? "part" : "none", done: Number(r.done), total: Number(r.total) }
          : { day: d, state: "rest", done: 0, total: 0 });
      } else if (d === today) {
        cells.push({ day: d, state: !view.due ? "rest" : view.closed ? "done" : view.done > 0 ? "part" : "none", done: view.due ? view.done : 0, total: view.due ? view.total : 0 });
      } else {
        const total = groupPaused(g, d) ? 0 : members.filter((h) => dueOn(h, d)).length;
        cells.push({ day: d, state: total ? "none" : "rest", done: 0, total });
      }
    }
    return { ...view, cells };
  });
}
