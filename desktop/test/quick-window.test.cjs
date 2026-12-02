// Окно быстрой записи (02.12.2026, quickwin.js): поверх любых окон, на экране под курсором, ввод сразу; закрыли (Esc, отправка)
// — фокус обратно в программу, где был человек, свернувшаяся при потере фокуса игра разворачивается; ушли щелчком в другое
// окно — окошко прячется, фокус не трогаем. Здесь — параметры окна и порядок вызовов на подмене окна и функций Windows.
const fs = require("fs");
const path = require("path");
const { QUICK_OPTS, QUICK_LEVEL, quickPlace, hwndOf, createQuickFocus } = require("../src/quickwin.js");
let bad = 0, n = 0;
const ok = (cond, what) => { n++; if (!cond) { bad++; console.log("FAIL", what); } };

// 1. Параметры окна.
ok(QUICK_OPTS.alwaysOnTop && QUICK_LEVEL === "screen-saver", "поверх всех, уровень screen-saver");
ok(QUICK_OPTS.skipTaskbar && !QUICK_OPTS.frame && QUICK_OPTS.show === false, "без рамки, без панели задач, не показывать до готовности");
ok(!QUICK_OPTS.minimizable && !QUICK_OPTS.maximizable && !QUICK_OPTS.fullscreenable && !QUICK_OPTS.resizable, "нельзя свернуть, развернуть, растянуть");
ok(QUICK_OPTS.focusable !== false, "окно берёт фокус — ввод сразу");
ok(JSON.stringify(quickPlace({ x: 1920, y: 0, width: 2560, height: 1400 })) === JSON.stringify({ x: 2920, y: 392, width: 560, height: 132 }), "второй экран: по центру, 28 % сверху");
ok(hwndOf(Buffer.from([0x34, 0x12, 0, 0, 0, 0, 0, 0])) === 0x1234 && hwndOf(Buffer.from([7, 0, 0, 0])) === 7, "HWND из Buffer");

// Подмена окна и Windows: всё пишется в журнал calls.
let calls = [];
const fakeWin = () => {
  let visible = false;
  return {
    setBounds: (b) => calls.push(`bounds ${b.x},${b.y}`),
    setAlwaysOnTop: (on, lvl) => calls.push(`top ${on} ${lvl}`),
    show: () => { visible = true; calls.push("show"); },
    showInactive: () => { visible = true; calls.push("showInactive"); },
    moveTop: () => calls.push("moveTop"),
    focus: () => calls.push("focus"),
    hide: () => { visible = false; calls.push("hide"); },
    isVisible: () => visible,
    isDestroyed: () => false,
    webContents: { focus: () => calls.push("wc.focus"), send: (ch) => calls.push(`send ${ch}`) },
  };
};
const OWN = 500;
const fakeNative = ({ fg = 100, iconic = {}, alive = true } = {}) => ({
  fg,
  iconic: { ...iconic },
  foreground() { return this.fg; },
  setForeground(h) { calls.push(`setForeground ${h}`); this.fg = h; return true; },
  isWindow: () => alive,
  isIconic(h) { return Boolean(this.iconic[h]); },
  restore(h) { calls.push(`restore ${h}`); this.iconic[h] = false; },
});
const area = () => ({ x: 0, y: 0, width: 1920, height: 1040 });

// 2. Показ: запомнить программу, место под курсором, поверх всех, фокус строке; ни одно чужое окно не трогается.
{
  calls = [];
  const nat = fakeNative({ fg: 100 });
  const q = createQuickFocus({ native: nat, area, own: (h) => h === OWN });
  const w = fakeWin();
  q.show(w);
  ok(q.prev === 100, "запомнили программу на переднем плане");
  ok(calls.join("|") === "bounds 680,291|top true screen-saver|show|moveTop|focus|wc.focus|send quick-open", "порядок показа: " + calls.join("|"));
  ok(!calls.some((c) => /restore|setForeground|minimize/.test(c)), "показ не сворачивает и не трогает чужие окна");

  // 3. Esc / отправка: фокус обратно ДО того, как окно спрячется (иначе Windows отдаст его виджету).
  nat.fg = OWN;
  calls = [];
  q.close(w);
  ok(calls.join("|") === "setForeground 100|hide", "закрытие: фокус назад, потом спрятать: " + calls.join("|"));
  ok(q.prev === 0, "после закрытия программа забыта");
}

// 4. Игра свернулась, когда окошко взяло фокус, — после закрытия разворачивается.
{
  calls = [];
  const nat = fakeNative({ fg: 200 });
  const q = createQuickFocus({ native: nat, area, own: (h) => h === OWN });
  const w = fakeWin();
  q.show(w);
  nat.iconic[200] = true; nat.fg = OWN;
  calls = [];
  q.close(w);
  ok(calls.join("|") === "restore 200|setForeground 200|hide", "свернувшаяся игра разворачивается: " + calls.join("|"));
}

// 5. Программа и до этого была свёрнута — не разворачивать.
{
  calls = [];
  const nat = fakeNative({ fg: 300, iconic: { 300: true } });
  const q = createQuickFocus({ native: nat, area, own: (h) => h === OWN });
  const w = fakeWin();
  q.show(w);
  calls = [];
  q.close(w);
  ok(!calls.includes("restore 300"), "была свёрнута — не разворачиваем");
}

// 6. Повторное нажатие при открытом окошке (впереди наше окно) — прежняя программа не забывается.
{
  const nat = fakeNative({ fg: 100 });
  const q = createQuickFocus({ native: nat, area, own: (h) => h === OWN });
  const w = fakeWin();
  q.show(w);
  nat.fg = OWN;
  q.show(w);
  ok(q.prev === 100, "повторное нажатие: помним программу, а не своё окно");
}

// 7. Человек сам щёлкнул в другое окно — спрятать, фокус не перехватывать.
{
  const nat = fakeNative({ fg: 100 });
  const q = createQuickFocus({ native: nat, area, own: (h) => h === OWN });
  const w = fakeWin();
  q.show(w);
  nat.fg = 400;
  calls = [];
  q.blurred(w);
  ok(calls.join("|") === "hide" && q.prev === 0, "ушли в другое окно — только спрятать: " + calls.join("|"));
  calls = [];
  q.close(w);
  ok(!calls.some((c) => c.startsWith("setForeground")), "закрытие после ухода не возвращает старую программу");
}

// 8. Программа закрылась, пока было открыто окошко, и без функций Windows — просто спрятать.
{
  const nat = fakeNative({ fg: 100, alive: false });
  const q = createQuickFocus({ native: nat, area, own: () => false });
  const w = fakeWin();
  q.show(w);
  calls = [];
  q.close(w);
  ok(calls.join("|") === "hide", "закрытой программе фокус не отдаём");
  const q2 = createQuickFocus({ native: null, area });
  const w2 = fakeWin();
  q2.show(w2);
  calls = [];
  q2.close(w2);
  ok(calls.join("|") === "hide", "без функций Windows — просто спрятать");
}

// 9. main.js: окно из QUICK_OPTS, показ и скрытие только через quickFocus (не quick.show/hide напрямую, не app.focus).
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");
const cut = main.slice(main.indexOf("// --- быстрый ввод ---"), main.indexOf("function refreshTray()"));
ok(/new BrowserWindow\(\{ \.\.\.QUICK_OPTS/.test(cut), "окно создаётся из QUICK_OPTS");
ok(/quick\.on\("blur", \(\) => quickFocus\.blurred\(quick\)\)/.test(cut), "blur → quickFocus.blurred");
ok(!/quick\.(show|hide|focus)\(/.test(cut) && !/app\.focus/.test(main), "нет прямого quick.show/hide/focus и app.focus");
ok(/ipcMain\.on\("quick-hide", hideQuick\)/.test(main), "Esc и отправка → hideQuick (фокус назад)");

console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
