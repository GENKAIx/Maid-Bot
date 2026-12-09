// Окно «Изменить привычку» и «+ Привычка» (03.12.2026, решение 61): состояние формы и тело запроса — без React,
// проверка — web/test/habit-form.test.ts. Сервер: POST /api/habits (новая), POST /api/habits/:id (правка; шлём только изменённое).
import { everyText } from "./habitpanel";

export type HabitFormMode = "week" | "cycle";
export interface HabitForm {
  title: string;
  mode: HabitFormMode;
  /** Дни недели «135» (1 — пн … 7 — вс). */
  days: string;
  /** Цикл: раз в сколько дней, строкой из поля (2 — через день). */
  every: string;
  /** Цикл: с какого дня считать («Считать от», решение 79); пусто — как решит сервер (новая — от начала, идущая — с сегодня). */
  from: string;
  start: string;
  /** Срок «до …»; пусто — без срока. */
  end: string;
  /** Время напоминаний; remind false — без напоминаний (quiet). Пустой список при remind — общее время из «Настроек». */
  remind: boolean;
  times: string[];
  perDay: string;
  /** Группа привычки (шаг 60): номер или null — без группы. В группе дни и напоминания — «Как у группы» (false) или «Свои»
   *  (true); при «Как у группы» поля days / every / times / remind хранят СВОИ значения привычки (сервер их бережёт) и на
   *  сервер не уходят — уходит только признак. Без группы оба признака true. */
  group: number | null;
  ownDays: boolean;
  ownRemind: boolean;
  /** Что подставил и что запомнил выбор группы (pickGroup); null — чипы «Группа» не трогали или всё вернули как было. */
  auto: FormAuto | null;
}

export interface HabitSource {
  title: string;
  week?: string;
  every?: number;
  every_from?: string | null;
  start_date: string;
  end_date: string | null;
  times: string[];
  quiet?: number;
  per_day?: number;
  /** Группа и «Свои / Как у группы» (GET /api/habits): own — свои дни и время, как в базе (times — JSON-строка); поля выше —
   *  уже действующие (у «как у группы» — значения группы). Группы нет или она удалена — group_id не передавать. */
  group_id?: number | null;
  own_days?: number;
  own_remind?: number;
  own?: { days: string; every: number; every_from: string | null; times: string; quiet: number };
}
/** Что форме нужно знать о группе. */
export interface FormGroup { id: number; days: string; remind: "together" | "each" | "off"; time: string }

export const blankForm = (today: string): HabitForm => ({
  title: "", mode: "week", days: "1234567", every: "2", from: "", start: today, end: "", remind: true, times: [], perDay: "1",
  group: null, ownDays: true, ownRemind: true, auto: null,
});
const ownTimes = (raw: string): string[] => {
  try {
    const t = JSON.parse(raw);
    return Array.isArray(t) ? t.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

export function formOf(h: HabitSource): HabitForm {
  const group = h.group_id ?? null;
  // В группе форма держит свои значения привычки (h.own), а не значения группы: иначе правка записала бы их привычке.
  const own = group !== null ? h.own : undefined;
  const every = own ? own.every : h.every ?? 1;
  return {
    title: h.title,
    mode: every > 1 ? "cycle" : "week",
    days: every > 1 ? "1234567" : (own ? own.days : h.week) ?? "1234567",
    every: String(every > 1 ? every : 2),
    from: every > 1 ? (own ? own.every_from : h.every_from) ?? h.start_date : "",
    start: h.start_date,
    end: h.end_date ?? "",
    remind: !(own ? own.quiet : h.quiet),
    times: own ? ownTimes(own.times) : [...h.times],
    perDay: String(h.per_day ?? 1),
    group,
    ownDays: group === null || Boolean(Number(h.own_days ?? 1)),
    ownRemind: group === null || Boolean(Number(h.own_remind ?? 1)),
    auto: null,
  };
}

type FormPlan = Pick<HabitForm, "mode" | "days" | "every" | "from">;
type FormRem = Pick<HabitForm, "remind" | "times">;
/** Служебная память поля «Группа» (pickGroup); в тело запроса не идёт. */
export interface FormAuto {
  /** Что человек сам переключил сегментом «Как у группы · Свои» — по группам (ключ — номер группы). «Как у группы» помнится,
   *  пока он после этого не правил сами дни (время): правка позже сегмента — последнее слово за ней. */
  flags: Record<string, { ownDays?: boolean; ownRemind?: boolean }>;
  /** Какой форму оставил последний щелчок по чипу: отличие от этого — правка человека. */
  seen: FormPlan & FormRem & Pick<HabitForm, "ownDays" | "ownRemind">;
  /** Дни (время), которые человек выставил в этом листе сам: они его в любой группе. Нет — поля не трогал, в них значения
   *  привычки из базы. Хранятся здесь, потому что вне исходной группы в полях может стоять подстановка (действующее от неё). */
  plan?: FormPlan;
  rem?: FormRem;
}
const planOf = (f: FormPlan): FormPlan => ({ mode: f.mode, days: f.days, every: f.every, from: f.from });
const remOf = (f: FormRem): FormRem => ({ remind: f.remind, times: [...f.times] });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const cleanTimes = (t: string[]) => [...new Set(t.filter(isTime))].sort();
/** Напоминания, как они уйдут на сервер: «без напоминаний» — без времени; время — без повторов и по порядку. */
const remSent = (f: FormRem) => ({ times: f.remind ? cleanTimes(f.times) : [], quiet: !f.remind });
/** Чем напоминания формы отличаются от лежащих у привычки в базе (was; у новой — «общее время»). У тихой привычки время в базе
 *  может остаться (ПКМ «без напоминаний» его не стирает): форма с включённой галкой сверяет своё время с ним, а не с пустым. */
function remDiff(f: FormRem, was: FormRem | undefined): Record<string, unknown> {
  const base = !was ? { times: [], quiet: false } : f.remind ? { times: cleanTimes(was.times), quiet: !was.remind } : remSent(was);
  return Object.fromEntries(Object.entries(remSent(f)).filter(([k, v]) => !same(v, base[k as "times" | "quiet"])));
}

/** Выбрали группу в поле «Группа» (to — она, null — «Без группы»). Отсчёт — от привычки, какой она была при открытии листа:
 *  start — форма при открытии, home — группа, в которой привычка лежит в базе (start.group; null — без группы). Щелчки по
 *  чипам внутри листа членством не считаются: значения группы становятся своими, только когда уходят из home; группа,
 *  выбранная и тут же брошенная, следа не оставляет. Вернулись к исходной группе — вернулись исходные признаки и спрятанные
 *  под «Как у группы» свои значения (formBody(f, start) пуст, если больше ничего не трогали).
 *  Расписание не скачет: что действовало от home, становится своим; в новой группе дни «как у группы», только если они те же
 *  и цикла нет, напоминания — если своего времени нет и привычка не «без напоминаний» (правило сервера, habitgroups.ts
 *  joinGroup). Из группы в группу напоминания «как у группы» такими и остаются. Новая привычка с нетронутыми днями наследует
 *  оба правила.
 *  Правки человека не теряются (f.auto). Дни или время, которые человек поменял (в том числе поверх подставленных), — его
 *  (auto.plan, auto.rem): в исходной группе они «Свои», подстановка идёт только туда, где он сам оставил «Как у группы».
 *  Сегмент, переключённый руками, помнится за той группой, где его переключили; последнее слово — за более поздним действием:
 *  правка дней (времени) после сегмента сбрасывает запомненное «Как у группы» во всех группах.
 *  Группа с вопросами «по отдельности» (remind each): при «Как у группы» у привычки действуют её же столбцы, поэтому
 *  напоминания, отличные от тех, что в базе, в такой группе — «Свои» (иначе правка не дошла бы до сервера; см. formBody).
 *  Проверка — web/test/habit-group.test.ts и модель сервера web/test/habit-group-model.test.ts. */
export function pickGroup(f: HabitForm, to: FormGroup | null, start: HabitForm, home: FormGroup | null, fresh = false): Partial<HabitForm> {
  const target = to?.id ?? null;
  if (target === f.group) return {};
  const a = f.auto, homeId = start.group;
  const seen = a?.seen ?? { ...planOf(start), ...remOf(start), ownDays: start.ownDays, ownRemind: start.ownRemind };
  const flags: FormAuto["flags"] = Object.fromEntries(Object.entries(a?.flags ?? {}).map(([k, v]) => [k, { ...v }]));
  const mark = (id: number, v: { ownDays?: boolean; ownRemind?: boolean }) => { flags[id] = { ...flags[id], ...v }; };
  /** Правка позже сегмента: запомненное «Как у группы» больше не действует. */
  const forget = (k: "ownDays" | "ownRemind") => {
    for (const id of Object.keys(flags)) {
      if (flags[id][k] === false) delete flags[id][k];
      if (!Object.keys(flags[id]).length) delete flags[id];
    }
  };
  // 1. Что сделал человек с прошлого щелчка. Поля отличаются от оставленных — он их правил: значения его.
  const planEdit = !same(planOf(f), planOf(seen)), remEdit = !same(remOf(f), remOf(seen));
  const myPlan = planEdit ? planOf(f) : a?.plan, myRem = remEdit ? remOf(f) : a?.rem;
  if (planEdit) forget("ownDays");
  if (remEdit) forget("ownRemind");
  //    Сегмент переключили руками — помним за этой группой. Поля правили, а сегмент стоит на «Как у группы» (поля спрятаны) —
  //    значит, его переключили уже после правки: последнее слово за ним.
  if (f.group !== null) {
    if (f.ownDays !== seen.ownDays || (planEdit && !f.ownDays)) mark(f.group, { ownDays: f.ownDays });
    if (f.ownRemind !== seen.ownRemind || (remEdit && !f.ownRemind)) mark(f.group, { ownRemind: f.ownRemind });
  }
  // 2. Привычка в исходной группе, как её сейчас видит человек: свои значения (его правка или из базы) и признаки
  //    (сегмент, переключённый руками; иначе правил — «Свои», не правил — как в базе).
  let plan = myPlan ?? planOf(start), rem = myRem ?? remOf(start);
  const hOwnDays = homeId === null || (flags[homeId]?.ownDays ?? (myPlan ? true : start.ownDays));
  const hOwnRemind = homeId === null || (flags[homeId]?.ownRemind ?? (myRem ? true : start.ownRemind));
  const done = (p: Partial<HabitForm>): Partial<HabitForm> => {
    const out = { ...plan, ...rem, ...p };
    const next = { ...f, ...out };
    const clean = target === homeId && !Object.keys(flags).length && !myPlan && !myRem;
    const auto: FormAuto = { flags, seen: { ...planOf(next), ...remOf(next), ownDays: next.ownDays, ownRemind: next.ownRemind }, ...(myPlan ? { plan: myPlan } : {}), ...(myRem ? { rem: myRem } : {}) };
    return { ...out, auto: clean ? null : auto };
  };
  if (target === homeId) return done({ group: homeId, ownDays: hOwnDays, ownRemind: hOwnRemind });
  // 3. Ушли из исходной группы: что действовало от неё «как у группы», становится своим (подстановка в поля; свои значения,
  //    спрятанные под «Как у группы», остаются в start и auto и вернутся вместе с исходной группой).
  const keepRemind = Boolean(to) && homeId !== null && !hOwnRemind;
  if (homeId !== null && home) {
    if (!hOwnDays) plan = { ...plan, mode: "week", days: home.days };
    if (!hOwnRemind && !keepRemind && home.remind !== "each") {
      rem = home.remind === "together" ? { remind: true, times: home.time ? [home.time] : [] } : { ...rem, remind: false };
    }
  }
  if (!to) return done({ group: null, ownDays: true, ownRemind: true });
  const mine = flags[to.id] ?? {};
  const ownDays = mine.ownDays ?? (plan.mode === "cycle" || (plan.days !== to.days && !(fresh && !myPlan && plan.days === "1234567")));
  // «Как у группы» по правилу сервера — и не в группе «по отдельности» с напоминаниями не как в базе (там они — «Свои»).
  const like = keepRemind || !(rem.times.length > 0 || !rem.remind);
  const ownRemind = mine.ownRemind ?? !(like && !(to.remind === "each" && ownRemindEach(rem, start)));
  return done({ group: to.id, ownDays, ownRemind });
}
/** Группа «по отдельности»: напоминания формы — не те, что лежат у привычки в базе. При «Как у группы» сервер оставил бы
 *  прежние, поэтому такие напоминания уходят как «Свои». */
const ownRemindEach = (rem: FormRem, was: FormRem | undefined) => Object.keys(remDiff(rem, was)).length > 0;

/** Сменили «Начало»: цикл, шедший от дня начала («Считать от» = начало), идёт за ним — поле показывает новый день и уходит
 *  на сервер; свой «Считать от» остаётся (решение 79). */
export function moveStart(f: HabitForm, start: string): Partial<HabitForm> {
  return f.mode === "cycle" && f.from && f.from === f.start ? { start, from: start } : { start };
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
  if (f.mode === "cycle" && f.from && !/^\d{4}-\d\d-\d\d$/.test(f.from)) return "С какого дня считать цикл?";
  if (!/^\d{4}-\d\d-\d\d$/.test(f.start)) return "С какого дня начать?";
  if (f.end && f.end < f.start) return "Срок раньше начала";
  if (intIn(f.perDay, 1, 12) === null) return "Раз в день — от 1 до 12";
  if (f.remind && f.times.some((t) => !isTime(t))) return "Время напоминания — ЧЧ:ММ";
  return null;
}

/** Тело запроса. Новая — всё; правка — только отличия от was (пусто — нечего сохранять).
 *  Группа (шаг 60): при «Как у группы» дни (или время с напоминаниями) не шлются — только признак own_days / own_remind:
 *  значение группы привычке не записывается. Сменили группу или признак — правило уходит явно: признак и, при «Свои», значения
 *  (у «без напоминаний» — только quiet: true, если спрятанное время то же, что в базе: чипы своё время привычки не стирают).
 *  grp — группа формы (f.group), если известна. У группы «по отдельности» (remind each) при «Как у группы» действуют столбцы
 *  самой привычки, поэтому напоминания, которые человек поменял (не те, что в базе), уходят как «Свои» вместе со значениями,
 *  как бы ни стоял сегмент: иначе на сервере остались бы прежние. */
export function formBody(f: HabitForm, was?: HabitForm, grp?: Pick<FormGroup, "remind"> | null): Record<string, unknown> {
  const every = f.mode === "cycle" ? intIn(f.every, 2, 30) ?? 2 : 1;
  const plan: Record<string, unknown> = { every, ...(every === 1 ? { days: f.days } : {}), ...(every > 1 && f.from ? { every_from: f.from } : {}) };
  const rem: Record<string, unknown> = remSent(f);
  const rest: Record<string, unknown> = { title: f.title.trim(), start_date: f.start, end_date: f.end || null, per_day: intIn(f.perDay, 1, 12) ?? 1 };
  const group = f.group ?? null;
  const ownDays = group === null || f.ownDays;
  const ownRemind = group === null || f.ownRemind || (grp?.remind === "each" && ownRemindEach(f, was));
  if (!was) {
    return {
      ...rest, ...(ownDays ? plan : {}), ...(ownRemind ? rem : {}),
      ...(group !== null ? { group_id: group, own_days: ownDays, own_remind: ownRemind } : {}),
    };
  }
  const old = formBody({ ...was, group: null, ownDays: true, ownRemind: true });
  const differs = (src: Record<string, unknown>) => Object.entries(src).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(old[k]));
  const out: Record<string, unknown> = Object.fromEntries(differs(rest));
  const moved = group !== (was.group ?? null);
  const flipDays = group !== null && (moved || ownDays !== was.ownDays);
  const flipRemind = group !== null && (moved || ownRemind !== (was.group === null || was.ownRemind));
  if (moved) out.group_id = group;
  if (flipDays) out.own_days = ownDays;
  if (flipRemind) out.own_remind = ownRemind;
  // Расписание меняют целиком: сменили дни при том же цикле 1 — шлём и every, чтобы сервер не гадал; у цикла — и «Считать от»
  // (сменили 2 на 3 — цикл не перескакивает на «с сегодня»).
  if (ownDays && (moved || flipDays || differs(plan).length)) Object.assign(out, plan);
  // Сменили группу или признак — напоминания уходят целиком; но у «без напоминаний» время спрятано, и если оно то же, что
  // в базе, его не шлём (только quiet: true): иначе times: [] стёр бы своё время привычки, которого человек не трогал.
  const keepTimes = !f.remind && same(cleanTimes(f.times), cleanTimes(was.times));
  if (ownRemind) Object.assign(out, moved || flipRemind ? (keepTimes ? { quiet: true } : rem) : remDiff(f, was));
  return out;
}

/** «через день», «каждые 3 дня» — подсказка у поля цикла. */
export function everyHint(s: string): string {
  const n = intIn(s, 2, 30);
  if (n === null) return "";
  return everyText(n);
}
