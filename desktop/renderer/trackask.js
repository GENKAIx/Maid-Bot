// Учёт времени за компьютером — один вопрос новому человеку (решение 62, 04.12.2026, ревью Б-05). Новая установка программы
// ничего не считает и не пишет на диск, пока человек не ответил «Да» (main.js: tracker.consent "ask", trackAskNow). Виджет
// спрашивает облачком после входа, когда данные пришли, раньше экскурсии (tour.js ждёт trackAskBusy): что считается и что уходит
// на сервер, простыми словами. «Да, считать» — учёт включается сразу; «Нет» или ✕ — не считает, больше не спрашивает (включить
// можно в настройках программы). Облачко сменило другое, его убрали щелчком по горничной, она уснула — это не ответ: спросит ещё
// раз через минуту, за запуск не больше двух раз, иначе — при следующем запуске. Ответ принимает только main (tracker:consent) и
// только пока вопрос открыт: включили или выключили учёт в настройках раньше — старая кнопка ничего не меняет.
// Выше черты «облачко» — правила без DOM: их проверяет desktop/test/widget-trackask.test.cjs.

const TRACK_ASK_TRIES = 2;
const TRACK_ASK_AGAIN_MS = 60_000;

/** Вопрос: на «ты» или «вы» — по характеру (obTy в widget.js). Без тире-вставок (голос Рины, ДИЗАЙН.md глава 6). */
function trackAskText(ty) {
  return `Считать, сколько времени ${ty ? "ты проводишь" : "вы проводите"} в программах и играх? На сервер уйдут названия ` +
    "программ, их значки, минуты в них по часам дня и время простоя, а из браузера только сайты вроде YouTube. Заголовки окон и файлы " +
    "не уходят. Названия и минуты попадут в итог дня, его пишет ИИ-сервис. Выключить можно в настройках программы.";
}
/** Что сказать после ответа r = { consent, enabled, stale?, saveError? } из main. */
function trackAskDoneText(answer, r, ty) {
  if (r.stale) return r.enabled ? "Время за компьютером уже считается: так стоит в настройках программы."
    : "Время за компьютером не считается: так стоит в настройках программы.";
  // Не записалось — так и говорит (не «запомнила»): main повторит запись сам (resaveSoon), а не выйдет — после перезапуска вопрос снова.
  const disk = r.saveError ? " Только записать ответ на диск пока не вышло. Программа попробует ещё раз сама, а если не выйдет, после перезапуска спрошу снова." : "";
  if (answer === "yes") return `Хорошо, считаю.${disk}`;
  return `Хорошо, не считаю. ${ty ? "Если передумаешь, включи" : "Если передумаете, включите"} в настройках программы.${disk}`;
}
/** Можно ли задать вопрос сейчас: вошли и данные есть, связь есть, не спит, экскурсии нет, облачко свободно, пауза прошла. */
function trackAskReady(st) {
  return Boolean(st.data) && !st.stale && st.online && !st.napping && !st.touring && st.bubbleFree && st.now >= st.notBefore;
}

// --- облачко ---
// unknown — ещё не знаем, спрашивать ли (ждём данных и настроек); wait — спросить, когда будет можно; open — вопрос на экране;
// answering — ответ ушёл в main; done — ответили или спрашивать не нужно (до следующего запуска).
let trackAskState = "unknown";
let trackAskTries = 0;
let trackAskNotBefore = 0;
let trackAskReading = false;

/** Экскурсия ждёт: сначала этот вопрос. */
function trackAskBusy() {
  return trackAskState !== "done";
}

async function trackAskTick() {
  if (trackAskState === "done" || trackAskState === "open" || trackAskState === "answering" || trackAskReading) return;
  if (!data || /^вход устарел/.test(loadFail)) return;
  // Настройки — каждый раз перед вопросом: учёт могли включить в окне настроек, пока ждали.
  const ready = trackAskReady({ data, stale: false, online, napping, touring, bubbleFree: $("#bubble").classList.contains("hidden"), now: Date.now(), notBefore: trackAskNotBefore });
  if (trackAskState === "wait" && !ready) return;
  trackAskReading = true;
  let s = null;
  try { s = await maid.settings(); } catch { s = null; } finally { trackAskReading = false; }
  if (!s?.trackAsk) { trackAskState = "done"; return; }
  trackAskState = "wait";
  if (ready && $("#bubble").classList.contains("hidden") && !napping && !touring) trackAskOpen();
}

function trackAskOpen() {
  trackAskTries++;
  trackAskState = "open";
  const ty = obTy();
  say(trackAskText(ty), {
    label: "Вопрос", ms: 0, mood: rinaMood("bg_you_ask"),
    buttons: [{ text: "Да, считать", run: () => trackAskAnswer("yes") }, { text: "Нет", run: () => trackAskAnswer("no") }],
  });
  const b = $("#bubble");
  if (b.classList.contains("hidden")) { trackAskState = "wait"; return; } // промолчала (уснула, экскурсия) — спросит позже
  b.dataset.trackask = "1";
}

async function trackAskAnswer(answer) {
  if (trackAskState !== "open") return;
  trackAskState = "answering";
  let r = null;
  try { r = await maid.trackConsent(answer); } catch { r = null; }
  if (!r) {
    trackAskLater();
    say("Не получилось запомнить ответ. Спрошу ещё раз чуть позже.", { ms: 6000, emotion: "worried" });
    return;
  }
  trackAskState = "done";
  say(trackAskDoneText(answer, r, obTy()), { ms: 7000 });
}
/** Вопрос ушёл без ответа: ещё раз через минуту; второй раз за запуск — уже при следующем запуске. */
function trackAskLater() {
  trackAskState = trackAskTries >= TRACK_ASK_TRIES ? "done" : "wait";
  trackAskNotBefore = Date.now() + TRACK_ASK_AGAIN_MS;
}

// ✕ у вопроса — «Нет» (ответ запоминается, больше не спрашивает). Ловим до самой кнопки: она прячет облачко.
$("#bubbleActions").addEventListener("click", (e) => {
  if (trackAskState === "open" && $("#bubble").dataset.trackask && e.target.closest?.('[data-i="close"]')) void trackAskAnswer("no");
}, true);
// Облачко спряталось или его сменило другое (say снимает пометку) — без ответа.
new MutationObserver(() => {
  if (trackAskState !== "open") return;
  const b = $("#bubble");
  if (!b.classList.contains("hidden") && b.dataset.trackask) return;
  trackAskLater();
}).observe($("#bubble"), { attributes: true, attributeFilter: ["class", "data-trackask"] });

setInterval(() => void trackAskTick(), 2000);
