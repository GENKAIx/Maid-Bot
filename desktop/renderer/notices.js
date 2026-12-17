// Письма Рины в облачке (К-03, вынесено из widget.js как есть): опрос ленты /api/notices (pollNotices), показ письма
// (sayNotice) с позой и кнопками (noticeMood, startButtons), «Реже такое» (less…), утренний план, «⏰ Пора» с «+10 мин»,
// вопрос о привычке. Грузится перед widget.js.

// Вид письма с сервера → анимация (набор Рины): утренний план и «завтра» — свиток, вечерний итог — отчёт; с кнопками —
// колокольчик, про игры (🎮) — отказ. Выключенное событие — облачко без своей позы.
const NOTICE_EV = { morning: "notice_morning", tomorrow: "notice_tomorrow", evening: "notice_evening" };
const noticeMood = (n, buttons) => (Object.hasOwn(NOTICE_EV, n.kind) ? rinaMood(NOTICE_EV[n.kind])
  : buttons.length ? rinaMood("notice_buttons") : /🎮/.test(n.text) ? rinaMood("notice_game") : null);

// Напоминание «⏰ Пора: …» (план начинается) — своя кнопка «Ок»: облачко висит, пока не ответят, и всё это время
// горничная звонит в колокольчик (настроение «remind»). Остальным — кнопки с сервера.
function startButtons(n) {
  // Вечерний итог: цифры — в левой панели (кнопка «Итог дня ←», в воскресенье — «Итог недели ←»; облачко не закрывает).
  // День — у письма (ibDay), не «сегодня»: письмо, открытое после полуночи, показывает свой день.
  if (n.kind === "evening") return [...(n.buttons ?? []), { text: `${lpWeekday(ibDay(n)) === "вс" ? "Итог недели" : "Итог дня"} ←`, run: () => lpSummaryFetch(ibDay(n)), keep: true }];
  // «⏰ Позже» у вопроса за прошлый день не показываем (решение 80): отложить можно только сегодняшний.
  if (n.buttons?.length) return ibDay(n) < ibToday() ? n.buttons.filter((b) => !/^(?:habit|hgroup):\d+:\d{4}-\d{2}-\d{2}:later$/.test(b.data ?? "")) : n.buttons;
  if (!/^⏰ Пора:/.test(n.text)) return [];
  // «Ок» подтверждает получение напоминания. «+10 мин» повторяет его без переноса плана.
  return [{ text: "Ок", run: () => { reactEv("notice_ok"); ackStarted(n); } }, { text: "+10 мин", run: () => poraSnooze(n) }];
}

// «Реже такое» под письмом Рины (ревью И-01, решение 64). Вид — как на сервере (server/src/letters.ts letterOf): непогода — weather,
// старые письма о дожде — «other» с ☂ в начале. Напоминание о плане, вопрос о привычке и прочее — без неё. Кнопка серая, вопросом письмо
// не делает. Выбор — POST /api/letters/less: те же less:…, что в Telegram и push; ответ сервера — с «↩ Отменить».
const LESS_KINDS = ["morning", "tomorrow", "evening", "date", "game", "note"];
function lessKind(n) {
  // Вопрос «Записать в профиль?» (кнопки you:) — ответ на своё сообщение, списком не выключается: без «Реже такое».
  if ((n?.buttons ?? []).some((x) => /^you:/.test(x.data ?? ""))) return "";
  if (n?.kind === "weather") return "rain";
  if (LESS_KINDS.includes(n?.kind)) return n.kind;
  return (!n?.kind || n.kind === "other") && /^\s*☂/.test(n?.text ?? "") ? "rain" : "";
}
function lessButton(n) {
  const k = lessKind(n);
  return k ? { text: "Реже такое", less: true, run: () => lessRun(`less:${k}`) } : null;
}
// Шаг «Реже такое»: сервер отвечает выбором («Не присылать», «Раз в неделю») — к нему «Не надо»; выбор — итогом и «↩ Отменить».
async function lessRun(data) {
  try {
    const r = await maid.api("POST", "/api/letters/less", { data });
    const step = /^less:[a-z]+$/.test(data);
    const buttons = (r?.buttons ?? []).map((b) => ({ text: b.text, run: () => lessRun(b.data) }));
    if (step) buttons.push({ text: "Не надо", run: () => {} });
    say(r?.text || "Готово", { buttons, ms: step ? 0 : 8000 });
    if (r?.changed) maid.changed();
  } catch (e) {
    say(errText(e), { kind: "error", ms: 6000 });
  }
}

/** Письмо с сервера — облачком: метка вида, «Пора» — крупным временем, вопрос о привычке — с серией квадратиками. */
function sayNotice(n, emotion = n.emotion) {
  if (ibPlanKey(n)) return showPlanNotice(n, emotion);
  // Письмо группы привычек (кнопки hgroup:…) — своим облачком: список привычек с кружками, «Всё сделано», «⏰ Позже»
  // (groupask.js, крючок hgSay из state.js).
  if ((n.buttons ?? []).some((x) => /^hgroup:/.test(x.data ?? "")) && hgSay(n, emotion)) return;
  // Утро (макет 2): коротко — фраза, до трёх строк планов, задача и градусы пилюлями; письмо целиком — кнопкой и в ящике.
  const am = n.kind === "morning" ? morningParse(n.text) : null;
  if (am) {
    const buttons = [{ text: "Открыть день ←", run: plansTodayShow }, { text: "Всё письмо", run: () => say(ibShown(n), {
      label: noticeLabel(n), buttons: [lessButton(n)].filter(Boolean), notice: n.id, ms: 20000,
    }) }];
    return say(am.phrase, { label: noticeLabel(n), block: am.block, buttons, emotion, ms: 20000, sound: "hey", mood: noticeMood(n, buttons), notice: n.id });
  }
  const buttons = startButtons(n);
  const { text, label, block, less } = noticeDetails(n);
  say(text, { label, block, buttons: less ? [...buttons, less] : buttons, emotion, ms: buttons.length ? 0 : 20000, sound: "hey", mood: noticeMood(n, buttons), notice: n.id });
}
ibOpenDetails = noticeDetails;
function noticeDetails(n) {
  const block = habitAskBlock(n);
  // Серия квадратиками — «(серия 5 🔥)» в тексте уже не нужна.
  const text = block ? ibShown(n).replace(/\s*\(серия \d+ 🔥\)/, "") : ibShown(n);
  return { text, block, label: noticeLabel(n), less: lessButton(n) };
}
/** Утреннее письмо (server/src/morning.ts morningText) → { phrase, block }: «Доброе утро! Сегодня 3 плана и 1 задача.», строки
 *  «10:00 Созвон» (до трёх, дальше «ещё N»), пилюли — первая задача на сегодня и погода «☁ +4°». Не похоже на утро — null. */
function morningParse(text) {
  const lines = String(text ?? "").split("\n").map((l) => l.trim());
  if (!/Доброе утро/.test(lines[0] ?? "")) return null;
  const at = (re) => lines.findIndex((l) => re.test(l));
  const iPlans = at(/^<b>Планы<\/b>$/), iTasks = at(/^<b>Задачи<\/b>$/);
  const plans = [], tasks = [];
  if (iPlans >= 0) for (const l of lines.slice(iPlans + 1)) {
    const m = /^• (весь день|\d{1,2}:\d{2})(?:–\d{1,2}:\d{2})? — (.+)$/.exec(l);
    if (!m) break;
    plans.push({ time: m[1] === "весь день" ? "день" : m[1], title: m[2] });
  }
  if (iTasks >= 0) for (const l of lines.slice(iTasks + 1)) {
    if (!l.startsWith("• ")) break;
    tasks.push(l.slice(2));
  }
  const wx = lines.slice(1, iPlans >= 0 ? iPlans : undefined).find((l) => /[+−-]?\d+°/.test(l));
  const deg = wx ? `${wx.match(/^\S+/)[0].replace(/[\p{L}\d+−-].*$/u, "")} ${wx.match(/[+−-]?\d+°/)[0]}`.trim() : "";
  // Число и слово — неразрывно («1 задача» не рвётся на две строки).
  const count = [plans.length ? `${plans.length} ${plural(plans.length, "план", "плана", "планов")}` : "", tasks.length ? `${tasks.length} ${plural(tasks.length, "задача", "задачи", "задач")}` : ""].filter(Boolean);
  const phrase = count.length ? `Доброе утро! Сегодня ${count.join(" и ")}.` : "Доброе утро! Сегодня свободно.";
  const rows = plans.slice(0, 3).map((p) => `<div class="b-plan"><b>${esc(p.time)}</b><span>${tgHtml(p.title)}</span></div>`).join("")
    + (plans.length > 3 ? `<div class="b-note">ещё ${plans.length - 3} — в «Планах дня»</div>` : "");
  const pills = [tasks[0] ? `<span class="b-pill">${tgHtml(tasks[0].replace(/\s*\((сегодня|вчера|[^)]*просроч[^)]*)\)$/, ""))}${tasks.length > 1 ? ` · ещё ${tasks.length - 1}` : ""}</span>` : "",
    deg ? `<span class="b-pill">${esc(deg)}</span>` : ""].join("");
  return { phrase, block: `${rows ? `<div class="b-plans">${rows}</div>` : ""}${pills ? `<div class="b-pills">${pills}</div>` : ""}` };
}
/** «Открыть день ←»: «Планы дня» слева на сегодня (там галочки, перенос, корзина). */
function plansTodayShow() {
  if (!data) return;
  showClock(data.day, { open: true });
  loadFar();
}
// Одинаковая карточка в ленте, при открытии из ящика и по повтору. Команды привязаны к снимку на момент показа.
ibOpenPlan = showPlanNotice;
function showPlanNotice(n, emotion, opened = false) {
  const day = ibPlanDay(n);
  const e = ibPlanEvent(n);
  const note = { ...n, eventDate: day, eventId: n.eventId ?? e?.id };
  const buttons = startButtons(note);
  const due = buttons.length > 0;
  const card = e?.id ? {
    kind: "event", title: e.title, ref: { tbl: "events", id: e.id },
    edit: { title: e.title, date_iso: day, time: e.time ?? null, end_time: e.end_time ?? null },
  } : null;
  const label = due ? "Пора" : /^⏰ (Через [^:]+):/.exec(n.text)?.[1] ?? "Сегодня";
  say(ibShown(n), {
    label, hero: poraHero(n, day), buttons, emotion, notice: n.id, plan: { note, due, card, result: noticePlanResult },
    ms: due || opened ? 0 : 20000, sound: opened ? null : "hey",
    mood: opened ? (due ? rinaMood("notice_open_buttons") : null) : noticeMood(n, buttons),
  });
}
// Сохранение из напоминания создаёт отдельную правку. Её отмена не затрагивает создание самого плана.
function noticePlanResult(run, r, text, here) {
  const changed = r.changed?.includes(amendKey(run.plan.card.ref));
  if (!changed && !r.stale) {
    if (!here) return;
    if (r.clarify && run.view === "rina") {
      run.replyTo = r.messageId;
      amendInput.value = "";
      amendInput.placeholder = AMEND_ASK;
      amendBox.querySelector("button").disabled = true;
      const prompt = amendBody.querySelector(".answer-prompt") ?? document.createElement("div");
      prompt.className = "answer-prompt";
      prompt.setAttribute("role", "status");
      prompt.textContent = ibUnesc(r.text);
      amendBody.append(prompt);
    } else amendErr(ibUnesc(r.text || "План не изменился."));
    return;
  }
  if (run.plan.note) inboxRead(run.plan.note.id);
  if (changed) remember(`✎ ${text}`, r);
  farPlans.clear();
  maid.changed();
  if (!here) return;
  const card = r.changes?.find((c) => c.edit && amendKey(c.ref) === amendKey(run.plan.card.ref));
  say(r.text, {
    changes: r.changes ?? [], emotion: r.emotion, ms: 12000, sound: changed ? "ding" : null,
    undo: changed && r.undoable ? r.messageId : null, plan: { card, result: noticePlanResult }, buttons: clashButtons(r),
  });
}

/** «⏰ Пора: 19:00–20:00 — Йога» → крупное «19:00», «Йога», ниже длительность и следующий план того же дня. */
function poraHero(n, day = data?.day) {
  const m = /^(?:⏰ Пора|⏰ Через [^:]+|📅 Сегодня): (\d{1,2}:\d{2})(?:–(\d{1,2}:\d{2}))? — ([^\n]+)$/.exec(n.text ?? "");
  if (!m) return null;
  const sub = [];
  if (day && day !== data?.day) sub.push(humanDay(day));
  if (m[2]) {
    const [a, b] = [m[1], m[2]].map((t) => t.split(":").map(Number)).map(([h, mm]) => h * 60 + mm);
    if (b > a) sub.push(durText(b - a));
  }
  const events = day === data?.day ? data?.events : data?.upcoming?.filter((e) => e.date_iso === day);
  const next = events?.find((e) => e.time && e.time > m[1] && (!e.status || e.status === "active"));
  if (next) sub.push(`следующий план в ${next.time}`);
  return { time: m[1], title: m[3], sub: sub.join(" · ") };
}
/** «+10 мин» у «Пора»: план затихает на 10 минут (горящая плашка тоже), потом облачко «Пора» приходит снова — если план ещё не отмечен.
 *  Таймер живёт в окне виджета: перезапуск программы его сбрасывает. */
function poraSnooze(n) {
  const e = ibPlanEvent(n);
  if (!e || e.date_iso !== data?.day) return;
  reactEv("plan_snooze");
  quench(e, Date.now() + PORA_SNOOZE_MIN * 60000);
  setTimeout(() => {
    // Проверяем и сам план, и первоначальный день: после полуночи одноимённая встреча уже другая.
    if (ibPlanEvent(n)?.id !== e.id) return;
    // Возвращаем и в ящик: повтор погаснет при отметке в другом окне, даже если его не открывали.
    if (inboxAdd(n) && !ibAlarmOn() && !amendHeld()) sayNotice(n);
  }, PORA_SNOOZE_MIN * 60000);
}
const PORA_SNOOZE_MIN = 10;
/** Вопрос о привычке: серия квадратиками до недели («5 дней подряд · ещё 2 — и неделя»), сегодняшний пульсирует; дальше — полоса
 *  до 30 и 100 дней. Серия — с сервера (data.habits[].streak); серии нет — блока нет. */
function habitAskBlock(n) {
  const b = (n.buttons ?? []).map((x) => /^habit:(\d+):(\d{4}-\d{2}-\d{2}):/.exec(x.data ?? "")).find(Boolean);
  const h = b && (data?.habits ?? []).find((x) => x.id === Number(b[1]));
  const s = Number(h?.streak) || 0;
  if (!s) return "";
  const goal = s < 7 ? 7 : s < 30 ? 30 : 100;
  const left = goal - s;
  const words = `${s} ${plural(s, "день", "дня", "дней")} подряд${left > 0 ? ` · ещё ${left} — и ${goal === 7 ? "неделя" : `${goal} дней`}` : ""}`;
  const cells = goal === 7
    ? `<div class="b-cells">${Array.from({ length: 7 }, (_, i) => `<i class="${i < s ? "on" : i === s ? "now" : ""}"></i>`).join("")}</div>`
    : `<div class="b-bar"><i data-w="${Math.round((s / goal) * 100)}%"></i></div>`;
  return `${cells}<div class="b-note">${words}</div>`;
}
/** После «Да» за сегодня: «сегодня уже 7 из 8» полосой (доезжает с 6 до 7) и «осталась одна: …». Не сегодня или привычек нет — пусто. */
function habitDayBlock(id, day) {
  if (!data?.habits?.length || day !== data.day) return "";
  const all = data.habits;
  // До ответа эта привычка не сделана (данные могли уже обновиться) — «было» без неё, «стало» с ней.
  const done = new Set(all.filter((h) => h.status === "done" && h.id !== id).map((h) => h.id));
  const was = done.size;
  done.add(id);
  const left = all.filter((h) => !done.has(h.id) && h.status !== "skipped");
  const w = (k) => Math.round((k / all.length) * 100);
  return `<div class="b-bar grow"><i data-from="${w(was)}%" data-w="${w(done.size)}%"></i></div>`
    + `<div class="b-note">Сегодня уже ${done.size} из ${all.length}${left.length === 1 ? ` · осталась одна: ${esc(left[0].title)}` : ""}</div>`;
}

// Лента уведомлений: что ушло в Telegram — показать и здесь, с кнопками.
async function pollNotices() {
  try {
    const rows = await maid.api("GET", `/api/notices?after=${lastNotice}`);
    failFlush(); // связь есть — отложенное из‑за «нет связи» повторить
    if (!lastNotice) {
      // Первый запрос — только запомнить, где мы; старое не показываем.
      lastNotice = rows[0]?.id ?? 0;
      return true;
    }
    for (const n of rows.reverse()) {
      lastNotice = Math.max(lastNotice, n.id);
      const emotion = n.kind !== "evening" && /🎮/.test(n.text) ? "angry" : n.emotion;
      // В ящик непрочитанного (значок у головы) и сразу сказать; напоминание с кнопками — звонит в колокольчик.
      // Вопрос о привычке, которую уже отметили (пришёл позже отметки), — ни в ящик, ни в облачко (inbox.js, ibSettled).
      if (!inboxAdd({ ...n, emotion })) continue;
      // Открыта панель дел ⏰ (решение 80): облачка нет — письмо уже в ящике и молча вливается в панель (alarmside.js alTick).
      if (ibAlarmOn()) continue;
      if (amendHeld()) continue; // не заменять поле под рукой, новое письмо уже в ящике
      sayNotice(n, emotion);
    }
    return true;
  } catch (e) {
    // Нет связи — молчим; вход устарел — опрос встаёт до нового входа (poller). Ответ — для опроса, как у load.
    return /вход устарел/.test(String(e?.message ?? e)) ? "stale" : false;
  }
}

