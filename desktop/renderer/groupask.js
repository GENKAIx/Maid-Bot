// Письмо группы привычек в виджете и строка группы в списке (шаг 60 сервера; правила и данные — habitgroup.js).
// Облачко письма (кнопки письма: habit:ID:день:done по привычке, hgroup:GID:день:all, hgroup:GID:день:later): метка
// «Привычки · Утро» с точкой цвета группы, фраза со счётом, под ней список привычек группы с кружками — отметить по одной
// (POST /api/habits/:id/mark), кнопки «Всё сделано» (POST /api/habit-groups/:id/mark) и «⏰ Позже» (шаги — habitmark.js
// habitSnoozeStep с адресом группы). Отметка одной привычки облачко не закрывает: оно обновляет остаток и уходит, когда
// группа отвечена по своему правилу (hgLetterSettled / ibSettled) — где бы ни отметили: здесь, в списке, на сайте, в Telegram.
// «Всё сделано» письмо заранее не читает (кнопка keep): облачко ждёт ответа сервера, письмо уходит из ящика, только когда
// ответ говорит, что группа отвечена (hgAllAnswered); ошибка связи, отказ 409, частичная или пустая запись — письмо остаётся
// в ящике, облачко говорит слова сервера (ошибка связи — с «Повторить»). Отказ 409 узнаётся и по словам (habitgroup.js
// hgStale): через IPC от ошибки доходит только текст. Повтор («Повторить», вернувшаяся связь — failq.js), записавший не всё,
// говорит слова сервера ошибкой — и при молчании Рины: иначе failq сказал бы «Готово ✓». Открыли панель ⏰ или уборку — облачко письма уходит
// молча, как вопрос о привычке (alarmside.js alOpen, uborka.js), и пока Рина молчит (rinaHush), сверка «вижу-вижу» не говорит.
// Щелчок по строке группы в списке сворачивает и раскрывает её (panel.js toggleGroupFold), правый щелчок — меню.
// Грузится после habitside.js; ранние файлы зовут через крючки state.js: hgSay, hgBubbleSync.

/** Показанное письмо группы: { id — письмо, gid, day, emotion, said — ответ сервера на свою последнюю отметку, sig } или null. */
let hgAsk = null;

/** Список привычек под фразой: кружок (пусто / доли ×N / галочка / минус) и название; отмеченная — не нажимается. */
function hgBubbleHtml(rows) {
  return `<div class="b-hg">${rows.map((r) => {
    const multi = r.need > 1 && !r.status;
    const mark = r.status === "done" ? `<span class="b-hgc done">${HABIT_TICK}</span>` : r.status === "skipped" ? `<span class="b-hgc skipped">${HABIT_SKIP}</span>`
      : multi ? `<span class="b-hgc multi">${habitRing(r.count, r.need)}</span>` : `<span class="b-hgc"></span>`;
    return `<button type="button" class="b-hgr" data-hgm="${r.id}"${r.status ? " disabled" : ` title="Отметить: сделано"`}>${mark}<span class="b-hgt">${esc(r.title)}</span>`
      + `${multi ? `<span class="b-hgn">${r.count}/${r.need}</span>` : ""}</button>`;
  }).join("")}</div>`;
}
/** Фраза облачка: за сегодня — счёт группы по данным (habitgroup.js hgLetterText), иначе — текст самого письма. */
function hgBubbleText(n, g, day) {
  return g && day === data?.day && hgDue(g) ? hgLetterText(g) : ibShown(n);
}
function hgBind() {
  for (const x of $("#bubbleCards").querySelectorAll("[data-hgm]")) x.onclick = () => hgMarkOne(Number(x.dataset.hgm), x);
}
/** Отметить одну привычку из облачка. Облачко остаётся: остаток обновит hgBubbleSync, когда придут данные. */
async function hgMarkOne(id, btn) {
  const a = hgAsk;
  if (!a || btn.disabled || btn.classList.contains("busy")) return;
  btn.classList.add("busy");
  popTone(1, { vol: 0.18, soft: true });
  try {
    const r = await maid.api("POST", `/api/habits/${id}/mark`, { status: "done", day: a.day });
    if (hgAsk === a) a.said = r?.text ?? "";
    maid.changed();
  } catch (e) {
    btn.classList.remove("busy");
    if (hgAsk === a) say(errText(e), { kind: "error", ms: 6000 });
  }
}
/** Ответ на «Всё сделано» закрыл письмо? Незаписанных нет (failed пуст) и: за сегодня сервер вернул группу отвеченной
 *  (group.over), либо записано всё, что виджет считал неотмеченным (todo), либо — когда виджет дня не знает — записано хоть
 *  что-то. «200, marked пуст, undo null» при неотмеченных на виду — не ответ: письмо остаётся. */
function hgAllAnswered(r, todo, day) {
  if (!r || (r.failed ?? []).length) return false;
  if (day === data?.day && r.group?.over === true) return true;
  const got = new Set(r.marked ?? []);
  return todo.length ? todo.every((id) => got.has(id)) : got.size > 0;
}
/** Идёт запрос «Всё сделано»: второй щелчок (облачко ещё на месте) ничего не шлёт. */
let hgSending = false;
/** «Всё сделано»: все неотмеченные привычки группы за день письма — одним запросом; ответ — словами сервера. nid — письмо:
 *  прочитано только после ответа, в котором группа отвечена (hgAllAnswered). Иначе оно остаётся в ящике (уйдёт само, когда
 *  группа станет отвеченной, — ibSettled): нет связи — ошибка с «Повторить», отказ 409 — слова сервера, записалось не всё
 *  или ничего — слова сервера без праздника. Пока Рина молчит (rinaHush) — ответ без реплики; ошибка говорится всегда,
 *  как у отметки привычки в списке (habitmark.js markHabitDay): любая, кроме отказа по правилу (hgStale: 409 или его слова —
 *  через IPC кода нет), — с «Повторить».
 *  again — это повтор после ошибки («Повторить» — failRetryNow, вернувшаяся связь — failFlush, failq.js). failq о неудаче
 *  узнаёт только по облачку: действие промолчало — он говорит «Готово ✓» / «Связь вернулась — сделала ✓». Поэтому повтор,
 *  записавший не всё (failed не пуст), говорит слова сервера ошибкой и при rinaHush: «готово» не звучит, письмо в ящике. */
async function hgMarkAll(gid, day, nid, again = false) {
  if (hgSending) return;
  hgSending = true;
  const todo = hgBubbleRows(hgOf(gid), day).filter((r) => !r.status).map((r) => r.id);
  popTone(1, { vol: 0.18, soft: true });
  try {
    const r = await maid.api("POST", `/api/habit-groups/${gid}/mark`, { day });
    hgAsk = null;
    const ok = hgAllAnswered(r, todo, day);
    if (again && (r?.failed ?? []).length) {
      // Повтор записал не всё: это ответ на «Повторить» / «сделаю сама» — честно словами сервера, ошибкой (говорится всегда).
      say(r.text, { kind: "error", ms: 6000, undo: r.undo ?? null });
    } else if (rinaHush) {
      // Ответ пришёл при открытой панели ⏰ или уборке (решение 80): Рина молчит — письмо прочитано, если группа отвечена,
      // данные перечитаны (ряды панели сверятся сами); ни реплики, ни позы, ни звука. Ошибка (catch ниже) говорится и тут.
      if (ok && nid != null) inboxRead(nid);
    } else if (ok) {
      if (nid != null) inboxRead(nid);
      popTone(3);
      reactEv("habit_bubble_done");
      say(r.text, { ms: 5000, undo: r.undo ?? null });
    } else say(r.text, { ms: 6000, undo: r.undo ?? null });
    maid.changed();
  } catch (e) {
    hgAsk = null;
    const stale = hgStale(e); // отказ по правилу (группы нет, пауза, не её день) — повтор не поможет; сбой записи (500) — поможет
    say(errText(e), { kind: "error", ms: 6000, ...(stale ? {} : { retry: () => hgMarkAll(gid, day, nid, true) }) });
    if (stale) maid.changed(); // перечитать: письмо о группе, которой больше нет или что на паузе, ящик уберёт сам
  } finally {
    hgSending = false;
  }
}
/** Письмо группы — облачком. extra — кнопки ящика («→ дальше»). Не письмо группы — false (обычное облачко). */
hgSay = (n, emotion = n.emotion, extra = []) => {
  const l = hgLetterOf(n);
  if (!l) return false;
  const g = hgOf(l.gid);
  const rows = hgBubbleRows(g, l.day);
  const today = l.day === data?.day;
  const buttons = [
    // keep: кнопка письмо не читает и облачко не закрывает — это делает hgMarkAll по ответу сервера.
    { text: "Всё сделано", keep: true, run: () => hgMarkAll(l.gid, l.day, n.id) },
    // «⏰ Позже» — только за сегодня (как у вопроса о привычке, notices.js startButtons); облачко ждёт второго шага.
    ...(l.later && (today || !data?.day) ? [{ text: "⏰ Позже", keep: true, run: () => habitSnoozeStep($("#bubbleActions"), { id: 0, day: l.day, notice: n.id, group: { id: l.gid, title: g?.title ?? "" } }) }] : []),
    ...extra,
  ];
  say(hgBubbleText(n, g, l.day), { label: noticeLabel(n), block: rows.length ? hgBubbleHtml(rows) : "", buttons, emotion, ms: 0, sound: "hey", notice: n.id });
  const b = $("#bubble");
  if (b.classList.contains("hidden") || b.dataset.notice !== String(n.id)) return true; // спит или идёт экскурсия — письмо в ящике
  b.dataset.hg = String(g && g.color >= 1 && g.color <= 5 ? g.color : 0);
  hgAsk = { id: n.id, gid: l.gid, day: l.day, emotion, said: "", sig: JSON.stringify(rows) };
  hgBind();
  return true;
};
/** Данные дня обновились (panel.js render): группа отвечена — письмо прочитано, облачко говорит ответ на свою отметку или
 *  «вижу-вижу» (отметили в другом месте); не отвечена — фраза и кружки по свежим данным, на месте, без звука.
 *  Открыта панель ⏰ или идёт уборка (rinaHush, решение 80) — Рина молчит: письмо прочитано, облачко уходит без реплики. */
hgBubbleSync = () => {
  const a = hgAsk;
  if (!a) return;
  const b = $("#bubble");
  if (b.classList.contains("hidden") || b.dataset.hg == null || b.dataset.notice !== String(a.id)) { hgAsk = null; return; }
  const n = inbox.find((x) => x.id === a.id);
  if (!n || ibSettled(n)) {
    hgAsk = null;
    inboxRead(a.id);
    if (rinaHush) return hideBubble();
    if (a.said) return say(a.said, { ms: 5000 });
    const v = lineItem("answered");
    return say(v.t, { ms: 3500, mood: v.m });
  }
  if ($("#bubbleActions").querySelector("[data-s]")) return; // идёт второй шаг «Позже» — не перерисовывать под рукой
  const g = hgOf(a.gid);
  const rows = hgBubbleRows(g, a.day);
  const sig = JSON.stringify(rows);
  if (sig === a.sig) return;
  a.sig = sig;
  const then = typing?.then;
  stopType();
  then?.();
  const tx = $("#bubbleText");
  tx.innerHTML = tgHtml(hgBubbleText(n, g, a.day));
  tx.dataset.fx = tx.dataset.gait = tx.dataset.fits = "";
  tx.classList.remove("fxb");
  const box = $("#bubbleCards").querySelector(".b-hg");
  if (box) { box.outerHTML = hgBubbleHtml(rows); hgBind(); }
  fitBubble();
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
  const menu = document.createElement("div");
  menu.className = "pl-menu";
  const open = hgIsOpen(g, folded) || hgFinishing.has(g.id);
  menu.innerHTML = (fold ? `<button type="button" data-act="fold">${open ? "Свернуть" : "Развернуть"}</button>` : "")
    + `<button type="button" data-act="edit">Изменить…</button>`;
  showPlanMenu(menu, x, y);
  menu.addEventListener("click", (ev) => {
    const act = ev.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    closePlanMenu();
    if (act === "fold") return toggleGroupFold(g.id);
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
