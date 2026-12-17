// Время сна в облачке (решение владельца 01.12.2026): записали сон одними часами («спал 7 ч») — под ответом строка
// «лёг [00:30] встал [07:30] = 7 ч · Записать · Пропустить». Без модели: POST /api/sleep (та же правка, что щелчок по дню на
// шкале сна сайта) — запись «лёг в …, встал в …» с прежним текстом и часы сна; в ответе — сон недели заново, левая панель
// перерисовывается полосами ночей. «Пропустить» — время остаётся пустым, ничего не пишется. Подсказку (обычный отбой,
// подъём = отбой + часы записи) присылает сервер: Panel.sleepAsk (server/src/panel.ts).
// Выше черты «облачко» — правила без DOM: их проверяет desktop/test/widget-sleepask.test.cjs.

/** Подсказка из ответа сервера: панель сна (одна или шаг очереди) с полем sleepAsk; нет — null. */
function sleepAskOf(r) {
  const list = [r?.panel, ...(Array.isArray(r?.panels) ? r.panels : [])];
  const p = list.find((x) => x?.sleepAsk?.day && x.sleepAsk.bed && x.sleepAsk.wake);
  return p ? p.sleepAsk : null;
}
/** «ЧЧ:ММ» → минуты от полуночи; не время — null. */
function sleepAskMin(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t ?? ""));
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
}
/** Сколько спал от отбоя до подъёма (через полночь; одинаковое время — сутки), как считает сервер: «7 ч 30 мин». */
function sleepAskLen(bed, wake) {
  const a = sleepAskMin(bed), b = sleepAskMin(wake);
  if (a === null || b === null) return "";
  const m = (b - a + 1440) % 1440 || 1440;
  return `${Math.floor(m / 60)} ч${m % 60 ? ` ${m % 60} мин` : ""}`;
}
/** Время для строки «✓ лёг 0:30 · встал 7:30» — без ведущего нуля. */
const sleepAskClock = (t) => String(t).replace(/^0(\d)/, "$1");

// --- облачко ---
// Строка одна (#sleepAsk в widget.html); к облачку её привязывает sleepAskRun: новое облачко (say) или закрытое — строка прячется.
let sleepAskRun = null;
const sleepAskBox = $("#sleepAsk");
const sleepAskBed = $("#saBed");
const sleepAskWake = $("#saWake");

/** Показать вопрос под ответом r (после допечатки, widget.js). Нет подсказки — спрятать. */
function sleepAskMount(r) {
  const ask = sleepAskOf(r);
  sleepAskRun = null;
  sleepAskBox.classList.add("hidden");
  sleepAskBox.classList.remove("busy");
  $("#saErr").textContent = "";
  if (!ask || $("#bubble").classList.contains("hidden")) return;
  sleepAskRun = { ask, busy: false };
  sleepAskBed.value = ask.bed;
  sleepAskWake.value = ask.wake;
  sleepAskSync();
  sleepAskBox.classList.remove("hidden");
}
function sleepAskSync() {
  $("#saLen").textContent = sleepAskLen(sleepAskBed.value, sleepAskWake.value);
}
/** Облачко держится, пока строку правят (фокус в ней) или запись идёт. */
function sleepAskHeld() {
  const run = sleepAskRun;
  if (!run) return false;
  return run.busy || (sleepAskBox.contains(document.activeElement) && document.hasFocus());
}
/** Облачко закрыли или сменили: строку отпустить. */
function sleepAskHide() {
  if (sleepAskBox.contains(document.activeElement)) document.activeElement.blur();
  if (sleepAskRun?.busy) return;
  sleepAskRun = null;
  sleepAskBox.classList.add("hidden");
}

async function sleepAskSave() {
  const run = sleepAskRun;
  const bed = sleepAskBed.value, wake = sleepAskWake.value;
  if (!run || run.busy) return;
  if (sleepAskMin(bed) === null || sleepAskMin(wake) === null) {
    $("#saErr").textContent = "Укажите оба времени — или «Пропустить».";
    return;
  }
  run.busy = true;
  sleepAskBox.classList.add("busy");
  $("#saErr").textContent = "";
  let r = null, fail = null;
  try {
    r = await maid.api("POST", "/api/sleep", { day: run.ask.day, bed, wake, note: run.ask.note ?? "" });
  } catch (e) {
    fail = e;
  }
  run.busy = false;
  sleepAskBox.classList.remove("busy");
  const here = sleepAskRun === run && !$("#bubble").classList.contains("hidden");
  if (fail || !r) {
    if (here) {
      $("#saErr").textContent = errText(fail ?? "сервер не ответил");
      play("oops");
    }
    return;
  }
  maid.changed();
  if (r.panel) lpOpen({ panel: r.panel }); // полосы ночей вместо столбиков
  if (!here) return;
  sleepAskRun = null;
  play("ding");
  // Запись о сне заменена новой: «Отменить» и поправка прежнего ответа её уже не касаются — убрать их из облачка.
  $("#bubbleActions [data-i='undo']")?.remove();
  $("#bubbleActions [data-i='more']")?.remove();
  amendMount({});
  sleepAskBox.classList.add("hidden");
  const done = document.createElement("div");
  done.className = "sa-done";
  done.textContent = `✓ Записала: лёг ${sleepAskClock(bed)} · встал ${sleepAskClock(wake)} · ${sleepAskLen(bed, wake)}`;
  $("#bubbleCards").appendChild(done);
}

// Окно «сквозное»: щелчок по строке — окну нужна клавиатура (как строке поправки), фокус ушёл из строки — отдаёт.
sleepAskBox.addEventListener("mousedown", () => maid.focusInput(true));
sleepAskBox.addEventListener("focusout", (e) => { if (!sleepAskBox.contains(e.relatedTarget)) maid.focusInput(false); });
sleepAskBox.addEventListener("input", () => { sleepAskSync(); $("#saErr").textContent = ""; });
sleepAskBox.addEventListener("keydown", (e) => {
  e.stopPropagation(); // Esc и Enter ловят и запись голоса, и другие обработчики окна
  if (e.key === "Escape") { e.preventDefault(); document.activeElement?.blur(); }
});
sleepAskBox.onsubmit = (e) => { e.preventDefault(); sleepAskSave(); };
$("#saSkip").onclick = () => sleepAskHide();
