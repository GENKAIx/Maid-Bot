// Группы привычек в виджете (habitgroup.js, groupask.js, строки группы в panel.js) без Electron и браузера.
// Порядок и вид строк, сворачивание и его память, окно времени, бледная строка «не сегодня / пауза», поштучный счёт,
// письмо группы: отвечено по правилу группы, а не по первой отметке (ящик, ⏰, «Пока вас не было», облачко — «отметили
// в другом месте»), «Как у группы · Свои» шлёт только флаг, адрес «/habits?g=<id>», токены цвета.
// Облачко не запрашивает отметок и следит за изменениями списка на других устройствах.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

let bad = 0, n = 0;
// Страховка: проверки выполняются до конца. Повисший await (запрос без ответа) опустошает цикл событий, и node выходит
// с кодом 0 без вывода, не исполнив проверки ниже. Прогон, не дошедший до конца, — провал.
let finished = false;
process.on("exit", (code) => {
  if (finished || code) return;
  console.log(`FAIL прогон оборвался после ${n} проверок: до конца файла не дошёл (повис await?)`);
  process.exitCode = 1;
});
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");

const src = { hg: read("renderer/habitgroup.js"), ask: read("renderer/groupask.js"), panel: read("renderer/panel.js"), inbox: read("renderer/inbox.js"),
  notices: read("renderer/notices.js"), alarm: read("renderer/alarmside.js"), side: read("renderer/habitside.js"),
  bubble: read("renderer/bubble.js"), view: read("renderer/bubbleview.js"), mark: read("renderer/habitmark.js"), css: read("renderer/style.css"), main: read("src/main.js"),
  html: read("renderer/widget.html"), fx: read("renderer/rowfx.js") };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const DAY = "2026-12-09", Y = "2026-12-08";
const G = (o) => ({ id: 1, title: "Утро", color: 1, show: "row", remind: "together", win_from: null, win_to: null, need: 0, paused: false, paused_until: null, due: true,
  total: 4, done: 0, marked: 0, need_today: 4, closed: false, over: false, streak: 0, next: null, at: "08:00", members: [11, 12, 13, 14], left: [11, 12, 13, 14], ...o });
const H = (id, o = {}) => ({ id, title: `П${id}`, status: null, streak: 0, group_id: null, ...o });
const mk = (extra = {}) => {
  const ctx = { console, data: null, esc: (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;"),
    plural: (k, a, b, c) => (k % 10 === 1 && k % 100 !== 11 ? a : k % 10 >= 2 && k % 10 <= 4 && (k % 100 < 10 || k % 100 >= 20) ? b : c), ...extra };
  vm.createContext(ctx);
  vm.runInContext(`${src.hg}\nthis.hg = { HG_BTN, hgList, hgOf, hgOfHabit, hgRows, hgDayState, hgLetterOf, hgLetterSettled, hgInWindow, hgIsOpen, hgToggle, hgFoldTidy, hgLayout, hgLaterWhen, hgColorClass };`, ctx);
  return ctx;
};
const at = (h, m = 0) => new Date(2026, 11, 9, h, m);

// --- порядок строк ---
{
  const c = mk(), f = c.hg;
  const g1 = G({}), g2 = G({ id: 2, title: "Вечер", at: "21:00", members: [21, 22], total: 2, need_today: 2, left: [21, 22] });
  const g3 = G({ id: 3, title: "Сделана", at: "06:00", members: [31], total: 1, done: 1, marked: 1, need_today: 1, closed: true, over: true, left: [] });
  const daily = [H(1, { times: ["07:30"] }), H(2), H(3, { times: ["12:00"] }), H(4, { status: "done" }), H(12, { group_id: 1 }), H(11, { group_id: 1 }), H(14, { group_id: 1, status: "done" }), H(13, { group_id: 1 }),
    H(21, { group_id: 2 }), H(22, { group_id: 2 }), H(31, { group_id: 3, status: "done" })];
  const opt = { fold: { g2: true }, now: at(10), timeOf: (h) => h.times?.[0] ?? null };
  const key = (x) => (x.k === "g" ? `G${x.g.id}${x.open ? "+" : "-"}` : `${x.k}${x.h.id}`);
  const rows = f.hgLayout(daily, [g1, g2, g3], { ...opt, fold: { g1: false, g2: true } }).map(key);
  check(same(rows, ["h1", "G1+", "m11", "m12", "m13", "m14", "h3", "G2-", "h2", "G3-", "h4"]), `порядок: по часу, группа одной строкой, внутри — порядок группы, отвеченное внизу: ${rows}`);
  const hid = f.hgLayout(daily, [g1, g2, g3], { ...opt, fold: { g1: false, g2: true }, hideDone: true }).map(key);
  check(same(hid, ["h1", "G1+", "m11", "m12", "m13", "h3", "G2-", "h2"]), `«отмеченные: прятать»: ${hid}`);
  // засчитана по порогу, но в ней есть неотмеченное — остаётся и при «прятать»
  const g4 = G({ id: 4, at: null, members: [41, 42], total: 2, done: 1, marked: 1, need: 1, need_today: 1, closed: true, over: true, left: [42] });
  const thr = f.hgLayout([H(41, { group_id: 4, status: "done" }), H(42, { group_id: 4 })], [g4], { hideDone: true, fold: { g4: false }, now: at(10) }).map(key);
  check(same(thr, ["G4+", "m42"]), `порог: засчитанная группа с неотмеченным видна: ${thr}`);
  const off = f.hgLayout([H(51, { group_id: 5 })], [G({ id: 5, due: false, members: [51] })]);
  check(off.length === 2 && off[0].h.id === 51 && off[1].k === "gl" && !off[1].expandable, "свой день и строка группы без будущих занятий");
  check(same(f.hgLayout([H(1)], [], {}).map(key), ["h1"]), "без групп — как было");
}
{
  // В: привычки на другие дни видны под своей группой по плюсу, не меняют счёт и не дублируются.
  const f = mk().hg;
  const mixed = G({ members: [12, 11, 13, 14, 15], total: 3, done: 1, need_today: 2 });
  const daily = [H(11, { group_id: 1 }), H(12, { group_id: 1, status: "done" }), H(13, { group_id: 1 })];
  const off = G({ id: 2, due: false, over: true, members: [21, 22] });
  const pause = G({ id: 3, due: false, over: true, paused: true, members: [31] });
  const future = (id, day = 10) => ({ id, next: `2026-12-${day}`, times: [], title: `П${id}` });
  const free = (later, otherDays = new Set()) => f.hgLayout([H(91)], [], { later, otherDays });
  check(free([future(91)]).length === 1, "дубликат сегодняшней привычки не создаёт строку других дней");
  const one = free([future(90), future(90)]);
  check(one.length === 2 && one[1].k === "l" && one[1].h.id === 90, "одну будущую привычку без группы видно сразу");
  const pair = [future(90), future(92, 12), future(90), future(91)];
  const more = free(pair);
  check(more.length === 2 && more[1].k === "more" && !more[1].open && more[1].count === 2, "две разные будущие привычки под одним плюсом");
  const both = f.hgLayout(daily, [mixed], { later: [...pair.slice(0, 3), future(14)], fold: { g1: false }, otherDays: new Set([0]) });
  const outside = both.find(x => x.future);
  check(outside.open && same(outside.future.map(h => h.id), [90, 92]), "вне группы показаны только свои привычки в порядке ближайших дат");
  check(both.some(x => x.k === "more" && x.g === mixed && !x.open && x.count === 1), "будущая привычка в группе по-прежнему за отдельным плюсом");
  const later = [future(14, 12), future(15), future(90), future(22), future(21), future(31), future(12), future(15)];
  const rows = (fold, hideDone = false, otherDays = new Set()) => f.hgLayout(daily, [mixed, off, pause, G({ id: 4, due: false, members: [] })], { fold, hideDone, otherDays, later });
  const keys = (list) => list.map((x) => `${x.k}${x.h?.id ?? x.g.id}${x.nextUp ? "*" : ""}`);
  const opened = rows({ g1: false, g2: false, g3: false });
  check(same(keys(opened), ["g1", "m12", "m11*", "m13", "more1", "l90", "gl2", "l21", "l22", "gl3"]), `В: порядок и первая неотмеченная: ${keys(opened)}`);
  check(opened[4].g === mixed && !opened[4].open && opened[4].count === 2 && !opened[5].g && !opened.at(-1).expandable && !opened.at(-1).open, "счёт без дублей, свободная строка и пауза");
  const show = new Set([1]);
  const revealed = rows({ g1: false, g2: true }, false, show);
  check(revealed[4].open && same(keys(revealed), ["g1", "m12", "m11*", "m13", "more1", "l15", "l14", "l90", "gl2", "gl3"]), "плюс показывает только привычки своей группы в порядке дат");
  check(same(keys(rows({ g1: true, g2: true }, false, show)), ["g1", "l90", "gl2", "gl3"]), "сворачивание скрывает и будущие занятия");
  check(same(keys(rows({ g1: false }, true, show)), ["g1", "m11*", "m13", "more1", "l15", "l14", "l90", "gl2", "gl3"]), "при скрытых отметках остаются даты");
  const finished = { ...mixed, over: true, closed: true, done: 3, show: "open" };
  const hidden = f.hgLayout(daily.map(h => ({ ...h, status: "done" })), [finished], { later: [future(15)], hideDone: true, fold: { g1: false } });
  check(same(keys(hidden), ["g1", "more1"]) && hidden[1].count === 1 && hidden[0].g.total === 3, "выполненная группа с будущим занятием остаётся, счёт прежний");
  check(same(keys(f.hgLayout([], [{ ...off, show: "open" }], { later: [future(21)] })), ["gl2", "l21"]), "группа с настройкой «Раскрыта по умолчанию» в выходной");
  const pending = new Map([[1, { over: false, at: "08:00", visible: new Set([13]) }]]);
  const allDone = [...daily.map(h => ({ ...h, status: "done" })), H(90)];
  const active = f.hgLayout(allDone, [{ ...finished, at: null }], { finishing: pending, hideDone: true });
  check(same(keys(active), ["g1", "m13", "h90"]) && active[0].open, "до сворачивания группа на прежнем месте, остаётся последняя видимая строка");
  check(same(keys(f.hgLayout(allDone, [finished], { hideDone: true })), ["h90"]), "после сворачивания действует «прятать»");
}
// --- сворачивание, память, окно ---
{
  const f = mk().hg;
  const g = G({ win_from: "07:00", win_to: "09:00" });
  check(f.hgInWindow(g, at(8)) && !f.hgInWindow(g, at(9)) && !f.hgInWindow(g, at(6, 59)) && !f.hgInWindow(G({}), at(8)), "окно времени: 07:00 ≤ сейчас < 09:00");
  check(f.hgIsOpen(g, {}, at(8)) === true && f.hgIsOpen(g, {}, at(10)) === false, "в окне раскрыта сама, вне окна свёрнута");
  check(f.hgIsOpen({ ...g, over: true }, {}, at(8)) === false, "отвеченная группа в окне сама не раскрывается");
  check(f.hgIsOpen(g, { g1: true }, at(8)) === false && f.hgIsOpen(g, { g1: false }, at(10)) === true, "выбор человека сильнее окна");
  check(!f.hgIsOpen({ ...g, show: "open" }, { g1: true }, at(10)), "«Раскрыта по умолчанию» можно свернуть вручную");
  const fold = {};
  check(f.hgToggle(g, fold, at(10)) === true && fold.g1 === false && f.hgIsOpen(g, fold, at(10)), "раскрыл вне окна — запомнено g1:false");
  f.hgToggle(g, fold, at(10));
  check(!("g1" in fold) && !f.hgIsOpen(g, fold, at(10)), "свернул обратно — выбор забыт (снова сама по окну)");
  f.hgToggle(g, fold, at(8));
  check(fold.g1 === true && !f.hgIsOpen(g, fold, at(8)), "свернул в окне — запомнено g1:true");
  check(f.hgToggle({ ...g, show: "open" }, fold, at(8)) && !("g1" in fold), "повторное раскрытие возвращает настройку по умолчанию");
  check(!f.hgIsOpen({ ...g, show: "open", done: 4, over: true }, {}, at(8)), "на сегодня выполнено всё — группа свёрнута");
  check(f.hgIsOpen({ ...g, show: "open", done: 3, over: true }, {}, at(8)), "пропуск или более низкий порог не запускает сворачивание открытой по умолчанию группы");
  const old = { g1: true, g9: true, habits: true };
  check(f.hgFoldTidy(old, { habit_groups: [g] }) === true && same(old, { g1: true, habits: true }), "ключ удалённой группы убирается, чужие ключи целы");
  check(f.hgFoldTidy({ g9: true }, {}) === false, "старый сервер без групп — память не трогаем");
}
// --- вид строк (panel.js) ---
{
  const markup = read("renderer/groupicons.js") + "\n" + read("renderer/groupview.js") + "\n"
    + src.panel.slice(src.panel.indexOf("  const groupName ="), src.panel.indexOf("  const allTasks = taskRows();"));
  const c = mk({ HABIT_TICK: "<tick>", hpAge: () => 0, hpDays: () => "дня",
    WD_SHORT: ["вс", "пн", "вт", "ср", "чт", "пт", "сб"], LP_MON_SHORT: ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"],
    daysFrom: (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5, wdOf: (iso) => new Date(iso).getUTCDay(), humanDay: (iso) => iso,
    dayItem: (h) => `<li class="habit"><button data-habit="${h.id}"></button></li>` });
  c.data = { day: DAY };
  c.MONTH_SHORT = c.LP_MON_SHORT;
  vm.runInContext(`${markup}\n${src.mark.match(/function habitLaterHtml\([^]*?\n\}/)[0]}\nthis.p = { groupItem, memItem, groupLaterItem, otherDaysItem, habitLaterHtml };`, c);
  const row = c.p.groupItem(G({ title: "Утро <1>", done: 2, marked: 2, need: 3, need_today: 3, streak: 4 }), false);
  check(/^<li class="grow gc1" data-group="1" role="button" tabindex="0" aria-expanded="false"/.test(row), `строка группы — кнопка с цветом: ${row.slice(0, 120)}`);
  check(!/h-tm|08:00/.test(row) && /title="Сделано 2 из 4, достаточно 3">.*class="gsteps"/.test(row), "в подсказке видны счёт и порог");
  check((row.match(/<i /g) || []).length === 2 && (row.match(/<i>/g) || []).length === 2, "два шага пройдены, два остались");
  const enough = c.p.groupItem(G({ done: 3, closed: true, need_today: 3, icon: "heart" }), false);
  check(enough.includes("<tick>") && enough.includes("gsteps") && !enough.includes("group-open"), "порог достигнут, ещё есть шаги, выбран свой значок");
  check(/<b>Утро &lt;1><\/b> <span class="flame a0"[^>]*><em>🔥<\/em><b>4<\/b>/.test(row), "серия сразу после названия");
  check(!/data-habit|gring|g-need|Всё сделано/.test(row), "нет общего кружка и подписи под названием");
  const done = c.p.groupItem(G({ done: 4, marked: 4, closed: true, over: true }), true);
  check(/class="grow over open gc1"/.test(done) && /<tick>/.test(done) && /aria-expanded="true"/.test(done) && !/gsteps|h-tm|08:00|Всё сделано/.test(done), "при завершении галочка заменяет шаги");
  const expanded = c.p.groupItem(G({ show: "open", color: 0 }), true);
  check(/class="grow open"/.test(expanded) && /role="button".*aria-expanded="true"/.test(expanded) && !/gc\d/.test(expanded), "раскрытая по умолчанию группа — кнопка, без цвета — без gcN");
  for (const header of [row, expanded, done]) {
    check(/><svg class="group-icon".*group-open.*<\/svg><span class="t">.*<span class="gmeta[^"]*".*<\/span><\/li>$/.test(header),
      "папка перед названием группы, прогресс завершает строку");
  }
  check(c.p.memItem(H(11), G({ color: 3 }), true) === `<li class="mem gc3 next-up habit"><button data-habit="11"></button></li>`, "первая неотмеченная — обычная кнопка с подсветкой");
  const later = c.p.groupLaterItem(G({ id: 3, title: "Зал", color: 5, due: false, next: "2026-12-10", members: [1, 2, 3] }), false, true);
  check(/^<li class="glater gc5" data-glater="3"/.test(later) && /aria-expanded="false"><svg class="group-icon".*<b>Зал<\/b>.*Завтра<\/span><\/li>$/.test(later), `выходной: ${later}`);
  const pause = c.p.groupLaterItem(G({ paused: true }), false, false);
  check(/пауза/.test(pause) && !/aria-expanded|fold-icon/.test(pause), "паузу не раскрываем");
  const more = c.p.otherDaysItem(G({ title: "Утро <1>" }), 2, false);
  check(/data-other-days="1" aria-expanded="false"/.test(more) && /Утро &lt;1>/.test(more) && /M8 4.5v7.*Ещё 2 в другие дни/.test(more), "плюс и число других дней");
  const less = c.p.otherDaysItem(G({}), 2, true);
  check(/aria-expanded="true".*Скрыть другие дни/.test(less) && !/M8 4.5v7|data-habit/.test(less), "минус без отметки");
  const tomorrow = c.p.habitLaterHtml({ id: 25, title: "Крем <1>", next: "2026-12-10" }, G({}));
  check(/data-later="25"/.test(tomorrow) && /future-dot.*Крем &lt;1>.*Завтра/.test(tomorrow) && !/data-habit|<button|—/.test(tomorrow), "подпись «Завтра», без времени, открывает детали без отметки");
  const next = c.p.habitLaterHtml({ id: 26, title: "Пилинг", times: ["21:20"], next: "2026-12-14" }, G({}));
  check(/Пилинг.*>Пн, 14 дек 21:20<\/span>/.test(next), "время и дата будущей привычки в одной плашке");
  const f = c.hg, W = c.WD_SHORT, M = c.LP_MON_SHORT;
  check(f.hgLaterWhen(G({ paused: true, paused_until: "2026-12-20" }), DAY, W, M) === "пауза до 20 дек" && f.hgLaterWhen(G({ paused: true }), DAY, W, M) === "пауза", "пауза до …");
  check(f.hgLaterWhen(G({ due: false, next: "2026-12-11" }), DAY, W, M) === "Пт, 11 дек" && f.hgLaterWhen(G({ due: false, next: "2026-12-25" }), DAY, W, M) === "Пт, 25 дек" && f.hgLaterWhen(G({ due: false }), DAY, W, M) === "", "день недели / число / пусто");
  // счёт — поштучный, как был
  check(/const habitsDone = daily\.filter\(\(h\) => h\.status === "done"\)\.length/.test(src.panel) && src.panel.includes("sectionCount(habitsDone, daily.length)"), "счёт «Привычки N/M» — только выполнения по привычкам дня");
  check(/const todo = daily\.filter\(\(h\) => !h\.status\)\.sort\(habitTimeOrder\);/.test(src.panel), "остаток в мини-карточке считается по привычкам");
  check(/li\.dataset\.group \? `g\$\{li\.dataset\.group\}`/.test(src.fx) && /li\.dataset\.glater \? `gl\$\{li\.dataset\.glater\}`/.test(src.fx), "ключи строк g<id> / gl<id> для анимаций");
  check(/"data-group".*"data-other-days"/.test(src.panel.match(/const FOCUS_KEYS = [^\n]*/)[0]), "фокус строки группы переживает пересборку");
  check(/li\.dataset\.otherGroup \? `more\$\{li\.dataset\.otherGroup\}`/.test(src.fx), "у строки «Ещё N в другие дни» свой ключ для анимации");
}
// --- «Галочка»: переход к полному счёту, пересборки при опросе, отмена и повторное раскрытие ---
{
  const timers = new Map();
  let time = 0, reduced = false, focus = false;
  const css = {}, classes = new Set();
  const node = { classList: { add: k => classes.add(k), remove: k => classes.delete(k) }, style: { setProperty: (k, v) => { css[k] = v; } } };
  const li = { ...node, classList: { ...node.classList, contains: k => k === "mem" }, offsetHeight: 24,
    querySelector: () => ({ dataset: { habit: "14" } }), contains: () => true };
  const header = { ...node, offsetHeight: 30, nextElementSibling: li, focus: () => { focus = true; } };
  const c = mk({ folded: { g1: false }, saveFolded() {}, render() {}, document: {}, $: () => ({ querySelector: () => header }),
    performance: { now: () => time }, matchMedia: () => ({ matches: reduced }),
    setTimeout: (fn, delay) => { timers.set(fn, delay); return fn; }, clearTimeout: fn => timers.delete(fn) });
  vm.runInContext(src.panel.slice(src.panel.indexOf("const HG_HOLD"), src.panel.indexOf("function render()"))
    + "\nthis.fx = { hgObserve, hgPaint, hgReset, hgKeepOpen, toggleGroupFold, hgFinishing };", c);
  const fx = c.fx;
  const observe = g => { c.data = { day: DAY, habit_groups: [g] }; fx.hgObserve([g]); };
  const last = G({ done: 3, marked: 3, left: [14] }), done = G({ done: 4, marked: 4, closed: true, over: true, left: [] });
  observe(done);
  check(!timers.size && c.folded.g1 === false, "загрузка выполненной группы не запускает анимацию");
  observe(last);
  observe({ ...last, over: true, closed: true, need_today: 3 });
  observe({ ...last, over: true, marked: 4 });
  check(!timers.size, "порог и пропуск последней привычки не дают эффект полного выполнения");
  observe(last);
  observe(done);
  const pending = fx.hgFinishing.get(1);
  time = 350;
  observe(done);
  fx.hgPaint();
  check(pending?.visible.has(14) && !pending.visible.has(11) && timers.size === 1 && timers.get(pending.timer) === 1100, "один таймер на группу, без возврата скрытых отметок");
  check(classes.has("hg-finish") && classes.has("hg-fold") && css["--hg-fold-delay"] === "450ms" && css["--hg-fold-time"] === "300ms", "повторный опрос не продлевает 800 мс и 300 мс на сворачивание");
  observe(last);
  check(!timers.size && !fx.hgFinishing.size && c.folded.g1 === false, "снятие отметки отменяет сворачивание");
  observe(done);
  fx.hgKeepOpen(1);
  check(!timers.size && !classes.size && c.folded.g1 === false, "щелчок по отметке останавливает эффект сразу");
  observe(last);
  observe(done);
  fx.toggleGroupFold(1);
  check(!timers.size && !c.hg.hgIsOpen(done, c.folded), "щелчок по шапке во время эффекта сворачивает и отменяет таймер");
  fx.toggleGroupFold(1);
  observe(done);
  check(!timers.size && c.hg.hgIsOpen(done, c.folded), "ручное раскрытие после завершения сохраняется при опросе");
  observe(last);
  observe(done);
  const timer = fx.hgFinishing.get(1).timer;
  timers.delete(timer);
  timer();
  check(focus && !fx.hgFinishing.size && !("g1" in c.folded), "в конце фокус переходит на шапку, завтра действует вид по умолчанию");
  observe(last);
  observe(done);
  fx.hgReset();
  observe(done);
  check(!timers.size, "новый день отменяет старый таймер и не повторяет эффект");
  reduced = true;
  c.folded.g1 = false;
  observe(last);
  observe(done);
  check(!timers.size && !("g1" in c.folded), "при уменьшении движения группа сворачивается сразу");
}
// --- письмо группы: правило «отвечено» ---
const letter = (day = DAY, ids = [11, 12, 13, 14], id = 7) => ({ id, kind: "habit", text: "🔁 Утро — 4 привычки.", at: Date.now(),
  buttons: [...ids.map((i) => ({ text: `✅ П${i}`, data: `habit:${i}:${day}:done` })), { text: "Всё сделано", data: `hgroup:1:${day}:all` }, { text: "⏰ Позже", data: `hgroup:1:${day}:later` }] });
const dayData = (g, marks = {}) => ({ day: DAY, habits: (g?.members ?? [11, 12, 13, 14]).map((i) => H(i, { group_id: 1, in_letter: true, status: marks[i] ?? null })), habit_groups: g ? [g] : [], habits_yesterday: [] });
{
  const c = mk(), f = c.hg;
  const l = f.hgLetterOf(letter());
  check(l.gid === 1 && l.day === DAY && same(l.ids, [11, 12, 13, 14]) && l.later === true && f.hgLetterOf({ buttons: [{ data: `habit:1:${DAY}:done` }] }) === null, "разбор письма группы");
  const st = (g, marks) => f.hgLetterSettled(l, dayData(g, marks));
  check(st(G({ done: 1, marked: 1, left: [12, 13, 14] }), { 11: "done" }) === false, "первая отметка письмо не закрывает");
  check(st(G({ done: 3, marked: 3, need: 3, need_today: 3, closed: true, over: true, left: [14] }), { 11: "done", 12: "done", 13: "done" }) === true, "порог набран — отвечено");
  check(st(G({ done: 2, marked: 4, over: true, left: [] }), { 11: "done", 12: "done", 13: "skipped", 14: "skipped" }) === true, "отмечено всё (с пропусками) — отвечено");
  check(st(G({ paused: true })) === true && st(G({ due: false })) === true && st(G({ remind: "each" })) === true && st(null) === true, "пауза, не её день, уже не одним письмом, группы нет — отвечено");
  check(f.hgLetterSettled(l, { day: DAY, habits: [] }) === false, "старый сервер без habit_groups — письмо остаётся");
  // остались только привычки со своим временем (их спрашивают отдельно) — письму отвечать нечем
  const own = dayData(G({ done: 3, marked: 3, left: [14] }), { 11: "done", 12: "done", 13: "done" });
  own.habits[3].in_letter = false;
  check(f.hgLetterSettled(l, own) === true, "неотмеченная — со своим временем: письмо группы отвечено");
  // вчерашнее письмо — по habits_yesterday
  const ly = f.hgLetterOf(letter(Y));
  const yd = (rows) => ({ ...dayData(G({})), habits_yesterday: rows });
  const yr = (i, s, auto = false) => ({ id: i, title: `П${i}`, need: 1, status: s, count: 0, auto });
  check(f.hgLetterSettled(ly, yd([yr(11, "done"), yr(12, null), yr(13, null), yr(14, "skipped", true)])) === false, "вчера: одна отметка и минус полуночи — ещё спрашивает");
  check(f.hgLetterSettled(ly, yd([yr(11, "done"), yr(12, "done"), yr(13, "done"), yr(14, "done")])) === true, "вчера: всё сделано — отвечено");
  check(f.hgLetterSettled(f.hgLetterOf(letter("2026-12-01")), yd([])) === false, "день старше вчера — правило не решает (ящик гасит сам)");
  // ящик: ibSettled
  const fnOf = (s, name) => s.match(new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[^]*?\\n\\}`))?.[0] ?? "";
  vm.runInContext(`${fnOf(src.inbox, "ibPrevDay")}\n${fnOf(src.inbox, "habitAnswered")}\n${fnOf(src.inbox, "ibHabitSettled")}\n${fnOf(src.inbox, "ibSettled")}\nthis.ibSettled = ibSettled; this.setData = (d) => { data = d; };`, c);
  c.setData(dayData(G({ done: 1, marked: 1, left: [12, 13, 14] }), { 11: "done" }));
  check(c.ibSettled(letter()) === false, "ящик: письмо группы не гаснет от первой отметки (отметили в другом месте)");
  check(c.ibSettled({ id: 8, buttons: [{ data: `habit:11:${DAY}:done` }] }) === true, "ящик: одиночный вопрос об отмеченной привычке гаснет, как раньше");
  c.setData(dayData(G({ done: 4, marked: 4, closed: true, over: true, left: [] }), { 11: "done", 12: "done", 13: "done", 14: "done" }));
  check(c.ibSettled(letter()) === true, "ящик: группа отвечена в другом месте — письмо гаснет");
  // кнопки и день письма
  vm.runInContext(`${fnOf(src.inbox, "ibDay")}\nconst ibToday = () => data.day;\n${fnOf(src.notices, "startButtons")}\nthis.sb = startButtons; this.ibDay = ibDay;`, c);
  check(c.ibDay(letter(Y)) === Y, "день письма группы — из кнопки hgroup");
  check(!c.sb(letter(Y)).some((b) => /:later$/.test(b.data)) && c.sb(letter()).some((b) => /^hgroup:1:.*:later$/.test(b.data)), "«⏰ Позже» у письма группы за вчера нет, за сегодня есть");
}
// --- ⏰, «Пока вас не было», панель привычки, метка ---
{
  const commit = src.alarm.match(/\nfunction alCommit\(s\) \{[^]*?\n\}/)?.[0] ?? "";
  const read = [];
  const c = { inboxRead: (id) => read.push(id) };
  vm.createContext(c);
  vm.runInContext(`${commit}\nthis.alCommit = alCommit;`, c);
  c.alCommit({ rows: [{ res: { s: "done" }, noticeIds: [7] }, { res: null, noticeIds: [7] }, { res: { s: "done" }, noticeIds: [8] }] });
  check(same(read, [8]), `⏰: разобрали часть рядов письма группы — оно остаётся в ящике: ${read}`);
  read.length = 0;
  c.alCommit({ rows: [{ res: { s: "done" }, noticeIds: [7] }, { res: { s: "skipped" }, noticeIds: [7] }] });
  check(same([...new Set(read)], [7]), "⏰: разобраны все ряды — письмо прочитано");
  check(/const gl = n\.buttons\?\.some\(\(b\) => \/\^hgroup:\/\.test\(b\.data \?\? ""\)\) \? hgLetterOf\(n\) : null;/.test(src.alarm) && /for \(const id of gl\.ids\) \{/.test(src.alarm), "⏰: письмо группы — по ряду на привычку");
  check(/inbox\.filter\(\(x\) => !grp\(x\) && x\.buttons/.test(src.side), "отметка в панели привычки не читает письмо группы (hsHush)");
  check(/softReminder\(n\)/.test(src.notices) && /softReminder\(n, true\)/.test(src.inbox), "письмо группы и повтор из ящика используют одно напоминание");
  check(/return g \? `Привычки · \$\{g\.title\}` : "Привычки";/.test(src.view), "метка облачка «Привычки · Утро»");
  check(/hgBubbleSync\(\);/.test(src.panel) && /delete b\.dataset\.hg;/.test(src.bubble), "render сверяет облачко группы; другое облачко снимает его пометку");
}
// --- напоминание о группе ---
(() => {
  const c = { data: dayData(G({})), esc: String, noticeLabel: () => "Привычки · Утро" };
  vm.createContext(c);
  vm.runInContext(src.hg + "\n" + src.inbox + "\nthis.text = reminderText;", c);
  const info = c.text(letter());
  check(info.label === "Привычки · Утро" && info.text.includes(c.data.habits[0].title) &&
    !/серия|осталось|из 4|сделали|[?]/i.test(info.text), "вместо отчёта только названия");
  c.data.habits[0].status = "done";
  const updated = c.text(letter());
  check(!updated.text.includes(c.data.habits[0].title) && updated.text.includes(c.data.habits[1].title),
    "если отметили одну из привычек на телефоне, в напоминании остаются только остальные");
  check(!/maid\.api|data-hgm|hgMarkAll|habitSnooze/.test(src.ask), "в напоминании нет отметки группы или участника");


  // --- «Как у группы · Свои» ---
  const body = (name) => src.side.match(new RegExp(`\\nfunction ${name}\\(hb, st\\) \\{[^]*?\\n\\}`))?.[0] ?? "";
  const h = { hsIsTime: (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t), lpSchedText: () => "по дням" };
  vm.createContext(h);
  vm.runInContext(`${body("hsRemindBody")}\n${body("hsDaysBody")}\nthis.f = { hsRemindBody, hsDaysBody };`, h);
  const hb = { quiet: false, times: ["08:00"], ask: "21:00", every: 1, days: "1234567", every_from: null, start_date: "2026-11-01", end_date: null };
  const d0 = { cycle: false, days: "135", every: 2, from: "", start: "2026-11-01", end: "" };
  check(same(h.f.hsRemindBody(hb, { on: false, times: ["09:00"], own: false, ownWas: true }).body, { own_remind: false }), "напоминания «Как у группы» — только флаг");
  check(same(h.f.hsRemindBody(hb, { on: true, times: ["08:00"], own: false, ownWas: false }).body, {}), "и так как у группы — ничего не шлём");
  check(same(h.f.hsRemindBody(hb, { on: true, times: ["09:00"], own: true, ownWas: false }).body, { own_remind: true, quiet: false, times: ["09:00"] }), "«Свои» после группы — флаг и свои значения");
  check(same(h.f.hsRemindBody(hb, { on: true, times: ["09:00"], own: true, ownWas: true }).body, { times: ["09:00"] }) && same(h.f.hsRemindBody(hb, { on: true, times: ["09:00"] }).body, { times: ["09:00"] }), "свои и были свои / привычка без группы — как раньше, без флага");
  check(same(h.f.hsDaysBody(hb, { ...d0, own: false, ownWas: true }).body, { own_days: false }), "дни «Как у группы» — только флаг, без days / every");
  check(same(h.f.hsDaysBody(hb, { ...d0, days: "", own: false, ownWas: false }).body, {}), "и так как у группы — ничего не шлём (и дни не проверяем)");
  check(same(h.f.hsDaysBody(hb, { ...d0, own: true, ownWas: false }).body, { own_days: true, every: 1, days: "135" }), "«Свои» дни после группы — флаг и расписание");
  check(/data-own="0"[^>]*>Как у группы<\/button><button type="button" data-own="1"[^>]*>Свои<\/button>/.test(src.side) && (src.side.match(/\$\{hsOwnRow\(st, /g) ?? []).length === 2, "сегмент «Как у группы · Свои» в обоих окошках");

  // --- адрес сайта, подключение, цвета ---
  const re = new RegExp(src.main.match(/if \(!\/(\^[^\n]*?\$)\/\.test\(String\(p\)\)/)[1]);
  check(re.test("/habits?g=3") && re.test("/habits?h=1&edit=1") && re.test("/habits") && !re.test("/habits?g=3&x=1") && !re.test("/habits?g=") && !re.test("/habits?g=3&edit=1") && !re.test("//evil.example?g=1".replace("//", "https://")), "фильтр адреса: «/habits?g=<id>» и ничего лишнего");
  check(/maid\.openSection\(`\/habits\?g=\$\{g\.id\}`\)/.test(src.ask) && /data-act="fold">\$\{open \? "Свернуть" : "Развернуть"\}/.test(src.ask), "меню строки группы: «Свернуть / Развернуть», «Изменить…»");
  const order = [...src.html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  check(order.indexOf("habitgroup.js") > 0 && order.indexOf("habitgroup.js") < order.indexOf("inbox.js") && order.indexOf("groupask.js") > order.indexOf("habitside.js"), "habitgroup.js грузится до inbox.js, groupask.js — после habitside.js");
  const dark = ["#e0b34a", "#4fb7c9", "#8f8cf0", "#d98bc8", "#7fc46b"], light = ["#8a6600", "#12808c", "#5a4fd0", "#a04bb5", "#3f7a20"];
  const rootCss = src.css.match(/:root \{[^]*?\n\}/)[0];
  check(dark.every((v, i) => rootCss.includes(`--hgrp-${i + 1}: ${v};`)), "токены --hgrp-1..5 (тёмная панель)");
  check(light.every((v, i) => new RegExp(`\\.bubble \\{[^}]*--hgrp-${i + 1}: ${v};`).test(src.css)), "токены --hgrp-1..5 для белого облачка");
  const noTok = src.css.replace(/--hgrp-\d: #[0-9a-f]{6};/g, "");
  check(![...dark, ...light].some((v) => noTok.includes(v)), "цвета групп — только токенами");
  // Соединение состоит из двух половин. Перед кнопкой ± не должно быть ни одной.
  const link = src.css.match(/([^{}]+)\{[^{}]*border-left: 1px solid var\(--link\);/);
  check(link && link[1].includes("li.mem + li.mem.habit.later::before") &&
    link[1].includes("li.mem:has(+ li.mem.habit.later)"), "тонкая линия только у других дней, без линии над ±");
  check(src.css.includes("li.mem.hm-linked:has(+ li.mem.habit:not(.later))") &&
    src.css.includes("li.mem.hm-linked + li.mem.habit:not(.later, .arrive)::before"), "зелёные половины только у пары галочек");
  check(/li\.mem:is\(\.other-days, \.habit\.later\) \{ --link: #b4adcb75;/.test(src.css) &&
    !/li\.mem[^{]*\{[^}]*dashed/.test(src.css), "от минуса до последней точки идёт сплошная приглушённая линия");
  check(src.css.includes(".w .list .group-icon { color: var(--group-color);") &&
    /li:is\(\.grow, \.glater\) \{[^}]*min-height: 24px; padding: 2px 0;/.test(src.css), "значок цвета группы, компактная шапка без отступа справа");
  check(src.css.includes("[aria-expanded=true] > .group-icon .group-open"), "раскрытая папка зависит от aria-expanded");

  console.log(bad ? `${bad} из ${n} не прошли` : `OK: ${n} проверок: группы привычек в виджете`);
  finished = true;
  process.exit(bad ? 1 : 0);
})();
