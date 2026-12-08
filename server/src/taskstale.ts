import type { TaskRow } from "./db.ts";
import { dayKey, daysBetween } from "./time.ts";

// Уборка списка (решение 87, вариант А ревью docs/review/ревью-свайп-и-новые-функции-виджета-2026-12-08.html): отбор давних
// открытых задач для колоды виджета. Только чистые функции, без базы: GET /api/tasks/stale (api/tasks.ts) и /api/today.stale_n
// (api/today.ts) считают одним правилом. Строку возраста и цвет виджет собирает сам по сегодняшнему дню (renderer/uborka.js
// ubAge) — после полуночи текст новый, а порядок колоды посреди захода не меняется.
//
// Давняя задача — открытая, добавлена не меньше add дней назад и не оставлена («Оставить», kept_at) за keptDays дней, и:
//  - срок прошёл over дней назад и раньше (over) — свежую просрочку 1–6 дней разбирает ⏰;
//  - срока нет (old);
//  - срок дальше farDue дней, а добавлена больше farAge дней назад (far).
// Порядок (решение владельца 08.12.2026, «в первую очередь разбираем самые давние задачи»): красные, жёлтые, обычные по
// порогам AGE_LIM, внутри — по числу дней от больших к меньшим, при равенстве — по id. Важность на порядок не влияет.

export const STALE = { over: 7, add: 14, farDue: 30, farAge: 60, keptDays: 30, batch: 10, entryMin: 5 } as const;
/** Пороги цвета строки возраста: [жёлтый с, красный с] дней. over — «Просрочена на …» (дни от срока), add — «Добавлена … назад». */
export const AGE_LIM = { over: [14, 30], add: [30, 60] } as const;

export interface StaleCard {
  id: number;
  title: string;
  due_date: string | null;
  /** День добавления в поясе человека — от него виджет считает «Добавлена … назад». */
  added_day: string;
  why: "over" | "old" | "far";
  /** Что показывает строка: over — дни от срока, add — дни от добавления. */
  hang: "over" | "add";
  hang_days: number;
  level: "old" | "mid" | "";
}

const LVL_RANK = { old: 0, mid: 1, "": 2 } as const;
const DAY_MS = 86_400_000;

/** Цвет строки возраста по порогам AGE_LIM: old — красный, mid — жёлтый, "" — обычный. */
export function ageLevel(hang: "over" | "add", days: number): "old" | "mid" | "" {
  const [mid, old] = AGE_LIM[hang];
  return days >= old ? "old" : days >= mid ? "mid" : "";
}

/** Давние задачи для уборки, уже в порядке колоды. today — день человека (ГГГГ-ММ-ДД), tz — его пояс. */
export function staleOf(tasks: TaskRow[], today: string, tz: string, now = new Date()): StaleCard[] {
  const keptFrom = now.getTime() - STALE.keptDays * DAY_MS;
  const out: StaleCard[] = [];
  for (const t of tasks) {
    if (t.status !== "open") continue;
    if (t.kept_at) {
      const k = Date.parse(t.kept_at);
      if (Number.isFinite(k) && k >= keptFrom) continue;
    }
    const at = new Date(t.created_at);
    if (Number.isNaN(at.getTime())) continue;
    const added = dayKey(at, tz);
    const age = daysBetween(added, today);
    if (age < STALE.add) continue;
    let why: StaleCard["why"];
    if (t.due_date) {
      const od = daysBetween(t.due_date, today);
      if (od >= STALE.over) why = "over";
      else if (-od > STALE.farDue && age > STALE.farAge) why = "far";
      else continue;
    } else why = "old";
    const overdue = t.due_date !== null && t.due_date < today;
    const hang = overdue ? "over" : "add";
    const days = overdue ? daysBetween(t.due_date!, today) : age;
    out.push({ id: t.id, title: t.title, due_date: t.due_date, added_day: added, why, hang, hang_days: days, level: ageLevel(hang, days) });
  }
  return out.sort((a, b) => LVL_RANK[a.level] - LVL_RANK[b.level] || b.hang_days - a.hang_days || a.id - b.id);
}
