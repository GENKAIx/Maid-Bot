// Голос в чате виджета (К-03, вынесено из widget.js как есть): запись с микрофона, «ничего не слышу», отправка
// и отмена записи. Строка чата и кнопка «отправить» (syncSend) — в widget.js. Грузится перед widget.js.

// --- голосом: щелчок по микрофону — запись, ещё щелчок (или Enter) — отправить, Esc — отменить ---
const mic = $("#chatMic");
let micTick = 0;
// Микрофон выключен (на наушниках) или выбран не тот: волна ровная. 5 с такой записи — сказать сразу, запись не прерывать
// (одно предупреждение на запись); вся запись — тишина — на сервер не уходит (Voice.stop → { silent }).
const MIC_HINT = "Ничего не слышу — проверьте свой микрофон: может, он выключен на наушниках или выбран не тот.";
let micWarned = false;
function micCheck() {
  if (micWarned || !Voice.on || Voice.seconds < 5 || !Voice.hushed) return;
  micWarned = true;
  say(MIC_HINT, { emotion: "worried", ms: 8000, sound: "oops" });
}
function micUi(on) {
  chatBox.classList.toggle("recording", on);
  syncSend();
  clearInterval(micTick);
  if (!on) return;
  const time = chatBox.querySelector(".rec-time");
  micWarned = false;
  const show = () => { time.textContent = Voice.clock(); micCheck(); };
  show();
  micTick = setInterval(show, 250);
  Voice.wave(chatBox.querySelector(".rec-wave"), "#cdbcff");
}
async function toggleMic() {
  if (!Voice.on) {
    try {
      await Voice.start(toggleMic);
    } catch (e) {
      return say(`Нет доступа к микрофону: ${e.message}`, { emotion: "worried", ms: 8000, sound: "oops" });
    }
    micUi(true);
    chatInput.focus();
    return;
  }
  micUi(false);
  const v = await Voice.stop();
  syncSend(); // запись кончилась только сейчас — справа снова микрофон (в micUi(false) Voice.on ещё был true)
  if (v?.silent) return void say(MIC_HINT, { emotion: "worried", ms: 8000, sound: "oops" });
  if (v) enqueue("/api/voice", { ...v, id: crypto.randomUUID() }, "🎙 Голосовое сообщение");
}
mic.addEventListener("click", (e) => { e.preventDefault(); toggleMic(); });
const dropRecording = () => Voice.cancel().then(() => { micUi(false); play("oops"); });
// Пока идёт запись, строки ввода нет: Enter — отправить, Esc — удалить ловятся на всём окне.
document.addEventListener("keydown", (e) => {
  if (!Voice.on) return;
  if (e.key === "Escape") { e.preventDefault(); dropRecording(); }
  else if (e.key === "Enter") { e.preventDefault(); toggleMic(); }
});
document.querySelector("#chat .rec-trash").addEventListener("click", (e) => { e.preventDefault(); dropRecording(); });
