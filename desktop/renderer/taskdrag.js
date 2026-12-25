// Задачи и группы тянут за строку или заголовок. Пока тянут, render ждёт.
// Группы сохраняет widgetTaskGroups, на старом сервере остаётся плоская сортировка /api/tasks/order.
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
  const start = { x: ev.clientX, y: ev.clientY, py: ev.clientY, on: false, grouped, pointerId: ev.pointerId, account: data?.account };
  if (head) {
    const id = Number(head.dataset.tgToggle);
    if (grouped && data.task_groups.length) taskDrag = { ...start, id, li: head, isGroup: true };
    return;
  }
  const eventRow = ev.target.closest("li.soon-plan");
  if (eventRow && data?.event_groups && data.task_groups?.length && !ev.target.closest("button")) {
    const plan = [...data.events, ...data.upcoming, ...(data.grouped_overdue ?? [])].find(e => e.id === Number(eventRow.dataset.pid));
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
// Пока тянем, исходные узлы не переставляем. Снимок высот и зон попадания до первого
// сдвига не даёт строкам сами́м менять место вставки под неподвижной мышью.
function taskCardStart(d) {
  const section = $("#section-tasks");
  d.cards = [...section.querySelectorAll(".task-group")];
  d.groups = d.cards.map((el) => Number(el.dataset.tg));
  d.owners = new Map(data.tasks.map((t) => [t.id, t.group_id ?? null]));
  d.ids = taskIdsShown;
  d.li.setPointerCapture(d.pointerId);
  d.section = section;
  d.source = d.isGroup ? d.li.closest(".task-group") : d.li;
  d.panel = section.closest(".w");
  d.calm = !tgCanAnimate(section);
  d.box = d.source.getBoundingClientRect();
  const top = section.getBoundingClientRect().top;
  const measure = (el) => {
    const b = el.getBoundingClientRect();
    return { el, top: b.top - top, bottom: b.bottom - top };
  };
  d.cardBoxes = d.cards.map(measure);
  d.boxes = d.isGroup ? d.cardBoxes : [...section.querySelectorAll(".tg-head, li:not(.task-group)")]
    .filter((el) => !el.closest("[inert]") && el.offsetHeight).map(measure);
  d.from = d.boxes.findIndex(({ el }) => el === d.source);
  d.step = d.box.height + (parseFloat(getComputedStyle(d.source.parentElement).rowGap) || 0)
    + (parseFloat(getComputedStyle(d.source).marginTop) || 0);

  // Копируем всю карточку с отметками, временем и значком, без вторых id и обработчиков.
  d.ghost = document.createElement("ul");
  d.ghost.className = "list tg-lift";
  d.ghost.setAttribute("aria-hidden", "true");
  d.ghost.inert = true;
  const copy = d.source.cloneNode(true);
  for (const el of [copy, ...copy.querySelectorAll("*")]) {
    el.removeAttribute("id");
    for (const key of Object.keys(el.dataset)) delete el.dataset[key];
  }
  d.ghost.appendChild(copy);
  d.ghost.style.width = `${d.box.width}px`;
  d.ghost.style.height = `${Math.min(d.box.height, d.panel.clientHeight - 22)}px`;
  d.panel.appendChild(d.ghost);
  d.source.classList.add("tg-origin");
  section.classList.add("tg-sorting");
  section.classList.toggle("tg-reduced", d.calm);
  if (!d.plan) {
    d.gap = document.createElement("div");
    d.gap.className = "tg-gap";
    d.gap.setAttribute("aria-hidden", "true");
    d.gap.style.left = `${Math.max(0, d.box.left - section.getBoundingClientRect().left)}px`;
    d.gap.style.width = `${Math.min(d.box.width, section.clientWidth)}px`;
    d.gap.style.height = `${d.box.height}px`;
    section.appendChild(d.gap);
    for (const { el } of d.boxes) el.classList.add("tg-shift");
  }
}

function taskLiftAt(d) {
  const p = d.panel.getBoundingClientRect();
  const x = d.px - d.x + d.box.left - p.left;
  const y = d.py - d.y + d.box.top - p.top;
  const left = Math.max(9, Math.min(x + (d.calm ? 0 : 14), p.width - d.box.width - 9));
  const top = Math.max(10, Math.min(y - (d.calm ? 0 : 12), p.height - d.ghost.offsetHeight - 10));
  d.ghost.style.transform = `translate(${left}px, ${top}px)`;
  if (!d.calm && !d.lifted) {
    d.lifted = true;
    d.ghost.animate([{ translate: "-10px 12px", rotate: "0deg" }, { translate: "2px -3px", rotate: "-2deg", offset: .63 },
      { translate: "0 0", rotate: "-1.2deg" }], { duration: 190, easing: "ease-out" });
    d.ghost.style.rotate = "-1.2deg";
  }
}

// k — индекс в списке без поднятой строки. Карточку целиком двигаем как один элемент,
// а для задачи сдвигаем и строки соседней группы, и её заголовок.
function taskGapAt(d) {
  if (!d.gap) return;
  let k = d.from;
  if (d.dest && !d.dest.other) {
    if (d.isGroup) {
      k = d.boxes.findIndex(({ el }) => el === d.marker);
      if (k > d.from) k++; // вниз — под соседнюю группу
    } else if (d.marker.matches(".task-group")) {
      // Конец открытых задач — перед сделанными, «Ещё» и пустой строкой.
      k = d.boxes.findIndex(({ el }) => el === d.marker.querySelector(".tg-head")) + 1;
      while (k < d.boxes.length && d.marker.contains(d.boxes[k].el)
        && !d.boxes[k].el.matches(".did, .more-tasks, .tg-empty")) k++;
    } else {
      k = d.boxes.findIndex(({ el }) => el === d.marker) + Number(d.marker.classList.contains("tg-after"));
    }
    if (k > d.from) k--;
  }
  d.gap.hidden = !!d.dest?.other;
  if (d.k === k) return;
  d.k = k;
  for (const [i, { el }] of d.boxes.entries()) {
    const dy = i >= k && i < d.from ? d.step : i > d.from && i <= k ? -d.step : 0;
    el.style.setProperty("--tg-shift", `${dy}px`);
  }
  const b = d.boxes[k];
  d.gap.style.top = `${k > d.from ? b.bottom - d.box.height : b.top}px`;
}

// Перенос за заголовок на любую часть соседней карточки ставит группу на её место.
// В зазоре достаточно попасть между карточками. Высота списка внутри группы не задаёт порог.
function taskGroupAt(d, card) {
  const from = d.groups.indexOf(d.id);
  const target = card ? d.cards.indexOf(card) : d.cards.findIndex((el, i) => d.cardBoxes
    ? d.cardBoxes[i].top > d.localY : el.getBoundingClientRect().top > d.py);
  const index = target < 0 ? d.cards.length : target;
  const slot = index + Number(!!card && index > from);
  if (slot === from || slot === from + 1) return;
  const after = slot > from;
  d.marker = d.cards[after ? slot - 1 : slot];
  d.marker.classList.add(after ? "tg-after" : "tg-before");
  d.dest = { before: d.groups[slot] ?? null };
}
function taskCardAt(d) {
  taskLiftAt(d);
  taskCardTarget(d);
  taskGapAt(d);
}
function taskCardTarget(d) {
  d.marker?.classList.remove("tg-before", "tg-after", "tg-join", "tg-target");
  d.dest = null;
  const el = document.elementFromPoint(d.px, d.py);
  d.localY = d.py - d.section.getBoundingClientRect().top;
  const hit = ({ top, bottom }) => d.localY >= top && d.localY < bottom;
  const card = d.cardBoxes.find(hit)?.el;
  if (d.isGroup) {
    if (el?.closest("#section-tasks, [data-fold='tasks']") || el?.id === "body") taskGroupAt(d, card);
    return;
  }
  if (!el?.closest("#section-tasks")) return;
  if (!card && d.groups.length) return;
  const group = Number(card?.dataset.tg ?? 0);
  // Межстрочный отступ относится к ближайшей строке. Иначе курсор на пару
  // пикселей терял цель или внезапно уводил зазор в конец группы.
  const box = d.boxes.find(hit) ?? d.boxes.find(b =>
    (!card || card.contains(b.el)) && d.localY >= b.top - 3 && d.localY < b.bottom + 3);
  const row = box?.el.matches("li[data-tid]") ? box.el : null;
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
  const y = (d.localY - box.top) / (box.bottom - box.top);
  // В центре второй свободной задачи — новая группа из двух. По краям остаётся обычная сортировка.
  if (!group && !d.owners.get(d.id) && Math.abs(y - .5) <= .22) {
    return mark(row, "tg-join", { other });
  }
  const ids = d.ids.filter((id) => (d.owners.get(id) ?? 0) === group);
  const before = y < .5 ? other : ids[ids.indexOf(other) + 1] ?? null;
  if (before === d.id || (ids.includes(d.id) && (ids[ids.indexOf(d.id) + 1] ?? null) === before)) return;
  mark(row, y < .5 ? "tg-before" : "tg-after", { group, before });
}
// На отпускании сохраняем место под строкой на время посадки. Серверный запрос
// стартует сразу. В режиме «Тихо», при отмене и при объединении нет задержки.
function taskCardEnd(d, drop) {
  const clean = () => {
    d.source.classList.remove("tg-origin");
    d.section.classList.remove("tg-sorting", "tg-reduced");
    d.marker?.classList.remove("tg-before", "tg-after", "tg-join", "tg-target");
    for (const { el } of d.boxes) {
      el.classList.remove("tg-shift");
      el.style.removeProperty("--tg-shift");
    }
    d.gap?.remove();
    d.ghost.remove();
    if (d.redraw) render();
  };
  if (!drop || !d.dest || d.calm || d.plan || d.dest.other) {
    clean();
    if (drop && d.dest) widgetTaskGroups.drop(d);
    return;
  }
  const end = d.gap.getBoundingClientRect();
  const panel = d.panel.getBoundingClientRect();
  const x = end.left - panel.left, y = end.top - panel.top;
  const landing = d.ghost.animate([{},
    { transform: `translate(${x + 4}px, ${y - 2}px)`, rotate: ".5deg", offset: .63 },
    { transform: `translate(${x}px, ${y}px)`, rotate: "0deg" },
  ], { duration: 230, easing: "cubic-bezier(.22,.7,.25,1)", fill: "forwards" });
  d.ending = true;
  taskDrag = d;
  const request = widgetTaskGroups.drop(d);
  const timeout = new Promise((resolve) => setTimeout(resolve, 750));
  Promise.allSettled([landing.finished, Promise.race([request, timeout])]).then(() => {
    if (taskDrag !== d) return;
    taskDrag = null;
    // Поднятая мышью строка уже прилетела, не повторяем перелёт по ответу сервера.
    if (!d.isGroup && d.account === data?.account && data.tasks.some(t => t.id === d.id && (t.group_id ?? 0) === d.dest.group)) {
      tgFrames.get(d.section)?.owners.set(`t${d.id}`, d.dest.group);
    }
    clean();
  });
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
  if (!d || d.ending || d.pointerId !== ev.pointerId) return;
  if (!d.on) {
    if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < TASK_DRAG_SLOP) return;
    if (!d.li.isConnected || !d.li.offsetHeight || d.li.closest("[inert]")) return void (taskDrag = null);
    clearTimeout(taskDayTimer);
    taskDragStart(d);
  }
  d.px = ev.clientX;
  d.py = ev.clientY;
  taskDragAt(d);
});
function taskDragEnd(drop) {
  const d = taskDrag;
  if (d?.ending) return;
  taskDrag = null;
  if (!d?.on) return;
  cancelAnimationFrame(d.raf);
  // После Esc кнопку мыши могут отпустить гораздо позже. Гасим щелчок этого жеста на заголовке
  // до следующего нажатия мыши, не блокируя клавиатуру или щелчки по другим элементам.
  const eat = (e) => { e.stopPropagation(); e.preventDefault(); };
  if (d.grouped && !drop) {
    if (d.li.hasPointerCapture(d.pointerId)) d.li.releasePointerCapture(d.pointerId);
    const clear = () => d.li.removeEventListener("click", suppress, true);
    const suppress = (e) => { if (e.detail) eat(e); clear(); };
    d.li.addEventListener("click", suppress, true);
    d.li.addEventListener("pointerdown", clear, { once: true });
  } else {
    window.addEventListener("click", eat, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", eat, { capture: true }), 0);
  }
  if (d.grouped) return taskCardEnd(d, drop);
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
  if (d?.ending) return;
  if (d?.grouped) {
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
