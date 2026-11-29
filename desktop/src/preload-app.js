const { contextBridge, ipcRenderer } = require("electron");

// Главное окно — сайт с сервера. Ему доступны только настройки виджета на этом ПК и общее — запуск с Windows, горячие клавиши (раздел «Виджет»): ни ключа, ни api, ни Node.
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
// этого не умеет — тогда полосу, за которую окно тащится, кладёт сама программа: 10 px по верху, левее кнопок окна.
window.addEventListener("load", () => {
  if (document.documentElement.classList.contains("win-own")) return;
  const bar = document.createElement("div");
  bar.style.cssText = "position:fixed;top:0;left:0;right:138px;height:10px;z-index:2147483647;-webkit-app-region:drag";
  document.body.append(bar);
});

contextBridge.exposeInMainWorld("maidDesktop", {
  // Окно без полосы Windows: сайт узнаёт такую программу по этой функции (в прежних её нет) и шлёт цвет и высоту кнопок окна.
  titleBar: (look) => ipcRenderer.invoke("app:titlebar", look),
  // Щелчок по значку программы слева сверху: показать виджет рядом с главным окном (main.js «виджет рядом с главным окном»).
  widgetBeside: () => ipcRenderer.invoke("app:widget-beside"),
  widget: () => ipcRenderer.invoke("app:widget-get"),
  saveWidget: (patch) => ipcRenderer.invoke("app:widget-set", patch),
  resetWidget: () => ipcRenderer.invoke("app:widget-reset"),
  general: () => ipcRenderer.invoke("app:general-get"),
  saveGeneral: (patch) => ipcRenderer.invoke("app:general-set", patch),
  // Обновление программы с сервера (updates.js): состояние, проверить, обновить; onUpdate — подписка, возвращает отписку.
  update: () => ipcRenderer.invoke("app:update-get"),
  checkUpdate: () => ipcRenderer.invoke("app:update-check"),
  installUpdate: () => ipcRenderer.invoke("app:update-install"),
  // Тестовый аккаунт (админка «Тестовые аккаунты», web/src/screens/AdminTests.tsx): войти ключом из админки — только со страницы
  // /admin (main.js settings:enter-test проверит, что ключ тестового) — и вернуться в свой. Ответ — { ok, error? }.
  enterTest: (token) => ipcRenderer.invoke("settings:enter-test", token),
  switchBack: () => ipcRenderer.invoke("settings:switch-back").then(() => ({ ok: true }), (e) => ({ ok: false, error: String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "") })),
  onUpdate: (cb) => {
    const fn = (_e, s) => cb(s);
    ipcRenderer.on("app:update", fn);
    return () => ipcRenderer.removeListener("app:update", fn);
  },
});
