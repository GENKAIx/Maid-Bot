// Облачко Рины (К-03, вынесено из widget.js как есть): строки плана сеткой (planRows), карточка записи (bubbleCard), сама
// реплика say, печать текста по буквам с «бипом» (planType, runType, afterTyping, stopType, typeBlip), hideBubble и
// разворот свёрнутой панели ради сообщения (openForMessage, refoldLater), вопрос, на который ответили в списке (bubbleAsk,
// answeredInList, askSettled). Грузится перед widget.js.

// --- облачко ---
// Строки плана «• 19:00 — Продать…», «• весь день — …» (облачко «Завтра», утренний список, ответы про планы) — одной
// сеткой: время колонкой слева, название справа. html — уже экранированный текст (tgHtml); другие строки — как были.
function planRows(html) {
  const out = [];
  let list = null;
  for (const line of html.split("\n")) {
    const m = line.match(/^• (весь день|\d{1,2}:\d{2}(?:–\d{1,2}:\d{2})?) — (.+)$/);
    if (!m) { if (list) out.push({ grid: list }); list = null; out.push(line); continue; }
    (list ??= []).push(`<b class="plan-t${m[1] === "весь день" ? " allday" : ""}">${m[1]}</b><span class="plan-x">${m[2]}</span>`);
  }
  if (list) out.push({ grid: list });
  // Сетка — блок: переводы строки вокруг неё не нужны (в pre-wrap они дали бы пустые строки).
  return out.reduce((s, x, i) => typeof x === "string"
    ? s + (i && typeof out[i - 1] === "string" ? "\n" : "") + x
    : s + `<span class="plan-list">${x.grid.join("")}</span>`, "");
}
// Карточка записи в облачке (say и новые карточки после поправки — amend.js): щелчок — раздел приложения. data-ref — запись
// за карточкой («таблица:id»), название и подробность — отдельными span: поправка находит карточку и прокручивает в них изменившееся.
function folderBadge(g) {
  return `<span class="folder-badge ${tgClass(g)}">${groupIcon(g.icon)}<span>${esc(g.title)}</span></span>`;
}
function mountTimeChoice(cards, choice) {
  const box = document.createElement("form");
  box.className = "folder-choices";
  box.innerHTML = `<input type="date" aria-label="Дата плана" required><input type="time" aria-label="Начало" required>
    <button type="button">Без времени</button><button type="submit">Записать</button>`;
  const [day, time] = box.querySelectorAll("input");
  day.value = choice.date;
  const account = data?.account;
  const save = async (value) => {
    if (box.dataset.busy || account !== data?.account || !day.reportValidity()) return;
    box.dataset.busy = "1";
    try {
      const r = await maid.api("POST", "/api/input/time", { messageId: choice.messageId, date: day.value, time: value });
      if (account !== data?.account) return;
      remember(value ? `${day.value} ${value}` : "Без времени", r);
      if (box.isConnected && !$("#bubble").classList.contains("hidden")) say(r.text, { stay: collapsed, changes: r.changes ?? [],
        undo: r.undoable ? r.messageId : null, buttons: clashButtons(r) });
      maid.changed();
    } catch (e) {
      delete box.dataset.busy;
      if (box.isConnected) $("#bubbleText").textContent = errText(e);
    }
  };
  box.onsubmit = e => { e.preventDefault(); void save(time.value); };
  box.querySelector("button").onclick = () => save(null);
  cards.appendChild(box);
}
function mountFolderChoice(cards, choice) {
  const box = document.createElement("div");
  box.className = "folder-choices";
  const list = [...choice.groups, { id: 0, title: "Без группы", color: 0 }];
  box.innerHTML = list.map((g, i) =>
    `<button type="button" data-folder="${Number(g.id)}"${i >= 3 && g.id ? " hidden" : ""}>${folderBadge(g)}</button>`).join("") +
    (list.length > 4 ? `<button type="button" data-rest aria-expanded="false">Все группы · ${list.length - 1}</button>` : "");
  if (choice.candidates) {
    box.classList.add("by-deed");
    box.innerHTML = choice.candidates.map(item =>
      `<button type="button" data-folder="${choice.targetGroupId}" data-deed="${item.id}">${esc(item.label)}</button>`).join("");
  }
  const rest = /** @type {HTMLButtonElement | null} */ (box.querySelector("[data-rest]"));
  if (rest) rest.onclick = () => {
    const expand = rest.getAttribute("aria-expanded") !== "true";
    rest.setAttribute("aria-expanded", String(expand));
    rest.textContent = expand ? "Свернуть" : `Все группы · ${list.length - 1}`;
    box.querySelectorAll("[data-folder]").forEach((el, i) => { el.hidden = !expand && i >= 3 && el.dataset.folder !== "0"; });
    cards.scrollTop = 0;
    fitBubble();
  };
  const account = data?.account;
  for (const btn of box.querySelectorAll("[data-folder]")) btn.onclick = async () => {
    if (box.dataset.busy || account !== data?.account) return;
    box.dataset.busy = "1";
    if (rest) rest.disabled = true;
    box.querySelectorAll("button").forEach(el => { el.disabled = true; });
    const groupId = Number(btn.dataset.folder);
    const candidateId = Number(btn.dataset.deed) || undefined;
    try {
      const r = await maid.api("POST", "/api/input/group", { messageId: choice.messageId, groupId, candidateId });
      if (account !== data?.account) return;
      remember(choice.candidates ? btn.textContent : list.find(g => g.id === groupId).title, r);
      if (box.isConnected && !$("#bubble").classList.contains("hidden")) {
        say(r.text, { stay: collapsed, groupChoice: r.groupChoice, changes: r.changes ?? [],
          undo: r.undoable ? r.messageId : null, buttons: clashButtons(r), sound: r.undoable ? "ding" : null });
      }
      maid.changed();
    } catch (e) {
      delete box.dataset.busy;
      if (rest) rest.disabled = false;
      box.querySelectorAll("button").forEach(el => { el.disabled = false; });
      if (box.isConnected) $("#bubbleText").textContent = errText(e);
    }
  };
  cards.appendChild(box);
  cards.scrollTop = 0;
}
// Контурные значки интерфейса. Названия и реплики всегда остаются текстом.
function cardGlyph(key) {
  const paths = {
    event: "M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18M8 14h1m5 0h1",
    task: "M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h10M9 10l3 3 9-9",
    diary: "M12 6Q7 3 2 5v15q5-2 10 1 5-3 10-1V5q-5-2-10 1v15",
    edit: "m4 16 13-13 4 4L8 20l-5 1zM14 6l4 4",
    right: "m9 6 6 6-6 6",
    arrow: "M4 12h16m-6-6 6 6-6 6",
    check: "m5 12 4 4 10-10",
    date: "M3 20v-8h18v8zM3 15q2.25 3 4.5 0 2.25 3 4.5 0 2.25 3 4.5 0 2.25 3 4.5 0M7 12V8m5 4V8m5 4V8M7 5V4m5 1V3m5 2V4",
    memory: "M12 19c-2 3-7 1-7-2-4-1-3-7 0-7C3 6 7 3 9 4q2-2 3 1 1-3 3-1c2-1 6 2 4 6 3 0 4 6 0 7 0 3-5 5-7 2V5M7 14q3 0 3 3m7-3q-3 0-3 3M5 10l2 1m12-1-2 1",
    metric: "M4 20V4m0 16h17M8 16v-4m5 4V6m5 10V9",
    money: "M19 7V4L5 6q-2 .2-2 2v10q0 2 2 2h16V8H5M21 12h-5a2 2 0 0 0 0 4h5",
    habit: "M4 10V8a3 3 0 0 1 3-3h13l-3-3M20 5l-3 3M20 14v2a3 3 0 0 1-3 3H4l3-3m-3 3 3 3",
    mark: "M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9ZM8 12l3 3 5-6",
    trait: "M12 2l8 3v6q0 6-8 11-8-5-8-11V5zM8 12l3 3 5-6",
    note: "M4 3h16v12l-6 6H4zM14 21v-6h6M8 8h8m-8 4h4",
    star: "m12 2 3 6.4 7 1-5 5 1 7-6-3.3-6 3.3 1-7-5-5 7-1z",
    warn: "M11 4Q12 2 13 4L22 19Q23 21 21 21H3Q1 21 2 19ZM12 10v4m0 3v.1",
    ref: "M5 19 19 5M6 5h13v13",
    moon: "M20.5 14A9 9 0 0 1 10 3.3 9 9 0 1 0 20.5 14Z",
    pin: "M9 3h7v3l-1 1 2 6 2 2H5l2-2 2-6-1-1V3zm3 12v6",
    receipt: "M5 3l3 2 4-2 4 2 3-2v18l-3-2-4 2-4-2-3 2zM9 9h6m-6 5h6",
    spark: "M12 2c1 7 3 9 10 10-7 1-9 3-10 10-1-7-3-9-10-10 7-1 9-3 10-10Z",
  };
  return `<svg class="card-glyph" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key] || paths.note}"/></svg>`;
}

function cardDay(day) {
  if (day === data?.day) return "Сегодня";
  const date = humanDay(day).split(",")[0];
  return data?.day?.slice(0, 4) === day.slice(0, 4) ? date : date + " " + day.slice(0, 4);
}

function bubbleCard(c, { rail = false, common = false } = {}) {
  const name = KIND[c.kind]?.[1] ?? c.kind;
  const el = document.createElement("div");
  el.className = `card k-${c.kind} go`;
  el.title = `${name} · Открыть в приложении`;
  const ref = amendKey(c.ref);
  if (ref) el.dataset.ref = ref;
  el.onclick = () => {
    hideBubble();
    maid.openSection(sectionOf(c));
  };
  const detail = amendCardDetail(c);
  const title = (s) => `<span class="card-title">${esc(s)}</span>`;
  const badge = (s) => s ? `<span class="card-detail">${esc(s)}</span>` : "";
  const meta = (s) => s ? `<span class="card-meta">${esc(s)}</span>` : "";
  const row = (a, b) => `<span class="card-pair">${a}${b}</span>`;
  const folder = c.group && !common ? folderBadge(c.group) : "";
  const v = c.view;
  const heading = title(c.title);
  let icon = "", body = heading + badge(detail), layout = "line";
  // Несколько записей всегда образуют одну ленту. В ней оставляем полную подпись сервера.
  if (rail) {
    layout = "rail";
    icon = c.kind;
    body += folder;
  } else if (v?.type === "move") {
    layout = "move";
    body = heading + `<span class="card-shift">${v.day ? meta(cardDay(v.day)) : ""}<s>${esc(v.before)}</s>${cardGlyph("arrow")}${badge(v.after)}</span>` + folder;
  } else if (c.kind === "task" && folder) {
    layout = "file";
    body = folder + `<span class="card-sheet">${body}</span>`;
  } else if (v?.type === "week") {
    layout = "week";
    const days = ["Пн","Вт","Ср","Чт","Пт","Сб","Вс"].map((day, i) =>
      `<span${v.days.includes(String(i + 1)) ? ' class="chosen"' : ""}>${day}</span>`).join("");
    const info = [!v.times.length && v.quiet && "Без напоминаний", v.perDay > 1 && `×${v.perDay} в день`,
      v.end && (v.end === data?.day ? "Последний день" : `до ${cardDay(v.end)}`)].filter(Boolean).join(" · ");
    body = row(heading, badge(v.times.join(", "))) + `<span class="card-week" aria-label="${esc(detail)}">${days}</span>` + meta(info);
  } else if (v?.type === "steps") {
    layout = "steps";
    const bars = Array.from({ length: Math.min(v.total, 12) }, (_, i) => `<i${i < v.count ? ' class="filled"' : ""}></i>`);
    body = row(heading, badge(v.count ? `${v.count} из ${v.total}` : "Пропуск"))
      + `<span class="card-steps" aria-hidden="true">${bars.join("")}</span>` + meta(cardDay(v.day) + v.amount);
  } else if (v?.type === "date") {
    layout = "greet";
    const day = humanDay(v.day).split(",")[0];
    body = cardGlyph("spark") + heading + row(badge(v.yearly ? day : day + " " + v.day.slice(0, 4)), badge(v.yearly ? "Каждый год" : ""));
  } else if (c.kind === "diary") {
    layout = "quote";
    body = title(`«${detail || c.title}»`) + (v?.day ? badge(cardDay(v.day)) : "") + (detail ? meta(c.title) : "");
  } else if (c.kind === "note") {
    layout = "sticky";
    icon = "pin";
    body = heading + meta(detail);
  } else if (v?.type === "value") {
    layout = "value";
    const sleep = v.key === "sleep_hours" && v.unit === "ч";
    const value = sleep ? dur(v.value * 3600) : [v.value.toLocaleString("ru-RU"), v.unit].filter(Boolean).join(" ");
    body = row(`<strong>${esc(value)}</strong>`, heading + cardGlyph(sleep ? "moon" : "metric"));
  } else if (v?.type === "receipt") {
    layout = "receipt";
    const sum = (v.income ? "+" : "−") + v.amount.toLocaleString("ru-RU", { maximumFractionDigits: 8 }) + " " + (v.currency === "RUB" ? "₽" : v.currency);
    body = row(cardGlyph("receipt"), heading) + (v.category !== c.title ? meta(v.category) : "")
      + row(badge(cardDay(v.day)), `<strong>${esc(sum)}</strong>`);
  } else if (c.kind === "trait") {
    layout = "quote";
    body = c.title === "Обращение" && detail
      ? meta("Теперь Рина скажет") + title(`«Доброе утро, ${detail}!»`)
      : meta("Рина о вас") + title(`«${c.title}»`) + meta(detail);
  } else {
    icon = c.kind;
    body += folder;
  }
  el.dataset.layout = layout;
  el.innerHTML = (icon ? `<span class="card-icon">${cardGlyph(icon)}</span>` : "") + `<span class="card-body">${body}</span>`;
  return el;
}
// Отмена из меню и из старых ответов без карточек идёт по исходному сообщению.
async function bubbleUndo(undo, btn) {
  if (btn.disabled) return;
  btn.disabled = true;
  const run = amendRun;
  if (run) { run.busy = true; amendBusy(true); }
  try {
    const r = await maid.api("POST", "/api/undo", { messageId: undo });
    const h = chatLog.findLast((x) => x.undo === undo);
    if (h) {
      h.undone = true;
      try { localStorage.setItem(HIST_KEY, JSON.stringify(chatLog)); } catch {}
      if (!$("#chatHist").classList.contains("hidden")) drawHistory();
    }
    maid.changed();
    if (!btn.isConnected || $("#bubble").classList.contains("hidden")) return;
    lpClose({ quiet: true }); // отменили запись — её график уходит
    play("send");
    say(r.text, { ms: 6000, mood: rinaMood("reply_undo"), stay: collapsed });
  } catch (e) {
    if (!btn.isConnected || $("#bubble").classList.contains("hidden")) return;
    play("oops");
    if (run) amendErr(errText(e));
    else say(errText(e), { kind: "error", ms: 6000 });
  } finally {
    if (run && run === amendRun) { run.busy = false; amendBusy(false); }
    btn.disabled = false;
  }
}
/** Вечернее письмо и статистика живут вместе. Узел кнопки отличает даже повторное открытие того же письма. */
async function lpSummaryFetch(thanks) {
  const day = thanks.dataset.evening;
  const account = data?.account;
  const here = () => thanks.isConnected && !$("#bubble").classList.contains("hidden") && account === data?.account
    && !collapsed && cfg.clock !== "off" && !lp?.manual && miniPlanId === null && !planMenu && !ubOn();
  if (!here() || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  try {
    const panel = await maid.api("GET", `/api/summary?day=${day}`);
    if (here() && panel?.mode === "summary" && panel.summary) lpOpen({ panel: { ...panel, evening: true } });
  } catch {
    if (!here()) return;
    // Ошибка статистики не заменяет письмо и не мешает поставить оценку.
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Загрузить итог ещё раз";
    retry.onclick = () => { retry.remove(); void lpSummaryFetch(thanks); };
    thanks.before(retry);
    fitBubble();
  }
}

// Основное действие справа. Индекс data-i указывает на исходную команду и не зависит от её места в строке.
function bubbleButtons(buttons, { plan, notice, undo, weighty, changes, links = false }) {
  if (plan?.note) return amendFooter(plan);
  if (buttons[0]?.ack) return `<button class="main reminder-ok" data-i="close">${esc(buttons[0].text)}</button>`;
  const close = weighty ? '<button class="ghost life" data-i="close" title="Закрыть" aria-label="Закрыть"><svg viewBox="0 0 24 24" aria-hidden="true"><circle class="life-ring" cx="12" cy="12" r="10"/><path class="x" d="M8.5 8.5l7 7M15.5 8.5l-7 7"/></svg></button>' : "";
  const mail = buttons.findIndex(x => x.mailNav);
  if (mail >= 0) {
    // Собственные действия письма (утренний план, звёзды и «Спасибо») остаются отдельным рядом.
    const actions = mail ? bubbleButtons(buttons.slice(0, mail), { plan, notice, undo, weighty, changes, links }) : "";
    return actions + `<div class="mail-nav">${mail ? "" : close}<button class="ghost" data-i="${mail}" title="Отметить все письма прочитанными и открыть историю">${esc(buttons[mail].text)}</button><button class="${mail ? "" : "main"}" data-i="${mail + 1}">${esc(buttons[mail + 1].text)}</button></div>`;
  }
  const evening = buttons.find(x => x.evening);
  const rows = buttons.map((x, i) => {
    if (x.evening) return "";
    if (x.tariff) return `<button class="card-tariff" data-i="${i}">${cardGlyph("star")}${esc(x.text)}${cardGlyph("right")}</button>`;
    if (x.explain) return `<button class="card-action" data-i="${i}">${cardGlyph(x.glyph)}<span>${esc(x.text)}<span class="card-meta">${esc(x.explain)}</span></span></button>`;
    if (x.text?.startsWith("➜ Сдвинуть")) return `<button class="main card-forward" data-i="${i}">${cardGlyph("arrow")}${esc(x.text.slice(2))}</button>`;
    if (x.auto) return `<button class="auto" data-i="${i}" title="Пока курсор на облачке — ждёт"><span class="fill"></span><span class="lbl">${esc(x.text)}</span></button>`;
    if (/^rate:/.test(x.data ?? "")) return `<button class="rate-star" data-i="${i}" title="${esc(x.text)} из 10" aria-label="Оценить день на ${esc(x.text)} из 10"><img src="../assets/star.png" alt="" draggable="false" /></button>`;
    const label = notice ? x.text.replace(/^(?:✅|✖|⏰)\s*/u, "") : x.text;
    return `<button data-i="${i}"${x.less ? ' class="ghost less"' : ""}>${esc(label)}</button>`;
  });
  if (evening) return rows.join("") + `<button class="main reminder-ok" data-i="close" data-evening="${esc(evening.evening)}">${esc(evening.text)}</button>`;
  const back = undo ? '<button data-i="undo">↩ Отменить</button>' : "";
  if (amendRun || plan) return rows.join("") + amendFooter(plan);
  if (buttons.some(x => x.tariff || x.explain) || (links && !rows.length)) return rows.join("") + amendFooter(null, back);
  // Одноразовые действия (вернуть удалённое, отменить перенос) не конкурируют с закрытием.
  if (!rows.length && (undo || notice || changes.length)) return amendFooter(null, back);
  if (!undo && rows.length === 1 && (buttons[0].less || /^↩ (?:Вернуть|Отменить)$/.test(buttons[0].text))) {
    return amendFooter(null, rows[0]);
  }
  return rows.join("") + back + close;
}

function say(text, { kind = "", label = "", hero = null, plan = null, block = "", retry = null, buttons = [], emotion = "neutral", ms = 14000, changes = [], refs = [], undo = null, sound = null, days = [], mood: as = null, quiet = false, brief = false, heard = "", notice = null, proposal = null, groupChoice = null, timeChoice = null, stay = false, drawing = null, tour = false } = {}) {
  // В экскурсии говорит только она. Ночью ответы и напоминания по-прежнему видны.
  if (touring && !tour) return;
  if (napping) wakeDayNap();
  ibToastOff(); // «Прочитано · ↩ Вернуть» над списком (inbox.js) — только у своего списка
  if (lp?.steps[0]?.evening) lpClose({ quiet: true });
  const b = $("#bubble");
  // Оповещение или ответ прерывает проделку до смены текста и позы.
  if (timeChoice) { ms = 0; heard = ""; text = `На когда поставить «${esc(timeChoice.title)}»?`; }
  if (groupChoice) {
    ms = 0;
    heard = "";
    text = groupChoice.candidates ? `Какое дело «${esc(groupChoice.title)}» перенести?`
      : groupChoice.count > 1 ? `Куда добавить ${groupChoice.title}?`
      : `«${esc(groupChoice.title)}» — в какую группу?`;
  }
  if (b.dataset.prank) widgetPranks.stop();
  delete b.dataset.quip;
  delete b.dataset.trackask; // вопрос про учёт времени (trackask.js) сменило другое облачко — это не ответ
  delete b.dataset.hg; // письмо группы привычек (groupask.js) сменило другое облачко
  stopProposal();
  bubblefxStop(); // прошлое превращение облачка (bubblefx.js) — сразу
  if (proposal && proposal.status !== "open") proposal = null;
  // stay — ответ на строку свёрнутого виджета: облачко над головой, панель остаётся свёрнутой.
  if (text !== "…" && !stay) openForMessage();
  // Ответ на вопрос со ссылками на дни: строку «📅 …» заменяют кнопки дней.
  if (days.length) text = text.replace(/\n📅 .*$/, "");
  // Вид облачка (ревью облачков 30.11.2026, «Шесть типов»): метка сверху с точкой цвета вида — письмо, вопрос, сводка,
  // праздник, ошибка; у реплики метки нет. Цвет облачка от эмоции больше не зависит (всегда белое).
  const k = bubbleKind(kind, buttons, text);
  if (k === "error") { ms = ms && Math.max(ms, 8000); sound ??= "oops"; }
  // Ошибка с повтором (решение владельца 44): «Повторить» — главной кнопкой, облачко висит до ответа; нет связи — повторю сама,
  // как только связь вернётся (failFlush), и облачко сменится на «Связь вернулась — сделала ✓».
  let queued = false;
  if (k === "error" && retry && !/^Сервер ещё не умеет/.test(text)) { // старый сервер — повтор не поможет
    queued = failOffline(text);
    if (queued) { failQueue.push(retry); text = FAIL_LATER; }
    buttons = [{ text: "Повторить", run: () => failRetryNow(retry) }, ...buttons];
    ms = 0;
  }
  const lb = $("#bubbleLabel");
  lb.textContent = label || BUBBLE_LABEL[k] || "";
  lb.classList.toggle("hidden", !lb.textContent || text === "…");
  // Слова с характером (wordfx.js): пометки «[крик]слово[/]» разбираются только в своих репликах — lineItem() ставит перед
  // такой невидимый знак WORDFX_OWN. Дальше text — чистый, marked — с пометками. Чужой текст (ответ сервера, названия) не трогаем.
  const own = text.startsWith(WORDFX_OWN);
  if (own) text = text.slice(WORDFX_OWN.length);
  const marked = text;
  if (own) text = wordfxStrip(text);
  // Ответ без карточек — текст целиком; с карточками — только первая строка (остальное показывают карточки).
  // С вопросом «добавить?» или «Сдвинуть на …?» (план лёг на занятое время) — ещё и сам вопрос (последняя строка).
  const ask = proposal || text.split("\n").at(-1).startsWith("⚠ ");
  // Строка «⏳ В списке появится за 7 дней …» (решение 57: записанное дальше недели в списке пока не видно) — тоже остаётся.
  const shownOf = (t) => {
    if (!changes.length) return t;
    const ls = t.split("\n");
    const wait = ls.slice(1).find((l) => l.startsWith("⏳ "));
    return ls[0] + (wait ? "\n" + wait : "") + (ask && ls.at(-1) !== wait ? "\n" + ls.at(-1) : "");
  };
  const plain = shownOf(text);
  // Правила вкуса (bubblefx.js): эффект — слова или превращение облачка — не чаще одной реплики из трёх, не в серьёзном,
  // не при настройке «Эффекты: тихо». Слова с характером (wordfx.js) оживают только в короткой реплике без вопроса; иначе пометки просто сняты.
  const fxAllow = text !== "…" && bubblefxAllow(plain);
  const fxOn = fxAllow && marked !== text && !proposal && plain.length <= WORDFX_LONG;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // В личном названии даже <b> — часть текста. HTML Telegram сюда не попадает.
  const format = buttons[0]?.ack ? esc : (s) => planRows(tgHtml(s)).replace(/\n⚠ (.+)$/, (all, line) =>
    ask && !proposal ? `<span class="card-alert">${cardGlyph("warn")}${line}</span>` : all);
  const mark = buttons[0]?.taskMark;
  // Длинный список сразу можно листать. Не заставляем ждать печати всех строк и не создаём узел на каждую букву.
  const longTaskList = mark?.titles.length > 1 && plain.length - mark.start > WORDFX_LONG;
  const movingMark = mark && !longTaskList && fxAllow && !still && cfg.typing !== "off";
  $("#bubbleText").innerHTML = mark ? taskNoteHtml(plain, mark, movingMark) : (heard ? `<div class="heard">🎙 ${esc(heard)}</div>` : "") + (fxOn ? wordfxHtml(format(shownOf(marked))) : format(plain));
  // fxb (текст не обрезается: слову с эффектом нужно место вокруг) ставит fitBubble — только пока облачку хватает высоты.
  $("#bubbleText").dataset.fx = (fxOn || movingMark) && $("#bubbleText .fx") ? "1" : "";
  $("#bubbleText").classList.remove("fxb");
  $("#bubbleText").classList.toggle("still", still);
  // Печать по буквам: не у «…», вопросов с полосой и кнопок-самонажатий (у них свои таймеры), не при «меньше движения».
  stopType();
  // «Пора» (ревью облачков, макет 10): крупное время и название рядом, строка о плане ниже — вместо текста, без печати.
  if (hero) $("#bubbleText").innerHTML = `<div class="b-hero"><b class="b-time">${esc(hero.time)}</b><span class="b-what">${tgHtml(hero.title)}</span></div>${hero.sub ? `<div class="b-sub">${esc(hero.sub)}</div>` : ""}`;
  const typed = cfg.typing !== "off" && text !== "…" && !proposal && !buttons.some((x) => x.auto) && !still && !hero && !longTaskList;
  // В коротком напоминании выделяем название, когда видны и время, и кнопка.
  // У списка оставляем прежнее появление маркеров по очереди, вместе со строками.
  if (typed && buttons[0]?.ack && (fxOn || movingMark) && !(mark?.titles.length > 1)) {
    for (const fx of $("#bubbleText").querySelectorAll(".fx-mark.fx")) fx._afterLine = true;
  }
  // Походка букв по эмоции: радостные впрыгивают, строгие впечатываются, грустные оседают… (style.css, «походка букв»).
  $("#bubbleText").dataset.gait = typed && cfg.fx !== "quiet" ? TYPE_GAIT[emotion] ?? "neutral" : "";
  const tw = typed ? planType($("#bubbleText"), plain.length > 140 ? 2.5 : 1, !!$("#bubbleText").dataset.gait) : null;
  if (!tw && fxOn) wordfxStatic($("#bubbleText")); // без печати помеченные слова сразу в конечном виде
  const late = tw ? tw.total : 0; // карточки и кнопки — когда текст допечатан
  const cards = $("#bubbleCards");
  cards.innerHTML = "";
  if (timeChoice) mountTimeChoice(cards, timeChoice);
  if (groupChoice) mountFolderChoice(cards, groupChoice);
  const common = changes.length > 1 && changes[0].group && changes.every(c => c.group?.id === changes[0].group.id);
  if (common) cards.insertAdjacentHTML("beforeend", folderBadge(changes[0].group));
  cards.scrollTop = 0;
  if (changes.some(c => c.group)) widgetTaskGroups.focusReply(changes);
  changes.forEach((c, i) => {
    const el = changes.length > 1 ? bubbleCard(c, { rail: true, common }) : bubbleCard(c);
    el.style.animationDelay = `${late + 160 + i * 140}ms`;
    cards.appendChild(el);
    typeTimers.push(setTimeout(() => play("pop"), late + 160 + i * 140));
  });
  // Блок данных под фразой, например строки утреннего плана.
  if (changes.length === 1 && changes[0].groupOptions?.length && !proposal && !buttons.length) {
    const c = changes[0];
    const options = document.createElement("div");
    options.className = "folder-choices";
    const account = data?.account;
    for (const g of c.groupOptions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.title = `Перенести в «${g.title}»`;
      btn.innerHTML = folderBadge(g);
      btn.onclick = () => {
        if (account !== data?.account || !data?.task_groups?.some(x => x.id === g.id && x.title === g.title)) return;
        options.querySelectorAll("button").forEach(el => { el.disabled = true; });
        widgetTaskGroups.moveSaved(account, c.ref.id, g);
      };
      options.appendChild(btn);
    }
    cards.appendChild(options);
  }
  if (block) {
    const el = document.createElement("div");
    el.className = "b-block";
    el.innerHTML = block;
    el.style.animationDelay = `${late + 120}ms`;
    cards.appendChild(el);
  }
  // Задачи, которые уже есть и о которых ответ (taskref.js): «↗ название» — щелчок ведёт к строке в списке.
  taskRefsOf(refs).forEach((r, i) => {
    const el = taskRefCard(r);
    el.style.animationDelay = `${late + 160 + (changes.length + i) * 140}ms`;
    cards.appendChild(el);
  });
  for (const d of days) {
    const el = document.createElement("button");
    el.className = "card day";
    el.innerHTML = cardGlyph("event") + esc(humanDay(d).split(",")[0]) + cardGlyph("ref");
    el.onclick = () => maid.openSection(`/diary/${d}`); // день дневника — в полной версии на ПК, не в браузере
    cards.appendChild(el);
  }
  // Вопрос «добавить?»: пункты (у нескольких — галочки, по умолчанию отмечены все).
  if (proposal?.group) {
    // У длинной записи не прячем состав группы в конце прокручиваемого списка.
    cards.prepend(proposalGroupCard(proposal));
    cards.scrollTop = 0;
  } else if (proposal) {
    const list = document.createElement("div");
    list.className = "prop-list";
    const many = proposal.items.length > 1;
    list.innerHTML = proposal.items.map((it, i) => `<label class="prop-item${many ? "" : " one"}">${many ? `<input type="checkbox" data-pi="${i}"${proposal.picked.includes(i) ? " checked" : ""}>` : ""}<span><b>${esc(it.title)}</b>${it.detail ? `<i>${esc(it.detail)}</i>` : ""}</span></label>`).join("");
    list.style.animationDelay = `${160 + changes.length * 140}ms`;
    cards.appendChild(list);
  }
  // ✕ с кольцом времени — только у важного: записи и карточки, «Отменить» (что-то записала), дни, напоминания, кнопки (кроме самонажатия), длинный текст.
  // Короткие реплики (тык по горничной, «привет», «вернула ✓») уходят сами — без ✕ и кольца.
  // Нарисованная по просьбе картинка (сервер: draw.ts) — под текстом; щелчок — крупнее.
  if (drawing?.data) {
    const src = `data:${drawing.mime};base64,${drawing.data}`;
    drawingCache.set(drawing.id, Promise.resolve({ src, title: drawing.title || "" }));
    const img = document.createElement("img");
    img.className = "b-drawing";
    img.src = src;
    img.alt = drawing.title || "Картинка";
    img.title = (drawing.title ? drawing.title + " — " : "") + "щёлкните, чтобы увеличить";
    img.style.animationDelay = `${late + 160}ms`;
    img.onclick = () => img.classList.toggle("big");
    cards.appendChild(img);
  }
  amendMount({ undo, changes, proposal, text, plan });
  sleepAskMount(null); // вопрос о времени сна (sleepask.js) — у прошлого облачка; этому его ставит afterTyping
  const weighty = !!(drawing || changes.length || taskRefsOf(refs).length || days.length || undo || notice || buttons.some((x) => !x.auto) || plain.length > 140 || (ms === 0 && text !== "…"));
  const acts = $("#bubbleActions");
  acts.innerHTML = proposal?.group ? proposalGroupButtons(proposal, undo) : proposal
    ? `<button class="prop-no" data-p="decline" title="Пока курсор на облачке — ждёт"><span class="fill"></span><span class="lbl">Не надо</span></button>`
      + (proposal.remind ? `<button class="prop-yes" data-p="remind">${cardGlyph("check")}${esc(proposal.remind.label)}</button>` : "")
      + `<button class="prop-yes main" data-p="add">${cardGlyph("check")}${esc(proposal.add)}</button>`
      + (undo ? `<button data-i="undo">↩ Отменить</button>` : "")
    : bubbleButtons(buttons, { plan, notice, undo, weighty, changes, links: !!(days.length || taskRefsOf(refs).length) });
  // Напоминание из ящика (inbox.js): любая кнопка или ✕ — прочитано; без кнопок — если курсор задержался на облачке.
  if (groupChoice) {
    const rest = cards.querySelector("[data-rest]");
    if (rest) acts.prepend(rest);
  }
  b.dataset.notice = notice ?? "";
  // Второстепенная кнопка «Не надо» и навигация по письмам не превращают сообщение в вопрос.
  const asks = buttons.filter((x) => !x.less && !x.mailNav);
  b.dataset.choices = asks.length ? "1" : ""; // вопрос с кнопками: щелчок по горничной закрывает, но не читает (maidClick)
  if (groupChoice || timeChoice) b.dataset.choices = "1";
  b.dataset.ask = bubbleAsk(buttons); // о чём вопрос: ответили галочкой в списке — облачко закроется (answeredInList)
  delete b.dataset.askDue;
  taskNote = null;
  $("#inbox").classList.add("away"); // пока говорит — значок не мешает облачку
  b.onmouseenter = notice && !asks.length && !plan
    ? () => setTimeout(() => { if (b.dataset.notice === String(notice) && !b.classList.contains("hidden")) inboxRead(notice); }, 1200)
    : null;
  if (proposal) startProposal(proposal, undo, (reply) => remember(`Создать группу «${proposal.group.title}»`, reply));
  stopAuto();
  acts.querySelectorAll("button").forEach((btn) => {
    if (btn.dataset.p || btn.hasAttribute("data-rest")) return; // кнопки вопроса «добавить?» — startProposal
    if (btn.dataset.i === "more") return; // обработчик меню — answer-menu.js
    btn.onclick = async () => {
      // Кнопка, после которой облачко остаётся (например, выбор дня переноса).
      const kept = /^\d+$/.test(btn.dataset.i ?? "") ? buttons[Number(btn.dataset.i)] : null;
      if (kept?.keep && kept.run) return kept.run();
      const markedReminder = buttons[0]?.ack && $("#bubbleText .fx-mark.fx.go:not(.cut)");
      b.dataset.ask = ""; // ответили в облачке — «вижу-вижу» не нужно
      if (notice) inboxRead(notice);
      if (btn.dataset.i === "close") {
        hideBubble();
        if ((groupChoice || timeChoice) && !cards.querySelector(".folder-choices[data-busy]"))
          void maid.api("POST", `/api/messages/${(groupChoice ?? timeChoice).messageId}/dismiss`).catch(() => {});
        const reply = buttons[0]?.ack && softReaction(buttons[0]);
        if (reply) say(reply.t, { mood: reply.m, ms: 2400, quiet: true, brief: true, stay: collapsed });
        // Золотой отблеск завершает акцент в том же напоминании. Дополнительного
        // розыгрыша или звука нет, собственный эффект короткого ответа приоритетнее.
        if (reply && markedReminder && !still && cfg.fx !== "quiet" && !BUBBLEFX_SERIOUS.test(reply.t)
          && !$("#bubbleText").dataset.fx && !bubblefxRun) {
          b.classList.add("reminder-answer");
        }
        return;
      }
      if (btn.dataset.i === "undo") {
        if (proposal?.group) {
          // Отмена исходной записи и создание группы не должны уйти одновременно.
          stopProposal();
          acts.querySelectorAll("button[data-p]").forEach(action => { action.disabled = true; });
        }
        return bubbleUndo(undo, btn);
      }
      const x = buttons[Number(btn.dataset.i)];
      // Кнопка из самого виджета (не из уведомления сервера) — своё действие.
      if (x.run) {
        hideBubble();
        return x.run();
      }
      let m;
      try {
        if ((m = x.data.match(/^trait:(\d+):(yes|no)$/))) {
          // Закономерность из уведомления: добавить в дебафы профиля или нет.
          const r = await maid.api("POST", `/api/traits/${m[1]}`, { status: m[2] === "yes" ? "active" : "declined" });
          say(r.text || "Готово", { ms: 5000 });
          maid.changed();
        } else if (/^you:\w+:\w+$/.test(x.data)) {
          // Вопрос Рины о вас и «Записать в профиль?» (you.ts youButton): ответ — её словами; «Не скажу» / «Нет» — без радости.
          const r = await maid.api("POST", "/api/you/button", { data: x.data });
          say(r.text, { ms: 5000, mood: rinaMood(/:(never|no|later)$/.test(x.data) ? "bg_you_answer_no" : "bg_you_answer") });
          maid.changed();
        } else if ((m = x.data.match(/^rate:(\d{4}-\d{2}-\d{2}):(\d+)$/))) {
          // Оценка дня под вечерним итогом (звёзды, 1–10): звёзды зажигаются по одной и по ступени оценки осыпаются,
          // подпрыгивают или летят к горничной (rate.js); ответ сервера — когда анимация закончилась.
          const account = data?.account;
          const shown = rateShow(Number(m[2]));
          const r = await maid.api("POST", "/api/rate", { day: m[1], value: Number(m[2]) });
          rememberDayRating(account, m[1], Number(m[2]));
          maid.changed();
          await shown;
          // Пока летели звёзды, человек мог закрыть итог или открыть другое письмо.
          if (!btn.isConnected || b.classList.contains("hidden") || account !== data?.account) return;
          const follow = thanks && lp?.steps[0]?.evening ? buttons.filter(x => x.evening || x.mailNav) : [];
          say(r.text, { ms: 5000, mood: rinaMood(rateEv(Number(m[2]))), buttons: follow });
        } else hideBubble();
      } catch (e) {
        say(errText(e), { kind: "error", retry: () => btn.onclick(), ms: 6000 });
      }
    };
  });
  b.className = `bubble ${emotion}`;
  if (k) b.dataset.kind = k; else delete b.dataset.kind;
  b.dataset.failq = queued ? "1" : "";
  // Ряд оценки и выбор интервала живут по своим правилам. У вопроса крестик закрывает его без ответа.
  const thanks = acts.querySelector("[data-evening]");
  const main = thanks ?? acts.querySelector(":scope > button[data-i]:not(.ghost,.rate-star,.auto,.card-action,.card-tariff,[data-i=undo])");
  if (main) {
    main.classList.add("main");
    if (!thanks && (notice || retry) && !buttons[0]?.ack && !acts.querySelector(".rate-star,.auto,.answer-footer")) {
      const close = acts.querySelector("[data-i=close]");
      if (close) { close.classList.add("choice-close"); acts.prepend(close); }
      const nav = acts.querySelector(".mail-nav");
      if (nav) nav.before(main); else acts.append(main);
    }
  }
  // Превращение облачка (bubblefx.js) — если слова с характером в этой реплике не играют; линии уныния — у каждой грустной.
  const bx = fxAllow && $("#bubbleText").dataset.fx !== "1" ? bubblefxPick({ emotion, heard, plain, weighty }) : null;
  if (bx || $("#bubbleText").dataset.fx === "1") bubblefxUsed();
  if (emotion === "sad" && text !== "…") bubblefxMark("gloom", 2800);
  // Походка букв: буква впрыгивает со сдвигом и увеличением и на миг выступает за край текста — у обрезанного текста от этого
  // мигала полоса прокрутки и текст дёргался (20.11.2026). Весь текст помещается — обрезку снимает fitBubble (fxb), как у слов
  // с характером. Мерить сейчас: буквы ещё не двигаются.
  const tx = $("#bubbleText");
  if (mark) tx.scrollTop = 0;
  tx.dataset.fits = tx.dataset.gait && tx.scrollHeight <= tx.clientHeight + 1 ? "1" : "";
  $("#stage").classList.remove("bubble-side"); // новая реплика — место облачку выбирается заново (placeBubble)
  placeBubble();
  fitBubble();
  if (tw) runType(tw, emotion, brief);
  if (thanks) void lpSummaryFetch(thanks);
  // Кнопка с самонажатием (auto: секунды) — облачко держит она, своего таймера нет.
  const autoBtn = acts.querySelector("button.auto");
  if (autoBtn) {
    startAuto(autoBtn, buttons[Number(autoBtn.dataset.i)].auto * 1000);
    ms = 0;
  }
  // Реакция горничной: записала что-то — пишет, отметила — галочка, иначе по эмоции ответа.
  if (text !== "…") {
    const marked = changes.some((c) => c.kind === "mark" || c.kind === "habit");
    // Записала только планы — «Есть!»; спокойный ответ списком (три строки с точками и больше) — читает свиток.
    // Позы — из набора Рины (reply_*: rinaset.js); выключенное событие — облачко без своей позы. mood: false — без позы
    // вовсе (тычок с выключенным событием); quiet — без звука позы (у события звук «без звука» или файл).
    const emo = Object.hasOwn(EMOTION_MOOD, emotion) ? emotion : "neutral";
    const pick = as === false ? null : as ?? (marked ? rinaPose("reply_marked") : changes.length ? rinaPose(changes.every((c) => c.kind === "event") ? "reply_plans" : "reply_write")
      : emo === "neutral" && listy(text) ? rinaPose("reply_list") : rinaPose("reply_" + emo));
    // Эмоция держится, пока висит облачко (уходит в hideBubble); «стираю память» — свой один показ.
    if (pick) {
      react(pick, pick === "forget" ? 0 : 30 * 60_000, quiet);
      moodOfBubble = pick !== "forget";
    }
    // «Стираю память»: облачко с ответом — когда сойдёт засветка (щелчок + ~0,9 с), а не одновременно со вспышкой.
    if (pick === "forget") {
      b.classList.add("after-flash");
      setTimeout(() => b.classList.remove("after-flash"), FORGET.click + 900);
    }
  }
  if (mood === "polish" && !moodOfBubble) settle(); // сообщение без своей позы тоже прерывает утренний чай
  // Своего звука-файла нет — облачко появляется со своим звуком (настройка «Звук облачка»); у «…» (думает) — тихо.
  if (sound) play(sound);
  else if (text !== "…" && !brief) bubbleSound();
  if (changes.some((c) => c.kind === "event")) farPlanSoon(changes);
  stopLife();
  // Вопрос «добавить?» облачко закрывает сам (полоса на «Не надо»).
  if (proposal) ms = 0;
  // Длинный текст висит дольше (время на чтение), а под курсором не пропадает вовсе — см. startLife.
  if (ms) {
    const total = ms + changes.length * 900 + Math.min(60000, Math.max(0, plain.length - 120) * 55);
    // Время жизни пошло — когда текст допечатан.
    if (typing) typing.then = () => startLife(total, weighty, brief);
    else startLife(total, weighty, brief);
  }
  // Превращение — когда текст допечатан.
  if (bx) {
    if (typing) { const then = typing.then; typing.then = () => { then?.(); bubblefxStart(bx); }; }
    else bubblefxStart(bx);
  }
}

// --- печать текста в облачке: буквы появляются по одной, тихий «бип» на каждые 2–3 буквы (как речь персонажей в играх) ---
// Место под текст занято сразу (буквы просто невидимы), поэтому облачко не прыгает. Щелчок по облачку — весь текст сразу.
const TYPE_CPS = { slow: 22, normal: 35, fast: 60 }; // знаков в секунду (настройка «typeSpeed»)
// Высота «бипа» — своя у всех 11 эмоций сервера (personas.ts, EMOTIONS) и у местных (excited, love, angry, annoyed).
const TYPE_PITCH = { neutral: 1, happy: 1.18, proud: 1.1, worried: 0.92, stern: 0.78, sleepy: 0.7, surprised: 1.3, sad: 0.82, teasing: 1.08, awkward: 1.22, deadpan: 0.88,
  excited: 1.25, love: 1.12, angry: 0.78, annoyed: 0.85 };
// Походка букв по эмоции (style.css): как появляется каждая буква. Эмоции без своей походки — ближайшая из шести.
const TYPE_GAIT = { happy: "happy", excited: "happy", proud: "happy", love: "happy", stern: "stern", angry: "stern", annoyed: "stern",
  sad: "sad", sleepy: "sad", surprised: "surprised", awkward: "surprised", teasing: "teasing", neutral: "neutral", worried: "neutral", deadpan: "neutral" };
let typing = null;
let typeTimers = [];
function planType(box, speed, gait = false) {
  const chars = [];
  // gait — походка букв: буквы слова лежат в .gw (слово не рвётся на строки, буквы двигаются). Не у слов с характером
  // (у них своё движение) и не у слов длиннее 24 знаков (ссылки — им нужно переноситься где угодно).
  const walk = (n, fx = false) => {
    for (const c of [...n.childNodes]) {
      if (c.nodeType === 3) {
        const frag = document.createDocumentFragment();
        for (const part of gait && !fx ? c.data.split(/(\s+)/) : [c.data]) {
          const word = gait && !fx && part && !/\s/.test(part) && [...part].length <= 24 ? document.createElement("span") : null;
          if (word) word.className = "gw";
          for (const ch of part) {
            const sp = document.createElement("span");
            sp.className = "tw";
            sp.textContent = ch;
            (word ?? frag).appendChild(sp);
            chars.push(sp);
          }
          if (word) frag.appendChild(word);
        }
        c.replaceWith(frag);
      } else if (c.nodeType === 1 && !c.classList.contains("heard")) walk(c, fx || c.classList.contains("fx"));
    }
  };
  walk(box);
  wordfxPrep(box);
  // У помеченного слова (wordfx.js) свой темп: пауза перед ним, буквы медленнее или всё слово разом, пауза после.
  // Когда показать каждую букву: ровно по TYPE_CPS, после .!? — пауза 260 мс, после , ; : — 120 мс, перевод строки — 180 мс.
  const step = 1000 / ((TYPE_CPS[cfg.typeSpeed] ?? 35) * speed);
  let t = 0, tail = 0; // tail — когда кончится действие последнего помеченного слова (печать ждёт его и после последней буквы)
  const at = chars.map((sp) => {
    const now = t;
    const ch = sp.textContent;
    const pause = (/[.!?…]/.test(ch) ? 260 : /[,;:]/.test(ch) ? 120 : ch === "\n" ? 180 : 0) / speed;
    const fx = wordfxStep(sp, t, step, pause);
    if (fx) { t = fx.next; if (sp === sp._fx._last) tail = t; return fx.at; }
    t += step + pause;
    return now;
  });
  return { chars, at, total: Math.round(t), tail: Math.round(tail) };
}
function runType(tw, emotion, silent = false) {
  const b = $("#bubble");
  const pitch = (TYPE_PITCH[emotion] ?? 1) * 640;
  /** @type {any} */
  const run = (typing = { i: 0, t0: performance.now(), timer: 0, then: null, n: 0 });
  b.classList.add("typing");
  const finish = (cut) => {
    if (typing !== run) return;
    clearInterval(run.timer);
    for (const sp of tw.chars) sp.classList.add("on");
    wordfxFinish($("#bubbleText"), cut === true);
    typing = null;
    b.classList.remove("typing");
    b.removeEventListener("click", skip, true);
    run.then?.();
  };
  // Щелчок во время печати — дописать сразу; карточки и кнопки тоже сразу.
  const skip = (e) => {
    e.stopPropagation();
    typeTimers.forEach(clearTimeout);
    typeTimers = [];
    b.querySelectorAll(".card, .prop-list").forEach((el) => (el.style.animationDelay = "0ms"));
    finish(true);
  };
  run.skip = skip;
  b.addEventListener("click", skip, true);
  // Длинный текст выше облачка: печать уходит под край — облачко листается за ней, пока его не листнули рукой
  // так, что последняя буква ушла под край (листнули вниз — снова листается и держит её у нижнего края).
  const box = b.querySelector(".bubble-text");
  let follow = true, want = 0;
  // Где буква стоит в строке — по её слову: сама буква ещё летит (походка, эффект слова), её сдвиг дёргал прокрутку.
  const spot = (sp) => (sp.closest(".gw, .fw") ?? sp).getBoundingClientRect();
  // Обычный таймер, а не кадры отрисовки: печать идёт и когда окно не перерисовывается.
  const tick = () => {
    if (typing !== run) return;
    if (b.classList.contains("hidden")) return;
    if (box && Math.abs(box.scrollTop - want) >= 2) {
      want = box.scrollTop;
      const last = tw.chars[run.i - 1];
      follow = !last || spot(last).bottom <= box.getBoundingClientRect().bottom + 4;
    }
    const t = performance.now() - run.t0;
    let shown = null;
    while (run.i < tw.chars.length && tw.at[run.i] <= t) {
      const sp = tw.chars[run.i++];
      sp.classList.add("on");
      if (/\S/.test(sp.textContent)) shown = sp;
      wordfxShown(sp);
    }
    if (shown && follow && box) {
      const last = spot(tw.chars[run.i - 1]), r = box.getBoundingClientRect();
      if (last.bottom > r.bottom || last.top < r.top) { box.scrollTop += last.bottom - r.bottom; want = box.scrollTop; }
    }
    // «Бип»: у буквы помеченного слова — свой (высота, громкость, частота), у обычной — на каждый третий такт.
    if (!silent && shown && !wordfxBlip(shown, run.n, pitch) && run.n % 3 === 0) typeBlip(pitch);
    if (shown) run.n++;
    if (run.i >= tw.chars.length && t >= (tw.tail ?? 0)) finish();
  };
  run.timer = setInterval(tick, 16);
}
// Сначала Рина договаривает, потом выезжает левая панель (решение владельца 01.12.2026): два движения сразу спорили за взгляд.
// Печати нет (выключена, «меньше движения») — сразу. Печать оборвали новым ответом — панели старого ответа нет.
function afterTyping(fn) {
  if (!typing) return fn();
  const then = typing.then;
  typing.then = () => { then?.(); fn(); };
}
function stopType() {
  typeTimers.forEach(clearTimeout);
  typeTimers = [];
  if (!typing) return;
  clearInterval(typing.timer);
  // Перехватчик щелчков снимается вместе с печатью: иначе после нового say() он съедал нажатия на кнопки.
  $("#bubble").removeEventListener("click", typing.skip, true);
  typing = null;
  $("#bubble").classList.remove("typing");
}
// «Бип» речи: короткий квадратный тон с мягким фильтром, высота чуть гуляет.
function typeBlip(base) {
  if (cfg.mute || cfg.typing === "quiet") return;
  try {
    actx ??= new AudioContext();
    const t = actx.currentTime + 0.002;
    const o = actx.createOscillator(), f = actx.createBiquadFilter(), g = actx.createGain();
    o.type = "square";
    o.frequency.setValueAtTime(base * (0.9 + Math.random() * 0.22), t);
    f.type = "lowpass";
    f.frequency.value = 2200;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.045, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
    o.connect(f).connect(g).connect(sfxOut());
    o.start(t);
    o.stop(t + 0.07);
  } catch {}
}
function hideBubble() {
  if (lp?.steps[0]?.evening) lpClose({ quiet: true });
  taskNote = null;
  if (moodOfBubble) {
    moodOfBubble = false;
    clearTimeout(moodTimer);
    moodUntil = 0;
    settle();
  }
  stopType();
  stopLife();
  stopProposal();
  stopAuto();
  sleepAskHide(); // вопрос о времени сна (sleepask.js)
  amendHide(); // строка поправки отпускает фокус, черновик стирается (amend.js)
  bubblefxExit(); // превращённое облачко уходит по-своему: стекает, падает сдутым, роняет цветы (bubblefx.js)
  $("#bubble").classList.add("hidden");
  maid.hover(false);
  $("#inbox").classList.remove("away");
  refoldLater();
}

// Свёрнутый виджет и сообщение горничной: разворачивается, показывает его и, когда облачко ушло, сворачивается обратно.
// Если вы за это время сами взялись за панель (щелчок, чат, курсор на ней) — остаётся развёрнутым.
let refoldTimer = 0;
let openedForPrank = false;
function openForMessage(forPrank = false) {
  clearTimeout(refoldTimer);
  openedForPrank = forPrank;
  // Запись и открытый день под карточкой не прерываем, даже если пришёл ответ на предыдущее сообщение.
  if (!collapsed || miniPlanId !== null || Voice.on || micAction) return;
  autoOpened = true;
  foldAnimated(false);
}
function refoldLater() {
  if (!autoOpened) return;
  clearTimeout(refoldTimer);
  refoldTimer = setTimeout(function again() {
    if (!autoOpened || collapsed) return (autoOpened = false);
    if (widgetPranks.active || !$("#bubble").classList.contains("hidden")) return; // дождёмся конца проделки или нового сообщения
    // Курсор на панели или в чате (или в строке поправки, amend.js) что-то пишут — не трогаем, пока не отпустят.
    // После тычка панель сама оказывается под курсором. Взять её можно щелчком по самому списку.
    if ((!openedForPrank && $("#w").matches(":hover")) || document.activeElement === chatInput || chatInput.value.trim() || amendHeld() || sleepAskHeld()) return (refoldTimer = setTimeout(again, 1500));
    // Висит плашка «Не отправилось» (очередь чата) — тоже ждём: свернуть — значит спрятать ошибку.
    if (outbox.some((x) => x.state === "failed" || x.state === "login")) return (refoldTimer = setTimeout(again, 1500));
    autoOpened = false;
    foldAnimated(true);
  }, 900);
}
// Взялись за панель — она ваша: остаётся развёрнутой и после перезапуска.
$("#w").addEventListener("pointerdown", e => {
  if (autoOpened && !e.target.closest(".prank-layer")) { autoOpened = false; saveFold(); }
});
// Только на время показа. Сверяем отдельный снимок, не создавая новую запись под будильником.
let taskNote = null;
function dueForNote(t) {
  return t.due_date === data.day && t.title && (!t.status || t.status === "open")
    && !doneNow.has(t.id) && !taskDone.has(t.id) && !binTasks.has(t.id) && !leavingRows.has("t" + t.id);
}
function taskNoteList(tasks) {
  const titles = tasks.map(t => t.title);
  return { text: titles.join("\n"), titles };
}
// Маркер идёт только по названиям. Разметку из самих задач не разбираем, длинные строки переносятся.
function taskNoteHtml(text, { start, titles }, animate = false) {
  if (start < 0) return esc(text);
  let html = "", pos = 0;
  for (const title of titles) {
    if (!text.startsWith(title, start)) return esc(text);
    html += esc(text.slice(pos, start)) + `<span class="fx-mark task-mark ${animate ? "fx" : "go"}" data-fx="mark">${esc(title)}</span>`;
    pos = start + title.length;
    start = pos + 1;
  }
  return html + esc(text.slice(pos));
}
// Если состав поменялся во время печати, сохраняем отсчёт и кнопку у прежнего облачка.
function refreshSoftList(intro, body, titles = null) {
  const then = typing?.then;
  stopType();
  const text = intro + "\n" + body;
  if (titles) $("#bubbleText").innerHTML = taskNoteHtml(text, { start: intro.length + 1, titles });
  else $("#bubbleText").textContent = text;
  then?.();
  fitBubble();
}
function syncTaskNote() {
  if (!taskNote) return;
  const { day, account, ids, body, intro } = taskNote;
  if (day !== data.day || account !== data.account || !cfg.taskReminder) return hideBubble();
  const open = new Map(data.tasks.filter(dueForNote).map((t) => [t.id, t]));
  const tasks = ids.map((id) => open.get(id)).filter(Boolean);
  if (!tasks.length) return hideBubble();
  const next = taskNoteList(tasks);
  if (next.text === body) return;
  if (ids.length === 1) return hideBubble(); // изменилось название внутри фразы
  taskNote.body = next.text;
  refreshSoftList(intro, next.text, next.titles);
}

// Если дело отметили в списке, в Telegram или на сайте, закрываем напоминание и коротко реагируем.
// dataset.ask: «h:id:день» — привычка, «t:id» — задача (askDue — срок на момент вопроса); пусто — не вопрос.
function bubbleAsk(buttons) {
  if (buttons[0]?.ack) return buttons[0].ask ?? "";
  const m = buttons.map((x) => /^habit:(\d+):(\d{4}-\d{2}-\d{2}):/.exec(x.data ?? "")).find(Boolean);
  return m ? `h:${m[1]}:${m[2]}` : "";
}
// key — «h:id» (галочка привычки сегодня) или «t:id» (задача).
function answeredInList(key) {
  const b = $("#bubble");
  const ask = b.dataset.ask ?? "";
  if (!ask || b.classList.contains("hidden")) return;
  // «h:id» — галочка в списке (сегодня); «h:id:день» — отметка за этот день пришла с данными (askSettled).
  if (ask !== (/^h:\d+$/.test(key) ? `${key}:${data.day}` : key)) return;
  b.dataset.ask = "";
  if (b.dataset.notice) inboxRead(Number(b.dataset.notice));
  const v = lineItem("answered");
  say(v.t, { ms: 3500, mood: v.m });
}
// Данные дня обновились: на вопрос уже ответили в другом месте.
function askSettled() {
  const { ask = "", askDue } = $("#bubble").dataset;
  if (ask === "today") return syncTaskNote();
  let m = /^h:(\d+):(.+)$/.exec(ask);
  if (m && habitAnswered(Number(m[1]), m[2])) return answeredInList(ask); // и вчерашний вопрос, отмеченный за вчера
  m = /^t:(\d+)$/.exec(ask);
  if (m && !tailsOf().some((t) => t.id === Number(m[1]) && (!askDue || t.due_date === askDue))) return answeredInList(ask);
}
