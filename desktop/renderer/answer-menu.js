// Меню подтверждённой записи или напоминания. Состояние живёт ровно столько, сколько его amendRun.
// Вынесено из #perch: край панели обрезает всё ниже облачка. reportRegions учитывает меню отдельно.
$("#bubbleActions").addEventListener("click", (e) => {
  if (e.target.closest("[data-i=more]")) amendMenuToggle(e);
});
new ResizeObserver(reportRegions).observe(amendMenu);

function amendDisplay(view, html, keyboard = false) {
  amendRun.view = view;
  amendErr("");
  amendBody.innerHTML = html;
  amendBox.classList.toggle("hidden", view !== "rina");
  amendMenu.classList.remove("hidden");
  amendMenu.dataset.view = view;
  amendMenu.setAttribute("aria-label", amendRun.plan ? "Действия с планом" : "Правки и отмена");
  amendMenu.scrollTop = 0;
  $("#bubbleActions [data-i=more]").setAttribute("aria-expanded", "true");
  if (keyboard) amendBody.querySelector("button")?.focus({ preventScroll: true });
  reportRegions();
}
function amendMenuToggle(e) {
  if (!amendRun || amendRun.busy) return;
  if (amendRun.view) amendMenuClose(!e.detail);
  else amendActions(!e.detail);
}
function amendActions(keyboard) {
  const { cards, reverse, plan } = amendRun;
  const rows = amendChoices(cards, "when");
  const count = cards.filter((c) => !c.gone).length;
  const undo = count > 2 ? "Отменить все записи" : count === 2 ? "Отменить обе записи" : "Отменить запись";
  const item = (field, title, extra = "") => `<button data-edit="${field}">${amendIcon(field)}${title}${extra}</button>`;
  let html = "";
  if (rows.length) {
    const tasks = rows.some((c) => c.kind === "task"), plans = rows.some((c) => c.kind === "event");
    const title = plan ? "Перенести" : tasks ? (plans ? "Время или срок" : "Изменить срок") : "Поправить время";
    const ed = rows[0].edit;
    const value = ed.time ?? (ed.due_date ? humanDay(ed.due_date).split(",")[0] : "");
    html += item("when", title, rows.length === 1 && value ? `<small>${esc(value)}</small>` : "");
    html += item("name", "Изменить название");
  }
  if (amendChoices(cards, "rina").length) html += item("rina", "Попросить Рину", '<small class="answer-ai">ИИ</small>');
  if (reverse) html += item("revert", "Отменить правку");
  if (plan?.due) {
    html += `<hr><button data-edit="skip" title="Закрыть напоминание и оставить план в расписании">${amendIcon("skip")}Пропустить план</button>`;
  } else if (amendRun.messageId) {
    if (html) html += "<hr>";
    html += `<button data-i="undo">${amendIcon("undo")}${plan ? "Отменить правку" : undo}</button>`;
  }
  amendDisplay("actions", html, keyboard);
}
function amendHead(title) {
  return `<div class="answer-head"><button type="button" data-back aria-label="Назад">${amendIcon("back")}</button>${title}</div>`;
}
function amendPick(field, keyboard) {
  const rows = amendChoices(amendRun.cards, field);
  amendRun.field = field;
  // Старый сервер не умеет ограничивать просьбу одной записью и не присылает edit.
  if (rows.length === 1 || (field === "rina" && !amendRun.cards.some((c) => c.edit))) return amendOpenField(field, rows[0]);
  const choices = rows.map((c, i) => {
    const meta = [KIND[c.kind]?.[1], c.detail].filter(Boolean).join(" · ");
    return `<button data-pick="${i}"><span><small>${esc(meta)}</small>${esc(c.title)}</span>${amendIcon("next")}</button>`;
  });
  amendDisplay("pick", amendHead("Какую запись поправить?") + choices.join(""), keyboard);
}
function amendOpenField(field, card) {
  if (!card) return;
  const run = amendRun;
  run.card = card;
  const picked = run.view === "pick";
  run.picked = picked;
  run.target = field === "rina" && (picked || card.edit) ? amendKey(card.ref) : undefined;
  const task = card.kind === "task";
  const title = field === "rina" ? "Попросить Рину" : field === "name" ? "Изменить название" : task ? "Изменить срок" : run.plan ? "Перенести" : "Поправить время";
  const head = amendHead(title) + (picked ? `<div class="answer-target" title="${esc(card.title)}">${esc(card.title)}</div>` : "");
  let input;
  if (field === "rina") {
    amendDisplay("rina", head);
    if (run.plan) amendInput.placeholder = "Что изменить в плане?";
    amendBox.querySelector("button").disabled = !amendInput.value.trim();
    input = amendInput;
  } else {
    let control;
    if (field === "name") {
      control = '<textarea name="value" aria-label="Новое название" rows="3" maxlength="200" required></textarea>';
    } else if (task) {
      control = '<input name="value" aria-label="Новый срок" type="date">';
    } else {
      const step = (n) => `<button type="button" data-step="${n}" aria-label="На 15 минут ${n > 0 ? "позже" : "раньше"}">${n > 0 ? "+15" : "−15"}</button>`;
      control = `<div class="answer-time">${step(-15)}<input type="text" name="value" aria-label="Новое время" placeholder="ЧЧ:ММ" maxlength="5" required>${step(15)}</div>`;
      if (run.plan) control = '<div class="mv"></div><input type="hidden" name="date"><div class="mv-when" aria-live="polite"></div>' + control;
    }
    const key = field === "name" ? "title" : task ? "due_date" : "time";
    amendDisplay("manual", head + `<form autocomplete="off" data-key="${key}">${control}
      <div class="answer-bottom"><small>Без ИИ</small><button type="submit">${run.plan && key === "time" ? "Перенести" : "Сохранить"}</button></div></form>`);
    input = amendBody.querySelector("[name=value]");
    if (input.form.elements.date) {
      const day = card.edit.date_iso;
      const st = { day, month: day.slice(0, 7), view: day > dayAfter(data.day, DAYS_AHEAD) ? "month" : "week" };
      const redraw = () => {
        moveCalendar(input.form.querySelector(".mv"), st, redraw);
        input.form.elements.date.value = st.day;
        input.form.querySelector(".mv-when").textContent = moveWhen(st.day);
        amendErr("");
        amendValidate(input.form);
      };
      redraw();
    }
    input.value = card.edit[key] ?? "";
    amendValidate(input.form);
  }
  maid.focusInput(true);
  input.focus({ preventScroll: true });
  if (input.type !== "date") input.select();
}
function amendValidate(form) {
  const key = form.dataset.key, input = form.elements.value;
  const raw = input.value.trim().replace(/\s+/g, " ");
  const value = key === "time" ? amendTime(raw) : raw;
  for (const step of form.querySelectorAll("[data-step]")) step.disabled = !amendTime(value, Number(step.dataset.step));
  const date = form.elements.date;
  const unchanged = (amendRun.card.edit[key] ?? "") === value && (!date || date.value === amendRun.card.edit.date_iso);
  const disabled = unchanged || (date && !date.validity.valid) || !input.validity.valid || (!value && key !== "due_date");
  form.querySelector("[type=submit]").disabled = disabled;
  return disabled ? null : { [key]: value || null, ...(date && { date_iso: date.value }) };
}
function amendMenuBack() {
  const run = amendRun;
  if (!run || run.busy) return;
  if (run.view === "actions") return amendMenuClose(true);
  if (amendMenu.contains(document.activeElement)) document.activeElement.blur();
  amendInput.value = "";
  amendInput.placeholder = AMEND_HINT;
  run.target = undefined;
  run.replyTo = undefined;
  if (run.view !== "pick" && run.picked) amendPick(run.field, true);
  else amendActions(true);
}
amendBody.addEventListener("click", (e) => {
  const btn = e.target.closest("button"), run = amendRun;
  if (!btn || !run || run.busy) return;
  const d = btn.dataset;
  if (d.i === "undo") return bubbleUndo(run.messageId, btn);
  if (d.edit === "skip" && run.plan?.due) {
    const note = run.plan.note;
    inboxRead(note.id);
    hideBubble();
    ackStarted(note);
    return;
  }
  if (d.edit === "revert") return amendSend(run.reverse, true);
  if (d.edit) return amendPick(d.edit, !e.detail);
  if (d.pick !== undefined) return amendOpenField(run.field, amendChoices(run.cards, run.field)[Number(d.pick)]);
  if (d.back !== undefined) return amendMenuBack();
  if (d.step) {
    const input = btn.form.elements.value;
    input.value = amendTime(input.value, Number(d.step));
    amendValidate(btn.form);
    amendErr("");
    maid.focusInput(true);
    input.focus({ preventScroll: true });
  }
});
amendBody.addEventListener("submit", (e) => {
  e.preventDefault();
  const run = amendRun;
  if (!run || run.busy) return;
  const set = amendValidate(e.target);
  if (set) amendSend({ ref: run.card.ref, set, seen: run.card.edit });
});
amendMenu.addEventListener("input", (e) => {
  amendErr("");
  if (e.target === amendInput) amendBox.querySelector("button").disabled = !amendInput.value.trim();
  else amendValidate(e.target.form);
});
amendBody.addEventListener("mousedown", (e) => {
  if (e.target.matches("input,textarea")) maid.focusInput(true);
});
amendBody.addEventListener("focusout", (e) => {
  if (e.target.matches("input,textarea")) maid.focusInput(false);
});
amendMenu.addEventListener("keydown", (e) => {
  e.stopPropagation();
  if (e.isComposing) return;
  if (e.key === "Escape") { e.preventDefault(); amendMenuBack(); }
  if (e.key === "Enter" && e.target.matches("textarea")) { e.preventDefault(); e.target.form.requestSubmit(); }
  if (!e.target.form && ["ArrowUp", "ArrowDown"].includes(e.key)) {
    e.preventDefault();
    const rows = [...amendMenu.querySelectorAll("button:not(:disabled)")];
    const i = rows.indexOf(e.target);
    rows[(i + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length]?.focus();
  }
});
document.addEventListener("mousedown", (e) => {
  if (!amendRun?.view || amendRun.busy || amendMenu.contains(e.target) || e.target.closest("[data-i=more]")) return;
  amendMenuClose();
}, true);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && amendRun?.view && !amendMenu.contains(e.target)) {
    e.preventDefault();
    e.stopPropagation();
    amendMenuClose(true);
  }
}, true);
window.addEventListener("blur", () => {
  if (!amendRun?.busy && ["actions", "pick"].includes(amendRun?.view)) amendMenuClose();
});
