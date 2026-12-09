import assert from "node:assert/strict";
import { test } from "node:test";
import { blankForm, formBody, formOf, formProblem, pickGroup, toggleDay, type FormGroup, type HabitForm, type HabitSource } from "../src/habitform.ts";

// Модельная проверка поля «Группа» в листе привычки (шаг 60): тысячи случайных путей по листу — щелчки по чипам групп и
// «Без группы», правки дней, цикла, времени, галки «Напоминать», сегментов «Как у группы · Свои» — и для каждого шага сверка
// с маленькой моделью сервера. Случайность своя (LCG с постоянным зерном, без Math.random): прогон всегда один и тот же.
// Что проверяется после КАЖДОГО шага (человек может нажать «Сохранить» в любой момент):
//   1. тело запроса допустимо для сервера (нет own_days:false вместе с days / every и т. п.);
//   2. то, что лист ПОКАЗЫВАЕТ как действующие дни и напоминания, равно тому, что действует на сервере после POST тела;
//   3. последнее слово — за более поздним действием человека: дни (время), которые он выставил и после этого сам не вернул
//      «Как у группы», действуют на сервере, куда бы он потом ни щёлкал;
//   4. путь из одних щелчков по чипам, вернувшийся в исходную группу, — форма как при открытии и тело {};
//   5. путь из одних щелчков по чипам, ушедший в другую группу, — свои столбцы привычки в базе (дни, время, «без напоминаний»),
//      которых человек не трогал, такие же, как после голого POST {group_id} (сервер: joinGroup / leaveGroup).
// Модель сервера повторяет server/src/api/habits.ts (POST /api/habits и /api/habits/:id, habitPlanPatch),
// server/src/habitgroups.ts (joinGroup, leaveGroup, ungroupPatch) и server/src/db.ts (habitEffective, Store.updateHabit).
// «Считать от» (every_from) модель не ведёт: на действующие дни недели и шаг цикла он не влияет.

// ── случайность ──

function lcg(seed: number) {
  let s = seed >>> 0;
  const next = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0);
  /** Целое 0..n-1 (старшие биты: младшие у LCG короткопериодны). */
  const int = (n: number) => Math.floor((next() / 4294967296) * n);
  return { int, pick: <T>(xs: readonly T[]): T => xs[int(xs.length)] };
}

// ── модель сервера ──

type Remind = "together" | "each" | "off";
interface Grp extends FormGroup { remind: Remind }
/** Строка habits, как в базе: свои столбцы и оба признака. */
interface Row { group: number | null; ownDays: boolean; ownRemind: boolean; days: string; every: number; times: string[]; quiet: boolean }
interface Eff { days: string; every: number; times: string[]; quiet: boolean }
type Body = Record<string, unknown>;

const GROUPS: Grp[] = [
  { id: 7, days: "12345", remind: "together", time: "07:30" },
  { id: 8, days: "67", remind: "each", time: "" },
  { id: 9, days: "135", remind: "off", time: "" },
  { id: 10, days: "1234567", remind: "together", time: "" },
  { id: 11, days: "12345", remind: "each", time: "" },
];
const grp = (id: number | null) => (id === null ? null : GROUPS.find((g) => g.id === id) ?? null);
const sortDays = (d: string) => [...new Set(d.split(""))].sort().join("");
const sortTimes = (t: string[]) => [...new Set(t)].sort();

/** db.ts habitEffective: что действует у строки (все группы модели живые). */
function effective(r: Row): Eff {
  const g = grp(r.group);
  const e: Eff = { days: r.days, every: r.every, times: [...r.times], quiet: r.quiet };
  if (!g) return e;
  if (!r.ownDays) { e.days = g.days; e.every = 1; }
  if (!r.ownRemind) {
    if (g.remind === "together") { e.times = g.time ? [g.time] : []; e.quiet = false; }
    else if (g.remind === "off") e.quiet = true;
  }
  return e;
}

/** Store.updateHabit без явных признаков: запись дней (времени) у привычки «как у группы» делает их «Свои», если пришло не то,
 *  что и так действует. */
function writeFields(r: Row, p: { days?: string; every?: number; times?: string[]; quiet?: boolean }): Row {
  const out = { ...r }, w = { ...p };
  const daysKeys = (["days", "every"] as const).filter((k) => w[k] !== undefined);
  const remKeys = (["times", "quiet"] as const).filter((k) => w[k] !== undefined);
  const g = grp(r.group);
  if (daysKeys.length && !r.ownDays && g) {
    const eff = { days: g.days, every: 1 };
    if (daysKeys.every((k) => w[k] === eff[k])) { delete w.days; delete w.every; }
    else { w.days ??= eff.days; w.every ??= eff.every; out.ownDays = true; }
  }
  if (remKeys.length && !r.ownRemind && g) {
    const e = effective(r);
    const sameT = w.times === undefined || sortTimes(w.times).join() === sortTimes(e.times).join();
    const sameQ = w.quiet === undefined || w.quiet === e.quiet;
    if (sameT && sameQ) { delete w.times; delete w.quiet; }
    else {
      if (w.quiet === undefined && (w.times ?? []).length) w.quiet = false;
      out.ownRemind = true;
    }
  }
  if (w.days !== undefined) out.days = w.days;
  if (w.every !== undefined) out.every = w.every;
  if (w.times !== undefined) out.times = sortTimes(w.times);
  if (w.quiet !== undefined) out.quiet = w.quiet;
  return out;
}

const has = (b: Body, k: string) => b[k] !== undefined;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Общие запреты тела (zod и проверки ручек); новая привычка — те же, строже сервера не бывает. */
function refusal(b: Body, inGroup: boolean, fresh: boolean): string | null {
  for (const k of Object.keys(b)) {
    if (!["title", "start_date", "end_date", "per_day", "days", "every", "every_from", "times", "quiet", "group_id", "own_days", "own_remind"].includes(k)) return `лишнее поле ${k}`;
  }
  if (has(b, "days") && !/^[1-7]{1,7}$/.test(String(b.days))) return "days";
  if (has(b, "every") && !(Number.isInteger(b.every) && (b.every as number) >= 1 && (b.every as number) <= 30)) return "every";
  if (has(b, "times") && !(Array.isArray(b.times) && b.times.length <= 4 && b.times.every((t) => TIME.test(String(t))))) return "times";
  if (has(b, "quiet") && typeof b.quiet !== "boolean") return "quiet";
  if (b.own_days === false && (has(b, "days") || has(b, "every") || has(b, "every_from"))) return "own_days:false вместе с days / every";
  if (b.own_remind === false && (has(b, "times") || has(b, "quiet"))) return "own_remind:false вместе с times / quiet";
  const ownAsked = has(b, "own_days") || has(b, "own_remind");
  if (fresh) {
    if (b.group_id === null) return "новая: group_id null";
    if (!has(b, "group_id") && ownAsked) return "own_* без группы";
    if (has(b, "group_id") && !grp(b.group_id as number)) return "нет группы";
    return null;
  }
  if (b.group_id === null && (b.own_days === false || b.own_remind === false)) return "group_id null вместе с own_*: false";
  if (b.group_id !== null && ownAsked && !has(b, "group_id") && !inGroup) return "own_* у привычки без группы";
  if (b.group_id != null && !grp(b.group_id as number)) return "нет группы";
  return null;
}

/** POST /api/habits/:id: строка после правки. */
function applyEdit(r: Row, b: Body): Row {
  const h = effective(r);
  const grpAsked = has(b, "group_id") || has(b, "own_days") || has(b, "own_remind");
  const leave = b.group_id === null && r.group !== null;
  let join: Grp | null = null;
  if (b.group_id !== null && grpAsked) {
    const g = grp((b.group_id as number | undefined) ?? r.group)!;
    const flips = (v: unknown, now: boolean) => v !== undefined && v !== now;
    if (r.group !== g.id || flips(b.own_days, r.ownDays) || flips(b.own_remind, r.ownRemind)) join = g;
  }
  // habitPlanPatch: с own_days true сравнение со своими днями, иначе с действующими (до смены группы).
  const base = b.own_days === true ? { days: r.days, every: r.every } : { days: h.days, every: h.every };
  const every = (b.every as number | undefined) ?? base.every;
  const days = every > 1 ? "1234567" : sortDays((b.days as string | undefined) ?? base.days);
  const patch: Parameters<typeof writeFields>[1] = {};
  if (every !== base.every) patch.every = every;
  if (days !== base.days) patch.days = days;
  if (has(b, "quiet")) patch.quiet = b.quiet as boolean;
  if (has(b, "times")) patch.times = b.times as string[];
  let cur = { ...r };
  if (leave) cur = { group: null, ownDays: true, ownRemind: true, days: h.days, every: h.every, times: [...h.times], quiet: h.quiet }; // ungroupPatch
  else if (join) {
    const flag = (v: unknown) => (v === undefined ? undefined : Boolean(v));
    if (r.group === join.id) {
      if (flag(b.own_days) !== undefined) cur.ownDays = flag(b.own_days)!;
      if (flag(b.own_remind) !== undefined) cur.ownRemind = flag(b.own_remind)!;
    } else {
      const tookDays = r.group !== null && !r.ownDays, tookRemind = r.group !== null && !r.ownRemind;
      const fits = h.every === 1 && h.days === join.days;
      cur.group = join.id;
      cur.ownDays = flag(b.own_days) ?? !fits;
      if (cur.ownDays && tookDays && flag(b.own_days) === undefined) { cur.days = h.days; cur.every = h.every; }
      cur.ownRemind = flag(b.own_remind) ?? (tookRemind ? false : r.times.length > 0 || r.quiet);
    }
  }
  return Object.keys(patch).length ? writeFields(cur, patch) : cur;
}

/** POST /api/habits: строка новой привычки. */
function applyNew(b: Body): Row {
  const every = (b.every as number | undefined) ?? 1;
  const days = every > 1 ? "1234567" : (b.days as string | undefined) ?? "1234567";
  const times = sortTimes((b.times as string[] | undefined) ?? []), quiet = Boolean(b.quiet);
  const g = has(b, "group_id") ? grp(b.group_id as number)! : null;
  if (!g) return { group: null, ownDays: true, ownRemind: true, days, every, times, quiet };
  return {
    group: g.id, days, every, times, quiet,
    ownDays: (b.own_days as boolean | undefined) ?? (every > 1 || (b.days !== undefined && days !== g.days)),
    ownRemind: (b.own_remind as boolean | undefined) ?? (times.length > 0 || quiet),
  };
}

// ── лист ──

/** Что GET /api/habits отдаёт листу о строке: действующие значения и own — свои, как в базе. */
function sourceOf(r: Row): HabitSource {
  const e = effective(r);
  return {
    title: "Вода", week: e.days, every: e.every, every_from: null, start_date: "2026-12-01", end_date: null, times: e.times, quiet: e.quiet ? 1 : 0, per_day: 1,
    ...(r.group !== null ? { group_id: r.group, own_days: r.ownDays ? 1 : 0, own_remind: r.ownRemind ? 1 : 0, own: { days: r.days, every: r.every, every_from: null, times: JSON.stringify(r.times), quiet: r.quiet ? 1 : 0 } } : {}),
  };
}
const planKey = (f: Pick<HabitForm, "mode" | "days" | "every">) => (f.mode === "cycle" ? `цикл ${Number(f.every)}` : `дни ${f.days}`);
const effPlanKey = (e: Eff) => (e.every > 1 ? `цикл ${e.every}` : `дни ${e.days}`);
const remKey = (quiet: boolean, times: string[]) => (quiet ? "без напоминаний" : `время ${sortTimes(times).join(",") || "общее"}`);
/** Что лист показывает как действующее: при «Как у группы» — серую строку группы, иначе свои поля. У группы «по отдельности»
 *  строка — «в своё время»: это напоминания самой привычки (её поля). */
function shown(f: HabitForm): { plan: string; rem: string } {
  const g = grp(f.group);
  const plan = g && !f.ownDays ? `дни ${g.days}` : planKey(f);
  let rem = remKey(!f.remind, f.times);
  if (g && !f.ownRemind) {
    if (g.remind === "together") rem = remKey(false, g.time ? [g.time] : []);
    else if (g.remind === "off") rem = "без напоминаний";
  }
  return { plan, rem };
}

type Act = { name: string; can: (f: HabitForm) => boolean; run: (f: HabitForm, rnd: ReturnType<typeof lcg>) => Partial<HabitForm> | { chip: Grp | null } };
const ownDaysOpen = (f: HabitForm) => f.group === null || f.ownDays;
const ownRemOpen = (f: HabitForm) => f.group === null || f.ownRemind;
const TIMES = ["07:30", "08:00", "09:00", "21:15"];
const CHIP: Act = { name: "чип", can: () => true, run: (_f, r) => ({ chip: r.pick([null, ...GROUPS]) }) };
/** Правки человека — только те, что лист сейчас даёт сделать (спрятанные поля не правятся). */
const EDITS: Act[] = [
  { name: "день", can: (f) => ownDaysOpen(f) && f.mode === "week", run: (f, r) => ({ days: toggleDay(f.days, 1 + r.int(7)) }) },
  { name: "цикл/дни", can: ownDaysOpen, run: (f) => ({ mode: f.mode === "week" ? "cycle" : "week" }) },
  { name: "шаг", can: (f) => ownDaysOpen(f) && f.mode === "cycle", run: (_f, r) => ({ every: String(2 + r.int(3)) }) },
  { name: "галка", can: ownRemOpen, run: (f) => ({ remind: !f.remind }) },
  { name: "+время", can: (f) => ownRemOpen(f) && f.remind && f.times.length < 4, run: (f, r) => ({ times: [...f.times, r.pick(TIMES)] }) },
  { name: "время", can: (f) => ownRemOpen(f) && f.remind && f.times.length > 0, run: (f, r) => { const i = r.int(f.times.length), t = r.pick(TIMES); return { times: f.times.map((x, j) => (j === i ? t : x)) }; } },
  { name: "×время", can: (f) => ownRemOpen(f) && f.remind && f.times.length > 0, run: (f, r) => { const i = r.int(f.times.length); return { times: f.times.filter((_, j) => j !== i) }; } },
  { name: "сегмент дней", can: (f) => f.group !== null, run: (f) => ({ ownDays: !f.ownDays }) },
  { name: "сегмент напоминаний", can: (f) => f.group !== null, run: (f) => ({ ownRemind: !f.ownRemind }) },
];

interface Start { name: string; row: Row | null }
function starts(): Start[] {
  const out: Start[] = [{ name: "новая", row: null }];
  /** Свои столбцы привычки: дни или цикл, время, «без напоминаний» (в том числе тихая со спрятанным временем). */
  const cols: [string, Pick<Row, "days" | "every" | "times" | "quiet">][] = [
    ["каждый день, общее время", { days: "1234567", every: 1, times: [], quiet: false }],
    ["будни, общее время", { days: "12345", every: 1, times: [], quiet: false }],
    ["пн ср пт в 09:00", { days: "135", every: 1, times: ["09:00"], quiet: false }],
    ["сб вс в 07:30 и 21:15", { days: "67", every: 1, times: ["07:30", "21:15"], quiet: false }],
    ["цикл 3 в 08:00", { days: "1234567", every: 3, times: ["08:00"], quiet: false }],
    ["тихая", { days: "12345", every: 1, times: [], quiet: true }],
    ["тихая со временем в базе", { days: "135", every: 1, times: ["08:00"], quiet: true }],
  ];
  for (const [n, c] of cols) {
    out.push({ name: `без группы: ${n}`, row: { group: null, ownDays: true, ownRemind: true, ...c } });
    for (const g of GROUPS) {
      for (const [ownDays, ownRemind] of [[false, false], [true, false], [false, true], [true, true]]) {
        out.push({ name: `в группе ${g.id} (${g.remind}), дни ${ownDays ? "свои" : "как у группы"}, напоминания ${ownRemind ? "свои" : "как у группы"}: ${n}`, row: { group: g.id, ownDays, ownRemind, ...c } });
      }
    }
  }
  return out;
}

interface Bad { start: string; path: string[]; why: string }
/** Один путь: steps шагов; edits false — только щелчки по чипам. Возвращает расхождения (пусто — путь чист). */
function walkPath(st: Start, rnd: ReturnType<typeof lcg>, steps: number, edits: boolean): Bad[] {
  const fresh = st.row === null;
  const start = st.row ? formOf(sourceOf(st.row)) : { ...blankForm("2026-12-09"), title: "Вода" };
  const home = grp(start.group);
  const bad: Bad[] = [], path: string[] = [];
  const fail = (why: string) => { bad.push({ start: st.name, path: [...path], why }); };
  let f = start;
  // «Последнее слово» (3): что человек выставил сам и не вернул под «Как у группы». atClick — лист после прошлого щелчка по
  // чипу; правка, которая к следующему щелчку вернула поле как было, правкой не считается (лист её и не видит).
  let atClick = start, minePlan: string | null = null, mineRem: { remind: boolean; times: string[] } | null = null;
  const mine = () => {
    const planChanged = planKey(f) !== planKey(atClick), remChanged = JSON.stringify([f.remind, f.times]) !== JSON.stringify([atClick.remind, atClick.times]);
    const daysHidden = f.group !== null && !f.ownDays, remHidden = f.group !== null && !f.ownRemind;
    return {
      // Поля спрятаны: «Как у группы» человек включил сам (сегментом после прошлого щелчка, в том числе после правки) —
      // его прежние значения больше не «последнее слово»; сегмент стоял так и раньше — ничего не изменилось.
      plan: daysHidden ? (atClick.ownDays || planChanged ? null : minePlan) : planChanged ? planKey(f) : minePlan,
      rem: remHidden ? (atClick.ownRemind || remChanged ? null : mineRem) : remChanged ? { remind: f.remind, times: [...f.times] } : mineRem,
    };
  };
  for (let i = 0; i < steps; i++) {
    const acts = edits ? [CHIP, CHIP, CHIP, ...EDITS.filter((a) => a.can(f))] : [CHIP];
    const act = rnd.pick(acts), res = act.run(f, rnd);
    if ("chip" in res) {
      const m = mine();
      path.push(res.chip ? `чип ${res.chip.id}` : "без группы");
      // Щелчок по уже выбранному чипу ничего не делает — и границей между правками не служит.
      const stay = (res.chip?.id ?? null) === f.group;
      f = { ...f, ...pickGroup(f, res.chip, start, home, fresh) };
      if (!stay) { minePlan = m.plan; mineRem = m.rem; atClick = f; }
    } else {
      path.push(`${act.name} ${JSON.stringify(res)}`);
      f = { ...f, ...res };
    }
    if (formProblem(f)) { fail(`форма с ошибкой: ${formProblem(f)}`); break; }
    // 1. Тело допустимо.
    const body = formBody(f, fresh ? undefined : start, grp(f.group));
    if ("auto" in body) fail("служебная память ушла в тело");
    const no = refusal(body, st.row?.group != null, fresh);
    if (no) { fail(`сервер откажет: ${no} — ${JSON.stringify(body)}`); continue; }
    // 2. Показанное = действующее после POST. Пустое тело правки не шлётся («Сохранить» серая) — строка как была.
    const after = fresh ? applyNew(body) : Object.keys(body).length ? applyEdit(st.row!, body) : st.row!;
    const e = effective(after), s = shown(f);
    if ((f.group ?? null) !== after.group) fail(`группа: лист ${f.group}, сервер ${after.group} — ${JSON.stringify(body)}`);
    if (s.plan !== effPlanKey(e)) fail(`дни: лист «${s.plan}», сервер «${effPlanKey(e)}» — ${JSON.stringify(body)}`);
    if (s.rem !== remKey(e.quiet, e.times)) fail(`напоминания: лист «${s.rem}», сервер «${remKey(e.quiet, e.times)}» — ${JSON.stringify(body)}`);
    // 3. Последнее слово за человеком.
    const m = mine();
    if (m.plan && m.plan !== effPlanKey(e)) fail(`человек выставил «${m.plan}», на сервере «${effPlanKey(e)}» — ${JSON.stringify(body)}`);
    if (m.rem) {
      const g = grp(f.group);
      // Убрал своё время и не «без напоминаний» — в группе с письмом или без напоминаний это и есть «как у группы» (правило
      // сервера, joinGroup): там сверять нечего.
      const plain = m.rem.remind && !m.rem.times.length;
      if (!(plain && g && g.remind !== "each") && remKey(!m.rem.remind, m.rem.times) !== remKey(e.quiet, e.times)) {
        fail(`человек выставил «${remKey(!m.rem.remind, m.rem.times)}», на сервере «${remKey(e.quiet, e.times)}» — ${JSON.stringify(body)}`);
      }
    }
    // 4. Одни чипы, вернулись в исходную группу — как при открытии.
    if (!edits && f.group === start.group) {
      if (JSON.stringify(f) !== JSON.stringify(start)) fail("вернулись в исходную группу, а форма не как при открытии");
      if (!fresh && Object.keys(body).length) fail(`вернулись в исходную группу, а тело не пустое — ${JSON.stringify(body)}`);
      if (fresh && JSON.stringify(body) !== JSON.stringify(formBody(start))) fail(`новая: вернулись в «Без группы», а тело другое — ${JSON.stringify(body)}`);
    }
    // 5. Одни чипы, ушли в другую группу (или из группы) — свои столбцы привычки в базе (дни, цикл, время, «без напоминаний»)
    //    такие же, как после голого POST {group_id} (joinGroup / leaveGroup): чипы их не стирают и не переписывают.
    if (!edits && !fresh && f.group !== start.group) {
      const bare = applyEdit(st.row!, { group_id: f.group });
      const cols = (r: Row) => JSON.stringify({ days: r.days, every: r.every, times: sortTimes(r.times), quiet: r.quiet });
      if (cols(after) !== cols(bare)) fail(`свои столбцы: после листа ${cols(after)}, после голого POST {group_id} ${cols(bare)} — ${JSON.stringify(body)}`);
    }
  }
  return bad;
}

function run(seed: number, perStart: number, edits: boolean) {
  const rnd = lcg(seed);
  const bad: Bad[] = [];
  let paths = 0, checks = 0;
  for (const st of starts()) {
    for (let i = 0; i < perStart; i++) {
      const steps = 1 + rnd.int(edits ? 14 : 8);
      bad.push(...walkPath(st, rnd, steps, edits));
      paths++; checks += steps;
    }
  }
  return { bad, paths, checks };
}
const report = (bad: Bad[]) => bad.slice(0, 5).map((b) => `\n[${b.start}]\n  ${b.path.join(" → ")}\n  ${b.why}`).join("");

test("модель: случайные пути по листу привычки — показанное равно действующему на сервере, тело допустимо, последнее слово за человеком", () => {
  const { bad, paths, checks } = run(20261209, 250, true);
  assert.equal(paths, 37000);
  assert.ok(checks > 200000, `проверок ${checks}`);
  assert.equal(bad.length, 0, `расхождений ${bad.length} на ${paths} путях:${report(bad)}`);
});

test("модель: одни щелчки по чипам — возврат в исходную группу ничего не меняет (тело {}), уход не трогает свои столбцы привычки", () => {
  const { bad, paths } = run(7, 60, false);
  assert.equal(paths, 8880);
  assert.equal(bad.length, 0, `расхождений ${bad.length} на ${paths} путях:${report(bad)}`);
});

test("модель сервера сама: «как у группы» не пишет значения группы привычке, запись своего делает правило «Свои»", () => {
  const row: Row = { group: 7, ownDays: false, ownRemind: false, days: "1234567", every: 1, times: [], quiet: false };
  assert.deepEqual(effective(row), { days: "12345", every: 1, times: ["07:30"], quiet: false });
  // Вынули: действующее становится своим.
  assert.deepEqual(applyEdit(row, { group_id: null }), { group: null, ownDays: true, ownRemind: true, days: "12345", every: 1, times: ["07:30"], quiet: false });
  // Перенесли без признаков: дни прежней группы — свои (у новой другие), напоминания остаются «как у группы».
  assert.deepEqual(applyEdit(row, { group_id: 8 }), { group: 8, ownDays: true, ownRemind: false, days: "12345", every: 1, times: [], quiet: false });
  // Прислали то, что и так действует, — ничего не записано; другое — «Свои».
  assert.deepEqual(applyEdit(row, { days: "12345", every: 1 }), row);
  assert.deepEqual(applyEdit(row, { days: "135" }), { ...row, ownDays: true, days: "135" });
  assert.deepEqual(applyEdit(row, { times: ["09:00"] }), { ...row, ownRemind: true, times: ["09:00"] });
  // Группа «по отдельности»: при «как у группы» действуют столбцы привычки — тихая остаётся тихой.
  assert.equal(effective({ ...row, group: 8, quiet: true }).quiet, true);
  assert.equal(refusal({ own_days: false, days: "135" }, true, false), "own_days:false вместе с days / every");
  assert.equal(refusal({ own_remind: false, quiet: true }, true, false), "own_remind:false вместе с times / quiet");
  assert.equal(refusal({ own_days: true }, false, false), "own_* у привычки без группы");
});
