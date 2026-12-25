// Чат с горничной (К-03, вынесено из widget.js как есть): строка чата, очередь отправки (outbox: localStorage + IndexedDB,
// повтор, «когда появится связь»), история ответов, картинки, кнопки «Повторить» и «Сдвинуть», пасхалки по словам.
// Голос — mic.js. Подъём очереди после запуска (obHydrate().then…) остался в widget.js: его then срабатывает после всего
// widget.js, как раньше (отсюда сработал бы до загрузки widget.js). Грузится перед widget.js.

// --- чат с горничной ---
// Отправленное встаёт в очередь над строкой и уходит по одному: поле сразу свободно, можно писать следующее.
// Не ушло (нет связи, сбой сервера, вход устарел) — сообщение остаётся в очереди и на этом компьютере: «Повторить»,
// «Отправить, когда появится связь» или само после нового входа (ревью Н-15). Уходит из очереди только при успехе или когда
// сервер сам сказал, что записал его заметкой. Повтор безопасен: у сообщения свой id, и он же — номер запроса (obKey):
// второй раз сервер его не запишет.
// Где лежит (ревью Н-21): список и небольшие сообщения — localStorage «maid.outbox»; голос и картинки (мегабайты) — IndexedDB
// «maid-outbox» (obDb), в списке от них только строка без тела (heavy). Тело уходит из списка, только когда IndexedDB
// подтвердила запись (m.idb); до того оно лежит в списке целиком, если влезает (до OB_LS_MAX, m.ls): на диске всегда есть хоть
// одна копия. Легло ли на диск — m.idb, m.ls и obLsOk (obOnDisk): плашка не говорит «сохранено», пока это не так.
const chatInput = $("#chatInput");
const OUTBOX_KEY = "maid.outbox";
const OB_LIGHT_MAX = 50_000; // тело длиннее (знаков JSON) — в IndexedDB, не в localStorage
const OB_LS_MAX = 400_000; // пока IndexedDB не подтвердила запись, тело до стольких знаков лежит и в списке (как до 04.12.2026)
let outbox = (() => {
  try {
    // Прервалось на отправке (закрыли виджет) — снова в очередь. Тяжёлые без тела — в IndexedDB: его достанет obHydrate.
    return (JSON.parse(localStorage.getItem(OUTBOX_KEY)) ?? []).map((m) => ({ ...m, state: m.state === "sending" ? "wait" : m.state, idb: !m.body && m.heavy ? true : undefined }));
  } catch { return []; }
})();
let pumping = false;
let obLsOk = true; // последняя запись списка в localStorage прошла
const obHeavy = (m) => Boolean(m.heavy || (m.body && (m.body.audio || m.body.images?.length || JSON.stringify(m.body).length > OB_LIGHT_MAX)));
/** Сообщение переживёт закрытие программы: список записан, а тяжёлое тело — в IndexedDB или целиком в списке. */
const obOnDisk = (m) => obLsOk && (!obHeavy(m) || m.idb === true || m.ls === true);
// Аккаунт, в который вошла программа (/api/today account; старый сервер — null). Сообщение помнит свой (m.acct): само в другой
// аккаунт не уходит (вошли под другим логином, вернулись из тестового) — «Не отправилось: вошли в другой аккаунт», «Повторить».
let obAcct = null;
const OB_OTHER = "вошли в другой аккаунт";
// Номер запроса — id сообщения (crypto.randomUUID): один на все повторы, сервер узнаёт дубль (main.js api, Idempotency-Key).
const obKey = (m) => (/^[\x21-\x7e]{8,100}$/.test(String(m.id ?? "")) ? { key: m.id } : undefined);
const OB_DB = "maid-outbox", OB_STORE = "bodies";
let obDbWait = null;
function obDb() {
  obDbWait ??= new Promise((ok, no) => {
    if (typeof indexedDB === "undefined") return no(new Error("нет IndexedDB"));
    const r = indexedDB.open(OB_DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(OB_STORE)) r.result.createObjectStore(OB_STORE); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error ?? new Error("IndexedDB не открылась"));
    r.onblocked = () => no(new Error("IndexedDB занята"));
  }).catch((e) => { obDbWait = null; throw e; }); // не открылась — в следующий раз пробуем снова
  return obDbWait;
}
/** Одна транзакция в хранилище тел: fn(store) → запрос или список запросов; ответ — их result, когда транзакция легла на диск. */
async function obTx(mode, fn) {
  const db = await obDb();
  return new Promise((ok, no) => {
    const tx = db.transaction(OB_STORE, mode, { durability: "strict" });
    const req = fn(tx.objectStore(OB_STORE));
    tx.oncomplete = () => ok(Array.isArray(req) ? req.map((q) => q.result) : req?.result);
    tx.onerror = tx.onabort = () => no(tx.error ?? new Error("IndexedDB: запись не прошла"));
  });
}
/** Тела, которых уже нет в очереди (ушло, удалили), — из IndexedDB вон. */
async function obPrune() {
  const keys = await obTx("readonly", (s) => s.getAllKeys());
  const gone = keys.filter((k) => !outbox.some((m) => m.id === k));
  if (gone.length) await obTx("readwrite", (s) => gone.map((k) => s.delete(k)));
}
/** Список очереди — в localStorage. Тяжёлое тело в нём — пока IndexedDB его не подтвердила (и если влезает); не влезло всё —
 *  тяжёлые без тела (их копия — только в IndexedDB, если легла). m.ls — тело сообщения сейчас целиком в списке. */
function obWriteList() {
  const strip = (m) => ({ ...m, body: null, heavy: true });
  const rowOf = ({ idb, pend, ls, unread, ...m }) => (obHeavy(m) && (idb === true || !m.body || JSON.stringify(m.body).length > OB_LS_MAX) ? strip(m) : m);
  let rows = outbox.map(rowOf);
  try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(rows)); obLsOk = true; } catch {
    rows = rows.map((r) => (obHeavy(r) ? strip(r) : r));
    try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(rows)); obLsOk = true; } catch { obLsOk = false; }
  }
  outbox.forEach((m, i) => { m.ls = obLsOk && Boolean(rows[i].body) && obHeavy(m); });
}
function saveOutbox() {
  // Тяжёлое тело — в IndexedDB (один раз на сообщение); легло — из списка его убирает obWriteList.
  obWriteList();
  for (const m of outbox) {
    if (!m.body || !obHeavy(m) || m.idb === true || m.pend) continue;
    m.heavy = true;
    m.pend = true;
    obTx("readwrite", (s) => s.put(m.body, m.id)).then(() => { m.idb = true; }, () => { m.idb = false; }).finally(() => {
      m.pend = false;
      if (!outbox.includes(m)) obPrune().catch(() => {}); // ушло, пока писали
      else obWriteList(); // тело на диске в IndexedDB — из списка его можно убрать
      drawOutbox();
    });
  }
  obPrune().catch(() => {});
}
/** После запуска: тела тяжёлых сообщений — из IndexedDB. Прочиталось, а тела нет (прошлый раз не легло на диск) — такого
 *  сообщения больше нет. Не прочиталось (база не открылась, ошибка чтения) — сообщения остаются как есть (m.unread, «читаю с
 *  диска»), строка в списке тоже: чтение повторяет obReread (отправка, «Повторить», раз в минуту). */
let obUnread = false, obReading = null;
async function obHydrate() {
  const need = outbox.filter((m) => !m.body);
  if (!need.length) return void (obUnread = false);
  let bodies;
  try { bodies = await obTx("readonly", (s) => need.map((m) => s.get(m.id))); } catch {
    obUnread = true;
    for (const m of need) m.unread = true;
    return;
  }
  obUnread = false;
  need.forEach((m, i) => { m.unread = false; if (bodies[i]) { m.body = bodies[i]; m.idb = true; } });
  outbox = outbox.filter((m) => m.body || !need.includes(m));
}
function obReread() {
  if (!obUnread || obReading) return;
  obReading = obHydrate().catch(() => {}).finally(() => {
    obReading = null;
    if (obUnread) return;
    saveOutbox();
    drawOutbox();
    pump();
  });
}
setInterval(obReread, 60_000);
const offline = (e) => /нет связи с сервером|сервер не ответил/.test(e?.message ?? "");
// Текст ошибки для облачка: без приставки Electron, «нет связи» — понятной фразой (что не получилось и что делать).
const errText = (e) => { const t = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "").replace(/^\u2063?\u2064?/, ""); return t === "нет связи с сервером" ? "Нет связи с сервером — не получилось. Попробуйте ещё раз, когда связь вернётся." : t === "сервер не ответил" ? "Сервер не ответил — не получилось. Попробуйте ещё раз." : t; };

// Нужна подписка (сервер ответил 402, main.js ставит перед текстом невидимый знак U+2063): текст горничной — иначе null.
// Это не «нет связи» и не выход со входа: вход остаётся.
const payNeed = (e) => { const t = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""); return t.startsWith("\u2063") ? t.slice(1).replace(/^\u2064/, "") : null; };
// Сервер отказал и ничего не записал (main.js KEEP_MARK U+2064: голос до распознавания, /ask, картинка без подписи) —
// сообщение остаётся в очереди «не отправлено» с «Повторить»; иначе (текст записан заметкой) его можно убрать.
const unsaved = (e) => /^\u2063?\u2064/.test(String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
// Сервер не принял ключ (main.js LOGIN_STALE, 401): ничего не выполнено — сообщение ждёт нового входа (state «login»).
const loginGone = (e) => /^вход устарел/.test(String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
// Отказ, но текст сервер записал заметкой (402 и 429 с saved, pipeline.ts blocked: «…записала заметкой.») — сообщение дошло.
const savedNote = (e) => !unsaved(e) && /записала заметкой/.test(String(e?.message ?? e));
// Почему не ушло — строкой в плашке очереди: «нет связи с сервером», «сервер не ответил», «сбой на сервере» или слова сервера.
const whyOf = (e) => { const t = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "").replace(/^\u2063?\u2064?/, "").trim().replace(/\.$/, ""); return /^сервер \d+$/.test(t) ? "сбой на сервере" : /^[А-ЯЁ][а-яё]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t || "сбой на сервере"; };
// В облачке сначала открываем «Тариф» в настройках программы. Переход к оплате — уже оттуда.
function payButtons() {
  return [{ text: "Условия подписки", tariff: true, run: () => maid.openSection("/settings/app") }];
}

function sendChat() {
  const text = chatInput.value.trim();
  if (!text && !pictures.length) return;
  // «/уборка» и другие команды (commands.js) на сервер не уходят: известная выполняется, незнакомая остаётся в строке.
  const cmd = pictures.length ? "" : cmdTry(text);
  if (cmd === "bad") return void play("oops");
  if (cmd === "run") {
    chatInput.value = "";
    fitChat();
    return void syncSend();
  }
  const images = pictures.length ? pictures.map((p) => ({ data: p.data, mime: p.mime })) : undefined;
  chatInput.value = "";
  fitChat();
  setPictures([]);
  syncSend();
  const label = images ? `${images.length > 1 ? `📷×${images.length}` : "📷"} ${text}`.trim() : text;
  enqueue("/api/input", { text, images, id: crypto.randomUUID() }, label);
  chatInput.focus();
}
function enqueue(path, body, label, mini = false) {
  outbox.push({ id: body.id, path, body, label, state: "wait", at: Date.now(), mini, acct: obAcct });
  saveOutbox();
  play("send");
  drawOutbox();
  pump();
}
// Отправляет первое ждущее сообщение; дошло — следующее.
async function pump() {
  if (pumping) return;
  obReread(); // тела из IndexedDB при запуске не прочитались — пробуем снова (прочитались — pump позовут ещё раз)
  // Сообщение другого аккаунта (вошли под другим логином) само не уходит: «Повторить» — уже осознанно в нынешний.
  const other = outbox.filter((x) => x.state === "wait" && x.acct != null && obAcct != null && x.acct !== obAcct);
  if (other.length) {
    for (const x of other) Object.assign(x, { state: "failed", why: OB_OTHER, net: false });
    saveOutbox();
    drawOutbox();
  }
  const m = outbox.find((x) => x.state === "wait" && x.body);
  if (!m) return;
  pumping = true;
  m.state = "sending";
  drawOutbox();
  setState("think");
  say("…", { ms: 0 });
  let next = true;
  try {
    const r = await maid.api("POST", m.path, m.body, obKey(m));
    outbox = outbox.filter((x) => x !== m);
    remember(m.body.text || r.heard || m.label, r);
    say(r.text, { emotion: r.emotion, changes: r.changes ?? [], refs: r.refs ?? [], days: r.days ?? [], undo: r.undoable ? r.messageId : null, ms: 16000, sound: r.changes?.length ? "ding" : null, heard: r.heard, mood: heardMood(m.body?.text ?? r.heard, r), proposal: r.proposal, groupChoice: r.groupChoice, timeChoice: r.timeChoice, buttons: [...failedButtons(r), ...clashButtons(r)], stay: m.mini && collapsed, drawing: r.drawing });
    if (r.weather) wxFx(r.weather); // ответ на «какая погода?» — сцена погоды (weather.js)
    afterTyping(() => { lpOpen(r); sleepAskMount(r); }); // график записанного или ответа — в левой панели / ящике под карточкой (leftpanel.js), когда облачко допечатано
    maid.changed();
  } catch (e) {
    // У голосового из карточки своя кнопка повтора. Не отправляем с ним другие сообщения из очереди.
    const miniVoice = m.mini && m.path === "/api/voice" && collapsed;
    const retry = miniVoice ? [{ text: "Повторить", run: () => retryOutbox(false, m) }] : [];
    if (offline(e)) {
      // Связи нет — дальше по очереди тоже не пройдёт: все ждущие остаются на этом компьютере.
      for (const x of outbox) if (x === m || x.state === "wait") Object.assign(x, { state: x.auto ? "later" : "failed", why: whyOf(e), net: true });
      hideBubble();
      reactEv("net_lost"); // по умолчанию — звук oops и грусть 3,5 с
      // Свёрнут — развернуть: плашка «Не отправилось» видна (refoldLater не свернёт, пока она есть). Фоновый повтор ждущих связи
      // («Отправить, когда появится связь», раз в 20 с) плашки не даёт — свёрнутый виджет он не раскрывает.
      if (miniVoice) {
        if (!m.auto) say(errText(e), { kind: "error", emotion: "worried", ms: 16000, stay: true, buttons: retry });
      } else if (outbox.some((x) => x.state === "failed")) openForMessage();
      next = false;
    } else if (loginGone(e)) {
      // Вход устарел (401): ничего не выполнено, и дальше по очереди будет то же — все ждут нового входа (load → obRelogin).
      // Аккаунт запоминается: после входа в другой сами не уйдут (pump).
      for (const x of outbox) if (x === m || x.state === "wait") { x.state = "login"; x.acct ??= obAcct; }
      loadFail = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
      lastJson = "";
      render(); // вместо списка — форма входа; опрос встаёт до входа (poller)
      say(obTy() ? "Вход устарел, войди снова. Сообщение я придержала: уйдёт само после входа." : "Вход устарел, войдите снова. Сообщение я придержала: уйдёт само после входа.", {
        kind: "error", emotion: "worried", ms: 8000, stay: miniVoice,
        buttons: miniVoice ? [{ text: "Войти", run: () => openForMessage() }] : [],
      });
      next = false;
    } else if (payNeed(e)) {
      // Пробная неделя или подписка кончились: облачко с кнопкой оплаты. Текст сервер записал заметкой — из очереди убрать;
      // не записал (голос, /ask, картинка) — оставить «не отправлено»: после оплаты — «Повторить».
      if (unsaved(e)) Object.assign(m, { state: "failed", why: whyOf(e), net: false });
      else outbox = outbox.filter((x) => x !== m);
      const buttons = unsaved(e) ? [...payButtons(), ...retry] : payButtons();
      say(payNeed(e) + (unsaved(e) ? "\nСообщение осталось в очереди — после оплаты нажмите «Повторить»." : ""), { emotion: "neutral", ms: 30000, buttons, stay: miniVoice });
      maid.changed();
    } else if (savedNote(e)) {
      // Лимит дня, а текст сервер записал заметкой — сообщение дошло: из очереди убрать.
      outbox = outbox.filter((x) => x !== m);
      say(errText(e), { kind: "error", emotion: "worried", ms: 8000, sound: "oops", stay: miniVoice });
      maid.changed();
    } else {
      // Любой другой отказ или сбой (5xx с меткой KEEP_MARK, 429 без записи, 4xx): не записано или неизвестно — сообщение
      // остаётся «не отправлено» с причиной в плашке и «Повторить» (с тем же номером дубля не будет).
      Object.assign(m, { state: "failed", why: whyOf(e), net: false });
      say(errText(e), { kind: "error", emotion: "worried", ms: 8000, sound: "oops", stay: miniVoice, buttons: retry });
      if (!miniVoice) openForMessage();
    }
  } finally {
    pumping = false;
    saveOutbox();
    drawOutbox();
    // Идёт поправка к ответу (amend.js) — она ещё думает: «думает» снимет ответ поправки.
    if (!amendFlying) setState(restState());
    if (next) pump();
  }
}
function retryOutbox(auto, only = null) {
  for (const x of outbox) if (x.state === "failed" || (auto === null && x.state === "later")) {
    if (only && (x !== only || x.why === OB_OTHER)) continue;
    // «Повторить» под «вошли в другой аккаунт» — человек решил отправить в нынешний.
    if (auto !== null && x.why === OB_OTHER) x.acct = obAcct;
    x.state = "wait";
    if (auto) x.auto = true;
  }
  saveOutbox();
  drawOutbox();
  pump();
}
/** Снова вошли (load прошёл, acct — аккаунт из /api/today): ждавшие входа уходят сами, если вошли в тот же аккаунт (pump). */
function obRelogin(acct = null) {
  if (acct != null) obAcct = acct;
  if (!outbox.some((x) => x.state === "login")) return;
  for (const x of outbox) if (x.state === "login") x.state = "wait";
  saveOutbox();
  drawOutbox();
  pump();
}
// «Отправить, когда появится связь»: раз в 20 секунд и при появлении сети пробуем снова.
setInterval(() => { if (outbox.some((x) => x.state === "later")) retryOutbox(null); }, 20_000);
window.addEventListener("online", () => { if (outbox.some((x) => x.state === "later")) retryOutbox(null); });

/** Правда о диске для плашки: всё ли из list переживёт закрытие программы. */
function obDiskNote(list) {
  const n = list.length, kept = list.filter(obOnDisk).length;
  if (kept === n) return n > 1 ? `Сообщения (${n}) сохранены на этом компьютере.` : "Сообщение сохранено на этом компьютере.";
  if (!kept) return n > 1 ? `Сообщения (${n}) пока только в памяти программы: не закрывайте её, пока они не уйдут.` : "Сообщение пока только в памяти программы: не закрывайте её, пока оно не уйдёт.";
  return `На этом компьютере сохранено ${kept} из ${n}. Остальные пока только в памяти программы: не закрывайте её, пока они не уйдут.`;
}
function drawOutbox() {
  const box = $("#chatQueue");
  const fails = outbox.filter((m) => m.state === "failed");
  const logins = outbox.filter((m) => m.state === "login");
  const rows = outbox.filter((m) => m.state !== "failed" && m.state !== "login");
  box.classList.toggle("hidden", !outbox.length);
  const mem = (m) => (m.unread ? `<span class="ob-note">читаю с диска</span>` : obOnDisk(m) || m.pend ? "" : `<span class="ob-note">только в памяти</span>`);
  const row = (m, i) => {
    const icon = m.state === "sending" ? `<span class="ob-spin"></span>` : m.state === "later" ? `<span class="ob-wait" title="Ждёт связи">⏳</span>` : `<span class="ob-dot"></span>`;
    const note = m.state === "later" ? `<span class="ob-note">ждёт связи</span>` : "";
    const drop = m.state === "sending" ? "" : `<button type="button" class="ob-drop" data-ob-drop="${esc(m.id)}" title="Убрать из очереди" aria-label="Убрать из очереди">✕</button>`;
    return `<div class="ob-row ${m.state}"><span class="ob-text" title="${esc(m.label)}">${icon}${esc(m.label)}</span>${note}${m.state === "later" || m.unread ? mem(m) : ""}${rows.length > 1 ? `<span class="ob-n">${i + 1}</span>` : ""}${drop}</div>`;
  };
  // Не ушедшие — карточкой с причиной: одна на всех — в заголовке, разные — у каждой строки.
  const whys = [...new Set(fails.map((m) => m.why || "нет связи с сервером"))];
  const failRow = (m, note = "") => `<div class="ob-row ${m.state}"><span class="ob-text" title="${esc(m.label)}">${esc(m.label)}</span>${note}${mem(m)}<button type="button" class="ob-drop" data-ob-drop="${esc(m.id)}" title="Удалить сообщение" aria-label="Удалить сообщение">✕</button></div>`;
  const fail = fails.length
    ? `<div class="ob-fail" role="alert"><div class="ob-msg">${whys.length === 1 ? `Не отправилось: ${esc(whys[0])}.` : "Не отправилось."} ${obDiskNote(fails)}</div>`
      + fails.map((m) => failRow(m, whys.length > 1 ? `<span class="ob-note">${esc(m.why || "нет связи с сервером")}</span>` : "")).join("")
      + `<div class="ob-acts"><button type="button" class="ob-retry" data-ob="retry">Повторить</button>${fails.some((m) => m.net !== false) ? `<button type="button" class="ob-later" data-ob="later">Отправить, когда появится связь</button>` : ""}</div></div>`
    : "";
  // Ждут нового входа: кнопок нет — форма входа в самой панели, после входа уйдут сами (obRelogin).
  const login = logins.length
    ? `<div class="ob-fail" role="alert"><div class="ob-msg">Не отправилось: вход устарел. ${logins.length > 1 ? "Сообщения уйдут сами" : "Сообщение уйдёт само"}, когда вы войдёте снова. ${obDiskNote(logins)}</div>`
      + logins.map((m) => failRow(m)).join("") + `</div>`
    : "";
  box.innerHTML = fail + login + rows.map(row).join("");
}
$("#chatQueue").addEventListener("click", (e) => {
  const drop = e.target.closest("[data-ob-drop]");
  if (drop) {
    outbox = outbox.filter((m) => m.id !== drop.dataset.obDrop || m.state === "sending");
    saveOutbox();
    return drawOutbox();
  }
  const b = e.target.closest("[data-ob]");
  if (b) retryOutbox(b.dataset.ob === "later");
});
drawOutbox();

// Последние ответы горничной (на этом компьютере): облачко исчезает, а ответ и «Отменить» остаются под рукой.
const HIST_KEY = "maid.history";
const HIST_MAX = 40;
let chatLog = (() => { try { return JSON.parse(localStorage.getItem(HIST_KEY)) ?? []; } catch { return []; } })();
function remember(me, r) {
  if (!r?.text) return;
  // changes — что записалось (кнопки разделов под ответом), day — день, в дневник которого вела запись.
  // refs — задачи, которые уже есть и о которых ответ (taskref.js). Названия — целиком (до 200): длинное плашка обрежет, а полное — в подсказке.
  const changes = (r.changes ?? []).slice(0, 12).map((c) => ({ kind: c.kind, title: String(c.title ?? "").slice(0, 200) }));
  const refs = taskRefsOf(r.refs);
  chatLog = [...chatLog, { at: Date.now(), me: String(me ?? "").slice(0, 400), reply: String(r.text).slice(0, 2000), undo: r.undoable ? r.messageId : null, pic: r.drawing?.id ?? null, changes, ...(refs.length ? { refs } : {}), day: data?.day ?? "" }].slice(-HIST_MAX);
  try { localStorage.setItem(HIST_KEY, JSON.stringify(chatLog)); } catch {}
  if (!$("#chatHist").classList.contains("hidden")) drawHistory();
}
const clockOf = (t) => new Date(t).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
// Ответ горничной в переписке. Что записалось — кнопками разделов (как карточки облачка), строки «📓 …» из текста тогда не
// повторяются (вопросы «Добавить?», «⚠ Сдвинуть?» остаются). «Отменить» — отдельной строкой под сообщением.
// У ответов до 0.1.39 changes нет — текст целиком, как был.
function herHtml(h, i) {
  const ch = h.changes?.length ? h.changes : null;
  const [first, ...rest] = String(h.reply).split("\n");
  const text = ch ? [first, ...rest.filter((l) => l.startsWith("⚠ ") || /\?\s*$/.test(l))].join("\n") : h.reply;
  // Плашка не шире облачка: название — в .chip-t (две строки, дальше многоточие, style.css), полностью — в подсказке.
  const refs = taskRefsOf(h.refs);
  const chips = ch || refs.length
    ? `<div class="h-chips">${(ch ?? []).map((c, j) => {
      const [icon, name] = KIND[c.kind] ?? ["•", c.kind];
      return `<button type="button" class="h-chip" data-h="${i}" data-c="${j}" title="${esc(name)}: ${esc(c.title)} — открыть в приложении">${icon} <span class="chip-t">${esc(c.title)}</span></button>`;
    }).join("")}${refs.map((r, j) => taskRefChipHtml(r, i, j)).join("")}</div>`
    : "";
  const undo = h.undo
    ? `<div class="h-acts">${h.undone ? `<span class="h-undone">отменено</span>` : `<button type="button" class="h-undo" data-h="${i}">↩ Отменить</button>`}</div>`
    : "";
  return `<div class="hm her">${tgHtml(text)}${h.pic ? `<img class="h-drawing" data-drawing="${Number(h.pic)}" alt="Картинка">` : ""}${chips}<i>${clockOf(h.at)}</i></div>${undo}`;
}
function drawHistory() {
  const box = $("#chatHist");
  box.innerHTML = chatLog.length
    ? chatLog.map((h, i) => (h.me ? `<div class="hm me">${esc(h.me)}<i>${clockOf(h.at)}</i></div>` : "")
      + herHtml(h, i)).join("")
    : `<div class="h-empty">Здесь будут последние ответы горничной.</div>`;
  box.scrollTop = box.scrollHeight;
  fillDrawings(box);
}
// Картинки в переписке: в localStorage лежит только id (картинка — сотни килобайт), сама картинка — с сервера, один раз за запуск
// (в кэше — обещание: перерисовка истории, пока картинка грузится, не просит её снова).
const drawingCache = new Map();
function fillDrawings(box) {
  for (const img of box.querySelectorAll("img[data-drawing]:not([src])")) {
    const id = Number(img.dataset.drawing);
    img.src = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=="; // пока грузится — пусто
    img.classList.add("loading");
    if (!drawingCache.has(id)) {
      const got = maid.api("GET", `/api/drawings/${id}`).then((d) => ({ src: `data:${d.mime};base64,${d.data}`, title: d.title || "" }));
      got.catch(() => drawingCache.delete(id)); // не загрузилась — в следующий раз спросить снова
      drawingCache.set(id, got);
    }
    drawingCache.get(id).then(({ src, title }) => {
      img.classList.remove("loading");
      img.title = title;
      img.onload = () => { if (box.scrollHeight - box.scrollTop - box.clientHeight < img.height + 60) box.scrollTop = box.scrollHeight; };
      img.onclick = () => img.classList.toggle("big");
      img.src = src;
    }, () => img.replaceWith(Object.assign(document.createElement("span"), { className: "h-drawing-gone", textContent: "🖼 картинка не загрузилась" })));
  }
}
// История встаёт на место списка задач (панель вытягивается, как с настройками) и занимает ровно свободное место:
// раньше она росла до 260 px поверх всего и выталкивала строку ввода за низ панели.
function toggleHistory(on = $("#chatHist").classList.contains("hidden")) {
  $("#chatHist").classList.toggle("hidden", !on);
  $("#chatHistBtn").classList.toggle("on", on);
  $("#w").classList.toggle("hist-open", on);
  if (on) drawHistory();
  fitHistory();
}
function fitHistory() {
  const box = $("#chatHist");
  const w = $("#w");
  if (box.classList.contains("hidden")) return void box.style.removeProperty("max-height");
  box.style.maxHeight = "60px";
  // Низ строки ввода при истории в 60 px — сколько до низа панели осталось, отдать истории.
  const chat = $("#chat");
  const free = w.clientHeight - parseFloat(getComputedStyle(w).paddingBottom) - (chat.offsetTop + chat.offsetHeight);
  box.style.maxHeight = `${Math.max(60, 60 + free)}px`;
  w.scrollTop = 0;
  box.scrollTop = box.scrollHeight;
}
addEventListener("resize", fitHistory);
$("#chatHistBtn").addEventListener("click", (e) => { e.preventDefault(); toggleHistory(); chatInput.focus(); });
chatInput.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#chatHist").classList.contains("hidden")) { e.preventDefault(); toggleHistory(false); } });
// Копировать из истории: выделенное (Ctrl+C или ПКМ) или всё сообщение (ПКМ без выделения) — без строки времени.
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); } catch { document.execCommand("copy"); }
  play("send");
}
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.code === "KeyC" && document.activeElement !== chatInput && histPicked()) { e.preventDefault(); copyText(histPicked()); }
});
$("#chatHist").addEventListener("contextmenu", (e) => {
  const msg = e.target.closest(".hm");
  const picked = histPicked();
  if (!msg && !picked) return;
  e.preventDefault();
  closePlanMenu();
  const whole = () => { const c = msg.cloneNode(true); c.querySelectorAll("i, button, .h-undone").forEach((x) => x.remove()); return c.textContent.trim(); };
  const menu = document.createElement("div");
  menu.className = "pl-menu";
  menu.innerHTML = (picked ? `<button type="button" data-act="sel">⧉ Копировать выделенное</button>` : "")
    + (msg ? `<button type="button" data-act="msg">⧉ Копировать сообщение</button>` : "");
  showPlanMenu(menu, e.clientX, e.clientY);
  menu.addEventListener("click", (ev) => {
    const act = ev.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    closePlanMenu();
    copyText(act === "sel" ? picked : whole());
  });
});
$("#chatHist").addEventListener("click", async (e) => {
  const ref = e.target.closest(".h-chip.ref");
  if (ref) {
    const r = taskRefsOf(chatLog[Number(ref.dataset.h)]?.refs)[Number(ref.dataset.r)];
    if (r && !goToTask(r.id)) drawHistory(); // задачи уже нет — плашка станет серой
    return;
  }
  const chip = e.target.closest(".h-chip");
  if (chip) {
    const h = chatLog[Number(chip.dataset.h)];
    const c = h?.changes?.[Number(chip.dataset.c)];
    if (c) maid.openSection(sectionOf(c, h.day || undefined));
    return;
  }
  const b = e.target.closest(".h-undo");
  if (!b) return;
  const h = chatLog[Number(b.dataset.h)];
  b.disabled = true;
  try {
    const r = await maid.api("POST", "/api/undo", { messageId: h.undo });
    h.undone = true;
    try { localStorage.setItem(HIST_KEY, JSON.stringify(chatLog)); } catch {}
    drawHistory();
    play("send");
    say(r.text, { ms: 6000, mood: rinaMood("reply_undo") });
    maid.changed();
  } catch (err) {
    b.disabled = false;
    play("oops");
    say(errText(err), { kind: "error", ms: 6000 });
  }
});

// Картинки к сообщению (до PICS_MAX): скрепка, Ctrl+V в строке или перетащить на виджет.
// Ряд миниатюр над строкой ввода; уходят с ближайшим Enter, подпись — по желанию.
const PICS_MAX = 6;
let pictures = [];
function setPictures(list) {
  pictures = list;
  const box = $("#chatPics");
  box.classList.toggle("hidden", !list.length);
  box.replaceChildren(...list.map((p, i) => {
    const el = document.createElement("div");
    el.className = "pic";
    el.innerHTML = `<img alt="" /><button type="button" title="Убрать картинку" aria-label="Убрать картинку">✕</button>`;
    el.querySelector("img").src = p.url;
    el.querySelector("button").addEventListener("click", (e) => { e.preventDefault(); setPictures(pictures.filter((_, j) => j !== i)); chatInput.focus(); });
    return el;
  }));
  chatInput.placeholder = list.length ? "Подпись к картинкам (можно пусто) — Enter" : "Скажи горничной…";
  syncSend();
  if (list.length) chatInput.focus();
}
async function attachFiles(files) {
  files = [...files];
  if (!files.length) return;
  const room = PICS_MAX - pictures.length;
  if (room <= 0) return say(`Больше ${PICS_MAX} картинок за раз не возьму.`, { emotion: "worried", ms: 4000 });
  try {
    const shrunk = await Promise.all(files.slice(0, room).map((f) => shrinkImage(f)));
    setPictures([...pictures, ...shrunk]);
    reactEv("net_pics");
    if (files.length > room) say(`Взяла ${room}, больше ${PICS_MAX} за раз нельзя.`, { emotion: "worried", ms: 4000 });
  } catch { say("Не получилось открыть картинку.", { emotion: "worried", ms: 5000, sound: "oops" }); }
}
$("#chatClip").addEventListener("click", () => { maid.focusInput(true); $("#chatFile").click(); });
$("#chatFile").addEventListener("change", (e) => { attachFiles(e.target.files); e.target.value = ""; });
chatInput.addEventListener("paste", (e) => {
  const f = imagesFrom(e.clipboardData);
  if (f.length) { e.preventDefault(); attachFiles(f); }
});
document.addEventListener("drop", (e) => attachFiles(imagesFrom(e.dataTransfer)));
// Реакция на сказанное, что бы ни ответил сервер: пошлое (запись про секс и т. п.) — довольная ухмылка,
// даже если записалось; благодарность без записи — смущённо рада.
const LEWD = /(?<![а-яё])(секс|интим|пошл|переспа|трах|минет|кунилин|оральн|голая|голый|голышом|раздел[аи]сь|эрот|порн|оргазм|возбужд|похот|дроч|мастурб|сиськ|задниц|презерватив|в постел[иь] с)/i;
// Разбор не удался (модель не ответила): «Повторить» сейчас или «Оставить заметкой». Сервер и сам повторит через 2, 10 и 30 мин.
// План лёг на занятое время: «Сдвинуть на 15:00» (если есть куда) и «Оставить» — как кнопки в Telegram (/api/clash).
function clashButtons(r) {
  const c = r.clash;
  if (!c) return [];
  const act = async (action) => {
    try {
      const x = await maid.api("POST", "/api/clash", { messageId: r.messageId, eventId: c.eventId, withId: c.withId, action });
      say(x.text, { ms: 5000, sound: action === "shift" ? "ding" : null });
      maid.changed();
    } catch (e) {
      say(errText(e), { kind: "error", ms: 6000, emotion: "worried" });
    }
  };
  // «Оставить» заполняется и нажимается сама через cfg.clashWait секунд — молчание и есть «оставить».
  return [{ text: "Оставить", run: () => act("keep"), auto: cfg.clashWait }, ...(c.shiftTo ? [{ text: `➜ Сдвинуть на ${c.shiftTo}`, run: () => act("shift") }] : [])];
}
function failedButtons(r) {
  if (!r.failed) return [];
  const act = async (what) => {
    try {
      const x = await maid.api("POST", `/api/messages/${r.messageId}/${what}`);
      if (what === "note") say(x.text, { ms: 5000, sound: "ding" });
      else say(x.text, { emotion: x.emotion, changes: x.changes ?? [], refs: x.refs ?? [], days: x.days ?? [], undo: x.undoable ? x.messageId : null, ms: 16000, sound: x.changes?.length ? "ding" : null, proposal: x.proposal, groupChoice: x.groupChoice, timeChoice: x.timeChoice, buttons: [...failedButtons(x), ...clashButtons(x)] });
      maid.changed();
    } catch (e) {
      say(errText(e), { kind: "error", ms: 6000, emotion: "worried" });
    }
  };
  return [
    { text: "Повторить", explain: "Разобрать сообщение ещё раз", glyph: "habit", run: () => act("retry") },
    { text: "Оставить заметкой", explain: "Сохранить текст как есть", glyph: "note", run: () => act("note") },
  ];
}
// Сказал то, чего лучше было не говорить (сервер пометил ответ эмоцией awkward), или сам просит забыть — «стирает память».
const UNSAY = /(?<![а-яё])((?<!не )забудь|я этого не говорил|я ничего не говорил|(ты|вы) (этого|ничего) не слышал|сделай(те)? вид,? что|этого разговора не было|проехали|зря (я )?(это )?(сказал|написал|ляпнул)|ляпнул[аи]? лишн|сболтнул|не стоило (мне )?(это(го)? )?говорить|никому не (говори|рассказывай))/i;
const EGG_PRAISE = /(?<![а-яё])((ты|вы) (у меня )?(такая )?(молодец|умница|умничка|лучшая|чудо|прелесть)|хорошая работа|отличная работа)/i;
// «Это секрет», «только между нами» — «тсс, это наш секрет»; сильнее записи, как пошлое.
const EGG_SECRET = /(?<![а-яё])(никому не (говори|рассказывай)|(это|наш|мой|большой) секрет(?!ар)|по секрету|между нами|наша (маленькая )?тайна)/i;
const EGG_NIGHT = /(?<![а-яё])(спокойной ночи|доброй ночи|сладких снов|я спать)(?![а-яё])/i;
const EGG_TEA = /(?<![а-яё])(ча[йю]\s*\?|по чаю|попь[её]м чаю|выпьем чаю|чайку)/i;
// Поза — из набора Рины (words_*); выключенная пасхалка — undefined: облачко берёт позу как обычно (по записи или эмоции).
function heardMood(text, r) {
  if (r?.emotion === "awkward") return rinaPose("words_awkward");
  // Снова те же грабли, о которых она предупреждала (эмоция сервера deadpan) — пустой взгляд; сильнее записи.
  if (r?.emotion === "deadpan") return rinaPose("words_deadpan");
  if (!text) return null;
  if (UNSAY.test(text)) return rinaPose("words_forget");
  if (LEWD.test(text)) return rinaPose("words_lewd");
  if (EGG_SECRET.test(text)) return rinaPose("words_secret");
  if (r.changes?.length) return null;
  if (/спасиб|благодар/i.test(text)) return rinaPose("words_thanks");
  // Слова-пасхалки: каждая показывает свою анимацию (и открывает её карточку в альбоме).
  if (EGG_PRAISE.test(text)) return rinaPose("words_praise");
  if (EGG_NIGHT.test(text)) return rinaPose("words_night");
  if (EGG_TEA.test(text)) return rinaPose("words_tea");
  return null;
}

// Кнопка справа: пусто — микрофон; есть текст или картинки, или идёт запись — превращается в «отправить».
// Метки над строкой, пока пишешь (marks.js): какой день, время и сумму поняла строка. День — сервера (data.day), время — на часах.
// Прячутся при записи голоса и открытой истории (style.css). На свёрнутой карточке меток нет: там им нет места.
// Строка набрана не в той раскладке (layout.js) — вместо меток плашка с русским текстом; щелчок заменяет строку (Ctrl+Z — назад).
function syncMarks() {
  if (cmdLike(chatInput.value)) { // над командой «/…» — её список (commands.js), не метки и не «не та раскладка»
    for (const id of ["#chatLayout", "#chatMarks"]) $(id).classList.add("hidden");
    $("#chatMarks").dataset.key = "";
    return;
  }
  if (typeof layoutShow === "function" && layoutShow($("#chatLayout"), chatInput, () => fitChat())) {
    $("#chatMarks").classList.add("hidden");
    $("#chatMarks").dataset.key = "";
    return;
  }
  if (typeof draftMarksShow !== "function") return;
  draftMarksShow($("#chatMarks"), chatInput.value, data?.day ? { ...draftNow(), today: data.day } : draftNow());
}
function syncSend() {
  if (typeof syncHints === "function") syncHints(); // запись голоса, картинки, текст — подсказки над строкой уходят (hints.js)
  syncMarks();
  const ready = Voice.on || Boolean(chatInput.value.trim()) || pictures.length > 0;
  $("#chat").classList.toggle("ready", ready);
  $("#chatSend").title = Voice.on ? "Отправить запись (Enter)" : "Отправить (Enter)";
}
$("#chat").onsubmit = (e) => { e.preventDefault(); if (Voice.on) toggleMic(); else sendChat(); };
// Окно «сквозное» и без фокуса: навёл на строку чата — окно принимает мышь и клавиатуру, ушёл и не печатаешь — отдаёт.
const chatBox = $("#chat");
// Наведение только готовит окно (main.js делает его фокусируемым), фокус забирается щелчком — не крадём его у игры от одного наведения.
// В истории щелчок не уводит в строку ввода — там выделяют текст; окну нужна только клавиатура (Ctrl+C).
const inHist = (el) => el?.closest?.("#chatHist") && !el.closest("button");
chatBox.addEventListener("mousedown", (e) => {
  maid.focusInput(true);
  if (e.button !== 0 || inHist(e.target)) return;
  chatInput.focus();
  setTimeout(() => chatInput.focus(), 30);
});
const histPicked = () => { const sel = getSelection(); return !sel.isCollapsed && $("#chatHist").contains(sel.anchorNode) ? sel.toString() : ""; };
chatBox.addEventListener("mouseleave", () => { if (document.activeElement !== chatInput && !histPicked()) maid.focusInput(false); });
chatInput.addEventListener("blur", () => maid.focusInput(false));
// Enter — отправить, Shift+Enter — новая строка; поле растёт по тексту (до пяти строк, дальше прокрутка).
function fitChat() {
  chatInput.style.height = "auto";
  chatInput.style.height = `${chatInput.scrollHeight + 2}px`;
}
chatInput.addEventListener("input", () => { fitChat(); syncSend(); });
chatInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape") return pictures.length ? setPictures(pictures.slice(0, -1)) : chatInput.blur();
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $("#chat").requestSubmit();
  }
});
