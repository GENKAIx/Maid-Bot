// Перетаскивание окна виджета (К-03, вынесено из widget.js как есть): за шапку, горничную и свёрнутую карточку (draggable);
// окно двигает main.js (maid.dragWidget), отпустили или потеряли захват — dropDrag. Грузится перед widget.js.

// --- перетаскивание за шапку и за горничную: окно двигает main.js по курсору (так верно и на экранах с разным масштабом) ---
// У горничной щелчок — тычок: сдвинул мышь дальше DRAG_SLOP — это перетаскивание, щелчок после него не считается.
const DRAG_SLOP = 4;
let dragEl = null;
let dragFrom = null;
let dragMoved = false;
function draggable(el, skip) {
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || grabbed || skip(e)) return;
    el.setPointerCapture(e.pointerId);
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
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    dropDrag();
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  el.addEventListener("lostpointercapture", () => dragEl === el && dropDrag());
  // Протащили — щелчок, который браузер пришлёт следом, не считается тычком.
  el.addEventListener("click", (e) => {
    if (!dragMoved) return;
    dragMoved = false;
    e.stopImmediatePropagation();
    e.preventDefault();
  }, true);
}
// Захват потерян или кнопку отпустили где-то ещё — окно не должно остаться приклеенным к курсору.
function dropDrag() {
  if (!dragEl) return;
  dragEl.classList.remove("dragging");
  dragEl = null;
  maid.dragWidget("end");
}
const head = $("#head");
draggable(head, (e) => e.target.closest("button"));
draggable($("#maid"), () => false);
// Ряд звёзд — не ручка: после первого щелчка звёзды не ловят мышь (.rated), второе нажатие двойного щелчка попадает в сам ряд.
draggable($("#mini"), (e) => e.target.closest("button, input, .mini-stars"));
document.addEventListener("pointerup", dropDrag);
window.addEventListener("blur", dropDrag);

// --- связь с main и мышь ---
