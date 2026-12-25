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
// Число дней — с сервера (/api/today task_wake, К-05 шаг 2); старый сервер без поля — своё TASK_WAKE (сверка — same-rules.test.ts).
const taskWake = () => (Number.isInteger(data?.task_wake) ? data.task_wake : TASK_WAKE);
const asleep = (t) => cfg.laterTasks === "hide" && Boolean(t.due_date) && daysFrom(data.day, t.due_date) > taskWake();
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
// Порядок с сервера (К-05 шаг 2): /api/today даёт каждой задаче место (rank), посчитанное server/src/taskorder.ts по тем же
// правилам. Берётся, когда оно есть у каждой строки и строки — из последнего снимка, а здесь ничего не переставлено: перетащили и
// сервер ещё не подтвердил (taskPosWait), только что проснулась (wokeFresh — этот шаг знает только виджет), строка из корзины
// (binTasks — копия из старого снимка). Иначе — taskOrder: он нужен для мгновенного отклика и старого сервера без rank.
const serverOrder = (list) => list.length > 0 && !taskPosWait.size
  && list.every((t) => Number.isInteger(t.rank) && data.tasks.includes(t) && !wokeFresh(t));
const taskSort = (list) => [...list].sort(serverOrder(list) ? (a, b) => a.rank - b.rank : taskOrder);
// Сколько задач в списке — настройка «Сколько задач видно» (cfg.taskCount, по умолчанию 100); больше — кнопка «Ещё» в конце
// списка, каждое нажатие показывает ещё TASKS_STEP (до перезапуска виджета).
const TASKS_STEP = 100;
function dueTag(t) {
  if (!t.due_date) return "";
  const n = daysFrom(data.day, t.due_date);
  const [, m, d] = t.due_date.split("-").map(Number);
  // Текст — готовый с сервера (due_text, К-05 шаг 2), без него — по тем же правилам здесь; цвет — по дню.
  const text = typeof t.due_text === "string" ? t.due_text : n === -1 ? "вчера" : n === 0 ? "сегодня" : n === 1 ? "завтра"
    : n > 1 && n < 7 ? WD_SHORT[wdOf(t.due_date)] : `${d} ${MONTH_SHORT[m - 1]}`;
  return `<span class="due ${dueClass(n)}" title="Срок: ${esc(humanDay(t.due_date))}">${esc(n < -1 ? pastLabel(t.due_date) : text)}</span>`;
}
function pastLabel(date) {
  const [year, month, day] = date.split("-").map(Number);
  return `${day} ${MONTH_SHORT[month - 1]}${year === Number(data.day.slice(0, 4)) ? "" : " " + year}`;
}
// Одна запись — дальше решает виджет (решение 57, 03.12.2026): план на ближайшие TASK_WAKE дней, которого нет в ленте сверху
// (без часа или со временем дальше суток), стоит в «Задачах» первыми строками с меткой «завтра 15:00» / «пт». Дальше
// TASK_WAKE дней — нигде, кроме своего дня в панели планов: появится сам за неделю. Повторы (серии) сюда не идут — их каждый
// день было бы видно, — кроме тех, что в ближайшие сутки. inFeed(e) — план уже стоит в ленте сверху; near(e) — до него не
// больше суток. Сюда же — планы суток, не влезшие в ленту («Сколько планов»): иначе их не было бы видно нигде.
// plans — сегодняшние со временем (ещё не прошедшие) и upcoming; только активные с сервера: отмеченное или удалённое
// где-то ещё при следующем опросе уходит само.
function soonPlans(plans, day, inFeed, near = (_e) => false, grouped = (_e) => false) {
  return (plans ?? []).filter((e) => {
    const n = daysFrom(day, e.date_iso);
    return (n >= 0 || grouped(e)) && n <= TASK_WAKE && (!e.status || e.status === "active")
      && (grouped(e) || (!inFeed(e) && (near(e) || (n >= 1 && !e.repeat && e.series == null))));
  });
}
function planTag(e) {
  const n = daysFrom(data.day, e.date_iso);
  const d = n < -1 ? pastLabel(e.date_iso) : n === -1 ? "вчера" : n === 0 ? "сегодня" : n === 1 ? "завтра" : WD_SHORT[wdOf(e.date_iso)];
  return `<span class="due ${dueClass(n)}" title="План: ${esc(humanDay(e.date_iso))}${e.time ? ` в ${esc(e.time)}` : ""}">${esc(e.time ? `${d} ${e.time}` : d)}</span>`;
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
    : `Вспомнила про «${woke[0].title}» — ${woke[0].wake_text ?? dueWhen(woke[0].due_date)} ⏰`, { ms: 8000 });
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
  if (c.kind === "diary") return /^Здоровье/.test(c.title) ? "/health" : `/diary/${c.view?.day ?? day ?? ""}`.replace(/\/$/, "");
  return { event: "/plans", task: "/plans", date: "/plans", money: "/stats/money", metric: "/health", habit: "/habits", mark: "/habits", trait: "/profile", note: "/notes" }[c.kind] ?? "/";
}

// --- горничная: 52 анимации (assets/maid/<имя>.webp, исходники — «А ПРИКОЛЫ/Маскот/Анимации», «…/Маскот/mascot2», «…/Маскот/3/forget»,
// «…/Маскот/4/ХОРОШИЕ», «…/Маскот/Виджет 43», «…/Маскот/АСТРА 6.3» и «…/Маскот/SEEDANCE» — оттуда по ИЗ_ВИДЕО_В_ВИДЖЕТ.md) ---
// Основа — ждёт / думает / спит / нет связи; на события она на несколько секунд реагирует (react), потом возвращается к основе.
const MOODS = ["idle", "think", "sleep", "happy", "proud", "angry", "sad", "worried", "surprised", "neutral",
  "hello", "listen", "write", "done", "remind", "clean", "tea", "streak", "offline", "bow",
  "smitten", "giggle", "refuse", "smug", "gasp", "excited", "forget",
  "think2", "analysis", "list", "present", "letter", "salute", "thumbsup", "wrench", "deadpan", "facepalm", "pout", "shy", "shh", "bedtime", "blush", "snooze",
  "polish", "clean-2", "clean-3", "clipboard-3", "deadpan-2", "fan-1", "flower-1", "flower-3", "idle-1"];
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
  if (widgetPranks.restPose) return widgetPranks.restPose;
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
  if (n === mood && (n !== "polish" || !moodUntil)) return;
  mood = n;
  clearTimeout(forgetTimer);
  // Сцена с чашкой каждый раз начинается с первого кадра. Одноразовый адрес не попадает в кэш поз.
  if (n === "polish") {
    faceWant = "";
    $("#face").src = maidSrcFresh(n);
    return;
  }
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
  leaveIdle();
  moodOfBubble = false;
  moodUntil = Date.now() + ms;
  if (n !== mood && !silent) moodSound(n); // свой короткий звук у каждой реакции (moodsound.js)
  showMood(n);
  moodTimer = setTimeout(() => { moodUntil = 0; showMood(baseMood()); }, ms);
}
function settle() {
  // Чашка уступает место сну, потере связи и даже облачку без собственной позы.
  if (mood === "polish" && !moodOfBubble && (!online || state !== "idle" || !$("#bubble").classList.contains("hidden"))) {
    clearTimeout(moodTimer);
    moodUntil = 0;
  }
  if (Date.now() < moodUntil) return;
  showMood(baseMood());
}

// --- состояния ---
function setState(s) {
  if (s !== "idle") leaveIdle();
  state = s;
  if (s === "think") wakeDayNap();
  // Думает — сразу, поверх любой реакции.
  // Какая картинка — из набора Рины (base_think, base_sleep; по умолчанию 50/50).
  if (s === "think") { clearTimeout(moodTimer); moodUntil = 0; thinkPick = rinaPick("base_think") ?? (Math.random() < 0.5 ? "think" : "think2"); }
  if (s === "sleep") napPick = rinaPick("base_sleep") ?? (Math.random() < 0.5 ? "sleep" : "snooze");
  settle();
}

// Что не ушло в прошлый раз — отправляется само: сначала тела голоса и картинок из IndexedDB.
obHydrate().catch(() => {}).then(() => { saveOutbox(); drawOutbox(); setTimeout(pump, 1500); });

function drawClock(now = new Date()) {
  $("#clock").textContent = $("#miniClock").textContent = clockHM(now);
  if (data) return;
  $("#day").textContent = wxDay(localDay(now));
  $("#miniClock").title = miniDay(localDay(now));
}
// Ответ списком: три и больше строк, начинающихся с точки, тире или номера.
const listy = (text) => (String(text).match(/^\s*(?:[•\-–—]|\d+[.)])\s/gm) ?? []).length >= 3;

document.fonts?.ready.then(fitMiniSub);
maid.on("changed", () => { loadCfg(); load(); });
// Отметили или поправили что-то на сайте в главном окне (или в быстрой записи) — перечитать день сразу, не ждать опроса (5 с).
maid.on("data", () => load());
maid.on("thinking", (on) => setState(on ? "think" : restState()));
maid.on("reply", (r) => {
  remember(r.heard ?? "", r);
  say(r.text, { emotion: r.emotion, ms: 12000, changes: r.changes ?? [], refs: r.refs ?? [], days: r.days ?? [], undo: r.undoable ? r.messageId : null, sound: r.changes?.length ? "ding" : null, mood: heardMood(r.heard, r), proposal: r.proposal, groupChoice: r.groupChoice, timeChoice: r.timeChoice, buttons: [...failedButtons(r), ...clashButtons(r)] });
  if (r.weather) wxFx(r.weather); // ответ из быстрой записи на «какая погода?» — сцена погоды (weather.js)
  afterTyping(() => { lpOpen(r); sleepAskMount(r); });
});
maid.on("opacity", (o) => { cfg.opacity = o; applyCfg(); });
// [Тест] громкости с сайта: настройки перечитать (громкость могли поменять только что), потом сыграть круг звуков.
maid.on("sound-test", async () => { await loadCfg(); soundTest(); });
// Состояние обновления программы — значок-шестерёнка, когда вышла новая версия (inbox.js).
maid.on("update", inboxUpdate);
// Программа обновилась (main.js, updatedFrom): сказать об этом один раз, когда виджет огляделся.
maid.on("updated", (u) => setTimeout(() => {
  // Напоминание или начатый ответ важнее сообщения об обновлении.
  if (u.silent && (!widgetCanRestart() || napping)) return;
  const text = u.silent ? `Пока было тихо, я обновилась до ${u.to} ✨` : line("updated", { v: u.to });
  say(text, { ms: 8000, mood: rinaMood("misc_updated"), emotion: "happy", quiet: u.silent, stay: u.silent });
}, 2500));

// Окно сквозное везде, кроме панели, облачка и фигурки: main.js следит за курсором по этим прямоугольникам
// (forward-события мыши у «сквозного» окна на Windows ненадёжны, поэтому опрос курсора).
function reportRegions() {
  const rects = [];
  // Меню вынесено из обрезанного ряда Рины. У position:fixed offsetParent всегда null.
  const menu = amendMenuRect();
  if (menu) rects.push({ x: menu.left, y: menu.top, w: menu.width, h: menu.height });
  for (const el of [$("#w"), $("#mini"), $("#bubble"), $("#maid"), $("#planClock"), $("#modePanel"), ...document.querySelectorAll(".pl-menu, .prank-guard"), ...$("#inbox").children]) {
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
let pendingTaps = 0;
// Значки оповещений (inbox.js) — щелчок по значку открывает его раздел: одно оповещение, список или последнее письмо.
$("#inbox").addEventListener("click", (e) => {
  const ib = e.target.closest(".ib");
  if (ib) openGroup(ib.dataset.group);
});
drawInbox();
// На карточке отличаем двойной щелчок от начала быстрой серии. Третий тычок засчитывает и первые два.
// Висит облачко с ответом или сообщением — щелчок закрывает его (облачко самого тычка — dataset.quip — тычет дальше).
// Оповещение без кнопок при этом прочитано, как по ✕; вопрос с кнопками остаётся в ящике — ответить позже.
function maidClick(e) {
  clearTimeout(clickTimer);
  const pending = pendingTaps;
  pendingTaps = 0;
  if (Date.now() - pettedAt < 400) return; // отпустили после «погладить» — это не тычок
  const b = $("#bubble");
  if (!b.classList.contains("hidden") && !b.dataset.quip) {
    if (b.dataset.notice && !b.dataset.choices) inboxRead(Number(b.dataset.notice));
    return void hideBubble();
  }
  if (wakeDayNap(true)) return;
  const zone = e ? pokeZoneAt(e) : ""; // куда попали: чепчик, бант, щёки, грудь (fun.js)
  // Пока Рина дуется, каждый щелчок продолжает серию даже на свёрнутой карточке.
  if (!collapsed || Date.now() < sulkUntil) return poke(zone);
  // Если Рина уже ответила на первый тычок, второй продолжает серию, даже при detail=2.
  if (pokes && Date.now() - lastPoke < POKE_GAP) return poke(zone);
  const taps = pending + 1;
  if (taps >= 3 || (taps === 2 && e?.detail !== 2)) return poke(zone, taps);
  pendingTaps = taps;
  // На двойном щелчке оставляем время на третий, даже когда окно занято отрисовкой.
  const single = taps === 1;
  clickTimer = setTimeout(() => {
    pendingTaps = 0;
    if (!collapsed) return;
    if (single) return poke(zone);
    pokes = 0;
    maid.track?.("widget.fold");
    autoOpened = false;
    foldAnimated(false);
  }, single ? 230 : 400);
}
$("#maid").addEventListener("click", maidClick);
// Обычные кнопки виджета выполняют своё действие. Фигурка обрабатывает тычок сама (выше).
document.addEventListener("click", (e) => {
  if (!dayNapUntil || e.target.closest("#maid") || (dragMoved && e.detail)) return;
  if (e.target.closest("#w, #mini, #planClock, #modePanel, #inbox, .pl-menu")) wakeDayNap(true);
}, true);
// Зажали левую кнопку на горничной на секунду и не потащили окно — погладили (album.js).
$("#maid").addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  clearTimeout(petTimer);
  petTimer = setTimeout(() => { if (!dragMoved) pet(); }, PET_HOLD);
});
for (const ev of ["pointerup", "pointercancel"]) $("#maid").addEventListener(ev, () => clearTimeout(petTimer));
$("#miniOpen").onclick = () => { maid.track?.("widget.fold"); autoOpened = false; foldAnimated(false); };
// Свой выбор в нижнем ящике: второй щелчок по тому же делу закрывает, соседнее дело выбирает его карточку.
function toggleMiniPlans(id) {
  if (!collapsed || !data || cfg.clock === "off") return;
  const e = data.events?.find((x) => x.id === id && x.date_iso === data.day && x.time && (!x.status || x.status === "active"));
  if (!e || planDone.has(id)) return;
  if (miniPlanId === id) return hideClock();
  if (lp) lpClose({ quiet: true });
  stopFly();
  stripFrom = 0;
  miniPlanId = id;
  maid.track?.("widget.clock");
  showClock(e.date_iso, { open: true, hand: true });
  // В режиме «вниз» место под плашками отдали списку. Перемерить до первого кадра, пока ResizeObserver не сработал.
  if ($("#stage").classList.contains("down")) syncLift();
  syncMiniPlanLinks();
  loadFar();
  // Дать ящику выехать. При быстром переключении подсвечиваем только последний выбор.
  setTimeout(() => {
    if (miniPlanId === id && clockDay === e.date_iso) spotCard(`[data-id="${id}"]`);
  }, 220);
}
// Открываем по click после фильтра перетаскивания в drag.js. У галочки отдельная кнопка.
$("#mini").addEventListener("click", (e) => {
  const more = e.target.closest(".pg-more");
  if (more && e.detail <= 1) return togglePlanGroup(more, "mini");
  const btn = e.target.closest("[data-mini-open]");
  if (btn && e.detail <= 1) toggleMiniPlans(Number(btn.dataset.miniOpen));
});
// Только автоматический показ записи: щелчок в ящике разворачивает виджет с «Планами» этого дня;
// перетаскивать здесь нельзя. Решено 30.11.2026: развернули ради «Планов» — когда они уйдут, виджет свернётся обратно
// (lpFoldBack, clock.js hideClock); взялись за саму панель — она ваша, как раньше (leftpanel.js).
$("#planClock").addEventListener("pointerdown", (e) => { if (collapsed && miniPlanId === null) e.stopImmediatePropagation(); }, true);
$("#planClock").addEventListener("click", (e) => {
  if (!collapsed || miniPlanId !== null) return;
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
  // Команда «/уборка» и другие (commands.js): известная выполняется, незнакомая остаётся в строке и на сервер не уходит.
  const cmd = cmdTry(text);
  if (cmd === "bad") return void play("oops");
  $("#miniInput").value = "";
  if (cmd === "run") return;
  enqueue("/api/input", { text, id: crypto.randomUUID() }, text, true);
};
$("#miniInput").addEventListener("keydown", (e) => {
  e.stopPropagation();
  if (e.key === "Escape") { $("#miniInput").value = ""; $("#miniInput").blur(); }
});
// Двойной щелчок по названию открытой задачи — переименовать (то же окошко, что в панели планов, clock.js openRename).
// Щелчок по названию открытой задачи — панель планов на её день (срок впереди — тот день, без срока или просрочена — сегодня).
// Ждём чуть дольше двойного щелчка: двойной — переименование, тогда панель не трогаем.
let taskDayTimer = 0;
$("#body").addEventListener("dblclick", (e) => {
  clearTimeout(taskDayTimer);
  const li = e.target.closest("ul.list li[data-tid]");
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
  const ev = li && [...(data?.events ?? []), ...(data?.upcoming ?? []), ...(data?.grouped_overdue ?? [])].find((x) => x.id === Number(li.dataset.pid));
  if (!ev) return;
  e.preventDefault();
  openPlanMenu(ev, li, e.clientX, e.clientY);
});
$("#body").addEventListener("contextmenu", (e) => {
  const group = e.target.closest("li")?.dataset.tg;
  if (Array.isArray(data?.task_groups) && (group != null || e.target.closest('h4[data-fold="tasks"]'))) {
    e.preventDefault();
    const g = data.task_groups.find((row) => row.id === Number(group));
    if (group === "0" && data.group_icons) return groupIconMenu(data.ungrouped_tasks, "task", e.clientX, e.clientY);
    if (!Number(group) || g) tgEditor(g, e.clientX, e.clientY);
    return;
  }
  const li = e.target.closest("ul.list li[data-tid]");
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
  if (e.target.closest("#doneCount")) {
    const hide = !sectionClosed("tasks") && (showingDone() || sectionFolds.get("tasks")?.peek);
    revealSection("tasks", false);
    return toggleShowDone(hide);
  }
  // План недели в «Задачах» (решение 57): квадратик — «✓ Состоялось» (setPlanStatus из clock.js, строка уходит сразу),
  // щелчок по строке — его день в панели планов, карточка вспыхивает.
  const restore = e.target.closest("[data-reopen-plan]");
  if (restore) {
    const plan = data?.grouped_events_done?.find(x => x.id === Number(restore.dataset.reopenPlan));
    if (plan) await setPlanStatus(plan.id, "active", plan);
    return;
  }
  const soonLi = e.target.closest("li.soon-plan");
  if (soonLi) {
    const e2 = [...(data?.events ?? []), ...(data?.upcoming ?? []), ...(data?.grouped_overdue ?? [])].find((x) => x.id === Number(soonLi.dataset.pid));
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
  // «Разобрать · N» в заголовке «Задач» (уборка списка, решение 87) — не сворачивает «Задачи».
  if (e.target.closest("[data-ub]")) { e.stopPropagation(); return ubOpen("button"); }
  const foldH = e.target.closest("h4[data-fold]");
  if (foldH) return toggleFold(foldH.dataset.fold);
  const group = e.target.closest("[data-tg-toggle]");
  if (group) return tgToggle(group.closest(".task-group"), group.getAttribute("aria-expanded") === "true");
  const add = e.target.closest("[data-tg-add]");
  if (add) return tgAdd(Number(add.dataset.tgAdd), e.clientX, e.clientY);
  if (e.target.closest("[data-tg-more]")) { tasksMore = Math.max(tasksMore, taskIdsShown.length); return render(); }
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
  const row = !tick ? e.target.closest("ul.list li[data-tid]") : null;
  const rowTick = row && !row.matches(".leaving, .undo-row") ? row.querySelector(".check[data-done]:not(.done)") : null;
  if (rowTick) {
    clearTimeout(taskDayTimer);
    if (e.detail > 1) return;
    const t = (data?.tasks ?? []).find((x) => x.id === Number(rowTick.dataset.done));
    if (t) taskDayTimer = setTimeout(() => togglePlansOn(t.due_date && t.due_date > data.day ? t.due_date : data.day, `[data-task="${t.id}"]`), 280);
    return;
  }
  // Название привычки и серая строка «не её день» — левая панель привычки (habitside.js, свой обработчик щелчка; 07.12.2026).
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

// Одна записка в середине дня на этом ПК. Если Рина занята, ближайшая успешная
// сверка попробует снова. Через час повод истекает, вечером его не догоняем.
const taskReminderDays = new Map();
function taskReminderTick(now = new Date()) {
  if (!data?.day || data.account == null || !cfg.taskReminder || !online || "__preview" in globalThis
    || document.hidden || (!cfg.sections.tasks && !cfg.sections.next)) return;
  const { account, day } = data;
  const key = "maid.taskReminder." + account;
  if (!taskReminderDays.has(account)) {
    let last = null;
    try { last = localStorage.getItem(key); } catch {}
    taskReminderDays.set(account, last);
  }
  if (taskReminderDays.get(account) === day || !data.tasks?.some(dueForNote)) return;
  const [h, m] = reminderClock(now).split(":").map(Number);
  const elapsed = h * 60 + m - Math.ceil((daySleep.wakeMin + bedtime()) / 2);
  if (elapsed < 0 || elapsed >= 60) return;
  if (napping || touring || rinaHush || lp || ubOn() || widgetPranks.active || state !== "idle"
    || now.getTime() < Math.max(moodUntil, sulkUntil) || !$("#bubble").classList.contains("hidden")
    || !$("#planClock").classList.contains("hidden") || Voice.on || chatInput.value || $("#miniInput").value
    || document.activeElement?.matches("input,textarea,[contenteditable]")) return;
  // Несколько сроков не создают очередь облачков. Важные первыми, дальше в порядке списка.
  const due = taskSort(data.tasks.filter(dueForNote)).sort((a, b) => +(b.priority === "high") - +(a.priority === "high"));
  const list = taskNoteList(due);
  const group = due.length > 1;
  const intro = showSoftReminder({ ...list, key: group ? "softTasks" : "softTask", label: group ? "Задачи" : "Задача", ask: "today" },
    { ms: 14000, mood: rinaMood("notice_buttons"), stay: collapsed });
  const b = $("#bubble");
  if (b.dataset.ask !== "today" || b.classList.contains("hidden")) return;
  taskNote = { account, day, ids: due.map((t) => t.id), body: list.text, intro };
  taskReminderDays.set(account, day);
  try { localStorage.setItem(key, day); } catch {}
}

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
    taskReminderTick();
    return true;
  }
  const r = await load();
  if (r === true) {
    daySyncSeen = v; // версия взята до запроса дня: правка между ними — новая версия, перечитаем на следующем ходу
    taskReminderTick();
  }
  return r;
}
// Опрос сервера (ревью Н-20): день (dayCheck) и письма (pollNotices) — каждый своим ходом, и следующий запрос — только когда
// вернулся прошлый (main.js ждёт ответа до 90 с: раньше при медленном сервере запросы копились десятками). Неудачи подряд — реже
// (POLL_MS: 5 → 10 → 30 → 60 с), удача — снова 5 с. Вход устарел — опрос стоит до нового входа (load прошёл → pollResume).
const POLL_MS = [5_000, 10_000, 30_000, 60_000];
const pollDelay = (fails) => POLL_MS[Math.min(fails, POLL_MS.length - 1)];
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
    const wait = pollDelay(p.fails);
    p.timer = setTimeout(p.run, wait);
    onWait(Date.now() + wait);
  };
  return p;
}
const dayPoll = poller(() => dayCheck(), (at) => { loadNextAt = at; }); // «Новая попытка через 10 с» в панели без данных
const noticePoll = poller(() => pollNotices());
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

// Перед тихим перезапуском main получает только да/нет. Не полагаемся на фокус окна:
// текст может остаться и в свёрнутой панели, а действия без связи — пока только в памяти.
function widgetCanRestart() {
  if (state === "think" || touring || ubOn() || widgetPranks.active || ibAlarmOn()) return false;
  if (["#bubble", "#modePanel", "#planClock", "#chatHist"].some((id) => !$(id).classList.contains("hidden"))) return false;
  if (document.querySelector(".pl-menu, #grip.on, #chat.recording, [role=dialog], [aria-busy=true]")) return false;
  if ($("#reloginForm") && ($("#rlLogin").value || $("#rlPass").value || $("#rlGo").disabled || !$("#rlServer").classList.contains("hidden"))) return false;
  if (Voice.on || chatInput.value || $("#miniInput").value || $("#amendInput").value || pictures.length) return false;
  if (pumping || failFlushing || failQueue.length || outbox.some((m) => !obOnDisk(m) || m.state === "sending" || m.state === "wait")) return false;
  if (taskBinBusy || miniSaving || miniRateBusy || [...habitPending.values()].some((p) => p.n > 0)) return false;
  return true;
}
