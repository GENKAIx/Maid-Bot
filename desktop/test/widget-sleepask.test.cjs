// Время сна в облачке (desktop/renderer/sleepask.js) без Electron: правила (выше черты «облачко») и подключение в widget.js,
// widget.html, style.css. Сон записан одними часами — сервер присылает Panel.sleepAsk, облачко спрашивает «лёг / встал».
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const eq = (a, b, m) => check(JSON.stringify(a) === JSON.stringify(b), `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
const dir = path.join(__dirname, "..", "renderer");
const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");
const src = read("sleepask.js"), widget = widgetSrc(), html = read("widget.html"), css = read("style.css");
const MARK = "// --- облачко ---";
check(src.includes(MARK), "в sleepask.js нет черты «// --- облачко ---»");

const ctx = {};
vm.createContext(ctx);
vm.runInContext(`${src.slice(0, src.indexOf(MARK))}\nthis.of = sleepAskOf; this.min = sleepAskMin; this.len = sleepAskLen; this.clock = sleepAskClock;`, ctx);
const ask = { day: "2026-12-01", bed: "00:30", wake: "07:30", note: "спал 7 ч" };
eq(ctx.of({ panel: { key: "metric:sleep_hours", sleepAsk: ask } }), ask, "подсказка из панели");
eq(ctx.of({ panels: [{ key: "money" }, { key: "metric:sleep_hours", sleepAsk: ask }] }), ask, "подсказка из шага очереди");
eq(ctx.of({ panel: { key: "metric:sleep_hours" } }), null, "без подсказки — не спрашивает");
eq(ctx.of(null), null, "нет ответа");
eq(ctx.min("7:05"), 425, "минуты");
eq(ctx.min("24:00"), null, "не время");
eq(ctx.len("23:30", "07:00"), "7 ч 30 мин", "через полночь");
eq(ctx.len("00:15", "08:15"), "8 ч", "ровно часы");
eq(ctx.len("", "08:15"), "", "пустое поле");
eq(ctx.clock("07:45"), "7:45", "без ведущего нуля");

// Подключение.
check(/<form class="sleep-ask hidden" id="sleepAsk"/.test(html), "форма #sleepAsk в облачке");
check(/id="saBed" type="time" step="300"/.test(html) && /id="saWake" type="time" step="300"/.test(html), "поля времени с шагом 5 минут");
check(/id="saSkip"/.test(html) && html.includes(">Пропустить<"), "кнопка «Пропустить»");
check(html.indexOf('src="amend.js"') < html.indexOf('src="sleepask.js"') && html.indexOf('src="sleepask.js"') < html.indexOf('src="widget.js"'), "sleepask.js — после amend.js, до widget.js");
check((widget.match(/afterTyping\(\(\) => \{ lpOpen\(r\); sleepAskMount\(r\); \}\)/g) ?? []).length === 2, "вопрос ставится, когда облачко допечатано (оба пути ответа)");
check(widget.includes("sleepAskMount(null);"), "новое облачко сбрасывает вопрос");
check(/sleepAskHide\(\);[^\n]*\n\s*amendHide\(\);/.test(widget), "закрытое облачко отпускает вопрос");
check((widget.match(/sleepAskHeld\(\)/g) ?? []).length >= 3, "пока вопрос правят — облачко держится");
check(src.includes('maid.api("POST", "/api/sleep", { day: run.ask.day, bed, wake, note: run.ask.note ?? "" })'), "запись — POST /api/sleep без модели, прежний текст — заметкой");
check(src.includes("if (r.panel) lpOpen({ panel: r.panel })"), "после записи — панель заново (полосы ночей)");
check(/\.sleep-ask\.hidden \{ display: none; \}/.test(css) && /\.bubble\.typing \.sleep-ask/.test(css), "стили: скрыт и не мешает печати");
check(!/style=/.test(html.slice(html.indexOf('id="sleepAsk"'), html.indexOf("</form>", html.indexOf('id="sleepAsk"')))), "без style= (CSP)");

console.log(bad ? `# fail ${bad} of ${n}` : `# pass ${n}`);
process.exit(bad ? 1 : 0);
