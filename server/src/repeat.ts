import { z } from "zod";
import type { EventRow, Store, User } from "./db.ts";
import { planEventReminders } from "./scheduler.ts";
import { addDays } from "./time.ts";

// Повтор плана (ПКМ по плану в виджете → «Повторять…» → окно настройки). Серия — первый план с repeat и его копии с series = его id.
// repeat — JSON настройки: kind (день, неделя, месяц), every (каждые N), days (дни недели для «недели», 0 — воскресенье),
// count (сколько всего раз вместе с первым) или until (последний день); ни того ни другого — без конца.
// Без конца копии создаются заранее на HORIZON дней вперёд и дальше раз в день досоздаются (Scheduler); с концом — сразу все.
// У каждой копии свой статус (отменить одно занятие — не трогать остальные). До какой даты серия уже разложена — в kv,
// чтобы перенесённую копию не создать заново на старом месте.

const MAX_COUNT = 100;
export const RepeatSpec = z.object({
  kind: z.enum(["day", "week", "month"]),
  every: z.number().int().min(1).max(12).default(1),
  days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  count: z.number().int().min(2).max(MAX_COUNT).nullable().optional(),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});
export type RepeatSpec = z.infer<typeof RepeatSpec>;
/** Насколько вперёд раскладывать серию без конца. */
export const HORIZON = 56;
/** Серия с концом — не дальше двух лет. */
const FAR = 730;

/** Старые значения repeat (до окна настройки) и JSON → настройка; '' — не повторяется. */
export function specOf(repeat: string | undefined, start: string): RepeatSpec | null {
  if (!repeat) return null;
  const dow = weekday(start);
  switch (repeat) {
    case "daily": return { kind: "day", every: 1 };
    case "weekdays": return { kind: "week", every: 1, days: [1, 2, 3, 4, 5] };
    case "weekly": return { kind: "week", every: 1, days: [dow] };
    case "biweekly": return { kind: "week", every: 2, days: [dow] };
    case "monthly": return { kind: "month", every: 1 };
  }
  try {
    return RepeatSpec.parse(JSON.parse(repeat));
  } catch {
    return null;
  }
}

/** Шаблон серии (05.12.2026, ревью листа плана): с чего раскладываются копии. Пока его нет, шаблон — сам первый план (его
 *  название, время, напоминание и день — начало сетки дат). Первое занятие правят отдельно («Только это занятие», перенос мышью) —
 *  прежние поля сначала замораживаются в repeat (ключ tpl рядом с настройкой; RepeatSpec его не видит), и копии, разложенные
 *  позже, остаются как были. «Вся серия» правит шаблон, а прошедшее отмеченное первое занятие не трогает. */
export interface SeriesTpl { from: string; title: string; time: string | null; end_time: string | null; remind: string; group_id?: number | null }
const Tpl = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), title: z.string(), time: z.string().nullable(), end_time: z.string().nullable(), remind: z.string(),
  group_id: z.number().int().positive().nullable().optional(),
});
function tplOf(repeat: string | undefined): SeriesTpl | null {
  if (!repeat || !repeat.startsWith("{")) return null;
  try {
    const t = Tpl.safeParse(JSON.parse(repeat).tpl);
    return t.success ? t.data : null;
  } catch {
    return null;
  }
}
/** Шаблон серии с первого плана: замороженный (tpl) или поля самого плана. */
export function seriesTemplate(head: EventRow): SeriesTpl {
  return tplOf(head.repeat) ?? { from: head.date_iso, title: head.title, time: head.time, end_time: head.end_time,
    remind: head.remind ?? "", ...(head.group_id != null ? { group_id: head.group_id } : {}) };
}
/** Настройка повтора первого плана (сетка дат — от начала шаблона, а не от нынешнего дня первого занятия). */
export const headSpec = (head: EventRow) => specOf(head.repeat, seriesTemplate(head).from);
/** Шаблон заморожен — первое занятие правят отдельно от серии. */
export const hasTemplate = (head: EventRow) => tplOf(head.repeat) !== null;
/** repeat первого плана с шаблоном: прежний шаблон (или поля плана) с правкой patch. Не повторяется — null. */
export function withTemplate(head: EventRow, patch: Partial<Omit<SeriesTpl, "from">> = {}): string | null {
  const spec = headSpec(head);
  if (!spec) return null;
  return JSON.stringify({ ...spec, tpl: { ...seriesTemplate(head), ...patch } });
}
/** Статусы, которыми одно занятие убирают (в корзину, задачей): у первого плана серии — тоже правка только этого занятия. */
const ONE_GONE = ["cancelled", "deleted", "tasked"];
type OnePatch = Partial<Pick<EventRow, "title" | "date_iso" | "time" | "end_time" | "remind" | "status" | "details" | "group_id">>;
/** Правка одного занятия (решения 66 и 68, «только занятие»): лист плана и перенос мышью на сайте и в виджете, разбор в чате
 *  (переименовать, перенести, отменить), поправка к ответу, кнопки «Сдвинуть» и «Перенести на завтра». Вызывать ДО правки:
 *  у первого плана серии без шаблона прежние поля замораживаются в шаблон (repeat.tpl), и копии, разложенные позже, и сетка
 *  дат остаются как были. Не первый план, шаблон уже есть, правка не задевает шаблон — ничего. В журнал отмены не идёт:
 *  «Отменить» возвращает поля занятия, а шаблон и так прежний. */
export async function freezeTemplate(store: Store, e: EventRow, patch: OnePatch): Promise<void> {
  if (!e.repeat || e.series != null || hasTemplate(e)) return;
  const touches = (["title", "date_iso", "time", "end_time", "remind", "group_id"] as const).some((k) => patch[k] !== undefined)
    || (patch.status !== undefined && ONE_GONE.includes(patch.status));
  if (!touches) return;
  const frozen = withTemplate(e);
  if (frozen) await store.updateEvent(e.id, { repeat: frozen });
}

const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const lastOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const pad = (n: number) => String(n).padStart(2, "0");

/** Все даты серии после start по порядку до last (включая); start — первый план, он сам не входит. Учитывает count и until. */
export function seriesDates(start: string, spec: RepeatSpec, last: string): string[] {
  const out: string[] = [];
  const end = spec.until && spec.until < last ? spec.until : last;
  const room = spec.count ? spec.count - 1 : Infinity;
  if (spec.kind === "month") {
    const [y0, m0, d0] = start.split("-").map(Number);
    for (let i = spec.every; out.length < room; i += spec.every) {
      const y = y0 + Math.floor((m0 - 1 + i) / 12);
      const m = ((m0 - 1 + i) % 12) + 1;
      // 31-е в коротком месяце — последний день месяца.
      const day = `${y}-${pad(m)}-${pad(Math.min(d0, lastOfMonth(y, m)))}`;
      if (day > end) break;
      out.push(day);
    }
    return out;
  }
  if (spec.kind === "day") {
    for (let day = addDays(start, spec.every); day <= end && out.length < room; day = addDays(day, spec.every)) out.push(day);
    return out;
  }
  // Неделя: дни недели в каждой every-й неделе, считая от недели первого плана (неделя — с понедельника).
  const days = new Set(spec.days?.length ? spec.days : [weekday(start)]);
  const monday = addDays(start, -((weekday(start) + 6) % 7));
  for (let day = addDays(start, 1); day <= end && out.length < room; day = addDays(day, 1)) {
    const week = Math.floor((Date.parse(day) - Date.parse(monday)) / (7 * 864e5));
    if (week % spec.every === 0 && days.has(weekday(day))) out.push(day);
  }
  return out;
}

const laidKey = (id: number) => `series:${id}:laid`;

/** Досоздать копии серии: без конца — до today + HORIZON, с концом — до конца. Возвращает созданные даты. */
export async function extendSeries(store: Store, u: User, head: EventRow, today: string, now = new Date()): Promise<string[]> {
  const t = seriesTemplate(head);
  const spec = specOf(head.repeat, t.from);
  if (!spec || head.status === "deleted" || head.status === "purged") return [];
  const finite = Boolean(spec.count || spec.until);
  const until = finite ? addDays(t.from, FAR) : addDays(today, HORIZON);
  const laid = (await store.kvGet(laidKey(head.id))) ?? t.from;
  if (laid >= until) return [];
  const made: string[] = [];
  for (const day of seriesDates(t.from, spec, until)) {
    if (day <= laid) continue;
    // Копия, её напоминания и отметка «разложено до» — одной транзакцией: сбой посреди раскладки — следующий раз продолжит с этого
    // дня, а не положит те же дни второй раз (Н-06).
    await store.transaction(async () => {
      // Замороженный шаблон может пережить расформирование группы. В таком случае план остаётся самостоятельным.
      let group = t.group_id;
      if (group != null) {
        await store.lockTaskBoard(u.id);
        if (!(await store.taskGroups(u.id)).some(g => g.id === group)) group = null;
      }
      const id = await store.addEvent({
        user_id: u.id, title: t.title, date_iso: day, time: t.time, end_time: t.time ? t.end_time : null, details: head.details,
        domain: head.domain, message_id: null, series: head.id, remind: t.remind, group_id: group,
      });
      await planEventReminders(store, u, (await store.event(id))!, now);
      await store.kvSet(laidKey(head.id), day);
    });
    made.push(day);
  }
  await store.kvSet(laidKey(head.id), until);
  return made;
}

/**
 * Сделать план повторяющимся (или перестать: spec = null). План становится началом серии: будущие активные копии старой серии
 * после него убираются, новые раскладываются заново. Прошлые и уже отмеченные занятия остаются как были.
 */
export async function setRepeat(store: Store, u: User, e: EventRow, spec: RepeatSpec | null, today: string, now = new Date()) {
  const oldHead = e.series ?? (e.repeat ? e.id : null);
  let removed = 0;
  if (oldHead !== null) {
    for (const x of await store.allEvents(u.id)) {
      const inSeries = x.series === oldHead || x.id === oldHead;
      if (!inSeries || x.id === e.id || x.date_iso <= e.date_iso || x.status !== "active") continue;
      await store.updateEvent(x.id, { status: "deleted" });
      await store.cancelReminders("event", x.id);
      removed++;
    }
    // Старое начало серии (если это не сам план) больше не продолжает серию.
    if (oldHead !== e.id) await store.updateEvent(oldHead, { repeat: "" });
  }
  // Повтор меняют с самого первого плана, а его поля правили отдельно от серии (шаблон заморожен): новая серия берёт тот же
  // шаблон (название, время, напоминание), сетка дат — от этого плана.
  const kept = spec && oldHead === e.id ? tplOf(e.repeat) : null;
  await store.updateEvent(e.id, { repeat: spec ? JSON.stringify(kept ? { ...spec, tpl: { ...kept, from: e.date_iso } } : spec) : "", series: null });
  await store.kvSet(laidKey(e.id), e.date_iso);
  const head = (await store.event(e.id))!;
  const dates = spec ? await extendSeries(store, u, head, today, now) : [];
  return { event: head, dates, made: dates.length, removed, endless: Boolean(spec && !spec.count && !spec.until) };
}

/** «Сделать привычкой?» (03.12.2026, владелец): повтор плана без часа — по сути привычка. Привычка знает только дни недели
 *  (1 — пн … 7 — вс) и конец по дате, поэтому предлагаем, только когда повтор так и выражается: каждый день или каждую
 *  неделю по дням, без «N раз». Иначе (раз в 2 недели, раз в месяц, 10 раз) — null, план остаётся планом. */
export function habitDaysOf(spec: RepeatSpec | null): string | null {
  if (!spec || spec.count || spec.every !== 1) return null;
  if (spec.kind === "day") return "1234567";
  if (spec.kind !== "week" || !spec.days?.length) return null;
  return [...new Set(spec.days.map((d) => (d === 0 ? 7 : d)))].sort().join("");
}
/** Расписание привычки из повтора: дни недели (habitDaysOf) или цикл «каждые N дней» (2..30, привычки шаг 50); иначе null. */
export function habitScheduleOf(spec: RepeatSpec | null): { days: string; every: number } | null {
  if (spec && !spec.count && spec.kind === "day" && spec.every >= 2 && spec.every <= 30) return { days: "1234567", every: spec.every };
  const days = habitDaysOf(spec);
  return days ? { days, every: 1 } : null;
}
