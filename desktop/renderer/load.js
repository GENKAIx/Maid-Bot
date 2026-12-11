// Загрузка дня и состояние связи (К-03, вынесено из widget.js как есть): load() — GET /api/today и перерисовка; панель без
// данных и сбой («Загружаю планы…», «Нет связи», «Повторить»: loadStateHtml, netParts, netDraw); вход устарел — форма входа
// в панели (bindRelogin); связь вернулась (backOnline). Часы шапки (drawClock) остались в widget.js (лента планов
// в clock.js — planClockDraw). Грузится перед widget.js.

let lastJson = "";
let loadFail = ""; // почему не загрузилось (текст main.js без меток): «нет связи с сервером», «сервер 502»…
let loadNextAt = 0; // когда опрос дня попробует снова (poller) — «Новая попытка через 10 с»
let lastOkAt = 0; // когда сервер последний раз отдал день — «Нет связи · данные на 22:05»
let dayFullAt = 0; // когда load последний раз получил день (любой: опрос, своё действие, сигнал из главного окна; dayCheck)

// --- пока данных нет и пока нет связи (ревью Д-03, Д-04, Д-24, 04.12.2026) ---
// Часы и дата — по часам компьютера сразу при открытии: сервер на Render после простоя просыпается до минуты, а «--:--» и
// пустая панель выглядели сломанными. Пришёл день с сервера — дата его (data.day).
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const clockHM = (d) => d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
/** Вид сбоя по тексту main.js: net — до сервера не дошло, slow — не ответил вовремя, server — ответил ошибкой (5xx и др.). */
const failKind = (fail) => (/нет связи/i.test(fail) ? "net" : /не ответил/i.test(fail) ? "slow" : "server");
/** Причина словами, без кодов: код («сервер 502») — только в подсказке. */
const loadFailHead = (fail) => ({ net: "Нет связи с сервером", slow: "Сервер не ответил вовремя", server: "Сервер не отвечает" })[failKind(fail)];
/** Через сколько секунд опрос попробует снова (0 — уже пробует или неизвестно). */
const loadWaitSec = (now = Date.now()) => Math.max(0, Math.ceil((loadNextAt - now) / 1000));
const loadWhenText = (sec) => (sec > 0 ? `Новая попытка через ${sec} с` : "Новая попытка…");
/** Панель без данных (глава 4.6): «Загружаю планы…» с кружком; сбой — причина, когда снова, «Повторить». */
function loadStateHtml(fail, waitSec) {
  if (!fail) return `<div class="w-state" data-fail="" role="status"><i class="w-spin" aria-hidden="true"></i><span>Загружаю планы…</span></div>`;
  return `<div class="w-state err" data-fail="${esc(fail)}" role="alert"><span class="w-state-tx" title="${esc(fail)}"><b>${esc(loadFailHead(fail))}</b>`
    + `<span class="w-state-when" id="loadWhen">${esc(loadWhenText(waitSec))}</span></span><button type="button" class="w-retry" id="loadRetry">Повторить</button></div>`;
}
// «Новая попытка через N с» — раз в секунду, только строка времени (кнопка и фокус на месте).
setInterval(() => {
  const el = document.getElementById("loadWhen");
  const t = el && loadWhenText(loadWaitSec());
  if (el && el.textContent !== t) el.textContent = t;
}, 1000);
$("#next").addEventListener("click", (e) => {
  if (!e.target.closest("#loadRetry")) return;
  e.stopPropagation();
  loadFail = "";
  render(); // сразу «Загружаю планы…»
  dayPoll.run();
});
/** Нет связи при данных на экране: что и на какое время показано. Связь есть, данных нет, вход устарел — null. */
function netParts(now = new Date()) {
  if (online || !data || !lastOkAt || /^вход устарел/.test(loadFail)) return null;
  const at = new Date(lastOkAt);
  const day = localDay(at) === localDay(now) ? "" : `${at.getDate()} ${MONTHS[at.getMonth()].slice(0, 3)} `;
  return { head: failKind(loadFail) === "net" ? "Нет связи" : "Сервер не отвечает", at: `${day}${clockHM(at)}` };
}
/** Тихая строка в шапке панели и под часами свёрнутой карточки; связь вернулась — уходит. */
function netDraw() {
  const p = netParts();
  const el = $("#netOff");
  el.classList.toggle("hidden", !p);
  // Шапка узкая (часы, опыт, кнопки): не влезает целиком — «Нет связи · 22:05», потом «Нет связи»; полная — в подсказке.
  const lines = p ? [`${p.head} · данные на ${p.at}`, `${p.head} · ${p.at}`, p.head] : [""];
  el.title = p ? `${lines[0]}. Показаны последние данные, полученные от сервера` : "";
  for (const t of lines) {
    if (el.textContent !== t) el.textContent = t;
    if (!el.clientWidth || el.scrollWidth <= el.clientWidth) break;
  }
  fitMiniSub();
}
// Вход устарел: адрес сервера, логин и пароль в самом виджете (main.js settings:login). Адрес — из настроек; адрес для
// разработки (localhost) не подставляется — пустое поле с подсказкой (23.11.2026: раньше поля адреса не было, и новая установка
// с адресом localhost:3000 могла войти только через полную версию). Пока идёт вход — крутилка на кнопке и «Вхожу…» не красным,
// не короче RELOGIN_MIN_MS, чтобы мгновенный отказ не выглядел как «ничего не произошло».
const RELOGIN_MIN_MS = 600;
const RELOGIN_DEV = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i;
const reloginHtml = `<form class="relogin" id="reloginForm" autocomplete="off">
  <div class="relogin-msg">Вход устарел — войдите снова</div>
  <div class="relogin-srv hidden" id="rlSrv"><span id="rlSrvName"></span><button type="button" id="rlSrvChange">Сменить</button></div>
  <input id="rlServer" class="hidden" placeholder="Адрес сервера (из Telegram)" autocomplete="url" spellcheck="false" title="Адрес сервера — его прислала горничная в Telegram вместе с логином" aria-label="Адрес сервера" />
  <input id="rlLogin" placeholder="Логин" autocomplete="username" spellcheck="false" />
  <input id="rlPass" type="password" placeholder="Пароль" autocomplete="current-password" />
  <div class="relogin-row"><span class="relogin-err" id="rlErr" role="alert"></span><button type="submit" id="rlGo"><i class="relogin-spin" aria-hidden="true"></i><span>Войти</span></button></div>
</form>`;
function bindRelogin() {
  const form = $("#reloginForm");
  // Окно «сквозное»: щелчок по форме — окну нужна клавиатура (как строке чата), ушли из формы — отдаёт.
  form.addEventListener("mousedown", () => maid.focusInput(true));
  form.addEventListener("focusout", (e) => { if (!form.contains(e.relatedTarget) && !grabbed) maid.focusInput(false); });
  // Адрес уже сохранён — поля нет, только «Сервер: адрес · Сменить» (ревью Д-05: поле с подсказкой путало); нет — поле.
  const srvField = (show) => {
    $("#rlServer").classList.toggle("hidden", !show);
    $("#rlSrv").classList.toggle("hidden", show);
  };
  $("#rlSrvChange").onclick = () => { srvField(true); $("#rlServer").focus(); };
  maid.settings().then((s) => {
    const server = String(s?.server ?? "");
    if (!$("#rlServer").value) $("#rlServer").value = RELOGIN_DEV.test(server) ? "" : server;
    const saved = $("#rlServer").value.trim();
    $("#rlSrvName").textContent = saved ? `Сервер: ${saved.replace(/^https?:\/\//i, "").replace(/\/$/, "")}` : "";
    srvField(!saved);
    // Устарел тестовый ключ (сброс в админке) — свой отложен: вернуться в него без пароля.
    if (s?.testId && s.hasHome && !$("#rlBack")) {
      form.querySelector(".relogin-msg").insertAdjacentHTML("afterend", `<button type="button" class="relogin-back" id="rlBack">Вернуться в свой аккаунт</button>`);
      $("#rlBack").onclick = () => void testGo($("#rlBack"));
    }
  }).catch(() => srvField(true));
  const busy = (on, text = "", bad = false) => {
    $("#rlGo").disabled = on;
    form.classList.toggle("busy", on);
    $("#rlErr").textContent = text;
    $("#rlErr").classList.toggle("ok", !bad);
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const server = $("#rlServer").value.trim(), login = $("#rlLogin").value.trim(), password = $("#rlPass").value;
    if (!server) { srvField(true); return void busy(false, "Впишите адрес сервера", true); }
    if (!login || !password) return void busy(false, "Впишите логин и пароль", true);
    busy(true, "Вхожу…");
    const started = Date.now();
    const settled = () => new Promise((r) => setTimeout(r, Math.max(0, started + RELOGIN_MIN_MS - Date.now())));
    try {
      await maid.login({ server, login, password });
    } catch (err) {
      await settled();
      busy(false, String(err?.message ?? err).replace(/^Error invoking remote method '[^']*': (Error: )?/, ""), true);
      return;
    }
    await settled();
    maid.focusInput(false);
    loadFail = "";
    $("#next").innerHTML = "";
    await load();
  };
}
// Запросы идут внахлёст (опрос раз в 5 с, «что-то изменилось», ответ горничной): ответ на более ранний запрос, пришедший
// позже свежего, отбрасывается — иначе только что добавленная задача пропадала из него, улетала в корзину и возвращалась.
let loadSeq = 0;
let loadApplied = 0;
// Связь вернулась. Не было дольше OFFLINE_SAY_MS — сказать вслух; короткий обрыв — только «починила» (гаечный ключ).
// Сообщения, ждавшие связи, — отправить сразу, не дожидаясь 20-секундного повтора. Спит — молча.
const OFFLINE_SAY_MS = 15_000;
const BACK_LINES = ["Связь вернулась — можно отмечать.", "Снова на связи!", "Связь починила, всё работает."];
let offlineSince = 0;
function backOnline() {
  online = true;
  settle();
  if (napping) return;
  const waiting = outbox.some((x) => x.state === "later");
  if (waiting) retryOutbox(null);
  if (Date.now() - offlineSince >= OFFLINE_SAY_MS && $("#bubble").classList.contains("hidden"))
    say(waiting ? "Связь вернулась — отправляю то, что ждало." : BACK_LINES[Math.floor(Math.random() * BACK_LINES.length)], { ms: 4500, mood: rinaMood("net_back") });
  else reactEv("net_back_short");
}
/** Старый сервер отдаёт завершённые планы в календаре дневника. Список дня показываем сразу, прогресс уточняем отдельно. */
async function loadLegacyPlanProgress(fresh, seq) {
  const { day, account } = fresh;
  if (fresh.plan_progress != null || account == null || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  let rows;
  try { rows = await maid.api("GET", `/api/diary/plans?from=${day}&to=${day}`); } catch { return; }
  // Пока ждали, могла смениться дата, учётная запись или версия данных. Снимки не смешиваем.
  if (seq !== loadSeq || data !== fresh || data.account !== account || !Array.isArray(rows)) return;
  const plans = rows.filter((row) => row?.kind === "plan" && row.day === day && (row.status === "done" || row.status === "active"));
  fresh.plan_progress = { done: plans.filter((row) => row.status === "done").length, total: plans.length };
  renderSoon();
}
/** День с сервера. Ответ — для опроса (poller): true — получен (или свежий уже есть), "stale" — вход устарел, false — сбой.
 *  failed — сверка версии (dayCheck) уже не дошла до сервера: тот же сбой без второго запроса (иначе «Нет связи» вдвое позже). */
async function load(failed = null) {
  const seq = ++loadSeq;
  try {
    if (failed) throw failed;
    const fresh = await maid.api("GET", "/api/today");
    if (seq < loadApplied) return true;
    loadApplied = seq;
    loadFail = "";
    rinaSync(fresh?.rina); // тег набора Рины другой — взять новый набор (rinaset.js); старый сервер без поля — ничего
    lastOkAt = dayFullAt = Date.now();
    const json = JSON.stringify(fresh);
    data = fresh;
    syncMarks(); // день сервера и часы идут — «через 2 часа», «завтра» в метке не устаревают (перерисовка — только если поменялись)
    lookSync(data.maid_hair, data.maid_eyes); // цвета волос и глаз с сайта (maidlook.js)
    daySleepSync(data); // подъём и отбой из «Персонализации»
    wxMorningMove(data); // «погода утром», выключенная на этом ПК, — один раз в учётную запись (weather.js, И-05)
    wxLoad(); // погода на сегодня (weather.js): раз в полчаса или при смене дня
    setLineCall(data.call); // обращение из «Персонализации» (lines.js): «хозяйка» или имя вместо «хозяин»
    applyTaskPos(data.tasks); // свой порядок, ещё не подтверждённый сервером, — поверх снимка
    forgetReopened(data.tasks);
    takeServerDone(data.done_today);
    habitHold(data, seq); // шаги ×N в пути — поверх снимка (до hpSync: «все привычки дня» и серии считают по показанному)
    hpSync(data); // перекаты огоньков, рубежи серий, «все привычки дня» (habitparty.js) — до сравнения
    xpSync(data.xp); // полоса опыта в шапке (xp.js) — до сравнения, сама решает, рисовать ли
    if (!online) backOnline();
    netDraw(); // «Нет связи · данные на …» уходит
    obRelogin(fresh?.account ?? null); // снова вошли — сообщения, ждавшие входа, уходят сами (в тот же аккаунт)
    pollResume(); // опрос стоял из‑за «вход устарел» — снова идёт
    void loadLegacyPlanProgress(fresh, seq);
    // Опрос (dayCheck): перерисовывать только когда что-то изменилось, иначе сбивается прокрутка списка.
    if (json === lastJson) return true;
    lastJson = json;
  } catch (err) {
    if (seq < loadApplied) return true; // свежий ответ уже пришёл — сбой старого запроса не в счёт
    // Нет связи — старые данные пока оставить, следующий опрос позже (poller: 5 → 10 → 30 → 60 с).
    loadFail = String(err?.message ?? "").replace(/^Error invoking remote method '[^']*': (Error: )?/, "").replace(/^[\u2063\u2064]+/, "");
    if (online) { online = false; offlineSince = Date.now(); settle(); }
    netDraw(); // данные на экране — «Нет связи · данные на 22:05»
    // Вход устарел — вместо списка «Войти» (данные остаются: по ним работают часы и полоса дней).
    if (!data || /^вход устарел/.test(loadFail)) { lastJson = ""; render(); } // «Нет связи» и почему
    return /^вход устарел/.test(loadFail) ? "stale" : false;
  }
  noteGoneTasks();
  renderSoon();
  watchPlans();
  if (dayScore === null) tickDayMood();
  tickDue(); // недовольство просрочкой — сразу по свежим данным
  return true;
}

