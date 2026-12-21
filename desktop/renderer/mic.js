// Одна запись для карточки и панели. При смене размера переносим саму полосу с таймером и холстом,
// чтобы не перезапускать микрофон, замеры и отрисовку волны.

// --- голосом: щелчок по микрофону — запись, ещё щелчок (или Enter) — отправить, Esc — отменить ---
const mic = $("#chatMic");
const miniMic = $("#miniMic");
const micBar = $("#micBar");
let micTick = 0;
let micAction = ""; // пока ждём разрешение или данные записи, второй щелчок не запустит ещё одну
// Микрофон выключен (на наушниках) или выбран не тот: волна ровная. 5 с такой записи — сказать сразу, запись не прерывать
// (одно предупреждение на запись); вся запись — тишина — на сервер не уходит (Voice.stop → { silent }).
const MIC_HINT = "Ничего не слышу — проверьте свой микрофон: может, он выключен на наушниках или выбран не тот.";
let micWarned = false;
function micCheck() {
  if (micWarned || !Voice.on || Voice.seconds < 5 || !Voice.hushed) return;
  micWarned = true;
  micError(MIC_HINT);
}
function micError(text) {
  say(text, { emotion: "worried", ms: 8000, sound: "oops", stay: collapsed });
}
function placeMicBar() {
  const form = collapsed ? $("#miniAsk") : chatBox;
  if (micBar.parentElement !== form) form.prepend(micBar);
}
function micUi(on) {
  chatBox.classList.toggle("recording", on);
  $("#miniAsk").classList.toggle("recording", on);
  miniMic.title = on ? "Отправить запись (Enter)" : "Записать голосом";
  miniMic.setAttribute("aria-label", on ? "Отправить запись" : "Записать голосом");
  syncSend();
  clearInterval(micTick);
  if (!on) return;
  placeMicBar();
  const time = micBar.querySelector(".rec-time");
  micWarned = false;
  const show = () => { time.textContent = Voice.clock(); micCheck(); };
  show();
  micTick = setInterval(show, 250);
  Voice.wave(micBar.querySelector(".rec-wave"), "#cdbcff");
}
async function toggleMic(cancel = false) {
  if (micAction) {
    if (cancel && micAction === "start") micAction = "cancel";
    return;
  }
  const start = !Voice.on;
  if (start && cancel) return;
  micAction = start ? "start" : "stop";
  miniMic.setAttribute("aria-busy", "true");
  try {
    if (start) {
      await Voice.start(toggleMic);
      if (micAction === "cancel") return await Voice.cancel();
      micUi(true);
      return;
    }
    if (cancel) {
      await Voice.cancel();
      play("oops");
      return;
    }
    const v = await Voice.stop();
    if (v?.silent) return micError(MIC_HINT);
    if (v) enqueue("/api/voice", { ...v, id: crypto.randomUUID() }, "🎙 Голосовое сообщение", collapsed);
  } catch (e) {
    if (micAction !== "cancel") micError(start ? `Нет доступа к микрофону: ${e.message}` : "Не удалось прочитать запись. Попробуйте ещё раз.");
  } finally {
    micAction = "";
    miniMic.removeAttribute("aria-busy");
    if (!Voice.on) micUi(false);
  }
}
for (const button of [mic, miniMic]) button.addEventListener("click", (e) => { e.preventDefault(); toggleMic(); });
// Пока идёт запись, строки ввода нет: Enter — отправить, Esc — удалить ловятся на всём окне.
document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || (!Voice.on && !micAction)) return;
  if (e.key === "Escape") { e.preventDefault(); toggleMic(true); }
  else if (e.key === "Enter" && !e.target.closest?.(".rec-trash")) {
    e.preventDefault();
    if (!e.repeat) toggleMic();
  }
});
micBar.querySelector(".rec-trash").addEventListener("click", (e) => { e.preventDefault(); toggleMic(true); });
