// Громкость звуков виджета и [Тест] (01.12.2026): весь синтез идёт через общий узел sfxOut() (course.js), звуки-файлы берут
// sfxLevel(); новая громкость — сразу (applyCfg → sfxApply), и на уже звучащие. [Тест] с сайта (канал sound-test, widget.js
// soundTest) по очереди играет разные звуки; при «Звуки выключены» молчит; новое нажатие обрывает прежний круг.
// Запуск: node desktop/test/widget-volume.test.cjs
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const root = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const R = "desktop/renderer";
const course = read(`${R}/course.js`), mood = read(`${R}/moodsound.js`), widget = widgetSrc();
const main = read("desktop/src/main.js"), preload = read("desktop/src/preload.js"), app = read("desktop/src/preload-app.js");

// --- 1. ни один звук не идёт мимо громкости ---
for (const f of fs.readdirSync(path.join(root, R)).filter((f) => f.endsWith(".js"))) {
  const src = read(`${R}/${f}`).replace(/\/\/.*$/gm, "");
  const hits = (src.match(/\.destination\b/g) ?? []).length;
  check(hits === (f === "course.js" ? 1 : 0), `${f}: звук в actx.destination мимо sfxOut (${hits})`);
}

// --- 2. узел громкости: фальшивый WebAudio, все узлы помнят, куда подключены ---
class Node_ {
  constructor(ctx, kind) { this.context = ctx; this.kind = kind; this.to = []; const p = () => ({ value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {} }); this.gain = p(); this.frequency = p(); this.Q = p(); ctx.nodes.push(this); }
  connect(x) { this.to.push(x); return x; }
  start() { this.context.started.push(this); } stop() {}
}
function FakeCtx() {
  this.nodes = []; this.started = []; this.currentTime = 0; this.sampleRate = 8000; this.destination = { kind: "dest" };
  this.createGain = () => new Node_(this, "gain"); this.createOscillator = () => new Node_(this, "osc");
  this.createBiquadFilter = () => new Node_(this, "filter"); this.createBufferSource = () => new Node_(this, "src");
  this.createBuffer = (_c, len) => ({ getChannelData: () => new Float32Array(len) });
  made++;
}
let made = 0;
const timers = [];
const ctx = vm.createContext({ cfg: { mute: false, volume: 100, popSound: "bubble" }, Math, Number, Date, Float32Array,
  AudioContext: FakeCtx, setTimeout: (f, ms = 0) => timers.push({ f, ms }), localStorage: { getItem: () => null } });
const courseHead = course.slice(0, course.indexOf("// --- данные ---"));
vm.runInContext(courseHead + "\n" + mood + "\nthis.api = { sfxLevel, sfxOut, sfxApply, popTone, bubbleSound, get actx() { return actx; } };", ctx);
const a = ctx.api;
const sounds = vm.runInContext("MOOD_SOUNDS", ctx);
for (const [n, original] of [["clipboard-3", "excited"], ["deadpan-2", "deadpan"], ["flower-3", "happy"]]) {
  check(typeof sounds[n] === "function" && sounds[n] === sounds[original], n + " — тот же звук, что у " + original);
}
for (const n of ["idle-1", "polish", "clean-2", "clean-3", "fan-1", "flower-1"]) check(!sounds[n], n + " — без звука");
// Дошёл ли узел до громкости: идём по подключениям до узла sfxOut.
const reaches = (node, target, seen = new Set()) => node === target || (!seen.has(node) && (seen.add(node), (node.to ?? []).some((x) => reaches(x, target, seen))));
ctx.cfg.volume = 100;
check(a.sfxLevel() === 1, "100 % — как было до настройки");
for (const [v, want] of [[0, 0], [50, 0.25], [150, 2.25], [999, 2.25], [-3, 0], [undefined, 0.25]]) {
  ctx.cfg.volume = v;
  check(a.sfxLevel() === want, `громкость ${v} → ${a.sfxLevel()}, ждали ${want}`);
}
ctx.cfg.volume = 40;
a.popTone(3);
const master = a.sfxOut();
check(made === 1, "один AudioContext на всё окно");
check(master.to[0] === a.actx.destination, "узел громкости идёт в динамики");
check(Math.abs(master.gain.value - 0.16) < 1e-9, `громкость 40 % → 0.16, а ${master.gain.value}`);
const sources = () => a.actx.started.filter((s) => s.kind === "osc" || s.kind === "src");
check(sources().length > 0 && sources().every((s) => reaches(s, master)), "отметка (popTone) — через громкость");
a.actx.started.length = 0;
a.bubbleSound();
check(sources().length > 0 && sources().every((s) => reaches(s, master)), "звук облачка — через громкость");
ctx.cfg.volume = 120;
a.sfxApply();
check(Math.abs(master.gain.value - 1.44) < 1e-9, "новая громкость — сразу, на тот же узел");
ctx.cfg.mute = true;
a.actx.started.length = 0;
a.popTone(1);
a.bubbleSound();
check(a.actx.started.length === 0, "звуки выключены — тишина");
ctx.cfg.mute = false;

// --- 3. звуки-файлы и настройка ---
check(/a\.volume = Math\.min\(1, 0\.45 \* sfxLevel\(\)\);/.test(widget), "play(): громкость файла — 0.45 × sfxLevel, не выше 1");
check(/volume: Number\.isInteger\(w\.volume\) && w\.volume >= 0 && w\.volume <= 150 \? w\.volume : 50/.test(widget) && /fx: "normal", volume: 50 \};/.test(widget), "loadCfg: громкость 0…150, иначе и по умолчанию 50");
check(/xpApplyCfg\(\);\n  sfxApply\(\);/.test(widget), "applyCfg применяет громкость сразу");
check(/volume: \(v\) => Number\.isInteger\(v\) && v >= 0 && v <= 150/.test(main), "main.js принимает громкость 0…150");
check(/"sound-test"\]\.includes\(channel\)/.test(preload), "канал sound-test открыт виджету");
check(/soundTest: \(\) => ipcRenderer\.invoke\("app:widget-sound-test"\)/.test(app), "сайт может попросить [Тест]");
check(/maid\.on\("sound-test", async \(\) => \{ await loadCfg\(\); soundTest\(\); \}\);/.test(widget), "перед кругом — свежие настройки");

// --- 4. [Тест]: круг разных звуков по очереди ---
const block = widget.slice(widget.indexOf("const SOUND_TEST_GAP"), widget.indexOf("\n}\n", widget.indexOf("function soundTest(")) + 3);
const played = [];
const tctx = vm.createContext({ cfg: { mute: false, popSound: "chime" }, actx: null, AudioContext: FakeCtx, setTimeout: (f, ms = 0) => timers.push({ f, ms }),
  play: (x) => played.push(`file:${x}`), popTone: (s) => played.push(`pop:${s}`), typeBlip: () => played.push("blip"), xpChime: () => played.push("xp"),
  bubbleTone: (_c, _d, k) => played.push(`bubble:${k}`), sfxOut: () => ({}), MOOD_SOUNDS: { happy: () => played.push("mood:happy") }, MoodSynth: function () {} });
vm.runInContext(block + "\nthis.api = { soundTest, SOUND_TEST };", tctx);
const flush = () => { while (timers.length) { timers.sort((x, y) => x.ms - y.ms); timers.shift().f(); } };
timers.length = 0;
const names = tctx.api.soundTest();
check(names.length >= 8, `звуков в круге мало: ${names.length}`);
check(timers.length === names.length && new Set(timers.map((t) => t.ms)).size === names.length, "звуки — по очереди, не разом");
flush();
for (const want of ["bubble:chime", "blip", "pop:4", "file:ding", "file:oops", "file:hey", "file:send", "mood:happy", "xp"]) check(played.includes(want), `в круге нет ${want}`);
check(played.indexOf("file:ding") < played.indexOf("file:oops"), "по порядку");
played.length = 0;
tctx.api.soundTest();
const first = timers.length;
tctx.api.soundTest(); // нажали ещё раз — прежний круг молчит
flush();
check(first > 0 && played.filter((x) => x === "file:ding").length === 1, `второй [Тест] обрывает первый: ${played.join(",")}`);
played.length = 0;
tctx.cfg.mute = true;
check(tctx.api.soundTest().length === 0 && timers.length === 0, "звуки выключены — [Тест] молчит");
tctx.cfg.mute = false;
tctx.api.soundTest();
tctx.cfg.mute = true; // выключили посреди круга
flush();
check(played.length === 0, "выключили посреди круга — дальше тишина");

console.log(`${n - bad}/${n} проверок`);
process.exit(bad ? 1 : 0);
