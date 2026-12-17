// Оповещения у горничной: непрочитанное собрано в значки в ряд над левым краем панели (assets/inbox, эмодзи Noto).
//   ⏰ alarm — напоминания о планах, вопросы про привычки и просроченные задачи (хвосты);
//   ⚠ warn  — важное: замечание про игры, наблюдения («сбежавшие задачи», закономерность), сбои разбора;
//   🎂 date  — дни рождения и другие важные даты;
//   💌 mail  — письма: утро, «что завтра», итог дня, предупреждения о погоде;
//   ⚙ update — вышла новая версия программы (не письмо: состояние обновления присылает главный процесс, updates.js).
// ⏰ с 07.12.2026 (решение 80) открывает панель дел слева «Вчера · Сегодня» (alarmside.js); список в облачке ниже — запасной путь.
// Значка нет, пока в разделе пусто; больше одного — число на значке. Щелчок: одно оповещение — горничная говорит его с
// кнопками; несколько — список в облачке, щелчок по строке открывает её. У писем иначе: сразу последнее письмо, «ещё N не
// прочитано» и кнопка «Прочитать все письма» — она открывает «Историю» в полной версии и гасит значок.
// Игровое предупреждение прочитано и при ручном открытии из ⚠. Общие правила — кнопка, ✕ или наведение на облачко без кнопок.
// Письма хранятся здесь же (localStorage) и переживают перезапуск; хвосты берутся из данных дня. Грузится до widget.js.
// Напоминания (24.11.2026): у каждого свой день (вопрос про привычку — день из кнопки, план — день начала). В списке —
// вкладки [Вчера N] [Сегодня N] на месте заголовка (один день — одна вкладка); старше вчерашнего гаснет само. Внизу слева
// «Прочитать все» — гасит открытую вкладку; маленькое облачко над списком «Прочитано: N · ↩ Вернуть» — 5 с. ✕ на строке при
// наведении (на месте времени) — прочитано, ничего не отмечая.
// Напоминания об одном плане («📅 Сегодня», «⏰ Через 1 ч», «⏰ Пора») склеиваются: остаётся последнее.

// ⏰ — панель дел слева (решение 80, alarmside.js): крючки ставит alarmside.js (грузится последним). ibAlarmOpen — открыть или
// закрыть её (false — нельзя, например при выключенных часах планов, тогда список в облачке), ibAlarmOn — открыта ли она.
let ibAlarmOpen = null;
// Представление письма подключает notices.js после загрузки ящика.
let ibOpenPlan = null;
let ibOpenDetails = null;
let ibAlarmOn = () => false;
let ibAlarmAdded = null; // новое письмо без изменения данных дня тоже должно попасть в открытую панель

const INBOX_KEY = "maid.inbox";
const INBOX_MAX = 20;
const IB_GROUPS = [
  { id: "alarm", title: "Напоминания" },
  { id: "warn", title: "Важное" },
  { id: "date", title: "Важные даты" },
  { id: "mail", title: "Письма" },
  { id: "update", title: "Обновление" },
];
// Вид письма с сервера (server/src/notices.ts, NOTICE_KINDS) → раздел.
const IB_KIND = { plan: "alarm", habit: "alarm", game: "warn", note: "warn", other: "warn", date: "date", morning: "mail", tomorrow: "mail", evening: "mail", weather: "mail" };

let inbox = [];
try {
  inbox = JSON.parse(localStorage.getItem(INBOX_KEY) || "[]");
} catch {
  inbox = [];
}

const IB_HIDDEN_KEY = "maid.tailsHidden"; // хвосты, закрытые ✕, «Прочитать все» в списке или в панели дел (alarmside.js): «id:срок» — до смены срока
const IB_UNDO_MS = 5000;
let ibHidden = [];
try {
  ibHidden = JSON.parse(localStorage.getItem(IB_HIDDEN_KEY) || "[]");
} catch {
  ibHidden = [];
}
const ibTailKey = (t) => `${t.id}:${t.due_date}`;
function saveHidden() {
  try { localStorage.setItem(IB_HIDDEN_KEY, JSON.stringify(ibHidden)); } catch {}
}

/** День напоминания берётся из кнопки привычки, группы или оценки. Для остальных писем используем сохранённое
 *  время отправки (для плана ibItemDay дополнительно учитывает опережение). */
function ibDay(n) {
  const m = n.buttons?.map((b) => /^(?:habit:\d+|hgroup:\d+|rate):(\d{4}-\d{2}-\d{2}):/.exec(b.data ?? "")).find(Boolean);
  if (m) return m[1];
  const d = new Date(n.at ?? Date.now());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function ibPrevDay(day) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}
const ibToday = () => (typeof data !== "undefined" && data?.day) || ibDay({ at: Date.now() });
/** О каком плане напоминание: «📅 Сегодня: 18:00 — X», «⏰ Через 1 ч: 18:00 — X», «⏰ Пора: 18:00 — X» → «18:00 — X»; иначе "". */
function ibPlanKey(n) {
  if (n.kind && n.kind !== "plan") return ""; // в другом письме может встретиться та же фраза
  if (n.buttons?.length) return ""; // вопрос про привычку и отложенное с кнопками — не план
  return /^(?:📅 Сегодня|⏰ Пора|⏰ Через [^:]+):\s*(.+)$/.exec(String(n.text ?? "").split("\n")[0])?.[1].trim() ?? "";
}
/** «Через 2 ч 30 мин» → 150, «Через 1 дн.» → 1440; не «Через» — 0. */
function ibLeadMin(text) {
  const m = /^⏰ Через ([^:]+):/.exec(String(text ?? ""));
  if (!m) return 0;
  let min = 0;
  for (const [, v, u] of m[1].matchAll(/(\d+)\s*(дн|ч|мин)/g)) min += Number(v) * (u === "дн" ? 1440 : u === "ч" ? 60 : 1);
  return min;
}
// Дата плана с сервера точнее расчёта по опережению. В старом письме at — ISO в ленте, миллисекунды в ящике.
function ibPlanDay(n) {
  if (n.eventDate) return n.eventDate;
  const sent = new Date(n.at ?? Date.now()).getTime();
  return ibDay({ at: (Number.isFinite(sent) ? sent : Date.now()) + ibLeadMin(n.text) * 60000 });
}
const ibItemDay = (n) => ibPlanKey(n) ? ibPlanDay(n) : ibDay(n);
const ibDated = (group) => group === "alarm" || group === "date";
const ibUnesc = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
/** Напоминание о плане, который уже отметили где угодно (сделан, отменён, удалён, стал задачей) или перенесли на другое время
 *  или день: на его день в данных нет действующего плана с тем же «время — название». Судим только о днях, что знаем целиком:
 *  сегодня (data.events) и две недели вперёд (data.upcoming); вчерашнее и данных нет — не трогаем. 01.12.2026: «Купить крем для
 *  рук» отметили вручную, а «⏰ Пора» о нём висело в ящике и всплывало облачком с «Иду / +10 мин». */
function ibPlanMatches(n) {
  const key = ibPlanKey(n);
  if (!key || typeof data === "undefined" || !data?.day || !Array.isArray(data.events)) return null;
  const day = ibPlanDay(n);
  const last = new Date(Date.parse(`${data.day}T00:00:00Z`) + 14 * 864e5).toISOString().slice(0, 10);
  if (day < data.day || day > last) return null;
  if (day > data.day && !Array.isArray(data.upcoming)) return null;
  const pool = day === data.day ? data.events : data.upcoming.filter((e) => e.date_iso === day);
  const want = ibUnesc(key);
  const line = (e) => `${e.time ? `${e.time}${e.end_time ? `–${e.end_time}` : ""}` : "весь день"} — ${e.title}`;
  return pool.filter((e) => (!e.status || e.status === "active") && (!e.date_iso || e.date_iso === day)
    && (n.eventId == null || n.eventId === e.id) && line(e) === want);
}
const ibPlanSettled = (n) => ibPlanMatches(n)?.length === 0;
// Старые письма без id: при двух одинаковых планах не выбираем за человека.
function ibPlanEvent(n) {
  const matches = ibPlanMatches(n);
  return matches?.length === 1 ? matches[0] : null;
}
const ibPlanThread = (n) => n.eventId != null ? `event:${n.eventId}` : ibPlanKey(n);

/** Есть ответ на вопрос? Вчерашний вопрос гасит и сегодняшняя отметка, обратное неверно. Вчерашняя привычка может
 *  не входить в сегодняшнее расписание. Минус полуночи и часть повторов ×N не закрывают вопрос. */
function habitAnswered(id, day) {
  if (!data?.day) return false;
  const marked = (h) => !h?.auto && (h?.status === "done" || h?.status === "skipped");
  const h = data.habits?.find((x) => x.id === id);
  if (day === data.day) return marked(h);
  if (day !== ibPrevDay(data.day)) return false;
  if (marked(h)) return true;
  if (Array.isArray(data.habits_yesterday)) return marked(data.habits_yesterday.find((x) => x.id === id));
  return h?.yesterday === "done" || h?.yesterday === "skipped"; // сервер до решения 80
}

function noticeGroup(n) {
  if (IB_KIND[n.kind]) return IB_KIND[n.kind];
  // Лежит в ящике с версии до 0.1.53 — вида нет, раздел по кнопкам и началу текста.
  const t = n.text ?? "";
  if (n.buttons?.some((b) => /^(?:habit|hgroup):/.test(b.data ?? "")) || /^(⏰|📅)/.test(t)) return "alarm";
  if (/^🎂/.test(t)) return "date";
  if (/^(🎮|🔍|🏃)/.test(t)) return "warn";
  return "mail";
}

// Хвосты — открытые задачи со сроком в прошлом; сами не всплывают, ждут под будильником (вопрос — tails.js, askTail).
function tailsOf() {
  if (typeof data === "undefined" || !data) return [];
  return (data.tasks ?? [])
    .filter((t) => t.due_date && t.due_date < data.day && !ibHidden.includes(ibTailKey(t)))
    .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.id - b.id);
}
function tailWhen(due) {
  const n = Math.round((Date.parse(data.day) - Date.parse(due)) / 864e5);
  return n === 1 ? "вчера" : n === 2 ? "позавчера" : humanDay(due).split(",")[0];
}

/** Что лежит в разделе, свежее сверху: письма с сервера, у будильника в конце — хвосты (старый срок выше). */
function groupItems(id) {
  if (id === "update") return ibUpdate ? [{ key: "u", update: ibUpdate }] : [];
  const notes = inbox.filter((n) => noticeGroup(n) === id).reverse().map((n) => ({ key: `n${n.id}`, notice: n }));
  return id === "alarm" ? [...notes, ...tailsOf().map((t) => ({ key: `t${t.id}`, tail: t }))] : notes;
}

// При ручном обновлении оставляем значок до подтверждения, что выпуск больше недоступен.
// Повторная проверка или отсутствие сети не отменяют уже найденное предложение.
let ibUpdate = null;
function inboxUpdate(s) {
  const had = Boolean(ibUpdate);
  if (s?.silent || !s?.next) ibUpdate = null;
  else if (["checking", "error"].includes(s.status)) ibUpdate = { ...s, status: "available" };
  else ibUpdate = ["available", "downloading", "ready"].includes(s.status) ? s : null;
  drawInbox(ibUpdate && !had ? "update" : "");
}
/** Шестерёнка, пока качается и ставится новая версия: крутится (busy), справа — сколько скачано (pct, «59 %»). */
function updateBadge(u) {
  const busy = Boolean(u && ["downloading", "ready"].includes(u.status));
  return { busy, pct: busy && Number.isFinite(u.percent) ? `${u.percent} %` : "" };
}
function openUpdate(u) {
  if (u.status !== "available") return say(`Скачиваю версию ${u.next}${u.percent ? ` — ${u.percent} %` : ""}. Программа перезапустится сама.`, { ms: 8000 });
  say(`Вышла новая версия программы — ${u.next} (у вас ${u.version}). Обновить сейчас? Программа скачает её и перезапустится сама.`, {
    ms: 0,
    buttons: [
      { text: "⚙ Обновить", run: () => { maid.installUpdate(); say(`Скачиваю версию ${u.next}. Программа перезапустится сама.`, { ms: 8000 }); } },
      { text: "Позже", run: () => {} },
    ],
  });
}

function saveInbox() {
  inbox = inbox.slice(-INBOX_MAX);
  localStorage.setItem(INBOX_KEY, JSON.stringify(inbox));
}
/** Отмеченную, удалённую или исключённую из письма привычку не спрашиваем даже в частично разобранной группе. */
function ibHabitSettled(id, day, group = null) {
  if (typeof data === "undefined" || !data?.day || !Array.isArray(data.habits)) return false;
  const yesterday = ibPrevDay(data.day);
  // Отсутствие в полном списке за день означает, что привычку убрали или сменили расписание.
  // У старого сервера списка за вчера нет, по сегодняшнему расписанию об этом судить нельзя.
  if (day < yesterday || habitAnswered(id, day)) return true;
  if (day === yesterday) return Array.isArray(data.habits_yesterday) && !data.habits_yesterday.some((h) => h.id === id);
  if (day !== data.day) return false; // письмо нового дня пришло раньше данных
  const h = data.habits.find((x) => x.id === id);
  if (!h || h.quiet) return true;
  // Участник со своим временем получает отдельный вопрос даже после зачёта группы.
  return group == null ? Boolean(h.in_letter) : h.in_letter === false || (h.group_id != null && h.group_id !== group);
}
function ibSettled(n) {
  if (typeof data === "undefined" || !data?.day || !Array.isArray(data.habits)) return false;
  // Письмо группы привычек (кнопки hgroup:…) отвечено по правилу группы (habitgroup.js hgLetterSettled: группа засчитана, всё
  // отмечено, пауза, не её день, уже не «одним письмом», группы нет), а не по первой отмеченной привычке. Вчерашнее письмо
  // уходит и тогда, когда все его привычки отметили сегодня (как у одиночного вопроса).
  if (n.buttons?.some((b) => /^hgroup:/.test(b.data ?? ""))) {
    const l = hgLetterOf(n);
    if (!l || l.day > data.day) return false;
    return hgLetterSettled(l) || (l.ids.length > 0 && l.ids.every((id) => ibHabitSettled(id, l.day, l.gid)));
  }
  const m = n.buttons?.map((b) => /^habit:(\d+):(\d{4}-\d{2}-\d{2}):/.exec(b.data ?? "")).find(Boolean);
  return Boolean(m && ibHabitSettled(Number(m[1]), m[2]));
}
// Новое напоминание с сервера: в ящик и сразу сказать (если вы тут — прочитаете сразу). Вопрос о привычке, которую уже отметили
// (он пришёл позже отметки: ПК спал, отметили в Telegram), в ящик не кладётся — ответ false, и говорить его не надо (pollNotices).
// Так же — напоминание о плане, который уже отметили или перенесли (ibPlanSettled).
function inboxAdd(n) {
  if (ibSettled(n) || inbox.some((x) => x.id === n.id)) return false;
  const group = noticeGroup(n);
  // После сна ПК может забрать вчерашнее «Пора» уже сегодня. /api/notices присылает at в ISO.
  const sent = ibDated(group) && n.at != null ? new Date(n.at).getTime() : NaN;
  const at = Number.isFinite(sent) ? sent : Date.now();
  const note = { id: n.id, text: n.text, emotion: n.emotion, buttons: n.buttons ?? [], kind: n.kind ?? "", at,
    ...(n.eventId != null && { eventId: n.eventId }), ...(n.eventDate && { eventDate: n.eventDate }) };
  if (ibPlanSettled(note)) return false;
  if (Number.isFinite(sent) && typeof data !== "undefined" && data?.day && ibItemDay(note) < ibPrevDay(data.day)) return false;
  // Новое напоминание о плане — прежние о нём же («Через 1 ч» → «Пора») больше не нужны.
  const plan = ibPlanThread(n);
  if (plan) inbox = inbox.filter((x) => ibPlanThread(x) !== plan);
  inbox.push(note);
  saveInbox();
  drawInbox(group);
  if (group === "alarm") ibAlarmAdded?.();
  return true;
}
function inboxRead(id) {
  const before = inbox.length;
  inbox = inbox.filter((x) => x.id !== id);
  if (inbox.length === before) return;
  saveInbox();
  drawInbox();
}
// Данные дня обновились: привычку уже отметили (в Telegram, в окне, в списке задач) — напоминание о ней больше не нужно;
// вчерашний вопрос уходит и тогда, когда эту привычку отметили сегодня (ibSettled);
// число хвостов под будильником тоже могло измениться. Новый день: напоминания старше вчерашнего гаснут; повторы об одном
// плане склеиваются (могли накопиться до 0.1.87); закрытые хвосты, которых больше нет, забываются.
function inboxTidy() {
  if (!data?.habits) return;
  const before = inbox.length;
  const yesterday = ibPrevDay(data.day);
  const b = $("#bubble");
  inbox = inbox.filter((n) => {
    const old = ibDated(noticeGroup(n)) && ibItemDay(n) < yesterday;
    if (!old && !ibSettled(n) && !ibPlanSettled(n)) return true;
    // Устаревший план или снятый с расписания вопрос закрываем молча. На ручную отметку ответит askSettled,
    // а в открытой группе hgBubbleSync обновит названия после частичной отметки.
    if (b?.dataset?.notice === String(n.id) && !b.classList.contains("hidden")) {
      const m = /^h:(\d+):(.+)$/.exec(b.dataset.ask ?? "");
      if (ibPlanKey(n) || b.dataset.hg != null || (m && !habitAnswered(Number(m[1]), m[2]))) hideBubble();
    }
    return false;
  });
  const last = new Map();
  for (const n of inbox) if (ibPlanThread(n)) last.set(ibPlanThread(n), n.id);
  inbox = inbox.filter((n) => !ibPlanThread(n) || last.get(ibPlanThread(n)) === n.id);
  if (inbox.length !== before) saveInbox();
  const tails = new Set((data.tasks ?? []).filter((t) => t.due_date).map(ibTailKey));
  const kept = ibHidden.filter((k) => tails.has(k));
  if (kept.length !== ibHidden.length) { ibHidden = kept; saveHidden(); }
  drawInbox();
}

/** Значки в ряд, по порядку разделов; fresh — раздел, куда только что пришло новое (значок покачивается). */
function drawInbox(fresh = "") {
  const box = $("#inbox");
  if (!box) return;
  // Пока открыта панель дел, ⏰ стоит и без записей (без числа): повторный щелчок её закрывает.
  const shown = IB_GROUPS.map((g) => ({ ...g, n: groupItems(g.id).length })).filter((g) => g.n || (g.id === "alarm" && ibAlarmOn()));
  box.classList.toggle("hidden", !shown.length);
  const keep = new Set(shown.map((g) => g.id));
  for (const b of [...box.children]) if (!keep.has(b.dataset.group)) b.remove();
  let prev = null;
  for (const g of shown) {
    let b = box.querySelector(`[data-group="${g.id}"]`);
    if (!b) {
      b = document.createElement("button");
      b.type = "button";
      b.className = "ib";
      b.dataset.group = g.id;
      b.innerHTML = `<img src="../assets/inbox/${g.id}.png" alt="" draggable="false" /><span class="ib-n"></span>`;
    }
    // Порядок разделов постоянный: значок встаёт на своё место, даже если появился позже соседей.
    if (prev ? prev.nextSibling !== b : box.firstChild !== b) box.insertBefore(b, prev ? prev.nextSibling : box.firstChild);
    prev = b;
    b.title = `${g.title} · ${g.n}`;
    const badge = b.querySelector(".ib-n");
    badge.textContent = g.n > 1 ? (g.n > 99 ? "99+" : g.n) : "";
    badge.hidden = g.n < 2;
    if (g.id === "update") {
      const u = updateBadge(ibUpdate);
      b.classList.toggle("busy", u.busy);
      let pct = b.querySelector(".ib-pct");
      if (!pct) { pct = document.createElement("span"); pct.className = "ib-pct"; b.append(pct); }
      pct.textContent = u.pct;
      pct.hidden = !u.pct;
      if (u.busy) b.title = `Обновление · скачано ${u.pct || "…"}`;
    }
    if (fresh === g.id) {
      b.classList.remove("new");
      void b.offsetWidth;
      b.classList.add("new");
    }
  }
}

/** В запасном списке напоминаний оставляем названия. Дату показывает вкладка «Вчера» или «Сегодня». */
function ibShown(n) {
  // Вечерний итог: цифры дня («<b>Итог дня, …</b>» и строки до пустой) — в левой панели, в облачке только слова Рины и оценка.
  const text = n.kind === "evening" && /^<b>Итог дня/.test(n.text ?? "") ? String(n.text).replace(/^[^]*?(\n\n|$)/, "").trim() || String(n.text) : String(n.text ?? "");
  const info = reminderText(n);
  return info ? info.text.split("\n").join(", ") || info.label : text;
}
// Расписание относится к часовому поясу профиля. У старого сервера его может не быть.
function reminderClock(now = new Date()) {
  if (data?.tz) {
    try { return now.toLocaleTimeString("en-GB", { timeZone: data.tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); }
    catch { /* неизвестный часовой пояс */ }
  }
  return now.toTimeString().slice(0, 5);
}
// Только данные. Перерисовка ящика и сверка оставшихся дел не расходуют реплики и не меняют кнопку.
function reminderText(n) {
  const keys = n.buttons ?? [];
  const group = keys.some((b) => /^hgroup:/.test(b.data ?? "")) ? hgLetterOf(n) : null;
  const habits = keys.map((b) => {
    const m = /^habit:(\d+):(\d{4}-\d{2}-\d{2}):/.exec(b.data ?? "");
    return m && { id: Number(m[1]), day: m[2], title: b.text?.replace(/^✅\s*/, "") };
  }).filter(Boolean);
  const day = group?.day ?? habits[0]?.day;
  const yesterday = day && day < ibToday();
  const rows = typeof data !== "undefined" && data ? (yesterday ? data.habits_yesterday : data.habits) : [];
  const row = (h) => rows?.find((r) => r.id === h.id);
  if (group) {
    const names = habits.filter((h) => !ibHabitSettled(h.id, day, group.gid))
      .map((h) => row(h)?.title || h.title).filter(Boolean);
    return { text: names.join("\n"), key: yesterday ? "softGroupYesterday" : "softGroup",
      label: noticeLabel(n), color: hgOf(group.gid)?.color ?? 0 };
  }
  if (habits.length || n.kind === "habit") {
    const h = habits[0];
    const raw = String(n.text ?? "").replace(/^🔁\s*/, "").replace(/\s*— (сегодня|вчера) сделали\?.*$/, "");
    const current = h && row(h);
    const at = day === ibToday() && current?.times?.length ? habitTime(current) : null;
    const time = at && /^([01]\d|2[0-3]):[0-5]\d$/.test(at) && at >= reminderClock() ? at : null;
    const key = yesterday ? "softYesterday" : !time ? "softHabit" : obTy() ? "softHabitTimeTy" : "softHabitTime";
    return { text: current?.title || ibUnesc(raw), key, time,
      label: "Привычка", ask: h ? `h:${h.id}:${day}` : "" };
  }
  const task = keys.map((b) => /^(?:task|tail):(\d+)/.exec(b.data ?? "")).find(Boolean);
  if (!task && n.kind !== "task") return null;
  const t = task && data?.tasks?.find((t) => t.id === Number(task[1]));
  return { text: t?.title || ibUnesc(n.text ?? ""), key: t?.due_date && t.due_date < ibToday() ? "softTaskPast" : "softTask", label: "Задача" };
}
let ibGroupBody = "", ibGroupIntro = "";
function showSoftReminder(info, options) {
  const group = info.color != null;
  const intro = softLine(info.key, info.text, info.time);
  const text = group || info.key === "softTasks" ? intro + "\n" + info.text : intro;
  const button = { text: chooseLine("softAck").t.trim(), ack: true, ask: info.ask, serious: BUBBLEFX_SERIOUS.test(text) };
  say(text, { ...options, label: info.label, buttons: [button], quiet: true });
  const plainIntro = wordfxStrip(intro.replace(WORDFX_OWN, ""));
  if (group) {
    const b = $("#bubble");
    if (b?.dataset?.notice === String(options.notice)) {
      b.dataset.hg = String(info.color);
      ibGroupBody = info.text;
      ibGroupIntro = plainIntro;
    }
  }
  return plainIntro;
}
function softReminder(n, opened = false) {
  const info = reminderText(n);
  if (!info) return false;
  showSoftReminder(info, { notice: n.id, ms: opened ? 0 : 14000, mood: rinaMood(opened ? "notice_open_buttons" : "notice_buttons") });
  return true;
}
function openNotice(n, extra = []) {
  if (ibOpenPlan && ibPlanKey(n)) return ibOpenPlan(n, n.emotion, true);
  if (softReminder(n, true)) return;
  const own = startButtons(n);
  const { text, label, block, less } = ibOpenDetails?.(n) ?? { text: ibShown(n) };
  say(text, { label, block, buttons: [...own, ...extra, ...(less ? [less] : [])], emotion: n.emotion, ms: 0, notice: n.id, mood: own.length ? rinaMood("notice_open_buttons") : null });
  // Через ⚠ человек сам открыл предупреждение. Автоматический показ идёт отдельно через sayNotice.
  if (n.kind === "game") {
    const b = $("#bubble");
    if (b.classList.contains("hidden") || b.dataset.notice !== String(n.id)) return; // сон или экскурсия
    ibList = null; // таймер ✕ соседней строки больше не должен перерисовывать список
    inboxRead(n.id);
  }
}
/** Первая строка письма без разметки — для списка. */
function ibLine(text) {
  const s = String(text ?? "").replace(/<[^>]+>/g, "").split("\n")[0].trim();
  return s.length > 64 ? `${s.slice(0, 62).trimEnd()}…` : s;
}
// Несколько оповещений в разделе — список: щелчок по строке открывает её (письмо — с его кнопками, хвост — напоминание).
// У напоминаний — вкладки «Вчера / Сегодня» (если есть оба дня); у любого списка — «Прочитать все» внизу слева и ✕ на строке.
let ibList = null; // открытый список: { g, tab }
/** Напоминания по дням: хвосты — сегодня (они про сейчас), остальное — по своему дню. */
function alarmSplit(items) {
  const today = ibToday();
  const old = ({ notice: n }) => Boolean(n) && ibItemDay(n) < today;
  return { yesterday: items.filter(old), today: items.filter((it) => !old(it)) };
}
function openList(g, items, tab = "", extra = []) {
  ibList = { g, tab };
  say(g.title, { ms: 0, buttons: [{ text: "Прочитать все", run: () => ibReadAll() }, ...extra] });
  $("#bubbleActions")?.querySelector('[data-i="0"]')?.classList.add("ib-readall");
  drawIbList(items, tab);
}
/** Нарисовать открытый список (и заново — после ✕ или смены вкладки): облачко на месте, без звука и анимации появления. */
function drawIbList(items, tab) {
  const { g } = ibList;
  const split = g.id === "alarm" ? alarmSplit(items) : null;
  const both = Boolean(split?.today.length && split.yesterday.length);
  tab = both ? (tab && split[tab].length ? tab : split.today.length ? "today" : "yesterday") : "";
  ibList.tab = tab;
  const shown = tab ? split[tab] : items;
  // У напоминаний вместо заголовка — вкладки (24.11.2026: заголовок занимал место сверху); один день — одна вкладка.
  const days = split ? [["yesterday", "Вчера"], ["today", "Сегодня"]].filter(([id]) => split[id].length) : [];
  const open = tab || days[0]?.[0];
  $("#bubbleText").textContent = split ? "" : `${g.title} · ${items.length}`;
  const tabs = split ? `<div class="ib-tabs" role="tablist" aria-label="${g.title}">${days.map(([id, name]) =>
    `<button type="button" role="tab" data-tab="${id}" aria-selected="${open === id}" class="${open === id ? "on" : ""}">${name} <span>${split[id].length}</span></button>`).join("")}</div>` : "";
  const x = `<span class="ib-x" data-x role="button" title="Прочитано — убрать из списка" aria-label="Прочитано">✕</span>`;
  $("#bubbleCards").innerHTML = `${tabs}<div class="ib-list">${shown.map((it) => it.tail
    ? `<button type="button" data-key="${it.key}"><b>${esc(it.tail.title)}</b><small class="ib-time">срок был ${esc(tailWhen(it.tail.due_date))}</small>${x}</button>`
    : `<button type="button" data-key="${it.key}"><b>${esc(ibLine(ibShown(it.notice)))}</b><small class="ib-time">${new Date(it.notice.at).toTimeString().slice(0, 5)}</small>${x}</button>`).join("")}</div>`;
  $("#bubbleCards").querySelectorAll("[data-tab]").forEach((btn) => {
    btn.onclick = () => drawIbList(groupItems(g.id), btn.dataset.tab);
  });
  $("#bubbleCards").querySelectorAll(".ib-list [data-key]").forEach((btn) => {
    btn.onclick = (ev) => {
      const it = shown.find((y) => y.key === btn.dataset.key);
      if (ev.target.closest("[data-x]")) return ibDismiss(it, btn);
      openItem(it);
    };
  });
  placeBubble();
  fitBubble();
}
/** Прочитано без ответа: письмо — из ящика, хвост — скрыт до смены срока. */
function ibForget(it) {
  if (it.notice) inbox = inbox.filter((n) => n.id !== it.notice.id);
  else if (it.tail && !ibHidden.includes(ibTailKey(it.tail))) ibHidden.push(ibTailKey(it.tail));
}
// ✕ на строке: строка гаснет, список смыкается; пусто — облачко закрывается.
function ibDismiss(it, row) {
  if (!it || row.classList.contains("gone")) return;
  ibForget(it);
  saveInbox();
  saveHidden();
  drawInbox();
  row.classList.add("gone");
  const list = ibList;
  setTimeout(() => {
    if (ibList !== list || $("#bubble").classList.contains("hidden")) return;
    const left = groupItems(list.g.id);
    if (!left.length) return hideBubble();
    drawIbList(left, list.tab);
  }, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 220);
}
// Маленькое облачко над списком: «Прочитано: N · ↩ Вернуть» (24.11.2026: раньше «Вернуть» стояла кнопкой внизу, а реплики
// «Прочитано» не было видно — её сразу сменял список другого дня). Над облачком нет места (у верха окна) — строкой в его верху.
let ibToastTimer = 0;
function ibToastOff() {
  clearTimeout(ibToastTimer);
  $("#bubble")?.querySelector(".ib-toast")?.remove();
}
function ibToast(count, undo) {
  ibToastOff();
  const b = $("#bubble");
  const t = document.createElement("div");
  t.className = "ib-toast";
  t.setAttribute("role", "status");
  t.innerHTML = `<span>✓ Прочитано: ${count}</span><button type="button">↩ Вернуть</button>`;
  t.querySelector("button").onclick = (e) => { e.stopPropagation(); ibToastOff(); undo(); };
  b.append(t);
  if (b.getBoundingClientRect().top - t.offsetHeight - 8 < 0) {
    t.classList.add("inline"); // под облачком его закрыла бы панель
    b.prepend(t);
  }
  ibToastTimer = setTimeout(ibToastOff, IB_UNDO_MS);
}
// «Прочитать все» — открытая вкладка (или весь список, если вкладок нет); IB_UNDO_MS можно «↩ Вернуть».
function ibReadAll() {
  const { g, tab } = ibList;
  const items = groupItems(g.id);
  const gone = tab ? alarmSplit(items)[tab] : items;
  const inboxWas = inbox.slice(), hiddenWas = ibHidden.slice();
  gone.forEach(ibForget);
  saveInbox();
  saveHidden();
  drawInbox();
  const back = () => {
    inbox = inboxWas;
    ibHidden = hiddenWas;
    saveInbox();
    saveHidden();
    drawInbox();
    // В списке могла остаться одна игра. «Вернуть» восстанавливает строку, открывать её должен сам человек.
    if (gone.length === 1 && gone[0].notice?.kind === "game") return openList(g, groupItems(g.id));
    openGroup(g.id);
  };
  const rest = groupItems(g.id);
  if (!rest.length) return say(`Прочитано: ${gone.length}.`, { ms: IB_UNDO_MS, buttons: [{ text: "↩ Вернуть", run: back }] });
  openList(g, rest);
  ibToast(gone.length, back);
}
function openItem(it) {
  if (!it) return;
  if (it.tail) askTail(it.tail);
  else if (it.update) openUpdate(it.update);
  else openNotice(it.notice);
}
// Письма: последнее — сразу, с числом непрочитанных; «Прочитать все письма» — в «Историю» полной версии (отбор «Письма дня»).
function openMail(items) {
  const rest = items.length - 1;
  const readAll = {
    text: "💌 Прочитать все письма",
    run: () => {
      inbox = inbox.filter((n) => noticeGroup(n) !== "mail");
      saveInbox();
      drawInbox();
      maid.openSection("/history/daily");
    },
  };
  openNotice(items[0].notice, rest ? [readAll] : []);
  if (rest) $("#bubbleText").insertAdjacentHTML("afterbegin", `<span class="tail-count">ещё ${rest} не прочитано</span>`);
}
function openGroup(id) {
  // ⏰ — панель дел слева (alarmside.js alOpen), даже когда записей нет (тогда закрывает открытую); false — старый путь.
  if (id === "alarm" && ibAlarmOpen && ibAlarmOpen() !== false) return;
  const g = IB_GROUPS.find((x) => x.id === id);
  const items = groupItems(id);
  if (!g || !items.length) return;
  maid.track?.("widget.inbox");
  if (id === "mail") return openMail(items);
  if (items.length === 1) return openItem(items[0]);
  openList(g, items);
}
