// Щелчок по названию привычки или по серой строке «не её день» в виджете открывает её слева, в левой панели (вариант В ревью
// docs/review/ревью-привычка-в-левой-панели-2026-12-07.html, решение владельца 07.12.2026; до того — главное окно на «/habits?h=»).
// Без Electron и браузера: вид панели (leftpanel.js lpHabitHtml, точки charts.js) и поведение habitside.js в vm с подставными
// maid.api, lp и данными: открыть, второй щелчок — закрыть, панели выключены — сайт, ответ на старый щелчок отброшен,
// «отметили в другом месте» — перечитана, «удалили» — ушла молча, кнопки шлют seen, окошки шлют только изменённое.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");
const charts = read("renderer/charts.js"), panel = read("renderer/leftpanel.js"), side = read("renderer/habitside.js"), common = read("renderer/common.js");
const widget = read("renderer/widget.js"), clock = read("renderer/clock.js"), html = read("renderer/widget.html"), css = read("renderer/style.css"), main = read("src/main.js");

// --- разметка и порядок ---
check(html.indexOf('src="widget.js"') < html.indexOf('src="habitside.js"'), "habitside.js грузится после widget.js (без новых обратных зависимостей)");
check(!/openSection\(`\/habits\?h=\$\{Number\(habitOpen\)\}`\)/.test(widget), "widget.js по-прежнему уводит название привычки на сайт");
const bodyClick = side.match(/\$\("#body"\)\.addEventListener\("click", \(e\) => \{[^]*?\n\}\);/)?.[0] ?? "";
check(/if \(e\.target\.closest\("\[data-done\], \[data-habit\], \[data-undo\]"\)\) return;/.test(bodyClick), "щелчок по кружку или «Вернуть» тоже открывает панель");
check(/li\.habit:not\(\.leaving\):not\(\.undo-row\) \.t/.test(bodyClick) && /li\.habit\.later/.test(bodyClick), "название и серая строка не ловятся (или ловится уезжающая строка)");
check(/\.w \.list li\.habit:not\(\.leaving\) \.t \{ cursor: pointer; \}/.test(css), "название привычки без курсора-ссылки");
check(/if \(!manual && lpHabitOpenId\(\) != null\) return false;/.test(panel), "запись словами вытесняет открытую руками привычку");
check(/const had = Boolean\(planMenu\);\n  closePlanMenu\(\);\n  if \(had && lp && !lp\.folded\) ev\.stopImmediatePropagation\(\);/.test(clock), "Esc при открытом окошке закрывает и панель");
check(/if \(planMenu\?\.classList\.contains\("hs-pop"\)\) closePlanMenu\(\);/.test(panel), "окошко остаётся, когда панель ушла");
check(/\.lp-page\.hab \{ overflow-y: auto;/.test(css), "панель привычки обрезается вместо прокрутки");
check(!/подряд/.test(panel.slice(panel.indexOf("function lpHabitHtml"), panel.indexOf("function lpPageHtml"))), "в панели привычки снова «N подряд» (убрано 07.12.2026)");

// Главный процесс пропускает только путь и, по желанию, «?h=число» (запасной путь на сайт и «⚙ Изменить…» в меню).
const re = main.match(/ipcMain\.on\("open-section"[^]*?if \(!(\/.+?\/)\.test\(String\(p\)\)/)?.[1];
check(re, "в main.js нет проверки адреса раздела");
if (re) {
  const rx = eval(re);
  for (const ok of ["/habits", "/habits?h=12", "/history/daily", "/"]) check(rx.test(ok), `адрес не пропущен: ${ok}`);
  for (const no of ["/habits?h=abc", "/habits?h=1&x=2", "https://evil.example/", "/habits?h=1#x"]) check(!rx.test(no), `лишний адрес пропущен: ${no}`);
}

// --- вид панели в vm ---
const habitPart = panel.slice(panel.indexOf("// --- привычка, открытая щелчком"), panel.indexOf("function lpPageHtml"));
const numsFn = panel.match(/\nfunction lpNumsHtml\([^]*?\n\}/)?.[0] ?? "";
const ctx = { console, matchMedia: () => ({ matches: false }), performance, requestAnimationFrame: () => 0 };
vm.createContext(ctx);
vm.runInContext(`${common.match(/\nconst esc = .*/)[0]}\n${charts}\n${numsFn}\n${habitPart}\nthis.esc = esc;`, ctx);
const today = "2026-12-07";
const days = Array.from({ length: 14 }, (_, i) => new Date(Date.UTC(2026, 10, 24 + i)).toISOString().slice(0, 10));
const hb = (o = {}) => ({ id: 7, due: true, next: "2026-12-08", status: null, count: 0, need: 1, days: "1234567", every: 1, start_date: "2026-11-01", end_date: null, times: ["08:00"], quiet: false, ask: "12:00", ...o });
const pan = (o = {}) => ({
  mode: "habit", key: "habit:7", title: "Зарядка", period: { from: days[0], to: today },
  chart: { type: "dots", fmt: "int", today, better: "up", todayFrom: null,
    points: days.map((day, i) => i === 13 ? { day, v: 0, k: "today" } : i === 2 ? { day, v: 0, k: "skip" } : i === 3 ? { day, v: 0, k: "part", p: 0.67 } : i === 5 ? { day, v: null } : { day, v: 1 }) },
  numbers: [{ label: "Рекорд", v: 31, fmt: "int" }, { label: "За 30 дней", v: 26, of: 30, fmt: "int" }],
  full: { href: "/habits?h=7", label: "Привычка на сайте" }, habit: hb(), ...o,
});
const v = (p) => ctx.lpHabitHtml(p);
const base = v(pan());
check(/Рекорд/.test(base) && /26 из 30/.test(base), "нет «Рекорд» и «За 30 дней»");
check(!/подряд|lp-streak/.test(base), "серия «N подряд» в панели, открытой щелчком");
check(/lp-ylab">Сегодня<[^]*al-ki al-h" data-hact="done"[^]*data-hact="skip"[^>]*>Пропустить/.test(base), "сегодня — нет кружка или пропуска");
check(/data-hact="rem"[^]*Напоминания<\/span><em>08:00<\/em>/.test(base) && /data-hact="days"[^]*Дни и срок<\/span><em>Каждый день<\/em>/.test(base), "нет строк «Напоминания 08:00» и «Дни и срок · Каждый день»");
check(/lp-dot-c skip/.test(base) && /url\(#lpHatch\)|id="lpHatch"/.test(base) && /пропуск/.test(base), "пропуск не серой штриховкой");
check(/lp-dot-c part/.test(base) && /lp-dot-part/.test(base) && /отмечено 67 %/.test(base), "«2 из 3» без дуги доли");
check(/lp-dot-c todo today/.test(base) && /ещё не отмечено/.test(base) && !/сег[^<]*<\/text>[^]*: нет</.test(base.slice(base.lastIndexOf("<circle"))), "сегодня «нет» вместо «ещё не отмечено»");
check(!/#e|red|#f00|#ff4/i.test((css.match(/\.lp-dot-c\.skip[^\n]*\n[^\n]*\n[^\n]*/) ?? [""])[0]), "в пропуске красный (решение 13)");
check(/lp-tstate done">Сделано<[^]*data-hact="unmark"[^>]*>Снять/.test(v(pan({ habit: hb({ status: "done", count: 1 }) }))), "нет отмены сегодняшней отметки");
check(/Пропущено<\/span>[^]*data-hact="unmark"/.test(v(pan({ habit: hb({ status: "skipped" }) }))), "пропущено — нет «Снять отметку»");
const multi = v(pan({ habit: hb({ need: 3, count: 2 }) }));
check(/data-hact="plus"[^]*2 из 3[^]*data-hact="minus"/.test(multi) && !/data-hact="skip"/.test(multi), "×N: нет кольца, счёта или −1");
check(!/data-hact="plus"/.test(v(pan({ habit: hb({ need: 3, count: 3, status: "done" }) }))), "×N набрано — доступен плюс");
check(!/data-hact="minus"/.test(v(pan({ habit: hb({ need: 3, count: 0 }) }))), "×N без отметок — доступен минус");
const off = v(pan({ habit: hb({ due: false, next: "2026-12-11" }) }));
check(!/Сегодня не по расписанию|следующий раз|data-hact="done"|lp-ylab">Сегодня/.test(off), "день вне расписания: лишняя подпись или кнопка");
check((v(pan({ busy: true })).match(/disabled/g) ?? []).length >= 2, "запрос в пути — кнопки не стоят");
// Ряд «Вчера» (решение 80): виден, пока вчера не отмечено (и при минусе полуночи); отмечено где-то ещё — нет; позавчера — кнопка в истории без отдельной строки.
const yv = (y, o = {}) => v(pan({ habit: hb({ yesterday: y }), ...o }));
const Y0 = "2026-12-06";
check(/lp-yest[^]*Вчера[^]*data-hact="ydone"[^]*data-hact="yskip"[^>]*>Пропустить/.test(yv({ day: Y0, status: null, count: 0, need: 1, auto: false })), "вчера не отмечено — нет ряда «Вчера» с кружком и «Пропустить»");
check(/data-hact="ydone"/.test(yv({ day: Y0, status: "skipped", count: 0, need: 1, auto: true })), "минус полуночи — нет ряда «Вчера»");
check(!/lp-yest/.test(yv({ day: Y0, status: "done", count: 1, need: 1, auto: false })), "вчера отмечено — ряд «Вчера» всё равно есть");
check(!/lp-yest/.test(yv(null)), "вчера не по расписанию — ряд «Вчера» есть");
check(/data-hact="yplus"[^]*data-ring[^]*1 из 3[^]*data-hact="yminus"/.test(yv({ day: Y0, status: null, count: 1, need: 3, auto: false }, { yRing: `<svg data-ring="1/3"></svg>` })), "×N вчера: нет кольца и «−1»");
check(lpYestDays(yv({ day: Y0, status: null, count: 0, need: 1, auto: false })) === 1, "позавчера и раньше — лишние строки");
function lpYestDays(html) { return (html.match(/class="lp-today lp-yest"/g) ?? []).length; }
check(ctx.lpSchedText({ days: "135", every: 1, end_date: "2026-12-28" }) === "Пн, Ср, Пт · до 28 дек", "расписание «Пн, Ср, Пт · до 28 дек»");
check(ctx.lpSchedText({ days: "1234567", every: 2, end_date: null }) === "Через день" && ctx.lpSchedText({ days: "1234567", every: 3, end_date: null }) === "Каждые 3 дня"
  && ctx.lpSchedText({ days: "12345", every: 1, end_date: null }) === "Будни", "цикл и будни словами");
check(ctx.lpRemindText(hb({ quiet: true })) === "выключены" && ctx.lpRemindText(hb({ times: [] })) === "12:00 · общее", "напоминания: выключены и общее время");

// --- поведение habitside.js в vm ---
async function sim() {
  const calls = [], opened = [], closed = [], sections = [], said = [];
  let draws = 0, tick = null;
  const timers = [];
  const el = () => ({ addEventListener() {}, getBoundingClientRect: () => ({ right: 280, top: 0 }), querySelector: () => null, querySelectorAll: () => [] });
  const s = {
    console, Math, JSON, Map, Set, Number, String, Promise,
    lp: null, data: null, lastJson: "a", daySyncSeen: "1", cfg: { clock: "on" }, collapsed: false, napping: false, planMenu: null, ubOn: () => false,
    $: () => el(), setInterval: (fn) => { tick = fn; return 1; }, setTimeout: (fn, ms) => { timers.push([fn, ms]); return 1; },
    errText: (e) => String(e?.message ?? e), play() {}, say: (t, o) => said.push([t, o]), popTone() {}, burst() {}, reactEv() {}, answeredInList() {},
    xpGain() {}, xpSent() {}, xpUndo() {}, xpTake() {}, habitDoneAt: new Map(), load() {}, keepIn() {}, showPlanMenu() {}, closePlanMenu() {}, lpBox: el,
    lpDraw: () => { draws++; }, lpClose: (o) => { closed.push(o); s.lp = null; },
    lpOpen: (r, o) => { opened.push([r.panel.habit.id, o]); s.lp = { folded: false, steps: [r.panel] }; return true; },
    stepHabit: async () => {}, habitPending: new Map(), inbox: [], inboxRead() {}, hideBubble() {},
    habitPost: (id, path, body) => s.maid.api("POST", `/api/habits/${id}/${path}`, body),
    habitRing: (c, n) => `<svg class="mk" data-ring="${c}/${n}"></svg>`,
    maid: { openSection: (h) => sections.push(h), changed() {}, api: async (m, url, body) => { calls.push([m, url, body]); return s.reply(m, url, body); } },
    reply: (_m, url) => ({ panel: pan({ habit: hb({ id: Number(url.match(/\d+/)[0]) }) }) }),
  };
  vm.createContext(s);
  vm.runInContext(`${common.match(/\nconst esc = .*/)[0]}\n${habitPart}\n${side}`, s);
  const flush = () => new Promise((r) => setTimeout(r, 0));

  s.data = { day: today, habits: [{ id: 7 }, { id: 8 }], habits_later: [{ id: 9 }] };
  s.hsOpen(7); await flush();
  check(opened.length === 1 && opened[0][0] === 7 && opened[0][1].manual === true, "щелчок не открывает панель руками");
  check(calls[0][0] === "GET" && calls[0][1] === "/api/habits/7/panel", "панель не с /api/habits/:id/panel");
  s.hsOpen(7);
  check(closed.length === 1 && closed[0].user === true, "второй щелчок по той же привычке не закрывает панель");

  s.cfg.clock = "off"; s.hsOpen(8);
  check(sections.at(-1) === "/habits?h=8", "панели выключены — щелчок не ведёт на сайт");
  s.cfg.clock = "on";

  // Быстро щёлкнули по двум: ответ на первый пришёл позже — отброшен.
  let slow;
  s.reply = (_m, url) => url.includes("/8/") ? new Promise((ok) => { slow = () => ok({ panel: pan({ habit: hb({ id: 8 }) }) }); }) : { panel: pan({ habit: hb({ id: Number(url.match(/\d+/)[0]) }) }) };
  opened.length = 0;
  s.hsOpen(8); s.hsOpen(9); await flush(); slow(); await flush();
  check(opened.length === 1 && opened[0][0] === 9, "ответ на старый щелчок открыл не ту привычку");

  // Отметили в другом месте: снимок поменялся — панель перечитана на месте; не поменялся — запроса нет.
  s.reply = () => ({ panel: pan({ habit: hb({ id: 9, status: "done", count: 1 }) }) });
  calls.length = 0; draws = 0;
  tick(); await flush();
  check(calls.length === 0, "данные те же — панель всё равно перечитана");
  s.lastJson = "b"; tick(); await flush();
  check(calls.length === 1 && s.lp.steps[0].habit.status === "done" && draws === 1, "отметили в другом месте — панель не перечитана");
  s.daySyncSeen = "2"; calls.length = 0; tick(); await flush();
  check(calls.length === 1 && draws === 1, "новая версия данных: перечитали, но рисовали заново то же самое");

  // Удалили или закончили — привычки нет в списке: панель уходит молча, без запроса и облачка.
  s.data = { day: today, habits: [{ id: 7 }], habits_later: [] };
  s.lastJson = "c"; closed.length = 0; calls.length = 0; said.length = 0; tick();
  check(closed.length === 1 && closed[0].quiet === true && calls.length === 0 && !said.length, "удалённая привычка: панель не ушла молча");

  // Перечитать не вышло (нет связи) — панель стоит; «нет привычки» — уходит.
  s.lp = { folded: false, steps: [pan()] }; s.data.habits = [{ id: 7 }];
  s.reply = () => { throw new Error("нет связи с сервером"); };
  closed.length = 0; s.lastJson = "d"; tick(); await flush();
  check(!closed.length && !said.length, "нет связи — панель закрылась или Рина сказала ошибку");
  // …и опрос попробует снова сам, без новой правки данных (через 5 с).
  s.reply = () => ({ panel: pan() });
  calls.length = 0; tick(); await flush();
  check(calls.length === 0, "нет связи: опрос долбит сервер каждую секунду");
  check(timers.at(-1)?.[1] === 5000, "нет связи: повтор не запланирован");
  timers.at(-1)[0](); tick(); await flush();
  check(calls.length === 1, "нет связи: панель так и не перечитали");
  s.reply = () => { throw new Error("нет привычки"); };
  s.lastJson = "e"; tick(); await flush();
  check(closed.length === 1 && closed[0].quiet, "сервер: привычки нет — панель не ушла");

  // Пока шёл запрос, пришёл новый снимок дня — панель помечена старым, следующий ход опроса перечитает снова.
  s.lp = { folded: false, steps: [pan()] }; s.data = { day: today, habits: [{ id: 7 }, { id: 8 }], habits_later: [] };
  let hold;
  s.reply = () => new Promise((ok) => { hold = () => ok({ panel: pan() }); });
  calls.length = 0; s.lastJson = "f"; tick(); await flush();
  s.lastJson = "g"; hold(); await flush();
  s.reply = () => ({ panel: pan() });
  tick(); await flush();
  check(calls.length === 2, "снимок пришёл во время запроса — панель не перечитана");

  // Перечитывание открытой панели не отменяет щелчок по другой привычке.
  s.lp = { folded: false, steps: [pan()] };
  let slowB;
  s.reply = (_m, url) => url.includes("/8/") ? new Promise((ok) => { slowB = () => ok({ panel: pan({ habit: hb({ id: 8 }) }) }); }) : { panel: pan() };
  opened.length = 0;
  s.hsOpen(8); s.lastJson = "h"; tick(); await flush(); slowB(); await flush();
  check(opened.length === 1 && opened[0][0] === 8, "перечитывание старой панели съело щелчок по другой привычке");

  // После «Сделано» кнопки стоят, пока панель не перечитана (второй щелчок ушёл бы по старому виду).
  s.lp = { folded: false, steps: [pan()] };
  let panelHold;
  s.reply = (m) => m === "POST" ? {} : new Promise((ok) => { panelHold = () => ok({ panel: pan({ habit: hb({ status: "done", count: 1 }) }) }); });
  const p0 = s.lp.steps[0];
  const marking = s.hsMark(p0, "done", el()); await flush();
  check(s.lp.steps[0] === p0 && p0.busy === true, "POST прошёл, панель ещё не перечитана — кнопки уже снова живые");
  panelHold(); await marking;
  check(s.lp.steps[0] !== p0 && s.lp.steps[0].habit.status === "done" && !s.lp.steps[0].busy, "после перечитывания — не свежая панель");

  // Кнопки шлют день панели и seen — что было видно (старая кнопка ничего не переписывает).
  s.lp = { folded: false, steps: [pan()] };
  s.reply = () => ({});
  calls.length = 0;
  await s.hsMark(s.lp.steps[0], "done", el());
  check(calls[0][1] === "/api/habits/7/mark" && calls[0][2].status === "done" && calls[0][2].day === today
    && JSON.stringify(calls[0][2].seen) === JSON.stringify({ status: null, count: 0 }), "«Сделано» без дня или seen");
  s.lp.steps[0].habit = hb({ status: "done", count: 1 });
  await s.hsMark(s.lp.steps[0], "unmark", el());
  check(calls.find((c) => c[1] === "/api/habits/7/unmark")?.[2].seen.status === "done", "«Снять отметку» без seen");
  // Сервер отказал (отметили в другом месте) — Рина молчит (решение 80), панель перечитана и показывает, как сейчас.
  s.reply = (m) => { if (m === "POST") throw new Error("Эту привычку уже поменяли в другом месте — показываю, как сейчас."); return { panel: pan() }; };
  said.length = 0; calls.length = 0;
  await s.hsMark(s.lp.steps[0], "skip", el()); await flush();
  check(!said.length && calls.some((c) => c[0] === "GET") && !s.lp.steps[0].err, "отказ сервера: Рина заговорила или панель не перечитана");
  check(s.lp.steps[0].busy === false || s.lp.steps[0].busy === undefined, "кнопки остались выключенными после ответа");
  // Нет связи — строка «Не получилось» в панели, не облачко.
  s.reply = (m) => { if (m === "POST") throw new Error("нет связи с сервером"); return { panel: pan() }; };
  said.length = 0;
  await s.hsMark(s.lp.steps[0], "done", el()); await flush();
  check(!said.length && s.lp.steps[0].err === true && /Не получилось/.test(ctx.lpHabitHtml(s.lp.steps[0])), "нет связи: не «Не получилось» в панели или Рина заговорила");

  // --- ряд «Вчера» (решение 80): кружок шлёт день вчера и seen, «↩» — /restore с undo и seen из ответа /mark ---
  const Y = "2026-12-06";
  const yp = (y, o = {}) => pan({ habit: hb({ yesterday: { day: Y, status: null, count: 0, need: 1, auto: false, ...y } }), ...o });
  s.lp = { folded: false, steps: [yp({ status: "skipped", auto: true })] };
  s.reply = (m) => (m === "POST" ? { text: "ok", status: "done", count: 1, need: 1, undo: 55 } : { panel: yp({ status: "done", count: 1 }) });
  calls.length = 0; said.length = 0;
  await s.hsMark(s.lp.steps[0], "done", el(), Y); await flush();
  const ym = calls.find((c) => c[0] === "POST");
  check(ym?.[1] === "/api/habits/7/mark" && ym[2].day === Y && ym[2].status === "done" && JSON.stringify(ym[2].seen) === JSON.stringify({ status: "skipped", count: 0 }), "вчера: кружок без дня вчера или seen минуса { skipped, 0 }");
  check(s.lp.steps[0].yRes?.undo === 55 && !said.length, "вчера: нет своей отметки для «↩» или Рина заговорила");
  check(/data-hact="yundo"/.test(ctx.lpHabitHtml(s.lp.steps[0])) && /Сделано/.test(ctx.lpHabitHtml(s.lp.steps[0])), "вчера после отметки: нет итога и «↩»");
  s.reply = (m) => (m === "POST" ? { text: "ok", status: "skipped", count: 0, need: 1, auto: true } : { panel: yp({ status: "skipped", auto: true }) });
  calls.length = 0;
  await s.hsRestore(s.lp.steps[0]); await flush();
  const yr = calls.find((c) => c[0] === "POST");
  check(yr?.[1] === "/api/habits/7/restore" && yr[2].day === Y && yr[2].undo === 55 && JSON.stringify(yr[2].seen) === JSON.stringify({ status: "done", count: 1 }), "«↩» вчера: не /restore с undo и seen");
  check(!s.lp.steps[0].yRes && /data-hact="ydone"/.test(ctx.lpHabitHtml(s.lp.steps[0])), "«↩» вчера: кружок не вернулся");

  // Окошки: только изменённое.
  // Отметка за давний день берёт снимок именно его, а не вчера или сегодня.
  const history = pan({ habit: hb({ need: 3, count: 0 }) });
  const point = history.chart.points[3];
  point.seen = { count: 2, status: null };
  s.lp = { folded: false, steps: [history] };
  const button = { dataset: { day: point.day } };
  calls.length = 0;
  await s.hsPoint(history, { dataset: { day: days[5] } });
  check(!calls.length, "день отдыха отправил отметку");
  check(ctx.lpHabitHtml(history).includes(`data-day="${point.day}"`), "нет кнопки для прошлого дня");
  await s.hsPoint(history, button);
  check(calls[0][2].day === point.day && calls[0][2].seen.count === 2 && calls[0][2].step === 1, "клик по дуге — неверная дата, шаг или счёт");
  check(!history.yRes && !s.lp.steps[0].yRes, "история попала в отмену за вчера");
  const h0 = hb();
  check(JSON.stringify(s.hsRemindBody(h0, { on: true, times: ["08:00"] }).body) === "{}", "ничего не меняли — что-то шлём");
  check(JSON.stringify(s.hsRemindBody(h0, { on: false, times: ["08:00"] }).body) === JSON.stringify({ quiet: true }), "выключить — не quiet:true");
  check(JSON.stringify(s.hsRemindBody(h0, { on: true, times: ["21:00", "", "07:30", "07:30"] }).body) === JSON.stringify({ times: ["07:30", "21:00"] }), "время: без пустых и повторов, по порядку");
  check(s.hsRemindBody(h0, { on: true, times: ["8"] }).error === "Время — ЧЧ:ММ", "кривое время ушло на сервер");
  check(JSON.stringify(s.hsRemindBody(hb({ quiet: true }), { on: true, times: [] }).body) === JSON.stringify({ quiet: false, times: [] }), "включить с общим временем");
  const d0 = { cycle: false, days: "1234567", every: 2, start: "2026-11-01", end: "" };
  check(JSON.stringify(s.hsDaysBody(h0, d0).body) === "{}", "дни не меняли — что-то шлём");
  check(JSON.stringify(s.hsDaysBody(h0, { ...d0, days: "135" }).body) === JSON.stringify({ every: 1, days: "135" }), "дни недели — не целиком");
  check(JSON.stringify(s.hsDaysBody(h0, { ...d0, cycle: true, every: 3 }).body) === JSON.stringify({ every: 3 }), "цикл — не every");
  check(JSON.stringify(s.hsDaysBody(h0, { ...d0, end: "2026-12-28" }).body) === JSON.stringify({ end_date: "2026-12-28" }), "срок — не end_date");
  check(JSON.stringify(s.hsDaysBody(hb({ end_date: "2026-12-28" }), d0).body) === JSON.stringify({ end_date: null }), "без срока — не end_date:null");
  check(s.hsDaysBody(h0, { ...d0, end: "2026-10-01" }).error === "Срок раньше начала", "срок раньше начала ушёл на сервер");
  check(s.hsDaysBody(h0, { ...d0, days: "" }).error === "Выберите хотя бы один день", "привычка без дней ушла на сервер");
  // «Считать от» (решение 79): не трогали — не шлём; сменили — с расписанием; сменили шаг — тот же день, цикл не перескакивает.
  const c0 = hb({ every: 2, every_from: "2026-12-04" });
  const dc = { cycle: true, days: "1234567", every: 2, from: "2026-12-04", start: "2026-11-01", end: "" };
  check(JSON.stringify(s.hsDaysBody(c0, dc).body) === "{}", "цикл не трогали — что-то шлём");
  check(JSON.stringify(s.hsDaysBody(c0, { ...dc, from: "2026-12-02" }).body) === JSON.stringify({ every: 2, every_from: "2026-12-02" }), "«Считать от» — не every_from");
  check(JSON.stringify(s.hsDaysBody(c0, { ...dc, every: 3 }).body) === JSON.stringify({ every: 3, every_from: "2026-12-04" }), "сменили шаг — цикл перескочит на «с сегодня»");
  check(JSON.stringify(s.hsDaysBody(h0, { ...d0, cycle: true, every: 2, from: "" }).body) === JSON.stringify({ every: 2 }), "из дней недели в цикл без «Считать от» — лишнее");
  check(s.hsDaysBody(c0, { ...dc, from: "вчера" }).error === "С какого дня считать цикл?", "кривой день цикла ушёл на сервер");
  // Сдвинули начало: цикл от дня начала идёт за ним, свой «Считать от» остаётся.
  const fs = { cycle: true, from: "2026-11-01", start: "2026-11-01" };
  check(JSON.stringify(s.hsMoveStart(fs, "start", "2026-11-03")) === JSON.stringify({ start: "2026-11-03", from: "2026-11-03" }), "цикл от начала не пошёл за началом");
  check(JSON.stringify(s.hsMoveStart({ ...fs, from: "2026-11-05" }, "start", "2026-11-03")) === JSON.stringify({ start: "2026-11-03" }), "свой «Считать от» сдвинулся с началом");
  check(JSON.stringify(s.hsMoveStart(fs, "end", "2026-12-31")) === JSON.stringify({ end: "2026-12-31" }), "срок не записался");
}

sim().catch((e) => check(false, `vm: ${e?.stack ?? e}`)).finally(() => {
  console.log(bad ? `${bad} из ${n} не прошло` : `ok ${n}`);
  process.exit(bad ? 1 : 0);
});
