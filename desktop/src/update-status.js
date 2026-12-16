// Последнее состояние для «Выпусков». Сеть не должна задерживать установку.
// В полёте один запрос, промежуточный прогресс можно заменить более свежим.
function createUpdateReporter(send) {
  let sending = false;
  let queued = null;
  let lastPercent = -1;
  return async function report(s) {
    if (s.status === "idle" || s.status === "dev") return;
    if (s.status === "downloading") {
      const bucket = Math.floor(s.percent / 10);
      if (bucket === lastPercent) return;
      lastPercent = bucket;
    } else lastPercent = -1;

    queued = {
      status: s.status, auto: s.auto,
      ...(s.next ? { next: s.next } : {}),
      ...(Number.isInteger(s.percent) ? { percent: s.percent } : {}),
      ...(s.status === "error" ? { error: s.code } : {}),
    };
    if (sending) return;
    sending = true;
    try {
      while (queued) {
        const current = queued;
        queued = null;
        try { await send(current); } catch { /* при следующей проверке передадим актуальное состояние */ }
      }
    } finally { sending = false; }
  };
}
module.exports = { createUpdateReporter };
