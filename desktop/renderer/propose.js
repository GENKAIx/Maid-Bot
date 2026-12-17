// Время облачка (К-03, вынесено из widget.js как есть): вопрос «добавить?» с полосой «Не надо» (startProposal), кнопка,
// что нажмётся сама (startAuto), кольцо жизни облачка (startLife) и их остановка (stop…). Только объявления; зовёт их say
// и hideBubble в widget.js. Грузится перед widget.js.

// --- вопрос «добавить?» (привычки из рассказа о распорядке, задачи из «надо бы…») ---
// Кнопка «Не надо» заполняется спокойной полосой (настройка «proposalWait», 12 с); пока курсор на облачке — пауза; дошла — «Не надо», облачко закрывается.
// Ответили в Telegram — облачко само закрывается (раз в 4 с спрашивает сервер).
let propRun = null;
function stopProposal() {
  if (!propRun) return;
  cancelAnimationFrame(propRun.raf);
  clearInterval(propRun.poll);
  propRun = null;
}
function startProposal(p) {
  const b = $("#bubble");
  const acts = $("#bubbleActions");
  const fill = acts.querySelector(".prop-no .fill");
  const wait = cfg.proposalWait * 1000;
  const run = (propRun = { id: p.id, left: wait, last: performance.now(), raf: 0, poll: 0, busy: false });
  const picked = () => {
    const boxes = [...$("#bubbleCards").querySelectorAll("input[data-pi]")];
    return boxes.length ? boxes.filter((x) => x.checked).map((x) => Number(x.dataset.pi)) : p.items.map((_, i) => i);
  };
  const decide = async (action, quiet = false) => {
    if (run.busy || propRun !== run) return;
    run.busy = true;
    const choice = action === "decline" ? [] : picked();
    if (action !== "decline" && !choice.length) {
      run.busy = false;
      play("oops");
      acts.classList.remove("shake");
      void acts.offsetWidth;
      return acts.classList.add("shake");
    }
    stopProposal();
    if (action === "decline") {
      popTone(-3, { vol: 0.12, soft: true });
      if (quiet) hideBubble();
    } else popTone(3);
    try {
      const r = await maid.api("POST", `/api/proposals/${p.id}`, { action, picked: action === "decline" ? undefined : choice });
      if (action === "decline" && quiet) return;
      if (r.done && action !== "decline") {
        say(r.text, { changes: r.changes ?? [], ms: 6000, sound: "ding", mood: rinaMood("reply_proposal_yes") });
        maid.changed();
      } else say(r.text, { ms: 4000 });
    } catch (e) {
      if (!quiet) say(errText(e), { kind: "error", ms: 6000, emotion: "worried" });
    }
  };
  acts.querySelectorAll("button[data-p]").forEach((btn) => (btn.onclick = () => decide(btn.dataset.p)));
  const tick = (t) => {
    if (propRun !== run) return;
    const dt = t - run.last;
    run.last = t;
    // Пауза, пока курсор на облачке (или облачко скрыто под свёрнутой панелью).
    if (!b.matches(":hover") && !b.classList.contains("hidden")) run.left -= dt;
    if (fill) fill.style.transform = `scaleX(${Math.min(1, 1 - run.left / wait)})`;
    if (run.left <= 0) return void decide("decline", true);
    run.raf = requestAnimationFrame(tick);
  };
  run.raf = requestAnimationFrame(tick);
  run.poll = setInterval(async () => {
    try {
      const now = await maid.api("GET", `/api/proposals/${p.id}`);
      if (propRun === run && now.status !== "open") {
        stopProposal();
        hideBubble();
      }
    } catch { /* нет связи — ждём */ }
  }, 4000);
}

// Кнопка, которая нажмётся сама (у наложения планов — «Оставить»): фон заполняется слева направо за wait мс,
// пока курсор на облачке — пауза; дошла — вспыхивает и нажимается (тот же onclick, что у щелчка).
let autoRun = null;
function stopAuto() {
  if (!autoRun) return;
  cancelAnimationFrame(autoRun.raf);
  clearTimeout(autoRun.press);
  autoRun = null;
}
function startAuto(btn, wait) {
  const b = $("#bubble");
  const fill = btn.querySelector(".fill");
  const run = (autoRun = { left: wait, last: performance.now(), raf: 0, press: 0 });
  const tick = (t) => {
    if (autoRun !== run) return;
    const dt = t - run.last;
    run.last = t;
    // Пишут поправку к этому ответу (amend.js) — тоже пауза: «Оставить» не нажмётся посреди поправки.
    if (!b.matches(":hover") && !b.classList.contains("hidden") && !amendHeld() && !sleepAskHeld()) run.left -= dt;
    fill.style.transform = `scaleX(${Math.min(1, 1 - run.left / wait)})`;
    if (run.left > 0) return void (run.raf = requestAnimationFrame(tick));
    btn.classList.add("pressed");
    run.press = setTimeout(() => autoRun === run && (stopAuto(), btn.click()), 380);
  };
  run.raf = requestAnimationFrame(tick);
}

// Время жизни облачка: у важных (см. say) кольцо вокруг ✕ тает к нулю; время вышло — облачко просто пропадает.
// Короткие реплики (без кольца) живут как раньше: целые, потом просто исчезают.
// Пока курсор на облачке — время стоит (кольцо замирает и становится ярче), увели — ещё не меньше LIFE_GRACE мс.
// Облачко под свёрнутой панелью (hidden) тоже ждёт.
const LIFE_GRACE = 2500;
const LIFE_RING = 2 * Math.PI * 10; // длина кольца (r = 10 в viewBox 24)
let life = null;
function stopLife() {
  if (life) cancelAnimationFrame(life.raf);
  life = null;
  $("#bubble").classList.remove("timed", "held");
}
function startLife(total, shown, brief = false) {
  const b = $("#bubble");
  const ring = shown ? b.querySelector(".life-ring") : null;
  const run = (life = { left: total, last: performance.now(), raf: 0 });
  if (shown) b.classList.add("timed");
  const tick = (t) => {
    if (life !== run) return;
    const dt = t - run.last;
    run.last = t;
    // Держит и строка поправки (amend.js): в фокусе, с текстом или поправка ещё идёт.
    // У короткой реплики после ответа курсор ещё на месте кнопки. Её таймер идёт сразу.
    const held = (!brief && b.matches(":hover")) || amendHeld() || sleepAskHeld();
    if (held) run.left = Math.max(run.left, LIFE_GRACE);
    else if (!b.classList.contains("hidden")) run.left -= dt;
    b.classList.toggle("held", held);
    if (ring) ring.style.strokeDashoffset = String(LIFE_RING * (1 - Math.max(0, run.left) / total));
    if (run.left <= 0) return void hideBubble();
    run.raf = requestAnimationFrame(tick);
  };
  run.raf = requestAnimationFrame(tick);
}

