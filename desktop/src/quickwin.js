// Окно быстрой записи (Alt+Shift+Пробел): поверх любых окон, на экране под курсором, ввод сразу; закрыли или отправили —
// фокус обратно в программу, где был человек. Без этого Windows отдавала фокус «следующему» окну (часто виджету), а игра или
// видео, свернувшиеся при потере фокуса, так и оставались свёрнутыми. Каталог 05, «Горячие клавиши и окно».
// Эксклюзивный полноэкранный режим DirectX перекрыть нельзя: такая игра сама сворачивается, когда фокус уходит, — после
// закрытия окошка она разворачивается обратно (restore).

const QUICK_W = 560;
const QUICK_H = 132;
// Параметры окна: без рамки и панели задач, нельзя свернуть, развернуть, растянуть и сделать полноэкранным.
const QUICK_OPTS = Object.freeze({
  width: QUICK_W, height: QUICK_H, frame: false, transparent: true, resizable: false, movable: false,
  minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, show: false,
});
// Уровень «поверх всех»: выше обычных topmost-окон и полноэкранного браузера (на Windows — HWND_TOPMOST и moveTop).
const QUICK_LEVEL = "screen-saver";

/** Место окна: по центру рабочей области экрана под курсором, на 28 % высоты сверху. */
function quickPlace(area) {
  return { x: Math.round(area.x + (area.width - QUICK_W) / 2), y: Math.round(area.y + area.height * 0.28), width: QUICK_W, height: QUICK_H };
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
 * просто показать и спрятать), area() — рабочая область экрана под курсором, own(hwnd) — окно нашей программы.
 * show() — запомнить программу на переднем плане, поставить окно на экран под курсором, поверх всех, дать фокус строке.
 * close() — вернуть фокус запомненной программе (свернулась — развернуть), потом спрятать окно.
 * blurred() — человек сам ушёл в другое окно: спрятать, фокус не трогать.
 */
function createQuickFocus({ native, area, own = () => false, log = () => {} }) {
  let prev = 0; // программа, из которой открыли окошко
  let prevIconic = false; // она уже была свёрнута — не разворачивать
  return {
    show(win) {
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
      win.webContents.send("quick-open");
    },
    close(win) {
      const h = prev;
      prev = 0;
      if (h && native && native.isWindow(h)) {
        // Игра или видео свернулись, когда окошко взяло фокус, — развернуть обратно.
        if (native.isIconic(h) && !prevIconic) native.restore(h);
        if (!native.setForeground(h)) log("быстрая запись: фокус не вернулся");
      }
      if (win && !win.isDestroyed() && win.isVisible()) win.hide();
    },
    blurred(win) {
      prev = 0;
      if (win && !win.isDestroyed() && win.isVisible()) win.hide();
    },
    get prev() { return prev; },
  };
}

module.exports = { QUICK_OPTS, QUICK_LEVEL, QUICK_W, QUICK_H, quickPlace, hwndOf, nativeWin32, createQuickFocus };
