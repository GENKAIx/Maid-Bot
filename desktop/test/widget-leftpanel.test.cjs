// Контекстная левая панель виджета (leftpanel.js, charts.js; сервер — server/src/panel.ts) без Electron и браузера.
// Ревью docs/review/ревью-левой-панели-v3-2026-11-30.html, решения владельца 30.11.2026: режимы после записи и ответа на вопрос,
// одно облачко у Рины (в панели слов нет), полоска 12 с, ящик под свёрнутой карточкой, ✕ после разворота щелчком — свернуть обратно.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, "renderer", f), "utf8").replace(/\r\n/g, "\n");
const charts = read("charts.js"), panel = read("leftpanel.js"), widget = widgetSrc(), clock = read("clock.js"), css = read("style.css"), html = read("widget.html"), common = read("common.js");

// Чистые части: формат, период, сроки, отбор шагов, SVG графиков.
const pick = (src, re, what) => { const s = src.match(re)?.[0]; check(s, `нет ${what}`); return s ?? ""; };
const fn = (src, name) => pick(src, new RegExp(`\\nfunction ${name}\\([^]*?\\n\\}`), name);
const head = panel.slice(0, panel.indexOf("// --- вид ---"));
const ctx = { matchMedia: () => ({ matches: false }), performance, requestAnimationFrame: () => 0 };
vm.createContext(ctx);
try {
  vm.runInContext(`${pick(common, /\nconst esc = .*/, "esc")}\n${charts}\n${head}\nthis.api = { lpFmt, lpPeriod, lpClock, lpNightsSvg, lpPieces, lpChartSvg, lpBarsSvg, lpLineSvg, lpDotsSvg, lpChartLabel, lpStepMs, lpHoldMs, lpFinalMs, lpStepsOf, LP_MODES, LP_QUEUE, LP_SHOWN };`, ctx);
} catch (e) {
  check(false, `код не разобрался: ${e?.message ?? e}`);
}
const a = ctx.api ?? {};

// Формат как в виджете: «7 ч 20 мин», «2 288 ₽», «71,8 кг», знак — настоящий минус.
const sp = (s) => String(s).replace(/[  ]/g, " ");
check(a.lpFmt(440, "hm") === "7 ч 20 мин" && a.lpFmt(480, "hm") === "8 ч" && a.lpFmt(25, "hm", true) === "+25 мин", "часы и минуты");
check(sp(a.lpFmt(2288, "rub")) === "2 288 ₽" && a.lpFmt(-523, "rub", true).startsWith("−"), "рубли и минус");
check(a.lpFmt(71.8, "kg") === "71,8 кг" && a.lpFmt(-0.8, "kg", true) === "−0,8 кг", "килограммы");
check(a.lpFmt(null, "int") === "—", "нет числа — тире");
check(a.lpPeriod("2026-11-24", "2026-11-30") === "24–30 ноября" && a.lpPeriod("2026-11-25", "2026-12-01") === "25 ноября – 1 декабря" && a.lpPeriod("2026-12-01", "2026-12-01") === "1 декабря", "период");

// Сроки (ревью, «Анимации»): шаг 3,5 / 4 с, в ящике 2,6 / 3 с; ящик — движение + 2 с, ответ — + 4 с; раскрыт — 12 с.
check(a.lpStepMs(false, false) === 3500 && a.lpStepMs(false, true) === 4000 && a.lpStepMs(true, false) === 2600 && a.lpStepMs(true, true) === 3000, "шаги очереди");
check(a.lpHoldMs({ compact: { hold_ms: 2000 } }, false) === 3500 && a.lpHoldMs({ answer: true, compact: { hold_ms: 4000 } }, false) === 5300, "ящик: 3,5 с и 5,3 с");
check(a.lpHoldMs({ compact: { hold_ms: 2000 } }, true) === 2000, "без движения — тот же таймер без анимации");
check(a.lpFinalMs({}, false, false) === 12000 && a.LP_SHOWN === 12000, "раскрыт — 12 с");

// Отбор шагов: незнакомое поле и невключённые режимы — мимо; старый ответ без поля — пусто.
const sleep = { mode: "metric", key: "metric:sleep_hours", title: "Сон · 7 дней" };
check(a.lpStepsOf({ text: "x" }).length === 0, "ответ без panel — панели нет");
check(a.lpStepsOf({ panel: sleep }).length === 1, "сон после записи — режим");
check(a.lpStepsOf({ panel: { mode: "weird", key: "weird" } }).length === 0, "незнакомый режим — мимо");
// Пачка 2: вес, траты, привычка; оценки дня нет (решение 30.11.2026).
check(["metric:weight", "money", "habit"].every((k) => a.LP_MODES.has(k)) && !a.LP_MODES.has("metric:rating_day"), "режимы записи: вес, траты, привычка; оценки дня нет");
check(a.lpStepsOf({ panel: { mode: "habit", key: "habit:7" } }).length === 1, "привычка — режим по любому id");
// Пачка 3: ответы на вопрос — шаги, сон, игры, задачи.
check(["answer:metric:steps", "answer:metric:sleep_hours", "answer:metric:weight", "answer:games", "answer:tasks"].every((k) => a.LP_MODES.has(k)), "режимы ответа включены");
check(a.lpStepsOf({ panel: { mode: "activity", key: "games", answer: true } }).length === 1 && a.lpStepsOf({ panel: { mode: "metric", key: "metric:steps" } }).length === 0, "игры — ответом; шаги после записи — без панели");
check(/querySelectorAll\("\[data-count\]\[data-from\]"\)/.test(panel), "подпись столбика не попадает в общий счёт чисел (было «—» в ответе)");
// Пачка 4: очередь «несколько дел» (Вариант А).
check(a.LP_QUEUE === true && a.LP_MODES.has("plans"), "очередь включена, план — её шаг");
const q = a.lpStepsOf({ panels: [{ mode: "plans", key: "plans" }, sleep, { mode: "money", key: "money" }, { mode: "weird", key: "weird" }, { mode: "habit", key: "habit:1" }, { mode: "money", key: "money" }] });
check(q.length === 4 && q[0].key === "plans" && q[3].mode === "habit", "очередь: по порядку, незнакомое мимо, не больше четырёх");
check(a.lpStepsOf({ panels: [{ mode: "plans", key: "plans" }, { mode: "weird", key: "weird" }] }).length === 0, "остался один план — не режим: «Планы» выезжают сами");
check(/function lpQueueH\(box\)/.test(panel) && /box\.style\.minHeight = `\$\{hi\}px`/.test(panel) && /\.lp\.lp-probe \{ visibility: hidden;/.test(css), "ящик очереди — одной высоты по самому высокому шагу");
check(/attributeFilter: \["class"\]/.test(panel) && /lp\.queueH = 0;\n    lpQueueH\(lpBox\(\)\);\n    syncDrawer\(\);/.test(panel), "запись во время свёртки — перемерить ящик по её концу");
check(/lp\?\.steps\.length > 1 \|\| \(folded && p\.chart\?\.type === "nights"\) \? p\.title\.split\(" · "\)\[0\]/.test(panel), "в очереди и в ящике сна название без « · 7 дней»");
const wl = a.lpLineSvg({ type: "line", fmt: "kg", today: "2026-11-30", better: "down", points: [{ day: "2026-11-29", v: 72.4 }, { day: "2026-11-30", v: 71.8 }] });
check(/text-anchor="end"/.test(wl), "подпись веса — левее точки, не на линии");

// Столбики: сегодня дорастает от прежней доли (data-gf), без встроенного style= (CSP окна style-src 'self'), подписаны сегодня и лучший.
const ch = { type: "bars", fmt: "hm", today: "2026-11-30", todayFrom: 220, goal: { v: 480, label: "норма 8 ч" }, better: "up",
  points: [["2026-11-24", 400], ["2026-11-25", null], ["2026-11-26", 486], ["2026-11-27", 410], ["2026-11-28", 380], ["2026-11-29", 420], ["2026-11-30", 440]].map(([day, v]) => ({ day, v })) };
const svg = a.lpBarsSvg(ch);
check(!/style=/.test(svg), "в SVG нет style=");
check(/class="lp-bar today grow"[^>]*data-gf="0\.500"/.test(svg), "сегодня дорастает с половины (220 из 440)");
check((svg.match(/class="lp-bar rise/g) ?? []).length === 0, "запись: остальные столбики не встают заново");
check(/class="lp-none"/.test(svg) && (svg.match(/class="lp-bar/g) ?? []).length === 6, "день без записи — пустое место, не столбик");
check((svg.match(/class="lp-val/g) ?? []).length === 2 && /8 ч 6 мин/.test(svg) && /7 ч 20 мин/.test(svg), "подписаны только сегодня и лучший день");
check(/lp-goal-t[^>]*>норма 8 ч</.test(svg), "пунктир нормы с подписью");
const ans = a.lpBarsSvg({ ...ch, todayFrom: undefined });
check((ans.match(/class="lp-bar[^"]*rise/g) ?? []).length === 6, "ответ: столбики встают по очереди");
check(!/class="([^"]* )?mini[ "]/.test(a.lpBarsSvg(ch, { mini: true }) + a.lpLineSvg({ ...ch, type: "line" }, { mini: true }) + a.lpDotsSvg({ ...ch, type: "dots" }, { mini: true })),
  "у мини-графика нет класса mini (это свёрнутая карточка — ящик раздувался)");
check(/сегодня 7 ч 20 мин/.test(a.lpChartLabel({ title: "Сон · 7 дней", chart: ch })), "текст графика для диктора");

// Полосы ночей (решения владельца 01.12.2026): день — строка, полоса от отбоя до подъёма на шкале 24 часов, время по бокам; без времени — чёрточка.
check(a.lpClock(1 + 10 / 60) === "1:10" && a.lpClock(23.999) === "0:00" && a.lpClock(8.25) === "8:15", "время суток");
const nights = { type: "nights", fmt: "hm", today: "2026-11-30", todayFrom: 0, better: "up",
  points: [{ day: "2026-11-28", v: 420, a: 6.5, b: 13.5 }, { day: "2026-11-29", v: 400 }, { day: "2026-11-30", v: 440, a: 7.17, b: 14.5 }] };
const ns = a.lpChartSvg(nights);
check(/class="lp-night today grow"/.test(ns) && (ns.match(/class="lp-night/g) ?? []).length === 2, "полосы: сегодня вытягивается, ночь без времени — без полосы");
check(/6 ч 40 мин, время не записано/.test(ns) && !/class="lp-val/.test(ns), "без времени — в подсказке часы");
check(/text-anchor="end">1:10<\/text><text class="lp-ntime today"[^>]*text-anchor="start">8:30</.test(ns) && /text-anchor="end">0:30</.test(ns), "время цифрами по бокам каждой полосы");
check((ns.match(/class="lp-tick"/g) ?? []).length === 5 && /text-anchor="start">18:00</.test(ns) && /text-anchor="end">18:00</.test(ns) && /<line class="lp-grid" x1="([\d.]+)" x2="\1"/.test(ns), "шкала — все 24 часа (18:00 … 18:00), сверху");
const mini = a.lpNightsSvg(nights, { w: 150, mini: true });
check(/class="lp-night today grow"/.test(mini) && />1:10</.test(mini) && />8:30</.test(mini) && !/обычно/.test(mini) && !/class="lp-tick"|class="lp-grid"/.test(mini) && /lp-mini/.test(mini), "ящик: сегодняшняя ночь на 24 часах, время по бокам, без «обычно» и без отметок шкалы");
check(!/style=/.test(ns + mini), "без style=");
// 02.12.2026: ночь 7:00–16:00 в ящике — «16:00» прижималась к краю и ложилась на полосу. Время всегда снаружи полосы и в
// пределах графика, где бы ни была ночь (ширина цифры — с запасом: 0,6 шрифта, двоеточие — 0,3).
const textW = (s, px) => [...s].reduce((sum, c) => sum + (c === ":" ? 0.3 : 0.6) * px, 0);
function noOverlap(svg, w, px, what) {
  const bars = [...svg.matchAll(/<rect class="lp-night[^"]*" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)"/g)].map((m) => ({ x1: +m[1], x2: +m[1] + +m[3] }));
  const texts = [...svg.matchAll(/<text class="lp-(?:val|ntime)[^"]*" x="([\d.-]+)" y="[\d.]+" text-anchor="(start|end)">([^<]+)</g)].map((m) => ({ x: +m[1], end: m[2] === "end", s: m[3] }));
  check(bars.length && texts.length === bars.length * 2, `${what}: у полосы не два времени (${texts.length} на ${bars.length})`);
  bars.forEach((b, i) => {
    const [l, r] = [texts[i * 2], texts[i * 2 + 1]];
    if (!l || !r) return;
    const span = (t) => (t.end ? [t.x - textW(t.s, px), t.x] : [t.x, t.x + textW(t.s, px)]);
    const lx = span(l), rx = span(r);
    check(lx[1] <= b.x1 && rx[0] >= b.x2, `${what}: время ${l.s}/${r.s} наезжает на полосу ${b.x1.toFixed(0)}–${b.x2.toFixed(0)}`);
    check(lx[0] >= 0 && rx[1] <= w, `${what}: время ${l.s}/${r.s} вылезает за край (${lx[0].toFixed(0)}…${rx[1].toFixed(0)} из ${w})`);
  });
}
for (const [a1, b1] of [[13, 22], [0.5, 23.8], [6, 14.5], [0, 24], [12, 12.1]]) {
  const one = { ...nights, points: [{ day: "2026-11-30", v: 500, a: a1, b: b1 }] };
  noOverlap(a.lpNightsSvg(one, { w: 160, mini: true }), 160, 9.5, `ящик ${a.lpClock(a1 + 18)}–${a.lpClock(b1 + 18)}`);
  noOverlap(a.lpChartSvg(one), 254, 8.5, `панель ${a.lpClock(a1 + 18)}–${a.lpClock(b1 + 18)}`);
}
check(/\.lp-cgraph\.wide \{ width: 160px; \}/.test(css) && /w: night \? 160 : 150/.test(panel) && /\.lp-cnum b \{[^}]*white-space: nowrap;/.test(css), "ящик сна: график шире, число не переносится (цифры не слипаются)");
check((a.lpChartSvg({ ...nights, todayFrom: undefined }).match(/class="lp-night[^"]*rise/g) ?? []).length === 2, "ответ: полосы встают по очереди");
// Несколько отрезков сна за день (07.12.2026, PanelPoint.more): дневной сон — ещё полоса в строке дня, потоньше, время — в подсказке.
const naps = { ...nights, points: [{ day: "2026-11-30", v: 560, a: 7, b: 15, more: [[20, 22]] }] };
const nn = a.lpChartSvg(naps);
check((nn.match(/class="lp-night lp-nap today/g) ?? []).length === 1 && /ещё сон 14:00–16:00/.test(nn), "дневной сон — отдельная полоса с подсказкой");
check((nn.match(/class="lp-ntime/g) ?? []).length === 2, "время цифрами — только у основной полосы");
check(/\.lp-night\.lp-nap \{/.test(css), "стиль полосы дневного сна");
// Сон за краем шкалы (08.12.2026: дневной 17:00–20:30) — шкала всегда 18:00 → 18:00, а полоса продолжается с левого края строки.
check(JSON.stringify(a.lpPieces(23, 26.5)) === "[[23,24],[0,2.5]]" && JSON.stringify(a.lpPieces(7, 15)) === "[[7,15]]" && JSON.stringify(a.lpPieces(2, 30)) === "[[2,24],[0,2]]", "куски: за краем — с левого края, дольше суток — вся строка");
const late = a.lpChartSvg({ ...nights, points: [{ day: "2026-11-30", v: 630, a: 7.5, b: 14.5, more: [[23, 26.5]] }] });
const naps2 = [...late.matchAll(/class="lp-night lp-nap[^"]*" x="([\d.]+)" y="[\d.]+" width="([\d.]+)"/g)].map((m) => [+m[1], +m[1] + +m[2]]);
check(naps2.length === 2 && naps2.every(([l, r]) => l >= 0 && r <= 254) && naps2[1][0] < naps2[0][0] && /ещё сон 17:00–20:30/.test(late), "дневной 17:00–20:30: кусок у правого края и продолжение слева");
check((late.match(/class="lp-tick"/g) ?? []).length === 5 && /text-anchor="end">18:00</.test(late), "шкала не растягивается: 18:00 … 18:00");
const lateMini = a.lpNightsSvg({ ...nights, points: [{ day: "2026-11-30", v: 600, a: 10, b: 26 }] }, { w: 160, mini: true });
check((lateMini.match(/class="lp-night today/g) ?? []).length === 2 && /lp-wrap/.test(lateMini) && />4:00</.test(lateMini) && />20:00</.test(lateMini), "ящик: ночь за краем — два куска, время у начала и конца");
check(!/lp-times|Ложусь|usual/.test(panel + charts), "строк «Ложусь / Встаю» и «обычно» нет");

// Разметка и подключение.
const order = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
check(order.indexOf("clock.js") < order.indexOf("charts.js") && order.indexOf("charts.js") < order.indexOf("leftpanel.js") && order.indexOf("leftpanel.js") < order.indexOf("widget.js"), "порядок скриптов");
check(/<div class="lp hidden" id="modePanel"/.test(html), "место панели в разметке");
check(!/style="/.test(charts.replace(/\/\*\*[^]*?\*\//g, "")) && !/style="/.test(panel), "ни charts.js, ни leftpanel.js не пишут style=");
check(/lpStyle\(box\)/.test(panel) && /setProperty\("--from"/.test(charts), "переменные анимации — из JS");
check(/\$\("#planClock"\), \$\("#modePanel"\)/.test(widget), "панель — в зонах щелчка (reportRegions)");
check((widget.match(/lpOpen\(r\)/g) ?? []).length === 2, "ответ чата и быстрой записи открывают панель");
check(/hideClock\(\);[^\n]*\n  lpOnFold\(\);/.test(widget), "свернули/развернули сами — панель уходит");
check(/lpClose\(\{ quiet: true \}\); \/\/ отменили запись/.test(widget), "отменили запись — график уходит");
check(/if \(lpBlocksPlans\(day, hand\)\) return;/.test(clock), "пока открыт режим, «Планы» не выезжают");
check(/showClock\(day, \{ hand: true \}\)/.test(clock) && /if \(hand && lp\.manual && !lp\.folded\) \{\s*lpClose\(\{ quiet: true \}\);\s*return false;/.test(panel), "щелчок по задаче или плану: открытая руками панель уступает «Планам»");
check(/const mode = \$\("#modePanel"\);/.test(clock) && /--drawer/.test(clock), "ящик режима поднимает карточку, как «Планы»");
// Решено 30.11: развернули щелчком по ящику — ✕ (у «Планов» — их уход) сворачивает обратно; настройка «свёрнут» не меняется.
check(/lpFoldBack = true;\n  if \(day\) showClock\(day, \{ open: true \}\);/.test(widget) && /autoOpened = true; \/\/ свёрнутость в настройках не меняется/.test(widget), "ящик «Планов»: разворот с «Планами» и возврат");
check(/const back = lpFoldBack && !collapsed && !lp/.test(clock) && /if \(back\) \{\n    lpFoldBack = false;\n    foldAnimated\(true\);/.test(clock), "«Планы» ушли — свернуть обратно");
check(/if \(user && lpFoldBack && !collapsed\) \{\n    lpFoldBack = false;\n    return foldAnimated\(true\);/.test(panel), "✕ режима — свернуть обратно");
check(/\$\("#w"\)\.addEventListener\("pointerdown", \(\) => \{ if \(lpFoldBack\) \{ lpFoldBack = false; saveFold\(\); \} \}\)/.test(panel), "взялись за панель — она ваша");
check(/if \(lp\.manual\) return lpBar\(\);/.test(panel) && /lp\.manual = true;\n  lpBox\(\)\.classList\.add\("manual"\);/.test(panel), "щелчок внутри — таймера нет");
check(/lp\.left = lp\.folded \? LP_FOLD_LEAVE : Math\.max\(lp\.left, LP_AFTER_HOVER\)/.test(panel), "курсор ушёл: ящик — ровно 2 с, панель — не меньше 4 с");
check(/e\.key === "Escape"/.test(panel), "Esc закрывает");
// Решения владельца 01.12.2026: верхом вровень с карточкой; выезжает, когда облачко допечатано.
// Итог дня, недели, месяца (решение владельца 01.12.2026: в панели только цифры, слова — в облачке).
const sumSrc = panel.slice(panel.indexOf("// --- итог дня, недели, месяца"), panel.indexOf("/** Итог — открыть руками"));
try { vm.runInContext(`${sumSrc}\nthis.sum = { lpSummaryHtml, lpSumBars };`, ctx); } catch (e) { check(false, `итог не разобрался: ${e?.message ?? e}`); }
const S = ctx.sum ?? {};
const row = (key, v, fmt, extra = {}) => ({ key, icon: "•", label: key, v, fmt, bars: [1, null, 3], at: 2, ...extra });
const sumP = { mode: "summary", summary: { tab: "week",
  day: { from: "2026-12-01", to: "2026-12-01", avg: false, rows: [] },
  week: { from: "2026-11-30", to: "2026-12-01", avg: true, rows: [row("sleep", 450, "hm"), row("habits", 3, "int", { of: 4 }), row("money", 1177, "rub")] },
  month: { from: "2026-12-01", to: "2026-12-01", avg: true, rows: [] } } };
const sh = S.lpSummaryHtml?.(sumP) ?? "";
check(/class="lp-tab on" data-tab="week"/.test(sh) && (sh.match(/class="lp-tab[ "]/g) ?? []).length === 3, "итог: вкладки «День · Неделя · Месяц», открыта присланная");
check(sh.includes("30 ноября – 1 декабря") && (sh.match(/class="lp-srow"/g) ?? []).length === 3, "итог: период и строки");
check(!sh.includes("ср.") && !sh.includes("в среднем"), "итог: без подписей «в среднем» (решение 01.12.2026)");
check(sh.includes("3 из 4") && !sh.includes("lp-chip"), "итог: привычки «из», без пометок разницы");
check(S.lpSummaryHtml?.({ ...sumP, summary: { ...sumP.summary, tab: "day" } }).includes("За сегодня записей нет."), "итог: пустой день — строка");
check((S.lpSumBars?.([1, null, 3], 2).match(/<rect/g) ?? []).length === 2 && S.lpSumBars([1, null, 3], 2).includes('class="today"'), "итог: столбики без пустых дней, сегодня выделен");
check(a.LP_MODES.has("summary") && a.LP_MODES.has("answer:summary"), "итог — режим панели");
check(/if \(steps\.length === 1 && steps\[0\]\.mode === "summary"\) \{\n    if \(collapsed\) return lpSummaryButton\(steps\[0\]\), false;\n    manual = true;/.test(panel), "итог — руками; свёрнут — кнопка в облачке, без ящика");
check(/lpFoldBack = true;\n  \}\n  return lpOpen\(\{ panel: p \}, \{ manual: true \}\);/.test(panel), "кнопка итога разворачивает виджет, ✕ свернёт обратно");
check(widget.includes("if (thanks) void lpSummaryFetch(thanks)") && widget.includes('text: "Спасибо", evening: ibDay(n)'), "вечерний итог открывается с облачком");
check(/n\.kind === "evening" && \/\^<b>Итог дня\//.test(read("inbox.js")), "вечерний итог: цифры не в облачке");
// Среднее недели видно и рядом с сегодняшней оценкой. Режим «Неделя» не дублирует число.
{
  const summary = { ...sumP.summary, tab: "day",
    day: { ...sumP.summary.day, rows: [row("rating", 10, "x10", { label: "Оценка дня" })] },
    week: { ...sumP.summary.week, rows: [row("rating", 8.5, "x10", { label: "Оценка дня" })] } };
  const day = S.lpSummaryHtml({ summary });
  check(day.includes("Оценка дня") && day.includes("10/10") && day.includes("Оценка недели") && day.includes("8,5/10"), "оценки двух периодов");
  check(day.includes("Среднее по дням с оценкой (2)"), "нет оценки — не считаем день");
  const week = S.lpSummaryHtml({ summary: { ...summary, tab: "week" } });
  check((week.match(/Оценка недели/g) ?? []).length === 1 && !week.includes("Оценка дня"), "на неделе одна оценка за период");
}
check(/\.lp-srow \{ display: grid;/.test(css) && /prefers-reduced-motion: reduce\) \{ \.lp-srow \{ animation: none; \} \}/.test(css), "строки итога: сетка, без движения — сразу");
// Траты в ящике (решение владельца 01.12.2026): «Траты сегодня», сумма за сегодня, справа «за 7 дней» словами — без столбиков.
check(panel.includes('folded && p.mode === "money" ? "Траты сегодня"') && panel.includes('<div class="lp-cside"><small>за 7 дней</small>') && panel.includes('${side || (graph ?') && /\.lp-cside \{/.test(css), "ящик трат: сегодня крупно, за 7 дней справа");
check(/\.lp\.at-top \{ bottom: auto;/.test(css) && /\.observe\(\$\("#w"\)\)/.test(panel), "панель — верхом вровень с карточкой и следует за ней");
{
  const classes = new Set();
  const stage = { clientHeight: 760, getBoundingClientRect: () => ({ top: 18, height: stage.clientHeight }) };
  const main = { offsetTop: 94, getBoundingClientRect: () => ({ top: 534 }) };
  const box = { style: {}, parentElement: stage, classList: { toggle: (cls, on) => on ? classes.add(cls) : classes.delete(cls) } };
  const lp = { folded: false };
  const fx = { $: () => main, lpBox: () => box, lp };
  vm.createContext(fx);
  vm.runInContext(fn(panel, "lpSize"), fx);
  fx.lpSize();
  check(box.style.top === "94px" && box.style.maxHeight === "658px" && classes.has("at-top"),
    `в ходе разворота панель держит верх полного виджета (${box.style.top}, ${box.style.maxHeight})`);
  stage.clientHeight = 800;
  main.offsetTop = 128;
  main.getBoundingClientRect = () => ({ top: 18 + main.offsetTop });
  fx.lpSize();
  check(box.style.top === "128px" && box.style.maxHeight === "664px", "панель следует за новой высотой развёрнутого виджета");
  lp.folded = true;
  fx.lpSize();
  check(box.style.top === "" && !classes.has("at-top"), "у свёрнутого виджета панель остаётся ящиком");
}
check((widget.match(/afterTyping\(\(\) => \{ lpOpen\(r\); sleepAskMount\(r\); \}\)/g) ?? []).length === 2 && /function afterTyping\(fn\) \{\n  if \(!typing\) return fn\(\);/.test(widget), "панель выезжает после печати облачка");
// Без движения: панель без сдвигов, анимации внутри выключены, полоска — рывками раз в секунду.
check(/@media \(prefers-reduced-motion: reduce\) \{\n  \.lp, \.lp\.hidden \{ transition: opacity \.2s; transform: none; \}\n  \.lp \*, \.lp \*::before, \.lp \*::after \{ animation: none !important; transition: none !important; \}/.test(css), "меньше движения — CSS");
check(/Math\.ceil\(lp\.left \/ 1000\) \* 1000/.test(panel) && /setInterval\(lpLoop, lpStill\(\) \? 1000 : 100\)/.test(panel), "меньше движения — полоска рывками раз в секунду");
check(/\.stage\.fold-anim \.lp \{ display: none; \}/.test(css), "во время свёртки панели нет");

console.log(bad ? `${bad} из ${n} проверок не прошли` : `OK: ${n} проверок левой панели`);
process.exit(bad ? 1 : 0);
