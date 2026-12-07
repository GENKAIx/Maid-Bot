// Список возможностей для экрана «Рина → Возможности» (screens/Features.tsx; решение владельца 07.12.2026, вариант В ревью
// docs/review/ревью-возможности-2026-12-07.html): восемь разделов, в каждом строки «название, польза, фраза, где открыть».
// Пример строки играет копия виджета (widgetdemo/WidgetDemo.tsx) по ключу demo; сами сценарии — widgetdemo/demos.ts.
// Настоящих данных список не трогает и к серверу не ходит. Новая возможность для человека — новая строка здесь.
// Тексты — безлично или на «вы», «Рина»; проверка — web/test/features.test.ts.

export type Place = "site" | "widget" | "telegram";
export const PLACE_NAMES: Record<Place, string> = { site: "Сайт", widget: "Виджет", telegram: "Telegram" };

export interface FeatureRow {
  /** Устойчивое имя строки (якорь, ключ открытого примера). */
  id: string;
  title: string;
  /** Польза одной-двумя фразами. */
  text: string;
  /** Что сказать Рине; res — что из этого выйдет (читается в карточке примера). */
  say?: string;
  res?: string;
  /** «Где: …» — словами; go — адрес экрана сайта для «Открыть» (есть не у всех). */
  where?: string;
  go?: string;
  /** Где работает; без where строка пишет «Сайт · Виджет · Telegram». */
  on: Place[];
  /** Только в программе на компьютере. */
  pc?: boolean;
  /** Ключ сценария копии виджета (widgetdemo/demos.ts DEMOS). */
  demo?: string;
  /** Место в «С чего начать» (1..7). */
  top?: number;
}
export interface FeatureSection { id: string; title: string; lead: string; rows: FeatureRow[] }

export const SECTIONS: FeatureSection[] = [
  { id: "words", title: "Запись словами", lead: "Пишите как есть. Рина сама решит, куда это положить.", rows: [
    { id: "phrase-many", title: "Одна фраза, несколько записей", text: "План, задача и сон из одного сообщения лягут каждый на своё место.", say: "завтра в 15 врач, купить хлеб, спал 7 часов", res: "План на завтра в 15:00, задача «Купить хлеб» и запись о сне", on: ["site", "widget", "telegram"], demo: "words0", top: 1 },
    { id: "voice", title: "Голос", text: "Нажмите микрофон и скажите. Запишется так же, как текст.", where: "Микрофон в строке ввода", on: ["site", "widget", "telegram"], demo: "words1", top: 2 },
    { id: "photo", title: "Фото", text: "Чек станет тратой, билет планом, список задачами.", where: "Кнопка «+» в строке ввода, Ctrl+V или фото в Telegram", on: ["site", "widget", "telegram"] },
    { id: "clarify", title: "Уточняющий вопрос", text: "Если час или день неясен, Рина переспросит один раз.", say: "встреча в 7", res: "Рина уточнит: утра или вечера", on: ["site", "widget", "telegram"], demo: "words3" },
    { id: "amend", title: "Поправка к ответу", text: "Если ошиблись в часе, напишите в строке «поправить этот ответ…» под ответом: поменяется только эта запись.", say: "не в 15, а в 17", res: "Время плана меняется на 17:00, остальное на месте", where: "Виджет, строка под ответом Рины", on: ["widget"], pc: true, demo: "words4" },
    { id: "undo", title: "«Отменить» у ответа", text: "Убирает всё, что записал этот ответ.", where: "Кнопка под ответом Рины", on: ["site", "widget", "telegram"], demo: "words5" },
    { id: "ask-past", title: "Вопрос по своим записям", text: "Спросите о прошлом. Суммы считает программа по вашим записям.", say: "сколько я потратил на еду в ноябре?", res: "Сумма за месяц по категории «еда»", on: ["site", "widget", "telegram"], demo: "words6", top: 7 },
    { id: "quick-entry", title: "Быстрая запись из любой программы", text: "Alt+Shift+Пробел открывает строку ввода поверх других окон. Сочетание можно сменить в настройках виджета.", where: "Клавиши Alt+Shift+Пробел", on: ["widget"], pc: true, top: 3 },
  ] },
  { id: "tasks", title: "Задачи", lead: "Дела без часа: записать, отметить, перенести.", rows: [
    { id: "task-words", title: "Задача словами", text: "Дело без времени Рина кладёт в задачи.", say: "купить хлеб", res: "Задача «Купить хлеб» без срока", on: ["site", "widget", "telegram"], demo: "tasks0" },
    { id: "task-due", title: "Срок словами", text: "Дело «к дню» становится задачей со сроком.", say: "до пятницы сдать отчёт", res: "Задача «Сдать отчёт» со сроком в пятницу", on: ["site", "widget", "telegram"], demo: "tasks1" },
    { id: "task-done-words", title: "Отметить словами", text: "Скажите, что сделали. Рина найдёт открытую задачу и закроет.", say: "хлеб купил", res: "Задача «Купить хлеб» отмечена", on: ["site", "widget", "telegram"], demo: "tasks2" },
    { id: "task-move-words", title: "Перенести словами", text: "Новый срок одной фразой.", say: "перенеси отчёт на понедельник", res: "Задача «Сдать отчёт»: срок переходит на понедельник", on: ["site", "widget", "telegram"], demo: "tasks3" },
    { id: "task-sheet", title: "Лист «Новая задача»", text: "Название, категория, срок, «Важная» и заметка в одном листе. Открывается кнопкой «Параметры».", where: "Планы → Задачи", go: "/plans/tasks", on: ["site"] },
    { id: "task-menu", title: "Меню задачи", text: "Перенести, задать время, копия на завтра, повторять. На сайте меню открывается у задачи со сроком в «Неделе», в виджете правой кнопкой.", where: "Планы → Неделя", go: "/plans", on: ["site", "widget"], demo: "tasks5" },
    { id: "task-overdue", title: "Разбор просроченного", text: "Задачи с прошедшим сроком ждут под будильником: щелчок по значку — сделано, по строке — перенести, пропустить или удалить.", where: "Виджет, панель дел под будильником", on: ["widget"], pc: true, demo: "tasks6" },
    { id: "task-table", title: "Таблица всех задач", text: "Сверху график добавленного и сделанного по месяцам. Ниже отбор по категории, поиск, открытые и закрытые.", where: "Планы → Задачи", go: "/plans/tasks", on: ["site"] },
    { id: "task-stats", title: "Подробная статистика", text: "Динамика по дням, календарь закрытий за полгода и разбор по категориям.", where: "Планы → Задачи → Подробная статистика", go: "/plans/tasks/stats", on: ["site"] },
  ] },
  { id: "plans", title: "Планы и даты", lead: "Всё, у чего есть день и время.", rows: [
    { id: "plan-words", title: "План одной фразой", text: "День, начало и конец понимаются из фразы.", say: "в субботу с 12 до 14 тренировка", res: "План «Тренировка», суббота, 12:00–14:00", on: ["site", "widget", "telegram"], demo: "plans0" },
    { id: "plan-move-words", title: "Перенос словами", text: "Скажите, куда перенести.", say: "перенеси тренировку на воскресенье", res: "План «Тренировка» переходит на воскресенье", on: ["site", "widget", "telegram"], demo: "plans1" },
    { id: "week", title: "Неделя шкалой времени", text: "Планы блоками по часам. Блок можно перетащить и растянуть.", where: "Планы → Неделя", go: "/plans", on: ["site"], top: 5 },
    { id: "plan-repeat", title: "Повторяющийся план", text: "Каждые несколько дней или по дням недели. Править можно одно занятие или весь повтор. В виджете: правая кнопка по плану, «Повторять…».", where: "Планы → Неделя, щелчок по плану", go: "/plans", on: ["site", "widget"], demo: "plans3" },
    { id: "plan-clash", title: "Пересечение планов", text: "Если время занято, Рина предложит сдвинуть план на свободный час или оставить как есть.", on: ["site", "widget", "telegram"], demo: "plans4" },
    { id: "plan-remind", title: "Напоминания о плане", text: "В начале дня, за час, за 5 минут или в момент события. У отдельного плана можно задать своё напоминание в его листе.", where: "Рина → Персонализация", go: "/persona", on: ["site", "widget", "telegram"], demo: "plans5" },
    { id: "dates", title: "Важные даты", text: "Дни рождения и годовщины повторяются каждый год. Рина напомнит заранее.", say: "день рождения мамы 3 мая", res: "Дата «День рождения мамы», 3 мая, каждый год", where: "Планы → Даты", go: "/plans/dates", on: ["site", "widget", "telegram"], demo: "plans6" },
    { id: "weather", title: "Погода утром", text: "В утреннем письме строка о погоде рядом с планами. Нужен город в «О вас».", where: "Рина → Персонализация", go: "/persona", on: ["site", "widget", "telegram"] },
  ] },
  { id: "habits", title: "Привычки", lead: "То, что повторяется: завести, отмечать, видеть серию.", rows: [
    { id: "habit-words", title: "Привычка словами", text: "Дни и время напоминания понимаются из фразы.", say: "зарядка по будням в 7:30", res: "Привычка «Зарядка», пн–пт, напоминание в 7:30", on: ["site", "widget", "telegram"], demo: "habits0", top: 4 },
    { id: "habit-count", title: "Несколько раз в день", text: "У привычки с нормой отметки идут счётом: «5/8».", say: "хочу пить воду 8 раз в день", res: "Привычка «Пить воду», 8 раз в день", on: ["site", "widget", "telegram"], demo: "habits1" },
    { id: "habit-course", title: "Курс на несколько дней", text: "Витамины, таблетки или любое дело на срок: видно «день 3 из 30».", say: "хочу 30 дней пить витамины", res: "Привычка «Витамины» на 30 дней: день 1 из 30", on: ["site", "widget", "telegram"], demo: "habits2" },
    { id: "habit-done-words", title: "Отметить словами", text: "Скажите, что сделали, и отметка встанет за сегодня.", say: "зарядку сделал", res: "Привычка «Зарядка» отмечена за сегодня", on: ["site", "widget", "telegram"], demo: "habits3" },
    { id: "habit-ask", title: "Вопрос с кнопками", text: "Рина спросит в назначенное время: «Да», «Позже» или «Нет». Ответ одним нажатием, в том числе из уведомления.", on: ["site", "widget", "telegram"], demo: "habits4" },
    { id: "habit-grid", title: "Сетка отметок", text: "Щелчок по клетке ставит отметку, второй щелчок меняет её на пропуск. Снять отметку: правая кнопка или долгое нажатие.", where: "Планы → Привычки", go: "/habits", on: ["site"] },
    { id: "habit-streak", title: "Серия и рекорд", text: "Сколько дней подряд и лучший результат.", where: "Планы → Привычки", go: "/habits", on: ["site", "widget"] },
    { id: "habit-stats", title: "Статистика привычки", text: "В какие часы отмечали, по дням недели, год по месяцам.", where: "Планы → Привычки", go: "/habits", on: ["site"] },
    { id: "habit-side", title: "Привычка в левой панели виджета", text: "Последние дни точками, «Сделано» и «Пропустить» рядом.", where: "Виджет, щелчок по привычке", on: ["widget"], pc: true, demo: "habits8" },
    { id: "habit-history", title: "История привычек", text: "Законченные привычки и курсы с их итогами.", where: "Планы → Привычки, ссылка «История привычек» внизу", go: "/habits/history", on: ["site"] },
  ] },
  { id: "diary", title: "Дневник", lead: "Каким был день и что было раньше.", rows: [
    { id: "day-story", title: "Рассказать о дне", text: "Сон, еда, спорт, здоровье и настроение лягут по разделам дневника.", say: "лёг в 1:00, встал в 8:00, на обед борщ", res: "Записи в «Сон» и «Еда» за сегодня", on: ["site", "widget", "telegram"], demo: "diary0" },
    { id: "health", title: "Здоровье", text: "Самочувствие и лекарства собираются в одном месте.", say: "болит голова с утра, выпил таблетку", res: "Запись в раздел «Здоровье»", where: "Дневник → Здоровье", go: "/health", on: ["site", "widget", "telegram"], demo: "diary1" },
    { id: "ask-diary", title: "Вопрос о прошлом", text: "Рина ответит и даст ссылки на дни.", say: "когда я последний раз был у врача?", res: "Ответ с датой и ссылкой на день", on: ["site", "widget", "telegram"], demo: "diary2" },
    { id: "calendar", title: "Календарь и страница дня", text: "Значки дня в календаре, по щелчку всё, что записано за день.", where: "Дневник → Дни", go: "/diary", on: ["site"] },
    { id: "notes", title: "Заметки на потом", text: "Фильмы, книги, игры: полки, «Готово» с оценкой.", say: "посмотреть «Дюну»", res: "Заметка на полке «Фильмы»", where: "Дневник → Заметки", go: "/notes", on: ["site", "widget", "telegram"], demo: "diary4" },
    { id: "history", title: "История", text: "Всё, что Рина присылала сама: утро, итог дня, напоминания. Можно отобрать по виду письма.", where: "Дневник → История", go: "/history", on: ["site"] },
    { id: "search", title: "Поиск", text: "Ctrl K или «/» с любого экрана: задачи, планы и заметки на потом. О записях дневника спросите Рину.", where: "Клавиши Ctrl K, на телефоне лупа в шапке", on: ["site"] },
    { id: "trash", title: "Корзина на 14 дней", text: "Удалённые планы, задачи, привычки, заметки и даты лежат две недели, их можно вернуть.", where: "Настройки → Корзина", go: "/trash", on: ["site"] },
  ] },
  { id: "stats", title: "Обзор", lead: "Сон, шаги, деньги и время за компьютером в числах.", rows: [
    { id: "pc-time", title: "Время за компьютером", text: "Сколько времени за ПК и на что оно ушло. Считается только с вашего согласия.", where: "Обзор → Компьютер", go: "/stats/pc", on: ["site", "widget"], pc: true },
    { id: "sleep", title: "Сон", text: "Шкала ночей, часы сна за период и график, какая доля суток уходит на сон.", say: "лёг в 1:00, встал в 9:00", res: "Ночь на шкале сна: с 1:00 до 9:00, 8 часов", where: "Обзор → Сон", go: "/stats/sleep", on: ["site", "widget", "telegram"], demo: "stats1" },
    { id: "weight", title: "Вес", text: "Линия веса и цель.", say: "вес 74,5", res: "Вес за сегодня: 74,5 кг", where: "Обзор → Шаги и спорт", go: "/stats/body", on: ["site", "widget", "telegram"], demo: "stats2" },
    { id: "steps", title: "Шаги", text: "Шаги за день и цель.", say: "прошёл 9000 шагов", res: "Шаги за сегодня: 9000", where: "Обзор → Шаги и спорт", go: "/stats/body", on: ["site", "widget", "telegram"], demo: "stats3" },
    { id: "spend", title: "Трата словами", text: "Сумма и категория из одной фразы.", say: "такси 450", res: "Расход 450 ₽, категория «транспорт»", where: "Обзор → Деньги", go: "/stats/money", on: ["site", "widget", "telegram"], demo: "stats4" },
    { id: "receipt", title: "Чек по фото", text: "Приложите фото чека, и он станет тратой.", where: "Кнопка «+» в строке ввода или фото в Telegram", on: ["site", "widget", "telegram"] },
    { id: "day-rating", title: "Оценка дня от 1 до 10", text: "Вечером Рина спросит оценку. Средняя за период и список дней.", where: "Обзор → Оценка дня", go: "/stats/rating", on: ["site", "widget", "telegram"] },
    { id: "period", title: "Один период на все разделы", text: "День, неделя, месяц, три месяца, год.", where: "Обзор", go: "/stats", on: ["site"] },
    { id: "answer-chart", title: "Ответ с графиком", text: "На вопрос об играх, сне, шагах, весе или задачах Рина ответит и покажет график в виджете.", say: "сколько я играл на этой неделе?", res: "Ответ и столбики игр за 7 дней", on: ["widget"], pc: true, demo: "stats8" },
    { id: "sleep-more", title: "Ещё сон за день", text: "Дневной сон отмечается отдельно и не затирает ночь: «поспал днём с 14 до 16». За сутки сон складывается.", where: "Обзор → Сон", go: "/stats/sleep", on: ["site", "widget", "telegram"] },
  ] },
  { id: "rina", title: "Рина", lead: "Характер, письма и распорядок.", rows: [
    { id: "letters", title: "Утро, «Что завтра» и итог дня", text: "До трёх писем в день в своё время: утром планы и задачи, вечером планы на завтра (если они есть), перед сном итог с оценкой дня.", on: ["site", "widget", "telegram"], demo: "rina0", top: 6 },
    { id: "rina-day", title: "День Рины", text: "Все её времена на одной шкале: когда пишет и когда молчит.", where: "Рина → Персонализация", go: "/persona", on: ["site"] },
    { id: "quiet-hours", title: "Тихие часы", text: "От отбоя до подъёма письма ждут утра. Напоминания о планах с точным временем приходят. Нужно своё время отбоя.", where: "Рина → Персонализация", go: "/persona", on: ["site"] },
    { id: "letter-kinds", title: "Что Рина присылает", text: "У каждого вида писем свой выбор: присылать или нет. Даты, игры и наблюдения можно получать раз в неделю.", where: "Рина → Персонализация", go: "/persona", on: ["site"] },
    { id: "persona", title: "Характер и обращение", text: "Четыре характера: строгая говорит на «вы», остальные на «ты». Как Рина вас называет, выбирается там же.", where: "Рина → Персонализация", go: "/persona", on: ["site", "widget", "telegram"] },
    { id: "look", title: "Внешность", text: "Цвет волос и глаз.", where: "Рина → Персонализация", go: "/persona", on: ["site", "widget"] },
    { id: "about-you", title: "О вас", text: "Город, подъём, отбой, день рождения и другое. По ним Рина знает ваше время и погоду.", where: "Рина → Персонализация", go: "/persona", on: ["site"] },
    { id: "allergies", title: "Аллергии и особенности", text: "Скажите один раз. Рина запомнит и предупредит, когда это важно.", say: "у меня аллергия на орехи", res: "Дебаф «Аллергия на орехи» в профиле", where: "Рина → Профиль", go: "/profile", on: ["site", "widget", "telegram"], demo: "rina7" },
    { id: "away", title: "Пока вас не было", text: "Без вас Рина спит, а потом пересказывает пропущенное одним списком.", where: "Виджет", on: ["widget"], pc: true, demo: "rina8" },
    { id: "album", title: "Альбом", text: "43 реакции Рины. Карточка открывается, когда вы впервые увидели реакцию в виджете на ПК.", where: "Рина → Альбом", go: "/album", on: ["site", "widget"] },
  ] },
  { id: "channels", title: "Виджет и Telegram", lead: "Где ещё живёт Рина. Данные везде одни.", rows: [
    { id: "widget", title: "Виджет на ПК", text: "Рина на рабочем столе: облачко, планы дня, отметки одним щелчком.", where: "Программа на компьютере", on: ["widget"], pc: true, demo: "channels0" },
    { id: "telegram", title: "Telegram", text: "Та же Рина: текст, голосовое, фото, кнопки под письмами.", where: "Telegram", on: ["telegram"] },
    { id: "tg-list", title: "Список с галочками в Telegram", text: "Команда /list присылает привычки и задачи на сегодня. Отмечаются нажатием прямо в чате.", where: "Telegram, /list", on: ["telegram"] },
    { id: "push", title: "Уведомления на телефон", text: "Напоминания с кнопками. Сайт ставится на экран «Домой».", where: "Настройки → Программа", go: "/settings/app", on: ["site"] },
    { id: "one-data", title: "Одни данные везде", text: "Отметка в одном месте сразу видна в остальных.", on: ["site", "widget", "telegram"] },
    { id: "keys", title: "Клавиши", text: "Ctrl K и «/» открывают поиск, Alt+Shift+Пробел быструю запись, Alt+Shift+M позволяет передвинуть виджет.", on: ["site", "widget"] },
    { id: "backup", title: "Копия всех записей", text: "Все записи одним файлом: скачать на сайте или получать в Telegram по расписанию.", where: "Настройки → Программа", go: "/settings/app", on: ["site", "telegram"] },
    { id: "sessions", title: "Вход и устройства", text: "Где вы вошли, и выход с любого устройства.", where: "Настройки → Программа", go: "/settings/app", on: ["site"] },
  ] },
];

export const FEATURE_ROWS: FeatureRow[] = SECTIONS.flatMap((s) => s.rows);
/** «С чего начать»: семь строк по порядку номеров. */
export const START_ROWS: FeatureRow[] = FEATURE_ROWS.filter((r) => r.top).sort((a, b) => a.top! - b.top!);
/** Строки с примером на копии виджета — они же сцены витрины админки (showcase.ts). */
export const DEMO_ROWS: FeatureRow[] = FEATURE_ROWS.filter((r) => r.demo);

export const ALL = "all";
/** Раздел по адресу /features/<раздел>; без него и с незнакомым — «Всё». */
export function featureSection(arg: string | undefined): string {
  return SECTIONS.find((s) => s.id === arg)?.id ?? ALL;
}
/** Адрес раздела: «Всё» — /features. */
export const sectionPath = (id: string) => (id === ALL ? "/features" : `/features/${id}`);

/** Без регистра и «ё». */
export const normText = (s: string) => s.toLowerCase().replace(/ё/g, "е");

/** Подходит ли строка под запрос: название, польза, фраза и «Где». Пустой запрос — подходит. */
export function matchRow(r: FeatureRow, q: string): boolean {
  const n = normText(q.trim());
  return !n || normText([r.title, r.text, r.say ?? "", r.where ?? ""].join(" ")).includes(n);
}

/** Что показать: разделы (выбранный или все) со строками под запрос; раздел без строк пропадает. */
export function shownSections(sec: string, q: string): FeatureSection[] {
  return SECTIONS.filter((s) => sec === ALL || s.id === sec)
    .map((s) => ({ ...s, rows: s.rows.filter((r) => matchRow(r, q)) }))
    .filter((s) => s.rows.length > 0);
}

/** Сколько строк раздела (или всех) подходит под запрос — число на кнопке раздела при поиске. */
export const matchCount = (sec: string, q: string) => (sec === ALL ? FEATURE_ROWS : SECTIONS.find((s) => s.id === sec)?.rows ?? []).filter((r) => matchRow(r, q)).length;

/** «1 возможность», «3 возможности», «8 возможностей». */
export function countText(n: number): string {
  const d = n % 10, h = n % 100;
  return `${n} ${d === 1 && h !== 11 ? "возможность" : d >= 2 && d <= 4 && (h < 12 || h > 14) ? "возможности" : "возможностей"}`;
}

/** Куски строки для подсветки найденного: [до, найденное, после]; не нашлось — вся строка первым куском. */
export function markParts(s: string, q: string): [string, string, string] {
  const n = normText(q.trim());
  const i = n ? normText(s).indexOf(n) : -1;
  return i < 0 ? [s, "", ""] : [s.slice(0, i), s.slice(i, i + n.length), s.slice(i + n.length)];
}

/** Подпись под строкой: «Где: …» или где работает («Сайт · Виджет · Telegram»). */
export const placesText = (r: FeatureRow) => r.on.map((p) => PLACE_NAMES[p]).join(" · ");
