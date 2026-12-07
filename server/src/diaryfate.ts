import type { DiaryRow, Store } from "./db.ts";

// Итог и теги сообщения, из которого удалили записи (решение 84, 07.12.2026; владелец: «1 и 2б с чипом»).
// Считается при чтении, строки дневника не меняются: «Отменить», возврат из корзины и удаление где угодно (сайт, виджет,
// Telegram, чат) работают сами. Сообщение дало только удалённое — его строки «Итог» и «Теги» не показываются; было ещё что-то —
// строка «Итог» остаётся, у неё gone: названия удалённого (чип «отменено: …»). Перенос, правка, «сделано» и «провалено» — не удаление.

/** Строка дневника с удалённым из её сообщения (только «Итог»). */
export type SettledDiary<T extends DiaryRow = DiaryRow> = T & { gone?: string[] };

/** Убрать «Итог» и «Теги» сообщений, от которых ничего не осталось; к «Итогу» сообщения, от которого осталось не всё, — gone. */
export async function settleDiary<T extends DiaryRow>(store: Store, userId: number, rows: T[]): Promise<SettledDiary<T>[]> {
  const ids = [...new Set(rows.filter((r) => (r.section === "summary" || r.section === "tags") && r.message_id != null).map((r) => Number(r.message_id)))];
  if (!ids.length) return rows;
  const fates = await store.messageFates(userId, ids);
  if (!fates.size) return rows;
  const out: SettledDiary<T>[] = [];
  for (const r of rows) {
    const f = r.message_id != null && (r.section === "summary" || r.section === "tags") ? fates.get(Number(r.message_id)) : undefined;
    if (!f) out.push(r);
    else if (!f.alive) continue;
    else out.push(r.section === "summary" ? { ...r, gone: f.gone } : r);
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
