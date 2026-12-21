// Группы привычек на сайте (шаг схемы 60; ревью docs/review/ревью-группы-привычек-2026-12-06.html, модель «В · Набор»):
// форма листа «Группа» и тело запроса «только отличия», подписи строк («по будням · 7–10 · одно письмо в 7:30 · достаточно
// 3 из 4»), текст «Так напишет Рина», порядок «выше / ниже», порог «достаточно N», раскладка привычек по группам.
// Без React; счёт дня и серию считает сервер (GroupView) — здесь только слова и форма. Проверка — web/test/habit-group.test.ts.
import { MONTHS_GEN, plural } from "./format";
import { everyText } from "./habitpanel";
import type { HabitGroup, HabitGroupCell } from "./types";

export const GROUP_TITLE_MAX = 40;
export const GROUP_MAX = 20;
export const GROUP_MAX_HABITS = 12;
/** Имена цветов группы: 0 — «Без цвета», 1..5 — токены --hgrp-1..5 (styles.css). */
export const GROUP_COLOR_NAMES = ["Без цвета", "Золотой", "Бирюзовый", "Сиреневый", "Розовый", "Зелёный"];
/** Цвет группы для стиля (переменная --gc у строки); без цвета — undefined (серая точка, зелёные клетки). */
export const groupColor = (color?: number | null): string | undefined => (color && color >= 1 && color <= 5 ? `var(--hgrp-${color})` : undefined);

const WD = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"];
const isTime = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const isDay = (d: string) => /^\d{4}-\d\d-\d\d$/.test(d);

/** «07:30» → «7:30». */
export const shortTime = (t: string) => t.replace(/^0/, "");
/** Час окна: «07:00» → «7», «07:30» → «7:30». */
const winTime = (t: string) => shortTime(t).replace(/:00$/, "");
/** Дни недели словами: «каждый день», «по будням», «по выходным», «пн ср пт». */
export function daysWords(days: string): string {
  const d = [...new Set(days.split("").filter((c) => c >= "1" && c <= "7"))].sort().join("");
  if (!d || d === "1234567") return "каждый день";
  if (d === "12345") return "по будням";
  if (d === "67") return "по выходным";
  return d.split("").map((c) => WD[Number(c) - 1]).join(" ");
}
/** «20 декабря». */
export const dayWords = (day: string) => `${Number(day.slice(8, 10))} ${MONTHS_GEN[Number(day.slice(5, 7)) - 1]}`;

// ── форма листа «Группа» ──

export interface GroupForm {
  icon?: string;
  title: string;
  color: number;
  show: "row" | "open";
  remind: "together" | "each" | "off";
  /** «Во сколько» письма; пусто — общее время вопросов из «Настроек». */
  time: string;
  /** Окно времени: выключено — на сервер уходят пустые win_from и win_to. */
  winOn: boolean;
  winFrom: string;
  winTo: string;
  late: boolean;
  /** Дни недели «12345». */
  days: string;
  /** Порог: 0 — «сделаны все», N — «достаточно N». */
  need: number;
  streakOn: boolean;
}
type GroupFields = Pick<HabitGroup, "title" | "icon" | "color" | "show" | "remind" | "time" | "win_from" | "win_to" | "late" | "days" | "need" | "streak_on">;

/** Новая группа: напоминания по отдельности, строкой, все дни, сделаны все, серия и вечерний вопрос включены, без цвета. */
export const blankGroup = (): GroupForm => ({
  title: "", color: 0, show: "row", remind: "each", time: "", winOn: false, winFrom: "12:00", winTo: "14:00", late: true, days: "1234567", need: 0, streakOn: true,
});
export function groupFormOf(g: GroupFields): GroupForm {
  const winOn = Boolean(g.win_from && g.win_to);
  return {
    title: g.title, color: g.color, show: g.show, remind: g.remind, time: g.time, winOn, winFrom: winOn ? g.win_from : "12:00", winTo: winOn ? g.win_to : "14:00",
    late: g.late, days: g.days, need: g.need, streakOn: g.streak_on, icon: g.icon ?? "folder",
  };
}
/** Что не так с формой — первая беда словами; всё хорошо — null. */
export function groupProblem(f: GroupForm): string | null {
  if (!f.title.trim()) return "Как назвать группу?";
  if (f.title.trim().length > GROUP_TITLE_MAX) return `Название — не длиннее ${GROUP_TITLE_MAX} знаков`;
  if (!/^[1-7]+$/.test(f.days)) return "Выберите хотя бы один день";
  if (f.remind === "together" && f.time && !isTime(f.time)) return "Время письма — ЧЧ:ММ";
  if (f.winOn && (!isTime(f.winFrom) || !isTime(f.winTo))) return "Окно времени — с ЧЧ:ММ до ЧЧ:ММ";
  if (f.winOn && f.winFrom >= f.winTo) return "Окно времени: начало раньше конца, через полночь нельзя";
  return null;
}
/** Тело запроса. Новая (POST /api/habit-groups) — всё и habits (кого положить сразу, по порядку); правка
 *  (POST /api/habit-groups/:id) — только отличия от was (пусто — нечего сохранять). */
export function groupBody(f: GroupForm, was?: GroupForm, habits?: number[]): Record<string, unknown> {
  const all: Record<string, unknown> = {
    title: f.title.trim(), color: f.color, show: f.show, remind: f.remind, time: f.time, win_from: f.winOn ? f.winFrom : "", win_to: f.winOn ? f.winTo : "",
    late: f.late, days: [...new Set(f.days.split(""))].sort().join(""), need: f.need, streak_on: f.streakOn,
  };
  if (!was) return { ...all, ...(f.icon && f.icon !== "folder" ? { icon: f.icon } : {}), ...(habits?.length ? { habits } : {}) };
  const old = groupBody(was);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(all)) if (v !== old[k]) out[k] = v;
  if ((f.icon ?? "folder") !== (was.icon ?? "folder")) Object.assign(out, { icon: f.icon ?? "folder", if_icon: was.icon ?? "folder" });
  // Окно меняют целиком: сервер сверяет «начало раньше конца» по обоим полям.
  if ("win_from" in out || "win_to" in out) Object.assign(out, { win_from: all.win_from, win_to: all.win_to });
  return out;
}

// ── порог «Группа засчитана, когда» ──

/** Действующий порог при m привычках: N от 1 до m − 1; 0 — «сделаны все» (и когда N не меньше m). */
export const needOf = (need: number, m: number) => (need > 0 && need < m ? need : 0);
/** «Достаточно» выбрали впервые — на одну меньше, чем привычек; меньше двух привычек — порога нет. */
export const needDefault = (m: number) => (m >= 2 ? m - 1 : 0);
/** Шаг «− N +»: в пределах 1..m − 1. */
export const needStep = (need: number, d: 1 | -1, m: number) => Math.max(1, Math.min(m - 1, (needOf(need, m) || needDefault(m)) + d));

// ── порядок «выше / ниже» ──

/** Сдвинуть id на одно место вверх (−1) или вниз (1); двигать некуда — null. */
export function moveId(ids: number[], id: number, dir: -1 | 1): number[] | null {
  const i = ids.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return null;
  const out = [...ids];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

// ── подписи ──

/** Строка под заголовком листа: «по будням · 7–10 · одно письмо в 7:30 · достаточно 3 из 4 · на паузе».
 *  m — сколько привычек в группе; first — общее время вопросов (когда своё время письма не задано). */
export function groupSum(f: Pick<GroupForm, "days" | "winOn" | "winFrom" | "winTo" | "remind" | "time" | "need">, m: number, o: { first?: string; paused?: boolean } = {}): string {
  const sum = [daysWords(f.days)];
  if (f.winOn && isTime(f.winFrom) && isTime(f.winTo)) sum.push(`${winTime(f.winFrom)}–${winTime(f.winTo)}`);
  const at = f.time || o.first || "";
  sum.push(f.remind === "together" ? `одно письмо${at ? ` в ${shortTime(at)}` : ""}` : f.remind === "each" ? "вопросы по отдельности" : "без напоминаний");
  const need = needOf(f.need, m);
  if (need) sum.push(`достаточно ${need} из ${m}`);
  if (o.paused) sum.push("на паузе");
  return sum.join(" · ");
}
/** Название в перечислении письма — со строчной («Вода» → «вода»); сокращения и латиница — как есть (как на сервере). */
const inList = (title: string) => (/^[А-ЯЁ](?:[а-яё\s]|$)/.test(title) ? title[0].toLowerCase() + title.slice(1) : title);
/** «Так напишет Рина» — первое письмо группы (server/src/groupletter.ts groupLetterText): «🔁 Утро — 4 привычки: вода, зарядка,
 *  витамины, план дня. Достаточно 3 из 4. (серия 12 🔥)». names — привычки, которых спросит письмо; total — сколько привычек
 *  в группе в этот день (счёт порога); порог и серия — только когда есть (серия — от двух дней). */
export function letterText(title: string, names: string[], o: { need?: number; total?: number; streak?: number } = {}): string {
  const n = names.length;
  if (!n) return "В группе пока нет привычек.";
  const total = o.total ?? n, need = needOf(o.need ?? 0, total);
  return `🔁 ${title.trim() || "Без названия"} — ${n} ${plural(n, "привычка", "привычки", "привычек")}: ${names.map(inList).join(", ")}.` +
    (need ? ` Достаточно ${need} из ${total}.` : "") + ((o.streak ?? 0) >= 2 ? ` (серия ${o.streak} 🔥)` : "");
}
/** Подпись паузы: «на паузе до 20 декабря»; «пока не верну» — просто «на паузе». */
export const pauseWords = (until: string | null) => (until && isDay(until) ? `на паузе до ${dayWords(until)}` : "на паузе");
/** Подпись строки группы в сетке: «сегодня 2 из 4 · серия 12 · по будням», «сегодня не её день · …», «на паузе до 20 декабря»,
 *  «пусто». */
export function groupSub(g: Pick<HabitGroup, "paused" | "paused_until" | "members" | "due" | "done" | "total" | "streak_on" | "streak" | "days">): string {
  const sub: string[] = [];
  if (g.paused) sub.push(pauseWords(g.paused_until));
  else if (!g.members.length) sub.push("пусто");
  else if (g.due) sub.push(`сегодня ${g.done} из ${g.total}`);
  else sub.push("сегодня не её день");
  if (g.streak_on && g.streak > 0 && g.members.length) sub.push(`серия ${g.streak}`);
  if (!g.paused) sub.push(daysWords(g.days));
  return sub.join(" · ");
}
/** Подпись привычки в группе: «свои дни: пн ср пт», своё время «7:40» (и время вопроса, когда группа спрашивает по
 *  отдельности), иначе — «как у группы». */
export function memberSub(h: { week?: string; every?: number; times: string[]; quiet?: number; own_days?: number; own_remind?: number }, g?: Pick<HabitGroup, "remind">): string {
  const sub: string[] = [];
  if (Number(h.own_days ?? 1)) sub.push(`свои дни: ${(h.every ?? 1) > 1 ? everyText(h.every!) : daysWords(h.week ?? "1234567")}`);
  if (Number(h.own_remind ?? 1)) {
    if (h.quiet) sub.push("без напоминаний");
    else if (h.times.length) sub.push(h.times.map(shortTime).join(", "));
  } else if (g?.remind === "each" && h.times.length && !h.quiet) sub.push(h.times.map(shortTime).join(", "));
  return sub.length ? sub.join(" · ") : "как у группы";
}
/** Что действует у привычки «как у группы» — серым в листе привычки: дни группы. */
export const groupDaysHint = (g: Pick<HabitGroup, "days">) => daysWords(g.days);
/** …и напоминания группы: «одним письмом в 7:30», «по отдельности, в своё время», «без напоминаний». */
export function groupRemindHint(g: Pick<HabitGroup, "remind" | "time">, first: string): string {
  if (g.remind === "off") return "без напоминаний";
  if (g.remind === "each") return "по отдельности, в своё время";
  return `одним письмом в ${shortTime(g.time || first)}`;
}
/** Счёт группы за сегодня: «2/4»; есть порог и он ещё не набран — «2/4 · достаточно 3». */
export function groupCountText(g: Pick<HabitGroup, "done" | "total" | "need_today" | "closed">): string {
  return `${g.done}/${g.total}${g.need_today < g.total && !g.closed ? ` · достаточно ${g.need_today}` : ""}`;
}
/** Итог строки группы в сетке: сколько дней группа засчитана из её дней до сегодня. */
export function groupTally(cells: HabitGroupCell[], today: string): { done: number; due: number } {
  let done = 0, due = 0;
  for (const c of cells) {
    if (c.day > today || c.state === "rest") continue;
    due++;
    if (c.state === "done") done++;
  }
  return { done, due };
}
/** Подсказка клетки группы: «2 из 4», «засчитана: 3 из 4», «не её день». */
export function groupCellTitle(c: HabitGroupCell): string {
  if (c.state === "rest") return "не её день";
  return c.state === "done" ? `засчитана: ${c.done} из ${c.total}` : `${c.done} из ${c.total}`;
}

// ── раскладка ──

/** Привычки по группам: группы по порядку сервера, внутри — по members (порядок человека); остальные — «Без группы».
 *  Привычка с group_id удалённой группы — тоже без группы. */
export function splitByGroup<H extends { id: number }, G extends Pick<HabitGroup, "id" | "members">>(habits: H[], groups: G[]): { groups: { g: G; rows: H[] }[]; free: H[] } {
  const byId = new Map(habits.map((h) => [h.id, h] as const));
  const used = new Set<number>();
  const out = groups.map((g) => {
    const rows = g.members.map((id) => byId.get(id)).filter((h): h is H => h !== undefined && !used.has(h.id));
    for (const h of rows) used.add(h.id);
    return { g, rows };
  });
  return { groups: out, free: habits.filter((h) => !used.has(h.id)) };
}
/** Группа из адреса «?g=7» (виджет: «Изменить…» у строки группы) — какую открыть; нет или мусор — null. */
export function groupFromSearch(search: string): number | null {
  const m = /^\d{1,9}$/.exec(new URLSearchParams(search).get("g") ?? "");
  return m ? Number(m[0]) : null;
}

// ── свёрнутые группы (помнит браузер) ──

export const FOLD_KEY = "maid.habitGroupsFold";
/** То же для «Сегодня → Каждый день»: там группы сворачиваются отдельно от сетки. */
export const TODAY_FOLD_KEY = "maid.todayGroupsFold";
/** Свёрнутые группы из хранилища: «3,7» → {3, 7}; мусор — пусто. */
export function parseFold(raw: string | null | undefined): Set<number> {
  return new Set((raw ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0));
}
export const foldText = (fold: Set<number>) => [...fold].sort((a, b) => a - b).join(",");
export function toggleFold(fold: Set<number>, id: number): Set<number> {
  const out = new Set(fold);
  if (!out.delete(id)) out.add(id);
  return out;
}
export const readFold = (key = FOLD_KEY): Set<number> => { try { return parseFold(localStorage.getItem(key)); } catch { return new Set(); } };
export const saveFold = (fold: Set<number>, key = FOLD_KEY) => { try { localStorage.setItem(key, foldText(fold)); } catch { /* браузер не даёт хранить — не страшно */ } };

// ── пауза ──

/** Тело «поставить на паузу»: до дня возврата (позже сегодняшнего) или «пока не верну» (null). Плохая дата — null. */
export function pauseBody(until: string | null, today: string): { pause: { until: string | null } } | null {
  if (until === null) return { pause: { until: null } };
  return isDay(until) && until > today ? { pause: { until } } : null;
}
/** Плашки листа — дословно из макета. */
export const pausedNote = (title: string, until: string | null) => `Группа «${title}» ${until ? `на паузе до ${dayWords(until)}` : "на паузе"}.`;
export const resumedNote = (title: string) => `Группа «${title}» снова в расписании.`;
export const deletedNote = (title: string) => `Группа «${title}» — в корзине, привычки на месте`;
export const joinedNote = (habit: string, title: string) => `«${habit}» — в группе «${title}»`;
export const leftNote = (habit: string) => `«${habit}» — без группы, дни и время остались`;
