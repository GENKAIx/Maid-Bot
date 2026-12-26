import type { HabitRow, Store, User } from "./db.ts";
import { esc, plural } from "./format.ts";
import { groupMembers, groupViews, type GroupView } from "./habitgroups.ts";
import { dayCount, habitsDue, isAutoMinus, perDayOf } from "./habits.ts";
import { PERSONAS } from "./personas.ts";
import { leadText, repeatSuffix, type Button, type SnoozeOptions } from "./scheduler.ts";
import { dayKey } from "./time.ts";

// Письмо группы привычек (шаг 60, «Напоминания: одним письмом»): одно письмо вместо вопроса о каждой привычке. Здесь — что в нём
// сейчас (groupLetter: сверка с базой), его текст и кнопки, ключи кнопок и реплика «группа закрыта». Планировщик (scheduler.ts),
// «Всё сделано» и «Позже» (pipeline.ts markGroup, groupSnooze), бот (bot.ts) и push (push.ts) зовут эти функции.
// Одна запись — много копий (каталог 01): письмо в Telegram, уведомление push, облачко виджета и отложенное письмо сверяются
// с базой через groupLetter — отметили привычку где угодно, и письмо показывает остаток или говорит, что спрашивать не о чем.

/** Колбэк кнопок письма группы (в Telegram не длиннее 64 байт): all — «Всё сделано», later — «⏰ Позже»; второй шаг — как у
 *  привычки (HABIT_DATA): s<минут>, pick (сетка часов), t<ЧЧММ>, back (первый ряд), step (из сетки — ко второму шагу).
 *  Привычки письма отмечаются своими кнопками habit:ID:день:done. */
export const GROUP_DATA = /^hgroup:(\d+):(\d{4}-\d{2}-\d{2}):(all|later|back|pick|step|s\d{1,4}|t\d{4})$/;

/** Письмо группы по его кнопкам: номер группы и день (кнопка hgroup:GID:день:…) или undefined — письмо не о группе. */
export function groupOf(buttons: { data?: string }[] | undefined): { gid: number; day: string } | undefined {
  for (const b of buttons ?? []) {
    const m = /^hgroup:(\d+):(\d{4}-\d{2}-\d{2}):/.exec(b.data ?? "");
    if (m) return { gid: Number(m[1]), day: m[2] };
  }
  return undefined;
}

/** Что сейчас в письме группы на день. open — письмо ещё нужно; иначе why:
 *  over — спрашивать не о чем: группа засчитана или всё отмечено человеком («В группе „Утро“ всё уже отмечено.»);
 *  empty — в письме никого не осталось, но группа не over: остались неотмеченные привычки со «своим временем», в письмо они не
 *    входят («Утро: 2 из 3. Об остальных спрашиваю отдельно.»); apart — среди оставшихся есть те, о ком Рина спрашивает (не «без
 *    напоминаний»);
 *  missed — день закрыла полночь, а не человек: группа не засчитана, отмечено всё, но среди отметок минусы полуночи (прошлый
 *    день). «Всё уже отмечено» письмо не говорит — «Всё сделано» и кнопки привычек минус ещё перекрывают; как одиночный вопрос
 *    привычки за вчера, письмо считается решённым (кнопки снимаются, текст остаётся);
 *  gone — группы нет (удалена, чужая), она на паузе, сегодня не её день или напоминания уже не одним письмом.
 *  all — привычки письма на этот день (в расписании, «как у группы»), ask — из них неотмеченные; обе — в порядке группы.
 *  view — счёт всей группы (в него входят и привычки со «своим временем»); title — название (и у удалённой). */
export interface GroupLetter {
  open: boolean;
  why: "over" | "empty" | "missed" | "gone" | null;
  gid: number;
  day: string;
  title: string;
  view: GroupView | null;
  all: Pick<HabitRow, "id" | "title">[];
  ask: (Pick<HabitRow, "id" | "title"> & { repeat?: number })[];
  apart?: boolean;
}

export async function groupLetter(store: Store, u: User, gid: number, day: string, now = new Date()): Promise<GroupLetter> {
  const g = await store.habitGroup(gid);
  const gone = (title = ""): GroupLetter => ({ open: false, why: "gone", gid, day, title, view: null, all: [], ask: [] });
  if (!g || g.user_id !== u.id || g.status !== "active") return gone(g && g.user_id === u.id ? g.title : "");
  if (g.remind !== "together") return gone(g.title);
  const today = dayKey(now, u.tz);
  const habits = await store.activeHabits(u.id);
  const marks = await store.marksOf(u.id, day, day);
  const view = (await groupViews(store, u, { day, now, habits, marks })).find((v) => v.id === gid) ?? null;
  if (!view || !view.due) return { ...gone(g.title), view };
  const due = habitsDue(groupMembers(habits, gid, today), u, day, today);
  const all = due.filter((h) => h.in_letter).map((h) => ({ id: h.id, title: h.title }));
  const ask = due.filter((h) => h.in_letter && view.left.includes(h.id)).map((h) => {
    const need = perDayOf(h);
    const repeat = need > 1 ? dayCount(marks.find((m) => m.habit_id === h.id), need) + 1 : undefined;
    return { id: h.id, title: h.title, ...(repeat && { repeat }) };
  });
  const open = !view.over && ask.length > 0;
  const base = { gid, day, title: g.title, view, all, ask };
  if (open) return { open, why: null, ...base };
  // Не over, а спрашивать письмом некого: остались привычки со «своим временем».
  if (!view.over) return { open, why: "empty", ...base, apart: due.some((h) => view.left.includes(h.id) && !h.quiet) };
  // Отмечено всё, группа не засчитана, и среди отметок её привычек есть минус полуночи — день закрыл не человек.
  const minus = !view.closed && marks.some((m) => m.day_key === day && isAutoMinus(m) && due.some((h) => h.id === Number(m.habit_id)));
  return { open, why: minus ? "missed" : "over", ...base };
}

/** Спрашивать письмом группы больше не о чем (copySettled, отложенное письмо, кнопки Telegram). */
export async function groupSettled(store: Store, u: User, gid: number, day: string, now = new Date()): Promise<boolean> {
  return !(await groupLetter(store, u, gid, day, now)).open;
}

/** Название привычки в перечислении письма — со строчной («Вода» → «вода»); сокращения и латиница — как есть. */
const inList = (title: string) => (/^[А-ЯЁ](?:[а-яё\s]|$)/.test(title) ? title[0].toLowerCase() + title.slice(1) : title);
const names = (hs: Pick<HabitRow, "title">[]) => hs.map((h) => esc(inList(h.title))).join(", ");

/** Текст письма. first — письмо в час группы, и ещё ничего не отмечено: «🔁 Утро — 4 привычки: вода, зарядка, витамины, план дня.
 *  Достаточно 3 из 4. (серия 12 🔥)» — порог и серия только когда есть. Иначе (вечерний повтор, отложенное, правка письма после
 *  отметки) — с остатком: «🔁 Утро: 2 из 4. Осталось: зарядка, витамины.» Счёт «2 из 4» — по всей группе. */
export function groupLetterText(l: GroupLetter, first: boolean): string {
  const v = l.view!;
  const t = esc(l.title);
  if (first && v.marked === 0) {
    const n = l.all.length;
    return `🔁 ${t} — ${n} ${plural(n, "привычка", "привычки", "привычек")}: ${names(l.all)}.` +
      (v.need_today < v.total ? ` Достаточно ${v.need_today} из ${v.total}.` : "") + (v.streak >= 2 ? ` (серия ${v.streak} 🔥)` : "");
  }
  return `🔁 ${t}: ${v.done} из ${v.total}. Осталось: ${names(l.ask)}.`;
}

/** Чем заменяется письмо группы в Telegram, когда спрашивать больше не о чем (кнопок нет). */
export const groupSettledText = (title: string) => `В группе „${esc(title)}“ всё уже отмечено. Больше не спрашиваю.`;

/** Чем заменяется письмо, когда в нём никого не осталось, а группа не закрыта (why empty; кнопок нет): счёт всей группы и
 *  честно про остальных — о них Рина спрашивает отдельно (у них своё время); все оставшиеся «без напоминаний» — не обещает. */
export function groupEmptyText(l: GroupLetter, title = esc(l.title)): string {
  const v = l.view!;
  return `🔁 ${title}: ${v.done} из ${v.total}. ${l.apart ? "Об остальных спрашиваю отдельно." : "В этом письме отмечены все."}`;
}

/** Почему письмо группы не отложить и не спросить (ответ «Позже», всплывающая строка в Telegram, 409 ручки): всё отмечено, в письме
 *  никого не осталось, либо о группе сегодня не спрашивают. title — название в кавычках, как его показывает канал. */
export function groupShutText(l: GroupLetter, title: string): string {
  if (l.why === "over") return `В группе ${title} всё уже отмечено.`;
  if (l.why === "empty") return groupEmptyText(l, title).replace(/^🔁 /, "");
  return `О группе ${title} сегодня не спрашиваю.`;
}

const short = (t: string, max = 28) => (t.length > max ? `${t.slice(0, max - 1)}…` : t);

/** Кнопки письма: по одной на каждую неотмеченную привычку (существующий формат habit:ID:день:done), «Всё сделано»
 *  (hgroup:GID:день:all) и «⏰ Позже» (later; later = false — до полуночи не успеть и 15 минут). */
export function groupButtons(gid: number, day: string, ask: GroupLetter["ask"], later = true): Button[] {
  return [
    ...ask.map((h) => ({ text: `✅ ${short(h.title)}`, data: `habit:${h.id}:${day}:done${repeatSuffix(h.repeat)}` })),
    { text: "Всё сделано", data: `hgroup:${gid}:${day}:all` },
    ...(later ? [{ text: "⏰ Позже", data: `hgroup:${gid}:${day}:later` }] : []),
  ];
}

/** Кнопки письма рядами для Telegram: привычки — по две в ряд, последним рядом «Всё сделано» и «⏰ Позже». */
export function groupRows(buttons: Button[]): Button[][] {
  const habits = buttons.filter((b) => !b.data.startsWith("hgroup:")), own = buttons.filter((b) => b.data.startsWith("hgroup:"));
  const rows: Button[][] = [];
  habits.forEach((b, i) => {
    if (i % 2 === 0) rows.push([]);
    rows.at(-1)!.push(b);
  });
  return own.length ? [...rows, own] : rows;
}

/** Второй шаг «Позже» письма группы — как у привычки (habitLaterRows): «15 мин | 30 мин | 1 ч | 2 ч», «Выбрать», «←». */
export function groupLaterRows(gid: number, day: string, opt: SnoozeOptions): Button[][] {
  const at = (x: string) => `hgroup:${gid}:${day}:${x}`;
  return [
    opt.steps.map((x) => ({ text: leadText(x), data: at(`s${x}`) })),
    [...(opt.hours.length ? [{ text: "Выбрать", data: at("pick") }] : []), { text: "←", data: at("back") }],
  ].filter((r) => r.length);
}
/** «Выбрать»: полные часы, что остались сегодня, по четыре в ряд, и «←» (обратно ко второму шагу). */
export function groupPickRows(gid: number, day: string, hours: string[]): Button[][] {
  const rows: Button[][] = [];
  hours.forEach((h, i) => {
    if (i % 4 === 0) rows.push([]);
    rows.at(-1)!.push({ text: h, data: `hgroup:${gid}:${day}:t${h.replace(":", "")}` });
  });
  return [...rows, [{ text: "←", data: `hgroup:${gid}:${day}:step` }]];
}

/** Ключ kv «реплика закрытия группы за этот день уже сказана» (раз в день на группу; уходит вместе с аккаунтом, как hgroup:…). */
export const groupSaidKey = (gid: number, day: string) => `hgroup:${gid}:${day}:said`;

/** Реплика «группа закрыта» голосом характера: все привычки дня сделаны — «„Утро“: 4 из 4, всё сделано.» (и «13-й день подряд.»
 *  при серии группы от 2 — у группы с выключенной серией view.streak = 0); закрыта по порогу — «„Утро“: 3 из 4, группа засчитана.»
 *  Группа не засчитана (недобор) — null: об этом Рина молчит. */
export function groupClosedLine(u: Pick<User, "persona">, v: Pick<GroupView, "title" | "closed" | "done" | "total" | "streak">): string | null {
  if (!v.closed) return null;
  const p = PERSONAS[u.persona ?? ""] ?? PERSONAS.strict;
  const t = esc(v.title);
  return v.done >= v.total ? p.groupDone(t, v.done, v.total, v.streak) : p.groupCounted(t, v.done, v.total);
}

/** Сказать реплику закрытия, если эта отметка закрыла группу привычки и сегодня её ещё не говорили: строка или null.
 *  Только за сегодняшний день (отметка задним числом — без реплики). Отметка once ставится здесь: второй раз за день — null. */
export async function groupClosedSay(store: Store, u: User, gid: number, day: string, now = new Date()): Promise<string | null> {
  if (day !== dayKey(now, u.tz)) return null;
  const g = await store.habitGroup(gid);
  if (!g || g.user_id !== u.id || g.status !== "active") return null;
  const v = (await groupViews(store, u, { day, now })).find((x) => x.id === gid);
  if (!v || !v.due || !v.closed) return null;
  const line = groupClosedLine(u, v);
  if (!line || !(await store.once(groupSaidKey(gid, day)))) return null;
  return line;
}
