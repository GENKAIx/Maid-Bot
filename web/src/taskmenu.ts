import { addDays, humanDay } from "./format";

// Меню задачи на сайте (Планы → Неделя, щелчок по плашке срока; 06.12.2026, владелец: «дай выбор, как в виджете»). Пункты и их
// порядок — как ПКМ по задаче в виджете (desktop/renderer/clock.js openTaskMenu). Логика без React — тут, вид — TaskMenu.tsx.

export type TaskAct = "repeat" | "time" | "move" | "group" | "copy" | "rename" | "done" | "delete";

/** Пункты меню по порядку; null — черта между группами (как <hr> в виджете). «Сделано» — не в списке, а крупной кнопкой
 *  в самом верху меню (07.12.2026, владелец: отметить выполнение — первым делом). */
export const TASK_MENU: ({ act: TaskAct; text: string } | null)[] = [
  { act: "repeat", text: "🔁 Создать серию планов…" },
  null,
  { act: "time", text: "🕒 Задать время" },
  { act: "move", text: "↪ Перенести…" },
  { act: "group", text: "Перенести в группу" },
  { act: "copy", text: "⧉ Копия на завтра" },
  { act: "rename", text: "✎ Переименовать" },
  { act: "delete", text: "× Удалить задачу" },
];

/** «Копия на завтра»: день после срока; просроченную (и без срока) — на завтра от сегодня, как в виджете. */
export const copyDay = (due: string | null, today: string) => addDays(due && due >= today ? due : today, 1);

/** Время из полей «Начало»/«Конец»: ошибка словами или то, что отправить в POST /api/tasks/:id/plan. */
export function timeOf(start: string, end: string): { error: string } | { time: string; end_time: string | null } {
  if (!start) return { error: "Укажите время начала" };
  if (end && end <= start) return { error: "Конец должен быть позже начала" };
  return { time: start, end_time: end || null };
}

/** Итоги действий — плашкой, как в виджете. */
export const taskSaid = {
  moved: (title: string, day: string) => `Задача «${title}» перенесена на ${humanDay(day).split(",")[0]}`,
  copied: (title: string, day: string) => `Копия «${title}» — на ${humanDay(day).split(",")[0]}`,
  copyDupe: (title: string, day: string) => `На ${humanDay(day).split(",")[0]} «${title}» уже есть`,
  renamed: (title: string) => `Задача переименована: «${title}»`,
  deleted: (title: string) => `Задача «${title}» удалена`,
  timed: (title: string, time: string) => `«${title}» теперь план на ${time}`,
};
