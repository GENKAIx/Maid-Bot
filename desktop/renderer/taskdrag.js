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
  if (ev.button !== 0 || taskDrag) return;
  const head = ev.target.closest("[data-tg-toggle]");
  const grouped = Array.isArray(data?.task_groups);
  const start = { x: ev.clientX, y: ev.clientY, py: ev.clientY, on: false, grouped, account: data?.account };
  if (head) {
    const id = Number(head.dataset.tgToggle);
    if (grouped && data.task_groups.length) taskDrag = { ...start, id, li: head, isGroup: true, pointerId: ev.pointerId };
    return;
  }
  const eventRow = ev.target.closest("li.soon-plan");
  if (eventRow && data?.event_groups && data.task_groups?.length && !ev.target.closest("button")) {
    const plan = [...data.events, ...data.upcoming].find(e => e.id === Number(eventRow.dataset.pid));
    if (plan) taskDrag = { ...start, plan: { id: plan.id, group_id: plan.group_id ?? null }, li: eventRow };
    return;
  }
  const li = ev.target.closest("ul.list li[data-tid]");
  if (!li || ev.target.closest(".check, button, input, a") || li.matches(".leaving, .undo-row, .bin-out")) return;
  taskDrag = { ...start, id: Number(li.dataset.tid), li };
});
function taskDragStart(d) {
  const body = $("#body");
  d.on = true;
  if (d.grouped) taskCardStart(d);
  else taskRowStart(d, body);
  const scroll = () => {
    if (taskDrag !== d) return;
    const r = body.getBoundingClientRect();
    const edge = d.py < r.top + 24 ? -6 : d.py > r.bottom - 24 ? 6 : 0;
    if (edge) { body.scrollTop += edge; taskDragAt(d); }
    d.raf = requestAnimationFrame(scroll);
  };
  d.raf = requestAnimationFrame(scroll);
}
function taskRowStart(d, body) {
  d.ul = d.li.parentElement;
  d.rows = [...d.ul.children].filter((r) => r.dataset.tid);
  d.from = d.k = d.rows.indexOf(d.li);
  d.s0 = body.scrollTop;
  d.boxes = d.rows.map((r) => { const b = r.getBoundingClientRect(); return { top: b.top + d.s0, h: b.height }; });
  d.step = d.li.offsetHeight + (parseFloat(getComputedStyle(d.ul).rowGap) || 0);
  d.grab = d.y + d.s0 - d.boxes[d.from].top;
  d.ul.classList.add("t-sorting");
  d.li.classList.add("t-drag");
}
// Карточки: тянется только копия названия. Исходная строка остаётся на месте, поэтому заголовки свёрнутых
// групп, крайние позиции и другие строки можно находить под курсором даже при автопрокрутке.
function taskCardStart(d) {
  // Снимок видимых карточек в начале жеста включает «Без группы» (0), даже если в ней нет задач.
  d.cards = [...$("#section-tasks").querySelectorAll(".task-group")];
  d.groups = d.cards.map((el) => Number(el.dataset.tg));
  if (d.isGroup) d.li.setPointerCapture(d.pointerId);
  d.owners = new Map(data.tasks.map((t) => [t.id, t.group_id ?? null]));
  d.ids = taskIdsShown;
  d.ghost = document.createElement("div");
  d.ghost.className = "tg-ghost";
  d.ghost.setAttribute("aria-hidden", "true");
  d.ghost.textContent = d.li.querySelector(".t")?.textContent ?? d.li.textContent;
  document.body.appendChild(d.ghost);
  d.li.classList.add("tg-origin");
}
// Перенос за заголовок на любую часть соседней карточки ставит группу на её место.
// В зазоре достаточно попасть между карточками. Высота списка внутри группы не задаёт порог.
function taskGroupAt(d, card) {
  const from = d.groups.indexOf(d.id);
  const target = card ? d.cards.indexOf(card) : d.cards.findIndex((el) => el.getBoundingClientRect().top > d.py);
  const index = target < 0 ? d.cards.length : target;
  const slot = index + Number(!!card && index > from);
  if (slot === from || slot === from + 1) return;
  const after = slot > from;
  d.marker = d.cards[after ? slot - 1 : slot];
  d.marker.classList.add(after ? "tg-after" : "tg-before");
  d.dest = { before: d.groups[slot] ?? null };
}
function taskCardAt(d) {
  d.ghost.style.left = `${Math.max(4, Math.min(d.px + 10, innerWidth - d.ghost.offsetWidth - 4))}px`;
  d.ghost.style.top = `${Math.max(4, Math.min(d.py + 10, innerHeight - d.ghost.offsetHeight - 4))}px`;
  d.marker?.classList.remove("tg-before", "tg-after", "tg-join", "tg-target");
  d.dest = null;
  const el = document.elementFromPoint(d.px, d.py);
  if (d.isGroup) {
    if (el?.closest("#section-tasks, [data-fold='tasks']") || el?.id === "body") taskGroupAt(d, el.closest(".task-group"));
    return;
  }
  if (!el?.closest("#section-tasks")) return;
  const card = el.closest(".task-group");
  if (!card && d.groups.length) return;
  const group = Number(card?.dataset.tg ?? 0);
  const row = el.closest("li[data-tid]");
  const mark = (node, cls, dest) => {
    d.dest = dest;
    d.marker = node;
    node.classList.add(cls);
  };
  // Планы упорядочены по дате и времени, перетаскивание меняет только группу.
  if (d.plan) {
    if (card && group !== (d.plan.group_id ?? 0)) mark(card, "tg-target", { group });
    return;
  }
  // Заголовок / пустое место в группе — в конец, в том числе в закрытую группу.
  if (!row) {
    if (card && group !== (d.owners.get(d.id) ?? 0)) mark(card, "tg-target", { group, before: null });
    return;
  }
  const other = Number(row.dataset.tid);
  if (other === d.id) return;
  const r = row.getBoundingClientRect();
  const y = (d.py - r.top) / r.height;
  // В центре второй свободной задачи — новая группа из двух. По краям остаётся обычная сортировка.
  if (!group && !d.owners.get(d.id) && Math.abs(y - .5) <= .22) {
    return mark(row, "tg-join", { other });
  }
  const ids = d.ids.filter((id) => (d.owners.get(id) ?? 0) === group);
  const before = y < .5 ? other : ids[ids.indexOf(other) + 1] ?? null;
  if (before === d.id || (ids.includes(d.id) && (ids[ids.indexOf(d.id) + 1] ?? null) === before)) return;
  mark(row, y < .5 ? "tg-before" : "tg-after", { group, before });
}
function taskDragAt(d) {
  if (d.grouped) return taskCardAt(d);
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
  if (!d || (d.isGroup && d.pointerId !== ev.pointerId)) return;
  if (!d.on) {
    if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < TASK_DRAG_SLOP) return;
    if (!d.li.isConnected) return void (taskDrag = null);
    clearTimeout(taskDayTimer);
    taskDragStart(d);
  }
  d.px = ev.clientX;
  d.py = ev.clientY;
  taskDragAt(d);
});
function taskDragEnd(drop) {
  const d = taskDrag;
  taskDrag = null;
  if (!d?.on) return;
  cancelAnimationFrame(d.raf);
  // После Esc кнопку мыши могут отпустить гораздо позже. Гасим щелчок этого жеста на заголовке
  // до следующего нажатия мыши, не блокируя клавиатуру или щелчки по другим элементам.
  const eat = (e) => { e.stopPropagation(); e.preventDefault(); };
  if (d.isGroup && !drop) {
    if (d.li.hasPointerCapture(d.pointerId)) d.li.releasePointerCapture(d.pointerId);
    const clear = () => d.li.removeEventListener("click", suppress, true);
    const suppress = (e) => { if (e.detail) eat(e); clear(); };
    d.li.addEventListener("click", suppress, true);
    d.li.addEventListener("pointerdown", clear, { once: true });
  } else {
    window.addEventListener("click", eat, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", eat, { capture: true }), 0);
  }
  if (d.grouped) {
    d.li.classList.remove("tg-origin");
    d.marker?.classList.remove("tg-before", "tg-after", "tg-join", "tg-target");
    d.ghost.remove();
    if (d.redraw) render();
    if (drop && d.dest) widgetTaskGroups.drop(d);
    return;
  }
  d.ul.classList.remove("t-sorting");
  d.li.classList.remove("t-drag");
  for (const r of d.rows) r.style.transform = "";
  if (!drop || d.k === d.from) return void (d.redraw && render());
  const others = d.rows.filter((r) => r !== d.li).map((r) => Number(r.dataset.tid));
  let before = others[d.k];
  if (before === undefined) { // ниже последней показанной — перед следующей за ней (за «Ещё»), если такая есть
    const rest = taskIdsShown.filter((x) => x !== d.id);
    before = rest[rest.indexOf(others[others.length - 1]) + 1] ?? null;
  }
  saveTaskOrder(taskDropOrder(taskIdsShown, d.id, before));
}
document.addEventListener("pointerup", (ev) => {
  const d = taskDrag;
  if (d?.isGroup) {
    if (ev.pointerId !== d.pointerId) return;
    if (d.on) {
      d.px = ev.clientX;
      d.py = ev.clientY;
      taskCardAt(d);
    }
  }
  taskDragEnd(true);
});
document.addEventListener("pointercancel", () => taskDragEnd(false));
window.addEventListener("blur", () => taskDragEnd(false));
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
