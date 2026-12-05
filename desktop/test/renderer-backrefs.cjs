// К-01 (ревью 03.12.2026): зафиксированная база «обратных» зависимостей скриптов страниц renderer/*.html — файл зовёт имя,
// объявленное в файле, который грузится позже (в момент вызова оно уже есть, но порядок держит только привычка).
// Все записи BACK — СТАРЫЕ (снятые при заведении проверки и после выноса разделов из widget.js), оставлены как есть до
// перестройки виджета (К-03). Новых не добавлять: объявление — в файл раньше (общее состояние — state.js) или код — в файл
// позже. Проверка — renderer-globals.test.cjs: новая обратная зависимость роняет тест; ушедшая — тоже, пока её не вычеркнут.
// Ключ: «страница файл → более поздний файл», значение — имена.
const BACK = {
  "widget.html amend.js → chat.js": [
    "HIST_KEY", "HIST_MAX", "chatLog", "clashButtons", "drawHistory", "errText", "pumping",
  ],
  "widget.html amend.js → nap.js": [
    "restState",
  ],
  "widget.html amend.js → propose.js": [
    "startAuto", "startLife", "stopAuto", "stopLife",
  ],
  "widget.html amend.js → sound.js": [
    "play",
  ],
  "widget.html amend.js → widget.js": [
    "EMOTION_MOOD", "bubbleCard", "hideBubble", "planRows", "react", "sectionOf", "setState", "stopType", "typeTimers",
  ],
  "widget.html bubblefx.js → rinaset.js": [
    "reactEv",
  ],
  "widget.html bubbleview.js → widget.js": [
    "minutesUntil", "planHeat",
  ],
  "widget.html chat.js → hints.js": [
    "syncHints",
  ],
  "widget.html chat.js → load.js": [
    "lastJson", "loadFail",
  ],
  "widget.html chat.js → mic.js": [
    "toggleMic",
  ],
  "widget.html chat.js → widget.js": [
    "KIND", "afterTyping", "hideBubble", "openForMessage", "render", "say", "sectionOf", "setState",
  ],
  "widget.html clock.js → chat.js": [
    "errText",
  ],
  "widget.html clock.js → fold.js": [
    "foldAnimated",
  ],
  "widget.html clock.js → leftpanel.js": [
    "lp", "lpBlocksPlans", "lpFoldBack",
  ],
  "widget.html clock.js → load.js": [
    "load",
  ],
  "widget.html clock.js → widget.js": [
    "drawClock", "react", "render", "say",
  ],
  "widget.html clock.js → xp.js": [
    "xpGain", "xpSent", "xpTake", "xpUndo",
  ],
  "widget.html course.js → habitparty.js": [
    "hpCourseSalute",
  ],
  "widget.html failq.js → widget.js": [
    "hideBubble", "say",
  ],
  "widget.html fold.js → beside.js": [
    "besideRun",
  ],
  "widget.html fold.js → widget.js": [
    "hideBubble",
  ],
  "widget.html fun.js → nap.js": [
    "afterBedtime", "napWokeAt", "napping",
  ],
  "widget.html fun.js → sound.js": [
    "play",
  ],
  "widget.html fun.js → widget.js": [
    "react", "render", "say", "settle",
  ],
  "widget.html habitmark.js → chat.js": [
    "errText",
  ],
  "widget.html habitmark.js → fold.js": [
    "fitBubble", "placeBubble",
  ],
  "widget.html habitmark.js → load.js": [
    "load", "loadSeq",
  ],
  "widget.html habitmark.js → rowfx.js": [
    "habitDoneAt",
  ],
  "widget.html habitmark.js → widget.js": [
    "MONTH_SHORT", "answeredInList", "minutesUntil", "render", "say", "stopType", "typing",
  ],
  "widget.html habitparty.js → nap.js": [
    "napping",
  ],
  "widget.html habitparty.js → widget.js": [
    "say",
  ],
  "widget.html inbox.js → fold.js": [
    "fitBubble", "placeBubble",
  ],
  "widget.html inbox.js → notices.js": [
    "startButtons",
  ],
  "widget.html inbox.js → tails.js": [
    "askTail",
  ],
  "widget.html inbox.js → widget.js": [
    "hideBubble", "say",
  ],
  "widget.html leftpanel.js → chat.js": [
    "errText",
  ],
  "widget.html leftpanel.js → fold.js": [
    "foldAnimated", "saveFold",
  ],
  "widget.html leftpanel.js → nap.js": [
    "napping",
  ],
  "widget.html leftpanel.js → sound.js": [
    "play",
  ],
  "widget.html leftpanel.js → widget.js": [
    "say",
  ],
  "widget.html lines.js → fun.js": [
    "dayMood",
  ],
  "widget.html load.js → mini.js": [
    "fitMiniSub",
  ],
  "widget.html load.js → settings.js": [
    "testGo",
  ],
  "widget.html load.js → taskdrag.js": [
    "applyTaskPos",
  ],
  "widget.html load.js → widget.js": [
    "dayPoll", "pollResume", "render", "say", "settle",
  ],
  "widget.html maidlook.js → widget.js": [
    "MOODS", "faceShow", "faceWarmEarly",
  ],
  "widget.html mic.js → widget.js": [
    "say",
  ],
  "widget.html mini.js → widget.js": [
    "ackKey", "minutesUntil", "overdue", "planAcks", "render", "say",
  ],
  "widget.html movepick.js → chat.js": [
    "errText",
  ],
  "widget.html movepick.js → load.js": [
    "load",
  ],
  "widget.html movepick.js → sound.js": [
    "play",
  ],
  "widget.html movepick.js → widget.js": [
    "hideBubble", "say",
  ],
  "widget.html nap.js → bubbleview.js": [
    "noticeLabel",
  ],
  "widget.html nap.js → fold.js": [
    "foldAnimated",
  ],
  "widget.html nap.js → notices.js": [
    "plansTodayShow", "poraHero", "sayNotice",
  ],
  "widget.html nap.js → widget.js": [
    "hideBubble", "pollKick", "say", "setState",
  ],
  "widget.html notices.js → bubbleview.js": [
    "noticeLabel",
  ],
  "widget.html notices.js → failq.js": [
    "failFlush",
  ],
  "widget.html notices.js → widget.js": [
    "ackStarted", "lastNotice", "minutesUntil", "quench", "say",
  ],
  "widget.html propose.js → chat.js": [
    "errText",
  ],
  "widget.html propose.js → widget.js": [
    "hideBubble", "say",
  ],
  "widget.html rinaset.js → sound.js": [
    "play",
  ],
  "widget.html rinaset.js → widget.js": [
    "react",
  ],
  "widget.html rowleave.js → load.js": [
    "load",
  ],
  "widget.html rowleave.js → taskdrag.js": [
    "taskDrag",
  ],
  "widget.html rowleave.js → widget.js": [
    "render", "say",
  ],
  "widget.html settings.js → widget.js": [
    "ACCENTS", "MAID_W", "TEXT_ZOOM", "dialOff", "drawClock", "render", "say",
  ],
  "widget.html sleepask.js → chat.js": [
    "errText",
  ],
  "widget.html sleepask.js → sound.js": [
    "play",
  ],
  "widget.html sound.js → widget.js": [
    "typeBlip",
  ],
  "widget.html taskdrag.js → widget.js": [
    "render", "say", "taskDayTimer",
  ],
  "widget.html taskref.js → chat.js": [
    "toggleHistory",
  ],
  "widget.html taskref.js → fold.js": [
    "foldAnimated",
  ],
  "widget.html taskref.js → rowleave.js": [
    "shownTaskIds",
  ],
  "widget.html taskref.js → widget.js": [
    "hideBubble", "render",
  ],
  "widget.html weather.js → nap.js": [
    "daySleep", "napping",
  ],
  "widget.html weather.js → widget.js": [
    "MOODS", "say",
  ],
  "widget.html widget.js → tails.js": [
    "tailsSettled",
  ],
  "widget.html wordfx.js → fold.js": [
    "fitBubble",
  ],
  "widget.html xp.js → rowleave.js": [
    "leavingRows",
  ],
  "widget.html xp.js → widget.js": [
    "say",
  ],
};

// Повторы имён верхнего уровня между файлами одной страницы, найденные при заведении проверки (не исправлены — в отчёт К-01):
// «страница: имя» → файлы. Новый повтор роняет тест.
const DUPES = {
  // clock.js рисует ленту планов (#planClock), widget.js — часы в шапке (#clock); грузится позже widget.js — его и зовут все
  // вызовы drawClock(), в том числе из clock.js и из maid.on("prefs") при смене «Даты заранее». Ошибка; в перестройке не правится.
  "widget.html: drawClock": ["clock.js", "widget.js"],
};

module.exports = { BACK, DUPES };
