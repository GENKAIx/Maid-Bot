// Уборка списка (решение 87, вариант А ревью docs/review/ревью-свайп-и-новые-функции-виджета-2026-12-08.html, 08.12.2026) —
// первый режим виджета: на время разбора окошко виджета (#w) заменяется колодой давних задач (#uborka), Рина стоит на месте.
// Вход — кнопка «Разобрать · N» над «Задачами» (panel.js, N = /api/today.stale_n, видна с UB_ENTRY_MIN из state.js) или предложение Рины
// (ubOfferTick: не чаще раза в UB_OFFER_EVERY_DAYS дней, 12:00–20:00, когда облачко и ⏰ свободны). Колода — GET /api/tasks/stale
// (server/src/taskstale.ts): по UB_BATCH за заход, сначала самые давние. Карточка: сверху название, снизу по центру одна строка
// возраста «Просрочена на N дней» / «Добавлена N дней назад» (ubAge, по сегодняшнему дню — в полночь строка новая, порядок тот же),
// цвет строки — обычный, жёлтый (mid) или красный (old) по порогам с сервера (lim).
// Действия: влево (жест, ←, «В корзину») — status deleted (корзина 14 дней); вправо (→, «Оставить») — kept (сервер пишет kept_at,
// 30 дней задача не попадает в отбор); ↓ / «Перенести» — общая форма дня в облачке (movepick.js moveAsk, решение 46), тоже с kept:
// перенесённая далеко без этого сразу снова давняя («far»); «Сделано» —
// status done, обычный опыт молча (как галочка). Каждое — отдельный POST с if_status "open": задачу уже поменяли в другом месте —
// 409, карточка тихо уходит. Карточка улетает сразу, а счёт итога и реплика — только по подтверждённым ответам; ошибка связи —
// карточка возвращается с красной строкой и «ой», отложенное нажатие сбрасывается. Пока карточка улетает, одно следующее нажатие
// ждёт (pend), остальные не берутся; выход (✕, Esc, «Готово», само через 12 с) при запросе в пути ждёт ответа (exitPend), чтобы
// итог и реплика считали всё подтверждённое. Пока карточка летит или её тянут, перерисовка откладывается (dirty).
// «↩» (Ctrl+Z, Backspace) — отмена последнего прямым POST с if_status (не /api/undo: там у задач нет сверки статуса), карточка
// влетает с той стороны, куда ушла. Итог: «Разобрано N», строки по видам, «Корзина» (полная версия, /trash), «Ещё N», «Готово»,
// «↩ Вернуть всё» UB_UNDO_ALL_MS (исключение из решения 18 по образцу 83), через UB_AUTO_MS панель сама закрывается.
// Рина молчит весь разбор (rinaHush, как панель ⏰ решения 80), только кивает; одна реплика при закрытии (ubLine: uborkaDone или
// uborkaKept, без чисел — счёт и так в панели); ничего не нажимали — молчит. Свернули, уснула, «Ещё» — закрывается молча.
// Подсказка «← в корзину · оставить →» — только при самом первом заходе на этом ПК: tipSeen пишется в maid.uborka уже при показе
// (ubStart → s.tip), «Понятно» и первое действие только убирают её с карточки. Вход — «раздача колоды» (ubDeal, класс ub-in на
// #uborka на UB_IN_MS: шапка, карточки сверху по очереди, нижние вздрагивают под верхней, кнопки, метла взмахивает, Рина кивает
// на UB_IN_NOD_MS, если колоду ещё не трогали); выход — список возвращается снизу (#w.ub-back на UB_BACK_MS). Любое нажатие
// во время раздачи сразу ставит колоду на место (ubCancelIn);
// «меньше движения» — без классов, сразу конечный вид.
// Одна запись — много копий (каталог 01): раз в секунду, если данные виджета сменились, колода сверяется с data.tasks (ubSync):
// задачу отметили, удалили, перенесли или оставили в другом месте — верхняя карточка гаснет с подписью, нижние уходят тихо.
// Файл грузится после tour.js и до tails.js: всё, что он зовёт, объявлено раньше; ранние файлы зовут его через крючки ubOn,
// ubOpen и ubOnFold из state.js (их значения ставятся здесь), поздние (tails.js, alarmside.js) — так же.

const UB_BATCH = 10;
const UB_SLOP = 6; // как перетаскивание задач (решение 47)
const UB_FLY_MS = 280;
const UB_GONE_MS = 1500;
const UB_HOLD_MS = 8000; // карточку только что вернули «↩» — сверка её не трогает, пока данные не догнали
const UB_UNDO_ALL_MS = 5000;
const UB_AUTO_MS = 12000;
const UB_NOD_MS = 350;
const UB_IN_MS = 700; // раздача колоды: последний элемент (подсказка) кончает к 640 мс, класс снимается с запасом
const UB_IN_NOD_MS = 400; // Рина кивает, когда верхняя карточка легла (с перелётом она на месте к ~400 мс)
const UB_BACK_MS = 320; // список возвращается: 220 мс + ступенька до 80 мс
const UB_KEEP_DAYS = 30;
const UB_DAY_MS = 86_400_000;
const UB_OFFER_EVERY_DAYS = 7;
const UB_NOPE_DAYS = 30;
const UB_OFFER_FROM = 12;
const UB_OFFER_TO = 20;
const UB_KEY = "maid.uborka"; // { offerAt, laterUntil, nopeUntil, tipSeen }
const UB_MODE_KEY = "maid.modeOffer"; // день, когда Рина уже предлагала режим виджета: не больше одного предложения в день
const UB_LIM = { over: [14, 30], add: [30, 60] };
const UB_SVG = (p) => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const UB_IC = {
  broom: UB_SVG('<path d="M19.5 4.5l-7.2 7.2"/><path d="M12.8 11.2l-6 2.3a2.5 2.5 0 00-1.5 1.6L4 19.8l4.7-1.3a2.5 2.5 0 001.6-1.5l2.3-6"/><path d="M7.3 16.7l2-2"/>'),
  trash: UB_SVG('<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10 11v5.5M14 11v5.5"/>'),
  keep: UB_SVG('<circle cx="12" cy="12" r="8.5"/><path d="M8 12.3l2.8 2.8 5.4-5.5"/>'),
  cal: UB_SVG('<rect x="4" y="5.5" width="16" height="14.5" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>'),
  tick: UB_SVG('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  right: UB_SVG('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  undo: UB_SVG('<path d="M9 6.5L4.5 11 9 15.5"/><path d="M5 11h9.5a5 5 0 010 10H11"/>'),
  x: UB_SVG('<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>'),
};

/** Идущая уборка: { sid, q: карточки сервера (верхняя — q[0]), total, lim, hist: [{ id, a, prev, to, card }], carry (счёт прошлых
 *  заходов этого же разбора, «Ещё»), busy, fly (id улетающей карточки), pend, exitPend (how отложенного выхода), dirty, resync, mv (id карточки, у которой открыта форма переноса), errId, shake, gone, back, rise,
 *  end ({ early, c, d, n, left, more, at }), undoAll, hold: { id: до какого времени не сверять }, seenJson, seenV, day, net,
 *  foldBack, flyDy, note, timers, tip (подсказка на этой колоде), enter (раздача на первой отрисовке) }. */
let ub = null;
let ubSeq = 0;
let ubOpening = false;
let ubDrag = null;
let ubBackT = 0; // снятие #w.ub-back

ubOn = () => Boolean(ub);
ubOpen = (src) => void ubStart(src);
ubOnFold = (on) => { if (on !== false && ub) ubClose("fold"); };

// --- правила без DOM (их проверяет desktop/test/widget-uborka.test.cjs) ---
function ubDays(a, b) {
  const u = (k) => Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10)));
  return Math.round((u(b) - u(a)) / UB_DAY_MS);
}
/** Строка возраста и её цвет на сегодня (day): у просроченной — дни от срока, у остальных — от дня добавления. */
function ubAge(c, day, lim = UB_LIM) {
  const over = Boolean(c.due_date) && c.due_date < day;
  const n = over ? ubDays(c.due_date, day) : Math.max(0, ubDays(c.added_day, day));
  const [mid, old] = (lim ?? UB_LIM)[over ? "over" : "add"];
  const d = `${n} ${plural(n, "день", "дня", "дней")}`;
  const text = over ? `Просрочена на ${d}` : n === 0 ? "Добавлена сегодня" : n === 1 ? "Добавлена вчера" : `Добавлена ${d} назад`;
  return { text, level: n >= old ? "old" : n >= mid ? "mid" : "", n };
}
/** Тело POST /api/tasks/:id для действия a (trash | keep | done | move; у move — opt.day). */
function ubBody(a, opt = null) {
  if (a === "trash") return { status: "deleted", if_status: "open" };
  if (a === "keep") return { kept: true, if_status: "open" };
  if (a === "done") return { status: "done", if_status: "open" };
  return { due_date: opt.day, kept: true, if_status: "open" }; // kept: перенесённая далеко не всплывает в уборке сразу снова
}
/** Тело отмены записи истории h: вернуть, как было, только если с тех пор её никто не трогал (if_status). */
function ubUndoBody(h) {
  if (h.a === "trash") return { status: "open", if_status: "deleted" };
  if (h.a === "done") return { status: "open", if_status: "done" };
  if (h.a === "keep") return { kept: false, if_status: "open" };
  return { due_date: h.prev ?? null, kept: false, if_status: "open" };
}
/** Отказ сервера «уже поменяли в другом месте» (409) или «нет задачи» (404: удалили навсегда) — не ошибка связи (как alStale из
 *  alarmside.js: тот грузится позже). */
const ubStale = (e) => e?.status === 409 || e?.status === 404 || /в другом месте|Нечего отменять|уже (стал|удал|отмечен|убран|заверш)|больше нет|ещё не началась|нет задачи/.test(errText(e));
/** Наклон карточки при жесте: dx/20, не больше 12°; «меньше движения» — без наклона. */
const ubTilt = (dx, still = ubRM()) => (still ? 0 : Math.max(-12, Math.min(12, dx / 20)));
/** Куда ушёл жест: −1 влево (корзина), 1 вправо (оставить), 0 — вернуть. Сдвиг больше 35 % ширины или бросок: скорость по
 *  последним точкам > 0,6 px/мс, сдвиг больше 24 px и в ту же сторону. */
function ubFling(d) {
  if (Math.abs(d.dx) > d.w * 0.35) return d.dx < 0 ? -1 : 1;
  let v = 0;
  if (d.pts.length > 1) {
    const a = d.pts[0], b = d.pts[d.pts.length - 1];
    if (b[0] > a[0]) v = (b[1] - a[1]) / (b[0] - a[0]);
  }
  if (Math.abs(v) > 0.6 && Math.abs(d.dx) > 24 && (v < 0) === (d.dx < 0)) return v < 0 ? -1 : 1;
  return 0;
}
function ubCounts(hist, carry = null) {
  const c = { trash: carry?.trash ?? 0, keep: carry?.keep ?? 0, move: carry?.move ?? 0, done: carry?.done ?? 0 };
  for (const h of hist) c[h.a]++;
  return c;
}
/** Реплика при закрытии (одна, без чисел) и поза из набора Рины: нажимали только «Оставить» — uborkaKept (task_uborka_kept);
 *  ничего не ушло в корзину (только переносы, «Сделано», «Оставить») — uborkaMoved: фразы «отпустили ненужное» тут были бы неправдой;
 *  иначе uborkaDone: больше половины в корзину — task_uborka_clean, было «Сделано» — task_uborka_proud, вышли раньше —
 *  task_uborka_bow, иначе task_uborka_ok. Ничего не подтверждено — null (молчит). */
function ubLine(s) {
  const c = ubCounts(s.hist, s.carry);
  const d = c.trash + c.keep + c.move + c.done;
  if (!d) return null;
  if (c.keep === d) return { t: line("uborkaKept"), m: rinaMood("task_uborka_kept") };
  return { t: line(c.trash ? "uborkaDone" : "uborkaMoved"), m: rinaMood(c.trash * 2 > d ? "task_uborka_clean" : c.done ? "task_uborka_proud" : s.end?.early ? "task_uborka_bow" : "task_uborka_ok") };
}
/** Можно ли предложить уборку: давних не меньше UB_ENTRY_MIN, 12:00–20:00, ничего не занято, сегодня режим не предлагали,
 *  прошло UB_OFFER_EVERY_DAYS с прошлого предложения, «Позже» и «Не надо» истекли. */
function ubOfferOk(st) {
  const k = st.store ?? {};
  if (!(st.n >= UB_ENTRY_MIN) || st.hour < UB_OFFER_FROM || st.hour >= UB_OFFER_TO || st.busy) return false;
  if (st.modeDay && st.modeDay === st.day) return false;
  if (k.offerAt && st.now - k.offerAt < UB_OFFER_EVERY_DAYS * UB_DAY_MS) return false;
  if (k.laterUntil && st.now < k.laterUntil) return false;
  if (k.nopeUntil && st.now < k.nopeUntil) return false;
  return true;
}
/** «Позже»: завтра в 12:00 по часам ПК. */
function ubTomorrowNoon(t) {
  const d = new Date(t);
  d.setDate(d.getDate() + 1);
  d.setHours(UB_OFFER_FROM, 0, 0, 0);
  return d.getTime();
}
const ubRM = () => cfg.fx === "quiet" || matchMedia("(prefers-reduced-motion: reduce)").matches;
function ubStore() {
  try { return JSON.parse(localStorage.getItem(UB_KEY) ?? "{}") ?? {}; } catch { return {}; }
}
function ubStorePut(patch) {
  const s = { ...ubStore(), ...patch };
  try { localStorage.setItem(UB_KEY, JSON.stringify(s)); } catch {}
  return s;
}

// --- открыть ---
/** Открыть нельзя: спит, данных нет, открыта панель ⏰, панель привычки или другая ручная левая панель. */
function ubCanOpen() {
  return Boolean(data) && !napping && !ibAlarmOn() && lpHabitOpenId() == null && !(lp && lp.manual && !lp.folded);
}
/** Кнопка «Разобрать», «Давай» в предложении или «Ещё N» в итоге (carry — счёт прошлых заходов, foldBack — разворачивали ради него). */
async function ubStart(src, carry = null, foldBack = false) {
  if (ub || ubOpening || !ubCanOpen()) return;
  ubOpening = true;
  maid.track?.("widget.uborka");
  let r = null;
  try {
    r = await maid.api("GET", `/api/tasks/stale?limit=${UB_BATCH}`);
  } catch (e) {
    ubOpening = false;
    play("oops");
    say(errText(e), { kind: "error", ms: 6000 });
    return;
  }
  ubOpening = false;
  if (ub || !ubCanOpen()) return;
  const cards = Array.isArray(r?.tasks) ? r.tasks : [];
  if (!cards.length) {
    if (carry) return ubSayEnd({ hist: [], carry, end: null }, foldBack);
    return void say(line("uborkaEmpty"), { mood: rinaMood("task_uborka_empty"), ms: 5000, stay: collapsed });
  }
  if (lp) lpClose({ quiet: true }); // автоматическая левая панель (график ответа) уступает место
  const unfold = collapsed; // разворачиваем ради уборки: движение даёт сама развёртка, раздачи нет
  if (collapsed) {
    // Как alOpen: развернуть ради уборки, закрытие свернёт обратно.
    lpKeep = true;
    autoOpened = true;
    try { foldAnimated(false); } finally { autoOpened = false; lpKeep = false; }
    foldBack = true;
  }
  const b = $("#bubble");
  if (b?.dataset?.ask || (b?.dataset?.hg != null && !b.classList.contains("hidden"))) { b.dataset.ask = ""; hideBubble(); } // облачко-вопрос и письмо группы привычек уходят молча
  ub = {
    sid: ++ubSeq, src, q: cards.slice(), total: cards.length, lim: r?.lim ?? UB_LIM, hist: [], carry, busy: false, fly: 0, pend: null,
    exitPend: null, dirty: false, resync: false, mv: 0,
    errId: 0, shake: false, gone: 0, back: null, rise: false, end: null, undoAll: false, hold: {}, seenJson: lastJson,
    seenV: daySyncSeen, day: data.day, net: online, foldBack, flyDy: 0, note: "", timers: [], tip: false, enter: !unfold && !ubRM(),
  };
  // Обучение — только в самый первый заход: tipSeen пишется, как только подсказку нарисовали (ubDraw), а не по «Понятно» — закрыли
  // колоду, ничего не нажав, и в следующий раз подсказки уже нет. Хранится на ПК (localStorage), не в учётной записи.
  ub.tip = !ubStore().tipSeen;
  rinaHush = true;
  clearTimeout(ubBackT);
  $("#w").classList.remove("ub-back");
  $("#w").classList.add("ub-on");
  const s = ub;
  ubDraw({ focus: true });
  if ($("#uborka")?.classList.contains("ub-in")) {
    // Кивок раздачи — только если колоду ещё не трогали: успешное действие в первые 400 мс уже кивнуло, второй кивок его перезапустил бы.
    s.timers.push(setTimeout(() => { if (ub === s && !s.hist.length && !s.busy && !s.fly) ubNod(); }, UB_IN_NOD_MS));
    s.timers.push(setTimeout(ubCancelIn, UB_IN_MS));
  }
  maid.focusInput(true);
}
/** Раздача ещё идёт — встать на место сразу: CSS-анимация перебила бы transform жеста и улёта. */
function ubCancelIn() {
  $("#uborka")?.classList.remove("ub-in");
}

// --- рисование ---
const ubTop = () => $("#uborka .ub-card.top");
const ubCount = (s) => `${Math.min(s.hist.length + 1, s.total)} из ${s.total}`;
function ubHeadHtml(s) {
  const off = s.end || !s.hist.length || !s.net || s.busy || s.gone;
  return `<div class="ub-head"><span class="ub-ico">${UB_IC.broom}</span><b class="ub-t">Уборка списка</b>`
    + (s.end ? "" : `<span class="ub-cnt">${ubCount(s)}</span>`)
    + `<button type="button" class="ub-hb" data-ub-a="undo" title="Отменить последнее (Ctrl+Z)" aria-label="Отменить последнее"${off ? " disabled" : ""}>${UB_IC.undo}</button>`
    + `<button type="button" class="ub-hb x" data-ub-a="exit" title="Закрыть (Esc)" aria-label="Закрыть уборку">${UB_IC.x}</button></div>`;
}
function ubCardHtml(s, c) {
  const age = ubAge(c, data.day, s.lim);
  let cls = "ub-card top";
  if (s.back?.id === c.id) cls += ` back-${s.back.a}`;
  else if (s.rise) cls += " rise";
  if (s.errId === c.id) cls += ` err${s.shake ? " shake" : ""}`;
  if (age.level) cls += ` lv-${age.level}`;
  const lab = `${c.title}, ${age.text[0].toLowerCase()}${age.text.slice(1)}, ${ubCount(s)}`;
  const drag = !s.mv && !s.gone && s.net ? ` data-drag="card"` : "";
  const mid = (s.errId === c.id ? `<div class="ub-err" role="alert">Не получилось. Карточка вернулась.</div>` : "")
    + (!s.net ? `<div class="ub-net">Нет связи — уборка подождёт.</div>` : "")
    + (s.mv ? `<div class="ub-net">День выбирается в облачке</div>` : "");
  const tip = s.tip && !s.mv && s.net
    ? `<div class="ub-tip"><div class="ub-arrows"><span>← в корзину</span><span>оставить →</span></div><p>Тяните карточку влево — в корзину, вправо — оставить. Или кнопки снизу, или стрелки.</p>`
      + `<button type="button" class="ub-b main" data-ub-a="tip">Понятно</button></div>`
    : "";
  return `<div class="${cls}" tabindex="0" role="group" aria-roledescription="карточка" aria-label="${esc(lab)}" data-id="${c.id}"${drag}>`
    + `<div class="ub-stamp l">${UB_IC.trash}В корзину</div><div class="ub-stamp r">${UB_IC.keep}Оставить</div>`
    + `<div class="ub-title" title="${esc(c.title)}">${esc(c.title)}</div>${mid ? `<div class="ub-mid">${mid}</div>` : ""}`
    + `<div class="ub-age${age.level ? ` ${age.level}` : ""}">${esc(age.text)}</div>`
    + (s.gone === c.id ? `<div class="ub-gone">Эту уже изменили в другом месте</div>` : "") + tip + `</div>`;
}
function ubDeckHtml(s) {
  const q = s.q;
  return `<div class="ub-deck">${q[2] ? `<div class="ub-card b2" aria-hidden="true"></div>` : ""}${q[1] ? `<div class="ub-card b1" aria-hidden="true"></div>` : ""}`
    + `${q[0] ? ubCardHtml(s, q[0]) : ""}</div>${s.note ? `<p class="ub-quiet ub-note">${esc(s.note)}</p>` : ""}`;
}
function ubActsHtml(s) {
  const dis = !s.net || s.mv || s.gone ? " disabled" : "";
  return `<div class="ub-acts"><button type="button" class="ub-b del" data-ub-a="trash" title="В корзину (←)"${dis}>${UB_IC.trash}<span>В корзину</span></button>`
    + `<button type="button" class="ub-b main" data-ub-a="keep" title="Оставить (→)"${dis}><span>Оставить</span>${UB_IC.right}</button></div>`
    + `<div class="ub-acts2"><button type="button" class="ub-b" data-ub-a="move" title="Перенести (↓)"${dis}>${UB_IC.cal}<span>Перенести</span></button>`
    + `<button type="button" class="ub-b dn" data-ub-a="done" title="Сделано"${dis}>${UB_IC.tick}<span>Сделано</span></button></div>`;
}
/** Итог захода: только ненулевые строки; «Корзина» — если что-то ушло в корзину (открывает её в полной версии). Про опыт — ни слова. */
function ubSumHtml(s) {
  const e = s.end, c = e.c;
  const rows = [[UB_IC.trash, "В корзину", c.trash], [UB_IC.keep, "Оставлено", c.keep], [UB_IC.cal, "Перенесено", c.move], [UB_IC.tick, "Сделано", c.done]]
    .filter((r) => r[2]).map((r) => `<div>${r[0]}<span>${r[1]}</span><b>${r[2]}</b></div>`).join("");
  return `<div class="ub-sum"><h5>${e.early ? `Разобрано ${e.d} из ${e.n}` : `Разобрано ${e.d}`}</h5><div class="ub-rows">${rows}</div>`
    + (c.trash ? `<p class="ub-quiet">Хранится 14 дней. <button type="button" class="ub-lnk" data-ub-a="bin">Корзина</button></p>` : "")
    + (e.early && e.left ? `<p class="ub-quiet">Неразобранные (${e.left}) придут в следующий раз.</p>` : "")
    + `<div class="ub-acts">${!e.early && e.more ? `<button type="button" class="ub-b" data-ub-a="more">Ещё ${e.more}</button>` : ""}`
    + `<button type="button" class="ub-b main" data-ub-a="fin">Готово</button></div>`
    + (s.undoAll ? `<div class="ub-undoall"><button type="button" data-ub-a="undoall"${s.busy || !s.net ? " disabled" : ""}>↩ Вернуть всё</button></div>` : "")
    + `<div class="ub-timer"></div></div>`;
}
/** Перерисовать колоду. focus — фокус на верхнюю карточку (или «Готово» в итоге), иначе — только если он уже был в колоде. */
function ubDraw({ focus = false } = {}) {
  const box = $("#uborka");
  const view = box?.querySelector(".ub-view");
  const s = ub;
  if (!view) return;
  if (!s) { view.innerHTML = ""; return; }
  // Карточка улетает или её тянут: новая разметка вернула бы её на место или оторвала от мыши — нарисуем после (ubSettle, ubPointerUp).
  if (!s.end && (s.fly || ubDrag?.on)) { s.dirty = true; return; }
  s.dirty = false;
  const had = focus || box.contains(document.activeElement);
  s.net = online;
  box.classList.toggle("rm", ubRM());
  box.classList.toggle("ub-in", s.enter); // раздача — только на первой отрисовке колоды; любая перерисовка ставит её на место
  s.enter = false;
  const html = ubHeadHtml(s) + (s.end ? ubSumHtml(s) : `<div class="ub-bar"><i></i></div>${ubDeckHtml(s)}${ubActsHtml(s)}`);
  view.innerHTML = html;
  if (s.tip && html.includes('class="ub-tip"') && !ubStore().tipSeen) ubStorePut({ tipSeen: true }); // показали — больше не покажем
  s.back = null;
  s.rise = false;
  const bar = view.querySelector(".ub-bar i");
  if (bar) bar.style.width = `${Math.round((s.hist.length / Math.max(1, s.total)) * 100)}%`; // ширина — свойством: атрибуты стиля в разметке запрещает CSP
  const timer = view.querySelector(".ub-timer");
  if (timer && s.end) timer.style.animationDelay = `-${Date.now() - s.end.at}ms`; // перерисовка не начинает полоску заново
  const head = view.querySelector(".ub-head");
  if (head) draggable(head, (e) => e.target.closest("button")); // окно двигается за шапку, как за обычную
  if (!had) return;
  const f = ubTop() ?? view.querySelector(".ub-sum .ub-b.main") ?? box;
  try { f.focus({ preventScroll: true }); } catch {}
}
function ubLive(text) {
  const el = $("#uborka .ub-live");
  if (!el) return;
  el.textContent = "";
  setTimeout(() => { el.textContent = text; }, 60);
}
function ubTipSeen() {
  if (!ubStore().tipSeen) ubStorePut({ tipSeen: true });
  if (ub) ub.tip = false;
  $("#uborka .ub-tip")?.remove();
}
function ubNod() {
  const f = $("#face");
  if (!f || ubRM()) return;
  f.classList.remove("ub-nod");
  void f.offsetWidth;
  f.classList.add("ub-nod");
  setTimeout(() => f.classList.remove("ub-nod"), UB_NOD_MS);
}

// --- действия ---
function ubAct(a, opt = null) {
  const s = ub;
  if (!s || s.end || s.gone || !online || s.exitPend) return;
  if (s.busy) { if (!s.pend) s.pend = a; return; }
  if (!s.q.length) return;
  if (a === "move" && !opt) return ubMove();
  if (s.mv && !opt) return;
  const c = s.q[0];
  s.busy = true;
  s.fly = c.id;
  s.errId = 0;
  s.mv = 0;
  s.note = "";
  ubTipSeen();
  const fly = new Promise((res) => ubFlyOut(ubTop(), a, res));
  const req = maid.api("POST", `/api/tasks/${c.id}`, ubBody(a, opt)).then((r) => ({ ok: true, r }), (e) => ({ ok: false, e }));
  return Promise.all([fly, req]).then(([, x]) => ubSettle(s, c, a, x, opt));
}
function ubSettle(s, c, a, x, opt) {
  if (x.ok) {
    if (a === "done") { xpGain(null, "task"); xpSent(); } // опыт как у галочки, молча: искры и строки про опыт нет
    maid.changed?.();
    load();
  }
  if (ub !== s) return ubLostErr(x); // закрыли (свернули, уснула), пока запрос был в пути: записанное остаётся, колоды уже нет
  s.busy = false;
  s.fly = 0;
  if (x.ok) {
    s.q.shift();
    s.hist.push({ id: c.id, a, prev: c.due_date ?? null, to: opt?.day ?? null, card: c });
    s.rise = true;
    if (a === "done") popTone(3);
    else if (a === "move") popTone(2);
    else popTone(-5, { vol: 0.2, soft: true });
    ubNod();
    const word = { trash: "в корзине", keep: "остаётся в списке", done: "сделана", move: `перенесена на ${opt ? moveWord(opt.day) : ""}` }[a];
    ubLive(`«${c.title}» ${word}. Отменить — Ctrl+Z.`);
  } else if (ubStale(x.e)) {
    // Задачу уже поменяли в другом месте: карточка тихо уходит, в итог не идёт, «из N» меньше. Без «ой».
    s.q.shift();
    s.total = Math.max(s.hist.length + s.q.length, s.total - 1);
    s.rise = true;
    ubLive("Эту задачу уже изменили в другом месте.");
    load();
  } else {
    play("oops");
    s.errId = c.id;
    s.shake = !ubRM();
    s.pend = null; // отложенное нажатие было про следующую карточку, а вернулась эта
    s.exitPend = null; // и выход: ошибку надо увидеть на карточке, Esc можно нажать ещё раз
  }
  ubDraw({ focus: true });
  s.shake = false;
  if (!s.q.length) { s.exitPend = null; return ubEndRound(s); } // колода кончилась — итог и так встаёт
  ubRunPend(s);
}
function ubRunPend(s) {
  if (ub !== s || s.busy) return;
  if (s.exitPend) {
    const how = s.exitPend;
    s.exitPend = null;
    s.pend = null;
    return ubExit(how);
  }
  if (!s.pend) return;
  const p = s.pend;
  s.pend = null;
  if (p === "move") ubMove();
  else ubAct(p);
}
/** «Перенести»: общая форма дня в облачке (решение 46). Пока она открыта, жест и стрелки выключены; закрыли не кнопкой — ubTick. */
function ubMove() {
  const s = ub;
  if (!s || s.end || s.gone || !online || !s.q.length || s.exitPend) return;
  if (s.busy) { if (!s.pend) s.pend = "move"; return; }
  const c = s.q[0];
  s.mv = c.id;
  ubTipSeen();
  ubDraw();
  // from — где задача лежит сейчас: без срока — ни один день (перенос на сегодня — тоже перенос).
  moveAsk({
    title: c.title, label: "Перенос", from: c.due_date ?? "", day: data.day, mood: null,
    back: () => {
      hideBubble();
      if (ub !== s) return;
      s.mv = 0;
      ubDraw({ focus: true });
    },
    go: (day) => {
      hideBubble();
      if (ub !== s || s.q[0]?.id !== c.id) return;
      s.mv = 0;
      ubAct("move", { day });
    },
  });
}
/** «↩»: отменить последнее. Перенос отменяется, только если срок всё ещё тот, что поставили (иначе — «уже вернули»). */
async function ubUndoOne(h) {
  if (h.a === "move") {
    const due = () => (data?.tasks ?? []).find((t) => t.id === h.id)?.due_date;
    if (due() !== h.to) await load();
    if (due() !== h.to) throw Object.assign(new Error("задачу уже изменили в другом месте"), { status: 409 });
  }
  return maid.api("POST", `/api/tasks/${h.id}`, ubUndoBody(h));
}
async function ubUndo() {
  const s = ub;
  if (!s || s.end || s.busy || s.gone || !online || !s.hist.length || s.exitPend) return;
  if (s.mv) { hideBubble(); s.mv = 0; }
  const h = s.hist[s.hist.length - 1];
  s.busy = true;
  s.errId = 0;
  s.note = "";
  ubDraw();
  let ok = false, err = null;
  try {
    await ubUndoOne(h);
    ok = true;
  } catch (e) {
    err = e;
  }
  if (ok) {
    if (h.a === "done") { xpTake("task"); xpSent(); }
    maid.changed?.();
    load();
  }
  if (ub !== s) return ubLostErr(ok ? { ok } : { ok, e: err });
  s.busy = false;
  if (ok) {
    s.hist.pop();
    s.q.unshift(h.card);
    s.back = { id: h.id, a: h.a };
    s.hold[h.id] = Date.now() + UB_HOLD_MS;
    popTone(1);
    ubLive(`Отменено: «${h.card.title}» снова в стопке.`);
  } else if (ubStale(err)) {
    s.hist.pop();
    s.total = Math.max(s.hist.length + s.q.length, s.total - 1);
    // 404 — задачу удалили навсегда; 409 — её уже вернули, закрыли или поменяли в другом месте (что именно — неизвестно).
    s.note = err?.status === 404 || /нет задачи/.test(errText(err)) ? "Этой задачи уже нет" : "Эту задачу уже изменили в другом месте";
    ubLive(s.note);
  } else {
    play("oops");
    s.note = "Не получилось отменить.";
  }
  ubDraw({ focus: true });
  ubRunPend(s);
  if (ub === s && s.resync) ubSync(); // сверка пропускала карточки, пока шла отмена
}

// --- итог и закрытие ---
/** Ответ пришёл, когда колоды уже нет: ошибку связи всё равно сказать — иначе человек думает, что записано. */
function ubLostErr(x) {
  if (x.ok || ubStale(x.e)) return;
  play("oops");
  say(errText(x.e), { kind: "error", ms: 6000 });
}
function ubEndRound(s) {
  if (ub !== s) return;
  if (s.hist.length) ubFinish(false);
  else ubClose(s.carry ? "x" : "quiet");
}
/** Заход кончился (early — ✕ или Esc посреди колоды): итог. Ничего не разобрали — закрыть молча. */
function ubFinish(early) {
  const s = ub;
  if (!s || s.end) return;
  if (s.mv) { hideBubble(); s.mv = 0; }
  if (!s.hist.length) return ubClose(s.carry ? "x" : "quiet");
  s.end = { early, c: ubCounts(s.hist), d: s.hist.length, n: s.total, left: s.q.length, more: 0, at: Date.now() };
  s.undoAll = true;
  s.timers.push(setTimeout(() => { if (ub === s && s.end && s.undoAll) { s.undoAll = false; ubDraw(); } }, UB_UNDO_ALL_MS));
  s.timers.push(setTimeout(() => { if (ub === s && s.end) ubExit("auto"); }, UB_AUTO_MS));
  ubDraw({ focus: true });
  // «Ещё N» — по свежему /api/today.stale_n (сервер уже не считает разобранное).
  if (!early) Promise.resolve(load()).then(() => { if (ub === s && s.end) { s.end.more = data?.stale_n ?? 0; ubDraw(); } }, () => {});
}
/** «↩ Вернуть всё» (5 с после итога): весь заход назад теми же POST с if_status, в обратном порядке; реплики нет. */
async function ubUndoAll() {
  const s = ub;
  if (!s || !s.end || !s.undoAll || s.busy || !online) return;
  s.busy = true;
  ubDraw();
  let fail = null;
  for (const h of [...s.hist].reverse()) {
    try {
      await ubUndoOne(h);
      if (h.a === "done") xpTake("task");
    } catch (e) {
      if (!ubStale(e)) fail = e;
    }
  }
  xpSent();
  maid.changed?.();
  load();
  if (ub === s) {
    s.hist = [];
    s.carry = null;
    ubClose("undoall");
  }
  if (fail) { play("oops"); say(errText(fail), { kind: "error", ms: 6000 }); }
}
/** «Ещё N»: следующий заход, счёт этого переходит в него (реплика одна — в самом конце). */
function ubMore() {
  const s = ub;
  if (!s?.end) return;
  const carry = ubCounts(s.hist, s.carry);
  const foldBack = s.foldBack;
  ubClose("more");
  void ubStart("more", carry, foldBack);
}
/** Выход ✕, Esc, «Готово» или сам через 12 с (how — как у ubClose). Запрос в пути — ждём ответа (ubRunPend): итог и реплика
 *  должны считать всё, что сервер подтвердил, а ошибка — дойти до человека. Посреди колоды — итог, в итоге — закрыть. */
function ubExit(how) {
  const s = ub;
  if (!s) return;
  if (s.busy) { s.exitPend = how; return; }
  if (s.end) ubClose(how);
  else ubFinish(true);
}
/** Закрыть. how: done («Готово»), x (✕ или Esc), auto (12 с) — с одной репликой; quiet, fold (свернули, уснула), undoall, more — молча. */
function ubClose(how = "quiet") {
  const s = ub;
  if (!s) return;
  ub = null;
  for (const t of s.timers) clearTimeout(t);
  if (s.mv) hideBubble();
  ubDrag = null;
  const box = $("#uborka");
  if (box?.contains(document.activeElement)) document.activeElement.blur();
  const view = box?.querySelector(".ub-view");
  if (view) view.innerHTML = "";
  box?.classList.remove("ub-in");
  $("#w").classList.remove("ub-on");
  rinaHush = false;
  maid.focusInput(false);
  render();
  if (how === "more") return;
  const foldBack = s.foldBack && how !== "fold";
  ubBackIn(how, foldBack);
  if (how === "done" || how === "x" || how === "auto") return ubSayEnd(s, foldBack);
  if (foldBack && !collapsed) foldAnimated(true);
}
/** Выход: колода уходит сразу (без полуживого состояния), список возвращается снизу. Не при свёртке (движение даёт fold.js) и не
 *  при «меньше движения». */
function ubBackIn(how, foldBack) {
  if (how === "fold" || foldBack || collapsed || ubRM()) return;
  const w = $("#w");
  clearTimeout(ubBackT);
  w.classList.remove("ub-back");
  void w.offsetWidth; // новый класс — анимация с начала, даже если прошлый выход ещё шёл
  w.classList.add("ub-back");
  ubBackT = setTimeout(() => w.classList.remove("ub-back"), UB_BACK_MS);
}
function ubSayEnd(s, foldBack) {
  const said = ubLine(s);
  const sayIt = () => { if (said && !ub) say(said.t, { mood: said.m, ms: 6000, stay: collapsed }); };
  // Развернули ради уборки: свернуть обратно, свёртка прячет облачко (fold.js foldAnimated) — реплика после неё.
  if (foldBack && !collapsed) {
    foldAnimated(true);
    if (said) setTimeout(sayIt, 1150);
    return;
  }
  sayIt();
}

// --- сверка с другими копиями ---
/** Данные виджета сменились: карточки, которые отметили, удалили, перенесли или оставили в другом месте, уходят. Верхняя гаснет
 *  с подписью на UB_GONE_MS, нижние — тихо; «из N» меньше; в итог не идут. Карточка в пути и только что возвращённая («↩», hold)
 *  не сверяются. Новые задачи в колоду не попадают. */
function ubSync() {
  const s = ub;
  if (!s || s.end || !data) return;
  const now = Date.now();
  const have = new Map((data.tasks ?? []).map((t) => [t.id, t]));
  const changed = (c) => {
    const t = have.get(c.id);
    if (!t) return true;
    if ((t.due_date ?? null) !== (c.due_date ?? null)) return true;
    const k = Date.parse(t.kept_at ?? "");
    return Number.isFinite(k) && now - k < UB_KEEP_DAYS * UB_DAY_MS;
  };
  let top = false, drop = 0, skip = false;
  s.q = s.q.filter((c, i) => {
    // Улетающую, гаснущую и только что возвращённую не сверяем, но помним: сверить ещё раз, когда окно кончится (ubTick).
    if (s.fly === c.id || s.gone === c.id || s.hold[c.id] > now) { skip = true; return true; }
    if (!changed(c)) return true;
    if (i === 0) return (top = true);
    drop++;
    return false;
  });
  s.resync = skip;
  s.total = Math.max(s.hist.length + s.q.length, s.total - drop);
  if (top) return ubGoneTop(s);
  if (drop) ubDraw();
}
function ubGoneTop(s) {
  const c = s.q[0];
  s.gone = c.id;
  if (s.mv) { hideBubble(); s.mv = 0; }
  ubDraw();
  setTimeout(() => {
    if (ub !== s || s.gone !== c.id) return;
    s.gone = 0;
    s.q = s.q.filter((x) => x.id !== c.id); // по id: пока гасла, «↩» могла положить сверху другую
    s.total = Math.max(s.hist.length + s.q.length, s.total - 1);
    s.rise = true;
    if (!s.q.length) return ubEndRound(s);
    ubDraw({ focus: true });
    ubRunPend(s);
  }, UB_GONE_MS);
}
function ubTick() {
  const s = ub;
  if (!s || !data) return;
  // Облачко выбора дня закрыли не кнопкой (✕, щелчок мимо) — карточка снова живая.
  if (s.mv && $("#bubble").classList.contains("hidden")) { s.mv = 0; ubDraw(); }
  if (s.net !== online || s.day !== data.day) { s.day = data.day; ubDraw(); } // связь, полночь (строка возраста — на новый день)
  if (lastJson === s.seenJson && daySyncSeen === s.seenV) {
    if (s.resync && !s.busy && !s.gone) ubSync(); // кончилось окно, в котором карточку пропускали
    return;
  }
  s.seenJson = lastJson;
  s.seenV = daySyncSeen;
  ubSync();
}

// --- предложение Рины ---
function ubOfferTick(now = new Date()) {
  if (!data) return false;
  const busy = !online || napping || touring || collapsed || Boolean(lp) || Boolean(ub) || ubOpening || rinaHush
    || !$("#bubble").classList.contains("hidden") || groupItems("alarm").length > 0;
  let modeDay = null;
  try { modeDay = localStorage.getItem(UB_MODE_KEY); } catch {}
  if (!ubOfferOk({ n: data.stale_n ?? 0, hour: now.getHours(), now: now.getTime(), day: data.day, busy, modeDay, store: ubStore() })) return false;
  if (!ubListBig(data)) return false; // список короткий — уборку не предлагаем (UB_LIST_MIN)
  const n = data.stale_n;
  say(line("uborkaOffer", { n: `${n} ${plural(n, "давняя задача", "давние задачи", "давних задач")}` }), {
    label: "Уборка", ms: 0, buttons: [
      { text: "Давай", run: () => ubOpen("offer") },
      { text: "Позже", run: () => { ubStorePut({ offerAt: 0, laterUntil: ubTomorrowNoon(Date.now()) }); } },
      { text: "Не надо", less: true, run: () => { ubStorePut({ nopeUntil: Date.now() + UB_NOPE_DAYS * UB_DAY_MS }); } },
    ],
  });
  if ($("#bubble").classList.contains("hidden")) return false; // промолчала (уснула, экскурсия) — спросит позже
  ubStorePut({ offerAt: now.getTime() });
  try { localStorage.setItem(UB_MODE_KEY, data.day); } catch {}
  return true;
}

// --- жест (pointer events): тянуть верхнюю карточку ---
function ubDown(e) {
  if (e.button !== 0 || !ub) return;
  ubCancelIn();
  const el = e.target.closest("[data-drag]");
  if (!el || e.target.closest("button")) return;
  const s = ub;
  if (s.end || s.busy || s.gone || s.mv || !online || !s.q.length) return;
  ubDrag = { el, x0: e.clientX, y0: e.clientY, dx: 0, dy: 0, on: false, pts: [], w: el.offsetWidth || 296, pid: e.pointerId };
}
function ubPointerMove(e) {
  const d = ubDrag;
  if (!d) return;
  const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
  if (!d.on) {
    if (Math.abs(dx) < UB_SLOP && Math.abs(dy) < UB_SLOP) return;
    d.on = true;
    d.el.classList.add("dragging");
    try { d.el.setPointerCapture(d.pid); } catch {}
    ubTipSeen();
  }
  e.preventDefault?.();
  d.dx = dx;
  d.dy = dy;
  d.pts.push([e.timeStamp, dx]);
  if (d.pts.length > 6) d.pts.shift();
  ubPaint(d);
}
function ubPaint(d) {
  const el = d.el, p = Math.min(1, Math.abs(d.dx) / (d.w * 0.35));
  el.style.transition = "none";
  el.style.transform = `translate(${d.dx}px,${d.dy * 0.15}px) rotate(${ubTilt(d.dx)}deg)`;
  const l = el.querySelector(".ub-stamp.l"), r = el.querySelector(".ub-stamp.r");
  if (l) l.style.opacity = d.dx < 0 ? p : 0;
  if (r) r.style.opacity = d.dx > 0 ? p : 0;
  const b1 = el.parentNode?.querySelector(".b1");
  if (b1 && !ubRM()) { b1.style.transform = `translateY(${11 - 11 * p}px) scale(${0.955 + 0.045 * p})`; b1.style.opacity = 0.7 + 0.3 * p; }
}
function ubPointerUp(cancel) {
  const d = ubDrag;
  ubDrag = null;
  if (!d?.on) return;
  const dir = cancel ? 0 : ubFling(d);
  const s = ub;
  if (dir && s) {
    s.flyDy = d.dy;
    ubAct(dir < 0 ? "trash" : "keep");
  } else ubSpring(d.el);
  if (s && ub === s && s.dirty && !s.fly) ubDraw(); // пока тянули, сверка что-то поменяла
}
function ubSpring(el) {
  if (!el) return;
  el.classList.remove("dragging");
  el.style.transition = ubRM() ? "none" : "transform .3s cubic-bezier(.3,1.3,.5,1)";
  el.style.transform = "";
  for (const st of el.querySelectorAll(".ub-stamp")) st.style.opacity = "";
  const b1 = el.parentNode?.querySelector(".b1");
  if (b1) { b1.style.transform = ""; b1.style.opacity = ""; }
}
function ubFlyOut(el, a, cb) {
  if (!el || ubRM()) return cb();
  el.classList.remove("dragging");
  const dy = (ub?.flyDy ?? 0) * 0.15;
  if (ub) ub.flyDy = 0;
  const tr = { trash: `translate(-470px,${40 + dy}px) rotate(-22deg)`, keep: `translate(470px,${40 + dy}px) rotate(22deg)`, done: "scale(.86)", move: "translateY(90px) scale(.96)" }[a];
  if (a === "done") el.classList.add("doneflash");
  const st = el.querySelector(`.ub-stamp.${a === "trash" ? "l" : "r"}`);
  if (st && (a === "trash" || a === "keep")) st.style.opacity = "1";
  el.style.transition = "transform .28s cubic-bezier(.4,0,.9,.6), opacity .28s";
  void el.offsetWidth;
  el.style.transform = tr;
  el.style.opacity = a === "trash" || a === "keep" ? ".25" : "0";
  setTimeout(cb, UB_FLY_MS);
}

// --- щелчки и клавиши ---
function ubClick(e) {
  const b = e.target.closest("[data-ub-a]");
  const s = ub;
  if (!b || b.disabled || !s) return;
  e.stopPropagation();
  ubCancelIn();
  const a = b.dataset.ubA;
  if (a === "trash" || a === "keep" || a === "done") return ubAct(a);
  if (a === "move") return ubMove();
  if (a === "undo") return ubUndo();
  if (a === "exit") return ubExit("x");
  if (a === "tip") { ubTipSeen(); return ubDraw({ focus: true }); }
  if (a === "bin") return maid.openSection("/trash");
  if (a === "more") return ubMore();
  if (a === "fin") return ubExit("done");
  if (a === "undoall") return ubUndoAll();
}
function ubKey(e) {
  const s = ub;
  if (!s) return;
  e.stopPropagation(); // Esc и стрелки ловят и запись голоса, и другие обработчики окна
  ubCancelIn();
  const k = e.key;
  if (k === "Escape") {
    e.preventDefault();
    if (s.mv) { hideBubble(); s.mv = 0; return ubDraw({ focus: true }); }
    return ubExit("x");
  }
  if (s.end) return;
  if (((e.ctrlKey || e.metaKey) && e.code === "KeyZ") || k === "Backspace") { e.preventDefault(); return ubUndo(); }
  if (s.mv) return;
  const a = k === "ArrowLeft" ? "trash" : k === "ArrowRight" ? "keep" : k === "ArrowDown" ? "move" : null;
  if (!a) return;
  e.preventDefault();
  return a === "move" ? ubMove() : ubAct(a);
}

const ubBox = $("#uborka");
if (ubBox) {
  ubBox.innerHTML = `<div class="ub-view"></div><div class="ub-live" role="status" aria-live="polite"></div>`;
  ubBox.addEventListener("click", ubClick);
  ubBox.addEventListener("keydown", ubKey);
  ubBox.addEventListener("pointerdown", ubDown);
  // Окно «сквозное»: щелчок по колоде — окну нужна клавиатура (стрелки, Esc), как у строки поправки и времени сна.
  ubBox.addEventListener("mousedown", () => { if (ub) maid.focusInput(true); });
  // Фокус ушёл из колоды (в другую программу, мимо) — окно снова пропускает щелчки, как amend.js и sleepask.js.
  ubBox.addEventListener("focusout", (e) => { if (!ubBox.contains(e.relatedTarget) && !grabbed) maid.focusInput(false); });
}
document.addEventListener("pointermove", ubPointerMove);
document.addEventListener("pointerup", () => ubPointerUp(false));
document.addEventListener("pointercancel", () => ubPointerUp(true));
setInterval(ubTick, 1000);
setInterval(() => { try { ubOfferTick(); } catch {} }, 60_000);
