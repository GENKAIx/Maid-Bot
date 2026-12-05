import { plural, shortDay } from "./format";

// Повтор и своё напоминание в листе плана на сайте (решение 66, 05.12.2026). Виды повтора — ровно те, что знает сервер
// (server/src/repeat.ts RepeatSpec) и окно «Повтор» виджета (desktop/renderer/clock.js openRepeat): каждые N дней, по дням
// недели раз в N недель, раз в N месяцев; без конца, N раз (вместе с первым) или до даты. Даты серии считаются так же, как на
// сервере (seriesDates), — лист показывает, когда будут следующие занятия.

export type RepeatSpec = { kind: "day" | "week" | "month"; every: number; days?: number[]; count?: number | null; until?: string | null };
export type RepeatForm = {
  kind: "none" | "day" | "week" | "month";
  every: number;
  /** Дни недели для «Неделя»: 0 — воскресенье … 6 — суббота (как на сервере). */
  days: number[];
  end: "never" | "count" | "until";
  count: number;
  until: string;
};

const wd = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const shift = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
/** Порядок дней в листе — с понедельника. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
export const WD_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];

/** Настройка с сервера (null — не повторяется) → поля листа; по умолчанию — «Неделя» в день плана, без конца. */
export function repeatFormOf(spec: RepeatSpec | null, date: string): RepeatForm {
  return {
    kind: spec?.kind ?? "none",
    every: spec?.every ?? 1,
    days: spec?.kind === "week" && spec.days?.length ? [...new Set(spec.days)] : [wd(date)],
    end: spec?.count ? "count" : spec?.until ? "until" : "never",
    count: spec?.count ?? 10,
    until: spec?.until ?? shift(date, 30),
  };
}

/** Поля листа → настройка для сервера (null — не повторять). */
export function specOfForm(r: RepeatForm): RepeatSpec | null {
  if (r.kind === "none") return null;
  return {
    kind: r.kind,
    every: r.every,
    ...(r.kind === "week" ? { days: [...r.days].sort((a, b) => a - b) } : {}),
    count: r.end === "count" ? r.count : null,
    until: r.end === "until" ? r.until : null,
  };
}

/** Повтор серии, как он выглядит с занятия date (start — начало сетки дат серии, GET /api/events/:id head.start). «N раз»
 *  считается вместе с первым занятием серии, а лист показывает «N раз вместе с этим» — остаток с этого занятия; иначе у копии
 *  лист показал бы даты после конца серии, а новый повтор с неё вышел бы за прежний конец. Последнее занятие — «до этого дня». */
export function specFrom(spec: RepeatSpec | null, start: string, date: string): RepeatSpec | null {
  if (!spec?.count || date <= start) return spec;
  const left = spec.count - 1 - seriesDates(start, spec, shift(date, -1)).length;
  return left >= 2 ? { ...spec, count: left } : { ...spec, count: null, until: date };
}

/** Одинаковый ли повтор (старые строки сервера вроде «weekly» приходят уже настройкой). */
export function sameSpec(a: RepeatSpec | null, b: RepeatSpec | null, date: string): boolean {
  const norm = (s: RepeatSpec | null) => s && JSON.stringify(specOfForm(repeatFormOf(s, date)));
  return norm(a) === norm(b);
}

/** Даты серии после start (без него) не дальше last — как seriesDates в server/src/repeat.ts. */
export function seriesDates(start: string, spec: RepeatSpec, last: string): string[] {
  const out: string[] = [];
  const end = spec.until && spec.until < last ? spec.until : last;
  const room = spec.count ? spec.count - 1 : Infinity;
  if (spec.kind === "month") {
    const [y0, m0, d0] = start.split("-").map(Number);
    for (let i = spec.every; out.length < room; i += spec.every) {
      const y = y0 + Math.floor((m0 - 1 + i) / 12);
      const m = ((m0 - 1 + i) % 12) + 1;
      const dd = Math.min(d0, new Date(Date.UTC(y, m, 0)).getUTCDate());
      const day = `${y}-${String(m).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
      if (day > end) break;
      out.push(day);
    }
    return out;
  }
  if (spec.kind === "day") {
    for (let day = shift(start, spec.every); day <= end && out.length < room; day = shift(day, spec.every)) out.push(day);
    return out;
  }
  const days = new Set(spec.days?.length ? spec.days : [wd(start)]);
  const monday = shift(start, -((wd(start) + 6) % 7));
  for (let day = shift(start, 1); day <= end && out.length < room; day = shift(day, 1)) {
    const week = Math.floor((Date.parse(day) - Date.parse(monday)) / (7 * 864e5));
    if (week % spec.every === 0 && days.has(wd(day))) out.push(day);
  }
  return out;
}

/** «каждый день», «по пн, ср», «по будням, раз в 2 недели», «каждый месяц, 5-го» — как в виджете (howOften). */
export function howOften(spec: RepeatSpec, day: string): string {
  if (spec.kind === "day") return spec.every === 1 ? "каждый день" : `каждые ${spec.every} ${plural(spec.every, "день", "дня", "дней")}`;
  if (spec.kind === "month") return `${spec.every === 1 ? "каждый месяц" : `раз в ${spec.every} ${plural(spec.every, "месяц", "месяца", "месяцев")}`}, ${Number(day.slice(8))}-го`;
  const d = [...new Set(spec.days?.length ? spec.days : [wd(day)])].sort((a, b) => WEEK_ORDER.indexOf(a) - WEEK_ORDER.indexOf(b));
  const set = d.join();
  const which = set === "1,2,3,4,5" ? "по будням" : set === "6,0" ? "по выходным" : d.length === 7 ? "каждый день" : `по ${d.map((x) => WD_SHORT[x]).join(", ")}`;
  return spec.every === 1 ? which : `${which}, раз в ${spec.every} ${plural(spec.every, "неделю", "недели", "недель")}`;
}

/** Строка итога под повтором: как часто, сколько и ближайшие даты. */
export function repeatSummary(r: RepeatForm, date: string, time = ""): { head: string; next: string } | null {
  const spec = specOfForm(r);
  if (!spec) return null;
  const next = seriesDates(date, spec, shift(date, 400));
  const total = spec.count || spec.until ? next.length + 1 : null;
  const long = total ? `${total} ${plural(total, "раз", "раза", "раз")}` : "без конца";
  return {
    head: `${howOften(spec, date)}${time ? ` в ${time}` : ""} · ${long}`,
    next: next.length ? `Дальше: ${next.slice(0, 5).map((d) => `${WD_SHORT[wd(d)]} ${shortDay(d)}`).join(", ")}${next.length > 5 ? "…" : ""}` : "",
  };
}

/** Что мешает сохранить повтор — словами; null — можно. */
export function repeatProblem(r: RepeatForm, date: string): string | null {
  const spec = specOfForm(r);
  if (!spec) return null;
  if (!Number.isInteger(r.every) || r.every < 1 || r.every > 12) return "Повтор: каждые 1–12";
  if (r.kind === "week" && !r.days.length) return "Повтор: выберите дни недели";
  if (r.end === "count" && (!Number.isInteger(r.count) || r.count < 2 || r.count > 100)) return "Повтор: от 2 до 100 раз";
  if (r.end === "until" && !/^\d{4}-\d{2}-\d{2}$/.test(r.until)) return "Повтор: до какого дня?";
  if (r.end === "until" && r.until <= date) return "Повтор: последний день — позже первого";
  if (!seriesDates(date, spec, shift(date, 400)).length) return "Повторов не будет — поменяйте дни или срок";
  return null;
}

// --- своё напоминание (events.remind): '' — по общей настройке, «off» — не напоминать, иначе «day» и минуты через запятую ---

/** Варианты в листе — те же слова, что в «Когда напоминать о событиях» (MaidSettings.tsx), и «За день», «За 15 мин» из макета. */
export const REMIND_CHOICES: [string, string][] = [["day", "В начале дня"], ["1440", "За день"], ["60", "За час"], ["15", "За 15 мин"], ["0", "В момент начала"]];

export function remindTokens(v: string): string[] {
  const t = v.trim();
  return !t || t === "off" ? [] : [...new Set(t.split(",").map((x) => x.trim()).filter((x) => x === "day" || /^\d+$/.test(x)))];
}
/** Хранимый порядок — как на сервере (remindText): «day», потом от раннего к позднему; пусто — «off». */
export function remindValue(tokens: string[]): string {
  const mins = tokens.filter((x) => x !== "day").map(Number).sort((a, b) => b - a);
  const out = [...(tokens.includes("day") ? ["day"] : []), ...mins.map(String)];
  return out.length ? out.join(",") : "off";
}
/** Нажали вариант: из «как в настройках» — только он; иначе добавить или убрать (убрали последний — «не напоминать»). */
export function remindFlip(v: string, t: string): string {
  const on = remindTokens(v);
  return remindValue(on.includes(t) ? on.filter((x) => x !== t) : [...on, t]);
}
export function remindName(t: string): string {
  const preset = REMIND_CHOICES.find(([k]) => k === t);
  if (preset) return preset[1];
  const min = Number(t);
  return min % 1440 === 0 ? `За ${min / 1440} дн.` : min < 60 ? `За ${min} мин` : min % 60 ? `За ${Math.floor(min / 60)} ч ${min % 60} мин` : `За ${min / 60} ч`;
}
