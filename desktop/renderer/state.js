// Общее состояние виджета (К-03, вынесено из widget.js как есть): переменные, которые читают и меняют несколько файлов
// виджета. Грузится сразу за common.js, раньше остальных скриптов widget.html — они видят эти имена уже при загрузке.
// Только объявления, без кода; меняют их свои файлы (widget.js, nap.js, settings.js, fun.js, tour.js…).

let data = null;
let grabbed = false;
let collapsed = false;
/** Открыта панель дел ⏰ (alarmside.js, решение 80): Рина молчит — ни реплик дня (fun.js tickDayEvents), ни реакций списка. */
let rinaHush = false;
/** Идёт экскурсия (tour.js): облачко — её, прочие реплики молчат. */
let touring = false;
let state = "idle"; // idle | think | sleep
let tasksMore = 0;
let cfg = { opacity: 0.92, side: "right", size: "m", sections: { next: true, habits: true, tasks: true }, clock: "list", dateLead: "1", doneTasks: "keep", laterTasks: "hide", proposalWait: 12, clashWait: 10, mute: false, typing: "sound", typeSpeed: "normal", accent: "violet", textSize: "m", taskCount: 100, doneHabits: "dim", napAfter: 15, napNight: true, napRecap: true, napFold: true, popSound: "bubble", fx: "normal", volume: 50 };
let mood = "";
let moodUntil = 0;
let moodOfBubble = false; // реакция держится, пока висит облачко, с которым пришла (say → hideBubble)
let online = true;
// «Думает» — две версии: какая из них, решается каждый раз, когда она начинает думать (setState).
let thinkPick = "think";
let pokedAwake = false; // разбудили тычком — без «О, вы вернулись!», если новостей нет
let autoOpened = false;
let animUntil = 0; // до этого времени список не перерисовывать (render)
