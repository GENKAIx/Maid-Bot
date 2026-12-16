// Общее состояние виджета (К-03, вынесено из widget.js как есть): переменные, которые читают и меняют несколько файлов
// виджета. Грузится сразу за common.js, раньше остальных скриптов widget.html — они видят эти имена уже при загрузке.
// Только объявления, без кода; меняют их свои файлы (widget.js, nap.js, settings.js, fun.js, tour.js…).

let data = null;
let collapsed = false;
/** Открыта панель дел ⏰ (alarmside.js, решение 80): Рина молчит — ни реплик дня (fun.js tickDayEvents), ни реакций списка. */
let rinaHush = false;
// Проделки подключаются после списков, облачка и реакций.
const widgetPranks = {
  active: false,
  restPose: "",
  start: (_count, _now) => false,
  sulkBasket: (_now) => false,
  touch: () => false,
  stop: () => {},
  preview: (_id, _night = false, _basketMode = "") => false,
};
// Уборка списка (uborka.js, решение 87): крючки — значения ставит uborka.js (грузится позже), ранние файлы зовут через них.
/** Идёт уборка (колода или её итог). */
let ubOn = () => false;
/** Открыть уборку: src — "button" (кнопка над задачами), "offer" (предложение Рины) или "cmd" (команда «/уборка», commands.js). */
let ubOpen = (_src) => {};
/** Свернули виджет — уборка закрывается молча (сделанное остаётся). */
let ubOnFold = (_on) => {};
// Команды через «/» в строке чата (commands.js, решение 88): крючки — значения ставит commands.js (грузится позже).
/** Строка — команда «/слово»: метки и «не та раскладка» над ней не показываются. */
let cmdLike = (_text) => false;
/** Строка — команда: известная выполняется ("run"), незнакомая на сервер не уходит ("bad"); не команда — "". */
let cmdTry = (_text) => "";
/** С какого числа давних задач видна кнопка «Разобрать · N» и Рина предлагает уборку (одно на panel.js и uborka.js;
 *  на сервере — STALE.entryMin в server/src/taskstale.ts). */
const UB_ENTRY_MIN = 5;
/** Уборка нужна длинному списку: кнопка «Разобрать» и предложение Рины — только когда открытых задач больше UB_LIST_MIN
 *  (владелец 09.12.2026: «появляется только если больше 15 задач»). */
const UB_LIST_MIN = 15;
/** Список задач длинный для уборки: открытых больше UB_LIST_MIN. */
const ubListBig = (d) => (d?.tasks ?? []).length > UB_LIST_MIN;
// Письмо группы привычек (groupask.js, шаг 60 сервера): крючки — значения ставит groupask.js (грузится позже), ранние файлы
// (notices.js, inbox.js, bubble.js) зовут через них. Правила и данные групп — habitgroup.js (грузится рано).
/** Показать письмо группы облачком со списком привычек; true — показано (или показывать уже нечего), false — не письмо группы. */
let hgSay = (_n, _emotion, _extra) => false;
/** Данные дня обновились: облачко письма группы перерисовать на месте или закрыть (группа отвечена). */
let hgBubbleSync = () => {};
/** Пока идёт запрос «Всё сделано», не повторяем его и не перезапускаем программу. */
let hgSending = false;
/** Идёт экскурсия (tour.js): облачко — её, прочие реплики молчат. */
let touring = false;
let state = "idle"; // idle | think | sleep
let tasksMore = 0;
let cfg = { opacity: 0.92, side: "right", size: "m", sections: { next: true, habits: true, tasks: true }, clock: "list", dateLead: "1", doneTasks: "keep", laterTasks: "hide", proposalWait: 12, clashWait: 10, mute: false, typing: "sound", typeSpeed: "normal", accent: "violet", textSize: "m", taskCount: 100, doneHabits: "dim", napDay: true, popSound: "bubble", fx: "normal", volume: 50 };
let mood = "";
let moodUntil = 0;
let moodOfBubble = false; // реакция держится, пока висит облачко, с которым пришла (say → hideBubble)
let online = true;
// «Думает» — две версии: какая из них, решается каждый раз, когда она начинает думать (setState).
let thinkPick = "think";
let autoOpened = false;
let animUntil = 0; // до этого времени список не перерисовывать (render)
