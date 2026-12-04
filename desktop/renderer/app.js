// Главное окно: сегодня, планы, задачи, даты, настройки и поле ввода (как сообщение боту).

// Главное окно теперь показывает веб-приложение с сервера; эта страница открывается для настроек
// (из трея или пока не выполнен вход) и как запасной вид, если сервер недоступен.
let tab = new URLSearchParams(location.search).get("tab") === "settings" ? "settings" : "today";
let today = null;

const content = $("#content");

async function load() {
  try {
    today = await maid.api("GET", "/api/today");
  } catch (e) {
    today = null;
    content.innerHTML = `<h2>Нет связи</h2><p class="muted">${esc(e.message)}</p><p><button id="toSettings">Открыть настройки</button></p>`;
    $("#toSettings").onclick = () => show("settings");
    return;
  }
  render();
}

function eventItem(e, withDay) {
  const time = e.time ? `${e.time}${e.end_time ? "–" + e.end_time : ""}` : "весь день";
  return `<li><span class="time">${esc(time)}</span><span>${withDay ? `<span class="muted">${humanDay(e.date_iso)} · </span>` : ""}${esc(e.title)}</span></li>`;
}
function taskItem(t) {
  const due = t.due_date ? ` <span class="tag">до ${humanDay(t.due_date)}</span>` : "";
  return `<li><span class="check" data-done="${t.id}" title="Сделано"></span><span class="${t.priority === "high" ? "high" : ""}">${esc(t.title)}</span>${due}</li>`;
}
const list = (items, empty) => (items.length ? `<ul class="list">${items.join("")}</ul>` : `<p class="empty">${empty}</p>`);

function render() {
  if (tab === "settings") return renderSettings();
  if (!today) return load();
  const d = today;
  if (tab === "today") {
    const bySec = {};
    for (const r of d.diary) if (r.section !== "summary" && r.section !== "tags") (bySec[r.section] ??= []).push(r.text);
    const act = d.activity.flatMap((a) => [
      a.active_sec ? `<li>💻 ${dur(a.active_sec)} за ПК <span class="muted">${esc(a.apps.slice(0, 3).map((x) => x.name).join(", "))}</span></li>` : "",
      a.games.length ? `<li>🎮 ${dur(a.games.reduce((s, g) => s + g.sec, 0))} — ${esc(a.games.map((g) => g.name).join(", "))}</li>` : "",
    ]).filter(Boolean);
    content.innerHTML = `
      <h2>${humanDay(d.day)}</h2>
      <div class="cards">
        <div class="card"><h3>Планы</h3>${list(d.events.map((e) => eventItem(e)), "Планов нет")}</div>
        <div class="card"><h3>Задачи</h3>${list(d.tasks.slice(0, 8).map(taskItem), "Задач нет")}</div>
        <div class="card"><h3>Скоро</h3>${list(d.dates.filter((x) => x.inDays <= 14).map((x) => `<li><span class="time">${dateWhen(x)}</span><span>${esc(x.title)}${x.age ? ` (${x.age})` : ""}</span></li>`), "Ничего важного")}</div>
        <div class="card"><h3>Дневник</h3>${list(Object.entries(bySec).map(([s, l]) => `<li><b>${SECTION[s] ?? s}</b><span>${esc(l.join("; "))}</span></li>`), "Пока пусто — напишите, как прошёл день")}</div>
        <div class="card"><h3>Компьютер</h3>${list(act, "Нет данных трекера")}</div>
      </div>`;
  } else if (tab === "plans") {
    content.innerHTML = `<h2>Планы</h2><div class="cards"><div class="card"><h3>Сегодня</h3>${list(d.events.map((e) => eventItem(e)), "Нет")}</div>
      <div class="card"><h3>Ближайшие 2 недели</h3>${list(d.upcoming.map((e) => eventItem(e, true)), "Нет")}</div></div>`;
  } else if (tab === "tasks") {
    content.innerHTML = `<h2>Задачи</h2><div class="cards"><div class="card">${list(d.tasks.map(taskItem), "Открытых задач нет")}</div></div>`;
  } else if (tab === "dates") {
    content.innerHTML = `<h2>Важные даты</h2><p class="muted small">Ближайшие 30 дней. Все даты — команда /dates в боте.</p>
      <div class="cards"><div class="card">${list(d.dates.map((x) => `<li><span class="time">${humanDay(x.on)}</span><span>${esc(x.title)}${x.age ? ` (${x.age})` : ""} <span class="tag">${dateWhen(x)}</span></span></li>`), "Нет")}</div></div>`;
  }
}

async function renderSettings() {
  const s = await maid.settings();
  const st = s.tracker.state ?? {};
  // Сервер не принял ключ (loginStale, main.js) — вход не считается выполненным: форма входа открыта сразу.
  const logged = s.hasToken && !s.loginStale;
  content.innerHTML = `
    <h2>Настройки</h2>
    <div class="form">
      ${s.testId ? `<div class="row test-strip"><span><b>Тестовый аккаунт #${Number(s.testId)}</b>${s.hasHome ? "" : ` <span class="muted small">· свой ключ не отложен — после выхода войдите своим логином</span>`}</span><button class="primary" id="testBack">${s.hasHome ? "Вернуться в свой" : "Выйти из тестового"}</button></div>` : ""}
      ${logged ? `<div class="row"><span class="muted">Вход выполнен: ${esc(s.server)}</span><button id="relogin">Войти под другим логином</button></div>` : ""}
      <div class="form login-box${logged ? " closed" : ""}" id="loginBox">
        ${s.loginStale ? `<p class="high">Вход устарел: сервер больше не принимает его. Войдите снова.</p>` : ""}
        <p class="muted small">Адрес сервера, логин и пароль прислал бот в приглашении.</p>
        <label>Адрес сервера<input id="server" value="${esc(s.server)}" placeholder="https://…" /></label>
        ${s.insecure ? `<p class="small high">Адрес без https: пароль и записи идут по сети открытым текстом. Укажите адрес https://…</p>` : ""}
        <label>Логин<input id="login" autocomplete="username" /></label>
        <label>Пароль<input id="password" type="password" autocomplete="current-password" /></label>
        <div class="row"><button class="primary" id="doLogin">Войти</button></div>
        <p class="muted small">Забыли пароль? Напишите горничной в Telegram /password, и она пришлёт новый.</p>
      </div>
      <label class="row"><input type="checkbox" id="wshow" style="width:auto" ${s.widget.show ? "checked" : ""}/> Виджет поверх всех окон</label>
      <label>Прозрачность виджета <input id="wop" type="range" min="0.4" max="1" step="0.02" value="${s.widget.opacity}" /></label>
      <label class="row"><input type="checkbox" id="auto" style="width:auto" ${s.autostart ? "checked" : ""}/> Запускать вместе с Windows</label>
      <label class="row"><input type="checkbox" id="track" style="width:auto" ${s.tracker.enabled ? "checked" : ""}/> Считать и отправлять время за ПК</label>
      <p class="small muted">На сервер уходят названия программ, их значки, минуты в них по часам дня и время простоя, из браузера только сайты вроде YouTube. Заголовки окон и файлы не уходят. Названия и минуты попадают в итог дня, его пишет ИИ-сервис.${!s.tracker.enabled ? " Пока галочки нет, программа ничего не считает." : ""}</p>
      <label>Игры — имена программ, по одной в строке<textarea id="games" rows="5">${esc(s.tracker.games.join("\n"))}</textarea></label>
      <label>Быстрая запись<input id="kq" value="${esc(s.keys.quick)}" /></label>
      <label>Взять/отпустить виджет<input id="kg" value="${esc(s.keys.grab)}" /></label>
      <p class="small muted">Трекер: ${st.error ? `<span class="high">${esc(st.error)}</span>` : st.last ? `отправлено ${new Date(st.last).toLocaleTimeString("ru-RU")}` : "ещё не отправлял"}</p>
      <div class="row"><button class="primary" id="save">Сохранить</button><button id="tnow">Отправить ПК сейчас</button></div>
    </div>`;
  const plain = (e) => String(e.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
  // Тестовый аккаунт (main.js settings:switch-back): тестовый ключ закрывается, свой встаёт на место; свой устарел — форма входа.
  if ($("#testBack")) $("#testBack").onclick = async () => {
    toast("Возвращаюсь в свой аккаунт…");
    try { await maid.switchBack(); } catch (e) { return toast(esc(plain(e))); }
    today = null;
    const now = await maid.settings();
    toast(now.loginStale ? "Свой вход устарел — войдите снова" : "Вы снова в своём аккаунте ✓");
    renderSettings();
  };
  if ($("#relogin")) $("#relogin").onclick = () => { $("#loginBox").classList.remove("closed"); $("#login").focus(); };
  // Вход: адрес, логин и пароль — программа получает ключ сама и открывает свой аккаунт (сайт) в этом окне.
  const doLogin = async () => {
    toast("Вхожу…");
    let r;
    try {
      r = await maid.login({ server: $("#server").value.trim(), login: $("#login").value.trim(), password: $("#password").value });
    } catch (e) { return toast(esc(plain(e))); }
    today = null;
    // Вход есть, но на диск не записался (main.js saveSettings) — сказать честно, а не «✓».
    toast(r?.saveError ? esc(r.saveError) : "Вход выполнен ✓");
    maid.openMain();
  };
  $("#doLogin").onclick = doLogin;
  $("#password").addEventListener("keydown", (e) => { if (e.key === "Enter") doLogin(); });
  if (!logged) $(s.server ? "#login" : "#server").focus();
  $("#save").onclick = async () => {
    let r;
    try { r = await maid.saveSettings({
      widget: { show: $("#wshow").checked, opacity: Number($("#wop").value) },
      tracker: { enabled: $("#track").checked, games: $("#games").value.split("\n").map((x) => x.trim()).filter(Boolean) },
      keys: { quick: $("#kq").value.trim(), grab: $("#kg").value.trim() },
      autostart: $("#auto").checked,
    }); } catch (e) { return toast(esc(plain(e))); }
    toast(r?.saveError ? esc(r.saveError) : "Сохранено ✓");
  };
  $("#tnow").onclick = async () => {
    await maid.trackNow();
    renderSettings();
  };
}

function show(t) {
  tab = t;
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("on", a.dataset.tab === t));
  render();
}
document.querySelectorAll("nav a").forEach((a) => (a.onclick = () => show(a.dataset.tab)));
document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("on", a.dataset.tab === tab));

content.addEventListener("click", async (e) => {
  const id = e.target.dataset?.done;
  if (!id) return;
  await maid.api("POST", `/api/tasks/${id}`, { status: "done" });
  maid.changed();
});

let toastTimer = 0; // облачко внизу уходит само через 15 с
function toast(html, reply) {
  const box = $("#toast");
  box.innerHTML = `<div class="toast">${html}${reply?.undoable ? `<div class="actions"><button id="undo">↩ Отменить</button></div>` : ""}</div>`;
  if (reply?.undoable) {
    $("#undo").onclick = async () => {
      const r = await maid.api("POST", "/api/undo", { messageId: reply.messageId });
      toast(esc(r.text));
      maid.changed();
    };
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (box.innerHTML = ""), 15000);
}

$("#composer").onsubmit = async (e) => {
  e.preventDefault();
  if (Voice.on) return void toggleMic();
  const input = $("#input");
  const text = input.value.trim();
  if (!text) return;
  input.disabled = true;
  try {
    const r = await maid.api("POST", "/api/input", { text, id: crypto.randomUUID() });
    toast(tgHtml(r.text), r);
    input.value = "";
    maid.changed();
  } catch (err) {
    toast(`<span class="high">${esc(err.message)}</span>`);
  } finally {
    input.disabled = false;
    input.focus();
  }
};
// Голосом: щелчок — запись, ещё щелчок — распознать и записать, Esc — отменить.
let micTick = 0;
function micUi(on) {
  const mic = $("#mic");
  const box = $("#composer");
  mic.classList.toggle("rec", on);
  mic.title = on ? "Отправить запись" : "Сказать голосом";
  box.classList.toggle("recording", on);
  clearInterval(micTick);
  if (!on) return;
  const time = box.querySelector(".rec-time");
  const show = () => (time.textContent = Voice.clock());
  show();
  micTick = setInterval(show, 250);
  Voice.wave(box.querySelector(".rec-wave"), "#cdbcff");
}
async function toggleMic() {
  const mic = $("#mic");
  if (mic.disabled) return;
  if (!Voice.on) {
    try {
      await Voice.start(toggleMic);
    } catch (err) {
      return toast(`<span class="high">Нет доступа к микрофону: ${esc(err.message)}</span>`);
    }
    return micUi(true);
  }
  micUi(false);
  const v = await Voice.stop();
  if (!v) return;
  mic.disabled = true;
  toast("🎙 Распознаю…");
  try {
    const r = await maid.api("POST", "/api/voice", { ...v, id: crypto.randomUUID() });
    toast(`<div class="heard">🎙 ${esc(r.heard)}</div>${tgHtml(r.text)}`, r);
    maid.changed();
  } catch (err) {
    toast(`<span class="high">${esc(err.message)}</span>`);
  } finally {
    mic.disabled = false;
  }
}
$("#mic").onclick = toggleMic;
$("#composer .rec-trash").onclick = () => Voice.cancel().then(() => micUi(false));
document.addEventListener("keydown", (e) => {
  if (!Voice.on) return;
  if (e.key === "Escape") Voice.cancel().then(() => micUi(false));
  else if (e.key === "Enter") { e.preventDefault(); toggleMic(); }
});
$("#input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    $("#composer").requestSubmit();
  }
});

maid.on("changed", () => {
  today = null;
  if (tab !== "settings") load();
});
setInterval(() => tab !== "settings" && load(), 60_000);
load();
