const { contextBridge, ipcRenderer } = require("electron");

// Главное окно — сайт с сервера. Ему доступны только настройки виджета на этом ПК и общее — запуск с Windows, горячие клавиши (раздел «Виджет»),
// учёт времени этого ПК (выключатель и пауза, «Настройки → Программа»): ни ключа, ни api, ни Node.
// main.js проверяет, что вызов пришёл из главного окна со страницы сервера из настроек.
// Один вход на программу (main.js, site-login:*): сайт (localStorage «maid.token», web/src/api.ts) и виджет — с одним ключом.
// Окно открылось — вход программы главнее: он кладётся сайту до того, как сайт его прочитает (preload выполняется раньше скриптов
// страницы). У программы входа нет, а у сайта есть — он и становится входом программы. Дальше раз в 1,5 с сверяем:
// вошли на сайте — это вход программы, вышли (кнопкой или ключ устарел — сайт стёр его) — программа тоже выходит.
try {
  const KEY = "maid.token";
  const mine = ipcRenderer.sendSync("site-login:get");
  let last = localStorage.getItem(KEY) ?? "";
  if (mine && mine !== last) { localStorage.setItem(KEY, mine); last = mine; }
  else if (!mine && last) ipcRenderer.send("site-login:keep", last);
  setInterval(() => {
    const now = localStorage.getItem(KEY) ?? "";
    if (now !== last) ipcRenderer.send("site-login:keep", (last = now));
  }, 1500);
} catch { /* хранилище недоступно — сайт попросит войти, как обычно */ }

// У главного окна нет полосы Windows (main.js, «шапка главного окна»): сайт сам отводит место под кнопки окна и говорит, за что
// окно тащить (web/src/winframe.ts ставит <html class="win-own">). Прежняя версия сайта (из кэша, или сервер ещё не обновлён)
// этого не умеет — тогда место под кнопки окна отводит сама программа: вся страница опускается на 32 px, сверху — полоса в цвет
// страницы, за которую окно тащится. Под кнопками окна не остаётся ни поиска, ни объявления владельца с крестиком. Кнопки окна
// красятся в цвет страницы (тема сайта может не совпадать с темой системы) — и заново, когда тема сменилась или открыта админка.
function spareBar() {
  if (document.documentElement.classList.contains("win-own")) return;
  const style = document.createElement("style");
  style.textContent = "html{box-sizing:border-box;padding-top:32px}";
  const bar = document.createElement("div");
  bar.style.cssText = "position:fixed;top:0;left:0;right:0;height:32px;z-index:2147483647;background-color:inherit;-webkit-app-region:drag";
  document.head.append(style);
  document.body.append(bar);
  const hex = (c) => "#" + (c.match(/\d+/g) ?? []).slice(0, 3).map((x) => Number(x).toString(16).padStart(2, "0")).join("");
  let said = "";
  const paint = () => {
    const st = getComputedStyle(document.body), look = { color: hex(st.backgroundColor), symbolColor: hex(st.color), height: 32 };
    if (said !== (said = JSON.stringify(look))) ipcRenderer.invoke("app:titlebar", look);
  };
  paint();
  new MutationObserver(paint).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  new MutationObserver(paint).observe(document.body, { attributes: true, attributeFilter: ["class"] });
}
window.addEventListener("load", spareBar);

// Не перезапускать программу поверх начатой правки, даже если окно свернули. Заполненные при открытии
// настройки не мешают. До первого ввода запоминаем исходное значение только в этом окне, без паролей.
// React может менять defaultValue уже при наборе. Строка записи сама учитывает картинки и голос.
const originals = new WeakMap();
function watchEdit({ target: el, type }) {
  if (!el.matches?.("input,textarea") || el.closest(".composer") ||
      ["checkbox", "radio", "range", "hidden", "button", "submit", "reset", "search"].includes(el.type)) return;
  if (type !== "input") {
    if (el.type !== "password" && !originals.has(el)) originals.set(el, el.value);
    return;
  }
  const initial = el.type === "password" ? "" : originals.get(el) ?? el.defaultValue;
  if (el.value === initial) {
    delete el.dataset.updateBusy;
    originals.delete(el);
  } else {
    el.dataset.updateBusy = "true";
    if (el.type !== "password") originals.set(el, initial);
  }
}
window.addEventListener("focusin", watchEdit, true);
window.addEventListener("beforeinput", watchEdit, true);
window.addEventListener("input", watchEdit, true);
// После успешной отправки React может сам очистить поле без события input.
window.addEventListener("visibilitychange", () => {
  if (!document.hidden) return;
  document.querySelectorAll('input[data-update-busy="true"],textarea[data-update-busy="true"]').forEach((target) => {
    watchEdit({ target, type: "input" });
  });
});

contextBridge.exposeInMainWorld("maidDesktop", {
  // Окно без полосы Windows: сайт узнаёт такую программу по этой функции (в прежних её нет) и шлёт цвет и высоту кнопок окна.
  titleBar: (look) => ipcRenderer.invoke("app:titlebar", look),
  // Щелчок по значку программы слева сверху: показать виджет рядом с главным окном (main.js «виджет рядом с главным окном»).
  widgetBeside: () => ipcRenderer.invoke("app:widget-beside"),
  widget: () => ipcRenderer.invoke("app:widget-get"),
  saveWidget: (patch) => ipcRenderer.invoke("app:widget-set", patch),
  resetWidget: () => ipcRenderer.invoke("app:widget-reset"),
  // [Тест] громкости: виджет играет свои звуки по очереди → { ok, reason?: "mute" | "hidden" } (main.js app:widget-sound-test).
  soundTest: () => ipcRenderer.invoke("app:widget-sound-test"),
  // «Пройти экскурсию» (раздел «Виджет»): виджет показывается и начинает экскурсию → { ok } (main.js app:widget-tour).
  tour: () => ipcRenderer.invoke("app:widget-tour"),
  // Учёт времени за ПК (И-03, сайт «Настройки → Программа»): { enabled, consent, pauseUntil }; включить — тот же ответ «Да», что
  // в вопросе виджета (принимает main); pause — «Не считать ближайший час». onTracker — подписка, возвращает отписку.
  tracker: () => ipcRenderer.invoke("app:tracker-get"),
  saveTracker: (patch) => ipcRenderer.invoke("app:tracker-set", patch),
  onTracker: (cb) => {
    const fn = (_e, s) => cb(s);
    ipcRenderer.on("app:tracker", fn);
    return () => ipcRenderer.removeListener("app:tracker", fn);
  },
  general: () => ipcRenderer.invoke("app:general-get"),
  saveGeneral: (patch) => ipcRenderer.invoke("app:general-set", patch),
  // Обновление программы с сервера (updates.js): состояние, проверить, обновить; onUpdate — подписка, возвращает отписку.
  update: () => ipcRenderer.invoke("app:update-get"),
  checkUpdate: () => ipcRenderer.invoke("app:update-check"),
  installUpdate: () => ipcRenderer.invoke("app:update-install"),
  setAutoUpdate: (enabled) => ipcRenderer.invoke("app:update-auto", enabled),
  // Тестовый аккаунт (админка «Тестовые аккаунты», web/src/screens/AdminTests.tsx): войти ключом из админки — только со страницы
  // /admin (main.js settings:enter-test проверит, что ключ тестового) — и вернуться в свой. Ответ — { ok, error? }.
  enterTest: (token) => ipcRenderer.invoke("settings:enter-test", token),
  switchBack: () => ipcRenderer.invoke("settings:switch-back").then(() => ({ ok: true }), (e) => ({ ok: false, error: String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "") })),
  // Правка на сайте прошла — виджет перечитает данные сразу (web/src/sync.ts ownChange).
  dataChanged: () => ipcRenderer.send("app:data-changed"),
  // Правка в виджете или быстрой записи — сайт перечитывает экран; возвращает отписку.
  onDataChanged: (cb) => {
    const fn = () => cb();
    ipcRenderer.on("app:data-changed", fn);
    return () => ipcRenderer.removeListener("app:data-changed", fn);
  },
  // Настройки виджета пришли из учётной записи (правили на другом ПК, main.js deskPrefs) — раздел «Виджет» перечитывает; отписка.
  onWidgetPrefs: (cb) => {
    const fn = () => cb();
    ipcRenderer.on("app:widget-prefs", fn);
    return () => ipcRenderer.removeListener("app:widget-prefs", fn);
  },
  onUpdate: (cb) => {
    const fn = (_e, s) => cb(s);
    ipcRenderer.on("app:update", fn);
    return () => ipcRenderer.removeListener("app:update", fn);
  },
});
