// Появление виджета рядом с главным окном (30.11.2026, вариант 2 владельца): щелчок по значку программы — панель (или свёрнутая
// карточка) выезжает из-за края главного окна, следом снизу из-за неё целиком поднимается Рина и мягко садится; облачко — после.
// Здесь: расчёт выезда (widget.js besideSlide, чистая функция) — панель ни в один миг не заходит за край окна; что main.js сначала
// прячет содержимое, потом ставит окно и только тогда говорит «выезжай» с краем окна; спокойный вариант. Живой ход main.js —
// stress/beside.test.cjs, кадры — на стенде в Chrome.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8").replace(/\r\n/g, "\n");
const main = read("src/main.js"), widget = widgetSrc(), css = read("renderer/style.css");
const preload = read("src/preload.js"), stub = read("test/stress/stub.js");
let bad = 0, n = 0;
const ok = (cond, what) => { n++; if (!cond) { bad++; console.log("FAIL", what); } };
const cut = (src, from, to) => { const i = src.indexOf(from); return i < 0 ? "" : src.slice(i, src.indexOf(to, i)); };

// 1. Выезд: from — с какой стороны край (окно или край экрана), edge — его x в окне виджета, left/right — панель на месте.
const slideSrc = widget.match(/\nfunction besideSlide\([^]*?\n\}\r?\n/)?.[0];
ok(slideSrc, "widget.js: besideSlide");
try {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${slideSrc ?? ""}\nthis.f = besideSlide;`, ctx);
  // Видимая часть панели при сдвиге tx: срез clip-path inset(верх справа низ слева) в координатах самой панели.
  const seen = (s, left, right, tx) => {
    const [, r, , l] = s.cut(tx).match(/-?[\d.]+px/g).map(parseFloat);
    return [left + tx + Math.max(0, l), right + tx - Math.max(0, r)];
  };
  for (const [name, from, edge, left, right] of [["справа от окна", "left", 262, 288, 612], ["слева от окна", "right", 638, 288, 612],
    ["окно во весь экран, у правого края экрана", "right", 620, 288, 612], ["у левого края экрана", "left", 8, 288, 612]]) {
    const s = ctx.f(from, edge, left, right);
    const [a0, b0] = seen(s, left, right, s.tx0);
    ok(b0 - a0 <= 0.5, `${name}: в начале панель целиком за краем (видно ${a0}…${b0})`);
    for (let k = 0; k <= 20; k++) {
      const tx = s.tx0 * (1 - k / 20);
      const [a, b] = seen(s, left, right, tx);
      if (b - a <= 0.5) continue;
      ok(from === "left" ? a >= edge - 0.5 : b <= edge + 0.5, `${name}: при сдвиге ${tx} панель зашла за край ${edge} (${a}…${b})`);
    }
    const [a1, b1] = seen(s, left, right, 0);
    ok(Math.abs(a1 - left) < 0.5 && Math.abs(b1 - right) < 0.5, `${name}: в конце панель видна целиком (${a1}…${b1})`);
    ok(/-40px/.test(s.cut(0)), `${name}: тень по другим сторонам не срезана`);
  }
} catch (e) {
  ok(false, `besideSlide оборвался: ${e?.stack ?? e}`);
}

// 2. main.js: сначала окно прячет содержимое (beside-hide → beside-hidden, без ответа — через 400 мс), потом окно встаёт на место
//    (settleTo, при смене режима «вниз» — после placeDown) и только тогда — beside-in с краем; новое окно до этого не показывается.
const pb = cut(main, "function placeBeside", "\n}\n");
ok(/webContents\.send\("beside-hide"\)/.test(pb), "placeBeside: сначала просит окно спрятать содержимое");
ok(!/settleTo\(/.test(pb), "placeBeside: окно не переставляется, пока содержимое видно");
ok(/setTimeout\(besideGo, 400\)/.test(pb), "placeBeside: окно не ответило — всё равно встать через 400 мс");
ok(/ipcMain\.on\("beside-hidden", besideGo\)/.test(main), "main.js: beside-hidden → besideGo");
const go = cut(main, "function besideGo", "\n}\n");
ok(/reviveWidget\(/.test(go) && /settleTo\(/.test(go) && /besideIn\(\)/.test(go), "besideGo: показать, поставить, выезжать");
ok(go.indexOf("settleTo(") >= 0 && go.indexOf("settleTo(") < go.indexOf("reviveWidget("), "besideGo: сначала на место, потом показать (не показанное и свёрнутое — не на прежнем месте)");
const closed = cut(main, 'widget.on("closed"', "});");
ok(["besideWait = false", "besideNext = besideShow = null", "clearTimeout(besideTimer)"].every((x) => closed.includes(x)), "createWidget: окно закрыли — флажки хода к главному окну сброшены");
ok(/if \(!pendingDown\) besideIn\(\)/.test(go), "besideGo: при смене режима «вниз» выезд — после placeDown");
ok(/besideIn\(\)/.test(cut(main, "function placeDown", "\n}\n")), "placeDown: выезд после перестановки карточки");
const bi = cut(main, "function besideIn", "\n}\n");
ok(/webContents\.send\("beside-in", \{ from, edge: edge - w\.x \}\)/.test(bi), "besideIn: сторона и край в координатах окна виджета");
ok(/over \? n\.p\.side/.test(bi), "besideIn: поверх окна — из-за края экрана с той стороны, к которой прижат");
ok(/widget\.once\("ready-to-show", \(\) => besideWait \|\| besideNext \|\| widget\.showInactive\(\)\)/.test(main), "createWidget: включённый щелчком по значку не показывается до выезда");
ok(/besideHidden: \(\) => ipcRenderer\.send\("beside-hidden"\)/.test(preload), "preload.js: besideHidden");
ok(/"beside-hide", "beside-in"/.test(preload), "preload.js: каналы beside-hide и beside-in");
ok(/besideHidden: \(\) => send\("beside-hidden"\)/.test(stub), "stress/stub.js: besideHidden");

// 3. widget.js: прячет и выезжает; спокойный вариант — короткое проявление; облачко и значки — после посадки Рины.
ok(/maid\.on\("beside-hide"/.test(widget) && /maid\.on\("beside-in", besideEnter\)/.test(widget), "widget.js: обработчики beside-hide и beside-in");
const enter = widget.match(/\nfunction besideEnter\([^]*?\n\}\r?\n/)?.[0] ?? "";
ok(enter, "widget.js: besideEnter");
ok(/cfg\.fx === "quiet" \|\| matchMedia\("\(prefers-reduced-motion: reduce\)"\)\.matches/.test(enter), "besideEnter: «Тихо» и «меньше движения» — спокойный вариант");
ok(/collapsed \? \$\("#mini"\) : \$\("#w"\)/.test(enter), "besideEnter: свёрнутый — выезжает карточка");
ok(/besideSlide\(/.test(enter) && /clipPath/.test(enter) && /translateX/.test(enter), "besideEnter: панель едет и срезана по краю");
ok(/translateY/.test(enter) && /scale\(\.98, 1\.03\)/.test(enter), "besideEnter: Рина поднимается с тем же подскоком, что при разворачивании");
ok(/fadeAt = Math\.max\(SLIDE, landed - FADE_EARLY\)/.test(enter) && /\[\$\("#bubble"\)[^\n]*delay: fadeAt/.test(enter), "besideEnter: облачко и значки проявляются к посадке Рины");
const nums = Object.fromEntries([...enter.matchAll(/\b(SLIDE|RISE_AT|RISE|FADE|FADE_EARLY) = (\d+)/g)].map((m) => [m[1], Number(m[2])]));
ok(nums.RISE_AT <= 180, `besideEnter: Рина поднимается, пока панель ещё доезжает (RISE_AT ${nums.RISE_AT})`);
const total = Math.max(nums.SLIDE, nums.RISE_AT + nums.RISE - nums.FADE_EARLY) + nums.FADE;
ok(total >= 500 && total <= 800, `besideEnter: всё появление 0,5–0,8 с (${total} мс)`);
ok(/classList\.remove\("beside-hide"\)/.test(enter), "besideEnter: содержимое открывается в том же кадре, что начинается выезд");
ok(/\.stage\.beside-hide \{ opacity: 0; \}/.test(css), "style.css: .stage.beside-hide");
// Щелчок посреди выезда: сначала спрятать (класс), потом остановить выезд — иначе кадр, где всё на месте целиком; ответ — после кадра.
const hide = cut(widget, 'maid.on("beside-hide"', "\n});\n");
ok(hide && hide.indexOf('classList.add("beside-hide")') >= 0 && hide.indexOf('classList.add("beside-hide")') < hide.indexOf("besideRun?.()"), "beside-hide: сначала спрятать, потом остановить выезд");
ok(/const seen = !besideRun &&/.test(hide), "beside-hide: посреди выезда — без угасания");
ok(/if \(!seen\) return void after\(\)/.test(hide) && /requestAnimationFrame\(\(\) => requestAnimationFrame\(tell\)\)/.test(hide), "beside-hide: и без угасания ответ — после нарисованного кадра");
ok(/besideRun\?\.\(\)/.test(widget.match(/\nfunction foldAnimated\([^]*?\n\}\r?\n/)?.[0] ?? ""), "foldAnimated: свёртка посреди выезда его останавливает");

console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
