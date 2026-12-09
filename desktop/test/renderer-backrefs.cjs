// К-01 (ревью 03.12.2026): зафиксированная база «обратных» зависимостей скриптов страниц renderer/*.html — файл зовёт имя,
// объявленное в файле, который грузится позже (в момент вызова оно уже есть, но порядок держит только привычка).
// Все записи BACK — СТАРЫЕ (снятые при заведении проверки и после выноса разделов из widget.js), оставлены как есть до
// перестройки виджета (К-03). Новых не добавлять: объявление — в файл раньше (общее состояние — state.js) или код — в файл
// позже. Проверка — renderer-globals.test.cjs: новая обратная зависимость роняет тест; ушедшая — тоже, пока её не вычеркнут.
// Ключ: «страница файл → более поздний файл», значение — имена.
const BACK = {
  "widget.html amend.js → bubble.js": [
    "bubbleCard", "hideBubble", "planRows", "stopType", "typeTimers",
  ],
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
    "EMOTION_MOOD", "react", "sectionOf", "setState",
  ],
  "widget.html bubble.js → tails.js": [
    "tailsSettled",
  ],
  "widget.html bubble.js → widget.js": [
    "EMOTION_MOOD", "FORGET", "KIND", "listy", "moodTimer", "react", "sectionOf", "settle",
  ],
  "widget.html bubblefx.js → rinaset.js": [
    "reactEv",
  ],
  "widget.html bubbleview.js → panel.js": [
    "minutesUntil", "planHeat",
  ],
  "widget.html chat.js → bubble.js": [
    "afterTyping", "hideBubble", "openForMessage", "say",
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
  "widget.html chat.js → panel.js": [
    "render",
  ],
  "widget.html chat.js → widget.js": [
    "KIND", "sectionOf", "setState",
  ],
  "widget.html clock.js → bubble.js": [
    "say",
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
  "widget.html clock.js → panel.js": [
    "render",
  ],
  "widget.html clock.js → widget.js": [
    "react",
  ],
  "widget.html clock.js → xp.js": [
    "xpGain", "xpSent", "xpTake", "xpUndo",
  ],
  "widget.html course.js → habitparty.js": [
    "hpCourseSalute",
  ],
  "widget.html failq.js → bubble.js": [
    "hideBubble", "say",
  ],
  "widget.html fold.js → beside.js": [
    "besideRun",
  ],
  "widget.html fold.js → bubble.js": [
    "hideBubble",
  ],
  "widget.html fun.js → bubble.js": [
    "say",
  ],
  "widget.html fun.js → nap.js": [
    "afterBedtime", "napWokeAt", "napping",
  ],
  "widget.html fun.js → panel.js": [
    "render",
  ],
  "widget.html fun.js → sound.js": [
    "play",
  ],
  "widget.html fun.js → widget.js": [
    "react", "settle",
  ],
  "widget.html habitgroup.js → chat.js": [
    "errText",
  ],
  "widget.html habitmark.js → bubble.js": [
    "answeredInList", "say", "stopType", "typing",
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
  "widget.html habitmark.js → panel.js": [
    "minutesUntil", "render",
  ],
  "widget.html habitmark.js → rowfx.js": [
    "habitDoneAt",
  ],
  "widget.html habitmark.js → widget.js": [
    "MONTH_SHORT",
  ],
  "widget.html habitparty.js → bubble.js": [
    "say",
  ],
  "widget.html habitparty.js → nap.js": [
    "napping",
  ],
  "widget.html inbox.js → bubble.js": [
    "hideBubble", "say",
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
  "widget.html leftpanel.js → bubble.js": [
    "say",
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
  "widget.html lines.js → fun.js": [
    "dayMood",
  ],
  "widget.html load.js → bubble.js": [
    "say",
  ],
  "widget.html load.js → mini.js": [
    "fitMiniSub",
  ],
  "widget.html load.js → panel.js": [
    "render",
  ],
  "widget.html load.js → settings.js": [
    "testGo",
  ],
  "widget.html load.js → taskdrag.js": [
    "applyTaskPos",
  ],
  "widget.html load.js → widget.js": [
    "dayPoll", "pollResume", "settle",
  ],
  "widget.html maidlook.js → widget.js": [
    "MOODS", "faceShow", "faceWarmEarly",
  ],
  "widget.html mic.js → bubble.js": [
    "say",
  ],
  "widget.html mini.js → bubble.js": [
    "say",
  ],
  "widget.html mini.js → panel.js": [
    "ackKey", "minutesUntil", "planAcks", "render",
  ],
  "widget.html mini.js → widget.js": [
    "overdue",
  ],
  "widget.html movepick.js → bubble.js": [
    "hideBubble", "say",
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
  "widget.html nap.js → bubble.js": [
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
    "pollKick", "setState",
  ],
  "widget.html notices.js → bubble.js": [
    "say",
  ],
  "widget.html notices.js → bubbleview.js": [
    "noticeLabel",
  ],
  "widget.html notices.js → failq.js": [
    "failFlush",
  ],
  "widget.html notices.js → panel.js": [
    "ackStarted", "minutesUntil", "quench",
  ],
  "widget.html notices.js → widget.js": [
    "lastNotice",
  ],
  "widget.html panel.js → widget.js": [
    "MONTH_SHORT", "TASKS_STEP", "asleep", "drawClock", "dueTag", "dueWhen", "notePlanWakes", "noteWakes", "planTag",
    "planWokeAt", "planWokeFresh", "soonPlans", "taskSort", "wokeAt", "wokeFresh",
  ],
  "widget.html propose.js → bubble.js": [
    "hideBubble", "say",
  ],
  "widget.html propose.js → chat.js": [
    "errText",
  ],
  "widget.html rinaset.js → sound.js": [
    "play",
  ],
  "widget.html rinaset.js → widget.js": [
    "react",
  ],
  "widget.html rowleave.js → bubble.js": [
    "say",
  ],
  "widget.html rowleave.js → load.js": [
    "load",
  ],
  "widget.html rowleave.js → panel.js": [
    "render",
  ],
  "widget.html rowleave.js → taskdrag.js": [
    "taskDrag",
  ],
  "widget.html settings.js → bubble.js": [
    "say",
  ],
  "widget.html settings.js → panel.js": [
    "render",
  ],
  "widget.html settings.js → widget.js": [
    "ACCENTS", "MAID_W", "TEXT_ZOOM", "dialOff",
  ],
  "widget.html sleepask.js → chat.js": [
    "errText",
  ],
  "widget.html sleepask.js → sound.js": [
    "play",
  ],
  "widget.html sound.js → bubble.js": [
    "typeBlip",
  ],
  "widget.html taskdrag.js → bubble.js": [
    "say",
  ],
  "widget.html taskdrag.js → panel.js": [
    "render",
  ],
  "widget.html taskdrag.js → widget.js": [
    "taskDayTimer",
  ],
  "widget.html taskref.js → bubble.js": [
    "hideBubble",
  ],
  "widget.html taskref.js → chat.js": [
    "toggleHistory",
  ],
  "widget.html taskref.js → fold.js": [
    "foldAnimated",
  ],
  "widget.html taskref.js → panel.js": [
    "render",
  ],
  "widget.html taskref.js → rowleave.js": [
    "shownTaskIds",
  ],
  "widget.html weather.js → bubble.js": [
    "say",
  ],
  "widget.html weather.js → nap.js": [
    "daySleep", "napping",
  ],
  "widget.html weather.js → widget.js": [
    "MOODS",
  ],
  "widget.html wordfx.js → fold.js": [
    "fitBubble",
  ],
  "widget.html xp.js → bubble.js": [
    "say",
  ],
  "widget.html xp.js → rowleave.js": [
    "leavingRows",
  ],
};

// Повторы имён верхнего уровня между файлами одной страницы, найденные при заведении проверки (не исправлены — в отчёт К-01):
// «страница: имя» → файлы. Новый повтор роняет тест.
const DUPES = {
  // Был «widget.html: drawClock» (clock.js и widget.js): лента планов переименована в planClockDraw (05.12.2026).
};

module.exports = { BACK, DUPES };
