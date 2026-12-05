// Ошибка с повтором (К-03, вынесено из widget.js как есть): «нет связи» — действие в очередь failQueue, связь вернулась —
// failFlush повторяет по порядку; «Повторить» в облачке ошибки — failRetryNow. Грузится перед widget.js.

// --- ошибка с повтором (ревью облачков, макет 9) ---
// Повторяется само только «нет связи» — запрос до сервера не дошёл, второй раз не задвоит; «сервер не ответил» — только кнопкой.
const FAIL_LATER = "Нет связи с сервером — сделаю сама, как только она вернётся.";
const FAIL_MAX = 20;
let failQueue = [];
let failFlushing = false;
const failOffline = (text) => /нет связи с сервером/i.test(text);
/** «Повторить» в облачке ошибки: убрать из очереди, повторить; ошибка снова — действие само скажет её; прошло молча — «Готово ✓». */
async function failRetryNow(retry) {
  failQueue = failQueue.filter((f) => f !== retry);
  hideBubble();
  try { await retry(); } catch { /* своё облачко ошибки — у самого действия */ }
  if ($("#bubble").classList.contains("hidden")) say("Готово ✓", { ms: 2500 });
}
/** Связь вернулась: повторить отложенное по порядку. Облачко «сделаю сама» ещё висит — сменить на «Связь вернулась — сделала ✓». */
async function failFlush() {
  if (!failQueue.length || failFlushing) return;
  failFlushing = true;
  const list = failQueue.splice(0, FAIL_MAX);
  failQueue = [];
  const b = $("#bubble");
  try {
    for (const f of list) {
      try { await f(); } catch { /* своё облачко ошибки — у самого действия */ }
    }
  } finally {
    failFlushing = false;
  }
  if (b.dataset.failq === "1" && !b.classList.contains("hidden") && !failQueue.length) say("Связь вернулась — сделала ✓", { ms: 4000 });
}

