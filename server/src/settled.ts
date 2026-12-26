// Копии письма вне ленты — уведомление push на телефоне и сообщение Telegram с кнопками — живут, пока их не уберут. Здесь — о чём
// письмо (ключ) и решено ли это уже где-то ещё (01.12.2026, синхронизация; каталог 01 «Одна запись — много копий»):
//   habit:<id>:<день>[:rN] — день привычки закрыт или указанный повтор уже неактуален;
//   hgroup:<id>:<день> — письмо группы привычек («одним письмом», groupletter.ts): спрашивать больше не о чем — группа засчитана
//                       или всё отмечено, в письме никого не осталось (остались привычки со своим временем), день закрыла
//                       полночь, она на паузе, удалена, сегодня не её день или напоминания уже не одним письмом (groupLetter).
//                       Пока не решено, письмо в Telegram правится: остаток и оставшиеся кнопки (bot.ts tidyCopies);
//   trait:<id>        — закономерность «Добавить в дебафы?»: решили;
//   plan:<строка>     — «⏰ Пора / Через N / 📅 Сегодня: 17:00 — X»: действующего плана с этой строкой больше нет (отмечен,
//                       удалён, перенесён).
// Push: ключ — метка уведомления (повтор заменяет прежнее), сайт при открытии закрывает решённые (POST /api/push/settled).
// Telegram: у решённого вопроса снимаются кнопки (bot.ts, tidyCopies).
import type { Store, User } from "./db.ts";
import { eventLine } from "./report.ts";
import { groupOf, groupSettled } from "./groupletter.ts";
import { habitAnswered, repeatSuffix, habitRepeat, type Button } from "./scheduler.ts";
import { addDays, dayKey } from "./time.ts";

export function copyKey(text: string, buttons?: Button[]): string {
  // Письмо группы — раньше ключа первой привычки: его кнопки привычек (habit:…) — тоже часть письма группы.
  const grp = groupOf(buttons);
  if (grp) return `hgroup:${grp.gid}:${grp.day}`;
  for (const b of buttons ?? []) {
    const h = /^habit:(\d+):(\d{4}-\d{2}-\d{2}):/.exec(b.data ?? "");
    if (h) return `habit:${h[1]}:${h[2]}${repeatSuffix(habitRepeat(buttons))}`;
    const t = /^trait:(\d+):/.exec(b.data ?? "");
    if (t) return `trait:${t[1]}`;
  }
  const plan = /^(?:📅 Сегодня|⏰ Пора|⏰ Через [^:]+):\s*(.+)$/.exec(String(text ?? "").split("\n")[0])?.[1]?.trim();
  return plan && !buttons?.length ? `plan:${plan}` : "";
}

/** Решено ли то, о чём письмо с этим ключом. Незнакомый ключ — нет. */
export async function copySettled(store: Store, u: Pick<User, "id" | "tz">, key: string, now = new Date()): Promise<boolean> {
  const g = /^hgroup:(\d+):(\d{4}-\d{2}-\d{2})$/.exec(key);
  if (g) {
    const owner = await store.user(u.id);
    return !owner || (await groupSettled(store, owner, Number(g[1]), g[2], now));
  }
  const h = /^habit:(\d+):(\d{4}-\d{2}-\d{2})(:r\d+)?$/.exec(key);
  if (h) return habitAnswered(store, [{ text: "", data: `habit:${h[1]}:${h[2]}:done${h[3] ?? ""}` }]);
  const t = /^trait:(\d+)$/.exec(key);
  if (t) {
    const row = await store.trait(Number(t[1]));
    return !row || row.user_id !== u.id || row.status !== "suggested";
  }
  if (key.startsWith("plan:")) {
    const line = key.slice(5);
    const today = dayKey(now, u.tz);
    const evs = await store.eventsBetween(u.id, addDays(today, -1), addDays(today, 14));
    return !evs.some((e) => e.time && eventLine(e) === line);
  }
  return false;
}
