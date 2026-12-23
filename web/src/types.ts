// Что отдаёт сервер (server/src/db.ts, api/*.ts). Поля — как в базе.

export interface EventRow {
  id: number;
  group_id?: number | null;
  title: string;
  date_iso: string;
  time: string | null;
  end_time: string | null;
  details: string;
  status: string;
  /** Повтор серии — только у первого плана серии ('' — не повторяется); series — id первого плана у копий. С сервера как есть. */
  repeat?: string | null;
  series?: number | null;
}
export interface TaskGroup {
  icon?: string;
  id: number;
  title: string;
  color: number;
  style: "tint" | "outline" | "plain";
  pos: number;
  open: number;
  done: number;
}
export interface TaskGroupsData {
  group_icons?: boolean;
  task_groups?: TaskGroup[];
  event_groups?: boolean;
  ungrouped_tasks?: { open: number; done: number; icon?: string };
}
export interface TaskRow {
  group_id?: number | null;
  id: number;
  title: string;
  priority: string;
  category: string;
  due_date: string | null;
  notes: string;
  status: string;
  /** Свой порядок (перетащили в виджете, POST /api/tasks/order): меньше — выше; null — не расставляли. */
  pos?: number | null;
  /** «Оставить» в уборке списка виджета (шаг 59, решение 87): когда оставили; 30 дней задача не попадает в отбор давних. */
  kept_at?: string | null;
  /** Готовое с сервера (/api/today, К-05 шаг 2): место в списке (с 0), метка срока «вчера»/«пт»/«12 нояб», «через 7 дней».
   *  Нет (старый сервер, /api/tasks) — сайт считает сам по тем же правилам (taskorder.ts). */
  rank?: number;
  due_text?: string | null;
  wake_text?: string | null;
}
/** Заметка «на потом» (экран «Заметки»): полка shelf, оценка rating — у готовой. */
export interface NoteRow {
  id: number;
  shelf: string;
  title: string;
  note: string;
  status: string;
  rating: number | null;
  created_at: string;
  closed_at: string | null;
}
/** Полка заметок; rated — у готового спрашивают оценку (фильмы, сериалы, игры, книги). */
export interface NoteShelf { key: string; title: string; rated: boolean }
export interface DateItem {
  id: number;
  title: string;
  date_iso: string;
  type: string;
  person: string;
  yearly: number;
  on: string;
  inDays: number;
  age: number | null;
  /** Год настоящий (год рождения), а не год записи — сервер report.ts yearKnown. */
  year_known: boolean;
}
export interface DiaryRow {
  id: number;
  day_key: string;
  section: string;
  topic: string;
  text: string;
  created_at: string;
  /** Только у «Итога»: что из записей этого сообщения потом удалили (решение 84) — тихий чип «отменено: …». */
  gone?: string[];
  /** Только у «Итога»: сообщение дало планы, даты или сроки задач на другие дни (решение 86) — эмодзи дню по нему не ставится. */
  ahead?: boolean;
}
/** План или важная дата для эмодзи календаря дневника (GET /api/diary/plans, решение 86): эмодзи по названию — на day. */
export interface DiaryPlan {
  kind: "plan" | "date";
  id: number;
  title: string;
  details: string;
  /** День плана или наступление даты. */
  day: string;
  time: string | null;
  end_time: string | null;
  remind: string;
  /** active, done (состоялся). */
  status: string;
  /** Вид даты (birthday…) — только у даты. */
  type?: string;
  /** Сообщение, которым записали: день и текст. Записанное руками — без него. */
  said?: { day: string; text: string };
}
export interface HabitToday {
  id: number;
  title: string;
  times: string[];
  status: "done" | "skipped" | null;
  streak: number;
  done: number;
  planned: number;
  /** Курс со сроком («пить Аевит месяц»): каждый день срока; null — обычная привычка. */
  course?: { day: string; s: "done" | "miss" | "today" | "wait" | "rest" }[] | null;
  /** Когда отметили (26.11.2026, сервер — в поясе человека): «ЧЧ:ММ»; at_day — день отметки «ГГГГ-ММ-ДД», только если
   *  отметили задним числом. Нет отметки или минус в полночь — null. */
  at_time?: string | null;
  at_day?: string | null;
  /** ×N (27.11.2026): сколько раз отмечено сегодня и сколько нужно (per_day); отмечено не всё — status null и count < need. */
  count?: number;
  need?: number;
  /** Группа привычки (шаг 60; null — без группы) и «её спрашивает письмо группы»; старый сервер — полей нет. */
  group_id?: number | null;
  in_letter?: boolean;
}
/** Группа привычек на день (server/src/habitgroups.ts GroupView; GET /api/today → habit_groups, GET /api/habits → groups):
 *  настройки и счёт дня. time '' — общее время вопросов; win_from и win_to '' — окна нет; need 0 — «сделаны все».
 *  total, done — привычки группы, у которых этот день по расписанию, и сколько из них сделано; need_today — сколько достаточно;
 *  closed — группа засчитана; over — спрашивать больше не о чем; next — ближайший её день (когда не due); members — живые
 *  привычки по порядку человека; left — неотмеченные сегодня. */
export interface HabitGroup {
  icon?: string;
  id: number;
  title: string;
  color: number;
  pos: number | null;
  show: "row" | "open";
  remind: "together" | "each" | "off";
  time: string;
  win_from: string;
  win_to: string;
  late: boolean;
  days: string;
  need: number;
  streak_on: boolean;
  paused: boolean;
  paused_until: string | null;
  due: boolean;
  total: number;
  done: number;
  marked: number;
  need_today: number;
  closed: boolean;
  over: boolean;
  streak: number;
  next: string | null;
  at: string | null;
  open_now: boolean;
  members: number[];
  left: number[];
}
/** Клетка группы в сетке «Привычки»: done — группа засчитана, part — сделано не всё, none — ничего, rest — не её день. */
export interface HabitGroupCell { day: string; state: "done" | "part" | "rest" | "none"; done: number; total: number }
export type HabitGroupRow = HabitGroup & { cells: HabitGroupCell[] };
/** Удалённая группа привычек в корзине (GET /api/trash → habit_groups): habits — сколько привычек в ней было. */
export interface TrashHabitGroup { id: number; title: string; color: number; habits: number; deleted_at: string | null }
/** «Завершённые» на странице «Привычки» (GET /api/habits → finished): done из planned — за весь срок, best — лучшая серия. */
export interface HabitFinished {
  id: number;
  title: string;
  start_date: string;
  end_date: string;
  /** Когда закончили вручную (UTC ISO); null — кончилась по сроку сама. */
  finished_at: string | null;
  /** Когда создана (UTC ISO, habits.created_at) — «История привычек»; старый сервер — нет. */
  created_at?: string;
  done: number;
  planned: number;
  best: number;
}
/** Привычку вернули (корзина, «Завершённые», продлили срок), а её группа уже полна: она вернулась без группы. В ответе
 *  POST /api/habits/:id — поле ungrouped: id и title — группа, text — строка для человека (сервер, groupFullLine).
 *  «Вернуть» группу (POST /api/habit-groups/:id) отдаёт ungrouped массивом таких записей: id и title — привычка, которой не
 *  хватило места, text — та же строка. Плашку собирает habitview.ts backText. */
export interface HabitUngrouped { id: number; title: string; text: string }
/** Удалённая привычка в корзине (GET /api/trash → habits, status 'stopped'): deleted_at — когда удалили (UTC ISO). */
export interface TrashHabit {
  id: number;
  title: string;
  start_date: string;
  end_date: string | null;
  finished_at: string | null;
  deleted_at: string;
}
export interface MetricRow {
  id: number;
  day_key: string;
  key: string;
  label: string;
  value: number;
  unit: string;
  note: string;
  source: string;
}
export interface MoneyRow {
  id: number;
  day_key: string;
  kind: "income" | "expense";
  amount: number;
  currency: string;
  category: string;
  note: string;
}
export interface ActivityRow {
  day_key: string;
  source: string;
  active_sec: number;
  afk_sec: number;
  apps: { name: string; sec: number }[];
  games: { name: string; sec: number }[];
  /** Секунды программ по часам суток 0–23 (программа на ПК с 0.1.117); дни прежних версий — пусто. */
  hours?: { name: string; h: number[] }[];
}

export interface DayData {
  day: string;
  events: EventRow[];
  diary: DiaryRow[];
  habits: HabitToday[];
  metrics: MetricRow[];
  money: MoneyRow[];
  activity: ActivityRow[];
}
export interface TodayData extends DayData, TaskGroupsData {
  persona: string;
  tz?: string;
  overnight?: EventRow[];
  done_today?: { id: number; title: string; done_at: string }[];
  upcoming: EventRow[];
  tasks: TaskRow[];
  /** «Просыпается за N дней» с сервера; нет (старый сервер) — TASK_WAKE сайта. */
  task_wake?: number;
  /** Группы привычек (шаг 60): счёт сегодняшнего дня; нет — старый сервер. */
  habit_groups?: HabitGroup[];
  /** Сколько давних задач ждёт уборки списка (решение 87, taskstale.ts); нет — старый сервер. */
  stale_n?: number;
  dates: DateItem[];
}

export interface HabitMonthRow {
  id: number;
  title: string;
  days: string;
  times: string[];
  start_date: string;
  end_date: string | null;
  quiet?: number;
  /** Сколько раз в день (×N, 27.11.2026): 1..12, у обычной — 1. */
  per_day?: number;
  /** Цикл (03.12.2026): раз в сколько дней от every_from (нет — от start_date); 1 — по дням недели. */
  every?: number;
  every_from?: string | null;
  /** Строка расписания «135» (в ответе месяца days — уже клетки). */
  week?: string;
  /** Группа (шаг 60): номер или null; group_pos — место в группе; own_days / own_remind — 1 «Свои», 0 «Как у группы»;
   *  own — свои дни и время, как в базе (times — JSON-строка); week, every, times, quiet выше — уже действующие. */
  group_id?: number | null;
  group_pos?: number | null;
  own_days?: number;
  own_remind?: number;
  own?: { days: string; every: number; every_from: string | null; times: string; quiet: number };
  in_letter?: boolean;
  days_: never;
}
export interface HabitMonth {
  group_icons?: boolean;
  month: string;
  today: { habit: { id: number; title: string }; status: "done" | "skipped" | null; count?: number; need?: number; streak: number; doneDays: number; plannedDays: number; at_time?: string | null; at_day?: string | null }[];
  /** amount — сколько сделано за день, если человек сам назвал число («прочитал 35 страниц»); unit — «стр.», «км».
   *  at_time / at_day — когда отметили (как HabitToday; у ×N — последняя отметка). count из need — ×N: status null и count > 0 —
   *  отмечено не всё (клетка заполнена снизу). Завершённых здесь нет — они в finished. */
  habits: (Omit<HabitMonthRow, "days_" | "days"> & { days: { day: string; due: boolean; status: string | null; count?: number; need?: number; amount?: number | null; unit?: string; at_time?: string | null; at_day?: string | null }[] })[];
  /** «Завершённые»: свежие (по концу срока) сверху. */
  finished?: HabitFinished[];
  /** Общее время вопросов из настроек (habit_first, habit_last). */
  ask?: { first: string; last: string };
  /** Группы привычек (шаг 60) с клетками того же промежутка; нет — старый сервер. */
  groups?: HabitGroupRow[];
}

export interface Reply {
  groupChoice?: { messageId: number; groups: { id: number; title: string }[]; title: string; moving: boolean; candidates?: { id: number; label: string }[]; targetGroupId?: number };
  text: string;
  emotion: string;
  messageId: number;
  undoable: boolean;
  duplicate?: boolean;
  /** Дни, о которых ответ на вопрос (ГГГГ-ММ-ДД). */
  days?: string[];
  /** План лёг на занятое время: кнопки «Сдвинуть на shiftTo» (если не null) и «Оставить» (POST /api/clash). */
  clash?: { eventId: number; withId: number; shiftTo: string | null };
  /** Разобрать не вышло: фраза лежит на сервере несохранённой — «Повторить» (POST /api/messages/:id/retry) или
   *  «Оставить заметкой» (POST /api/messages/:id/note). */
  failed?: boolean;
  /** Уточняющий вопрос: ничего не записано, сервер ждёт ответ. Крестик — POST /api/messages/:id/dismiss. */
  clarify?: boolean;
  /** Номер другого сообщения, чей уточняющий вопрос всё ещё ждёт после этого ответа (пришла картинка, «какая погода?»,
   *  или разбор ответа на вопрос упал): вопрос остаётся на экране (replyview.ts stillAsked). */
  waiting?: number;
  /** Вопрос «добавить?» (привычки, задачи из рассказа): кнопки, ответ — POST /api/proposals/:id. */
  proposal?: Proposal;
}

/** server/src/pipeline.ts proposalView. remind — «добавить и напоминать» (подпись кнопки), add — подпись «Добавить …». */
export interface Proposal {
  id: number;
  group?: { title: string; icon: string; color: number; titles: string[] };
  items: { kind: "habit" | "task"; title: string; detail: string }[];
  picked: number[];
  remind: { label: string } | null;
  status: string;
  add: string;
}

/** GET /api/habits/:id/stats (server/src/habits.ts, habitStatsOf). */
export type HabitStatCell = "done" | "miss" | "today" | "wait" | "rest" | "off";
export interface HabitStats {
  id: number;
  title: string;
  start_date: string;
  end_date: string | null;
  /** Цикл «через день» (every > 1) от every_from; 1 или нет — по дням недели. */
  every?: number;
  every_from?: string;
  /** k — чем был не сделанный день: skip — пропуск, part — отмечено не всё (p — доля 0..1, заливка снизу). */
  year: { day: string; s: HabitStatCell; k?: "skip" | "part"; p?: number }[];
  streak: number;
  best: number;
  rate30: { done: number; planned: number };
  rate90: { done: number; planned: number };
  total: { done: number; planned: number };
  weekdays: { done: number; planned: number }[];
  months: { month: string; done: number; planned: number }[];
  /** Сколько сделано — если человек хоть раз называл число: суммы за неделю (с пн), месяц, всё время, лучший день, 30 дней. */
  amount?: { unit: string; week: number; month: number; total: number; best: { day: string; value: number }; days: { day: string; value: number | null }[] } | null;
  /** «Во сколько отмечали» (27.11.2026): весь срок (from — начало, to — сегодня или конец срока); points — каждая отметка того же
   *  дня (n — номер в дне, с 1), время в поясе человека; gap — у первой точки дня, если до неё был день по расписанию без отметок;
   *  remind — время напоминаний, как у 🔔; per_day — сколько раз в день. */
  mark_times?: MarkTimes;
}
export interface MarkTimes {
  from: string;
  to: string;
  per_day: number;
  points: { day: string; time: string; min: number; gap: boolean; n: number }[];
  remind: string[];
}
/** POST /api/habits/:id/mark: что теперь у дня — count из need, status — закрыт ли день (null — не отмечен или отмечено не всё). */
export interface HabitMarkReply {
  text: string;
  count: number;
  need: number;
  status: "done" | "skipped" | null;
  /** Реплика «группа закрыта», если эта отметка закрыла группу привычки (она же дописана к text); иначе поля нет. */
  group_line?: string;
}
