// Окно быстрой записи (02.12.2026, quickwin.js): поверх любых окон, на экране под курсором, ввод сразу; закрыли (Esc, отправка)
// — фокус обратно в программу, где был человек, свернувшаяся при потере фокуса игра разворачивается; ушли щелчком в другое
// окно — окошко прячется, фокус не трогаем. Здесь — параметры окна и порядок вызовов на подмене окна и функций Windows.
const fs = require("fs");
const path = require("path");
const { QUICK_OPTS, QUICK_LEVEL, QUICK_BAR, QUICK_PAD, QUICK_MAID, QUICK_LEAVE_MAX, quickPlace, hwndOf, createQuickFocus } = require("../src/quickwin.js");
let bad = 0, n = 0;
const ok = (cond, what) => { n++; if (!cond) { bad++; console.log("FAIL", what); } };

// 1. Параметры окна.
ok(QUICK_OPTS.alwaysOnTop && QUICK_LEVEL === "screen-saver", "поверх всех, уровень screen-saver");
ok(QUICK_OPTS.skipTaskbar && !QUICK_OPTS.frame && QUICK_OPTS.show === false, "без рамки, без панели задач, не показывать до готовности");
ok(!QUICK_OPTS.minimizable && !QUICK_OPTS.maximizable && !QUICK_OPTS.fullscreenable && !QUICK_OPTS.resizable, "нельзя свернуть, развернуть, растянуть");
ok(QUICK_OPTS.focusable !== false, "окно берёт фокус — ввод сразу");
ok(QUICK_BAR === 540 && QUICK_PAD >= 30 && QUICK_OPTS.width === QUICK_BAR + 2 * QUICK_PAD, "полоска 540 и поле под тень с обеих сторон");
ok(QUICK_OPTS.height >= QUICK_PAD + 118 + QUICK_MAID, "по высоте влезают поле, полоска с метками и горничная");
// Полоска по центру экрана, её низ — там же, где у прежнего окна 560×132 (28 % высоты + 122).
const at = quickPlace({ x: 1920, y: 0, width: 2560, height: 1400 });
ok(at.x + at.width / 2 === 1920 + 1280 && at.y + at.height - QUICK_PAD === 392 + 122, "второй экран: полоска по центру, низ на месте: " + JSON.stringify(at));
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
    webContents: { focus: () => calls.push("wc.focus"), send: (ch, d) => calls.push(`send ${ch}${d ? " " + JSON.stringify(d) : ""}`) },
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
  const q = createQuickFocus({ native: nat, area, own: (h) => h === OWN, look: () => "k1" });
  const w = fakeWin();
  q.show(w);
  ok(q.prev === 100, "запомнили программу на переднем плане");
  const p = quickPlace(area());
  ok(calls.join("|") === `bounds ${p.x},${p.y}|top true screen-saver|show|moveTop|focus|wc.focus|send quick-open {"look":"k1"}`, "порядок показа (страница узнаёт цвета горничной): " + calls.join("|"));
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

// 7. Человек сам щёлкнул в другое окно — фокус не перехватывать: страница играет уход (quick-leave) и зовёт close();
//    не позвала — окно прячется само через QUICK_LEAVE_MAX.
{
  let later = [];
  const nat = fakeNative({ fg: 100 });
  const q = createQuickFocus({ native: nat, area, own: (h) => h === OWN, timer: (f, ms) => (later.push({ f, ms }), later.length), clear: () => (later = []) });
  const w = fakeWin();
  q.show(w);
  nat.fg = 400;
  calls = [];
  q.blurred(w);
  ok(calls.join("|") === "send quick-leave" && q.prev === 0, "ушли в другое окно — горничная уезжает, программа забыта: " + calls.join("|"));
  q.blurred(w);
  ok(later.length === 1 && later[0].ms === QUICK_LEAVE_MAX && QUICK_LEAVE_MAX >= 400, "один запасной таймер на уход");
  calls = [];
  q.close(w); // страница доиграла уход
  ok(calls.join("|") === "hide", "после ухода — только спрятать, фокус не трогаем: " + calls.join("|"));
  ok(later.length === 0, "запасной таймер снят");
  // Страница не ответила — прячем сами.
  q.show(w);
  q.blurred(w);
  calls = [];
  later[0].f();
  ok(calls.join("|") === "hide", "страница молчит — окно прячется само");
}

// 7а. Возврат фокуса сам вызывает blur — это не уход: страница не получает quick-leave.
{
  const nat = fakeNative({ fg: 100 });
  let q;
  const w = fakeWin();
  nat.setForeground = (h) => { calls.push(`setForeground ${h}`); q.blurred(w); return true; };
  q = createQuickFocus({ native: nat, area, own: (h) => h === OWN, timer: () => 1, clear: () => {} });
  q.show(w);
  calls = [];
  q.close(w);
  ok(calls.join("|") === "setForeground 100|hide", "blur от возврата фокуса не шлёт quick-leave: " + calls.join("|"));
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
ok(/ipcMain\.on\("quick-hide", hideQuick\)/.test(main), "страница доиграла уход → hideQuick (фокус назад)");

// 10. Страница: Esc, отправка и quick-leave — уход горничной вниз, окно прячет main после LEAVE_MS; цвета — как в виджете.
const R = path.join(__dirname, "..", "renderer");
const qjs = fs.readFileSync(path.join(R, "quick.js"), "utf8");
const qhtml = fs.readFileSync(path.join(R, "quick.html"), "utf8");
const css = fs.readFileSync(path.join(R, "style.css"), "utf8");
const pre = fs.readFileSync(path.join(__dirname, "..", "src", "preload.js"), "utf8");
ok((qjs.match(/maid\.hideQuick\(/g) || []).length === 1 && /function leave\(\)[\s\S]*?LEAVE_MS\)/.test(qjs), "hideQuick только после ухода (leave)");
ok(/"Escape"[^\n]*leave\(\)/.test(qjs) && /maid\.on\("quick-leave", leave\)/.test(qjs) && /leave\(\), 4000\)/.test(qjs), "Esc, quick-leave и 4 с после ответа — уход");
ok(/pose\("listen"\)/.test(qjs) && /pose\("think"\)/.test(qjs) && /pose\("write"\)/.test(qjs) && /pose\("worried"\)/.test(qjs), "позы: слушает, думает, записала, тревога");
for (const n of ["listen", "think", "write", "worried"]) ok(fs.existsSync(path.join(__dirname, "..", "assets", "maid", n + ".webp")), "есть поза " + n);
const LEAVE_MS = Number(qjs.match(/const LEAVE_MS = (\d+)/)?.[1]);
const sec = (v) => Math.round(parseFloat(v) * 1000);
const maidOut = css.match(/\.qmaid img \{[^}]*transition: transform ([\d.]+)s/);
const gone = css.match(/\.qwrap \.qmaid \{ visibility: hidden; transition: visibility 0s ([\d.]+)s/);
const bar = css.match(/\.quick \.q \{[^}]*transition: opacity ([\d.]+)s ease-in ([\d.]+)s/);
ok(maidOut && gone && sec(gone[1]) >= sec(maidOut[1]), "горничная пропадает, только когда уехала целиком");
ok(bar && sec(bar[2]) >= sec(maidOut[1]), "полоска начинает гаснуть после ухода горничной — сквозь неё горничную не видно");
ok(bar && LEAVE_MS >= sec(bar[1]) + sec(bar[2]) && LEAVE_MS < QUICK_LEAVE_MAX, `окно прячется после ухода (${bar && sec(bar[1]) + sec(bar[2])} мс ≤ ${LEAVE_MS} < ${QUICK_LEAVE_MAX})`);
ok(/placeholder="Что записать\?"/.test(qhtml) && /\.quick \.q input::placeholder \{ text-align: center/.test(css), "подсказка короткая и по центру");
ok(/\.quick \.q \.out:empty \{ display: none/.test(css), "пустая строка ответа не держит место");
ok(/id="qwrap"/.test(qhtml) && /id="qface"/.test(qhtml) && /img-src 'self' data: blob:/.test(qhtml), "разметка: полоска и горничная, картинки blob");
ok(/\.qwrap\.on \.qmaid img \{ transform: none/.test(css) && /\.qmaid \{[^}]*margin-bottom: -\d+px[^}]*overflow: hidden[^}]*z-index: 0/.test(css) && /\.quick \.q \{[^}]*z-index: 1/.test(css), "горничная выезжает из-за верхнего края полоски (стоит за ней)");
ok(/\.qmaid img \{[^}]*right: \d+px/.test(css) && qhtml.indexOf('class="qmaid"') < qhtml.indexOf('id="f"'), "горничная сверху справа");
const sh = css.match(/\.quick \.q \{[^}]*box-shadow: 0 (\d+)px (\d+)px/);
ok(sh && Number(sh[1]) + Number(sh[2]) <= QUICK_PAD + 2 && Number(sh[2]) <= QUICK_PAD, "тень полоски влезает в поле окна, края не обрезаны");
ok(/prefers-reduced-motion[^}]*\.qmaid img[^}]*transition: none/.test(css), "меньше движения — без анимации");
ok(/quickMaid: \(name\) => ipcRenderer\.invoke\("quick:maid"/.test(pre) && /"quick-leave"/.test(pre), "мост: quickMaid и quick-leave");
ok(/ipcMain\.handle\("quick:maid"[\s\S]{0,200}e\.sender !== quick\.webContents/.test(main) && /lookCurrent = set \?\? ""/.test(main), "quick:maid — только окошку, набор из look:keep");

console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
