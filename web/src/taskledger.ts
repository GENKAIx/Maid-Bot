import { addDays, shortDay } from "./format";

export interface Entry {
  kind: "plan" | "task";
  id: number;
  title: string;
  group_id: number | null;
  due: string | null;
  time: string | null;
  end_time: string | null;
  status: "done" | "active" | "open";
  done_at: string | null;
  done_day: string | null;
}
export type Ledger = { today: string; rows: Entry[] };
export type View = "open" | "late" | "done";
export const entryKey = (r: Entry) => r.kind + r.id;
export function urgency(day: string | null, today: string) {
  if (!day || day > addDays(today, 1)) return "";
  return day >= today ? "near" : day === addDays(today, -1) ? "yesterday" : "late";
}
export function dateLabel(day: string, today: string) {
  if (day === today) return "Сегодня";
  if (day === addDays(today, -1)) return "Вчера";
  if (day === addDays(today, 1)) return "Завтра";
  return shortDay(day) + (day.slice(0, 4) === today.slice(0, 4) ? "" : " " + day.slice(0, 4));
}
export function ledgerRows({ today, rows }: Ledger, view: View, group: string, kind: string, text: string) {
  const norm = (v: string) => v.trim().toLowerCase().replaceAll("ё", "е");
  const needle = norm(text);
  const counts = { open: 0, late: 0, done: 0 };
  const sections = new Map<string, Entry[]>();
  for (const r of rows) {
    const done = r.status === "done", late = !done && r.due && r.due < today;
    counts[done ? "done" : "open"]++;
    if (late) counts.late++;
    if ((view === "done") !== done || (view === "late" && !late)) continue;
    if ((kind && kind !== r.kind) || (group && String(r.group_id ?? 0) !== group) || !norm(r.title).includes(needle)) continue;
    const key = done ? "done" : urgency(r.due, today);
    if (!sections.has(key)) sections.set(key, []);
    sections.get(key)!.push(r);
  }
  for (const [key, list] of sections) list.sort((a,b) => {
    if (key === "done") return (b.done_day ?? "").localeCompare(a.done_day ?? "") || b.id - a.id;
    const order = (a.due ?? "z").localeCompare(b.due ?? "z");
    return (key === "late" ? -order : order) || (a.time ?? "z").localeCompare(b.time ?? "z") || b.id - a.id;
  });
  return { sections, counts };
}

export function changeEntry(r: Entry, action: "done" | "move" | "restore", date?: string, time?: string) {
  const plan = r.kind === "plan", done = r.status === "done";
  const guard = plan ? { ...(done ? { if_done: true } : { if_active: true }),
    if_slot: { date_iso: r.due, time: r.time, end_time: r.end_time } } : { if_status: r.status, if_due: r.due };
  const update = action === "restore" ? { status: plan ? "active" : "open" }
    : action === "done" ? { status: "done", done_day: date }
    : plan ? { date, ...(time && time !== r.time ? { time } : {}) } : { due_date: date };
  return { path: "/api/" + (plan ? "events/" : "tasks/") + r.id, body: { ...guard, if_stamp: r.done_at, ...update } };
}
