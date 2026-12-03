// «Сделать привычкой?» (03.12.2026, владелец): задали повтор плану без часа — горничная спрашивает кнопками; «Сделать
// привычкой» — POST /api/events/:id/habit, старая кнопка после смены повтора в другом месте (409) ничего не ломает.
const fs = require("fs");
const path = require("path");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const clock = fs.readFileSync(path.join(__dirname, "..", "renderer", "clock.js"), "utf8").replace(/\r\n/g, "\n");

check(/const offer = r\.habitOffer\s*\? \[\{ text: "Сделать привычкой", run: \(\) => planToHabit\(e\) \}, \{ text: "Оставить планом"/.test(clock), "нет кнопок «Сделать привычкой» / «Оставить планом»");
check(/Без часа это почти привычка — сделать привычкой\?/.test(clock) && /buttons: offer/.test(clock), "горничная не спрашивает");
const fn = clock.match(/\nasync function planToHabit\(e\) \{[^]*?\n\}\n/)?.[0] ?? "";
check(/maid\.api\("POST", `\/api\/events\/\$\{e\.id\}\/habit`, \{\}\)/.test(fn), "кнопка не зовёт /api/events/:id/habit");
check(/maid\.changed\(\)/.test(fn) && /await load\(\)/.test(fn), "после привычки виджет не перечитывает данные");
check(/409\|не повторяется/.test(fn) && /retry: \/409\|404\/\.test\(msg\) \? null/.test(fn), "старая кнопка (409) предлагает «Повторить»");

console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
