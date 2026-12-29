// Панель дел под ⏰ (решение 80, вариант В ревью docs/review/ревью-входящие-вопросы-привычек-2026-12-07.html, 07.12.2026).
// Щелчок по ⏰ во входящих открывает ручную панель (leftpanel.js, режим alarm) слева от виджета или под свёрнутой карточкой
// с вкладками «Вчера N · Сегодня N»
// (первая — «Вчера», если там есть неразобранное). Внутри — то же, что было под ⏰: пришедшие напоминания (вопросы привычек,
// напоминания планов), недобранные вчера повторы ×N и просроченные задачи (хвосты). Задачи со сроком сегодня сюда не кладутся.
// Ряд (решения 98 и 99) — слева время, срок, счёт или итог. Справа название и значок (круг — привычка, квадрат — задача, круг с фиолетовой
// рамкой — план, кольцо — привычка ×N). Щелчок по значку — сделано (прошлый план — «состоялся», будущий — «понятно», кольцо — +1),
// и на нераскрытом ряду. Щелчок по ряду раскрывает под ним справа [Перенести] [Пропустить] [✕]. «Пропустить» везде (задаче — failed,
// плану — только здесь: у плана нет статуса «пропущен», решение 44), ✕ «Удалить» — у задач (deleted) и планов (cancelled).
// Раскрытие ведёт разбор сверху вниз (решение 82): панель и вкладка открываются с раскрытым первым неразобранным рядом; ряд
// разобрали (здесь или с телефона) — раскрыт следующий неразобранный ниже, нет ниже — первый сверху (alFocusFrom, alFocusHeal,
// alFocusAfter). Свернули щелчком (shut) — само не раскрывается, пока ряд не разобран своим нажатием или не сменили вкладку;
// вкладка помнит свой ряд (kept). На вкладке было нечего разбирать и появился ряд (новое письмо, полночь) — раскрыт первый.
// Внизу справа — тихая «Прочитать все» (решения 83 и 97; на вкладке два и больше неразобранных ряда, день переноса не выбирается):
// неразобранные ряды открытой вкладки уходят из панели, в базе ничего не отмечается — письма гаснут, хвост скрыт до смены срока
// (inbox.js ibForget, ibHidden), число у ⏰ падает. Через 3 с (AL_SWEEP_MS) панель закроется с репликой Рины, если не нажали
// «↩ Вернуть», не сменили вкладку и не пришло новое дело (alSweep, alSweepBack).
// Убранное в итоге закрытия разобранным не считается, пока его не отметили, не удалили или не перенесли в другом месте
// (alGoneSync — сверка убранного, как у рядов); за 3 с ряд отметили в другом месте — возвращается уже с итогом.
// Отмеченный ряд остаётся с итогом и «↩». Перенос — выбор дня в облачке (movepick.js moveAsk, решение 46): вчерашнее — на
// сегодня, сегодняшнее — на завтра. Один перенос — один итог «→ сегодня ↩» в исходной вкладке (решение 120).
// Рина молчит, пока панель открыта: ни поз, ни реплик на нажатия, облачко — только для выбора дня. Одна реплика при закрытии
// (✕, Esc, ⏰ ещё раз, а также сама, когда всё разобрано — через AL_DONE_MS, alDoneCheck): alSummary — «Отлично, всё разобрано ✓» или «Разобрали N из M…» и строка «Перенесли N · Удалили N»;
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
const AL_TIP = { h: "Сделано", n: "Добавить одну отметку", t: "Сделано", p: "Состоялся", f: "Понятно" };
const AL_ORDER = { h: 0, n: 0, p: 1, f: 1, t: 2 };
const AL_HOLD_MS = 8000; // после «↩» или шага ×N даём снимку дня догнать ответ на нажатие
const AL_RANGE_MS = 60_000; // срок кэша вчерашних планов, если не изменилась версия данных
const AL_DONE_MS = 2000; // время на «↩» после последней отметки и полный оборот кольца у ✕
const AL_SWEEP_MS = 3000; // «Прочитать все» в ⏰ даёт три секунды на «↩ Вернуть»

/** Открытая панель: { day, rows, tab: "y"|"t", focus, shut (раскрытый ряд свернули щелчком), kept: { y, t } (раскрытый ряд
 *  вкладки, с которой ушли), pick, ses, seenJson, seenV, open, swept (данные для отмены «Прочитать все»:
 *  { tab, rows, order, notes, mail, hidden, focus, shut, timer }) }. Ряд: { key, k: h|n|t|p|f, tab, day, id,
 *  title, when, need, count, seen, noticeIds, due, ev, res: null | { s, to, undo, prev, seen, ext }, undo (шаг ×N), busy, err,
 *  letter, hold }. res.s: done | skipped | failed | seen | nothad | deleted | moved | covered; ext — учтено при сверке. */
let al = null;
// Скрываем ввод сразу по щелчку, ещё до загрузки вчерашних дел в alStart.
function alSetSession(session) {
  al = session;
  rinaHush = Boolean(session);
  $("#stage").classList.toggle("alarm-open", Boolean(session));
}
let alRangeAt = 0;

ibAlarmOpen = alOpen;
ibAlarmOn = () => Boolean(al);
ibAlarmAdded = alRefresh; // письмо может прийти и без изменения снимка дня

/** ⏰: открыть панель дел (или закрыть открытую). false — нельзя (часы выключены, Рина спит): старый список в облачке. */
function alOpen() {
  if (al) {
    if (lp?.steps[0]?.alarm) lpClose({ user: true });
    return true; // ещё собирается — второй щелчок ничего не делает
  }
  if (cfg.clock === "off" || !data) return false;
  if (ubOn()) return true; // идёт уборка списка (решение 87): ⏰ не открывается (нажатие пропадает), старого списка в облачке тоже нет
  // Облачко-вопрос (о привычке, хвосте, письмо группы привычек — dataset.hg, groupask.js) уходит молча: ответ будет в панели,
  // «вижу-вижу» не нужно. Письмо группы остаётся в ящике и встаёт в панель рядами.
  const b = $("#bubble");
  if (b?.dataset?.ask || (b?.dataset?.hg != null && !b.classList.contains("hidden"))) { b.dataset.ask = ""; hideBubble(); }
  maid.track?.("widget.inbox");
  const s = { day: data.day, rows: [], tab: "t", focus: null, shut: false, kept: {}, pick: null, ses: null, swept: null, seenJson: lastJson, seenV: daySyncSeen, open: false };
  alSetSession(s);
  alStart(s);
  return true;
}
async function alStart(s) {
  await alLoadY(true);
  if (al !== s) return;
  alBuild();
  alSesStart();
  s.tab = alOpenRows("y").length ? "y" : "t";
  s.focus = alFocusFrom(null);
  s.open = true;
  s.had = alOpenRows().length > 0;
  const panel = { key: "alarm", mode: "alarm", alarm: true, title: "Напоминания", numbers: [], period: { from: data.day, to: data.day }, head: alHeadHtml, html: alPageHtml, onClose: alClosed };
  if (!lpOpen({ panel }, { manual: true })) {
    alSetSession(null);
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
      if (r.repeat && r.repeat !== was.repeat) {
        // Следующий час наступил при ещё открытой панели.
        Object.assign(was, r, { res: null, undo: null, hold: 0 });
      }
      if (!r.letter) was.letter = null; // отдельный вопрос не зависит от зачёта группы
      if (noticeId != null && !was.noticeIds.includes(noticeId)) was.noticeIds.push(noticeId);
      return;
    }
    const row = { need: 1, count: 0, seen: null, noticeIds: noticeId != null ? [noticeId] : [], res: null, busy: false, err: false, ...r };
    rows.push(row);
    byKey.set(row.key, row);
    // Влилось, пока панель открыта (новое письмо): в итоге оно тоже «из M» (alSummary).
    // Ряд, скрытый кнопкой «Прочитать все», пришёл заново (новое письмо о том же) — он снова в панели и в «из M» один раз.
    if (al.ses && !row.res) {
      if (al.swept) al.swept.close = false; // новый вопрос во время отсчёта
      al.ses.gone.delete(row.key);
      if (!al.ses.ids.includes(row.key)) al.ses.ids.push(row.key);
    }
  };
  for (const it of groupItems("alarm")) {
    if (it.partial) {
      const { id, title, need, count, status } = it.partial;
      add({ key: it.key, k: "n", tab: "y", day: it.day, id, title, need, count, seen: { status: status ?? null, count }, letter: it.letter });
      continue;
    }
    if (it.tail) {
      const t = it.tail;
      add({ key: `t:${t.id}`, k: "t", tab: "y", day: t.due_date, due: t.due_date, id: t.id, title: t.title, when: `срок ${tailWhen(t.due_date)}` });
      continue;
    }
    const n = it.notice;
    if (known.has(n.id)) continue;
    // На открытии нужны только вопросы. Итоги и «↩» сохраняем для уже показанных рядов.
    if (ibSettled(n) || ibPlanSettled(n)) { inboxRead(n.id); continue; }
    // Письмо группы привычек (кнопки hgroup:…) — по ряду на каждую привычку, о которой оно спрашивает: отмечают по одной,
    // письмо уходит, когда разобраны все его ряды или группа отвечена по своему правилу (alCommit, ibSettled).
    const gl = n.buttons?.some((b) => /^hgroup:/.test(b.data ?? "")) ? hgLetterOf(n) : null;
    if (gl) {
      if (gl.day < Y || gl.day > today) continue;
      for (const id of gl.ids) {
        const h = alHabitDay(id, gl.day);
        if (!h || ibHabitSettled(id, gl.day, gl.gid)) continue;
        add({ key: `h:${id}:${gl.day}`, k: h.need > 1 ? "n" : "h", tab: gl.day === today ? "t" : "y", day: gl.day, id, title: h.title, when: alTime(n), need: h.need, count: h.count, seen: alSeenOf(h), letter: gl }, n.id);
      }
      continue;
    }
    const hm = n.buttons?.map((b) => /^habit:(\d+):(\d{4}-\d{2}-\d{2}):/.exec(b.data ?? "")).find(Boolean);
    if (hm) {
      const id = Number(hm[1]), day = hm[2];
      if (day < Y || day > today) continue;
      const h = alHabitDay(id, day);
      if (!h) continue;
      add({ key: `h:${id}:${day}`, k: h.need > 1 ? "n" : "h", tab: day === today ? "t" : "y", day, id, title: h.title, when: alTime(n), need: h.need, count: h.count, seen: alSeenOf(h), repeat: day === today ? ibRepeat(n) : 0 }, n.id);
      continue;
    }
    const pk = ibPlanKey(n);
    const day = ibItemDay(n);
    if (day < Y) continue;
    if (pk && day < today && !farPlans.has(day)) continue; // вчерашние планы ещё не перечитаны (alLoadY) — ряд встанет следом
    const tab = day < today ? "y" : "t";
    const want = pk ? ibUnesc(pk) : "";
    const e = pk ? plansOf(day).find((x) => (n.eventId == null || n.eventId === x.id)
      && (!x.status || x.status === "active") && alLine(x) === want) : null;
    // За вчера ibPlanSettled не отвечает. После загрузки дня убираем устаревшее напоминание.
    if (pk && day < today && !e) { inboxRead(n.id); continue; }
    const title = e ? e.title : want ? want.split(" — ").slice(1).join(" — ") || want : ibLine(ibShown(n));
    add({
      key: e ? `p:${e.id}` : `p:n${n.id}`, k: tab === "y" || (e && minutesUntil(e) <= 0) ? "p" : "f", tab, day, id: e ? e.id : null,
      title, when: e ? e.time || "весь день" : want ? want.split(" — ")[0] : alTime(n), ev: e ?? null,
    }, n.id);
  }
  alSort();
}
/** Внутри вкладки: привычки, планы по времени, задачи по сроку; порядок постоянный (сортировка устойчивая). */
function alSort() {
  al.rows.sort((a, b) => (a.tab === b.tab ? 0 : a.tab === "y" ? -1 : 1) || AL_ORDER[a.k] - AL_ORDER[b.k]
    || (a.k === "t" ? String(a.due).localeCompare(String(b.due)) : String(a.ev?.time ?? a.when ?? "").localeCompare(String(b.ev?.time ?? b.when ?? ""))));
}
/** Неразобранные ряды вкладки или всей панели. */
function alOpenRows(tab) {
  return al ? al.rows.filter((r) => (!tab || r.tab === tab) && !r.res) : [];
}
/** Какой ряд открытой вкладки раскрыть, если раскрытым был key (решение 82): он сам, пока не разобран; разобран — следующий
 *  неразобранный ниже, нет ниже — первый сверху; такого ряда на вкладке нет (или key пуст) — первый неразобранный. null — некого. */
function alFocusFrom(key) {
  const list = al.rows.filter((r) => r.tab === al.tab);
  const i = list.findIndex((r) => r.key === key);
  if (i >= 0 && !list[i].res) return key;
  return (list.slice(i + 1).find((r) => !r.res) ?? list.find((r) => !r.res))?.key ?? null;
}
/** В облачке выбирают день переноса ряда открытой вкладки (выбор, начатый на другой вкладке, эту не держит). */
function alPicking() {
  return Boolean(al.pick) && al.rows.some((r) => r.key === al.pick && r.tab === al.tab);
}
/** Раскрытый ряд разобрали (здесь или в другом месте) или он ушёл — раскрытие переходит дальше. Ничего не раскрыто (свернули
 *  щелчком, всё разобрано) — так и остаётся; пока в облачке выбирают день переноса ряда открытой вкладки — ничего не двигается. */
function alFocusHeal() {
  if (al.focus == null || alPicking()) return;
  al.focus = alFocusFrom(al.focus);
}
/** Ряд разобран этим нажатием (alAct, alMoveGo зовут только тогда): свёртка щелчком снята; другого раскрытого неразобранного
 *  нет (значок на нераскрытом ряду после свёртки) — раскрытие идёт от него; раскрыт другой неразобранный — остаётся как есть.
 *  Пока запрос был в пути, ушли на другую вкладку — её раскрытие и свёртка не трогаются. */
function alFocusAfter(row) {
  if (row.res && row.tab === al.tab) {
    al.shut = false;
    if (!alOpenRows(al.tab).some((r) => r.key === al.focus)) al.focus = row.key;
    alFocusHeal();
    alSweptKeep();
    return;
  }
  alFocusHeal();
}
/** Сессия — от открытия до закрытия: что было открыто, сколько нажатий, что перенесли и удалили; gone — что убрали «Убрать
 *  все» и не вернули (ключ → { tab, k, day, row }): в итоге оно не разобрано, пока сверка (alGoneSync) не увидит, что его
 *  отметили, удалили или перенесли в другом месте. */
function alSesStart() {
  al.ses = { ids: alOpenRows().map((r) => r.key), acts: 0, mv: new Set(), del: new Set(), gone: new Map() };
}

// --- «Прочитать все» (решения 83 и 97) ---
/** Кнопка «Прочитать все» скрывает неразобранные ряды открытой вкладки, кроме занятых запросом. */
function alSweepRows() {
  return alOpenRows(al.tab).filter((r) => !r.busy);
}
/** Кнопка видна: на открытой вкладке два и больше неразобранных ряда (один проще нажать), день переноса ряда этой вкладки
 *  не выбирается и ещё не начался отсчёт для возврата. */
function alSweepOn() {
  return alOpenRows(al.tab).length >= 2 && alSweepRows().length > 0 && !alPicking() && al.swept?.tab !== al.tab;
}
/** Отмена «Прочитать все» недоступна через 3 с, после чтения другой вкладки, в полночь и при закрытии панели. */
function alSweepEnd() {
  if (!al?.swept) return;
  clearTimeout(al.swept.timer);
  al.swept = null;
}
/** «Прочитать все»: неразобранные ряды открытой вкладки уходят из панели, в базе ничего не отмечается. Их письма уходят из ящика,
 *  хвост скрыт до смены срока — как «Прочитать все» старого списка (inbox.js ibForget): убранное не всплывёт ни здесь, ни в
 *  запасном списке, число у ⏰ падает.
 *  Ряды с итогом остаются. За AL_SWEEP_MS до закрытия можно нажать «↩ Вернуть». */
function alSweep() {
  if (!al?.open || !alSweepOn()) return;
  alSweepEnd();
  const rows = alSweepRows();
  const gone = new Set(rows);
  const ids = new Set(rows.flatMap((r) => r.noticeIds));
  const sw = {
    tab: al.tab, rows, order: al.rows.map((r) => r.key), notes: inbox.filter((n) => ids.has(n.id)), mail: inbox.map((n) => n.id), hidden: [],
    focus: al.focus, shut: al.shut, timer: 0, start: Date.now(), close: true,
    pageHeight: $("#modePanel .lp-page")?.offsetHeight,
  };
  for (const n of sw.notes) ibForget({ notice: n });
  for (const r of rows) {
    if (r.k === "t" && r.due < data.day) {
      const key = ibTailKey({ id: r.id, due_date: r.due });
      if (!ibHidden.includes(key)) { ibForget({ tail: { id: r.id, due_date: r.due } }); sw.hidden.push(key); }
    }
    // Завтра ibPartialItems восстановит частичный ×N даже без письма. Явное прочтение относится к конкретному дню.
    if (r.k === "n" && !ibHidden.includes(r.key)) { ibHidden.push(r.key); sw.hidden.push(r.key); }
    al.ses.gone.set(r.key, { tab: r.tab, k: r.k, day: r.day, row: r });
  }
  saveInbox();
  saveHidden();
  al.rows = al.rows.filter((r) => !gone.has(r));
  // Раскрывать некого (остался разве что ряд, занятый запросом); свёртка щелчком снята — новое письмо раскроет первый ряд.
  if (!alOpenRows(al.tab).length) al.shut = false;
  al.focus = al.shut ? null : alFocusFrom(al.focus);
  al.swept = sw;
  sw.timer = setTimeout(() => {
    if (al?.swept !== sw) return;
    if (lastJson !== al.seenJson || daySyncSeen !== al.seenV) alRefresh();
    if (al?.swept !== sw) return;
    al.swept = null;
    if (sw.close && lp?.steps[0]?.alarm) return lpClose({ user: true });
    alRedraw();
  }, AL_SWEEP_MS);
  alRedraw();
  drawInbox();
}
/** «↩ Вернуть»: ряды встают на прежние места, письма — в ящик, хвосты снова видны, число у ⏰ растёт. Одна запись — много
 *  копий: каждый вернувшийся ряд сверяется с базой — отметили за эти секунды в другом месте — он возвращается уже с итогом
 *  («с телефона») и не считается неразобранным; его письмо, как у любого ряда с итогом, прочитается при закрытии (alCommit).
 *  Раскрыт тот же ряд, что до «Прочитать все» (разобран за это время — следующий по правилу alFocusFrom; был свёрнут щелчком —
 *  остаётся свёрнутым). За эти секунды сменили вкладку, раскрыли или свернули ряд щелчком, разобрали ряд своим нажатием —
 *  в силе то, что сделано руками (alSweptKeep; смена вкладки снимает свёртку, решение 82). */
function alSweepBack() {
  const sw = al?.swept;
  if (!sw || sw.tab !== al.tab) return;
  alSweepEnd();
  const have = new Map(al.rows.map((r) => [r.key, r]));
  for (const r of sw.rows) {
    al.ses.gone.delete(r.key);
    const now = have.get(r.key);
    // Ряд с этим ключом уже пришёл заново (новое письмо о том же) — второй не нужен, письма сливаются.
    if (now) { for (const id of r.noticeIds) if (!now.noticeIds.includes(id)) now.noticeIds.push(id); continue; }
    al.rows.push(r);
  }
  const at = (k) => { const i = sw.order.indexOf(k); return i < 0 ? sw.order.length : i; };
  al.rows.sort((a, b) => at(a.key) - at(b.key));
  alSort();
  const got = new Set(inbox.map((n) => n.id));
  inbox.push(...sw.notes.filter((n) => !got.has(n.id)));
  const was = (id) => { const i = sw.mail.indexOf(id); return i < 0 ? sw.mail.length : i; };
  inbox.sort((a, b) => was(a.id) - was(b.id));
  ibHidden = ibHidden.filter((k) => !sw.hidden.includes(k));
  saveInbox();
  saveHidden();
  for (const r of sw.rows) { r.hold = 0; alSyncRow(r); }
  al.shut = sw.shut;
  al.focus = alPicking() ? al.pick : sw.shut ? null : alFocusFrom(sw.focus);
  if (al.focus == null && !alOpenRows(al.tab).length) al.shut = false;
  alRedraw();
  drawInbox();
}

/** За 3 секунды после «Прочитать все» раскрытие на её вкладке поменяли руками (щелчок по ряду, выбор дня, своё нажатие) —
 *  «Вернуть» оставит его таким, а не вернёт прежнее. */
function alSweptKeep() {
  if (al.swept?.tab !== al.tab) return;
  al.swept.shut = al.shut;
  al.swept.focus = al.focus;
}
/** Сверка убранного (одна запись — много копий): то, что скрыли кнопкой «Прочитать все», а потом отметили, удалили или перенесли в
 *  другом месте, больше не «неразобранное» — запись уходит из ses.gone (ключ остаётся в ses.ids: в итоге оно разобрано).
 *  В панель ряд не возвращается; «↩ Вернуть» в свои 3 с вернёт его уже с итогом. */
function alGoneSync(ses) {
  if (!ses || !data) return;
  const now = Date.now();
  for (const [k, g] of ses.gone) {
    const r = g.row;
    if (!r || r.hold > now) continue;
    if (!r.res) alSyncRow(r);
    if (r.res) ses.gone.delete(k);
  }
}

// --- вид ---
const AL_COUNTDOWN = '<svg class="al-countdown" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.5" pathLength="1" stroke-dasharray="1"/></svg>';
function alHeadHtml() {
  if (!al) return `<div class="lp-head al-head"><button type="button" class="lp-btn lp-x" aria-label="Закрыть">${LP_ICON_X}</button></div>`;
  const tab = (k, t) => {
    const n = alOpenRows(k).length;
    return `<button type="button" role="tab" data-altab="${k}" aria-selected="${al.tab === k}" class="${al.tab === k ? "on" : ""}">${t} <i class="${n ? "" : "z"}">${n}</i></button>`;
  };
  const close = al.swept?.close ? "" : `<button type="button" class="lp-btn lp-x" title="Закрыть (Esc)" aria-label="Закрыть">${LP_ICON_X}${al.done ? AL_COUNTDOWN : ""}</button>`;
  return `<div class="lp-head al-head"><div class="al-tabs" role="tablist" aria-label="День">${tab("y", "Вчера")}${tab("t", "Сегодня")}</div>`
    + `${close}</div>`;
}
function alPageHtml() {
  if (!al) return "";
  const rows = al.rows.filter((r) => r.tab === al.tab).map(alRowHtml).join("");
  if (al.swept?.close) {
    return `<div class="al-list al-read">${rows}<div class="al-confirm" role="status">`
      + `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 9l9-6a2 2 0 0 1 2 0l9 6v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z M2 9l10 6 10-6 M2.5 20l6.5-6.8 M21.5 20L15 13.2"/></svg>`
      + `Прочитано: ${al.swept.rows.length}</div></div>${alFootHtml()}`;
  }
  // Вкладка опустела после «Прочитать все» — «разобрано» было бы неправдой: ничего не отмечено.
  const bare = [...(al.ses?.gone.values() ?? [])].some((g) => g.tab === al.tab);
  return `<div class="al-list">${rows}${alOpenRows(al.tab).length ? "" : `<div class="lp-empty al-empty" role="status">${bare ? "Здесь пусто" : "Здесь всё разобрано"}</div>`}</div>${alFootHtml()}`;
}
/** Пока идёт отсчёт, «Закрыть» занимает место «Прочитать все». «Вернуть» всегда слева. */
function alFootHtml() {
  const sw = al.swept;
  if (sw?.tab === al.tab) {
    const right = sw.close
      ? `<button type="button" class="lp-btn lp-x al-close" title="Закрыть (Esc)">Закрыть${AL_COUNTDOWN}</button>`
      : `<span role="status">Прочитано: ${sw.rows.length}</span>`;
    return `<div class="al-foot al-actions"><button type="button" class="al-all al-back" data-alback title="Вернуть напоминания в панель">↩ Вернуть</button>${right}</div>`;
  }
  if (!alSweepOn()) return "";
  const tip = "Прочитать все напоминания на этой вкладке без отметки задач и привычек";
  return `<div class="al-foot"><button type="button" class="al-all" data-alall title="${tip}" aria-label="${tip}">Прочитать все</button></div>`;
}
/** Итог ряда словами. */
function alResText(r) {
  const { s, ext, to } = r.res;
  if (s === "covered") return "учтено";
  if (s === "partial") return `${r.count} из ${r.need}`;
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
    const st = s === "done" ? "al-d" : s === "seen" || s === "covered" || s === "partial" ? "al-s" : "al-x";
    ki = `<span class="al-ki al-${r.k} ${st}" aria-hidden="true">${s === "done" || s === "seen" || s === "covered" || s === "partial" ? AL_TICK : s === "moved" ? "" : AL_MINUS}</span>`;
  } else {
    const tip = r.id == null ? "Понятно" : AL_TIP[r.k];
    ki = `<button type="button" class="al-ki al-${r.k}" data-al="mark" title="${tip}" aria-label="${tip}: ${title}"${r.busy ? " disabled" : ""}>${r.k === "n" ? habitRing(r.count, r.need) : ""}</button>`;
  }
  const canUndo = s ? !r.res.ext : r.k === "n" && r.undo;
  const undoTip = !s ? (r.undo?.removed ? "Вернуть снятую отметку" : "Снять последнюю отметку")
    : s === "deleted" ? "Вернуть" : s === "moved" ? "Отменить перенос" : "Снять отметку";
  const when = r.k === "n" ? `${r.count} из ${r.need}` : r.when;
  const left = s
    ? `<span class="al-rs${s === "done" || (r.res.ext && s !== "moved" && s !== "deleted" && s !== "skipped" && s !== "failed") ? " al-d" : ""}">${esc(alResText(r))}</span>`
    : when ? `<span class="al-wh">${esc(when)}</span>` : "";
  const undo = canUndo ? `<button type="button" class="al-un" data-al="undo" title="${undoTip}" aria-label="${undoTip}: ${title}">↩</button>` : "";
  let btns = "";
  if (on && al.pick === r.key) btns = `<div class="al-btns"><span class="al-pick">День выбирается в облачке →</span></div>`;
  else if (on) {
    const b = (act, text) => `<button type="button" class="al-lb" data-al="${act}">${text}</button>`;
    const del = (w) => `<button type="button" class="al-lb al-del" data-al="del" title="Удалить ${w}" aria-label="Удалить ${w}: ${title}">✕</button>`;
    const inner = r.k === "h" ? b("skip", "Пропустить")
      : r.k === "n" ? (r.count > 0 ? `<button type="button" class="al-lb" data-al="minus" title="Останется ${r.count - 1} из ${esc(r.need)}">Снять одну отметку</button>` : b("skip", "Пропустить"))
      : r.k === "t" ? b("move", "Перенести") + b("skip", "Пропустить") + del("задачу")
      : r.id == null ? ""
      : r.k === "p" ? b("move", "Перенести") + b("skip", "Пропустить") + del("план")
      : b("move", "Перенести") + del("план");
    if (inner) btns = `<div class="al-btns">${inner}</div>`;
  }
  const err = r.err ? `<div class="al-err" role="alert">Не получилось</div>` : "";
  return `<div class="al-row${on ? " on" : ""}${s ? " res" : ""}${r.busy ? " busy" : ""}" data-alrow="${esc(r.key)}"><div class="al-top">${left}<span class="al-nm">${title}</span>${undo}${ki}</div>${btns}${err}</div>`;
}
function alRedraw() {
  alDoneCheck();
  if (!lp?.steps[0]?.alarm) return;
  lpDraw(0);
  // После исчезновения строк «Закрыть» остаётся под курсором. На следующей вкладке высота снова по содержимому.
  if (al.swept?.close && al.swept.pageHeight) $("#modePanel .lp-page").style.height = `${al.swept.pageHeight}px`;
  // lpDraw заменяет шапку и кнопки. Продолжаем тот же отсчёт.
  const countdown = al?.done || (al?.swept?.close && al.swept);
  if (countdown) {
    $(".al-countdown circle")?.animate([{ strokeDashoffset: "0" }, { strokeDashoffset: "1" }],
      { duration: al.done ? AL_DONE_MS : AL_SWEEP_MS, delay: countdown.start - Date.now(), fill: "both" });
  }
}
/** Разбирать больше нечего: в панели было неразобранное, а теперь на обеих вкладках пусто, ничего не в пути, день переноса не
 *  выбирается, время на «Вернуть» уже вышло. */
function alAllDone() {
  return Boolean(al?.open && al.had) && !alOpenRows().length && !al.swept && !al.pick && !al.rows.some((r) => r.busy || r.err);
}
/** Всё разобрано — панель закрывается сама через AL_DONE_MS, как ✕ (итоговая реплика alSummary). За это время сняли отметку
 *  «↩», пришло новое письмо, начали перенос — не закрывается. */
function alDoneCheck() {
  if (!al) return;
  if (al.swept && (al.swept.tab !== al.tab || alOpenRows(al.tab).length || al.pick || al.rows.some((r) => r.busy || r.err))) {
    al.swept.close = false;
  }
  if (alOpenRows().length) al.had = true;
  if (!alAllDone()) {
    if (al.done) clearTimeout(al.done.timer);
    al.done = null;
    return;
  }
  if (al.done) return;
  const s = al;
  const done = { start: Date.now() };
  s.done = done;
  done.timer = setTimeout(() => {
    if (al !== s || s.done !== done) return;
    if (lastJson !== s.seenJson || daySyncSeen !== s.seenV) alRefresh();
    if (al === s && s.done === done && alAllDone() && lp?.steps[0]?.alarm) lpClose({ user: true });
  }, AL_DONE_MS);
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
  const was = Boolean(row.res); // «↩» и её отказ ряд не разбирают — раскрытие за ними не идёт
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
    if (al === s) {
      if (!was && row.res) alFocusAfter(row);
      else alFocusHeal();
      alRedraw();
    }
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
    if (row.repeat && !full && act === "mark" && row.count >= row.repeat) {
      row.undo = null;
      row.res = { s: "partial", undo: r?.undo ?? null, seen };
      return;
    }
    if (row.k === "n" && !full && seen.status !== "skipped") return void (row.undo = r?.undo ? { undo: r.undo, seen, removed: act === "minus" } : null);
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
  row.res = null;
}

/** «Перенести»: выбор дня в облачке (решение 46); вчерашнее — на сегодня, сегодняшнее — на завтра. Пока выбирается — в ряду
 *  «День выбирается в облачке →»; «← Назад» — облачко уходит. */
function alMove(row) {
  if (row.id == null) return;
  al.pick = row.key;
  al.focus = row.key;
  al.shut = false;
  alSweptKeep();
  alRedraw();
  moveAsk({
    title: row.title, label: "Перенос", from: row.k === "t" ? row.due : row.day, day: row.tab === "y" ? data.day : dayAfter(data.day, 1),
    time: row.k === "t" || !row.ev?.time ? undefined : row.ev.time, mood: null, stay: collapsed,
    back: () => {
      hideBubble();
      if (!al) return;
      al.pick = null;
      alFocusHeal(); // пока выбирали, ряд могли разобрать с телефона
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
  if (!al || al.pick !== row.key || !al.rows.includes(row) || row.busy || row.res) return;
  hideBubble();
  const s = al;
  s.pick = null;
  row.busy = true;
  row.err = false;
  alRedraw();
  try {
    const r = row.k === "t"
      ? await maid.api("POST", `/api/tasks/${row.id}`, { due_date: day, if_status: "open" })
      : await maid.api("POST", `/api/events/${row.id}`, alMoveBody(row.ev, day, time));
    if (row.k !== "t") farPlans.clear();
    maid.changed?.();
    load();
    if (al !== s) return;
    popTone(2);
    row.res = { s: "moved", to: day, at: row.k === "t" ? null : time ?? row.ev?.time ?? null, undo: r?.undo ?? null, prev: row.k === "t" ? row.due : row.day };
    s.ses.acts++;
    s.ses.mv.add(row.key);
    row.hold = Date.now() + AL_HOLD_MS;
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
    if (al === s) {
      if (row.res) alFocusAfter(row);
      else alFocusHeal();
      alRedraw();
    }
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
    else if (row.repeat && row.count >= row.repeat) row.res = { s: "partial", ext: true };
    else if (ibHabitSettled(row.id, row.day, row.letter?.gid) || hgLetterSettled(row.letter)) row.res = { s: "covered", ext: true };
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
  if (!plansOf(row.day).some((e) => e.id === row.id && alLine(e) === alLine(row.ev) && (!e.status || e.status === "active"))) row.res = { s: "seen", ext: true };
}
/** Полночь: «Сегодня» становится «Вчера», старое «Вчера» уходит (хвосты остаются — они по-прежнему хвосты). true — открыта
 *  была «Вчера»: её содержимое сменилось, свёртка щелчком снята (с «Сегодня» те же ряды переезжают вместе со свёрткой). */
function alMidnight() {
  const wasY = al.tab === "y";
  if (wasY) al.shut = false;
  const Y = ibPrevDay(data.day);
  const gone = new Set(al.rows.filter((r) => r.k !== "t" && r.day < Y).map((r) => r.key));
  al.rows = al.rows.filter((r) => !gone.has(r.key));
  // После смены дня «Прочитать все» уже нельзя отменить. Скрытые ряды старой вкладки «Вчера» уходят из итога.
  alSweepEnd();
  for (const [k, g] of al.ses.gone) {
    if (g.k !== "t" && g.day < Y) { al.ses.gone.delete(k); gone.add(k); } else g.tab = "y";
  }
  al.ses.ids = al.ses.ids.filter((k) => !gone.has(k));
  for (const r of al.rows) {
    if (r.tab === "t") {
      r.tab = "y";
      r.repeat = 0;
      if (r.res?.s === "partial") r.res = null;
    }
    if (r.k === "f") r.k = "p";
    if (r.k === "t" && !r.res && r.due < data.day) r.when = `срок ${tailWhen(r.due)}`;
  }
  al.tab = "y"; // «Сегодня» уехала во «Вчера» — вместе с ней; раскрытый ряд, если он не ушёл, остаётся раскрытым (alFocusHeal)
  al.kept = {};
  al.day = data.day;
  alRangeAt = 0;
  return wasY;
}
/** Данные виджета поменялись: полночь, сверка рядов, новые письма — в панель. На открытой вкладке было нечего разбирать (или
 *  полночь сменила «Вчера» целиком), ничего не раскрыто и не свёрнуто щелчком, а неразобранный ряд появился — раскрыт первый;
 *  иначе раскрытие только переходит с разобранного ряда (alFocusHeal). «↩» сюда не попадает: её ряд неразобран ещё до сверки. */
function alRefresh() {
  if (!al?.open || !data) return;
  let idle = al.focus == null && !alOpenRows(al.tab).length;
  if (data.day !== al.day && alMidnight()) idle = al.focus == null;
  const now = Date.now();
  for (const r of al.rows) {
    if (r.hold > now) continue;
    r.hold = 0;
    alSyncRow(r);
    if (r.res?.ext) r.err = false;
  }
  if (al.pick && !al.rows.some((r) => r.key === al.pick && !r.res)) {
    al.pick = null;
    hideBubble();
  }
  alGoneSync(al.ses);
  alBuild();
  if (idle && !al.shut && !alPicking()) al.focus = alFocusFrom(null);
  else alFocusHeal();
  alRedraw();
  drawInbox();
}
// Сверяемся при смене снимка или версии, а также один раз после защитной паузы на «↩» и шаг ×N.
setInterval(() => {
  if (!al?.open || !lp?.steps[0]?.alarm || !data) return;
  // Облачко выбора дня закрыли не кнопкой (✕, щелчок мимо) — ряд снова живой.
  if (al.pick && $("#bubble").classList.contains("hidden")) {
    al.pick = null;
    alFocusHeal();
    alRedraw();
  }
  const changed = daySyncSeen !== al.seenV;
  const catchUp = al.rows.some((r) => !r.res && r.hold && r.hold <= Date.now());
  if (lastJson === al.seenJson && !changed && !catchUp) return;
  const s = al;
  s.seenJson = lastJson;
  s.seenV = daySyncSeen;
  alRefresh();
  if (al === s) alLoadY(changed && s.rows.some((r) => r.k === "p" && r.tab === "y" && !r.res))
    .then((fresh) => { if (fresh && al === s) alRefresh(); });
}, 1000);

// --- закрытие ---
/** Одна реплика за открытие (решение 80): всё разобрано — «Отлично, всё разобрано ✓»; иначе «Разобрали N из M…» (если N > 0);
 *  строка «Перенесли N · Удалили N» — только ненулевые части. Ничего не нажимали или ничего не вышло — null (молчит).
 *  «Прочитать все» (ses.gone) — отдельная реплика без обещания, что дела сделаны. Упоминаем другие напоминания,
 *  только когда они действительно остались. «Вернуть» и отметка в другом месте (alGoneSync) снимают это условие. */
function alSummary(ses, rows) {
  if (!ses) return null;
  const M = ses.ids.length;
  const left = rows.filter((r) => !r.res).length;
  const N = Math.max(0, M - left);
  const facts = [ses.mv.size ? `Перенесли ${ses.mv.size}` : "", ses.del.size ? `Удалили ${ses.del.size}` : ""].filter(Boolean).join(" · ");
  if (ses.gone?.size) return [line(left ? "alarmReadLeft" : "alarmRead"), facts].filter(Boolean).join("\n");
  if (!ses.acts || (!N && !facts)) return null;
  const head = !left ? line("alarmAllDone") : N ? line("alarmLeft", { n: N, m: M }) : "";
  return [head, facts].filter(Boolean).join("\n");
}
/** Разобранные письма — прочитаны (у плана «понятно» и «Пропустить» сервер не знает; остальное inboxTidy уберёт и сам). */
function alCommit(s) {
  // Письмо, что стоит в нескольких рядах (письмо группы привычек — ряд на привычку), прочитано, когда разобраны все его ряды;
  // разобрали часть — оно остаётся в ящике (уйдёт само, когда группа отвечена: ibSettled).
  const open = new Set(s.rows.filter((r) => !r.res).flatMap((r) => r.noticeIds));
  for (const r of s.rows) if (r.res) for (const id of r.noticeIds) if (!open.has(id)) inboxRead(id);
}
/** Шаг панели закрылся (lpClose, вытеснение панелью привычки): user — ✕, Esc, ⏰ ещё раз — единственная реплика; quiet — молча. */
function alClosed({ user = false } = {}) {
  if (!al) return;
  const s = al;
  alSetSession(null);
  if (s.pick) hideBubble();
  if (s.swept) clearTimeout(s.swept.timer);
  if (s.done) clearTimeout(s.done.timer);
  alCommit(s);
  if (data?.day === s.day) alGoneSync(s.ses); // убранное могли отметить в другом месте уже после последней сверки
  const txt = alSummary(s.ses, s.rows);
  drawInbox();
  if (s.ses?.acts) load(); // салют привычек ждал закрытия (habitparty.js hpAfterRender)
  if (!user || !txt) return;
  const sayIt = () => say(txt, { mood: null, ms: 6000, stay: collapsed });
  // Если виджет временно развернули до открытия ⏰, lpClose свернёт его обратно. Итог прозвучит после свёртки.
  if (lpFoldBack && !collapsed) setTimeout(() => { if (!al) sayIt(); }, 1150);
  else sayIt();
}

// Щелчки в панели: вкладки, «Прочитать все» и «↩ Вернуть», значок и кнопки ряда, раскрыть или свернуть ряд (leftpanel.js ловит ✕ и «руками»).
$("#modePanel").addEventListener("click", (e) => {
  if (!al || !lp?.steps[0]?.alarm) return;
  const tab = e.target.closest("[data-altab]");
  if (tab) {
    const to = tab.dataset.altab === "y" ? "y" : "t";
    if (to === al.tab) return;
    // Вкладка помнит, что на ней раскрыли: вернулись — тот же ряд, если он ещё не разобран; иначе (и после свёртки щелчком) —
    // по правилу alFocusFrom.
    al.kept[al.tab] = al.focus;
    al.tab = to;
    al.shut = false;
    if (al.swept) al.swept.shut = false; // смена вкладки снимает и свёртку, которую вернула бы «Вернуть»
    al.focus = alFocusFrom(al.kept[to] ?? null);
    return alRedraw();
  }
  if (e.target.closest("[data-alall]")) return alSweep();
  if (e.target.closest("[data-alback]")) return alSweepBack();
  const el = e.target.closest("[data-alrow]");
  const row = el && al.rows.find((r) => r.key === el.dataset.alrow);
  if (!row) return;
  const b = e.target.closest("[data-al]");
  if (b) return b.disabled ? undefined : alAct(row, b.dataset.al);
  if (row.res || row.busy || alPicking()) return;
  al.focus = al.focus === row.key ? null : row.key;
  al.shut = al.focus === null;
  alSweptKeep();
  alRedraw();
});
