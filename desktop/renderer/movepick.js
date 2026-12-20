// Перенос в облачке — одна форма у всех облачков (01.12.2026, решение 46 в docs/ДИЗАЙН.md): погода, хвосты, «Пока вас не было».
// Метка вида, «Куда перенести «…»?», семь дней (сегодня и DAYS_AHEAD вперёд, в скобках — сколько планов) и значок календаря —
// месяц целиком, любой день (листается ‹ ›, «← Неделя» — назад к семи дням). Под днями — выбранный день словами и, у плана,
// поле времени (у задачи времени нет). Кнопки «Перенести» (главная) и «← Назад» (если есть куда). Выбор не переносит сразу:
// переносит «Перенести». По умолчанию выбран: у плана — завтра, у просроченной задачи — сегодня (решает тот, кто зовёт).
// После переноса — «Перенесла «…» на завтра, в 10:30.» и «↩ Отменить».

const MV_MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
const MV_WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const MV_CAL = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5.5" width="16" height="14.5" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/></svg>`;

/** Выбор дня (и времени у плана) в облачке. o: { title, label, from — день, где лежит сейчас, day — выбранный сначала,
 *  time — время плана (строка; undefined — задача, поля нет), go(day, time) — перенести, back() — «← Назад» (нет — без кнопки),
 *  mood — поза Рины, stay — оставить виджет свёрнутым }. */
function moveAsk(o) {
  const st = { o, day: o.day, view: o.day > dayAfter(data.day, DAYS_AHEAD) ? "month" : "week", month: o.day.slice(0, 7) };
  say(`Куда перенести «${o.title}»?`, { ms: 0, label: o.label, mood: o.mood ?? null, stay: o.stay, buttons: [
    { text: "Перенести", keep: true, run: () => moveSave(st) },
    ...(o.back ? [{ text: "← Назад", keep: true, run: o.back }] : []),
  ] });
  moveDraw(st);
  return st;
}

// Выбранный день словами: «Завтра, 2 декабря, Ср».
function moveWhen(day) {
  const h = humanDay(day);
  return day === data.day ? `Сегодня, ${h}` : day === dayAfter(data.day, 1) ? `Завтра, ${h}` : h;
}
// В ответе после переноса: «на завтра», «на 5 декабря, Сб».
const moveWord = (day) => (day === data.day ? "сегодня" : day === dayAfter(data.day, 1) ? "завтра" : humanDay(day));

function moveDraw(st) {
  const box = $("#bubbleCards");
  const typed = box.querySelector(".mv-time")?.value; // перерисовка (другой день, месяц) не теряет набранное время
  const time = typed ?? st.o.time;
  const at = `<div class="mv-at"><span class="mv-when">${esc(moveWhen(st.day))}</span>`
    + `${st.o.time !== undefined ? `<input type="time" class="mv-time" value="${esc(time ?? "")}" aria-label="Во сколько" title="Во сколько">` : ""}</div>`;
  box.innerHTML = `<div class="mv"><div class="mv-picker"></div>${at}</div>`;
  moveCalendar(box.querySelector(".mv-picker"), st, () => moveDraw(st));
  const inp = box.querySelector(".mv-time");
  if (inp) inp.onkeydown = (ev) => { if (ev.key === "Enter") { ev.preventDefault(); moveSave(st); } };
}

// Один выбор дня для переноса в облачке и в его меню. Поле времени в меню при смене дня остаётся на месте.
function moveCalendar(box, st, redraw, onPick = redraw) {
  const wknd = (d) => { const w = new Date(`${d}T12:00:00Z`).getUTCDay(); return w === 0 || w === 6; };
  let head;
  if (st.view === "week") {
    const days = Array.from({ length: DAYS_AHEAD + 1 }, (_, i) => dayAfter(data.day, i));
    const far = st.day && !days.includes(st.day);
    head = `<div class="mv-week">${days.map((d) => {
      const x = new Date(`${d}T12:00:00Z`);
      const n = plansOf(d).length;
      return `<button type="button" class="mv-day${d === data.day ? " today" : ""}${wknd(d) ? " off" : ""}${d === st.day ? " on" : ""}" data-day="${d}" title="${esc(humanDay(d))}${n ? ` · планов: ${n}` : ""}">`
        + `<b>${x.getUTCDate()}</b>${esc(x.toLocaleDateString("ru-RU", { weekday: "short", timeZone: "UTC" }))}<span>${n ? `(${n})` : ""}</span></button>`;
    }).join("")}<button type="button" class="mv-calbtn${far ? " on" : ""}" data-mv="month" title="Другая дата — календарь" aria-label="Другая дата">${MV_CAL}</button></div>`;
  } else {
    const [y, m] = st.month.split("-").map(Number);
    const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // неделя с понедельника
    const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const cells = Array.from({ length: lead }, () => `<i></i>`);
    for (let i = 1; i <= count; i++) {
      const d = `${st.month}-${String(i).padStart(2, "0")}`;
      const n = plansOf(d).length;
      cells.push(`<button type="button" class="mv-d${d === data.day ? " today" : ""}${wknd(d) ? " off" : ""}${d === st.day ? " on" : ""}${n ? " has" : ""}" data-day="${d}"`
        + `${d < data.day ? " disabled" : ""} title="${esc(humanDay(d))}${n ? ` · планов: ${n}` : ""}">${i}</button>`);
    }
    const first = st.month <= data.day.slice(0, 7);
    head = `<div class="mv-month"><div class="mv-mhead"><button type="button" class="mv-wk" data-mv="week">← Неделя</button>`
      + `<b>${MV_MONTHS[m - 1]} ${y}</b><button type="button" data-mv="prev"${first ? " disabled" : ""} aria-label="Прошлый месяц">‹</button>`
      + `<button type="button" data-mv="next" aria-label="Следующий месяц">›</button></div>`
      + `<div class="mv-grid">${MV_WD.map((w, i) => `<span class="mv-wd${i > 4 ? " off" : ""}">${w}</span>`).join("")}${cells.join("")}</div></div>`;
  }
  box.innerHTML = head;
  box.querySelectorAll("[data-day]").forEach((b) => {
    b.onclick = (ev) => {
      ev.stopPropagation();
      popTone(1);
      st.day = b.dataset.day;
      onPick();
    };
  });
  box.querySelectorAll("[data-mv]").forEach((b) => {
    b.onclick = (ev) => {
      ev.stopPropagation();
      const k = b.dataset.mv;
      if (k === "week") st.view = "week";
      if (k === "month") { st.view = "month"; st.month = (st.day || data.day).slice(0, 7); }
      if (k === "prev" || k === "next") {
        const [y, m] = st.month.split("-").map(Number);
        const x = new Date(Date.UTC(y, m - 1 + (k === "next" ? 1 : -1), 1));
        st.month = x.toISOString().slice(0, 7);
      }
      redraw();
    };
  });
}

// Не то — поле (или выбранный день) вздрагивает красным, облачко остаётся.
function moveNo(el) {
  if (!el) return;
  el.classList.remove("bad");
  void el.offsetWidth;
  el.classList.add("bad");
}

function moveSave(st) {
  const inp = $("#bubbleCards .mv-time");
  const time = st.o.time === undefined ? undefined : inp?.value ?? "";
  if (st.o.time !== undefined && !/^\d{2}:\d{2}$/.test(time)) { moveNo(inp); inp?.focus(); return; }
  if (st.day === st.o.from && time === st.o.time) return moveNo($("#bubbleCards .mv-when")); // ничего не поменяли
  return st.o.go(st.day, time);
}

/** Перенести план: POST /api/events/:id {date, time, end_time} — конец сдвигается вместе с началом (длительность та же).
 *  after() — после удачного переноса (реакция Рины). Ошибка — облачко ошибки с «Повторить». */
async function planMoveTo(e, day, time, after) {
  const was = minutesOf(e.time), end0 = minutesOf(e.end_time);
  const len = was !== null && was !== undefined && end0 > was ? end0 - was : 0;
  const end = len && minutesOf(time) + len < 24 * 60 ? hhmm(minutesOf(time) + len) : null;
  let r;
  try {
    r = await maid.api("POST", `/api/events/${e.id}`, { date: day, time, ...(end ? { end_time: end } : {}) });
  } catch (err) {
    play("oops");
    return say(errText(err), { kind: "error", retry: () => planMoveTo(e, day, time, after), ms: 6000 });
  }
  hideBubble();
  after?.();
  say(`Перенесла «${e.title}» на ${moveWord(day)}, в ${time}.`, { ms: 10000, buttons: r?.undo ? [{ text: "↩ Отменить", run: () => planMoveBack(e, r.undo) }] : [] });
  maid.changed();
  load();
}
async function planMoveBack(e, undo) {
  try {
    await maid.api("POST", "/api/undo", { messageId: undo });
    const from = e.date_iso ?? data.day;
    say(`Вернула «${e.title}»: ${moveWord(from)}${e.time ? `, ${e.time}` : ""}.`, { ms: 5000 });
  } catch (err) {
    play("oops");
    say(errText(err), { kind: "error", retry: () => planMoveBack(e, undo), ms: 6000 });
  }
  maid.changed();
  load();
}
