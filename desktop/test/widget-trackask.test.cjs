// Вопрос «Считать время за компьютером?» в облачке виджета (desktop/renderer/trackask.js; решение 62, 04.12.2026, ревью Б-05)
// без Electron: правила (выше черты «облачко»), поведение облачка на подставных окне и main, подключение в widget.html, widget.js,
// tour.js, preload.js и main.js. Что main делает с ответом (считает, пишет на диск) — test/stress/consent.test.cjs.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const eq = (a, b, m) => check(JSON.stringify(a) === JSON.stringify(b), `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
const dir = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");
const src = read("renderer/trackask.js"), widget = widgetSrc(), html = read("renderer/widget.html");
const tour = read("renderer/tour.js"), preload = read("src/preload.js"), main = read("src/main.js");
const MARK = "// --- облачко ---";
check(src.includes(MARK), "в trackask.js нет черты «// --- облачко ---»");

// --- правила ---
const rules = {};
vm.createContext(rules);
vm.runInContext(`${src.slice(0, src.indexOf(MARK))}\nthis.text = trackAskText; this.done = trackAskDoneText; this.ready = trackAskReady;`, rules);
for (const ty of [true, false]) {
  const t = rules.text(ty);
  check(t.includes(ty ? "ты проводишь" : "вы проводите"), `обращение по характеру (${ty ? "ты" : "вы"}): ${t}`);
  for (const part of ["названия программ", "значки", "минуты в них по часам дня", "время простоя", "итог дня, его пишет ИИ-сервис", "Заголовки окон и файлы не уходят", "Выключить можно в настройках программы"]) check(t.includes(part), `в вопросе нет «${part}»`);
  check(!/ — /.test(t), `в реплике тире-вставка: ${t}`);
  for (const [answer, r] of [["yes", { enabled: true }], ["no", { enabled: false }], ["no", { enabled: false, saveError: "x" }], ["no", { enabled: true, stale: true }]]) {
    check(!/ — /.test(rules.done(answer, r, ty)), `после ответа — тире-вставка: ${rules.done(answer, r, ty)}`);
  }
}
eq(rules.done("yes", { enabled: true }, true), "Хорошо, считаю.", "«Да»");
eq(rules.done("no", { enabled: false }, false), "Хорошо, не считаю. Если передумаете, включите в настройках программы.", "«Нет» на «вы»");
check(/спрошу снова/.test(rules.done("yes", { enabled: true, saveError: "x" }, true)), "на диск не записалось — так и говорит, не «запомнила»");
check(/уже считается/.test(rules.done("no", { enabled: true, stale: true }, true)), "включили в настройках раньше — говорит как есть");
const st = { data: {}, stale: false, online: true, napping: false, touring: false, bubbleFree: true, now: 10, notBefore: 0 };
check(rules.ready(st), "всё спокойно — можно спрашивать");
for (const [k, v] of [["data", null], ["stale", true], ["online", false], ["napping", true], ["touring", true], ["bubbleFree", false], ["notBefore", 11]]) {
  check(!rules.ready({ ...st, [k]: v }), `нельзя спрашивать при ${k}=${v}`);
}

// --- облачко на подставных окне и main ---
function stand(settings) {
  const bubble = { classList: { hidden: true, contains: (c) => c === "hidden" && bubble.classList.hidden, add() {}, remove() {} }, dataset: {} };
  const capture = [];
  const said = [], answers = [];
  let observe = null;
  const ctx = {
    data: null, loadFail: "", online: true, napping: false, touring: false, settingsCalls: 0,
    $: (sel) => (sel === "#bubble" ? bubble : { addEventListener: (type, fn, cap) => capture.push({ type, fn, cap }) }),
    obTy: () => true,
    rinaMood: () => "listen",
    say: (text, opts = {}) => { said.push({ text, opts }); bubble.classList.hidden = false; delete bubble.dataset.trackask; },
    maid: {
      settings: async () => { ctx.settingsCalls++; return typeof settings === "function" ? settings() : settings; },
      trackConsent: async (a) => (answers.push(a), { consent: a, enabled: a === "yes" }),
    },
    MutationObserver: class { constructor(fn) { observe = fn; } observe() {} },
    setInterval: () => 0,
  };
  vm.createContext(ctx);
  vm.runInContext(`${src}\nthis.tick = trackAskTick; this.busy = trackAskBusy; this.state = () => trackAskState; this.tries = () => trackAskTries; this.wake = () => { trackAskNotBefore = 0; };`, ctx);
  const hide = () => { bubble.classList.hidden = true; observe(); };
  /** Щелчок по кнопке облачка, как в widget.js: кнопка с run — облачко прячется, потом run(). */
  const press = (text) => { const b = said.at(-1).opts.buttons.find((x) => x.text === text); bubble.classList.hidden = true; const p = b.run(); observe(); return p; };
  const close = () => { const target = { closest: (s) => (s === '[data-i="close"]' ? {} : null) }; for (const c of capture) if (c.cap) c.fn({ target }); hide(); };
  return { ctx, bubble, said, answers, hide, press, close, capture };
}
const flush = () => new Promise((r) => setImmediate(r));

(async () => {
  // До входа (данных нет) — не спрашивает и настроек не читает; экскурсия ждёт.
  let s = stand({ trackAsk: true });
  await s.ctx.tick();
  eq(s.said.length, 0, "до данных — молчит");
  eq(s.ctx.settingsCalls, 0, "до данных настройки не читает");
  check(s.ctx.busy(), "экскурсия ждёт, пока не ясно");
  // Новая установка: данные пришли — вопрос с двумя кнопками, облачко помечено.
  s.ctx.data = { persona: "kind" };
  await s.ctx.tick();
  eq(s.said.length, 1, "спросила");
  check(s.said[0].text.startsWith("Считать, сколько времени ты проводишь"), `вопрос: ${s.said[0].text}`);
  eq(s.said[0].opts.buttons.map((b) => b.text), ["Да, считать", "Нет"], "кнопки");
  eq([s.said[0].opts.ms, s.said[0].opts.label], [0, "Вопрос"], "висит до ответа, метка «Вопрос»");
  eq(s.bubble.dataset.trackask, "1", "пометка вопроса на облачке");
  check(s.ctx.busy(), "пока вопрос висит — экскурсия ждёт");
  await s.press("Да, считать");
  await flush();
  eq(s.answers, ["yes"], "ответ — в main");
  eq(s.said.at(-1).text, "Хорошо, считаю.", "подтверждение");
  eq(s.ctx.state(), "done", "ответили");
  check(!s.ctx.busy(), "экскурсия может начинаться");
  await s.ctx.tick();
  eq(s.said.length, 2, "больше не спрашивает");

  // «Нет».
  s = stand({ trackAsk: true });
  s.ctx.data = {};
  await s.ctx.tick();
  await s.press("Нет");
  await flush();
  eq(s.answers, ["no"], "«Нет» — в main");
  check(/^Хорошо, не считаю\./.test(s.said.at(-1).text), "подтверждение «Нет»");

  // ✕ — тоже «Нет» (запоминается, больше не спрашивает).
  s = stand({ trackAsk: true });
  s.ctx.data = {};
  await s.ctx.tick();
  check(s.capture.some((c) => c.type === "click" && c.cap), "✕ ловится до самой кнопки");
  s.close();
  await flush();
  eq(s.answers, ["no"], "✕ — «Нет»");
  eq(s.ctx.state(), "done", "после ✕ не спрашивает");

  // Облачко сменило другое (не ответ): ещё раз через минуту, за запуск не больше двух раз.
  s = stand({ trackAsk: true });
  s.ctx.data = {};
  await s.ctx.tick();
  s.ctx.say("Напоминание: пора к врачу"); // другое облачко — say снимает пометку
  s.hide();
  eq(s.answers, [], "смена облачка — не ответ");
  eq(s.ctx.state(), "wait", "спросит ещё");
  await s.ctx.tick();
  eq(s.said.filter((x) => x.opts.buttons).length, 1, "не сразу — через минуту");
  s.ctx.wake();
  await s.ctx.tick();
  eq(s.said.filter((x) => x.opts.buttons).length, 2, "спросила второй раз");
  s.hide(); // убрали щелчком по горничной
  eq(s.ctx.state(), "done", "второй раз без ответа — до следующего запуска");
  check(!s.ctx.busy(), "экскурсия больше не ждёт");

  // У того, кто стоял до вопроса (или уже ответил), — main говорит «не спрашивай»: тишина, экскурсия не ждёт.
  s = stand({ trackAsk: false });
  s.ctx.data = {};
  await s.ctx.tick();
  eq(s.said.length, 0, "не спрашивает");
  check(!s.ctx.busy(), "экскурсия не ждёт");

  // Включили учёт в окне настроек, пока ждали удобной минуты, — перед вопросом настройки читаются заново: не спрашивает.
  let ask = true;
  s = stand(() => ({ trackAsk: ask }));
  s.ctx.data = {};
  s.ctx.napping = true;
  await s.ctx.tick();
  eq([s.said.length, s.ctx.state()], [0, "wait"], "спит — ждёт");
  ask = false;
  s.ctx.napping = false;
  await s.ctx.tick();
  eq([s.said.length, s.ctx.state()], [0, "done"], "ответ уже есть — не спрашивает");

  // Подключение.
  const scripts = [...html.matchAll(/<script\s+src="([^"]+)"/g)].map((m) => m[1]);
  check(scripts.indexOf("widget.js") < scripts.indexOf("trackask.js") && scripts.indexOf("trackask.js") < scripts.indexOf("tour.js"), `trackask.js — после widget.js, до tour.js: ${scripts.join(", ")}`);
  check(/delete b\.dataset\.quip;\r?\n\s*delete b\.dataset\.trackask;/.test(widget), "say снимает пометку вопроса (смена облачка — не ответ)");
  check(/typeof trackAskBusy === "function" && trackAskBusy\(\)\) return setTimeout\(waitTour, 3000\)/.test(tour), "экскурсия ждёт вопроса");
  check(/trackConsent: \(answer\) => ipcRenderer\.invoke\("tracker:consent", answer\)/.test(preload), "мост trackConsent");
  check(/ipcMain\.handle\("tracker:consent"/.test(main) && /trackAsk: trackAskNow\(\)/.test(main), "main: ответ и признак trackAsk");
  check(/tracker: \{ enabled: false, consent: "ask"/.test(main), "новая установка — учёт выключен до ответа");

  console.log(bad ? `# fail ${bad} of ${n}` : `# pass ${n}`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL", e); process.exit(1); });
