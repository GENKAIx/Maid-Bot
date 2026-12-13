// Строки списка, что уходят (К-03, вынесено из widget.js как есть): задачи, отменённые или удалённые не здесь, — черта и
// полёт в корзину (flyTasksToBin); сделанное в режиме «прятать» — заливка, улёт и «↶ Вернуть» (startLeave, rowCommit…);
// края и подсказки «ещё 3 задачи ↓» (scrollEdges), подгонка высоты панели (fitPanel). Грузится перед widget.js.

// --- Задачи, отменённые или удалённые не здесь (в чате, в Telegram, с телефона) ---
// Как у планов (clock.js, ejectGone): строку перечёркивает красная черта, копия улетает в корзину, что выезжает под списком задач;
// место строк держится, пока последняя не долетит, потом все смыкаются разом и корзина уезжает. Свёрнутая панель — без полёта.
const binTasks = new Map(); // id → задача, которой уже нет в data.tasks, но её строка ещё улетает
let shownTaskIds = new Set(); // задачи, что были в списке при прошлой перерисовке
let lastTaskRows = null;
let taskBinBusy = false;
const taskRows = () => (binTasks.size ? [...data.tasks, ...[...binTasks.values()].filter((t) => !data.tasks.some((x) => x.id === t.id))] : data.tasks);
function noteGoneTasks() {
  const prev = lastTaskRows;
  lastTaskRows = new Map((data?.tasks ?? []).map((t) => [t.id, t]));
  if (!prev || collapsed || $("#w").classList.contains("hidden") || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const done = new Set((data.done_today ?? []).map((t) => t.id));
  for (const [id, t] of prev) {
    if (!lastTaskRows.has(id) && shownTaskIds.has(id) && !done.has(id) && !doneNow.has(id) && !leavingRows.has(`t${id}`)) binTasks.set(id, t);
  }
}
function flyTasksToBin() {
  if (taskBinBusy) return;
  const rows = [...$("#body").querySelectorAll("li.bin-out")];
  if (!rows.length) return binTasks.clear();
  taskBinBusy = true;
  const ids = rows.map((li) => Number(li.dataset.bin));
  const ghosts = []; // копии в полёте: если окно было скрыто и анимация не доиграла, убрать их в конце
  const can = document.createElement("div");
  can.className = "pl-bin task-bin in";
  can.innerHTML = BIN_SVG;
  rows[0].closest("ul").after(can);
  can.scrollIntoView({ block: "nearest" });
  const start = 300;
  const landed = start + (rows.length - 1) * 180 + 420 + 640;
  const shut = landed + 120;
  animUntil = Date.now() + shut + 340 + 320 + 40;
  rows.forEach((li, i) => setTimeout(() => {
    if (!li.isConnected) return;
    li.classList.add("striking");
    popTone(2, { vol: 0.05, soft: true });
    setTimeout(() => {
      if (!li.isConnected) return;
      const at = li.getBoundingClientRect();
      const to = can.isConnected ? can.querySelector("svg").getBoundingClientRect() : { left: at.left, top: at.top - 60, width: 30, height: 30 };
      const ghost = li.cloneNode(true);
      ghost.classList.add("task-ghost");
      Object.assign(ghost.style, { left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px` });
      document.body.append(ghost);
      ghosts.push(ghost);
      li.style.visibility = "hidden";
      const dx = to.left + to.width / 2 - (at.left + at.width / 2);
      const dy = to.top + to.height / 2 - (at.top + at.height / 2);
      const fly = ghost.animate([
        { transform: "none", opacity: 1, offset: 0 },
        { transform: "translate(-4px, -7px) scale(1.04) rotate(-2deg)", opacity: 1, offset: 0.2 },
        { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 30}px) scale(.55) rotate(6deg)`, opacity: 1, offset: 0.62 },
        { transform: `translate(${dx}px, ${dy}px) scale(.12) rotate(12deg)`, opacity: 0, offset: 1 },
      ], { duration: 640, easing: "cubic-bezier(.45, 0, .7, .5)" });
      setTimeout(() => can.classList.add("open"), 330);
      fly.onfinish = () => {
        ghost.remove();
        popTone(-4, { vol: 0.07 });
        can.classList.remove("open", "gulp"); void can.offsetWidth; can.classList.add("gulp");
        popTone(-6, { vol: 0.05, soft: true });
      };
    }, 420);
  }, start + i * 180));
  setTimeout(() => rows.forEach((li) => {
    if (!li.isConnected) return;
    const h = li.getBoundingClientRect().height;
    li.animate([{ height: `${h}px` }, { height: "0px", minHeight: "0px", paddingTop: "0px", paddingBottom: "0px", marginTop: "0px", marginBottom: "0px" }],
      { duration: 320, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" });
  }), shut);
  setTimeout(() => can.classList.replace("in", "out") || can.classList.add("out"), shut + 340);
  setTimeout(() => {
    can.remove();
    for (const g of ghosts) g.remove();
    for (const id of ids) binTasks.delete(id);
    taskBinBusy = false;
    animUntil = 0;
    render();
  }, shut + 340 + 320);
}

// --- Сделанные задачи в режиме «прятать» (cfg.doneTasks === "hide") ---
// Отметил — строка ROW_FADE мс заливается цветом слева направо, улетает вправо, и список смыкается; только тогда отметка уходит
// на сервер. До этого галочка при наведении — ×: отменить. Мышь вернулась на строку после щелчка — заливка стоит.
// Счётчик «сделано/всего» у заголовка — щелчок показывает сделанное зачёркнутым, пока мышь не уйдёт со списка.
const ROW_FADE = 3000;
const ROW_FLY = 380;
const ROW_SHUT = 220;
const DONE_PEEK = 30000; // запасной срок: обычно сделанное прячется, когда мышь уходит со списка
const UNDO_MARK = "<i>✓</i><b>×</b>";
const UNDO_WINDOW = 3000; // сколько после улёта висит «↶ Вернуть»; отметка уходит на сервер только после него
let bumpAt = 0; // когда счётчик последний раз получил «+1»
let lastLeft = -1;
let allDoneAt = 0;
let peekAt = 0; // когда открыли сделанное — появление проигрывается только тогда, не при каждой перерисовке
let animWait = 0;
const undoFresh = (x) => (Date.now() - x.goneAt < 250 ? " fresh" : "");
const leavingRows = new Map(); // "t12" / "h3" → { at, pausedAt, armed, fly, title, timer }
let showDoneUntil = 0;
let showDoneTimer = 0;
const showingDone = () => Date.now() < showDoneUntil;
const rowLeaving = (x) => `leaving${x.fly ? " fly" : ""}${x.pausedAt ? " hold" : ""}`;
const rowEl = (key) => $("#body").querySelector(`li[data-key="${key}"]`);
// Растворение у края ленты и списка: есть что листать выше или ниже — край тает (style.css, .more-above / .more-below).
// Ниже края есть целые скрытые строки — подсказка «ещё 3 задачи ↓» над краем (ревью Д-02), щелчок прокручивает.
const MORE_BOXES = [["#next", "#nextMore"], ["#body", "#bodyMore"]];
/** Подпись подсказки по скрытым строкам: лента — «ещё 4 дела ↓», список — «ещё 2 привычки и 3 задачи ↓». Пусто — "". */
function moreHintText(box, habits, tasks) {
  if (box === "#next") return tasks ? `ещё ${tasks} ${plural(tasks, "дело", "дела", "дел")} ↓` : "";
  const parts = [habits ? `${habits} ${plural(habits, "привычка", "привычки", "привычек")}` : "", tasks ? `${tasks} ${plural(tasks, "задача", "задачи", "задач")}` : ""].filter(Boolean);
  return parts.length ? `ещё ${parts.join(" и ")} ↓` : "";
}
/** Сколько строк ниже видимого края box (строка, у которой видно меньше половины, считается скрытой). */
function hiddenBelow(b, sel) {
  const edge = b.getBoundingClientRect().bottom;
  let habits = 0, tasks = 0;
  for (const el of b.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (!r.height || r.top + r.height / 2 <= edge) continue;
    if (el.closest(".habit-list")) habits++;
    else tasks++;
  }
  return { habits, tasks };
}
function scrollEdges() {
  const w = $("#w").getBoundingClientRect();
  for (const [id, hintId] of MORE_BOXES) {
    const b = $(id), hint = $(hintId);
    const below = b.scrollTop + b.clientHeight < b.scrollHeight - 2;
    b.classList.toggle("more-above", b.scrollTop > 2);
    b.classList.toggle("more-below", below);
    const n = below && b.offsetParent ? hiddenBelow(b, id === "#next" ? ".nx[data-id]" : ".list > li:not(.did, .more-tasks, .undo-row, .bin-out, .leaving, .grow, .glater, .other-days)") : null;
    const text = n ? moreHintText(id, n.habits, n.tasks) : "";
    hint.classList.toggle("hidden", !text);
    if (!text) continue;
    if (hint.textContent !== text) hint.textContent = text;
    hint.style.top = `${Math.round(b.getBoundingClientRect().bottom - w.top - 24)}px`;
  }
}
for (const [id, hintId] of MORE_BOXES) {
  $(id).addEventListener("scroll", scrollEdges, { passive: true });
  new ResizeObserver(scrollEdges).observe($(id));
  new MutationObserver(() => requestAnimationFrame(scrollEdges)).observe($(id), { childList: true, subtree: true });
  $(hintId).addEventListener("click", () => {
    const b = $(id);
    b.scrollBy({ top: Math.max(40, b.clientHeight * 0.7), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  });
}
// Высота панели по содержимому (ревью Д-02): сколько панели нужно под все строки ленты и списков — main.js (fitWidget) растит
// окно до 540 px панели, пока высоту не задали ручкой. Первый раз за запуск — и вверх, и вниз; дальше только вверх, чтобы панель
// не прыгала под мышью, когда строка уходит.
let fitSent = 0;
function fitPanel() {
  const w = $("#w");
  if (!data || $("#stage").classList.contains("folded") || w.classList.contains("hidden") || w.classList.contains("hist-open")) return;
  if (ubOn()) return; // уборка списка занимает панель той высоты, что была (решение 87)
  if (taskDrag?.on || $("#grip").classList.contains("on") || !w.offsetParent) return;
  const now = w.getBoundingClientRect().height;
  let want = now;
  for (const id of ["#next", "#body"]) {
    const b = $(id);
    if (!b.offsetParent || !b.clientHeight) continue;
    const r = b.getBoundingClientRect();
    const k = r.height / b.offsetHeight || 1; // крупный текст (zoom) — внутренние px в экранные
    if (b.scrollHeight > b.clientHeight + 1) want += (b.scrollHeight - b.clientHeight) * k;
    else if (id === "#body") {
      const last = Math.max(r.top, ...[...b.children].map((c) => c.getBoundingClientRect().bottom));
      want -= Math.max(0, r.bottom - last - 6);
    }
  }
  want = Math.ceil(want);
  if (fitSent && want <= Math.max(now, fitSent)) return; // уже не первый раз — только вверх
  if (Math.abs(want - now) < 4 && fitSent) return;
  fitSent = want;
  maid.resizeWidget("fit", want);
}
$("#body").addEventListener("mouseleave", () => {
  if (!showingDone()) return;
  clearTimeout(showDoneTimer);
  showDoneUntil = 0;
  render();
});
function toggleShowDone() {
  clearTimeout(showDoneTimer);
  showDoneUntil = showingDone() ? 0 : Date.now() + DONE_PEEK;
  peekAt = showDoneUntil ? Date.now() : 0;
  if (showDoneUntil) showDoneTimer = setTimeout(render, DONE_PEEK + 30);
  render();
}
// Отмечена задача: чаще галочка, иногда — палец вверх (task_done в наборе Рины).
function startLeave(key, mark) {
  popTone(4);
  burst(mark);
  xpGain(mark, key[0] === "t" ? "task" : "habit");
  reactEv("task_done");
  leavingRows.set(key, { at: Date.now(), pausedAt: 0, armed: false, fly: false, title: mark.nextElementSibling?.textContent ?? "" });
  render();
  rowCountdown(key);
}
function cancelLeave(key) {
  const x = leavingRows.get(key);
  if (!x || x.fly) return;
  clearTimeout(x.timer);
  leavingRows.delete(key);
  popTone(-5, { vol: 0.2, soft: true });
  xpTake(key[0] === "t" ? "task" : "habit");
  render();
}
function rowCountdown(key) {
  const x = leavingRows.get(key);
  if (!x || x.pausedAt || x.fly) return;
  clearTimeout(x.timer);
  x.timer = setTimeout(() => rowFly(key), Math.max(0, ROW_FADE - (Date.now() - x.at)));
}
function rowHold(key, on) {
  const x = leavingRows.get(key);
  if (!x || x.fly) return;
  if (on && !x.pausedAt) {
    x.pausedAt = Date.now();
    clearTimeout(x.timer);
    rowEl(key)?.classList.add("hold");
  } else if (!on && x.pausedAt) {
    x.at += Date.now() - x.pausedAt;
    x.pausedAt = 0;
    rowEl(key)?.classList.remove("hold");
    rowCountdown(key);
  }
}
// Строка улетела — на её месте «↶ Вернуть» на UNDO_WINDOW мс (мышь на ней — ждёт), потом список смыкается и отметка уходит на сервер.
function rowFly(key) {
  const x = leavingRows.get(key);
  if (!x) return;
  x.fly = true;
  rowEl(key)?.classList.add("fly");
  animUntil = Date.now() + ROW_FLY;
  setTimeout(() => {
    if (leavingRows.get(key) !== x) return;
    x.gone = true;
    x.goneAt = bumpAt = Date.now();
    render();
    x.timer = setTimeout(() => rowCommit(key), UNDO_WINDOW);
  }, ROW_FLY);
}
function undoGone(key) {
  const x = leavingRows.get(key);
  if (!x || x.sent) return;
  clearTimeout(x.timer);
  leavingRows.delete(key);
  popTone(-5, { vol: 0.2, soft: true });
  xpTake(key[0] === "t" ? "task" : "habit");
  render();
}
async function rowCommit(key) {
  const x = leavingRows.get(key);
  if (!x || x.sent) return;
  x.sent = true;
  const el = rowEl(key);
  if (el) {
    el.style.setProperty("height", `${el.offsetHeight}px`);
    void el.offsetHeight;
    el.classList.add("shut");
    animUntil = Date.now() + ROW_SHUT + 40;
    await new Promise((r) => setTimeout(r, ROW_SHUT + 40));
    animUntil = 0;
  }
  const id = Number(key.slice(1));
  const task = key[0] === "t";
  if (task) { keepDone(id, x.title); countDone(data.day); }
  const body = task ? { status: "done" } : habitDoneBody(id); // ×N — последняя отметка нормы (step 1), до смены статуса
  if (!task) { const h = data?.habits?.find((v) => v.id === id); if (h) { h.status = "done"; if (habitNeed(h) > 1) h.count = habitNeed(h); } }
  leavingRows.delete(key);
  render();
  xpHold();
  try {
    await maid.api("POST", task ? `/api/tasks/${id}` : `/api/habits/${id}/mark`, body);
    xpSent();
    maid.changed();
    if (!task) load();
  } catch (err) {
    xpUndo(task ? "task" : "habit");
    play("oops");
    say(errText(err), { kind: "error", ms: 6000 });
    load();
  }
}
// Виджет закрывают, пока висит «Вернуть», — отметить сразу, чтобы не потерять.
window.addEventListener("beforeunload", () => {
  for (const [key, x] of leavingRows) if (x.gone && !x.sent) maid.api("POST", key[0] === "t" ? `/api/tasks/${key.slice(1)}` : `/api/habits/${key.slice(1)}/mark`, key[0] === "t" ? { status: "done" } : habitDoneBody(Number(key.slice(1))));
});
// «Вернуть» под мышью не исчезает; ушла — ещё 1,2 с.
$("#body").addEventListener("mouseover", (e) => {
  const li = e.target.closest("li.undo-row");
  const x = li && leavingRows.get(li.dataset.key);
  if (x && !x.sent && !li.contains(e.relatedTarget)) clearTimeout(x.timer);
});
$("#body").addEventListener("mouseout", (e) => {
  const li = e.target.closest("li.undo-row");
  const x = li && leavingRows.get(li.dataset.key);
  if (!x || x.sent || li.contains(e.relatedTarget)) return;
  clearTimeout(x.timer);
  x.timer = setTimeout(() => rowCommit(li.dataset.key), 1200);
});
// Пауза заливки: мышь ушла со строки — «взвести», вернулась — стоп, ушла — дальше (наведение сразу после щелчка не в счёт).
$("#body").addEventListener("mouseover", (e) => {
  const li = e.target.closest("li.leaving");
  if (li && !li.contains(e.relatedTarget) && leavingRows.get(li.dataset.key)?.armed) rowHold(li.dataset.key, true);
});
$("#body").addEventListener("mouseout", (e) => {
  const li = e.target.closest("li.leaving");
  if (!li || li.contains(e.relatedTarget)) return;
  const x = leavingRows.get(li.dataset.key);
  if (x) x.armed = true;
  rowHold(li.dataset.key, false);
});

