// Панель дел под ⏰ (решение 80, вариант В ревью docs/review/ревью-входящие-вопросы-привычек-2026-12-07.html, 07.12.2026).
// Щелчок по ⏰ во входящих открывает слева ручную левую панель (leftpanel.js, режим alarm, 270 px) с вкладками «Вчера N · Сегодня N»
// (первая — «Вчера», если там есть неразобранное). Внутри — то же, что было под ⏰: пришедшие напоминания (вопросы привычек,
// напоминания планов) и просроченные задачи (хвосты). Задачи со сроком сегодня сюда не кладутся (решение владельца: «как сейчас»).
// Ряд: значок вида (круг — привычка, квадрат — задача, круг с фиолетовой рамкой — план, кольцо — привычка ×N), название
// (переносится), время или срок. Щелчок по значку — сделано (прошлый план — «состоялся», будущий — «понятно», кольцо — +1), и на
// нераскрытом ряду. Щелчок по ряду раскрывает под ним [Перенести] [Пропустить] … [✕]: «Пропустить» везде (задаче — failed,
// плану — только здесь: у плана нет статуса «пропущен», решение 44), ✕ «Удалить» — у задач (deleted) и планов (cancelled).
// Отмеченный ряд остаётся с итогом и «↩». Перенос — выбор дня в облачке (movepick.js moveAsk, решение 46): вчерашнее — на
// сегодня, сегодняшнее — на завтра; перенесли вчерашнее на сегодня — во «Сегодня» встаёт копия.
// Рина молчит, пока панель открыта: ни поз, ни реплик на нажатия, облачко — только для выбора дня. Одна реплика при закрытии
// (✕, Esc, ⏰ ещё раз): alSummary — «Отлично, всё разобрано ✓» или «Разобрали N из M…» и строка «Перенесли N · Удалили N»;
// ничего не нажимали — молчит. Тихие закрытия (щелчок по задаче или плану, свёртка, панель привычки) — без реплики.
// Одна запись — много копий (каталог 01): раз в секунду, если поменялись данные виджета, ряды сверяются с базой — отмеченное
// с телефона показывает итог «с телефона» и считается разобранным; новые письма молча вливаются; полночь — «Сегодня» становится
// «Вчера», старое «Вчера» уходит (хвосты остаются). Отметки шлют seen / if_status / if_active — отказ сервера (409): ряд
// перечитан и показан, как сейчас; ошибка связи — красное «Не получилось», ряд открыт. Пока запрос в пути — ряд busy.
// Старый список в облачке (inbox.js openList, tails.js askTail) остаётся запасным путём: «Часы планов: выкл», Рина спит.
// Файл грузится последним из частей виджета (после tails.js): всё, что он зовёт, уже объявлено (renderer-backrefs.cjs —
// новых обратных нет); inbox.js, leftpanel.js, notices.js и habitparty.js зовут его только через крючки ibAlarmOpen / ibAlarmOn
// и поля шага панели (head, html, onClose).

const AL_TICK = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg>`;
const AL_MINUS = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 8h8"/></svg>`;
const AL_TIP = { h: "Сделано", n: "+1", t: "Сделано", p: "Состоялся", f: "Понятно" };
const AL_ORDER = { h: 0, n: 0, p: 1, f: 1, t: 2 };
const AL_HOLD_MS = 8000; // ряд, который мы только что тронули (копия переноса, «↩»), сверка не трогает, пока данные не догнали
const AL_RANGE_MS = 60_000; // вчерашние планы перечитываются не чаще раза в минуту

/** Открытая панель: { day, rows, tab: "y"|"t", focus, pick, ses, seenJson, seenV, open }. Ряд: { key, k: h|n|t|p|f, tab, day, id,
 *  title, when, need, count, seen, noticeIds, due, ev, res: null | { s, to, undo, prev, seen, ext }, undo (шаг ×N), busy, err,
 *  clone, hold }. res.s: done | skipped | failed | seen | nothad | deleted | moved; ext — отметили в другом месте. */
let al = null;
let alRangeAt = 0;

ibAlarmOpen = alOpen;
ibAlarmOn = () => Boolean(al);

/** ⏰: открыть панель дел (или закрыть открытую). false — нельзя (часы выключены, Рина спит): старый список в облачке. */
function alOpen() {
  if (al) {
    if (lp?.steps[0]?.alarm) lpClose({ user: true });
    return true; // ещё собирается — второй щелчок ничего не делает
  }
  if (cfg.clock === "off" || napping || !data) return false;
  if (collapsed) {
    // Как lpSummaryShow: развернуть ради панели, ✕ свернёт обратно.
    lpKeep = true;
    autoOpened = true;
    try { foldAnimated(false); } finally { autoOpened = false; lpKeep = false; }
    lpFoldBack = true;
  }
  // Облачко-вопрос (о привычке, хвосте) уходит молча: ответ будет в панели, «вижу-вижу» не нужно.
  const b = $("#bubble");
  if (b?.dataset?.ask) { b.dataset.ask = ""; hideBubble(); }
  maid.track?.("widget.inbox");
  const s = { day: data.day, rows: [], tab: "t", focus: null, pick: null, ses: null, seenJson: lastJson, seenV: daySyncSeen, open: false };
  al = s;
  rinaHush = true;
  alStart(s);
  return true;
}
async function alStart(s) {
  await alLoadY(true);
  if (al !== s) return;
  alBuild();
  alSesStart();
  s.tab = alOpenRows("y").length ? "y" : "t";
  s.open = true;
  const panel = { key: "alarm", mode: "alarm", alarm: true, title: "Напоминания", numbers: [], period: { from: data.day, to: data.day }, head: alHeadHtml, html: alPageHtml, onClose: alClosed };
  if (!lpOpen({ panel }, { manual: true })) {
    al = null;
    rinaHush = false;
  }
  drawInbox();
}
/** Вчерашние планы (их нет в /api/today) — в farPlans (clock.js loadRange); не чаще раза в минуту. Их стёрли (farPlans.clear()
 *  после любой правки плана — здесь или в clock.js) или наступила полночь — перечитать сразу: без них вчерашний план не сверить. */
async function alLoadY(force = false) {
  const y = ibPrevDay(data.day);
  if (!force && farPlans.has(y) && Date.now() - alRangeAt < AL_RANGE_MS) return false;
  try {
    await loadRange(y, y);
    alRangeAt = Date.now();
    return true;
  } catch {
    return false;
  }
}

/** Что у привычки за день сейчас: сегодня — data.habits, вчера — data.habits_yesterday (у сервера до решения 80 — habits[].yesterday). */
function alHabitDay(id, day) {
  if (!data) return null;
  if (day === data.day) {
    const h = (data.habits ?? []).find((x) => x.id === id);
    return h ? { title: h.title, need: habitNeed(h), count: habitCount(h), status: h.status ?? null, auto: false } : null;
  }
  if (day !== ibPrevDay(data.day)) return null;
  if (Array.isArray(data.habits_yesterday)) {
    const y = data.habits_yesterday.find((x) => x.id === id);
    return y ? { title: y.title, need: y.need > 1 ? y.need : 1, count: y.count ?? 0, status: y.status ?? null, auto: Boolean(y.auto) } : null;
  }
  const h = (data.habits ?? []).find((x) => x.id === id);
  if (!h?.yesterday) return null;
  return { title: h.title, need: 1, count: h.yesterday === "done" ? 1 : 0, status: h.yesterday === "none" ? null : h.yesterday, auto: false };
}
/** seen для /mark: что видно у дня (минус полуночи — { skipped, 0 }, как habits.ts seenOf). */
const alSeenOf = (h) => ({ status: h.status, count: h.status === "skipped" ? 0 : h.count });
/** Строка плана, как в напоминании («18:00–19:00 — X», «весь день — X») — inbox.js ibPlanSettled. */
const alLine = (e) => `${e.time ? `${e.time}${e.end_time ? `–${e.end_time}` : ""}` : "весь день"} — ${e.title}`;
const alTime = (n) => new Date(n.at ?? Date.now()).toTimeString().slice(0, 5);

/** Собрать ряды из того, что лежит под ⏰ (groupItems("alarm")). Повторный вызов только вливает новые ключи: ряды с итогом и
 *  тронутые не меняются; два вопроса одной привычки за день — один ряд (письма копятся в noticeIds). */
function alBuild() {
  const today = data.day, Y = ibPrevDay(today);
  const rows = al.rows;
  const byKey = new Map(rows.map((r) => [r.key, r]));
  // Письмо уже стоит в ряду: план отметили, удалили или перенесли — его письмо лежит в ящике до закрытия (alCommit), а
  // план по строке уже не найти; без этого встал бы второй ряд-призрак «p:n<id письма>».
  const known = new Set(rows.flatMap((r) => r.noticeIds));
  const add = (r, noticeId) => {
    const was = byKey.get(r.key);
    if (was) {
      if (noticeId != null && !was.noticeIds.includes(noticeId)) was.noticeIds.push(noticeId);
      return;
    }
    const row = { need: 1, count: 0, seen: null, noticeIds: noticeId != null ? [noticeId] : [], res: null, busy: false, err: false, ...r };
    rows.push(row);
    byKey.set(row.key, row);
    // Влилось, пока панель открыта (новое письмо): в итоге оно тоже «из M» (alSummary).
    if (al.ses && !row.res) al.ses.ids.push(row.key);
  };
  for (const it of groupItems("alarm")) {
    if (it.tail) {
      const t = it.tail;
      // Перенесли на сегодня, а после полуночи задача снова хвост — её открытая копия уже стоит.
      if (rows.some((r) => r.k === "t" && r.id === t.id && r.clone && !r.res)) continue;
      add({ key: `t:${t.id}`, k: "t", tab: "y", day: t.due_date, due: t.due_date, id: t.id, title: t.title, when: `срок ${tailWhen(t.due_date)}` });
      continue;
    }
    const n = it.notice;
    if (known.has(n.id)) continue;
    const hm = n.buttons?.map((b) => /^habit:(\d+):(\d{4}-\d{2}-\d{2}):/.exec(b.data ?? "")).find(Boolean);
    if (hm) {
      const id = Number(hm[1]), day = hm[2];
      if (day < Y || day > today) continue;
      const h = alHabitDay(id, day);
      if (!h) continue;
      const res = h.status && !h.auto ? { s: h.status, ext: true } : null;
      add({ key: `h:${id}:${day}`, k: h.need > 1 ? "n" : "h", tab: day === today ? "t" : "y", day, id, title: h.title, when: alTime(n), need: h.need, count: h.count, seen: alSeenOf(h), res }, n.id);
      continue;
    }
    const pk = ibPlanKey(n);
    const day = pk ? ibDay({ at: (n.at ?? Date.now()) + ibLeadMin(n.text) * 60000 }) : ibDay(n);
    if (day < Y) continue;
    if (pk && day < today && !farPlans.has(day)) continue; // вчерашние планы ещё не перечитаны (alLoadY) — ряд встанет следом
    const tab = day < today ? "y" : "t";
    const want = pk ? ibUnesc(pk) : "";
    const e = pk ? plansOf(day).find((x) => (!x.status || x.status === "active") && alLine(x) === want) : null;
    const title = e ? e.title : want ? want.split(" — ").slice(1).join(" — ") || want : ibLine(ibShown(n));
    add({
      key: e ? `p:${e.id}` : `p:n${n.id}`, k: tab === "y" || (e && minutesUntil(e) <= 0) ? "p" : "f", tab, day, id: e ? e.id : null,
      title, when: e ? e.time || "весь день" : want ? want.split(" — ")[0] : alTime(n), ev: e ?? null,
    }, n.id);
  }
  // Внутри вкладки: привычки, планы по времени, задачи по сроку; порядок постоянный (сортировка устойчивая).
  rows.sort((a, b) => (a.tab === b.tab ? 0 : a.tab === "y" ? -1 : 1) || AL_ORDER[a.k] - AL_ORDER[b.k]
    || (a.k === "t" ? String(a.due).localeCompare(String(b.due)) : String(a.ev?.time ?? a.when ?? "").localeCompare(String(b.ev?.time ?? b.when ?? ""))));
}
/** Неразобранные ряды (вкладки или все); открытая копия переноса тоже считается. */
function alOpenRows(tab) {
  return al ? al.rows.filter((r) => (!tab || r.tab === tab) && !r.res) : [];
}
/** Сессия — от открытия до закрытия: что было открыто, сколько нажатий, что перенесли и удалили. */
function alSesStart() {
  al.ses = { ids: alOpenRows().map((r) => r.key), acts: 0, mv: new Set(), del: new Set() };
}

// --- вид ---
function alHeadHtml() {
  if (!al) return `<div class="lp-head al-head"><button type="button" class="lp-btn lp-x" aria-label="Закрыть">${LP_ICON_X}</button></div>`;
  const tab = (k, t) => {
    const n = alOpenRows(k).length;
    return `<button type="button" role="tab" data-altab="${k}" aria-selected="${al.tab === k}" class="${al.tab === k ? "on" : ""}">${t} <i class="${n ? "" : "z"}">${n}</i></button>`;
  };
  return `<div class="lp-head al-head"><div class="al-tabs" role="tablist" aria-label="День">${tab("y", "Вчера")}${tab("t", "Сегодня")}</div>`
    + `<button type="button" class="lp-btn lp-x" title="Закрыть (Esc)" aria-label="Закрыть">${LP_ICON_X}</button></div>`;
}
function alPageHtml() {
  if (!al) return "";
  const rows = al.rows.filter((r) => r.tab === al.tab).map(alRowHtml).join("");
  return `<div class="al-list">${rows}${alOpenRows(al.tab).length ? "" : `<div class="lp-empty al-empty" role="status">Здесь всё разобрано</div>`}</div>`;
}
/** Итог ряда словами. */
function alResText(r) {
  const { s, ext, to } = r.res;
  if (ext) return s === "moved" ? "перенесено" : s === "deleted" ? "удалено" : s === "skipped" || s === "failed" ? "пропуск" : "с телефона";
  if (s === "done") return r.k === "p" ? "состоялся" : "сделано";
  if (s === "seen") return "понятно";
  if (s === "deleted") return "удалено";
  if (s === "moved") return `→ ${moveWord(to)}`;
  return "пропуск";
}
function alRowHtml(r) {
  const s = r.res?.s;
  const on = !s && al.focus === r.key;
  const title = esc(r.title);
  let ki;
  if (s) {
    const st = s === "done" ? "al-d" : s === "seen" ? "al-s" : "al-x";
    ki = `<span class="al-ki al-${r.k} ${st}" aria-hidden="true">${s === "done" || s === "seen" ? AL_TICK : s === "moved" ? "" : AL_MINUS}</span>`;
  } else {
    const tip = r.id == null ? "Понятно" : AL_TIP[r.k];
    ki = `<button type="button" class="al-ki al-${r.k}" data-al="mark" title="${tip}" aria-label="${tip}: ${title}"${r.busy ? " disabled" : ""}>${r.k === "n" ? habitRing(r.count, r.need) : ""}</button>`;
  }
  const clone = r.res?.s === "moved" ? al.rows.find((x) => x.clone === r.key) : null;
  const canUndo = s && !r.res.ext && !(clone && clone.res);
  const undoTip = s === "deleted" ? "Вернуть" : s === "moved" ? "Отменить перенос" : "Снять отметку";
  const right = s
    ? `<span class="al-rs${s === "done" || (r.res.ext && s !== "moved" && s !== "deleted" && s !== "skipped" && s !== "failed") ? " al-d" : ""}">${esc(alResText(r))}</span>`
      + (canUndo ? `<button type="button" class="al-un" data-al="undo" title="${undoTip}" aria-label="${undoTip}: ${title}">↩</button>` : "")
    : `<span class="al-wh">${esc(r.k === "n" ? `${r.count} из ${r.need}` : r.when ?? "")}</span>`
      + (r.k === "n" && r.undo ? `<button type="button" class="al-un" data-al="undo" title="Снять последнюю отметку" aria-label="Снять последнюю отметку: ${title}">↩</button>` : "");
  let btns = "";
  if (on && al.pick === r.key) btns = `<div class="al-btns"><span class="al-pick">День выбирается в облачке →</span></div>`;
  else if (on) {
    const b = (act, text) => `<button type="button" class="al-lb" data-al="${act}">${text}</button>`;
    const del = (w) => `<button type="button" class="al-lb al-del" data-al="del" title="Удалить ${w}" aria-label="Удалить ${w}: ${title}">✕</button>`;
    const inner = r.k === "h" ? b("skip", "Пропустить")
      : r.k === "n" ? (r.count > 0 ? b("minus", "−1") : b("skip", "Пропустить"))
      : r.k === "t" ? b("move", "Перенести") + b("skip", "Пропустить") + del("задачу")
      : r.id == null ? ""
      : r.k === "p" ? b("move", "Перенести") + b("skip", "Пропустить") + del("план")
      : b("move", "Перенести") + del("план");
    if (inner) btns = `<div class="al-btns">${inner}</div>`;
  }
  const err = r.err ? `<div class="al-err" role="alert">Не получилось</div>` : "";
  return `<div class="al-row${on ? " on" : ""}${s ? " res" : ""}${r.busy ? " busy" : ""}" data-alrow="${esc(r.key)}"><div class="al-top">${ki}<span class="al-nm">${title}</span>${right}</div>${btns}${err}</div>`;
}
function alRedraw() {
  if (lp?.steps[0]?.alarm && !lp.folded) lpDraw(0);
}

// --- действия ---
/** Отказ сервера «уже поменяли в другом месте» (409) — не ошибка связи: перечитать и показать, как сейчас. Статус через IPC
 *  не доходит — узнаём по словам сервера. */
const alStale = (e) => e?.status === 409 || /в другом месте|Нечего отменять|уже (стал|удал|отмечен|убран|заверш)|больше нет|ещё не началась/.test(errText(e));
/** Нажатие в ряду: запрос (§4 плана решения 80), итог в ряд, без облачка и позы Рины. */
async function alAct(row, act) {
  if (!al || !row || row.busy) return;
  if (act === "move") return alMove(row);
  const s = al;
  row.busy = true;
  row.err = false;
  alRedraw();
  try {
    await alDo(row, act);
    // Записано — другие копии узнают сразу, даже если панель уже закрыли, пока запрос был в пути.
    maid.changed?.();
    load();
    if (al !== s) return;
    s.ses.acts++;
    row.hold = Date.now() + AL_HOLD_MS;
  } catch (e) {
    if (al !== s) return;
    if (alStale(e)) {
      row.hold = 0;
      await load();
      row.busy = false;
      // «↩» отказан — свой итог устарел: ряд показывает то, что в базе сейчас (иначе висели бы старый итог и «↩»).
      if (act === "undo") { row.res = null; row.undo = null; }
      alSyncRow(row);
    } else {
      play("oops");
      row.err = true;
    }
  } finally {
    row.busy = false;
    alRedraw();
  }
}
/** Сам запрос по виду ряда. Бросает ошибку — alAct решит: 409 или «Не получилось». */
async function alDo(row, act) {
  const ses = al.ses;
  if (act === "undo") {
    await alUndo(row);
    ses.mv.delete(row.key); // только после удачной «↩»: не вышло — перенос и удаление остаются в базе и в итоге
    ses.del.delete(row.key);
    return;
  }
  if (row.k === "h" || row.k === "n") {
    const step = row.k === "n" && (act === "mark" || act === "minus");
    const body = step ? { day: row.day, step: act === "minus" ? -1 : 1, seen: row.seen }
      : { day: row.day, status: act === "skip" ? "skipped" : "done", seen: row.seen };
    const r = await habitPost(row.id, "mark", body);
    const seen = { status: r?.status ?? null, count: r?.count ?? 0 };
    row.seen = seen;
    if (Number.isInteger(r?.count)) row.count = r.count;
    const full = seen.status === "done";
    if (full) { popTone(2); xpGain(null, "habit"); xpSent(); } else popTone(act === "mark" ? 1 : -3, { vol: 0.15, soft: true });
    if (row.k === "n" && !full && seen.status !== "skipped") return void (row.undo = r?.undo ? { undo: r.undo, seen } : null);
    row.undo = null;
    row.res = { s: seen.status ?? "done", undo: r?.undo ?? null, seen };
    return;
  }
  if (row.k === "t") {
    const status = act === "mark" ? "done" : act === "skip" ? "failed" : "deleted";
    const r = await maid.api("POST", `/api/tasks/${row.id}`, { status, if_status: "open" });
    if (status === "done") { popTone(3); xpGain(null, "task"); xpSent(); } else popTone(-5, { vol: 0.2, soft: true });
    row.res = { s: status, undo: r?.undo ?? null };
    if (status === "deleted") ses.del.add(row.key);
    return;
  }
  // План. Значок будущего («понятно»), «Пропустить» и план, которого нет в данных, — только здесь, без запроса.
  if (row.id == null || (act === "mark" && row.k === "f")) return void (row.res = { s: "seen" });
  if (act === "skip") return void (row.res = { s: "nothad" });
  const status = act === "mark" ? "done" : "cancelled";
  const r = await maid.api("POST", `/api/events/${row.id}`, { status, if_active: true });
  popTone(status === "done" ? 2 : -5, { vol: 0.2, soft: true });
  row.res = { s: status === "done" ? "done" : "deleted", undo: r?.undo ?? null };
  if (status === "cancelled") ses.del.add(row.key);
  farPlans.clear();
}
/** «↩»: вернуть, как было до нажатия в панели (сервер сверяет, что с тех пор не трогали в другом месте). */
async function alUndo(row) {
  const res = row.res;
  if (row.k === "h" || row.k === "n") {
    const u = res?.undo ? { undo: res.undo, seen: res.seen } : row.undo;
    if (!u) return void (row.res = null);
    const r = await habitPost(row.id, "restore", { day: row.day, undo: u.undo, seen: u.seen });
    if (res?.s === "done" && r?.status !== "done") { xpTake("habit"); xpSent(); }
    popTone(-3, { vol: 0.15, soft: true });
    row.seen = { status: r?.status ?? null, count: r?.count ?? 0 };
    if (Number.isInteger(r?.count)) row.count = r.count;
    row.res = null;
    row.undo = null;
    return;
  }
  if (!res) return;
  const clone = al.rows.find((x) => x.clone === row.key);
  // Перенесённое всё ещё там, куда его перенесли, — вернуть; нет — его поменяли где-то ещё (409, ряд перечитан). Данные могли
  // не успеть догнать сам перенос — один раз перечитать, прежде чем отказать.
  const stale = () => Object.assign(new Error("уже изменили в другом месте"), { status: 409 });
  const still = async (here) => {
    if (here()) return;
    await load();
    if (!here()) throw stale();
  };
  if (row.k === "t") {
    if (res.s === "moved") {
      await still(() => (data.tasks ?? []).some((t) => t.id === row.id && t.due_date === res.to));
      await maid.api("POST", `/api/tasks/${row.id}`, { due_date: res.prev, if_status: "open" });
    } else {
      await maid.api("POST", `/api/tasks/${row.id}`, { status: "open", if_status: res.s });
      if (res.s === "done") { xpTake("task"); xpSent(); }
    }
  } else if (res.undo) {
    if (res.s === "moved") {
      // План на том дне и в то время, куда его перенесли (у /api/undo своей сверки даты нет — вернул бы и правку телефона).
      const here = () => plansOf(res.to).some((e) => e.id === row.id && (!e.status || e.status === "active") && (e.time ?? null) === (res.at ?? null));
      if (!here() && !farPlans.has(res.to)) await loadRange(res.to, res.to).catch(() => {});
      await still(here);
    }
    await maid.api("POST", "/api/undo", { messageId: res.undo });
    farPlans.clear();
  }
  popTone(-3, { vol: 0.15, soft: true });
  if (clone) al.rows = al.rows.filter((x) => x !== clone);
  row.res = null;
}

/** «Перенести»: выбор дня в облачке (решение 46); вчерашнее — на сегодня, сегодняшнее — на завтра. Пока выбирается — в ряду
 *  «День выбирается в облачке →»; «← Назад» — облачко уходит. */
function alMove(row) {
  if (row.id == null) return;
  al.pick = row.key;
  al.focus = row.key;
  alRedraw();
  moveAsk({
    title: row.title, label: "Перенос", from: row.k === "t" ? row.due : row.day, day: row.tab === "y" ? data.day : dayAfter(data.day, 1),
    time: row.k === "t" || !row.ev?.time ? undefined : row.ev.time, mood: null,
    back: () => {
      hideBubble();
      if (!al) return;
      al.pick = null;
      alRedraw();
    },
    go: (day, time) => alMoveGo(row, day, time),
  });
}
/** Тело переноса плана: конец сдвигается вместе с началом (длительность та же), как movepick.js planMoveTo. */
function alMoveBody(e, day, time) {
  if (!time) return { date: day, if_active: true };
  const was = minutesOf(e?.time), end0 = minutesOf(e?.end_time);
  const len = was !== null && end0 !== null && end0 > was ? end0 - was : 0;
  const end = len && minutesOf(time) + len < 24 * 60 ? hhmm(minutesOf(time) + len) : null;
  return { date: day, time, ...(end ? { end_time: end } : {}), if_active: true };
}
async function alMoveGo(row, day, time) {
  hideBubble();
  if (!al || row.busy) return;
  const s = al;
  s.pick = null;
  row.busy = true;
  row.err = false;
  alRedraw();
  try {
    const r = row.k === "t"
      ? await maid.api("POST", `/api/tasks/${row.id}`, { due_date: day, if_status: "open" })
      : await maid.api("POST", `/api/events/${row.id}`, alMoveBody(row.ev, day, time));
    farPlans.clear();
    maid.changed?.();
    load();
    if (al !== s) return;
    popTone(2);
    row.res = { s: "moved", to: day, at: row.k === "t" ? null : time ?? row.ev?.time ?? null, undo: r?.undo ?? null, prev: row.k === "t" ? row.due : row.day };
    s.ses.acts++;
    s.ses.mv.add(row.key);
    row.hold = Date.now() + AL_HOLD_MS;
    // Вчерашнее — на сегодня: ряд во «Вчера» остаётся с «→ сегодня ↩», копия — во «Сегодня».
    if (row.tab === "y" && day === data.day) {
      const ev = row.ev ? { ...row.ev, date_iso: day, time: time ?? row.ev.time } : null;
      s.rows.push({
        ...row, key: `${row.key}>`, tab: "t", k: row.k === "t" ? "t" : "f", day, due: row.k === "t" ? day : row.due, ev,
        when: row.k === "t" ? "срок сегодня" : ev?.time || "весь день", res: null, busy: false, err: false, clone: row.key, noticeIds: [], hold: Date.now() + AL_HOLD_MS,
      });
    }
  } catch (e) {
    if (al !== s) return;
    if (alStale(e)) {
      row.hold = 0;
      await load();
      row.busy = false;
      alSyncRow(row);
    } else {
      play("oops");
      row.err = true;
    }
  } finally {
    row.busy = false;
    alRedraw();
  }
}

// --- сверка с базой ---
/** Ряд по свежим данным: отметили, удалили, перенесли где-то ещё — итог с пометкой ext («с телефона»), без реплики. */
function alSyncRow(row) {
  if (row.res || row.busy) return;
  if (row.k === "h" || row.k === "n") {
    const h = alHabitDay(row.id, row.day);
    if (!h) return void (row.res = { s: "deleted", ext: true });
    row.count = h.count;
    row.need = h.need;
    row.seen = alSeenOf(h);
    if (h.status && !h.auto) row.res = { s: h.status, ext: true };
    return;
  }
  if (row.k === "t") {
    const t = (data.tasks ?? []).find((x) => x.id === row.id);
    if (!t) row.res = { s: (data.done_today ?? []).some((x) => x.id === row.id) ? "done" : "seen", ext: true };
    else if (t.due_date !== row.due) row.res = { s: "moved", to: t.due_date, ext: true };
    return;
  }
  if (row.id == null) return;
  // Вчерашних планов в /api/today нет: пока их не перечитали (alLoadY), «плана нет» не значит «убрали где-то ещё».
  if (row.day < data.day && !farPlans.has(row.day)) return;
  if (!plansOf(row.day).some((e) => e.id === row.id && (!e.status || e.status === "active"))) row.res = { s: "seen", ext: true };
}
/** Полночь: «Сегодня» становится «Вчера», старое «Вчера» уходит (хвосты остаются — они по-прежнему хвосты). */
function alMidnight() {
  const Y = ibPrevDay(data.day);
  const gone = new Set(al.rows.filter((r) => r.k !== "t" && r.day < Y).map((r) => r.key));
  al.rows = al.rows.filter((r) => !gone.has(r.key));
  al.ses.ids = al.ses.ids.filter((k) => !gone.has(k));
  for (const r of al.rows) {
    if (r.tab === "t") r.tab = "y";
    if (r.k === "f") r.k = "p";
    if (r.k === "t" && !r.res && r.due < data.day) r.when = `срок ${tailWhen(r.due)}`;
  }
  if (al.focus && gone.has(al.focus)) al.focus = null;
  al.tab = "y"; // «Сегодня» уехала во «Вчера» — вместе с ней
  al.day = data.day;
  alRangeAt = 0;
}
/** Данные виджета поменялись: полночь, сверка рядов, новые письма — в панель. */
function alRefresh() {
  if (!al?.open || !data) return;
  if (data.day !== al.day) alMidnight();
  const now = Date.now();
  for (const r of al.rows) if (!(r.hold > now)) alSyncRow(r);
  alBuild();
  alRedraw();
  drawInbox();
}
// Раз в секунду: снимок дня (lastJson) или версия данных (daySyncSeen) сменились — сверить (как habitside.js). Вчерашние планы
// перечитываются не чаще раза в минуту.
setInterval(() => {
  if (!al?.open || !lp?.steps[0]?.alarm || !data) return;
  // Облачко выбора дня закрыли не кнопкой (✕, щелчок мимо) — ряд снова живой.
  if (al.pick && $("#bubble").classList.contains("hidden")) {
    al.pick = null;
    alRedraw();
  }
  if (lastJson === al.seenJson && daySyncSeen === al.seenV) return;
  al.seenJson = lastJson;
  al.seenV = daySyncSeen;
  alRefresh();
  const s = al;
  alLoadY().then((fresh) => { if (fresh && al === s) alRefresh(); });
}, 1000);

// --- закрытие ---
/** Одна реплика за открытие (решение 80): всё разобрано — «Отлично, всё разобрано ✓»; иначе «Разобрали N из M…» (если N > 0);
 *  строка «Перенесли N · Удалили N» — только ненулевые части. Ничего не нажимали или ничего не вышло — null (молчит).
 *  Перенос на сегодня оставляет открытую копию — она в остатке. */
function alSummary(ses, rows) {
  if (!ses) return null;
  const M = ses.ids.length;
  const left = rows.filter((r) => !r.res).length;
  const N = Math.max(0, M - left);
  const facts = [ses.mv.size ? `Перенесли ${ses.mv.size}` : "", ses.del.size ? `Удалили ${ses.del.size}` : ""].filter(Boolean).join(" · ");
  if (!ses.acts || (!N && !facts)) return null;
  const head = !left ? line("alarmAllDone") : N ? line("alarmLeft", { n: N, m: M }) : "";
  return [head, facts].filter(Boolean).join("\n");
}
/** Разобранные письма — прочитаны (у плана «понятно» и «Пропустить» сервер не знает; остальное inboxTidy уберёт и сам). */
function alCommit(s) {
  for (const r of s.rows) if (r.res) for (const id of r.noticeIds) inboxRead(id);
}
/** Шаг панели закрылся (lpClose, вытеснение панелью привычки): user — ✕, Esc, ⏰ ещё раз — единственная реплика; quiet — молча. */
function alClosed({ user = false } = {}) {
  if (!al) return;
  const s = al;
  al = null;
  rinaHush = false;
  if (s.pick) hideBubble();
  alCommit(s);
  const txt = alSummary(s.ses, s.rows);
  drawInbox();
  if (s.ses?.acts) load(); // салют привычек ждал закрытия (habitparty.js hpAfterRender)
  if (!user || !txt) return;
  const sayIt = () => say(txt, { mood: null, ms: 6000, stay: collapsed });
  // Развернули ради панели (alOpen): lpClose следом свернёт виджет, а свёртка прячет облачко (fold.js foldAnimated) — итог
  // говорится после неё, над свёрнутой карточкой.
  if (lpFoldBack && !collapsed) setTimeout(() => { if (!al) sayIt(); }, 1150);
  else sayIt();
}

// Щелчки в панели: вкладки, значок и кнопки ряда, раскрыть ряд (leftpanel.js ловит ✕ и «руками»).
$("#modePanel").addEventListener("click", (e) => {
  if (!al || !lp?.steps[0]?.alarm || lp.folded) return;
  const tab = e.target.closest("[data-altab]");
  if (tab) {
    al.tab = tab.dataset.altab === "y" ? "y" : "t";
    al.focus = null;
    return alRedraw();
  }
  const el = e.target.closest("[data-alrow]");
  const row = el && al.rows.find((r) => r.key === el.dataset.alrow);
  if (!row) return;
  const b = e.target.closest("[data-al]");
  if (b) return b.disabled ? undefined : alAct(row, b.dataset.al);
  if (row.res || row.busy || al.pick) return;
  al.focus = al.focus === row.key ? null : row.key;
  alRedraw();
});
