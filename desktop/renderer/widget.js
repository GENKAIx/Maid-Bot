// Горничная на ПК: фигурка в углу (дышит, моргает, думает, спит ночью), облачко с уведомлениями и ответами,
// над ней — сворачиваемая панель: часы, ближайший план, привычки, задачи, скоро. Отпущена — клики проходят сквозь окно,
// кроме самой фигурки и облачка (main.js включает мышь, пока курсор над ними).

let data = null;
let grabbed = false;
let collapsed = false;
/** Идёт экскурсия (tour.js): облачко — её, прочие реплики молчат. */
let touring = false;
let lastNotice = 0;
let state = "idle"; // idle | think | sleep
// Настройки виджета (main.js → settings.widget): что показывать на панели и где стоит горничная.
// Циферблат планов (Часы 12/24) пока выключен: код в clock.js остаётся, в настройках его нет, сохранённый выбор показывается списком.
const CLOCK_DIAL = false;
const dialOff = (v) => (!CLOCK_DIAL && (v === "12" || v === "24") ? "list" : v);
// Настройка «Дальние задачи» (cfg.laterTasks): «hide» — скрывать до срока (по умолчанию), «show» — все задачи в списке.
// Задача со сроком дальше TASK_WAKE дней «спит»: в списке её нет совсем, она стоит только на своём дне в панели планов.
// За TASK_WAKE дней до срока она просыпается: всплывает в списке с золотым бликом и «⏰ через 7 дней», горничная напоминает.
// Кто спал в прошлый раз — в localStorage («maid.sleeping»), так пробуждение видно и после перезапуска.
const TASK_WAKE = 7;
const WAKE_SHOW = 6000; // сколько держится анимация проснувшейся задачи
const wokeAt = new Map(); // id задачи → когда проснулась
let wakeTimer = 0;
const asleep = (t) => cfg.laterTasks === "hide" && Boolean(t.due_date) && daysFrom(data.day, t.due_date) > TASK_WAKE;
const wokeFresh = (t) => Date.now() - (wokeAt.get(t.id) ?? 0) < WAKE_SHOW;
function dueWhen(day) {
  const n = daysFrom(data.day, day);
  return n <= 0 ? "сегодня" : n === 1 ? "завтра" : `через ${n} ${plural(n, "день", "дня", "дней")}`;
}
// Срок задачи справа в строке: «вчера», «сегодня», «завтра», день недели в пределах недели, дальше — «12 нояб».
// Просроченное — красным (и такие задачи стоят в списке первыми).
const MONTH_SHORT = ["янв", "февр", "марта", "апр", "мая", "июня", "июля", "авг", "сент", "окт", "нояб", "дек"];
const overdue = (t) => Boolean(t.due_date) && daysFrom(data.day, t.due_date) < 0;
// Порядок задач: просроченные (самые старые сверху), только что проснувшиеся, со сроком сегодня — дальше новые сверху (id растёт
// с записью): записанное в чате или Telegram сразу видно, а не уходит в конец под обрезку «Сколько задач».
// Свой порядок (перетащили строку, pos с сервера) главнее: расставленные — по pos ниже нерасставленных (новых), те — как выше.
function taskOrder(a, b) {
  const pa = a.pos ?? null, pb = b.pos ?? null;
  if (pa !== null || pb !== null) return pa === null ? -1 : pb === null ? 1 : pa - pb || b.id - a.id;
  return +overdue(b) - +overdue(a) || (overdue(a) ? a.due_date.localeCompare(b.due_date) : 0)
    || +wokeFresh(b) - +wokeFresh(a)
    || +(b.due_date === data.day) - +(a.due_date === data.day)
    || b.id - a.id;
}
// Сколько задач в списке — настройка «Сколько задач видно» (cfg.taskCount, по умолчанию 100); больше — кнопка «Ещё» в конце
// списка, каждое нажатие показывает ещё TASKS_STEP (до перезапуска виджета).
const TASKS_STEP = 100;
let tasksMore = 0;
function dueTag(t) {
  if (!t.due_date) return "";
  const n = daysFrom(data.day, t.due_date);
  const [, m, d] = t.due_date.split("-").map(Number);
  const text = n === -1 ? "вчера" : n === -2 ? "позавчера" : n === 0 ? "сегодня" : n === 1 ? "завтра"
    : n > 1 && n < 7 ? WD_SHORT[wdOf(t.due_date)] : `${d} ${MONTH_SHORT[m - 1]}`;
  return `<span class="due${n < 0 ? " over" : n === 0 ? " today" : ""}" title="Срок: ${esc(humanDay(t.due_date))}">${esc(text)}</span>`;
}
// Одна запись — дальше решает виджет (решение 57, 03.12.2026): план на ближайшие TASK_WAKE дней, которого нет в ленте сверху
// (без часа или со временем дальше суток), стоит в «Задачах» первыми строками с меткой «завтра 15:00» / «пт». Дальше
// TASK_WAKE дней — нигде, кроме своего дня в панели планов: появится сам за неделю. Повторы (серии) сюда не идут — их каждый
// день было бы видно, — кроме тех, что в ближайшие сутки. inFeed(e) — план уже стоит в ленте сверху; near(e) — до него не
// больше суток. Сюда же — планы суток, не влезшие в ленту («Сколько планов»): иначе их не было бы видно нигде.
// plans — сегодняшние со временем (ещё не прошедшие) и upcoming; только активные с сервера: отмеченное или удалённое
// где-то ещё при следующем опросе уходит само.
function soonPlans(plans, day, inFeed, near = (_e) => false) {
  return (plans ?? []).filter((e) => {
    const n = daysFrom(day, e.date_iso);
    return n >= 0 && n <= TASK_WAKE && (!e.status || e.status === "active") && !inFeed(e)
      && (near(e) || (n >= 1 && !e.repeat && e.series == null));
  });
}
function planTag(e) {
  const n = daysFrom(data.day, e.date_iso);
  const d = n === 0 ? "сегодня" : n === 1 ? "завтра" : WD_SHORT[wdOf(e.date_iso)];
  return `<span class="due" title="План: ${esc(humanDay(e.date_iso))}${e.time ? ` в ${esc(e.time)}` : ""}">${esc(e.time ? `${d} ${e.time}` : d)}</span>`;
}
// План проснулся (решение 57): вчера был дальше TASK_WAKE дней, сегодня встал в «Задачи» — блик, как у задачи, и горничная
// говорит «Уже скоро «…» — через 7 дней» (не «вспомнила»: про план не забывали, просто он близко). Кто спал — в localStorage («maid.planSleeping»), так видно и после перезапуска.
const planWokeAt = new Map(); // id плана → когда проснулся
function notePlanWakes(soon, upcoming) {
  const sleeping = (upcoming ?? []).filter((e) => !e.repeat && e.series == null && daysFrom(data.day, e.date_iso) > TASK_WAKE);
  let was = null;
  try { was = new Set(JSON.parse(localStorage.getItem("maid.planSleeping") ?? "null")); } catch {}
  localStorage.setItem("maid.planSleeping", JSON.stringify(sleeping.map((e) => e.id)));
  const woke = was ? soon.filter((e) => was.has(e.id) && !planWokeAt.has(e.id)) : [];
  if (!woke.length) return;
  for (const e of woke) planWokeAt.set(e.id, Date.now());
  setTimeout(render, WAKE_SHOW + 50);
  popTone(6);
  reactEv("task_woke");
  say(woke.length > 1
    ? `Уже скоро: ${woke.map((e) => `«${e.title}»`).join(", ")} — на этой неделе ⏰`
    : `Уже скоро «${woke[0].title}» — ${dueWhen(woke[0].date_iso)} ⏰`, { ms: 8000 });
}
const planWokeFresh = (e) => Date.now() - (planWokeAt.get(e.id) ?? 0) < WAKE_SHOW;
function noteWakes(awake, later) {
  let was = null;
  try { was = new Set(JSON.parse(localStorage.getItem("maid.sleeping") ?? "null")); } catch {}
  localStorage.setItem("maid.sleeping", JSON.stringify(later.map((t) => t.id)));
  const woke = was ? awake.filter((t) => was.has(t.id) && !wokeAt.has(t.id)) : [];
  if (!woke.length) return;
  for (const t of woke) wokeAt.set(t.id, Date.now());
  clearTimeout(wakeTimer);
  wakeTimer = setTimeout(render, WAKE_SHOW + 50); // блик кончился — строка становится обычной
  popTone(6);
  reactEv("task_woke");
  say(woke.length > 1
    ? `Проснулись задачи: ${woke.map((t) => `«${t.title}»`).join(", ")} — срок уже близко ⏰`
    : `Вспомнила про «${woke[0].title}» — ${dueWhen(woke[0].due_date)} ⏰`, { ms: 8000 });
}
let cfg = { opacity: 0.92, side: "right", size: "m", sections: { next: true, habits: true, tasks: true }, clock: "list", dateLead: "1", doneTasks: "keep", laterTasks: "hide", proposalWait: 12, clashWait: 10, mute: false, typing: "sound", typeSpeed: "normal", accent: "violet", textSize: "m", taskCount: 100, doneHabits: "dim", napAfter: 15, napNight: true, napRecap: true, napFold: true, popSound: "bubble", fx: "normal", volume: 50 };
const MAID_W = { s: 160, m: 196, l: 236 };
// Цвет панели (настройка «Цвет»): акцент (ссылки, выделение) и цвет галочек.
const ACCENTS = { violet: ["#b79cff", "#4fd09a"], blue: ["#8ab8ff", "#5ec8f0"], green: ["#7fd9a8", "#4fd09a"], pink: ["#ff9cc8", "#ff7eb3"], amber: ["#ffc46b", "#f2b84b"] };
const TEXT_ZOOM = { s: 0.9, m: 1, l: 1.12 }; // «Размер текста» — список планов и задач


// --- звуки ---
const SOUNDS = {};
for (const n of ["pop", "ding", "send", "oops", "hey"]) {
  SOUNDS[n] = new Audio(`../assets/sounds/${n}.wav`);
  SOUNDS[n].volume = 0.45;
}
function play(name) {
  const a = SOUNDS[name];
  if (!a || cfg.mute) return;
  fileSoundAt = Date.now(); // звук эмоции рядом промолчит (moodsound.js)
  a.volume = Math.min(1, 0.45 * sfxLevel()); // громкость виджета (course.js sfxLevel); у файла выше 1 не бывает
  a.currentTime = 0;
  a.play().catch(() => {});
}
// [Тест] у «Громкости» на сайте (раздел «Виджет», main.js app:widget-sound-test → канал sound-test): по очереди звуки виджета
// на выбранной громкости. Каждый — своей функцией, как в жизни; облачко не показывается, данные не трогаются. Звуки выключены —
// молчит (сайт это уже сказал). Новое нажатие обрывает прежний круг и начинает сначала.
const SOUND_TEST_GAP = 850;
/** @type {[string, () => any][]} */
const SOUND_TEST = [
  ["облачко", () => bubbleTone(actx ??= new AudioContext(), sfxOut(), cfg.popSound === "chime" ? "chime" : "bubble")],
  ["печать", () => [0, 70, 140, 210].forEach((at) => setTimeout(() => !cfg.mute && typeBlip(640), at))], // «Печатает тихо» — промолчит, как в жизни
  ["отметка", () => popTone(4)],
  ["звоночек", () => play("ding")],
  ["«ой»", () => play("oops")],
  ["«Пора»", () => play("hey")],
  ["отправка", () => play("send")],
  ["радость Рины", () => MOOD_SOUNDS.happy(new MoodSynth(actx ??= new AudioContext(), sfxOut(), actx.currentTime + 0.01))],
  ["опыт", () => xpChime()],
];
let soundTestRun = 0;
function soundTest() {
  const run = ++soundTestRun;
  if (cfg.mute) return [];
  SOUND_TEST.forEach(([, make], i) => setTimeout(() => {
    if (run !== soundTestRun || cfg.mute) return;
    try { make(); } catch { /* нет звука — не беда */ }
  }, i * SOUND_TEST_GAP));
  return SOUND_TEST.map(([name]) => name);
}

const KIND = {
  diary: ["📓", "Дневник"], event: ["📅", "План"], task: ["✅", "Задача"], date: ["🎂", "Дата"], memory: ["🧠", "Память"],
  metric: ["📊", "Показатель"], money: ["💰", "Деньги"], habit: ["🔁", "Привычка"], mark: ["✔", "Отметка"], edit: ["✎", "Правка"],
  trait: ["🛡", "Профиль"], note: ["📝", "Заметка"],
};

// Куда ведёт карточка записи из облачка: раздел приложения (веб-приложение в главном окне).
function sectionOf(c, day = data?.day) {
  if (c.kind === "diary") return /^Здоровье/.test(c.title) ? "/health" : `/diary/${day ?? ""}`.replace(/\/$/, "");
  return { event: "/plans", task: "/plans", date: "/plans", money: "/stats/money", metric: "/health", habit: "/habits", mark: "/habits", trait: "/profile", note: "/notes" }[c.kind] ?? "/";
}

// --- горничная: 43 анимации (assets/maid/<имя>.webp, исходники — «А ПРИКОЛЫ/Маскот/Анимации», «…/Маскот/mascot2», «…/Маскот/3/forget»,
// «…/Маскот/4/ХОРОШИЕ» и «…/Маскот/SEEDANCE» — оттуда по ИЗ_ВИДЕО_В_ВИДЖЕТ.md) ---
// Основа — ждёт / думает / спит / нет связи; на события она на несколько секунд реагирует (react), потом возвращается к основе.
const MOODS = ["idle", "think", "sleep", "happy", "proud", "angry", "sad", "worried", "surprised", "neutral",
  "hello", "listen", "write", "done", "remind", "clean", "tea", "streak", "offline", "bow",
  "smitten", "giggle", "refuse", "smug", "gasp", "excited", "forget",
  "think2", "analysis", "list", "present", "letter", "salute", "thumbsup", "wrench", "deadpan", "facepalm", "pout", "shy", "shh", "bedtime", "blush", "snooze"];
// Анимации — по требованию (ревью С-01, 04.12.2026): раньше при запуске читались все 43 (≈99 МБ с диска), показывается одна.
// Заранее — только частые позы (MAID_EARLY, ≈11 МБ); остальные — когда понадобились: новая поза сначала загружается и
// декодируется в стороне (faceWarm), а на экране до этого стоит прежняя — пустого кадра нет. Загруженные держатся в памяти
// (частые и FACE_KEEP последних) — повторный показ мгновенный. Сами файлы не пересжимаются (решение владельца 63).
const MAID_EARLY = ["idle", "think", "sleep", "happy", "done", "offline"];
const FACE_KEEP = 12;
const faceCache = new Map(); // адрес → { img, done, ready } — порядок вставки = давность показа
let faceWant = ""; // какую позу ждёт #face: пришла другая, пока грузилась прежняя, — прежняя на экран уже не ставится
/** Загрузить и декодировать анимацию в стороне (уже есть — освежить в очереди). */
function faceWarm(src) {
  let c = faceCache.get(src);
  if (c) {
    faceCache.delete(src);
    faceCache.set(src, c);
    return c;
  }
  const img = new Image();
  img.src = src;
  c = { img, done: false, ready: null };
  c.ready = Promise.resolve(img.decode?.()).catch(() => {}).then(() => { c.done = true; }); // битая — как раньше: показать как есть
  faceCache.set(src, c);
  const early = new Set(MAID_EARLY.map((n) => maidSrc(n)));
  for (const k of faceCache.keys()) {
    if (faceCache.size <= FACE_KEEP + early.size) break;
    if (k !== src && !early.has(k)) faceCache.delete(k);
  }
  return c;
}
/** Поставить анимацию на #face: готова — сразу, нет — когда загрузится (до того — прежняя поза). */
function faceShow(src) {
  faceWant = src;
  const c = faceWarm(src);
  if (c.done) { $("#face").src = src; return; }
  c.ready.then(() => { if (faceWant === src) $("#face").src = src; });
}
/** Частые позы — заранее (запуск и новый набор цветов, maidlook.js lookSwap); старые адреса набора — из памяти (gone). */
function faceWarmEarly(gone = []) {
  for (const u of gone) faceCache.delete(u);
  for (const n of MAID_EARLY) faceWarm(maidSrc(n));
}
faceWarmEarly();
// Эмоция ответа сервера → анимация: здесь — какие эмоции знает виджет и их позы «как в коде» (для реестра «Витрины»);
// в работе поза берётся из набора Рины — событие reply_<эмоция> (rinaset.js, rina-default.js), незнакомая эмоция — reply_neutral.
const EMOTION_MOOD = { neutral: "neutral", happy: "happy", proud: "proud", angry: "angry", sad: "sad", worried: "worried",
  surprised: "surprised", thinking: "think", sleepy: "sleep", stern: "refuse", teasing: "smug", awkward: "forget", deadpan: "deadpan" };
let mood = "";
let moodUntil = 0;
let moodTimer = 0;
let moodOfBubble = false; // реакция держится, пока висит облачко, с которым пришла (say → hideBubble)
let online = true;
// «Думает» — две версии: какая из них, решается каждый раз, когда она начинает думать (setState).
let thinkPick = "think";
// «Спит» — тоже две версии: какая из них, решается каждый раз, когда она засыпает (setState).
let napPick = "sleep";
function baseMood() {
  if (state === "think") return thinkPick;
  if (!online) return basePick("base_offline", "offline");
  // Есть просроченные задачи — недовольна, но сон важнее (fun.js, dueMood).
  const due = typeof dueMood !== "undefined" ? dueMood : "";
  if (state === "sleep") return napPick;
  // Обиделась на тычки — дуется, пока не простит (fun.js, sulkFor).
  if (typeof sulkUntil !== "undefined" && Date.now() < sulkUntil) return basePick("base_pout", "pout");
  if (due) return basePick("base_due", due);
  // День не задался (просрочено, не отмечено) — грустно метёт (fun.js, dayMood).
  return typeof dayMood !== "undefined" && dayMood === "bad" ? basePick("base_bad_day", "clean") : basePick("base_idle", "idle");
}
function showMood(n) {
  if (!MOODS.includes(n)) return;
  albumSee(n); // показана впервые — карточка в альбоме (album.js)
  // Показанная анимация — в счётчик «Рины» (usage.js, пачкой): только смена картинки, «Ждёт» (основа) — не в счёт.
  if (n !== "idle" && (n !== mood || n === "forget")) maid.track?.(`maid.react.${n}`);
  if (n === "forget") return forgetFlash();
  if (n === mood) return;
  mood = n;
  clearTimeout(forgetTimer);
  faceShow(maidSrc(n)); // перекрашенная, если выбраны другие цвета (maidlook.js); не загружена — сначала загрузить (С-01)
}
// «Стираю память» (forget): поднимает прибор, 3 с на линзе горит огонёк, на 84-м кадре (3,5 с) щелчок — в этот миг
// вспышка от его линзы, потом ещё 2 с стоит с прибором. Анимация играет один раз (5,5 с).
// Картинка каждый раз грузится заново (?метка), чтобы анимация шла с первого кадра и вспышка попала в щелчок.
const FORGET = { loop: 5500, click: 3500, x: 0.367, y: 0.584, zap: 700 }; // длина, щелчок (мс), линза в долях картинки, звук до щелчка
let forgetTimer = 0, zapTimer = 0;
function forgetFlash() {
  mood = "forget";
  clearTimeout(forgetTimer);
  clearTimeout(zapTimer);
  const face = $("#face");
  faceWant = ""; // поза, что ещё грузилась, forget не перебивает
  face.src = maidSrcFresh("forget");
  maid.memFlashPrep?.();
  const arm = () => {
    zapTimer = setTimeout(() => { if (mood === "forget") zapTone(); }, FORGET.click - FORGET.zap);
    forgetTimer = setTimeout(() => {
      const r = face.getBoundingClientRect();
      if (mood !== "forget" || !r.width) return;
      const fx = r.left + r.width * FORGET.x, fy = r.top + r.height * FORGET.y;
      // В программе — окнами поверх экранов (свет не обрезает край виджета) и засветкой самого виджета, кроме горничной;
      // без неё (страница в браузере) — внутри.
      if (maid.memFlash) {
        maid.memFlash(window.screenX + fx, window.screenY + fy);
        veilFlash(face, fx, fy);
      } else {
        const f = $("#flash");
        f.style.setProperty("--fx", `${Math.round(fx)}px`);
        f.style.setProperty("--fy", `${Math.round(fy)}px`);
        f.classList.remove("on");
        void f.offsetWidth;
        f.classList.add("on");
      }
    }, FORGET.click);
  };
  face.decode().then(arm, arm);
}
// Засветка самого виджета: окно вспышки лежит под ним, и без неё панель и облачко остались бы чёткими.
// Холст во всё окно, белый, с дыркой по силуэту горничной (её текущий кадр) — сама она не ослеплена.
function veilFlash(face, fx, fy) {
  const v = $("#veil");
  const dpr = devicePixelRatio || 1, W = innerWidth, H = innerHeight;
  v.width = Math.round(W * dpr);
  v.height = Math.round(H * dpr);
  const g = v.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const grad = g.createRadialGradient(fx, fy, 0, fx, fy, Math.max(W, H));
  grad.addColorStop(0, "rgba(255, 255, 255, .95)");
  grad.addColorStop(0.4, "rgba(240, 246, 255, .88)");
  grad.addColorStop(1, "rgba(226, 238, 255, .8)");
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  // Видна только та часть фигурки, что над панелью: ниже её прячет панель — там дырки нет.
  const r = face.getBoundingClientRect();
  const tops = ["#w", "#mini"].map((s) => $(s)?.getBoundingClientRect()).filter((b) => b && b.height > 0).map((b) => b.top);
  const cut = tops.length ? Math.min(...tops) : H;
  g.save();
  g.beginPath();
  g.rect(0, 0, W, cut);
  g.clip();
  g.globalCompositeOperation = "destination-out";
  g.filter = "blur(1.5px)";
  g.drawImage(face, r.left, r.top, r.width, r.height);
  g.restore();
  v.classList.remove("on");
  void v.offsetWidth;
  v.classList.add("on");
}
// Звук нейралайзера: тонкий писк нарастает (FORGET.zap мс), щелчок, «пиу» вниз и глухой хлопок.
function zapTone() {
  if (cfg.mute) return;
  try {
    actx ??= new AudioContext();
    const t0 = actx.currentTime + 0.005, t = t0 + FORGET.zap / 1000;
    const out = actx.createGain();
    out.gain.value = 0.55;
    out.connect(sfxOut());
    const tone = (type, f0, f1, a, b, vol) => {
      const o = actx.createOscillator(), og = actx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f0, a);
      o.frequency.exponentialRampToValueAtTime(f1, b);
      og.gain.setValueAtTime(0.0001, a);
      og.gain.exponentialRampToValueAtTime(vol, a + 0.01);
      og.gain.exponentialRampToValueAtTime(0.0001, b);
      o.connect(og).connect(out);
      o.start(a);
      o.stop(b + 0.02);
      return og;
    };
    // Писк зарядки: тише в начале, громче к щелчку.
    const whine = tone("sine", 1500, 3400, t0, t + 0.01, 0.006);
    whine.gain.exponentialRampToValueAtTime(0.05, t - 0.02);
    whine.gain.exponentialRampToValueAtTime(0.0001, t + 0.01);
    // Щелчок: 14 мс шума выше 2,5 кГц.
    const n = actx.createBufferSource();
    const buf = actx.createBuffer(1, Math.round(actx.sampleRate * 0.014), actx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    n.buffer = buf;
    const hp = actx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 2500;
    const ng = actx.createGain();
    ng.gain.value = 0.5;
    n.connect(hp).connect(ng).connect(out);
    n.start(t);
    // «Пиу» вниз и хлопок.
    tone("triangle", 3200, 420, t, t + 0.38, 0.13);
    tone("sine", 150, 48, t, t + 0.3, 0.32);
  } catch {}
}
// silent — без звука: фоновые анимации, которые она берёт сама, без события (чай, уборка, радость дня).
function react(n, ms = 6000, silent = false) {
  if (n === "forget") ms = FORGET.loop; // ровно один показ: огонёк, щелчок, 2 с с прибором
  clearTimeout(moodTimer);
  moodOfBubble = false;
  moodUntil = Date.now() + ms;
  if (n !== mood && !silent) moodSound(n); // свой короткий звук у каждой реакции (moodsound.js)
  showMood(n);
  moodTimer = setTimeout(() => { moodUntil = 0; showMood(baseMood()); }, ms);
}
function settle() {
  if (Date.now() < moodUntil) return;
  showMood(baseMood());
}

// --- состояния ---
function setState(s) {
  state = s;
  // Думает — сразу, поверх любой реакции.
  // Какая картинка — из набора Рины (base_think, base_sleep; по умолчанию 50/50).
  if (s === "think") { clearTimeout(moodTimer); moodUntil = 0; thinkPick = rinaPick("base_think") ?? (Math.random() < 0.5 ? "think" : "think2"); }
  if (s === "sleep") napPick = rinaPick("base_sleep") ?? (Math.random() < 0.5 ? "sleep" : "snooze");
  settle();
}
// --- сон: спит, когда человека нет за ПК, а не по часам ---
// Засыпает, если ПК не трогали cfg.napAfter минут (или не ответили на её сообщение NAP_UNHEARD), после отбоя — уже через NAP_NIGHT
// (настройка «napNight»). «Не засыпать» (napAfter 0) — не спит совсем. Пока спит — молчит: уведомления только в ящик и в список
// «пока вас не было». Тронули ПК — просыпается, «О, вы вернулись!» и пересказ (napRecap). napFold — засыпая, сворачивает панель, проснувшись — разворачивает.
// Отбой и подъём — с сервера («Персонализация → О вас», /api/today: bed, wake; с 20.11.2026, раньше — «Отбой» и «Утро» в
// настройках виджета, свои на каждом ПК). Отбой «auto» — она узнаёт его сама, когда вечером человек уходил от ПК больше чем
// на 1,5 ч (медиана 14 последних ночей, по умолчанию 23:00). До подъёма — ещё ночь. Старый сервер без них — 7:00 и «сама».
// С 20.11.2026 подъём и отбой — любое своё время с минутами: подъём — wake_at «06:30» (сервер до этого слал только час wake).
const NAP_UNHEARD = 5 * 60;
const NAP_NIGHT = 3 * 60;
let napping = false;
let napFolded = false; // панель свернула она сама, засыпая
let napWokeAt = 0; // когда проснулась (мс): тычок в первые секунды — «я только уснула…» (fun.js, pokeBusy)
let pokedAwake = false; // разбудили тычком — без «О, вы вернулись!», если новостей нет

let napSince = 0; // когда человек ушёл (мс)
let missed = []; // уведомления, пришедшие во сне
let unheardAt = 0; // её сообщение, на которое ещё не отреагировали
const nightMin = (t) => { const m = t.getHours() * 60 + t.getMinutes(); return m < 12 * 60 ? m + 24 * 60 : m; }; // после полуночи — «24:30»
let daySleep = { bed: "auto", wakeMin: 7 * 60 }; // wakeMin — подъём в минутах от полуночи
let oldSleep = null; // прежние «Отбой» и «Утро» этого ПК из настроек виджета — один раз переезжают на сервер (sleepMove)
// Подъём из данных дня: «06:30» (wake_at), у старого сервера — час (wake); утро — до полудня, иначе 7:00.
function wakeMinFrom(d) {
  const m = typeof d.wake_at === "string" ? d.wake_at.match(/^(\d{2}):(\d{2})$/) : null;
  const min = m ? Number(m[1]) * 60 + Number(m[2]) : Number.isInteger(d.wake) ? d.wake * 60 : NaN;
  return min >= 0 && min < 12 * 60 ? min : 7 * 60;
}
function daySleepSync(d) {
  daySleep = {
    bed: typeof d.bed === "string" && /^\d{2}:\d{2}$/.test(d.bed) ? d.bed : "auto",
    wakeMin: wakeMinFrom(d),
  };
  sleepMove(d);
}
// Перенос с прежней версии: на этом ПК «Отбой» или «Утро» были выбраны свои, а на сервере ещё по умолчанию — записать их
// в «О вас» один раз (флаг maid.sleepMoved); сервер без подъёма и отбоя (нет d.wake) — не трогаем.
function sleepMove(d) {
  if (!oldSleep || d.wake === undefined || localStorage.getItem("maid.sleepMoved")) return;
  const patch = {};
  const own = Array.isArray(d.you_set) ? d.you_set : []; // выбранное на сайте самим — не трогаем
  if (["21:00", "22:00", "23:00", "00:00", "01:00", "02:00"].includes(oldSleep.bed) && d.bed === "auto" && !own.includes("bed")) patch.bed = oldSleep.bed;
  if ([5, 6, 8, 9, 10].includes(oldSleep.wake) && d.wake === 7 && !own.includes("wake")) patch.wake = oldSleep.wake;
  oldSleep = null;
  const done = () => localStorage.setItem("maid.sleepMoved", "1");
  if (!Object.keys(patch).length) return done();
  maid.api("POST", "/api/you", patch).then(done, () => {});
}
function bedtime() {
  if (daySleep.bed !== "auto") {
    const [h, m] = daySleep.bed.split(":").map(Number);
    return (h < 12 ? h + 24 : h) * 60 + m;
  }
  let list = [];
  try { list = JSON.parse(localStorage.getItem("maid.bedtimes") ?? "[]"); } catch {}
  if (list.length < 3) return 23 * 60;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
function learnBedtime(from, to) {
  const start = new Date(from);
  const m = nightMin(start);
  // Вечер 20:00 … утро 5:00, и ушёл надолго — похоже на отбой.
  if (to - from < 90 * 60_000 || m < 20 * 60 || m > 29 * 60) return;
  let list = [];
  try { list = JSON.parse(localStorage.getItem("maid.bedtimes") ?? "[]"); } catch {}
  localStorage.setItem("maid.bedtimes", JSON.stringify([...list, m].slice(-14)));
}
function afterBedtime(t = new Date()) {
  const m = nightMin(t);
  return m >= bedtime() && m < daySleep.wakeMin + 24 * 60;
}
const restState = () => (napping ? "sleep" : "idle");
function fallAsleep(idleSec) {
  if (napping || state === "think") return;
  napping = true;
  napSince = Date.now() - idleSec * 1000;
  hideBubble();
  wxFxStop(); // уснула — сцена погоды уходит сразу (weather.js)
  setState("sleep");
  if (cfg.napFold && !collapsed) {
    napFolded = true;
    autoOpened = false;
    foldAnimated(true);
  }
}
function wakeUp() {
  if (!napping) return;
  napping = false;
  pollKick(); // во сне опрос шёл раз в минуту — новое сразу
  napWokeAt = Date.now();
  pokedAwake = false;
  learnBedtime(napSince, Date.now());
  const away = Date.now() - napSince;
  // План отметили или вопрос о привычке закрыли, пока она спала, — не пересказывать (inbox.js, ibSettled, ibPlanSettled).
  const news = missed.filter((n) => !ibSettled(n) && !ibPlanSettled(inbox.find((x) => x.id === n.id) ?? n));
  missed = [];
  unheardAt = 0;
  setState("idle");
  if (napFolded && collapsed) foldAnimated(false);
  napFolded = false;
  // Потягивается: удивилась — и машет (sleep_wake — цепочка из двух шагов). Облачко — когда кончился первый шаг.
  const quiet = () => napping || (pokedAwake && !news.length);
  reactEv("sleep_wake", { stop: quiet });
  setTimeout(() => {
    if (quiet()) return;
    if (!news.length && wxGreet()) return; // первый подъём за день — погода вместо «С возвращением» (weather.js)
    if (!cfg.napRecap || (away < 2 * 60_000 && !news.length)) return;
    if (!news.length) return say(line("back"), { ms: 4000, emotion: "happy" });
    // «Пока вас не было» по видам (ревью облачков, макет 8): пропущенное «Пора» — первым, с «Перенести»; вопросы о привычках —
    // одной строкой «Ответить»; письма — «Открыть». Всё по‑прежнему лежит в ящике у головы.
    const r = napRecapView(news, away);
    say(r.phrase, { label: r.label, block: r.block, ms: 20000, emotion: "happy", sound: "ding", mood: rinaMood("sleep_back_news") });
    $("#bubbleCards").querySelectorAll("[data-recap]").forEach((btn) => {
      btn.onclick = (e) => { e.stopPropagation(); hideBubble(); r.acts[Number(btn.dataset.recap)](); };
    });
  }, rinaStepMs("sleep_wake", 0) || 1300);
}
/** «Пока вас не было»: { phrase, label, block, acts } — строки по видам, у каждой своё действие (acts[i]). */
function napRecapView(news, away) {
  const rows = [], acts = [];
  const row = (what, sub, btn, act) => {
    acts.push(act);
    rows.push(`<div class="b-recap"><span class="b-rwhat"><span>${what}</span>${sub ? `<small>${esc(sub)}</small>` : ""}</span><button type="button" data-recap="${acts.length - 1}">${esc(btn)}</button></div>`);
  };
  const pora = news.filter((n) => /^⏰ Пора:/.test(n.text ?? ""));
  const habits = news.filter((n) => (n.buttons ?? []).some((x) => /^habit:/.test(x.data ?? "")));
  const stale = (n) => /^⏰ Через |^📅 Сегодня:/.test(n.text ?? ""); // напоминание «заранее» — его время уже прошло
  const letters = news.filter((n) => !pora.includes(n) && !habits.includes(n) && !stale(n));
  for (const n of pora.slice(-3)) {
    const h = poraHero(n);
    const e = (data?.events ?? []).find((x) => h && x.title && h.title.includes(esc(x.title)));
    row(h ? `<b>${esc(h.time)}</b> ${tgHtml(h.title)}` : tgHtml(ibShown(n).split("\n")[0]), "прошло, пока вас не было", "Перенести",
      // «Перенести» — общий выбор дня и времени в облачке (movepick.js); план не нашёлся — «Планы дня».
      () => (e?.time ? moveAsk({ title: e.title, label: "Перенос", from: e.date_iso, day: dayAfter(data.day, 1), time: e.time, go: (day, time) => planMoveTo(e, day, time) }) : plansTodayShow()));
  }
  if (habits.length) {
    const k = habits.length;
    row(`Привычки: ${k} ${plural(k, "вопрос", "вопроса", "вопросов")}`, "", "Ответить", () => sayNotice(habits.at(-1)));
  }
  for (const n of letters.slice(-2).reverse()) {
    const what = noticeLabel(n) || ibShown(n).split("\n")[0].replace(/<[^>]+>/g, "").slice(0, 48);
    row(`Письмо: ${esc(what.replace(/^[^·]*$/, (x) => x.toLowerCase()))}`, "", "Открыть", () => sayNotice(n));
  }
  const shown = Math.min(pora.length, 3) + habits.length + Math.min(letters.length, 2);
  const more = news.length - shown - news.filter(stale).length; // «заранее» о прошедшем — не в счёт
  const k = pora.length;
  const phrase = k ? `С возвращением! Пропущено ${k === 1 ? "одно напоминание" : `${k}\u00a0${plural(k, "напоминание", "напоминания", "напоминаний")}`}.`
    : line("backNews").replace(/\s*(Пока вас не было|Тут без вас было вот что|За ночь пришло):?\s*$/, "").trim() || "С возвращением!";
  const min = Math.round(away / 60_000);
  const label = `Пока вас не было · ${min >= 60 ? `${Math.round(min / 60)} ч` : `${Math.max(1, min)} мин`}`;
  return { phrase, label, acts, block: `<div class="b-recaps">${rows.join("")}</div>${more > 0 ? `<div class="b-note">ещё ${more} — в ящике у головы</div>` : ""}` };
}

async function watchAway() {
  let idle;
  try { idle = await maid.idle(); } catch { return; }
  if (typeof idle !== "number") return;
  if (napping) return void (idle < 5 && wakeUp());
  const unheard = unheardAt && idle >= NAP_UNHEARD && idle * 1000 >= Date.now() - unheardAt; // с её сообщения ПК не трогали
  if (!cfg.napAfter) return void (idle < 5 && (unheardAt = 0));
  if (idle >= (cfg.napNight && afterBedtime() ? NAP_NIGHT : cfg.napAfter * 60) || unheard) fallAsleep(idle);
  if (idle < 5) unheardAt = 0;
}
setInterval(() => watchAway(), 3_000);
// Мышь над самой горничной будит сразу, не дожидаясь опроса.
document.addEventListener("pointermove", () => napping && wakeUp());
document.addEventListener("keydown", () => napping && wakeUp());

// Вопрос Рины о вас (сервер: /api/today.ask, you.ts askNext; 20.11.2026): город → подъём → обращение, не чаще раза в 3 дня.
// Задаётся в спокойную минуту: не спит, не ночь, облачко пустое, ничего не происходит, с запуска прошло 2 минуты; один раз
// за запуск. Показ отмечается на сервере (POST /api/you/ask) — даже без ответа следующий вопрос через 3 дня.
const YOU_ASK_AFTER = 120_000;
const youAskBoot = Date.now();
let youAsked = "";
function youAskTick(now = Date.now()) {
  const a = data?.ask;
  if (!a || youAsked || napping || touring || state !== "idle" || !online || now < moodUntil || afterBedtime()) return false;
  if (now - youAskBoot < YOU_ASK_AFTER || !$("#bubble").classList.contains("hidden")) return false;
  youAsked = a.field;
  say(a.text, { buttons: a.buttons, ms: 30000, mood: rinaMood("bg_you_ask") });
  maid.api("POST", "/api/you/ask", { field: a.field }).catch(() => {});
  return true;
}

setInterval(() => {
  if (state === "think") return;
  const want = restState();
  if (want !== state) setState(want);
  else if (youAskTick()) return;
  // После отбоя — не суетится: без чая, уборки и радостей; изредка показывает на подушку — «марш спать».
  else if (afterBedtime()) {
    if (state === "idle" && online && Date.now() > moodUntil && $("#bubble").classList.contains("hidden") && rinaRoll("bg_bedtime")) reactEv("bg_bedtime");
  }
  // Изредка, пока ничего не происходит, — занимается своим: чай (утром чаще), уборка, поклон. Всё это — молча: событий нет.
  // Шансы, позы и секунды — из набора Рины (bg_*; утром до 11 ч поза — по bg_chores_morning, бросок — тот же bg_chores).
  else if (state === "idle" && online && Date.now() > moodUntil && $("#bubble").classList.contains("hidden") && rinaRoll("bg_chores"))
    reactEv(new Date().getHours() < 11 && RINA.events.bg_chores_morning?.on ? "bg_chores_morning" : "bg_chores");
  // День идёт хорошо — радуется чаще, сама по себе.
  else if (state === "idle" && online && dayMood === "good" && Date.now() > moodUntil && $("#bubble").classList.contains("hidden") && rinaRoll("bg_good_day"))
    reactEv("bg_good_day");
  // Не задался — изредка вздыхает.
  else if (state === "idle" && online && dayMood === "bad" && Date.now() > moodUntil && rinaRoll("bg_bad_day")) reactEv("bg_bad_day");
}, 30_000);

// --- облачко ---
// Строки плана «• 19:00 — Продать…», «• весь день — …» (облачко «Завтра», утренний список, ответы про планы) — одной
// сеткой: время колонкой слева, название справа. html — уже экранированный текст (tgHtml); другие строки — как были.
function planRows(html) {
  const out = [];
  let list = null;
  for (const line of html.split("\n")) {
    const m = line.match(/^• (весь день|\d{1,2}:\d{2}(?:–\d{1,2}:\d{2})?) — (.+)$/);
    if (!m) { if (list) out.push({ grid: list }); list = null; out.push(line); continue; }
    (list ??= []).push(`<b class="plan-t${m[1] === "весь день" ? " allday" : ""}">${m[1]}</b><span class="plan-x">${m[2]}</span>`);
  }
  if (list) out.push({ grid: list });
  // Сетка — блок: переводы строки вокруг неё не нужны (в pre-wrap они дали бы пустые строки).
  return out.reduce((s, x, i) => typeof x === "string"
    ? s + (i && typeof out[i - 1] === "string" ? "\n" : "") + x
    : s + `<span class="plan-list">${x.grid.join("")}</span>`, "");
}
// Карточка записи в облачке (say и новые карточки после поправки — amend.js): щелчок — раздел приложения. data-ref — запись
// за карточкой («таблица:id»), название и подробность — отдельными span: поправка находит карточку и прокручивает в них изменившееся.
function bubbleCard(c) {
  const [icon, name] = KIND[c.kind] ?? ["•", c.kind];
  const el = document.createElement("div");
  el.className = `card k-${c.kind} go`;
  el.title = "Открыть в приложении";
  const ref = amendKey(c.ref);
  if (ref) el.dataset.ref = ref;
  el.onclick = () => {
    hideBubble();
    maid.openSection(sectionOf(c));
  };
  el.innerHTML = `<span class="card-icon">${icon}</span><span class="card-body"><b>${esc(name)}</b> <span class="card-title">${esc(c.title)}</span>${c.detail ? `<span class="card-detail">${esc(c.detail)}</span>` : ""}</span>`;
  return el;
}
function say(text, { kind = "", label = "", hero = null, block = "", retry = null, buttons = [], emotion = "neutral", ms = 14000, changes = [], refs = [], undo = null, sound = null, days = [], mood: as = null, quiet = false, heard = "", notice = null, proposal = null, stay = false, drawing = null, tour = false } = {}) {
  // Спит — молчит (её будит человек; ответы и уведомления сначала будят — см. wakeUp, pollNotices). Идёт экскурсия — говорит
  // только она (tour); уведомления при этом всё равно ложатся в ящик.
  if (napping || (touring && !tour)) return;
  ibToastOff(); // «Прочитано · ↩ Вернуть» над списком (inbox.js) — только у своего списка
  const b = $("#bubble");
  delete b.dataset.quip;
  delete b.dataset.trackask; // вопрос про учёт времени (trackask.js) сменило другое облачко — это не ответ
  stopProposal();
  bubblefxStop(); // прошлое превращение облачка (bubblefx.js) — сразу
  if (proposal && proposal.status !== "open") proposal = null;
  // stay — ответ на строку свёрнутого виджета: облачко над головой, панель остаётся свёрнутой.
  if (text !== "…" && !stay) openForMessage();
  // Ответ на вопрос со ссылками на дни: строку «📅 …» заменяют кнопки дней.
  if (days.length) text = text.replace(/\n📅 .*$/, "");
  // Вид облачка (ревью облачков 30.11.2026, «Шесть типов»): метка сверху с точкой цвета вида — письмо, вопрос, сводка,
  // праздник, ошибка; у реплики метки нет. Цвет облачка от эмоции больше не зависит (всегда белое).
  const k = bubbleKind(kind, buttons, text);
  if (k === "error") { ms = ms && Math.max(ms, 8000); sound ??= "oops"; }
  // Ошибка с повтором (решение владельца 44): «Повторить» — главной кнопкой, облачко висит до ответа; нет связи — повторю сама,
  // как только связь вернётся (failFlush), и облачко сменится на «Связь вернулась — сделала ✓».
  let queued = false;
  if (k === "error" && retry && !/^Сервер ещё не умеет/.test(text)) { // старый сервер — повтор не поможет
    queued = failOffline(text);
    if (queued) { failQueue.push(retry); text = FAIL_LATER; }
    buttons = [{ text: "Повторить", run: () => failRetryNow(retry) }, ...buttons];
    ms = 0;
  }
  const lb = $("#bubbleLabel");
  lb.textContent = label || BUBBLE_LABEL[k] || "";
  lb.classList.toggle("hidden", !lb.textContent || text === "…");
  // Слова с характером (wordfx.js): пометки «[крик]слово[/]» разбираются только в своих репликах — lineItem() ставит перед
  // такой невидимый знак WORDFX_OWN. Дальше text — чистый, marked — с пометками. Чужой текст (ответ сервера, названия) не трогаем.
  const own = text.startsWith(WORDFX_OWN);
  if (own) text = text.slice(WORDFX_OWN.length);
  const marked = text;
  if (own) text = wordfxStrip(text);
  // Ответ без карточек — текст целиком; с карточками — только первая строка (остальное показывают карточки).
  // С вопросом «добавить?» или «Сдвинуть на …?» (план лёг на занятое время) — ещё и сам вопрос (последняя строка).
  const ask = proposal || text.split("\n").at(-1).startsWith("⚠ ");
  // Строка «⏳ В списке появится за 7 дней …» (решение 57: записанное дальше недели в списке пока не видно) — тоже остаётся.
  const shownOf = (t) => {
    if (!changes.length) return t;
    const ls = t.split("\n");
    const wait = ls.slice(1).find((l) => l.startsWith("⏳ "));
    return ls[0] + (wait ? "\n" + wait : "") + (ask && ls.at(-1) !== wait ? "\n" + ls.at(-1) : "");
  };
  const plain = shownOf(text);
  // Правила вкуса (bubblefx.js): эффект — слова или превращение облачка — не чаще одной реплики из трёх, не в серьёзном,
  // не при настройке «Эффекты: тихо». Слова с характером (wordfx.js) оживают только в короткой реплике без вопроса; иначе пометки просто сняты.
  const fxAllow = text !== "…" && bubblefxAllow(plain);
  const fxOn = fxAllow && marked !== text && !proposal && plain.length <= WORDFX_LONG;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  $("#bubbleText").innerHTML = (heard ? `<div class="heard">🎙 ${esc(heard)}</div>` : "") + (fxOn ? wordfxHtml(planRows(tgHtml(shownOf(marked)))) : planRows(tgHtml(plain)));
  // fxb (текст не обрезается: слову с эффектом нужно место вокруг) ставит fitBubble — только пока облачку хватает высоты.
  $("#bubbleText").dataset.fx = fxOn && $("#bubbleText .fx") ? "1" : "";
  $("#bubbleText").classList.remove("fxb");
  $("#bubbleText").classList.toggle("still", still);
  // Печать по буквам: не у «…», вопросов с полосой и кнопок-самонажатий (у них свои таймеры), не при «меньше движения».
  stopType();
  // «Пора» (ревью облачков, макет 10): крупное время и название рядом, строка о плане ниже — вместо текста, без печати.
  if (hero) $("#bubbleText").innerHTML = `<div class="b-hero"><b class="b-time">${esc(hero.time)}</b><span class="b-what">${tgHtml(hero.title)}</span></div>${hero.sub ? `<div class="b-sub">${esc(hero.sub)}</div>` : ""}`;
  const typed = cfg.typing !== "off" && text !== "…" && !proposal && !buttons.some((x) => x.auto) && !still && !hero;
  // Походка букв по эмоции: радостные впрыгивают, строгие впечатываются, грустные оседают… (style.css, «походка букв»).
  $("#bubbleText").dataset.gait = typed && cfg.fx !== "quiet" ? TYPE_GAIT[emotion] ?? "neutral" : "";
  const tw = typed ? planType($("#bubbleText"), plain.length > 140 ? 2.5 : 1, !!$("#bubbleText").dataset.gait) : null;
  if (!tw && fxOn) wordfxStatic($("#bubbleText")); // без печати помеченные слова сразу в конечном виде
  const late = tw ? tw.total : 0; // карточки и кнопки — когда текст допечатан
  const cards = $("#bubbleCards");
  cards.innerHTML = "";
  changes.forEach((c, i) => {
    const el = bubbleCard(c);
    el.style.animationDelay = `${late + 160 + i * 140}ms`;
    cards.appendChild(el);
    typeTimers.push(setTimeout(() => play("pop"), late + 160 + i * 140));
  });
  // Блок данных под фразой (ревью облачков: «фраза → данные → действия») — серия привычки, полоса «7 из 8».
  if (block) {
    const el = document.createElement("div");
    el.className = "b-block";
    el.innerHTML = block;
    el.style.animationDelay = `${late + 120}ms`;
    // Ширина полос — через CSSOM (style= в разметке запрещает CSP).
    for (const i of el.querySelectorAll("[data-w]")) {
      i.style.setProperty("--w", i.dataset.w);
      i.style.setProperty("--from", i.dataset.from ?? i.dataset.w);
      i.style.animationDelay = `${late + 260}ms`;
    }
    cards.appendChild(el);
  }
  // Задачи, которые уже есть и о которых ответ (taskref.js): «↗ название» — щелчок ведёт к строке в списке.
  taskRefsOf(refs).forEach((r, i) => {
    const el = taskRefCard(r);
    el.style.animationDelay = `${late + 160 + (changes.length + i) * 140}ms`;
    cards.appendChild(el);
  });
  for (const d of days) {
    const el = document.createElement("button");
    el.className = "card day";
    el.textContent = "📅 " + humanDay(d).split(",")[0];
    el.onclick = () => maid.openSection(`/diary/${d}`); // день дневника — в полной версии на ПК, не в браузере
    cards.appendChild(el);
  }
  // Вопрос «добавить?»: пункты (у нескольких — галочки, по умолчанию отмечены все).
  if (proposal) {
    const list = document.createElement("div");
    list.className = "prop-list";
    const many = proposal.items.length > 1;
    list.innerHTML = proposal.items.map((it, i) => `<label class="prop-item${many ? "" : " one"}">${many ? `<input type="checkbox" data-pi="${i}"${proposal.picked.includes(i) ? " checked" : ""}>` : ""}<span><b>${esc(it.title)}</b>${it.detail ? `<i>${esc(it.detail)}</i>` : ""}</span></label>`).join("");
    list.style.animationDelay = `${160 + changes.length * 140}ms`;
    cards.appendChild(list);
  }
  // ✕ с кольцом времени — только у важного: записи и карточки, «Отменить» (что-то записала), дни, напоминания, кнопки (кроме самонажатия), длинный текст.
  // Короткие реплики (тык по горничной, «привет», «вернула ✓») уходят сами — без ✕ и кольца.
  // Нарисованная по просьбе картинка (сервер: draw.ts) — под текстом; щелчок — крупнее.
  if (drawing?.data) {
    const src = `data:${drawing.mime};base64,${drawing.data}`;
    drawingCache.set(drawing.id, Promise.resolve({ src, title: drawing.title || "" }));
    const img = document.createElement("img");
    img.className = "b-drawing";
    img.src = src;
    img.alt = drawing.title || "Картинка";
    img.title = (drawing.title ? drawing.title + " — " : "") + "щёлкните, чтобы увеличить";
    img.style.animationDelay = `${late + 160}ms`;
    img.onclick = () => img.classList.toggle("big");
    cards.appendChild(img);
  }
  // Строка «поправить этот ответ…» под карточками (amend.js) — только у ответа, который что-то записал; новое облачко её сбрасывает.
  amendMount({ undo, changes, proposal, text });
  sleepAskMount(null); // вопрос о времени сна (sleepask.js) — у прошлого облачка; этому его ставит afterTyping
  const weighty = !!(drawing || changes.length || taskRefsOf(refs).length || days.length || undo || notice || buttons.some((x) => !x.auto) || plain.length > 140 || (ms === 0 && text !== "…"));
  const acts = $("#bubbleActions");
  acts.innerHTML = proposal
    ? (proposal.remind ? `<button class="prop-yes" data-p="remind">✅ ${esc(proposal.remind.label)}</button>` : "")
      + `<button class="prop-yes" data-p="add">✅ ${esc(proposal.add)}</button>`
      + `<button class="prop-no" data-p="decline" title="Пока курсор на облачке — ждёт"><span class="fill"></span><span class="lbl">Не надо</span></button>`
      + (undo ? `<button data-i="undo">↩ Отменить</button>` : "")
    : buttons.map((x, i) => (x.auto ? `<button class="auto" data-i="${i}" title="Пока курсор на облачке — ждёт"><span class="fill"></span><span class="lbl">${esc(x.text)}</span></button>`
      // Оценка дня (rate:день:N) — не кнопки с числами, а ряд из десяти звёзд: наведение зажигает звёзды до курсора.
      : /^rate:/.test(x.data ?? "") ? `<button class="rate-star" data-i="${i}" title="${esc(x.text)} из 10" aria-label="Оценить день на ${esc(x.text)} из 10"><img src="../assets/star.png" alt="" draggable="false" /></button>`
      : `<button data-i="${i}"${x.less ? ' class="ghost less"' : ""}>${esc(x.text)}</button>`)).join("")
      + (undo ? `<button data-i="undo">↩ Отменить</button>` : "")
      + (!weighty ? "" : `<button class="ghost life" data-i="close" title="Закрыть"><svg viewBox="0 0 24 24" aria-hidden="true"><circle class="life-ring" cx="12" cy="12" r="10"/><path class="x" d="M8.5 8.5l7 7M15.5 8.5l-7 7"/></svg></button>`);
  // Напоминание из ящика (inbox.js): любая кнопка или ✕ — прочитано; без кнопок — если курсор задержался на облачке.
  b.dataset.notice = notice ?? "";
  // «Реже такое» (less) вопросом не считается: письмо с ней ведёт себя, как письмо без кнопок.
  const asks = buttons.filter((x) => !x.less);
  b.dataset.choices = asks.length ? "1" : ""; // вопрос с кнопками: щелчок по горничной закрывает, но не читает (maidClick)
  b.dataset.ask = bubbleAsk(buttons); // о чём вопрос: ответили галочкой в списке — облачко закроется (answeredInList)
  $("#inbox").classList.add("away"); // пока говорит — значок не мешает облачку
  b.onmouseenter = notice && !asks.length
    ? () => setTimeout(() => { if (b.dataset.notice === String(notice) && !b.classList.contains("hidden")) inboxRead(notice); }, 1200)
    : null;
  if (proposal) startProposal(proposal);
  stopAuto();
  acts.querySelectorAll("button").forEach((btn) => {
    if (btn.dataset.p) return; // кнопки вопроса «добавить?» — startProposal
    btn.onclick = async () => {
      // Кнопка, после которой облачко остаётся (keep: «Итог дня ←» у вечернего итога, — оценка дня ещё ждёт).
      const kept = /^\d+$/.test(btn.dataset.i ?? "") ? buttons[Number(btn.dataset.i)] : null;
      if (kept?.keep && kept.run) return kept.run();
      // «⏰ Позже» у вопроса о привычке — второй шаг в этом же облачке (habitSnoozeStep): ответа ещё нет, облачко ждёт.
      const lm = /^\d+$/.test(btn.dataset.i ?? "") ? /^habit:(\d+):(\d{4}-\d{2}-\d{2}):later$/.exec(buttons[Number(btn.dataset.i)]?.data ?? "") : null;
      if (lm) return habitSnoozeStep(acts, { id: Number(lm[1]), day: lm[2], notice });
      b.dataset.ask = ""; // ответили в облачке — «вижу-вижу» не нужно
      if (notice) inboxRead(notice);
      if (btn.dataset.i === "close") return hideBubble();
      if (btn.dataset.i === "undo") {
        try {
          const r = await maid.api("POST", "/api/undo", { messageId: undo });
          lpClose({ quiet: true }); // отменили запись — её график уходит
          play("send");
          say(r.text, { ms: 6000, mood: rinaMood("reply_undo") });
          maid.changed();
        } catch (e) {
          play("oops");
          say(errText(e), { kind: "error", ms: 6000 });
        }
        return;
      }
      const x = buttons[Number(btn.dataset.i)];
      // Кнопка из самого виджета (не из уведомления сервера) — своё действие.
      if (x.run) {
        hideBubble();
        return x.run();
      }
      let m = x.data.match(/^habit:(\d+):(\d{4}-\d{2}-\d{2}):(done|skipped)$/);
      try {
        if (m) {
          // «Позже» (later) сюда не доходит — habitSnoozeStep выше.
          // ×N («Пить воду» ×5): «Сделал» — одна отметка из нормы (сервер ставит step 1), поэтому сначала тихий «чпок», а праздник —
          // только если ответ говорит, что норма набрана (status «done» или count >= need). Обычная привычка — как раньше.
          const multi = m[3] === "done" && habitNeed(data?.habits?.find((v) => v.id === Number(m[1]))) > 1;
          if (multi) popTone(1, { vol: 0.18, soft: true });
          else if (m[3] === "done") { popTone(3); reactEv("habit_bubble_done"); } else if (m[3] === "skipped") { popTone(-5, { vol: 0.2, soft: true }); reactEv("habit_bubble_skip"); }
          const r = await maid.api("POST", `/api/habits/${m[1]}/mark`, { status: m[3], day: m[2] });
          if (multi && (r?.status === "done" || (Number.isInteger(r?.count) && Number.isInteger(r?.need) && r.count >= r.need))) { popTone(3); reactEv("habit_bubble_done"); }
          const full = m[3] === "done" && (!multi || r?.status === "done" || (Number.isInteger(r?.count) && Number.isInteger(r?.need) && r.count >= r.need));
          say(r.text, { ms: full ? 3500 : 5000, block: full ? habitDayBlock(Number(m[1]), m[2]) : "" });
          maid.changed();
        } else if ((m = x.data.match(/^trait:(\d+):(yes|no)$/))) {
          // Закономерность из уведомления: добавить в дебафы профиля или нет.
          const r = await maid.api("POST", `/api/traits/${m[1]}`, { status: m[2] === "yes" ? "active" : "declined" });
          say(r.text || "Готово", { ms: 5000 });
          maid.changed();
        } else if (/^you:\w+:\w+$/.test(x.data)) {
          // Вопрос Рины о вас и «Записать в профиль?» (you.ts youButton): ответ — её словами; «Не скажу» / «Нет» — без радости.
          const r = await maid.api("POST", "/api/you/button", { data: x.data });
          say(r.text, { ms: 5000, mood: rinaMood(/:(never|no|later)$/.test(x.data) ? "bg_you_answer_no" : "bg_you_answer") });
          maid.changed();
        } else if ((m = x.data.match(/^rate:(\d{4}-\d{2}-\d{2}):(\d+)$/))) {
          // Оценка дня под вечерним итогом (звёзды, 1–10): звёзды зажигаются по одной и по ступени оценки осыпаются,
          // подпрыгивают или летят к горничной (rate.js); ответ сервера — когда анимация закончилась.
          const shown = rateShow(Number(m[2]));
          const r = await maid.api("POST", "/api/rate", { day: m[1], value: Number(m[2]) });
          await shown;
          say(r.text, { ms: 5000, mood: rinaMood(rateEv(Number(m[2]))) });
          maid.changed();
        } else hideBubble();
      } catch (e) {
        say(errText(e), { kind: "error", retry: () => btn.onclick(), ms: 6000 });
      }
    };
  });
  b.className = `bubble ${emotion}`;
  if (k) b.dataset.kind = k; else delete b.dataset.kind;
  b.dataset.failq = queued ? "1" : "";
  // Главная кнопка — залитая цветом акцента (ревью облачков: «главная — залитая, остальные серые»): первая обычная кнопка ответа.
  acts.querySelector("button[data-i]:not(.ghost):not(.rate-star):not(.auto):not([data-i=undo])")?.classList.add("main");
  // Превращение облачка (bubblefx.js) — если слова с характером в этой реплике не играют; линии уныния — у каждой грустной.
  const bx = fxAllow && $("#bubbleText").dataset.fx !== "1" ? bubblefxPick({ emotion, heard, plain, weighty }) : null;
  if (bx || $("#bubbleText").dataset.fx === "1") bubblefxUsed();
  if (emotion === "sad" && text !== "…") bubblefxMark("gloom", 2800);
  // Походка букв: буква впрыгивает со сдвигом и увеличением и на миг выступает за край текста — у обрезанного текста от этого
  // мигала полоса прокрутки и текст дёргался (20.11.2026). Весь текст помещается — обрезку снимает fitBubble (fxb), как у слов
  // с характером. Мерить сейчас: буквы ещё не двигаются.
  const tx = $("#bubbleText");
  tx.dataset.fits = tx.dataset.gait && tx.scrollHeight <= tx.clientHeight + 1 ? "1" : "";
  $("#stage").classList.remove("bubble-side"); // новая реплика — место облачку выбирается заново (placeBubble)
  placeBubble();
  fitBubble();
  if (tw) runType(tw, emotion);
  // Кнопка с самонажатием (auto: секунды) — облачко держит она, своего таймера нет.
  const autoBtn = acts.querySelector("button.auto");
  if (autoBtn) {
    startAuto(autoBtn, buttons[Number(autoBtn.dataset.i)].auto * 1000);
    ms = 0;
  }
  // Реакция горничной: записала что-то — пишет, отметила — галочка, иначе по эмоции ответа.
  if (text !== "…") {
    const marked = changes.some((c) => c.kind === "mark" || c.kind === "habit");
    // Записала только планы — «Есть!»; спокойный ответ списком (три строки с точками и больше) — читает свиток.
    // Позы — из набора Рины (reply_*: rinaset.js); выключенное событие — облачко без своей позы. mood: false — без позы
    // вовсе (тычок с выключенным событием); quiet — без звука позы (у события звук «без звука» или файл).
    const emo = Object.hasOwn(EMOTION_MOOD, emotion) ? emotion : "neutral";
    const pick = as === false ? null : as ?? (marked ? rinaPose("reply_marked") : changes.length ? rinaPose(changes.every((c) => c.kind === "event") ? "reply_plans" : "reply_write")
      : emo === "neutral" && listy(text) ? rinaPose("reply_list") : rinaPose("reply_" + emo));
    // Эмоция держится, пока висит облачко (уходит в hideBubble); «стираю память» — свой один показ.
    if (pick) {
      react(pick, pick === "forget" ? 0 : 30 * 60_000, quiet);
      moodOfBubble = pick !== "forget";
    }
    // «Стираю память»: облачко с ответом — когда сойдёт засветка (щелчок + ~0,9 с), а не одновременно со вспышкой.
    if (pick === "forget") {
      b.classList.add("after-flash");
      setTimeout(() => b.classList.remove("after-flash"), FORGET.click + 900);
    }
  }
  // Своего звука-файла нет — облачко появляется со своим звуком (настройка «Звук облачка»); у «…» (думает) — тихо.
  if (sound) play(sound);
  else if (text !== "…") bubbleSound();
  if (changes.some((c) => c.kind === "event")) farPlanSoon(changes);
  stopLife();
  // Вопрос «добавить?» облачко закрывает сам (полоса на «Не надо»).
  if (proposal) ms = 0;
  // Длинный текст висит дольше (время на чтение), а под курсором не пропадает вовсе — см. startLife.
  if (ms) {
    const total = ms + changes.length * 900 + Math.min(60000, Math.max(0, plain.length - 120) * 55);
    // Время жизни пошло — когда текст допечатан.
    if (typing) typing.then = () => startLife(total, weighty);
    else startLife(total, weighty);
  }
  // Превращение — когда текст допечатан.
  if (bx) {
    if (typing) { const then = typing.then; typing.then = () => { then?.(); bubblefxStart(bx); }; }
    else bubblefxStart(bx);
  }
}

// --- «⏰ Позже» у вопроса о привычке (27.11.2026): второй шаг в том же облачке ---
// «Позже» меняет кнопки на «15 мин · 30 мин · 1 ч · 2 ч · Выбрать · ←»; «Выбрать» — поле времени (сегодня, позже «сейчас»,
// до 00:00) с «Ок» и «←»; «←» — назад. Что успевает до полуночи, считает сервер в поясе человека (GET /api/habits/:id/snooze:
// у виджета пояса нет), а пока облачко висит, виджет досчитывает по прошедшим минутам. Выбрали — POST …/snooze {day, in | at},
// короткий ответ «⏰ … — напомню в 15:30»; в срок сервер спросит тот же вопрос снова (лентой, в Telegram, push).
// Сервер без /snooze (старый) или до полуночи не успеть даже 15 минут (сразу после запроса) — прежний ответ «спрошу ещё раз»
// (…/mark {status: "later"}). «←» и Esc только возвращают назад и ничего не отправляют. Поле времени держит клавиатуру окна
// (maid.focusInput, как строка чата): окно «сквозное», и без этого ввод уходил бы в программу под ним.
const HABIT_SNOOZE_LABEL = { 15: "15 мин", 30: "30 мин", 60: "1 ч", 120: "2 ч" };
// Минуты «сейчас» в поясе человека: время сервера при запросе (opt.now, «ЧЧ:ММ») плюс целые минуты, прошедшие с него (ms).
function habitSnoozeNow(opt, ms) {
  const [h, m] = String(opt?.now ?? "").split(":").map(Number);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return null;
  return h * 60 + m + Math.max(0, Math.floor(ms / 60000));
}
// Шаги, которые ещё успевают до 00:00 (сервер прислал на момент запроса — облачко могло провисеть).
function habitSnoozeSteps(opt, now) {
  if (now === null) return [];
  return (opt?.steps ?? []).filter((s) => Number.isInteger(s) && s > 0 && now + s < 1440);
}
function habitSnoozeHtml(steps) {
  return steps.map((s) => `<button data-s="${s}">${HABIT_SNOOZE_LABEL[s] ?? (s % 60 ? `${s} мин` : `${s / 60} ч`)}</button>`).join("")
    + `<button data-s="pick">Выбрать</button><button data-s="back" title="Назад" aria-label="Назад">←</button>`;
}
// «Выбрать»: поле времени (предложено ближайшее «через полчаса», по 15 минут), «Ок», «←» и строка для ошибки.
function habitSnoozePickHtml(now) {
  const t = (x) => `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
  const want = Math.min(1439, Math.ceil((now + 30) / 15) * 15);
  return `<input type="time" class="snooze-time" min="${t(Math.min(1439, now + 1))}" max="23:59" value="${t(want)}" aria-label="Во сколько напомнить">`
    + `<button data-s="ok" class="prop-yes">Ок</button><button data-s="back" title="Назад" aria-label="Назад">←</button><span class="snooze-err" role="alert"></span>`;
}
// Время из поля: пусто — «выберите»; не позже «сейчас» (в том числе 00:xx — это уже завтра) — нельзя.
function habitSnoozeCheck(value, now) {
  const m = /^(\d{2}):(\d{2})$/.exec(value ?? "");
  if (!m) return "Выберите время.";
  if (Number(m[1]) * 60 + Number(m[2]) <= now) return "Это время уже прошло. Отложить можно только на сегодня — до 00:00.";
  return "";
}
// Тело POST /api/habits/:id/snooze: через N минут ({in}) или к «ЧЧ:ММ» ({at}).
function habitSnoozeBody(day, s) {
  return typeof s === "number" ? { day, in: s } : { day, at: s };
}
// Текст облачка на втором шаге «Позже»: название привычки, под ним вопрос (просьба пользователя 29.11.2026). Без названия — один вопрос.
function habitSnoozeAsk(title) {
  return (title ? `<b>${esc(title)}</b>
` : "") + "Через сколько напомнить повторно?";
}
async function habitSnoozeStep(acts, { id, day, notice }) {
  const b = $("#bubble");
  const tx = $("#bubbleText");
  const first = [...acts.childNodes];
  let was = null; // вопрос, каким он был до второго шага: «←» с ряда шагов возвращает его вместе с кнопками
  const close = acts.querySelector('[data-i="close"]');
  let mine = first;
  let busy = false;
  let opt = null;
  let at = 0;
  let held = null; // поле времени держит клавиатуру окна: таймер, что отпустит её, когда поле пропадёт (облачко сменилось)
  const live = () => !b.classList.contains("hidden") && mine.length > 0 && mine[0].parentNode === acts; // облачко не сменилось
  const nowMin = () => habitSnoozeNow(opt, Date.now() - at);
  const release = () => {
    if (!held) return;
    clearInterval(held);
    held = null;
    maid.focusInput(false);
  };
  const done = (text, mood) => {
    release();
    b.dataset.ask = "";
    if (notice) inboxRead(notice);
    say(text, { ms: 5000, mood });
    maid.changed();
  };
  // Прежний ответ «Ещё нет»: сервер сам скажет, когда спросит снова (или почему нельзя — отмечено, завершена…).
  const old = async () => {
    try {
      done((await maid.api("POST", `/api/habits/${id}/mark`, { status: "later", day })).text, "bow");
    } catch (e) {
      say(errText(e), { kind: "error", ms: 6000 });
    }
  };
  // Второй шаг показан — вместо вопроса «…сегодня сделали?» название привычки и «Через сколько напомнить повторно?».
  // Название — из данных виджета; привычки там нет (данные ещё не пришли) — из самого вопроса. Печать вопроса обрывается
  // (буквы — сразу все, кольцо времени на ✕ запускается, как после печати), походка букв и обрезка текста сбрасываются.
  const ask = () => {
    if (was) return;
    const then = typing?.then;
    stopType();
    then?.();
    tx.querySelectorAll(".tw").forEach((sp) => sp.classList.add("on"));
    was = { html: tx.innerHTML, fx: tx.dataset.fx ?? "", fits: tx.dataset.fits ?? "" };
    const title = data?.habits?.find?.((v) => v.id === id)?.title ?? /^🔁\s*(.+?) — (?:сегодня|вчера) сделали\?/.exec(tx.textContent)?.[1] ?? "";
    tx.innerHTML = habitSnoozeAsk(title);
    tx.dataset.fx = tx.dataset.gait = tx.dataset.fits = "";
    tx.classList.remove("fxb");
  };
  const render = (html) => {
    release();
    ask();
    acts.innerHTML = html;
    if (close) acts.insertBefore(close, acts.querySelector(".snooze-err")); // ✕ с кольцом — тот же, справа (строка ошибки — под рядом)
    mine = [...acts.childNodes];
    acts.querySelectorAll("button[data-s]").forEach((x) => {
      x.onclick = () => choose(x.dataset.s);
      x.onkeydown = (e) => { if (e.key === "Escape") { e.stopPropagation(); choose("back"); } }; // Esc на кнопке шага — назад
    });
    placeBubble();
    fitBubble();
  };
  const showErr = (t, sound = true) => {
    const err = acts.querySelector(".snooze-err");
    if (err) err.textContent = t;
    if (sound) play("oops");
    fitBubble();
  };
  // Второй шаг. Сразу после запроса до полуночи не успеть даже 15 минут — прежний ответ (initial); позже (облачко провисело,
  // «←» из поля) — ряд без шагов («Выбрать», «←») и строка «до 00:00 не успеть», без запроса на сервер.
  const row = (initial = false) => {
    const steps = habitSnoozeSteps(opt, nowMin());
    if (!steps.length && initial) return old();
    render(habitSnoozeHtml(steps) + `<span class="snooze-err" role="alert"></span>`);
    if (!steps.length) showErr("До 00:00 уже не успеть 15 минут.", false);
  };
  const pick = () => {
    render(habitSnoozePickHtml(nowMin()));
    const inp = acts.querySelector(".snooze-time");
    inp.oninput = () => (acts.querySelector(".snooze-err").textContent = "");
    inp.onkeydown = (e) => {
      if (e.key === "Enter") choose("ok");
      else if (e.key === "Escape") { e.stopPropagation(); choose("back"); }
    };
    // Клавиатура окна — полю (как amendBox и формы): щелчок по нему держит её, уход фокуса мимо ряда — отпускает.
    inp.onmousedown = () => maid.focusInput(true);
    inp.onblur = (e) => { if (!acts.contains(e.relatedTarget) && !grabbed) release(); };
    maid.focusInput(true);
    held = setInterval(() => { if (inp.parentNode !== acts) release(); }, 500);
    inp.focus();
  };
  const go = async (s) => {
    if (busy) return;
    const now = nowMin();
    if (typeof s === "string") {
      const bad = habitSnoozeCheck(s, now);
      if (bad) return showErr(bad);
    } else if (now + s >= 1440) { // пока облачко висело, этот шаг перестал успевать — ряд заново и почему, без запроса
      row();
      return showErr("До 00:00 уже не успеть — выберите время раньше.");
    }
    busy = true;
    acts.classList.add("busy");
    try {
      const r = await maid.api("POST", `/api/habits/${id}/snooze`, habitSnoozeBody(day, s));
      acts.classList.remove("busy");
      // Облачко сменилось, пока ждали сервер, — ответ не затирает новое: только обновить данные и прочитать оповещение.
      if (!live()) {
        release();
        if (notice) inboxRead(notice);
        return maid.changed();
      }
      done(r.text, "bow");
    } catch (e) {
      busy = false;
      acts.classList.remove("busy");
      if (!live()) return release();
      const t = errText(e);
      // Время не подошло (прошло, за полночь) — остаться в поле времени и сказать почему; иное — ответом.
      if (live() && /время|00:00/.test(t)) {
        if (!acts.querySelector(".snooze-time")) pick();
        showErr(t);
      } else say(t, { ms: 6000 });
    }
  };
  const choose = (s) => {
    if (busy || !live()) return;
    if (s === "back") {
      if (acts.querySelector(".snooze-time")) return row();
      release();
      acts.replaceChildren(...first); // первый ряд — те же кнопки с теми же обработчиками
      mine = first;
      if (was) { // и прежний вопрос; походка букв (gait) не возвращается — иначе буквы впрыгнули бы заново
        tx.innerHTML = was.html;
        tx.dataset.fx = was.fx;
        tx.dataset.fits = was.fits;
        was = null;
      }
      placeBubble();
      return fitBubble();
    }
    if (s === "pick") return pick();
    if (s === "ok") return go(acts.querySelector(".snooze-time")?.value ?? "");
    return go(Number(s));
  };
  busy = true;
  acts.classList.add("busy");
  let fail = "";
  try {
    opt = await maid.api("GET", `/api/habits/${id}/snooze?day=${day}`);
    at = Date.now();
  } catch (e) {
    fail = errText(e);
  }
  busy = false;
  acts.classList.remove("busy");
  if (!live()) return;
  // Старый сервер (нет /snooze) — прежний ответ; отмечено, завершена, нет связи — так и сказать.
  if (fail) return /нет такого адреса|^сервер 404$/.test(fail) ? old() : say(fail, { ms: 6000 });
  row(true);
}

// --- печать текста в облачке: буквы появляются по одной, тихий «бип» на каждые 2–3 буквы (как речь персонажей в играх) ---
// Место под текст занято сразу (буквы просто невидимы), поэтому облачко не прыгает. Щелчок по облачку — весь текст сразу.
const TYPE_CPS = { slow: 22, normal: 35, fast: 60 }; // знаков в секунду (настройка «typeSpeed»)
// Высота «бипа» — своя у всех 11 эмоций сервера (personas.ts, EMOTIONS) и у местных (excited, love, angry, annoyed).
const TYPE_PITCH = { neutral: 1, happy: 1.18, proud: 1.1, worried: 0.92, stern: 0.78, sleepy: 0.7, surprised: 1.3, sad: 0.82, teasing: 1.08, awkward: 1.22, deadpan: 0.88,
  excited: 1.25, love: 1.12, angry: 0.78, annoyed: 0.85 };
// Походка букв по эмоции (style.css): как появляется каждая буква. Эмоции без своей походки — ближайшая из шести.
const TYPE_GAIT = { happy: "happy", excited: "happy", proud: "happy", love: "happy", stern: "stern", angry: "stern", annoyed: "stern",
  sad: "sad", sleepy: "sad", surprised: "surprised", awkward: "surprised", teasing: "teasing", neutral: "neutral", worried: "neutral", deadpan: "neutral" };
let typing = null;
let typeTimers = [];
function planType(box, speed, gait = false) {
  const chars = [];
  // gait — походка букв: буквы слова лежат в .gw (слово не рвётся на строки, буквы двигаются). Не у слов с характером
  // (у них своё движение) и не у слов длиннее 24 знаков (ссылки — им нужно переноситься где угодно).
  const walk = (n, fx = false) => {
    for (const c of [...n.childNodes]) {
      if (c.nodeType === 3) {
        const frag = document.createDocumentFragment();
        for (const part of gait && !fx ? c.data.split(/(\s+)/) : [c.data]) {
          const word = gait && !fx && part && !/\s/.test(part) && [...part].length <= 24 ? document.createElement("span") : null;
          if (word) word.className = "gw";
          for (const ch of part) {
            const sp = document.createElement("span");
            sp.className = "tw";
            sp.textContent = ch;
            (word ?? frag).appendChild(sp);
            chars.push(sp);
          }
          if (word) frag.appendChild(word);
        }
        c.replaceWith(frag);
      } else if (c.nodeType === 1 && !c.classList.contains("heard")) walk(c, fx || c.classList.contains("fx"));
    }
  };
  walk(box);
  wordfxPrep(box);
  // У помеченного слова (wordfx.js) свой темп: пауза перед ним, буквы медленнее или всё слово разом, пауза после.
  // Когда показать каждую букву: ровно по TYPE_CPS, после .!? — пауза 260 мс, после , ; : — 120 мс, перевод строки — 180 мс.
  const step = 1000 / ((TYPE_CPS[cfg.typeSpeed] ?? 35) * speed);
  let t = 0, tail = 0; // tail — когда кончится действие последнего помеченного слова (печать ждёт его и после последней буквы)
  const at = chars.map((sp) => {
    const now = t;
    const ch = sp.textContent;
    const pause = (/[.!?…]/.test(ch) ? 260 : /[,;:]/.test(ch) ? 120 : ch === "\n" ? 180 : 0) / speed;
    const fx = wordfxStep(sp, t, step, pause);
    if (fx) { t = fx.next; if (sp === sp._fx._last) tail = t; return fx.at; }
    t += step + pause;
    return now;
  });
  return { chars, at, total: Math.round(t), tail: Math.round(tail) };
}
function runType(tw, emotion) {
  const b = $("#bubble");
  const pitch = (TYPE_PITCH[emotion] ?? 1) * 640;
  /** @type {any} */
  const run = (typing = { i: 0, t0: performance.now(), timer: 0, then: null, n: 0 });
  b.classList.add("typing");
  const finish = (cut) => {
    if (typing !== run) return;
    clearInterval(run.timer);
    for (const sp of tw.chars) sp.classList.add("on");
    wordfxFinish($("#bubbleText"), cut === true);
    typing = null;
    b.classList.remove("typing");
    b.removeEventListener("click", skip, true);
    run.then?.();
  };
  // Щелчок во время печати — дописать сразу; карточки и кнопки тоже сразу.
  const skip = (e) => {
    e.stopPropagation();
    typeTimers.forEach(clearTimeout);
    typeTimers = [];
    b.querySelectorAll(".card, .prop-list").forEach((el) => (el.style.animationDelay = "0ms"));
    finish(true);
  };
  run.skip = skip;
  b.addEventListener("click", skip, true);
  // Длинный текст выше облачка: печать уходит под край — облачко листается за ней, пока его не листнули рукой
  // так, что последняя буква ушла под край (листнули вниз — снова листается и держит её у нижнего края).
  const box = b.querySelector(".bubble-text");
  let follow = true, want = 0;
  // Где буква стоит в строке — по её слову: сама буква ещё летит (походка, эффект слова), её сдвиг дёргал прокрутку.
  const spot = (sp) => (sp.closest(".gw, .fw") ?? sp).getBoundingClientRect();
  // Обычный таймер, а не кадры отрисовки: печать идёт и когда окно не перерисовывается.
  const tick = () => {
    if (typing !== run) return;
    if (b.classList.contains("hidden")) return;
    if (box && Math.abs(box.scrollTop - want) >= 2) {
      want = box.scrollTop;
      const last = tw.chars[run.i - 1];
      follow = !last || spot(last).bottom <= box.getBoundingClientRect().bottom + 4;
    }
    const t = performance.now() - run.t0;
    let shown = null;
    while (run.i < tw.chars.length && tw.at[run.i] <= t) {
      const sp = tw.chars[run.i++];
      sp.classList.add("on");
      if (/\S/.test(sp.textContent)) shown = sp;
      wordfxShown(sp);
    }
    if (shown && follow && box) {
      const last = spot(tw.chars[run.i - 1]), r = box.getBoundingClientRect();
      if (last.bottom > r.bottom || last.top < r.top) { box.scrollTop += last.bottom - r.bottom; want = box.scrollTop; }
    }
    // «Бип»: у буквы помеченного слова — свой (высота, громкость, частота), у обычной — на каждый третий такт.
    if (shown && !wordfxBlip(shown, run.n, pitch) && run.n % 3 === 0) typeBlip(pitch);
    if (shown) run.n++;
    if (run.i >= tw.chars.length && t >= (tw.tail ?? 0)) finish();
  };
  run.timer = setInterval(tick, 16);
}
// Сначала Рина договаривает, потом выезжает левая панель (решение владельца 01.12.2026): два движения сразу спорили за взгляд.
// Печати нет (выключена, «меньше движения») — сразу. Печать оборвали новым ответом — панели старого ответа нет.
function afterTyping(fn) {
  if (!typing) return fn();
  const then = typing.then;
  typing.then = () => { then?.(); fn(); };
}
function stopType() {
  typeTimers.forEach(clearTimeout);
  typeTimers = [];
  if (!typing) return;
  clearInterval(typing.timer);
  // Перехватчик щелчков снимается вместе с печатью: иначе после нового say() он съедал нажатия на кнопки.
  $("#bubble").removeEventListener("click", typing.skip, true);
  typing = null;
  $("#bubble").classList.remove("typing");
}
// «Бип» речи: короткий квадратный тон с мягким фильтром, высота чуть гуляет.
function typeBlip(base) {
  if (cfg.mute || cfg.typing === "quiet") return;
  try {
    actx ??= new AudioContext();
    const t = actx.currentTime + 0.002;
    const o = actx.createOscillator(), f = actx.createBiquadFilter(), g = actx.createGain();
    o.type = "square";
    o.frequency.setValueAtTime(base * (0.9 + Math.random() * 0.22), t);
    f.type = "lowpass";
    f.frequency.value = 2200;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.045, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
    o.connect(f).connect(g).connect(sfxOut());
    o.start(t);
    o.stop(t + 0.07);
  } catch {}
}

// --- вопрос «добавить?» (привычки из рассказа о распорядке, задачи из «надо бы…») ---
// Кнопка «Не надо» заполняется спокойной полосой (настройка «proposalWait», 12 с); пока курсор на облачке — пауза; дошла — «Не надо», облачко закрывается.
// Ответили в Telegram — облачко само закрывается (раз в 4 с спрашивает сервер).
let propRun = null;
function stopProposal() {
  if (!propRun) return;
  cancelAnimationFrame(propRun.raf);
  clearInterval(propRun.poll);
  propRun = null;
}
function startProposal(p) {
  const b = $("#bubble");
  const acts = $("#bubbleActions");
  const fill = acts.querySelector(".prop-no .fill");
  const wait = cfg.proposalWait * 1000;
  const run = (propRun = { id: p.id, left: wait, last: performance.now(), raf: 0, poll: 0, busy: false });
  const picked = () => {
    const boxes = [...$("#bubbleCards").querySelectorAll("input[data-pi]")];
    return boxes.length ? boxes.filter((x) => x.checked).map((x) => Number(x.dataset.pi)) : p.items.map((_, i) => i);
  };
  const decide = async (action, quiet = false) => {
    if (run.busy || propRun !== run) return;
    run.busy = true;
    const choice = action === "decline" ? [] : picked();
    if (action !== "decline" && !choice.length) {
      run.busy = false;
      play("oops");
      acts.classList.remove("shake");
      void acts.offsetWidth;
      return acts.classList.add("shake");
    }
    stopProposal();
    if (action === "decline") {
      popTone(-3, { vol: 0.12, soft: true });
      if (quiet) hideBubble();
    } else popTone(3);
    try {
      const r = await maid.api("POST", `/api/proposals/${p.id}`, { action, picked: action === "decline" ? undefined : choice });
      if (action === "decline" && quiet) return;
      if (r.done && action !== "decline") {
        say(r.text, { changes: r.changes ?? [], ms: 6000, sound: "ding", mood: rinaMood("reply_proposal_yes") });
        maid.changed();
      } else say(r.text, { ms: 4000 });
    } catch (e) {
      if (!quiet) say(errText(e), { kind: "error", ms: 6000, emotion: "worried" });
    }
  };
  acts.querySelectorAll("button[data-p]").forEach((btn) => (btn.onclick = () => decide(btn.dataset.p)));
  const tick = (t) => {
    if (propRun !== run) return;
    const dt = t - run.last;
    run.last = t;
    // Пауза, пока курсор на облачке (или облачко скрыто под свёрнутой панелью).
    if (!b.matches(":hover") && !b.classList.contains("hidden")) run.left -= dt;
    if (fill) fill.style.transform = `scaleX(${Math.min(1, 1 - run.left / wait)})`;
    if (run.left <= 0) return void decide("decline", true);
    run.raf = requestAnimationFrame(tick);
  };
  run.raf = requestAnimationFrame(tick);
  run.poll = setInterval(async () => {
    try {
      const now = await maid.api("GET", `/api/proposals/${p.id}`);
      if (propRun === run && now.status !== "open") {
        stopProposal();
        hideBubble();
      }
    } catch { /* нет связи — ждём */ }
  }, 4000);
}

// Кнопка, которая нажмётся сама (у наложения планов — «Оставить»): фон заполняется слева направо за wait мс,
// пока курсор на облачке — пауза; дошла — вспыхивает и нажимается (тот же onclick, что у щелчка).
let autoRun = null;
function stopAuto() {
  if (!autoRun) return;
  cancelAnimationFrame(autoRun.raf);
  clearTimeout(autoRun.press);
  autoRun = null;
}
function startAuto(btn, wait) {
  const b = $("#bubble");
  const fill = btn.querySelector(".fill");
  const run = (autoRun = { left: wait, last: performance.now(), raf: 0, press: 0 });
  const tick = (t) => {
    if (autoRun !== run) return;
    const dt = t - run.last;
    run.last = t;
    // Пишут поправку к этому ответу (amend.js) — тоже пауза: «Оставить» не нажмётся посреди поправки.
    if (!b.matches(":hover") && !b.classList.contains("hidden") && !amendHeld() && !sleepAskHeld()) run.left -= dt;
    fill.style.transform = `scaleX(${Math.min(1, 1 - run.left / wait)})`;
    if (run.left > 0) return void (run.raf = requestAnimationFrame(tick));
    btn.classList.add("pressed");
    run.press = setTimeout(() => autoRun === run && (stopAuto(), btn.click()), 380);
  };
  run.raf = requestAnimationFrame(tick);
}

// Время жизни облачка: у важных (см. say) кольцо вокруг ✕ тает к нулю; время вышло — облачко просто пропадает.
// Короткие реплики (без кольца) живут как раньше: целые, потом просто исчезают.
// Пока курсор на облачке — время стоит (кольцо замирает и становится ярче), увели — ещё не меньше LIFE_GRACE мс.
// Облачко под свёрнутой панелью (hidden) тоже ждёт.
const LIFE_GRACE = 2500;
const LIFE_RING = 2 * Math.PI * 10; // длина кольца (r = 10 в viewBox 24)
let life = null;
function stopLife() {
  if (life) cancelAnimationFrame(life.raf);
  life = null;
  $("#bubble").classList.remove("timed", "held");
}
function startLife(total, shown) {
  const b = $("#bubble");
  const ring = shown ? b.querySelector(".life-ring") : null;
  const run = (life = { left: total, last: performance.now(), raf: 0 });
  if (shown) b.classList.add("timed");
  const tick = (t) => {
    if (life !== run) return;
    const dt = t - run.last;
    run.last = t;
    // Держит и строка поправки (amend.js): в фокусе, с текстом или поправка ещё идёт.
    const held = b.matches(":hover") || amendHeld() || sleepAskHeld();
    if (held) run.left = Math.max(run.left, LIFE_GRACE);
    else if (!b.classList.contains("hidden")) run.left -= dt;
    b.classList.toggle("held", held);
    if (ring) ring.style.strokeDashoffset = String(LIFE_RING * (1 - Math.max(0, run.left) / total));
    if (run.left <= 0) return void hideBubble();
    run.raf = requestAnimationFrame(tick);
  };
  run.raf = requestAnimationFrame(tick);
}

// --- чат с горничной ---
// Отправленное встаёт в очередь над строкой и уходит по одному: поле сразу свободно, можно писать следующее.
// Не ушло (нет связи, сбой сервера, вход устарел) — сообщение остаётся в очереди и на этом компьютере: «Повторить»,
// «Отправить, когда появится связь» или само после нового входа (ревью Н-15). Уходит из очереди только при успехе или когда
// сервер сам сказал, что записал его заметкой. Повтор безопасен: у сообщения свой id, и он же — номер запроса (obKey):
// второй раз сервер его не запишет.
// Где лежит (ревью Н-21): список и небольшие сообщения — localStorage «maid.outbox»; голос и картинки (мегабайты) — IndexedDB
// «maid-outbox» (obDb), в списке от них только строка без тела (heavy). Тело уходит из списка, только когда IndexedDB
// подтвердила запись (m.idb); до того оно лежит в списке целиком, если влезает (до OB_LS_MAX, m.ls): на диске всегда есть хоть
// одна копия. Легло ли на диск — m.idb, m.ls и obLsOk (obOnDisk): плашка не говорит «сохранено», пока это не так.
const chatInput = $("#chatInput");
const OUTBOX_KEY = "maid.outbox";
const OB_LIGHT_MAX = 50_000; // тело длиннее (знаков JSON) — в IndexedDB, не в localStorage
const OB_LS_MAX = 400_000; // пока IndexedDB не подтвердила запись, тело до стольких знаков лежит и в списке (как до 04.12.2026)
let outbox = (() => {
  try {
    // Прервалось на отправке (закрыли виджет) — снова в очередь. Тяжёлые без тела — в IndexedDB: его достанет obHydrate.
    return (JSON.parse(localStorage.getItem(OUTBOX_KEY)) ?? []).map((m) => ({ ...m, state: m.state === "sending" ? "wait" : m.state, idb: !m.body && m.heavy ? true : undefined }));
  } catch { return []; }
})();
let pumping = false;
let obLsOk = true; // последняя запись списка в localStorage прошла
const obHeavy = (m) => Boolean(m.heavy || (m.body && (m.body.audio || m.body.images?.length || JSON.stringify(m.body).length > OB_LIGHT_MAX)));
/** Сообщение переживёт закрытие программы: список записан, а тяжёлое тело — в IndexedDB или целиком в списке. */
const obOnDisk = (m) => obLsOk && (!obHeavy(m) || m.idb === true || m.ls === true);
// Аккаунт, в который вошла программа (/api/today account; старый сервер — null). Сообщение помнит свой (m.acct): само в другой
// аккаунт не уходит (вошли под другим логином, вернулись из тестового) — «Не отправилось: вошли в другой аккаунт», «Повторить».
let obAcct = null;
const OB_OTHER = "вошли в другой аккаунт";
// Номер запроса — id сообщения (crypto.randomUUID): один на все повторы, сервер узнаёт дубль (main.js api, Idempotency-Key).
const obKey = (m) => (/^[\x21-\x7e]{8,100}$/.test(String(m.id ?? "")) ? { key: m.id } : undefined);
const OB_DB = "maid-outbox", OB_STORE = "bodies";
let obDbWait = null;
function obDb() {
  obDbWait ??= new Promise((ok, no) => {
    if (typeof indexedDB === "undefined") return no(new Error("нет IndexedDB"));
    const r = indexedDB.open(OB_DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(OB_STORE)) r.result.createObjectStore(OB_STORE); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error ?? new Error("IndexedDB не открылась"));
    r.onblocked = () => no(new Error("IndexedDB занята"));
  }).catch((e) => { obDbWait = null; throw e; }); // не открылась — в следующий раз пробуем снова
  return obDbWait;
}
/** Одна транзакция в хранилище тел: fn(store) → запрос или список запросов; ответ — их result, когда транзакция легла на диск. */
async function obTx(mode, fn) {
  const db = await obDb();
  return new Promise((ok, no) => {
    const tx = db.transaction(OB_STORE, mode, { durability: "strict" });
    const req = fn(tx.objectStore(OB_STORE));
    tx.oncomplete = () => ok(Array.isArray(req) ? req.map((q) => q.result) : req?.result);
    tx.onerror = tx.onabort = () => no(tx.error ?? new Error("IndexedDB: запись не прошла"));
  });
}
/** Тела, которых уже нет в очереди (ушло, удалили), — из IndexedDB вон. */
async function obPrune() {
  const keys = await obTx("readonly", (s) => s.getAllKeys());
  const gone = keys.filter((k) => !outbox.some((m) => m.id === k));
  if (gone.length) await obTx("readwrite", (s) => gone.map((k) => s.delete(k)));
}
/** Список очереди — в localStorage. Тяжёлое тело в нём — пока IndexedDB его не подтвердила (и если влезает); не влезло всё —
 *  тяжёлые без тела (их копия — только в IndexedDB, если легла). m.ls — тело сообщения сейчас целиком в списке. */
function obWriteList() {
  const strip = (m) => ({ ...m, body: null, heavy: true });
  const rowOf = ({ idb, pend, ls, unread, ...m }) => (obHeavy(m) && (idb === true || !m.body || JSON.stringify(m.body).length > OB_LS_MAX) ? strip(m) : m);
  let rows = outbox.map(rowOf);
  try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(rows)); obLsOk = true; } catch {
    rows = rows.map((r) => (obHeavy(r) ? strip(r) : r));
    try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(rows)); obLsOk = true; } catch { obLsOk = false; }
  }
  outbox.forEach((m, i) => { m.ls = obLsOk && Boolean(rows[i].body) && obHeavy(m); });
}
function saveOutbox() {
  // Тяжёлое тело — в IndexedDB (один раз на сообщение); легло — из списка его убирает obWriteList.
  obWriteList();
  for (const m of outbox) {
    if (!m.body || !obHeavy(m) || m.idb === true || m.pend) continue;
    m.heavy = true;
    m.pend = true;
    obTx("readwrite", (s) => s.put(m.body, m.id)).then(() => { m.idb = true; }, () => { m.idb = false; }).finally(() => {
      m.pend = false;
      if (!outbox.includes(m)) obPrune().catch(() => {}); // ушло, пока писали
      else obWriteList(); // тело на диске в IndexedDB — из списка его можно убрать
      drawOutbox();
    });
  }
  obPrune().catch(() => {});
}
/** После запуска: тела тяжёлых сообщений — из IndexedDB. Прочиталось, а тела нет (прошлый раз не легло на диск) — такого
 *  сообщения больше нет. Не прочиталось (база не открылась, ошибка чтения) — сообщения остаются как есть (m.unread, «читаю с
 *  диска»), строка в списке тоже: чтение повторяет obReread (отправка, «Повторить», раз в минуту). */
let obUnread = false, obReading = null;
async function obHydrate() {
  const need = outbox.filter((m) => !m.body);
  if (!need.length) return void (obUnread = false);
  let bodies;
  try { bodies = await obTx("readonly", (s) => need.map((m) => s.get(m.id))); } catch {
    obUnread = true;
    for (const m of need) m.unread = true;
    return;
  }
  obUnread = false;
  need.forEach((m, i) => { m.unread = false; if (bodies[i]) { m.body = bodies[i]; m.idb = true; } });
  outbox = outbox.filter((m) => m.body || !need.includes(m));
}
function obReread() {
  if (!obUnread || obReading) return;
  obReading = obHydrate().catch(() => {}).finally(() => {
    obReading = null;
    if (obUnread) return;
    saveOutbox();
    drawOutbox();
    pump();
  });
}
setInterval(obReread, 60_000);
const offline = (e) => /нет связи с сервером|сервер не ответил/.test(e?.message ?? "");
// Текст ошибки для облачка: без приставки Electron, «нет связи» — понятной фразой (что не получилось и что делать).
const errText = (e) => { const t = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "").replace(/^\u2063?\u2064?/, ""); return t === "нет связи с сервером" ? "Нет связи с сервером — не получилось. Попробуйте ещё раз, когда связь вернётся." : t === "сервер не ответил" ? "Сервер не ответил — не получилось. Попробуйте ещё раз." : t; };

// Нужна подписка (сервер ответил 402, main.js ставит перед текстом невидимый знак U+2063): текст горничной — иначе null.
// Это не «нет связи» и не выход со входа: вход остаётся.
const payNeed = (e) => { const t = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""); return t.startsWith("\u2063") ? t.slice(1).replace(/^\u2064/, "") : null; };
// Сервер отказал и ничего не записал (main.js KEEP_MARK U+2064: голос до распознавания, /ask, картинка без подписи) —
// сообщение остаётся в очереди «не отправлено» с «Повторить»; иначе (текст записан заметкой) его можно убрать.
const unsaved = (e) => /^\u2063?\u2064/.test(String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
// Сервер не принял ключ (main.js LOGIN_STALE, 401): ничего не выполнено — сообщение ждёт нового входа (state «login»).
// Рина на «ты» или «вы» — по характеру (ДИЗАЙН.md, решение 4): strict на «вы», kind, sassy, chill на «ты».
const obTy = () => ["kind", "sassy", "chill"].includes(data?.persona);
const loginGone = (e) => /^вход устарел/.test(String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
// Отказ, но текст сервер записал заметкой (402 и 429 с saved, pipeline.ts blocked: «…записала заметкой.») — сообщение дошло.
const savedNote = (e) => !unsaved(e) && /записала заметкой/.test(String(e?.message ?? e));
// Почему не ушло — строкой в плашке очереди: «нет связи с сервером», «сервер не ответил», «сбой на сервере» или слова сервера.
const whyOf = (e) => { const t = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "").replace(/^\u2063?\u2064?/, "").trim().replace(/\.$/, ""); return /^сервер \d+$/.test(t) ? "сбой на сервере" : /^[А-ЯЁ][а-яё]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t || "сбой на сервере"; };
// Кнопка под таким ответом: счёт Telegram открывает main (pay-open, только https://t.me/…), не окно.
function payButtons() {
  return [{ text: "⭐ Оформить подписку", run: async () => {
    const fail = await maid.openPay().catch((e) => errText(e));
    if (fail) say(fail, { ms: 6000, emotion: "worried" });
  } }];
}

function sendChat() {
  const text = chatInput.value.trim();
  if (!text && !pictures.length) return;
  const images = pictures.length ? pictures.map((p) => ({ data: p.data, mime: p.mime })) : undefined;
  chatInput.value = "";
  fitChat();
  setPictures([]);
  syncSend();
  const label = images ? `${images.length > 1 ? `📷×${images.length}` : "📷"} ${text}`.trim() : text;
  enqueue("/api/input", { text, images, id: crypto.randomUUID() }, label);
  chatInput.focus();
}
function enqueue(path, body, label, mini = false) {
  outbox.push({ id: body.id, path, body, label, state: "wait", at: Date.now(), mini, acct: obAcct });
  saveOutbox();
  play("send");
  drawOutbox();
  pump();
}
// Отправляет первое ждущее сообщение; дошло — следующее.
async function pump() {
  if (pumping) return;
  obReread(); // тела из IndexedDB при запуске не прочитались — пробуем снова (прочитались — pump позовут ещё раз)
  // Сообщение другого аккаунта (вошли под другим логином) само не уходит: «Повторить» — уже осознанно в нынешний.
  const other = outbox.filter((x) => x.state === "wait" && x.acct != null && obAcct != null && x.acct !== obAcct);
  if (other.length) {
    for (const x of other) Object.assign(x, { state: "failed", why: OB_OTHER, net: false });
    saveOutbox();
    drawOutbox();
  }
  const m = outbox.find((x) => x.state === "wait" && x.body);
  if (!m) return;
  pumping = true;
  m.state = "sending";
  drawOutbox();
  setState("think");
  say("…", { ms: 0 });
  let next = true;
  try {
    const r = await maid.api("POST", m.path, m.body, obKey(m));
    outbox = outbox.filter((x) => x !== m);
    remember(m.body.text || r.heard || m.label, r);
    say(r.text, { emotion: r.emotion, changes: r.changes ?? [], refs: r.refs ?? [], days: r.days ?? [], undo: r.undoable ? r.messageId : null, ms: 16000, sound: r.changes?.length ? "ding" : null, heard: r.heard, mood: heardMood(m.body?.text ?? r.heard, r), proposal: r.proposal, buttons: [...failedButtons(r), ...clashButtons(r)], stay: m.mini && collapsed, drawing: r.drawing });
    if (r.weather) wxFx(r.weather); // ответ на «какая погода?» — сцена погоды (weather.js)
    afterTyping(() => { lpOpen(r); sleepAskMount(r); }); // график записанного или ответа — в левой панели / ящике под карточкой (leftpanel.js), когда облачко допечатано
    maid.changed();
  } catch (e) {
    if (offline(e)) {
      // Связи нет — дальше по очереди тоже не пройдёт: все ждущие остаются на этом компьютере.
      for (const x of outbox) if (x === m || x.state === "wait") Object.assign(x, { state: x.auto ? "later" : "failed", why: whyOf(e), net: true });
      hideBubble();
      reactEv("net_lost"); // по умолчанию — звук oops и грусть 3,5 с
      // Свёрнут — развернуть: плашка «Не отправилось» видна (refoldLater не свернёт, пока она есть). Фоновый повтор ждущих связи
      // («Отправить, когда появится связь», раз в 20 с) плашки не даёт — свёрнутый виджет он не раскрывает.
      if (outbox.some((x) => x.state === "failed")) openForMessage();
      next = false;
    } else if (loginGone(e)) {
      // Вход устарел (401): ничего не выполнено, и дальше по очереди будет то же — все ждут нового входа (load → obRelogin).
      // Аккаунт запоминается: после входа в другой сами не уйдут (pump).
      for (const x of outbox) if (x === m || x.state === "wait") { x.state = "login"; x.acct ??= obAcct; }
      loadFail = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
      lastJson = "";
      render(); // вместо списка — форма входа; опрос встаёт до входа (poller)
      say(obTy() ? "Вход устарел, войди снова. Сообщение я придержала: уйдёт само после входа." : "Вход устарел, войдите снова. Сообщение я придержала: уйдёт само после входа.", { kind: "error", emotion: "worried", ms: 8000 });
      next = false;
    } else if (payNeed(e)) {
      // Пробная неделя или подписка кончились: облачко с кнопкой оплаты. Текст сервер записал заметкой — из очереди убрать;
      // не записал (голос, /ask, картинка) — оставить «не отправлено»: после оплаты — «Повторить».
      if (unsaved(e)) Object.assign(m, { state: "failed", why: whyOf(e), net: false });
      else outbox = outbox.filter((x) => x !== m);
      say(payNeed(e) + (unsaved(e) ? "\nСообщение осталось в очереди — после оплаты нажмите «Повторить»." : ""), { emotion: "neutral", ms: 30000, buttons: payButtons() });
      maid.changed();
    } else if (savedNote(e)) {
      // Лимит дня, а текст сервер записал заметкой — сообщение дошло: из очереди убрать.
      outbox = outbox.filter((x) => x !== m);
      say(errText(e), { kind: "error", emotion: "worried", ms: 8000, sound: "oops" });
      maid.changed();
    } else {
      // Любой другой отказ или сбой (5xx с меткой KEEP_MARK, 429 без записи, 4xx): не записано или неизвестно — сообщение
      // остаётся «не отправлено» с причиной в плашке и «Повторить» (с тем же номером дубля не будет).
      Object.assign(m, { state: "failed", why: whyOf(e), net: false });
      say(errText(e), { kind: "error", emotion: "worried", ms: 8000, sound: "oops" });
      openForMessage();
    }
  } finally {
    pumping = false;
    saveOutbox();
    drawOutbox();
    // Идёт поправка к ответу (amend.js) — она ещё думает: «думает» снимет ответ поправки.
    if (!amendFlying) setState(restState());
    if (next) pump();
  }
}
function retryOutbox(auto) {
  for (const x of outbox) if (x.state === "failed" || (auto === null && x.state === "later")) {
    // «Повторить» под «вошли в другой аккаунт» — человек решил отправить в нынешний.
    if (auto !== null && x.why === OB_OTHER) x.acct = obAcct;
    x.state = "wait";
    if (auto) x.auto = true;
  }
  saveOutbox();
  drawOutbox();
  pump();
}
/** Снова вошли (load прошёл, acct — аккаунт из /api/today): ждавшие входа уходят сами, если вошли в тот же аккаунт (pump). */
function obRelogin(acct = null) {
  if (acct != null) obAcct = acct;
  if (!outbox.some((x) => x.state === "login")) return;
  for (const x of outbox) if (x.state === "login") x.state = "wait";
  saveOutbox();
  drawOutbox();
  pump();
}
// «Отправить, когда появится связь»: раз в 20 секунд и при появлении сети пробуем снова.
setInterval(() => { if (outbox.some((x) => x.state === "later")) retryOutbox(null); }, 20_000);
window.addEventListener("online", () => { if (outbox.some((x) => x.state === "later")) retryOutbox(null); });

/** Правда о диске для плашки: всё ли из list переживёт закрытие программы. */
function obDiskNote(list) {
  const n = list.length, kept = list.filter(obOnDisk).length;
  if (kept === n) return n > 1 ? `Сообщения (${n}) сохранены на этом компьютере.` : "Сообщение сохранено на этом компьютере.";
  if (!kept) return n > 1 ? `Сообщения (${n}) пока только в памяти программы: не закрывайте её, пока они не уйдут.` : "Сообщение пока только в памяти программы: не закрывайте её, пока оно не уйдёт.";
  return `На этом компьютере сохранено ${kept} из ${n}. Остальные пока только в памяти программы: не закрывайте её, пока они не уйдут.`;
}
function drawOutbox() {
  const box = $("#chatQueue");
  const fails = outbox.filter((m) => m.state === "failed");
  const logins = outbox.filter((m) => m.state === "login");
  const rows = outbox.filter((m) => m.state !== "failed" && m.state !== "login");
  box.classList.toggle("hidden", !outbox.length);
  const mem = (m) => (m.unread ? `<span class="ob-note">читаю с диска</span>` : obOnDisk(m) || m.pend ? "" : `<span class="ob-note">только в памяти</span>`);
  const row = (m, i) => {
    const icon = m.state === "sending" ? `<span class="ob-spin"></span>` : m.state === "later" ? `<span class="ob-wait" title="Ждёт связи">⏳</span>` : `<span class="ob-dot"></span>`;
    const note = m.state === "later" ? `<span class="ob-note">ждёт связи</span>` : "";
    const drop = m.state === "sending" ? "" : `<button type="button" class="ob-drop" data-ob-drop="${esc(m.id)}" title="Убрать из очереди" aria-label="Убрать из очереди">✕</button>`;
    return `<div class="ob-row ${m.state}"><span class="ob-text" title="${esc(m.label)}">${icon}${esc(m.label)}</span>${note}${m.state === "later" || m.unread ? mem(m) : ""}${rows.length > 1 ? `<span class="ob-n">${i + 1}</span>` : ""}${drop}</div>`;
  };
  // Не ушедшие — карточкой с причиной: одна на всех — в заголовке, разные — у каждой строки.
  const whys = [...new Set(fails.map((m) => m.why || "нет связи с сервером"))];
  const failRow = (m, note = "") => `<div class="ob-row ${m.state}"><span class="ob-text" title="${esc(m.label)}">${esc(m.label)}</span>${note}${mem(m)}<button type="button" class="ob-drop" data-ob-drop="${esc(m.id)}" title="Удалить сообщение" aria-label="Удалить сообщение">✕</button></div>`;
  const fail = fails.length
    ? `<div class="ob-fail" role="alert"><div class="ob-msg">${whys.length === 1 ? `Не отправилось: ${esc(whys[0])}.` : "Не отправилось."} ${obDiskNote(fails)}</div>`
      + fails.map((m) => failRow(m, whys.length > 1 ? `<span class="ob-note">${esc(m.why || "нет связи с сервером")}</span>` : "")).join("")
      + `<div class="ob-acts"><button type="button" class="ob-retry" data-ob="retry">Повторить</button>${fails.some((m) => m.net !== false) ? `<button type="button" class="ob-later" data-ob="later">Отправить, когда появится связь</button>` : ""}</div></div>`
    : "";
  // Ждут нового входа: кнопок нет — форма входа в самой панели, после входа уйдут сами (obRelogin).
  const login = logins.length
    ? `<div class="ob-fail" role="alert"><div class="ob-msg">Не отправилось: вход устарел. ${logins.length > 1 ? "Сообщения уйдут сами" : "Сообщение уйдёт само"}, когда вы войдёте снова. ${obDiskNote(logins)}</div>`
      + logins.map((m) => failRow(m)).join("") + `</div>`
    : "";
  box.innerHTML = fail + login + rows.map(row).join("");
}
$("#chatQueue").addEventListener("click", (e) => {
  const drop = e.target.closest("[data-ob-drop]");
  if (drop) {
    outbox = outbox.filter((m) => m.id !== drop.dataset.obDrop || m.state === "sending");
    saveOutbox();
    return drawOutbox();
  }
  const b = e.target.closest("[data-ob]");
  if (b) retryOutbox(b.dataset.ob === "later");
});
drawOutbox();
// Что не ушло в прошлый раз — отправляется само: сначала тела голоса и картинок из IndexedDB.
obHydrate().catch(() => {}).then(() => { saveOutbox(); drawOutbox(); setTimeout(pump, 1500); });

// Последние ответы горничной (на этом компьютере): облачко исчезает, а ответ и «Отменить» остаются под рукой.
const HIST_KEY = "maid.history";
const HIST_MAX = 40;
let chatLog = (() => { try { return JSON.parse(localStorage.getItem(HIST_KEY)) ?? []; } catch { return []; } })();
function remember(me, r) {
  if (!r?.text) return;
  // changes — что записалось (кнопки разделов под ответом), day — день, в дневник которого вела запись.
  // refs — задачи, которые уже есть и о которых ответ (taskref.js). Названия — целиком (до 200): длинное плашка обрежет, а полное — в подсказке.
  const changes = (r.changes ?? []).slice(0, 12).map((c) => ({ kind: c.kind, title: String(c.title ?? "").slice(0, 200) }));
  const refs = taskRefsOf(r.refs);
  chatLog = [...chatLog, { at: Date.now(), me: String(me ?? "").slice(0, 400), reply: String(r.text).slice(0, 2000), undo: r.undoable ? r.messageId : null, pic: r.drawing?.id ?? null, changes, ...(refs.length ? { refs } : {}), day: data?.day ?? "" }].slice(-HIST_MAX);
  try { localStorage.setItem(HIST_KEY, JSON.stringify(chatLog)); } catch {}
  if (!$("#chatHist").classList.contains("hidden")) drawHistory();
}
const clockOf = (t) => new Date(t).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
// Ответ горничной в переписке. Что записалось — кнопками разделов (как карточки облачка), строки «📓 …» из текста тогда не
// повторяются (вопросы «Добавить?», «⚠ Сдвинуть?» остаются). «Отменить» — отдельной строкой под сообщением.
// У ответов до 0.1.39 changes нет — текст целиком, как был.
function herHtml(h, i) {
  const ch = h.changes?.length ? h.changes : null;
  const [first, ...rest] = String(h.reply).split("\n");
  const text = ch ? [first, ...rest.filter((l) => l.startsWith("⚠ ") || /\?\s*$/.test(l))].join("\n") : h.reply;
  // Плашка не шире облачка: название — в .chip-t (две строки, дальше многоточие, style.css), полностью — в подсказке.
  const refs = taskRefsOf(h.refs);
  const chips = ch || refs.length
    ? `<div class="h-chips">${(ch ?? []).map((c, j) => {
      const [icon, name] = KIND[c.kind] ?? ["•", c.kind];
      return `<button type="button" class="h-chip" data-h="${i}" data-c="${j}" title="${esc(name)}: ${esc(c.title)} — открыть в приложении">${icon} <span class="chip-t">${esc(c.title)}</span></button>`;
    }).join("")}${refs.map((r, j) => taskRefChipHtml(r, i, j)).join("")}</div>`
    : "";
  const undo = h.undo
    ? `<div class="h-acts">${h.undone ? `<span class="h-undone">отменено</span>` : `<button type="button" class="h-undo" data-h="${i}">↩ Отменить</button>`}</div>`
    : "";
  return `<div class="hm her">${tgHtml(text)}${h.pic ? `<img class="h-drawing" data-drawing="${Number(h.pic)}" alt="Картинка">` : ""}${chips}<i>${clockOf(h.at)}</i></div>${undo}`;
}
function drawHistory() {
  const box = $("#chatHist");
  box.innerHTML = chatLog.length
    ? chatLog.map((h, i) => (h.me ? `<div class="hm me">${esc(h.me)}<i>${clockOf(h.at)}</i></div>` : "")
      + herHtml(h, i)).join("")
    : `<div class="h-empty">Здесь будут последние ответы горничной.</div>`;
  box.scrollTop = box.scrollHeight;
  fillDrawings(box);
}
// Картинки в переписке: в localStorage лежит только id (картинка — сотни килобайт), сама картинка — с сервера, один раз за запуск
// (в кэше — обещание: перерисовка истории, пока картинка грузится, не просит её снова).
const drawingCache = new Map();
function fillDrawings(box) {
  for (const img of box.querySelectorAll("img[data-drawing]:not([src])")) {
    const id = Number(img.dataset.drawing);
    img.src = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=="; // пока грузится — пусто
    img.classList.add("loading");
    if (!drawingCache.has(id)) {
      const got = maid.api("GET", `/api/drawings/${id}`).then((d) => ({ src: `data:${d.mime};base64,${d.data}`, title: d.title || "" }));
      got.catch(() => drawingCache.delete(id)); // не загрузилась — в следующий раз спросить снова
      drawingCache.set(id, got);
    }
    drawingCache.get(id).then(({ src, title }) => {
      img.classList.remove("loading");
      img.title = title;
      img.onload = () => { if (box.scrollHeight - box.scrollTop - box.clientHeight < img.height + 60) box.scrollTop = box.scrollHeight; };
      img.onclick = () => img.classList.toggle("big");
      img.src = src;
    }, () => img.replaceWith(Object.assign(document.createElement("span"), { className: "h-drawing-gone", textContent: "🖼 картинка не загрузилась" })));
  }
}
// История встаёт на место списка задач (панель вытягивается, как с настройками) и занимает ровно свободное место:
// раньше она росла до 260 px поверх всего и выталкивала строку ввода за низ панели.
function toggleHistory(on = $("#chatHist").classList.contains("hidden")) {
  $("#chatHist").classList.toggle("hidden", !on);
  $("#chatHistBtn").classList.toggle("on", on);
  $("#w").classList.toggle("hist-open", on);
  if (on) drawHistory();
  fitHistory();
}
function fitHistory() {
  const box = $("#chatHist");
  const w = $("#w");
  if (box.classList.contains("hidden")) return void box.style.removeProperty("max-height");
  box.style.maxHeight = "60px";
  // Низ строки ввода при истории в 60 px — сколько до низа панели осталось, отдать истории.
  const chat = $("#chat");
  const free = w.clientHeight - parseFloat(getComputedStyle(w).paddingBottom) - (chat.offsetTop + chat.offsetHeight);
  box.style.maxHeight = `${Math.max(60, 60 + free)}px`;
  w.scrollTop = 0;
  box.scrollTop = box.scrollHeight;
}
addEventListener("resize", fitHistory);
$("#chatHistBtn").addEventListener("click", (e) => { e.preventDefault(); toggleHistory(); chatInput.focus(); });
chatInput.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#chatHist").classList.contains("hidden")) { e.preventDefault(); toggleHistory(false); } });
// Копировать из истории: выделенное (Ctrl+C или ПКМ) или всё сообщение (ПКМ без выделения) — без строки времени.
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); } catch { document.execCommand("copy"); }
  play("send");
}
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.code === "KeyC" && document.activeElement !== chatInput && histPicked()) { e.preventDefault(); copyText(histPicked()); }
});
$("#chatHist").addEventListener("contextmenu", (e) => {
  const msg = e.target.closest(".hm");
  const picked = histPicked();
  if (!msg && !picked) return;
  e.preventDefault();
  closePlanMenu();
  const whole = () => { const c = msg.cloneNode(true); c.querySelectorAll("i, button, .h-undone").forEach((x) => x.remove()); return c.textContent.trim(); };
  const menu = document.createElement("div");
  menu.className = "pl-menu";
  menu.innerHTML = (picked ? `<button type="button" data-act="sel">⧉ Копировать выделенное</button>` : "")
    + (msg ? `<button type="button" data-act="msg">⧉ Копировать сообщение</button>` : "");
  showPlanMenu(menu, e.clientX, e.clientY);
  menu.addEventListener("click", (ev) => {
    const act = ev.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    closePlanMenu();
    copyText(act === "sel" ? picked : whole());
  });
});
$("#chatHist").addEventListener("click", async (e) => {
  const ref = e.target.closest(".h-chip.ref");
  if (ref) {
    const r = taskRefsOf(chatLog[Number(ref.dataset.h)]?.refs)[Number(ref.dataset.r)];
    if (r && !goToTask(r.id)) drawHistory(); // задачи уже нет — плашка станет серой
    return;
  }
  const chip = e.target.closest(".h-chip");
  if (chip) {
    const h = chatLog[Number(chip.dataset.h)];
    const c = h?.changes?.[Number(chip.dataset.c)];
    if (c) maid.openSection(sectionOf(c, h.day || undefined));
    return;
  }
  const b = e.target.closest(".h-undo");
  if (!b) return;
  const h = chatLog[Number(b.dataset.h)];
  b.disabled = true;
  try {
    const r = await maid.api("POST", "/api/undo", { messageId: h.undo });
    h.undone = true;
    try { localStorage.setItem(HIST_KEY, JSON.stringify(chatLog)); } catch {}
    drawHistory();
    play("send");
    say(r.text, { ms: 6000, mood: rinaMood("reply_undo") });
    maid.changed();
  } catch (err) {
    b.disabled = false;
    play("oops");
    say(errText(err), { kind: "error", ms: 6000 });
  }
});

// Картинки к сообщению (до PICS_MAX): скрепка, Ctrl+V в строке или перетащить на виджет.
// Ряд миниатюр над строкой ввода; уходят с ближайшим Enter, подпись — по желанию.
const PICS_MAX = 6;
let pictures = [];
function setPictures(list) {
  pictures = list;
  const box = $("#chatPics");
  box.classList.toggle("hidden", !list.length);
  box.replaceChildren(...list.map((p, i) => {
    const el = document.createElement("div");
    el.className = "pic";
    el.innerHTML = `<img alt="" /><button type="button" title="Убрать картинку" aria-label="Убрать картинку">✕</button>`;
    el.querySelector("img").src = p.url;
    el.querySelector("button").addEventListener("click", (e) => { e.preventDefault(); setPictures(pictures.filter((_, j) => j !== i)); chatInput.focus(); });
    return el;
  }));
  chatInput.placeholder = list.length ? "Подпись к картинкам (можно пусто) — Enter" : "Скажи горничной…";
  syncSend();
  if (list.length) chatInput.focus();
}
async function attachFiles(files) {
  files = [...files];
  if (!files.length) return;
  const room = PICS_MAX - pictures.length;
  if (room <= 0) return say(`Больше ${PICS_MAX} картинок за раз не возьму.`, { emotion: "worried", ms: 4000 });
  try {
    const shrunk = await Promise.all(files.slice(0, room).map((f) => shrinkImage(f)));
    setPictures([...pictures, ...shrunk]);
    reactEv("net_pics");
    if (files.length > room) say(`Взяла ${room}, больше ${PICS_MAX} за раз нельзя.`, { emotion: "worried", ms: 4000 });
  } catch { say("Не получилось открыть картинку.", { emotion: "worried", ms: 5000, sound: "oops" }); }
}
$("#chatClip").addEventListener("click", () => { maid.focusInput(true); $("#chatFile").click(); });
$("#chatFile").addEventListener("change", (e) => { attachFiles(e.target.files); e.target.value = ""; });
chatInput.addEventListener("paste", (e) => {
  const f = imagesFrom(e.clipboardData);
  if (f.length) { e.preventDefault(); attachFiles(f); }
});
document.addEventListener("drop", (e) => attachFiles(imagesFrom(e.dataTransfer)));
// Реакция на сказанное, что бы ни ответил сервер: пошлое (запись про секс и т. п.) — довольная ухмылка,
// даже если записалось; благодарность без записи — смущённо рада.
const LEWD = /(?<![а-яё])(секс|интим|пошл|переспа|трах|минет|кунилин|оральн|голая|голый|голышом|раздел[аи]сь|эрот|порн|оргазм|возбужд|похот|дроч|мастурб|сиськ|задниц|презерватив|в постел[иь] с)/i;
// Разбор не удался (модель не ответила): «Повторить» сейчас или «Оставить заметкой». Сервер и сам повторит через 2, 10 и 30 мин.
// План лёг на занятое время: «Сдвинуть на 15:00» (если есть куда) и «Оставить» — как кнопки в Telegram (/api/clash).
function clashButtons(r) {
  const c = r.clash;
  if (!c) return [];
  const act = async (action) => {
    try {
      const x = await maid.api("POST", "/api/clash", { messageId: r.messageId, eventId: c.eventId, withId: c.withId, action });
      say(x.text, { ms: 5000, sound: action === "shift" ? "ding" : null });
      maid.changed();
    } catch (e) {
      say(errText(e), { kind: "error", ms: 6000, emotion: "worried" });
    }
  };
  // «Оставить» заполняется и нажимается сама через cfg.clashWait секунд — молчание и есть «оставить».
  return [...(c.shiftTo ? [{ text: `➜ Сдвинуть на ${c.shiftTo}`, run: () => act("shift") }] : []), { text: "Оставить", run: () => act("keep"), auto: cfg.clashWait }];
}
function failedButtons(r) {
  if (!r.failed) return [];
  const act = async (what) => {
    try {
      const x = await maid.api("POST", `/api/messages/${r.messageId}/${what}`);
      if (what === "note") say(x.text, { ms: 5000, sound: "ding" });
      else say(x.text, { emotion: x.emotion, changes: x.changes ?? [], refs: x.refs ?? [], days: x.days ?? [], undo: x.undoable ? x.messageId : null, ms: 16000, sound: x.changes?.length ? "ding" : null, proposal: x.proposal, buttons: [...failedButtons(x), ...clashButtons(x)] });
      maid.changed();
    } catch (e) {
      say(errText(e), { kind: "error", ms: 6000, emotion: "worried" });
    }
  };
  return [{ text: "🔁 Повторить", run: () => act("retry") }, { text: "📝 Оставить заметкой", run: () => act("note") }];
}
// Сказал то, чего лучше было не говорить (сервер пометил ответ эмоцией awkward), или сам просит забыть — «стирает память».
const UNSAY = /(?<![а-яё])((?<!не )забудь|я этого не говорил|я ничего не говорил|(ты|вы) (этого|ничего) не слышал|сделай(те)? вид,? что|этого разговора не было|проехали|зря (я )?(это )?(сказал|написал|ляпнул)|ляпнул[аи]? лишн|сболтнул|не стоило (мне )?(это(го)? )?говорить|никому не (говори|рассказывай))/i;
const EGG_PRAISE = /(?<![а-яё])((ты|вы) (у меня )?(такая )?(молодец|умница|умничка|лучшая|чудо|прелесть)|хорошая работа|отличная работа)/i;
// «Это секрет», «только между нами» — «тсс, это наш секрет»; сильнее записи, как пошлое.
const EGG_SECRET = /(?<![а-яё])(никому не (говори|рассказывай)|(это|наш|мой|большой) секрет(?!ар)|по секрету|между нами|наша (маленькая )?тайна)/i;
const EGG_NIGHT = /(?<![а-яё])(спокойной ночи|доброй ночи|сладких снов|я спать)(?![а-яё])/i;
const EGG_TEA = /(?<![а-яё])(ча[йю]\s*\?|по чаю|попь[её]м чаю|выпьем чаю|чайку)/i;
// Поза — из набора Рины (words_*); выключенная пасхалка — undefined: облачко берёт позу как обычно (по записи или эмоции).
function heardMood(text, r) {
  if (r?.emotion === "awkward") return rinaPose("words_awkward");
  // Снова те же грабли, о которых она предупреждала (эмоция сервера deadpan) — пустой взгляд; сильнее записи.
  if (r?.emotion === "deadpan") return rinaPose("words_deadpan");
  if (!text) return null;
  if (UNSAY.test(text)) return rinaPose("words_forget");
  if (LEWD.test(text)) return rinaPose("words_lewd");
  if (EGG_SECRET.test(text)) return rinaPose("words_secret");
  if (r.changes?.length) return null;
  if (/спасиб|благодар/i.test(text)) return rinaPose("words_thanks");
  // Слова-пасхалки: каждая показывает свою анимацию (и открывает её карточку в альбоме).
  if (EGG_PRAISE.test(text)) return rinaPose("words_praise");
  if (EGG_NIGHT.test(text)) return rinaPose("words_night");
  if (EGG_TEA.test(text)) return rinaPose("words_tea");
  return null;
}

// --- голосом: щелчок по микрофону — запись, ещё щелчок (или Enter) — отправить, Esc — отменить ---
const mic = $("#chatMic");
let micTick = 0;
// Микрофон выключен (на наушниках) или выбран не тот: волна ровная. 5 с такой записи — сказать сразу, запись не прерывать
// (одно предупреждение на запись); вся запись — тишина — на сервер не уходит (Voice.stop → { silent }).
const MIC_HINT = "Ничего не слышу — проверьте свой микрофон: может, он выключен на наушниках или выбран не тот.";
let micWarned = false;
function micCheck() {
  if (micWarned || !Voice.on || Voice.seconds < 5 || !Voice.hushed) return;
  micWarned = true;
  say(MIC_HINT, { emotion: "worried", ms: 8000, sound: "oops" });
}
// Кнопка справа: пусто — микрофон; есть текст или картинки, или идёт запись — превращается в «отправить».
// Метки над строкой, пока пишешь (marks.js): какой день, время и сумму поняла строка. День — сервера (data.day), время — на часах.
// Прячутся при записи голоса и открытой истории (style.css). На свёрнутой карточке меток нет: там им нет места.
// Строка набрана не в той раскладке (layout.js) — вместо меток плашка с русским текстом; щелчок заменяет строку (Ctrl+Z — назад).
function syncMarks() {
  if (typeof layoutShow === "function" && layoutShow($("#chatLayout"), chatInput, () => fitChat())) {
    $("#chatMarks").classList.add("hidden");
    $("#chatMarks").dataset.key = "";
    return;
  }
  if (typeof draftMarksShow !== "function") return;
  draftMarksShow($("#chatMarks"), chatInput.value, data?.day ? { ...draftNow(), today: data.day } : draftNow());
}
function syncSend() {
  if (typeof syncHints === "function") syncHints(); // запись голоса, картинки, текст — подсказки над строкой уходят (hints.js)
  syncMarks();
  const ready = Voice.on || Boolean(chatInput.value.trim()) || pictures.length > 0;
  $("#chat").classList.toggle("ready", ready);
  $("#chatSend").title = Voice.on ? "Отправить запись (Enter)" : "Отправить (Enter)";
}
function micUi(on) {
  chatBox.classList.toggle("recording", on);
  syncSend();
  clearInterval(micTick);
  if (!on) return;
  const time = chatBox.querySelector(".rec-time");
  micWarned = false;
  const show = () => { time.textContent = Voice.clock(); micCheck(); };
  show();
  micTick = setInterval(show, 250);
  Voice.wave(chatBox.querySelector(".rec-wave"), "#cdbcff");
}
async function toggleMic() {
  if (!Voice.on) {
    try {
      await Voice.start(toggleMic);
    } catch (e) {
      return say(`Нет доступа к микрофону: ${e.message}`, { emotion: "worried", ms: 8000, sound: "oops" });
    }
    micUi(true);
    chatInput.focus();
    return;
  }
  micUi(false);
  const v = await Voice.stop();
  syncSend(); // запись кончилась только сейчас — справа снова микрофон (в micUi(false) Voice.on ещё был true)
  if (v?.silent) return void say(MIC_HINT, { emotion: "worried", ms: 8000, sound: "oops" });
  if (v) enqueue("/api/voice", { ...v, id: crypto.randomUUID() }, "🎙 Голосовое сообщение");
}
mic.addEventListener("click", (e) => { e.preventDefault(); toggleMic(); });
const dropRecording = () => Voice.cancel().then(() => { micUi(false); play("oops"); });
// Пока идёт запись, строки ввода нет: Enter — отправить, Esc — удалить ловятся на всём окне.
document.addEventListener("keydown", (e) => {
  if (!Voice.on) return;
  if (e.key === "Escape") { e.preventDefault(); dropRecording(); }
  else if (e.key === "Enter") { e.preventDefault(); toggleMic(); }
});
document.querySelector("#chat .rec-trash").addEventListener("click", (e) => { e.preventDefault(); dropRecording(); });
$("#chat").onsubmit = (e) => { e.preventDefault(); if (Voice.on) toggleMic(); else sendChat(); };
// Окно «сквозное» и без фокуса: навёл на строку чата — окно принимает мышь и клавиатуру, ушёл и не печатаешь — отдаёт.
const chatBox = $("#chat");
// Наведение только готовит окно (main.js делает его фокусируемым), фокус забирается щелчком — не крадём его у игры от одного наведения.
// В истории щелчок не уводит в строку ввода — там выделяют текст; окну нужна только клавиатура (Ctrl+C).
const inHist = (el) => el?.closest?.("#chatHist") && !el.closest("button");
chatBox.addEventListener("mousedown", (e) => {
  maid.focusInput(true);
  if (e.button !== 0 || inHist(e.target)) return;
  chatInput.focus();
  setTimeout(() => chatInput.focus(), 30);
});
const histPicked = () => { const sel = getSelection(); return !sel.isCollapsed && $("#chatHist").contains(sel.anchorNode) ? sel.toString() : ""; };
chatBox.addEventListener("mouseleave", () => { if (document.activeElement !== chatInput && !grabbed && !histPicked()) maid.focusInput(false); });
chatInput.addEventListener("blur", () => { if (!grabbed) maid.focusInput(false); });
// Enter — отправить, Shift+Enter — новая строка; поле растёт по тексту (до пяти строк, дальше прокрутка).
function fitChat() {
  chatInput.style.height = "auto";
  chatInput.style.height = `${chatInput.scrollHeight + 2}px`;
}
chatInput.addEventListener("input", () => { fitChat(); syncSend(); });
chatInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape") return pictures.length ? setPictures(pictures.slice(0, -1)) : chatInput.blur();
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $("#chat").requestSubmit();
  }
});
function hideBubble() {
  if (moodOfBubble) {
    moodOfBubble = false;
    clearTimeout(moodTimer);
    moodUntil = 0;
    settle();
  }
  stopType();
  stopLife();
  stopProposal();
  stopAuto();
  sleepAskHide(); // вопрос о времени сна (sleepask.js)
  amendHide(); // строка поправки отпускает фокус, черновик стирается (amend.js)
  bubblefxExit(); // превращённое облачко уходит по-своему: стекает, падает сдутым, роняет цветы (bubblefx.js)
  $("#bubble").classList.add("hidden");
  maid.hover(false);
  $("#inbox").classList.remove("away");
  refoldLater();
}

// Свёрнутый виджет и сообщение горничной: разворачивается, показывает его и, когда облачко ушло, сворачивается обратно.
// Если вы за это время сами взялись за панель (щелчок, чат, курсор на ней) — остаётся развёрнутым.
let autoOpened = false;
let refoldTimer = 0;
function openForMessage() {
  clearTimeout(refoldTimer);
  if (!collapsed) return;
  autoOpened = true;
  foldAnimated(false);
}
function refoldLater() {
  if (!autoOpened) return;
  clearTimeout(refoldTimer);
  refoldTimer = setTimeout(function again() {
    if (!autoOpened || collapsed) return (autoOpened = false);
    if (!$("#bubble").classList.contains("hidden")) return; // новое сообщение — ждём, когда уйдёт и оно
    // Курсор на панели или в чате (или в строке поправки, amend.js) что-то пишут — не трогаем, пока не отпустят.
    if ($("#w").matches(":hover") || document.activeElement === chatInput || chatInput.value.trim() || amendHeld() || sleepAskHeld()) return (refoldTimer = setTimeout(again, 1500));
    // Висит плашка «Не отправилось» (очередь чата) — тоже ждём: свернуть — значит спрятать ошибку.
    if (outbox.some((x) => x.state === "failed" || x.state === "login")) return (refoldTimer = setTimeout(again, 1500));
    autoOpened = false;
    foldAnimated(true);
  }, 900);
}
// Взялись за панель — она ваша: остаётся развёрнутой и после перезапуска.
$("#w").addEventListener("pointerdown", () => { if (autoOpened) { autoOpened = false; saveFold(); } });

// --- панель ---
// Минут до начала плана — с его датой: в списке ближайших планов есть и планы следующего дня.
function planStart(e) {
  const [y, mo, d] = e.date_iso.split("-").map(Number);
  const [h, m] = e.time.split(":").map(Number);
  return new Date(y, mo - 1, d, h, m);
}
function minutesUntil(e) {
  if (!e.time) return null;
  const now = new Date();
  now.setSeconds(0, 0);
  return Math.round((+planStart(e) - +now) / 60000);
}

// «Горение» ближайшего плана: начался, горничная сказала «⏰ Пора», а ответа нет — плашка тлеет (0–5 мин), потом горит (5–15),
// дальше — ровная оранжевая обводка, без мигания. За 10 мин до начала — один мягкий всплеск. Ответ (👌 Окей в облачке, ✓ или
// ⏰ «Через 10 мин» на плашке, отметка в панели планов) гасит огонь. Ответы — в localStorage «maid.planAck»: {"дата:id": "ok" | до-когда-отложено}.
const HERO_FAR = 180; // мин до начала: ближе — ближайший план выделенной плашкой, дальше — первой строкой ленты
const NEXT_WINDOW = 24; // ч: столько вперёд смотрит список ближайших планов
const HOL_DAYS = 14; // дней вперёд у значка праздников в шапке
/** Значок праздников в шапке (решение 52, ревью ленты v2, Ш1; решение 56): важные даты с сегодня на HOL_DAYS дней вперёд, не
 *  убранные, ближайшие первыми. Сегодня — значок яркий и пишет «сегодня»; ближайшая не дальше lead дней (cfg.dateLead, «Важные
 *  даты» в настройках; 0 — «в тот день») — яркий, «завтра» / «через 3 дн.»; иначе — сколько дат впереди. Пусто — null. */
function holChip(all, day, lead, hidden) {
  const list = (all ?? []).filter((d) => {
    const n = daysFrom(day, d.on);
    return n >= 0 && n <= HOL_DAYS && !hidden.has(dateKey(d));
  }).sort((a, b) => a.on.localeCompare(b.on));
  if (!list.length) return null;
  const n = daysFrom(day, list[0].on);
  const hot = n === 0 || n <= lead;
  return { list, hot, icon: DATE_ICON[list[0].type] ?? DATE_ICON.other, text: hot ? (n === 0 ? "сегодня" : n === 1 ? "завтра" : `через ${n} дн.`) : String(list.length) };
}
// Значок 🎂 в шапке под датой, рядом с погодой: наведение — список на HOL_DAYS дней (.hol-pop), щелчок — панель планов на день
// ближайшей даты, её карточка вспыхивает (clock.js togglePlansOn).
function drawHolChip(hol) {
  const el = $("#holChip");
  if (!el) return;
  el.classList.toggle("hidden", !hol);
  $("#head")?.classList.toggle("hol-on", Boolean(hol));
  if (!hol) return void (el.dataset.sig = "");
  const sig = JSON.stringify([hol.text, hol.hot, hol.list.map(dateKey)]);
  if (el.dataset.sig === sig) return; // опрос раз в 5 с — не пересобирать открытый список
  el.dataset.sig = sig;
  el.classList.toggle("hot", hol.hot);
  el.dataset.day = hol.list[0].on;
  el.dataset.date = dateKey(hol.list[0]);
  const when = (d) => {
    const n = daysFrom(data.day, d.on);
    return n === 0 ? "сегодня" : n === 1 ? "завтра" : n < 7 ? `${WD_SHORT[wdOf(d.on)]} ${Number(d.on.slice(8))}` : `${Number(d.on.slice(8))} ${MONTH_SHORT[Number(d.on.slice(5, 7)) - 1]}`;
  };
  el.innerHTML = `${esc(hol.icon)} ${esc(hol.text)}<span class="hol-pop">${hol.list.map((d) => `<span class="hol-r"><b>${esc(when(d))}</b><span>${DATE_ICON[d.type] ?? DATE_ICON.other} ${esc(d.title)}</span></span>`).join("")}</span>`;
}
$("#holChip")?.addEventListener("click", (ev) => {
  const el = ev.currentTarget;
  if (el.dataset.day) togglePlansOn(el.dataset.day, `[data-date="${el.dataset.date}"]`, true);
});
/** Дела дня без времени для ленты планов (решение 51): планы на сегодня без часа (не отмеченные и не отменённые) и открытые
 *  задачи со сроком ровно «сегодня» (без только что отмеченных — done). Висят в конце планов дня до конца дня;
 *  задачи из списка «Задачи» в этот день уходят. Просроченные остаются в «Задачах». */
function dayLoose(events, tasks, day, done) {
  return {
    plans: (events ?? []).filter((e) => !e.time && e.date_iso === day && (!e.status || e.status === "active")),
    tasks: (tasks ?? []).filter((t) => t.due_date === day && !done.has(t.id)),
  };
}
/** Подпись черты дня в ленте (решение 55, З1): «Завтра, чт 3», дальше — «пт 4». */
function daySep(iso, day) {
  const wd = `${WD_SHORT[wdOf(iso)]} ${Number(iso.slice(8))}`;
  return daysFrom(day, iso) === 1 ? `Завтра, ${wd}` : wd;
}
const HEAT_SMOLDER = 5, HEAT_BURN = 15, HEAT_SOON = 10;
let planAcks = {};
try { planAcks = JSON.parse(localStorage.getItem("maid.planAck") ?? "{}") ?? {}; } catch {}
const ackKey = (e) => `${e.date_iso}:${e.id}`;
function ackPlan(e, until = "ok") {
  for (const k of Object.keys(planAcks)) if (!k.startsWith(`${e.date_iso}:`)) delete planAcks[k]; // вчерашнее не копить
  planAcks[ackKey(e)] = until;
  try { localStorage.setItem("maid.planAck", JSON.stringify(planAcks)); } catch {}
}
// null — спокойно; "soon" — скоро начало; "smolder" | "burn" | "settled" — начался без ответа.
function planHeat(e) {
  if (!e?.time || (e.status && e.status !== "active")) return null;
  const m = minutesUntil(e);
  if (m > HEAT_SOON) return null;
  if (m > 0) return { level: "soon" };
  const ack = planAcks[ackKey(e)];
  if (ack === "ok" || (typeof ack === "number" && Date.now() < ack)) return null;
  const late = (Date.now() - Math.max(planStart(e).getTime(), typeof ack === "number" ? ack : 0)) / 60000;
  return { level: late < HEAT_SMOLDER ? "smolder" : late < HEAT_BURN ? "burn" : "settled" };
}
/** Сегодняшний план, который прошёл (начался больше 30 мин назад и из ленты ушёл), но не отмечен: не сделан и без ответа
 *  (✓, «Окей»). Самый поздний — одной бледной строкой с ✓ над лентой, до отметки или конца дня; иначе null. */
function missedPlan(events, acks) {
  const gone = events.filter((e) => e.time && minutesUntil(e) <= -30 && (!e.status || e.status === "active") && acks[ackKey(e)] !== "ok");
  return gone.sort((a, b) => +planStart(a) - +planStart(b)).at(-1) ?? null;
}
const heatSeen = new Map(); // id → последний показанный уровень: тревога горничной — по разу
// Разовые вспышки плашки — по часам, чтобы перерисовка (раз в 5 с) не обрывала их: всплеск «скоро» и дымок погашенного огня.
const HERO_FLASH = 1400;
const heroFlash = new Map(); // id → { kind: "soon", at }
function quench(e, until) {
  ackPlan(e, until);
  render();
}
// Облачко «⏰ Пора: Спортзал» → «Окей»: ответ на начавшиеся планы, чьё название в тексте (не нашлось — на последний начавшийся).
function ackStarted(text) {
  const started = (data?.events ?? []).filter((e) => e.time && minutesUntil(e) <= 0);
  const hit = started.filter((e) => text.includes(e.title));
  for (const e of hit.length ? hit : started.slice(-1)) quench(e);
}
// ПКМ по плану в ленте «Дальше» (ближайший, строки, прошедший план) — то же меню, что у карточки в панели планов
// (clock.js openPlanMenu): повтор, время, перенести или копия на завтра, переименовать, «✓ Состоялось», «× Убрать из планов».
// Строки важных дат — без меню (data-date). Планы следующего дня в ленте — из data.upcoming.
$("#next").addEventListener("contextmenu", (ev) => {
  const nx = ev.target.closest(".nx[data-id]");
  if (!nx || nx.dataset.date || !data) return;
  if (nx.dataset.task) {
    // Задача дня — меню задачи, как в списке «Задачи»: переименовать, перенести, удалить с «↩ Вернуть»…
    const t = (data.tasks ?? []).find((x) => x.id === Number(nx.dataset.task));
    if (!t) return;
    ev.preventDefault();
    return openTaskMenu({ task: true, id: t.id, title: t.title, date_iso: t.due_date ?? data.day }, nx, ev.clientX, ev.clientY,
      () => doneDayTask(t.id, null));
  }
  const e = [...(data.events ?? []), ...(data.upcoming ?? [])].find((x) => x.id === Number(nx.dataset.id));
  if (!e) return;
  ev.preventDefault();
  openPlanMenu(e, nx, ev.clientX, ev.clientY);
});

// Галочка задачи дня в ленте планов: квадратик вдавливается с брызгами, опыт, строка уходит из ленты (к сделанным в «Задачах»),
// потом сервер. Не прошло — опыт назад, облачко с ошибкой, лента перечитывается.
async function doneDayTask(id, el) {
  const t = (data?.tasks ?? []).find((x) => x.id === id);
  if (!t || doneNow.has(id)) return;
  if (el) { el.classList.add("done", "pressed"); el.textContent = "✓"; burst(el); xpGain(el, "task"); }
  popTone(4);
  reactEv("task_done");
  keepDone(id, t.title);
  countDone(data.day);
  answeredInList(`t:${id}`);
  setTimeout(render, 450);
  try {
    await maid.api("POST", `/api/tasks/${id}`, { status: "done" });
    if (el) xpSent();
    maid.changed();
  } catch (err) {
    if (el) xpUndo("task");
    forgetDone(id);
    play("oops");
    say(errText(err), { kind: "error", ms: 6000 });
    load();
  }
}

// Щелчок по заголовку «Привычки» / «Задачи» сворачивает список (решение 53): остаётся заголовок со счётом и стрелкой ▸;
// ещё щелчок — разворачивает. Помнит это окно (localStorage «maid.folded»), счёт и «Всё на сегодня» не меняются.
const folded = (() => { try { return JSON.parse(localStorage.getItem("maid.folded") ?? "{}") ?? {}; } catch { return {}; } })();
// Кружок привычки, квадратик задачи и заголовок «Привычки» / «Задачи» — кнопки (ревью Д-08, 04.12.2026): Tab доходит до них,
// Enter и пробел отмечают и сворачивают (щелчок кнопки — тот же обработчик #body). Подпись — с названием: «Сделано: Зарядка»,
// как у TaskBox на сайте; подсказка (title) — прежняя. Счётчик «2/5» у «Задач» — своя кнопка рядом, не внутри.
const tickBtn = (cls, attrs, label, inner = "", tip = "") =>
  `<button type="button" class="${cls}" ${attrs} aria-label="${esc(label)}"${tip ? ` title="${esc(tip)}"` : ""}>${inner}</button>`;
const foldBtn = (key, text) => `<button type="button" class="fold-t" data-fold-btn="${key}" aria-expanded="${folded[key] ? "false" : "true"}">${esc(text)}</button>`;
// Список пересобирается целиком (опрос, отметка): кнопка в фокусе — по её data-* та же после пересборки; её нет (задача ушла
// в сделанные) — соседняя на том же месте по порядку. Строку могла убрать и анимация (улетела) — тогда фокус уже на body:
// вернуть его, только если работали с клавиатуры (нажатие не дольше FOCUS_KBD_MS назад), мышью фокус не трогать.
const FOCUS_KEYS = ["data-habit", "data-done", "data-reopen", "data-plan", "data-fold-btn", "data-undo"];
const FOCUS_KBD_MS = 8000;
let bodyFocus = null; // последняя кнопка списка в фокусе: { sel, at }
let kbdAt = 0;
addEventListener("keydown", () => { kbdAt = Date.now(); }, true);
function focusKeyOf(el, box) {
  const k = FOCUS_KEYS.find((a) => el.hasAttribute(a));
  const all = [...box.querySelectorAll("button, [tabindex]")];
  return { sel: k ? `[${k}="${CSS.escape(el.getAttribute(k))}"]` : el.id ? `#${CSS.escape(el.id)}` : "", at: all.indexOf(el) };
}
function focusKeyIn(box) {
  const el = document.activeElement;
  if (el && el !== box && box.contains(el)) return focusKeyOf(el, box);
  const lost = !el || el === document.body;
  return lost && bodyFocus && Date.now() - kbdAt < FOCUS_KBD_MS ? bodyFocus : null;
}
$("#body").addEventListener("focusin", (e) => { bodyFocus = focusKeyOf(e.target, $("#body")); });
// Ушли из списка сами (Tab дальше, щелчок в поле) — забыть; строку убрали из-под фокуса (relatedTarget пуст) — помнить.
$("#body").addEventListener("focusout", (e) => { if (e.relatedTarget && !$("#body").contains(e.relatedTarget)) bodyFocus = null; });
function focusKeyBack(box, was) {
  if (!was || (document.activeElement && document.activeElement !== document.body && !box.contains(document.activeElement))) return;
  const all = [...box.querySelectorAll("button, [tabindex]")];
  const el = (was.sel && box.querySelector(was.sel)) || all[Math.min(Math.max(was.at, 0), all.length - 1)];
  el?.focus({ preventScroll: true });
}
function toggleFold(key) {
  folded[key] = !folded[key];
  try { localStorage.setItem("maid.folded", JSON.stringify(folded)); } catch {}
  render();
}

function render() {
  // Строку задачи тянут мышью — список не пересобирать под ней, дорисовать после (taskDragEnd).
  if (taskDrag?.on) return void (taskDrag.redraw = true);
  // Строка улетает или список смыкается — не пересобирать его посреди анимации (иначе строка прыгает назад), дорисовать после.
  if (Date.now() < animUntil) {
    clearTimeout(animWait);
    animWait = setTimeout(render, animUntil - Date.now() + 5);
    return;
  }
  const now = new Date();
  const sec = cfg.sections;
  drawClock(now);
  netDraw();
  if (/^вход устарел/.test(loadFail)) {
    // Сервер не принял ключ (main.js, 401): связь есть, нужен вход заново — логин и пароль прямо здесь.
    // Опрос перерисовывает каждые 5 с — форму, которая уже стоит, не трогать, иначе пропадёт набранное.
    if (!$("#reloginForm")) {
      $("#next").innerHTML = reloginHtml;
      bindRelogin();
    }
    if (!data) { miniLines = ["Вход устарел — войдите снова"]; fitMiniSub(); } // не «Загружаю планы…»
    $("#body").innerHTML = "";
    renderCourses();
    return;
  }
  if (!data) {
    // Данных ещё нет: «Загружаю планы…» с кружком, не получилось — причина словами и «Повторить» (ревью Д-03, Д-24).
    // Стоит то же состояние — не пересобирать: кружок не начинается заново, фокус на «Повторить» не теряется.
    const cur = $("#next").querySelector(".w-state");
    if (!cur || cur.dataset.fail !== loadFail) $("#next").innerHTML = loadStateHtml(loadFail, loadWaitSec());
    miniLines = [loadFail ? loadFailHead(loadFail) : "Загружаю планы…"];
    fitMiniSub();
    $("#body").innerHTML = "";
    renderCourses();
    return;
  }
  $("#day").textContent = wxDay(data.day);
  $("#miniClock").title = miniDay(data.day);
  // Ближайшие планы — одним списком на сутки вперёд: сегодняшние (не начавшиеся больше 30 мин назад) и планы со временем
  // из следующих дней в пределах NEXT_WINDOW ч. Ближайший, если до него не больше HERO_FAR мин или он идёт, — первой строкой
  // крупнее (решение 52, без плашки): название, справа час, под ним «через 44 мин» / «сейчас» и полоска до начала; дальше
  // HERO_FAR — первой строкой ленты с тихим «через 9 ч». Остальные — лентой «● 16:00 Название», без подписи дня. Всего до
  // ограничения на число строк нет (настройка «Ближайшие планы» убрана 03.12.2026). Планы недели вне суток — в «Задачах» (решение 57, soonPlans). Щелчок — панель планов на этот день.
  // Важных дат в ленте нет: значок в шапке (holChip), в сам день — «🎂 сегодня» там же.
  // Дела дня без времени (dayLoose) — планы без часа и задачи со сроком «сегодня» — в конце планов дня:
  // пустая точка-колечко, без часа и без галочки; ✓ справа при наведении (задача — сделано, план — состоялся), ПКМ — меню.
  const today = data.events.filter((e) => e.time && minutesUntil(e) > -30);
  const loose = dayLoose(data.events, sec.next ? data.tasks : [], data.day, doneNow);
  const week = data.upcoming.filter((e) => daysFrom(data.day, e.date_iso) <= 6);
  const nextDays = week.filter((e) => e.time && minutesUntil(e) <= NEXT_WINDOW * 60);
  const shown = [...today, ...nextDays]; // без лимита строк (03.12.2026, владелец): всё, что в сутках, — в ленте
  $("#next").dataset.day = (shown[0] ?? week[0])?.date_iso ?? "";
  const inMin = (m) => (m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч${m % 60 ? ` ${m % 60} мин` : ""}`);
  const inHours = (m) => (m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч`);
  // Решение 55 (ревью ленты v4, К3 + З1 + У1): вся лента — одна сетка «точка · час 54 px · название» и одна линия: прошедший
  // неотмеченный план, ближайший (крупный час), планы дня, дела дня без времени, черта «Завтра, чт 3», планы следующего дня.
  const row = (e, lead) => `<div class="nx nx-row${lead ? " nx-lead" : ""}" data-day="${esc(e.date_iso)}" data-id="${e.id}">`
    + `<i class="nx-dot" data-c="${e.time ? colorOf(e) : UNTIMED_COLOR}"></i><b class="nx-t${e.time ? "" : " none"}">${esc(e.time ?? "—")}</b><span class="nx-title">${esc(e.title)}</span>`
    + `${lead && e.time ? `<span class="nx-in">через ${esc(inHours(minutesUntil(e)))}</span>` : ""}</div>`;
  const feed = []; // { day, html } по порядку ленты; черта дня встаёт перед первым планом не сегодня
  let hero = null;
  if (shown.length) {
    const m = minutesUntil(shown[0]);
    hero = m !== null && m <= HERO_FAR ? shown[0] : null;
    const rest = hero ? shown.slice(1) : shown;
    if (hero) {
      const h = hero;
      const when = m <= 0 ? "сейчас" : `через ${inMin(m)}`;
      const heat = planHeat(h);
      const was = heatSeen.get(h.id);
      heatSeen.set(h.id, heat?.level ?? null);
      // Начался, а на «⏰ Пора» не ответили 5 мин — горничная волнуется (один раз). Строка при этом не «горит» (решение 55).
      if (heat?.level === "burn" && was === "smolder" && !napping) reactEv("plan_burn");
      if (heat?.level === "soon" && was !== "soon") heroFlash.set(h.id, { kind: "soon", at: Date.now() });
      const flash = heroFlash.get(h.id);
      const flashing = flash && Date.now() - flash.at < HERO_FLASH ? ` ${flash.kind}` : "";
      const live = m <= 0 && (!h.status || h.status === "active"); // идёт сейчас — тёплая точка с дыханием и «сейчас»
      const far = m > 60; // до начала больше часа — «через 2 ч» тихим цветом
      // К3: крупный час слева в колонке часа, справа название и под ним «через 3 мин» / «сейчас». Полоски и кнопок нет.
      feed.push({ day: h.date_iso, html: `<div class="nx nx-row nx-hero${live ? " live" : ""}${far ? " far" : ""}${flashing}" data-day="${esc(h.date_iso)}" data-id="${h.id}">`
        + `<i class="nx-dot hero-dot" data-c="${colorOf(h)}"></i><b class="hero-tm">${esc(h.time)}</b>`
        + `<span class="hero-tx"><span class="hero-txt">${esc(h.title)}</span><span class="hero-when">${esc(when)}</span></span></div>` });
    }
    rest.forEach((e, i) => feed.push({ day: e.date_iso, html: row(e, !hero && i === 0) }));
  }
  // Дела дня без времени — сразу за сегодняшними планами, перед чертой «Завтра» (У1). Колечко, название — с колонки часа
  // (без пустой колонки), кнопок нет (решение 53): отметить — ПКМ (меню) или в панели планов по щелчку.
  const looseRows = [
    ...loose.plans.map((e) => `<div class="nx nx-row nx-loose" data-day="${esc(e.date_iso)}" data-id="${e.id}">`
      + `<i class="nx-dot nx-ring"></i><span class="nx-title">${esc(e.title)}</span></div>`),
    ...loose.tasks.map((t) => `<div class="nx nx-row nx-loose nx-task" data-day="${esc(data.day)}" data-id="t${t.id}" data-task="${t.id}">`
      + `<i class="nx-dot nx-ring"></i><span class="nx-title${t.priority === "high" ? " high" : ""}">${esc(t.title)}</span></div>`),
  ];
  const todayEnd = feed.filter((x) => x.day === data.day).length;
  feed.splice(todayEnd, 0, ...looseRows.map((html) => ({ day: data.day, html })));
  // Прошедший неотмеченный план — первой бледной строкой на той же линии, без кнопок (решение 54): отметить — в панели
  // планов по щелчку или правым щелчком (меню плана). Надписи «прошёл» нет — её принимали за кнопку.
  const missed = missedPlan(data.events, planAcks);
  if (missed) feed.unshift({ day: data.day, html: `<div class="nx nx-row nx-missed" data-day="${esc(missed.date_iso)}" data-id="${missed.id}">`
    + `<i class="nx-dot" data-c="${colorOf(missed)}"></i><b class="nx-t">${esc(missed.time)}</b><span class="nx-title">${esc(missed.title)}</span></div>` });
  // Черта дня (З1): перед первым планом следующего дня — «Завтра, чт 3» (дальше — «пт 4»), линия ленты идёт сквозь неё.
  const rows = [];
  let lastDay = data.day;
  for (const x of feed) {
    if (x.day !== lastDay) rows.push(`<div class="nx-row nx-day" data-day="${esc(x.day)}"><i class="nx-dot nx-ring"></i><span>${esc(daySep(x.day, data.day))}</span></div>`);
    lastDay = x.day;
    rows.push(x.html);
  }
  let nextHtml = "";
  // Планов на сутки нет — «+ План»: панель дня на сегодня с формой нового плана (clock.js, addPlanToday). Строки «Дальше: …»
  // больше нет (решение 57): план ближайшей недели стоит в «Задачах» с меткой дня.
  if (rows.length) nextHtml = `<div class="nx-rows">${rows.join("")}</div>`;
  else nextHtml = `<div class="nx-none"><span class="muted">Планов нет</span><button type="button" class="next-add" data-addplan title="Добавить план на сегодня">+ План</button></div>`;
  // Важные даты в ленте больше не стоят (решение 52): впереди — значок 🎂 в шапке (holChip), в сам день — плашка над планами.
  const hol = holChip(data.dates ?? [], data.day, Number(cfg.dateLead ?? 1), hiddenDates);
  drawHolChip(hol);
  const nextKey = (el) => el.dataset.id;
  const nextWas = snapRows($("#next"), ".nx[data-id]", nextKey, "next");
  $("#next").innerHTML = nextHtml;
  for (const d of $("#next").querySelectorAll(".nx-dot[data-c]")) d.style.background = d.dataset.c; // style="" запрещает CSP
  settleRows($("#next"), ".nx[data-id]", nextKey, nextWas, { name: "next" });
  // Блик бежит по краю без рывков при перерисовке: фаза анимации — от часов, а не от момента сборки плашки.
  const heroEl = $("#next").querySelector(".nx-hero");
  const fl = heroEl && heroFlash.get(Number(heroEl.dataset.id));
  if (fl) heroEl.style.setProperty("--flash-at", `-${Date.now() - fl.at}ms`);
  // Важные даты — только значком в шапке, и в сам день тоже: «🎂 сегодня» (решение 56; до 03.12.2026 в сам день над планами
  // стояла жёлтая плашка «🎂 сегодня · День рождения …»).
  if ($("#pins").childElementCount) $("#pins").innerHTML = "";
  // Под планами два списка:
  //   1) ежедневное (привычки и курсы — «Пить Аевит» с полоской 9/30): сначала не отмеченное, отмеченное — бледным внизу (щелчок — передумать);
  //   2) «Задачи»: просроченные, со сроком, без срока; внутри — по важности.
  const daily = (sec.habits ? data.habits ?? [] : []).filter((h) => h.course?.find((x) => x.day === data.day)?.s !== "rest");
  const dayItem = (h) => {
    const i = h.course?.length ? h.course.findIndex((x) => x.day === data.day) : -1;
    // Курс — полоска и «сделано/всего» справа (stats из course.js; номер дня — в подсказке: «1/10» в первый день читалось как
    // «уже сделано»); у обычной привычки — серия 🔥 после названия.
    const st = i >= 0 ? stats(h) : null;
    const sub = st
      ? `<span class="course-meter" title="Сделано ${st.done} из ${st.total} · день ${i + 1} из ${h.course.length}"><span class="cm-bar"><i data-w="${Math.round((st.done / Math.max(1, st.total)) * 100)}"></i></span>${st.done}/${st.total}</span>`
      : flameHtml(h); // огонёк серии с возрастом 7 / 30 / 100 (habitparty.js)
    const go = leavingRows.get(`h${h.id}`);
    if (go?.gone) return `<li class="undo-row${undoFresh(go)}" data-key="h${h.id}"><button type="button" class="undo-back" data-undo="h${h.id}">↶ Вернуть</button></li>`;
    // ×N — «3/5» сразу за названием (улетающая строка — уже «5/5»).
    const n = habitNHtml(go ? { ...h, status: "done" } : h);
    const name = i >= 0 ? `<span class="t">${esc(h.title)}${n}</span>${sub}` : `<span class="t">${esc(h.title)}${n}${sub}</span>`;
    if (go) return `<li class="habit ${rowLeaving(go)}" data-key="h${h.id}">${tickBtn("mark done", `data-habit="${h.id}"`, `Отменить: ${h.title}`, `<i>${HABIT_TICK}</i><b>×</b>`, "Отменить")}${habitTmHtml({ ...h, status: "done" })}${name}</li>`;
    const fresh = habitArriving(h) ? ` arrive" data-arrive="h${h.id}` : "";
    const tip = habitNeed(h) > 1 && !h.status ? `Отмечено ${habitCount(h)} из ${habitNeed(h)} · правый щелчок по кольцу — снять одну` : "";
    const lbl = h.status ? `Снять отметку: ${h.title}` : habitNeed(h) > 1 ? `Сделано: ${h.title}, ${habitCount(h)} из ${habitNeed(h)}` : `Сделано: ${h.title}`;
    return `<li class="habit${h.status ? " did" : ""}${i < 0 ? flameRowClass(h) : ""}${fresh}">${tickBtn(`mark ${habitMarkClass(h)}`, `data-habit="${h.id}"`, lbl, habitMarkHtml(h), tip)}${habitTmHtml(h)}${name}${i < 0 ? flameTagHtml(h) : ""}</li>`;
  };
  const allTasks = taskRows();
  const later = allTasks.filter(asleep).sort((a, b) => a.due_date.localeCompare(b.due_date));
  const awake = allTasks.filter((t) => !asleep(t));
  noteWakes(awake, later);
  // Задача со сроком «сегодня» стоит в ленте планов (dayLoose), а не в списке — пока лента видна. Свёрнутая карточка и счёт
  // «Всё на сегодня» её по-прежнему считают.
  const inPlans = (t) => sec.next && t.due_date === data.day && !binTasks.has(t.id) && !leavingRows.has(`t${t.id}`);
  const listed = awake.filter((t) => !inPlans(t));
  const tasks = [...listed].sort(taskOrder);
  // Планы недели, которых нет в ленте сверху, — первыми строками «Задач» (решение 57). Отмеченный здесь уходит сразу (planDone).
  // В ленте — то, что в неё попало (ближайшие до «Сколько планов», дела дня без часа, прошедший); не влезшее — сюда.
  const inFeed = new Set(sec.next ? [...shown, ...loose.plans, ...(missed ? [missed] : [])].map((e) => e.id) : []);
  const near = (e) => Boolean(e.time) && minutesUntil(e) <= NEXT_WINDOW * 60;
  const soon = sec.tasks ? soonPlans([...today, ...data.upcoming], data.day, (e) => inFeed.has(e.id), near)
    .filter((e) => !planDone.has(e.id)) : [];
  if (sec.tasks) notePlanWakes(soon, data.upcoming);
  noteArrivals(allTasks);
  const habitsGone = noteHabitArrivals(data.habits ?? []);
  const openTasks = tasks.filter((t) => !doneNow.has(t.id));
  taskIdsShown = openTasks.map((t) => t.id);
  const shownTasks = openTasks.slice(0, cfg.taskCount + tasksMore);
  const moreTasks = sec.tasks ? openTasks.length - shownTasks.length : 0;
  shownTaskIds = new Set(sec.tasks ? shownTasks.map((t) => t.id) : []);
  const todo = daily.filter((h) => !h.status).sort(habitTimeOrder); // решение 58: со временем — по часу сверху
  const hiding = cfg.doneTasks === "hide";
  // Привычки и курсы — своим списком под заголовком «Привычки · отмечено/всего» сразу под планами (отмеченные — бледным внизу или не видны, cfg.doneHabits); задачи — ниже, под «Задачи».
  const habitItems = [
    ...todo.map(dayItem),
    // Отмеченные: только что отмеченная здесь — первой среди них, сразу под неотмеченными, чтобы строка сдвигалась как можно меньше.
    ...(cfg.doneHabits === "hide" ? [] : daily.filter((h) => h.status).sort((a, b) => (habitDoneAt.get(b.id) ?? 0) - (habitDoneAt.get(a.id) ?? 0)).map(dayItem)),
    // Не свой день — в самом низу бледно, с днём справа (решение 58). В счёте «Привычки · N/M» их нет.
    ...(sec.habits ? data.habits_later ?? [] : []).map(habitLaterHtml),
  ];
  const items = [
    // План в «Задачах»: квадратик — «✓ Состоялось» (как в панели планов), ПКМ — меню плана, щелчок — его день в панели.
    ...soon.map((e) => `<li class="soon-plan${planWokeFresh(e) ? " woke" : ""}" data-pid="${e.id}" data-day="${esc(e.date_iso)}">${tickBtn("check", `data-plan="${e.id}"`, `Состоялось: ${e.title}`, "", "Состоялось")}`
      + `<span class="t">${esc(e.title)}</span>${planWokeFresh(e) ? `<span class="wake-tag">⏰ ${esc(dueWhen(e.date_iso))}</span>` : planTag(e)}</li>`),
    ...(sec.tasks ? shownTasks : []).map((t) => {
      if (binTasks.has(t.id)) return `<li class="bin-out" data-bin="${t.id}"><span class="check"></span><span class="t${t.priority === "high" ? " high" : ""}">${esc(t.title)}</span></li>`;
      const go = leavingRows.get(`t${t.id}`);
      if (go?.gone) return `<li class="undo-row${undoFresh(go)}" data-key="t${t.id}"><button type="button" class="undo-back" data-undo="t${t.id}">↶ Вернуть</button></li>`;
      return go
        ? `<li class="${rowLeaving(go)}" data-key="t${t.id}">${tickBtn("check done", `data-done="${t.id}"`, `Отменить: ${t.title}`, UNDO_MARK, "Отменить")}<span class="${t.priority === "high" ? "high" : ""}">${esc(t.title)}</span></li>`
        : wokeFresh(t)
          ? `<li class="woke" data-woke="${t.id}" data-tid="${t.id}">${tickBtn("check", `data-done="${t.id}"`, `Сделано: ${t.title}`)}<span class="${t.priority === "high" ? "high" : ""}">${esc(t.title)}</span><span class="wake-tag">⏰ ${esc(dueWhen(t.due_date))}</span></li>`
          : `<li${arriving(t) ? ` class="arrive" data-arrive="${t.id}"` : ""} data-tid="${t.id}">${tickBtn("check", `data-done="${t.id}"`, `Сделано: ${t.title}`)}<span class="t${t.priority === "high" ? " high" : ""}">${esc(t.title)}</span>${dueTag(t)}</li>`;
    }),
    ...(moreTasks > 0 ? [`<li class="more-tasks"><button type="button" id="moreTasks">Ещё ${Math.min(TASKS_STEP, moreTasks)}</button></li>`] : []),
    // Сделанное: в режиме «прятать» — только пока открыт счётчик.
    ...(hiding && !showingDone() ? [] : [
      ...(sec.tasks ? recentDone() : []).map((t) => `<li class="did">${tickBtn("check done", `data-reopen="${t.id}"`, `Снять галочку: ${t.title}`, "<i>✓</i><b>↶</b>", "Снять галочку")}<span>${esc(t.title)}</span></li>`),
    ]),
  ];
  // Улетевшие, но ещё не отправленные (идёт «Вернуть») уже считаются сделанными.
  const gone = [...leavingRows.values()].filter((x) => x.gone).length;
  const left = todo.length + (sec.tasks ? awake.filter((t) => !doneNow.has(t.id)).length : 0) + soon.length - gone;
  const doneCount = daily.filter((h) => h.status).length + (sec.tasks ? recentDone().length : 0) + gone;
  const allDone = hiding && !left && doneCount > 0;
  if (allDone && lastLeft > 0) { reactEv("task_all_done_list"); allDoneAt = Date.now(); }
  lastLeft = left;
  renderMini([...awake].sort(taskOrder).filter((t) => !doneNow.has(t.id)), todo, left, doneCount);
  const bump = Date.now() - bumpAt < 600 ? " bump" : "";
  // Счёт у заголовка — только задачи: привычки стоят отдельно и в нём не участвуют.
  const tasksLeft = sec.tasks ? listed.filter((t) => !doneNow.has(t.id)).length + soon.length - gone : 0;
  const tasksDone = sec.tasks ? recentDone().length + gone : 0;
  const counter = hiding && tasksDone
    ? ` <button type="button" class="done-count${showingDone() ? " on" : ""}${allDone ? " all" : ""}${bump}" id="doneCount" title="${showingDone() ? "Спрятать сделанное" : "Показать сделанное"}">${tasksDone}/${tasksDone + tasksLeft}</button>`
    : tasksLeft > 3 ? ` · ${tasksLeft}` : "";
  const habitWas = habitRects();
  const habitKey = (li) => li.querySelector("[data-habit]")?.dataset.habit ?? (li.dataset.later ? `l${li.dataset.later}` : undefined);
  const habitSnap = snapRows($("#body"), ".habit-list li", habitKey, "habits");
  const focusWas = focusKeyIn($("#body")); // фокус с клавиатуры — на ту же кнопку после пересборки (ревью Д-08)
  $("#body").innerHTML =
    (habitItems.length ? `<h4 class="fold-h${folded.habits ? " folded" : ""}" data-fold="habits">${foldBtn("habits", `Привычки${daily.length ? ` · ${daily.filter((h) => h.status).length}/${daily.length}` : ""}`)}</h4><ul class="list habit-list">${habitItems.join("")}</ul>` : "") +
    (sec.tasks ? `<h4 class="fold-h${folded.tasks ? " folded" : ""}" data-fold="tasks">${foldBtn("tasks", "Задачи")}${counter}</h4>${items.length ? `<ul class="list">${items.join("")}</ul>` : ""}${allDone && !showingDone() ? `<p class="all-done${Date.now() - allDoneAt < 400 ? " fresh" : ""}">Всё на сегодня ✨</p>` : items.length ? "" : `<p class="empty small">Пока пусто</p>`}` : "");
  // Совсем пусто (ни планов, ни привычек, ни задач, ни дат) — панель низкая, по содержимому, а не на полэкрана.
  $("#w").classList.toggle("bare", !shown.length && !looseRows.length && !week[0] && !hol && !habitItems.length && !items.length && !allDone && !$("#pins").childElementCount);
  if (hiding && Date.now() - peekAt < 300) for (const li of $("#body").querySelectorAll("li.did")) li.classList.add("shown-done");
  focusKeyBack($("#body"), focusWas);
  flipHabits(habitWas);
  settleRows($("#body"), ".habit-list li", habitKey, habitSnap, { name: "habits", flip: false, arrive: false, gone: habitsGone });
  for (const x of $("#body").querySelectorAll(".cm-bar i")) x.style.width = `${x.dataset.w}%`; // style="" в разметке запрещает CSP
  fitHistory(); // планы сверху могли стать выше или ниже
  for (const li of $("#body").querySelectorAll("li.arrive")) {
    const key = li.dataset.arrive;
    const at = key.startsWith("h") ? habitArriveAt.get(Number(key.slice(1))) : taskArriveAt.get(Number(key));
    li.style.setProperty("--arrive-delay", `-${Date.now() - at}ms`);
  }
  scrollToArrival();
  taskRefRelight(); // строка, к которой привела ссылка на задачу (taskref.js), — подсветка и после перерисовки
  for (const li of $("#body").querySelectorAll("li.woke")) {
    const at = li.dataset.pid ? planWokeAt.get(Number(li.dataset.pid)) : wokeAt.get(Number(li.dataset.woke));
    li.style.setProperty("--wake-delay", `-${Date.now() - at}ms`);
  }
  for (const li of $("#body").querySelectorAll("li.leaving")) {
    const x = leavingRows.get(li.dataset.key);
    if (x) li.style.setProperty("--fill-delay", `-${Math.min((x.pausedAt || Date.now()) - x.at, ROW_FADE)}ms`);
  }
  renderCourses();
  inboxTidy();
  askSettled();
  if (binTasks.size) flyTasksToBin();
  hpAfterRender(); // праздники привычек: дотянуть анимации огоньков и начать волну или салют (habitparty.js)
  requestAnimationFrame(fitPanel); // высота панели по содержимому (ревью Д-02)
  wxDraw(); // погода: плашка в шапке, значок у задетого плана (weather.js)
}

// Облачко спрашивает о привычке за день («… — сегодня сделали?») или о задаче с прошедшим сроком (tails.js), а ответили не в нём:
// галочкой в списке, в Telegram, на сайте. Тогда облачко с вопросом закрывается, оповещение прочитано, и она коротко реагирует.
// dataset.ask: «h:id:день» — привычка, «t:id» — задача; пусто — не вопрос.
function bubbleAsk(buttons) {
  const m = buttons.map((x) => /^habit:(\d+):(\d{4}-\d{2}-\d{2}):/.exec(x.data ?? "")).find(Boolean);
  return m ? `h:${m[1]}:${m[2]}` : "";
}
// key — «h:id» (галочка привычки сегодня) или «t:id» (задача).
function answeredInList(key) {
  const b = $("#bubble");
  const ask = b.dataset.ask ?? "";
  if (!ask || b.classList.contains("hidden")) return;
  // «h:id» — галочка в списке (сегодня); «h:id:день» — отметка за этот день пришла с данными (askSettled).
  if (ask !== (/^h:\d+$/.test(key) ? `${key}:${data.day}` : key)) return;
  b.dataset.ask = "";
  if (b.dataset.notice) inboxRead(Number(b.dataset.notice));
  const v = lineItem("answered");
  say(v.t, { ms: 3500, mood: v.m });
}
// Данные дня обновились: на вопрос уже ответили в другом месте.
function askSettled() {
  const ask = $("#bubble").dataset.ask ?? "";
  let m = /^h:(\d+):(.+)$/.exec(ask);
  if (m && habitAnswered(Number(m[1]), m[2])) return answeredInList(ask); // и вчерашний вопрос, отмеченный за вчера
  m = /^t:(\d+)$/.exec(ask);
  if (m && !(data.tasks ?? []).some((t) => t.id === Number(m[1]))) answeredInList(ask);
  tailsSettled(); // список из нескольких хвостов: закрытые где-то ещё строки уходят (tails.js)
}

// --- Задачи, отменённые или удалённые не здесь (в чате, в Telegram, с телефона) ---
// Как у планов (clock.js, ejectGone): строку перечёркивает красная черта, копия улетает в корзину, что выезжает под списком задач;
// место строк держится, пока последняя не долетит, потом все смыкаются разом и корзина уезжает. Свёрнутая панель — без полёта.
const binTasks = new Map(); // id → задача, которой уже нет в data.tasks, но её строка ещё улетает
let shownTaskIds = new Set(); // задачи, что были в списке при прошлой перерисовке
let lastTaskRows = null;
let taskBinBusy = false;
const taskRows = () => (binTasks.size ? [...data.tasks, ...[...binTasks.values()].filter((t) => !data.tasks.some((x) => x.id === t.id))] : data.tasks);
function noteGoneTasks() {
  const prev = lastTaskRows;
  lastTaskRows = new Map((data?.tasks ?? []).map((t) => [t.id, t]));
  if (!prev || collapsed || $("#w").classList.contains("hidden") || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const done = new Set((data.done_today ?? []).map((t) => t.id));
  for (const [id, t] of prev) {
    if (!lastTaskRows.has(id) && shownTaskIds.has(id) && !done.has(id) && !doneNow.has(id) && !leavingRows.has(`t${id}`)) binTasks.set(id, t);
  }
}
function flyTasksToBin() {
  if (taskBinBusy) return;
  const rows = [...$("#body").querySelectorAll("li.bin-out")];
  if (!rows.length) return binTasks.clear();
  taskBinBusy = true;
  const ids = rows.map((li) => Number(li.dataset.bin));
  const ghosts = []; // копии в полёте: если окно было скрыто и анимация не доиграла, убрать их в конце
  const can = document.createElement("div");
  can.className = "pl-bin task-bin in";
  can.innerHTML = BIN_SVG;
  rows[0].closest("ul").after(can);
  can.scrollIntoView({ block: "nearest" });
  const start = 300;
  const landed = start + (rows.length - 1) * 180 + 420 + 640;
  const shut = landed + 120;
  animUntil = Date.now() + shut + 340 + 320 + 40;
  rows.forEach((li, i) => setTimeout(() => {
    if (!li.isConnected) return;
    li.classList.add("striking");
    popTone(2, { vol: 0.05, soft: true });
    setTimeout(() => {
      if (!li.isConnected) return;
      const at = li.getBoundingClientRect();
      const to = can.isConnected ? can.querySelector("svg").getBoundingClientRect() : { left: at.left, top: at.top - 60, width: 30, height: 30 };
      const ghost = li.cloneNode(true);
      ghost.classList.add("task-ghost");
      Object.assign(ghost.style, { left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px` });
      document.body.append(ghost);
      ghosts.push(ghost);
      li.style.visibility = "hidden";
      const dx = to.left + to.width / 2 - (at.left + at.width / 2);
      const dy = to.top + to.height / 2 - (at.top + at.height / 2);
      const fly = ghost.animate([
        { transform: "none", opacity: 1, offset: 0 },
        { transform: "translate(-4px, -7px) scale(1.04) rotate(-2deg)", opacity: 1, offset: 0.2 },
        { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 30}px) scale(.55) rotate(6deg)`, opacity: 1, offset: 0.62 },
        { transform: `translate(${dx}px, ${dy}px) scale(.12) rotate(12deg)`, opacity: 0, offset: 1 },
      ], { duration: 640, easing: "cubic-bezier(.45, 0, .7, .5)" });
      setTimeout(() => can.classList.add("open"), 330);
      fly.onfinish = () => {
        ghost.remove();
        popTone(-4, { vol: 0.07 });
        can.classList.remove("open", "gulp"); void can.offsetWidth; can.classList.add("gulp");
        popTone(-6, { vol: 0.05, soft: true });
      };
    }, 420);
  }, start + i * 180));
  setTimeout(() => rows.forEach((li) => {
    if (!li.isConnected) return;
    const h = li.getBoundingClientRect().height;
    li.animate([{ height: `${h}px` }, { height: "0px", minHeight: "0px", paddingTop: "0px", paddingBottom: "0px", marginTop: "0px", marginBottom: "0px" }],
      { duration: 320, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" });
  }), shut);
  setTimeout(() => can.classList.replace("in", "out") || can.classList.add("out"), shut + 340);
  setTimeout(() => {
    can.remove();
    for (const g of ghosts) g.remove();
    for (const id of ids) binTasks.delete(id);
    taskBinBusy = false;
    animUntil = 0;
    render();
  }, shut + 340 + 320);
}

// --- Сделанные задачи в режиме «прятать» (cfg.doneTasks === "hide") ---
// Отметил — строка ROW_FADE мс заливается цветом слева направо, улетает вправо, и список смыкается; только тогда отметка уходит
// на сервер. До этого галочка при наведении — ×: отменить. Мышь вернулась на строку после щелчка — заливка стоит.
// Счётчик «сделано/всего» у заголовка — щелчок показывает сделанное зачёркнутым, пока мышь не уйдёт со списка.
const ROW_FADE = 3000;
const ROW_FLY = 380;
const ROW_SHUT = 220;
const DONE_PEEK = 30000; // запасной срок: обычно сделанное прячется, когда мышь уходит со списка
const UNDO_MARK = "<i>✓</i><b>×</b>";
// --- Отметка привычки (28.11.2026, как в примере дизайна d-habits-b): сделано — залитый зелёный круг с жирной тёмной галочкой,
// пропуск — залитый серый круг (--muted, как был) с жирным тёмным минусом. Привычка «несколько раз
// в день» (×N, шаг 42 сервера: /api/today отдаёт count и need, need > 1) — вместо пустого кружка кольцо из need долей: отмеченные —
// зелёные и толще, остальные — тонкие, цвета пустого кружка; справа от названия мелко «3/5». Больше 10 раз в день — доли уже не
// различить: круг заливается сектором. Сделано, опыт и салют — только когда count >= need (status с сервера — «done» только тогда).
// Старый сервер без count/need — обычная привычка, как раньше.
const HABIT_TICK = `<svg class="mk" viewBox="0 0 18 18" aria-hidden="true"><circle class="mk-bg" cx="9" cy="9" r="8"/><path class="mk-fg" d="M5.5 9.2l2.3 2.3 4.6-4.8"/></svg>`;
const HABIT_SKIP = `<svg class="mk" viewBox="0 0 18 18" aria-hidden="true"><circle class="mk-bg" cx="9" cy="9" r="8"/><path class="mk-fg" d="M5.5 9h7"/></svg>`;
// Час привычки (решение 58, 03.12.2026; ревью docs/review/ревью-привычек-время-и-дни-2026-12-03.html, В1 + П2 + Н1): это её
// напоминание (times). У «несколько раз в день» — час следующей неотмеченной доли (Н1: отметили 2 из 4 — «17:00»); напоминаний
// меньше нормы и все прошли — часа нет. У отмеченной — первый час (тише).
function habitTime(h) {
  const ts = Array.isArray(h?.times) ? h.times : [];
  if (!ts.length) return null;
  if (h.status === "done" || h.status === "skipped" || habitNeed(h) === 1) return ts[0];
  return ts[habitCount(h)] ?? null;
}
// Неотмеченные: со временем — по часу сверху, без времени — ниже, среди равных — как пришли.
function habitTimeOrder(a, b) {
  const ta = habitTime(a), tb = habitTime(b);
  return (ta ? 0 : 1) - (tb ? 0 : 1) || (ta && tb ? ta.localeCompare(tb) : 0);
}
// П2: час прошёл, а не отмечено — час бледнеет (строка остаётся сверху, красного нет); за HABIT_SOON мин — цветом акцента.
const HABIT_SOON = 30;
function habitTimeState(t, day = data.day) {
  const m = t ? minutesUntil({ date_iso: day, time: t }) : null;
  return m === null ? "" : m < 0 ? "past" : m <= HABIT_SOON ? "soon" : "";
}
function habitTmHtml(h) {
  const t = habitTime(h);
  if (!t) return "";
  const st = h.status ? "" : habitTimeState(t);
  const all = Array.isArray(h.times) && h.times.length > 1 ? ` title="${esc(h.times.join(" · "))}"` : "";
  return `<b class="h-tm${st ? ` ${st}` : ""}"${all}>${esc(t)}</b>`;
}
// Привычка не своего дня (решение 58): внизу «Привычек» бледно, кружок залит серым (не нажимается), справа — когда она в
// следующий раз, как срок у задачи: «завтра», «пн» в пределах недели, дальше «10 дек». Данные — habits_later из /api/today.
function habitLaterHtml(h) {
  const n = daysFrom(data.day, h.next);
  const [, m, d] = h.next.split("-").map(Number);
  const when = n === 1 ? "завтра" : n > 1 && n < 7 ? WD_SHORT[wdOf(h.next)] : `${d} ${MONTH_SHORT[m - 1]}`;
  const t = Array.isArray(h.times) && h.times[0] ? `<b class="h-tm">${esc(h.times[0])}</b>` : "";
  return `<li class="habit later" data-later="${h.id}"><span class="mark off" title="Сегодня не её день"></span>${t}<span class="t">${esc(h.title)}</span>`
    + `<span class="due" title="Следующий раз: ${esc(humanDay(h.next))}">${esc(when)}</span></li>`;
}
const habitNeed = (h) => (Number.isInteger(h?.need) && h.need > 1 ? h.need : 1);
const habitCount = (h) => (h?.status === "done" ? habitNeed(h) : h?.status === "skipped" ? 0 : Math.max(0, Math.min(habitNeed(h), Math.floor(Number(h?.count) || 0))));
// Кольцо ×N: r = 7 в поле 18×18, доли с зазором ~0,35 рад и круглыми концами, первая — от верха по часовой; need > 10 — сектор.
// Зазор — видимый: круглый конец выступает за конец дуги на полтолщины, поэтому каждая доля укорочена с обоих концов на
// (толщина / 2) / r — у отмеченной (2,6) на 0,186 рад, у пустой (1,3) на 0,093. Мелкие доли (8–10 в день) — зазор не больше
// 0,4 доли, а отмеченная доля не короче точки (иначе зазор съел бы её целиком).
function habitRing(count, need) {
  const pt = (a) => `${(9 + 7 * Math.cos(a)).toFixed(2)} ${(9 + 7 * Math.sin(a)).toFixed(2)}`;
  const top = -Math.PI / 2;
  if (need > 10) {
    const a = top + (2 * Math.PI * Math.min(count, need)) / need;
    const fill = count >= need ? `<circle class="mk-pie" cx="9" cy="9" r="7"/>`
      : count > 0 ? `<path class="mk-pie" d="M9 9L${pt(top)}A7 7 0 ${a - top > Math.PI ? 1 : 0} 1 ${pt(a)}Z"/>` : "";
    return `<svg class="mk" viewBox="0 0 18 18" aria-hidden="true"><circle class="mk-off" cx="9" cy="9" r="7"/>${fill}</svg>`;
  }
  const part = (2 * Math.PI) / need;
  const gap = Math.min(0.35, part * 0.4);
  let segs = "";
  for (let k = 0; k < need; k++) {
    const cap = (k < count ? 2.6 : 1.3) / 2 / 7;
    const len = Math.max(0.02, part - gap - 2 * cap);
    const a0 = top + k * part + part / 2 - len / 2;
    segs += `<path class="${k < count ? "mk-on" : "mk-off"}" d="M${pt(a0)}A7 7 0 0 1 ${pt(a0 + len)}"/>`;
  }
  return `<svg class="mk" viewBox="0 0 18 18" aria-hidden="true">${segs}</svg>`;
}
// Класс и содержимое отметки в строке: сделано — галочка, пропуск — минус, ×N — кольцо, обычная неотмеченная — пустой кружок.
const habitMarkClass = (h) => h.status ?? (habitNeed(h) > 1 ? "multi" : "");
const habitMarkHtml = (h) => (h.status === "done" ? HABIT_TICK : h.status === "skipped" ? HABIT_SKIP : habitNeed(h) > 1 ? habitRing(habitCount(h), habitNeed(h)) : "");
// «3/5» справа от названия ×N (у пропуска — нет: отметок нет).
const habitNHtml = (h) => (habitNeed(h) > 1 && h.status !== "skipped" ? `<span class="habit-n">${habitCount(h)}/${habitNeed(h)}</span>` : "");
// Что отправить, когда день закрывается галочкой: у ×N — ещё одна отметка (step 1), у обычной — «сделано» целиком.
// Шаги ×N «в пути» (id → { n: сколько запросов ждут ответа, seq: номер последнего, count, status: что показано }). Опрос раз
// в 5 с и load() после каждого шага приносят снимок, где ещё нет шагов, ушедших позже, — пока шаги идут, у этих привычек
// остаётся показанное (habitHold), иначе кольцо мигает назад, а следующий щелчок считает от устаревшего числа. Когда ответили
// все, запись живёт до снимка, запрошенного уже после последнего ответа (after — номер load на тот момент): GET, ушедший раньше,
// мог не увидеть последний шаг.
const habitPending = new Map();
function habitHold(d, seq = Infinity) {
  for (const h of d?.habits ?? []) {
    const p = habitPending.get(h.id);
    if (!p) continue;
    if (!p.n && seq > p.after) { habitPending.delete(h.id); continue; }
    h.count = p.count;
    h.status = p.status;
  }
}
function habitDoneBody(id) {
  const h = data?.habits?.find((v) => v.id === id);
  return habitNeed(h) > 1 ? { day: data.day, step: 1 } : { status: "done" };
}
const UNDO_WINDOW = 3000; // сколько после улёта висит «↶ Вернуть»; отметка уходит на сервер только после него
let bumpAt = 0; // когда счётчик последний раз получил «+1»
let lastLeft = -1;
let allDoneAt = 0;
let peekAt = 0; // когда открыли сделанное — появление проигрывается только тогда, не при каждой перерисовке
let animUntil = 0; // до этого времени список не перерисовывать (render)
let animWait = 0;
const undoFresh = (x) => (Date.now() - x.goneAt < 250 ? " fresh" : "");
const leavingRows = new Map(); // "t12" / "h3" → { at, pausedAt, armed, fly, title, timer }
let showDoneUntil = 0;
let showDoneTimer = 0;
const showingDone = () => Date.now() < showDoneUntil;
const rowLeaving = (x) => `leaving${x.fly ? " fly" : ""}${x.pausedAt ? " hold" : ""}`;
const rowEl = (key) => $("#body").querySelector(`li[data-key="${key}"]`);
// Растворение у края ленты и списка: есть что листать выше или ниже — край тает (style.css, .more-above / .more-below).
// Ниже края есть целые скрытые строки — подсказка «ещё 3 задачи ↓» над краем (ревью Д-02), щелчок прокручивает.
const MORE_BOXES = [["#next", "#nextMore"], ["#body", "#bodyMore"]];
/** Подпись подсказки по скрытым строкам: лента — «ещё 4 дела ↓», список — «ещё 2 привычки и 3 задачи ↓». Пусто — "". */
function moreHintText(box, habits, tasks) {
  if (box === "#next") return tasks ? `ещё ${tasks} ${plural(tasks, "дело", "дела", "дел")} ↓` : "";
  const parts = [habits ? `${habits} ${plural(habits, "привычка", "привычки", "привычек")}` : "", tasks ? `${tasks} ${plural(tasks, "задача", "задачи", "задач")}` : ""].filter(Boolean);
  return parts.length ? `ещё ${parts.join(" и ")} ↓` : "";
}
/** Сколько строк ниже видимого края box (строка, у которой видно меньше половины, считается скрытой). */
function hiddenBelow(b, sel) {
  const edge = b.getBoundingClientRect().bottom;
  let habits = 0, tasks = 0;
  for (const el of b.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (!r.height || r.top + r.height / 2 <= edge) continue;
    if (el.closest(".habit-list")) habits++;
    else tasks++;
  }
  return { habits, tasks };
}
function scrollEdges() {
  const w = $("#w").getBoundingClientRect();
  for (const [id, hintId] of MORE_BOXES) {
    const b = $(id), hint = $(hintId);
    const below = b.scrollTop + b.clientHeight < b.scrollHeight - 2;
    b.classList.toggle("more-above", b.scrollTop > 2);
    b.classList.toggle("more-below", below);
    const n = below && b.offsetParent ? hiddenBelow(b, id === "#next" ? ".nx[data-id]" : ".list > li:not(.did, .more-tasks, .undo-row, .bin-out, .leaving)") : null;
    const text = n ? moreHintText(id, n.habits, n.tasks) : "";
    hint.classList.toggle("hidden", !text);
    if (!text) continue;
    if (hint.textContent !== text) hint.textContent = text;
    hint.style.top = `${Math.round(b.getBoundingClientRect().bottom - w.top - 24)}px`;
  }
}
for (const [id, hintId] of MORE_BOXES) {
  $(id).addEventListener("scroll", scrollEdges, { passive: true });
  new ResizeObserver(scrollEdges).observe($(id));
  new MutationObserver(() => requestAnimationFrame(scrollEdges)).observe($(id), { childList: true, subtree: true });
  $(hintId).addEventListener("click", () => {
    const b = $(id);
    b.scrollBy({ top: Math.max(40, b.clientHeight * 0.7), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  });
}
// Высота панели по содержимому (ревью Д-02): сколько панели нужно под все строки ленты и списков — main.js (fitWidget) растит
// окно до 540 px панели, пока высоту не задали ручкой. Первый раз за запуск — и вверх, и вниз; дальше только вверх, чтобы панель
// не прыгала под мышью, когда строка уходит.
let fitSent = 0;
function fitPanel() {
  const w = $("#w");
  if (!data || $("#stage").classList.contains("folded") || w.classList.contains("hidden") || w.classList.contains("hist-open")) return;
  if (taskDrag?.on || $("#grip").classList.contains("on") || !w.offsetParent) return;
  const now = w.getBoundingClientRect().height;
  let want = now;
  for (const id of ["#next", "#body"]) {
    const b = $(id);
    if (!b.offsetParent || !b.clientHeight) continue;
    const r = b.getBoundingClientRect();
    const k = r.height / b.offsetHeight || 1; // крупный текст (zoom) — внутренние px в экранные
    if (b.scrollHeight > b.clientHeight + 1) want += (b.scrollHeight - b.clientHeight) * k;
    else if (id === "#body") {
      const last = Math.max(r.top, ...[...b.children].map((c) => c.getBoundingClientRect().bottom));
      want -= Math.max(0, r.bottom - last - 6);
    }
  }
  want = Math.ceil(want);
  if (fitSent && want <= Math.max(now, fitSent)) return; // уже не первый раз — только вверх
  if (Math.abs(want - now) < 4 && fitSent) return;
  fitSent = want;
  maid.resizeWidget("fit", want);
}
$("#body").addEventListener("mouseleave", () => {
  if (!showingDone()) return;
  clearTimeout(showDoneTimer);
  showDoneUntil = 0;
  render();
});
function toggleShowDone() {
  clearTimeout(showDoneTimer);
  showDoneUntil = showingDone() ? 0 : Date.now() + DONE_PEEK;
  peekAt = showDoneUntil ? Date.now() : 0;
  if (showDoneUntil) showDoneTimer = setTimeout(render, DONE_PEEK + 30);
  render();
}
// Отмечена задача: чаще галочка, иногда — палец вверх (task_done в наборе Рины).
function startLeave(key, mark) {
  popTone(4);
  burst(mark);
  xpGain(mark, key[0] === "t" ? "task" : "habit");
  reactEv("task_done");
  leavingRows.set(key, { at: Date.now(), pausedAt: 0, armed: false, fly: false, title: mark.nextElementSibling?.textContent ?? "" });
  render();
  rowCountdown(key);
}
function cancelLeave(key) {
  const x = leavingRows.get(key);
  if (!x || x.fly) return;
  clearTimeout(x.timer);
  leavingRows.delete(key);
  popTone(-5, { vol: 0.2, soft: true });
  xpTake(key[0] === "t" ? "task" : "habit");
  render();
}
function rowCountdown(key) {
  const x = leavingRows.get(key);
  if (!x || x.pausedAt || x.fly) return;
  clearTimeout(x.timer);
  x.timer = setTimeout(() => rowFly(key), Math.max(0, ROW_FADE - (Date.now() - x.at)));
}
function rowHold(key, on) {
  const x = leavingRows.get(key);
  if (!x || x.fly) return;
  if (on && !x.pausedAt) {
    x.pausedAt = Date.now();
    clearTimeout(x.timer);
    rowEl(key)?.classList.add("hold");
  } else if (!on && x.pausedAt) {
    x.at += Date.now() - x.pausedAt;
    x.pausedAt = 0;
    rowEl(key)?.classList.remove("hold");
    rowCountdown(key);
  }
}
// Строка улетела — на её месте «↶ Вернуть» на UNDO_WINDOW мс (мышь на ней — ждёт), потом список смыкается и отметка уходит на сервер.
function rowFly(key) {
  const x = leavingRows.get(key);
  if (!x) return;
  x.fly = true;
  rowEl(key)?.classList.add("fly");
  animUntil = Date.now() + ROW_FLY;
  setTimeout(() => {
    if (leavingRows.get(key) !== x) return;
    x.gone = true;
    x.goneAt = bumpAt = Date.now();
    render();
    x.timer = setTimeout(() => rowCommit(key), UNDO_WINDOW);
  }, ROW_FLY);
}
function undoGone(key) {
  const x = leavingRows.get(key);
  if (!x || x.sent) return;
  clearTimeout(x.timer);
  leavingRows.delete(key);
  popTone(-5, { vol: 0.2, soft: true });
  xpTake(key[0] === "t" ? "task" : "habit");
  render();
}
async function rowCommit(key) {
  const x = leavingRows.get(key);
  if (!x || x.sent) return;
  x.sent = true;
  const el = rowEl(key);
  if (el) {
    el.style.setProperty("height", `${el.offsetHeight}px`);
    void el.offsetHeight;
    el.classList.add("shut");
    animUntil = Date.now() + ROW_SHUT + 40;
    await new Promise((r) => setTimeout(r, ROW_SHUT + 40));
    animUntil = 0;
  }
  const id = Number(key.slice(1));
  const task = key[0] === "t";
  if (task) { keepDone(id, x.title); countDone(data.day); }
  const body = task ? { status: "done" } : habitDoneBody(id); // ×N — последняя отметка нормы (step 1), до смены статуса
  if (!task) { const h = data?.habits?.find((v) => v.id === id); if (h) { h.status = "done"; if (habitNeed(h) > 1) h.count = habitNeed(h); } }
  leavingRows.delete(key);
  render();
  xpHold();
  try {
    await maid.api("POST", task ? `/api/tasks/${id}` : `/api/habits/${id}/mark`, body);
    xpSent();
    maid.changed();
    if (!task) load();
  } catch (err) {
    xpUndo(task ? "task" : "habit");
    play("oops");
    say(errText(err), { kind: "error", ms: 6000 });
    load();
  }
}
// Виджет закрывают, пока висит «Вернуть», — отметить сразу, чтобы не потерять.
window.addEventListener("beforeunload", () => {
  for (const [key, x] of leavingRows) if (x.gone && !x.sent) maid.api("POST", key[0] === "t" ? `/api/tasks/${key.slice(1)}` : `/api/habits/${key.slice(1)}/mark`, key[0] === "t" ? { status: "done" } : habitDoneBody(Number(key.slice(1))));
});
// «Вернуть» под мышью не исчезает; ушла — ещё 1,2 с.
$("#body").addEventListener("mouseover", (e) => {
  const li = e.target.closest("li.undo-row");
  const x = li && leavingRows.get(li.dataset.key);
  if (x && !x.sent && !li.contains(e.relatedTarget)) clearTimeout(x.timer);
});
$("#body").addEventListener("mouseout", (e) => {
  const li = e.target.closest("li.undo-row");
  const x = li && leavingRows.get(li.dataset.key);
  if (!x || x.sent || li.contains(e.relatedTarget)) return;
  clearTimeout(x.timer);
  x.timer = setTimeout(() => rowCommit(li.dataset.key), 1200);
});
// Пауза заливки: мышь ушла со строки — «взвести», вернулась — стоп, ушла — дальше (наведение сразу после щелчка не в счёт).
$("#body").addEventListener("mouseover", (e) => {
  const li = e.target.closest("li.leaving");
  if (li && !li.contains(e.relatedTarget) && leavingRows.get(li.dataset.key)?.armed) rowHold(li.dataset.key, true);
});
$("#body").addEventListener("mouseout", (e) => {
  const li = e.target.closest("li.leaving");
  if (!li || li.contains(e.relatedTarget)) return;
  const x = leavingRows.get(li.dataset.key);
  if (x) x.armed = true;
  rowHold(li.dataset.key, false);
});

let lastJson = "";
let loadFail = ""; // почему не загрузилось (текст main.js без меток): «нет связи с сервером», «сервер 502»…
let loadNextAt = 0; // когда опрос дня попробует снова (poller) — «Новая попытка через 10 с»
let lastOkAt = 0; // когда сервер последний раз отдал день — «Нет связи · данные на 22:05»
let dayFullAt = 0; // когда load последний раз получил день (любой: опрос, своё действие, сигнал из главного окна; dayCheck)

// --- пока данных нет и пока нет связи (ревью Д-03, Д-04, Д-24, 04.12.2026) ---
// Часы и дата — по часам компьютера сразу при открытии: сервер на Render после простоя просыпается до минуты, а «--:--» и
// пустая панель выглядели сломанными. Пришёл день с сервера — дата его (data.day).
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const clockHM = (d) => d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
function drawClock(now = new Date()) {
  $("#clock").textContent = $("#miniClock").textContent = clockHM(now);
  if (data) return;
  $("#day").textContent = wxDay(localDay(now));
  $("#miniClock").title = miniDay(localDay(now));
}
/** Вид сбоя по тексту main.js: net — до сервера не дошло, slow — не ответил вовремя, server — ответил ошибкой (5xx и др.). */
const failKind = (fail) => (/нет связи/i.test(fail) ? "net" : /не ответил/i.test(fail) ? "slow" : "server");
/** Причина словами, без кодов: код («сервер 502») — только в подсказке. */
const loadFailHead = (fail) => ({ net: "Нет связи с сервером", slow: "Сервер не ответил вовремя", server: "Сервер не отвечает" })[failKind(fail)];
/** Через сколько секунд опрос попробует снова (0 — уже пробует или неизвестно). */
const loadWaitSec = (now = Date.now()) => Math.max(0, Math.ceil((loadNextAt - now) / 1000));
const loadWhenText = (sec) => (sec > 0 ? `Новая попытка через ${sec} с` : "Новая попытка…");
/** Панель без данных (глава 4.6): «Загружаю планы…» с кружком; сбой — причина, когда снова, «Повторить». */
function loadStateHtml(fail, waitSec) {
  if (!fail) return `<div class="w-state" data-fail="" role="status"><i class="w-spin" aria-hidden="true"></i><span>Загружаю планы…</span></div>`;
  return `<div class="w-state err" data-fail="${esc(fail)}" role="alert"><span class="w-state-tx" title="${esc(fail)}"><b>${esc(loadFailHead(fail))}</b>`
    + `<span class="w-state-when" id="loadWhen">${esc(loadWhenText(waitSec))}</span></span><button type="button" class="w-retry" id="loadRetry">Повторить</button></div>`;
}
// «Новая попытка через N с» — раз в секунду, только строка времени (кнопка и фокус на месте).
setInterval(() => {
  const el = document.getElementById("loadWhen");
  const t = el && loadWhenText(loadWaitSec());
  if (el && el.textContent !== t) el.textContent = t;
}, 1000);
$("#next").addEventListener("click", (e) => {
  if (!e.target.closest("#loadRetry")) return;
  e.stopPropagation();
  loadFail = "";
  render(); // сразу «Загружаю планы…»
  dayPoll.run();
});
/** Нет связи при данных на экране: что и на какое время показано. Связь есть, данных нет, вход устарел — null. */
function netParts(now = new Date()) {
  if (online || !data || !lastOkAt || /^вход устарел/.test(loadFail)) return null;
  const at = new Date(lastOkAt);
  const day = localDay(at) === localDay(now) ? "" : `${at.getDate()} ${MONTHS[at.getMonth()].slice(0, 3)} `;
  return { head: failKind(loadFail) === "net" ? "Нет связи" : "Сервер не отвечает", at: `${day}${clockHM(at)}` };
}
/** Тихая строка в шапке панели и под часами свёрнутой карточки; связь вернулась — уходит. */
function netDraw() {
  const p = netParts();
  const el = $("#netOff");
  el.classList.toggle("hidden", !p);
  // Шапка узкая (часы, опыт, кнопки): не влезает целиком — «Нет связи · 22:05», потом «Нет связи»; полная — в подсказке.
  const lines = p ? [`${p.head} · данные на ${p.at}`, `${p.head} · ${p.at}`, p.head] : [""];
  el.title = p ? `${lines[0]}. Показаны последние данные, полученные от сервера` : "";
  for (const t of lines) {
    if (el.textContent !== t) el.textContent = t;
    if (!el.clientWidth || el.scrollWidth <= el.clientWidth) break;
  }
  fitMiniSub();
}
// Вход устарел: адрес сервера, логин и пароль в самом виджете (main.js settings:login). Адрес — из настроек; адрес для
// разработки (localhost) не подставляется — пустое поле с подсказкой (23.11.2026: раньше поля адреса не было, и новая установка
// с адресом localhost:3000 могла войти только через полную версию). Пока идёт вход — крутилка на кнопке и «Вхожу…» не красным,
// не короче RELOGIN_MIN_MS, чтобы мгновенный отказ не выглядел как «ничего не произошло».
const RELOGIN_MIN_MS = 600;
const RELOGIN_DEV = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i;
const reloginHtml = `<form class="relogin" id="reloginForm" autocomplete="off">
  <div class="relogin-msg">Вход устарел — войдите снова</div>
  <div class="relogin-srv hidden" id="rlSrv"><span id="rlSrvName"></span><button type="button" id="rlSrvChange">Сменить</button></div>
  <input id="rlServer" class="hidden" placeholder="Адрес сервера (из Telegram)" autocomplete="url" spellcheck="false" title="Адрес сервера — его прислала горничная в Telegram вместе с логином" aria-label="Адрес сервера" />
  <input id="rlLogin" placeholder="Логин" autocomplete="username" spellcheck="false" />
  <input id="rlPass" type="password" placeholder="Пароль" autocomplete="current-password" />
  <div class="relogin-row"><span class="relogin-err" id="rlErr" role="alert"></span><button type="submit" id="rlGo"><i class="relogin-spin" aria-hidden="true"></i><span>Войти</span></button></div>
</form>`;
function bindRelogin() {
  const form = $("#reloginForm");
  // Окно «сквозное»: щелчок по форме — окну нужна клавиатура (как строке чата), ушли из формы — отдаёт.
  form.addEventListener("mousedown", () => maid.focusInput(true));
  form.addEventListener("focusout", (e) => { if (!form.contains(e.relatedTarget) && !grabbed) maid.focusInput(false); });
  // Адрес уже сохранён — поля нет, только «Сервер: адрес · Сменить» (ревью Д-05: поле с подсказкой путало); нет — поле.
  const srvField = (show) => {
    $("#rlServer").classList.toggle("hidden", !show);
    $("#rlSrv").classList.toggle("hidden", show);
  };
  $("#rlSrvChange").onclick = () => { srvField(true); $("#rlServer").focus(); };
  maid.settings().then((s) => {
    const server = String(s?.server ?? "");
    if (!$("#rlServer").value) $("#rlServer").value = RELOGIN_DEV.test(server) ? "" : server;
    const saved = $("#rlServer").value.trim();
    $("#rlSrvName").textContent = saved ? `Сервер: ${saved.replace(/^https?:\/\//i, "").replace(/\/$/, "")}` : "";
    srvField(!saved);
    // Устарел тестовый ключ (сброс в админке) — свой отложен: вернуться в него без пароля.
    if (s?.testId && s.hasHome && !$("#rlBack")) {
      form.querySelector(".relogin-msg").insertAdjacentHTML("afterend", `<button type="button" class="relogin-back" id="rlBack">Вернуться в свой аккаунт</button>`);
      $("#rlBack").onclick = () => void testGo($("#rlBack"));
    }
  }).catch(() => srvField(true));
  const busy = (on, text = "", bad = false) => {
    $("#rlGo").disabled = on;
    form.classList.toggle("busy", on);
    $("#rlErr").textContent = text;
    $("#rlErr").classList.toggle("ok", !bad);
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const server = $("#rlServer").value.trim(), login = $("#rlLogin").value.trim(), password = $("#rlPass").value;
    if (!server) { srvField(true); return void busy(false, "Впишите адрес сервера", true); }
    if (!login || !password) return void busy(false, "Впишите логин и пароль", true);
    busy(true, "Вхожу…");
    const started = Date.now();
    const settled = () => new Promise((r) => setTimeout(r, Math.max(0, started + RELOGIN_MIN_MS - Date.now())));
    try {
      await maid.login({ server, login, password });
    } catch (err) {
      await settled();
      busy(false, String(err?.message ?? err).replace(/^Error invoking remote method '[^']*': (Error: )?/, ""), true);
      return;
    }
    await settled();
    maid.focusInput(false);
    loadFail = "";
    $("#next").innerHTML = "";
    await load();
  };
}
// Запросы идут внахлёст (опрос раз в 5 с, «что-то изменилось», ответ горничной): ответ на более ранний запрос, пришедший
// позже свежего, отбрасывается — иначе только что добавленная задача пропадала из него, улетала в корзину и возвращалась.
let loadSeq = 0;
let loadApplied = 0;
// Связь вернулась. Не было дольше OFFLINE_SAY_MS — сказать вслух; короткий обрыв — только «починила» (гаечный ключ).
// Сообщения, ждавшие связи, — отправить сразу, не дожидаясь 20-секундного повтора. Спит — молча.
const OFFLINE_SAY_MS = 15_000;
const BACK_LINES = ["Связь вернулась — можно отмечать.", "Снова на связи!", "Связь починила, всё работает."];
let offlineSince = 0;
function backOnline() {
  online = true;
  settle();
  if (napping) return;
  const waiting = outbox.some((x) => x.state === "later");
  if (waiting) retryOutbox(null);
  if (Date.now() - offlineSince >= OFFLINE_SAY_MS && $("#bubble").classList.contains("hidden"))
    say(waiting ? "Связь вернулась — отправляю то, что ждало." : BACK_LINES[Math.floor(Math.random() * BACK_LINES.length)], { ms: 4500, mood: rinaMood("net_back") });
  else reactEv("net_back_short");
}
/** День с сервера. Ответ — для опроса (poller): true — получен (или свежий уже есть), "stale" — вход устарел, false — сбой.
 *  failed — сверка версии (dayCheck) уже не дошла до сервера: тот же сбой без второго запроса (иначе «Нет связи» вдвое позже). */
async function load(failed = null) {
  const seq = ++loadSeq;
  try {
    if (failed) throw failed;
    const fresh = await maid.api("GET", "/api/today");
    if (seq < loadApplied) return true;
    loadApplied = seq;
    loadFail = "";
    rinaSync(fresh?.rina); // тег набора Рины другой — взять новый набор (rinaset.js); старый сервер без поля — ничего
    lastOkAt = dayFullAt = Date.now();
    const json = JSON.stringify(fresh);
    data = fresh;
    syncMarks(); // день сервера и часы идут — «через 2 часа», «завтра» в метке не устаревают (перерисовка — только если поменялись)
    lookSync(data.maid_hair, data.maid_eyes); // цвета волос и глаз с сайта (maidlook.js)
    daySleepSync(data); // подъём и отбой из «Персонализации»
    wxMorningMove(data); // «погода утром», выключенная на этом ПК, — один раз в учётную запись (weather.js, И-05)
    wxLoad(); // погода на сегодня (weather.js): раз в полчаса или при смене дня
    setLineCall(data.call); // обращение из «Персонализации» (lines.js): «хозяйка» или имя вместо «хозяин»
    applyTaskPos(data.tasks); // свой порядок, ещё не подтверждённый сервером, — поверх снимка
    forgetReopened(data.tasks);
    takeServerDone(data.done_today);
    habitHold(data, seq); // шаги ×N в пути — поверх снимка (до hpSync: «все привычки дня» и серии считают по показанному)
    hpSync(data); // перекаты огоньков, рубежи серий, «все привычки дня» (habitparty.js) — до сравнения
    xpSync(data.xp); // полоса опыта в шапке (xp.js) — до сравнения, сама решает, рисовать ли
    if (!online) backOnline();
    netDraw(); // «Нет связи · данные на …» уходит
    obRelogin(fresh?.account ?? null); // снова вошли — сообщения, ждавшие входа, уходят сами (в тот же аккаунт)
    pollResume(); // опрос стоял из‑за «вход устарел» — снова идёт
    // Опрос (dayCheck): перерисовывать только когда что-то изменилось, иначе сбивается прокрутка списка.
    if (json === lastJson) return true;
    lastJson = json;
  } catch (err) {
    if (seq < loadApplied) return true; // свежий ответ уже пришёл — сбой старого запроса не в счёт
    // Нет связи — старые данные пока оставить, следующий опрос позже (poller: 5 → 10 → 30 → 60 с).
    loadFail = String(err?.message ?? "").replace(/^Error invoking remote method '[^']*': (Error: )?/, "").replace(/^[\u2063\u2064]+/, "");
    if (online) { online = false; offlineSince = Date.now(); settle(); }
    netDraw(); // данные на экране — «Нет связи · данные на 22:05»
    // Вход устарел — вместо списка «Войти» (данные остаются: по ним работают часы и полоса дней).
    if (!data || /^вход устарел/.test(loadFail)) { lastJson = ""; render(); } // «Нет связи» и почему
    return /^вход устарел/.test(loadFail) ? "stale" : false;
  }
  noteGoneTasks();
  renderSoon();
  watchPlans();
  if (dayScore === null) tickDayMood();
  tickDue(); // недовольство просрочкой — сразу по свежим данным
  return true;
}

// Ответ списком: три и больше строк, начинающихся с точки, тире или номера.
const listy = (text) => (String(text).match(/^\s*(?:[•\-–—]|\d+[.)])\s/gm) ?? []).length >= 3;
// Вид письма с сервера → анимация (набор Рины): утренний план и «завтра» — свиток, вечерний итог — отчёт; с кнопками —
// колокольчик, про игры (🎮) — отказ. Выключенное событие — облачко без своей позы.
const NOTICE_EV = { morning: "notice_morning", tomorrow: "notice_tomorrow", evening: "notice_evening" };
const noticeMood = (n, buttons) => (Object.hasOwn(NOTICE_EV, n.kind) ? rinaMood(NOTICE_EV[n.kind])
  : buttons.length ? rinaMood("notice_buttons") : /🎮/.test(n.text) ? rinaMood("notice_game") : null);

// Напоминание «⏰ Пора: …» (план начинается) — своя кнопка «Окей»: облачко висит, пока не ответят, и всё это время
// горничная звонит в колокольчик (настроение «remind»). Остальным — кнопки с сервера.
function startButtons(n) {
  // Вечерний итог: цифры — в левой панели (кнопка «Итог дня ←», в воскресенье — «Итог недели ←»; облачко не закрывает).
  if (n.kind === "evening") return [...(n.buttons ?? []), { text: `${data?.day && lpWeekday(data.day) === "вс" ? "Итог недели" : "Итог дня"} ←`, run: lpSummaryFetch, keep: true }];
  if (n.buttons?.length || !/^⏰ Пора:/.test(n.text)) return n.buttons ?? [];
  // «Иду» — ответ, как прежний «Окей»; «+10 мин» — напомнить ещё раз через 10 минут (сам план не двигается; решение владельца 44).
  return [{ text: "Иду", run: () => { reactEv("notice_ok"); ackStarted(n.text); } }, { text: "+10 мин", run: () => poraSnooze(n) }];
}

// --- ошибка с повтором (ревью облачков, макет 9) ---
// Повторяется само только «нет связи» — запрос до сервера не дошёл, второй раз не задвоит; «сервер не ответил» — только кнопкой.
const FAIL_LATER = "Нет связи с сервером — сделаю сама, как только она вернётся.";
const FAIL_MAX = 20;
let failQueue = [];
let failFlushing = false;
const failOffline = (text) => /нет связи с сервером/i.test(text);
/** «Повторить» в облачке ошибки: убрать из очереди, повторить; ошибка снова — действие само скажет её; прошло молча — «Готово ✓». */
async function failRetryNow(retry) {
  failQueue = failQueue.filter((f) => f !== retry);
  hideBubble();
  try { await retry(); } catch { /* своё облачко ошибки — у самого действия */ }
  if ($("#bubble").classList.contains("hidden")) say("Готово ✓", { ms: 2500 });
}
/** Связь вернулась: повторить отложенное по порядку. Облачко «сделаю сама» ещё висит — сменить на «Связь вернулась — сделала ✓». */
async function failFlush() {
  if (!failQueue.length || failFlushing) return;
  failFlushing = true;
  const list = failQueue.splice(0, FAIL_MAX);
  failQueue = [];
  const b = $("#bubble");
  try {
    for (const f of list) {
      try { await f(); } catch { /* своё облачко ошибки — у самого действия */ }
    }
  } finally {
    failFlushing = false;
  }
  if (b.dataset.failq === "1" && !b.classList.contains("hidden") && !failQueue.length) say("Связь вернулась — сделала ✓", { ms: 4000 });
}

// «Реже такое» под письмом Рины (ревью И-01, решение 64). Вид — как на сервере (server/src/letters.ts letterOf): дождь — «other»
// с ☂ в начале; напоминание о плане, вопрос о привычке (у него свои кнопки) и прочее — без неё. Кнопка серая, вопросом письмо
// не делает. Выбор — POST /api/letters/less: те же less:…, что в Telegram и push; ответ сервера — с «↩ Отменить».
const LESS_KINDS = ["morning", "tomorrow", "evening", "date", "game", "note"];
function lessKind(n) {
  // Вопрос «Записать в профиль?» (кнопки you:) — ответ на своё сообщение, списком не выключается: без «Реже такое».
  if ((n?.buttons ?? []).some((x) => /^you:/.test(x.data ?? ""))) return "";
  if (LESS_KINDS.includes(n?.kind)) return n.kind;
  return (!n?.kind || n.kind === "other") && /^\s*☂/.test(n?.text ?? "") ? "rain" : "";
}
function lessButton(n) {
  const k = lessKind(n);
  return k ? { text: "Реже такое", less: true, run: () => lessRun(`less:${k}`) } : null;
}
// Шаг «Реже такое»: сервер отвечает выбором («Не присылать», «Раз в неделю») — к нему «Не надо»; выбор — итогом и «↩ Отменить».
async function lessRun(data) {
  try {
    const r = await maid.api("POST", "/api/letters/less", { data });
    const step = /^less:[a-z]+$/.test(data);
    const buttons = (r?.buttons ?? []).map((b) => ({ text: b.text, run: () => lessRun(b.data) }));
    if (step) buttons.push({ text: "Не надо", run: () => {} });
    say(r?.text || "Готово", { buttons, ms: step ? 0 : 8000 });
    if (r?.changed) maid.changed();
  } catch (e) {
    say(errText(e), { kind: "error", ms: 6000 });
  }
}

/** Письмо с сервера — облачком: метка вида, «Пора» — крупным временем, вопрос о привычке — с серией квадратиками. */
function sayNotice(n, emotion = n.emotion) {
  // Утро (макет 2): коротко — фраза, до трёх строк планов, задача и градусы пилюлями; письмо целиком — кнопкой и в ящике.
  const am = n.kind === "morning" ? morningParse(n.text) : null;
  if (am) {
    const buttons = [{ text: "Открыть день ←", run: plansTodayShow }, { text: "Всё письмо", run: () => say(ibShown(n), { label: noticeLabel(n), notice: n.id, ms: 20000 }) }];
    return say(am.phrase, { label: noticeLabel(n), block: am.block, buttons: [...buttons, lessButton(n)].filter(Boolean), emotion, ms: 20000, sound: "hey", mood: noticeMood(n, buttons), notice: n.id });
  }
  const buttons = startButtons(n);
  const less = lessButton(n);
  const block = habitAskBlock(n);
  // Серия квадратиками — «(серия 5 🔥)» в тексте уже не нужна.
  const text = block ? ibShown(n).replace(/\s*\(серия \d+ 🔥\)/, "") : ibShown(n);
  say(text, { label: noticeLabel(n), hero: poraHero(n), block, buttons: less ? [...buttons, less] : buttons, emotion, ms: buttons.length ? 0 : 20000, sound: "hey", mood: noticeMood(n, buttons), notice: n.id });
}
/** Утреннее письмо (server/src/morning.ts morningText) → { phrase, block }: «Доброе утро! Сегодня 3 плана и 1 задача.», строки
 *  «10:00 Созвон» (до трёх, дальше «ещё N»), пилюли — первая задача на сегодня и погода «☁ +4°». Не похоже на утро — null. */
function morningParse(text) {
  const lines = String(text ?? "").split("\n").map((l) => l.trim());
  if (!/Доброе утро/.test(lines[0] ?? "")) return null;
  const at = (re) => lines.findIndex((l) => re.test(l));
  const iPlans = at(/^<b>Планы<\/b>$/), iTasks = at(/^<b>Задачи<\/b>$/);
  const plans = [], tasks = [];
  if (iPlans >= 0) for (const l of lines.slice(iPlans + 1)) {
    const m = /^• (весь день|\d{1,2}:\d{2})(?:–\d{1,2}:\d{2})? — (.+)$/.exec(l);
    if (!m) break;
    plans.push({ time: m[1] === "весь день" ? "день" : m[1], title: m[2] });
  }
  if (iTasks >= 0) for (const l of lines.slice(iTasks + 1)) {
    if (!l.startsWith("• ")) break;
    tasks.push(l.slice(2));
  }
  const wx = lines.slice(1, iPlans >= 0 ? iPlans : undefined).find((l) => /[+−-]?\d+°/.test(l));
  const deg = wx ? `${wx.match(/^\S+/)[0].replace(/[\p{L}\d+−-].*$/u, "")} ${wx.match(/[+−-]?\d+°/)[0]}`.trim() : "";
  // Число и слово — неразрывно («1 задача» не рвётся на две строки).
  const count = [plans.length ? `${plans.length} ${plural(plans.length, "план", "плана", "планов")}` : "", tasks.length ? `${tasks.length} ${plural(tasks.length, "задача", "задачи", "задач")}` : ""].filter(Boolean);
  const phrase = count.length ? `Доброе утро! Сегодня ${count.join(" и ")}.` : "Доброе утро! Сегодня свободно.";
  const rows = plans.slice(0, 3).map((p) => `<div class="b-plan"><b>${esc(p.time)}</b><span>${tgHtml(p.title)}</span></div>`).join("")
    + (plans.length > 3 ? `<div class="b-note">ещё ${plans.length - 3} — в «Планах дня»</div>` : "");
  const pills = [tasks[0] ? `<span class="b-pill">${tgHtml(tasks[0].replace(/\s*\((сегодня|вчера|[^)]*просроч[^)]*)\)$/, ""))}${tasks.length > 1 ? ` · ещё ${tasks.length - 1}` : ""}</span>` : "",
    deg ? `<span class="b-pill">${esc(deg)}</span>` : ""].join("");
  return { phrase, block: `${rows ? `<div class="b-plans">${rows}</div>` : ""}${pills ? `<div class="b-pills">${pills}</div>` : ""}` };
}
/** «Открыть день ←»: «Планы дня» слева на сегодня (там галочки, перенос, корзина). */
function plansTodayShow() {
  if (!data) return;
  showClock(data.day, { open: true });
  loadFar();
}
/** «⏰ Пора: 19:00–20:00 — Йога» → крупное «19:00», «Йога», ниже «1 ч · следующий план в 21:00». Не «Пора» — null. */
function poraHero(n) {
  const m = /^⏰ Пора: (\d{1,2}:\d{2})(?:–(\d{1,2}:\d{2}))? — ([^\n]+)$/.exec(n.text ?? "");
  if (!m) return null;
  const sub = [];
  if (m[2]) {
    const [a, b] = [m[1], m[2]].map((t) => t.split(":").map(Number)).map(([h, mm]) => h * 60 + mm);
    if (b > a) sub.push(durText(b - a));
  }
  const next = (data?.events ?? []).find((e) => e.time && e.time > m[1] && (!e.status || e.status === "active"));
  if (next) sub.push(`следующий план в ${next.time}`);
  return { time: m[1], title: m[3], sub: sub.join(" · ") };
}
/** «+10 мин» у «Пора»: план затихает на 10 минут (горящая плашка тоже), потом облачко «Пора» приходит снова — если план ещё не отмечен.
 *  Таймер живёт в окне виджета: перезапуск программы его сбрасывает. */
function poraSnooze(n) {
  reactEv("plan_snooze");
  const started = (data?.events ?? []).filter((e) => e.time && minutesUntil(e) <= 0);
  const hit = started.filter((e) => (n.text ?? "").includes(e.title));
  for (const e of hit.length ? hit : started.slice(-1)) quench(e, Date.now() + PORA_SNOOZE_MIN * 60000);
  setTimeout(() => {
    // Сверка — как у ящика (inbox.js, ibPlanSettled): за 10 минут план могли отметить, удалить или перенести на другое время.
    const open = (data?.events ?? []).some((e) => (n.text ?? "").includes(e.title) && (!e.status || e.status === "active"));
    if (open && !ibPlanSettled({ ...n, at: Date.now() })) sayNotice(n);
  }, PORA_SNOOZE_MIN * 60000);
}
const PORA_SNOOZE_MIN = 10;
/** Вопрос о привычке: серия квадратиками до недели («5 дней подряд · ещё 2 — и неделя»), сегодняшний пульсирует; дальше — полоса
 *  до 30 и 100 дней. Серия — с сервера (data.habits[].streak); серии нет — блока нет. */
function habitAskBlock(n) {
  const b = (n.buttons ?? []).map((x) => /^habit:(\d+):(\d{4}-\d{2}-\d{2}):/.exec(x.data ?? "")).find(Boolean);
  const h = b && (data?.habits ?? []).find((x) => x.id === Number(b[1]));
  const s = Number(h?.streak) || 0;
  if (!s) return "";
  const goal = s < 7 ? 7 : s < 30 ? 30 : 100;
  const left = goal - s;
  const words = `${s} ${plural(s, "день", "дня", "дней")} подряд${left > 0 ? ` · ещё ${left} — и ${goal === 7 ? "неделя" : `${goal} дней`}` : ""}`;
  const cells = goal === 7
    ? `<div class="b-cells">${Array.from({ length: 7 }, (_, i) => `<i class="${i < s ? "on" : i === s ? "now" : ""}"></i>`).join("")}</div>`
    : `<div class="b-bar"><i data-w="${Math.round((s / goal) * 100)}%"></i></div>`;
  return `${cells}<div class="b-note">${words}</div>`;
}
/** После «Да» за сегодня: «сегодня уже 7 из 8» полосой (доезжает с 6 до 7) и «осталась одна: …». Не сегодня или привычек нет — пусто. */
function habitDayBlock(id, day) {
  if (!data?.habits?.length || day !== data.day) return "";
  const all = data.habits;
  // До ответа эта привычка не сделана (данные могли уже обновиться) — «было» без неё, «стало» с ней.
  const done = new Set(all.filter((h) => h.status === "done" && h.id !== id).map((h) => h.id));
  const was = done.size;
  done.add(id);
  const left = all.filter((h) => !done.has(h.id) && h.status !== "skipped");
  const w = (k) => Math.round((k / all.length) * 100);
  return `<div class="b-bar grow"><i data-from="${w(was)}%" data-w="${w(done.size)}%"></i></div>`
    + `<div class="b-note">Сегодня уже ${done.size} из ${all.length}${left.length === 1 ? ` · осталась одна: ${esc(left[0].title)}` : ""}</div>`;
}

// Лента уведомлений: что ушло в Telegram — показать и здесь, с кнопками.
async function pollNotices() {
  try {
    const rows = await maid.api("GET", `/api/notices?after=${lastNotice}`);
    failFlush(); // связь есть — отложенное из‑за «нет связи» повторить
    if (!lastNotice) {
      // Первый запрос — только запомнить, где мы; старое не показываем.
      lastNotice = rows[0]?.id ?? 0;
      return true;
    }
    for (const n of rows.reverse()) {
      lastNotice = Math.max(lastNotice, n.id);
      const emotion = n.kind !== "evening" && /🎮/.test(n.text) ? "angry" : n.emotion;
      // В ящик непрочитанного (значок у головы) и сразу сказать; напоминание с кнопками — звонит в колокольчик.
      // Вопрос о привычке, которую уже отметили (пришёл позже отметки), — ни в ящик, ни в облачко (inbox.js, ibSettled).
      if (!inboxAdd({ ...n, emotion })) continue;
      // Спит (человека нет) — не будит и не звенит: перескажет, когда он вернётся.
      if (napping) { missed.push(n); continue; }
      unheardAt = Date.now();
      sayNotice(n, emotion);
    }
    return true;
  } catch (e) {
    // Нет связи — молчим; вход устарел — опрос встаёт до нового входа (poller). Ответ — для опроса, как у load.
    return /вход устарел/.test(String(e?.message ?? e)) ? "stale" : false;
  }
}

// --- вид облачка (ревью облачков 30.11.2026) ---
// Реплика (line) — без метки; письмо (letter) — от сервера; вопрос (ask) — с кнопками ответа; ошибка (error) — красная полоска,
// звук «ой», висит не меньше 8 с. Сводка и праздник — свои вызовы (kind: "summary" / "party").
const BUBBLE_LABEL = { error: "Не получилось", party: "Праздник" };
function bubbleKind(kind, buttons, text) {
  if (kind) return kind;
  if (/^(Не вышло|Нет связи с сервером|Сервер не ответил)/.test(text)) return "error";
  return "";
}
/** Метка письма с сервера: «Итог дня · вт, 1 декабря», «Утро · …», «Пора», «Привычка» — по виду письма и кнопкам. */
function noticeLabel(n) {
  const day = data?.day ? miniLabelDay(data.day) : "";
  if (n.kind === "evening") return day ? `Итог дня · ${day}` : "Итог дня";
  if (n.kind === "morning") return day ? `Утро · ${day}` : "Утро";
  if (n.kind === "tomorrow") return "Завтра";
  if (/^⏰ Пора:/.test(n.text ?? "")) return "Пора";
  if ((n.buttons ?? []).some((x) => /^habit:/.test(x.data ?? ""))) return "Привычка";
  if ((n.buttons ?? []).some((x) => /^tail:|^task:/.test(x.data ?? ""))) return "Хвосты";
  return "";
}
/** «вт, 1 декабря» для метки облачка. */
function miniLabelDay(day) {
  const [dm, wd] = humanDay(day).split(", ");
  return wd ? `${wd}, ${dm}` : dm;
}

// Свёрнутая панель: часы, ближайший план и сводка словами, справа кольцо «сделано из всего» (щелчок — развернуть).
function miniDay(day) {
  const [, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS[m - 1].slice(0, 3)}, ${humanDay(day).split(", ")[1]}`;
}
// Справа от точек — ближайший план сегодня («в 19:00 · Спортзал», «через 25 мин · …», «идёт · …»); планов больше нет — счёт задач.
function miniPlan() {
  for (const e of data.events ?? []) {
    if (!e.time || (e.status && e.status !== "active")) continue;
    const d = minutesUntil(e);
    const [h, m] = e.time.split(":").map(Number);
    const [eh, em] = (e.end_time ?? "").split(":").map(Number);
    const long = e.end_time ? eh * 60 + em - (h * 60 + m) : 30; // сколько идёт (без конца — 30 мин)
    if (d + long <= 0) continue;
    const rel = d <= 0 ? "идёт" : d < 60 ? `через ${d} мин` : `через ${Math.round(d / 60)} ч`;
    // Золотой час: скоро начало (15 мин) или начался, а на «⏰ Пора» ещё не ответили (planHeat); ответили — обычный цвет.
    const lv = planHeat(e)?.level;
    return { e, time: e.time, rel, title: e.title, soon: d > 0 ? d <= 15 : !!lv && lv !== "soon", d };
  }
  return null;
}
const RING = 2 * Math.PI * 16.5;
// Новая задача (её не было при прошлой перерисовке — записали в чате, в Telegram, с телефона) въезжает в список с бликом цвета
// виджета, ARRIVE_SHOW мс. Первая загрузка — без анимации: всё «новое». --arrive-delay — сколько уже прошло, чтобы перерисовка не начинала заново.
const ARRIVE_SHOW = 1600;
const taskArriveAt = new Map();
let knownTasks = null;
function noteArrivals(all) {
  const ids = new Set(all.map((t) => t.id));
  if (knownTasks) for (const id of ids) if (!knownTasks.has(id)) taskArriveAt.set(id, Date.now());
  knownTasks = ids;
  for (const [id, at] of taskArriveAt) if (Date.now() - at > ARRIVE_SHOW) { taskArriveAt.delete(id); arriveScrolled.delete(String(id)); }
}
const arriving = (t) => taskArriveAt.has(t.id) && !matchMedia("(prefers-reduced-motion: reduce)").matches;
// Новая привычка или курс (завели в чате, в Telegram) — так же въезжает в список «Привычки»; ключ строки — «h<id>».
const habitArriveAt = new Map();
let knownHabits = null;
/** Учесть новые привычки (въезд) и вернуть удалённые с прошлой перерисовки — ключи строк ("12") для settleRows. */
function noteHabitArrivals(all) {
  const ids = new Set(all.map((h) => h.id));
  const gone = new Set(knownHabits ? [...knownHabits].filter((id) => !ids.has(id)).map(String) : []);
  if (knownHabits) for (const id of ids) if (!knownHabits.has(id)) habitArriveAt.set(id, Date.now());
  knownHabits = ids;
  for (const [id, at] of habitArriveAt) if (Date.now() - at > ARRIVE_SHOW) { habitArriveAt.delete(id); arriveScrolled.delete(`h${id}`); }
  return gone;
}
const habitArriving = (h) => habitArriveAt.has(h.id) && !matchMedia("(prefers-reduced-motion: reduce)").matches;
// Задач больше, чем помещается, — новая встаёт за краем списка, и въезд играл невидимым: список докручивается к ней один раз
// (перерисовки во время въезда прокрутку не дёргают; уже видна — «nearest» не двигает).
const arriveScrolled = new Set();
function scrollToArrival() {
  for (const li of $("#body").querySelectorAll("li.arrive")) {
    if (arriveScrolled.has(li.dataset.arrive)) continue;
    arriveScrolled.add(li.dataset.arrive);
    li.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}
// --- Строки, что появились или ушли на глазах: блок планов под часами, важные даты над ним, удалённая привычка ---
// Перед перерисовкой — снимок (ключ → место и сама строка), после — новые въезжают с бликом, оставшиеся доезжают со старого
// места, ушедшие гаснут на старом месте (их копия — внутри блока, position: absolute). Первая отрисовка и спрятанная панель —
// без анимации: снимок null. Въезд держится ROW_IN мс и при перерисовке продолжается, а не начинается заново (rowInAt).
const ROW_IN = 1600;
const rowInAt = new Map(); // "имя:ключ" → когда появилась
const rowsSeen = new Set(); // блоки, которые уже рисовались видимыми
/** Что появилось, что осталось, что ушло; only — уходят только эти ключи (у привычек — удалённые, а не спрятанные отмеченные). */
function rowChanges(was, now, only = null) {
  const added = new Set([...now].filter((k) => !was.has(k)));
  const kept = new Set([...now].filter((k) => was.has(k)));
  const gone = new Set([...was].filter((k) => !now.has(k) && (!only || only.has(k))));
  return { added, kept, gone };
}
// Панель видна (не свёрнута и не спрятана): пустой блок сам может быть скрыт (:empty), а первая строка в нём — уже на глазах.
const panelShown = (box) => box.closest(".w")?.offsetParent != null;
function snapRows(box, sel, keyOf, name) {
  if (!rowsSeen.has(name) || !panelShown(box)) return null;
  const out = new Map();
  for (const el of box.querySelectorAll(sel)) {
    const k = keyOf(el);
    if (k) out.set(k, { r: el.getBoundingClientRect(), el, tag: el.parentElement.tagName, cls: el.parentElement.className });
  }
  return out;
}
function settleRows(box, sel, keyOf, was, { name, flip = true, arrive = true, gone = null, pop = false } = /** @type {{ name?: string, flip?: boolean, arrive?: boolean, gone?: any, pop?: boolean }} */ ({})) {
  if (panelShown(box)) rowsSeen.add(name);
  const els = new Map([...box.querySelectorAll(sel)].map((el) => /** @type {[any, Element]} */ ([keyOf(el), el])).filter(([k]) => k));
  const now = Date.now();
  for (const [k, at] of rowInAt) if (now - at > ROW_IN) rowInAt.delete(k);
  if (!was || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const ch = rowChanges(new Set(was.keys()), new Set(els.keys()), gone);
  if (arrive) for (const k of ch.added) rowInAt.set(`${name}:${k}`, now);
  for (const [k, el] of els) {
    const since = rowInAt.get(`${name}:${k}`);
    if (since !== undefined) { rowIn(el, now - since, pop); continue; }
    const dy = flip && was.has(k) ? was.get(k).r.top - el.getBoundingClientRect().top : 0;
    if (Math.abs(dy) > 1) el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 380, easing: "cubic-bezier(.2, .8, .2, 1)" });
  }
  for (const k of ch.gone) ghostRow(box, was.get(k));
}
function rowIn(el, t, pop) {
  const a = el.animate(pop
    ? [{ opacity: 0, transform: "scale(.6)" }, { opacity: 1, transform: "scale(1.08)", offset: 0.6 }, { opacity: 1, transform: "none" }]
    : [{ opacity: 0, transform: "translateX(-16px) scale(.97)" }, { opacity: 1, transform: "none" }],
  { duration: 550, easing: pop ? "ease-out" : "cubic-bezier(.2, .9, .3, 1.25)" });
  const g = el.animate([{ filter: "brightness(1.8)" }, { filter: "none" }], { duration: ROW_IN, easing: "ease-out" });
  a.currentTime = g.currentTime = t;
}
// Ушедшая строка: она сама (уже вне списка) в обёртке с классом прежнего родителя — чтобы стили остались — на старом месте.
function ghostRow(box, old) {
  const wrap = document.createElement(old.tag);
  wrap.className = `${old.cls} row-ghost`;
  wrap.appendChild(old.el);
  box.appendChild(wrap); // до замера: ушла последняя строка — пустой блок спрятан (:empty) и меряется как 0,0
  const b = box.getBoundingClientRect();
  Object.assign(wrap.style, { position: "absolute", left: `${old.r.left - b.left + box.scrollLeft}px`, top: `${old.r.top - b.top + box.scrollTop}px`,
    width: `${old.r.width}px`, margin: "0", padding: "0", pointerEvents: "none", zIndex: "3" });
  const done = () => wrap.remove();
  wrap.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(18px)" }], { duration: 520, delay: 120, easing: "ease-in", fill: "forwards" }).finished.then(done, done);
}
// Привычки, отмеченные в этом окне, — когда (для порядка отмеченных). Перестройка списка привычек — плавная: строка едет
// со старого места на новое (FLIP: запомнить места до перерисовки, после — сдвинуть обратно и отпустить).
const habitDoneAt = new Map();
function habitRects() {
  const out = new Map();
  for (const li of $("#body").querySelectorAll(".habit-list li")) {
    const id = li.querySelector("[data-habit]")?.dataset.habit;
    if (id) out.set(id, li.getBoundingClientRect().top);
  }
  return out;
}
function flipHabits(was) {
  if (!was.size || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const li of $("#body").querySelectorAll(".habit-list li")) {
    const top = was.get(li.querySelector("[data-habit]")?.dataset.habit);
    const dy = top === undefined ? 0 : top - li.getBoundingClientRect().top;
    if (Math.abs(dy) > 1) li.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 380, easing: "cubic-bezier(.2, .8, .2, 1)" });
  }
}
// Свечение свёрнутой карточки замечено: {"дата:id": 1} в localStorage «maid.miniSeen», только за сегодня.
let miniSeen = {};
try { miniSeen = JSON.parse(localStorage.getItem("maid.miniSeen") ?? "{}") ?? {}; } catch {}
function seeMini() {
  const plan = data && miniPlan();
  if (!plan || plan.rel !== "идёт" || miniSeen[ackKey(plan.e)]) return;
  for (const k of Object.keys(miniSeen)) if (!k.startsWith(`${plan.e.date_iso}:`)) delete miniSeen[k];
  miniSeen[ackKey(plan.e)] = 1;
  try { localStorage.setItem("maid.miniSeen", JSON.stringify(miniSeen)); } catch {}
  $("#mini").classList.remove("live");
}
$("#mini").addEventListener("pointerdown", seeMini);
// Вторая строка свёрнутой карточки — варианты от полного к короткому: «через 1 ч · 2 просрочены · осталось 5 из 9» → без отсчёта
// (время плана видно строкой выше) → без счёта → только «2 просрочены». Просрочка не пропадает никогда. Без плана счёта нет.
// 26.11.2026 (одобрено владельцем): в кольце больше нет цифр, поэтому вместо «N дел» — «осталось N из M» (left — все
// несделанные, вместе с просроченными; total — всего на сегодня), всё сделано — «всё сделано»; счёт уходит позже отсчёта.
function miniSubLines(rel, late, left, total) {
  const lateTxt = late ? `${late} ${plural(late, "просрочено", "просрочены", "просрочено")}` : "";
  const restTxt = rel && total > 0 ? (left > 0 ? `осталось ${left} из ${total}` : "всё сделано") : "";
  // Отсчёт — самое срочное в строке, уходит последним (решение владельца 26.11.2026): сперва счёт сокращается до «23 из 24».
  const restShort = rel && total > 0 ? (left > 0 ? `${left} из ${total}` : "всё сделано") : "";
  const ways = [[rel, lateTxt, restTxt], [rel, lateTxt, restShort], [rel, lateTxt], late ? [lateTxt] : [rel]];
  return [...new Set(ways.map((w) => w.filter(Boolean).join(" · ")))].filter(Boolean);
}
// Ставит первый вариант, что влезает целиком (строка в карточке 136 px — полная при просрочке обрывалась «через 40 мин · 2 п…»).
// Карточка скрыта (развёрнута панель) — мерить нечем, стоит полный; подгоняется при сворачивании (setCollapsed) и после шрифта.
let miniLines = [];
function fitMiniSub() {
  const el = $("#miniSub");
  // Нет связи при данных (ревью Д-04) — строка под часами говорит об этом вместо сводки: полная → короче → «Нет связи».
  const net = netParts();
  const lines = net ? [`${net.head} · данные на ${net.at}`, `${net.head} · ${net.at}`, net.head] : miniLines;
  el.classList.toggle("net", Boolean(net));
  el.textContent = lines[0] ?? "";
  for (const line of lines) {
    el.textContent = line;
    if (!el.clientWidth || el.scrollWidth <= el.clientWidth) return;
  }
}
document.fonts?.ready.then(fitMiniSub);
// Свёрнутая карточка по времени суток (вариант Б полного ревью 19.11.2026, выбран пользователем): одна строка отвечает на вопрос,
// который в это время и задают. Ночь — как сон горничной (afterBedtime: от «Отбоя» до «Утра») и всё после полуночи до «Утра»
// (вечер вчерашнего дня после полуночи не оценивается: data.day уже новый); утро — от «Утра» до 11:00; вечер — с 18:00; остальное —
// день. План идёт или начнётся в течение MINI_NEAR минут — в любое время дневной вид: отсчёт, золотой час и свечение живут в нём.
const MINI_MORNING_END = 11;
const MINI_EVENING = 18;
const MINI_NEAR = 60;
function miniPeriod(t, near) {
  if (near) return "day";
  const h = t.getHours();
  if (afterBedtime(t) || h * 60 + t.getMinutes() < daySleep.wakeMin) return "night";
  if (h < MINI_MORNING_END) return "morning";
  return h >= MINI_EVENING ? "evening" : "day";
}
// Первый план «завтра» для вечера и ночи: до полудня (ночь после полуночи) data.day уже новый — это ближайший план сегодня,
// иначе — первый план следующего дня из data.upcoming. Со временем — раньше, чем без времени.
function miniTomorrow(now) {
  const list = now.getHours() < 12
    ? (data.events ?? []).filter((e) => !e.time || minutesUntil(e) > 0)
    : (data.upcoming ?? []).filter((e) => e.date_iso === dayAfter(data.day, 1));
  const e = list.find((x) => x.time) ?? list[0];
  return e ? `завтра ${e.time ? `${e.time} · ` : ""}${e.title}` : "";
}
// Оценка дня: показатель rating_day из /api/today (тот же, что пишут звёзды облачка, Telegram и «оценка дня 7» в чате);
// поставили с карточки, а данные ещё старые, — она (miniRated, только за тот же день).
let miniRated = null;
function dayRating() {
  const m = (data.metrics ?? []).find((x) => x.key === "rating_day");
  if (m) return Number(m.value);
  return miniRated?.day === data.day ? miniRated.v : null;
}
// Что на карточке в эту часть суток: первая строка (HTML), варианты второй (fitMiniSub ставит влезающий), ряд под верхом (HTML).
function miniView(part, { plan, late, left, done, now }) {
  if (part === "morning") {
    const ahead = (data.events ?? []).filter((e) => !e.time || minutesUntil(e) > 0);
    const plans = ahead.length ? `${ahead.length} ${plural(ahead.length, "план", "плана", "планов")}` : "";
    const lines = miniSubLines(plans, late, left, done + left);
    if (!lines.length && left > 0) lines.push(`${left} ${plural(left, "дело", "дела", "дел")}`);
    // Три ближайших плана со временем — плашками цвета плана (как точки ленты «Дальше»): время, под ним название. Цвет — в data-c,
    // его ставит renderMini (style="…" в разметке запрещён политикой страницы, style-src 'self').
    const chips = ahead.filter((e) => e.time).slice(0, 3)
      .map((e) => `<span data-c="${esc(colorOf(e))}" title="${esc(`${e.time} ${e.title}`)}"><b>${esc(e.time)}</b>${esc(e.title)}</span>`);
    return { line1: "Доброе утро ☀", lines, extra: chips.length ? `<div class="mini-plans">${chips.join("")}</div>` : "" };
  }
  if (part === "evening") {
    const total = done + left;
    const next = miniTomorrow(now); // строки — текст (fitMiniSub ставит textContent), не разметка: без esc
    const lateTxt = late ? miniSubLines("", late, 0, 0)[0] : "";
    const lines = [...new Set([[lateTxt, next].filter(Boolean).join(" · "), lateTxt || next])].filter(Boolean);
    // Десять звёзд оценки дня — как под вечерним итогом, не дожидаясь его. День уже оценён (здесь, в облачке, в Telegram) —
    // ряда нет совсем (20.11.2026: раньше звёзды горели до оценки и висели, хотя улетели к горничной).
    const stars = Array.from({ length: 10 }, (_, i) => `<button type="button" class="rate-star" data-v="${i + 1}" title="${i + 1} из 10" aria-label="Оценить день на ${i + 1} из 10"><img src="../assets/star.png" alt="" draggable="false" /></button>`).join("");
    return {
      line1: !total ? "Добрый вечер" : done >= total ? "Всё сделано ✨" : `Сделано ${done} из ${total}`,
      lines,
      extra: dayRating() ? "" : `<div class="mini-rate"><span>Как прошёл день?</span><span class="mini-stars" id="miniStars">${stars}</span></div>`,
    };
  }
  // Ночь — без просрочки и счёта: только что завтра первым.
  if (part === "night") return { line1: "Спокойной ночи", lines: [miniTomorrow(now)].filter(Boolean), extra: "" };
  return {
    line1: plan
      ? `<span class="mini-plan${plan.soon ? " soon" : ""}"><b>${esc(plan.time)}</b> ${esc(plan.title)}</span>`
      : left > 0 ? `Задачи · ${left}` : "Всё на сегодня ✨",
    // Вторая строка — главное словами: когда план, что просрочено, сколько осталось (что влезает, miniSubLines).
    lines: miniSubLines(plan?.rel, late, left, done + left),
    extra: "",
  };
}
let miniPart = "";
let miniExtraHtml = "";
let miniRateBusy = false; // звёзды карточки летят — ряд не пересобирать
function renderMini(open, todo, left, done) {
  const plan = miniPlan();
  const late = open.filter(overdue).length;
  const now = new Date();
  const part = miniPeriod(now, plan && plan.d <= MINI_NEAR);
  const view = miniView(part, { plan, late, left, done, now });
  $("#miniTasks").innerHTML = view.line1;
  miniLines = view.lines;
  fitMiniSub();
  $("#miniSub").classList.toggle("late", late > 0 && part !== "night");
  const mini = $("#mini");
  for (const p of ["morning", "evening", "night"]) mini.classList.toggle(p, part === p);
  if (view.extra !== miniExtraHtml && !miniRateBusy) {
    $("#miniExtra").innerHTML = miniExtraHtml = view.extra;
    for (const s of $("#miniExtra").querySelectorAll("[data-c]")) s.style.setProperty("--c", s.dataset.c);
  }
  // Сменилась часть суток — строки и ряд въезжают снизу (не при первом показе и только у видимой, свёрнутой карточки).
  if (miniPart && miniPart !== part && collapsed) {
    for (const el of [mini.querySelector(".mini-text"), $("#miniExtra")]) {
      el.classList.remove("swap");
      void el.offsetWidth;
      el.classList.add("swap");
    }
  }
  miniPart = part;
  // План идёт — обводка со свечением, пока человек не ткнул в карточку и не развернул панель (или ответил на «⏰ Пора»).
  mini.classList.toggle("live", part === "day" && plan?.rel === "идёт" && !miniSeen[ackKey(plan.e)] && planAcks[ackKey(plan.e)] !== "ok");
  const ring = miniRing(done, done + left);
  $("#miniArc").style.strokeDasharray = `${ring.part * RING} ${RING}`;
  $("#miniCount").textContent = ring.mark;
  $("#miniOpen").classList.toggle("full", ring.full);
  $("#miniOpen").classList.toggle("empty", ring.empty);
  $("#miniOpen").title = ring.label && part !== "night" ? `${ring.label} · развернуть панель` : "Развернуть панель";
  $("#miniOpen").setAttribute("aria-label", $("#miniOpen").title);
}
// Кольцо свёрнутой карточки (26.11.2026, одобрено владельцем): без цифр — «11/27» не влезало и повторяло строку слева. Только дуга
// (part — доля сделанного), всё сделано — полное кольцо и ✓ внутри, дел нет — пустое бледное кольцо без знака (кнопка того же
// размера — ширина не прыгает). Числа — в подсказке и aria-label кнопки («Сделано 11 из 27»).
function miniRing(done, total) {
  if (!(total > 0)) return { part: 0, mark: "", full: false, empty: true, label: "" };
  const d = Math.min(Math.max(0, done), total);
  const full = d === total;
  return { part: d / total, mark: full ? "✓" : "", full, empty: false, label: `Сделано ${d} из ${total}` };
}
// Въезд доигран — класс снять: копия карточки при развороте (foldAnimated, cloneNode) иначе проиграла бы его заново и стояла пустой.
for (const el of [$("#mini .mini-text"), $("#miniExtra")]) el.addEventListener("animationend", (e) => { if (e.animationName === "miniSwap") el.classList.remove("swap"); });
// Звёзды вечерней карточки: та же оценка дня, что под вечерним итогом, — POST /api/rate за день с сервера (data.day),
// анимация rateShow на ряду карточки; ответ — облачком над головой, панель остаётся свёрнутой.
$("#miniExtra").addEventListener("click", async (ev) => {
  const star = ev.target.closest(".rate-star");
  const row = star?.closest(".mini-stars");
  if (!star || !row || row.classList.contains("rated") || miniRateBusy || !data) return;
  const v = Number(star.dataset.v);
  const day = data.day;
  miniRateBusy = true;
  const shown = rateShow(v, row);
  try {
    const r = await maid.api("POST", "/api/rate", { day, value: v });
    await shown;
    miniRated = { day, v };
    say(r.text, { ms: 5000, mood: rinaMood(rateEv(v)), stay: true });
    maid.changed();
  } catch (e) {
    await shown;
    say(errText(e), { kind: "error", ms: 6000, stay: true });
  } finally {
    miniRateBusy = false;
    // Ряд пересобрать (null — такого вида не бывает, даже если в новом виде ряда нет): оценили — ряд уходит, не вышло — снова пустые звёзды.
    miniExtraHtml = null;
    render();
  }
});

function setCollapsed(on) {
  collapsed = on;
  if (on) wxFxStop(); // свёрнут — без сцены погоды (weather.js)
  if (!on && !autoOpened) seeMini(); // развернул сам (не горничная для сообщения) — свечение карточки замечено
  hideClock(); // свёрнутый вид — без панели планов; разворот — выдвижная панель уходит, а не превращается в обычную
  lpOnFold(); // и режим левой панели (leftpanel.js) — кроме разворота щелчком по его ящику
  // История чата закрывается со сворачиванием: развернули — снова список задач, а не старая история.
  if (on && !$("#chatHist").classList.contains("hidden")) toggleHistory(false);
  $("#w").classList.toggle("hidden", on);
  $("#stage").classList.toggle("folded", on);
  if (on) fitMiniSub(); // карточку только что показали — теперь строку есть чем мерить
  // Строка чата спряталась вместе с панелью — фокус из неё убрать сразу. Иначе он оставался в невидимой строке, и первый же щелчок
  // по облачку (✕, «Отменить») уводил его: blur → focusInput(false) → окно становилось сквозным посреди щелчка, и щелчок пропадал.
  if (on && $("#w").contains(document.activeElement)) {
    document.activeElement.blur();
    maid.focusInput(false);
  }
  // Недописанное сообщение переходит в строку, которая теперь видна (раньше у карточки и панели были две отдельные строки,
  // и текст из свёрнутой пропадал при разворачивании). Развернули сами — курсор сразу в чате, в конце текста.
  const typing = document.activeElement === $("#miniInput");
  const d = moveDraft(on, chatInput.value, $("#miniInput").value);
  $("#miniInput").value = d.mini;
  if (chatInput.value !== d.chat) { chatInput.value = d.chat; fitChat(); syncSend(); }
  if (!on && d.chat.trim() && (typing || !autoOpened)) {
    maid.focusInput(true);
    chatInput.focus();
    chatInput.setSelectionRange(d.chat.length, d.chat.length);
  }
  syncLift();
  sendFold();
  // Запоминается свёрнутость, выбранная вами: панель, развёрнутая сама ради сообщения (autoOpened), после перезапуска снова свёрнута.
  if (!autoOpened && !napFolded) saveFold();
}
// Черновик при сворачивании (toMini) и разворачивании. В карточке строка одна — переносы там пробелами; если в карточке текст
// не трогали, в панели остаются исходные переносы. Скрытая строка карточки после разворота пустая — второго черновика нет.
function moveDraft(toMini, chat, mini) {
  const flat = chat.replace(/\s*\n\s*/g, " ");
  return toMini ? { chat, mini: flat } : { chat: mini === flat ? chat : mini, mini: "" };
}
function saveFold() {
  try { localStorage.setItem("maid.collapsed", collapsed ? "1" : ""); } catch {}
}

// Режим «вниз» (решает main, когда свёрнутую карточку отпустили у верха экрана): карточка стоит на месте верха панели (--lift над низом
// окна), панель и выдвижные «Планы на день» раскрываются вниз, облачко — слева от карточки. Пока карточка переставляется внутри окна,
// а main сдвигает окно, виджет на кадр спрятан — на экране карточка не прыгает.
function syncLift() {
  const st = $("#stage");
  const h = $("#mini").offsetHeight || 68;
  st.style.setProperty("--lift", `${Math.max(0, Math.max(380, innerHeight - 380) - h)}px`);
  if (collapsed) sendFold();
  syncDrawer();
}
// Режим «вниз»: облачко — у головы, как обычно, если оно там целиком на экране; у самого верха экрана — слева от карточки
// (CSS .stage.folded.down:not(.bubble-up)). Меряется само облачко на месте у головы, с его настоящей высотой (до кадра отрисовки,
// так что не мигает). 23.11.2026: раньше место прикидывалось с запасом (облачко не меньше 120 px плюс 60% роста горничной),
// и даже короткое «…» уезжало влево от карточки, хотя у головы помещалось.
const BUBBLE_UP_GAP = 4; // столько от верха экрана облачку должно остаться
function placeBubble() {
  const st = $("#stage");
  const b = $("#bubble");
  // То же облачко сменило шаг (ряд «Позже», поле времени), окно не двигали — место не меняется: не прыгает от панели к голове.
  const keep = st.classList.contains("bubble-side") && bubbleSideY === screenY;
  st.classList.remove("bubble-side");
  bubbleSideY = screenY;
  if (!st.classList.contains("down")) {
    st.classList.remove("bubble-up");
    return void st.classList.toggle("bubble-side", bubbleCramped(keep));
  }
  st.classList.add("bubble-up");
  const drop = parseFloat(b.style.getPropertyValue("--drop")) || 0; // сдвиг fitBubble — не в счёт
  const top = screenY + b.getBoundingClientRect().top - drop - (screen.availTop ?? 0);
  st.classList.toggle("bubble-up", top >= BUBBLE_UP_GAP);
}
// Развёрнутый виджет у самого верха экрана: над панелью видна одна голова горничной, и облачку у головы остаётся полоска между
// верхом экрана и панелью (при размере «m» — 180 px, «s» — 146). Сверка 29.11.2026: длинная сводка в ней показывалась окошком
// в 5 строк из 11, а при «горничной слева» (облачко шириной 124 px) на втором шаге «Позже» текста не было вовсе — одни кнопки.
// Если облачко во весь рост в эту полоску не помещается, оно встаёт сбоку от панели, слева, и растёт вниз от её верха
// (CSS .stage.bubble-side) — как у свёрнутой карточки в режиме «вниз»: полная ширина, весь текст и кнопки. Меряется облачко на
// обычном месте у головы и без потолка высоты (--room); помещается — остаётся у головы. Свёрнутый вид и виджет без горничной — как было.
// Место выбирается на каждую новую реплику (say) и когда окно подвинули; пока то же облачко меняет шаги — остаётся, где встало (keep).
let bubbleSideY = null; // при каком положении окна место облачку выбрано (fitBubble перевыбирает, когда окно подвинули)
function bubbleCramped(keep = false) {
  const st = $("#stage");
  const b = $("#bubble");
  const gone = (screen.availTop ?? 0) - screenY; // столько верха окна за краем экрана
  if (gone <= 0 || st.classList.contains("folded") || b.classList.contains("hidden")) return false;
  const perch = $("#perch");
  const cs = getComputedStyle(perch);
  if (cs.clipPath === "none") return false;
  if (keep) return true;
  const room = b.style.getPropertyValue("--room");
  if (room) b.style.removeProperty("--room");
  const tall = b.offsetHeight;
  if (room) b.style.setProperty("--room", room);
  const line = perch.getBoundingClientRect().bottom + parseFloat(cs.marginBottom); // верх панели в окне
  return tall > line - gone - BUBBLE_UP_GAP;
}
// Окно у верха экрана: прозрачный верх окна разрешено уводить за край (main.js, widgetBounds), а с ним уходил и верх высокого
// облачка. Тогда облачко опускается ровно на ушедшее и возвращается, когда окно ниже. Ниже верха панели ему нельзя: ряд
// горничной там срезан (style.css, .perch clip-path) — 29.11.2026 длинная сводка у верха экрана уходила под срез, конец текста
// и кнопки пропадали. Опускается до верха панели (на отступ облачка, 70 px); не помещается и так — встаёт сбоку от панели
// (bubbleCramped), и там его потолок высоты (--room) — до низа окна. Где среза нет (режим «вниз», виджет без горничной) —
// опускается на всё ушедшее.
// Окно двигает main.js, событий о сдвиге здесь нет — проверка раз в 250 мс, пока облачко видно, и при смене его размера.
// Свёрнутый виджет с выдвинутыми «Планами на день»: облачко поднимается выше верха окна (окно на экране целиком) — тогда оно
// укорачивается сверху (--room, текст и карточки листаются), низ на месте.
function fitBubble() {
  const b = $("#bubble");
  const was = parseFloat(b.style.getPropertyValue("--drop")) || 0;
  const st = $("#stage");
  if (b.classList.contains("hidden")) {
    if (was) b.style.setProperty("--drop", "0px");
    st.classList.remove("bubble-side");
    return;
  }
  if (b._jolt?.playState === "running") return; // облачко трясётся (wordfxJolt) — замер был бы с поворотом; перемерит по окончании
  if (bubbleSideY !== screenY) placeBubble(); // окно подвинули (к верху экрана или от него) — место облачку выбирается заново
  if (st.classList.contains("bubble-side")) {
    // Сбоку от панели: не опускается, растёт вниз от верха панели — потолок высоты до низа окна.
    if (was) b.style.setProperty("--drop", "0px");
    const low = `${Math.max(120, Math.floor(innerHeight - b.getBoundingClientRect().top - 8))}px`;
    if (b.style.getPropertyValue("--room") !== low) b.style.setProperty("--room", low);
    const txt = $("#bubbleText");
    return void txt.classList.toggle("fxb", (txt.dataset.fx === "1" || txt.dataset.fits === "1") && b.offsetHeight < parseFloat(low) - 1);
  }
  const r = b.getBoundingClientRect();
  const top = screenY + r.top - was - (screen.availTop ?? 0);
  const perch = $("#perch");
  const cs = getComputedStyle(perch);
  // Сколько облачку можно опуститься: от его обычного низа до линии среза ряда горничной (верх панели).
  const maxDrop = cs.clipPath === "none" ? Infinity : Math.max(0, Math.floor(perch.getBoundingClientRect().bottom + parseFloat(cs.marginBottom) - (r.bottom - was)));
  const drop = Math.min(Math.max(0, Math.ceil(4 - top)), maxDrop);
  if (drop !== was) b.style.setProperty("--drop", `${drop}px`);
  // Потолок высоты не зависит от нынешней высоты облачка (иначе укороченное не вырастало бы обратно): от верха окна, а когда
  // верх окна ушёл за экран дальше, чем облачко может опуститься, — меньше на этот остаток.
  const gone = Math.max(0, (screen.availTop ?? 0) - screenY); // столько верха окна за краем экрана
  const lift = Number.isFinite(maxDrop) ? -Math.max(0, gone - maxDrop) : drop;
  const room = `${Math.max(120, Math.floor(r.bottom - was + lift - 4))}px`;
  if (b.style.getPropertyValue("--room") !== room) b.style.setProperty("--room", room);
  // Слова с характером и походка букв у текста, который помещается (say: data-fits): тексту снимают обрезку, только пока
  // облачко не упёрлось в потолок высоты (иначе текст должен листаться).
  const tx = $("#bubbleText");
  tx.classList.toggle("fxb", (tx.dataset.fx === "1" || tx.dataset.fits === "1") && b.offsetHeight < parseFloat(room) - 1);
}
setInterval(fitBubble, 250);
new ResizeObserver(fitBubble).observe($("#bubble"));
// Сколько горничная выглядывает над карточкой (или над панелью): main не пускает её голову за верх экрана.
function sendFold() {
  const m = $("#maid");
  const head = m.offsetHeight ? Math.max(0, Math.round(m.offsetHeight + parseFloat(getComputedStyle($("#perch")).marginBottom))) : 0;
  // Высота карточки — без строки вопроса, плюс место под неё и под тень снизу (76 px): при наведении это число не меняется.
  const ask = $("#mini .mini-ask");
  const h = ($("#mini").offsetHeight || 68) - (ask?.offsetHeight ? ask.offsetHeight + 10 : 0) + 76;
  maid.foldState(collapsed, h, head);
}
new ResizeObserver(() => syncLift()).observe($("#mini"));
new ResizeObserver(() => sendFold()).observe($("#maid"));
addEventListener("resize", syncLift);
maid.on("down", (on) => {
  const st = $("#stage");
  st.style.opacity = "0";
  $("#mini").style.transition = "none"; // карточка встаёт на новое место сразу, без съезда по margin-bottom
  st.classList.toggle("down", Boolean(on));
  syncLift();
  requestAnimationFrame(() => requestAnimationFrame(() => maid.downReady()));
});
maid.on("down-shown", () => requestAnimationFrame(() => {
  placeBubble();
  $("#stage").style.opacity = "";
  $("#mini").style.transition = "";
}));

// Свернуть/развернуть с анимацией. Свернуть: содержимое панели ссыпается вниз, панель сжимается в карточку с пружинкой,
// горничная едет вниз на её верхнем краю и выглядывает из-за карточки головой, из-за края — облачко пыли.
// Развернуть: панель вырастает из карточки с перелётом, горничная подскакивает с карточки и садится на край, строки въезжают по очереди.
let folding = null;
function foldAnimated(on) {
  if (on === collapsed) return;
  besideRun?.(); // свернули посреди выезда к главному окну — выезд останавливается, дальше обычная свёртка
  // Свернули — облачко закрывается (24.11.2026: оставалось висеть у карточки). Непрочитанное остаётся в значках.
  if (on && !$("#bubble").classList.contains("hidden")) hideBubble();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setCollapsed(on);
  folding?.();
  const from = on ? $("#w") : $("#mini");
  const r0 = from.getBoundingClientRect();
  const m0 = $("#maid").getBoundingClientRect();
  // Уходящая панель остаётся копией на своём месте, пока её не сменит новая.
  const stage = $("#stage");
  stage.classList.add("fold-anim"); // на время анимации: без CSS-переходов панелей и с обычной линией обрезки горничной
  const ghost = from.cloneNode(true);
  ghost.removeAttribute("id");
  ghost.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
  ghost.classList.remove("hidden");
  ghost.classList.add("fold-ghost");
  Object.assign(ghost.style, { left: `${r0.left}px`, top: `${r0.top}px`, width: `${r0.width}px`, height: `${r0.height}px`, margin: "0" });
  document.body.append(ghost);
  setCollapsed(on);
  const to = on ? $("#mini") : $("#w");
  const r1 = to.getBoundingClientRect();
  const m1 = $("#maid").getBoundingClientRect();
  const dy = m0.top - m1.top; // где горничная была относительно нового места
  const maidEl = $("#maid");
  const alpha = String(cfg.opacity); // панели прозрачны по настройке — анимация кончается на ней, а не на 1
  const anims = [];
  const run = (el, kf, opt) => {
    const a = el.animate(kf, opt);
    anims.push(a);
    return a;
  };
  maidEl.style.transformOrigin = "50% 100%";
  const down = stage.classList.contains("down"); // у верха экрана: верх панели на месте, она сжимается и растёт снизу
  if (on) {
    // Содержимое ссыпается вниз, сверху вниз по очереди (в режиме «вниз» — уходит вверх, к карточке).
    [...ghost.children].forEach((c, i) => run(c, [{ transform: "none", opacity: 1 }, { transform: `translateY(${down ? -18 : 26}px) scale(.96)`, opacity: 0 }],
      { duration: 220, delay: i * 28, easing: "cubic-bezier(.5, 0, .9, .4)", fill: "forwards" }));
    // Панель сжимается вниз в карточку: низ на месте, верх опускается с пружинкой.
    // Низ едет от низа панели к низу карточки (под ней место под строку вопроса).
    const h0 = r0.height, h1 = r1.height;
    const top = (hk) => `${down ? r0.top : r0.bottom + (r1.bottom - r0.bottom) * Math.min(1, (h0 - hk) / Math.max(1, h0 - h1)) - hk}px`;
    run(ghost, [
      { height: `${h0}px`, top: top(h0), borderRadius: "16px", offset: 0 },
      { height: `${h1 * 0.82}px`, top: top(h1 * 0.82), borderRadius: "22px", offset: 0.62 },
      { height: `${h1 * 1.07}px`, top: top(h1 * 1.07), offset: 0.8 },
      { height: `${h1}px`, top: top(h1), borderRadius: "22px", offset: 1 },
    ], { duration: 560, delay: 90, easing: "cubic-bezier(.45, 0, .2, 1)", fill: "forwards" });
    run(ghost, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, delay: 560, fill: "forwards" });
    run(to, [{ opacity: 0, transform: "scale(.97)" }, { opacity: alpha, transform: "scale(1.02)", offset: 0.6 }, { opacity: alpha, transform: "none" }],
      { duration: 280, delay: 520, easing: "ease-out", fill: "backwards" });
    // Горничная едет вниз на верхнем краю сжимающейся панели и остаётся над карточкой. Низ картинки срезается по краю панели:
    // сколько спрятано, плавно меняется от прежнего (у большой панели) до конечного (у карточки) — в конце срез совпадает
    // с обрезкой свёрнутого вида, и ничего не прыгает.
    const t = (hk) => (h0 - hk) / Math.max(1, h0 - h1);
    const hid0 = m0.bottom - r0.top, hid1 = m1.bottom - r1.top;
    const at = (hk) => ({ transform: `translateY(${dy * (1 - t(hk))}px)`, clipPath: `inset(-400px -400px ${hid0 + (hid1 - hid0) * t(hk)}px -400px)` });
    run(maidEl, [
      { ...at(h0), offset: 0 },
      { ...at(h1 * 0.82), offset: 0.62 },
      { ...at(h1 * 1.07), offset: 0.8 },
      { ...at(h1), offset: 1 },
    ], { duration: 560, delay: 90, easing: "cubic-bezier(.45, 0, .2, 1)", fill: "backwards" }).onfinish = () => {
      if (folding === stop) stage.classList.remove("fold-anim");
    };
    setTimeout(() => {
      if (folding !== stop) return;
      popTone(1, { vol: 0.07, soft: true });
      dust(m1.left + m1.width / 2, r1.top);
      const squash = [{ transform: "none" }, { transform: "translateY(3px) scale(1.01, .98)" }, { transform: "none" }];
      run(to, squash, { duration: 260, easing: "ease-out", composite: "add" });
      run(maidEl, [{ transform: "none" }, { transform: "translateY(3px)" }, { transform: "none" }], { duration: 260, easing: "ease-out" }); // горничная оседает вместе с карточкой
    }, 700);
    popTone(5, { vol: 0.05, soft: true });
  } else {
    // Карточка исчезает, панель вырастает из неё вверх с перелётом.
    run(ghost, [{ opacity: 1 }, { opacity: 0 }], { duration: 140, fill: "forwards" });
    // Панель вырастает из карточки: только transform и прозрачность (дёшево, без перерисовки размытого фона), один мягкий перелёт.
    const k = Math.min(1, r0.height / r1.height);
    to.style.transformOrigin = down ? "50% 0" : "50% 100%";
    run(to, [
      { transform: `translateY(${down ? 0 : r0.bottom - r1.bottom}px) scaleY(${k}) scaleX(.96)`, opacity: 0, offset: 0, easing: "cubic-bezier(.25, .8, .35, 1)" },
      { transform: "scaleY(1.015)", opacity: alpha, offset: 0.7, easing: "cubic-bezier(.4, 0, .4, 1)" },
      { transform: "none", opacity: alpha, offset: 1 },
    ], { duration: 520, delay: 60, fill: "backwards" });
    [...to.children].filter((c) => c.offsetParent).forEach((c, i) => run(c, [{ transform: "translateY(14px)", opacity: 0 }, { transform: "none", opacity: 1 }],
      { duration: 340, delay: 220 + i * 40, easing: "cubic-bezier(.2, .8, .3, 1)", fill: "backwards" }));
    // Горничная подскакивает с карточки вместе с растущей панелью, чуть взлетает и плавно садится на край — без пружинок в конце.
    run(maidEl, [
      { transform: `translateY(${dy}px)`, offset: 0 },
      { transform: `translateY(${dy}px)`, offset: 0.18, easing: "cubic-bezier(.2, .75, .35, 1)" },
      { transform: "translateY(-14px) scale(.98, 1.03)", offset: 0.62, easing: "cubic-bezier(.45, 0, .35, 1)" },
      { transform: "none", offset: 1 },
    ], { duration: 820, fill: "backwards" });
    setTimeout(() => {
      if (folding !== stop) return;
      popTone(6, { vol: 0.07, soft: true });
      dust(m1.left + m1.width / 2, r1.top);
    }, 820 * 0.3);
    setTimeout(() => folding === stop && popTone(9, { vol: 0.06, soft: true }), 820);
  }
  const stop = () => {
    anims.forEach((a) => a.cancel());
    maidEl.style.visibility = "";
    stage.classList.remove("fold-anim");
    to.style.transformOrigin = "";
    ghost.remove();
    if (folding === stop) folding = null;
  };
  folding = stop;
  setTimeout(() => folding === stop && stop(), 1100);
}
// Облачко пыли там, где горничная приземлилась.
function dust(x, y) {
  for (let i = 0; i < 9; i++) {
    const p = document.createElement("i");
    p.className = "fold-dust";
    Object.assign(p.style, { left: `${x}px`, top: `${y}px` });
    document.body.append(p);
    const side = i % 2 ? 1 : -1;
    const dx = side * (24 + Math.random() * 70);
    const s = 0.6 + Math.random() * 0.9;
    p.animate([
      { transform: `translate(-50%, -50%) scale(${s * 0.4})`, opacity: 0.85 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% - ${8 + Math.random() * 18}px)) scale(${s})`, opacity: 0 },
    ], { duration: 520 + Math.random() * 260, easing: "cubic-bezier(.2, .8, .4, 1)" }).onfinish = () => p.remove();
  }
}

// --- появление рядом с главным окном ---
// Щелчок по значку программы в главном окне (main.js placeBeside; вариант 2 владельца, 30.11.2026). main сначала просит спрятать
// содержимое (beside-hide): виден — гаснет за 120 мс, окно ещё не показано — сразу; ответ beside-hidden. Окно встаёт на место
// спрятанным, и main шлёт beside-in { from, edge }: панель (свёрнутый — карточка) выезжает из-за края главного окна (edge — его x
// в окне виджета, from — с какой стороны панели он), срезанная по этому краю, будто лежала за окном; следом снизу из-за панели
// целиком поднимается горничная — тот же подскок, что при разворачивании, и мягко садится; облачко, значки оповещений и
// «Планы на день» проявляются к посадке. Всего ~0,73 с, только transform, clip-path и прозрачность.
// «Эффекты: тихо» или «меньше движения» — просто проявление за 180 мс.
let besideRun = null; // остановить идущий выезд
/** Выезд из-за края: tx0 — начальный сдвиг (панель целиком за краем), cut(tx) — срез панели при сдвиге tx (в её координатах),
 *  чтобы ни в один миг она не заходила за край; по другим сторонам срез с запасом 40 px под тень. left/right — панель на месте. */
function besideSlide(from, edge, left, right) {
  const tx0 = from === "left" ? edge - right : edge - left;
  const cut = (tx) => (from === "left" ? `inset(-40px -40px -40px ${edge - left - tx}px)` : `inset(-40px ${right + tx - edge}px -40px -40px)`);
  return { tx0, cut };
}
maid.on("beside-hide", () => {
  const st = $("#stage");
  // Щёлкнули снова посреди выезда (двойной щелчок): сначала спрятать, потом остановить выезд, — иначе в этот кадр панель, Рина
  // и облачко встали бы на место целиком. Гаснуть тогда нечему — без угасания.
  const seen = !besideRun && !document.hidden && !st.classList.contains("beside-hide");
  st.classList.add("beside-hide");
  besideRun?.();
  let told = false;
  const tell = () => { if (!told) { told = true; maid.besideHidden(); } };
  // Ответ — когда пустой кадр уже на экране (два кадра; окно без отрисовки — через 100 мс): и без угасания, чтобы окно не встало
  // на новое место (не показалось, не развернулось) с прежним кадром.
  const after = () => {
    requestAnimationFrame(() => requestAnimationFrame(tell));
    setTimeout(tell, 100);
  };
  if (!seen) return void after();
  st.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: "ease-in" }).onfinish = after;
});
maid.on("beside-in", besideEnter);
function besideEnter(o) {
  besideRun?.();
  folding?.();
  const st = $("#stage");
  const anims = [];
  const run = (el, kf, opt) => {
    const a = el.animate(kf, opt);
    anims.push(a);
    return a;
  };
  const stop = () => {
    anims.forEach((a) => a.cancel());
    if (besideRun === stop) besideRun = null;
  };
  besideRun = stop;
  if (cfg.fx === "quiet" || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    run(st, [{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
    st.classList.remove("beside-hide");
    return void setTimeout(() => besideRun === stop && stop(), 400);
  }
  // мс: панель выезжает; горничная — следом, пока панель ещё доезжает (её кривая почти вся проходит за первые 160 мс — позже
  // был бы провал, когда ничего не движется); облачко и значки — за FADE мс, начиная чуть до посадки (последние px подскока).
  const SLIDE = 380, RISE_AT = 170, RISE = 480, FADE = 140, FADE_EARLY = 60;
  const panel = collapsed ? $("#mini") : $("#w");
  const r = panel.getBoundingClientRect();
  const s = besideSlide(o?.from === "right" ? "right" : "left", Number(o?.edge) || 0, r.left, r.right);
  run(panel, [{ transform: `translateX(${s.tx0}px)`, clipPath: s.cut(s.tx0) }, { transform: "none", clipPath: s.cut(0) }],
    { duration: SLIDE, easing: "cubic-bezier(.2, .8, .2, 1)" });
  const maidEl = $("#maid");
  let landed = SLIDE;
  if (maidEl.offsetParent) {
    // Горничная начинает целиком за верхом панели (карточки) и поднимается: срез идёт по той же линии, где её низ прячется на месте.
    const m = maidEl.getBoundingClientRect();
    const hid = Math.max(0, m.bottom - r.top);
    const dy = Math.ceil(m.height - hid) + 2;
    const at = (ty, more = "") => ({ transform: `translateY(${ty}px)${more}`, clipPath: `inset(-400px -400px ${Math.max(0, hid + ty)}px -400px)` });
    maidEl.style.transformOrigin = "50% 100%";
    run(maidEl, [
      { ...at(dy), offset: 0, easing: "cubic-bezier(.2, .75, .35, 1)" },
      { ...at(-12, " scale(.98, 1.03)"), offset: 0.62, easing: "cubic-bezier(.45, 0, .35, 1)" },
      { ...at(0), offset: 1 },
    ], { duration: RISE, delay: RISE_AT, fill: "backwards" });
    landed = RISE_AT + RISE;
  }
  // Облачко и остальное над панелью — после посадки (от прозрачного к своему обычному виду); всё вместе ~0,73 с.
  const fadeAt = Math.max(SLIDE, landed - FADE_EARLY);
  for (const el of [$("#bubble"), $("#inbox"), $("#courses"), $("#planClock")]) run(el, [{ opacity: 0, offset: 0 }], { duration: FADE, delay: fadeAt, fill: "backwards" });
  st.classList.remove("beside-hide"); // в том же кадре, что начался выезд: на месте виджет не мелькает
  setTimeout(() => besideRun === stop && stop(), fadeAt + FADE + 100); // всё доехало и проявилось — выезд кончился
}

// --- настройки виджета ---
function applyCfg() {
  const st = $("#stage");
  st.classList.remove("side-left", "side-right");
  st.classList.add(`side-${cfg.side}`);
  st.classList.toggle("no-maid", cfg.side === "none");
  const w = MAID_W[cfg.size] ?? MAID_W.m;
  st.style.setProperty("--maid-w", `${w}px`);
  // За панелью прячется только низ корсета — фигурка почти целиком над краем.
  st.style.setProperty("--peek", `${Math.round(w * 0.13)}px`);
  $("#w").style.opacity = $("#mini").style.opacity = String(cfg.opacity);
  $("#next").classList.toggle("hidden", !cfg.sections.next);
  const [accent, done] = ACCENTS[cfg.accent] ?? ACCENTS.violet;
  st.style.setProperty("--accent", accent);
  st.style.setProperty("--accent-2", done);
  for (const id of ["#pins", "#next", "#body"]) $(id).style.zoom = String(TEXT_ZOOM[cfg.textSize] ?? 1);
  xpApplyCfg();
  sfxApply(); // громкость — сразу, без перезапуска
}
async function loadCfg() {
  const s = await maid.settings();
  const w = s.widget ?? {};
  cfg = { opacity: w.opacity ?? 0.92, side: w.side === "center" ? "right" : w.side ?? "right", size: w.size ?? "m", sections: { ...cfg.sections, ...w.sections }, clock: dialOff(w.plans ?? "list"), dateLead: w.dateLead ?? "1", doneTasks: w.doneTasks === "hide" ? "hide" : "keep", laterTasks: w.laterTasks === "show" ? "show" : "hide", proposalWait: secs(w.proposalWait, 12), clashWait: secs(w.clashWait, 10), mute: Boolean(w.mute), typing: ["quiet", "off"].includes(w.typing) ? w.typing : "sound", typeSpeed: ["slow", "fast"].includes(w.typeSpeed) ? w.typeSpeed : "normal", accent: ACCENTS[w.accent] ? w.accent : "violet", textSize: TEXT_ZOOM[w.textSize] ? w.textSize : "m", taskCount: Number.isInteger(w.taskCount) && w.taskCount >= 1 && w.taskCount <= 500 ? w.taskCount : 100, doneHabits: w.doneHabits === "hide" ? "hide" : "dim",
    napAfter: [0, 5, 15, 30, 60].includes(w.napAfter) ? w.napAfter : 15, napNight: w.napNight !== false, napRecap: w.napRecap !== false, napFold: w.napFold !== false,
    popSound: ["chime", "off"].includes(w.popSound) ? w.popSound : "bubble", xpBar: ["event", "off"].includes(w.xpBar) ? w.xpBar : "always",
    fx: ["quiet", "festive"].includes(w.fx) ? w.fx : "normal", volume: Number.isInteger(w.volume) && w.volume >= 0 && w.volume <= 150 ? w.volume : 50,
    weatherMorning: w.weatherMorning !== false, weatherChip: ["noon", "day"].includes(w.weatherChip) ? w.weatherChip : "off" }; // «plans» — с тех пор, как появился список (старое «clock» не переносим: по умолчанию теперь список)
  if (w.bedtime !== undefined || w.morning !== undefined) oldSleep = { bed: w.bedtime, wake: w.morning };
  // «Звуки выключены» раньше жили в localStorage виджета — переносим в настройки один раз.
  if (w.mute === undefined && localStorage.getItem("maid.mute")) {
    cfg.mute = true;
    maid.saveSettings({ widget: { mute: true } });
  }
  localStorage.removeItem("maid.mute");
  applyCfg();
  testMarkShow(s);
}
// Тестовый аккаунт (main.js settings:enter-test, 27.11.2026): метка «ТЕСТ» в шапке и на свёрнутой карточке, чтобы не перепутать
// аккаунты; щелчок по ней — вернуться в свой аккаунт (settings:switch-back: тестовый ключ закрывается, свой встаёт на место).
function testMarkShow(s) {
  const id = Number.isInteger(s?.testId) ? s.testId : null;
  const tip = id ? `Тестовый аккаунт #${id} · щелчок — ${s.hasHome ? "вернуться в свой аккаунт" : "выйти из тестового (свой ключ не отложен — войдёте своим логином)"}` : "";
  for (const el of [$("#testMark"), $("#miniTest")]) {
    el.classList.toggle("hidden", !id);
    el.title = tip;
    el.setAttribute("aria-label", tip || "Тестовый аккаунт");
  }
  // Кнопка «Вернуться в свой аккаунт» в форме входа (bindRelogin) — только пока есть куда: после возврата (или свой устарел) её нет.
  if (!(id && s?.hasHome)) $("#rlBack")?.remove();
}
async function testGo(btn) {
  for (const el of [$("#testMark"), $("#miniTest"), btn]) if (el) el.disabled = true;
  try {
    const s = await maid.switchBack();
    testMarkShow(s); // метка и кнопка возврата в форме входа — по новому состоянию сразу, не дожидаясь loadCfg
    loadFail = "";
    say(s?.loginStale ? "Ваш вход устарел — войдите своим логином и паролем." : "Вернулась в ваш аккаунт.", { ms: 5000 });
  } catch (err) {
    say(String(err?.message ?? err).replace(/^Error invoking remote method '[^']*': (Error: )?/, ""), { ms: 7000 });
  } finally {
    for (const el of [$("#testMark"), $("#miniTest"), btn]) if (el) el.disabled = false;
    btn?.blur();
  }
}
for (const el of [$("#testMark"), $("#miniTest")]) el.addEventListener("click", (e) => { e.stopPropagation(); void testGo(el); });
// Секунды до самонажатия кнопки (настройки виджета): число 3…60, иначе — по умолчанию.
function secs(v, d) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 3 && n <= 60 ? n : d;
}
// Настройки поменяли в разделе «Виджет» полной версии — перечитать и перерисовать.
maid.on("prefs", async () => {
  const was = { clock: cfg.clock, dateLead: cfg.dateLead };
  await loadCfg();
  render();
  if (cfg.clock !== was.clock) hideClock();
  else if (cfg.dateLead !== was.dateLead) drawClock();
});

// Кнопка в шапке — полная версия приложения; правым щелчком — сразу её раздел «Виджет» (настройки виджета).
$("#gear").addEventListener("click", (e) => {
  e.stopPropagation();
  maid.openMain();
});
$("#gear").addEventListener("contextmenu", (e) => {
  e.preventDefault();
  e.stopPropagation();
  maid.openSection("/widget");
});

// Свернуть в шапке: панель сворачивается в карточку (как двойной щелчок по горничной).
$("#foldBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  maid.track?.("widget.fold");
  autoOpened = false;
  foldAnimated(true);
});

// --- перетаскивание за шапку и за горничную: окно двигает main.js по курсору (так верно и на экранах с разным масштабом) ---
// У горничной щелчок — тычок: сдвинул мышь дальше DRAG_SLOP — это перетаскивание, щелчок после него не считается.
const DRAG_SLOP = 4;
let dragEl = null;
let dragFrom = null;
let dragMoved = false;
function draggable(el, skip) {
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || grabbed || skip(e)) return;
    el.setPointerCapture(e.pointerId);
    dragEl = el;
    dragFrom = { x: e.screenX, y: e.screenY };
    dragMoved = false;
    el.classList.add("dragging");
    maid.dragWidget("start");
  });
  el.addEventListener("pointermove", (e) => {
    if (dragEl !== el) return;
    if (!dragMoved && Math.hypot(e.screenX - dragFrom.x, e.screenY - dragFrom.y) > DRAG_SLOP) dragMoved = true;
    maid.dragWidget("move");
  });
  const end = (e) => {
    if (dragEl !== el) return;
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    dropDrag();
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  el.addEventListener("lostpointercapture", () => dragEl === el && dropDrag());
  // Протащили — щелчок, который браузер пришлёт следом, не считается тычком.
  el.addEventListener("click", (e) => {
    if (!dragMoved) return;
    dragMoved = false;
    e.stopImmediatePropagation();
    e.preventDefault();
  }, true);
}
// Захват потерян или кнопку отпустили где-то ещё — окно не должно остаться приклеенным к курсору.
function dropDrag() {
  if (!dragEl) return;
  dragEl.classList.remove("dragging");
  dragEl = null;
  maid.dragWidget("end");
}
const head = $("#head");
draggable(head, (e) => e.target.closest("button"));
draggable($("#maid"), () => false);
// Ряд звёзд — не ручка: после первого щелчка звёзды не ловят мышь (.rated), второе нажатие двойного щелчка попадает в сам ряд.
draggable($("#mini"), (e) => e.target.closest("button, input, .mini-stars"));
document.addEventListener("pointerup", dropDrag);
window.addEventListener("blur", dropDrag);

// --- связь с main и мышь ---
maid.on("grab", (on) => {
  grabbed = on;
  $("#stage").classList.toggle("grab", on);
});
maid.on("changed", () => { loadCfg(); load(); });
// Отметили или поправили что-то на сайте в главном окне (или в быстрой записи) — перечитать день сразу, не ждать опроса (5 с).
maid.on("data", () => load());
maid.on("thinking", (on) => { wakeUp(); setState(on ? "think" : restState()); });
maid.on("reply", (r) => {
  wakeUp();
  remember(r.heard ?? "", r);
  say(r.text, { emotion: r.emotion, ms: 12000, changes: r.changes ?? [], refs: r.refs ?? [], days: r.days ?? [], undo: r.undoable ? r.messageId : null, sound: r.changes?.length ? "ding" : null, mood: heardMood(r.heard, r), proposal: r.proposal, buttons: [...failedButtons(r), ...clashButtons(r)] });
  if (r.weather) wxFx(r.weather); // ответ из быстрой записи на «какая погода?» — сцена погоды (weather.js)
  afterTyping(() => { lpOpen(r); sleepAskMount(r); });
});
maid.on("opacity", (o) => { cfg.opacity = o; applyCfg(); });
// [Тест] громкости с сайта: настройки перечитать (громкость могли поменять только что), потом сыграть круг звуков.
maid.on("sound-test", async () => { await loadCfg(); soundTest(); });
// Состояние обновления программы — значок-шестерёнка, когда вышла новая версия (inbox.js).
maid.on("update", inboxUpdate);
// Программа обновилась (main.js, updatedFrom): сказать об этом один раз, когда виджет огляделся.
maid.on("updated", (u) => setTimeout(() => say(line("updated", { v: u.to }), { ms: 8000, mood: rinaMood("misc_updated"), emotion: "happy" }), 2500));

// Окно сквозное везде, кроме панели, облачка и фигурки: main.js следит за курсором по этим прямоугольникам
// (forward-события мыши у «сквозного» окна на Windows ненадёжны, поэтому опрос курсора).
function reportRegions() {
  const rects = [];
  for (const el of [$("#w"), $("#mini"), $("#bubble"), $("#maid"), $("#planClock"), $("#modePanel"), ...document.querySelectorAll(".pl-menu"), ...$("#inbox").children]) {
    if (el.offsetParent === null) continue;
    if (el.classList.contains("hidden")) continue;
    const r = el.getBoundingClientRect();
    if (r.width && r.height) rects.push({ x: r.left, y: r.top, w: r.width, h: r.height });
  }
  const c = $("#chat").getBoundingClientRect();
  if (c.width && $("#w").offsetParent !== null && !$("#w").classList.contains("hidden")) rects.push({ x: c.left, y: c.top, w: c.width, h: c.height, chat: true });
  maid.regions(rects);
}
setInterval(reportRegions, 300);
let clickTimer = 0;
// Значки оповещений (inbox.js) — щелчок по значку открывает его раздел: одно оповещение, список или последнее письмо.
$("#inbox").addEventListener("click", (e) => {
  const ib = e.target.closest(".ib");
  if (ib) openGroup(ib.dataset.group);
});
drawInbox();
// Щелчок по горничной — тычок (fun.js; реакция зависит от места и от того, чем она занята), двойной по свёрнутой — развернуть панель (свернуть — кнопкой #foldBtn). Тычок ждёт, не будет ли второго щелчка.
// Висит облачко с ответом или сообщением — щелчок закрывает его (облачко самого тычка — dataset.quip — тычет дальше).
// Оповещение без кнопок при этом прочитано, как по ✕; вопрос с кнопками остаётся в ящике — ответить позже.
function maidClick(e) {
  clearTimeout(clickTimer);
  if (Date.now() - pettedAt < 400) return; // отпустили после «погладить» — это не тычок
  const b = $("#bubble");
  if (!b.classList.contains("hidden") && !b.dataset.quip) {
    if (b.dataset.notice && !b.dataset.choices) inboxRead(Number(b.dataset.notice));
    return void hideBubble();
  }
  const zone = e ? pokeZoneAt(e) : ""; // куда попали: чепчик, бант, щёки, грудь (fun.js)
  clickTimer = setTimeout(() => poke(zone), 230);
}
$("#maid").addEventListener("click", maidClick);
// Зажали левую кнопку на горничной на секунду и не потащили окно — погладили (album.js).
$("#maid").addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  clearTimeout(petTimer);
  petTimer = setTimeout(() => { if (!dragMoved) pet(); }, PET_HOLD);
});
for (const ev of ["pointerup", "pointercancel"]) $("#maid").addEventListener(ev, () => clearTimeout(petTimer));
$("#maid").addEventListener("dblclick", () => {
  clearTimeout(clickTimer);
  if (!collapsed) return;
  maid.track?.("widget.fold");
  autoOpened = false;
  foldAnimated(false);
});
$("#miniOpen").onclick = () => { maid.track?.("widget.fold"); autoOpened = false; foldAnimated(false); };
// Выдвижная панель планов под свёрнутой карточкой: щелчок (по дню, по плану) разворачивает виджет сразу с «Планами» этого дня;
// перетаскивать здесь нельзя. Решено 30.11.2026: развернули ради «Планов» — когда они уйдут, виджет свернётся обратно
// (lpFoldBack, clock.js hideClock); взялись за саму панель — она ваша, как раньше (leftpanel.js).
$("#planClock").addEventListener("pointerdown", (e) => { if (collapsed) e.stopImmediatePropagation(); }, true);
$("#planClock").addEventListener("click", (e) => {
  if (!collapsed) return;
  e.stopImmediatePropagation();
  const day = clockDay;
  hideClock();
  autoOpened = true; // свёрнутость в настройках не меняется
  try { foldAnimated(false); } finally { autoOpened = false; }
  lpFoldBack = true;
  if (day) showClock(day, { open: true });
}, true);
$("#mini").addEventListener("dblclick", (e) => { if (e.target.closest("button, form, .mini-stars")) return; maid.track?.("widget.fold"); autoOpened = false; foldAnimated(false); });
// Строка ввода свёрнутой панели: Enter — в ту же очередь, что чат панели; ответ — облачком над головой, панель остаётся свёрнутой.
$("#miniAsk").onsubmit = (e) => {
  e.preventDefault();
  const text = $("#miniInput").value.trim();
  if (!text) return;
  $("#miniInput").value = "";
  enqueue("/api/input", { text, id: crypto.randomUUID() }, text, true);
};
$("#miniInput").addEventListener("keydown", (e) => {
  e.stopPropagation();
  if (e.key === "Escape") { $("#miniInput").value = ""; $("#miniInput").blur(); }
});
// Голос — запись видна только в панели: разворачиваем её (она ваша, сама не свернётся) и начинаем.
$("#miniMic").onclick = () => {
  autoOpened = false;
  foldAnimated(false);
  setTimeout(() => { if (!Voice.on) toggleMic(); }, 380);
};
$("#maid").addEventListener("contextmenu", (e) => {
  e.preventDefault();
  maid.grab(!grabbed);
});

$("#open").onclick = () => maid.openMain();
$("#release").onclick = () => maid.grab(false);
// Двойной щелчок по названию открытой задачи — переименовать (то же окошко, что в панели планов, clock.js openRename).
// Щелчок по названию открытой задачи — панель планов на её день (срок впереди — тот день, без срока или просрочена — сегодня).
// Ждём чуть дольше двойного щелчка: двойной — переименование, тогда панель не трогаем.
let taskDayTimer = 0;
$("#body").addEventListener("dblclick", (e) => {
  clearTimeout(taskDayTimer);
  const li = e.target.closest("ul.list li");
  const tick = li?.querySelector(".check[data-done]:not(.done)");
  if (!tick || e.target === tick || li.matches(".leaving, .undo-row")) return;
  const t = (data?.tasks ?? []).find((x) => x.id === Number(tick.dataset.done));
  if (t) openRename({ task: true, id: t.id, title: t.title, date_iso: t.due_date }, li);
});
// ПКМ по открытой задаче — то же меню, что в панели планов (clock.js openTaskMenu): переименовать, перенести, удалить с «↩ Вернуть»…
// У задачи без срока дни меню (завтра, время, повтор) считаются от сегодня.
// ПКМ по плану недели в «Задачах» — меню плана, как в ленте и в панели (clock.js openPlanMenu).
$("#body").addEventListener("contextmenu", (e) => {
  const li = e.target.closest("li.soon-plan");
  const ev = li && [...(data?.events ?? []), ...(data?.upcoming ?? [])].find((x) => x.id === Number(li.dataset.pid));
  if (!ev) return;
  e.preventDefault();
  openPlanMenu(ev, li, e.clientX, e.clientY);
});
$("#body").addEventListener("contextmenu", (e) => {
  const li = e.target.closest("ul.list li");
  const tick = li?.querySelector(".check[data-done]:not(.done)");
  if (!tick || li.matches(".leaving, .undo-row, .fly")) return;
  const t = (data?.tasks ?? []).find((x) => x.id === Number(tick.dataset.done));
  if (!t) return;
  e.preventDefault();
  openTaskMenu({ task: true, id: t.id, title: t.title, date_iso: t.due_date ?? data.day }, li, e.clientX, e.clientY, () => tick.click());
});
// --- Свой порядок задач: строку тянут мышью, как карточку плана (clock.js): нажал и повёл дальше TASK_DRAG_SLOP ---
// Строка едет за курсором по вертикали, соседние расступаются (.15 с; «меньше движения» — сразу), у края списка он сам
// прокручивается. Отпустил — все открытые задачи списка (и те, что за «Ещё») получают места сверху вниз: POST /api/tasks/order.
// Новые задачи (без места) потом встают над расставленными. Esc или потеря мыши — строка возвращается. Пока тянут, render ждёт.
const TASK_DRAG_SLOP = 6;
let taskDrag = null;
let taskIdsShown = []; // id открытых задач в порядке списка (render), с теми, что за «Ещё»
const taskPosWait = new Map(); // id → { pos, ok }: отправленный порядок; опрос со старым не откатывает строку, пока сервер не вернёт его
/** Новый порядок: id встаёт перед before (null или нет в списке — в конец). */
function taskDropOrder(ids, id, before) {
  const out = ids.filter((x) => x !== id);
  const i = before == null ? -1 : out.indexOf(before);
  out.splice(i < 0 ? out.length : i, 0, id);
  return out;
}
/** Отправленный порядок поверх снимка с сервера; сервер вернул тот же — ждать больше нечего. */
function applyTaskPos(tasks) {
  if (!taskPosWait.size || !Array.isArray(tasks)) return;
  const have = new Set(tasks.map((t) => t.id));
  for (const id of taskPosWait.keys()) if (!have.has(id)) taskPosWait.delete(id);
  for (const t of tasks) {
    const w = taskPosWait.get(t.id);
    if (!w) continue;
    if (w.ok && t.pos === w.pos) taskPosWait.delete(t.id);
    else t.pos = w.pos;
  }
}
$("#body").addEventListener("pointerdown", (ev) => {
  const li = ev.target.closest("ul.list li[data-tid]");
  if (ev.button !== 0 || !li || taskDrag || ev.target.closest(".check, button, input, a") || li.matches(".leaving, .undo-row, .bin-out")) return;
  taskDrag = { id: Number(li.dataset.tid), li, x: ev.clientX, y: ev.clientY, py: ev.clientY, on: false };
});
function taskDragStart(d) {
  const body = $("#body");
  d.on = true;
  d.ul = d.li.parentElement;
  d.rows = [...d.ul.children].filter((r) => r.dataset.tid);
  d.from = d.k = d.rows.indexOf(d.li);
  d.s0 = body.scrollTop;
  d.boxes = d.rows.map((r) => { const b = r.getBoundingClientRect(); return { top: b.top + d.s0, h: b.height }; });
  d.step = d.li.offsetHeight + (parseFloat(getComputedStyle(d.ul).rowGap) || 0);
  d.grab = d.y + d.s0 - d.boxes[d.from].top;
  d.ul.classList.add("t-sorting");
  d.li.classList.add("t-drag");
  const scroll = () => {
    if (taskDrag !== d) return;
    const r = body.getBoundingClientRect();
    const edge = d.py < r.top + 24 ? -6 : d.py > r.bottom - 24 ? 6 : 0;
    if (edge) { body.scrollTop += edge; taskDragAt(d); }
    d.raf = requestAnimationFrame(scroll);
  };
  d.raf = requestAnimationFrame(scroll);
}
function taskDragAt(d) {
  const b = d.boxes;
  const me = b[d.from];
  const top = Math.min(Math.max(d.py + $("#body").scrollTop - d.grab, b[0].top), b[b.length - 1].top + b[b.length - 1].h - me.h);
  d.li.style.transform = `translateY(${top - me.top}px)`;
  // k — куда встанет строка: сколько других строк останутся выше. Строку выше её места обходит верхний край поднятой, ниже —
  // нижний (по середине соседа): так и строка в две строки встаёт первой или последней — середины у края не сходятся.
  d.k = b.filter((x, i) => i < d.from ? x.top + x.h / 2 < top : i > d.from && x.top + x.h / 2 <= top + me.h).length;
  d.rows.forEach((r, i) => {
    if (i === d.from) return;
    const o = i < d.from ? i : i - 1; // место среди остальных
    const shift = i < d.from && o >= d.k ? d.step : i > d.from && o < d.k ? -d.step : 0;
    r.style.transform = shift ? `translateY(${shift}px)` : "";
  });
}
document.addEventListener("pointermove", (ev) => {
  const d = taskDrag;
  if (!d) return;
  if (!d.on) {
    if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < TASK_DRAG_SLOP) return;
    clearTimeout(taskDayTimer);
    taskDragStart(d);
  }
  d.py = ev.clientY;
  taskDragAt(d);
});
function taskDragEnd(drop) {
  const d = taskDrag;
  taskDrag = null;
  if (!d?.on) return;
  cancelAnimationFrame(d.raf);
  d.ul.classList.remove("t-sorting");
  d.li.classList.remove("t-drag");
  for (const r of d.rows) r.style.transform = "";
  // Щелчок, который браузер пришлёт после отпускания, не должен открыть день задачи.
  const eat = (e) => { e.stopPropagation(); e.preventDefault(); };
  window.addEventListener("click", eat, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", eat, { capture: true }), 0);
  if (!drop || d.k === d.from) return void (d.redraw && render());
  const others = d.rows.filter((r) => r !== d.li).map((r) => Number(r.dataset.tid));
  let before = others[d.k];
  if (before === undefined) { // ниже последней показанной — перед следующей за ней (за «Ещё»), если такая есть
    const rest = taskIdsShown.filter((x) => x !== d.id);
    before = rest[rest.indexOf(others[others.length - 1]) + 1] ?? null;
  }
  saveTaskOrder(taskDropOrder(taskIdsShown, d.id, before));
}
document.addEventListener("pointerup", () => taskDragEnd(true));
document.addEventListener("pointercancel", () => taskDragEnd(false));
document.addEventListener("keydown", (e) => { if (e.key === "Escape") taskDragEnd(false); });
async function saveTaskOrder(ids) {
  const sent = new Map(ids.map((id, i) => [id, { pos: i, ok: false }]));
  for (const [id, w] of sent) taskPosWait.set(id, w);
  applyTaskPos(data?.tasks);
  render();
  try {
    await maid.api("POST", "/api/tasks/order", { ids });
    for (const w of sent.values()) w.ok = true;
  } catch (err) {
    for (const [id, w] of sent) if (taskPosWait.get(id) === w) taskPosWait.delete(id);
    lastJson = ""; // следующий опрос вернёт порядок с сервера
    load();
    const msg = String(err?.message ?? err);
    say(/нет такого адреса|404/.test(msg) ? "Сервер ещё не умеет менять порядок задач — его нужно обновить." : `Не вышло: ${errText(msg)}`, { kind: "error", retry: () => saveTaskOrder(ids), emotion: "worried", ms: 6000 });
  }
}
// ПКМ по привычке: отметить или пропустить сегодня, переименовать, напоминания, закончить, удалить.
// «Закончить» — больше не появляется в новых днях, в истории остаётся со всеми отметками; «Удалить» — пропадает отовсюду,
// отметки в базе остаются. Всё через журнал отмены (POST /api/habits/:id): «↩ Вернуть» / «Отменить».
$("#body").addEventListener("contextmenu", (e) => {
  const li = e.target.closest("ul.list li.habit");
  const mark = li?.querySelector(".mark[data-habit]");
  if (!mark || li.matches(".leaving, .undo-row")) return;
  const h = (data?.habits ?? []).find((x) => x.id === Number(mark.dataset.habit));
  if (!h) return;
  e.preventDefault();
  // ×N: правый щелчок по самому кольцу (или галочке набранной нормы) — снять одну отметку; по строке — меню, как у всех.
  // Отметок нет или пропуск — снимать нечего, по кольцу тоже меню.
  if (e.target.closest(".mark[data-habit]") && habitNeed(h) > 1 && habitCount(h) > 0) return stepHabit(h, -1, mark);
  openHabitMenu(h, li, e.clientX, e.clientY);
});
function openHabitMenu(h, li, x, y) {
  closePlanMenu();
  const item = (act, text) => `<button type="button" data-act="${act}">${text}</button>`;
  const menu = document.createElement("div");
  menu.className = "pl-menu";
  // Снять отметку — как повторный щелчок по галочке: день снова пустой (/unmark), крестик ставит полночь.
  // ×N: «+1» и «−1» по одной отметке (как щелчок и правый щелчок по кольцу), «Снять» — все отметки дня сразу.
  const need = habitNeed(h), got = habitCount(h);
  menu.innerHTML = (need > 1
    ? (h.status === "done" ? "" : item("step+", `✓ Отметить ещё раз · ${got + 1}/${need}`)) + (got ? item("step-", `− Снять одну · ${got - 1}/${need}`) : "")
      + (h.status || got ? item("unmark", "↶ Снять все отметки") : "")
    : (h.status === "done" ? "" : item("done", "✓ Сделано сегодня")) + (h.status ? item("unmark", "↶ Снять отметку") : ""))
    + (h.status ? "" : item("skip", "– Пропустить сегодня"))
    + `<hr>`
    + item("rename", "✎ Переименовать")
    + (h.quiet ? item("loud", "🔔 С напоминаниями") : item("quiet", "🔕 Без напоминаний"))
    + item("edit", "⚙ Изменить… (дни, цикл, срок)")
    + `<hr>`
    + item("finish", "⏸ Закончить привычку")
    + item("delete", "× Удалить привычку");
  showPlanMenu(menu, x, y);
  menu.addEventListener("click", (ev) => {
    const act = ev.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    closePlanMenu();
    if (act === "rename") return openRename({ habit: true, id: h.id, title: h.title }, li);
    // Дни, цикл «через день», начало и срок — окно «Изменить привычку» на сайте (решение 61).
    if (act === "edit") return maid.openSection(`/habits?h=${h.id}&edit=1`);
    if (act === "unmark") return unmarkHabitDay(h);
    if (act === "step+" || act === "step-") return stepHabit(h, act === "step+" ? 1 : -1, li.querySelector(".mark[data-habit]"));
    if (act === "done" || act === "skip") return markHabitDay(h, act === "done" ? "done" : "skipped");
    editHabit(h, act, li);
  });
}
async function unmarkHabitDay(h) {
  try {
    await maid.api("POST", `/api/habits/${h.id}/unmark`, {});
    popTone(-3, { vol: 0.15, soft: true });
    maid.changed();
    load();
  } catch (err) {
    play("oops");
    say(errText(err), { kind: "error", retry: () => unmarkHabitDay(h), ms: 6000 });
  }
}
async function markHabitDay(h, status) {
  try {
    await maid.api("POST", `/api/habits/${h.id}/mark`, { status });
    if (status === "done") { popTone(2); reactEv("habit_done"); } else popTone(-3, { vol: 0.15, soft: true });
    maid.changed();
  } catch (err) {
    play("oops");
    say(errText(err), { kind: "error", retry: () => markHabitDay(h, status), ms: 6000 });
  }
  load();
}
// ×N — одна отметка: +1 (щелчок по кольцу, «Отметить ещё раз») или −1 (правый щелчок по кольцу, «Снять одну»): POST …/mark
// {day, step}, ответ {text, count, need, status}. Кольцо меняется сразу, «чпок» — тихий; набралась норма — как галочка обычной
// привычки (звук, брызги, опыт +5, «серия»); сняли одну с набранной — опыт назад. Ошибка — всё назад и её слова.
async function stepHabit(h, step, mark) {
  const id = h.id;
  h = data?.habits?.find((v) => v.id === id) ?? h; // после load() строка — уже новый объект (с шагами в пути, habitHold)
  const need = habitNeed(h), was = habitCount(h), wasDone = h.status === "done";
  if (step > 0 ? wasDone : !was) return;
  const count = Math.max(0, Math.min(need, was + step));
  const full = count >= need;
  const back = { count: h.count, status: h.status };
  h.count = count;
  h.status = full ? "done" : null;
  const p = habitPending.get(id) ?? { n: 0, seq: 0, after: 0 };
  const seq = ++p.seq;
  p.n++;
  p.count = h.count;
  p.status = h.status;
  habitPending.set(id, p);
  const li = mark?.closest("li");
  if (mark?.isConnected) {
    mark.className = `mark ${habitMarkClass(h)}`;
    void mark.offsetWidth;
    mark.classList.add("pressed");
    mark.innerHTML = habitMarkHtml(h);
    li?.classList.toggle("did", Boolean(h.status));
    const n = li?.querySelector(".habit-n");
    if (n) n.textContent = `${count}/${need}`;
    // Список не перерисовывать, пока идёт «чпок» (и брызги у набранной нормы): иначе строка пересоздастся посреди анимации,
    // а сделанная уедет вниз раньше, чем брызги отлетят (перерисовка потом сдвинет её плавно, flipHabits).
    animUntil = Math.max(animUntil, Date.now() + (full && !wasDone ? 600 : 450));
  }
  let xpBack = null;
  if (full && !wasDone) {
    popTone(2);
    if (mark?.isConnected) burst(mark);
    xpGain(mark?.isConnected ? mark : null, "habit");
    xpBack = () => xpUndo("habit");
    reactEv("habit_done");
    habitDoneAt.set(id, Date.now());
    answeredInList(`h:${id}`);
  } else if (wasDone) {
    popTone(-5, { vol: 0.2, soft: true });
    xpTake("habit");
    xpBack = () => xpUndo("habit", 1);
  } else popTone(step > 0 ? 1 : -3, { vol: 0.18, soft: true });
  // Ответ и откат — к тому объекту привычки, что сейчас в data (load() мог заменить его), и к записи шагов в пути.
  const settle = () => {
    p.n--;
    if (!p.n) p.after = loadSeq;
    for (const x of [h, data?.habits?.find((v) => v.id === id)]) if (x) { x.count = p.count; x.status = p.status; }
  };
  try {
    const r = await maid.api("POST", `/api/habits/${id}/mark`, { day: data.day, step });
    // Слова сервера о счёте — только у последнего шага, когда других в пути нет: ответ раннего шага старее показанного.
    if (Number.isInteger(r?.count) && seq === p.seq && p.n === 1) { p.count = r.count; p.status = r.status ?? null; }
    settle();
    if (xpBack) xpSent();
    maid.changed();
  } catch (err) {
    // Назад — только свой шаг: шаги, ушедшие рядом, остаются; шёл один — ровно как было (и пропуск тоже).
    if (p.n === 1) { p.count = back.count; p.status = back.status; } else {
      p.count = Math.max(0, Math.min(need, p.count - step));
      p.status = p.count >= need ? "done" : null;
    }
    settle();
    xpBack?.();
    play("oops");
    say(errText(err), { kind: "error", ms: 6000 });
    render(); // опрос может прийти тем же, что был, — кольцо вернуть самим
    load();
  }
}
async function editHabit(h, act, li) {
  const body = act === "quiet" ? { quiet: true } : act === "loud" ? { quiet: false } : act === "finish" ? { finish: true } : { status: "stopped" };
  if (act === "finish" || act === "delete") { li.style.height = `${li.offsetHeight}px`; li.classList.add("fly"); }
  try {
    const r = await maid.api("POST", `/api/habits/${h.id}`, body);
    const text = act === "quiet" ? `«${h.title}» — без напоминаний ✓`
      : act === "loud" ? `«${h.title}» — снова с напоминаниями ✓`
        : act === "finish" ? `Закончила привычку «${h.title}». Она на сайте в «Завершённых», со всеми отметками.`
          : `Удалила привычку «${h.title}».`;
    popTone(act === "delete" ? -1 : 2, { soft: act === "delete" });
    say(text, { ms: 5000, buttons: r.undo ? [{ text: "↩ Вернуть", run: () => undoHabit(h, r.undo) }] : [] });
    maid.changed();
  } catch (err) {
    li.classList.remove("fly");
    const msg = String(err?.message ?? err);
    say(/нет такого адреса|404/.test(msg) ? "Сервер ещё не умеет менять привычки — его нужно обновить." : `Не вышло: ${errText(msg)}`, { kind: "error", retry: () => editHabit(h, act, li), emotion: "worried", ms: 6000 });
  }
  setTimeout(() => load(), 400);
}
async function undoHabit(h, undo) {
  try {
    await maid.api("POST", "/api/undo", { messageId: undo });
    popTone(3);
    say(`Вернула «${h.title}» ✓`, { ms: 3000 });
    maid.changed();
  } catch (err) {
    say(`Не вышло: ${errText(err)}`, { kind: "error", retry: () => undoHabit(h, undo), emotion: "worried", ms: 6000 });
  }
  setTimeout(() => load(), 300);
}
$("#body").addEventListener("click", async (e) => {
  if (e.target.closest("#doneCount")) return toggleShowDone();
  // План недели в «Задачах» (решение 57): квадратик — «✓ Состоялось» (setPlanStatus из clock.js, строка уходит сразу),
  // щелчок по строке — его день в панели планов, карточка вспыхивает.
  const soonLi = e.target.closest("li.soon-plan");
  if (soonLi) {
    const e2 = [...(data?.events ?? []), ...(data?.upcoming ?? [])].find((x) => x.id === Number(soonLi.dataset.pid));
    if (!e2) return;
    const box = e.target.closest("[data-plan]");
    if (box) {
      box.classList.add("done", "pressed");
      box.textContent = "✓";
      popTone(4);
      burst(box);
      await setPlanStatus(e2.id, "done", e2);
      return render(); // не прошло — квадратик снова пустой; прошло — строки уже нет
    }
    return togglePlansOn(e2.date_iso, `[data-id="${e2.id}"]`);
  }
  const foldH = e.target.closest("h4[data-fold]");
  if (foldH) return toggleFold(foldH.dataset.fold);
  if (e.target.closest("#moreTasks")) { tasksMore += TASKS_STEP; return render(); }
  const back = e.target.closest("[data-undo]");
  if (back) return undoGone(back.dataset.undo);
  const reopen = e.target.closest("[data-reopen]");
  if (reopen) return reopenTask(Number(reopen.dataset.reopen));
  const tick = e.target.closest("[data-done], [data-habit]");
  if (tick) {
    const key = tick.dataset.done ? `t${tick.dataset.done}` : `h${tick.dataset.habit}`;
    if (leavingRows.has(key)) return cancelLeave(key);
    // ×N: щелчок — ещё одна отметка (step 1), по галочке набранной нормы — снять последнюю (step −1). В режиме «улетают» строка
    // улетает только с последней отметкой нормы — тогда отметку шлёт rowCommit (habitDoneBody).
    const hx = tick.dataset.habit ? (data?.habits ?? []).find((v) => v.id === Number(tick.dataset.habit)) : null;
    if (hx && habitNeed(hx) > 1 && !tick.closest("li.leaving, li.undo-row")) {
      const last = hx.status !== "done" && habitCount(hx) + 1 >= habitNeed(hx);
      if (!(cfg.doneTasks === "hide" && last && !tick.closest("li.did"))) return stepHabit(hx, hx.status === "done" ? -1 : 1, tick);
    }
    if (cfg.doneTasks === "hide" && !tick.closest("li.did")) return startLeave(key, tick);
  }
  const row = !tick ? e.target.closest("ul.list li") : null;
  const rowTick = row && !row.matches(".leaving, .undo-row") ? row.querySelector(".check[data-done]:not(.done)") : null;
  if (rowTick) {
    clearTimeout(taskDayTimer);
    if (e.detail > 1) return;
    const t = (data?.tasks ?? []).find((x) => x.id === Number(rowTick.dataset.done));
    if (t) taskDayTimer = setTimeout(() => togglePlansOn(t.due_date && t.due_date > data.day ? t.due_date : data.day, `[data-task="${t.id}"]`), 280);
    return;
  }
  // Название привычки — страница «Привычки» в главном окне: статистика этой привычки раскрыта, строка подсвечена (Habits.tsx, ?h=).
  const habitName = !tick ? e.target.closest("li.habit:not(.leaving):not(.undo-row) .t") : null;
  // Привычка не своего дня (серая, внизу): кнопки у неё нет — вся строка открывает её на «Привычках» (03.12.2026).
  const laterRow = !tick ? e.target.closest("li.habit.later") : null;
  const habitOpen = laterRow?.dataset.later ?? habitName?.closest("li").querySelector("[data-habit]")?.dataset.habit;
  if (habitOpen) return maid.openSection(`/habits?h=${Number(habitOpen)}`);
  const id = e.target.dataset?.done;
  const habit = e.target.dataset?.habit;
  let xpBack = null; // отметка не прошла — вернуть опыт в шапке, как было
  try {
    if (id) {
      // Галочка задачи: пупырка вдавливается с брызгами, строка съезжает вниз к сделанному, потом сервер.
      const again = e.target.classList.contains("done"); // второй щелчок, пока строка едет вниз: опыт уже дан
      e.target.classList.add("done", "pressed");
      e.target.textContent = "✓";
      popTone(4);
      burst(e.target);
      if (!again) { xpGain(e.target, "task"); xpBack = () => xpUndo("task"); }
      reactEv("task_done");
      const li = e.target.closest("li");
      // Название — из данных, не из строки: последним в строке бывает метка срока («сегодня», «завтра»).
      keepDone(Number(id), data.tasks.find((t) => t.id === Number(id))?.title ?? li.querySelector(".check + span").textContent);
      countDone(data.day);
      answeredInList(`t:${id}`);
      holdRender = Date.now() + 1100; // список не перерисовывать, пока строка едет вниз
      setTimeout(() => slideDown(li), 420);
      await maid.api("POST", `/api/tasks/${id}`, { status: "done" });
      if (xpBack) xpSent();
      maid.changed();
    } else if (habit) {
      const was = e.target.classList.contains("done");
      // Сделано — сразу новая галочка (залитый круг, HABIT_TICK); пропуск, отмеченный щелчком, становится «сделано».
      e.target.className = was ? "mark" : "mark done";
      e.target.innerHTML = was ? "" : HABIT_TICK;
      e.target.classList.add("pressed");
      // Сняли галочку — день снова пустой, а не пропуск: можно сделать позже; крестик ставит полночь, если так и не сделали.
      if (was) { popTone(-5, { vol: 0.2, soft: true }); xpTake("habit"); xpBack = () => xpUndo("habit", 1); }
      else { popTone(2); burst(e.target); xpGain(e.target, "habit"); xpBack = () => xpUndo("habit"); reactEv("habit_done"); habitDoneAt.set(Number(habit), Date.now()); answeredInList(`h:${habit}`); }
      await maid.api("POST", was ? `/api/habits/${habit}/unmark` : `/api/habits/${habit}/mark`, was ? {} : { status: "done" });
      xpSent();
      maid.changed();
    }
  } catch (err) {
    xpBack?.();
    play("oops");
    say(errText(err), { kind: "error", ms: 6000 });
    load();
  }
});

// Галочку у сделанной задачи можно снять: задача снова открыта (сервер помнит её срок и всё остальное).
async function reopenTask(id) {
  forgetDone(id);
  popTone(-5, { vol: 0.2, soft: true });
  xpTake("task");
  render();
  try {
    await maid.api("POST", `/api/tasks/${id}`, { status: "open" });
    xpSent();
    maid.changed();
    load();
  } catch (err) {
    xpUndo("task", 1);
    play("oops");
    say(errText(err), { kind: "error", retry: () => reopenTask(id), ms: 6000 });
    load();
  }
}

setCollapsed(Boolean(localStorage.getItem("maid.collapsed")));
render(); // часы, дата и «Загружаю планы…» сразу, до ответа сервера (ревью Д-03)
setState("idle");
if (!afterBedtime()) reactEv("sleep_start");
setInterval(render, 15_000);
// Что записано из Telegram или с телефона — появляется здесь через несколько секунд.
// День — сначала короткий номер версии (ревью С-05, 04.12.2026): раньше каждые 5 с шёл полный /api/today (на сервере ~19 запросов
// к базе, до 47 КБ ответа). Теперь каждые 5 с — GET /api/sync (версия данных человека, server/src/sync.ts: меняется при любой
// правке — сайт, Telegram, телефон, этот виджет), а полный день (load) — только когда: версия другая (отметили в другом месте —
// по-прежнему за ~5 с); с прошлого полного прошла минута (DAY_FULL_MS: то, что меняется без правки, — «вопрос о вас», свежие
// 15-минутные списки); пересекли границу четверти часа (DAY_SLOT_MS: полночь человека в любом поясе — на такой границе, так что
// смена дня — тоже за ~5 с); данных нет, связи нет или прошлый раз не вышло (тогда сразу load: он и скажет, что не так); /api/sync
// ответил ошибкой (старый сервер — 404) — тоже load; не дошёл — load(сбой) без второго запроса. Письма («Пора», утро, вечер) идут
// своим опросом, как и были.
const DAY_FULL_MS = 60_000;
const DAY_SLOT_MS = 15 * 60_000;
const DAY_SYNC_GONE = /нет связи|не ответил|вход устарел|не расшифровался/i; // тексты main.js api(): запрос до сервера не дошёл
let daySyncSeen = ""; // версия, при которой опрос последний раз брал полный день
/** Нужен ли полный день без сверки версии. */
const dayDue = (now = Date.now()) => !data || !online || Boolean(loadFail) || now - dayFullAt >= DAY_FULL_MS
  || Math.floor(now / DAY_SLOT_MS) !== Math.floor(dayFullAt / DAY_SLOT_MS);
/** Ход опроса дня: сверить версию, полный день — только если нужно. Ответ — как у load (для poller). */
async function dayCheck() {
  if (!data || !online || loadFail) return load(); // сбой или пусто — сразу полный: второй запрос без связи только задержит
  let v = "";
  try { v = String((await maid.api("GET", "/api/sync"))?.v ?? ""); } catch (err) {
    // Не дошло (нет связи, не ответил, вход устарел) — это и есть ответ опроса; сервер ответил ошибкой (старый — 404) — полный день.
    return load(DAY_SYNC_GONE.test(String(err?.message ?? err)) ? err : null);
  }
  if (v && v === daySyncSeen && !dayDue()) {
    lastOkAt = Date.now(); // сервер ответил, данные на экране — те же: «данные на ЧЧ:ММ» при обрыве — это время
    syncMarks(); // метки над строкой («через 2 часа») идут по часам — как с каждым опросом раньше
    return true;
  }
  const r = await load();
  if (r === true) daySyncSeen = v; // версия взята до запроса дня: правка между ними — новая версия, перечитаем на следующем ходу
  return r;
}
// Опрос сервера (ревью Н-20): день (dayCheck) и письма (pollNotices) — каждый своим ходом, и следующий запрос — только когда
// вернулся прошлый (main.js ждёт ответа до 90 с: раньше при медленном сервере запросы копились десятками). Неудачи подряд — реже
// (POLL_MS: 5 → 10 → 30 → 60 с), удача — снова 5 с; спит (человека нет за ПК) — не чаще раза в минуту (POLL_NAP_MS), проснулась —
// сразу (pollKick); вход устарел — опрос стоит до нового входа (load прошёл → pollResume).
const POLL_MS = [5_000, 10_000, 30_000, 60_000];
const POLL_NAP_MS = 60_000;
/** Пауза до следующего опроса: fails — неудач подряд, nap — спит. */
const pollDelay = (fails, nap) => Math.max(POLL_MS[Math.min(fails, POLL_MS.length - 1)], nap ? POLL_NAP_MS : 0);
/** Опрос одной ручки: fn() → true (удача), "stale" (вход устарел — встать), иначе неудача. */
function poller(fn, onWait = (_at) => {}) {
  const p = { busy: false, fails: 0, timer: 0, halted: false };
  p.run = async () => {
    clearTimeout(p.timer);
    if (p.busy) return; // прошлый ещё не вернулся — следующий назначит он сам
    p.busy = true;
    p.halted = false;
    /** @type {any} true — ответ пришёл, "stale" — вход устарел, остальное — неудача */
    let r = false;
    try { r = await fn(); } catch {} finally { p.busy = false; }
    if (r === "stale") { p.halted = true; p.fails = 0; return; }
    p.fails = r === true ? 0 : p.fails + 1;
    const wait = pollDelay(p.fails, napping);
    p.timer = setTimeout(p.run, wait);
    onWait(Date.now() + wait);
  };
  return p;
}
const dayPoll = poller(() => dayCheck(), (at) => { loadNextAt = at; }); // «Новая попытка через 10 с» в панели без данных
const noticePoll = poller(() => pollNotices());
/** Проснулась: опросить сейчас же, не дожидаясь минутной паузы сна (вставший из‑за входа — не трогать). */
function pollKick() { for (const p of [dayPoll, noticePoll]) if (!p.busy && !p.halted) p.run(); }
/** Снова вошли (load прошёл): вставший опрос идёт снова, первый — через обычные 5 с. */
function pollResume() {
  for (const p of [dayPoll, noticePoll]) {
    if (!p.halted || p.busy) continue;
    p.halted = false;
    p.fails = 0;
    clearTimeout(p.timer);
    p.timer = setTimeout(p.run, POLL_MS[0]);
  }
}
loadCfg().catch(() => {}).then(() => dayPoll.run());
noticePoll.run();
maid.widgetReady();
// Отклик сторожу (main.js, patrolWidget): страница жива, фигурка нарисована, страница не считает себя скрытой — иначе запись
// в журнал; молчит — перезагрузка, скрыта — окно показывается заново (сразу при visibilitychange и раз в 20 с).
function aliveNote() {
  const r = $("#maid").getBoundingClientRect(); // «без горничной» в настройках (.no-maid) — фигурки и не должно быть
  maid.alive(cfg.side === "none" || (r.width > 0 && r.height > 0 && getComputedStyle($("#maid")).visibility !== "hidden"), document.hidden);
}
setInterval(aliveNote, 20_000);
document.addEventListener("visibilitychange", aliveNote);

// --- ручка внизу: вытянуть панель вниз (окно растит main.js, панель — 100vh − 380 px), высота запоминается; двойной щелчок —
// снова по содержимому (fitPanel) ---
{
  const grip = $("#grip");
  let raf = 0;
  const step = () => { raf = 0; maid.resizeWidget("move"); };
  grip.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    grip.setPointerCapture(e.pointerId);
    grip.classList.add("on");
    maid.resizeWidget("start");
  });
  grip.addEventListener("pointermove", () => { if (grip.classList.contains("on") && !raf) raf = requestAnimationFrame(step); });
  const end = () => {
    if (!grip.classList.contains("on")) return;
    grip.classList.remove("on");
    maid.resizeWidget("end");
    setTimeout(render, 60); // больше места — больше задач
  };
  grip.addEventListener("pointerup", end);
  grip.addEventListener("lostpointercapture", end);
  grip.addEventListener("dblclick", (e) => { e.stopPropagation(); fitSent = 0; maid.resizeWidget("reset"); setTimeout(render, 60); });
  addEventListener("resize", () => { if (!grip.classList.contains("on")) render(); });
}
