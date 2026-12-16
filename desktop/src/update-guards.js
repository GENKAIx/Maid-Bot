// Тихий перезапуск. Запрашиваем только в момент, когда обновление уже скачано.
const { appKey, foreground } = require("./activity.js");

const IDLE_SECONDS = 5 * 60;
const PROBE_MS = 2000;

// Состояние Windows без чтения окон. Полный экран, игры Direct3D, презентации и «тихий час»
// откладывают установку. Ответ 1 означает, например, включившуюся заставку или блокировку.
let shellState;
function notificationState() {
  if (process.platform !== "win32") return null;
  shellState ??= require("koffi").load("shell32.dll")
    .func("int32 __stdcall SHQueryUserNotificationState(_Out_ int32* state)");
  const out = [0];
  return shellState(out) === 0 ? out[0] : null;
}

function systemReady(tracker, query = notificationState, front = foreground) {
  const state = query();
  if (state === 1) return true; // QUNS_NOT_PRESENT
  if (state !== 5) return false; // QUNS_ACCEPTS_NOTIFICATIONS
  // Дополнительно проверяем игры в окне. Без согласия и на паузе не запрашиваем даже имя
  // программы (решение 62). Заголовок окна не нужен, имя не уходит ни в журнал, ни на сервер.
  if (!tracker?.enabled || tracker.pauseUntil > Date.now() || !tracker.games.length) return true;
  const name = front({ withSite: false })?.name;
  return !!name && name !== "?" && !tracker.games.some((game) => appKey(game) === appKey(name));
}

// Крестик полной версии только прячет окно. Не теряем правки на сайте (включая админку),
// незаконченный ввод в локальной форме настроек и запрос из уже скрытой быстрой записи.
// Статичные выражения возвращают только boolean. Ничего из страницы в код не подставляется.
const SITE_SAFE = `!!document.querySelector("#root > *")
  && !document.querySelector('[data-update-busy="true"], [aria-busy="true"], [role=dialog], [contenteditable=true], .adm-tf-draft, .composer.recording, .composer .pics, .composer .mic:disabled, .toast.ask, .toast.bad, .toast-prop')
  && !document.querySelector(".composer textarea")?.value`;
const LOCAL_SAFE = `!!document.querySelector("#composer") && !Voice.on
  && !document.querySelector("#mic:disabled, #input:disabled")
  && [...document.querySelectorAll("input,textarea")].every(el => el.type === "checkbox"
    ? el.checked === el.defaultChecked : el.value === el.defaultValue)`;
const QUICK_SAFE = `document.querySelector("#t")?.disabled === false`;

function probe(win, expression) {
  return win ? win.webContents.executeJavaScript(`document.readyState === "complete" && (${expression})`) : true;
}

function loaded(win) {
  if (!win) return true;
  if (win.isDestroyed()) return false;
  const wc = win.webContents;
  return !wc.isDestroyed() && !wc.isLoadingMainFrame() && !wc.isCrashed();
}

/** После ожидания окон ещё раз смотрим на активность. Тайм-аут, смена страницы, ошибка
 *  Windows или закрытие окна означают «попробуем в следующий раз». */
async function canAutoInstall({ powerMonitor, widget, mainWin, quick, settings, busy, ready = systemReady }) {
  function idle() {
    const seconds = powerMonitor.getSystemIdleTime();
    return Number.isFinite(seconds) && seconds >= IDLE_SECONDS && !busy()
      && (widget || settings.widget.show === false) && [widget, quick, mainWin].every(loaded)
      && !quick?.isVisible() && (!mainWin?.isVisible() || mainWin.isMinimized());
  }
  let timer;
  try {
    if (!idle() || !ready(settings.tracker)) return false;
    const checks = Promise.all([
      probe(widget, "widgetCanRestart()"),
      probe(mainWin, mainWin?.isLocal ? LOCAL_SAFE : SITE_SAFE),
      probe(quick, QUICK_SAFE),
    ]);
    const ok = await Promise.race([
      checks.then((results) => results.every((v) => v === true)),
      new Promise((resolve) => { timer = setTimeout(() => resolve(false), PROBE_MS); }),
    ]);
    return ok && idle() && ready(settings.tracker);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { canAutoInstall, systemReady };
