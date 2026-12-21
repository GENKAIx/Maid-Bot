// Напоминание группы не меняет отметок. При изменении списка показываем только оставшиеся названия.
// Полностью разобранное письмо закрывает inboxTidy до вызова этой функции.
hgBubbleSync = () => {
  const b = $("#bubble");
  if (b.dataset.hg == null || b.classList.contains("hidden")) return;
  const n = inbox.find((x) => String(x.id) === b.dataset.notice);
  if (!n) return hideBubble();
  const info = reminderText(n);
  if (!info) return hideBubble();
  $("#bubbleLabel").textContent = info.label;
  b.dataset.hg = String(info.color);
  if (ibGroupBody === info.text) return;
  ibGroupBody = info.text;
  refreshSoftList(ibGroupIntro, info.text);
};

// --- Строка группы в списке «Привычки»: щелчок и Enter / пробел — свернуть или раскрыть; правый щелчок — меню ---
function hgInterruptMark(e) {
  if (!hgFinishing.size) return;
  const mark = e.target.closest(".mem [data-habit]");
  if (mark) hgKeepOpen(hgOfHabit(Number(mark.dataset.habit))?.id);
}
$("#body").addEventListener("click", hgInterruptMark, true);
$("#body").addEventListener("contextmenu", hgInterruptMark, true);
$("#body").addEventListener("click", (e) => {
  const more = e.target.closest("button[data-other-days]");
  if (more) return toggleGroupDays(Number(more.dataset.otherDays));
  const li = e.target.closest("li.grow[aria-expanded], li.glater[aria-expanded]");
  if (li) toggleGroupFold(Number(li.dataset.group ?? li.dataset.glater));
});
$("#body").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const li = e.target.closest?.("li.grow[aria-expanded], li.glater[aria-expanded]");
  if (!li || e.target !== li) return;
  e.preventDefault();
  if (!e.repeat) toggleGroupFold(Number(li.dataset.group ?? li.dataset.glater));
});
/** Меню строки группы: «Свернуть» / «Развернуть» у раскрываемых групп, «Изменить…» — лист группы на сайте. */
function openGroupMenu(g, x, y, { fold = true } = {}) {
  closePlanMenu();
  const account = data?.account;
  const menu = document.createElement("div");
  menu.className = "pl-menu";
  const open = hgIsOpen(g, folded) || hgFinishing.has(g.id);
  menu.innerHTML = (fold ? `<button type="button" data-act="fold">${open ? "Свернуть" : "Развернуть"}</button>` : "")
    + (data?.group_icons ? `<button type="button" data-act="icon">Значок группы…</button>` : "")
    + `<button type="button" data-act="edit">Изменить…</button>`;
  showPlanMenu(menu, x, y);
  menu.addEventListener("click", (ev) => {
    const act = ev.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    closePlanMenu();
    if (act === "fold") return toggleGroupFold(g.id);
    if (act === "icon" && account === data?.account) return groupIconMenu(g, "habit", x, y);
    maid.openSection(`/habits?g=${g.id}`);
  });
}
$("#body").addEventListener("contextmenu", (e) => {
  const li = e.target.closest("li.grow[data-group], li.glater[data-glater]");
  const g = li && hgOf(Number(li.dataset.group ?? li.dataset.glater));
  if (!g) return;
  e.preventDefault();
  openGroupMenu(g, e.clientX, e.clientY, { fold: li.hasAttribute("aria-expanded") });
});
