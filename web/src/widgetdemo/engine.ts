// Движок сценариев копии виджета на «Возможностях»: чистая логика без DOM. Сценарий — список шагов «когда → что поменять
// в состоянии»; WidgetDemo.tsx играет их таймерами, а при prefers-reduced-motion сразу берёт итог (finalState).
// Курсор, меню и нажатия здесь — имена целей (data-k в разметке), место на экране считает отрисовка (DemoView.tsx).
import { typeTimes } from "./look";
import { DEMOS, type Card, type Demo, type Fx, type HabitMore, type LpKind } from "./demos";

export interface Plan { time: string; title: string; color: string; fresh?: boolean }
export interface Habit extends HabitMore { t: string; done?: boolean; fresh?: boolean; n?: number }
export interface Task { t: string; due?: string; done?: boolean; fresh?: boolean; sunk?: boolean; flash?: boolean }

/** Содержимое облачка под текстом: утреннее письмо, «пока вас не было», итог повтора. */
export type Extra =
  | { kind: "morning"; plans: [string, string][]; note: string; pills: string[] }
  | { kind: "recap"; rows: { time?: string; what: string; sub?: string; btn: string }[] }
  | { kind: "made"; text: string };

export interface Bubble {
  id: number;
  label?: string;
  /** «Пора»: время крупно и название рядом. */
  hero?: { time: string; what: string };
  heard?: string;
  text: string;
  /** Печатать по буквам (иначе текст сразу). */
  type: boolean;
  cards?: Card[];
  /** Строка поправки: "" — пустая с подсказкой, текст — что в ней набрано. */
  amend?: string;
  acts?: string[];
  /** Номер тихой кнопки «Реже такое» среди acts. */
  less?: number;
  undo?: boolean;
  close?: boolean;
  extra?: Extra;
}

export type MenuItem = "hr" | { k?: string; text: string; tail?: string };
export type Menu =
  | { kind: "list"; id: number; at: "cursor" | "same"; items: MenuItem[] }
  | { kind: "repeat"; id: number; name: string; time: string; days: string[]; sum: string; next: string };

/** Ряд панели дел под ⏰ (desktop/renderer/alarmside.js): задача-хвост — название, срок, итог после щелчка по значку. */
export interface AlRow { t: string; when: string; res?: "сделано" }
export interface Lp { kind: LpKind; n: number; spot?: boolean; done?: boolean;
  /** Панель дел (kind "alarm"): ряды вкладки «Вчера» и номер раскрытого ряда. */
  al?: { rows: AlRow[]; focus: number | null } }

/** Группа привычек в примере (сценарий hgroup): строка группы и её привычки. */
export interface DemoGroup { t: string; color: number; at: string; open: boolean; rows: { t: string; done?: boolean }[] }

export interface DemoState {
  /** Счётчик для ключей облачка, меню, курсора, искр. */
  seq: number;
  clock: string;
  /** Подпись под ближайшим планом; now — план идёт сейчас. */
  sub: string;
  now: boolean;
  plans: Plan[];
  habits: Habit[];
  /** Группа привычек под списком привычек; null — групп нет (все сценарии, кроме hgroup). */
  group: DemoGroup | null;
  tasks: Task[];
  pose: string;
  folded: boolean;
  input: string;
  rec: boolean;
  bubble: Bubble | null;
  /** Сколько напоминаний у значка будильника; 0 — значка нет. */
  inbox: number;
  lp: Lp | null;
  menu: Menu | null;
  /** Куда едет курсор: имя цели и доля её ширины и высоты. */
  cur: { k: string; fx: number; fy: number; n: number } | null;
  click: { n: number; rc: boolean } | null;
  hover: string | null;
  hit: string | null;
  pressed: string | null;
  burst: { k: string; n: number } | null;
  bump: { which: "habits" | "tasks"; n: number } | null;
  xp: { lvl: number; pct: number; show: boolean; tag: string | null; glow: number; fly: { k: string; text: string; n: number } | null };
}

/** Пример дел: те же планы и цвета, что в копии «Настройки → Виджет» (screens/Widget.tsx, EX_PLANS). */
export const PLAN_COLORS = ["#b79cff", "#3987e5", "#c98500", "#199e70", "#d55181"];
export function baseState(): DemoState {
  return {
    seq: 1, clock: "10:40", sub: "через 50 мин", now: false,
    plans: [{ time: "11:30", title: "Врач", color: PLAN_COLORS[0] }, { time: "14:30", title: "Созвон", color: PLAN_COLORS[1] },
      { time: "16:00", title: "Забрать посылку", color: PLAN_COLORS[2] }, { time: "19:00", title: "Йога", color: PLAN_COLORS[3] }],
    habits: [{ t: "Чтение" }, { t: "Английский", done: true }],
    group: null,
    tasks: [{ t: "Оплатить свет", due: "завтра" }, { t: "Записаться к стоматологу" }, { t: "Помыть окна", due: "пт" }],
    pose: "idle", folded: false, input: "", rec: false, bubble: null, inbox: 0, lp: null, menu: null,
    cur: null, click: null, hover: null, hit: null, pressed: null, burst: null, bump: null,
    xp: { lvl: 7, pct: 62, show: false, tag: null, glow: 0, fly: null },
  };
}

/** Опыт за отметку, как в программе (desktop/renderer/xp.js): задача +10, привычка +5. */
export const XP_TASK = 10, XP_HABIT = 5;
/** Сколько длится полёт «+N ✦» к полоске и сколько метка уровня показывает прибавку (xp.js). */
const XP_FLY_MS = 720, XP_TAG_MS = 1600, XP_SHOW_MS = 4000;

type Fn = (d: DemoState) => void;
export interface Step { at: number; fn: Fn }
export interface Script { steps: Step[]; total: number; start: DemoState }

/** Правка списков. quiet — без въезда новой строки (то, что лежит до начала примера). */
export function applyFx(d: DemoState, list: Fx[] | undefined, quiet = false): void {
  for (const x of list ?? []) {
    const name = x[1];
    const task = d.tasks.find((i) => i.t === name), habit = d.habits.find((i) => i.t === name);
    if (x[0] === "task" && !task) d.tasks.unshift({ t: name, due: x[2], fresh: !quiet });
    if (x[0] === "habit" && !habit) d.habits.unshift({ t: name, ...(x[2] ?? {}), ...(x[2]?.need ? { n: 0 } : {}), fresh: !quiet });
    if (x[0] === "tick" && task) { task.done = true; task.sunk = true; d.tasks = [...d.tasks.filter((i) => i !== task), task]; }
    if (x[0] === "htick" && habit) habit.done = true;
    if (x[0] === "due" && task) { task.due = x[2]; task.flash = true; }
    if (x[0] === "untask") d.tasks = d.tasks.filter((i) => i.t !== name);
  }
}

/** Сколько печатается облачко: буквы с паузами на знаках, потом карточки въезжают по одной. */
export function typeMs(b: Pick<Bubble, "text" | "cards">): number {
  const t = typeTimes([...b.text]);
  return (t.length ? t[t.length - 1] : 0) + 120 + (b.cards ? b.cards.length * 140 + 400 : 0);
}

const say = (d: DemoState, b: Omit<Bubble, "id" | "type"> & { type?: boolean }) => { d.bubble = { ...b, type: b.type ?? true, id: ++d.seq }; d.hit = null; };
const planWord = (n: number) => `${n} ${n === 1 ? "план" : n < 5 ? "плана" : "планов"}`;
export const planCount = planWord;

/** Шаги сценария по ключу; неизвестный ключ — пустой сценарий (спокойный вид). */
export function script(key: string | null): Script {
  const r: Demo | undefined = key ? DEMOS[key] : undefined;
  const start = baseState();
  const steps: Step[] = [];
  if (!r) {
    // Спокойный вид: Рина стоит с короткой репликой, ничего не движется.
    say(start, { text: "Сегодня четыре плана. Ближайший: врач в 11:30.", type: false });
    return { steps, total: 0, start };
  }
  applyFx(start, r.pre, true);
  // Группа привычек «Вечер»: одна строка по своему часу, одна привычка из трёх уже сделана.
  if (r.sc === "hgroup") start.group = { t: "Вечер", color: 3, at: "21:30", open: false, rows: [{ t: "Растяжка", done: true }, { t: "Дневник" }, { t: "План на завтра" }] };

  let tm = 0;
  const at = (ms: number, fn: Fn) => { tm += ms; steps.push({ at: tm, fn }); };
  /** Шаг в стороне от основного хода: через ms после текущего момента, время сценария не сдвигает. */
  const also = (ms: number, fn: Fn) => { steps.push({ at: tm + ms, fn }); };
  const hold = (ms: number) => { tm += ms; };
  const typeIn = (t: string, first = 400) => { [...t].forEach((_, i) => at(i ? 32 : first, (d) => { d.input = t.slice(0, i + 1); })); };
  const send = () => at(450, (d) => { d.input = ""; d.pose = "think"; say(d, { text: "…", type: false }); });
  const reply = (b: Omit<Bubble, "id" | "type"> & { pose?: string }) => {
    const { pose, ...bub } = b;
    at(750, (d) => { d.pose = pose ?? "write"; say(d, bub); });
    hold(typeMs(bub));
  };
  const go = (k: string, ms = 500, fx = 0.5, fy = 0.5) => at(ms, (d) => { d.cur = { k, fx, fy, n: ++d.seq }; });
  const hit = (fn?: Fn, rc = false) => at(620, (d) => { d.click = { n: ++d.seq, rc }; fn?.(d); });
  const press = (k: string, ms?: number) => { go(k, ms); hit((d) => { d.hit = k; }); };
  /** Прибавка опыта: «+N ✦» летит от цели к полоске в шапке, потом полоска дорастает, а метка уровня показывает прибавку. */
  const xpGain = (d: DemoState, k: string, n: number) => { d.xp.fly = { k, text: `+${n} ✦`, n: ++d.seq }; d.xp.show = true; };
  const xpLand = (n: number) => {
    also(XP_FLY_MS, (d) => { d.xp.pct = Math.min(100, d.xp.pct + n * 0.6); d.xp.tag = `+${n} ✦`; d.xp.glow = ++d.seq; d.xp.fly = null; });
    also(XP_FLY_MS + XP_TAG_MS, (d) => { d.xp.tag = null; });
    also(XP_FLY_MS + XP_SHOW_MS, (d) => { d.xp.show = false; });
  };
  /** Отметка: галочка нажимается, искры, счётчик вздрагивает, опыт. */
  const tick = (d: DemoState, kind: "habit" | "task", name: string) => {
    const it = (kind === "habit" ? d.habits : d.tasks).find((i) => i.t === name);
    if (!it) return;
    it.done = true;
    if (kind === "habit") { const h = it as Habit; if (h.need) h.n = h.need; }
    const k = `${kind}:${name}:mark`;
    d.pressed = k;
    d.burst = { k, n: ++d.seq };
    d.bump = { which: kind === "habit" ? "habits" : "tasks", n: ++d.seq };
    xpGain(d, k, kind === "habit" ? XP_HABIT : XP_TASK);
  };
  /** Правки списков после ответа. Отметка словами играет так же, как щелчок: галочка, искры, опыт; задача потом уходит вниз. */
  const fxs = (list: Fx[]) => {
    const marks = list.filter((x) => x[0] === "tick" || x[0] === "htick");
    at(250, (d) => {
      applyFx(d, list.filter((x) => x[0] !== "tick" && x[0] !== "htick"));
      for (const x of marks) tick(d, x[0] === "tick" ? "task" : "habit", x[1]);
    });
    for (const x of marks) {
      xpLand(x[0] === "tick" ? XP_TASK : XP_HABIT);
      if (x[0] === "tick") also(1100, (d) => applyFx(d, [x]));
    }
  };
  const lpOpen = (d: DemoState, kind: LpKind, more: Partial<Lp> = {}) => { d.lp = { kind, n: ++d.seq, ...more }; };
  const menusOff = (d: DemoState) => { d.menu = null; d.hover = null; d.hit = null; };
  const said = (o: Demo) => {
    send();
    reply({ pose: o.pose, text: o.rep ?? "", cards: o.cards, undo: !!o.cards, close: !o.cards, amend: o.cards ? "" : undefined });
    if (o.lp) { const k = o.lp; at(350, (d) => lpOpen(d, k, k === "hmark" ? { done: true } : {})); }
    if (o.fx) fxs(o.fx);
  };

  const sc = r.sc;
  if (sc === "mic") {
    at(500, (d) => { d.rec = true; });
    at(1900, (d) => { d.rec = false; d.pose = "think"; say(d, { text: "…", type: false }); });
    reply({ text: r.rep ?? "", heard: r.voice, cards: r.cards, undo: true, amend: "" });
    fxs(r.fx ?? []);
  } else if (sc === "amend") {
    const fix = r.say ?? "";
    at(300, (d) => { d.pose = "salute"; say(d, { text: "Записала.", cards: [{ kind: "event", title: "Врач", detail: "завтра в 15:00" }], amend: "", undo: true, type: false }); });
    go("bub:amend", 900, 0.3);
    hit();
    [...fix].forEach((_, i) => at(i ? 32 : 500, (d) => { if (d.bubble) d.bubble.amend = fix.slice(0, i + 1); }));
    at(650, (d) => {
      // Текст облачка заменяется ответом сервера без печати (amend.js amendShow; pipeline.ts — «Поправила.»).
      if (d.bubble) { d.bubble.amend = ""; d.bubble.text = "Поправила."; d.bubble.type = false; d.bubble.cards = [{ kind: "event", title: "Врач", detail: "завтра в 17:00", flash: true }]; }
      d.pose = "salute";
    });
  } else if (sc === "undo") {
    typeIn("купить хлеб");
    send();
    reply({ text: "Записала.", cards: [{ kind: "task", title: "Купить хлеб" }], undo: true, amend: "" });
    fxs([["task", "Купить хлеб"]]);
    press("bub:undo", 1000);
    at(350, (d) => { applyFx(d, [["untask", "Купить хлеб"]]); d.pose = "gasp"; say(d, { text: "Убрала, как будто и не было.", close: true }); }); // PERSONAS.strict.undone (server/src/personas.ts)
  } else if (sc === "tmenu") {
    const name = "Записаться к стоматологу", T = `task:${name}`;
    go(T, 600, 0.4);
    hit((d) => {
      d.hover = T;
      // Пункты и знаки — как в программе (desktop/renderer/clock.js, openTaskMenu).
      d.menu = { kind: "list", id: ++d.seq, at: "cursor", items: [{ text: "🔁 Повторять…" }, "hr", { text: "🕒 Задать время" }, { k: "mv", text: "↪ Перенести…" },
        { text: "⧉ Копия на завтра" }, { text: "✎ Переименовать" }, { text: "✓ Сделано" }, { text: "× Удалить задачу" }] };
    }, true);
    go("menu:mv", 900, 0.35);
    hit((d) => {
      d.menu = { kind: "list", id: ++d.seq, at: "same", items: [{ k: "tm", text: "На завтра", tail: "8 дек" }, { text: "Через неделю", tail: "14 дек" }, { text: "📅 Выбрать дату…" }] };
    });
    go("menu:tm", 800, 0.35);
    hit((d) => { d.hit = "menu:tm"; });
    at(320, (d) => { menusOff(d); applyFx(d, [["due", name, "завтра"]]); d.pose = "neutral"; say(d, { text: `Перенесла задачу «${name}» на 8 декабря, Вт`, undo: true }); });
  } else if (sc === "tails") {
    // Панель дел под ⏰ (решение 80, desktop/renderer/alarmside.js): щелчок по ⏰ открывает слева панель «Вчера N · Сегодня N».
    // Хвосты лежат во «Вчера», старый срок выше. Панель открывается с раскрытым первым рядом — [Перенести] [Пропустить] [✕]
    // (решение 82, alFocusFrom). Щелчок по значку — сделано (ряд остаётся с итогом и «↩»), раскрывается следующий ряд.
    // Рина молчит, пока панель открыта: ни позы, ни облачка.
    at(400, (d) => { d.inbox = 2; });
    go("ib", 1700);
    hit((d) => lpOpen(d, "alarm", { al: { rows: [{ t: "Отнести обувь в ремонт", when: "срок позавчера" }, { t: "Продлить полис", when: "срок вчера" }], focus: 0 } }));
    go("al:0:ki", 1600);
    hit((d) => {
      const row = d.lp?.al?.rows[0];
      if (row) row.res = "сделано";
      if (d.lp?.al) d.lp.al.focus = 1; // раскрытие переходит на следующий неразобранный ряд
      d.inbox = 1;
      // Опыт за задачу — без полёта «+N ✦»: отметка в панели дел зовёт xpGain(null, "task").
      d.xp.show = true; d.xp.pct = Math.min(100, d.xp.pct + XP_TASK * 0.6); d.xp.tag = `+${XP_TASK} ✦`; d.xp.glow = ++d.seq;
    });
    also(XP_TAG_MS, (d) => { d.xp.tag = null; });
    also(XP_SHOW_MS, (d) => { d.xp.show = false; });
    hold(900);
  } else if (sc === "repeat") {
    go("plan:Йога", 600, 0.5);
    hit((d) => {
      d.hover = "plan:Йога";
      // Как в программе (clock.js, openPlanMenu) у плана со временем.
      d.menu = { kind: "list", id: ++d.seq, at: "cursor", items: [{ k: "rp", text: "🔁 Повторять…" }, "hr", { text: "🕒 Изменить время" }, { text: "⌀ Убрать время" }, { text: "↪ Перенести…" },
        { text: "⧉ Копия на завтра" }, { text: "✎ Переименовать" }, { text: "✓ Состоялось" }, { text: "× Убрать из планов" }] };
    }, true);
    go("menu:rp", 900, 0.35);
    hit((d) => { d.hit = "menu:rp"; });
    at(280, (d) => { d.hit = null; d.menu = { kind: "repeat", id: ++d.seq, name: "Йога", time: "19:00", days: ["пн"], sum: "по пн в 19:00", next: "пн 14 дек · пн 21 дек · пн 28 дек …" }; });
    go("rp:ср", 1100);
    hit((d) => { if (d.menu?.kind === "repeat") { d.menu.days = ["пн", "ср"]; d.menu.sum = "по пн, ср в 19:00"; d.menu.next = "ср 9 дек · пн 14 дек · ср 16 дек …"; } });
    press("rp:go", 900);
    at(320, (d) => { menusOff(d); d.pose = "write"; say(d, { text: "Готово! «Йога» — по пн, ср в 19:00", extra: { kind: "made", text: "16 занятий на 8 недель" }, close: true }); });
  } else if (sc === "clash") {
    typeIn("стрижка сегодня в 14:30");
    send();
    // Вопрос — server/src/clash.ts clashLine; «Созвон» без конца, поэтому сдвиг на час после него (POINT_MINUTES): 15:30.
    // Кнопки — desktop/renderer/chat.js clashButtons; итог — pipeline.ts decideClash.
    reply({ pose: "salute", text: "Записала.\n⚠ В 14:30 у тебя уже «Созвон». Сдвинуть «Стрижка» на 15:30?", cards: [{ kind: "event", title: "Стрижка", detail: "сегодня в 14:30" }], acts: ["➜ Сдвинуть на 15:30", "Оставить"], undo: true });
    at(250, (d) => { d.plans.splice(2, 0, { time: "14:30", title: "Стрижка", color: PLAN_COLORS[4], fresh: true }); });
    press("bub:act0", 1000);
    at(350, (d) => {
      d.plans = d.plans.map((p) => (p.title === "Стрижка" ? { ...p, time: "15:30", fresh: true } : p));
      say(d, { text: "Сдвинула «Стрижка» на 15:30.", close: true });
    });
  } else if (sc === "remind") {
    at(400, (d) => { d.clock = "11:30"; d.sub = "сейчас"; d.now = true; d.pose = "remind"; say(d, { label: "Пора", hero: { time: "11:30", what: "Врач" }, text: "", acts: ["Иду", "+10 мин"], type: false }); });
    press("bub:act0", 2000);
    at(350, (d) => { d.pose = "salute"; d.bubble = null; d.hit = null; });
  } else if (sc === "ask") {
    // Вопрос и кнопки — как шлёт сервер (server/src/scheduler.ts habitQuestion, habitButtons).
    const q: Omit<Bubble, "id" | "type"> = { label: "Привычка", text: "🔁 Чтение — сегодня сделали?", acts: ["✅ Да", "⏰ Позже", "✖ Нет"] };
    at(400, (d) => { d.pose = "remind"; say(d, q); });
    hold(typeMs(q));
    press("bub:act0", 1000);
    at(320, (d) => { d.bubble = null; d.hit = null; d.pose = "streak"; tick(d, "habit", "Чтение"); });
    xpLand(XP_HABIT);
  } else if (sc === "hgroup") {
    // Строка группы раскрывается щелчком; привычки отмечаются как обычно. Последняя отметка закрывает группу: кольцо становится
    // галочкой, Рина говорит одну тихую строку (server/src/personas.ts groupDone) — отдельного уведомления нет.
    const gtick = (d: DemoState, name: string) => {
      const row = d.group?.rows.find((x) => x.t === name);
      if (!row) return;
      row.done = true;
      const k = `gmem:${name}:mark`;
      d.pressed = k;
      d.burst = { k, n: ++d.seq };
      d.bump = { which: "habits", n: ++d.seq };
      xpGain(d, k, XP_HABIT);
    };
    const line: Omit<Bubble, "id" | "type"> = { text: "„Вечер“: 3 из 3, всё сделано.", close: true };
    go("group:row", 700, 0.3);
    hit((d) => { if (d.group) d.group.open = true; });
    for (const name of ["Дневник", "План на завтра"]) {
      go(`gmem:${name}:mark`, 900);
      hit((d) => gtick(d, name));
      xpLand(XP_HABIT);
    }
    at(500, (d) => { d.pose = "done"; say(d, line); });
    hold(typeMs(line));
  } else if (sc === "hside") {
    go("habit:Чтение:t", 600, 0.2);
    hit((d) => lpOpen(d, "hside"));
    go("lp:do", 1700);
    hit((d) => { d.hit = "lp:do"; d.burst = { k: "lp:do", n: ++d.seq }; xpGain(d, "lp:do", XP_HABIT); d.pose = "streak"; });
    xpLand(XP_HABIT);
    at(480, (d) => { if (d.lp) d.lp.done = true; d.hit = null; const h = d.habits.find((x) => x.t === "Чтение"); if (h) h.done = true; });
  } else if (sc === "morning") {
    const s0 = baseState();
    // В утреннее письмо идут только задачи со сроком сегодня или раньше (server/src/morning.ts) — у копии таких нет:
    // фраза без задач, пилюля одна — погода со значком (desktop/renderer/notices.js morningParse).
    const m: Omit<Bubble, "id" | "type"> = { label: "Утро", text: "Доброе утро! Сегодня 4 плана.",
      extra: { kind: "morning", plans: s0.plans.slice(0, 3).map((p): [string, string] => [p.time, p.title]), note: "ещё 1 — в «Планах дня»", pills: ["☁ +4°"] },
      acts: ["Открыть день ←", "Всё письмо", "Реже такое"], less: 2 };
    at(400, (d) => { d.pose = "list"; say(d, m); });
    hold(typeMs(m));
    press("bub:act0", 1300);
    at(320, (d) => lpOpen(d, "tod"));
  } else if (sc === "away") {
    const a: Omit<Bubble, "id" | "type"> = { label: "Пока вас не было · 27 мин", text: "С возвращением! Пропущено одно напоминание.", close: true,
      extra: { kind: "recap", rows: [{ time: "14:30", what: "Созвон", sub: "прошло, пока вас не было", btn: "Перенести" }, { what: "Привычки: 1 вопрос", btn: "Ответить" }] } };
    at(0, (d) => { d.clock = "14:28"; d.sub = "через 2 мин"; d.plans = d.plans.slice(1); });
    at(500, (d) => { d.pose = "sleep"; d.folded = true; });
    at(2800, (d) => { d.folded = false; d.pose = "surprised"; d.clock = "14:55"; d.sub = "через 1 ч 5 мин"; d.plans = d.plans.slice(1); });
    at(1300, (d) => { d.pose = "letter"; say(d, a); });
    hold(typeMs(a));
  } else if (sc === "tick") {
    const name = "Записаться к стоматологу";
    go(`task:${name}:mark`, 600);
    hit((d) => { tick(d, "task", name); d.pose = "done"; });
    xpLand(XP_TASK);
    at(1100, (d) => applyFx(d, [["tick", name]]));
    go("plan:Врач:t", 900, 0.3);
    hit((d) => lpOpen(d, "tod", { spot: true }));
  } else if (r.say) {
    typeIn(r.say);
    said(r);
  }
  at(1200, (d) => { d.cur = null; d.click = null; });

  // Шаги «в стороне» могли встать не по порядку и уйти за конец основного хода: порядок — по времени, конец — последний шаг.
  const order = steps.map((s, i) => ({ s, i })).sort((a, b) => a.s.at - b.s.at || a.i - b.i).map((x) => x.s);
  return { steps: order, total: order.length ? order[order.length - 1].at : 0, start };
}

/** Состояние после шага: шаг правит копию, прежнее состояние не трогается. */
export function applyStep(s: DemoState, step: Step): DemoState {
  const d = structuredClone(s);
  step.fn(d);
  return d;
}

/** Итог сценария — то, что показывается сразу при prefers-reduced-motion. */
export function finalState(key: string | null): DemoState {
  const sc = script(key);
  let s = sc.start;
  for (const step of sc.steps) s = applyStep(s, step);
  // Итог стоит неподвижно: ни набранного в строке, ни летящих «+N ✦», ни открытого меню.
  return { ...s, input: "", rec: false, cur: null, click: null, burst: null, bump: null, pressed: null, xp: { ...s.xp, fly: null, tag: null, glow: 0 } };
}

/** Проигрывание: каждый шаг — своим таймером, в конце onDone. Возвращает отмену: после неё ни один шаг и onDone не сработают
 *  (смена примера, размонтирование). Таймеры подменяются в тесте. */
export function play(sc: Script, onStep: (step: Step) => void, onDone: () => void,
  timers: { set: (f: () => void, ms: number) => unknown; clear: (id: never) => void } = { set: (f, ms) => setTimeout(f, ms), clear: (id) => clearTimeout(id) }): () => void {
  let live = true;
  const ids = sc.steps.map((step) => timers.set(() => { if (live) onStep(step); }, step.at));
  ids.push(timers.set(() => { if (live) onDone(); }, sc.total + 50));
  return () => { live = false; ids.forEach((id) => timers.clear(id as never)); };
}
