// Запасной путь при отключённой боковой панели. Ответ скрывает только это напоминание,
// сама задача и её срок не меняются. Перенос или отметку с телефона отслеживает askSettled.
function askTail(t) {
  if (ubOn()) return;
  const current = tailsOf().find((x) => ibTailKey(x) === ibTailKey(t));
  if (!current) return;
  maid.track?.("widget.tails");
  showSoftReminder({ key: "softTaskPast", text: current.title, label: "Задача", ask: `t:${t.id}` }, { ms: 0 });
  $("#bubble").dataset.askDue = t.due_date;
}
