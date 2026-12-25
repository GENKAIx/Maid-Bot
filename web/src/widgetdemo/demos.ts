// Сценарии живой копии виджета на экране «Возможности» (вариант В, ревью docs/review/ревью-возможности-2026-12-07.html).
// Здесь только данные: что сказать, что ответит Рина, что изменится в списках. Как это играется по шагам — engine.ts,
// как рисуется — DemoView.tsx. Ключ сценария = раздел + номер строки в списке возможностей (words0, tasks5…).

/** Вид карточки записи в облачке — как KIND в desktop/renderer/widget.js (значок и название берутся оттуда же, см. CARD_KIND). */
export type CardKind = "diary" | "event" | "task" | "date" | "memory" | "metric" | "money" | "habit" | "mark" | "edit" | "trait" | "note";
export interface Card { kind: CardKind; title: string; detail?: string; flash?: boolean; days?: string; time?: string; annual?: string; sum?: string }
/** Значок и название вида карточки — дословно KIND из desktop/renderer/widget.js. */
export const CARD_KIND: Record<CardKind, [string, string]> = {
  diary: ["📓", "Дневник"], event: ["📅", "План"], task: ["✅", "Задача"], date: ["🎂", "Дата"], memory: ["🧠", "Память"],
  metric: ["📊", "Показатель"], money: ["💰", "Деньги"], habit: ["🔁", "Привычка"], mark: ["✔", "Отметка"], edit: ["✎", "Правка"],
  trait: ["🛡", "Профиль"], note: ["📝", "Заметка"],
};

/** Что у новой привычки справа от названия: час напоминания, норма «N раз в день», курс на N дней. */
export interface HabitMore { time?: string; need?: number; course?: number }
/** Правка списков: новая задача (со сроком), новая привычка, отметка задачи или привычки, новый срок, убрать задачу. */
export type Fx =
  | ["task", string, string?]
  | ["habit", string, HabitMore?]
  | ["tick", string]
  | ["htick", string]
  | ["due", string, string]
  | ["untask", string];

/** Что открыть в левой панели: графики трат, сна, веса, игр; привычка; «Планы дня» на сегодня, субботу, воскресенье;
 *  панель дел под ⏰ (alarm). */
export type LpKind = "spend" | "sleep7" | "sleep8" | "weight" | "games" | "hmark" | "hside" | "tod" | "sat" | "sun" | "alarm";
/** Сценарий со своим ходом (без «фраза → ответ»): голос, поправка, отмена, меню задачи, хвосты в панели дел ⏰, повтор, пересечение, «Пора»,
 *  напоминание о привычке, привычка слева, утро, дневная дремота, отметка щелчком. */
export type Scene = "mic" | "miniMic" | "amend" | "manual" | "undo" | "tmenu" | "taskGroups" | "taskGroupAuto" | "tails" | "repeat" | "clash" | "remind" | "reschedule" | "ask" | "hgroup" | "hside" | "hlater" | "morning" | "nap" | "tick" | "sameTime";

export interface Demo {
  /** Фраза, которую «печатают» в строке ввода (или в строке поправки — у words4). */
  say?: string;
  /** Свой ход сценария; без него — «фраза → ответ». */
  sc?: Scene;
  /** Что «сказали» голосом (words1, words10). */
  voice?: string;
  /** Поза Рины при ответе (файл /maid/<поза>.webp); без неё — write. */
  pose?: string;
  /** Ответ Рины. */
  rep?: string;
  cards?: Card[];
  /** Что меняется в списках после ответа. */
  fx?: Fx[];
  /** Что уже лежит в списках до начала примера. */
  pre?: Fx[];
  lp?: LpKind;
}

const task = (title: string, detail?: string): Card => ({ kind: "task", title, detail });
const metric = (title: string, detail: string): Card => ({ kind: "metric", title, detail });

export const DEMOS: Record<string, Demo> = {
  // Запись словами
  words0: { say: "завтра в 15 врач, купить хлеб, спал 7 часов", rep: "Записала три дела.", cards: [{ kind: "event", title: "Врач", detail: "завтра в 15:00" }, task("Купить хлеб"), metric("Сон", "7 часов")], fx: [["task", "Купить хлеб"]] },
  words1: { sc: "mic", voice: "купить корм коту", rep: "Записала.", cards: [task("Купить корм коту")], fx: [["task", "Купить корм коту"]] },
  words3: { say: "встреча в 7", pose: "think", rep: "Встреча в 7 утра или в 7 вечера?" },
  words4: { say: "не в 15, а в 17", sc: "amend" },
  words5: { sc: "undo" },
  words6: { say: "сколько я потратил на еду в ноябре?", pose: "neutral", rep: "На еду в ноябре ушло 18 400 ₽." },
  words8: { sc: "manual" },
  words10: { sc: "miniMic", voice: "забрать заказ", rep: "Записала.", cards: [task("Забрать заказ")], fx: [["task", "Забрать заказ"]] },
  // Задачи
  tasks0: { say: "купить хлеб", rep: "Записала.", cards: [task("Купить хлеб")], fx: [["task", "Купить хлеб"]] },
  tasks1: { say: "до пятницы сдать отчёт", rep: "Записала.", cards: [task("Сдать отчёт", "до пятницы")], fx: [["task", "Сдать отчёт", "пт"]] },
  tasks2: { say: "хлеб купил", pre: [["task", "Купить хлеб"]], pose: "done", rep: "Отметила.", cards: [{ kind: "mark", title: "Купить хлеб" }], fx: [["tick", "Купить хлеб"]] },
  tasks3: { say: "перенеси отчёт на понедельник", pre: [["task", "Сдать отчёт", "пт"]], rep: "Перенесла.", cards: [{ kind: "edit", title: "Сдать отчёт", detail: "срок в понедельник" }], fx: [["due", "Сдать отчёт", "пн"]] },
  tasks5: { sc: "tmenu" },
  tasks6: { sc: "tails" },
  tasks10: { sc: "taskGroups" },
  tasks11: { sc: "taskGroups", say: "Перенеси купить чай в группу Подарки", rep: "Готово! «Купить чай» теперь в группе «Подарки».", pose: "salute" },
  tasks12: { sc: "taskGroupAuto", say: "Купить гирлянду", rep: "Записала в группу «Новый год».", cards: [task("Купить гирлянду", "Новый год")] },
  // Планы и даты
  plans0: { say: "в субботу с 12 до 14 тренировка", pose: "salute", rep: "Записала.", cards: [{ kind: "event", title: "Тренировка", detail: "суббота, 12:00–14:00" }], lp: "sat" },
  plans1: { say: "перенеси тренировку на воскресенье", rep: "Перенесла.", cards: [{ kind: "edit", title: "Тренировка", detail: "воскресенье, 12:00–14:00" }], lp: "sun" },
  plans3: { sc: "repeat" },
  plans4: { sc: "clash" },
  plans5: { sc: "remind" },
  plans6: { say: "день рождения мамы 3 мая", rep: "Теперь буду напоминать каждый год.", cards: [{ kind: "date", title: "День рождения мамы", annual: "3 мая" }] },
  plans7: { sc: "reschedule" },
  // Привычки
  habits0: { say: "зарядка по будням в 7:30", pose: "done", rep: "Завела привычку.", cards: [{ kind: "habit", title: "Зарядка", days: "12345", time: "7:30" }], fx: [["habit", "Зарядка", { time: "7:30" }]] },
  habits1: { say: "хочу пить воду 8 раз в день", pose: "done", rep: "Завела привычку.", cards: [{ kind: "habit", title: "Пить воду", detail: "8 раз в день" }], fx: [["habit", "Пить воду", { need: 8 }]] },
  habits2: { say: "хочу 30 дней пить витамины", pose: "done", rep: "Завела привычку.", cards: [{ kind: "habit", title: "Витамины", detail: "30 дней" }], fx: [["habit", "Витамины", { course: 30 }]] },
  habits3: { say: "зарядку сделал", pre: [["habit", "Зарядка"]], pose: "done", rep: "Отметила.", cards: [{ kind: "mark", title: "Зарядка", detail: "сегодня сделано" }], fx: [["htick", "Зарядка"]], lp: "hmark" },
  habits4: { sc: "ask" },
  habits7: { sc: "hgroup" },
  habits8: { sc: "hside" },
  habits10: { sc: "hlater" },
  // Дневник
  diary0: { say: "лёг в 1:00, встал в 8:00, на обед борщ", rep: "Записала в дневник.", cards: [metric("Сон", "7 часов"), { kind: "diary", title: "Обед: борщ", detail: "еда" }], lp: "sleep7" },
  diary1: { say: "болит голова с утра, выпил таблетку", rep: "Записала в дневник.", cards: [{ kind: "diary", title: "Болит голова с утра, таблетка", detail: "здоровье" }] },
  diary2: { say: "когда я последний раз был у врача?", pose: "neutral", rep: "У врача вы были 12 ноября." },
  diary4: { say: "посмотреть «Дюну»", rep: "Записала.", cards: [{ kind: "note", title: "«Дюна»", detail: "полка «Фильмы»" }] },
  // Обзор
  stats1: { say: "лёг в 1:00, встал в 9:00", rep: "Записала.", cards: [metric("Сон", "8 часов")], lp: "sleep8" },
  stats2: { say: "вес 74,5", rep: "Записала.", cards: [metric("Вес", "74,5 кг")], lp: "weight" },
  stats3: { say: "прошёл 9000 шагов", rep: "Записала.", cards: [metric("Шаги", "9000")] },
  stats4: { say: "такси 450", rep: "Записала.", cards: [{ kind: "money", title: "Такси", detail: "транспорт", sum: "−450 ₽" }], lp: "spend" },
  stats8: { say: "сколько я играл на этой неделе?", pose: "neutral", rep: "За неделю в играх 9 часов.", lp: "games" },
  // Рина
  rina0: { sc: "morning" },
  rina7: { say: "у меня аллергия на орехи", rep: "Запомнила.", cards: [{ kind: "trait", title: "Аллергия на орехи" }] },
  rina8: { sc: "nap" },
  // Виджет и Telegram
  channels0: { sc: "tick" },
  channels1: { sc: "sameTime" },
};

export const DEMO_KEYS: string[] = Object.keys(DEMOS);
