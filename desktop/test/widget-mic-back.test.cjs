// Кнопка микрофона после голосового (widget.js: toggleMic, syncSend) без Electron и браузера.
// 18.11.2026: после отправки записи справа оставалась «отправить», а микрофон пропадал до первой набранной буквы:
// micUi(false) звал syncSend, пока запись ещё шла (Voice.on), — «ready» оставался. Теперь после Voice.stop кнопка
// пересчитывается ещё раз.
const { micPage } = require("./helpers/widget-mic.cjs");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const widget = widgetSrc();
const fn = (name) => widget.match(new RegExp(`\\n(async )?function ${name}\\([^]*?\\n\\}\\r?\\n`))?.[0] ?? "";
for (const f of ["toggleMic", "syncSend", "micUi"]) check(fn(f), `в widget.js нет ${f}`);

let rec = false;
const ctx = micPage({
  Voice: {
    get on() { return rec; },
    start: async () => { rec = true; },
    stop: async () => { rec = false; return { audio: "AAAA", mime: "audio/webm" }; },
    clock: () => "0:01", wave() {}, seconds: 0, hushed: false,
  },
});
const cls = ctx.chatBox.classList;
(async () => {
  try {
    await ctx.toggleMic();
    check(cls.contains("recording") && cls.contains("ready"), "идёт запись — справа «отправить»");
    await ctx.toggleMic();
    check(!cls.contains("recording"), "запись остановлена");
    check(!cls.contains("ready"), "строка пустая — справа снова микрофон");
  } catch (e) {
    n++; bad++;
    console.log("FAIL", e.message);
  }
  console.log(`${n - bad}/${n} проверок`);
  if (bad) process.exit(1);
})();
