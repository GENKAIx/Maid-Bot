import { addDays, parts, shortDay, WEEKDAYS } from "../format";

// Локальный пример для настроек и показа в «Возможностях». В зачёт дня входят только rows.
export const GROUP_HOLD_MS = 800;
export interface DemoGroup {
  icon?: string;
  t: string; color: number; at: string; open: boolean; laterOpen: boolean; streak: number;
  rows: { t: string; at?: string; done?: boolean }[];
  later: { t: string; at?: string; when: string }[];
  celebrating: boolean;
}

// В настройках сегодня — текущая дата, в «Возможностях» — дата на часах примера.
function dayAfterTomorrow(today = "2026-12-07") {
  const day = addDays(today, 2);
  return `${WEEKDAYS[(parts(day).date.getDay() + 6) % 7]}, ${shortDay(day)}`;
}

export function otherHabits(today?: string): DemoGroup["later"] {
  return [{ t: "Плавание", when: "Завтра", at: "20:00" }, { t: "Пылесосить", when: dayAfterTomorrow(today) }];
}

export function exampleGroup(today?: string): DemoGroup {
  return {
    t: "Вечер", color: 3, at: "21:30", open: false, laterOpen: false, streak: 5, celebrating: false,
    rows: [{ t: "Растяжка", at: "21:30", done: true }, { t: "Дневник", at: "21:40" }, { t: "План на завтра" }],
    later: [{ t: "Маска для лица", at: "21:45", when: "Завтра" }, { t: "Пилинг", when: dayAfterTomorrow(today) }],
  };
}

export type GroupAction = "fold" | "later" | "finish" | { mark: string };

export function changeGroup(g: DemoGroup, action: GroupAction): DemoGroup {
  if (action === "fold") return { ...g, open: !g.open, celebrating: false };
  if (action === "finish") return g.celebrating ? { ...g, open: false, celebrating: false } : g;
  if (!g.open) return g;
  if (action === "later") return { ...g, laterOpen: !g.laterOpen, celebrating: false };
  if (!g.rows.some((h) => h.t === action.mark)) return g;
  const rows = g.rows.map((h) => h.t === action.mark ? { ...h, done: !h.done } : h);
  const complete = rows.every((h) => h.done);
  const streak = g.streak + Number(complete) - Number(g.rows.every((h) => h.done));
  return { ...g, rows, streak, celebrating: complete };
}
