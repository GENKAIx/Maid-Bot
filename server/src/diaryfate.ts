import type { DiaryRow, Store } from "./db.ts";
import { isDayKey } from "./time.ts";

// Итог и теги сообщения, из которого удалили записи (решение 84, 07.12.2026; владелец: «1 и 2б с чипом»).
// Считается при чтении, строки дневника не меняются: «Отменить», возврат из корзины и удаление где угодно (сайт, виджет,
// Telegram, чат) работают сами. Сообщение дало только удалённое — его строки «Итог» и «Теги» не показываются; было ещё что-то —
// строка «Итог» остаётся, у неё gone: названия удалённого (чип «отменено: …»). Перенос, правка, «сделано» и «провалено» — не удаление.

/** Строка дневника с удалённым из её сообщения (только «Итог»). ahead — сообщение дало планы, даты или сроки задач на другие дни
 *  (решение 86): по тексту такого «Итога» эмодзи дня в календаре не ставится — эмодзи плана стоит на дне плана. */
export type SettledDiary<T extends DiaryRow = DiaryRow> = T & { gone?: string[]; ahead?: true };

/** Убрать «Итог» и «Теги» сообщений, от которых ничего не осталось; к «Итогу» сообщения, от которого осталось не всё, — gone;
 *  к «Итогу» сообщения, давшего записи на другие дни (Store.messageDays), — ahead. */
export async function settleDiary<T extends DiaryRow>(store: Store, userId: number, rows: T[]): Promise<SettledDiary<T>[]> {
  const ids = [...new Set(rows.filter((r) => (r.section === "summary" || r.section === "tags") && r.message_id != null).map((r) => Number(r.message_id)))];
  if (!ids.length) return rows;
  const fates = await store.messageFates(userId, ids);
  const days = await store.messageDays(userId, [...new Set(rows.filter((r) => r.section === "summary" && r.message_id != null).map((r) => Number(r.message_id)))]);
  if (!fates.size && !days.size) return rows;
  const out: SettledDiary<T>[] = [];
  for (const r of rows) {
    const f = r.message_id != null && (r.section === "summary" || r.section === "tags") ? fates.get(Number(r.message_id)) : undefined;
    if (f && !f.alive) continue;
    const other = r.section === "summary" && [...(days.get(Number(r.message_id)) ?? [])].some((d) => d !== r.day_key);
    out.push(r.section === "summary" && (f || other) ? { ...r, ...(f ? { gone: f.gone } : {}), ...(other ? { ahead: true as const } : {}) } : r);
  }
  return out;
}

/** Дни с записями (GET /api/diary/days) без скрытых «Итогов» и «Тегов»: день, где осталось только скрытое, уходит. */
export async function settleDayCounts(store: Store, userId: number, counts: { day: string; n: number }[]): Promise<{ day: string; n: number }[]> {
  const dead = [...(await store.messageFates(userId)).entries()].filter(([, f]) => !f.alive).map(([id]) => id);
  if (!dead.length) return counts;
  const minus = new Map<string, number>();
  for (const r of await store.diaryNotesOf(userId, dead)) minus.set(r.day_key, (minus.get(r.day_key) ?? 0) + 1);
  return counts.map((c) => ({ day: c.day, n: c.n - (minus.get(c.day) ?? 0) })).filter((c) => c.n > 0);
}

/** План или важная дата на день календаря дневника (решение 86): эмодзи по названию ставится на day — день плана или наступление
 *  даты. said — сообщение, которым записали (день и текст); у записанного руками его нет. */
export interface DiaryPlan {
  kind: "plan" | "date";
  id: number;
  title: string;
  details: string;
  day: string;
  time: string | null;
  end_time: string | null;
  remind: string;
  status: string;
  /** Вид даты (birthday, anniversary…) — только у kind «date». */
  type?: string;
  said?: { day: string; text: string };
}

/** Планы (впереди и состоявшиеся; удалённые, отменённые и ставшие задачей — нет) и важные даты дней from..to для эмодзи календаря
 *  дневника (GET /api/diary/plans). Ежегодная дата — каждое наступление в диапазоне, не раньше её года; разовая — её день. */
export async function diaryPlans(store: Store, userId: number, from: string, to: string): Promise<DiaryPlan[]> {
  const out: { p: DiaryPlan; msg: number | null }[] = [];
  for (const e of await store.eventsShown(userId, from, to)) {
    out.push({
      p: { kind: "plan", id: e.id, title: e.title, details: e.details ?? "", day: e.date_iso, time: e.time, end_time: e.end_time, remind: e.remind ?? "", status: e.status },
      msg: e.message_id,
    });
  }
  const y0 = Number(from.slice(0, 4)), y1 = Number(to.slice(0, 4));
  for (const d of await store.activeDates(userId)) {
    const first = Math.max(y0, Number(d.date_iso.slice(0, 4)));
    const ons = d.yearly ? Array.from({ length: Math.max(0, y1 - first + 1) }, (_, i) => `${first + i}${d.date_iso.slice(4)}`) : [d.date_iso];
    for (const on of ons) {
      if (on < from || on > to || !isDayKey(on)) continue; // 29 февраля — только в високосный
      out.push({
        p: { kind: "date", id: d.id, title: d.title, details: d.notes ?? "", day: on, time: null, end_time: null, remind: "", status: d.status, type: d.type },
        msg: d.message_id ?? null,
      });
    }
  }
  // Текст сообщений — одним запросом; сообщения уже нет — без «записано».
  const ids = [...new Set(out.flatMap((x) => (x.msg != null ? [Number(x.msg)] : [])))];
  const texts = ids.length ? await store.messageTexts(userId, ids) : new Map<number, { day: string; text: string }>();
  return out
    .map(({ p, msg }) => { const said = msg != null ? texts.get(Number(msg)) : undefined; return said ? { ...p, said } : p; })
    .sort((a, b) => a.day.localeCompare(b.day) || (a.time ?? "99:99").localeCompare(b.time ?? "99:99") || a.id - b.id);
}
