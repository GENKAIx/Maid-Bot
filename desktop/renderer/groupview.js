// Палитра и оформление одинаковы в списке задач и в предложении Рины.
const TG_COLORS = ["Серый", "Сиреневый", "Бирюзовый", "Персиковый", "Розовый", "Голубой"];
const TG_STYLES = { tint: "Заливка", outline: "Рамка", plain: "Просто" };
const tgClass = (g) => `tg-c${TG_COLORS[g.color] ? Number(g.color) : 0} tg-${Object.hasOwn(TG_STYLES, g.style) ? g.style : "tint"}`;

// Заголовки обоих типов групп используют один набор и один масштаб значков.
function groupIconKey(key) {
  return typeof key === "string" && Object.hasOwn(globalThis.MAID_GROUP_ICONS, key) ? key : "folder";
}
function groupIcon(key) {
  const icon = globalThis.MAID_GROUP_ICONS[groupIconKey(key)];
  return `<svg class="group-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${icon.path}"/>`
    + (icon.open ? `<path class="group-open" d="${icon.open}"/>` : "") + "</svg>";
}
function groupIconChoices(value) {
  return `<div class="group-icons" role="group" aria-label="Значок группы">`
    + Object.entries(globalThis.MAID_GROUP_ICONS).map(([key, { label }]) =>
      `<button type="button" data-group-icon="${key}" title="${label}" aria-label="${label}" aria-pressed="${value === key}">${groupIcon(key)}</button>`
    ).join("") + "</div>";
}

// Шаг — привычка в расписании сегодняшнего дня. При достижении минимума оставляем
// незаполненные шаги видимыми, при завершении всех оставляем только галочку.
function habitGroupSteps(g) {
  if (!g.total) return "";
  const tick = g.closed ? HABIT_TICK : "";
  if (g.done === g.total && g.closed) return tick;
  const n = Math.min(12, g.total);
  const filled = Math.floor(n * g.done / g.total);
  return tick + `<span class="gsteps" aria-hidden="true">${Array.from({ length: n },
    (_, i) => i < filled ? '<i class="on"></i>' : "<i></i>").join("")}</span>`;
}
