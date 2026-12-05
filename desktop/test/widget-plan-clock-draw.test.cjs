// Лента планов (#planClock, clock.js planClockDraw) и часы в шапке (#clock, widget.js drawClock) — разные функции.
// 05.12.2026: обе звались drawClock. Скрипты виджета делят одну глобальную область, а function с тем же именем из файла,
// который грузится позже, молча заменяет раннюю: с Пачки 6 ревью (7e8c6e0, часы шапки до данных) действовала только версия
// widget.js — смена «Даты заранее» (maid.on("prefs")), таймер ленты раз в 30 с и все перерисовки из clock.js обновляли часы
// шапки, а лента оставалась старой. Здесь куски настоящих файлов исполняются в одном vm по порядку widget.html.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetScripts } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const dir = path.join(__dirname, "..", "renderer");
const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");
const clock = read("clock.js");
const widget = read("widget.js");
const settings = read("settings.js");
const fnSrc = (src, name) => src.match(new RegExp(`\\nfunction ${name}\\([^]*?\\n\\}`))?.[0] ?? "";

// Имена: лента — только planClockDraw в clock.js; drawClock объявлена один раз — в widget.js.
const order = widgetScripts();
const declares = (name) => order.filter((f) => new RegExp(`^(?:async\\s+)?function ${name}\\(`, "m").test(read(f)));
check(JSON.stringify(declares("drawClock")) === JSON.stringify(["widget.js"]), `drawClock объявлена в: ${declares("drawClock")}`);
check(JSON.stringify(declares("planClockDraw")) === JSON.stringify(["clock.js"]), `planClockDraw объявлена в: ${declares("planClockDraw")}`);
check(!/\bdrawClock\b/.test(clock), "clock.js всё ещё зовёт drawClock (часы шапки) вместо ленты");
// Часы шапки зовут только widget.js и render — перерисовка панели, она же шапка (panel.js, вынесена из widget.js).
for (const f of order.filter((x) => x !== "widget.js" && x !== "panel.js")) check(!/\bdrawClock\(/.test(read(f)), `${f} зовёт drawClock — это часы шапки, не лента`);
check((read("panel.js").match(/\bdrawClock\(/g) ?? []).length === 1 && /\nfunction render\(\) \{[^]*?\n  drawClock\(now\);/.test(read("panel.js")), "panel.js зовёт drawClock не только из render");

// Исполнение: clock.js раньше widget.js, как в widget.html.
check(order.indexOf("clock.js") < order.indexOf("settings.js") && order.indexOf("settings.js") < order.indexOf("widget.js"), "порядок clock.js → settings.js → widget.js");
const prefs = settings.match(/maid\.on\("prefs", async \(\) => \{[^]*?\n\}\);/)?.[0] ?? "";
check(prefs, "в settings.js нет maid.on(\"prefs\")");
const tick = clock.match(/\nsetInterval\(\(\) => \{[^\n]*#planClock[^\n]*\}, 30_000\);/)?.[0] ?? "";
check(/planRedraw\(\)/.test(tick), "таймер ленты (30 с) не перерисовывает ленту через planRedraw (проверка planDrag)");
// Опрос без новых и убранных записей (watchPlans) — тоже через planRedraw: посреди перетаскивания список не пересобирать.
const quiet = clock.match(/if \(!fresh\.length && !freshTasks\.length && !gone\.length\) \{[^]*?\n  \}/)?.[0] ?? "";
check(/planRedraw\(\)/.test(quiet) && !/planClockDraw\(\)/.test(quiet), "watchPlans без новых записей перерисовывает ленту мимо planRedraw");

function el(id) {
  const classes = new Set();
  return {
    id, innerHTML: "", textContent: "", title: "", list: null,
    querySelector(sel) { return sel === ".pl-list" ? this.list : null; },
    classList: { contains: (c) => classes.has(c), toggle: (c, on) => (on ?? !classes.has(c)) ? classes.add(c) : classes.delete(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
  };
}
(async () => {
  try {
    const els = Object.fromEntries(["planClock", "clock", "miniClock", "day", "strip"].map((id) => [id, el(id)]));
    let onPrefs = null;
    let timer = null;
    const ctx = {
      $: (sel) => (sel === "#planClock .pc-days" ? els.strip : els[sel.replace(/^#/, "")] ?? null),
      data: { day: "2026-12-05" }, clockDay: "2026-12-05", collapsed: false,
      cfg: { clock: "list", dateLead: "1" },
      drawn: 0,
      planDrag: null, planListDay: null, strips: 0,
      dayStrip: () => `strip${++ctx.strips}`,
      // Как настоящая: каждый раз новая .pl-list с прокруткой 0.
      drawPlanList(box) { ctx.drawn++; box.innerHTML = `<ul class="pl-list" data-lead="${ctx.cfg.dateLead}"></ul>`; box.list = { scrollTop: 0 }; },
      keepBin() {},
      clockHM: () => "12:34", wxDay: () => "сб, 5 дек", localDay: () => "2026-12-05", miniDay: () => "",
      maid: { on: (name, f) => { if (name === "prefs") onPrefs = f; } },
      loadCfg: async () => { ctx.cfg = { ...ctx.cfg, dateLead: "7" }; },
      render() {}, hideClock() { ctx.hidden = true; },
      setInterval: (f) => { timer = f; },
    };
    vm.createContext(ctx);
    // Как на странице: сначала clock.js, потом settings.js, последним widget.js (его drawClock — часы шапки).
    vm.runInContext([fnSrc(clock, "redrawStrip"), fnSrc(clock, "planRedraw"), fnSrc(clock, "planClockDraw"), tick, prefs, fnSrc(widget, "drawClock")].join("\n;\n"), ctx);

    ctx.planClockDraw();
    check(ctx.drawn === 1 && /pl-list/.test(els.planClock.innerHTML), "planClockDraw не нарисовала #planClock");
    check(els.clock.textContent === "", "planClockDraw тронула часы в шапке");

    ctx.drawClock(new Date(2026, 11, 5, 12, 34));
    check(els.clock.textContent === "12:34" && ctx.drawn === 1, "drawClock — часы шапки, ленту не трогает");

    // Смена «Даты заранее» в настройках — лента перерисована с новым числом дней, панель не прячется.
    check(typeof onPrefs === "function", "обработчик prefs не подписан");
    await onPrefs?.();
    check(ctx.drawn === 2 && /data-lead="7"/.test(els.planClock.innerHTML), `смена «Даты заранее» не перерисовала ленту: ${els.planClock.innerHTML}`);
    check(!ctx.hidden, "смена «Даты заранее» спрятала ленту");

    // Таймер ленты: открыта — перерисована, спрятана — нет.
    timer?.();
    check(ctx.drawn === 3, "таймер не перерисовал открытую ленту");

    // Прокрутка: перерисовка того же дня (таймер) ставит новой .pl-list прежнюю прокрутку; другой день — сверху.
    els.planClock.list.scrollTop = 180;
    timer?.();
    check(ctx.drawn === 4 && els.planClock.list.scrollTop === 180, `таймер сбросил прокрутку ленты: ${els.planClock.list.scrollTop}`);
    ctx.clockDay = "2026-12-06";
    ctx.planClockDraw();
    check(els.planClock.list.scrollTop === 0, "другой день открылся не сверху");
    ctx.clockDay = "2026-12-05";
    ctx.planClockDraw();

    // Тянут карточку: таймер не пересобирает список (тянутая карточка осталась бы без страницы), только полоса дней.
    const before = els.planClock.innerHTML, drawn = ctx.drawn;
    ctx.planDrag = { li: {} };
    timer?.();
    check(ctx.drawn === drawn && els.planClock.innerHTML === before, "таймер пересобрал список посреди перетаскивания");
    check(els.strip.innerHTML === `strip${ctx.strips}` && ctx.strips === 1, "при перетаскивании таймер не обновил полосу дней");
    ctx.planDrag = null;
    timer?.();
    check(ctx.drawn === drawn + 1, "после перетаскивания таймер снова рисует ленту");

    els.planClock.classList.add("hidden");
    const shown = ctx.drawn;
    timer?.();
    check(ctx.drawn === shown, "таймер рисует спрятанную ленту");
  } catch (e) {
    check(false, `исполнение оборвалось: ${e?.stack ?? e}`);
  }
  console.log(`${n - bad}/${n} проверок`);
  if (bad) process.exit(1);
})();
