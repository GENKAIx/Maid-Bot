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
// У скрытых строк top = 0. Раскрытие раздела не является перестановкой привычек.
function canFlipHabits() {
  const section = $("#section-habits");
  return section?.offsetHeight && !section.classList.contains("moving");
}
function habitRects() {
  const out = new Map();
  if (!canFlipHabits()) return out;
  for (const li of $("#body").querySelectorAll(".habit-list li")) {
    const id = habitFlipKey(li);
    if (id) out.set(id, li.getBoundingClientRect().top);
  }
  return out;
}
function flipHabits(was) {
  if (!was.size || !canFlipHabits() || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const li of $("#body").querySelectorAll(".habit-list li")) {
    const top = was.get(habitFlipKey(li));
    const dy = top === undefined ? 0 : top - li.getBoundingClientRect().top;
    if (Math.abs(dy) > 1) li.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 380, easing: "cubic-bezier(.2, .8, .2, 1)" });
  }
}

// Снимок привязан к показанному списку: перед ответом сервера уже могли подкрасить кнопку
// или поменять счётчик шага на месте. Свёрнутый список и новый день начинают с чистого листа.
const habitMotionFrames = new WeakMap();
function habitMotionBefore() {
  const list = $("#body").querySelector(".habit-list:not(.row-ghost)");
  const was = habitMotionFrames.get(list);
  return was?.day === data.day && list?.offsetHeight && panelShown(list)
    && !matchMedia("(prefers-reduced-motion: reduce)").matches ? was : null;
}

// При очередной сборке списка продолжаем только тот же переход, пока его время не истекло.
function habitMotionCue(old, from, to, start, now, duration) {
  if (start) return { from, to, at: now };
  return old && old.to === to && now - old.at < duration ? old : null;
}
function habitMotionAfter(was) {
  const list = $("#body").querySelector(".habit-list");
  if (!list) return;
  const frame = { day: data.day, rows: new Map(), focus: new Map() };
  habitMotionFrames.set(list, frame);
  if (!list.offsetHeight) was = null;
  const now = performance.now();
  const habits = new Map((data.habits ?? []).map(h => [h.id, h]));
  const groups = new Map((data.habit_groups ?? []).map(g => [g.id, g]));
  for (const li of list.querySelectorAll("li.grow, li.habit:not(.later)")) {
    const key = habitFlipKey(li);
    if (!key) continue;
    const group = li.dataset.group;
    const h = group ? groups.get(Number(group)) : habits.get(Number(key));
    if (!h) continue;
    const done = group ? h.closed : h.status === "done";
    const next = li.nextElementSibling;
    // Соединяем только соседние галочки. Частичный повтор и пропуск разрывают линию.
    const neighbor = done && li.matches(".mem:not(.leaving)") && next?.matches("li.mem.habit:not(.later, .leaving)") ? habitFlipKey(next) : null;
    const other = neighbor && habits.get(Number(neighbor));
    const link = other?.status === "done" && other.group_id === h.group_id ? neighbor : null;
    if (link) li.classList.add("hm-linked");
    const bar = li.querySelector(".cm-bar i");
    const meter = bar ? stats(h) : null;
    const active = li.matches(".mem.next-up:not(.leaving)");
    if (active) frame.focus.set(h.group_id, key);
    const row = { done, streak: h.streak, link, meter, width: bar?.dataset.w, group: h.group_id };
    frame.rows.set(key, row);
    const old = was?.rows.get(key);
    if (!old || old.group !== row.group) continue;

    if (link) {
      // Пара может замкнуться с любого конца, в том числе с двух сторон новой галочки.
      const previous = was.rows.get(link);
      const draw = !old.done || (previous?.group === row.group && !previous?.done);
      row.draw = habitMotionCue(old.draw, null, link, draw, now, 430);
      if (row.draw) {
        li.classList.add("hm-draw");
        li.style.setProperty("--hm-out", `${row.draw.at - now}ms`);
        next.style.setProperty("--hm-in", `${row.draw.at - now + 180}ms`);
      }
    }
    if (active) {
      const from = was.focus.get(row.group);
      row.slide = habitMotionCue(old.slide, from, key, from && from !== key, now, 400);
      // Начало берём в новой раскладке. Перемещение всей группы уже учитывает flipHabits.
      const origin = row.slide && list.querySelector(`[data-habit="${row.slide.from}"]`)?.closest("li.mem");
      if (origin && habits.get(Number(row.slide.from))?.group_id === row.group) {
        const band = document.createElement("span");
        band.className = "hm-band";
        band.setAttribute("aria-hidden", "true");
        band.style.setProperty("--hm-y", `${origin.offsetTop - li.offsetTop}px`);
        band.style.setProperty("--hm-height", `${origin.offsetHeight}px`);
        band.style.setProperty("--hm-delay", `${row.slide.at - now}ms`);
        li.appendChild(band);
      }
    }
    // У рубежей 7, 30 и 100 уже есть свой эффект в habitparty.js.
    const fire = li.querySelector(".flame:not(.flare) em");
    if (fire && done) {
      row.flash = habitMotionCue(old.flash, old.streak, row.streak, row.streak > old.streak, now, 570);
      if (row.flash) {
        fire.classList.add("hm-flash");
        fire.style.setProperty("--hm-delay", `${row.flash.at - now}ms`);
      }
    }
    if (meter && old.meter?.total === meter.total) {
      row.fill = habitMotionCue(old.fill, old.width, meter.done, meter.done > old.meter.done, now, 760);
      if (row.fill) {
        bar.parentElement.classList.add("hm-fill");
        bar.parentElement.style.setProperty("--hm-from", `${row.fill.from}%`);
        bar.parentElement.style.setProperty("--hm-delay", `${row.fill.at - now}ms`);
      }
    }
  }
}

// «Задача в группу». Источник — прошлый показанный снимок, а не само нажатие или текст ответа.
// Так одинаково работают команда Рине, ручной перенос, «Вернуть» и обновление с другого устройства.
const tgFrames = new WeakMap();
const TG_FLIGHT = 400;
const TG_ACCENT = 650;
function tgCanAnimate(section) {
  return section?.offsetHeight && !section.classList.contains("moving") && panelShown(section)
    && !document.hidden && !collapsed && cfg.fx !== "quiet" && !matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Задача и план могут иметь один номер. Учитываем и скрытые за лимитом строки, чтобы «Показать ещё»
// или появление в срок не выглядело переносом. В «Без группы» подсвечиваем только возврат из другой группы.
function tgOwners(tasks, plans) {
  const owners = new Map();
  for (const t of tasks) owners.set(`t${t.id}`, t.group_id ?? 0);
  for (const p of plans) owners.set(`p${p.id}`, p.group_id ?? 0);
  return owners;
}
function tgTransfers(previous, current, groups) {
  const to = new Map();
  for (const [key, id] of current) {
    const from = previous.get(key) ?? 0;
    if (from === id || (from && !groups.has(from)) || (id && !groups.has(id))) continue;
    to.set(key, id);
  }
  return to;
}

// Координаты внутри раздела: изменение высоты ленты или привычек выше не сдвигает весь список.
function tgSpots(section) {
  const spots = new Map();
  const top = section.getBoundingClientRect().top;
  for (const el of section.querySelectorAll(".tg-head, li[data-tid], li[data-pid], li.did")) {
    if (el.closest("[inert]")) continue;
    const d = el.dataset;
    const key = d.tgToggle ? `g${d.tgToggle}` : d.tid ? `t${d.tid}` : d.pid ? `p${d.pid}`
      : `d${el.querySelector("[data-reopen]")?.dataset.reopen ?? "p" + el.querySelector("[data-reopen-plan]")?.dataset.reopenPlan}`;
    spots.set(key, { el, y: el.getBoundingClientRect().top - top });
  }
  return spots;
}
function tgMotionBefore(tasks, plans, groupIds) {
  if (!cfg.sections.tasks || !Array.isArray(data.task_groups)) return null;
  const section = $("#section-tasks");
  const old = tgFrames.get(section);
  const frame = { day: data.day, account: data.account, owners: tgOwners(data.tasks, [...data.events, ...data.upcoming, ...(data.grouped_overdue ?? [])]), cue: null };
  if (!old || old.day !== frame.day || old.account !== frame.account || !groupIds.size || !tgCanAnimate(section)) return frame;
  const to = tgTransfers(old.owners, tgOwners(tasks, plans), groupIds);
  const now = performance.now();
  if (to.size) {
    const from = new Map();
    for (const [key, spot] of tgSpots(section)) from.set(key, spot.y);
    frame.cue = { from, to, at: now };
  } else if (old.cue && now - old.cue.at < TG_ACCENT) {
    frame.cue = old.cue; // очередная перерисовка продолжает тот же перелёт
  }
  return frame;
}
function tgMotionAfter(frame) {
  const section = $("#section-tasks");
  if (!section || !frame) return;
  tgFrames.set(section, frame);
  if (!frame.cue || !tgCanAnimate(section)) { frame.cue = null; return; }
  const { from, to, at } = frame.cue;
  const age = performance.now() - at;
  const targets = new Set([...to.values()].map(id => `g${id}`));
  const spots = tgSpots(section);
  const limit = $("#body").clientHeight;
  for (const [key, { el, y }] of spots) {
    const moving = to.has(key);
    const dy = from.get(key) - y;
    const travel = Math.abs(dy) <= limit;
    const duration = moving ? TG_FLIGHT : 250;
    if (age < duration && (moving || (travel && Math.abs(dy) > 1))) {
      // Высвобождаем место в ряду. Двигается сама строка с рабочей галочкой, без копий поверх кнопок.
      const start = travel ? { transform: `translateY(${dy}px)` } : { transform: "translateX(-10px)", opacity: 0 };
      const frames = moving ? [start, { transform: `translate(7px, ${travel ? dy * .5 : 0}px)`, offset: .5 }, { transform: "none", opacity: 1 }]
        : [start, { transform: "none" }];
      const a = el.animate(frames, { id: "tg-move", duration, easing: moving ? "cubic-bezier(.45,0,.2,1)" : "cubic-bezier(.2,.8,.2,1)" });
      a.currentTime = age;
      if (moving) {
        el.classList.add("tg-flight");
        if (el.dataset.tid && taskArriveAt.has(Number(el.dataset.tid))) el.dataset.arrive = el.dataset.tid;
        const settled = () => el.classList.remove("tg-flight");
        a.finished.then(settled, settled);
      }
    }
    if (moving || targets.has(key)) {
      // Свёрнутая группа и скрытая за лимитом задача дают отклик только на заголовке.
      const color = "color-mix(in srgb, var(--tg) 25%, transparent)";
      el.animate([{}, { boxShadow: `inset 0 0 0 1px ${color}, inset 0 0 0 60px ${color}`, offset: moving ? .55 : .32 }, {}],
        { id: "tg-accent", duration: TG_ACCENT }).currentTime = age;
    }
  }
}
