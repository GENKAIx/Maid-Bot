// Группы задач в раскрытом виджете. Отбор дня и настройку «Сколько задач видно» выполняет panel.js до группировки.
// В меню ПКМ и при переносе мышью используем один снимок исходной группы до начала действия.
const tgKey = (id) => `tg-${data.account}-${id}`;
function dueClass(n) {
  return n < -1 ? "over" : n === -1 ? "yesterday" : n <= 1 ? "near" : "";
}
function tgList() {
  // Виртуальная группа разделяет отрицательные и неотрицательные позиции. Тот же порядок в меню.
  const list = [...data.task_groups];
  const at = list.filter((g) => g.pos < 0).length;
  list.splice(at, 0, { id: 0, title: "Без группы", color: 0, style: "plain", ...data.ungrouped_tasks });
  return list;
}

widgetTaskGroups.rows = ({ openTasks, shownTasks, finishedTasks, visibleDone, taskItem, doneItem,
  plans = [], planItem, donePlans = [], donePlanItem, showDonePlans }) => {
  const groups = new Map(tgList().map((g) => [g.id, { g, open: [], done: [], more: 0, pending: 0, finished: 0 }]));
  const of = (t) => groups.get(t.group_id) ?? groups.get(0);
  // Считаем и строки за пределами «Показать ещё», но не анимацию ухода после отметки.
  const nearest = new Map();
  function noteDue(row, date) {
    const bucket = of(row);
    if (date && (!nearest.has(bucket) || date < nearest.get(bucket))) nearest.set(bucket, date);
  }
  for (const e of plans) {
    noteDue(e, e.date_iso);
    of(e).open.push(planItem(e));
  }
  for (const [i, t] of openTasks.entries()) {
    const group = of(t);
    if (i < shownTasks.length) group.open.push(taskItem(t));
    else group.more++;
    if (leavingRows.get(`t${t.id}`)?.gone) group.pending++;
    else noteDue(t, t.due_date);
  }
  for (const t of visibleDone) of(t).done.push(doneItem(t));
  for (const e of donePlans) {
    const bucket = of(e);
    bucket.finished++;
    if (showDonePlans) bucket.done.push(donePlanItem(e));
  }
  // Как в заголовке «Задачи» в panel.js. Сделанное сегодня учитываем даже при скрытых строках.
  // Пока доступно «Вернуть», задача ещё в openTasks. После keepDone она только в finishedTasks.
  for (const t of finishedTasks) of(t).finished++;
  return [...groups.values()].map(bucket => {
    const { g, open, done, more, pending, finished } = bucket;
    const n = nearest.has(bucket) ? daysFrom(data.day, nearest.get(bucket)) : Infinity;
    const tip = n < -1 ? "Просрочено на два дня или больше" : n === -1 ? "Есть дело за вчера" : n <= 1 ? "Есть дело на сегодня или завтра" : "";
    const path = n < -1 ? "M12 7v6m0 4v.1" : "M12 6v6l4 2";
    const badge = tip ? `<svg class="tg-deadline ${dueClass(n)}" aria-hidden="true" viewBox="0 0 24 24">`
      + (n < 0 ? `<circle cx="12" cy="12" r="9"/><path d="${path}"/>`
        : '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 5 3 3 5-5"/>') + "</svg>" : "";
    const closed = !!folded[tgKey(g.id)];
    const total = open.length + more + finished;
    const count = finished + pending;
    const extra = more ? `<li class="more-tasks"><button type="button" data-tg-more>Показать ещё ${more}</button></li>` : "";
    const rows = open.join("") + extra + done.join("");
    const empty = total ? "Все задачи в списке выполнены" : g.open ? "Задачи за пределами списка"
      : `<button type="button" class="tg-add" data-tg-add="${g.id}">+ Добавить задачу</button>`;
    const hint = "Потяните за заголовок, чтобы изменить порядок групп."
      + (data.group_icons ? " Правый щелчок — оформление группы." : g.id ? " Правый щелчок — цвет, стиль и название." : "");
    const left = total - count;
    const progress = total ? `<span class="tg-count${left ? "" : " full"}" title="Выполнено сегодня ${count} из ${total}">`
      + (left ? left : '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8l4 4 8-8"/></svg>') + "</span>" : "";
    const label = esc(g.title + (total ? left ? `. Осталось ${left}` : ". Всё готово" : "") + (tip ? ". " + tip : ""));
    return `<li class="task-group ${tgClass(g)}" data-tg="${g.id}">`
      + `<button type="button" class="tg-head" data-tg-toggle="${g.id}" aria-expanded="${!closed}" aria-controls="tg-rows-${g.id}" aria-label="${label}" title="${tip ? tip + '. ' : ''}${hint}">`
      + `${groupIcon(g.icon)}<span class="t">${esc(g.title)}</span>${badge}${progress}</button>`
      + `<div class="tg-slide" id="tg-rows-${g.id}"${closed ? " inert" : ""}><div><ul class="list">${rows || `<li class="tg-empty">${empty}</li>`}</ul></div></div></li>`;
  });
};

function tgToggle(group, closed) {
  const key = tgKey(group.dataset.tg);
  if (closed) folded[key] = true;
  else delete folded[key];
  saveFolded();
  group.querySelector(".tg-head").setAttribute("aria-expanded", String(!closed));
  const slide = group.querySelector(".tg-slide");
  slide.inert = closed;
  if (!closed) {
    fitPanel();
    slide.addEventListener("transitionend", () => fitPanel(), { once: true });
  }
}
widgetTaskGroups.reveal = (group) => {
  // Переход по ссылке сразу прокручивает к строке, её координаты уже нужны в этом кадре.
  if (group.querySelector(".tg-slide").inert) {
    group.classList.add("tg-instant");
    tgToggle(group, false);
    void group.offsetHeight;
    group.classList.remove("tg-instant");
  }
  if (sectionClosed("tasks")) {
    revealSection("tasks", false);
    cancelSectionFold("tasks");
    render();
  }
};

function tgCurrent(account) {
  return account === data?.account && Array.isArray(data?.task_groups);
}
function tgTaskSnapshot(task) {
  return { id: task.id, group_id: task.group_id ?? null };
}
function tgCanMove(task) {
  const t = data.tasks.find((t) => t.id === task.id);
  return t && (t.group_id ?? null) === task.group_id && !doneNow.has(t.id) && !taskDone.has(t.id)
    && !leavingRows.has(`t${t.id}`) && !binTasks.has(t.id);
}
async function tgRequest(account, path, body, text) {
  if (!tgCurrent(account)) return;
  if (body.if_groups?.some((t) => !tgCanMove(t))) {
    say("Список уже изменился. Выберите задачу ещё раз.", { ms: 5000 });
    return;
  }
  try {
    const r = await maid.api("POST", path, body);
    if (!tgCurrent(account)) return;
    taskPosWait.clear();
    maid.changed();
    say(text, { ms: 5000, undo: r.undo ?? null });
  } catch (err) {
    if (!tgCurrent(account)) return;
    say(errText(err), { kind: "error", emotion: "worried", ms: 6000 });
  }
  await load();
}
function tgMove(account, source, id, before = null) {
  if (!tgCurrent(account)) return;
  const target = tgList().find((g) => g.id === id);
  if (!target) return;
  const text = (id || null) === source.group_id ? "Порядок задач изменён." : `Перенесла в «${target.title}».`;
  return tgRequest(account, "/api/task-groups/move", { ids: [source.id], group_id: id || null, before_id: before, if_groups: [source] }, text);
}

function tgMovePlan(account, source, id) {
  if (!tgCurrent(account) || !data.event_groups || (id || null) === source.group_id) return;
  const target = tgList().find(g => g.id === id);
  if (!target) return;
  farPlans.clear();
  return tgRequest(account, `/api/events/${source.id}/group`, { group_id: id || null, if_group: source.group_id },
    id ? `Перенесла в «${target.title}».` : "Убрала план из группы.");
}

function tgPicker(task, account, x, y, isPlan) {
  if (!tgCurrent(account)) return;
  const source = tgTaskSnapshot(task);
  const menu = document.createElement("div");
  menu.className = "pl-menu tg-picker";
  menu.innerHTML = `<div class="pl-menu-head">Перенести в группу</div><div class="tg-choices">`
    + tgList().map((g) => {
      const current = (source.group_id ?? 0) === g.id;
      return `<button type="button" class="${tgClass(g)}" data-target="${g.id}"${current ? ' disabled aria-current="true"' : ""}>`
        + `${groupIcon(g.icon)}<b>${esc(g.title)}</b>${current ? "✓" : ""}</button>`;
    }).join("")
    + `</div>` + (isPlan ? "" : `<hr><button type="button" data-create>+ Новая группа</button>`);
  showPlanMenu(menu, x, y);
  menu.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button");
    if (!btn || btn.disabled) return;
    closePlanMenu();
    if ("create" in btn.dataset) tgEditor(null, x, y, [source], account);
    else if (isPlan) tgMovePlan(account, source, Number(btn.dataset.target));
    else tgMove(account, source, Number(btn.dataset.target));
  });
}
widgetTaskGroups.picker = (task, account, x, y) => tgPicker(task, account, x, y, false);
widgetTaskGroups.eventPicker = (plan, account, x, y) => tgPicker(plan, account, x, y, true);

widgetTaskGroups.drop = (d) => {
  if (!tgCurrent(d.account)) return;
  const { group, before, other } = d.dest;
  if (d.plan) return tgMovePlan(d.account, d.plan, group);
  if (d.isGroup) {
    const ids = taskDropOrder(d.groups, d.id, before);
    return tgRequest(d.account, "/api/task-groups/order", { ids, if_ids: d.groups }, "Порядок групп изменён.");
  }
  const source = { id: d.id, group_id: d.owners.get(d.id) ?? null };
  if (other) return tgEditor(null, d.px, d.py, [{ id: other, group_id: null }, source], d.account);
  if (!d.groups.length && !data.task_groups.length && tgCanMove(source)) {
    return saveTaskOrder(taskDropOrder(d.ids, d.id, before));
  }
  return tgMove(d.account, source, group, before);
};

function tgAdd(id, x, y) {
  const account = data.account;
  const g = tgList().find((row) => row.id === id);
  if (!g) return;
  closePlanMenu();
  const menu = document.createElement("form");
  menu.className = "pl-menu tg-editor";
  menu.innerHTML = `<label>${esc(g.title)}<input class="${tgClass(g)}" maxlength="200" placeholder="Название задачи" autocomplete="off" required></label>`
    + `<div class="tg-actions"><button type="button">Отмена</button><button type="submit" class="on">Добавить</button></div>`;
  showPlanMenu(menu, x, y);
  const input = menu.querySelector("input");
  input.focus();
  menu.querySelector("button").addEventListener("click", closePlanMenu);
  menu.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const title = input.value.trim();
    if (!title) return;
    closePlanMenu();
    tgRequest(account, "/api/tasks", { title, group_id: id || null }, "Задача добавлена.");
  });
}

// Отдельный выбор для привычек и «Без группы». У именных групп задач он встроен в редактор.
function groupIconMenu(g, kind, x, y) {
  if (!data?.group_icons) return;
  const account = data.account;
  const habit = kind === "habit";
  const prev = groupIconKey(g?.icon);
  const menu = document.createElement("div");
  menu.className = "pl-menu tg-editor";
  menu.innerHTML = `<div class="pl-menu-head">Значок группы</div>${groupIconChoices(prev)}`
    + (habit ? "" : `<button type="button" data-create>+ Новая группа</button>`);
  showPlanMenu(menu, x, y);
  menu.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button");
    if (!btn) return;
    closePlanMenu();
    if (data?.account !== account || !data.group_icons) return;
    if ("create" in btn.dataset) return tgEditor(null, x, y, [], account);
    const icon = btn.dataset.groupIcon;
    if (!icon || icon === prev) return;
    const path = habit ? `/api/habit-groups/${g.id}` : "/api/task-groups/0";
    tgRequest(account, path, { icon, if_icon: prev, ...(habit ? { if_status: "active" } : {}) }, "Значок группы изменён.");
  });
}

function tgEditor(group, x, y, sources = [], account = data.account) {
  if (!tgCurrent(account)) return;
  closePlanMenu();
  const menu = document.createElement("form");
  menu.className = "pl-menu tg-editor";
  const canIcon = !!data.group_icons;
  const prev = group && { title: group.title, color: group.color, style: group.style, ...(canIcon ? { icon: groupIconKey(group.icon) } : {}) };
  let icon = prev?.icon ?? "folder";
  let color = prev?.color ?? (data.task_groups.length % 5) + 1;
  let style = prev?.style ?? "tint";
  menu.innerHTML = `<label>Название группы<input name="title" maxlength="80" placeholder="Например, Дом" autocomplete="off" required></label>`
    + `<div class="tg-colors" role="group" aria-label="Цвет группы">${TG_COLORS.map((title, i) =>
      `<button type="button" data-color="${i}" class="tg-c${i}" title="${title}" aria-label="${title}"></button>`).join("")}</div>`
    + (canIcon ? groupIconChoices(icon) : "")
    + `<div class="tg-styles" role="group" aria-label="Стиль группы">${Object.entries(TG_STYLES).map(([id, title]) =>
      `<button type="button" data-style="${id}">${title}</button>`).join("")}</div>`
    + `<div class="tg-actions"><button type="button" data-secondary${group ? ' title="Все задачи останутся в списке без группы"' : ""}>${group ? "Расформировать" : "Отмена"}</button>`
    + `<button type="submit" class="on">${group ? "Сохранить" : "Создать"}</button></div>`;
  const input = menu.querySelector("input");
  input.value = prev?.title ?? "";
  const sync = () => {
    if (!tgCurrent(account)) return closePlanMenu();
    const title = input.value.trim().replace(/\s+/gu, " ").toLowerCase();
    const busy = tgList().some((g) => group?.id !== g.id && g.title.toLowerCase() === title);
    input.setCustomValidity(busy ? "Это название уже занято. Выберите другое." : "");
    for (const el of menu.querySelectorAll("[data-color]")) el.setAttribute("aria-pressed", String(Number(el.dataset.color) === color));
    for (const el of menu.querySelectorAll("[data-style]")) el.setAttribute("aria-pressed", String(el.dataset.style === style));
    for (const el of menu.querySelectorAll("[data-group-icon]")) el.setAttribute("aria-pressed", String(el.dataset.groupIcon === icon));
    input.className = tgClass({ color, style });
    menu.querySelector('button[type="submit"]').toggleAttribute("disabled", !input.value.trim());
  };
  sync();
  showPlanMenu(menu, x, y);
  input.focus();
  if (group) input.select();
  menu.addEventListener("input", sync);
  menu.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button");
    if (!btn) return;
    if ("secondary" in btn.dataset) {
      closePlanMenu();
      if (group) tgRequest(account, `/api/task-groups/${group.id}`, { dissolve: true, if_group: prev }, "Группа расформирована. Все дела сохранены.");
      return;
    }
    if ("color" in btn.dataset) color = Number(btn.dataset.color);
    if ("style" in btn.dataset) style = btn.dataset.style;
    if ("groupIcon" in btn.dataset) icon = btn.dataset.groupIcon;
    sync();
  });
  menu.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const title = input.value.trim();
    if (!title) return;
    closePlanMenu();
    const body = { title, color, style, ...(canIcon ? { icon } : {}) };
    if (group) {
      if (title !== prev.title || color !== prev.color || style !== prev.style || body.icon !== prev.icon) {
        tgRequest(account, `/api/task-groups/${group.id}`, { ...body, if_group: prev }, "Группа обновлена.");
      }
    } else {
      const move = sources.length ? { ids: sources.map((t) => t.id), if_groups: sources } : {};
      tgRequest(account, "/api/task-groups", { ...body, ...move }, `Создала группу «${title}».`);
    }
  });
}

// Ждём обновления данных после записи. Не открываем свёрнутый виджет и не двигаем список при перетаскивании.
let replyFocus = null;
widgetTaskGroups.focusReply = (changes) => {
  const c = changes.find(c => c.group && c.ref);
  if (!c || collapsed || !data?.account) return;
  replyFocus = { id: c.group.id, ref: c.ref, account: data.account, until: Date.now() + 5000 };
  requestAnimationFrame(() => widgetTaskGroups.paintReply());
};
widgetTaskGroups.paintReply = () => {
  const f = replyFocus;
  if (!f) return;
  if (collapsed || f.account !== data?.account || f.until < Date.now() || taskDrag?.on) {
    replyFocus = null;
    return;
  }
  const sel = `#body [data-tg="${f.id}"]`;
  const row = `${sel} li[data-${f.ref.tbl === "tasks" ? "tid" : "pid"}="${f.ref.id}"]`;
  const g = $(sel);
  if (!g || (!$(row) && f.ref.tbl === "tasks" && !data.tasks?.some(t => t.id === f.ref.id && (t.group_id ?? 0) === f.id))) return;
  replyFocus = null;
  requestAnimationFrame(() => {
    if (collapsed || f.account !== data?.account || !$(sel)) return;
    widgetTaskGroups.reveal($(sel));
    if (f.ref.tbl === "tasks" && !$(row) && !shownTaskIds.has(f.ref.id)) {
      tasksMore = Math.max(tasksMore, data.tasks.length);
      render();
    }
    const group = $(sel);
    if (!group) return;
    const li = $(row);
    const head = group.querySelector(".tg-head");
    const quiet = cfg.fx === "quiet" || matchMedia("(prefers-reduced-motion: reduce)").matches;
    const body = $("#body");
    const top = head.getBoundingClientRect().top;
    const bottom = (li ?? head).getBoundingClientRect().bottom;
    const rect = body.getBoundingClientRect();
    const delta = bottom - top > rect.height ? bottom - rect.bottom : top < rect.top || bottom > rect.bottom
      ? (top + bottom - rect.top - rect.bottom) / 2 : 0;
    if (delta) body.scrollBy({ top: delta, behavior: quiet ? "instant" : "smooth" });
    if (quiet) return;
    const delay = delta ? 300 : 0;
    head.animate([{ backgroundColor: "transparent" }, { backgroundColor: "color-mix(in srgb, var(--tg) 36%, transparent)", offset: .24 },
      { backgroundColor: "transparent" }], { duration: 1100, delay });
    li?.animate([{ transform: "translateY(-5px)", opacity: .42 }, { transform: "none", opacity: 1 }],
      { duration: 420, delay: delay + 70, easing: "cubic-bezier(.2,.8,.2,1)" });
  });
};

widgetTaskGroups.moveSaved = async (account, id, group) => {
  await tgMove(account, { id, group_id: null }, group.id);
  if (tgCurrent(account) && data.tasks.some(x => x.id === id && x.group_id === group.id))
    widgetTaskGroups.focusReply([{ group, ref: { tbl: "tasks", id } }]);
};
