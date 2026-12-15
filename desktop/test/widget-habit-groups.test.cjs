// Группы привычек в виджете (habitgroup.js, groupask.js, строки группы в panel.js) без Electron и браузера.
// Порядок и вид строк, сворачивание и его память, окно времени, бледная строка «не сегодня / пауза», поштучный счёт,
// письмо группы: отвечено по правилу группы, а не по первой отметке (ящик, ⏰, «Пока вас не было», облачко — «отметили
// в другом месте»), «Как у группы · Свои» шлёт только флаг, адрес «/habits?g=<id>», токены цвета.
// «Всё сделано»: письмо читается только после ответа сервера, в котором группа отвечена (ошибка связи, 409, частичная и пустая
// запись — письмо в ящике); панель ⏰ и уборка убирают облачко письма молча, при открытой панели Рина не говорит.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

let bad = 0, n = 0;
// Страховка: часть проверок идёт в async-блоке. Повисший await (запрос без ответа) опустошает цикл событий, и node выходит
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
const read_ = read; // ниже имя read заняты списками прочитанных писем
const src = { hg: read("renderer/habitgroup.js"), ask: read("renderer/groupask.js"), panel: read("renderer/panel.js"), inbox: read("renderer/inbox.js"),
  notices: read("renderer/notices.js"), alarm: read("renderer/alarmside.js"), side: read("renderer/habitside.js"), nap: read("renderer/nap.js"),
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
  vm.runInContext(`${src.hg}\nthis.hg = { HG_BTN, hgList, hgOf, hgOfHabit, hgRows, hgDayState, hgLetterOf, hgLetterSettled, hgInWindow, hgIsOpen, hgToggle, hgFoldTidy, hgLayout, hgLaterWhen, hgLetterText, hgBubbleRows, hgColorClass };`, ctx);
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
  const markup = src.panel.match(/^const FOLD_ICON = .*$/m)[0] + "\n"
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
  check(!/h-tm|08:00/.test(row) && /title="Сделано 2 из 4, достаточно 3">2\/4/.test(row), "в свёрнутой группе нет времени, счёт и порог сохранены");
  check(/<b>Утро &lt;1><\/b> <span class="flame a0"[^>]*><em>🔥<\/em><b>4<\/b>/.test(row), "серия сразу после названия");
  check(!/data-habit|gring|g-need|Всё сделано/.test(row), "нет общего кружка и подписи под названием");
  const done = c.p.groupItem(G({ done: 4, marked: 4, closed: true, over: true }), true);
  check(/class="grow over open gc1"/.test(done) && /<tick>4\/4/.test(done) && /aria-expanded="true"/.test(done) && !/h-tm|08:00|Всё сделано/.test(done), "в раскрытой группе галочка рядом со счётом, без времени и подзаголовка");
  const expanded = c.p.groupItem(G({ show: "open", color: 0 }), true);
  check(/class="grow open"/.test(expanded) && /role="button".*aria-expanded="true"/.test(expanded) && !/gc\d/.test(expanded), "раскрытая по умолчанию группа — кнопка, без цвета — без gcN");
  for (const header of [row, expanded, done]) {
    check(/><svg class="fold-icon" aria-hidden="true".*<\/svg><span class="t">.*<span class="gmeta[^"]*".*<\/span><\/li>$/.test(header),
      "шеврон разделов стоит перед названием группы, счётчик завершает строку");
  }
  check(c.p.memItem(H(11), G({ color: 3 }), true) === `<li class="mem gc3 next-up habit"><button data-habit="11"></button></li>`, "первая неотмеченная — обычная кнопка с подсветкой");
  const later = c.p.groupLaterItem(G({ id: 3, title: "Зал", color: 5, due: false, next: "2026-12-10", members: [1, 2, 3] }), false, true);
  check(/^<li class="glater gc5" data-glater="3"/.test(later) && /aria-expanded="false"><svg class="fold-icon".*<b>Зал<\/b>.*Завтра<\/span><\/li>$/.test(later), `выходной: ${later}`);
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
  vm.runInContext(`${fnOf(src.inbox, "ibPrevDay")}\n${fnOf(src.inbox, "habitAnswered")}\n${fnOf(src.inbox, "ibSettled")}\nthis.ibSettled = ibSettled; this.setData = (d) => { data = d; };`, c);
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
  check(/\/\^\(\?:habit\|hgroup\):\/\.test\(x\.data \?\? ""\)/.test(src.nap), "«Пока вас не было»: письмо группы — среди вопросов о привычках");
  check(/const news = missed\.filter\(\(n\) => !ibSettled\(n\)/.test(src.nap), "«Пока вас не было» не пересказывает отвеченное письмо группы (ibSettled)");
  check(/inbox\.filter\(\(x\) => !grp\(x\) && x\.buttons/.test(src.side), "отметка в панели привычки не читает письмо группы (hsHush)");
  check(/if \(\(n\.buttons \?\? \[\]\)\.some\(\(x\) => \/\^hgroup:\/\.test\(x\.data \?\? ""\)\) && hgSay\(n, emotion\)\) return;/.test(src.notices) && /hgSay\(n, n\.emotion, extra\)\) return;/.test(src.inbox), "письмо группы показывается своим облачком (и из ящика)");
  check(/return g \? `Привычки · \$\{g\.title\}` : "Привычки";/.test(src.view), "метка облачка «Привычки · Утро»");
  check(/hgBubbleSync\(\);/.test(src.panel) && /delete b\.dataset\.hg;/.test(src.bubble), "render сверяет облачко группы; другое облачко снимает его пометку");
}
// --- облачко письма группы ---
(async () => {
  const said = [], calls = [], read = [], tones = [], reacts = [];
  let hides = 0, changes = 0;
  const allOk = { text: "✅ Утро: отметила все 4.", undo: 5, marked: [11, 12, 13, 14], failed: [] };
  let api = async () => allOk;
  const el = () => { const e = { dataset: {}, innerHTML: "", _cls: new Set(["hidden"]), listeners: {},
    classList: { contains: (k) => e._cls.has(k), add: (k) => e._cls.add(k), remove: (k) => e._cls.delete(k) },
    querySelector: () => null, querySelectorAll: () => [], addEventListener: (k, fn) => { e.listeners[k] = fn; } }; return e; };
  const dom = { "#bubble": el(), "#bubbleText": el(), "#bubbleCards": el(), "#bubbleActions": el(), "#body": el() };
  const c = mk({
    $: (q) => dom[q], hgSay: null, hgBubbleSync: null, inbox: [], typing: null, folded: {},
    HABIT_TICK: "<tick>", HABIT_SKIP: "<skip>", habitRing: (a, b) => `<ring ${a}/${b}>`,
    ibShown: (n) => n.text, noticeLabel: () => "Привычки · Утро", tgHtml: (s) => s, stopType() {}, fitBubble() {}, popTone: (k) => { tones.push(k); }, reactEv: (k) => { reacts.push(k); }, errText: (e) => e.message,
    lineItem: () => ({ t: "Вижу-вижу", m: null }), inboxRead: (id) => read.push(id), ibSettled: null, rinaHush: false,
    hideBubble: () => { hides++; dom["#bubble"]._cls.add("hidden"); }, habitSnoozeStep() {}, closePlanMenu() {}, showPlanMenu() {}, toggleGroupFold() {},
    say: (t, o = {}) => { said.push({ t, o }); delete dom["#bubble"].dataset.hg; dom["#bubble"]._cls.delete("hidden"); dom["#bubble"].dataset.notice = String(o.notice ?? ""); },
    maid: { api: async (m, p, b) => { calls.push([m, p, b]); return api(m, p, b); }, changed() { changes++; }, openSection() {} },
  });
  const fnOf = (s, name) => s.match(new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[^]*?\\n\\}`))?.[0] ?? "";
  vm.runInContext(`${fnOf(src.inbox, "ibPrevDay")}\n${fnOf(src.inbox, "habitAnswered")}\n${fnOf(src.inbox, "ibSettled")}\n${src.ask}\nthis.setData = (d) => { data = d; }; this.t = { get ask() { return hgAsk; }, hgBubbleHtml, hgAllAnswered };`, c);
  const lt = letter();
  c.inbox.push(lt);
  c.setData(dayData(G({ color: 3 })));
  check(c.hgSay({ buttons: [{ data: `habit:1:${DAY}:done` }] }) === false, "не письмо группы — обычное облачко");
  check(c.hgSay(lt) === true && said.length === 1, "письмо группы — своим облачком");
  const s0 = said[0];
  check(s0.t === "🔁 Утро — 4 привычки." && s0.o.label === "Привычки · Утро" && s0.o.notice === 7 && s0.o.ms === 0, `фраза и метка: ${s0.t}`);
  check((s0.o.block.match(/data-hgm="/g) ?? []).length === 4 && /data-hgm="11" title="Отметить: сделано"><span class="b-hgc"><\/span><span class="b-hgt">П11/.test(s0.o.block), "под фразой — привычки группы с кружками");
  check(same(s0.o.buttons.map((b) => b.text), ["Всё сделано", "⏰ Позже"]) && s0.o.buttons[1].keep === true && !s0.o.buttons.some((b) => b.data), "кнопки «Всё сделано» и «⏰ Позже» (облачко ждёт второго шага)");
  // «Всё сделано» — keep: обработчик кнопок облачка (bubble.js) такую кнопку запускает раньше, чем читает письмо и закрывает облачко
  check(s0.o.buttons[0].keep === true, "«Всё сделано» письмо заранее не читает (keep)");
  check(src.bubble.indexOf("if (kept?.keep && kept.run) return kept.run();") > 0 && src.bubble.indexOf("if (kept?.keep && kept.run) return kept.run();") < src.bubble.indexOf("if (notice) inboxRead(notice);"), "bubble.js: кнопка keep выходит до inboxRead");
  check(dom["#bubble"].dataset.hg === "3" && c.t.ask?.id === 7, "точка метки — цветом группы");
  // отметили одну в другом месте — облачко остаётся, остаток обновился
  dom["#bubbleCards"].querySelector = () => null;
  c.setData(dayData(G({ color: 3, done: 1, marked: 1, left: [12, 13, 14] }), { 11: "done" }));
  c.hgBubbleSync();
  check(said.length === 1 && read.length === 0 && dom["#bubbleText"].innerHTML === "Утро: 1 из 4." && c.t.ask, `одна отметка в другом месте — облачко на месте, счёт обновлён: ${dom["#bubbleText"].innerHTML}`);
  // группу закрыли в другом месте — письмо прочитано, «вижу-вижу»
  c.setData(dayData(G({ color: 3, done: 4, marked: 4, closed: true, over: true, left: [] }), { 11: "done", 12: "done", 13: "done", 14: "done" }));
  c.hgBubbleSync();
  check(same(read, [7]) && said.length === 2 && said[1].t === "Вижу-вижу" && c.t.ask === null, "группу закрыли в другом месте — письмо прочитано, облачко сменилось");
  c.hgBubbleSync();
  check(said.length === 2, "повторная сверка ничего не говорит");
  // облачко сменило другое — сверка его не трогает
  c.setData(dayData(G({})));
  c.hgSay(lt);
  c.say("другое", {});
  c.setData(dayData(G({ done: 4, marked: 4, closed: true, over: true, left: [] })));
  const k = said.length;
  c.hgBubbleSync();
  check(said.length === k && c.t.ask === null, "другое облачко поверх — письмо группы не «отвечает» за него");
  // «Всё сделано» — один запрос группы; письмо прочитано только после ответа, в котором группа отвечена
  const press = () => said.findLast((x) => x.o.buttons?.[0]?.text === "Всё сделано").o.buttons[0].run();
  const ask = (l = lt, d = dayData(G({}))) => { c.setData(d); c.hgSay(l); read.length = 0; calls.length = 0; };
  ask();
  // Каждый запрос ждёт своего release: без защиты hgSending запросов два, и оба будут отпущены (ни один await не повиснет).
  const releases = [];
  api = () => new Promise((ok) => { releases.push(() => ok(allOk)); });
  const p1 = press();
  const p2 = press(); // второй щелчок, пока идёт запрос
  await Promise.resolve();
  check(calls.length === 1 && releases.length === 1, `двойной щелчок, пока идёт запрос, — один POST (hgSending): ${calls.length}`);
  check(read.length === 0 && !dom["#bubble"]._cls.has("hidden") && said.at(-1).o.notice === 7, "до ответа сервера письмо в ящике, облачко на месте");
  for (const go of releases) go();
  await p1; await p2;
  check(calls.length === 1 && same(calls[0], ["POST", "/api/habit-groups/1/mark", { day: DAY }]), `«Всё сделано»: один запрос и при двойном щелчке: ${JSON.stringify(calls)}`);
  // запрос ушёл — защита снята: следующее «Всё сделано» шлётся
  ask();
  api = async () => allOk;
  await press();
  check(calls.length === 1, "после ответа защита от двойного щелчка снята");
  check(same(read, [7]) && said.at(-1).t === "✅ Утро: отметила все 4." && said.at(-1).o.undo === 5 && c.t.ask === null, "ответ «группа отвечена» — письмо прочитано, слова сервера и «Отменить»");
  // нет связи — письмо в ящике, ошибка с «Повторить»; повтор проходит — письмо прочитано
  ask();
  api = async () => { throw new Error("Нет связи с сервером."); };
  await press();
  const er = said.at(-1);
  check(read.length === 0 && er.t === "Нет связи с сервером." && er.o.kind === "error" && typeof er.o.retry === "function", "нет связи — письмо остаётся, ошибка с повтором");
  api = async () => allOk;
  await er.o.retry();
  check(calls.length === 2 && same(read, [7]) && said.at(-1).t === allOk.text, "«Повторить» шлёт запрос снова; получилось — письмо прочитано");
  // отказ 409 — слова сервера, письмо остаётся, повтора нет
  ask();
  api = async () => { throw Object.assign(new Error("Группа «Утро» на паузе."), { status: 409 }); };
  await press();
  check(read.length === 0 && said.at(-1).t === "Группа «Утро» на паузе." && said.at(-1).o.kind === "error" && !said.at(-1).o.retry, "409 — письмо остаётся, текст сервера, без «Повторить»");
  // любой отказ, кроме 409 (сервер на «не записалось ничего» может ответить 5xx, 4xx, без кода) — письмо остаётся, «Повторить» есть
  for (const status of [500, 502, 503, 400, 404, undefined]) {
    ask();
    api = async () => { throw Object.assign(new Error("Не записалось. Попробуйте ещё раз."), status ? { status } : {}); };
    await press();
    const e5 = said.at(-1);
    check(read.length === 0 && e5.t === "Не записалось. Попробуйте ещё раз." && e5.o.kind === "error" && typeof e5.o.retry === "function" && c.t.ask === null, `отказ ${status ?? "без кода"} — письмо остаётся, ошибка с «Повторить»`);
    api = async () => allOk;
    await e5.o.retry();
    check(calls.length === 2 && same(calls[1], ["POST", "/api/habit-groups/1/mark", { day: DAY }]) && same(read, [7]), `отказ ${status ?? "без кода"}: «Повторить» шлёт тот же запрос, письмо прочитано`);
  }
  // записалось не всё — письмо остаётся
  ask();
  api = async () => ({ text: "Отметила 3 из 4. Не записалось: П14.", undo: 6, marked: [11, 12, 13], failed: [14] });
  await press();
  check(read.length === 0 && said.at(-1).t === "Отметила 3 из 4. Не записалось: П14." && said.at(-1).o.undo === 6 && !said.at(-1).o.kind, "частичная запись — письмо остаётся, слова сервера");
  // 200 без записей при неотмеченных на виду (вчера: минусы полуночи) — письмо молча не теряется
  const yRows = [11, 12, 13, 14].map((i) => ({ id: i, title: `П${i}`, need: 1, status: "skipped", count: 0, auto: true }));
  ask(letter(Y, [11, 12, 13, 14], 9), { ...dayData(G({})), habits_yesterday: yRows });
  api = async () => ({ text: "В группе «Утро» всё уже отмечено.", undo: null, marked: [], failed: [] });
  await press();
  check(same(calls[0], ["POST", "/api/habit-groups/1/mark", { day: Y }]) && read.length === 0 && said.at(-1).t === "В группе «Утро» всё уже отмечено.", "вчера, сервер ничего не записал — письмо остаётся в ящике");
  // тот же день, сервер перекрыл минусы — письмо прочитано
  ask(letter(Y, [11, 12, 13, 14], 9), { ...dayData(G({})), habits_yesterday: yRows });
  api = async () => allOk;
  await press();
  check(same(read, [9]), "вчера, сервер отметил всё — письмо прочитано");
  // виджет отстал (часть отметили в другом месте), сервер вернул группу отвеченной — письмо прочитано
  const f = c.t.hgAllAnswered;
  c.setData(dayData(G({})));
  check(f({ marked: [13, 14], failed: [], group: { over: true } }, [11, 12, 13, 14], DAY) === true && f({ marked: [13, 14], failed: [], group: { over: false } }, [11, 12, 13, 14], DAY) === false, "за сегодня решает группа из ответа (over)");
  check(f({ marked: [], failed: [], group: { over: true } }, [11], Y) === false && f({ marked: [11], failed: [] }, [], "2026-12-01") === true && f({ marked: [], failed: [] }, [], "2026-12-01") === false && f({ marked: [11, 12], failed: [12], group: { over: true } }, [11], DAY) === false, "за прошлый день — по записанному; failed не пуст — не отвечено");
  // панель ⏰ или уборка открыты (rinaHush): группу закрыли рядами панели — Рина молчит, облачко уходит, письмо прочитано
  ask();
  c.rinaHush = true;
  c.setData(dayData(G({ done: 4, marked: 4, closed: true, over: true, left: [] }), { 11: "done", 12: "done", 13: "done", 14: "done" }));
  const kh = said.length, hh = hides;
  c.hgBubbleSync();
  check(said.length === kh && hides === hh + 1 && same(read, [7]) && c.t.ask === null, "Рина молчит (rinaHush): облачко письма уходит без реплики");
  c.rinaHush = false;
  // ответ на «Всё сделано» пришёл, когда панель ⏰ / уборка уже открыта: Рина молчит — ни реплики, ни позы, ни звука
  const hushed = async (answer) => {
    ask();
    let go;
    api = () => new Promise((ok, no) => { go = () => (answer instanceof Error ? no(answer) : ok(answer)); });
    const p = press();
    await Promise.resolve();
    c.rinaHush = true; // панель открыли, пока шёл запрос (alOpen облачко уже спрятал)
    const was = { said: said.length, tones: tones.length, reacts: reacts.length, changes };
    go();
    await p;
    c.rinaHush = false;
    return { said: said.length - was.said, tones: tones.length - was.tones, reacts: reacts.length - was.reacts, changes: changes - was.changes, last: said.at(-1) };
  };
  let hr = await hushed(allOk);
  check(hr.said === 0 && hr.tones === 0 && hr.reacts === 0, `rinaHush: ответ «всё отмечено» — без реплики, позы и звука: ${JSON.stringify({ ...hr, last: undefined })}`);
  check(same(read, [7]) && hr.changes === 1 && c.t.ask === null, "rinaHush: письмо прочитано по hgAllAnswered, данные перечитаны");
  hr = await hushed({ text: "Отметила 3 из 4. Не записалось: П14.", undo: 6, marked: [11, 12, 13], failed: [14] });
  check(hr.said === 0 && hr.tones === 0 && hr.reacts === 0 && read.length === 0 && hr.changes === 1, "rinaHush: записалось не всё — молча, письмо остаётся в ящике, данные перечитаны");
  hr = await hushed(new Error("Нет связи с сервером."));
  check(hr.said === 1 && hr.last.t === "Нет связи с сервером." && hr.last.o.kind === "error" && typeof hr.last.o.retry === "function" && hr.reacts === 0 && read.length === 0, "rinaHush: нет связи — ошибка с «Повторить» говорится и при открытой панели (как отметка привычки в списке)");
  hr = await hushed(Object.assign(new Error("Группа «Утро» на паузе."), { status: 409 }));
  check(hr.said === 1 && hr.last.t === "Группа «Утро» на паузе." && hr.last.o.kind === "error" && !hr.last.o.retry && hr.changes === 1 && read.length === 0, "rinaHush: отказ 409 — слова сервера без повтора, данные перечитаны");
  // а без молчания тот же ответ — с праздником (проверка, что счётчики звука и позы живые)
  ask();
  api = async () => allOk;
  const t0 = tones.length, r0 = reacts.length;
  await press();
  check(tones.length === t0 + 2 && same(reacts.slice(r0), ["habit_bubble_done"]) && said.at(-1).t === allOk.text, "без rinaHush: звук, поза и слова сервера");
  // открытие панели ⏰ и уборки закрывает облачко письма группы молча (как вопрос о привычке), письмо остаётся в ящике
  for (const [name, text] of [["alarmside.js", src.alarm], ["uborka.js", read_("renderer/uborka.js")]]) {
    const line = text.match(/\n  (if \(b\?\.dataset\?\.ask[^\n]*hideBubble\(\); \})/)?.[1] ?? "";
    const run = (ds, hidden = false) => {
      const x = { n: 0, b: { dataset: ds, classList: { contains: () => hidden } }, hideBubble() { x.n++; }, inboxRead() { x.n += 100; } };
      vm.createContext(x);
      vm.runInContext(line || "throw new Error('нет строки')", x);
      return x.n;
    };
    check(line && run({ hg: "3", ask: "", notice: "7" }) === 1, `${name}: облачко письма группы уходит при открытии (письмо не читается)`);
    check(line && run({ ask: "h:1:" + DAY }) === 1 && run({ ask: "" }) === 0 && run({ hg: "3", ask: "" }, true) === 0, `${name}: вопрос о привычке — как раньше; обычное и уже скрытое облачко не трогаются`);
  }
  // вчерашнее письмо: текст письма, без «Позже»
  c.setData({ ...dayData(G({})), habits_yesterday: [11, 12, 13, 14].map((i) => ({ id: i, title: `П${i}`, need: 1, status: i === 11 ? "done" : null, count: 0, auto: false })) });
  c.hgSay(letter(Y, [12, 13, 14], 9));
  const sy = said.at(-1);
  check(sy.t === "🔁 Утро — 4 привычки." && same(sy.o.buttons.map((b) => b.text), ["Всё сделано"]) && /data-hgm="11" disabled><span class="b-hgc done">/.test(sy.o.block), "вчерашнее письмо: без «Позже», отмеченное вчера — с галочкой");
  check(/<span class="b-hgc multi"><ring 1\/3><\/span>[^]*<span class="b-hgn">1\/3<\/span>/.test(c.t.hgBubbleHtml([{ id: 1, title: "Вода", status: null, count: 1, need: 3 }])), "×N в облачке — кольцо и «1/3»");
  check(/group \? `\/api\/habit-groups\/\$\{group\.id\}` : `\/api\/habits\/\$\{id\}`/.test(src.mark), "«⏰ Позже» группы — те же шаги, адрес группы");
  check(c.hg.hgLetterText(G({ need: 3, need_today: 3 })) === "🔁 Утро — 4 привычки. Достаточно 3 из 4." && c.hg.hgLetterText(G({ need: 3, need_today: 3, done: 2, marked: 2 })) === "Утро: 2 из 4. Осталось отметить: 1.", "фразы с порогом");

  // --- отказ по правилу без кода: через IPC (ipcRenderer.invoke) от ошибки доходит только текст, status нет ---
  {
    const ipc = (t) => new Error(`Error invoking remote method 'api': Error: ${t}`);
    const KEEP = "⁣"; // метка main.js у ответов 5xx (KEEP_MARK) — errText её снимает
    const errLine = read_("renderer/chat.js").match(/\nconst errText = [^\n]*\n/)?.[0] ?? "";
    check(errLine, "в chat.js нет errText");
    const sv = (f) => fs.readFileSync(path.join(root, "..", "server", "src", f), "utf8");
    const srv = { pipe: sv("pipeline.ts"), sched: sv("scheduler.ts"), letter: sv("groupletter.ts"), api: sv("api/habitgroups.ts") };
    // Каждый отказ: [как он приходит, кусок исходника сервера, где эти слова записаны] — сервер сменил слова, тест скажет.
    const refusals = [
      ["Этой группы больше нет.", srv.pipe, `none("Этой группы больше нет.")`],
      ["Этой группы больше нет.", srv.api, `new HttpError(409, "Этой группы больше нет.")`],
      ["Этот день ещё не наступил.", srv.pipe, `none("Этот день ещё не наступил.")`],
      ["Группа „Утро“ на паузе.", srv.pipe, "`Группа ${title} на паузе.`"],
      ["В группе „Утро“ на этот день отмечать нечего.", srv.pipe, "`В группе ${title} на этот день отмечать нечего.`"],
      ["Этот день уже закончился — отложить нельзя.", srv.sched, `"Этот день уже закончился — отложить нельзя."`],
      ["Отложить можно только на сегодня.", srv.sched, `"Отложить можно только на сегодня."`],
      ["В группе „Утро“ всё уже отмечено.", srv.letter, "`В группе ${title} всё уже отмечено.`"],
      ["О группе „Утро“ сегодня не спрашиваю.", srv.letter, "`О группе ${title} сегодня не спрашиваю.`"],
      ["„Утро“: 2 из 3. Об остальных спрашиваю отдельно.", srv.letter, `"Об остальных спрашиваю отдельно."`],
      ["„Утро“: 2 из 3. В этом письме отмечены все.", srv.letter, `"В этом письме отмечены все."`],
      ["Это время уже прошло — выберите позже.", srv.pipe, `"Это время уже прошло — выберите позже."`],
      ["До 00:00 уже не успеть — выберите время раньше.", srv.pipe, `"До 00:00 уже не успеть — выберите время раньше."`],
    ];
    const hc = mk();
    vm.runInContext(`${errLine}\nthis.r = { hgStale, hgSnoozeTimeBad, errText };`, hc);
    for (const [t, file, piece] of refusals) {
      check(file.includes(piece), `сервер больше не говорит «${t}» этими словами (${piece}) — поправить HG_REFUSALS`);
      check(hc.r.hgStale(ipc(t)) === true && hc.r.hgStale(t) === true, `отказ по правилу узнан по словам, без status: «${t}»`);
    }
    check(/throw new HttpError\(res\.failed\.length \? 500 : 409, res\.text\)/.test(srv.api) && srv.pipe.includes("`Отметки не записались: ${names(failed)}.`"), "сервер: сбой записи — 500 «Отметки не записались: …», отказ по правилу — 409");
    check(hc.r.hgStale(Object.assign(new Error("что угодно"), { status: 409 })) === true, "код 409 (где он есть) — отказ и без знакомых слов");
    for (const t of [`${KEEP}Отметки не записались: П14.`, `${KEEP}Отметки не записались: Группа „Утро“ на паузе.`, `${KEEP}Отметки не записались: Вода: 2 из 3. В этом письме отмечены все.`,
      "нет связи с сервером", "сервер не ответил", `${KEEP}сервер 500`, "сервер 404", "Не записалось. Попробуйте ещё раз.", "Привычка «Этой группы больше нет.» не найдена"]) {
      check(hc.r.hgStale(ipc(t)) === false, `не отказ по правилу (повтор нужен): «${t.replace(KEEP, "")}»`);
    }
    check(hc.r.hgSnoozeTimeBad(ipc("Это время уже прошло — выберите позже.")) && hc.r.hgSnoozeTimeBad("До 00:00 уже не успеть — выберите время раньше.")
      && !hc.r.hgSnoozeTimeBad(ipc("В группе „Свободное время“ всё уже отмечено.")) && !hc.r.hgSnoozeTimeBad(ipc("Группа „До 00:00“ на паузе.")), "«время не подошло» — только два отказа целиком, слово «время» в названии группы не считается");

    // --- «Всё сделано» в настоящем виде ошибок + настоящая очередь повтора failq.js (failRetryNow, failFlush) ---
    const said2 = [], read2 = [], calls2 = [];
    let changes2 = 0, api2 = async () => allOk;
    const dom2 = { "#bubble": el(), "#bubbleText": el(), "#bubbleCards": el(), "#bubbleActions": el(), "#body": el() };
    const c2 = mk({
      $: (q) => dom2[q], hgSay: null, hgBubbleSync: null, inbox: [], typing: null, folded: {}, napping: false,
      HABIT_TICK: "<tick>", HABIT_SKIP: "<skip>", habitRing: () => "", ibShown: (x) => x.text, noticeLabel: () => "", tgHtml: (s) => s, stopType() {}, fitBubble() {}, popTone() {}, reactEv() {},
      lineItem: () => ({ t: "Вижу-вижу", m: null }), inboxRead: (id) => read2.push(id), ibSettled: null, rinaHush: false,
      habitSnoozeStep() {}, closePlanMenu() {}, showPlanMenu() {}, toggleGroupFold() {}, heard: (t, o) => said2.push({ t, o }),
      maid: { api: async (m, p, b) => { calls2.push([m, p, b]); return api2(m, p, b); }, changed() { changes2++; }, openSection() {} },
    });
    // say и hideBubble — ровно та часть bubble.js, на которую смотрит failq: ошибка с повтором при «нет связи» встаёт в очередь
    // (текст — FAIL_LATER, пометка failq), «Повторить» зовёт failRetryNow; любое другое облачко пометку снимает.
    const sayRetry = src.bubble.match(/\n  let queued = false;\n  if \(k === "error" && retry[^]*?\n  \}\n/)?.[0] ?? "";
    check(sayRetry && /b\.dataset\.failq = queued \? "1" : "";/.test(src.bubble), "bubble.js: нет куска say про ошибку с повтором");
    vm.runInContext(`${errLine}\n${read_("renderer/failq.js")}
      function hideBubble() { $("#bubble").classList.add("hidden"); }
      function say(text, { kind = "", retry = null, buttons = [], ms = 14000, undo = null, notice = null } = {}) {
        if (napping) return;
        const b = $("#bubble"), k = kind;
        delete b.dataset.hg;
        ${sayRetry}
        heard(text, { kind, retry, buttons, undo, notice });
        b.classList.remove("hidden");
        b.dataset.notice = String(notice ?? "");
        b.dataset.failq = queued ? "1" : "";
      }
      ${fnOf(src.inbox, "ibPrevDay")}\n${fnOf(src.inbox, "habitAnswered")}\n${fnOf(src.inbox, "ibSettled")}\n${src.ask}
      this.setData = (d) => { data = d; };
      this.q = { failRetryNow, failFlush, FAIL_LATER, get n() { return failQueue.length; }, clear() { failQueue = []; } };`, c2);
    const ask2 = () => { c2.rinaHush = false; c2.q.clear(); c2.setData(dayData(G({}))); c2.hgSay(letter()); read2.length = 0; calls2.length = 0; changes2 = 0; };
    const press2 = () => said2.findLast((x) => x.o.buttons?.[0]?.text === "Всё сделано").o.buttons[0].run();
    const part = { text: "Отметила 3 из 4. Не записалось: П14.", undo: 6, marked: [11, 12, 13], failed: [14] };
    const READY = ["Готово ✓", "Связь вернулась — сделала ✓"];

    // отказ 409 в том виде, в каком он приходит в окно: без status — всё равно без «Повторить», данные перечитаны
    for (const t of ["Группа „Утро“ на паузе.", "Этой группы больше нет.", "В группе „Утро“ на этот день отмечать нечего.", "Этот день ещё не наступил."]) {
      ask2();
      api2 = async () => { throw ipc(t); };
      await press2();
      const s = said2.at(-1);
      check(s.t === t && s.o.kind === "error" && !s.o.retry && !s.o.buttons.some((x) => x.text === "Повторить") && changes2 === 1 && read2.length === 0 && c2.q.n === 0,
        `отказ из IPC без status «${t}»: слова сервера, «Повторить» нет, данные перечитаны: ${JSON.stringify({ t: s.t, retry: Boolean(s.o.retry), changes2 })}`);
    }
    // сбой записи (500, с меткой main.js) — «Повторить» есть, данные не перечитываются
    ask2();
    api2 = async () => { throw ipc(`${KEEP}Отметки не записались: П11, П12.`); };
    await press2();
    check(said2.at(-1).t === "Отметки не записались: П11, П12." && said2.at(-1).o.buttons[0]?.text === "Повторить" && changes2 === 0 && c2.q.n === 0, "500 «Отметки не записались» из IPC — ошибка с «Повторить», в очередь «сделаю сама» не встаёт");

    // «нет связи» → повтор: «Повторить» (failRetryNow) и вернувшаяся связь (failFlush); панель ⏰ открыта (rinaHush) и нет;
    // ответ полный и частичный. Записалось не всё — «готово» не звучит, слова сервера видны, письмо в ящике.
    for (const hush of [false, true]) for (const way of ["retry", "flush"]) for (const full of [true, false]) {
      const name = `${way === "retry" ? "«Повторить»" : "связь вернулась"}, ${hush ? "панель открыта (rinaHush)" : "панель закрыта"}, ${full ? "записалось всё" : "записалось не всё"}`;
      ask2();
      api2 = async () => { throw ipc("нет связи с сервером"); };
      await press2();
      const off = said2.at(-1);
      check(off.t === c2.q.FAIL_LATER && off.o.buttons[0]?.text === "Повторить" && c2.q.n === 1 && dom2["#bubble"].dataset.failq === "1" && read2.length === 0, `${name}: «нет связи» — «сделаю сама», действие в очереди, письмо в ящике`);
      c2.rinaHush = hush;
      api2 = async () => (full ? allOk : part);
      const k = said2.length;
      if (way === "retry") await off.o.buttons[0].run(); else await c2.q.failFlush();
      const after = said2.slice(k), last = after.at(-1);
      check(calls2.length === 2 && same(calls2[1], ["POST", "/api/habit-groups/1/mark", { day: DAY }]) && c2.q.n === 0, `${name}: повтор шлёт тот же запрос один раз`);
      if (full) {
        const want = hush ? (way === "retry" ? "Готово ✓" : "Связь вернулась — сделала ✓") : allOk.text;
        check(same(read2, [7]) && last?.t === want, `${name}: письмо прочитано, сказано «${want}»: ${JSON.stringify(after.map((x) => x.t))}`);
      } else {
        check(!after.some((x) => READY.includes(x.t)), `${name}: «готово» не сказано — записалось не всё: ${JSON.stringify(after.map((x) => x.t))}`);
        check(after.length === 1 && last.t === part.text && last.o.kind === "error" && last.o.undo === 6 && !dom2["#bubble"].classList.contains("hidden") && dom2["#bubble"].dataset.failq === "",
          `${name}: слова сервера о несделанном — облачком ошибки, с «Отменить»: ${JSON.stringify(after.map((x) => [x.t, x.o.kind]))}`);
        check(read2.length === 0 && changes2 === 1, `${name}: письмо остаётся в ящике, данные перечитаны`);
      }
    }
    // первое нажатие (не повтор), ответ пришёл при открытой панели и записалось не всё — как было: молча (вопрос 26 открыт)
    ask2();
    c2.rinaHush = true;
    api2 = async () => part;
    const k1 = said2.length;
    await press2();
    check(said2.length === k1 && read2.length === 0 && changes2 === 1, "первое нажатие под rinaHush, записалось не всё — молча, письмо в ящике (не повтор — «готово» сказать некому)");
    c2.rinaHush = false;
  }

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
  check(link && link[1].includes("li.mem + li.mem.habit:not(.arrive)::before") &&
    link[1].includes("li.mem:has(+ li.mem.habit)"), "соединяем строки только перед привычкой, без линии над ±");
  check(/li\.mem:is\(\.other-days, \.habit\.later\) \{ --link: #b4adcb75;/.test(src.css) &&
    !/li\.mem[^{]*\{[^}]*dashed/.test(src.css), "от минуса до последней точки идёт сплошная приглушённая линия");
  check(src.css.includes(".w .list .fold-icon { color: var(--group-color); }") &&
    /li:is\(\.grow, \.glater\) \{[^}]*padding: 5px 0;/.test(src.css), "шеврон цвета группы, у правого края нет отступа перед временем");
  check(/@media \(prefers-reduced-motion: no-preference\) \{\s*\.w \.list \.fold-icon \{ transition: transform/.test(src.css), "«меньше движения»: шеврон без перехода");

  console.log(bad ? `${bad} из ${n} не прошли` : `OK: ${n} проверок: группы привычек в виджете`);
  finished = true;
  process.exit(bad ? 1 : 0);
})();
