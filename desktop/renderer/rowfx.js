// Строки, что появились или ушли на глазах (К-03, вынесено из widget.js как есть): новые строки въезжают (rowIn,
// settleRows), ушедшие — призраком (ghostRow), привычки переезжают на новое место (flipHabits). Только объявления.
// Грузится перед widget.js.

// --- Строки, что появились или ушли на глазах: блок планов под часами, важные даты над ним, удалённая привычка ---
// Перед перерисовкой — снимок (ключ → место и сама строка), после — новые въезжают с бликом, оставшиеся доезжают со старого
// места, ушедшие гаснут на старом месте (их копия — внутри блока, position: absolute). Первая отрисовка и спрятанная панель —
// без анимации: снимок null. Въезд держится ROW_IN мс и при перерисовке продолжается, а не начинается заново (rowInAt).
const ROW_IN = 1600;
const rowInAt = new Map(); // "имя:ключ" → когда появилась
const rowsSeen = new Set(); // блоки, которые уже рисовались видимыми
/** Что появилось, что осталось, что ушло; only — уходят только эти ключи (у привычек — удалённые, а не спрятанные отмеченные). */
function rowChanges(was, now, only = null) {
  const added = new Set([...now].filter((k) => !was.has(k)));
  const kept = new Set([...now].filter((k) => was.has(k)));
  const gone = new Set([...was].filter((k) => !now.has(k) && (!only || only.has(k))));
  return { added, kept, gone };
}
// Панель видна (не свёрнута и не спрятана): пустой блок сам может быть скрыт (:empty), а первая строка в нём — уже на глазах.
const panelShown = (box) => box.closest(".w")?.offsetParent != null;
function snapRows(box, sel, keyOf, name) {
  if (!rowsSeen.has(name) || !panelShown(box)) return null;
  const out = new Map();
  for (const el of box.querySelectorAll(sel)) {
    const k = keyOf(el);
    if (k) out.set(k, { r: el.getBoundingClientRect(), el, tag: el.parentElement.tagName, cls: el.parentElement.className });
  }
  return out;
}
function settleRows(box, sel, keyOf, was, { name, flip = true, arrive = true, gone = null, pop = false } = /** @type {{ name?: string, flip?: boolean, arrive?: boolean, gone?: any, pop?: boolean }} */ ({})) {
  if (panelShown(box)) rowsSeen.add(name);
  const els = new Map([...box.querySelectorAll(sel)].map((el) => /** @type {[any, Element]} */ ([keyOf(el), el])).filter(([k]) => k));
  const now = Date.now();
  for (const [k, at] of rowInAt) if (now - at > ROW_IN) rowInAt.delete(k);
  if (!was || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const ch = rowChanges(new Set(was.keys()), new Set(els.keys()), gone);
  if (arrive) for (const k of ch.added) rowInAt.set(`${name}:${k}`, now);
  for (const [k, el] of els) {
    const since = rowInAt.get(`${name}:${k}`);
    if (since !== undefined) { rowIn(el, now - since, pop); continue; }
    const dy = flip && was.has(k) ? was.get(k).r.top - el.getBoundingClientRect().top : 0;
    if (Math.abs(dy) > 1) el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 380, easing: "cubic-bezier(.2, .8, .2, 1)" });
  }
  for (const k of ch.gone) ghostRow(box, was.get(k));
}
function rowIn(el, t, pop) {
  const a = el.animate(pop
    ? [{ opacity: 0, transform: "scale(.6)" }, { opacity: 1, transform: "scale(1.08)", offset: 0.6 }, { opacity: 1, transform: "none" }]
    : [{ opacity: 0, transform: "translateX(-16px) scale(.97)" }, { opacity: 1, transform: "none" }],
  { duration: 550, easing: pop ? "ease-out" : "cubic-bezier(.2, .9, .3, 1.25)" });
  const g = el.animate([{ filter: "brightness(1.8)" }, { filter: "none" }], { duration: ROW_IN, easing: "ease-out" });
  a.currentTime = g.currentTime = t;
}
// Ушедшая строка: она сама (уже вне списка) в обёртке с классом прежнего родителя — чтобы стили остались — на старом месте.
function ghostRow(box, old) {
  const wrap = document.createElement(old.tag);
  wrap.className = `${old.cls} row-ghost`;
  wrap.appendChild(old.el);
  box.appendChild(wrap); // до замера: ушла последняя строка — пустой блок спрятан (:empty) и меряется как 0,0
  const b = box.getBoundingClientRect();
  Object.assign(wrap.style, { position: "absolute", left: `${old.r.left - b.left + box.scrollLeft}px`, top: `${old.r.top - b.top + box.scrollTop}px`,
    width: `${old.r.width}px`, margin: "0", padding: "0", pointerEvents: "none", zIndex: "3" });
  const done = () => wrap.remove();
  wrap.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(18px)" }], { duration: 520, delay: 120, easing: "ease-in", fill: "forwards" }).finished.then(done, done);
}
// Привычки, отмеченные в этом окне, — когда (для порядка отмеченных). Перестройка списка привычек — плавная: строка едет
// со старого места на новое (FLIP: запомнить места до перерисовки, после — сдвинуть обратно и отпустить).
const habitDoneAt = new Map();
/** Раздельные ключи сегодняшних и будущих строк. При переезде группа движется вместе со своими привычками. */
const habitFlipKey = (li) => li.querySelector("[data-habit]")?.dataset.habit
  ?? (li.dataset.otherGroup ? `more${li.dataset.otherGroup}` : undefined)
  ?? (li.dataset.later ? `l${li.dataset.later}` : li.dataset.group ? `g${li.dataset.group}` : li.dataset.glater ? `gl${li.dataset.glater}` : undefined);
function habitRects() {
  const out = new Map();
  for (const li of $("#body").querySelectorAll(".habit-list li")) {
    const id = habitFlipKey(li);
    if (id) out.set(id, li.getBoundingClientRect().top);
  }
  return out;
}
function flipHabits(was) {
  if (!was.size || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const li of $("#body").querySelectorAll(".habit-list li")) {
    const top = was.get(habitFlipKey(li));
    const dy = top === undefined ? 0 : top - li.getBoundingClientRect().top;
    if (Math.abs(dy) > 1) li.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 380, easing: "cubic-bezier(.2, .8, .2, 1)" });
  }
}
