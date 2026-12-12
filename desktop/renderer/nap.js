// Сон горничной (К-03, вынесено из widget.js как есть): засыпает, когда человека нет за ПК; отбой и подъём; «Пока вас не
// было»; вопрос Рины о вас и её занятия, пока ничего не происходит. Грузится перед widget.js.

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
  ubOnFold(true); // уснула — уборка списка закрывается молча, разобранное остаётся (uborka.js)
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
  const habits = news.filter((n) => (n.buttons ?? []).some((x) => /^(?:habit|hgroup):/.test(x.data ?? ""))); // и письма групп привычек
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
  // Изредка, пока ничего не происходит, — занимается своим: чай (утром чаще), веер, уборка, поклон. Всё это — молча: событий нет.
  // Шансы, позы и секунды — из набора Рины (bg_*; утром до 11 ч поза — по bg_chores_morning, бросок — тот же bg_chores).
  else if (state === "idle" && online && Date.now() > moodUntil && $("#bubble").classList.contains("hidden") && rinaRoll("bg_chores")) {
    if (new Date().getHours() < 11 && rinaOn("bg_chores_morning")) {
      // Дополнительный бросок только для уже выбранного чая. Не выпала сцена — оставляем исходный выбор.
      const pose = rinaPick("bg_chores_morning");
      if (pose === "tea" && rinaRoll("bg_polish")) reactEv("bg_polish");
      else reactEv("bg_chores_morning", { pose });
    } else reactEv("bg_chores");
  }
  // День идёт хорошо — радуется чаще, сама по себе.
  else if (state === "idle" && online && dayMood === "good" && Date.now() > moodUntil && $("#bubble").classList.contains("hidden") && rinaRoll("bg_good_day"))
    reactEv("bg_good_day");
  // Не задался — изредка вздыхает.
  else if (state === "idle" && online && dayMood === "bad" && Date.now() > moodUntil && rinaRoll("bg_bad_day")) reactEv("bg_bad_day");
}, 30_000);
