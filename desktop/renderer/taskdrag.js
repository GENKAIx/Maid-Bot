// Свой порядок задач в виджете (К-03, вынесено из widget.js как есть): строку задачи тянут мышью, соседние расступаются,
// отпустил — POST /api/tasks/order (saveTaskOrder); до ответа сервера опрос не откатывает строку (taskPosWait, applyTaskPos).
// Грузится перед widget.js.

// --- Свой порядок задач: строку тянут мышью, как карточку плана (clock.js): нажал и повёл дальше TASK_DRAG_SLOP ---
// Строка едет за курсором по вертикали, соседние расступаются (.15 с; «меньше движения» — сразу), у края списка он сам
// прокручивается. Отпустил — все открытые задачи списка (и те, что за «Ещё») получают места сверху вниз: POST /api/tasks/order.
// Новые задачи (без места) потом встают над расставленными. Esc или потеря мыши — строка возвращается. Пока тянут, render ждёт.
const TASK_DRAG_SLOP = 6;
let taskDrag = null;
let taskIdsShown = []; // id открытых задач в порядке списка (render), с теми, что за «Ещё»
const taskPosWait = new Map(); // id → { pos, ok }: отправленный порядок; опрос со старым не откатывает строку, пока сервер не вернёт его
/** Новый порядок: id встаёт перед before (null или нет в списке — в конец). */
function taskDropOrder(ids, id, before) {
  const out = ids.filter((x) => x !== id);
  const i = before == null ? -1 : out.indexOf(before);
  out.splice(i < 0 ? out.length : i, 0, id);
  return out;
}
/** Отправленный порядок поверх снимка с сервера; сервер вернул тот же — ждать больше нечего. */
function applyTaskPos(tasks) {
  if (!taskPosWait.size || !Array.isArray(tasks)) return;
  const have = new Set(tasks.map((t) => t.id));
  for (const id of taskPosWait.keys()) if (!have.has(id)) taskPosWait.delete(id);
  for (const t of tasks) {
    const w = taskPosWait.get(t.id);
    if (!w) continue;
    if (w.ok && t.pos === w.pos) taskPosWait.delete(t.id);
    else t.pos = w.pos;
  }
}
$("#body").addEventListener("pointerdown", (ev) => {
  const li = ev.target.closest("ul.list li[data-tid]");
  if (ev.button !== 0 || !li || taskDrag || ev.target.closest(".check, button, input, a") || li.matches(".leaving, .undo-row, .bin-out")) return;
  taskDrag = { id: Number(li.dataset.tid), li, x: ev.clientX, y: ev.clientY, py: ev.clientY, on: false };
});
function taskDragStart(d) {
  const body = $("#body");
  d.on = true;
  d.ul = d.li.parentElement;
  d.rows = [...d.ul.children].filter((r) => r.dataset.tid);
  d.from = d.k = d.rows.indexOf(d.li);
  d.s0 = body.scrollTop;
  d.boxes = d.rows.map((r) => { const b = r.getBoundingClientRect(); return { top: b.top + d.s0, h: b.height }; });
  d.step = d.li.offsetHeight + (parseFloat(getComputedStyle(d.ul).rowGap) || 0);
  d.grab = d.y + d.s0 - d.boxes[d.from].top;
  d.ul.classList.add("t-sorting");
  d.li.classList.add("t-drag");
  const scroll = () => {
    if (taskDrag !== d) return;
    const r = body.getBoundingClientRect();
    const edge = d.py < r.top + 24 ? -6 : d.py > r.bottom - 24 ? 6 : 0;
    if (edge) { body.scrollTop += edge; taskDragAt(d); }
    d.raf = requestAnimationFrame(scroll);
  };
  d.raf = requestAnimationFrame(scroll);
}
function taskDragAt(d) {
  const b = d.boxes;
  const me = b[d.from];
  const top = Math.min(Math.max(d.py + $("#body").scrollTop - d.grab, b[0].top), b[b.length - 1].top + b[b.length - 1].h - me.h);
  d.li.style.transform = `translateY(${top - me.top}px)`;
  // k — куда встанет строка: сколько других строк останутся выше. Строку выше её места обходит верхний край поднятой, ниже —
  // нижний (по середине соседа): так и строка в две строки встаёт первой или последней — середины у края не сходятся.
  d.k = b.filter((x, i) => i < d.from ? x.top + x.h / 2 < top : i > d.from && x.top + x.h / 2 <= top + me.h).length;
  d.rows.forEach((r, i) => {
    if (i === d.from) return;
    const o = i < d.from ? i : i - 1; // место среди остальных
    const shift = i < d.from && o >= d.k ? d.step : i > d.from && o < d.k ? -d.step : 0;
    r.style.transform = shift ? `translateY(${shift}px)` : "";
  });
}
document.addEventListener("pointermove", (ev) => {
  const d = taskDrag;
  if (!d) return;
  if (!d.on) {
    if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < TASK_DRAG_SLOP) return;
    clearTimeout(taskDayTimer);
    taskDragStart(d);
  }
  d.py = ev.clientY;
  taskDragAt(d);
});
function taskDragEnd(drop) {
  const d = taskDrag;
  taskDrag = null;
  if (!d?.on) return;
  cancelAnimationFrame(d.raf);
  d.ul.classList.remove("t-sorting");
  d.li.classList.remove("t-drag");
  for (const r of d.rows) r.style.transform = "";
  // Щелчок, который браузер пришлёт после отпускания, не должен открыть день задачи.
  const eat = (e) => { e.stopPropagation(); e.preventDefault(); };
  window.addEventListener("click", eat, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", eat, { capture: true }), 0);
  if (!drop || d.k === d.from) return void (d.redraw && render());
  const others = d.rows.filter((r) => r !== d.li).map((r) => Number(r.dataset.tid));
  let before = others[d.k];
  if (before === undefined) { // ниже последней показанной — перед следующей за ней (за «Ещё»), если такая есть
    const rest = taskIdsShown.filter((x) => x !== d.id);
    before = rest[rest.indexOf(others[others.length - 1]) + 1] ?? null;
  }
  saveTaskOrder(taskDropOrder(taskIdsShown, d.id, before));
}
document.addEventListener("pointerup", () => taskDragEnd(true));
document.addEventListener("pointercancel", () => taskDragEnd(false));
document.addEventListener("keydown", (e) => { if (e.key === "Escape") taskDragEnd(false); });
async function saveTaskOrder(ids) {
  const sent = new Map(ids.map((id, i) => [id, { pos: i, ok: false }]));
  for (const [id, w] of sent) taskPosWait.set(id, w);
  applyTaskPos(data?.tasks);
  render();
  try {
    await maid.api("POST", "/api/tasks/order", { ids });
    for (const w of sent.values()) w.ok = true;
  } catch (err) {
    for (const [id, w] of sent) if (taskPosWait.get(id) === w) taskPosWait.delete(id);
    lastJson = ""; // следующий опрос вернёт порядок с сервера
    load();
    const msg = String(err?.message ?? err);
    say(/нет такого адреса|404/.test(msg) ? "Сервер ещё не умеет менять порядок задач — его нужно обновить." : `Не вышло: ${errText(msg)}`, { kind: "error", retry: () => saveTaskOrder(ids), emotion: "worried", ms: 6000 });
  }
}
