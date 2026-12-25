// Поправка к ответу (вариант Г, меню — answer-menu.js). Ручная правка уходит в /api/correct/manual без модели.
// Просьба к Рине — в /api/correct (messageId исходного сообщения, текст, свой id и при выборе карточки target). Сервер меняет
// только его записи и присылает все карточки ответа заново (у каждой ref — таблица и id). Облачко не пересобирается: текст
// меняется на ответ горничной, а в карточках прокручивается только то, что поменялось (как счётчик), — видно, что именно она поправила.
// Здесь же правила без DOM (выше черты «облачко»): их проверяет desktop/test/widget-amend.test.cjs.

const AMEND_MAX = 500; // длина поправки (сервер: text 1..500)
const AMEND_ROLL_MAX = 18; // середина длиннее — прокручивается вся строка, а не кусок посередине
const AMEND_ROLL_MS = 420; // одна прокрутка
const AMEND_STEP = 120; // пауза между карточками
const AMEND_HINT = "поправить этот ответ…";
const AMEND_ASK = "ответить горничной…"; // она переспросила: следующая поправка — ответ на её вопрос

/** Ключ записи за карточкой — «таблица:id», как refKey на сервере (correct.ts); у карточки без ref — пусто. */
function amendKey(ref) {
  return ref && ref.tbl && ref.id !== undefined && ref.id !== null ? `${ref.tbl}:${ref.id}` : "";
}

/** Карточки облачка после поправки. Без ref (отметки, строки правок) — как были и на своих местах; с ref — версия сервера в
 *  прежнем порядке (changed — эту запись поменяла поправка); нет в ответе сервера — записи уже нет (gone); новые с сервера —
 *  в конец (added). Ответ без списка карточек (не той формы) ничего не трогает. */
function amendMerge(oldCards, reply) {
  const old = oldCards ?? [];
  if (!Array.isArray(reply?.changes)) return old.slice();
  const copy = (c, flags) => ({ kind: c.kind, title: c.title, detail: c.detail, ref: c.ref, ...(c.edit && { edit: c.edit }),
    ...(c.view && { view: c.view }), ...(c.group && { group: c.group }), ...flags });
  const fresh = new Map();
  for (const c of reply.changes) {
    const k = amendKey(c?.ref);
    if (k && !fresh.has(k)) fresh.set(k, c);
  }
  const changed = new Set(reply.changed ?? []);
  const seen = new Set();
  const out = old.map((c) => {
    const k = amendKey(c.ref);
    if (!k) return c;
    seen.add(k);
    const now = fresh.get(k);
    return now ? copy(now, { changed: changed.has(k) }) : copy(c, { gone: true });
  });
  for (const [k, c] of fresh) if (!seen.has(k)) out.push(copy(c, { added: true, changed: changed.has(k) }));
  return out;
}

/** Что прокрутить в строке: общее начало и конец остаются, середина old → new. По целым знакам (эмодзи не режутся), слово не
 *  режется посередине (цифры — режутся: крутится только поменявшийся разряд, как у счётчика). Середина длинная или поменялось
 *  больше половины строки — прокручивается вся строка. Одинаковые строки — середины пустые. */
function amendRoll(oldText, newText) {
  const a = String(oldText ?? ""), b = String(newText ?? "");
  if (a === b) return { pre: a, oldMid: "", newMid: "", post: "" };
  const x = Array.from(a), y = Array.from(b);
  const n = Math.min(x.length, y.length);
  let p = 0;
  while (p < n && x[p] === y[p]) p++;
  let s = 0;
  while (s < n - p && x[x.length - 1 - s] === y[y.length - 1 - s]) s++;
  const letter = (ch) => /\p{L}/u.test(ch ?? "");
  while (p > 0 && letter(x[p - 1]) && (letter(x[p]) || letter(y[p]))) p--;
  while (s > 0 && letter(x[x.length - s]) && (letter(x[x.length - 1 - s]) || letter(y[y.length - 1 - s]))) s--;
  const oldMid = x.slice(p, x.length - s), newMid = y.slice(p, y.length - s);
  if (Math.max(oldMid.length, newMid.length) > AMEND_ROLL_MAX || (p + s) * 2 < Math.max(x.length, y.length)) {
    return { pre: "", oldMid: a, newMid: b, post: "" };
  }
  return { pre: x.slice(0, p).join(""), oldMid: oldMid.join(""), newMid: newMid.join(""), post: x.slice(x.length - s).join("") };
}

/** Текст облачка после поправки: строки «✎ было → стало» не повторяются — это показывают сами карточки; остальное (вопрос,
 *  «⚠ …», «остального не нашла») — как есть. В переписку уходит весь текст. */
function amendCardDetail(c) {
  const suffix = c.group && `Группа «${c.group.title}»`;
  const text = c.detail ?? "";
  const detail = suffix && text.endsWith(suffix) ? text.slice(0, -suffix.length).replace(/ · $/, "") : text;
  return c.edit?.time && c.edit.end_time && detail.endsWith(c.edit.time) ? `${detail}–${c.edit.end_time}` : detail;
}
function amendText(text) {
  const [first, ...rest] = String(text ?? "").split("\n");
  // «✎ было → стало», «✕ … — убрала», «＋ новая запись» показывают карточки (прокрутка, зачёркнутая, въехавшая).
  return [first, ...rest.filter((l) => !/^[✎✕＋] /.test(l))].join("\n");
}

// Поля приходят вместе с карточкой. Из подписи «до 20 декабря» нельзя восстановить год, статус или конец встречи.
function amendChoices(cards, field) {
  return cards.filter((c) => !c.gone && amendKey(c.ref) && (field === "rina"
    ? ["events", "tasks", "diary", "money", "metrics", "notes", "dates", "habits"].includes(c.ref.tbl)
    : c.edit && (c.ref.tbl === "events" || c.ref.tbl === "tasks")));
}

function amendTime(raw, step = 0) {
  const m = /^([01]?\d|2[0-3])[:.]([0-5]\d)$/.exec(raw.trim());
  if (!m) return "";
  const n = Number(m[1]) * 60 + Number(m[2]) + step;
  return n < 0 || n >= 1440 ? "" : String(Math.floor(n / 60)).padStart(2, "0") + ":" + String(n % 60).padStart(2, "0");
}

// Одношаговая отмена — обратная правка той же карточки. Сервер сверит её именно с сохранённой версией.
function amendReverse(request, cards) {
  const { ref, seen, set } = request;
  const current = cards.find((c) => !c.gone && amendKey(c.ref) === amendKey(ref))?.edit;
  if (!current) return null;
  const field = Object.keys(set)[0];
  if (current[field] !== set[field]) return null;
  const restore = field === "time" ? { time: seen.time, end_time: seen.end_time } : { [field]: seen[field] };
  return { ref, seen: current, set: restore };
}

// --- облачко ---
// Меню и строка поправки одни на окно. К облачку их привязывает amendRun: новое облачко (say) — новый amendRun.
// Ответ сервера пишет в облачко, только если amendRun — всё ещё тот же (облачко не сменилось и не закрыто); переписка — всегда.
let amendRun = null;
let amendRolls = 0; // номер прокрутки: старая не возвращает текст поверх новой
// Поправок в пути (у сменившегося облачка своя может ещё идти). «Думает» снимает последний ответ — и только если не идёт
// сообщение чата (pumping); pump, со своей стороны, не снимает «думает», пока идёт поправка (widget.js).
let amendFlying = 0;
const amendBox = $("#bubbleAmend");
const amendInput = $("#amendInput");
const amendMenu = $("#answerMenu");
const amendBody = $("#answerBody");
const AMEND_ICONS = {
  more: "M5 12h.1m6.9 0h.1m6.9 0h.1",
  when: "M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM12 6.5V12l3.5 2",
  name: "M14 5l5 5M4 15 16 3a1.5 1.5 0 0 1 2 0l3 3a1.5 1.5 0 0 1 0 2L9 20l-6 1Z",
  rina: "M4 16.5v-10A3.5 3.5 0 0 1 7.5 3H13m7 9v2.5a3.5 3.5 0 0 1-3.5 3.5H10l-6 3.2v-4.7 M15 6c2.6-.4 3.5-1.6 4-4 .4 2.4 1.4 3.6 4 4-2.6.4-3.6 1.6-4 4-.5-2.4-1.4-3.6-4-4ZM8 13l3-3 2 2 2-2",
  undo: "M9 4 3 10l6 6M3 10h11a6 6 0 0 1 6 6v3",
  forward: "M4 12h16m-6-6 6 6-6 6",
  skip: "M4 5l11 7-11 7Z M20 5v14",
  revert: "M4 4v6h6M4 10a8.6 8.6 0 1 1 .8 6.7",
  back: "M15 5l-7 7 7 7", next: "M9 5l7 7-7 7",
};
function amendIcon(key) {
  return `<svg class="answer-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${AMEND_ICONS[key]}"/></svg>`;
}
function amendFooter(plan, secondary = "") {
  const label = plan ? "Действия с планом" : "Правки и отмена";
  const more = amendRun ? `<button type="button" data-i="more" aria-controls="answerMenu" aria-expanded="false" aria-label="${label}" title="${label}">${amendIcon("more")}</button>` : "";
  const primary = plan?.due
    ? (plan.card ? '<button data-i="1" title="Напомнить через 10 минут, время плана не изменится">+10 мин</button>' : "")
       + '<button class="main" data-i="0" title="Закрыть напоминание">Ок</button>'
    : `<button class="main life" data-i="close" title="${plan?.note ? "Закрыть напоминание" : "Закрыть ответ и оставить записи"}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle class="life-ring" cx="12" cy="12" r="10"/><path class="x" d="M7.8 12l2.8 2.8 5.6-5.6"/></svg>Закрыть</button>`;
  return `<div class="answer-footer">${secondary || more}${primary}</div>`;
}
function amendDescription({ set, seen }, revert) {
  if (revert) return "Отменить правку";
  if ("title" in set) return `«${seen.title}» → «${set.title}»`;
  return `«${seen.title}» · ${set.time ?? (set.due_date ? humanDay(set.due_date) : "без срока")}`;
}
function amendMenuRect() {
  if (!amendRun?.view) return null;
  const r = $("#bubble").getBoundingClientRect();
  // Часть прозрачного окна может лежать за рабочей областью монитора.
  const top = Math.max(4, (screen.availTop ?? 0) - screenY + 4);
  const bottom = Math.min(innerHeight, (screen.availTop ?? 0) + screen.availHeight - screenY) - 4;
  const left = Math.max(4, (screen.availLeft ?? 0) - screenX + 4);
  const right = Math.min(innerWidth, (screen.availLeft ?? 0) + screen.availWidth - screenX) - 4;
  const height = amendMenu.offsetHeight;
  const y = r.bottom + 6 + height > bottom && r.top - 6 - height >= top ? r.top - 6 - height : r.bottom + 6;
  amendMenu.style.top = Math.max(top, Math.min(y, bottom - height)) + "px";
  amendMenu.style.left = Math.max(left, Math.min(r.left, right - amendMenu.offsetWidth)) + "px";
  return amendMenu.getBoundingClientRect();
}
function amendMenuBusy(on) {
  if (!amendRun?.view) return;
  amendMenu.classList.toggle("busy", on);
  amendMenu.setAttribute("aria-busy", String(on));
  // Сохранение не забирает фокус из поля, при ошибке введённое остаётся.
  for (const b of amendMenu.querySelectorAll("button")) {
    if (on && !b.disabled) { b.dataset.waiting = "1"; b.disabled = true; }
    else if (!on && b.dataset.waiting) { delete b.dataset.waiting; b.disabled = false; }
  }
  for (const input of amendBody.querySelectorAll("input,textarea")) input.readOnly = on;
  if (amendRun.plan) {
    for (const btn of $("#bubbleActions").querySelectorAll(".answer-footer button")) btn.disabled = on;
  }
  if (!on) amendBox.querySelector("button").disabled = !amendInput.value.trim();
}
function amendMenuClose(focus = false) {
  if (!amendRun?.view) return;
  const trigger = $("#bubbleActions [data-i=more]");
  trigger?.setAttribute("aria-expanded", "false");
  if (amendMenu.contains(document.activeElement)) document.activeElement.blur();
  amendMenu.classList.add("hidden");
  amendMenu.classList.remove("busy");
  amendMenu.removeAttribute("aria-busy");
  amendBody.replaceChildren();
  amendBox.classList.add("hidden");
  amendInput.value = "";
  amendInput.placeholder = AMEND_HINT;
  amendErr("");
  amendRun.view = null;
  amendRun.target = undefined;
  amendRun.replyTo = undefined;
  if (focus) trigger?.focus({ preventScroll: true });
}

function amendErr(text) {
  $("#amendErr").textContent = text;
}
function amendBusy(on) {
  amendBox.classList.toggle("busy", on);
  amendInput.readOnly = on;
  amendMenuBusy(on);
}
/** У ответа с карточками меню привязано к сообщению, у напоминания — к конкретному плану. */
function amendMount({ undo = null, changes = [], proposal = null, text = "", plan = null } = {}) {
  amendMenuClose();
  amendRun = null;
  if (amendBox.contains(document.activeElement)) amendInput.blur();
  amendBox.classList.add("hidden");
  amendBusy(false);
  amendErr("");
  amendInput.value = "";
  amendInput.placeholder = AMEND_HINT;
  if (plan?.card) {
    amendRun = { plan, messageId: undo, cards: [plan.card], busy: false };
    return;
  }
  if (!undo || proposal || text === "…" || !changes.some((c) => amendKey(c.ref))) return;
  // warn — строка «⚠ …» о наложении планов (с ней кнопки «Сдвинуть» / «Оставить»): поправка другой записи её не убирает.
  const last = String(text).split("\n").at(-1);
  amendRun = { messageId: undo, cards: changes.map((c) => ({ ...c })), busy: false, id: "", idText: "", warn: last.startsWith("⚠ ") ? last : "" };
}
/** Облачко держится (время жизни стоит, «Оставить» не нажимается само, панель не сворачивается), пока в строке пишут:
 *  она в фокусе (и окно тоже), в ней текст или поправка ещё идёт. */
function amendHeld() {
  const run = amendRun;
  if (!run) return false;
  if (run.busy) return true;
  if ($("#bubble").classList.contains("hidden")) return false;
  return !!run.view || (document.activeElement === amendInput && document.hasFocus()) || Boolean(amendInput.value.trim());
}
/** Облачко закрыли (hideBubble): строку отпустить и черновик стереть; идущая поправка дойдёт только в переписку. */
function amendHide() {
  amendMenuClose();
  if (amendBox.contains(document.activeElement)) amendInput.blur();
  if (amendRun?.busy) return;
  amendInput.value = "";
  amendErr("");
}

// Окно «сквозное»: щелчок по строке — окну нужна клавиатура (как строке чата), фокус ушёл из строки — отдаёт. Щелчок мимо поля
// (значок ✎, красная строка ошибки) тоже ставит фокус в поле: иначе фокус никуда не переходит, focusout не приходит, и окно
// оставалось несквозным, пока его не отпустит что-то ещё.
amendBox.addEventListener("mousedown", (e) => {
  if (e.target.closest?.("button")) return;
  maid.focusInput(true);
  if (e.target === amendInput) return;
  e.preventDefault();
  amendInput.focus();
});
amendBox.addEventListener("focusout", (e) => { if (!amendBox.contains(e.relatedTarget)) maid.focusInput(false); });
amendBox.onsubmit = (e) => { e.preventDefault(); amendSend(); };
// Enter — отправить, Shift+Enter — ничего; Esc — стереть, в пустой строке — уйти из неё. Клавиши дальше строки не идут
// (Esc и Enter ловят и запись голоса, и другие обработчики окна).
amendInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && amendRun?.view && !amendInput.value && !amendRun.busy) return; // меню обработает «Назад»
  e.stopPropagation();
  if (e.key === "Escape") {
    e.preventDefault();
    if (amendInput.value && !amendRun?.busy) {
      amendInput.value = "";
      if (amendRun?.view) amendBox.querySelector("button").disabled = true;
      amendErr("");
    }
    else amendInput.blur();
  } else if (e.key === "Enter") {
    e.preventDefault();
    if (!e.shiftKey && !e.isComposing) amendSend();
  }
});
amendInput.addEventListener("input", () => amendErr(""));

// Отправка — своя, не через очередь чата: поправка относится к этому облачку. id один на попытку текста: повтор того же текста
// после сбоя связи — с тем же id (сервер второй раз не запишет), другой текст или следующая поправка — новый id.
async function amendSend(manual = null, revert = false) {
  const run = amendRun;
  const text = manual ? amendDescription(manual, revert) : amendInput.value.trim().slice(0, AMEND_MAX);
  if (!run || run.busy || !text) return;
  const target = run.target;
  const attempt = JSON.stringify(manual ?? { text, target, replyTo: run.replyTo });
  if (run.idText !== attempt) {
    run.id = crypto.randomUUID();
    run.idText = attempt;
  }
  run.busy = true;
  amendBusy(true);
  amendErr("");
  amendFlying++;
  setState("think");
  let r = null, fail = null;
  try {
    const base = { messageId: run.messageId, id: run.id };
    if (run.plan) {
      const { edit, ref } = run.plan.card;
      const patch = manual ? { set: manual.set } : { text, ...(run.replyTo && { replyTo: run.replyTo }) };
      r = await maid.api("POST", `/api/events/${ref.id}/notice`, { id: run.id, seen: edit, ...patch });
    } else {
      r = manual
        ? await maid.api("POST", "/api/correct/manual", { ...base, ...manual })
        : await maid.api("POST", "/api/correct", { messageId: run.messageId, text, id: run.id, ...(target && { target }) });
    }
  } catch (e) {
    fail = e;
  }
  run.busy = false;
  amendFlying--;
  if (!amendFlying && !pumping) setState(restState());
  const mine = amendRun === run; // облачко то же (say не сменил его)
  if (mine) amendBusy(false);
  const here = mine && !$("#bubble").classList.contains("hidden");
  if (fail || !r) {
    // Нет связи, сервер не принял: текст остаётся — Enter ещё раз; больше ничего не меняется.
    if (here) {
      amendErr(errText(fail ?? "сервер не ответил"));
      play("oops");
    }
    return;
  }
  run.idText = "";
  if (run.plan) return run.plan.result(run, r, text, here);
  const merged = amendMerge(run.cards, r);
  if (r.stale || r.changed?.length) {
    run.reverse = manual && !revert && !r.stale && r.changed?.includes(amendKey(manual.ref)) ? amendReverse(manual, merged) : null;
  }
  amendRemember(run.messageId, merged, text, r);
  if (r.changed?.length || r.stale) maid.changed();
  if (!here) return;
  const was = run.cards;
  run.cards = merged;
  amendShow(run, was, merged, r, manual);
}

// Ответ на поправку — в то же облачко: текст, цвет по эмоции, карточки на месте, кнопки наложения планов.
function amendShow(run, was, merged, r, manual = null) {
  const b = $("#bubble");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  stopType();
  const box = $("#bubbleText");
  const heard = box.querySelector(".heard");
  // Вопрос о наложении планов решается заново, только если пришло новое наложение или поправка тронула план. Поправка другой
  // записи (сумма, категория) или переспрос прежний вопрос — строку ⚠ и кнопки «Сдвинуть» / «Оставить» — оставляет: план всё так
  // же на занятом времени (сервер шлёт clash только по планам, у которых поменялись дата или время).
  const plans = Boolean(r.clash) || (manual ? "time" in manual.set && (r.stale || r.changed?.length)
    : (r.changed ?? []).some((k) => String(k).startsWith("events:")));
  let shown = amendText(r.text);
  if (r.changed?.length) {
    shown = shown.split("\n").filter(l => !/^(?:✎|➜|✔|✅|📅|✖)\s/.test(l)).join("\n").trim() || "Поправила!";
    if (merged.some(c => c.changed && c.group)) widgetTaskGroups.focusReply(merged.filter(c => c.changed));
  }
  if (plans) run.warn = r.clash ? shown.split("\n").find((l) => l.startsWith("⚠ ")) ?? "" : "";
  else if (run.warn && !shown.split("\n").includes(run.warn)) shown += `\n${run.warn}`;
  box.innerHTML = planRows(tgHtml(shown));
  box.dataset.fx = ""; // текст поправки — без слов с характером и без печати: обрезка и прокрутка как у обычного текста (fitBubble)
  box.dataset.fits = "";
  box.classList.remove("fxb");
  if (heard) box.prepend(heard);
  box.classList.remove("amend-fade");
  void box.offsetWidth;
  box.classList.add("amend-fade");
  for (const c of [...b.classList]) if (c in EMOTION_MOOD) b.classList.remove(c);
  b.classList.add(r.emotion || "neutral");

  // Карточки: изменившиеся — прокрутка с паузой между карточками, ушедшие — зачёркнуты, новые — въезжают в конец.
  const cards = $("#bubbleCards");
  const prev = new Map(was.map((c) => [amendKey(c.ref), c]));
  const rail = merged.length > 1;
  const common = rail && merged[0].group && merged.every(c => c.group?.id === merged[0].group.id);
  const header = [...cards.children].find(el => el.classList.contains("folder-badge"));
  if (header && !common) header.remove();
  const find = (k) => [...cards.querySelectorAll(".card[data-ref]")].find((x) => x.dataset.ref === k);
  let step = 0;
  for (const c of merged) {
    const k = amendKey(c.ref);
    if (!k) continue;
    const el = find(k);
    const at = step * AMEND_STEP;
    if (c.gone) {
      if (!el || el.classList.contains("amend-gone")) continue;
      el.classList.add("amend-gone");
      el.title = "Этой записи уже нет";
      typeTimers.push(setTimeout(() => popTone(-4, { vol: 0.12, soft: true }), at));
      step++;
      continue;
    }
    if (!el) {
      const add = bubbleCard(c, { rail, common: common && !!header });
      add.classList.add("amend-new");
      add.style.animationDelay = `${at}ms`;
      const last = [...cards.querySelectorAll(".card:not(.day)")].at(-1);
      if (last) last.after(add);
      else cards.prepend(add);
      typeTimers.push(setTimeout(() => play("pop"), at));
      step++;
      continue;
    }
    el.className = el.className.replace(/\bk-\S+/, `k-${c.kind}`);
    // Щелчок — раздел по новой версии записи, как в bubbleCard: у дневника раздел зависит от названия («Здоровье · …» — /health).
    el.onclick = () => {
      hideBubble();
      maid.openSection(sectionOf(c));
    };
    const old = prev.get(k) ?? c;
    if (c.changed && c.edit && old.edit && c.kind === "event" && (old.edit.date_iso !== c.edit.date_iso ||
        old.edit.time !== c.edit.time || old.edit.end_time !== c.edit.end_time)) {
      const day = old.edit.date_iso === c.edit.date_iso ? c.edit.date_iso : undefined;
      const when = card => day ? [card.edit.time, card.edit.end_time].filter(Boolean).join("–") || "весь день" : amendCardDetail(card);
      c.view = { type: "move", day, before: when(old), after: when(c) };
    } else if (c.changed && c.kind === "task" && c.edit && old.edit && old.edit.due_date !== c.edit.due_date) {
      c.view = { type: "move", before: amendCardDetail(old) || "Без срока", after: amendCardDetail(c) || "Без срока" };
    }
    // У открытки, недели, чека и папки несколько полей. Обновляем их вместе,
    // иначе поправка попадает в первую плашку и оставляет старые значения в остальных.
    const rebuild = el.dataset.layout && (rail !== (el.dataset.layout === "rail") ||
      (!rail && (c.view || old.view || c.group || old.group || el.dataset.layout !== "line")) ||
      (rail && (c.group || old.group)));
    if (rebuild) {
      const fresh = bubbleCard(c, { rail, common: common && !!header });
      el.dataset.layout = fresh.dataset.layout;
      el.innerHTML = fresh.innerHTML;
    }
    const title = !rebuild && el.querySelector(".card-title");
    let detail = !rebuild && el.querySelector(".card-detail");
    if (!rebuild && !detail && c.detail) {
      detail = document.createElement("span");
      detail.className = "card-detail";
      el.querySelector(".card-body")?.append(detail);
    }
    // Запись поменялась не этой поправкой (например, где-то ещё) — просто новый текст, без прокрутки.
    const quiet = !c.changed || still;
    if (title) amendRollTo(title, old.title ?? "", c.title ?? "", at, quiet);
    if (detail) amendRollTo(detail, amendCardDetail(old), amendCardDetail(c), at, quiet);
    if (!c.changed) continue;
    el.classList.remove("amend-lit");
    void el.offsetWidth;
    el.style.animationDelay = `${at}ms`;
    el.classList.add("amend-lit");
    const pitch = 3 + step * 2;
    typeTimers.push(setTimeout(() => popTone(pitch, { vol: 0.14, soft: true }), at));
    step++;
  }
  if (!step) bubbleSound();

  // Кнопки наложения планов: поправка сдвинула план на занятое время — новые «Сдвинуть» / «Оставить» (POST /api/clash с
  // messageId исходного ответа); тронула план, а наложения нет — прежние кнопки ушли. Поправка другой записи их не трогает
  // (и «Оставить» дальше заполняется само). «…» и «Закрыть» — на месте.
  const acts = $("#bubbleActions");
  /** @type {any} */
  let autoBtn = null;
  if (plans) {
    stopAuto();
    acts.querySelectorAll("button").forEach((x) => { if (/^\d+$/.test(x.dataset.i ?? "") || x.dataset.amend) x.remove(); });
    const list = r.clash ? clashButtons({ clash: r.clash, messageId: r.messageId }) : [];
    acts.prepend(...list.map((x) => {
      const btn = document.createElement("button");
      btn.dataset.amend = "clash";
      if (x.auto) {
        btn.className = "auto";
        btn.title = "Пока курсор на облачке — ждёт";
        btn.innerHTML = `<span class="fill"></span><span class="lbl">${esc(x.text)}</span>`;
        autoBtn = btn;
        btn.dataset.wait = String(x.auto * 1000);
      } else {
        btn.className = "main card-forward";
        btn.innerHTML = amendIcon("forward") + esc(x.text.replace(/^➜ /, ""));
      }
      btn.onclick = () => {
        b.dataset.ask = "";
        hideBubble();
        x.run();
      };
      return btn;
    }));
  }

  // На переспрос оставляем поле. После успеха закрываем меню, сохраняя исходную отмену.
  const live = r.undoable !== false && merged.some((c) => amendKey(c.ref) && !c.gone);
  amendBusy(false);
  amendInput.value = "";
  if (!live) {
    amendMenuClose();
    amendRun = null;
    acts.querySelector("[data-i=more]")?.remove();
    if (amendBox.contains(document.activeElement)) amendInput.blur();
    amendBox.classList.add("hidden");
  } else if (r.clarify && !manual) {
    // Фокус не забирается: остаётся в строке, только если человек из неё не уходил (и окно в фокусе). Ответ приходит без его
    // жеста — maid.focusInput(true) отсюда увёл бы клавиатуру у игры и сделал бы всё окно несквозным; ушёл — щёлкнет сам.
    amendInput.placeholder = AMEND_ASK;
    amendBox.classList.remove("hidden");
  } else {
    amendMenuClose();
    amendBox.classList.add("hidden");
    amendInput.placeholder = AMEND_HINT;
    if (document.activeElement === amendInput) amendInput.blur();
  }

  // Горничная: поправила — пишет (только планы — «Есть!»), иначе по эмоции ответа; держится, пока висит облачко. Позы — из
  // набора Рины (amend_plans, amend_write, reply_<эмоция>); выключенное событие — поза не меняется. Тихо, как и раньше.
  const moved = merged.filter((c) => c.changed);
  const emo = Object.hasOwn(EMOTION_MOOD, r.emotion ?? "") ? r.emotion : "neutral";
  const pose = rinaPose(moved.length ? (moved.every((c) => c.kind === "event") ? "amend_plans" : "amend_write") : `reply_${emo}`);
  if (pose) {
    react(pose, 30 * 60_000, true);
    moodOfBubble = true;
  }

  // Время жизни — заново: не меньше 12 с, плюс время на чтение; у «Оставить» облачко держит она.
  if (autoBtn) {
    stopLife();
    startAuto(autoBtn, Number(autoBtn.dataset.wait));
  } else if (!acts.querySelector("button.auto")) {
    stopLife();
    startLife(12000 + moved.length * 900 + Math.min(60000, Math.max(0, shown.length - 120) * 55), true);
  }
}

// Прокрутка изменившейся части строки: старое уходит вверх и гаснет, новое приходит снизу. Цифры — каждая своим колёсиком
// (младшая трогается первой), ширина куска плавно переходит от старой к новой. «Меньше движения» — сразу новый текст.
function amendRollTo(span, from, to, delay, still) {
  const r = amendRoll(from, to);
  const mark = ++amendRolls;
  span.dataset.roll = String(mark); // прокрутка прошлой поправки, если ещё идёт, текст уже не вернёт
  if (still || (!r.oldMid && !r.newMid)) return void (span.textContent = to);
  span.textContent = "";
  span.append(r.pre);
  const odo = /^\d+$/.test(r.oldMid) && /^\d+$/.test(r.newMid) && r.oldMid.length === r.newMid.length;
  const parts = odo ? [...r.oldMid].map((d, i) => [d, r.newMid[i]]) : [[r.oldMid, r.newMid]];
  const rolls = [];
  parts.forEach(([a, z], i) => {
    if (a === z) return void span.append(a);
    const roll = document.createElement("span");
    roll.className = `amend-roll${Math.max(Array.from(a).length, Array.from(z).length) <= AMEND_ROLL_MAX ? " short" : ""}`;
    const out = document.createElement("span");
    out.className = "amend-was";
    out.textContent = a;
    const come = document.createElement("span");
    come.className = "amend-now";
    come.textContent = z;
    const at = `${delay + (parts.length - 1 - i) * 45}ms`;
    out.style.animationDelay = come.style.animationDelay = roll.style.transitionDelay = at;
    roll.append(out, come);
    span.append(roll);
    rolls.push({ roll, out, come });
  });
  span.append(r.post);
  // Ширина и высота куска — от старого текста к новому, плавно: строка вокруг не прыгает.
  for (const x of rolls) {
    const a = x.out.getBoundingClientRect(), z = x.come.getBoundingClientRect();
    x.roll.style.width = `${a.width}px`;
    x.roll.style.height = `${a.height || z.height}px`;
    x.to = [z.width, z.height || a.height];
  }
  void span.offsetWidth;
  for (const x of rolls) {
    x.roll.style.width = `${x.to[0]}px`;
    x.roll.style.height = `${x.to[1]}px`;
  }
  // Прокрутилось — снова простой текст (следующая поправка начнёт с него).
  setTimeout(() => {
    if (span.dataset.roll !== String(mark)) return;
    span.textContent = to;
    delete span.dataset.roll;
  }, delay + (parts.length - 1) * 45 + AMEND_ROLL_MS + 80);
}

// Переписка (widget.js, chatLog): у исходного ответа — карточки после поправки, сама поправка — отдельной парой
// «✎ текст» → ответ горничной, без своего «Отменить» (поправка отменяется вместе с ответом).
function amendRemember(messageId, merged, text, r) {
  const h = chatLog.findLast((x) => x.undo === messageId);
  if (h) h.changes = merged.filter((c) => !c.gone).slice(0, 12).map((c) => ({ kind: c.kind, title: String(c.title ?? "").slice(0, 200) }));
  if (r?.text) {
    chatLog = [...chatLog, { at: Date.now(), me: `✎ ${text}`.slice(0, 400), reply: String(r.text).slice(0, 2000), undo: null, pic: null, changes: [], day: data?.day ?? "" }].slice(-HIST_MAX);
  }
  try { localStorage.setItem(HIST_KEY, JSON.stringify(chatLog)); } catch {}
  if (!$("#chatHist").classList.contains("hidden")) drawHistory();
}
