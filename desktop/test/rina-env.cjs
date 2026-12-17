// Набор Рины для тестов, которые гоняют куски виджета в vm (не тест сам по себе): rina-default.js + rinaset.js одним
// куском — как в widget.html до lines.js. RINA_DEFAULT кладётся в глобальную область контекста (в окне это window).
// vm.runInContext(rinaSrc, ctx) — до lines.js, widget.js и всего, что зовёт reactEv / rinaPose.
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..", "renderer");
const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");
const rinaSrc = read("rina-default.js").replace(/^window.RINA_DEFAULT =/m, "globalThis.RINA_DEFAULT =") + "\n;\n" + read("rinaset.js") + "\n;\n";
const reminderSrc = [read("wordfx.js"), read("bubblefx.js"), rinaSrc, read("lines.js")].join("\n;\n");
module.exports = { rinaSrc, reminderSrc };
