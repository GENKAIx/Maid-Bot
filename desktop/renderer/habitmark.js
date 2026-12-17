// Отметки привычек в списке виджета. Облачко напоминания только закрывается (inbox.js).
// --- Отметка привычки (28.11.2026, как в примере дизайна d-habits-b): сделано — залитый зелёный круг с жирной тёмной галочкой,
// пропуск — залитый серый круг (--muted, как был) с жирным тёмным минусом. Привычка «несколько раз
// в день» (×N, шаг 42 сервера: /api/today отдаёт count и need, need > 1) — вместо пустого кружка кольцо из need долей: отмеченные —
// зелёные и толще, остальные — тонкие, цвета пустого кружка; справа от названия мелко «3/5». Больше 10 раз в день — доли уже не
// различить: круг заливается сектором. Сделано, опыт и салют — только когда count >= need (status с сервера — «done» только тогда).
// Старый сервер без count/need — обычная привычка, как раньше.
const HABIT_TICK = `<svg class="mk" viewBox="0 0 18 18" aria-hidden="true"><circle class="mk-bg" cx="9" cy="9" r="8"/><path class="mk-fg" d="M5.5 9.2l2.3 2.3 4.6-4.8"/></svg>`;
const HABIT_SKIP = `<svg class="mk" viewBox="0 0 18 18" aria-hidden="true"><circle class="mk-bg" cx="9" cy="9" r="8"/><path class="mk-fg" d="M5.5 9h7"/></svg>`;
// Час привычки (решение 58, 03.12.2026; ревью docs/review/ревью-привычек-время-и-дни-2026-12-03.html, В1 + П2 + Н1): это её
// напоминание (times). У «несколько раз в день» — час следующей неотмеченной доли (Н1: отметили 2 из 4 — «17:00»); напоминаний
// меньше нормы и все прошли — часа нет. У отмеченной — первый час (тише).
function habitTime(h) {
  const ts = Array.isArray(h?.times) ? h.times : [];
  if (!ts.length) return null;
  if (h.status === "done" || h.status === "skipped" || habitNeed(h) === 1) return ts[0];
  return ts[habitCount(h)] ?? null;
}
// Неотмеченные: со временем — по часу сверху, без времени — ниже, среди равных — как пришли.
function habitTimeOrder(a, b) {
  const ta = habitTime(a), tb = habitTime(b);
  return (ta ? 0 : 1) - (tb ? 0 : 1) || (ta && tb ? ta.localeCompare(tb) : 0);
}
// П2: час прошёл, а не отмечено — час бледнеет (строка остаётся сверху, красного нет); за HABIT_SOON мин — цветом акцента.
const HABIT_SOON = 30;
function habitTimeState(t, day = data.day) {
  const m = t ? minutesUntil({ date_iso: day, time: t }) : null;
  return m === null ? "" : m < 0 ? "past" : m <= HABIT_SOON ? "soon" : "";
}
function habitTmHtml(h) {
  const t = habitTime(h);
  if (!t) return "";
  const st = h.status ? "" : habitTimeState(t);
  const all = Array.isArray(h.times) && h.times.length > 1 ? ` title="${esc(h.times.join(" · "))}"` : "";
  return `<b class="h-tm${st ? ` ${st}` : ""}"${all}>${esc(t)}</b>`;
}
// В группе и вне её у будущей привычки один срок справа. Строка открывает детали, отметки на будущее нет.
function habitLaterHtml(h, g = null) {
  const when = hgLaterWhen(h, data.day, WD_SHORT, LP_MON_SHORT);
  const time = Array.isArray(h.times) ? h.times[0] : null;
  const mark = '<span class="future-dot" aria-hidden="true"></span>';
  return `<li class="${g ? "mem " : ""}habit later${hgColorClass(g)}" data-later="${h.id}" role="button" tabindex="0">${mark}<span class="t">${esc(h.title)}</span>`
    + `<span class="due" title="Следующий раз: ${esc(humanDay(h.next))}">${esc(when)}${time ? " " + esc(time) : ""}</span></li>`;
}
const habitNeed = (h) => (Number.isInteger(h?.need) && h.need > 1 ? h.need : 1);
const habitCount = (h) => (h?.status === "done" ? habitNeed(h) : h?.status === "skipped" ? 0 : Math.max(0, Math.min(habitNeed(h), Math.floor(Number(h?.count) || 0))));
// Кольцо ×N: r = 7 в поле 18×18, доли с зазором ~0,35 рад и круглыми концами, первая — от верха по часовой; need > 10 — сектор.
// Зазор — видимый: круглый конец выступает за конец дуги на полтолщины, поэтому каждая доля укорочена с обоих концов на
// (толщина / 2) / r — у отмеченной (2,6) на 0,186 рад, у пустой (1,3) на 0,093. Мелкие доли (8–10 в день) — зазор не больше
// 0,4 доли, а отмеченная доля не короче точки (иначе зазор съел бы её целиком).
function habitRing(count, need) {
  const pt = (a) => `${(9 + 7 * Math.cos(a)).toFixed(2)} ${(9 + 7 * Math.sin(a)).toFixed(2)}`;
  const top = -Math.PI / 2;
  if (need > 10) {
    const a = top + (2 * Math.PI * Math.min(count, need)) / need;
    const fill = count >= need ? `<circle class="mk-pie" cx="9" cy="9" r="7"/>`
      : count > 0 ? `<path class="mk-pie" d="M9 9L${pt(top)}A7 7 0 ${a - top > Math.PI ? 1 : 0} 1 ${pt(a)}Z"/>` : "";
    return `<svg class="mk" viewBox="0 0 18 18" aria-hidden="true"><circle class="mk-off" cx="9" cy="9" r="7"/>${fill}</svg>`;
  }
  const part = (2 * Math.PI) / need;
  const gap = Math.min(0.35, part * 0.4);
  let segs = "";
  for (let k = 0; k < need; k++) {
    const cap = (k < count ? 2.6 : 1.3) / 2 / 7;
    const len = Math.max(0.02, part - gap - 2 * cap);
    const a0 = top + k * part + part / 2 - len / 2;
    segs += `<path class="${k < count ? "mk-on" : "mk-off"}" d="M${pt(a0)}A7 7 0 0 1 ${pt(a0 + len)}"/>`;
  }
  return `<svg class="mk" viewBox="0 0 18 18" aria-hidden="true">${segs}</svg>`;
}
// Класс и содержимое отметки в строке: сделано — галочка, пропуск — минус, ×N — кольцо, обычная неотмеченная — пустой кружок.
const habitMarkClass = (h) => h.status ?? (habitNeed(h) > 1 ? "multi" : "");
const habitMarkHtml = (h) => (h.status === "done" ? HABIT_TICK : h.status === "skipped" ? HABIT_SKIP : habitNeed(h) > 1 ? habitRing(habitCount(h), habitNeed(h)) : "");
// «3/5» справа от названия ×N (у пропуска — нет: отметок нет).
const habitNHtml = (h) => (habitNeed(h) > 1 && h.status !== "skipped" ? `<span class="habit-n">${habitCount(h)}/${habitNeed(h)}</span>` : "");
// Что отправить, когда день закрывается галочкой: у ×N — ещё одна отметка (step 1), у обычной — «сделано» целиком.
// Шаги ×N «в пути» (id → { n: сколько запросов ждут ответа, seq: номер последнего, count, status: что показано }). Опрос раз
// в 5 с и load() после каждого шага приносят снимок, где ещё нет шагов, ушедших позже, — пока шаги идут, у этих привычек
// остаётся показанное (habitHold), иначе кольцо мигает назад, а следующий щелчок считает от устаревшего числа. Когда ответили
// все, запись живёт до снимка, запрошенного уже после последнего ответа (after — номер load на тот момент): GET, ушедший раньше,
// мог не увидеть последний шаг.
const habitPending = new Map();
function habitHold(d, seq = Infinity) {
  for (const h of d?.habits ?? []) {
    const p = habitPending.get(h.id);
    if (!p) continue;
    if (!p.n && seq > p.after) { habitPending.delete(h.id); continue; }
    h.count = p.count;
    h.status = p.status;
  }
}
function habitDoneBody(id) {
  const h = data?.habits?.find((v) => v.id === id);
  return habitNeed(h) > 1 ? { day: data.day, step: 1 } : { status: "done" };
}
function openHabitMenu(h, li, x, y) {
  closePlanMenu();
  const item = (act, text) => `<button type="button" data-act="${act}">${text}</button>`;
  const menu = document.createElement("div");
  menu.className = "pl-menu";
  // Снять отметку — как повторный щелчок по галочке: день снова пустой (/unmark), крестик ставит полночь.
  // ×N: «+1» и «−1» по одной отметке (как щелчок и правый щелчок по кольцу), «Снять» — все отметки дня сразу.
  const need = habitNeed(h), got = habitCount(h);
  menu.innerHTML = (need > 1
    ? (h.status === "done" ? "" : item("step+", `✓ Отметить ещё раз · ${got + 1}/${need}`)) + (got ? item("step-", `− Снять одну · ${got - 1}/${need}`) : "")
      + (h.status || got ? item("unmark", "↶ Снять все отметки") : "")
    : (h.status === "done" ? "" : item("done", "✓ Сделано сегодня")) + (h.status ? item("unmark", "↶ Снять отметку") : ""))
    + (h.status ? "" : item("skip", "– Пропустить сегодня"))
    + `<hr>`
    + item("rename", "✎ Переименовать")
    + (h.quiet ? item("loud", "🔔 С напоминаниями") : item("quiet", "🔕 Без напоминаний"))
    + item("edit", "⚙ Изменить… (дни, цикл, срок)")
    + `<hr>`
    + item("finish", "⏸ Закончить привычку")
    + item("delete", "× Удалить привычку");
  showPlanMenu(menu, x, y);
  menu.addEventListener("click", (ev) => {
    const act = ev.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    closePlanMenu();
    if (act === "rename") return openRename({ habit: true, id: h.id, title: h.title }, li);
    // Дни, цикл «через день», начало и срок — окно «Изменить привычку» на сайте (решение 61).
    if (act === "edit") return maid.openSection(`/habits?h=${h.id}&edit=1`);
    if (act === "unmark") return unmarkHabitDay(h);
    if (act === "step+" || act === "step-") return stepHabit(h, act === "step+" ? 1 : -1, li.querySelector(".mark[data-habit]"));
    if (act === "done" || act === "skip") return markHabitDay(h, act === "done" ? "done" : "skipped");
    editHabit(h, act, li);
  });
}
/** Тихая отметка (решение 80: панель дел ⏰ и ряд «Вчера» панели привычки): POST /api/habits/:id/<path> без облачка, позы и
 *  реплики Рины — ответ как есть, ошибка уходит тому, кто звал (он покажет «Не получилось» или перечитает на 409). */
async function habitPost(id, path, body) {
  return maid.api("POST", `/api/habits/${id}/${path}`, body);
}
async function unmarkHabitDay(h) {
  try {
    await maid.api("POST", `/api/habits/${h.id}/unmark`, {});
    popTone(-3, { vol: 0.15, soft: true });
    maid.changed();
    load();
  } catch (err) {
    play("oops");
    say(errText(err), { kind: "error", retry: () => unmarkHabitDay(h), ms: 6000 });
  }
}
async function markHabitDay(h, status) {
  try {
    await maid.api("POST", `/api/habits/${h.id}/mark`, { status });
    if (status === "done") { popTone(2); reactEv("habit_done"); } else popTone(-3, { vol: 0.15, soft: true });
    maid.changed();
  } catch (err) {
    play("oops");
    say(errText(err), { kind: "error", retry: () => markHabitDay(h, status), ms: 6000 });
  }
  load();
}
// ×N — одна отметка: +1 (щелчок по кольцу, «Отметить ещё раз») или −1 (правый щелчок по кольцу, «Снять одну»): POST …/mark
// {day, step}, ответ {text, count, need, status}. Кольцо меняется сразу, «чпок» — тихий; набралась норма — как галочка обычной
// привычки (звук, брызги, опыт +5, «серия»); сняли одну с набранной — опыт назад. Ошибка — всё назад и её слова.
async function stepHabit(h, step, mark) {
  const id = h.id;
  h = data?.habits?.find((v) => v.id === id) ?? h; // после load() строка — уже новый объект (с шагами в пути, habitHold)
  const need = habitNeed(h), was = habitCount(h), wasDone = h.status === "done";
  if (step > 0 ? wasDone : !was) return;
  const count = Math.max(0, Math.min(need, was + step));
  const full = count >= need;
  const back = { count: h.count, status: h.status };
  h.count = count;
  h.status = full ? "done" : null;
  const p = habitPending.get(id) ?? { n: 0, seq: 0, after: 0 };
  const seq = ++p.seq;
  p.n++;
  p.count = h.count;
  p.status = h.status;
  habitPending.set(id, p);
  const li = mark?.closest("li");
  if (mark?.isConnected) {
    mark.className = `mark ${habitMarkClass(h)}`;
    void mark.offsetWidth;
    mark.classList.add("pressed");
    mark.innerHTML = habitMarkHtml(h);
    li?.classList.toggle("did", Boolean(h.status));
    const n = li?.querySelector(".habit-n");
    if (n) n.textContent = `${count}/${need}`;
    // Список не перерисовывать, пока идёт «чпок» (и брызги у набранной нормы): иначе строка пересоздастся посреди анимации,
    // а сделанная уедет вниз раньше, чем брызги отлетят (перерисовка потом сдвинет её плавно, flipHabits).
    animUntil = Math.max(animUntil, Date.now() + (full && !wasDone ? 600 : 450));
  }
  let xpBack = null;
  if (full && !wasDone) {
    popTone(2);
    if (mark?.isConnected) burst(mark);
    xpGain(mark?.isConnected ? mark : null, "habit");
    xpBack = () => xpUndo("habit");
    reactEv("habit_done");
    habitDoneAt.set(id, Date.now());
    answeredInList(`h:${id}`);
  } else if (wasDone) {
    popTone(-5, { vol: 0.2, soft: true });
    xpTake("habit");
    xpBack = () => xpUndo("habit", 1);
  } else popTone(step > 0 ? 1 : -3, { vol: 0.18, soft: true });
  // Ответ и откат — к тому объекту привычки, что сейчас в data (load() мог заменить его), и к записи шагов в пути.
  const settle = () => {
    p.n--;
    if (!p.n) p.after = loadSeq;
    for (const x of [h, data?.habits?.find((v) => v.id === id)]) if (x) { x.count = p.count; x.status = p.status; }
  };
  try {
    const r = await maid.api("POST", `/api/habits/${id}/mark`, { day: data.day, step });
    // Слова сервера о счёте — только у последнего шага, когда других в пути нет: ответ раннего шага старее показанного.
    if (Number.isInteger(r?.count) && seq === p.seq && p.n === 1) { p.count = r.count; p.status = r.status ?? null; }
    settle();
    if (xpBack) xpSent();
    maid.changed();
  } catch (err) {
    // Назад — только свой шаг: шаги, ушедшие рядом, остаются; шёл один — ровно как было (и пропуск тоже).
    if (p.n === 1) { p.count = back.count; p.status = back.status; } else {
      p.count = Math.max(0, Math.min(need, p.count - step));
      p.status = p.count >= need ? "done" : null;
    }
    settle();
    xpBack?.();
    play("oops");
    say(errText(err), { kind: "error", ms: 6000 });
    render(); // опрос может прийти тем же, что был, — кольцо вернуть самим
    load();
  }
}
async function editHabit(h, act, li) {
  const body = act === "quiet" ? { quiet: true } : act === "loud" ? { quiet: false } : act === "finish" ? { finish: true } : { status: "stopped" };
  const fly = () => { li.style.height = `${li.offsetHeight}px`; li.classList.add("fly"); };
  // Удалить — строка улетает сразу; закончить — после ответа сервера.
  if (act === "delete") fly();
  try {
    const r = await maid.api("POST", `/api/habits/${h.id}`, body);
    const text = act === "quiet" ? `«${h.title}» — без напоминаний ✓`
      : act === "loud" ? `«${h.title}» — снова с напоминаниями ✓`
        : act === "finish" ? `Закончила привычку «${h.title}». Она на сайте в «Истории привычек», со всеми отметками.`
          : `Удалила привычку «${h.title}» — она в корзине на сайте.`;
    popTone(act === "delete" ? -1 : 2, { soft: act === "delete" });
    // Закончили сейчас (undo есть): «Хорошо» и «↩ Вернуть»; облачко ждёт ответа. «Хорошо» закрывает его, и только тогда салют, как
    // «Курс пройден» (habitparty.js hpFinishSalute) — облачко его больше не прячет (решение 74, дополнено 05.12.2026). Повторное
    // «Закончить» (undo нет: уже закончена), ✕ и «Вернуть» — без салюта.
    const done = act === "finish" && r.undo;
    const back = r.undo ? [{ text: "↩ Вернуть", run: () => undoHabit(h, r.undo) }] : [];
    say(text, { ms: done ? 0 : 5000, buttons: done ? [{ text: "Хорошо", run: () => hpFinishSalute() }, ...back] : back });
    if (act === "finish") fly();
    maid.changed();
  } catch (err) {
    li.classList.remove("fly");
    const msg = String(err?.message ?? err);
    say(/нет такого адреса|404/.test(msg) ? "Сервер ещё не умеет менять привычки — его нужно обновить." : `Не вышло: ${errText(msg)}`, { kind: "error", retry: () => editHabit(h, act, li), emotion: "worried", ms: 6000 });
  }
  setTimeout(() => load(), 400);
}
async function undoHabit(h, undo) {
  try {
    await maid.api("POST", "/api/undo", { messageId: undo });
    popTone(3);
    say(`Вернула «${h.title}» ✓`, { ms: 3000 });
    maid.changed();
  } catch (err) {
    say(`Не вышло: ${errText(err)}`, { kind: "error", retry: () => undoHabit(h, undo), emotion: "worried", ms: 6000 });
  }
  setTimeout(() => load(), 300);
}
