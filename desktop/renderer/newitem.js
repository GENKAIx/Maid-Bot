// Одна форма в панели дня. Только свободный интервал сразу задаёт день и часы.
// Название и параметры отправляем в одну ручку, без разбора сообщения и без второй записи.
function newItemRequest(title, day, at, groupId) {
  const group = groupId ? { group_id: groupId } : {};
  if (at.time) return { path: "/api/events", body: { title, date: day, ...at, ...group } };
  return { path: "/api/tasks", body: { title, due_date: day || null, ...group } };
}

itemForm.open = (anchor, slot) => {
  closePlanMenu();
  const account = data.account;
  const panelDay = clockDay ?? data.day;
  const rect = anchor.getBoundingClientRect();
  const box = document.createElement("form");
  box.className = "pl-menu pl-newplan";
  box.setAttribute("aria-label", "Добавить дело");
  box.style.width = `${Math.max(244, rect.width)}px`;
  const icon = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
  const field = (key, label, svg) => `<div class="np-field">
    <button type="button" data-pick="${key}" aria-expanded="false">${svg}<span>${label}</span></button>
    <button type="button" data-clear="${key}" aria-label="${label} — убрать" hidden>${icon("M6 6l12 12M18 6 6 18")}</button></div>`;
  box.innerHTML = `<div class="np-entry">
    <input class="np-title" maxlength="200" placeholder="Что нужно сделать?" aria-label="Что нужно сделать?" autocomplete="off">
    <button type="submit" class="np-save" title="Добавить дело (Enter)" aria-label="Добавить дело">${icon("M12 19V5m-6 6 6-6 6 6")}</button></div>
    <div class="np-fields">
      ${field("date", "Дата", MV_CAL)}
      ${field("time", "Время", icon("M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2"))}
      ${field("group", "Группа", icon("M3 7V6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"))}
    </div>
    <div data-pane="date" hidden></div>
    <div data-pane="time" hidden><input class="np-time" maxlength="13" autocomplete="off" placeholder="15:30 или 15:30–16:30" aria-label="Время"></div>
    <div data-pane="group" hidden><div class="tg-choices"></div>
      <button type="button" class="np-create">+ Новая группа</button>
      <div class="np-entry" hidden><input maxlength="80" placeholder="Название группы" aria-label="Название группы" autocomplete="off">
        <button type="button" class="np-save" title="Создать группу" aria-label="Создать группу">${icon("m5 12 4 4L19 6")}</button></div>
    </div>
    <div class="np-error" role="alert" hidden></div>`;
  const title = box.querySelector(".np-title");
  const when = /** @type {HTMLInputElement} */ (box.querySelector(".np-time"));
  const calendar = box.querySelector('[data-pane="date"]');
  const choices = box.querySelector(".tg-choices");
  const create = box.querySelector(".np-create");
  const groupName = create.nextElementSibling.querySelector("input");
  const error = box.querySelector(".np-error");
  let day = slot ? panelDay : "";
  let autoDay = false, groupId = null, pane = "", saving = false;
  if (slot) when.value = `${clockHm(slot.from)}–${clockHm(Math.min(slot.from + 60, slot.to))}`;
  const live = () => planMenu === box && data?.account === account;
  const group = () => data.task_groups?.find(g => g.id === groupId);
  const position = () => {
    box.style.top = `${Math.max(4, Math.min(rect.top, innerHeight - box.offsetHeight - 4))}px`;
  };
  const message = (text = "") => {
    error.hidden = !text;
    error.textContent = text;
    position();
  };
  const chip = (key, label, value, hint = value) => {
    const pick = box.querySelector(`[data-pick="${key}"]`);
    pick.setAttribute("aria-expanded", String(key === pane));
    pick.title = hint ? `${label} · ${hint}` : label;
    pick.querySelector("span").textContent = value || label;
    pick.nextElementSibling.hidden = !value;
    pick.parentElement.classList.toggle("set", !!value);
  };
  const drawChips = () => {
    chip("date", "Дата", day && (day === data.day ? "Сегодня" : shortDay(day)), day && humanDay(day));
    const at = parseClock(when.value);
    const time = at?.time && pane !== "time" ? [at.time, at.end_time].filter(Boolean).join("–") : when.value.trim();
    chip("time", "Время", time);
    chip("group", "Группа", groupId && (group()?.title ?? "Недоступна"));
    position();
  };
  const drawGroups = () => {
    choices.innerHTML = (data.task_groups ?? []).map(g => `<button type="button" class="${tgClass(g)}" data-group="${g.id}" aria-pressed="${groupId === g.id}">${groupIcon(g.icon)}<b>${esc(g.title)}</b>${groupId === g.id ? "✓" : ""}</button>`).join("");
    position();
  };
  function show(key) {
    pane = key;
    message();
    for (const p of box.querySelectorAll("[data-pane]")) p.hidden = p.dataset.pane !== key;
    if (pane === "date") {
      const first = day || panelDay;
      const st = { day, month: first.slice(0, 7), view: first > dayAfter(data.day, DAYS_AHEAD) ? "month" : "week" };
      const draw = () => {
        moveCalendar(calendar, st, draw, () => { day = st.day; autoDay = false; show(""); });
        position();
      };
      draw();
    }
    if (pane === "group") {
      create.hidden = false;
      create.nextElementSibling.hidden = true;
      drawGroups();
    }
    drawChips();
    if (pane === "time") { when.focus(); when.select(); }
    else if (!pane) title.focus();
  }
  showPlanMenu(box, rect.left, rect.top, true);
  show("");
  const refresh = () => {
    if (!live()) return closePlanMenu();
    if (pane === "group") drawGroups();
    drawChips();
    if (groupId && !group()) message("Группа больше недоступна. Выберите другую или уберите группу.");
  };
  itemForm.sync = refresh;
  box.addEventListener("keydown", (ev) => {
    ev.stopPropagation();
    if (ev.key === "Escape") { ev.preventDefault(); closePlanMenu(); }
    if (ev.key === "Enter" && ev.target === groupName) { ev.preventDefault(); createGroup(); }
  });
  box.addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b || saving) return;
    const { pick, clear, group: selected } = b.dataset;
    if (pick) return show(pane === pick ? "" : pick);
    if (selected) { groupId = Number(selected); return show(""); }
    if (!clear) return;
    if (clear === "date") { day = ""; autoDay = false; }
    if (clear === "time") { when.value = ""; if (autoDay) day = ""; autoDay = false; }
    if (clear === "group") groupId = null;
    show("");
  });
  when.addEventListener("input", () => {
    message();
    if (when.value.trim() && !day) { day = panelDay; autoDay = true; }
    if (!when.value.trim() && autoDay) { day = ""; autoDay = false; }
    drawChips();
  });
  create.onclick = () => {
    create.hidden = true;
    create.nextElementSibling.hidden = false;
    position();
    groupName.focus();
  };
  // Создание группы — явный отдельный шаг. Название дела и выбранные дата и время остаются в форме.
  async function createGroup() {
    if (saving || !live() || !groupName.value.trim()) return;
    saving = true;
    try {
      const made = await maid.api("POST", "/api/task-groups", { title: groupName.value.trim(), color: 1, style: "tint" });
      if (account !== data?.account) return;
      maid.changed();
      await load();
      if (!live()) return;
      groupId = made.id;
      groupName.value = "";
      show("");
      refresh();
    } catch (err) {
      if (live()) message(errText(err));
    } finally { saving = false; }
  }
  create.nextElementSibling.querySelector("button").onclick = createGroup;
  const lockForm = (locked) => {
    saving = locked;
    // Сама форма принимает повторный клик, иначе он попадёт за меню и закроет черновик.
    for (const child of box.children) if (child instanceof HTMLElement) child.inert = locked;
  };
  box.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (saving || !live()) return;
    const name = title.value.trim();
    if (!name) return title.focus();
    const at = parseClock(when.value);
    if (!at) { show("time"); return message("Проверьте время. Например, 15:30 или 15:30–16:30."); }
    if (at.time && !day) { show("date"); return message("Выберите день для этого времени."); }
    if (groupId && !group()) return refresh();
    if (at.time && groupId && !data.event_groups) return message("Для планов в группах нужно обновить сервер.");
    const { path, body } = newItemRequest(name, day, at, groupId);
    lockForm(true);
    try {
      const made = await maid.api("POST", path, body);
      if (account !== data?.account) return;
      if (live()) closePlanMenu();
      popTone(2);
      const where = day ? ` на ${moveWord(day)}` : " без срока";
      const text = `Записала «${name}»${where}${at.time ? ` в ${at.time}` : ""} ✓`;
      if (at.time) {
        quietPlans.add(made.id);
        farPlans.clear();
        sayUnlessClash(made, day, text);
      } else {
        if (day) quietPlans.add(`t${made.id}`);
        say(text, { ms: 5000, undo: made.undo ?? null });
      }
      maid.changed();
      void load();
    } catch (err) {
      if (account !== data?.account) return;
      if (live()) { lockForm(false); message(errText(err)); title.focus(); }
      else say(errText(err), { kind: "error", emotion: "worried", ms: 6000 });
    }
  });
};
