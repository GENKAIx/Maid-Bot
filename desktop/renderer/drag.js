// Перетаскивание окна виджета (К-03, вынесено из widget.js как есть): за шапку, горничную и свёрнутую карточку (draggable);
// окно двигает main.js (maid.dragWidget), отпустили или потеряли захват — dropDrag. Грузится перед widget.js.

// --- перетаскивание за шапку и за горничную: окно двигает main.js по курсору (так верно и на экранах с разным масштабом) ---
// У горничной щелчок — тычок: сдвинул мышь дальше DRAG_SLOP — это перетаскивание, щелчок после него не считается.
const DRAG_SLOP = 4;
let dragEl = null;
let dragFrom = null;
let dragMoved = false;

// «Наклон», сила 60%. Окно едет за мышью без задержки. Инерция есть только у картинки внутри #maid.
// Смещения приходят от main.js и при неровных pointermove в окне без фокуса, и при переносе средствами Windows.
const dragTilt = (() => {
  const layer = $("#maidLean");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const strength = 0.6;
  let frame = 0, lastFrame = 0, lastMove = 0, held = false;
  let dx = 0, dy = 0, vx = 0, vy = 0;
  let angle = 0, turn = 0, lift = 0, rise = 0;

  function enabled() {
    return cfg.side !== "none" && cfg.fx !== "quiet" && !reduced.matches;
  }
  function reset() {
    cancelAnimationFrame(frame);
    frame = lastFrame = lastMove = dx = dy = vx = vy = angle = turn = lift = rise = 0;
    held = false;
    layer.style.transform = "";
  }
  function run(now) {
    if (frame) return;
    lastFrame = now;
    frame = requestAnimationFrame(tick);
  }
  const decayAt = (now) => Math.exp(-Math.max(0, now - lastMove - 22) / 65);
  function tick(now) {
    frame = 0;
    if (!enabled()) return reset();
    const dt = Math.min(0.04, Math.max(0.001, (now - lastFrame) / 1000));
    lastFrame = now;
    // После остановки скорость гаснет и без новых событий мыши.
    const decay = decayAt(now);
    const target = -16 * strength * Math.tanh(vx * decay / 730);
    const rest = held ? -3 * strength : 0;
    const height = rest + 7 * strength * Math.tanh(vy * decay / 660);
    // Короткие шаги пружины сохраняют плавность при редких кадрах.
    const steps = Math.ceil(dt / 0.006), h = dt / steps;
    for (let i = 0; i < steps; i++) {
      turn += (24 * 24 * (target - angle) - 2 * 0.68 * 24 * turn) * h;
      angle += turn * h;
      rise += (700 * (height - lift) - 2 * 0.68 * 26 * rise) * h;
      lift += rise * h;
    }
    // До правого края окна всего 2 px. Запас в % ширины за градус по контурам 43 поз. У snooze рисунок доходит до угла.
    const inset = cfg.side === "left" ? 0 : Math.max(0, angle) * (mood === "snooze" ? 1.05 : 0.7);
    layer.style.transform = `translateY(${lift}px) translateX(${-inset}%) rotate(${angle}deg)`;
    if (now - lastMove > 110 && Math.abs(angle) + Math.abs(lift - rest) + Math.abs(turn) * 0.07 + Math.abs(rise) * 0.05 < 0.07) {
      if (!held) return reset();
      layer.style.transform = `translateY(${rest}px)`;
      return;
    }
    frame = requestAnimationFrame(tick);
  }
  function move(x, y, native) {
    dx += x;
    dy += y;
    if (!held && Math.hypot(dx, dy) <= DRAG_SLOP) return;
    if (!native) dragMoved = true;
    if (!enabled()) return reset();
    const now = performance.now();
    const ms = held ? Math.max(5, now - lastMove) : 16;
    if (!held) rise = -90 * strength;
    held = true;
    const a = 1 - Math.exp(-ms / 33);
    const speed = (d) => Math.max(-3600, Math.min(3600, d * 1000 / ms));
    vx += (speed(x) - vx) * a;
    vy += (speed(y) - vy) * a;
    lastMove = now;
    run(now);
  }
  function release() {
    dx = dy = 0;
    if (!held) return;
    held = false;
    const now = performance.now();
    vx *= 0.3 * decayAt(now);
    vy = 0;
    rise += 270 * strength;
    lastMove = now;
    run(now);
  }
  maid.on("drag-shift", (d) => {
    if (!d) return release();
    if (d.native ? grabbed : dragEl) move(d.x, d.y, d.native);
  });
  return { release, reset };
})();

function draggable(el, skip) {
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || grabbed || skip(e)) return;
    // Сохраняем адресата click у плашки. Движение и отпускание по-прежнему всплывают до #mini.
    const handle = el === $("#mini") && e.target.closest("[data-mini-open]");
    (handle || el).setPointerCapture(e.pointerId);
    dragTilt.reset();
    dragEl = el;
    dragFrom = { x: e.screenX, y: e.screenY };
    dragMoved = false;
    el.classList.add("dragging");
    maid.dragWidget("start");
  });
  el.addEventListener("pointermove", (e) => {
    if (dragEl !== el) return;
    if (!dragMoved && Math.hypot(e.screenX - dragFrom.x, e.screenY - dragFrom.y) > DRAG_SLOP) dragMoved = true;
    maid.dragWidget("move");
  });
  const end = (e) => {
    if (dragEl !== el) return;
    if (Math.hypot(e.screenX - dragFrom.x, e.screenY - dragFrom.y) > DRAG_SLOP) dragMoved = true;
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    dropDrag();
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  el.addEventListener("lostpointercapture", () => dragEl === el && dropDrag());
  // Протащили — щелчок, который браузер пришлёт следом, не считается тычком.
  el.addEventListener("click", (e) => {
    if (!dragMoved || e.detail === 0) return;
    dragMoved = false;
    e.stopImmediatePropagation();
    e.preventDefault();
  }, true);
}
// Захват потерян или кнопку отпустили где-то ещё — окно не должно остаться приклеенным к курсору.
function dropDrag() {
  if (!dragEl) return;
  // Потеряли фокус или захват до сдвига: pointerup может не прийти, «погладить» со звуком не должно сработать.
  if (dragEl === $("#maid")) clearTimeout(petTimer);
  dragEl.classList.remove("dragging");
  dragEl = null;
  dragTilt.release();
  maid.dragWidget("end");
}
const head = $("#head");
draggable(head, (e) => e.target.closest("button"));
draggable($("#maid"), () => false);
// Ряд звёзд — не ручка: после первого щелчка звёзды не ловят мышь (.rated), второе нажатие двойного щелчка попадает в сам ряд.
draggable($("#mini"), (e) => e.target.closest("button:not([data-mini-open]), input, .mini-stars"));
// Перерисовка отсчёта убрала захватившую указатель плашку — событие приходит в document.
document.addEventListener("lostpointercapture", (e) => { if (e.target === document && dragEl === $("#mini")) dropDrag(); });
document.addEventListener("pointerup", dropDrag);
window.addEventListener("blur", dropDrag);

// --- связь с main и мышь ---
