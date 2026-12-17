// Поддельный сервер горничной для стресс-проверок: отвечает как настоящий на то, что спрашивает виджет, и умеет ломаться —
// молчать, рвать соединение до и после обработки запроса, обрывать ответ на середине, отдавать не JSON, 401/500/502, перенаправлять.
// Режим сбоя: srv.fault = { mode, ms, only, times } (only — регулярное выражение пути; без него — все /api/…; times — сколько
// запросов сломать, дальше сбой снимается). Режимы: hang, reset, reset-after, 401, 500, 502 (страница прокси), 502json (ошибка
// самого сервера с JSON), 503, 504, html200, empty200, truncate, redirect.
const http = require("node:http");
const { isDeepStrictEqual } = require("node:util");

const pad = (n) => String(n).padStart(2, "0");
const dayKey = (t = new Date()) => `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
const dayPlus = (n, from = new Date()) => { const t = new Date(from); t.setDate(t.getDate() + n); return dayKey(t); };
const hm = (t) => `${pad(t.getHours())}:${pad(t.getMinutes())}`;
// Карточки «что куда записалось» — того же вида, что у сервера (server/src/cards.ts): у каждой ref — таблица и id записи.
const MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const WD_SHORT = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const humanDay = (key) => { const [y, m, d] = key.split("-").map(Number); return `${d} ${MONTHS_GEN[m - 1]}, ${WD_SHORT[new Date(y, m - 1, d).getDay()]}`; };
const MONEY_OF = { такси: "транспорт", метро: "транспорт", кофе: "кафе", обед: "еда", хлеб: "продукты" };
const MONEY_CATS = ["еда", "продукты", "кафе", "транспорт", "дом", "связь", "подписки", "здоровье", "одежда", "развлечения", "игры", "подарки", "другое"];
function cardOf(x) {
  if (x.card) return x.card; // карточка, заданная целиком (srv.nextReply)
  if (x.tbl === "events") return { kind: "event", title: x.title, detail: `${humanDay(x.date)}${x.time ? " " + x.time : ""}`, ref: { tbl: "events", id: x.id },
    edit: { title: x.title, date_iso: x.date, time: x.time ?? null, end_time: x.end_time ?? null } };
  if (x.tbl === "tasks") return { kind: "task", title: x.title, detail: x.due_date ? `до ${humanDay(x.due_date)}` : undefined, ref: { tbl: "tasks", id: x.id },
    edit: { title: x.title, due_date: x.due_date ?? null } };
  const what = [x.category, x.note].filter(Boolean).join(", ");
  return { kind: "money", title: x.note || x.category || "Расход", detail: `−${x.amount.toLocaleString("ru-RU")} ${x.currency}${what ? " — " + what : ""}`, ref: { tbl: "money", id: x.id } };
}
const changeLine = (was, now) => `✎ ${was.title}${(was.detail ?? "") === (now.detail ?? "") ? " — поправила" : `: ${was.detail || "—"} → ${now.detail || "—"}`}`;
const KIND_CHANGE = "Поменять вид записи (план, задача, заметка, дневник…) я пока не умею. Нажмите «↩ Отменить» и скажите заново, как нужно.";
const NOT_UNDERSTOOD = "Не поняла, что поправить в этом ответе. Скажите иначе — например, «не в 15, а в 17».";

/** Наборы данных для /api/today. now — «сейчас» виджета (для сдвинутых часов). */
const DATASETS = {
  normal: (now) => ({
    tasks: [
      { id: 1, title: "Оплатить интернет", priority: "high", due_date: dayKey(now) },
      { id: 2, title: "Позвонить маме", priority: "normal", due_date: null },
      { id: 3, title: "Разобрать почту", priority: "low", due_date: dayPlus(2, now) },
      { id: 4, title: "Сдать отчёт", priority: "normal", due_date: dayPlus(-1, now) },
    ],
    habits: [
      { id: 1, title: "Зарядка", status: null, streak: 4 },
      // at_time — когда отметили, как у сервера (26.11.2026): у галочки «✓ 08:40».
      { id: 2, title: "Пить воду", status: "done", streak: 12, at_time: "08:40", at_day: null },
      { id: 3, title: "Читать 20 минут", status: null, streak: 0 },
    ],
    events: [
      { id: 11, title: "Спортзал", date_iso: dayKey(now), time: hm(new Date(now.getTime() + 44 * 60000)), end_time: null, status: "active" },
      { id: 12, title: "Созвон с командой", date_iso: dayKey(now), time: hm(new Date(now.getTime() + 3 * 3600000)), end_time: null, status: "active" },
    ],
    upcoming: [{ id: 13, title: "Стоматолог", date_iso: dayPlus(1, now), time: "10:30", end_time: null, status: "active" }],
  }),
  empty: () => ({ tasks: [], habits: [], events: [], upcoming: [] }),
  // Обычный загруженный день (ревью 03.12.2026, Д-01): 3 плана, 6 дел на сегодня (лента), 3 привычки, просроченная задача.
  busy: (now) => ({
    tasks: [
      ...["Оплатить интернет", "Купить продукты", "Забрать посылку", "Записаться к врачу", "Полить цветы", "Ответить на письмо"]
        .map((title, i) => ({ id: 70 + i, title, priority: i ? "normal" : "high", due_date: dayKey(now) })),
      { id: 80, title: "Сдать отчёт", priority: "normal", due_date: dayPlus(-1, now) },
      { id: 81, title: "Позвонить маме", priority: "normal", due_date: null },
    ],
    habits: [
      { id: 1, title: "Зарядка", status: null, streak: 4 },
      { id: 2, title: "Пить воду", status: null, streak: 12 },
      { id: 3, title: "Читать 20 минут", status: null, streak: 0 },
    ],
    events: [0, 1, 2].map((i) => ({ id: 90 + i, title: ["Спортзал", "Созвон с командой", "Ужин с друзьями"][i], date_iso: dayKey(now), time: hm(new Date(now.getTime() + (44 + i * 90) * 60000)), end_time: null, status: "active" })),
    upcoming: [],
  }),
  // Плотный день (Д-01): 2 плана и 10 дел на сегодня — лента выше половины панели, 2 привычки.
  crowded: (now) => ({
    tasks: Array.from({ length: 10 }, (_, i) => ({ id: 300 + i, title: `Дело на сегодня ${i + 1}`, priority: "normal", due_date: dayKey(now) }))
      .concat([{ id: 320, title: "Сдать отчёт", priority: "normal", due_date: dayPlus(-1, now) }]),
    habits: [
      { id: 1, title: "Зарядка", status: null, streak: 4 },
      { id: 2, title: "Пить воду", status: null, streak: 12 },
    ],
    events: [0, 1].map((i) => ({ id: 330 + i, title: ["Спортзал", "Созвон с командой"][i], date_iso: dayKey(now), time: hm(new Date(now.getTime() + (44 + i * 120) * 60000)), end_time: null, status: "active" })),
    upcoming: [],
  }),
  many: (now) => ({
    tasks: Array.from({ length: 500 }, (_, i) => ({ id: 1000 + i, title: `Задача номер ${i + 1} из пятисот`, priority: ["high", "normal", "low"][i % 3], due_date: i % 4 ? dayPlus((i % 9) - 2, now) : null })),
    habits: Array.from({ length: 40 }, (_, i) => ({ id: 100 + i, title: `Привычка ${i + 1}`, status: i % 3 ? null : "done", streak: i })),
    events: Array.from({ length: 30 }, (_, i) => ({ id: 2000 + i, title: `План ${i + 1}`, date_iso: dayKey(now), time: `${pad(8 + Math.floor(i / 3))}:${pad((i % 3) * 20)}`, end_time: null, status: "active" })),
    upcoming: [],
  }),
  nasty: (now) => ({
    tasks: [
      { id: 21, title: `<script>window.__xss = "task"</script><img src=x onerror="window.__xss='img'">`, priority: "high", due_date: dayKey(now) },
      { id: 22, title: "Длинное".repeat(286), priority: "normal", due_date: null },
      { id: 23, title: "БезПробеловОченьДлинноеСлово".repeat(80), priority: "normal", due_date: null },
      { id: 24, title: "مرحبا بالعالم — شراء الخبز ‮DESREVER‬ текст после", priority: "normal", due_date: dayPlus(1, now) },
      { id: 25, title: "👨‍👩‍👧‍👦🏳️‍🌈🧑🏽‍🚀 Z̸̢͓̓a̴̧͗l̷̰͝g̶͚̈́o̵͉͝ 🇷🇺".repeat(6), priority: "low", due_date: null },
      { id: 26, title: `"кавычки" 'одинарные' & амперсанд </li></ul><h1>верстка</h1>`, priority: "normal", due_date: null },
      { id: 27, title: "", priority: "normal", due_date: null },
    ],
    habits: [
      { id: 31, title: `<b onmouseover="window.__xss='habit'">Привычка</b>`, status: null, streak: 3 },
      { id: 32, title: "Очень-очень длинная привычка ".repeat(70), status: null, streak: 999999 },
    ],
    events: [
      { id: 41, title: `<svg onload="window.__xss='event'">`, date_iso: dayKey(now), time: hm(new Date(now.getTime() + 20 * 60000)), end_time: null, status: "active" },
      { id: 42, title: "Тот же час А", date_iso: dayKey(now), time: hm(new Date(now.getTime() + 90 * 60000)), end_time: null, status: "active" },
      { id: 43, title: "Тот же час Б", date_iso: dayKey(now), time: hm(new Date(now.getTime() + 90 * 60000)), end_time: null, status: "active" },
      { id: 44, title: "Тот же час В", date_iso: dayKey(now), time: hm(new Date(now.getTime() + 90 * 60000)), end_time: null, status: "active" },
      { id: 45, title: "Через полночь", date_iso: dayKey(now), time: "23:30", end_time: "00:30", status: "active" },
    ],
    upcoming: [],
  }),
  // Привычки «несколько раз в день» (×N, шаг 42 сервера): count — сколько отмечено сегодня, need — сколько нужно; status «done»
  // только при count >= need (иначе null). Рядом обычные: сделанная, пропуск, неотмеченная (без count/need — как старый сервер).
  multi: (now) => ({
    tasks: [{ id: 61, title: "Оплатить интернет", priority: "normal", due_date: dayKey(now) }],
    habits: [
      { id: 51, title: "Пить воду", status: null, streak: 3, count: 0, need: 5 },
      { id: 52, title: "Отжимания по 10", status: null, streak: 6, count: 3, need: 5 },
      { id: 58, title: "Чистить зубы", status: null, streak: 2, count: 1, need: 2 },
      { id: 54, title: "Шаги по тысяче", status: null, streak: 1, count: 7, need: 12 },
      { id: 57, title: "Читать 20 минут", status: null, streak: 0 },
      { id: 53, title: "Витамины", status: "done", streak: 8, count: 5, need: 5 },
      { id: 55, title: "Зарядка", status: "done", streak: 4 },
      { id: 56, title: "Медитация", status: "skipped", streak: 0 },
    ],
    events: [],
    upcoming: [],
  }),
  // Группы привычек (шаг 60 сервера): у привычки group_id и in_letter, в ответе — habit_groups. Здесь у группы только её
  // настройки, расписание и состав; счёт дня (total, done, marked, need_today, closed, over, left) считает groupViews по
  // привычкам дня при каждом ответе — как сервер. Набор: «Утро» — окно времени идёт сейчас (раскрыта сама), внутри ×3;
  // «Вечер» — свёрнута, порог 2 из 3; «Зал» — сегодня не её день; «Чтение» — на паузе; «Дом» — всегда раскрыта, у одной
  // привычки свои дни и время (in_letter: false). Рядом привычки без группы.
  groups: (now) => {
    const at = (min) => hm(new Date(Math.min(Math.max(now.getTime() + min * 60000, new Date(now).setHours(0, 0, 0, 0)), new Date(now).setHours(23, 59, 0, 0))));
    return {
      tasks: [{ id: 91, title: "Оплатить интернет", priority: "normal", due_date: dayKey(now) }],
      habits: [
        { id: 70, title: "Витамины", status: null, streak: 5, times: ["07:30"], group_id: null },
        { id: 71, title: "Зарядка", status: null, streak: 4, group_id: 1, in_letter: true },
        { id: 72, title: "Стакан воды", status: null, streak: 2, count: 1, need: 3, group_id: 1, in_letter: true },
        { id: 73, title: "Заправить кровать", status: null, streak: 9, group_id: 1, in_letter: true },
        { id: 74, title: "Контрастный душ", status: "done", streak: 3, at_time: "07:10", at_day: null, group_id: 1, in_letter: true },
        { id: 75, title: "Дневник", status: null, streak: 1, group_id: 2, in_letter: true },
        { id: 76, title: "Растяжка", status: null, streak: 0, group_id: 2, in_letter: true },
        { id: 77, title: "Без экрана за час до сна", status: null, streak: 6, group_id: 2, in_letter: true },
        { id: 83, title: "Полить цветы", status: null, streak: 2, group_id: 5, in_letter: true },
        { id: 84, title: "Разобрать стол", status: null, streak: 0, times: ["19:00"], group_id: 5, in_letter: false },
        { id: 85, title: "Английский", status: "done", streak: 21, at_time: "08:05", at_day: null, group_id: null },
      ],
      habits_later: [
        { id: 78, title: "Присед", next: dayPlus(1, now) }, { id: 79, title: "Жим", next: dayPlus(1, now) }, { id: 80, title: "Планка", next: dayPlus(1, now) },
        { id: 86, title: "Бассейн", next: dayPlus(2, now) },
      ],
      habit_groups: [
        { id: 1, title: "Утро", color: 1, pos: 1, show: "row", remind: "together", time: at(-30), win_from: at(-60), win_to: at(60), late: null, days: "1234567", need: 0, streak_on: true, paused: false, paused_until: null, due: true, streak: 7, next: null, at: at(-30), members: [71, 72, 73, 74] },
        { id: 2, title: "Вечер", color: 3, pos: 2, show: "row", remind: "together", time: "21:00", win_from: null, win_to: null, late: null, days: "1234567", need: 2, streak_on: true, paused: false, paused_until: null, due: true, streak: 3, next: null, at: "21:00", members: [75, 76, 77] },
        { id: 3, title: "Зал", color: 5, pos: 3, show: "row", remind: "together", time: "18:00", win_from: null, win_to: null, late: null, days: "135", need: 0, streak_on: true, paused: false, paused_until: null, due: false, streak: 0, next: dayPlus(1, now), at: null, members: [78, 79, 80] },
        { id: 4, title: "Чтение", color: 2, pos: 4, show: "row", remind: "each", time: null, win_from: null, win_to: null, late: null, days: "1234567", need: 0, streak_on: false, paused: true, paused_until: dayPlus(11, now), due: false, streak: 0, next: null, at: null, members: [81, 82] },
        { id: 5, title: "Дом", color: 0, pos: 5, show: "open", remind: "each", time: null, win_from: null, win_to: null, late: null, days: "1234567", need: 0, streak_on: true, paused: false, paused_until: null, due: true, streak: 0, next: null, at: null, members: [83, 84] },
      ],
      events: [],
      upcoming: [],
    };
  },
  // Данные «не той формы»: сервер другой версии или прокси подменил ответ.
  broken: () => ({ tasks: null, habits: "нет", events: [{ id: 1 }], upcoming: [{ id: 2, title: null, date_iso: null, time: "25:99" }] }),
};

// Счёт групп привычек за день по привычкам дня — как GroupView сервера (server/src/habits.ts): сделано — только «сделано»,
// отмечено — и пропуск; порог need (0 — все); closed — набрано; over — closed или отмечено всё; left — кого ещё не отметили.
function groupViews(state) {
  if (!Array.isArray(state?.habit_groups) || !Array.isArray(state.habits)) return state?.habit_groups;
  return state.habit_groups.map((g) => {
    const due = Boolean(g.due) && !g.paused;
    const rows = due ? g.members.map((id) => state.habits.find((h) => h.id === id)).filter(Boolean) : [];
    const total = rows.length, done = rows.filter((h) => h.status === "done").length, marked = rows.filter((h) => h.status).length;
    const need_today = g.need > 0 ? Math.min(g.need, total) : total;
    const closed = due && total > 0 && done >= need_today;
    const left = rows.filter((h) => !h.status).map((h) => h.id);
    return { ...g, total, done, marked, need_today, closed, over: !due || closed || !left.length, left: due ? left : [], open_now: false };
  });
}
/** Письмо группы привычек (как сервер: кнопка на каждую неотмеченную привычку, «Всё сделано», «⏰ Позже»). */
function groupLetter(state, gid, day, id) {
  const g = groupViews(state)?.find((x) => x.id === gid);
  if (!g) return null;
  const rows = g.left.map((hid) => state.habits.find((h) => h.id === hid)).filter((h) => h && h.in_letter !== false);
  return {
    id, kind: "habit", emotion: "neutral", text: `🔁 ${g.title} — ${g.total} привычки. Что уже сделали?`,
    buttons: [...rows.map((h) => ({ text: `✅ ${h.title}`, data: `habit:${h.id}:${day}:done` })), { text: "Всё сделано", data: `hgroup:${gid}:${day}:all` }, { text: "⏰ Позже", data: `hgroup:${gid}:${day}:later` }],
  };
}

// Уровень по опыту — копия levelOf из server/src/profile.ts.
function xpLevel(xp) {
  let level = 1;
  let left = xp;
  while (left >= 100 + 25 * (level - 1)) { left -= 100 + 25 * (level - 1); level++; }
  return { xp, level, into: left, need: 100 + 25 * (level - 1) };
}

function create() {
  const srv = {
    token: "good-key",
    logins: { user: "pass", "test-ab12cd": "testpass" },
    // Логин тестового аккаунта (server/src/admin-tests.ts) → его номер: вход им даёт ключ тестового (is_test 1 в /api/me).
    testLogins: { "test-ab12cd": 7 },
    sessions: [], // выданные ключи (вход логином и паролем); у ключа тестового аккаунта — test: номер
    /** Ключ тестового аккаунта #id, как POST /api/admin/tests/<id>/token (выдаётся один раз, каждый раз новый). */
    testKey(id) { const token = `test-key-${srv.sessions.length + 1}`; srv.sessions.push({ token, label: "Тест: программа на ПК", test: id }); return token; },
    logouts: [], // какие ключи закрыты через POST /api/logout
    log: [], // { method, path, auth, body, at }
    fault: null,
    dataset: "normal",
    now: () => new Date(Date.now() + srv.shiftMs),
    shiftMs: 0,
    state: null, // текущие данные (задачи отмечаются по-настоящему)
    messages: new Map(), // id сообщения → ответ (повтор с тем же id не записывается дважды)
    replies: new Map(), // номер запроса (Idempotency-Key) → прежний ответ
    // Поправка к ответу: записи за карточками («таблица:id» → запись), ответы с ними (messageId → { keys, asked, undone }),
    // итоги поправок по id (повтор не пишет второй раз). nextReply — следующий ответ /api/input целиком (один раз).
    records: new Map(),
    answers: new Map(),
    corrections: new Map(),
    nextReply: null,
    notices: [],
    redirectTo: null,
    latency: () => 0,
    prefs: {}, // настройки виджета в учётной записи: номер человека → { rev, at, prefs, revs }
    xp: 740, // опыт для полосы в шапке (как server/src/profile.ts): 5-й уровень, 190 из 200 — две задачи до 6-го
    counts: () => srv.log.reduce((m, r) => ((m[`${r.method} ${r.path}`] = (m[`${r.method} ${r.path}`] ?? 0) + 1), m), {}),
    reset(dataset = srv.dataset) {
      srv.dataset = dataset;
      srv.state = DATASETS[dataset](srv.now());
      // Набор «groups» — с письмом группы «Утро» в ящике (один раз на набор).
      if (dataset === "groups" && !srv.notices.some((n) => n.buttons?.some((b) => /^hgroup:1:/.test(b.data ?? "")))) {
        const n = groupLetter(srv.state, 1, dayKey(srv.now()), srv.notices.length + 1);
        if (n) srv.notices.push(n);
      }
    },
  };
  srv.reset();

  /** Настройки виджета в учётной записи человека с ключом key (у тестового — свои). */
  const prefsOf = (key) => {
    const user = srv.sessions.find((x) => x.token === key)?.test ?? 1;
    srv.prefs[user] ??= { rev: 0, at: null, prefs: {}, revs: {} };
    return srv.prefs[user];
  };
  /** Правка настроек виджета «с другого ПК»: сразу на сервере, как POST с актуальным base. */
  srv.prefsEdit = (prefs, user = 1) => {
    const st = (srv.prefs[user] ??= { rev: 0, at: null, prefs: {}, revs: {} });
    st.rev++;
    st.at = new Date().toISOString();
    for (const [k, v] of Object.entries(prefs)) { st.prefs[k] = v; st.revs[k] = st.rev; }
  };
  const today = () => {
    const now = srv.now();
    return { day: dayKey(now), dates: [], done_today: [], diary: [], activity: [], far_fresh: [], gone_fresh: [], done_fresh: [], xp: xpLevel(srv.xp), ...srv.state, ...(Array.isArray(srv.state?.habit_groups) ? { habit_groups: groupViews(srv.state) } : {}) };
  };

  // --- поправка к ответу (как server/src/pipeline.ts, correct): простые правила вместо модели ---
  const record = (x) => {
    const r = { ...x, id: x.id ?? 500 + srv.records.size + 1 };
    srv.records.set(`${r.tbl}:${r.id}`, r);
    return r;
  };
  const answer = (messageId, recs) => srv.answers.set(messageId, { keys: recs.map((x) => `${x.tbl}:${x.id}`), asked: null, undone: false });
  // /api/input: «завтра в 15 стоматолог» — план, «такси 450» (или «450 на такси») — трата; и то и другое — две карточки.
  // srv.nextReply — ответ целиком. Карточку с edit можно править, с одним ref — только показать.
  function inputReply(text, messageId) {
    if (srv.nextReply) {
      const r = { emotion: "neutral", undoable: true, changes: [], ...srv.nextReply, messageId };
      srv.nextReply = null;
      const recs = (r.changes ?? []).filter((c) => c?.ref).map((c) => record(c.edit
        ? { ...c.edit, date: c.edit.date_iso, ...c.ref } : { ...c.ref, card: c }));
      if (recs.length) answer(messageId, recs);
      return r;
    }
    const recs = [], lines = [];
    const ev = text.match(/(сегодня|завтра)\s+в\s+(\d{1,2})(?::(\d{2}))?(?!\d)\s*([^,.;]*)/i);
    if (ev && Number(ev[2]) <= 23) {
      const title = ev[4].replace(/\s*(такси|метро|кофе|обед|хлеб)\s+\d+.*$/i, "").trim().replace(/^./, (c) => c.toUpperCase()) || "План";
      const e = record({ tbl: "events", title, date: dayPlus(/завтра/i.test(ev[1]) ? 1 : 0, srv.now()), time: `${pad(Number(ev[2]))}:${ev[3] ?? "00"}` });
      recs.push(e);
      lines.push(`📅 ${title} — ${cardOf(e).detail}`);
    }
    const mo = text.match(/(такси|метро|кофе|обед|хлеб)\s+(\d+)|(\d+)\s+на\s+(такси|метро|кофе|обед|хлеб)/i);
    if (mo) {
      const note = (mo[1] ?? mo[4]).toLowerCase();
      const m = record({ tbl: "money", amount: Number(mo[2] ?? mo[3]), currency: "RUB", category: MONEY_OF[note], note });
      recs.push(m);
      lines.push(`💰 ${cardOf(m).detail}`);
    }
    if (!recs.length) return null;
    answer(messageId, recs);
    return { text: `Записала:\n${lines.join("\n")}`, emotion: "happy", changes: recs.map(cardOf), messageId, undoable: true };
  }
  // /api/correct: «не в 15, а в 17» / «в 17» — время плана, «в 7» — вопрос «утра или вечера?» (следующая поправка — ответ),
  // «сумма 540» / «не 450, а 540» — сумма, «это еда» — категория, «это задача» — не умеет (честный текст), «в 19» — ещё и наложение
  // на «Ужин с друзьями» (кнопки «Сдвинуть» / «Оставить»). Ответ отменён (/api/undo) — записей нет, поправлять нечего.
  function correctReply(a, messageId, text, manual, target) {
    const recs = () => a.keys.map((k) => srv.records.get(k)).filter(Boolean);
    const view = (reply, changed = [], extra = {}) => ({
      text: reply, emotion: changed.length ? "happy" : "neutral", messageId, undoable: !a.undone, changes: recs().map(cardOf), changed, ...extra,
    });
    if (a.undone) return view("Этот ответ уже отменён — поправлять нечего.", [], manual ? { stale: true } : {});
    const t = text.toLowerCase();
    const selected = recs().filter((x) => !x.card && (!target || target === `${x.tbl}:${x.id}`));
    const ev = selected.find((x) => x.tbl === "events");
    const mo = selected.find((x) => x.tbl === "money");
    const edit = (x, patch, head) => {
      const was = cardOf(x);
      Object.assign(x, patch);
      const now = cardOf(x);
      if (was.title === now.title && was.detail === now.detail) return view("Так и записано — ничего не меняла.");
      const clash = x.tbl === "events" && x.time === "19:00"
        ? { eventId: x.id, title: x.title, withId: 9001, withTitle: "Ужин с друзьями", span: "19:00–20:30", shiftTo: "20:30" } : null;
      const warn = clash ? `\n⚠ В ${clash.span} у тебя уже «${clash.withTitle}». Сдвинуть «${clash.title}» на ${clash.shiftTo}?` : "";
      return view(`${head}\n${changeLine(was, now)}${warn}`, [`${x.tbl}:${x.id}`], clash ? { clash } : {});
    };
    if (manual) {
      const { ref, seen, set } = manual;
      const x = recs().find((r) => r.tbl === ref.tbl && r.id === ref.id);
      if (!x || !isDeepStrictEqual(cardOf(x).edit, seen)) {
        return view("Запись уже изменилась. Ничего не поменяла.", [], { stale: true });
      }
      a.asked = null;
      return edit(x, set, "Поправила.");
    }
    const rename = text.match(/^назови\s+(.+)$/i);
    if (rename && selected.length === 1 && ["tasks", "events"].includes(selected[0].tbl)) {
      return edit(selected[0], { title: rename[1] }, "Исправила название.");
    }
    if (/это\s+(задача|заметка|дневник|привычка)|сделай\s+задач/.test(t)) return view(KIND_CHANGE);
    let m;
    if (a.asked && ev && /утр|веч|дня|днём|ноч/.test(t)) {
      const { hour, min } = a.asked;
      a.asked = null;
      const h = /веч|дня|днём/.test(t) && hour < 12 ? hour + 12 : hour;
      return edit(ev, { time: `${pad(h)}:${min}` }, `Перенесла на ${pad(h)}:${min}.`);
    }
    if (mo && (m = t.match(/(?:сумма|не\s+\d+,?\s*а)\s+(\d+)/))) return edit(mo, { amount: Number(m[1]) }, "Поправила сумму.");
    if (mo && (m = t.match(/это\s+([а-яё]+)/)) && MONEY_CATS.includes(m[1])) return edit(mo, { category: m[1] }, "Поправила категорию.");
    const times = [...t.matchAll(/(?:^|\s)в\s+(\d{1,2})(?::(\d{2}))?(?!\d)/g)];
    if (ev && times.length) {
      const last = times.at(-1);
      const hour = Number(last[1]), min = last[2] ?? "00";
      const tail = t.slice(last.index + last[0].length);
      if (hour > 23) return view(`Уточните, пожалуйста: ${hour} — такого часа нет. Во сколько?`, [], { clarify: true });
      if (hour >= 1 && hour <= 11 && !/утр|веч|дня|днём|ноч/.test(tail)) {
        a.asked = { hour, min };
        return view(`Уточните, пожалуйста: в ${hour} утра или вечера?`, [], { clarify: true });
      }
      const h = /веч|дня|днём/.test(tail) && hour < 12 ? hour + 12 : hour;
      return edit(ev, { time: `${pad(h)}:${min}` }, `Перенесла на ${pad(h)}:${min}.`);
    }
    return view(NOT_UNDERSTOOD, [], { clarify: true });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;
    let raw = "";
    for await (const c of req) raw += c;
    let body = null;
    try { body = raw ? JSON.parse(raw) : null; } catch { /* не JSON */ }
    const rec = { method: req.method, path: p, auth: req.headers.authorization ?? "", client: req.headers["x-maid-client"] ?? "",
      version: req.headers["x-maid-version"] ?? "", body, at: Date.now(), handled: false };
    srv.log.push(rec);
    const json = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(obj)); };

    const f = srv.fault;
    let hit = f && p.startsWith("/api/") && (!f.only || f.only.test(p)) && (!f.method || f.method === req.method);
    // Сломано уже times запросов: сбой снят, и этот запрос — обычный (reset-after в finish его тоже не рвёт).
    if (hit && f.times !== undefined && f.times-- <= 0) { srv.fault = null; hit = false; }
    else if (hit) {
      if (f.mode === "hang") return void setTimeout(() => { if (!res.destroyed) json(200, today()); }, f.ms ?? 120000);
      if (f.mode === "reset") return void req.socket.destroy(); // соединение оборвано, запрос не обработан
      if (f.mode === "401") return json(401, { error: "нужен вход (логин и пароль) или ключ" });
      if (f.mode === "500") return json(500, { error: "внутренняя ошибка" });
      if (f.mode === "502") { res.writeHead(502, { "Content-Type": "text/html" }); return res.end("<html><body><h1>502 Bad Gateway</h1></body></html>"); }
      // Caddy при перезапуске сервера: 503 и 504 — без тела; 502json — ошибка самого сервера (распознавание голоса не удалось).
      if (f.mode === "503" || f.mode === "504") { res.writeHead(Number(f.mode)); return res.end(); }
      if (f.mode === "502json") return json(502, { error: "не получилось распознать голос, попробуйте ещё раз" });
      if (f.mode === "html200") { res.writeHead(200, { "Content-Type": "text/html" }); return res.end("<html><body>Вход в сеть Wi-Fi: примите условия</body></html>"); }
      if (f.mode === "empty200") { res.writeHead(200); return res.end(); }
      if (f.mode === "truncate") { // половина JSON и обрыв
        const s = JSON.stringify(today());
        res.writeHead(200, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(s) });
        res.write(s.slice(0, Math.floor(s.length / 2)));
        return void setTimeout(() => req.socket.destroy(), 30);
      }
      if (f.mode === "redirect") { res.writeHead(f.code ?? 308, { Location: f.to + req.url }); return res.end(); }
      // «reset-after»: сервер запрос выполнил, а ответ не дошёл (перезапуск при выкладке, обрыв VPN) — идёт дальше, в конце рвёт.
    }

    const d = srv.latency(p, req.method);
    if (d) await new Promise((r) => setTimeout(r, d));
    // Номер запроса (Idempotency-Key, как server/src/api/once.ts once): удачный ответ запоминается под «ключ входа + метод, путь, номер»,
    // повтор с тем же номером получает его, ничего не делая второй раз (srv.replies; rec.replay — ответ из запомненного).
    let rkId = null;
    const finish = (code, obj) => {
      rec.handled = true;
      if (rkId && code >= 200 && code < 300 && !rec.replay) srv.replies.set(rkId, obj);
      if (hit && f.mode === "reset-after") return void req.socket.destroy();
      json(code, obj);
    };

    if (req.method === "POST" && p === "/api/login") {
      if (srv.logins[body?.login] !== body?.password) return finish(401, { error: "неверный логин или пароль" });
      const token = `key-${srv.sessions.length + 1}`;
      srv.sessions.push({ token, label: body.label, login: body.login, ...(srv.testLogins[body.login] ? { test: srv.testLogins[body.login] } : {}) });
      return finish(200, { token });
    }
    if (!p.startsWith("/api/")) { res.writeHead(404); return res.end("нет такого адреса"); }
    const key = rec.auth.replace(/^Bearer\s+/i, "");
    if (key !== srv.token && !srv.sessions.some((s) => s.token === key)) return finish(401, { error: "нужен вход (логин и пароль) или ключ" });
    const rk = req.method !== "GET" ? req.headers["idempotency-key"] : undefined;
    rec.key = rk ?? "";
    if (rk) {
      rkId = `${key}
${req.method} ${p}${url.search} ${rk}`;
      if (srv.replies.has(rkId)) { rec.replay = true; return finish(200, srv.replies.get(rkId)); }
    }

    // Кто вошёл (как server/src/api/account.ts /api/me): у ключа тестового — его номер и is_test 1, у остальных — #1 и is_test 0.
    if (req.method === "GET" && p === "/api/me") {
      const s = srv.sessions.find((x) => x.token === key);
      return finish(200, { id: s?.test ?? 1, is_test: s?.test ? 1 : 0, admin: !s?.test, chat_id: null, access: { plan: s?.test ? "friend" : "owner" }, sessions: [] });
    }
    // Выход (как /api/logout): ключ больше не принимается.
    if (req.method === "POST" && p === "/api/logout") {
      srv.logouts.push(key);
      srv.sessions = srv.sessions.filter((x) => x.token !== key);
      if (key === srv.token) srv.token = "logged-out";
      return finish(200, { ok: true });
    }
    if (req.method === "GET" && p === "/api/today") return finish(200, today());
    // Версия данных (как server/src/sync.ts, GET /api/sync): у настоящего меняется при каждой правке; здесь — по содержимому дня,
    // так что любая перемена srv.state (правка, /__ctl, сброс набора) — новая версия. srv.noSync — старый сервер без ручки (404).
    if (req.method === "GET" && p === "/api/sync") {
      if (srv.noSync) return finish(404, { error: "нет такого адреса" });
      return finish(200, { v: `fake.${require("node:crypto").createHash("sha1").update(JSON.stringify(today())).digest("hex").slice(0, 12)}`, ...(srv.noPrefs ? {} : { wp: prefsOf(key).rev }) });
    }
    // Настройки виджета в учётной записи (как server/src/deskprefs.ts): rev растёт с каждой принятой правкой; ключ, который меняли
    // позже base, остаётся серверным (kept). srv.noPrefs — старый сервер без ручки (404).
    if (p === "/api/desktop/prefs") {
      if (srv.noPrefs) return finish(404, { error: "нет такого адреса" });
      const st = prefsOf(key);
      const user = srv.sessions.find((x) => x.token === key)?.test ?? 1;
      if (req.method === "GET") return finish(200, { user, rev: st.rev, at: st.at, prefs: st.prefs });
      if (!Number.isInteger(body?.base) || !body?.prefs || typeof body.prefs !== "object") return finish(400, { error: "неверный запрос" });
      // srv.prefsReject(k, v) — значение, которого настоящий сервер не знает (zod): вся правка — 400, как там.
      if (srv.prefsReject && Object.entries(body.prefs).some(([k, v]) => srv.prefsReject(k, v))) {
        (srv.prefsRejected ??= []).push(body);
        return finish(400, { error: "неверное значение" });
      }
      const applied = [], kept = [];
      for (const [k, v] of Object.entries(body.prefs)) {
        if ((st.revs[k] ?? 0) > (body.bases?.[k] ?? body.base)) { kept.push(k); continue; }
        const val = k === "keys" || k === "sections" ? { ...st.prefs[k], ...v } : v;
        if (JSON.stringify(val) === JSON.stringify(st.prefs[k])) continue;
        st.prefs[k] = val;
        applied.push(k);
      }
      if (applied.length) { st.rev++; st.at = new Date().toISOString(); for (const k of applied) st.revs[k] = st.rev; }
      (srv.prefsPosts ??= []).push(body);
      return finish(200, { user, rev: st.rev, at: st.at, prefs: st.prefs, kept });
    }
    if (req.method === "GET" && p === "/api/notices") {
      const after = Number(url.searchParams.get("after")) || 0;
      return finish(200, srv.notices.filter((n) => n.id > after).sort((a, b) => b.id - a.id));
    }
    if (req.method === "GET" && p === "/api/events") return finish(200, []);
    // Уведомление о существующем плане. У него нет исходного /api/input, ответ задаёт сценарий.
    if (req.method === "POST" && /^\/api\/events\/\d+\/notice$/.test(p)) {
      const reply = srv.nextNoticeEdit;
      srv.nextNoticeEdit = null;
      return reply ? finish(200, reply) : finish(404, { error: "Нет ответа на правку плана" });
    }
    // Погода (weather.js): что задано через /__ctl {"weather": {...}}; без города — null.
    if (req.method === "GET" && p === "/api/weather") return finish(200, { weather: srv.weather ?? null });
    // Свой порядок задач (перетащили строку в виджете): ids сверху вниз → pos 0, 1, 2… (как server/src/api/plans.ts).
    if (req.method === "POST" && p === "/api/tasks/order") {
      const ids = Array.isArray(body?.ids) ? body.ids : [];
      if (!ids.length) return finish(400, { error: "нужно ids" });
      let n = 0;
      for (const t of srv.state.tasks ?? []) { const i = ids.indexOf(t.id); if (i >= 0) { t.pos = i; n++; } }
      return finish(200, { ok: true, ordered: n });
    }
    let m;
    if (req.method === "POST" && (m = p.match(/^\/api\/tasks\/(\d+)$/))) {
      const id = Number(m[1]);
      const t = srv.state.tasks?.find?.((x) => x.id === id);
      if (body?.status === "done" && t) { srv.state.tasks = srv.state.tasks.filter((x) => x !== t); (srv.done ??= []).push(t); srv.xp += 10; }
      if (body?.status === "open") { const i = (srv.done ?? []).findIndex((x) => x.id === id); if (i >= 0) { srv.state.tasks.push(...srv.done.splice(i, 1)); srv.xp -= 10; } }
      return finish(200, { ok: true });
    }
    // «⏰ Позже» (как server/src/api/habits.ts): GET — что успевает до 00:00 по часам стенда, POST {day, in | at} — отложить (srv.snoozes).
    if ((req.method === "GET" || req.method === "POST") && (m = p.match(/^\/api\/habits\/(\d+)\/snooze$/))) {
      const hb = srv.state.habits?.find?.((x) => x.id === Number(m[1]));
      const now = srv.now(), min = now.getHours() * 60 + now.getMinutes(), day = (req.method === "GET" ? url.searchParams.get("day") : body?.day) ?? dayKey(now);
      if (!hb) return finish(409, { error: "Нет такой привычки." });
      if (day !== dayKey(now)) return finish(409, { error: day < dayKey(now) ? "Этот день уже закончился — отложить нельзя." : "Отложить можно только на сегодня." });
      if (hb.status) return finish(409, { error: `${hb.title} — уже отмечено.` });
      if (req.method === "GET") {
        const hours = [];
        for (let h = Math.floor(min / 60) + 1; h <= 23; h++) hours.push(`${pad(h)}:00`);
        return finish(200, { steps: [15, 30, 60, 120].filter((x) => min + x < 1440), hours, now: hm(now) });
      }
      const rel = Number.isInteger(body?.in) && body.in >= 1 && body.in <= 1440, abs = typeof body?.at === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(body.at);
      if (rel === abs || (body?.in !== undefined && !rel) || (body?.at !== undefined && !abs)) return finish(400, { error: "нужно in (минут) или at (ЧЧ:ММ)" });
      const due = rel ? min + body.in : Number(body.at.slice(0, 2)) * 60 + Number(body.at.slice(3));
      if (due <= min) return finish(409, { error: "Это время уже прошло — выберите позже." });
      if (due >= 1440) return finish(409, { error: "До 00:00 уже не успеть — выберите время раньше." });
      const at = `${pad(Math.floor(due / 60))}:${pad(due % 60)}`;
      // Последнее «Позже» заменяет прежнее (cancelReminders на сервере).
      srv.snoozes = [...(srv.snoozes ?? []).filter((x) => !(x.id === hb.id && x.day === day)), { id: hb.id, day, in: body.in, at: body.at, due: at }];
      return finish(200, { text: `⏰ ${hb.title} — напомню в ${at}. Не отметите до 00:00 — поставлю минус.`, at });
    }
    // Группа привычек (как server/src/api/habits.ts): «Всё сделано» — отметить все неотмеченные за день; «⏰ Позже» — те же шаги,
    // что у привычки (srv.snoozes, запись { group }). Группы нет, не её день, пауза, уже отвечена — 409 словами.
    if ((m = p.match(/^\/api\/habit-groups\/(\d+)\/(mark|snooze)$/)) && (req.method === "POST" || (req.method === "GET" && m[2] === "snooze"))) {
      const g = groupViews(srv.state)?.find((x) => x.id === Number(m[1]));
      const now = srv.now(), min = now.getHours() * 60 + now.getMinutes(), day = (req.method === "GET" ? url.searchParams.get("day") : body?.day) ?? dayKey(now);
      if (!g) return finish(409, { error: "Нет такой группы." });
      if (day !== dayKey(now)) return finish(409, { error: "Этот день уже закончился." });
      if (g.paused) return finish(409, { error: `Группа «${g.title}» на паузе.` });
      if (!g.total) return finish(409, { error: `Сегодня не день группы «${g.title}».` });
      if (m[2] === "mark") {
        const rows = g.left.map((id) => srv.state.habits.find((h) => h.id === id));
        if (!rows.length) return finish(200, { ok: true, text: `В группе «${g.title}» всё уже отмечено.`, undo: null, marked: [], failed: [], group: g });
        for (const hb of rows) {
          hb.status = "done";
          if (hb.need > 1) hb.count = hb.need;
          hb.at_time = hm(now);
          hb.at_day = null;
          hb.streak = (hb.streak ?? 0) + 1;
          srv.xp += 5;
        }
        srv.snoozes = (srv.snoozes ?? []).filter((x) => x.group !== g.id && !rows.some((h) => h.id === x.id));
        return finish(200, { ok: true, text: `✅ ${g.title}: отметила все ${g.total}.`, undo: null, marked: rows.map((h) => h.id), failed: [], group: groupViews(srv.state).find((x) => x.id === g.id) });
      }
      if (g.over) return finish(409, { error: `${g.title} — уже отмечено.` });
      if (req.method === "GET") {
        const hours = [];
        for (let h = Math.floor(min / 60) + 1; h <= 23; h++) hours.push(`${pad(h)}:00`);
        return finish(200, { steps: [15, 30, 60, 120].filter((x) => min + x < 1440), hours, now: hm(now) });
      }
      const rel = Number.isInteger(body?.in) && body.in >= 1 && body.in <= 1440, abs = typeof body?.at === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(body.at);
      if (rel === abs) return finish(400, { error: "нужно in (минут) или at (ЧЧ:ММ)" });
      const due = rel ? min + body.in : Number(body.at.slice(0, 2)) * 60 + Number(body.at.slice(3));
      if (due <= min) return finish(409, { error: "Это время уже прошло — выберите позже." });
      if (due >= 1440) return finish(409, { error: "До 00:00 уже не успеть — выберите время раньше." });
      const at = `${pad(Math.floor(due / 60))}:${pad(due % 60)}`;
      srv.snoozes = [...(srv.snoozes ?? []).filter((x) => !(x.group === g.id && x.day === day)), { group: g.id, day, in: body.in, at: body.at, due: at }];
      return finish(200, { text: `⏰ ${g.title} — напомню в ${at}.`, at });
    }
    if (req.method === "POST" && (m = p.match(/^\/api\/habits\/(\d+)\/(mark|unmark)$/))) {
      const hb = srv.state.habits?.find?.((x) => x.id === Number(m[1]));
      // «Ещё нет» / прежнее «Позже» (status later) — как pipeline.habitLater: отметки нет, только ответ.
      if (m[2] === "mark" && body?.status === "later") {
        return finish(200, { text: hb ? `⏳ ${hb.title} — хорошо, спрошу ещё раз в 23:00. Не отметите до 00:00 — поставлю минус.` : "Нет такой привычки." });
      }
      // Отметка снимает отложенное «Позже» этой привычки (как markHabit на сервере).
      if (hb && m[2] === "mark") srv.snoozes = (srv.snoozes ?? []).filter((x) => x.id !== hb.id);
      // ×N (как stepMark на сервере): step 1 — ещё одна отметка (у сделанного дня — ничего), −1 — снять последнюю (пропуск — снять
      // пропуск); status «done» у ×N — тоже одна отметка. Сделано — только при count >= need. Ответ — {text, count, need, status}.
      const need = Number.isInteger(hb?.need) && hb.need > 1 ? hb.need : 1;
      const step = body?.step === 1 || body?.step === -1 ? body.step : m[2] === "mark" && need > 1 && (body?.status ?? "done") === "done" ? 1 : 0;
      let text = "Отметила ✓";
      if (hb) {
        const was = hb.status === "done";
        const had = hb.status === "skipped" ? 0 : was ? need : Math.min(need, Number(hb.count) || 0);
        if (m[2] === "unmark") { hb.status = null; if (need > 1) hb.count = 0; }
        else if (step === 1 && was) text = `${hb.title} — уже отмечено ${need}/${need}.`;
        else if (step === -1 && !had && !hb.status) text = `${hb.title} — отметок нет.`;
        else if (step) {
          hb.count = hb.status === "skipped" && step === -1 ? 0 : Math.max(0, Math.min(need, had + step));
          hb.status = hb.count >= need ? "done" : null;
          text = step === -1 ? `↩ ${hb.title}: ${hb.count}/${need}` : `${hb.status ? "✅" : "◐"} ${hb.title}: ${hb.count}/${need}`;
        } else { hb.status = body?.status ?? "done"; if (need > 1) hb.count = hb.status === "done" ? need : 0; }
        hb.at_time = hb.status ? hm(srv.now()) : null; // когда отметили (сервер: markTime), «ЧЧ:ММ»
        hb.at_day = null;
        srv.xp += (hb.status === "done" ? 5 : 0) - (was ? 5 : 0);
        // Серия как на сервере (habits.ts streak): сегодняшняя отметка «сделано» продлевает её на день, снятие — убирает этот день.
        hb.streak = Math.max(0, (hb.streak ?? 0) + (hb.status === "done" ? 1 : 0) - (was ? 1 : 0));
      }
      if (m[2] === "unmark") return finish(200, { undo: null });
      // Отметка закрыла группу привычки — реплика группы: в text (с новой строки) и отдельно в group_line, как сервер.
      const grp = hb?.group_id != null ? groupViews(srv.state)?.find((x) => x.id === hb.group_id) : null;
      const group_line = grp?.closed && hb.status === "done" ? `${grp.title} — закрыто: ${grp.done} из ${grp.total} ✓` : undefined;
      if (group_line) text += `\n${group_line}`;
      return finish(200, { text, count: hb ? (hb.status === "skipped" ? 0 : hb.status === "done" ? need : Math.min(need, Number(hb.count) || 0)) : 0, need, status: hb?.status ?? null, ...(group_line ? { group_line } : {}) });
    }
    if (req.method === "POST" && (p === "/api/input" || p === "/api/voice")) {
      // Как настоящий: повтор с тем же id второй раз не записывается.
      if (body?.id && srv.messages.has(body.id)) return finish(200, srv.messages.get(body.id));
      const r = inputReply(String(body?.text ?? ""), 1001 + (srv.inputs?.length ?? 0))
        ?? { text: `Записала: ${String(body?.text ?? "").slice(0, 80)}`, emotion: "happy", changes: [], messageId: srv.messages.size + 1 };
      if (body?.id) srv.messages.set(body.id, r);
      (srv.inputs ??= []).push(body);
      return finish(200, r);
    }
    if (req.method === "POST" && (p === "/api/correct" || p === "/api/correct/manual")) {
      const manual = p === "/api/correct/manual";
      if (!manual) (srv.corrects ??= []).push(body);
      const text = typeof body?.text === "string" ? body.text.trim() : "";
      const badId = body?.id !== undefined && (typeof body.id !== "string" || !body.id || body.id.length > 80);
      if (!Number.isInteger(body?.messageId) || badId || (manual ? !body.ref || !body.seen || !body.set || !body.id : !text || text.length > 500)) return finish(400, { error: "неверный запрос" });
      const a = srv.answers.get(body.messageId);
      if (!a) return finish(404, { error: "нет такого ответа" });
      if (body.id && srv.corrections.has(body.id)) return finish(200, { ...srv.corrections.get(body.id), duplicate: true });
      const r = correctReply(a, body.messageId, text, manual ? body : null, body.target);
      if (body.id) srv.corrections.set(body.id, r);
      return finish(200, r);
    }
    // Пачка счётчиков фич (desktop/src/usage.js); srv.usageStatus — ответить ошибкой (404 старого сервера, 429, 500).
    if (req.method === "POST" && p === "/api/events/usage") {
      (srv.usage ??= []).push({ counts: body?.counts, client: rec.client });
      if (srv.usageStatus) return finish(srv.usageStatus, { error: "нет такого адреса" });
      return finish(200, { ok: true, accepted: Object.keys(body?.counts ?? {}).length, dropped: 0 });
    }
    if (req.method === "POST" && p === "/api/rate") { (srv.rates ??= []).push(body); return finish(200, { text: "Спасибо" }); }
    if (req.method === "POST" && p === "/api/undo") {
      (srv.undos ??= []).push(body);
      // Отмена ответа с карточками убирает его записи: поправка после неё — «уже отменён».
      const a = srv.answers.get(body?.messageId);
      if (a && !a.undone) { a.undone = true; for (const k of a.keys) srv.records.delete(k); }
      return finish(200, { text: "Отменила" });
    }
    if (req.method === "POST") { (srv.posts ??= []).push({ p, body }); return finish(200, { ok: true, text: "Готово" }); }
    return finish(404, { error: "нет такого адреса" });
  });
  srv.server = server;
  srv.listen = (port = 0, host = "127.0.0.1") => new Promise((ok) => server.listen(port, host, () => { srv.url = `http://${host}:${server.address().port}`; ok(srv); }));
  srv.close = () => new Promise((ok) => { server.closeAllConnections?.(); server.close(() => ok()); });
  return srv;
}

module.exports = { create, DATASETS, dayKey, dayPlus };
