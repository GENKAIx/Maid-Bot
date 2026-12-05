// Горничная на ПК: фигурка в углу (дышит, моргает, думает, спит ночью), облачко с уведомлениями и ответами,
// над ней — сворачиваемая панель: часы, ближайший план, привычки, задачи, скоро. Отпущена — клики проходят сквозь окно,
// кроме самой фигурки и облачка (main.js включает мышь, пока курсор над ними).

let lastNotice = 0;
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
const MAID_W = { s: 160, m: 196, l: 236 };
// Цвет панели (настройка «Цвет»): акцент (ссылки, выделение) и цвет галочек.
const ACCENTS = { violet: ["#b79cff", "#4fd09a"], blue: ["#8ab8ff", "#5ec8f0"], green: ["#7fd9a8", "#4fd09a"], pink: ["#ff9cc8", "#ff7eb3"], amber: ["#ffc46b", "#f2b84b"] };
const TEXT_ZOOM = { s: 0.9, m: 1, l: 1.12 }; // «Размер текста» — список планов и задач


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
let moodTimer = 0;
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

// Что не ушло в прошлый раз — отправляется само: сначала тела голоса и картинок из IndexedDB.
obHydrate().catch(() => {}).then(() => { saveOutbox(); drawOutbox(); setTimeout(pump, 1500); });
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

function drawClock(now = new Date()) {
  $("#clock").textContent = $("#miniClock").textContent = clockHM(now);
  if (data) return;
  $("#day").textContent = wxDay(localDay(now));
  $("#miniClock").title = miniDay(localDay(now));
}
// Ответ списком: три и больше строк, начинающихся с точки, тире или номера.
const listy = (text) => (String(text).match(/^\s*(?:[•\-–—]|\d+[.)])\s/gm) ?? []).length >= 3;

document.fonts?.ready.then(fitMiniSub);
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
