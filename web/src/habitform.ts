// Окно «Изменить привычку» и «+ Привычка» (03.12.2026, решение 61): состояние формы и тело запроса — без React,
// проверка — web/test/habit-form.test.ts. Сервер: POST /api/habits (новая), POST /api/habits/:id (правка; шлём только изменённое).

export type HabitFormMode = "week" | "cycle";
export interface HabitForm {
  title: string;
  mode: HabitFormMode;
  /** Дни недели «135» (1 — пн … 7 — вс). */
  days: string;
  /** Цикл: раз в сколько дней, строкой из поля (2 — через день). */
  every: string;
  start: string;
  /** Срок «до …»; пусто — без срока. */
  end: string;
  /** Время напоминаний; remind false — без напоминаний (quiet). Пустой список при remind — общее время из «Настроек». */
  remind: boolean;
  times: string[];
  perDay: string;
}

export interface HabitSource {
  title: string;
  week?: string;
  every?: number;
  start_date: string;
  end_date: string | null;
  times: string[];
  quiet?: number;
  per_day?: number;
}

export const blankForm = (today: string): HabitForm => ({
  title: "", mode: "week", days: "1234567", every: "2", start: today, end: "", remind: true, times: [], perDay: "1",
});

export function formOf(h: HabitSource): HabitForm {
  const every = h.every ?? 1;
  return {
    title: h.title,
    mode: every > 1 ? "cycle" : "week",
    days: every > 1 ? "1234567" : h.week ?? "1234567",
    every: String(every > 1 ? every : 2),
    start: h.start_date,
    end: h.end_date ?? "",
    remind: !h.quiet,
    times: [...h.times],
    perDay: String(h.per_day ?? 1),
  };
}

/** Нажали день недели: включить или убрать; последний день не убирается (привычка без дней — не привычка). */
export function toggleDay(days: string, d: number): string {
  const has = days.includes(String(d));
  if (has && days.length === 1) return days;
  const next = has ? days.replace(String(d), "") : days + d;
  return [...next].sort().join("");
}

const isTime = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const intIn = (s: string, lo: number, hi: number) => {
  const n = Number(s);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : null;
};

/** Что не так с формой — первая беда словами; всё хорошо — null. */
export function formProblem(f: HabitForm): string | null {
  if (!f.title.trim()) return "Как назвать привычку?";
  if (f.mode === "cycle" && intIn(f.every, 2, 30) === null) return "Цикл — от 2 до 30 дней";
  if (f.mode === "week" && !/^[1-7]+$/.test(f.days)) return "Выберите хотя бы один день";
  if (!/^\d{4}-\d\d-\d\d$/.test(f.start)) return "С какого дня начать?";
  if (f.end && f.end < f.start) return "Срок раньше начала";
  if (intIn(f.perDay, 1, 12) === null) return "Раз в день — от 1 до 12";
  if (f.remind && f.times.some((t) => !isTime(t))) return "Время напоминания — ЧЧ:ММ";
  return null;
}

/** Тело запроса. Новая — всё; правка — только отличия от was (пусто — нечего сохранять). */
export function formBody(f: HabitForm, was?: HabitForm): Record<string, unknown> {
  const every = f.mode === "cycle" ? intIn(f.every, 2, 30) ?? 2 : 1;
  const times = [...new Set(f.remind ? f.times.filter(isTime) : [])].sort();
  const all: Record<string, unknown> = {
    title: f.title.trim(), every, ...(every === 1 ? { days: f.days } : {}), start_date: f.start, end_date: f.end || null,
    times, quiet: !f.remind, per_day: intIn(f.perDay, 1, 12) ?? 1,
  };
  if (!was) return all;
  const old = formBody(was);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(all)) if (JSON.stringify(v) !== JSON.stringify(old[k])) out[k] = v;
  // Расписание меняют целиком: сменили дни при том же цикле 1 — шлём и every, чтобы сервер не гадал.
  if ("days" in out || "every" in out) Object.assign(out, { every, ...(every === 1 ? { days: f.days } : {}) });
  return out;
}

/** «через день», «каждые 3 дня» — подсказка у поля цикла. */
export function everyHint(s: string): string {
  const n = intIn(s, 2, 30);
  if (n === null) return "";
  if (n === 2) return "через день";
  const t = n % 100 >= 11 && n % 100 <= 14 ? "дней" : n % 10 === 1 ? "день" : n % 10 >= 2 && n % 10 <= 4 ? "дня" : "дней";
  return `${t === "день" ? "каждый" : "каждые"} ${n} ${t}`;
}
