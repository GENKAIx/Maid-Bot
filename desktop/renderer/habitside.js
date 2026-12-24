// Привычка в левой панели виджета (вариант В ревью docs/review/ревью-привычка-в-левой-панели-2026-12-07.html, решение владельца
// 07.12.2026). Щелчок по названию привычки или по серой строке «не её день» — слева её панель «руками» (без таймера; ✕, Esc или
// повторный щелчок закрывают): две недели точками, «Рекорд», «За 30 дней», ряды «Вчера» и «Сегодня», строки «Напоминания», «Дни и срок» —
// щелчок по строке открывает окошко рядом с панелью, как «Время» и «Повторять…» у плана. Вид панели — leftpanel.js lpHabitHtml,
// данные — GET /api/habits/:id/panel (server/src/panel.ts habitPanel calm). Левые панели выключены («Часы планов: выкл») —
// щелчок ведёт на сайт, как раньше.
// Одна запись — много копий (каталог 01): панель перечитывается, когда меняются данные виджета (снимок дня или версия /api/sync) —
// отметили с телефона, переименовали на сайте, наступила полночь; привычки нет в списке (удалили, закончили) — панель уходит
// молча. Кнопки шлют seen — что было видно у дня: отметили в другом месте — сервер отказывает, панель показывает как сейчас.
// Ряд «Вчера» (решение 80, пересмотр решения 78): пока вчера не отмечено — кружок и «Пропустить» (×N — кольцо и «−1»), после
// своей отметки — итог и «Вернуть» (POST /api/habits/:id/restore: вернёт прежнюю строку дня, и минус полуночи). Рина здесь молчит:
// ни позы, ни «вижу-вижу», ошибка — строкой «Не получилось» в панели; отказ сервера (409) — панель перечитана, как сейчас.
// Файл грузится последним из частей виджета: всё, что он зовёт, уже объявлено (renderer-backrefs.cjs — новых обратных нет).

let hsOpenSeq = 0; // номер щелчка: ответ на старый щелчок (быстро щёлкнули по двум привычкам) отбрасывается
let hsReadSeq = 0; // номер перечитывания открытой панели: новое перечитывание или щелчок отменяют старое, но не наоборот
let hsSeenJson = null; // снимок дня (lastJson) и версия данных (daySyncSeen), по которым панель уже перечитана
let hsSeenV = null;

/** Щелчок по привычке: та же открыта — закрыть; иначе открыть её слева (левые панели выключены или свёрнуто — сайт). */
function hsOpen(id) {
  if (ubOn()) return; // идёт уборка списка (решение 87): панель привычки не открывается, нажатие пропадает
  if (lpHabitOpenId() === id) return lpClose({ user: true });
  if (cfg.clock === "off" || collapsed) return maid.openSection(`/habits?h=${id}`);
  hsFetch(id, true);
}

/** Панель с сервера. open — открыть (щелчок); иначе перечитать открытую на месте, если что-то поменялось. */
async function hsFetch(id, open) {
  const seq = open ? ++hsOpenSeq : ++hsReadSeq;
  if (open) hsReadSeq++;
  const stale = () => (open ? seq !== hsOpenSeq : seq !== hsReadSeq);
  const j = lastJson, v = daySyncSeen; // по какому снимку будет панель (новый пришёл, пока шёл запрос, — опрос перечитает)
  try {
    const r = await maid.api("GET", `/api/habits/${id}/panel`);
    if (stale() || !r?.panel) return;
    hsDecorate(r.panel, open ? null : lpHabitOpenId() === id ? lp.steps[0] : null);
    hsSeenJson = j;
    hsSeenV = v;
    if (open) {
      if (!lpOpen(r, { manual: true })) maid.openSection(`/habits?h=${id}`);
      return;
    }
    if (lpHabitOpenId() !== id) return;
    const was = lp.steps[0];
    if (!was.busy && JSON.stringify(was) === JSON.stringify(r.panel)) return;
    lp.steps[0] = r.panel;
    lpDraw(0);
  } catch (err) {
    if (stale()) return;
    // Перечитать не вышло: привычки больше нет — панель уходит молча; нет связи — остаётся как есть, а опрос через 5 с
    // попробует снова (снимок «уже перечитано» сбрасывается).
    if (!open) {
      if (/нет привычки/.test(errText(err))) lpClose({ quiet: true });
      else setTimeout(() => { hsSeenJson = {}; }, 5000);
      return;
    }
    play("oops");
    say(errText(err), { kind: "error", ms: 6000 });
  }
}

/** Свежая панель с сервера: своя отметка вчера (yRes) переходит со старой, если день тот же (сменился день — сброс); кольцо ×N
 *  для обоих дней рисуется здесь (habitRing объявлен позже leftpanel.js). */
function hsDecorate(panel, was) {
  const y = panel.habit?.yesterday;
  if (was?.yRes && y && was.habit?.yesterday?.day === y.day) panel.yRes = was.yRes;
  const h = panel.habit;
  if (h?.due && h.need > 1) panel.tRing = habitRing(Math.min(h.count, h.need), h.need);
  if (y && y.need > 1) panel.yRing = habitRing(Math.min(y.count, y.need), y.need);
}

// Сверка с базой: раз в секунду — не поменялись ли данные виджета (load пишет lastJson, опрос — daySyncSeen).
setInterval(() => {
  const id = lpHabitOpenId();
  if (id == null || !data || lp.steps[0].busy) return;
  if (lastJson === hsSeenJson && daySyncSeen === hsSeenV) return;
  hsSeenJson = lastJson;
  hsSeenV = daySyncSeen;
  const here = (data.habits ?? []).some((h) => h.id === id) || (data.habits_later ?? []).some((h) => h.id === id);
  if (!here) return lpClose({ quiet: true });
  hsFetch(id, false);
}, 1000);

// Название привычки (не кружок, не уезжающая строка) и серая строка «не её день» — открыть привычку слева.
$("#body").addEventListener("click", (e) => {
  if (e.target.closest("[data-done], [data-habit], [data-undo]")) return;
  const name = e.target.closest("li.habit:not(.leaving):not(.undo-row) .t");
  const later = e.target.closest("li.habit.later");
  const id = Number(later?.dataset.later ?? name?.closest("li").querySelector("[data-habit]")?.dataset.habit);
  if (id) hsOpen(id);
});
$("#body").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  if (!e.target.matches?.("li.habit.later[data-later]")) return;
  e.preventDefault();
  hsOpen(Number(e.target.dataset.later));
});

// --- ряд «Сегодня» и строки панели ---
$("#modePanel").addEventListener("click", (e) => {
  const b = e.target.closest("[data-hact]");
  if (!b || b.disabled || lpHabitOpenId() == null) return;
  const p = lp.steps[0];
  if (p.busy) return;
  const act = b.dataset.hact;
  if (act === "point") return hsPoint(p, b);
  if (act === "rem") return hsRemind(p, b);
  if (act === "days") return hsDays(p, b);
  if (act === "plus" || act === "minus") return hsStep(p, act === "plus" ? 1 : -1);
  const y = p.habit.yesterday;
  if (act === "yundo") return hsRestore(p);
  if (act === "yunmark" && y) return hsMark(p, "unmark", b, y.day);
  if (act === "ydone" || act === "yskip") return hsMark(p, act === "ydone" ? "done" : "skip", b, y?.day);
  if (act === "yplus" || act === "yminus") return hsMark(p, act === "yplus" ? "plus" : "minus", b, y?.day);
  hsMark(p, act, b);
});

/** Клик по точке не переносит дату на сегодня. У ×N каждый щелчок меняет счёт только на один. */
function hsPoint(p, btn) {
  const pt = p.chart.points.find(x => x.day === btn.dataset.day);
  if (!pt?.seen || pt.v == null || pt.day > p.chart.today || p.busy || habitPending.get(p.habit.id)?.n) return;
  const done = pt.seen.status === "done";
  const act = p.habit.need > 1 ? (done ? "minus" : "plus") : (done ? "unmark" : "done");
  return hsMark(p, act, btn, pt.day, pt.seen);
}

/** Панель ждёт ответа: кнопки стоят (busy), «Сделано» не показывается, пока сервер не ответил и панель не перечитана
 *  (иначе второй щелчок ушёл бы по старому виду). */
function hsBusy(p, on) {
  p.busy = on;
  if (lp?.steps[0] === p) lpDraw(0);
}

/** Вопрос этой привычки за этот день в облачке закрыть молча (решение 80: в панели Рина не говорит «вижу-вижу»), её письма —
 *  прочитаны. */
function hsHush(id, day) {
  const b = $("#bubble");
  if (b?.dataset && b.dataset.ask === `h:${id}:${day}`) {
    b.dataset.ask = "";
    hideBubble();
  }
  const re = new RegExp(`^habit:${id}:${day}:`);
  // Письмо группы привычек не трогаем: оно отвечено по правилу группы, а не по одной отметке (ящик уберёт его сам, ibSettled).
  const grp = (x) => x.buttons?.some((k) => /^hgroup:/.test(k.data ?? ""));
  for (const n of inbox.filter((x) => !grp(x) && x.buttons?.some((k) => re.test(k.data ?? "")))) inboxRead(n.id);
}
/** Отказ сервера «уже поменяли в другом месте» и подобные (409): не ошибка связи — перечитать и показать, как сейчас. */
const hsStale = (e) => e?.status === 409 || /в другом месте|Нечего отменять|больше нет|уже заверш|ещё не началась/.test(errText(e));

/** «Сделано», «Пропустить», «Снять отметку» (×1), ряд «Вчера» (day — дата точки или вчера): звук и опыт, как
 *  у кружка в списке, а Рина молчит (решение 80); day — тот, что показан в панели; seen — что на нём было видно (старая кнопка
 *  ничего не переписывает). Вчера: ответ undo — в p.yRes, по нему «Вернуть» (hsRestore). Ошибка — строкой «Не получилось» (p.err). */
async function hsMark(p, act, btn, selectedDay, snapshot) {
  const hb = p.habit, id = hb.id, day = selectedDay ?? p.chart?.today ?? data.day;
  const y = hb.yesterday?.day === day ? hb.yesterday : null;
  const { status, count } = snapshot ?? y ?? hb;
  const seen = { status, count };
  const need = y ? y.need : hb.need;
  const fills = act === "done" || (act === "plus" && seen.count + 1 >= need);
  let xpBack = null;
  if (fills) { popTone(2); if (btn) burst(btn); xpGain(btn, "habit"); xpBack = () => xpUndo("habit"); }
  else if ((act === "unmark" || act === "minus") && seen.status === "done") { popTone(-5, { vol: 0.2, soft: true }); xpTake("habit"); xpBack = () => xpUndo("habit", 1); }
  else popTone(act === "plus" ? 1 : -3, { vol: 0.15, soft: true });
  p.err = false;
  hsBusy(p, true);
  try {
    let r;
    if (act === "unmark") r = await habitPost(id, "unmark", { day, seen });
    else if (act === "plus" || act === "minus") r = await habitPost(id, "mark", { day, step: act === "plus" ? 1 : -1, seen });
    else r = await habitPost(id, "mark", { day, status: act === "done" ? "done" : "skipped", seen });
    if (xpBack) xpSent();
    if (y && act === "unmark") p.yRes = null;
    else if (y && r?.undo) p.yRes = { s: r.status ?? null, undo: r.undo, seen: { status: r.status ?? null, count: r.count ?? 0 }, xp: fills };
    if (fills && day === data?.day) habitDoneAt.set(id, Date.now());
    if (act !== "unmark") hsHush(id, day);
    maid.changed();
  } catch (err) {
    xpBack?.();
    if (!hsStale(err)) { play("oops"); p.err = true; }
  }
  load();
  await hsFetch(id, false); // свежая панель встаёт вместо p (своя отметка вчера и ошибка переходят); не перечитали — вернуть кнопки старой
  hsKeep(p, id);
  hsBusy(p, false);
}
/** Ошибку и свою отметку вчера — на свежую панель, если её уже поставил hsFetch. */
function hsKeep(p, id) {
  const now = lpHabitOpenId() === id ? lp.steps[0] : null;
  if (!now || now === p) return;
  now.err = p.err;
  if (p.yRes && !now.yRes && now.habit?.yesterday?.day === p.habit?.yesterday?.day) now.yRes = p.yRes;
  lpDraw(0);
}

/** «↩» своей вчерашней отметки: сервер вернёт прежнюю строку дня (и минус полуночи), если с тех пор её не трогали где-то ещё;
 *  тронули — 409, панель перечитана, как сейчас. */
async function hsRestore(p) {
  const id = p.habit.id, y = p.habit.yesterday, res = p.yRes;
  if (!y || !res?.undo) return;
  p.err = false;
  hsBusy(p, true);
  try {
    const r = await habitPost(id, "restore", { day: y.day, undo: res.undo, seen: res.seen });
    if (res.xp && r?.status !== "done") { popTone(-5, { vol: 0.2, soft: true }); xpTake("habit"); xpSent(); }
    p.yRes = null;
    maid.changed();
  } catch (err) {
    if (hsStale(err)) p.yRes = null;
    else { play("oops"); p.err = true; }
  }
  load();
  await hsFetch(id, false);
  hsKeep(p, id);
  hsBusy(p, false);
}

/** ×N сегодня: «+» — ещё одна отметка, «−» — снять одну (тихо, через habitPost с seen; Рина молчит — решение 80). Шаг из списка
 *  ещё в пути (habitPending) — кнопки ждут. */
async function hsStep(p, step) {
  if (habitPending.get(p.habit.id)?.n) return;
  return hsMark(p, step > 0 ? "plus" : "minus", null);
}

// --- окошки рядом с панелью ---
/** Окошко справа от панели, на высоте строки, по которой щёлкнули (showPlanMenu удержит его в окне). */
function hsPop(box, row) {
  box.classList.add("hs-pop");
  const r = lpBox().getBoundingClientRect(), b = row.getBoundingClientRect();
  showPlanMenu(box, r.right + 8, b.top - 60);
}
/** Сохранить правку привычки (POST /api/habits/:id, только изменённое): сохранено — облачко с «↩ Отменить», панель перечитана;
 *  ошибка — словами сервера в окошке, без «Вы уверены?». */
async function hsSave(p, body, box, done) {
  const err = box.querySelector(".tm-err");
  if (!Object.keys(body).length) return closePlanMenu();
  box.querySelectorAll("button, input").forEach((x) => { x.disabled = true; });
  try {
    const r = await maid.api("POST", `/api/habits/${p.habit.id}`, body);
    if (planMenu === box) closePlanMenu();
    popTone(2);
    say(done(r), { ms: 4000, undo: r?.undo ?? null });
    maid.changed();
  } catch (e) {
    box.querySelectorAll("button, input").forEach((x) => { x.disabled = false; });
    err.textContent = errText(e);
    play("oops");
    keepIn(box);
  }
  load();
  await hsFetch(p.habit.id, false);
}
/** Ввод в окошке «Дни и срок»: k — поле (start, end, from). Сменили начало, а цикл шёл от него («Считать от» = начало) — идёт
 *  за ним (как moveStart сайта, решение 79). */
function hsMoveStart(st, k, v) {
  return k === "start" && st.cycle && st.from && st.from === st.start ? { start: v, from: v } : { [k]: v };
}
/** Привычка в группе (habitgroup.js): чьи у неё дни и напоминания — { g, days, remind } (true — свои, false — как у группы);
 *  не в группе — null. Флаги — из панели (own_days, own_remind), а пока сервер их там не отдаёт — из GET /api/habits. */
async function hsOwnOf(hb) {
  const g = hgOfHabit(hb.id);
  if (!g) return null;
  let src = hb;
  if (src.own_days === undefined || src.own_remind === undefined) {
    try {
      const r = await maid.api("GET", "/api/habits");
      src = (Array.isArray(r) ? r : r?.habits ?? []).find((x) => x.id === hb.id) ?? null;
    } catch { src = null; }
  }
  if (!src || src.own_days === undefined || src.own_remind === undefined) return null;
  return { g, days: Boolean(Number(src.own_days)), remind: Boolean(Number(src.own_remind)) };
}
/** Ряд «Как у группы · Свои» в окошках привычки из группы; own не известно (не в группе, флаги не пришли) — пусто. */
function hsOwnRow(st, what) {
  if (typeof st.own !== "boolean") return "";
  return `<div class="rp-row"><span>${what}</span><span class="rp-seg"><button type="button" data-own="0"${st.own ? "" : ` class="on"`}>Как у группы</button><button type="button" data-own="1"${st.own ? ` class="on"` : ""}>Свои</button></span></div>`;
}
const hsIsTime = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
/** Что послать из «Напоминаний»: только изменённое; { error } — что не так. st: { on, times } и у привычки из группы
 *  own (выбрано: true — свои, false — как у группы), ownWas (как было). «Как у группы» — только флаг own_remind: false
 *  (сервер не примет его вместе с times / quiet); «Свои» после «как у группы» — флаг и свои значения целиком. */
function hsRemindBody(hb, st) {
  if (st.own === false) return { body: st.ownWas === false ? {} : { own_remind: false }, text: "как у группы" };
  if (st.own === true && st.ownWas === false) {
    const ts = [...new Set(st.times.filter(Boolean))].sort();
    if (st.on && ts.some((t) => !hsIsTime(t))) return { error: "Время — ЧЧ:ММ" };
    return { body: { own_remind: true, quiet: !st.on, ...(st.on ? { times: ts } : {}) }, text: !st.on ? "выключены" : ts.length ? ts.join(", ") : `общее время, ${hb.ask}` };
  }
  const times = [...new Set(st.times.filter(Boolean))].sort();
  if (st.on && times.some((t) => !hsIsTime(t))) return { error: "Время — ЧЧ:ММ" };
  const body = {};
  if (st.on === Boolean(hb.quiet)) body.quiet = !st.on;
  if (st.on && JSON.stringify(times) !== JSON.stringify([...hb.times].sort())) body.times = times;
  return { body, text: !st.on ? "выключены" : times.length ? times.join(", ") : `общее время, ${hb.ask}` };
}
/** Что послать из «Дней и срока» (как formBody сайта): расписание целиком, если поменялось, начало и срок — если другие.
 *  У цикла — «Считать от» (st.from, решение 79): тронули или сменили шаг — шлём с расписанием; пусто — решает сервер
 *  (идущей, ставшей циклом, — с сегодня). st: { cycle, days, every, from, start, end }; { error } — что не так. */
function hsDaysBody(hb, st) {
  if (!/^\d{4}-\d\d-\d\d$/.test(st.start)) return { error: "С какого дня начать?" };
  if (st.end && st.end < st.start) return { error: "Срок раньше начала" };
  if (st.own !== false && !st.cycle && !/^[1-7]+$/.test(st.days)) return { error: "Выберите хотя бы один день" };
  if (st.own !== false && st.cycle && st.from && !/^\d{4}-\d\d-\d\d$/.test(st.from)) return { error: "С какого дня считать цикл?" };
  const every = st.cycle ? st.every : 1;
  const from = st.cycle && st.from ? st.from : null;
  const body = {};
  // Привычка из группы: «Как у группы» — только флаг own_days: false (сервер не примет его вместе с days / every), начало и
  // срок — свои в любом случае; «Свои» после «как у группы» — флаг и расписание целиком.
  if (st.own === false) {
    if (st.ownWas !== false) body.own_days = false;
    if (st.start !== hb.start_date) body.start_date = st.start;
    if ((st.end || null) !== hb.end_date) body.end_date = st.end || null;
    return { body, text: "дни как у группы" };
  }
  if (st.own === true && st.ownWas === false) Object.assign(body, { own_days: true, every, ...(every === 1 ? { days: st.days } : {}), ...(from ? { every_from: from } : {}) });
  else if (every !== hb.every || (every === 1 && st.days !== hb.days) || (from && from !== hb.every_from)) {
    Object.assign(body, { every, ...(every === 1 ? { days: st.days } : {}), ...(from ? { every_from: from } : {}) });
  }
  if (st.start !== hb.start_date) body.start_date = st.start;
  if ((st.end || null) !== hb.end_date) body.end_date = st.end || null;
  return { body, text: lpSchedText({ days: st.days, every, end_date: st.end || null }) };
}

/** «Напоминания»: напоминать или нет (quiet — ни напоминаний, ни вечерних вопросов) и до четырёх своих времён; пусто — общее
 *  время из настроек. */
function hsRemind(p, row) {
  const hb = p.habit;
  const st = { on: !hb.quiet, times: [...hb.times] };
  const box = document.createElement("div");
  box.className = "pl-menu rp-box tm-box";
  const draw = () => {
    const times = st.times.map((t, i) => `<div class="rp-row"><span>${i ? "" : "Время"}</span><span class="tm-endin"><input type="time" data-t="${i}" value="${esc(t)}" aria-label="Время ${i + 1}"><button type="button" class="rp-x" data-del="${i}" title="Убрать время">✕</button></span></div>`).join("");
    box.innerHTML = `<div class="rp-top"><b>Напоминания</b><span class="rp-name">${esc(p.title)}</span><button type="button" class="rp-x" data-x title="Закрыть">✕</button></div>
      ${hsOwnRow(st, "Чьи")}
      ${st.own === false ? "" : `<div class="rp-row"><span>Напоминать</span><span class="rp-seg"><button type="button" data-on="1"${st.on ? ` class="on"` : ""}>Да</button><button type="button" data-on="0"${st.on ? "" : ` class="on"`}>Нет</button></span></div>`}
      ${st.own !== false && st.on ? times : ""}
      <div class="hs-hint">${st.own === false ? `Напоминает группа «${esc(st.g?.title ?? "")}» — вместе со всеми её привычками.` : st.on ? (st.times.length ? "" : `Своего времени нет — общее из настроек, ${esc(hb.ask)}.`) : "Без напоминаний и вечерних вопросов."}</div>
      <div class="tm-err"></div>
      <div class="tm-act">${st.own !== false && st.on && st.times.length < 4 ? `<button type="button" class="tm-more" data-add>+ Время</button>` : "<span></span>"}<button type="button" class="tm-save" data-save>Сохранить</button></div>`;
    keepIn(box);
  };
  draw();
  hsPop(box, row);
  // Привычка из группы — ряд «Как у группы · Свои» (флаги приходят следом; окошко за это время могли закрыть).
  hsOwnOf(hb).then((o) => { if (o && planMenu === box) { Object.assign(st, { own: o.remind, ownWas: o.remind, g: o.g }); draw(); } });
  const save = () => {
    const r = hsRemindBody(hb, st);
    if (r.error) return void (box.querySelector(".tm-err").textContent = r.error);
    hsSave(p, r.body, box, () => `Напоминания «${p.title}»: ${r.text} ✓`);
  };
  box.addEventListener("input", (ev) => {
    const i = ev.target.dataset.t;
    if (i !== undefined) st.times[Number(i)] = ev.target.value;
    box.querySelector(".tm-err").textContent = "";
  });
  box.addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b || b.disabled) return;
    const d = b.dataset;
    if ("x" in d) return closePlanMenu();
    if ("save" in d) return save();
    if (d.own) st.own = d.own === "1";
    if (d.on) st.on = d.on === "1";
    if ("add" in d) st.times.push(st.times.length ? "" : hb.ask);
    if (d.del !== undefined) st.times.splice(Number(d.del), 1);
    draw();
    if ("add" in d) box.querySelector(`[data-t="${st.times.length - 1}"]`)?.focus();
  });
  box.addEventListener("keydown", (ev) => { if (ev.key === "Enter") save(); });
}

/** «Дни и срок»: по дням недели (последний день не снять) или по циклу «через день», «каждые 3 дня»; начало и срок
 *  (пусто — без срока). Правила — как у окна «Изменить привычку» на сайте (web/src/habitform.ts), сервер проверяет их сам. */
function hsDays(p, row) {
  const hb = p.habit;
  const st = { cycle: hb.every > 1, days: hb.every > 1 ? "1234567" : hb.days, every: hb.every > 1 ? hb.every : 2, from: hb.every_from ?? "", start: hb.start_date, end: hb.end_date ?? "" };
  // «Считать от» не трогали — что выберет сервер: идущей, ставшей циклом, — сегодня, ещё не начавшейся — день начала.
  const today = p.chart?.today ?? data.day;
  const defFrom = () => (st.start < today ? today : st.start);
  const box = document.createElement("div");
  box.className = "pl-menu rp-box";
  const draw = () => {
    const days = LP_WEEK.map((n, i) => `<button type="button" data-day="${i + 1}"${st.days.includes(String(i + 1)) ? ` class="on"` : ""}>${n.toLowerCase()}</button>`).join("");
    box.innerHTML = `<div class="rp-top"><b>Дни и срок</b><span class="rp-name">${esc(p.title)}</span><button type="button" class="rp-x" data-x title="Закрыть">✕</button></div>
      ${hsOwnRow(st, "Чьи дни")}
      ${st.own === false ? `<div class="hs-hint">Дни — как у группы «${esc(st.g?.title ?? "")}».</div>` : `<div class="rp-row"><span>Как часто</span><span class="rp-seg"><button type="button" data-mode="week"${st.cycle ? "" : ` class="on"`}>Дни недели</button><button type="button" data-mode="cycle"${st.cycle ? ` class="on"` : ""}>Цикл</button></span></div>`}
      ${st.own === false ? "" : st.cycle
        ? `<div class="rp-row"><span>Каждые</span><span class="rp-step"><button type="button" data-every="-1">−</button><b>${st.every}</b><button type="button" data-every="1">+</button> ${esc(lpEveryText(st.every))}</span></div>
          <label class="rp-row"><span>Считать от</span><span><input type="date" data-in="from" value="${esc(st.from || defFrom())}" aria-label="С какого дня считать цикл"></span></label>
          <div class="hs-hint">Можно в прошлом — дни до него идут тем же циклом.</div>`
        : `<div class="rp-row"><span>Дни</span><span class="rp-days">${days}</span></div>
          <div class="rp-row rp-quick"><span></span><span><button type="button" data-preset="12345">будни</button><button type="button" data-preset="67">выходные</button><button type="button" data-preset="1234567">все</button></span></div>`}
      <label class="rp-row"><span>Начало</span><span><input type="date" data-in="start" value="${esc(st.start)}"></span></label>
      <div class="rp-row"><span>Срок</span><span class="tm-endin"><input type="date" data-in="end" value="${esc(st.end)}" aria-label="Срок"><button type="button" class="rp-x" data-noend title="Без срока">✕</button></span></div>
      <div class="hs-hint">${st.end ? "" : "Без срока — пока не закончите сами."}</div>
      <div class="tm-err"></div>
      <div class="tm-act"><span></span><button type="button" class="tm-save" data-save>Сохранить</button></div>`;
    keepIn(box);
  };
  draw();
  hsPop(box, row);
  hsOwnOf(hb).then((o) => { if (o && planMenu === box) { Object.assign(st, { own: o.days, ownWas: o.days, g: o.g }); draw(); } });
  const save = () => {
    const r = hsDaysBody(hb, st);
    if (r.error) return void (box.querySelector(".tm-err").textContent = r.error);
    hsSave(p, r.body, box, () => `«${p.title}»: ${r.text} ✓`);
  };
  box.addEventListener("input", (ev) => {
    const k = ev.target.dataset.in;
    if (k) Object.assign(st, hsMoveStart(st, k, ev.target.value));
    // Цикл шёл от дня начала — «Считать от» идёт за ним (поле и подсказка — тот же день, что сохранит сервер).
    const fromIn = box.querySelector('[data-in="from"]');
    if (k === "start" && fromIn) fromIn.value = st.from || defFrom();
    box.querySelector(".tm-err").textContent = "";
  });
  box.addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b || b.disabled) return;
    const d = b.dataset;
    if ("x" in d) return closePlanMenu();
    if ("save" in d) return save();
    if (d.own) st.own = d.own === "1";
    if (d.mode) st.cycle = d.mode === "cycle";
    if (d.every) st.every = Math.max(2, Math.min(30, st.every + Number(d.every)));
    if (d.day) {
      const has = st.days.includes(d.day);
      if (!(has && st.days.length === 1)) st.days = [...(has ? st.days.replace(d.day, "") : st.days + d.day)].sort().join("");
    }
    if (d.preset) st.days = d.preset;
    if ("noend" in d) st.end = "";
    popTone(1, { vol: 0.06, soft: true });
    draw();
  });
  box.addEventListener("keydown", (ev) => { if (ev.key === "Enter") save(); });
}
