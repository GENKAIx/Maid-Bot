// Текст виджета для тестов, что ищут функцию или строку «в коде виджета» (К-01, К-03). Раньше тесты читали один widget.js —
// теперь его разделы переезжают в свои файлы (state.js, sound.js, nap.js…), и тест не должен зависеть от того, в каком
// файле функция.
//  - widgetSrc() — бывший widget.js: он сам и вынесенные из него файлы (WIDGET_PARTS), склеенные по порядку widget.html.
//    Текст тот же, что был в одном файле, — проверки «нет такого-то» и «зовётся ровно раз» считают так же, как раньше.
//  - widgetAll() — все скрипты widget.html по порядку загрузки.
//  - widgetScripts() — имена файлов страницы по порядку загрузки (кому исполнять в vm).
// Вынесли из widget.js новый раздел — допишите файл в WIDGET_PARTS.
const fs = require("fs");
const path = require("path");

const RENDERER = path.join(__dirname, "..", "..", "renderer");
const WIDGET_PARTS = ["state.js", "habitgroup.js", "sound.js", "nap.js", "habitmark.js", "propose.js", "chat.js", "mic.js", "rowleave.js", "load.js", "notices.js", "failq.js", "bubbleview.js", "rowfx.js", "mini.js", "fold.js", "beside.js", "settings.js", "drag.js", "taskdrag.js", "bubble.js", "panel.js", "widget.js", "groupask.js"];

/** Скрипты страницы renderer/<page> по порядку загрузки (свои файлы, без внешних адресов). */
function widgetScripts(page = "widget.html") {
  const html = fs.readFileSync(path.join(RENDERER, page), "utf8");
  return [...html.matchAll(/<script\s+src="([^"]+)"/g)].map((m) => m[1]).filter((f) => !/^https?:/.test(f));
}

const read = (f) => fs.readFileSync(path.join(RENDERER, f), "utf8");
const memo = {};

/** Бывший widget.js: его части по порядку widget.html. */
function widgetSrc() {
  if (memo.parts) return memo.parts;
  const order = widgetScripts();
  const missing = WIDGET_PARTS.filter((f) => !order.includes(f));
  if (missing.length) throw new Error(`widget-src: нет в widget.html: ${missing.join(", ")}`);
  return (memo.parts = order.filter((f) => WIDGET_PARTS.includes(f)).map(read).join("\n"));
}

/** Все скрипты widget.html по порядку загрузки. */
function widgetAll() {
  return (memo.all ??= widgetScripts().map(read).join("\n"));
}

module.exports = { RENDERER, WIDGET_PARTS, widgetScripts, widgetSrc, widgetAll };
