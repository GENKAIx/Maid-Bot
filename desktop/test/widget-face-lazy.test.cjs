// Анимации Рины по требованию (widget.js: MAID_EARLY, faceWarm, faceShow, faceWarmEarly; ревью С-01, 04.12.2026).
// Раньше при запуске виджет читал все 43 анимации (≈99 МБ). Теперь заранее — 6 частых, остальные — когда понадобились;
// новая поза сначала загружается в стороне, а на экране до того стоит прежняя (не мигает пустым кадром); пришла другая поза,
// пока грузилась прежняя, — прежняя на экран уже не встаёт; forget не перебивается позой, что ещё грузилась.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const root = path.join(__dirname, "..");
const widget = widgetSrc();
const block = widget.match(/\nconst MAID_EARLY = [^]*?\nfaceWarmEarly\(\);\n/)?.[0] ?? "";
const moods = widget.match(/\nconst MOODS = \[[^]*?\];/)?.[0] ?? "";
const show = widget.match(/\nfunction showMood\(n\) \{[^]*?\n\}/)?.[0] ?? "";
const forget = widget.match(/\nfunction forgetFlash\(\) \{[^]*?\n  const face = \$\("#face"\);\n[^\n]*\n[^\n]*\n/)?.[0] ?? "";
check(block && moods && show && forget, "в widget.js нет блока загрузки поз, MOODS, showMood или начала forgetFlash");
check(!/for \(const n of MOODS\) new Image\(\)/.test(widget), "все анимации больше не грузятся при запуске");

(async () => {
  const made = []; // адреса, которые начали грузиться
  const pending = new Map(); // адрес → отпустить decode
  const face = { src: "../assets/maid/idle.webp" };
  const ctx = {
    Map, Set, Promise, console,
    Image: class {
      set src(v) { this._src = v; made.push(v); }
      get src() { return this._src; }
      decode() { return new Promise((ok, no) => pending.set(this._src, { ok, no })); }
    },
    maidSrc: (x) => `../assets/maid/${x}.webp`,
    maidSrcFresh: (x) => `../assets/maid/${x}.webp?1`,
    $: (s) => (s === "#face" ? face : null),
    albumSee() {}, clearTimeout() {}, maid: {}, memFlashPrep: null,
    mood: "", forgetTimer: 0, zapTimer: 0,
  };
  vm.createContext(ctx);
  vm.runInContext(`${moods.replace("const MOODS", "var MOODS")}\n${block}\n${show}\n${forget}}\n
    this.api = { faceShow, faceWarm, faceWarmEarly, showMood, forgetFlash, MAID_EARLY, FACE_KEEP, faceCache, want: () => faceWant };`, ctx);
  const A = ctx.api;
  const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
  const done = async (name, fail = false) => { const p = pending.get(ctx.maidSrc(name)); if (p) fail ? p.no(new Error("битая")) : p.ok(); await flush(); };

  // 1. Запуск — только частые позы.
  check(made.length === 6 && made.length === A.MAID_EARLY.length, `при запуске грузится ${made.length} поз, а не 43`);
  check(["idle", "think", "sleep", "happy", "done", "offline"].every((x) => made.includes(ctx.maidSrc(x))), `частые: ${made}`);
  for (const x of A.MAID_EARLY) await done(x);

  // 2. Частая (уже загружена) — встаёт сразу.
  A.showMood("happy");
  check(face.src === ctx.maidSrc("happy"), "загруженная поза — сразу");

  // 3. Редкая — сначала грузится, на экране прежняя; загрузилась — встала.
  A.showMood("tea");
  check(made.includes(ctx.maidSrc("tea")), "редкая поза начала грузиться в момент, когда понадобилась");
  check(face.src === ctx.maidSrc("happy"), "пока грузится — на экране прежняя, а не пустая картинка");
  await done("tea");
  check(face.src === ctx.maidSrc("tea"), "загрузилась — встала");
  const k = made.length;
  A.showMood("idle");
  A.showMood("tea");
  check(face.src === ctx.maidSrc("tea") && made.length === k, "второй показ — из памяти, без новой загрузки");

  // 4. Пока грузилась одна, пришла другая (загруженная) — грузившаяся потом не перебивает.
  A.showMood("bow");
  A.showMood("idle");
  check(face.src === ctx.maidSrc("idle"), "реакция кончилась раньше загрузки — основа сразу");
  await done("bow");
  check(face.src === ctx.maidSrc("idle"), "загрузилась опоздавшая — на экран не встаёт");

  // 5. Две редкие подряд: встаёт последняя, даже если первая загрузилась позже.
  A.showMood("shy");
  A.showMood("pout");
  await done("pout");
  check(face.src === ctx.maidSrc("pout"), "последняя встала");
  await done("shy");
  check(face.src === ctx.maidSrc("pout"), "первая, загрузившись позже, не перебила");

  // 6. Битая картинка — как раньше: ставится как есть, ничего не виснет.
  A.showMood("wrench");
  await done("wrench", true);
  check(face.src === ctx.maidSrc("wrench"), "не декодировалась — всё равно ставится (как было до ленивой загрузки)");

  // 7. forget посреди загрузки: поза, что грузилась, его не перебивает.
  A.showMood("tea");
  A.showMood("salute");
  A.forgetFlash();
  check(face.src === ctx.maidSrcFresh("forget"), "forget — сразу");
  await done("salute");
  check(face.src === ctx.maidSrcFresh("forget"), "загрузившаяся после forget поза его не перебила");

  // Сцена чаепития, как и forget, запускается заново и не копит одноразовые адреса в кэше.
  let serial = 0;
  ctx.maidSrcFresh = (x) => ctx.maidSrc(x) + "?" + ++serial;
  ctx.moodUntil = Date.now() + 15000;
  A.showMood("clean-2");
  A.showMood("polish");
  await done("clean-2");
  check(face.src === ctx.maidSrc("polish") + "?1", "предыдущая загрузка не перебила чаепитие");
  A.showMood("idle");
  A.showMood("polish");
  check(face.src === ctx.maidSrc("polish") + "?2", "следующий показ начинается с первого кадра");
  check(![...A.faceCache.keys()].some((k) => k.includes("polish")), "одноразовые адреса остались в кэше");

  // 8. Память: частые плюс FACE_KEEP последних, не больше.
  for (const x of ["clean", "streak", "bow", "smitten", "giggle", "refuse", "smug", "gasp", "excited", "list", "present", "letter", "analysis", "deadpan", "facepalm"]) {
    A.faceShow(ctx.maidSrc(x));
    await done(x);
  }
  check(A.faceCache.size <= A.FACE_KEEP + A.MAID_EARLY.length, `в памяти ${A.faceCache.size} поз`);
  check(A.MAID_EARLY.every((x) => A.faceCache.has(ctx.maidSrc(x))), "частые из памяти не выпадают");
  check(A.faceCache.has(ctx.maidSrc("facepalm")) && !A.faceCache.has(ctx.maidSrc("tea")), "выпадает самая давняя, последняя остаётся");

  // 9. Новый набор цветов (maidlook.js lookSwap → faceWarmEarly(старые адреса)): старые адреса уходят из памяти.
  const old = ctx.maidSrc("facepalm");
  A.faceWarmEarly([old]);
  check(!A.faceCache.has(old), "старый адрес набора выкинут");

  console.log(bad ? `widget-face-lazy: ${bad} из ${n} не прошли` : `widget-face-lazy: ${n} из ${n}`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL тест оборвался:", e); process.exit(1); });
