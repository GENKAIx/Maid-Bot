// Свёрнутая карточка виджета (К-03, вынесено из widget.js как есть): ближайший план, вторая строка (miniSubLines,
// fitMiniSub), утро/вечер/завтра (miniPeriod, miniTomorrow), оценка дня звёздами, кольцо (miniRing), сборка — renderMini.
// Подгонка второй строки после загрузки шрифта оставлена в widget.js, чтобы её then срабатывал, как прежде,
// после всего widget.js. Грузится перед widget.js.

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

