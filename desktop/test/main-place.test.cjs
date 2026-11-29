// Где открыть главное окно программы (29.11.2026): по умолчанию 1280×800 посередине основного экрана (экран меньше — окно
// меньше, с полями); запомненные размер, место и «развёрнуто» — как были, если окно ещё видно на подключённом экране
// (монитор отключили, сменили разрешение или масштаб Windows — по умолчанию). Здесь — main.js mainPlace (чистая функция);
// запоминание и восстановление на стенде — stress/main-window.test.cjs.
const fs = require("fs");
const path = require("path");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");
let bad = 0, n = 0;
const ok = (cond, what) => { n++; if (!cond) { bad++; console.log("FAIL", what); } };
const cut = (src, from, to) => { const i = src.indexOf(from); return i < 0 ? "" : src.slice(i, src.indexOf(to, i)); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const code = cut(main, "const MAIN_W", "// --- конец: место главного окна ---");
ok(code, "main.js: mainPlace");
if (code) {
  const { mainPlace, MAIN_W, MAIN_H, MAIN_MIN_W, MAIN_MIN_H, MAIN_GAP } = new Function(code + "; return { mainPlace, MAIN_W, MAIN_H, MAIN_MIN_W, MAIN_MIN_H, MAIN_GAP };")();
  const area = (x, y, width, height) => ({ x, y, width, height });
  const box = (x, y, width, height, maximized = false) => ({ x, y, width, height, maximized });
  const FHD = area(0, 0, 1920, 1040); // 1920×1080, панель задач 40 px
  const inside = (r, a) => r.x >= a.x && r.y >= a.y && r.x + r.width <= a.x + a.width && r.y + r.height <= a.y + a.height;

  ok(MAIN_W === 1280 && MAIN_H === 800, "по умолчанию 1280×800");
  ok(MAIN_MIN_W === 760 && MAIN_MIN_H === 480, "не меньше 760×480");
  ok(MAIN_GAP >= 16 && MAIN_GAP <= 40, "поле до края экрана 16…40 px");

  // 1. Первый запуск: 1280×800 посередине основного экрана (первая рабочая область — основного).
  ok(same(mainPlace(undefined, [FHD]), box(320, 120, 1280, 800)), "первый запуск — посередине: " + JSON.stringify(mainPlace(undefined, [FHD])));
  ok(same(mainPlace(null, [area(0, 0, 2560, 1400), FHD]), box(640, 300, 1280, 800)), "посередине основного, а не второго");
  // Экран меньше: окно входит с полями и стоит посередине (1366×768 — 1366×728 без панели задач; 1920×1080 со 150% — 1280×680;
  // 1366×768 со 125% — 1093×574; 1280×720 со 150% — 853×440; основной экран левее нуля).
  for (const a of [area(0, 0, 1366, 728), area(0, 0, 1280, 680), area(0, 0, 1093, 574), area(0, 0, 853, 440), area(-1280, 0, 1280, 680)]) {
    const p = mainPlace(undefined, [a]);
    const w = Math.max(Math.min(MAIN_W, a.width - 2 * MAIN_GAP), Math.min(MAIN_MIN_W, a.width));
    const h = Math.max(Math.min(MAIN_H, a.height - 2 * MAIN_GAP), Math.min(MAIN_MIN_H, a.height));
    ok(p.width === w && p.height === h && inside(p, a), `экран ${a.width}×${a.height}: ${JSON.stringify(p)}`);
    const l = p.x - a.x, r = a.x + a.width - p.x - p.width, t = p.y - a.y, b = a.y + a.height - p.y - p.height;
    ok(Math.abs(l - r) <= 1 && Math.abs(t - b) <= 1, `экран ${a.width}×${a.height}: посередине`);
  }
  {
    const p = mainPlace(undefined, [area(0, 0, 1366, 728)]);
    ok(p.width === 1280 && p.height === 728 - 2 * MAIN_GAP, "1366×768: 1280 в ширину, по высоте с полями: " + JSON.stringify(p));
  }

  // 2. Запомненное место на том же экране — как было.
  ok(same(mainPlace(box(100, 50, 1400, 900), [FHD]), box(100, 50, 1400, 900)), "запомненное — как было");
  ok(same(mainPlace(box(0, 0, 1920, 1040), [FHD]), box(0, 0, 1920, 1040)), "во весь экран руками — как было");
  // 3. Несколько мониторов: второй справа, второй слева (отрицательные координаты), второй сверху.
  const two = [FHD, area(1920, 0, 2560, 1400)];
  ok(same(mainPlace(box(2200, 100, 1600, 1000), two), box(2200, 100, 1600, 1000)), "на втором мониторе справа — там же");
  const left = [FHD, area(-1920, 0, 1920, 1040)];
  ok(same(mainPlace(box(-1700, 40, 1280, 800), left), box(-1700, 40, 1280, 800)), "на мониторе слева (x < 0) — там же");
  const above = [FHD, area(0, -1080, 1920, 1040)];
  ok(same(mainPlace(box(300, -1000, 1280, 800), above), box(300, -1000, 1280, 800)), "на мониторе сверху (y < 0) — там же");
  // 4. Монитор отключили: запомненное место нигде не видно — по умолчанию посередине основного.
  ok(same(mainPlace(box(2200, 100, 1600, 1000), [FHD]), box(320, 120, 1280, 800)), "монитор справа отключён — посередине основного");
  ok(same(mainPlace(box(-1700, 40, 1280, 800), [FHD]), box(320, 120, 1280, 800)), "монитор слева отключён — посередине основного");
  // 5. Частью за экраном: верх окна (шапка, за неё тащить) виден — окно целиком возвращается на этот экран; не виден — по умолчанию.
  {
    const p = mainPlace(box(1500, 200, 1280, 800), [FHD]);
    ok(same(p, box(640, 200, 1280, 800)), "вылез вправо — сдвинут на экран: " + JSON.stringify(p));
    const q = mainPlace(box(-600, 500, 1280, 800), [FHD]);
    ok(same(q, box(0, 240, 1280, 800)), "вылез влево и вниз — сдвинут на экран: " + JSON.stringify(q));
    ok(same(mainPlace(box(1850, 200, 1280, 800), [FHD]), box(320, 120, 1280, 800)), "видна полоска в 70 px — мало, по умолчанию");
    ok(same(mainPlace(box(300, 1030, 1280, 800), [FHD]), box(320, 120, 1280, 800)), "верх окна ушёл под панель задач — по умолчанию");
    ok(same(mainPlace(box(300, -500, 1280, 800), [FHD]), box(320, 120, 1280, 800)), "верх окна выше экрана — по умолчанию (шапки не достать)");
    const r = mainPlace(box(1800, 100, 1280, 800), two);
    ok(same(r, box(1920, 100, 1280, 800)), "на стыке двух мониторов — на тот, где шапки больше: " + JSON.stringify(r));
  }
  // 6. Сменили разрешение или масштаб: окно больше рабочей области — меньше, целиком на экране.
  {
    const small = area(0, 0, 1280, 680); // 1920×1080 со 150%
    const p = mainPlace(box(100, 50, 1700, 950), [small]);
    ok(same(p, box(0, 0, 1280, 680)), "окно больше экрана — по экрану: " + JSON.stringify(p));
    const q = mainPlace(box(600, 300, 1280, 800), [small]);
    ok(same(q, box(0, 0, 1280, 680)), "масштаб сменился — окно на экране: " + JSON.stringify(q));
  }
  // 7. Развёрнутое: запоминается обычное место и признак; признак сохраняется, даже если место пришлось взять по умолчанию.
  ok(same(mainPlace(box(100, 50, 1400, 900, true), [FHD]), box(100, 50, 1400, 900, true)), "развёрнутое — развёрнутым");
  ok(same(mainPlace(box(2200, 100, 1600, 1000, true), [FHD]), box(320, 120, 1280, 800, true)), "развёрнутое на отключённом мониторе — развёрнутым на основном");
  ok(mainPlace(box(100, 50, 1400, 900, "да"), [FHD]).maximized === false, "признак — только true");
  // 8. Прежнее окно меньше нового минимума (640) — не меньше 760; мусор в настройках — по умолчанию.
  ok(same(mainPlace(box(100, 50, 640, 400), [FHD]), box(100, 50, 760, 480)), "меньше минимума — до минимума");
  for (const v of [5, "x", [], {}, { x: "1", y: 0, width: 1280, height: 800 }, { x: NaN, y: 0, width: 1280, height: 800 }, { x: 0, y: 0, width: -5, height: 800 },
    { x: 0, y: 0, width: 1280, height: Infinity }, { x: 0, y: 0, width: 0, height: 800 }])
    ok(same(mainPlace(v, [FHD]), box(320, 120, 1280, 800)), "мусор — по умолчанию: " + JSON.stringify(v));
  // Дробные точки (масштаб 125%) — целые.
  const f = mainPlace(box(100.4, 50.6, 1280.2, 800.7), [FHD]);
  ok([f.x, f.y, f.width, f.height].every(Number.isInteger), "целые числа: " + JSON.stringify(f));
}

// Подключение: окно открывается по mainPlace, не меньше MAIN_MIN_W×MAIN_MIN_H, развёрнутое разворачивается до показа.
const win = cut(main, "function showMain", "mainWin.isLocal = local");
ok(/mainPlace\(settings\.mainWindow, mainAreas\(\)\)/.test(win), "showMain: место из mainPlace(settings.mainWindow, …)");
ok(/minWidth: MAIN_MIN_W, minHeight: MAIN_MIN_H/.test(win), "showMain: минимум MAIN_MIN_W × MAIN_MIN_H");
ok(/show: false/.test(win), "showMain: окно не показывается до места и разворота");
ok(/if \(at\.maximized\) mainWin\.maximize\(\);/.test(main), "развёрнутое — maximize до show");

console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
