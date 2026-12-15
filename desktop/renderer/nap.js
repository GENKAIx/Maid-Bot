// Сон — фоновая поза. Панель, письма и ответы работают как обычно.
// Отбой и подъём берём из «О вас» (/api/today), часы — местные. Простой ПК на позу не влияет.
let napping = false; // пока спит, не начинаем фоновые занятия и разговоры
let napWokeAt = 0; // тычок сразу после естественного пробуждения (fun.js, pokeBusy)
let dayNapUntil = 0;
let dayNapAllowedAt = Date.now() + 15 * 60_000;
const nightMin = (t) => { const m = t.getHours() * 60 + t.getMinutes(); return m < 12 * 60 ? m + 24 * 60 : m; }; // после полуночи — «24:30»
let daySleep = { bed: "auto", wakeMin: 7 * 60 }; // wakeMin — подъём в минутах от полуночи
let oldSleep = null; // прежние «Отбой» и «Утро» этого ПК из настроек виджета — один раз переезжают на сервер (sleepMove)
// Подъём из данных дня: «06:30» (wake_at), у старого сервера — час (wake); утро — до полудня, иначе 7:00.
function wakeMinFrom(d) {
  const m = typeof d.wake_at === "string" ? d.wake_at.match(/^(\d{2}):(\d{2})$/) : null;
  const min = m ? Number(m[1]) * 60 + Number(m[2]) : Number.isInteger(d.wake) ? d.wake * 60 : NaN;
  return min >= 0 && min < 12 * 60 ? min : 7 * 60;
}
function daySleepSync(d) {
  daySleep = {
    bed: typeof d.bed === "string" && /^\d{2}:\d{2}$/.test(d.bed) ? d.bed : "auto",
    wakeMin: wakeMinFrom(d),
  };
  sleepMove(d);
  sleepTick();
}
// Перенос с прежней версии: на этом ПК «Отбой» или «Утро» были выбраны свои, а на сервере ещё по умолчанию — записать их
// в «О вас» один раз (флаг maid.sleepMoved); сервер без подъёма и отбоя (нет d.wake) — не трогаем.
function sleepMove(d) {
  if (!oldSleep || d.wake === undefined || localStorage.getItem("maid.sleepMoved")) return;
  const patch = {};
  const own = Array.isArray(d.you_set) ? d.you_set : []; // выбранное на сайте самим — не трогаем
  if (["21:00", "22:00", "23:00", "00:00", "01:00", "02:00"].includes(oldSleep.bed) && d.bed === "auto" && !own.includes("bed")) patch.bed = oldSleep.bed;
  if ([5, 6, 8, 9, 10].includes(oldSleep.wake) && d.wake === 7 && !own.includes("wake")) patch.wake = oldSleep.wake;
  oldSleep = null;
  const done = () => localStorage.setItem("maid.sleepMoved", "1");
  if (!Object.keys(patch).length) return done();
  maid.api("POST", "/api/you", patch).then(done, () => {});
}
function bedtime() {
  if (daySleep.bed !== "auto") {
    const [h, m] = daySleep.bed.split(":").map(Number);
    return (h < 12 ? h + 24 : h) * 60 + m;
  }
  return 23 * 60;
}
function afterBedtime(t = new Date()) {
  const m = nightMin(t);
  return m >= bedtime() && m < daySleep.wakeMin + 24 * 60;
}
const restState = () => (napping ? "sleep" : "idle");

// Не меняем сцену предпросмотра в редакторе Рины, даже если у администратора уже ночь.
function sleepTick() {
  const now = new Date();
  const night = afterBedtime(now);
  const naturalWake = !dayNapUntil || now.getTime() >= dayNapUntil;
  if (night || naturalWake || cfg.napDay === false || cfg.side === "none" || !online) dayNapUntil = 0;
  const asleep = !("__preview" in globalThis) && (night || dayNapUntil > 0);
  if (asleep === napping) return;
  if (!asleep && naturalWake) napWokeAt = now.getTime();
  napping = asleep;
  if (state !== "think") setState(restState());
}
setInterval(sleepTick, 5_000);

// Каждые полминуты шанс 1/240. Дремлет две минуты, следующая дремота возможна через два часа.
function tryDayNap() {
  const now = Date.now();
  if (now < dayNapAllowedAt || !data || !online || cfg.napDay === false || cfg.side === "none" || "__preview" in globalThis) return false;
  const hour = new Date(now).getHours();
  if (hour < 10 || hour >= 19 || now < moodUntil || now < sulkUntil || touring || rinaHush || lp || grabbed
    || !$("#bubble").classList.contains("hidden") || $("#chatInput").value || document.activeElement?.matches("input,textarea,[contenteditable]")) return false;
  if (Math.random() >= 1 / 240) return false;
  dayNapUntil = now + 2 * 60_000;
  dayNapAllowedAt = now + 2 * 60 * 60_000;
  sleepTick();
  return true;
}

// Только прямой щелчок заслуживает шутки. Уведомление или команда просто прерывают дневную дремоту.
function wakeDayNap(joke = false) {
  if (!dayNapUntil) return false;
  sleepTick(); // после перерыва в работе таймер мог ещё не заметить отбой или конец дремоты
  if (!dayNapUntil) return false;
  dayNapUntil = 0;
  napping = false;
  if (state === "sleep") setState("idle");
  if (!joke || touring || rinaHush || !$("#bubble").classList.contains("hidden")) return false;
  const { t, m } = lineItem("napJoke");
  say(t, { ms: 4200, mood: m, stay: true });
  $("#bubble").dataset.quip = "1";
  return true;
}

// Вопрос Рины о вас (сервер: /api/today.ask, you.ts askNext; 20.11.2026): город → подъём → обращение, не чаще раза в 3 дня.
// Задаётся в спокойную минуту: не спит, не ночь, облачко пустое, ничего не происходит, с запуска прошло 2 минуты; один раз
// за запуск. Показ отмечается на сервере (POST /api/you/ask) — даже без ответа следующий вопрос через 3 дня.
const YOU_ASK_AFTER = 120_000;
const youAskBoot = Date.now();
let youAsked = "";
function youAskTick(now = Date.now()) {
  const a = data?.ask;
  if (!a || youAsked || napping || touring || state !== "idle" || !online || now < moodUntil || afterBedtime()) return false;
  if (now - youAskBoot < YOU_ASK_AFTER || !$("#bubble").classList.contains("hidden")) return false;
  youAsked = a.field;
  say(a.text, { buttons: a.buttons, ms: 30000, mood: rinaMood("bg_you_ask") });
  maid.api("POST", "/api/you/ask", { field: a.field }).catch(() => {});
  return true;
}

setInterval(() => {
  if (widgetPranks.active || state !== "idle" || afterBedtime() || youAskTick() || tryDayNap()) return;
  // Изредка, пока ничего не происходит, — занимается своим: чай (утром чаще), веер, уборка, поклон. Всё это — молча: событий нет.
  // Шансы, позы и секунды — из набора Рины (bg_*; утром до 11 ч поза — по bg_chores_morning, бросок — тот же bg_chores).
  if (online && Date.now() > moodUntil && $("#bubble").classList.contains("hidden") && rinaRoll("bg_chores")) {
    if (new Date().getHours() < 11 && rinaOn("bg_chores_morning")) {
      // Дополнительный бросок только для уже выбранного чая. Не выпала сцена — оставляем исходный выбор.
      const pose = rinaPick("bg_chores_morning");
      if (pose === "tea" && rinaRoll("bg_polish")) reactEv("bg_polish");
      else reactEv("bg_chores_morning", { pose });
    } else reactEv("bg_chores");
  }
  // День идёт хорошо — радуется чаще, сама по себе.
  else if (online && dayMood === "good" && Date.now() > moodUntil && $("#bubble").classList.contains("hidden") && rinaRoll("bg_good_day"))
    reactEv("bg_good_day");
  // Не задался — изредка вздыхает.
  else if (online && dayMood === "bad" && Date.now() > moodUntil && rinaRoll("bg_bad_day")) reactEv("bg_bad_day");
}, 30_000);
