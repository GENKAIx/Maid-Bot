// Курсы («пить Аевит каждый день месяц») — плашка над горничной: дни срока пупырками, как у поп-ита.
// Отмеченный день — вдавленная пупырка с галочкой, прошедший без отметки — крестик (сервер решает сам), сегодня — пульсирует.
// Плашка только показывает: отмечают в списке «Задачи» (или в облачке, в Telegram). Звук и анимация — у того, что поменялось.

// --- звук поп-ита: синтез WebAudio, без файлов ---
let actx = null;
// Громкость звуков виджета (настройка «volume», 0…150 %, по умолчанию 50 — решение владельца 01.12.2026; 100 — громкость, как была до настройки): весь синтез виджета идёт не в
// actx.destination, а в общий узел sfxOut(), звуки-файлы (widget.js play) берут sfxLevel(). Шкала квадратная — на слух ровнее.
// applyCfg (widget.js) зовёт sfxApply — новая громкость действует сразу, и на звуки, что уже звучат.
let sfxGain = null;
function sfxLevel() {
  const v = Number(cfg.volume);
  return Math.pow(Math.max(0, Math.min(150, Number.isFinite(v) ? v : 50)) / 100, 2);
}
function sfxOut() {
  actx ??= new AudioContext();
  if (!sfxGain || sfxGain.context !== actx) {
    sfxGain = actx.createGain();
    sfxGain.connect(actx.destination);
  }
  sfxGain.gain.value = sfxLevel();
  return sfxGain;
}
function sfxApply() {
  if (sfxGain) sfxGain.gain.value = sfxLevel();
}
function popTone(step = 0, { vol = 0.32, soft = false } = {}) {
  if (cfg.mute) return;
  try {
    actx ??= new AudioContext();
    const t = actx.currentTime + 0.005;
    const f = 520 * Math.pow(2, step / 12); // каждая следующая пупырка — на полтона выше
    const out = actx.createGain();
    out.connect(sfxOut());
    // Тело: короткий синус, тон падает — «чпок».
    const o = actx.createOscillator();
    const g = actx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(f * (soft ? 1.25 : 1.9), t);
    o.frequency.exponentialRampToValueAtTime(f, t + 0.05);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (soft ? 0.09 : 0.14));
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 0.16);
    // Щелчок силикона: 8 мс шума через полосовой фильтр.
    const n = actx.createBufferSource();
    const buf = actx.createBuffer(1, Math.round(actx.sampleRate * 0.008), actx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    n.buffer = buf;
    const bp = actx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = f * 4;
    bp.Q.value = 1.4;
    const ng = actx.createGain();
    ng.gain.value = vol * 0.55;
    n.connect(bp).connect(ng).connect(out);
    n.start(t);
  } catch {
    /* нет звука — не беда */
  }
}
// Курс пройден: короткое арпеджио вверх.
function cheer() {
  [0, 4, 7, 12, 16].forEach((s, i) => setTimeout(() => popTone(s + 3, { vol: 0.26 }), i * 85));
}

// --- данные ---
const DAY_WORD = (n) => (n % 10 === 1 && n % 100 !== 11 ? "день" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "дня" : "дней");
let shownCourse = Number(localStorage.getItem("maid.course")) || 0;
let lastMarks = null; // id → строка состояний дней, чтобы анимировать только изменившееся
const pending = new Map(); // «id:day» → состояние, поставленное щелчком до ответа сервера

function coursesOf(d) {
  return (d?.habits ?? []).filter((h) => Array.isArray(h.course) && h.course.length);
}

function stats(h) {
  const due = h.course.filter((x) => x.s !== "rest");
  const done = due.filter((x) => x.s === "done").length;
  const idx = h.course.findIndex((x) => x.day === data.day);
  return { done, total: due.length, dayNo: idx < 0 ? null : idx + 1, len: h.course.length, finished: done === due.length && due.length > 0 };
}

const MARK = { done: "✓", miss: "✕", today: "", wait: "", rest: "" };
function dotHtml(h, x, i) {
  const s = pending.get(`${h.id}:${x.day}`) ?? x.s;
  const tip = `${humanDay(x.day).split(",")[0]}${s === "done" ? " — сделано" : s === "miss" ? " — пропущено" : s === "today" ? " — сегодня, щёлкните, чтобы отметить" : ""}`;
  return `<i class="pip ${s}" data-c="${h.id}" data-day="${x.day}" data-i="${i}" title="${esc(tip)}">${MARK[s]}</i>`;
}

function renderCourses() {
  const box = $("#courses");
  if (!box) return;
  const list = data ? coursesOf(data) : [];
  if (!list.length) {
    box.innerHTML = "";
    box.classList.add("hidden");
    lastMarks = data ? new Map() : null;
    return;
  }
  if (!list.some((h) => h.id === shownCourse)) {
    // По умолчанию — тот, что ещё ждёт отметки сегодня.
    shownCourse = (list.find((h) => h.course.some((x) => x.day === data.day && x.s === "today")) ?? list[0]).id;
  }
  const prev = lastMarks;
  const now = new Map(list.map((h) => [h.id, h.course.map((x) => x.s).join(",")]));
  const fresh = !box.childElementCount || prev === null;
  // Плашка всплывает после отметки — показываем ту привычку, которую отметили, и только её.
  // Поменялись несколько — показать тот, что только что закончился: его салют уже ждёт habitparty.js (hpSync, courseEnd).
  const changed = prev ? list.filter((h) => prev.has(h.id) && prev.get(h.id) !== now.get(h.id)) : [];
  const marked = changed.find((h) => stats(h).finished && prev.get(h.id).split(",").some((s) => s !== "rest" && s !== "done")) ?? changed[0] ?? null;
  if (marked) shownCourse = marked.id;

  const main = list.find((h) => h.id === shownCourse);
  const st = stats(main);
  const big = main.course.length > 45;
  // Только что закрыли последний день — сначала праздник на пупырках, медалью курс станет потом (celebrate).
  const justFinished = st.finished && !fresh && prev?.has(main.id) && prev.get(main.id).split(",").some((s) => s !== "rest" && s !== "done");
  box.classList.remove("hidden");
  box.innerHTML = `
    <div class="course${st.finished ? " finished" : ""}${st.finished && !justFinished ? " as-medal" : ""}${big ? " dense" : ""}" data-id="${main.id}">
      <div class="c-head">
        <svg class="c-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>
        <span class="c-title">${esc(main.title)}</span>
        <span class="c-len">${st.len} ${DAY_WORD(st.len)}</span>
        <span class="c-score"><b>${st.done}</b> / ${st.total}</span>
      </div>
      <div class="pips">${main.course.map((x, i) => dotHtml(main, x, i)).join("")}</div>
      ${st.finished ? `<div class="c-medal"><span class="medal" title="Курс пройден">${st.total}</span><span>Курс пройден<br><small>все ${st.total} ${DAY_WORD(st.total)} отмечены</small></span></div>` : ""}
    </div>`;
  // Анимация: при первом показе — волна появления, потом — только поменявшиеся пупырки.
  const pips = [...box.querySelectorAll(".pip")];
  if (fresh || !prev?.has(main.id)) {
    pips.forEach((p, i) => { p.style.animationDelay = `${i * 18}ms`; p.classList.add("rise"); });
    box.querySelector(".course").classList.add("enter");
  } else {
    const was = prev.get(main.id).split(",");
    let n = 0;
    main.course.forEach((x, i) => {
      if (was[i] === x.s) return;
      const p = pips[i];
      if (x.s === "done") {
        if (!pendingPopped.has(`${main.id}:${x.day}`)) {
          setTimeout(() => popTone(n * 2), n * 110);
          burst(p, n * 110);
        }
        p.classList.add("pressed");
        p.style.animationDelay = `${n * 110}ms`;
        n++;
      } else if (x.s === "miss") {
        p.classList.add("crossed");
        p.style.animationDelay = `${n * 110}ms`;
        n++;
      }
    });
    if (justFinished) { animUntil = Math.max(animUntil, Date.now() + 500); setTimeout(() => celebrate(box.querySelector(".course")), 380); }
  }
  pendingPopped.clear();
  lastMarks = now;
  settleCourses(prev && [...now].some(([id, m]) => prev.has(id) && prev.get(id) !== m));
}

// Плашка сама не висит: появляется, только когда отметили день (видно, как вдавилась пупырка), и прячется через несколько секунд.
const TUCK_AFTER_MARK = 4000;
let tuckTimer = 0;
function tuck(on, ms = 0) {
  clearTimeout(tuckTimer);
  tuckTimer = 0;
  const box = $("#courses");
  if (!on) return box.classList.remove("tucked");
  if (ms) tuckTimer = setTimeout(() => { tuckTimer = 0; box.classList.add("tucked"); }, ms);
  else box.classList.add("tucked");
}
function settleCourses(marked) {
  if (marked) {
    tuck(false);
    tuck(true, TUCK_AFTER_MARK);
  } else if (!tuckTimer) tuck(true);
}

// Брызги вокруг пупырки: кольцо и несколько точек.
function burst(pip, delay = 0) {
  setTimeout(() => {
    if (!pip.isConnected) return;
    const ring = document.createElement("b");
    ring.className = "ring";
    pip.appendChild(ring);
    for (let k = 0; k < 7; k++) {
      const s = document.createElement("b");
      s.className = "spark";
      const a = (k / 7) * Math.PI * 2 + Math.random() * 0.5;
      const r = 15 + Math.random() * 9;
      s.style.setProperty("--dx", `${Math.cos(a) * r}px`);
      s.style.setProperty("--dy", `${Math.sin(a) * r}px`);
      pip.appendChild(s);
    }
    setTimeout(() => pip.querySelectorAll(".ring, .spark").forEach((e) => e.remove()), 700);
  }, delay);
}

// Курс пройден: волна по всем пупыркам слева направо, потом салют из искр (habitparty.js hpCourseSalute; одинаковый на курс
// любой длины), горничная кланяется, курс сворачивается в медаль.
function celebrate(el) {
  if (!el) return;
  maid.track?.("maid.party.course"); // курс пройден — в счётчик «Рины» (usage.js)
  tuck(false);
  tuck(true, 9000);
  const pips = [...el.querySelectorAll(".pip:not(.rest)")];
  const step = Math.min(45, 900 / Math.max(pips.length, 1));
  pips.forEach((p, i) => setTimeout(() => {
    p.classList.remove("pressed", "rise", "wave");
    p.style.animationDelay = "";
    void p.offsetWidth;
    p.classList.add("wave");
    if (i % 2 === 0) popTone((i / 2) % 14, { vol: 0.16 });
  }, i * step));
  const after = pips.length * step + 180;
  animUntil = Math.max(animUntil, Date.now() + after + 100); // до салюта список не перерисовывать — иначе плашка курса пересоздастся и салют пропадёт
  setTimeout(() => el.isConnected && hpCourseSalute(el), after);
  setTimeout(() => el.isConnected && el.classList.add("as-medal"), after + 2600);
}

const pendingPopped = new Set();
