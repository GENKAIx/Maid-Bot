// Вариант В. У дела без времени своя строка без прочерка и лишней колонки.
const fs = require("fs");
const path = require("path");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const js = widgetSrc();
const css = fs.readFileSync(path.join(__dirname, "..", "renderer", "style.css"), "utf8");

const loose = js.match(/const looseRows = \[[^]*?\n  \];/)?.[0];
check(loose && !/nx-t"|—/.test(loose), "у дела без времени осталась колонка часа или прочерк");
check(/\.w \.next \.nx-loose \{ grid-template-columns: 20px minmax\(0, 1fr\);/.test(css) && !/\.nx-t\.none/.test(css), "строка дела без времени должна содержать точку и название");
console.log(`${n - bad}/${n} проверок`);
if (bad) process.exit(1);
