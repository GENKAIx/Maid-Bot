// Запасной путь при отключённой боковой панели. «Хорошо» скрывает только это напоминание,
// сама задача и её срок не меняются. Перенос или отметку с телефона отслеживает askSettled.
function askTail(t) {
  if (ubOn()) return;
  const current = tailsOf().find((x) => ibTailKey(x) === ibTailKey(t));
  if (!current) return;
  maid.track?.("widget.tails");
  say("Напомню на всякий случай 😊\n" + esc(current.title), { label: "Задача", ms: 0,
    buttons: [{ text: "Хорошо", ack: true, ask: `t:${t.id}` }] });
  $("#bubble").dataset.askDue = t.due_date;
}
