// Вид облачка и подписи (К-03, вынесено из widget.js как есть): метка облачка по виду (bubbleKind, noticeLabel), подписи дня
// и ближайший план свёрнутой карточки (miniLabelDay, miniDay, miniPlan), новые задачи и привычки «на глазах» (noteArrivals,
// noteHabitArrivals, scrollToArrival). Только объявления. Грузится перед widget.js.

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
  // День письма (ibDay), а не «сегодня»: вчерашний итог после полуночи подписан вчерашним днём.
  const key = n.at ? ibDay(n) : data?.day;
  const day = key ? miniLabelDay(key) : "";
  if (n.kind === "evening") return day ? `Итог дня · ${day}` : "Итог дня";
  if (n.kind === "morning") return day ? `Утро · ${day}` : "Утро";
  if (n.kind === "tomorrow") return "Завтра";
  if (/^⏰ Пора:/.test(n.text ?? "")) return "Пора";
  // Письмо группы привычек — «Привычки · Утро» (название группы; группы уже нет — просто «Привычки»).
  if ((n.buttons ?? []).some((x) => /^hgroup:/.test(x.data ?? ""))) {
    const g = hgOf(hgLetterOf(n)?.gid);
    return g ? `Привычки · ${g.title}` : "Привычки";
  }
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
