// Окно быстрой записи (Alt+Shift+Пробел): поверх любых окон, на экране под курсором, ввод сразу; закрыли или отправили —
// фокус обратно в программу, где был человек. Без этого Windows отдавала фокус «следующему» окну (часто виджету), а игра или
// видео, свернувшиеся при потере фокуса, так и оставались свёрнутыми. Каталог 05, «Горячие клавиши и окно».
// Эксклюзивный полноэкранный режим DirectX перекрыть нельзя: такая игра сама сворачивается, когда фокус уходит, — после
// закрытия окошка она разворачивается обратно (restore).

// Полоска записи 540 px и поле 30 px вокруг под её тень; сверху справа над полоской — горничная: выглядывает из-за верхнего
// края при открытии и прячется за него при закрытии (quick.js, style.css .qmaid).
const QUICK_BAR = 540;
const QUICK_PAD = 30; // поле под тень полоски
const QUICK_MAID = 122; // сколько горничной видно над полоской (150 − 28 под полоской)
const QUICK_W = QUICK_BAR + 2 * QUICK_PAD;
const QUICK_H = 270; // поле снизу 30 + полоска (до ~118 с метками) + горничная 122
// Окно прячется после того, как горничная уехала вниз (quick.js LEAVE_MS 320 мс); страница не ответила — всё равно прячем.
const QUICK_LEAVE_MAX = 700;
// Параметры окна: без рамки и панели задач, нельзя свернуть, развернуть, растянуть и сделать полноэкранным.
const QUICK_OPTS = Object.freeze({
  width: QUICK_W, height: QUICK_H, frame: false, transparent: true, resizable: false, movable: false,
  minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, show: false,
});
// Уровень «поверх всех»: выше обычных topmost-окон и полноэкранного браузера (на Windows — HWND_TOPMOST и moveTop).
const QUICK_LEVEL = "screen-saver";

/** Место окна: полоска по центру рабочей области экрана под курсором, её низ там же, где был у прежнего окна 560×132
 *  (28 % высоты + 122). */
function quickPlace(area) {
  return {
    x: Math.round(area.x + (area.width - QUICK_W) / 2),
    y: Math.round(area.y + area.height * 0.28) + 122 + QUICK_PAD - QUICK_H,
    width: QUICK_W, height: QUICK_H,
  };
}

/** HWND из getNativeWindowHandle() (Buffer 8 или 4 байта) — число. */
function hwndOf(buf) {
  if (!buf || !buf.length) return 0;
  return buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
}

// --- функции Windows (koffi, как трекер ПК в activity.js) ---
let win32 = null;
function nativeWin32() {
  if (process.platform !== "win32") return null;
  if (win32) return win32;
  try {
    const koffi = require("koffi");
    const user32 = koffi.load("user32.dll");
    const f = {
      foreground: user32.func("intptr_t __stdcall GetForegroundWindow()"),
      setForeground: user32.func("bool __stdcall SetForegroundWindow(intptr_t hWnd)"),
      isWindow: user32.func("bool __stdcall IsWindow(intptr_t hWnd)"),
      isIconic: user32.func("bool __stdcall IsIconic(intptr_t hWnd)"),
      showWindow: user32.func("bool __stdcall ShowWindow(intptr_t hWnd, int cmd)"),
    };
    win32 = {
      foreground: () => Number(f.foreground()),
      setForeground: (h) => f.setForeground(h),
      isWindow: (h) => f.isWindow(h),
      isIconic: (h) => f.isIconic(h),
      restore: (h) => f.showWindow(h, 9), // SW_RESTORE
    };
  } catch {
    win32 = null;
  }
  return win32;
}

/**
 * Показ и скрытие окна быстрой записи. win — BrowserWindow (или подмена в тесте), native — функции Windows (null — без них:
 * просто показать и спрятать), area() — рабочая область экрана под курсором, own(hwnd) — окно нашей программы,
 * look() — набор цветов горничной для страницы.
 * show() — запомнить программу на переднем плане, поставить окно на экран под курсором, поверх всех, дать фокус строке;
 *   страница получает quick-open — полоска появляется, горничная выезжает снизу.
 * close() — страница доиграла уход (Esc, отправка, ушли в другое окно): вернуть фокус запомненной программе (свернулась —
 *   развернуть), потом спрятать окно.
 * blurred() — человек сам ушёл в другое окно: фокус не трогаем, страница играет уход (quick-leave) и зовёт close();
 *   не позвала за QUICK_LEAVE_MAX — прячем сами.
 */
function createQuickFocus({ native, area, own = (_h) => false, look = () => "", log = (..._args) => {}, timer = setTimeout, clear = clearTimeout }) {
  let prev = 0; // программа, из которой открыли окошко
  let prevIconic = false; // она уже была свёрнута — не разворачивать
  let closing = false; // идёт close(): blur от возврата фокуса — не уход
  let leaveTimer = null;
  const stopLeave = () => { if (leaveTimer) clear(leaveTimer); leaveTimer = null; };
  const alive = (win) => win && !win.isDestroyed();
  return {
    show(win) {
      stopLeave();
      const h = native ? native.foreground() : 0;
      // Повторное нажатие при открытом окошке (впереди наше окно) — прежнюю программу не забываем.
      if (h && !own(h)) {
        prev = h;
        prevIconic = Boolean(native.isIconic(h));
      }
      win.setBounds(quickPlace(area()));
      win.setAlwaysOnTop(true, QUICK_LEVEL);
      win.show();
      win.moveTop();
      win.focus();
      win.webContents.focus();
      win.webContents.send("quick-open", { look: look() });
    },
    close(win) {
      stopLeave();
      const h = prev;
      prev = 0;
      closing = true;
      try {
        if (h && native && native.isWindow(h)) {
          // Игра или видео свернулись, когда окошко взяло фокус, — развернуть обратно.
          if (native.isIconic(h) && !prevIconic) native.restore(h);
          if (!native.setForeground(h)) log("быстрая запись: фокус не вернулся");
        }
        if (alive(win) && win.isVisible()) win.hide();
      } finally {
        closing = false;
      }
    },
    blurred(win) {
      if (closing || !alive(win) || !win.isVisible() || leaveTimer) return;
      prev = 0;
      win.webContents.send("quick-leave");
      leaveTimer = timer(() => {
        leaveTimer = null;
        if (alive(win) && win.isVisible()) win.hide();
      }, QUICK_LEAVE_MAX);
    },
    get prev() { return prev; },
  };
}

module.exports = { QUICK_OPTS, QUICK_LEVEL, QUICK_W, QUICK_H, QUICK_BAR, QUICK_PAD, QUICK_MAID, QUICK_LEAVE_MAX, quickPlace, hwndOf, nativeWin32, createQuickFocus };
