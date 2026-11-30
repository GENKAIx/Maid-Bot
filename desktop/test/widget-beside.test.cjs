// Щелчок по значку программы слева сверху в главном окне (29.11.2026): виджет встаёт рядом с главным окном — справа, верх к
// верху; справа на этом экране нет места — слева; нигде не помещается — целиком на экране, с той стороны, где места больше.
// Здесь — расчёт места (main.js besideMain, чистая функция) на разных экранах и подключение; живой ход на стенде —
// stress/beside.test.cjs.
const fs = require("fs");
const path = require("path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
const main = read("src/main.js"), preload = read("src/preload-app.js");
let bad = 0, n = 0;
const ok = (cond, what) => { n++; if (!cond) { bad++; console.log("FAIL", what); } };
const cut = (src, from, to) => { const i = src.indexOf(from); return i < 0 ? "" : src.slice(i, src.indexOf(to, i)); };

const code = cut(main, "const BESIDE_GAP", "function besideOpts");
ok(code, "main.js: besideMain");
if (code) {
  const { besideMain, BESIDE_GAP } = new Function(code + "; return { besideMain, BESIDE_GAP };")();
  const area = (x, y, w, h) => ({ x, y, width: w, height: h });
  const PANEL_W = 340;
  // Что видно на месте: развёрнутая панель (380 + вытянутая часть), свёрнутая карточка (68 и 120 px); голова горничной над ней.
  const LOOKS = [["развёрнут", { blockH: 380, head: 131 + 12, leftNeed: 272 }], ["развёрнут, вытянут на 200", { blockH: 580, head: 131 + 12, leftNeed: 272 }],
    ["развёрнут, большая горничная", { blockH: 380, head: 182, leftNeed: 272 }], ["свёрнут", { blockH: 68, head: 131, leftNeed: 0 }], ["свёрнут, высокая карточка", { blockH: 120, head: 131, leftNeed: 0 }]];
  const SCREENS = [["1920×1080 100%", 1920, 1040], ["1920×1080 125%", 1536, 824], ["1920×1080 150%", 1280, 680], ["1366×768 125%", 1093, 574], ["1280×720 150%", 853, 440], ["2560×1440", 2560, 1400]];
  const BAR = 56; // высота кнопок окна — как шапка раздела
  // Виджет (горничная + видимая часть) задевает кнопки главного окна: 138 px у его правого края, BAR от верха (на экране).
  const onButtons = (p, o, m, a) => p.panelX < m.x + m.width && p.panelX + PANEL_W > m.x + m.width - 138
    && p.top - o.head < Math.max(m.y, a.y) + BAR && p.top + o.blockH > m.y;
  const inside = (p, o, a) => p.panelX >= a.x && p.panelX + PANEL_W <= a.x + a.width && p.top >= a.y && p.top + o.blockH <= a.y + a.height;

  // 1. Обычный случай со снимка владельца: окно 1060×760 слева, справа свободно — панель справа вплотную, верх к верху.
  {
    const a = area(0, 0, 1920, 1040), m = { x: 200, y: 180, width: 1060, height: 760 }, o = { panelW: PANEL_W, ...LOOKS[0][1] };
    const p = besideMain(m, [a], o);
    ok(p.side === "right" && p.panelX === 200 + 1060 + BESIDE_GAP && p.top === 180, "справа, верх к верху: " + JSON.stringify(p));
    ok(p.area === a, "экран — тот, где главное окно");
    ok(BESIDE_GAP >= 8 && BESIDE_GAP <= 24, "зазор между окном и панелью 8…24 px");
  }
  // 2. Справа места нет — слева; у развёрнутого слева ещё нужно место под выдвижные «Планы на день» (leftNeed).
  {
    const a = area(0, 0, 1920, 1040), m = { x: 820, y: 100, width: 1060, height: 760 };
    const p = besideMain(m, [a], { panelW: PANEL_W, ...LOOKS[0][1] });
    ok(p.side === "left" && p.panelX + PANEL_W === 820 - BESIDE_GAP && p.top === 143, "слева вплотную; верх не выше головы горничной: " + JSON.stringify(p));
    const f = besideMain({ ...m, x: 400, width: 1500 }, [a], { panelW: PANEL_W, ...LOOKS[3][1] });
    ok(f.side === "left" && f.panelX === 400 - BESIDE_GAP - PANEL_W, "свёрнутому слева хватает 358 px");
    const u = besideMain({ ...m, x: 400, width: 1500 }, [a], { panelW: PANEL_W, ...LOOKS[0][1] });
    ok(u.side === "left" && u.panelX === 272, "развёрнутому слева тесно — у левого края с местом под планы, поверх окна: " + JSON.stringify(u));
  }
  // 3. Перебор: экраны (масштаб Windows — просто экран меньше), виды виджета, места и размеры главного окна, в том числе
  //    развёрнутое на весь экран (границы на 8 px за краями). Видимая часть всегда целиком на экране главного окна.
  for (const [sn, sw, sh] of SCREENS) for (const [ln, look] of LOOKS) {
    const a = area(0, 0, sw, sh), o = { panelW: PANEL_W, bar: BAR, ...look };
    const mains = [{ x: -8, y: -8, width: sw + 16, height: sh + 16 }, { x: 0, y: 0, width: 640, height: 480 }, { x: sw - 640, y: sh - 480, width: 640, height: 480 },
      { x: Math.round(sw / 2) - 530, y: 20, width: 1060, height: 760 }, { x: 30, y: sh - 300, width: 700, height: 600 }, { x: sw - 200, y: -100, width: 900, height: 500 }];
    for (const m of mains) {
      const p = besideMain(m, [a], o), tag = `${sn}, ${ln}, окно ${JSON.stringify(m)}`;
      const fits = sh >= look.head + look.blockH + 8;
      if (fits) ok(inside(p, o, a), `${tag}: за экраном ${JSON.stringify({ x: p.panelX, y: p.top })}`);
      ok(p.panelX >= a.x && p.panelX + PANEL_W <= a.x + a.width, `${tag}: панель по ширине за экраном`);
      ok(p.top + look.blockH <= a.y + a.height - 8, `${tag}: низ под панелью задач`);
      // Рядом, а не поверх — когда место есть: справа, иначе слева.
      const roomR = a.x + a.width - (m.x + m.width) >= PANEL_W + BESIDE_GAP, roomL = m.x - a.x >= PANEL_W + BESIDE_GAP + look.leftNeed;
      if (roomR) ok(p.side === "right" && p.panelX === m.x + m.width + BESIDE_GAP, `${tag}: справа есть место, а стоит ${p.side} ${p.panelX}`);
      else if (roomL) ok(p.side === "left" && p.panelX + PANEL_W === m.x - BESIDE_GAP, `${tag}: слева есть место, а стоит ${p.side} ${p.panelX}`);
      // Верх к верху, если так помещается (и виджет встал рядом, а не поверх окна).
      if ((roomR || roomL) && m.y >= a.y + look.head && m.y + look.blockH <= a.y + a.height - 8) ok(p.top === m.y, `${tag}: верх ${p.top}, а у окна ${m.y}`);
      // Поверх окна (места рядом нет) — не на его кнопках «свернуть / развернуть / закрыть»: горничная с панелью ниже них,
      // если по высоте экрана так помещается.
      if (Math.max(m.y, a.y) + BAR + look.head + look.blockH + 8 <= sh) ok(!onButtons(p, o, m, a), `${tag}: виджет на кнопках окна ${JSON.stringify({ x: p.panelX, y: p.top })}`);
    }
  }
  // 3а. Окно на весь экран, горничная справа: панель у правого края, но вся ниже кнопок окна (правый верхний угол 138×56).
  {
    const a = area(0, 0, 1920, 1040), o = { panelW: PANEL_W, bar: BAR, ...LOOKS[0][1] };
    const p = besideMain({ x: -8, y: -8, width: 1936, height: 1056 }, [a], o);
    ok(p.panelX === 1920 - PANEL_W && p.top === BAR + o.head, "окно на весь экран: у правого края, голова горничной под кнопками окна: " + JSON.stringify(p));
    const low = besideMain({ x: 300, y: 300, width: 1300, height: 600 }, [a], o);
    ok(low.top === 300 + BAR + o.head, "окно не у верха экрана: ниже его кнопок, а не кнопок экрана: " + JSON.stringify(low));
    const tight = besideMain({ x: -8, y: -8, width: 869, height: 456 }, [area(0, 0, 853, 440)], o);
    ok(tight.top === 440 - 8 - o.blockH, "экран ниже виджета: главное — остаться на экране: " + JSON.stringify(tight));
  }
  // 4. Несколько мониторов: считается экран, на котором главного окна больше; на соседний виджет не перескакивает.
  {
    const A = area(0, 0, 1920, 1040), B = area(1920, 0, 1280, 984), L = area(-1600, 200, 1600, 860), o = { panelW: PANEL_W, ...LOOKS[0][1] };
    const onB = besideMain({ x: 1960, y: 200, width: 1060, height: 700 }, [A, B, L], o);
    ok(onB.area === B && onB.side === "right" && onB.panelX === 3200 - PANEL_W, "окно на втором экране, справа и слева тесно — на втором же, у края, где места больше: " + JSON.stringify(onB));
    const edge = besideMain({ x: 1300, y: 200, width: 800, height: 700 }, [A, B, L], o);
    ok(edge.area === A && edge.side === "left" && edge.panelX === 1300 - BESIDE_GAP - PANEL_W, "окно на стыке, больше на первом — слева на первом: " + JSON.stringify(edge));
    const onL = besideMain({ x: -1500, y: 300, width: 900, height: 600 }, [A, B, L], o);
    ok(onL.area === L && onL.side === "right" && onL.panelX === -600 + BESIDE_GAP && onL.top === 200 + 143, "экран слева с отрицательными координатами: " + JSON.stringify(onL));
    const lost = besideMain({ x: 9000, y: 9000, width: 800, height: 600 }, [A, B, L], o);
    ok(lost.area === A && inside(lost, o, A), "окно вне экранов — на основном, целиком на экране");
  }
}

// 5. Подключение: просьба — только из главного окна со страницы сервера; выключенный виджет включается тем же путём, что
//    из меню у часов (toggleWidget — настройка show и меню остаются верными); место запоминается, как после перетаскивания.
const h = cut(main, 'ipcMain.handle("app:widget-beside"', "\n});");
ok(h, "main.js: ipc app:widget-beside");
ok(/if \(!fromApp\(e\)\) return null;/.test(h), "app:widget-beside: сторож fromApp");
ok(/toggleWidget\(true\)/.test(h) && /placeBeside\(\)/.test(h), "app:widget-beside: toggleWidget(true) и placeBeside()");
const pb = cut(main, "function placeBeside", "\n}\n");
ok(/besideMain\(mainWin\.getBounds\(\), screen\.getAllDisplays\(\)\.map\(\(d\) => d\.workArea\), o\)/.test(pb), "placeBeside: границы главного окна и рабочие области экранов");
// Окно ставится, когда оно спрятало содержимое (besideGo, после beside-hidden): появление — widget-beside-in.test.cjs.
const bg = cut(main, "function besideGo", "\n}\n");
ok(/reviveWidget\(/.test(bg) && /settleTo\(/.test(bg), "besideGo: показать поверх окон и поставить с запоминанием (settleTo → rememberWidget)");
ok(/widgetBeside: \(\) => ipcRenderer\.invoke\("app:widget-beside"\)/.test(preload), "preload-app.js: widgetBeside → app:widget-beside");

console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
