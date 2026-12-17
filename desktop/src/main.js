// Горничная на ПК: главное окно, виджет поверх всех окон, быстрый ввод, трей, трекер ПК.
// Ключ и адрес сервера хранятся в userData/settings.json (ключ — зашифрован защитой Windows, safeStorage); запросы к серверу идут только отсюда.
// Окна ключа не видят: им отдаётся только признак hasToken; адрес и ключ меняет только окно настроек программы.

const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, screen, nativeImage, Notification, shell, safeStorage, powerMonitor, nativeTheme, session } = require("electron");
const { addMissingGames, createTracker, foreground, isSkipped, localDay, MORE_GAMES, STEP_MS } = require("./activity.js");
const { iconKey, newIcons } = require("./icons.js");
const { createUpdates } = require("./updates.js");
const { canAutoInstall } = require("./update-guards.js");
const { createUpdateReporter } = require("./update-status.js");
const { createUsage, USAGE_EVERY_MS } = require("./usage.js");
const { createCrashes, CRASH_EVERY_MS } = require("./crashes.js");
const { QUICK_OPTS, hwndOf, nativeWin32, createQuickFocus } = require("./quickwin.js");
const { createDeskPrefs, CHECK_MS: PREFS_CHECK_MS } = require("./deskprefs.js");

// Сервер по умолчанию (23.11.2026): установленная программа сразу смотрит на настоящий сервер, в разработке — на свой.
// Раньше у новой установки был localhost:3000, и вход из виджета (без поля адреса) всегда писал «Нет связи с сервером».
const SERVER_DEFAULT = "https://187-126-11-122.sslip.io";
// Свои адреса сервера (ревью 03.12.2026, Б-04): только на них (и с http://имя на https://имя того же хоста) программа переезжает сама,
// когда сервер перенаправляет запрос, — guard.js moveOk. Свой домен (Б-02): дописать его сюда и выпустить программу до того, как
// Caddy начнёт перенаправлять на него (docs/ВЫКЛАДКА.md, «HTTPS»), иначе программы останутся на старом адресе.
const SERVER_HOMES = [SERVER_DEFAULT];
const guard = require("./guard.js");
const DEV_SERVER = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i;
/** «Не считать ближайший час» (меню значка, И-03): пауза учёта времени. */
const PAUSE_MS = 60 * 60_000;
const DEFAULTS = {
  server: app.isPackaged ? SERVER_DEFAULT : "http://localhost:3000",
  token: "",
  widget: { show: true, x: null, y: null, display: null, opacity: 0.92, side: "right", size: "m", sections: { next: true, habits: true, tasks: true } },
  // Учёт времени за ПК (решение 62, 04.12.2026, ревью Б-05): у новой установки выключен, пока человек не ответил «Да» на вопрос
  // виджета (consent: "ask" — ещё не ответил, "yes", "no"). У тех, кто стоял до вопроса, в файле consent нет — считается, как было.
  tracker: { enabled: false, consent: "ask", games: ["dota2.exe", "cs2.exe", "VALORANT-Win64-Shipping.exe", "League of Legends.exe", "GenshinImpact.exe", "Minecraft.Windows.exe", ...MORE_GAMES] },
  keys: { quick: "Alt+Shift+Space" },
  autostart: true,
  autoUpdate: true,
};

// Настройки лежат в одной папке и в разработке, и в установленной программе (иначе после установки пропал бы ключ).
app.setPath("userData", path.join(app.getPath("appData"), "maid-desktop"));

// Запуск вместе с Windows — только у установленной программы (в разработке это был бы electron.exe).
function applyAutostart() {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: Boolean(settings.autostart), path: process.execPath, args: ["--hidden"] });
}

const WIDGET_W = 620;
// Панель виджета внутри окна: у нижнего края, справа (горничная слева — слева). С запасом на тень.
const PANEL_W = 340;
const PANEL_H = 400;
// Панель можно вытянуть вниз за правый нижний угол (widget-resize): окно выше на столько же, сколько панель (CSS: высота панели — 100vh − 380).
// Прибавка к высоте запоминается в settings.widget.extra; 0 — исходный размер.
const WIDGET_H = 760;
const CLOCK_LEFT = 8; // левый край развёрнутых «Планов на день» в окне (CSS .plan-clock: right 342 + ширина 270)
const extraH = () => Math.max(0, Math.round(settings.widget.extra ?? 0));
// Высота панели по содержимому (ревью Д-02, 04.12.2026): пока панель не тянули рукой, виджет сам просит высоту под свои строки
// (widget-resize «fit»): от исходной (WIDGET_H − 380 = 380 px) до FIT_PANEL. Тянули уголок — высота ручная (widget.hand),
// двойной щелчок по ручке — снова по содержимому. Старые настройки: прибавка уже есть — значит, тянули рукой.
const FIT_PANEL = 540;
const PANEL_BASE = WIDGET_H - 380; // высота панели без прибавки (CSS .w: max(380px, 100vh − 380px))
const handSized = () => settings.widget.hand ?? extraH() > 0;
const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
/** @type {any} DEFAULTS и поля с диска, которых в DEFAULTS нет (testId, homeTokenEnc…) — для проверки типов (typecheck.cjs). */
let settings = structuredClone(DEFAULTS);
// Зашифрованный ключ из файла, пока он не расшифровался (защита Windows бывает недоступна в первые секунды после
// установки или входа): token() пробует ещё раз при каждом запросе, а saveSettings его не теряет.
let tokenEnc = "";
let tokenFailed = false; // уже не расшифровывался — удачу стоит записать в журнал
function token() {
  if (!settings.token && tokenEnc) {
    try {
      settings.token = safeStorage.decryptString(Buffer.from(tokenEnc, "base64"));
      tokenEnc = "";
      if (tokenFailed) maidLog("ключ расшифровался с повторной попытки");
    } catch (e) {
      tokenFailed = true;
      maidLog("ключ не расшифровался:", e?.message ?? e);
    }
  }
  // Ключ сервера — только латиница, цифры и знаки (base64url). Другое (до 0.1.30 в поле «Ключ» вписывали что угодно, например
  // пароль по-русски) fetch не отправит: виджет писал «нет связи», а сайт в окне — «non ISO-8859-1 code point». Такой ключ — не вход.
  if (settings.token && !keyOk(settings.token)) {
    maidLog("ключ программы испорчен (не латиница) — нужен вход заново");
    settings.token = "";
    loginStale = true;
    saveSettings();
  }
  return settings.token;
}
const keyOk = (t) => typeof t === "string" && /^[\x21-\x7e]{1,4000}$/.test(t);
// Журнал программы для разбора сбоев: userData/maid.log, без ключа и содержимого; больше 200 КБ — начинается заново.
const logFile = () => path.join(app.getPath("userData"), "maid.log");
const logged = new Map(); // одна и та же строка — не чаще раза в минуту
function maidLog(...a) {
  const line = a.join(" ");
  if (Date.now() - (logged.get(line) ?? 0) < 60_000) return;
  logged.set(line, Date.now());
  try {
    if ((fs.statSync(logFile(), { throwIfNoEntry: false })?.size ?? 0) > 200_000) fs.rmSync(logFile());
    fs.appendFileSync(logFile(), `${new Date().toISOString()} ${line}
`);
  } catch (e) {
    // Основной журнал не пишется — запасной рядом, со своим номером процесса, и почему.
    try { fs.appendFileSync(logFile().replace(/\.log$/, `-${process.pid}.log`), `${new Date().toISOString()} [${e?.code ?? e}] ${line}
`); } catch { /* журнал не обязателен */ }
  }
}
// --- настройки на диске (каталог 05, «Настройки программы на диске») ---
// Файл настроек не затирается молча: метка BOM (Блокнот, PowerShell) срезается; файл занят (антивирус, копирование) — несколько
// попыток с паузой, потом программа работает с умолчаниями в памяти и на диск не пишет, пока файл не прочитается (rereadSettings);
// не разбирается (пустой, оборван, «null») — сначала копия рядом (settings.json.bad-<время>), потом запасная копия
// settings.json.bak (её пишет каждая удачная запись), и только потом умолчания.
const SETTINGS_READ_PAUSE_MS = [100, 250, 500]; // паузы между попытками прочитать занятый файл при запуске (~0,85 с)
const SETTINGS_SAVE_PAUSE_MS = [100, 300]; // паузы между попытками записать
const SETTINGS_REREAD_MS = [2_000, 5_000, 15_000, 30_000, 60_000]; // файл не прочитался — когда пробовать снова (дальше раз в минуту)
const SETTINGS_RESAVE_MS = [2_000, 10_000, 30_000, 60_000]; // запись не удалась — когда повторить сама (дальше — до следующей правки)
/** Тексты человеку, когда записать настройки на диск не вышло (вместо «EPERM: operation not permitted, rename …»). */
const SAVE_FAIL = "Настройки действуют, но записать их на диск не вышло: файл настроек занят или защищён от записи. Программа попробует ещё раз сама.";
const LOGIN_SAVE_FAIL = "Вход выполнен, но запомнить его на диске не вышло: файл настроек занят или защищён от записи. Программа попробует ещё раз сама. Если не выйдет, после перезапуска войдите снова.";
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** Текст файла без метки BOM; null — файла нет. Не читается (занят) — ещё попытки с паузами pauses, потом ошибка. */
function readSettingsText(file, pauses = SETTINGS_READ_PAUSE_MS) {
  for (let i = 0; ; i++) {
    try {
      return fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
    } catch (e) {
      if (e?.code === "ENOENT") return null;
      if (i >= pauses.length) throw e;
      sleepSync(pauses[i]);
    }
  }
}
/** Настройки из текста: объект или null (пусто, оборвано, «null», не объект). */
function parseSettings(text) {
  try { const s = JSON.parse(text); return isObj(s) ? s : null; } catch { return null; }
}
/** Испорченный файл: сначала копия рядом (не вышла — ошибка, файл не трогаем), потом запасная копия .bak (useBak); её нет — {} (умолчания). */
function keepBadSettings(file, useBak = true) {
  const bad = `${file}.bad-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  fs.copyFileSync(file, bad);
  let bak = null;
  if (useBak) try { const t = readSettingsText(file + ".bak", []); bak = t === null ? null : parseSettings(t); } catch { /* запасной нет */ }
  maidLog("настройки испорчены — копия", path.basename(bad) + ",", bak ? "взяты из запасной копии" : "запасной копии нет, начинаю с умолчаний");
  settingsNote = bak
    ? "Файл настроек программы испортился. Настройки взяты из запасной копии."
    : `Файл настроек программы испортился, программа начала с настроек по умолчанию. Если вход пропал, войдите снова. Старый файл сохранён рядом: ${path.basename(bad)}.`;
  // Запасной нет — умолчания; учёт — как у первого запуска (firstRunTracker): «Нет», сказанное до порчи файла, не превращается
  // в молчаливый учёт, а у того, кто уже считал (дни на диске), — как было.
  return bak ?? { tracker: firstRunTracker() };
}
/** Значения не того типа (файл правили руками) — к умолчаниям, иначе падал запуск (Б-5): горячие клавиши — строки, место виджета —
 *  числа или пусто, прибавка к высоте — не выше экрана. */
function tidySettings() {
  const w = settings.widget;
  for (const k of ["x", "y"]) if (w[k] != null && !Number.isFinite(w[k])) w[k] = null;
  if (w.x == null || w.y == null) w.x = w.y = null;
  if (w.extra !== undefined) {
    let most = 2000;
    try { most = Math.max(...screen.getAllDisplays().map((d) => d.workArea.height)) - PANEL_H - 150; } catch { /* экранов ещё нет */ }
    w.extra = Number.isFinite(w.extra) ? Math.min(Math.max(0, w.extra), Math.max(0, most)) : 0;
  }
  if (w.hand !== undefined && typeof w.hand !== "boolean") delete w.hand; // высота «рукой» или по содержимому (fitWidget)
  if (!(Number.isFinite(w.opacity) && w.opacity > 0 && w.opacity <= 1)) w.opacity = DEFAULTS.widget.opacity;
  if (!isObj(w.sections)) w.sections = { ...DEFAULTS.widget.sections };
  // Пустая строка — сочетание выключено (очистили поле в окне настроек): так и остаётся, не к умолчанию.
  settings.keys = { quick: typeof settings.keys.quick === "string" ? settings.keys.quick : DEFAULTS.keys.quick };
  if (!Array.isArray(settings.tracker.games) || settings.tracker.games.some((g) => typeof g !== "string")) settings.tracker.games = [...DEFAULTS.tracker.games];
  // «Не считать» (список программ) и конец паузы учёта (И-03): не того типа — убрать; пауза дальше часа (правили руками) — час.
  if (settings.tracker.skip !== undefined && !(Array.isArray(settings.tracker.skip) && settings.tracker.skip.every((g) => typeof g === "string"))) delete settings.tracker.skip;
  const pu = settings.tracker.pauseUntil;
  if (pu !== undefined && !Number.isFinite(pu)) delete settings.tracker.pauseUntil;
  else if (pu > Date.now() + PAUSE_MS) settings.tracker.pauseUntil = Date.now() + PAUSE_MS;
  if (typeof settings.server !== "string") settings.server = DEFAULTS.server;
  settings.autoUpdate = settings.autoUpdate !== false;
}
/** Учёт времени за ПК (решение 62, ревью Б-05): ответ на вопрос (tracker.consent) из файла. Нет ответа в файле — программа стояла до
 *  вопроса: считает, как было (по умолчанию тогда считала), и не спрашивает. «Ещё не ответил» и «Нет» — не считает. */
function trackerConsent(tr) {
  if (!TRACK_CONSENT.includes(tr.consent)) {
    delete settings.tracker.consent;
    settings.tracker.enabled = tr.enabled !== false;
  } else if (tr.consent !== "yes") settings.tracker.enabled = false;
}
const TRACK_CONSENT = ["ask", "yes", "no"];
/** Учёт времени без файла настроек (первый запуск) или с испорченным файлом без запасной копии: дни учёта на диске есть — программа
 *  уже стояла и считала, как было, без вопроса (ответа в файле нет); нет — вопрос, до ответа не считает. */
function firstRunTracker() {
  return countedBefore() ? { enabled: true } : { enabled: false, consent: "ask" };
}
/** Дни учёта на диске (userData/activity/ГГГГ-ММ-ДД.json): программа уже считала время. */
function countedBefore() {
  try { return fs.readdirSync(path.join(app.getPath("userData"), "activity")).some((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)); } catch { return false; }
}
/** Файл настроек есть, но не прочитался (занят): снимок настроек, с которых программа начала, — до перечитывания на диск не пишем. */
let settingsUnread = null;
let rereadTimer = null, rereadN = 0;
/** Что сказать человеку после запуска (файл настроек был испорчен) — один раз, уведомлением. */
let settingsNote = "";
function loadSettings() {
  const file = settingsFile();
  let s;
  try {
    const text = readSettingsText(file);
    if (text === null) { // первый запуск
      settings = structuredClone(DEFAULTS);
      settings.tracker = { games: settings.tracker.games, ...firstRunTracker() };
      return;
    }
    s = parseSettings(text) ?? keepBadSettings(file);
  } catch (e) {
    maidLog("настройки не прочитались:", e?.code ?? e?.message ?? e, "— на диск не пишу, пока не прочитаются");
    settings = structuredClone(DEFAULTS);
    settingsUnread = structuredClone(settings);
    rereadSoon();
    return;
  }
  try {
    applySettings(s);
  } catch (e) {
    // Разобрался, но не применился (не должно быть после tidySettings) — как испорченный: копия рядом, умолчания.
    maidLog("настройки не разобрались:", e?.message ?? e);
    settings = structuredClone(DEFAULTS);
    try { keepBadSettings(file, false); } catch { settingsUnread = structuredClone(settings); rereadSoon(); }
  }
}
function applySettings(s) {
  const part = (k) => (isObj(s[k]) ? s[k] : {});
  settings = { ...DEFAULTS, ...s, widget: { ...DEFAULTS.widget, ...part("widget") }, tracker: { ...DEFAULTS.tracker, ...part("tracker") }, keys: { ...DEFAULTS.keys, ...part("keys") } };
  trackerConsent(part("tracker"));
  tidySettings();
  // Окно виджета стало шире слева (там облачко): панель остаётся там, где её поставили.
  if (settings.widget.x != null && settings.widget.width !== WIDGET_W) settings.widget.x -= WIDGET_W - (Number(settings.widget.width) || 340);
  settings.widget.width = WIDGET_W;
  // Ключ в файле — зашифрованный (tokenEnc); старый открытый перешифруется при первом сохранении. tokenEnc из настроек убирается
  // до token(): испорченный ключ token() стирает и сразу записывает — иначе он лёг бы на диск снова (С-9).
  delete settings.tokenEnc;
  if (s.tokenEnc) {
    settings.token = "";
    tokenEnc = String(s.tokenEnc);
    token();
  }
  // Установленная программа с адресом для разработки (новые установки до 0.1.87) — на настоящий сервер.
  if (app.isPackaged && DEV_SERVER.test(String(settings.server ?? ""))) {
    maidLog("адрес сервера был для разработки:", settings.server, "→", SERVER_DEFAULT);
    settings.server = SERVER_DEFAULT;
    saveSettings();
  }
  delete settings.siteTokenEnc; // до 0.1.34 у сайта был свой вход — теперь один ключ на программу
  // Тестовый аккаунт (settings:enter-test): номер — целое число, свой ключ — строка; другое (правили руками) — не тест.
  if (settings.testId !== undefined && !(Number.isInteger(settings.testId) && settings.testId > 0)) delete settings.testId;
  if (settings.homeTokenEnc !== undefined && typeof settings.homeTokenEnc !== "string") delete settings.homeTokenEnc;
  if (settings.homeServer !== undefined && !serverBase(settings.homeServer)) delete settings.homeServer;
  // Отложенный свой ключ без номера теста — «сирота» (правили руками, старая сборка писала их двумя записями): программа не в тесте,
  // её ключ и есть свой — сирота при возврате подменил бы его старым.
  if (!settings.testId && (settings.homeTokenEnc !== undefined || settings.homeServer !== undefined)) {
    maidLog("тестовый: отложенный ключ без теста — убран");
    delete settings.homeTokenEnc;
    delete settings.homeServer;
  }
  // До 0.1.38 программам из Store и без своего значка уходил серый «программа» — разослать значки заново (icons.js).
  if ((settings.tracker.iconsVer ?? 1) < 2) {
    settings.tracker.iconsSent = [];
    settings.tracker.iconsVer = 2;
    saveSettings();
  }
  // До 0.1.45 «Сколько задач видно» выбиралось из 4 / 6 / 10 — теперь числом, по умолчанию 100: прежний выбор сбросить один раз.
  if ((settings.widget.taskCountVer ?? 1) < 2) {
    if ([4, 6, 10].includes(settings.widget.taskCount)) delete settings.widget.taskCount;
    settings.widget.taskCountVer = 2;
    saveSettings();
  }
  // До 29.11.2026 плашка погоды в шапке виджета была видна до полудня — теперь по умолчанию выключена: прежний выбор сбросить один раз.
  if ((settings.widget.weatherChipVer ?? 1) < 2) {
    delete settings.widget.weatherChip;
    settings.widget.weatherChipVer = 2;
    saveSettings();
  }
  // До 0.1.44 Hearthstone и Deadlock в списке игр не было — новый трекер писал их в программы. Дописать один раз.
  if ((settings.tracker.gamesVer ?? 1) < 2) {
    settings.tracker.games = addMissingGames(settings.tracker.games ?? []);
    settings.tracker.gamesVer = 2;
    saveSettings();
  }
  if (s.token && canEncrypt()) saveSettings();
}
function rereadSoon() {
  clearTimeout(rereadTimer);
  rereadTimer = setTimeout(() => { rereadTimer = null; if (!rereadSettings(true)) rereadSoon(); }, SETTINGS_REREAD_MS[Math.min(rereadN++, SETTINGS_REREAD_MS.length - 1)]);
}
/** Файл настроек, не прочитавшийся при запуске, прочитать снова: настройки с диска, поверх — то, что поменяли с тех пор в памяти
 *  (вход, место виджета, правка настроек). save — записать итог (из saveSettings — не нужно, она запишет сама). true — прочитался. */
function rereadSettings(save) {
  if (!settingsUnread) return true;
  try { if (readSettingsText(settingsFile(), []) === null) { settingsUnread = null; return true; } } catch { return false; }
  const mem = settings, base = settingsUnread;
  settingsUnread = null;
  clearTimeout(rereadTimer);
  rereadTimer = null;
  loadSettings();
  if (settingsUnread) { settings = mem; settingsUnread = base; return false; }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  let changed = false;
  for (const k of new Set([...Object.keys(mem), ...Object.keys(base)])) {
    if (same(mem[k], base[k])) continue;
    changed = true;
    if (isObj(mem[k]) && isObj(base[k]) && isObj(settings[k])) {
      for (const j of new Set([...Object.keys(mem[k]), ...Object.keys(base[k])])) {
        if (same(mem[k][j], base[k][j])) continue;
        if (mem[k][j] === undefined) delete settings[k][j];
        else settings[k][j] = mem[k][j];
      }
    } else if (mem[k] === undefined) delete settings[k];
    else settings[k] = mem[k];
  }
  if (mem.token !== base.token) tokenEnc = ""; // вошли, пока файл был занят: ключ — новый
  maidLog("настройки прочитались с повторной попытки");
  tellSettingsNote();
  setTimeout(afterReread, 0); // после того, кто сейчас записывает (вход, перетаскивание), — не посреди него
  if (save && changed) saveSettings();
  return true;
}
/** Файл настроек был испорчен (keepBadSettings) — сказать человеку один раз, уведомлением. */
function tellSettingsNote() {
  if (!settingsNote) return;
  try { new Notification({ title: "Горничная", body: settingsNote }).show(); } catch (e) { maidLog("уведомление не показалось:", e?.message ?? e); }
  settingsNote = "";
}
/** Настройки перечитались (будильник или перед записью): меню значка, клавиши, место виджета, окна — по ним. */
function afterReread() {
  if (tray) refreshTray();
  registerKeys();
  startTracker(); // учёт — по прочитанному: файл был занят, и до него программа не считала и не спрашивала
  armPause();
  if (widget && !widget.isDestroyed() && !drag) widget.setBounds(widgetBounds());
  broadcast("changed", null);
}
const canEncrypt = () => { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } };
/** Записать файл и дождаться диска (иначе после выключения света файл бывает пустым). */
function writeDurable(file, text) {
  const fd = fs.openSync(file, "w");
  try {
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
let resaveTimer = null, resaveN = 0;
/** Записать настройки на диск. Не бросает: true — записано; false — не вышло (файл занят, «только для чтения», диск полон, файл
 *  ещё не прочитался) — в журнал, повтор сама через SETTINGS_RESAVE_MS; настройки в памяти уже действуют, вызывающий доводит своё
 *  действие до конца и, если нужно, говорит человеку SAVE_FAIL. */
function saveSettings() {
  if (settingsUnread && !rereadSettings(false)) {
    maidLog("настройки ещё не прочитались — на диск не пишу");
    resaveSoon();
    return false;
  }
  // Без защиты Windows (редко: другой пользователь, сломанный профиль) ключ остаётся как был — иначе пропал бы вход.
  const out = { ...settings };
  if (out.token && canEncrypt()) {
    out.tokenEnc = safeStorage.encryptString(out.token).toString("base64");
    delete out.token;
  } else if (!out.token && tokenEnc) {
    out.tokenEnc = tokenEnc; // ещё не расшифрован — оставить как был, иначе вход пропадёт
    delete out.token;
  }
  const text = JSON.stringify(out, null, 2);
  // Через временный файл: если установщик обновления оборвёт программу на записи, старый файл останется целым.
  const file = settingsFile(), tmp = file + ".tmp";
  for (let i = 0; ; i++) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      writeDurable(tmp, text);
      fs.renameSync(tmp, file);
      break;
    } catch (e) {
      if (i < SETTINGS_SAVE_PAUSE_MS.length) { sleepSync(SETTINGS_SAVE_PAUSE_MS[i]); continue; }
      maidLog("настройки не записались:", e?.code ?? e?.message ?? e);
      try { fs.rmSync(tmp, { force: true }); } catch { /* уберётся при следующей записи */ }
      resaveSoon();
      return false;
    }
  }
  if (resaveN) maidLog("настройки записались с повторной попытки");
  clearTimeout(resaveTimer);
  resaveTimer = null;
  resaveN = 0;
  // Запасная копия — для испорченного основного файла (keepBadSettings); не записалась — не беда.
  try { writeDurable(file + ".bak", text); } catch (e) { maidLog("запасная копия настроек не записалась:", e?.code ?? e?.message ?? e); }
  return true;
}
let resaving = false;
/** Повтор записи: будильники SETTINGS_RESAVE_MS по очереди; кончились — до следующей правки (она начинает их заново). */
function resaveSoon() {
  if (resaveTimer) return;
  if (resaveN >= SETTINGS_RESAVE_MS.length) {
    if (resaving) return;
    resaveN = 0;
  }
  resaveTimer = setTimeout(() => {
    resaveTimer = null;
    resaving = true;
    try { saveSettings(); } finally { resaving = false; }
  }, SETTINGS_RESAVE_MS[resaveN++]);
}
// Адрес сервера: только http(s), без пути — иначе null.
function serverBase(s = settings.server) {
  try {
    const u = new URL(String(s));
    return /^https?:$/.test(u.protocol) ? u.origin : null;
  } catch { return null; }
}
// Окно настроек программы — своя страница из папки renderer, а не сайт и не виджет. Только локальное окно (isLocal): у окна
// сайта бывает своя file:-страница ожидания (wait.html, сервер ответил 5xx) — настройкам она не страница.
const isSettingsPage = (wc) => {
  try { return wc === mainWin?.webContents && mainWin.isLocal && new URL(wc.getURL()).protocol === "file:"; } catch { return false; }
};

/** Сервер перенаправил запрос на другой адрес https (http://IP → https://домен): новый адрес — иначе null.
 * Запросы с ключом и вход идут с redirect: "manual": переадресацию программа делает сама и только на свой адрес (guard.js moveOk:
 * тот же хост, sslip.io того же IP или адрес из SERVER_HOMES; ревью Б-04). Раньше подходил любой https-адрес: один подменённый ответ
 * уводил ключ и источник обновлений навсегда. На http ключ не переносим: там он идёт открытым текстом. */
function movedTo(base, res) {
  const u = redirectOf(base, res);
  return u && guard.moveOk(base, u.href, SERVER_HOMES) ? u.origin : null;
}
/** Куда сервер перенаправил запрос: ответ 3xx с Location — адрес (URL), иначе null. */
function redirectOf(base, res) {
  const loc = res.status >= 300 && res.status < 400 ? res.headers?.get?.("location") : null;
  if (!loc) return null;
  try { return new URL(loc, base); } catch { return null; }
}

/** Платный доступ (24.11.2026, server/src/access.ts): пробная неделя или подписка кончились — сервер отвечает 402 с текстом
 * горничной и ссылкой на оплату. Это не выход со входа (ключ остаётся). Через IPC доходит только текст ошибки, поэтому
 * перед ним — невидимый знак PAY_MARK: по нему виджет (widget.js payNeed) показывает кнопку «Оформить подписку», а ссылку
 * main держит у себя (lastPay) и открывает сам (pay-open) — только https://t.me/…, окно не может подсунуть свою. */
const PAY_MARK = "\u2063";
/** Вторая метка (после PAY_MARK или одна, у 429): сервер ничего не записал (saved: false — голос отклонён до распознавания,
 *  /ask, картинка без подписи) — виджет оставляет сообщение в очереди с «Повторить», а не убирает его. */
const KEEP_MARK = "\u2064";
const isPayUrl = (u) => typeof u === "string" && u.length <= 512 && /^https:\/\/t\.me\/\S+$/.test(u);
/** Ссылка из последнего 402 и когда пришла; старше PAY_FRESH_MS — берём новую (POST /api/billing/link). */
let lastPay = null;
const PAY_FRESH_MS = 6 * 3600_000;

/** Кто спрашивает: окно программы (desktop / widget / quick) и её версия — для статистики админки (server/src/auth.ts: clientMeta). */
const maidHeaders = (client = "desktop") => ({ "X-Maid-Client": client, "X-Maid-Version": app.getVersion() });

/** Паузы между повторами запроса без ответа сервера: всего ~10 с — столько длится перезапуск сервера при выкладке. */
const API_RETRY_MS = [700, 1400, 2800, 5000];
/** Номер запроса (заголовок Idempotency-Key, защита от дублей при повторе, server/src/api/once.ts once): печатные ASCII без пробела,
 *  8–100 знаков. Окно может дать свой (maid.api(…, { key }) — один и тот же на свои повторы), иначе main создаёт его сам. */
const REQUEST_KEY_RE = /^[\x21-\x7e]{8,100}$/;
/** Тело ответа — не JSON (страница входа в Wi-Fi, заглушка прокси, пусто). */
const NOT_JSON = Symbol("не JSON");
/** Ошибка от самого сервера горничной: JSON { error: "…" } (у прокси Caddy при выкладке — пусто или своя страница). */
const ownError = (d) => d !== null && typeof d === "object" && typeof d.error === "string";
/** Договор ошибок api() для окон (виджет, быстрая запись) — docs: web/src/catalog/05-vidzhet.md, «Сеть программы».
 *  Через IPC доходит только текст: «нет связи с сервером» — сервер запрос не получил или ответ не дошёл (повторить можно, с тем же
 *  номером — без дубля); «сервер не ответил» — запрос мог дойти и выполняться (повторять — только с тем же номером);
 *  LOGIN_STALE — вход устарел, ничего не выполнено; PAY_MARK… — нужна подписка; KEEP_MARK… — сервер не записал или упал (5xx):
 *  оставить в очереди, повтор с тем же номером безопасен; прочие тексты — сервер отказал по существу (4xx), повтор не поможет. */
async function api(method, p, body, moved = false, client = "desktop", key = null) {
  if (!token()) {
    if (tokenEnc) throw new Error("Ключ ещё не расшифровался (защита Windows) — пробую снова.");
    // Входа нет (вышли на сайте или ещё не входили) — виджет показывает свою форму входа, как при устаревшем.
    loginStale = true;
    throw new Error(LOGIN_STALE);
  }
  // Только пути /api/… и только на сервер из настроек: окно не может увести ключ на чужой адрес.
  const base = serverBase();
  if (!base) throw new Error("Неверный адрес сервера в настройках.");
  if (typeof p !== "string" || !/^\/api\/[^\s]*$/.test(p) || p.includes("..") || p.includes("//")) throw new Error("неверный запрос");
  const url = new URL(p, base);
  if (url.origin !== base) throw new Error("неверный запрос");
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) throw new Error("неверный запрос");
  if (key !== null && key !== undefined && (typeof key !== "string" || !REQUEST_KEY_RE.test(key))) throw new Error("неверный запрос");
  // Меняющий запрос несёт номер — один на все повторы ниже (и на повтор после переезда сервера): сервер выполнит его один раз.
  const rk = method === "GET" ? null : (key ?? crypto.randomUUID());
  const opts = {
    method,
    headers: { Authorization: `Bearer ${settings.token}`, "Content-Type": "application/json", ...maidHeaders(client), ...(rk ? { "Idempotency-Key": rk } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  };
  // Соединение иногда рвётся (VPN, сон компьютера, перезапуск сервера при выкладке) — «fetch failed» без ответа сервера; пока
  // сервер перезапускается, прокси Caddy сам отвечает 502/503 без нашего тела; страница входа в Wi-Fi приходит с кодом 200,
  // ответ может оборваться на середине. Всё это — «ответа сервера нет»: повторять около 10 с (паузы API_RETRY_MS), и запросы на
  // запись тоже — номер запроса не даст серверу выполнить их дважды. Не помогло — «нет связи с сервером».
  let res, data;
  for (let i = 0; ; i++) {
    let why;
    try {
      res = await fetch(url, { ...opts, redirect: "manual", signal: AbortSignal.timeout(90_000) });
      const text = await res.text();
      data = NOT_JSON;
      try { data = JSON.parse(text); } catch { /* не JSON */ }
      if ((res.status === 502 || res.status === 503) && !ownError(data)) why = `прокси ${res.status}`;
      else if (res.ok && res.status !== 204 && res.status !== 205 && data === NOT_JSON) why = `ответ ${res.status} не JSON`;
      else break;
    } catch (e) {
      // Понятные слова вместо «fetch failed»: по ним виджет понимает, что сообщение можно повторить позже.
      if (e?.name === "TimeoutError") throw new Error("сервер не ответил");
      why = e?.cause?.code ?? e?.message ?? e;
    }
    if (i >= API_RETRY_MS.length) {
      maidLog("нет связи с сервером:", why);
      throw new Error("нет связи с сервером");
    }
    await new Promise((r) => setTimeout(r, API_RETRY_MS[i]));
  }
  // Сервер переехал на свой https-адрес (movedTo): запомнить его и повторить запрос уже с ключом (один раз, с тем же номером).
  const to = movedTo(base, res);
  if (to && !moved) {
    maidLog("сервер переехал:", base, "→", to);
    settings.server = to;
    saveSettings();
    return api(method, p, body, true, client, rk);
  }
  // Перенаправил на чужой адрес (или второй раз подряд): туда не идём — ни ключа, ни тела запроса; адрес в настройках прежний.
  // Для окна это «нет связи» (страница входа в Wi-Fi ведёт себя так же), подробности — в журнале.
  const away = redirectOf(base, res);
  if (away) {
    maidLog("сервер перенаправил запрос на", away.origin, to ? "второй раз подряд" : "— чужой адрес: не перехожу, ключ туда не отправляю");
    throw new Error("нет связи с сервером");
  }
  // Прокси не дождался ответа сервера (504): запрос мог дойти и выполниться — как истёкший срок.
  if (res.status === 504 && !ownError(data)) throw new Error("сервер не ответил");
  const d = data !== null && typeof data === "object" ? data : {};
  // Сервер не принял ключ (вышли на сайте, устройство удалено, аккаунта нет): это не обрыв связи — нужен вход заново.
  // Раньше виджет писал «Нет связи с сервером», хотя связь была.
  if (res.status === 401) {
    if (!loginStale) maidLog("сервер не принял ключ (401) — нужен вход заново");
    loginStale = true;
    throw Object.assign(new Error(LOGIN_STALE), { status: 401 });
  }
  loginStale = false;
  // Нужна подписка (402): ключ принят, вход не трогаем; текст — с меткой PAY_MARK, ссылка — в lastPay.
  const keep = d.saved === false ? KEEP_MARK : "";
  if (res.status === 402) {
    lastPay = { url: isPayUrl(d.pay_url) ? d.pay_url : null, at: Date.now() };
    throw Object.assign(new Error(PAY_MARK + keep + (d.error ?? "нужна подписка")), { status: 402 });
  }
  if (res.status === 429 && keep) throw Object.assign(new Error(keep + (d.error ?? "слишком часто")), { status: 429 });
  // Сбой на сервере (5xx): записалось ли, неизвестно — метка KEEP_MARK, чтобы виджет не выбросил сообщение (ревью Н-15);
  // повтор с тем же номером безопасен (удачный ответ сервер помнит, неудачный — выполняет заново).
  // status — для счётчиков (usage.js): по нему понятно, выбросить пачку или прислать позже.
  if (res.status >= 500) throw Object.assign(new Error(KEEP_MARK + (d.error ?? `сервер ${res.status}`)), { status: res.status });
  if (!res.ok) throw Object.assign(new Error(d.error ?? `сервер ${res.status}`), { status: res.status });
  return data === NOT_JSON ? {} : data;
}
/** Сервер ответил 401 на ключ программы: виджет просит войти, настройки открывают форму входа. */
let loginStale = false;
const LOGIN_STALE = "вход устарел — войдите снова";

let mainWin = null;
let widget = null;
let quick = null;
let tray = null;
let quitting = false;

const icon = () => nativeImage.createFromPath(path.join(__dirname, "..", "assets", "icon.png"));
const page = (name) => path.join(__dirname, "..", "renderer", name);
const prefs = { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true };

// --- шапка главного окна ---
// Полосы Windows у главного окна нет (29.11.2026, макет docs/design/шапка-окна): верх окна — шапка самой страницы, а кнопки
// «свернуть / развернуть / закрыть» — родные от Windows поверх её правого края (138 px). Их цвет и высоту говорит сайт
// (preload-app.js titleBar → app:titlebar, web/src/winframe.ts): фон и цвет текста шапки по теме сайта, высота — как у шапки.
// До первого слова сайта — barStart: у локальной страницы её фон (renderer/style.css --bg, --text), у сайта — последний вид
// от него, а если его ещё не было — по теме системы (styles.css --bg, --text). BAR_H — узкая полоса на экранах без шапки.
const BAR_H = 32;
let barLast = null;
const barStart = (local) => (local ? { color: "#1d1830", symbolColor: "#f1eef8", height: BAR_H }
  : barLast ?? (nativeTheme.shouldUseDarkColors ? { color: "#15121f", symbolColor: "#ece9f5", height: BAR_H } : { color: "#f4f3f8", symbolColor: "#1d1830", height: BAR_H }));
/** Просьба сайта о виде кнопок окна: только цвета #rrggbb и высота 24…96 px; иначе null. */
function overlayLook(v) {
  const hex = (c) => (typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : null);
  if (!v || typeof v !== "object") return null;
  const color = hex(v.color), symbolColor = hex(v.symbolColor);
  if (!color || !symbolColor || typeof v.height !== "number" || !(v.height >= 24 && v.height <= 96)) return null;
  return { color, symbolColor, height: Math.round(v.height) };
}
// --- конец шапки окна ---

// --- место главного окна ---
// По умолчанию 1280×800 (29.11.2026; было 1060×760 — двухколоночные экраны сайта складывались в одну колонку) посередине
// основного экрана; экран меньше — окно меньше, с полями MAIN_GAP. Размер, место и «развёрнуто» запоминаются
// (settings.mainWindow: обычное место окна и признак maximized) — через MAIN_SAVE_MS после движения и сразу при закрытии,
// пересоздании и выходе — и восстанавливаются, если окно ещё видно на подключённом экране. Проверка — test/main-place.test.cjs,
// stress/main-window.test.cjs.
const MAIN_W = 1280, MAIN_H = 800;
const MAIN_MIN_W = 760, MAIN_MIN_H = 480; // уже 760 сайт складывается, как на телефоне
const MAIN_GAP = 24; // поле от окна по умолчанию до края экрана
const MAIN_SEEN_W = 160, MAIN_SEEN_H = 24; // сколько верхней полосы окна (40 px, шапка — за неё тащить) должно быть на одном экране
/** Где открыть главное окно. Чистая функция. saved — settings.mainWindow { x, y, width, height, maximized } или что угодно;
 *  areas — рабочие области подключённых экранов, первая — основного. Верх окна виден на каком-то экране (MAIN_SEEN_W ×
 *  MAIN_SEEN_H) — окно целиком на этот экран (больше экрана — по экрану); нет или в настройках мусор — по умолчанию посередине
 *  основного. Признак «развёрнуто» остаётся и тогда. → { x, y, width, height, maximized }. */
function mainPlace(saved, areas) {
  const num = (v) => typeof v === "number" && Number.isFinite(v);
  const maximized = saved?.maximized === true;
  const fit = (a, w, h, x, y) => {
    const width = Math.min(Math.round(w), a.width), height = Math.min(Math.round(h), a.height);
    return { x: Math.min(Math.max(Math.round(x), a.x), a.x + a.width - width), y: Math.min(Math.max(Math.round(y), a.y), a.y + a.height - height), width, height, maximized };
  };
  if (saved && num(saved.x) && num(saved.y) && num(saved.width) && num(saved.height) && saved.width > 0 && saved.height > 0) {
    const w = Math.max(saved.width, MAIN_MIN_W), h = Math.max(saved.height, MAIN_MIN_H);
    const seen = (a) => [Math.min(saved.x + w, a.x + a.width) - Math.max(saved.x, a.x), Math.min(saved.y + 40, a.y + a.height) - Math.max(saved.y, a.y)];
    const home = areas.filter((a) => { const [sw, sh] = seen(a); return sw >= MAIN_SEEN_W && sh >= MAIN_SEEN_H; })
      .reduce((best, a) => (!best || seen(a)[0] * seen(a)[1] > seen(best)[0] * seen(best)[1] ? a : best), null);
    if (home) return fit(home, w, h, saved.x, saved.y);
  }
  const a = areas[0];
  const w = Math.max(Math.min(MAIN_W, a.width - 2 * MAIN_GAP), Math.min(MAIN_MIN_W, a.width));
  const h = Math.max(Math.min(MAIN_H, a.height - 2 * MAIN_GAP), Math.min(MAIN_MIN_H, a.height));
  return fit(a, w, h, a.x + (a.width - w) / 2, a.y + (a.height - h) / 2);
}
// --- конец: место главного окна ---
/** Минимум окна на месте at: MAIN_MIN_W × MAIN_MIN_H, а на экране меньше — по месту (mainPlace уже ужал окно по рабочей
 *  области; минимум больше места Electron растянул бы окно, и низ или кнопки окна ушли бы за экран). */
const mainMinSize = (at) => [Math.min(MAIN_MIN_W, at.width), Math.min(MAIN_MIN_H, at.height)];
/** Рабочие области экранов для mainPlace: основной — первым. */
function mainAreas() {
  const primary = screen.getPrimaryDisplay();
  return [primary, ...screen.getAllDisplays().filter((d) => d.id !== primary.id)].map((d) => d.workArea);
}
const MAIN_SAVE_MS = 500;
let mainSaveTimer = null;
/** Запомнить обычное место главного окна и «развёрнуто» (свёрнутое — не трогать: место у него прежнее). */
function rememberMain() {
  clearTimeout(mainSaveTimer);
  mainSaveTimer = null;
  if (!mainWin || mainWin.isDestroyed() || mainWin.isMinimized()) return;
  const b = mainWin.getNormalBounds();
  settings.mainWindow = { x: b.x, y: b.y, width: b.width, height: b.height, maximized: mainWin.isMaximized() };
  saveSettings();
}
const rememberMainSoon = () => { clearTimeout(mainSaveTimer); mainSaveTimer = setTimeout(rememberMain, MAIN_SAVE_MS); };

// Главное окно — веб-приложение с сервера (то же, что на телефоне). Страница с сервера — со своим маленьким preload
// (preload-app.js: настройки виджета, раздел «Виджет», и один вход с программой — site-login:*).
// Сервер не отвечает — локальная страница настроек.
function showMain(settingsOnly = false) {
  const local = settingsOnly || !settings.server;
  if (mainWin && mainWin.isLocal !== local) {
    rememberMain();
    mainWin.destroy();
    mainWin = null;
  }
  if (!mainWin) {
    const at = mainPlace(settings.mainWindow, mainAreas()), [minWidth, minHeight] = mainMinSize(at);
    mainWin = new BrowserWindow({
      x: at.x, y: at.y, width: at.width, height: at.height, show: false, minWidth, minHeight, title: "Горничная", icon: icon(),
      titleBarStyle: "hidden", titleBarOverlay: barStart(local), backgroundColor: local ? "#1d1830" : nativeTheme.shouldUseDarkColors ? "#15121f" : "#f4f3f8",
      webPreferences: local ? prefs : { preload: path.join(__dirname, "preload-app.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    mainWin.isLocal = local;
    if (at.maximized) mainWin.maximize();
    // @ts-ignore — имя события из списка: TypeScript не сводит перегрузки on() к объединению имён.
    for (const ev of ["move", "resize", "maximize", "unmaximize"]) mainWin.on(ev, rememberMainSoon);
    mainWin.removeMenu();
    // Ссылки «в новом окне» (бот в Telegram и т. п.) — в браузере системы, а не новым окном программы; чужой адрес в самом окне не
    // открывается — guardContents (у всех окон, web-contents-created).
    const win = mainWin;
    if (local) mainWin.loadFile(page("index.html"), { query: { tab: "settings" } });
    else {
      siteLoad(win, settings.server.replace(/\/$/, "") + "/");
      win.webContents.on("did-fail-load", (_e, code, desc, url) => {
        if (code === -3 || !url.startsWith(settings.server.replace(/\/$/, ""))) return; // -3: отменено (переход внутри)
        console.warn("главное окно:", code, desc);
        siteNotOpened(win, url, desc || code);
      });
      // Сервер ответил 5xx (502 от прокси, пока идёт выкладка) — did-fail-load нет, страница «загружена»: см. siteWait.
      win.webContents.on("did-navigate", (_e, url, code) => siteAnswered(win, url, code));
      win.webContents.on("did-finish-load", () => { if (win.siteBad) siteWait(win); });
    }
    mainWin.on("close", (e) => {
      rememberMain();
      if (!quitting) {
        e.preventDefault();
        mainWin.hide();
      }
    });
    mainWin.on("closed", () => {
      clearTimeout(win.retry?.timer);
      if (mainWin === win) mainWin = null;
    });
  } else {
    if (!local) refreshIfStale(mainWin);
    // Спрятанное окно ушло за экран (монитор отключили, сменили разрешение или масштаб) — обратно на экран; развёрнутое —
    // по обычному месту, потом снова развернуть. Видимое окно не трогаем: его поставил сам пользователь (на стык экранов, за край).
    if (!mainWin.isVisible() && !mainWin.isMinimized()) {
      const max = mainWin.isMaximized(), b = max ? mainWin.getNormalBounds() : mainWin.getBounds(), at = mainPlace(b, mainAreas());
      mainWin.setMinimumSize(...mainMinSize(at));
      if (at.x !== b.x || at.y !== b.y || at.width !== b.width || at.height !== b.height) {
        if (max) mainWin.unmaximize();
        mainWin.setBounds({ x: at.x, y: at.y, width: at.width, height: at.height });
        if (max) mainWin.maximize();
      }
    }
  }
  mainWin.show();
  mainWin.focus();
}

// Сервер ответил ошибкой 5xx (502 от прокси Caddy, пока на VPS пересоздаётся контейнер): Electron считает такую страницу
// загруженной — did-fail-load не приходит, и окно оставалось на пустой странице прокси, пока программу не перезапустят
// (меню убрано, Ctrl+R нет; крестик окно только прячет). Код ответа даёт did-navigate (siteAnswered); когда страница
// дозагрузилась (did-finish-load — иначе прерванный loadURL уходит в журнал как сбой), окно показывает свою страницу
// renderer/wait.html (Рина offline: «Сервер обновляется. Пробую открыть сайт ещё раз…») и через SITE_RETRY_MS грузит тот же
// адрес снова (siteWait). Повторы кончились — «Сервер пока не отвечает» и кнопка «Повторить»; при следующем показе окна
// refreshIfStale грузит сайт сам. Ответ сервера без ошибки сбрасывает счёт повторов.
const SITE_RETRY_MS = [3000, 5000, 10000, 20000, 30000, 60000];
// Сайт в главном окне не открылся (did-fail-load; переадресация сервера на чужой адрес — siteRedirectStopped): окно на виду — страница
// настроек, как при недоступном сервере. Окно спрятано (крестик), а сайт не открылся при повторе siteWait (сети нет, сервер
// недоступен целиком) — окно само не выскакивает: повторы стоят, сайт загрузится при следующем показе (refreshIfStale, siteFailed).
function siteNotOpened(win, url, why) {
  if (win.isDestroyed()) return;
  if (!win.isVisible()) {
    clearTimeout(win.retry?.timer);
    win.retry = null;
    win.siteFailed = url;
    maidLog("главное окно спрятано, сайт не открылся:", why, "— загружу при показе");
    return;
  }
  if (mainWin === win) showMain(true);
}
// Переадресацию сервера на чужой адрес guardContents отменил. Electron после такой отмены не шлёт ни did-fail-load, ни did-navigate
// (только did-stop-loading; loadURL — ERR_FAILED, его глушит siteLoad): если сайт ещё не был открыт, окно оставалось пустым — без
// меню, Ctrl+R и страницы настроек, и так же после перезапуска. Осталась прежняя страница сайта (переход внутри сайта, перезагрузка) —
// всё как было; пусто или своя страница ожидания (siteWait) — сайт не открылся (siteNotOpened). Проверено на Electron 45.
function siteRedirectStopped(win) {
  if (win.isDestroyed() || mainWin !== win) return;
  if (onServer(win.webContents.getURL())) return;
  siteNotOpened(win, settings.server.replace(/\/$/, "") + "/", "сервер перенаправил на чужой адрес");
}
const siteLoad = (win, url) => { if (!win.isDestroyed()) win.loadURL(url).catch(() => {}); }; // сбой — did-fail-load
const onServer = (url) => { try { return new URL(url).origin === serverBase(); } catch { return false; } };

// --- окна держатся на своём (ревью 03.12.2026, Б-03; правила — guard.js) ---
// Любое окно программы (главное, виджет, быстрая запись, вспышка, окно настроек) переходит только на свои страницы (renderer/), окно
// сайта — ещё и на сайт своего сервера (и на его новый адрес, который принял бы movedTo). Чужой адрес в окне не открывается: у окна
// сайта щелчок по ссылке (в том же или «в новом окне») и перетащенная в окно ссылка — в браузере системы (только http и https);
// переадресация сервера, перетащенный файл и любые ссылки остальных окон (из виджета — не в браузер, widget-no-browser.test.cjs) —
// никуда; строка в журнал. Адресной строки в окне нет: чужая страница выглядела бы как Горничная, и программа писала бы ей ключ
// (siteUse). Разрешения (микрофон, уведомления…) — только своим страницам и сайту своего сервера: guardPermissions.
const RENDERER_DIR = path.join(__dirname, "..", "renderer");
const siteWin = (wc) => !!mainWin && !mainWin.isDestroyed() && !mainWin.isLocal && mainWin.webContents === wc;
const navOk = (wc, url) => guard.navOk(url, { dir: RENDERER_DIR, base: serverBase(), site: siteWin(wc), homes: SERVER_HOMES });
/** Адрес для журнала: только сервер (путь и параметры могут нести личное), у файла — просто «файл». */
const whereOf = (url) => { try { const u = new URL(url); return u.protocol === "file:" ? "файл" : u.origin; } catch { return "?"; } };
/** Ссылку окна сайта — в браузер системы: только http и https. Другие окна в браузер не открывают ничего. */
function openOutside(wc, url) {
  if (!siteWin(wc) || !guard.outsideOk(url)) return false;
  shell.openExternal(url).catch((e) => maidLog("ссылка не открылась в браузере:", e?.message ?? e));
  return true;
}
function guardContents(wc) {
  const stop = (kind, open) => (e, url) => {
    if (navOk(wc, url)) return false;
    e.preventDefault();
    const out = open && openOutside(wc, url);
    maidLog(`окно: ${kind} на чужой адрес — не пускаю:`, whereOf(url), out ? "(открыт в браузере)" : "");
    return true;
  };
  const go = stop("переход", true), back = stop("переадресация", false);
  wc.on("will-navigate", go);
  // Переадресация внутри рамки на странице (iframe) — дело страницы; держим только саму страницу окна. Окно сайта после отмены —
  // siteRedirectStopped (иначе пустое окно, если сайт ещё не открывался).
  wc.on("will-redirect", (e, url, _inPlace, isMainFrame) => {
    if ((e?.isMainFrame ?? isMainFrame) === false || !back(e, url) || !siteWin(wc)) return;
    const win = mainWin;
    wc.once("did-stop-loading", () => siteRedirectStopped(win));
  });
  wc.on("will-attach-webview", (e) => e.preventDefault());
  wc.setWindowOpenHandler(({ url }) => { openOutside(wc, url); return { action: "deny" }; });
}
app.on("web-contents-created", (_e, wc) => guardContents(wc));
/** Адрес, который спрашивает разрешение: у запроса — полный адрес страницы или рамки; у своей страницы бывает только «file:///». */
const permUrl = (wc, url) => (!url || url === "file:///" || url === "null" ? wc?.getURL?.() ?? "" : url);
const permOk = (permission, url, media) => guard.permOk(permission, url, { dir: RENDERER_DIR, base: serverBase(), media });
function guardPermissions(ses) {
  ses.setPermissionRequestHandler((wc, permission, done, d) => {
    const url = permUrl(wc, d?.requestingUrl);
    const ok = permOk(permission, url, d?.mediaTypes ?? []);
    if (!ok) maidLog("разрешение не дано:", permission, whereOf(url));
    done(ok);
  });
  ses.setPermissionCheckHandler((wc, permission, origin, d) => permOk(permission, permUrl(wc, d?.requestingUrl || origin), d?.mediaType ? [d.mediaType] : []));
}
function siteAnswered(win, url, code) {
  if (!onServer(url)) return; // своя страница ожидания (file:)
  if (code >= 500) { win.siteBad = { url, code }; return; }
  win.siteBad = null;
  if (win.retry) { clearTimeout(win.retry.timer); win.retry = null; }
}
function siteWait(win) {
  const bad = win.siteBad;
  win.siteBad = null;
  if (win.isDestroyed()) return;
  const r = (win.retry ??= { n: 0, timer: null, url: null });
  clearTimeout(r.timer);
  r.url = bad.url;
  const ms = SITE_RETRY_MS[r.n++];
  const look = barStart(false);
  maidLog(`главное окно: сервер ответил ${bad.code}`, ms ? `— повтор через ${ms / 1000} с` : "— повторы кончились, сайт загрузится при следующем показе окна");
  win.loadFile(page("wait.html"), { query: { code: String(bad.code), to: bad.url, bg: look.color, fg: look.symbolColor, bar: String(look.height), more: ms ? "1" : "" } })
    .catch(() => {});
  r.timer = ms ? setTimeout(() => { r.timer = null; siteLoad(win, r.url); }, ms) : null;
}
// В окне своя страница ожидания (сервер отвечал 5xx).
const onWaitPage = (win) => { try { return !win.isLocal && new URL(win.webContents.getURL()).protocol === "file:"; } catch { return false; } };

// Скрытое главное окно живёт, пока работает программа, и держит старую версию сайта. При показе сверяем сборку
// (/assets/index-*.js в index.html сервера) с той, что загружена, и перезагружаем окно, если на сервере новая — или если сайта
// в окне нет вовсе (страница ошибки вместо него: скрипта сборки на ней нет). На странице ожидания (siteWait) — сразу грузим сайт
// заново, с новым счётом повторов: человек открыл окно и ждёт.
async function refreshIfStale(win) {
  // Спрятанное окно не открыло сайт (did-fail-load, siteFailed) — грузим его снова теперь, на виду: не выйдет — страница настроек.
  if (win.siteFailed) {
    const to = win.siteFailed;
    win.siteFailed = null;
    return siteLoad(win, to);
  }
  if (onWaitPage(win)) {
    const to = win.retry?.url ?? settings.server.replace(/\/$/, "") + "/";
    if (win.retry) { clearTimeout(win.retry.timer); win.retry = null; }
    return siteLoad(win, to);
  }
  try {
    const base = settings.server.replace(/\/$/, "");
    // @ts-ignore — cache есть в fetch Node (undici), но не в его типах (@types/node RequestInit).
    const html = await (await fetch(base + "/", { cache: "no-store" })).text();
    const fresh = html.match(/\/assets\/index-[\w-]+\.js/)?.[0];
    if (!fresh || win.isDestroyed()) return;
    const loaded = await win.webContents.executeJavaScript(
      `[...document.scripts].map((s) => s.src).find((x) => x.includes("/assets/index-")) ?? ""`, true);
    if (!loaded || !loaded.endsWith(fresh)) win.webContents.reloadIgnoringCache();
  } catch (e) {
    console.warn("проверка версии сайта:", e.message);
  }
}

// --- виджет ---
// Окно горничной: горничная выглядывает из-за верхнего края панели. cur — куда окно уже передвинули (иначе — сохранённое место).
function widgetBounds(cur) {
  const w = WIDGET_W;
  const ph = PANEL_H + extraH();
  const h = WIDGET_H + extraH();
  const displays = screen.getAllDisplays();
  const d = displays.find((x) => x.id === settings.widget.display) ?? screen.getPrimaryDisplay();
  const a = d.workArea;
  let x = cur?.x ?? settings.widget.x ?? a.x + a.width - w - 12;
  let y = cur?.y ?? settings.widget.y ?? a.y + a.height - h;
  // Окно высокое (760) и почти всё прозрачное: на экране должна остаться панель, а не всё окно. Иначе панель у верха экрана
  // или у края второго монитора считалась «за экраном», и виджет прыгал обратно в угол основного.
  // Панель всегда у правого края окна (CSS .w); «горничная слева» двигает только фигурку.
  const panel = (px, py) => ({ x: px + w - PANEL_W, y: py + h - ph, width: PANEL_W, height: ph });
  const p0 = panel(x, y);
  const cx = p0.x + p0.width / 2;
  const cy = p0.y + p0.height / 2;
  const home = displays.find((s) => cx >= s.bounds.x && cx < s.bounds.x + s.bounds.width && cy >= s.bounds.y && cy < s.bounds.y + s.bounds.height);
  if (!home) {
    const p = screen.getPrimaryDisplay().workArea;
    x = p.x + p.width - w - 12;
    y = p.y + p.height - h;
  }
  // Не вылезать за рабочую область (под панель задач) — панелью; прозрачный верх окна может уйти за край экрана.
  const area = (home ?? screen.getPrimaryDisplay()).workArea;
  const p1 = panel(x, y);
  // Развёрнутый: «Планы на день» выезжают слева от панели (CSS .plan-clock, левый край — 8 px от края окна) — у левого края экрана
  // окно сдвигается, чтобы они не ушли за экран.
  const leftMost = fold.folded ? area.x : Math.min(area.x + w - PANEL_W - CLOCK_LEFT, area.x + area.width - PANEL_W);
  x += Math.min(Math.max(p1.x, leftMost), area.x + area.width - PANEL_W) - p1.x;
  // Горничная выглядывает над верхом панели (у свёрнутой у верха экрана — над карточкой на том же месте): её голова тоже на экране.
  const head = !fold.folded || settings.widget.down ? fold.head : 0;
  y += Math.min(Math.max(p1.y, area.y + head), area.y + area.height - ph) - p1.y;
  return { x, y, width: w, height: h };
}

function rememberWidget() {
  if (!widget || widget.isDestroyed()) return;
  const b = widget.getBounds();
  const c = screen.getCursorScreenPoint();
  const d = screen.getDisplayNearestPoint(drag ? c : { x: b.x + b.width / 2, y: b.y + b.height - (PANEL_H + extraH()) / 2 });
  settings.widget = { ...settings.widget, x: b.x, y: b.y, display: d.id };
  saveSettings();
}

// Перетаскивание за шапку: окно идёт за курсором от точки, где его взяли.
/** @type {any} */
let drag = null;
function stopWidgetDrag() {
  clearInterval(drag?.timer);
  drag = null;
}
ipcMain.on("widget-drag", (_e, phase) => {
  if (!widget || widget.isDestroyed()) return;
  const c = screen.getCursorScreenPoint();
  if (phase === "start") {
    clearInterval(drag?.timer);
    drag = { cx: c.x, cy: c.y, b: widget.getBounds() };
    // Окно ведёт таймер, а не события мыши: окно без фокуса получает их неровно, и оно отставало от курсора.
    drag.timer = setInterval(followCursor, 16);
  } else if (phase === "move" && drag) {
    followCursor();
  } else if (phase === "end" && drag) {
    const b = widget.getBounds();
    if (b.x !== drag.b.x || b.y !== drag.b.y) countUse("widget.drag"); // окно сдвинулось (щелчок по горничной — не в счёт)
    stopWidgetDrag();
    settleWidget();
  }
});

// Свёрнутый виджет у верха экрана: развернуться вверх некуда — тогда карточка стоит там, где верх панели, и панель (и выдвижные
// «Планы на день») раскрывается вниз (settings.widget.down). Режим решается, когда свёрнутую карточку отпустили; карточка при этом
// остаётся на месте: окно сдвигается на разницу, а окно (спрятанное на кадр) переставляет карточку внутри себя.
let fold = { folded: false, miniH: 68, head: 0 };
let pendingDown = null;
let foldSettled = false;
ipcMain.on("widget-fold", (_e, folded, miniH, head) => {
  const was = fold;
  fold = { folded: Boolean(folded), miniH: Number(miniH) || fold.miniH, head: Number(head) || 0 };
  if (besideWait) {
    besideWait = false;
    placeBeside();
  }
  // Первый отчёт после запуска: решить «вверх или вниз» по месту, где стоит карточка (раньше — только после перетаскивания).
  if (fold.folded && !foldSettled && widget && !widget.isDestroyed() && !drag) {
    foldSettled = true;
    setTimeout(() => !drag && !pendingDown && settleWidget(), 300);
  }
  // Горничная выросла или виджет развернули у верха — сдвинуть, чтобы голова не ушла за экран.
  if ((was.head !== fold.head || was.folded !== fold.folded) && widget && !widget.isDestroyed() && !drag && !sizing && !pendingDown) {
    const b = widget.getBounds();
    const nb = widgetBounds(b);
    if (nb.y !== b.y || nb.x !== b.x) {
      widget.setBounds(nb);
      rememberWidget();
    }
  }
});
const panelInWindow = (h) => Math.max(380, h - 380); // CSS: высота панели — max(380px, 100vh − 380px), отступ снизу 8
// Вниз — если снизу хватает места на всю панель (виджет не у низа экрана) или сверху его нет: карточка поднимается на высоту панели,
// и над ней ещё голова горничной (fold.head) — на маленьком экране (1280×720 при 150 %) она ушла бы за верх.
function wantDown(cardBottom, panel, area) {
  const roomBelow = cardBottom - fold.miniH + panel <= area.y + area.height;
  return roomBelow || cardBottom - panel - fold.head < area.y;
}
function settleWidget() {
  if (!widget || widget.isDestroyed()) return;
  const b = widget.getBounds();
  const wasDown = Boolean(settings.widget.down);
  const lift = panelInWindow(b.height) - fold.miniH;
  let down = wasDown;
  if (fold.folded) {
    const cardBottom = b.y + b.height - 8 - (wasDown ? lift : 0);
    const area = screen.getDisplayNearestPoint({ x: b.x + b.width - PANEL_W / 2, y: cardBottom - fold.miniH / 2 }).workArea;
    down = wantDown(cardBottom, panelInWindow(b.height), area);
  }
  settleTo(down === wasDown ? b : { ...b, y: b.y + (down ? lift : -lift) }, down);
}
/** Поставить окно на место b (с поправкой widgetBounds) и запомнить его. Режим «вниз» прежний — сразу; сменился — сначала окно
 *  переставит карточку внутри себя (down → down-ready → placeDown). */
function settleTo(b, down) {
  if (down === Boolean(settings.widget.down)) {
    widget.setBounds(widgetBounds(b));
    rememberWidget();
    return;
  }
  settings.widget.down = down;
  pendingDown = widgetBounds(b);
  widget.webContents.send("down", down);
  setTimeout(() => pendingDown && placeDown(), 400); // окно не ответило — всё равно поставить
}
function placeDown() {
  if (!widget || widget.isDestroyed()) return;
  if (pendingDown) widget.setBounds(pendingDown);
  pendingDown = null;
  rememberWidget();
  widget.webContents.send("down-shown");
  besideIn(); // щелчок по значку сменил режим «вниз» — выезжать, когда карточка переставлена
}
ipcMain.on("down-ready", placeDown);

// --- виджет рядом с главным окном ---
// Щелчок по значку программы слева сверху в главном окне (сайт: App.tsx .rail-widget → preload-app.js widgetBeside →
// app:widget-beside): виджет встаёт рядом с главным окном, как на снимке владельца 29.11.2026, — панель справа от окна, верх
// к верху, горничная над ней. Место запоминается, как после перетаскивания (settleTo → rememberWidget).
// Появление (вариант 2 владельца, 30.11.2026): окно сначала прячет содержимое (beside-hide → beside-hidden), потом встаёт на место,
// и только тогда — beside-in: панель выезжает из-за края главного окна, следом снизу поднимается горничная (widget.js besideEnter).
// Так виджет не мелькает ни на старом месте, ни на новом до выезда.
const BESIDE_GAP = 18; // зазор между главным окном и панелью
const BAR_BUTTONS = 138; // ширина кнопок главного окна (три по 46 px)
/** Где встать видимой части виджета (панель или свёрнутая карточка) рядом с главным окном. Чистая функция.
 *  main — границы главного окна; areas — рабочие области экранов (первая — основного);
 *  o — { panelW, blockH: высота видимой части, head: сколько над ней нужно горничной, leftNeed: место слева под выдвижные планы,
 *  bar: высота кнопок главного окна }.
 *  Экран — тот, на котором главного окна больше. Справа помещается — справа; иначе слева; иначе с той стороны, где места больше,
 *  прижавшись к краю экрана (поверх окна). По высоте — верх к верху окна, но целиком на экране; встал поверх кнопок окна
 *  «свернуть / развернуть / закрыть» (BAR_BUTTONS px у его правого края) — ниже них вместе с горничной: виджет всегда поверх
 *  окон и кнопки бы закрыл. → { panelX, top, side, area }. */
function besideMain(main, areas, o) {
  const over = (a) => Math.max(0, Math.min(main.x + main.width, a.x + a.width) - Math.max(main.x, a.x))
    * Math.max(0, Math.min(main.y + main.height, a.y + a.height) - Math.max(main.y, a.y));
  const area = areas.reduce((best, a) => (over(a) > over(best) ? a : best), areas[0]);
  const maxL = area.x + area.width - o.panelW, minL = Math.min(area.x + o.leftNeed, maxL);
  const right = main.x + main.width + BESIDE_GAP, left = main.x - BESIDE_GAP - o.panelW;
  const side = right <= maxL ? "right" : left >= minL ? "left" : area.x + area.width - (main.x + main.width) >= main.x - area.x ? "right" : "left";
  const panelX = Math.min(Math.max(side === "right" ? right : left, minL), maxL);
  const low = area.y + area.height - 8 - o.blockH, barEnd = Math.max(main.y, area.y) + o.bar;
  let top = Math.min(Math.max(main.y, area.y + o.head), low);
  const onButtons = panelX < main.x + main.width && panelX + o.panelW > main.x + main.width - BAR_BUTTONS && top - o.head < barEnd && top + o.blockH > main.y;
  if (onButtons) top = Math.min(barEnd + o.head, low);
  return { panelX, top, side, area };
}
/** Что сейчас видно у виджета — для besideMain: развёрнутая панель или свёрнутая карточка (её высота — без 76 px запаса снизу,
 *  widget.js sendFold). Над видимой частью — голова горничной и 12 px, на которые расчёт widgetBounds выше видимой панели. */
function besideOpts() {
  const panel = panelInWindow(WIDGET_H + extraH());
  const head = fold.head + PANEL_H + extraH() - 8 - panel;
  const bar = barLast?.height ?? BAR_H;
  return fold.folded ? { panelW: PANEL_W, blockH: fold.miniH - 76, head, leftNeed: 0, bar }
    : { panelW: PANEL_W, blockH: panel, head, leftNeed: WIDGET_W - PANEL_W - CLOCK_LEFT, bar };
}
let besideWait = false; // виджет только что включён щелчком по значку: встанет рядом, когда его окно скажет, свёрнут ли он
function placeBeside() {
  if (!widget || widget.isDestroyed() || !mainWin || mainWin.isDestroyed()) return;
  const o = besideOpts();
  const p = besideMain(mainWin.getBounds(), screen.getAllDisplays().map((d) => d.workArea), o);
  const h = WIDGET_H + extraH(), panel = panelInWindow(h);
  // Свёрнутая карточка у низа окна виджета раскрывается вверх, у верха панели — вниз: вниз, если под ней есть место на всю панель
  // (то же правило, что после перетаскивания, — wantDown). Развёрнутая панель стоит одинаково в обоих режимах.
  const down = fold.folded ? wantDown(p.top + fold.miniH, panel, p.area) : Boolean(settings.widget.down);
  const blockTop = fold.folded && !down ? h - 8 - o.blockH : h - 8 - panel; // верх видимой части в окне виджета
  besideNext = { p, main: mainWin.getBounds(), down, b: { x: p.panelX - (WIDGET_W - PANEL_W), y: p.top - blockTop, width: WIDGET_W, height: h } };
  widget.webContents.send("beside-hide");
  clearTimeout(besideTimer);
  besideTimer = setTimeout(besideGo, 400); // окно не ответило — всё равно поставить
}
let besideNext = null; // куда встать, когда окно спрячет содержимое
let besideShow = null; // окно встало — осталось сказать ему «выезжай»
let besideTimer = null;
/** Содержимое спрятано (или окно не ответило за 400 мс): поставить окно на место, показать и, если режим «вниз» не меняется,
 *  выезжать. Сначала место, потом показ: окно, ещё не показанное или свёрнутое системой, появляется (и разворачивается) уже рядом
 *  с главным окном, а не на прежнем месте. */
function besideGo() {
  clearTimeout(besideTimer);
  const n = besideNext;
  besideNext = null;
  if (!n || !widget || widget.isDestroyed()) return;
  settleTo(n.b, n.down);
  reviveWidget("рядом с главным окном");
  besideShow = n;
  if (!pendingDown) besideIn();
}
ipcMain.on("beside-hidden", besideGo);
/** Окно на месте — сказать, откуда выезжать: from — с какой стороны панели край, edge — его x в окне виджета. Рядом с окном — край
 *  главного окна (виджет справа — выезжает из-за его правого края); поверх окна (места рядом нет, окно во весь экран) спрятаться
 *  не за что — из-за внешнего края самой панели (у окна во весь экран это край экрана; слева панель стоит в 272 px от края экрана
 *  под «Планы» — выезд на ширину панели, а не через пол-экрана). */
function besideIn() {
  const n = besideShow;
  besideShow = null;
  if (!n || !widget || widget.isDestroyed()) return;
  const m = n.main, w = widget.getBounds(), right = n.p.side === "right";
  const over = n.p.panelX < m.x + m.width && n.p.panelX + PANEL_W > m.x;
  const from = over ? n.p.side : right ? "left" : "right";
  const edge = over ? (right ? n.p.panelX + PANEL_W : n.p.panelX) : right ? m.x + m.width : m.x;
  widget.webContents.send("beside-in", { from, edge: edge - w.x });
}
// --- конец: виджет рядом с главным окном ---
function followCursor() {
  if (!drag || !widget || widget.isDestroyed()) return;
  const c = screen.getCursorScreenPoint();
  const x = drag.b.x + c.x - drag.cx;
  const y = drag.b.y + c.y - drag.cy;
  const now = widget.getBounds();
  if (now.x === x && now.y === y) return;
  // setBounds с прежним размером: на экранах с разным масштабом setPosition у Windows меняет размер окна.
  widget.setBounds({ x, y, width: drag.b.width, height: drag.b.height });
  // Передаём только сдвиг окна. Даже когда pointermove пропущен, Рина движется вместе с окном.
  widget.webContents.send("drag-shift", { x: x - now.x, y: y - now.y });
}
// Вытянуть панель за правый нижний угол: тянешь вниз — длиннее, вверх — короче (не меньше исходной).
// Верх панели стоит на месте, растёт низ; у нижнего края экрана расти некуда — тогда панель растёт вверх.
// «reset» (двойной щелчок по уголку) — исходная высота.
/** @type {any} */
let sizing = null;
ipcMain.on("widget-resize", (_e, phase, want) => {
  if (!widget || widget.isDestroyed()) return;
  const c = screen.getCursorScreenPoint();
  if (phase === "start") {
    clearInterval(sizing?.timer);
    const b = widget.getBounds();
    sizing = { cy: c.y, extra: extraH(), b, area: screen.getDisplayNearestPoint({ x: b.x + b.width / 2, y: b.y + b.height - 40 }).workArea };
    hovering = true;
    applyMouse();
    sizing.timer = setInterval(followResize, 16);
  } else if (phase === "move" && sizing) {
    followResize();
  } else if (phase === "end" && sizing) {
    followResize();
    clearInterval(sizing.timer);
    sizing = null;
    settings.widget.hand = true;
    rememberWidget();
  } else if (phase === "reset") {
    const b = widget.getBounds();
    const bottom = b.y + b.height - extraH(); // верх панели на месте
    settings.widget.extra = 0;
    settings.widget.hand = false; // дальше — снова по содержимому (fit)
    widget.setBounds({ x: b.x, y: bottom - WIDGET_H, width: b.width, height: WIDGET_H });
    rememberWidget();
  } else if (phase === "fit" && !sizing && !handSized()) {
    fitWidget(want);
  }
});
/** Высота панели по содержимому: want — сколько панели нужно под все строки (px). Низ панели стоит на месте, растёт верх;
 *  не выше FIT_PANEL и не выше экрана (над панелью — место для головы горничной, как у ручки). */
function fitWidget(want) {
  if (!Number.isFinite(want)) return;
  const b = widget.getBounds();
  const area = screen.getDisplayNearestPoint({ x: b.x + b.width / 2, y: b.y + b.height - 40 }).workArea;
  const most = Math.max(0, area.height - PANEL_H - 150);
  const extra = Math.min(most, FIT_PANEL - PANEL_BASE, Math.max(0, Math.round(want - PANEL_BASE)));
  settings.widget.hand = false; // прибавка от fit — не ручная
  if (extra === extraH() && b.height === WIDGET_H + extra) return;
  const bottom = b.y + b.height;
  settings.widget.extra = extra;
  widget.setBounds(widgetBounds({ x: b.x, y: bottom - WIDGET_H - extra }));
  rememberWidget();
}
function followResize() {
  if (!sizing || !widget || widget.isDestroyed()) return;
  const { b, area } = sizing;
  // Не выше рабочей области минус место для головы горничной над панелью.
  const most = Math.max(0, area.height - PANEL_H - 150);
  const extra = Math.min(most, Math.max(0, sizing.extra + screen.getCursorScreenPoint().y - sizing.cy));
  const h = WIDGET_H + extra;
  const bottom = Math.min(b.y + b.height + extra - sizing.extra, area.y + area.height);
  if (extra === extraH() && widget.getBounds().height === h) return;
  settings.widget.extra = extra;
  widget.setBounds({ x: b.x, y: bottom - h, width: b.width, height: h });
}
ipcMain.on("widget-reset", resetWidgetPlace);

// Вспышка «стираю память» (forget), как у нейралайзера в «Людях в чёрном»: на каждом мониторе своё прозрачное окно во весь экран,
// поверх всего, щелчки идут сквозь (flash.html). Линза — на мониторе горничной, на остальных засветка и полоса на той же высоте.
const FLASH_MS = 2700;
const flashWins = new Map(); // id монитора -> { win, ready }
/** @type {any} */
let flashHide = 0;
function flashWinFor(d) {
  let f = flashWins.get(d.id);
  if (f && !f.win.isDestroyed()) return f;
  const win = new BrowserWindow({
    ...d.bounds,
    frame: false, transparent: true, resizable: false, skipTaskbar: true, focusable: false,
    alwaysOnTop: true, hasShadow: false, show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.setAlwaysOnTop(true, "screen-saver");
  win.setIgnoreMouseEvents(true);
  win.on("closed", () => flashWins.delete(d.id));
  // @ts-ignore — once() с resolve обещания: TypeScript не подбирает перегрузку по имени события.
  f = { win, ready: new Promise((ok) => win.webContents.once("did-finish-load", ok)) };
  win.loadFile(page("flash.html"));
  flashWins.set(d.id, f);
  return f;
}
function memFlash(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const pt = { x: Math.round(x), y: Math.round(y) };
  const shown = [];
  for (const d of screen.getAllDisplays()) {
    const { win, ready } = flashWinFor(d);
    const b = d.bounds;
    win.setBounds(b);
    shown.push(win);
    ready.then(() => {
      if (win.isDestroyed()) return;
      win.showInactive();
      win.moveTop();
      win.webContents.executeJavaScript(`go(${pt.x - b.x}, ${pt.y - b.y})`).catch(() => {});
    });
  }
  // Окна мониторов, которых больше нет, — закрыть.
  for (const [id, f] of flashWins) if (!shown.includes(f.win)) { flashWins.delete(id); if (!f.win.isDestroyed()) f.win.destroy(); }
  clearTimeout(flashHide);
  flashHide = setTimeout(() => { for (const w of shown) if (!w.isDestroyed()) w.hide(); }, FLASH_MS);
}
ipcMain.on("mem-flash", (_e, x, y) => memFlash(Number(x), Number(y)));
// Горничная подняла прибор — окна вспышки загружаются заранее, чтобы к щелчку уже были готовы.
ipcMain.on("mem-flash-prep", () => { for (const d of screen.getAllDisplays()) flashWinFor(d); });
function resetWidgetPlace() {
  settings.widget = { ...settings.widget, x: null, y: null, display: null, down: false };
  saveSettings();
  widget?.setBounds(widgetBounds());
  widget?.webContents.send("down", false);
  widget?.webContents.send("down-shown");
}

function createWidget() {
  if (widget) return;
  widget = new BrowserWindow({
    ...widgetBounds(),
    frame: false, transparent: true, resizable: false, skipTaskbar: true,
    alwaysOnTop: true, hasShadow: false, show: false, webPreferences: { ...prefs, backgroundThrottling: false }, // не засыпать в фоне
  });
  // Выше полноэкранных окон и игр в оконном режиме.
  widget.setAlwaysOnTop(true, "screen-saver");
  widget.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Прозрачность — только у панели (в renderer); сама фигурка всегда непрозрачная.
  widget.loadFile(page("widget.html"));
  mouseOn = null;
  applyMouse();
  widget.on("show", hoverWake);
  hoverWake();
  // Включён щелчком по значку (ждёт отчёта окна — besideWait, или уже прячет содержимое — besideNext) — не показывать на прежнем
  // месте: покажет besideGo, уже рядом с главным окном.
  widget.once("ready-to-show", () => besideWait || besideNext || widget.showInactive());
  widget.on("moved", rememberWidget);
  widget.on("focus", () => flog("win-focus"));
  widget.on("blur", () => flog("win-blur"));
  widget.on("closed", () => {
    stopWidgetDrag();
    widget = null;
    // Закрыли посреди хода к главному окну — его флажки и таймер не должны достаться следующему окну, включённому обычным путём.
    besideWait = false;
    besideNext = besideShow = null;
    clearTimeout(besideTimer);
  });
  // Страница виджета упала или зависла — окно оставалось пустым и прозрачным, будто виджет пропал. Загружаем заново.
  widget.webContents.on("did-start-loading", stopWidgetDrag);
  widget.webContents.on("render-process-gone", (_e, d) => {
    stopWidgetDrag();
    maidLog("страница виджета упала:", d.reason, d.exitCode);
    if (d.reason !== "clean-exit" && widget && !widget.isDestroyed()) widget.reload();
  });
  widget.on("unresponsive", () => {
    maidLog("страница виджета зависла");
    if (widget && !widget.isDestroyed()) widget.webContents.forcefullyCrashRenderer();
  });
}

// Клики по прозрачной части проходят в окно под виджетом. Над фигуркой, панелью и облачком мышь включается.
let hovering = false;
let mouseOn = null;
function applyMouse() {
  if (!widget) return;
  const on = Boolean(hovering || typing);
  if (on === mouseOn) return;
  mouseOn = on;
  widget.setIgnoreMouseEvents(!on, { forward: true });
}
// Опрос курсора: над панелью/облачком/фигуркой — окно принимает мышь, иначе клики идут сквозь.
let regions = [];
// Окно всегда «фокусируемое»: щелчок по нему Windows активирует сама, и чат принимает ввод с первого раза.
// Раньше окно было нефокусируемым и переключалось на лету (setFocusable) — фокус не доходил, а окно мигало при каждом щелчке.
let overChat = false;
const flog = (...a) => { if (process.env.MAID_FOCUS_LOG) fs.appendFileSync(process.env.MAID_FOCUS_LOG, `${Date.now() % 100000} ${a.join(" ")} focused=${widget?.isFocused()} focusable=${widget?.isFocusable?.()}
`); };
// Курсор над фигуркой, облачком или панелью (regions от виджета, в координатах окна).
function cursorOver() {
  const b = widget.getBounds();
  const c = screen.getCursorScreenPoint();
  const x = c.x - b.x;
  const y = c.y - b.y;
  return x >= 0 && y >= 0 && x < b.width && y < b.height && regions.some((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
}
// Опрос курсора (ревью С-03, 04.12.2026): раньше — каждые 30 мс всегда, даже без виджета и при заблокированном экране.
// Теперь: раз в HOVER_MS, пока мышь и клавиатура в ходу; человек не трогал их HOVER_IDLE_SEC и дольше (система: getSystemIdleTime) —
// курсор стоит, наведение не меняется: раз в HOVER_IDLE_MS только спросить, не тронули ли (первое движение — снова частый опрос,
// пока курсор доезжает до виджета); окно скрыто — так же редко; виджета нет или экран заблокирован (lock-screen) — опрос стоит,
// заводят его снова hoverWake: новое окно виджета, его show, unlock-screen, пробуждение ПК.
// Сменились прямоугольники от виджета (ipcMain «regions») — наведение сверяется сразу, и в простое тоже.
const HOVER_MS = 100;
const HOVER_IDLE_MS = 250;
const HOVER_IDLE_SEC = 3;
let hoverTimer = null;
let screenLocked = false;
/** Пауза до следующего опроса курсора: 0 — опрос стоит (виджета нет, экран заблокирован). */
function hoverDelay() {
  if (!widget || widget.isDestroyed() || screenLocked) return 0;
  if (!widget.isVisible()) return HOVER_IDLE_MS;
  return powerMonitor.getSystemIdleTime() >= HOVER_IDLE_SEC ? HOVER_IDLE_MS : HOVER_MS;
}
function hoverTick() {
  hoverTimer = null;
  const wait = hoverDelay();
  if (!wait) return;
  if (wait === HOVER_MS) hoverCheck();
  hoverTimer = setTimeout(hoverTick, wait);
}
/** Завести опрос курсора, если стоит (идёт — не трогать: второй таймер не нужен). */
function hoverWake() { if (!hoverTimer) hoverTick(); }
function hoverCheck() {
  if (!widget || widget.isDestroyed() || typing || drag || sizing) return;
  const b = widget.getBounds();
  const c = screen.getCursorScreenPoint();
  const x = c.x - b.x;
  const y = c.y - b.y;
  const inside = cursorOver();
  if (inside !== hovering) {
    hovering = inside;
    applyMouse();
  }
  const chat = inside && regions.some((r) => r.chat && x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
  if (chat !== overChat) {
    overChat = chat;
    flog("overChat", chat);
  }
}

// Сторож виджета: виджет иногда пропадал «сам», а в журнале — ничего. Раз в 15 с (setInterval при запуске) проверяет окно и
// страницу (виджет отзывается раз в 20 с: «alive», жива ли страница и нарисована ли фигурка). Беда — запись в журнал один раз,
// с программой на переднем плане, и окно обратно; страница молчит дольше 3 минут — перезагрузка. Проверка — test/widget-patrol.test.cjs.
let widgetAlive = Date.now();
let widgetDrawn = true;
let widgetHidden = false; // страница считает себя скрытой (document.hidden), хотя окно видно — не рисуется
let widgetIssue = ""; // о чём уже записано — не повторять каждые 15 с
/** Что не так с виджетом; пусто — всё хорошо. silent — мс с последнего отклика страницы (под игрой таймеры реже — порог 3 минуты). */
function widgetTrouble(w, displays) {
  const out = [];
  if (!w.visible) out.push("окно спрятано");
  if (w.minimized) out.push("окно свёрнуто");
  const b = w.bounds;
  if (!displays.some((d) => { const a = d.workArea; return b.x < a.x + a.width && b.x + b.width > a.x && b.y < a.y + a.height && b.y + b.height > a.y; })) out.push("окно за экраном");
  if (!w.top) out.push("не поверх окон");
  if (w.silent > 180_000) out.push("страница молчит");
  if (w.drawn === false) out.push("фигурка не нарисована");
  if (w.visible && w.pageHidden) out.push("страница считает себя скрытой");
  return out;
}
function patrolWidget() {
  if (!settings.widget.show || !widget || widget.isDestroyed()) return;
  const why = widgetTrouble({
    visible: widget.isVisible(), minimized: widget.isMinimized(), top: widget.isAlwaysOnTop(), bounds: widget.getBounds(),
    silent: Date.now() - widgetAlive, drawn: widgetDrawn, pageHidden: widgetHidden,
  }, screen.getAllDisplays());
  const issue = why.join(", ");
  if (issue !== widgetIssue) {
    let fg = "";
    // Какая программа впереди — только если человек разрешил учёт времени (решение 62): без него программа окна не смотрит.
    // На паузе учёта и у программы из «Не считать» (И-03) имени в журнале тоже нет.
    if (settings.tracker.enabled && !trackerPaused()) try { fg = foreground()?.name ?? ""; } catch { /* не Windows или koffi не загрузился */ }
    if (fg && isSkipped([fg], trackerSkip())) fg = "";
    maidLog(issue ? `виджет пропал: ${issue}` : `виджет снова виден (было: ${widgetIssue})`, fg && `· впереди ${fg}`);
    widgetIssue = issue;
  }
  if (why.includes("страница молчит")) {
    widgetAlive = Date.now();
    widget.reload();
  } else if (why.some((x) => x !== "фигурка не нарисована")) reviveWidget("сторож");
}
ipcMain.on("alive", (_e, drawn, hidden) => {
  widgetAlive = Date.now();
  widgetDrawn = drawn !== false;
  widgetHidden = hidden === true;
  if (widgetHidden) patrolWidget(); // скрыли — показать сразу, не ждать 15 с
});

/** Окно есть, но не видно (свернулось, спряталось, ушло за край, оказалось под другими окнами) — вернуть на экран и наверх. */
function reviveWidget(why) {
  if (!widget || widget.isDestroyed()) return;
  if (widget.isMinimized()) widget.restore();
  const b = widget.getBounds();
  if (!screen.getAllDisplays().some((d) => { const a = d.workArea; return b.x < a.x + a.width && b.x + b.width > a.x && b.y < a.y + a.height && b.y + b.height > a.y; })) {
    maidLog("виджет за экраном — возвращаю:", why);
    widget.setBounds(widgetBounds());
  }
  widget.showInactive();
  widget.setAlwaysOnTop(true, "screen-saver");
  widget.moveTop();
}

// Виджет пропадал целиком, пока программа работала: после сна ПК, смены экранов или сбоя видеочасти окно оставалось пустым
// и прозрачным, уходило за край или под другие окна. Что случилось — в журнал; окно — обратно.
function watchWidget() {
  app.on("child-process-gone", (_e, d) => {
    maidLog("сбой процесса:", d.type, d.reason, d.exitCode);
    if (!quitting) crashes?.gone(d.type === "GPU" ? "gpu" : d.type === "Utility" ? "utility" : "child", d.reason);
    // Видеочасть упала — прозрачное окно больше не рисуется; страница виджета загружается заново.
    if (d.type === "GPU" && d.reason !== "clean-exit" && widget && !widget.isDestroyed()) widget.reload();
  });
  powerMonitor.on("suspend", () => { maidLog("сон ПК"); counter?.save(); });
  // Экран заблокирован — курсора над виджетом не будет: опрос стоит до разблокировки (ревью С-03).
  powerMonitor.on("lock-screen", () => { screenLocked = true; });
  powerMonitor.on("unlock-screen", () => { screenLocked = false; hoverWake(); });
  // После пробуждения экраны подключаются не сразу — вернуть окно чуть погодя.
  // Проснулся — и обновление проверить снова через минуту (сеть успевает подняться): проверка во сне падает.
  powerMonitor.on("resume", () => { maidLog("пробуждение ПК"); hoverWake(); setTimeout(() => reviveWidget("пробуждение ПК"), 3000); if (app.isPackaged) setTimeout(() => void updates.check(), 60_000); });
  screen.on("display-added", () => { maidLog("экран подключён"); reviveWidget("экран подключён"); });
  screen.on("display-removed", () => { maidLog("экран отключён"); widget?.setBounds(widgetBounds()); });
  screen.on("display-metrics-changed", (_e, _d, changed) => { maidLog("экран изменился:", changed.join(",")); reviveWidget("экран изменился"); });
}

function toggleWidget(show = !widget) {
  settings.widget.show = show;
  saveSettings();
  if (show && widget && !widget.isDestroyed()) reviveWidget("из меню");
  else if (show) createWidget();
  else widget?.close();
  refreshTray();
}

// --- быстрый ввод --- (quickwin.js: поверх любых окон, на экране под курсором; закрыли — фокус обратно в прежнюю программу)
const quickFocus = createQuickFocus({
  native: nativeWin32(),
  area: () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea,
  own: (h) => BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && hwndOf(w.getNativeWindowHandle()) === h),
  look: () => lookCurrent,
  log: (m) => console.warn(m),
});
function showQuick() {
  countUse("widget.quick");
  if (!quick) {
    quick = new BrowserWindow({ ...QUICK_OPTS, webPreferences: prefs });
    quick.loadFile(page("quick.html"));
    quick.on("blur", () => quickFocus.blurred(quick));
    quick.on("closed", () => (quick = null));
    quick.once("ready-to-show", () => quick && quickFocus.show(quick));
    return;
  }
  quickFocus.show(quick);
}
const hideQuick = () => quickFocus.close(quick);

function refreshTray() {
  if (!tray) return;
  tray.setToolTip(trackerPaused() ? `Горничная · время не считается до ${hhmm(Number(settings.tracker.pauseUntil))}` : "Горничная");
  tray.setContextMenu(Menu.buildFromTemplate(/** @type {Electron.MenuItemConstructorOptions[]} */ ([
    // Программа в тестовом аккаунте (settings:enter-test) — возврат в свой отсюда, даже если окно сайта не открывается.
    // Свой ключ не отложен (вошли в тестовый без своего входа) — честно «выйти из тестового», как в настройках и метке «ТЕСТ».
    ...(settings.testId ? [{ label: `Тест #${settings.testId} — ${settings.homeTokenEnc ? "вернуться в свой аккаунт" : "выйти из тестового"}`, click: backFromTray }, { type: "separator" }] : []),
    { label: "Открыть", click: () => showMain() },
    { label: "Настройки", click: () => showMain(true) },
    { label: `Быстрая запись (${settings.keys.quick.replace("Control", "Ctrl")})`, click: showQuick },
    { label: widget ? "Скрыть виджет" : "Показать виджет", click: () => toggleWidget() },
    { label: "Экскурсия", enabled: Boolean(widget), click: () => widget?.webContents.send("tour") },
    // Пауза учёта времени (И-03): идёт — видно до скольки, тот же пункт снимает раньше.
    ...(settings.tracker.enabled ? [trackerPaused()
      ? { label: `Время не считается до ${hhmm(Number(settings.tracker.pauseUntil))} — считать снова`, click: () => setPause(false) }
      : { label: "Не считать ближайший час", click: () => setPause(true) }] : []),
    { type: "separator" },
    { label: "Запускать с Windows", type: "checkbox", checked: Boolean(settings.autostart), enabled: app.isPackaged,
      click: (it) => { settings.autostart = it.checked; saveSettings(); applyAutostart(); } },
    ...(["available", "waiting", "error"].includes(updates.state().status) && updates.state().next ? [{ label: `Обновить до ${updates.state().next}`, click: () => { countUse("widget.update"); void updates.install(); } }] : []),
    { label: "Выход", click: () => { quitting = true; app.quit(); } },
  ])));
}

function registerKeys() {
  globalShortcut.unregisterAll();
  const key = settings.keys.quick;
  if (!key) return;
  try {
    if (!globalShortcut.register(key, showQuick)) console.warn("клавиша занята:", key);
  } catch (e) {
    console.warn("клавиша не подходит:", key, e.message);
  }
}

// --- трекер ---
let trackerTimer = null;
let trackerState = { last: null, error: null };
// Свой учёт времени (activity.js): замер раз в 5 с, день — в userData/activity, на сервер — раз в 10 мин (trackOnce).
let counter = null;
let tickTimer = null;
let saveTimer = null;
async function trackOnce() {
  if (!settings.tracker.enabled || !token()) return;
  const days = [localDay()];
  // Сразу после полуночи досчитать вчерашний день.
  const now = new Date();
  if (now.getHours() === 0 && now.getMinutes() < 30) days.unshift(localDay(new Date(now.getTime() - 3600_000)));
  try {
    const names = [];
    for (const d of days) {
      const day = counter.summary(d, settings.tracker.games);
      await api("POST", "/api/activity", day);
      for (const x of [...day.apps, ...day.games]) if (!isSkipped([x.name], trackerSkip())) names.push(x.name);
    }
    trackerState = { last: new Date().toISOString(), error: null };
    sendIcons(names, days).catch((e) => console.warn("[icons]", e.message));
  } catch (e) {
    trackerState = { last: trackerState.last, error: e.message };
  }
  broadcast("tracker", trackerState);
}
// Значки программ из статистики — один раз на программу (settings.tracker.iconsSent).
async function sendIcons(names, days) {
  const sent = new Set(settings.tracker.iconsSent ?? []);
  const paths = new Map(days.flatMap((d) => [...counter.paths(d)]));
  const icons = await newIcons(names, sent, paths);
  if (!icons.length) return;
  await api("POST", "/api/icons", { icons });
  for (const i of icons) sent.add(iconKey(i.name));
  settings.tracker.iconsSent = [...sent];
  saveSettings();
}
/** Как main заводит счётчик: папка дня, простой, «Не считать» и пауза — из настроек на каждом замере (правка встаёт сразу). */
function trackerOptions() {
  return {
    dir: path.join(app.getPath("userData"), "activity"),
    idle: () => ({ sec: powerMonitor.getSystemIdleTime(), locked: powerMonitor.getSystemIdleState(1) === "locked" }),
    log: maidLog,
    skip: trackerSkip,
    paused: trackerPaused,
  };
}

// --- «Не считать эту программу» и «Не считать ближайший час» (пачка 9 ревью, И-03, решение 64) ---
// Список «Не считать» (tracker.skip) — в учётной записи (deskprefs.js, ключ skip): ставится на сайте в «Обзор → Компьютер», вернуть —
// там же или в «Настройки → Программа». Исключённая программа с этой минуты не считается и её новое время не уходит на сервер;
// прежние минуты остаются. Пауза — только этого ПК: конец паузы (tracker.pauseUntil, мс) в settings.json, переживает перезапуск;
// кончилась — снимается сама (armPause), снять раньше — тот же пункт меню значка или кнопка на сайте.
function trackerSkip() { return settings.tracker.skip ?? []; }
function pauseLeft() { return Math.max(0, (Number(settings.tracker.pauseUntil) || 0) - Date.now()); }
function trackerPaused() { return settings.tracker.enabled === true && pauseLeft() > 0; }
let pauseTimer = null;
/** Будильник на конец паузы; кончилась (и пока программа была закрыта) — убрать из файла, меню и сайту — как есть. */
function armPause() {
  clearTimeout(pauseTimer);
  pauseTimer = null;
  if (settings.tracker.pauseUntil === undefined) return;
  const left = pauseLeft();
  if (left > 0 && settings.tracker.enabled) { pauseTimer = setTimeout(armPause, left + 500); return; }
  delete settings.tracker.pauseUntil;
  saveSettings();
  maidLog("учёт времени: пауза кончилась");
  trackerChanged();
}
/** Поставить (on) или снять паузу на PAUSE_MS. Учёт выключен — паузы нет. Возвращает, записалось ли на диск. */
function setPause(on) {
  if (on && !settings.tracker.enabled) return true;
  if (on) settings.tracker.pauseUntil = Date.now() + PAUSE_MS;
  else delete settings.tracker.pauseUntil;
  const saved = saveSettings();
  maidLog(on ? "учёт времени: пауза на час" : "учёт времени: пауза снята");
  armPause();
  trackerChanged();
  return saved;
}
const hhmm = (ms) => new Date(ms).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
/** Учёт для сайта («Настройки → Программа»): включён ли, ответ на вопрос, конец паузы. */
function trackerView() {
  return { enabled: Boolean(settings.tracker.enabled), consent: settings.tracker.consent ?? null, pauseUntil: trackerPaused() ? new Date(Number(settings.tracker.pauseUntil)).toISOString() : null };
}
/** Учёт или пауза поменялись: меню значка, окна перечитывают настройки, сайт в окне — своё. */
function trackerChanged() {
  refreshTray();
  broadcast("changed", null);
  if (mainWin && !mainWin.isDestroyed() && !mainWin.isLocal) mainWin.webContents.send("app:tracker", trackerView());
}

function startTracker() {
  clearInterval(trackerTimer);
  clearInterval(tickTimer);
  clearInterval(saveTimer);
  counter?.save();
  // Выключен «Отправлять время за ПК» или человек ещё не ответил на вопрос (consent "ask", решение 62) — и не считаем: ничего не
  // пишется даже на диск, окна не смотрятся.
  if (!settings.tracker.enabled) return;
  counter ??= createTracker(trackerOptions());
  tickTimer = setInterval(() => counter.tick(), STEP_MS);
  saveTimer = setInterval(() => counter.save(), 60_000);
  trackerTimer = setInterval(trackOnce, 10 * 60_000);
  setTimeout(trackOnce, 15_000);
}

function broadcast(channel, data) {
  for (const w of [mainWin, widget, quick]) if (w && !w.isDestroyed()) w.webContents.send(channel, data);
}

// --- связь с окнами ---
// Клиент — по окну, которое спросило: виджет, быстрая запись; остальное (и фоновые запросы) — desktop.
const clientOfWin = (wc) =>
  (widget && !widget.isDestroyed() && wc === widget.webContents ? "widget" : quick && !quick.isDestroyed() && wc === quick.webContents ? "quick" : "desktop");
// Правка из виджета или быстрой записи прошла — сайт в главном окне перечитывает экран сразу (web/src/sync.ts), а не ждёт опроса.
// Обратно: правка на сайте в главном окне — виджет сразу перечитывает данные дня («app:data-changed» ниже).
const DATA_QUIET = /^\/api\/(events\/usage|usage|crashes|activity|album|push\/|login|logout|sync)/;
// opts (необязательно) — { key }: свой номер запроса окна (очередь «сделаю сама», «Повторить»), один на все повторы действия.
ipcMain.handle("api", async (e, method, p, body, opts) => {
  const client = clientOfWin(e.sender);
  if (opts !== undefined && opts !== null && typeof opts !== "object") throw new Error("неверный запрос");
  const out = await api(method, p, body, false, client, opts?.key ?? null);
  if (method !== "GET" && client !== "desktop" && !DATA_QUIET.test(String(p))) dataChanged(e.sender);
  // Опрос виджета: номер правки настроек виджета в учётной записи (wp) — правили на другом ПК, взять (deskprefs.js).
  if (method === "GET" && p === "/api/sync") deskPrefs.seen(out?.wp);
  return out;
});
/** Данные поменялись в окне from: остальные окна программы перечитывают (сайт — «app:data-changed», виджет — «data»). */
function dataChanged(from) {
  if (mainWin && !mainWin.isDestroyed() && mainWin.webContents !== from && !mainWin.isLocal) mainWin.webContents.send("app:data-changed");
  for (const w of [widget, quick]) if (w && !w.isDestroyed() && w.webContents !== from) w.webContents.send("data", null);
}
// «⭐ Оформить подписку» (widget.js payButtons, quick.js): открыть счёт Telegram в системе. Ссылка — из последнего 402
// или свежая с сервера; открывается только https://t.me/…. Ответ окну — "" или текст, почему не открылось.
ipcMain.handle("pay-open", async (e) => {
  let url = lastPay && Date.now() - lastPay.at < PAY_FRESH_MS ? lastPay.url : null;
  if (!url) {
    try {
      url = (await api("POST", "/api/billing/link", {}, false, clientOfWin(e.sender)))?.url;
    } catch (err) {
      return String(err?.message ?? err).replace(PAY_MARK, "").replace(KEEP_MARK, "");
    }
  }
  if (!isPayUrl(url)) return "Сервер прислал непонятную ссылку на оплату.";
  lastPay = { url, at: Date.now() };
  await shell.openExternal(url);
  return "";
});

// Счётчики фич для админки (usage.js): имена — только из белого списка, только от виджета и быстрой записи.
// Пачка — раз в USAGE_EVERY_MS (whenReady) и при выходе (before-quit); нет входа — счёт ждёт, ошибки окнам не показываются.
let usage = null;
const countUse = (name) => usage?.count(name);
ipcMain.on("usage", (e, name) => { if (clientOfWin(e.sender) !== "desktop") countUse(name); });
const sendUsage = (body) => (token() ? api("POST", "/api/events/usage", body, false, "widget") : Promise.reject(new Error("нет входа")));

// Падения для админки «Падения» (crashes.js): тип, место в коде, процесс, версия, отпечаток — без текста ошибки и путей ПК.
// Окно шлёт свою ошибку (renderer/common.js → preload maid.crash); принимаем только от своих окон и только эти поля.
let crashes = null;
const crashProc = (wc) => {
  const c = clientOfWin(wc);
  return c === "widget" || c === "quick" ? c : "window";
};
const sendCrashes = (body) => (token() ? api("POST", "/api/events/crash", body, false, "widget") : Promise.reject(new Error("нет входа")));
const short = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
ipcMain.on("crash", (e, x) => {
  if (!x || typeof x !== "object" || BrowserWindow.fromWebContents(e.sender) == null) return;
  crashes?.error({ name: short(x.name, 60), message: short(x.message, 500), stack: short(x.stack, 4000) }, crashProc(e.sender));
});

// «Перекрасить Рину» (renderer/maidlook.js): виджет читает анимации и маски из assets и хранит перекрашенные в
// userData/maid-look/<ключ>/<имя>.webp — одну папку, нынешний набор (look:keep убирает остальные). Только виджету.
const LOOK_NAME = /^(?=.{1,24}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LOOK_SET = /^look\d{1,4}-[a-z]{1,12}-[a-z]{1,12}$/;
const lookDir = () => path.join(app.getPath("userData"), "maid-look");
const fromWidget = (e) => !!widget && !widget.isDestroyed() && e.sender === widget.webContents;
const isWebp = (b) => b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP";
ipcMain.handle("look:asset", (e, name, keep) => {
  if (!fromWidget(e) || !LOOK_NAME.test(String(name))) return null;
  try { return fs.readFileSync(path.join(__dirname, "..", "assets", keep ? "maid-keep" : "maid", `${name}.webp`)); } catch { return null; }
});
// Горничная в окошке быстрой записи (quick.js) — в тех же цветах, что в виджете: перекрашенная из кэша нынешнего набора;
// своих цветов или нет файла — null, страница берёт исходник из assets.
let lookCurrent = "";
let lookBusy = ""; // набор, который сейчас собирает виджет (последний look:get / look:put) — см. look:keep
ipcMain.handle("quick:maid", (e, name) => {
  if (!quick || quick.isDestroyed() || e.sender !== quick.webContents || !lookCurrent || !LOOK_NAME.test(String(name))) return null;
  try { const b = fs.readFileSync(path.join(lookDir(), lookCurrent, `${name}.webp`)); return isWebp(b) ? b : null; } catch { return null; }
});
ipcMain.handle("look:get", (e, set, name) => {
  if (!fromWidget(e) || !LOOK_SET.test(String(set)) || !LOOK_NAME.test(String(name))) return null;
  lookBusy = set; // идёт сборка этого набора — стирание по прежнему look:keep его не тронет
  try { const b = fs.readFileSync(path.join(lookDir(), set, `${name}.webp`)); return isWebp(b) ? b : null; } catch { return null; }
});
ipcMain.handle("look:put", (e, set, name, bytes) => {
  if (!fromWidget(e) || !LOOK_SET.test(String(set)) || !LOOK_NAME.test(String(name)) || !(bytes instanceof Uint8Array)) return false;
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length > 40_000_000 || !isWebp(b)) return false;
  lookBusy = set;
  try {
    const dir = path.join(lookDir(), set);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${name}.webp`);
    fs.writeFileSync(file + ".tmp", b); // оборвалась запись — недописанный файл не выдаст себя за готовый
    fs.renameSync(file + ".tmp", file);
    return true;
  } catch (err) {
    maidLog("перекраска: не записалось", name, err?.message ?? err);
    return false;
  }
});
// Стирание — асинхронно и с повторами: только что записанный файл Windows может ещё держать чужой процесс (антивирус,
// индексатор) — rmSync без повторов падал с EBUSY/EPERM, ошибка глоталась, и старый набор оставался на диске. Набор сперва
// целиком переименовывается в «.trash-…» (выходит разом — не остаётся наполовину стёртым), корзина стирается потом. Перед каждой
// попыткой переименования — сверка: набор, ставший нынешним (lookCurrent) или нужный идущей сборке (lookBusy — последний
// набор из look:get/look:put), не трогается. Вызовы look:keep идут по очереди (lookQueue). Неудача — строка в maid.log.
const LOOK_RM = { recursive: true, force: true, maxRetries: 8, retryDelay: 50 }; // до ~1,8 с, окно не замирает
const LOOK_TRIES = 9;
let lookQueue = Promise.resolve(), lookTrash = 0;
const lookWait = (ms) => new Promise((r) => setTimeout(r, ms));
async function lookDrop(d) {
  let trash = d;
  if (!d.startsWith(".trash-")) {
    for (let i = 0; ; i++) {
      if (d === lookCurrent || d === lookBusy) return; // пока стирали — набор снова нужен
      trash = `.trash-${process.pid}-${Date.now()}-${++lookTrash}`;
      try { await fs.promises.rename(path.join(lookDir(), d), path.join(lookDir(), trash)); break; } catch (err) {
        if (err?.code === "ENOENT") return;
        if (i + 1 >= LOOK_TRIES) return maidLog("перекраска: не стёрся набор", d, err?.code ?? err?.message ?? err);
        await lookWait(50 * (i + 1));
      }
    }
  }
  await fs.promises.rm(path.join(lookDir(), trash), LOOK_RM).catch((err) => maidLog("перекраска: не стёрся набор", d, err?.code ?? err?.message ?? err));
}
ipcMain.handle("look:keep", (e, set) => {
  if (!fromWidget(e) || (set !== null && !LOOK_SET.test(String(set)))) return false;
  lookCurrent = set ?? ""; // готовый набор цветов — его же берёт горничная в окошке быстрой записи (quick:maid)
  lookBusy = "";
  const run = lookQueue.then(async () => {
    let dirs = [];
    try { dirs = fs.readdirSync(lookDir()); } catch { return; } // папки ещё нет — стирать нечего
    await Promise.all(dirs.filter((d) => d !== lookCurrent).map(lookDrop));
  });
  lookQueue = run.catch(() => {});
  return run.then(() => true, () => true);
});
// Раздел приложения (щелчок по карточке в облачке горничной): главное окно открывается сразу на нём.
// «/habits?h=12» — щелчок по названию привычки в виджете: страница привычек со статистикой этой привычки.
// «/habits?g=3» — «Изменить…» в меню строки группы привычек: страница привычек с листом этой группы.
ipcMain.on("open-section", (e, p) => {
  if (clientOfWin(e.sender) === "widget") countUse(p === "/widget" ? "widget.settings" : "widget.section");
  if (!/^\/[\w\/-]*(\?g=\d+|\?h=\d+(&edit=1)?)?$/.test(String(p)) || !/^https?:\/\//.test(settings.server)) return showMain();
  showMain();
  mainWin?.loadURL(settings.server.replace(/\/$/, "") + p);
});
// Окнам — настройки без ключа и без своего отложенного ключа (тестовый аккаунт: только номер testId и признак hasHome).
const shown = () => { const { token: _t, homeTokenEnc: _h, homeServer: _hs, ...rest } = settings; return { ...rest, hasToken: Boolean(token() || tokenEnc), loginStale, insecure: insecure(settings.server), testId: settings.testId ?? null, hasHome: Boolean(settings.homeTokenEnc), tracker: { ...settings.tracker, state: trackerState }, trackAsk: trackAskNow() }; };
/** Спросить ли про учёт времени (виджет, trackask.js): человек ещё не ответил, и файл настроек прочитан (занятый файл — ещё не
 *  знаем, новая ли это установка). */
const trackAskNow = () => settings.tracker.consent === "ask" && !settingsUnread;
// http:// не на этом компьютере — ключ и дневник идут открытым текстом.
function insecure(s) {
  try { const u = new URL(String(s)); return u.protocol === "http:" && !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(u.hostname); } catch { return false; }
}
ipcMain.handle("settings:get", shown);
ipcMain.on("widget-ready", (e) => {
  e.sender.send("opacity", settings.widget.opacity);
  e.sender.send("down", Boolean(settings.widget.down));
  e.sender.send("down-shown");
  e.sender.send("update", updates.state());
  if (e.sender === widget?.webContents) tellUpdated(e.sender);
});
/** Вход логином и паролем на сервере: ключ для программы (POST /api/login, как вход сайта). Ошибки — понятными словами. */
async function loginOnServer(base, login, password, label, moved = false) {
  let res;
  try {
    // redirect: "manual" — пароль уходит только на адрес, который программа приняла (movedTo), а не туда, куда перенаправили.
    res = await fetch(new URL("/api/login", base), {
      method: "POST", headers: { "Content-Type": "application/json", ...maidHeaders() }, redirect: "manual",
      body: JSON.stringify({ login, password, label }), signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    maidLog("вход: нет связи с сервером:", e?.cause?.code ?? e?.cause?.message ?? e?.name ?? e?.message ?? e);
    throw new Error(e?.name === "TimeoutError" ? "Сервер не ответил. Проверьте адрес сервера и интернет." : "Нет связи с сервером. Проверьте адрес сервера и интернет.");
  }
  // Сервер на другом адресе: вписали http://IP — вход идёт на https-адрес, куда он перенаправил, и сохраняется он (origin).
  const to = movedTo(base, res);
  if (to && !moved) return loginOnServer(to, login, password, label, true);
  const away = redirectOf(base, res);
  if (away) {
    maidLog("вход: сервер перенаправил на", away.origin, to ? "второй раз подряд" : "— чужой адрес: вход отменён");
    throw new Error(`Сервер отправил вход на другой адрес: ${away.origin}. Программа входит только на свой сервер, поэтому вход отменён. Проверьте адрес сервера.`);
  }
  /** @type {any} */
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new Error("Неверный логин или пароль.");
  if (!res.ok || typeof data.token !== "string") {
    maidLog("вход: сервер ответил", res.status);
    throw new Error(data.error ? `Сервер: ${data.error}` : `Сервер ответил ошибкой ${res.status}. Проверьте адрес сервера.`);
  }
  // Адрес, на котором сервер в итоге ответил (после переезда — новый).
  return { token: data.token, origin: base };
}
// Вход в программу — из окна настроек (адрес, логин и пароль) или из виджета, когда вход устарел (адрес, логин и пароль;
// пустой адрес в виджете — из настроек).
// Один ключ на всю программу: открытый сайт в главном окне получает его сразу (site-login:get — при следующем открытии). Пароль не хранится.
ipcMain.handle("settings:login", async (e, form) => {
  const fromWidget = Boolean(widget && e.sender === widget.webContents);
  if (!isSettingsPage(e.sender) && !fromWidget) throw new Error("неверный запрос");
  const typed = String(form?.server ?? "").trim();
  const base = serverBase(fromWidget && !typed ? settings.server : typed);
  if (!base) throw new Error("Адрес сервера: нужен вида https://example.com");
  const login = String(form?.login ?? "").trim();
  const password = String(form?.password ?? "");
  if (!login || !password) throw new Error("Впишите логин и пароль.");
  const { token: key, origin } = await loginOnServer(base, login, password, "Программа на ПК");
  if (origin !== base) maidLog("вход: сервер на другом адресе:", base, "→", origin);
  // Вошли логином и паролем тестового аккаунта (27.11.2026) — свой ключ откладывается, как при входе из админки (testTurn): в ту же
  // запись на диск, что и новый ключ. Не узнать, тестовый ли (нет связи), или свой ключ некуда отложить — отказ, новый ключ закрыт.
  return inTurn(async () => {
    // Прежний живой ключ программы (вошли заново, не выходя): закрыть на сервере, иначе в «Вход и устройства» копятся лишние входы.
    const prev = settings.token && settings.token !== key ? { key: settings.token, base: settings.server } : null;
    const turned = await testTurn(origin, key).catch(async (err) => { await dropKey(origin, key); throw err; });
    settings.server = origin;
    settings.token = key;
    tokenEnc = "";
    loginStale = false;
    if (turned) { usage?.drop(); crashes?.drop(); } // счёт и падения прежнего аккаунта — не под новым ключом (как site-login:keep)
    // Записать на диск не вышло (файл занят, «только для чтения») — вход всё равно доводится до конца: ключ в памяти, сайт и окна
    // о нём знают, прежний ключ закрыт; человеку — честно, что на диске входа нет: уведомлением (виджет saveError не показывает,
    // окно настроек сразу уходит на сайт) и saveError в ответе.
    const saved = saveSettings();
    refreshTray();
    maidLog("вход в программу выполнен", saved ? "" : "(на диск не записан)");
    if (!saved) {
      try { new Notification({ title: "Горничная", body: LOGIN_SAVE_FAIL }).show(); } catch { /* текст есть и в ответе */ }
    }
    // Сайт в главном окне — с тем же входом сразу (иначе он остался бы на странице входа).
    siteUse(key);
    broadcast("changed", null);
    deskPrefsSoon(); // настройки виджета этого аккаунта — с сервера (первый вход на новом ПК)
    // Прежний тестовый ключ — закрыть после того, как сайт получил новый (иначе его запросы с прежним ключом поймали бы 401).
    if (turned?.old) await dropKey(turned.oldBase, turned.old);
    else if (prev && !turned) await dropKey(prev.base, prev.key); // переход в тест — свой ключ отложен (testTurn), его не закрывать
    return saved ? shown() : { ...shown(), saveError: LOGIN_SAVE_FAIL };
  });
});
ipcMain.handle("settings:set", (e, patch) => {
  patch = { ...patch };
  // Адрес сервера и ключ меняет только вход (settings:login), свой отложенный ключ и номер тестового — только переход в тест и возврат.
  delete patch.server;
  delete patch.autoUpdate;
  delete patch.updateAttempt;
  delete patch.token;
  delete patch.homeTokenEnc;
  delete patch.testId;
  delete patch.prefsSync; // сверка настроек с учётной записью — только deskprefs.js
  // Учёт времени (решение 62): галочка «Считать и отправлять время за ПК» — тоже ответ. Включили — «Да»; выключили после «Да» — «Нет».
  // Сохранили другое с невключённой галочкой — вопрос остаётся (это не ответ). Сам ответ окно не пишет — только так и tracker:consent.
  const tr = isObj(patch.tracker) ? { ...patch.tracker } : null;
  if (tr) {
    delete tr.consent;
    delete tr.pauseUntil; // пауза — только меню значка и сайт (setPause)
    if (tr.enabled !== undefined) tr.enabled = tr.enabled === true;
    if (settings.tracker.consent !== undefined && tr.enabled === true) tr.consent = "yes";
    else if (settings.tracker.consent === "yes" && tr.enabled === false) tr.consent = "no";
    patch.tracker = tr;
  } else delete patch.tracker;
  // Вид, клавиши, список игр поменялись — и в учётную запись (deskprefs.js).
  const keys = typeof patch.keys?.quick === "string" ? { quick: patch.keys.quick } : settings.keys;
  deskPrefs.edit(() => { settings = { ...settings, ...patch, widget: { ...settings.widget, ...patch.widget }, tracker: { ...settings.tracker, ...patch.tracker }, keys }; });
  const saved = saveSettings(); // не вышло — настройки всё равно действуют, окну — saveError вместо «Сохранено»
  registerKeys();
  applyAutostart();
  refreshTray();
  widget?.webContents.send("opacity", settings.widget.opacity);
  if (patch.widget && "show" in patch.widget) toggleWidget(patch.widget.show);
  if (patch.tracker) {
    if (!settings.tracker.enabled) delete settings.tracker.pauseUntil; // выключили учёт — паузы нет
    startTracker();
    armPause();
    trackerChanged();
  }
  broadcast("changed", null);
  return saved ? shown() : { ...shown(), saveError: SAVE_FAIL };
});

// --- тестовый аккаунт (27.11.2026, админка «Тестовые аккаунты»: server/src/admin-tests.ts, web/src/screens/AdminTests.tsx) ---
// Админ входит программой в тестовый аккаунт (ключ из админки — settings:enter-test, или логин и пароль тестового — settings:login)
// и возвращается в свой одной кнопкой (settings:switch-back: настройки, метка «ТЕСТ» в виджете, меню значка у часов, «Выйти» на сайте).
// Свой ключ до перехода шифруется защитой Windows (проверка расшифровкой) и ложится на диск (settings.homeTokenEnc и его сервер
// homeServer) той же атомарной записью, что номер теста и тестовый ключ: на диске не бывает тестового ключа без своего. Переход из теста
// в другой тест его не трогает (прежний тестовый ключ закрывается на сервере), он переживает перезапуск программы. Свой ключ уходит
// только на свой сервер: тестовый — только на том же сервере, что и свой вход. Не узнать, тестовый ли новый ключ (нет связи), или свой
// ещё не расшифровался — переход отменён, свой на месте. Окнам — только признаки hasHome и testId (shown). Свой ключ устарел (401) —
// возврат открывает обычную форму входа, данные на сервере целы.
// Сайт переключается раньше, чем прежний ключ закрывается на сервере; «вышли» от старой страницы до её перезагрузки (её запрос поймал
// 401 на прежнем ключе — сайт стёр вход) не считается выходом: sitePending — до site-login:get новой страницы.
let sitePending = false;
/** Сайт в главном окне — с этим ключом ("" — без входа): кладём ему localStorage «maid.token» и перезагружаем (или идём на to). */
function siteUse(key, to) {
  if (!mainWin || mainWin.isDestroyed() || mainWin.isLocal) return;
  // В окне не сайт своего сервера (страница ожидания, чужой адрес — Б-03): ключ туда не пишем, окно открывает свой сайт заново —
  // новая страница возьмёт ключ сама (site-login:get).
  if (!onServer(mainWin.webContents.getURL())) {
    maidLog("сайт: в окне не страница своего сервера — ключ не пишу, открываю сайт заново");
    return siteLoad(mainWin, settings.server.replace(/\/$/, "") + (to ?? "/"));
  }
  const put = key ? `localStorage.setItem("maid.token", ${JSON.stringify(key)});` : `localStorage.removeItem("maid.token");`;
  sitePending = true;
  mainWin.webContents.executeJavaScript(`${put} ${to ? `location.assign(${JSON.stringify(to)})` : "location.reload()"};`).catch(() => { sitePending = false; });
}
/** Чей ключ: GET /api/me с ним → { status, me }; нет связи — status 0. */
async function whoIs(base, key) {
  try {
    const res = await fetch(new URL("/api/me", base), { headers: { Authorization: `Bearer ${key}`, ...maidHeaders() }, signal: AbortSignal.timeout(30_000) });
    return { status: res.status, me: await res.json().catch(() => null) };
  } catch (e) {
    maidLog("тестовый: /api/me без ответа:", e?.cause?.code ?? e?.name ?? e?.message ?? e);
    return { status: 0, me: null };
  }
}
/** Номер тестового аккаунта (is_test === 1), 0 — обычный аккаунт, null — не узнать (нет связи, ошибка сервера). */
const testOf = (r) => (r.status !== 200 || !r.me || !Number.isInteger(r.me.id) ? null : r.me.is_test === 1 ? r.me.id : r.me.is_test === 0 ? 0 : null);
/** Закрыть ключ на сервере (POST /api/logout); не вышло — сессия умрёт сама через 90 дней простоя. */
async function dropKey(base, key) {
  if (!base || !key) return;
  try {
    const res = await fetch(new URL("/api/logout", base), { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...maidHeaders() }, body: "{}", signal: AbortSignal.timeout(15_000) });
    if (!res.ok && res.status !== 401) maidLog("тестовый: выход ключом — сервер ответил", res.status);
  } catch (e) {
    maidLog("тестовый: выход ключом без ответа:", e?.cause?.code ?? e?.name ?? e?.message ?? e);
  }
}
/** Отложить свой ключ (программа не в тесте): зашифровать и проверить расшифровкой — в память, вместе с его сервером. На диск он
 *  ложится той же записью (saveSettings), что номер теста и тестовый ключ. Прежний отложенный без теста — сирота, не свой: заменяется.
 *  Своего ключа нет — откладывать нечего; он есть, но ещё не расшифровался (tokenEnc) — отказ: иначе тестовый затёр бы его. */
function holdHome(cur) {
  delete settings.homeTokenEnc;
  delete settings.homeServer;
  if (!cur) {
    if (tokenEnc) throw new Error("Свой ключ ещё не расшифровался (защита Windows) — переход в тестовый отменён, попробуйте через минуту.");
    return;
  }
  if (!canEncrypt()) throw new Error("Защита Windows недоступна — свой ключ некуда надёжно отложить. Переход в тестовый отменён.");
  const enc = safeStorage.encryptString(cur).toString("base64");
  if (safeStorage.decryptString(Buffer.from(enc, "base64")) !== cur) throw new Error("Свой ключ не отложился (защита Windows). Переход в тестовый отменён.");
  settings.homeTokenEnc = enc;
  settings.homeServer = serverBase();
  maidLog("тестовый: свой ключ отложен");
}
/** Свой отложенный ключ. Не расшифровался — ошибка, отложенный остаётся на месте (попробовать ещё раз). */
function homeKey() {
  let key = "";
  try { key = safeStorage.decryptString(Buffer.from(settings.homeTokenEnc, "base64")); } catch (e) { maidLog("тестовый: свой ключ не расшифровался:", e?.message ?? e); }
  if (!keyOk(key)) throw new Error("Свой ключ пока не расшифровался (защита Windows) — попробуйте ещё раз через минуту.");
  return key;
}
/** Смена аккаунта: счёт фич и падения прежнего — выбросить (usage.js, crashes.js), записать (одной записью — ключ, свой отложенный и
 *  номер теста), меню значка, сайт (key не задан — сайт не трогать: он сам и сменил вход), окна. */
function afterSwitch(key, to) {
  usage?.drop();
  crashes?.drop();
  saveSettings();
  deskPrefsSoon(); // другой аккаунт — его настройки виджета
  refreshTray();
  if (key !== undefined) siteUse(key, to);
  broadcast("changed", null);
}
// Переходы — по одному: двойной щелчок «Вернуться» или вход в тест посреди возврата не должны перепутать ключи.
let switching = Promise.resolve();
const inTurn = (fn) => (switching = switching.then(fn, fn));
/** Ключ key с сервера base вот-вот станет ключом программы (вход логином и паролем, вход на сайте): тестовый ли он и что со своим
 *  ключом. null — аккаунт не сменился между тестом и обычным; { old, oldBase } — сменился (old — прежний тестовый ключ: закрыть
 *  на сервере oldBase после того, как сайт получит новый; "" — закрывать нечего). Не узнать, тестовый ли (нет связи), а свой вход
 *  есть — отказ (ошибка): молча поставить новый ключ значило бы потерять свой или не дать вернуться в него. */
async function testTurn(base, key) {
  const cur = token();
  if (key === cur) return null;
  const id = testOf(await whoIs(base, key));
  const was = serverBase();
  if (id === null) {
    if (!cur && !tokenEnc && !settings.testId) return null; // своего входа нет — терять нечего, обычный вход
    throw new Error("Нет связи с сервером — не узнать, какой это аккаунт. Свой вход не тронут, попробуйте войти ещё раз.");
  }
  if (id > 0) {
    if (base !== was && (cur || tokenEnc || settings.testId)) throw new Error(`Тестовый аккаунт — только на том же сервере, что и ваш вход (${was}). Переход отменён.`);
    const old = settings.testId ? cur : ""; // тест → тест: свой ключ на месте, прежний тестовый закрыть
    if (!settings.testId) holdHome(cur);
    settings.testId = id;
    maidLog(`тестовый: вход в тестовый #${id}`);
    return { old, oldBase: was };
  }
  if (!settings.testId) return null;
  // Из теста вошли обычным аккаунтом (своим логином и паролем): тест закрыт, отложенный ключ больше не нужен.
  delete settings.homeTokenEnc;
  delete settings.homeServer;
  delete settings.testId;
  maidLog("тестовый: вошли обычным аккаунтом — тест закрыт");
  return { old: cur, oldBase: was };
}
/** Войти в тестовый аккаунт ключом из админки: только ключ тестового (GET /api/me → is_test === 1). */
async function enterTest(key) {
  if (!keyOk(key)) throw new Error("Неверный ключ.");
  const base = serverBase();
  if (!base) throw new Error("Неверный адрес сервера в настройках.");
  const cur = token();
  if (key === cur) return;
  const r = await whoIs(base, key);
  const id = testOf(r);
  if (!id) throw new Error(r.status === 0 ? "Нет связи с сервером." : r.status === 401 ? "Сервер не принял ключ." : "Это не тестовый аккаунт — программа его не принимает.");
  const old = settings.testId ? cur : ""; // тест → тест: прежний тестовый закрыть, свой на месте
  if (!settings.testId) holdHome(cur); // свой ключ не расшифровался — отказ здесь, ничего не тронуто
  settings.token = key;
  tokenEnc = "";
  settings.testId = id;
  loginStale = false;
  maidLog(`тестовый: вход в тестовый #${id} из админки`);
  afterSwitch(key, "/"); // одна запись на диск: тестовый ключ, номер и свой отложенный — вместе
  await dropKey(base, old);
}
/** Вернуться в свой аккаунт: свой ключ — на место (проверка — только на его сервере), сайт — на свой ключ, потом тестовый ключ
 *  закрыть на сервере. Свой устарел (401) — форма входа. */
async function switchBack(why) {
  if (!settings.testId && !settings.homeTokenEnc) return; // уже в своём (второй щелчок)
  const base = serverBase(); // сервер тестового ключа
  const homeBase = settings.homeTokenEnc ? (settings.homeServer ?? base) : base; // свой ключ — только на свой сервер
  const home = settings.homeTokenEnc ? homeKey() : ""; // не расшифровался — ошибка, ничего не тронуто
  const live = home && homeBase ? (await whoIs(homeBase, home)).status !== 401 : false; // нет связи — ключ оставить: проверит первый запрос
  const cur = token();
  settings.token = live ? home : "";
  if (homeBase) settings.server = homeBase;
  tokenEnc = "";
  loginStale = !live;
  delete settings.homeTokenEnc;
  delete settings.homeServer;
  delete settings.testId;
  maidLog(`тестовый: возврат в свой аккаунт (${why})`, live ? "" : home ? "— свой ключ устарел, нужен вход" : "— своего ключа не было, нужен вход");
  if (homeBase === base) afterSwitch(settings.token);
  else {
    // Свой сервер — другой: страница тестового сервера свой ключ не видит — окно сайта открывается заново, на своём сервере.
    afterSwitch();
    if (mainWin && !mainWin.isDestroyed() && !mainWin.isLocal) mainWin.loadURL(homeBase);
  }
  if (cur && cur !== home) await dropKey(base, cur);
}
// Сайт в главном окне, страница админки (/admin…) на сервере из настроек — и только она.
ipcMain.handle("settings:enter-test", async (e, key) => {
  let admin = false;
  try { admin = fromApp(e) && new URL(e.senderFrame.url).pathname.startsWith("/admin"); } catch { /* нет адреса — не админка */ }
  if (!admin) {
    maidLog("тестовый: вход не со страницы админки");
    return { ok: false, error: "неверный запрос" };
  }
  try {
    await inTurn(() => enterTest(typeof key === "string" ? key : ""));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message ?? err) };
  }
});
// Окно настроек, виджет или сайт в главном окне.
ipcMain.handle("settings:switch-back", async (e) => {
  if (!isSettingsPage(e.sender) && !fromWidget(e) && !fromApp(e)) throw new Error("неверный запрос");
  await inTurn(() => switchBack(clientOfWin(e.sender) === "widget" ? "виджет" : "окно"));
  return shown();
});
function backFromTray() {
  void inTurn(() => switchBack("меню значка")).catch((err) => {
    maidLog("тестовый: возврат из меню не вышел:", err?.message ?? err);
    new Notification({ title: "Горничная", body: String(err?.message ?? err) }).show();
  });
}
// --- раздел «Виджет» полной версии (сайт в главном окне, preload-app.js) ---
// Только из главного окна и только со страницы сервера из настроек; только эти поля и только допустимые значения.
const fromApp = (e) => {
  try {
    return e.sender === mainWin?.webContents && !mainWin.isLocal && new URL(e.senderFrame.url).origin === new URL(settings.server).origin;
  } catch { return false; }
};
// Один вход на программу: сайт в главном окне (localStorage «maid.token») и виджет ходят с одним ключом — settings.token.
// Окно открылось — preload-app.js берёт ключ программы (site-login:get) и кладёт сайту. Вошли на сайте — его вход становится
// ключом программы (site-login:keep). Вышли на сайте (кнопкой или сервер ответил 401 — сайт стёр вход) — программа тоже выходит,
// виджет показывает свою форму входа. Раньше у сайта был свой, второй вход: «Выйти» на сайте виджет не трогало.
// returnValue присваивать один раз: ответ уходит окну при первом присваивании (в 0.1.34 сначала ставился "" — сайт ключ не получал).
ipcMain.on("site-login:get", (e) => {
  if (!fromApp(e)) {
    e.returnValue = "";
    return maidLog("вход сайта: просьба не из главного окна");
  }
  sitePending = false; // новая страница — её «вышли» снова считается
  e.returnValue = token() || "";
});
ipcMain.on("site-login:keep", (e, t) => {
  if (!fromApp(e)) return maidLog("вход сайта: пришёл не из главного окна");
  if (typeof t !== "string" || (t && !keyOk(t))) return;
  // Программа только что сменила сайту ключ (siteUse), а старая страница ещё жива: её «вышли» (запрос поймал 401 на прежнем ключе) —
  // не выход. Новая страница возьмёт ключ программы (site-login:get).
  if (!t && sitePending) return maidLog("вход сайта: выход старой страницы после смены ключа — не в счёт");
  // В тестовом аккаунте (testId): вышли на сайте — возврат в свой аккаунт, а не выход совсем; вошли на сайте — тот же разбор,
  // что у входа логином и паролем (testTurn: тест → тест — свой ключ на месте, обычный аккаунт — тест закрыт).
  if (settings.testId && t !== settings.token) {
    void inTurn(async () => {
      if (!t) return switchBack("вышли на сайте");
      const turned = await testTurn(serverBase(), t);
      settings.token = t;
      tokenEnc = "";
      loginStale = false;
      maidLog("вошли на сайте — это и вход программы");
      afterSwitch(); // сайт уже с этим ключом — не перезагружать
      if (turned?.old) await dropKey(turned.oldBase, turned.old);
    }).catch((err) => maidLog("тестовый: смена входа на сайте:", err?.message ?? err));
    return;
  }
  if (t) {
    if (t === settings.token) return;
    // Сайт вошёл заново, а у программы был свой живой ключ — прежний закрыть на сервере (лишний вход в «Вход и устройства»).
    if (settings.token) void dropKey(serverBase(), settings.token);
    settings.token = t;
    loginStale = false;
    maidLog("вошли на сайте — это и вход программы");
    deskPrefsSoon(); // настройки виджета этого аккаунта — с сервера
  } else {
    if (!settings.token && !tokenEnc) return;
    settings.token = "";
    loginStale = true;
    maidLog("вышли на сайте — программа тоже вышла");
  }
  tokenEnc = "";
  usage?.drop(); // несданный счёт виджета — прежнего входа, под новым ключом ему не место (usage.js)
  crashes?.drop(); // и падения — тоже (crashes.js)
  saveSettings();
  refreshTray();
  broadcast("changed", null);
});
const oneOf = (...vs) => (v) => vs.includes(v);
const secsOk = (v) => Number.isInteger(v) && v >= 3 && v <= 60;
const WIDGET_PREFS = {
  show: (v) => typeof v === "boolean",
  opacity: (v) => typeof v === "number" && v >= 0.4 && v <= 1,
  side: oneOf("left", "right", "none"),
  size: oneOf("s", "m", "l"),
  plans: oneOf("list", "off"),
  dateLead: oneOf("0", "1", "3", "7"),
  doneTasks: oneOf("keep", "hide"),
  laterTasks: oneOf("hide", "show"),
  taskReminder: (v) => typeof v === "boolean",
  proposalWait: secsOk,
  clashWait: secsOk,
  mute: (v) => typeof v === "boolean",
  typing: oneOf("sound", "quiet", "off"),
  typeSpeed: oneOf("slow", "normal", "fast"),
  accent: oneOf("violet", "blue", "green", "pink", "amber"),
  textSize: oneOf("s", "m", "l"),
  taskCount: (v) => Number.isInteger(v) && v >= 1 && v <= 500,
  doneHabits: oneOf("dim", "hide"),
  napDay: (v) => typeof v === "boolean",
  // Настройки сна по бездействию принимаем для совместимости со старыми версиями.
  napAfter: oneOf(0, 5, 15, 30, 60),
  napNight: (v) => typeof v === "boolean",
  napRecap: (v) => typeof v === "boolean",
  napFold: (v) => typeof v === "boolean",
  popSound: oneOf("bubble", "chime", "off"),
  volume: (v) => Number.isInteger(v) && v >= 0 && v <= 150, // громкость звуков виджета, % (course.js sfxLevel)
  fx: oneOf("quiet", "normal", "festive"),
  xpBar: oneOf("always", "event", "off"),
  weatherMorning: (v) => typeof v === "boolean",
  weatherChip: oneOf("noon", "day", "off"),
  sections: (v) => v && typeof v === "object" && Object.entries(v).every(([k, x]) => ["next", "habits", "tasks"].includes(k) && typeof x === "boolean"),
};
// «Погода в шапке» уходит сайту всегда, и невыбранная («Нет»): у прежних версий значением по умолчанию было «До полудня», и сайт
// по пустому месту отличает их от этой (web/src/widgetprefs.ts shownChip).
// Так же сайт по наличию napDay и taskReminder узнаёт, какие выключатели поддерживает программа.
const widgetPrefs = () => ({ weatherChip: "off", napDay: true, taskReminder: true, ...Object.fromEntries(Object.keys(WIDGET_PREFS).filter((k) => k in settings.widget).map((k) => [k, settings.widget[k]])) });
ipcMain.handle("app:widget-get", (e) => (fromApp(e) ? widgetPrefs() : null));
// Настройки виджета в учётной записи (И-02, решение 64; deskprefs.js, каталог 05): вид, клавиши, список игр — с сервера и на сервер.
/** Почему пришедшее с другого ПК сочетание здесь не взято (занято другой программой) — сайту в «Программе»; "" — всё взято. */
let keysNote = "";
/** Если Windows не отдаёт новое сочетание, оставляем прежнее. Пустая строка выключает быструю запись с клавиатуры. */
function tryQuickKey(key) {
  const was = settings.keys;
  settings.keys = { quick: key };
  registerKeys();
  if (!key || globalShortcut.isRegistered(key)) return true;
  settings.keys = was;
  registerKeys();
  return false;
}
function takeKeys({ quick }) {
  if (quick === settings.keys.quick || ((!quick || KEY_OK.test(quick)) && tryQuickKey(quick))) {
    keysNote = "";
    return;
  }
  keysNote = `Сочетание ${quick} пришло с другого компьютера, но здесь его занимает другая программа. Осталось прежнее.`;
  maidLog("клавиша с сервера не взята (занята):", quick);
}
const deskPrefs = createDeskPrefs({
  settings: () => settings,
  api: (method, p, body) => api(method, p, body),
  save: saveSettings,
  widgetOk: WIDGET_PREFS,
  takeKeys,
  // Пришло с другого ПК: виджет перерисовывается сразу, без перезапуска; меню значка — с новыми клавишами; сайт в окне перечитывает.
  applied: (keys) => {
    widget?.webContents.send("opacity", settings.widget.opacity);
    widget?.webContents.send("prefs");
    if (keys.includes("keys")) refreshTray();
    if (mainWin && !mainWin.isDestroyed() && !mainWin.isLocal) mainWin.webContents.send("app:widget-prefs");
    broadcast("changed", null);
  },
  log: maidLog,
});
/** Сверить настройки виджета с учётной записью через 3 с — после запуска или смены входа, когда вход и окна уже на месте (не
 *  посреди перехода в тестовый аккаунт и обратно). Несколько просьб подряд — одна сверка. */
let deskPrefsTimer = null;
function deskPrefsSoon() {
  clearTimeout(deskPrefsTimer);
  deskPrefsTimer = setTimeout(() => { deskPrefsTimer = null; void deskPrefs.sync(); }, 3000);
}
let settingsUseAt = 0;
ipcMain.handle("app:widget-set", (e, patch) => {
  if (!fromApp(e) || !patch || typeof patch !== "object") return null;
  /** @type {any} */
  const clean = {};
  for (const [k, v] of Object.entries(patch)) if (WIDGET_PREFS[k]?.(v)) clean[k] = k === "sections" ? { ...settings.widget.sections, ...v } : v;
  // В счёт — только настоящая правка и не чаще раза в минуту: ползунок шлёт значение на каждую клавишу (и то же — на Tab),
  // пять стрелок подряд — одна правка настроек.
  const changed = Object.entries(clean).some(([k, v]) => JSON.stringify(v) !== JSON.stringify(settings.widget[k]));
  deskPrefs.edit(() => { settings.widget = { ...settings.widget, ...clean }; }); // вид и поведение — и в учётную запись
  saveSettings();
  if (changed && Date.now() - settingsUseAt > 60_000) {
    settingsUseAt = Date.now();
    countUse("widget.settings");
  }
  widget?.webContents.send("opacity", settings.widget.opacity);
  widget?.webContents.send("prefs");
  if ("show" in clean) toggleWidget(clean.show);
  return widgetPrefs();
});
// [Тест] у «Громкости» на сайте: виджет по очереди играет свои звуки (widget.js soundTest). Ответ сайту — играет ли: звуки
// выключены (mute) или виджета нет на экране — не играет, сайт говорит почему. Громкость виджет перечитывает сам перед кругом.
ipcMain.handle("app:widget-sound-test", (e) => {
  if (!fromApp(e)) return null;
  if (settings.widget.mute) return { ok: false, reason: "mute" };
  if (!widget || widget.isDestroyed()) return { ok: false, reason: "hidden" };
  widget.webContents.send("sound-test");
  return { ok: true };
});
// «Пройти экскурсию» из раздела «Виджет» полной версии (02.12.2026): виджет на экран и экскурсия, как пункт «Экскурсия» в трее.
// Выключенный виджет включается (toggleWidget) — экскурсия, когда его окно загрузится и получит данные.
ipcMain.handle("app:widget-tour", (e) => {
  if (!fromApp(e)) return null;
  if (widget && !widget.isDestroyed()) {
    widget.showInactive();
    widget.webContents.send("tour");
  } else {
    toggleWidget(true);
    widget?.webContents.once("did-finish-load", () => setTimeout(() => widget?.webContents.send("tour"), 3000));
  }
  return { ok: true };
});
ipcMain.handle("app:widget-reset", (e) => {
  if (fromApp(e)) resetWidgetPlace();
});
// Значок программы слева сверху в главном окне: показать виджет рядом с ним («виджет рядом с главным окном», выше). Выключенный
// включается тем же путём, что из меню у часов (toggleWidget: настройка show, меню), и встаёт на место, как только его окно
// загрузится; видимый — просто переезжает.
ipcMain.on("app:data-changed", (e) => {
  if (fromApp(e)) dataChanged(e.sender);
});
ipcMain.handle("app:widget-beside", (e) => {
  if (!fromApp(e)) return null;
  if (widget && !widget.isDestroyed()) placeBeside();
  else {
    besideWait = true;
    toggleWidget(true);
  }
  return true;
});
// Вид кнопок окна от сайта (шапка главного окна, выше): тема сменилась, открыт другой экран, шапка стала выше или ниже.
ipcMain.handle("app:titlebar", (e, look) => {
  if (!fromApp(e)) return null;
  const v = overlayLook(look);
  if (v) mainWin.setTitleBarOverlay((barLast = v));
  return v;
});
// Общие настройки программы — запуск с Windows и сочетание для быстрой записи.
// Клавиша — строка Electron (Ctrl/Alt/Shift/Win + клавиша); занятая другой программой не сохраняется — возвращается ошибка.
const KEY_OK = /^((Control|Alt|Shift|Super)\+){1,3}([A-Z0-9]|F([1-9]|1[0-9]|2[0-4])|Space|Up|Down|Left|Right|Home|End|PageUp|PageDown|Insert|Delete|Backspace|Tab|Enter)$|^F([1-9]|1[0-9]|2[0-4])$/;
// Старый сайт в окне вызывает keys.grab.split("+"). Оставляем ему пустую строку только в ответе.
const general = () => ({ autostart: Boolean(settings.autostart), canAutostart: app.isPackaged, keys: { quick: settings.keys.quick, grab: "" }, ...(keysNote ? { keysNote } : {}) });
ipcMain.handle("app:general-get", (e) => (fromApp(e) ? general() : null));
ipcMain.handle("app:general-set", (e, patch) => {
  if (!fromApp(e) || !patch || typeof patch !== "object") return null;
  if (typeof patch.autostart === "boolean") {
    settings.autostart = patch.autostart;
    applyAutostart();
  }
  const key = patch.keys?.quick;
  if (typeof key === "string" && key !== settings.keys.quick) {
    if (!KEY_OK.test(key) || !/(Control|Alt|Super)\+|^(Shift\+)?F\d+$/.test(key)) return { ...general(), error: "Такое сочетание не подходит: нужна клавиша с Ctrl, Alt или Win (или F1–F24)." };
    if (!tryQuickKey(key)) {
      return { ...general(), error: "Это сочетание уже занято другой программой — выберите другое." };
    }
    keysNote = "";
    deskPrefs.mark(["keys"]);
  }
  saveSettings();
  refreshTray();
  return general();
});
// Последнее состояние текущего входа. Только технические поля, без пути к файлу и текста ошибки.
const reportUpdate = createUpdateReporter(async (body) => {
  const base = serverBase();
  const key = token();
  if (!base || !key || !app.isPackaged || loginStale || settings.testId) return;
  await fetch(base + "/api/desktop/update-status", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(6000),
    headers: { ...maidHeaders(), Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
});
const safeToUpdate = () => canAutoInstall({
  powerMonitor, widget, mainWin, quick, settings,
  busy: () => Boolean(quitting || typing || sitePending || settingsUnread || resaving || resaveTimer || drag || sizing || mainSaveTimer),
});
// Сменить сервер можно при входе. Устанавливать без подтверждения можно только из штатного HTTPS-канала.
const autoAllowed = () => !settingsUnread && SERVER_HOMES.includes(serverBase()) && serverBase()?.startsWith("https:");
const updates = createUpdates({
  feed: () => serverBase() + "/desktop/",
  automatic: () => settings.autoUpdate && autoAllowed(),
  canInstall: safeToUpdate,
  onState: (s) => {
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("app:update", s);
    widget?.webContents.send("update", s); // значок-шестерёнка «вышла новая версия» (renderer/inbox.js)
    refreshTray();
    void reportUpdate(s);
  },
  // Установщик закрывает программу жёстко: вход сайта (localStorage главного окна) и куки сначала пишутся на диск, иначе после обновления — экран входа.
  // Окна закрываем сами: при закрытии окно дописывает своё хранилище, а у установщика — убить процесс.
  beforeInstall: async (next, silent, allowed) => {
    await usage?.atQuit(); // счётчики — до закрытия: установщик закрывает программу жёстко
    await crashes?.atQuit();
    session.defaultSession.flushStorageData();
    await session.defaultSession.cookies.flushStore();
    // Пока писали данные, человек мог вернуться, начать запись или выключить обновления.
    if ((silent && !(await safeToUpdate())) || !allowed() || quitting) return false;
    settings.updateAttempt = { next, silent };
    if (!saveSettings()) {
      delete settings.updateAttempt;
      throw new Error("EACCES settings");
    }
    return true;
  },
  // После статуса «Установка» оставляем время и на отправку отчёта, и на запись окон.
  closeWindows: async () => {
    quitting = true;
    for (const w of BrowserWindow.getAllWindows()) w.close();
    await new Promise((r) => setTimeout(r, 1200));
    session.defaultSession.flushStorageData();
    maidLog("обновление: окна закрыты, данные записаны");
  },
  recover: () => {
    quitting = false;
    delete settings.updateAttempt;
    saveSettings();
    if (!widget && settings.widget.show) createWidget();
    if (!widget) showMain();
  },
  log: maidLog,
});
ipcMain.handle("app:update-auto", (e, enabled) => {
  if (!fromApp(e) || typeof enabled !== "boolean" || !app.isPackaged) return null;
  if (settingsUnread || (enabled && !autoAllowed())) throw new Error("Автообновление недоступно");
  const previous = settings.autoUpdate;
  settings.autoUpdate = enabled;
  if (!saveSettings()) {
    settings.autoUpdate = previous;
    throw new Error("Не удалось сохранить настройку");
  }
  return updates.preferenceChanged();
});
ipcMain.handle("app:update-get", (e) => (fromApp(e) ? updates.state() : null));
ipcMain.handle("app:update-check", (e) => (fromApp(e) ? updates.check() : null));
ipcMain.handle("app:update-install", (e) => (fromApp(e) ? (countUse("widget.update"), updates.install()) : null));
// «Обновить» в облачке виджета — то же, что кнопка в полной версии.
ipcMain.on("update-install", (e) => { if (widget && e.sender === widget.webContents) { countUse("widget.update"); void updates.install(); } });
ipcMain.handle("tracker:now", trackOnce);
// Ответ на вопрос виджета «Считать время за компьютером?» (решение 62, ревью Б-05; renderer/trackask.js). Принимается, только пока
// вопрос открыт (consent "ask"): включили или выключили учёт в настройках раньше — старая кнопка ничего не меняет (stale) и
// возвращает, как есть. Не записалось на диск — ответ действует до перезапуска, виджет так и говорит (saveError).
ipcMain.handle("tracker:consent", (_e, answer) => {
  if (answer !== "yes" && answer !== "no") return null;
  if (!trackAskNow()) return { consent: settings.tracker.consent ?? null, enabled: Boolean(settings.tracker.enabled), stale: true };
  settings.tracker = { ...settings.tracker, consent: answer, enabled: answer === "yes" };
  const saved = saveSettings();
  maidLog("учёт времени за ПК:", answer === "yes" ? "разрешили" : "отказались");
  startTracker();
  trackerChanged();
  return { consent: answer, enabled: answer === "yes", ...(saved ? {} : { saveError: SAVE_FAIL }) };
});
// Учёт времени на сайте, «Настройки → Программа» (пачка 9 ревью, И-03): только из главного окна со страницы сервера (fromApp).
// Выключатель — тот же ответ на вопрос о согласии, что галочка в окне настроек (решение 62): включили — «Да», выключили — «Нет»;
// ответ остаётся на этом ПК (settings.json), пишет его только main. Пока файл настроек не прочитан — не принимается (как tracker:consent).
ipcMain.handle("app:tracker-get", (e) => (fromApp(e) ? trackerView() : null));
ipcMain.handle("app:tracker-set", (e, patch) => {
  if (!fromApp(e) || !isObj(patch)) return null;
  if (settingsUnread) return { ...trackerView(), error: "Настройки программы ещё не прочитались. Попробуйте через минуту." };
  let saved = true;
  if (typeof patch.enabled === "boolean" && patch.enabled !== Boolean(settings.tracker.enabled)) {
    settings.tracker = { ...settings.tracker, enabled: patch.enabled };
    if (settings.tracker.consent !== undefined) settings.tracker.consent = patch.enabled ? "yes" : "no";
    if (!patch.enabled) delete settings.tracker.pauseUntil;
    saved = saveSettings();
    maidLog("учёт времени за ПК (сайт):", patch.enabled ? "включили" : "выключили");
    startTracker();
    armPause();
    trackerChanged();
  }
  if (typeof patch.pause === "boolean" && patch.pause !== trackerPaused()) saved = setPause(patch.pause) && saved;
  return { ...trackerView(), ...(saved ? {} : { saveError: SAVE_FAIL }) };
});
// Отладка: electron . --inspect → в инспекторе main maidDebug()
global.maidDebug = () => ({
  hovering, typing, regions, mouseOn, focused: widget?.isFocused(), focusable: widget?.isFocusable?.(),
  bounds: widget?.getBounds(), cursor: screen.getCursorScreenPoint(),
});
ipcMain.on("changed", () => broadcast("changed", null));
ipcMain.on("open-main", (e) => {
  if (clientOfWin(e.sender) === "widget") countUse("widget.main");
  showMain();
});
ipcMain.on("quick-hide", hideQuick);
ipcMain.on("hover", () => {});
// Прямоугольники сменились (облачко, письмо «Пора», панель появились или ушли) — сразу сверить наведение: в простое опрос курсор не
// спрашивает (hoverTick), а неподвижный курсор над новым облачком иначе отдал бы первый щелчок окну под виджетом, и наоборот.
ipcMain.on("regions", (_e, list) => {
  const next = Array.isArray(list) ? list : [];
  const changed = JSON.stringify(next) !== JSON.stringify(regions);
  regions = next;
  if (changed && !screenLocked && widget && !widget.isDestroyed() && widget.isVisible()) hoverCheck();
});
// Строка чата в фокусе — окно не становится «сквозным», даже если курсор ушёл.
let typing = false;
ipcMain.on("focus-input", (_e, on) => {
  if (!widget) return;
  typing = Boolean(on);
  flog("focus-input", on);
  applyMouse();
  if (on) {
    widget.focus();
    widget.webContents.focus();
  } else {
    overChat = false;
    // Фокус ушёл из строки чата щелчком по облачку или панели — курсор ещё над ними, мышь не отключать посреди щелчка.
    hovering = cursorOver();
    applyMouse();
  }
});
ipcMain.on("quick-show", showQuick);
ipcMain.on("thinking", (_e, on) => widget?.webContents.send("thinking", on));
ipcMain.on("reply", (_e, r) => widget?.webContents.send("reply", r));
ipcMain.on("notify", (_e, title, body) => new Notification({ title, body }).show());

// Ошибки главного процесса — в журнал (без этого сбой запуска не оставлял следа) и в падения для админки (crashes.js: только тип,
// место и отпечаток). До whenReady падения ещё не создано — такие ошибки только в журнал.
process.on("uncaughtException", (e) => { maidLog("ошибка:", e?.stack ?? e); crashes?.error(e, "main"); });
process.on("unhandledRejection", (/** @type {any} */ e) => { maidLog("ошибка (обещание):", e?.stack ?? e); crashes?.error(e, "main"); });
// Окно упало целиком (виджет, быстрая запись, главное): причина — в падения; виджет сам перезагружается (createWidget).
app.on("render-process-gone", (_e, wc, d) => { if (!quitting) crashes?.gone(crashProc(wc), d?.reason); });
const afterUpdate = process.argv.includes("--updated");
// Обновилась ли программа с прошлого запуска: версия прошлого запуска (settings.lastVersion) старее нынешней — она и есть «с какой»;
// lastVersion ещё нет (поставлена до 0.1.58) — по флагу --updated от установщика, «с какой» неизвестно (""); иначе null — молчит.
function updatedFrom(last, now, flag) {
  if (!last) return flag ? "" : null;
  const a = last.split(".").map(Number);
  const b = now.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((b[i] ?? 0) !== (a[i] ?? 0)) return (b[i] ?? 0) > (a[i] ?? 0) ? last : null;
  }
  return null;
}
let updatedNote = null; // «обновилась» — виджету один раз (widget-ready)
let updatedQuietly = false;
let returnTimer = null;
function tellUpdated(sender) {
  clearTimeout(returnTimer);
  if (updatedNote === null || sender.isDestroyed() || sender !== widget?.webContents) return;
  // После тихой установки дождаться возвращения человека, иначе он пропустит реплику.
  if (updatedQuietly && (screenLocked || powerMonitor.getSystemIdleTime() > 15 || !widget.isVisible())) {
    returnTimer = setTimeout(() => tellUpdated(sender), 5000);
    return;
  }
  sender.send("updated", { from: updatedNote, to: app.getVersion(), silent: updatedQuietly });
  updatedNote = null;
}
maidLog("старт процесса", app.getVersion(), afterUpdate ? "после обновления" : "");
// Chromium на Windows считает, какие окна перекрыты, и перестаёт их рисовать. Прозрачное окно виджета поверх всех он иногда
// ошибочно считал перекрытым: окно на месте, а страница скрыта (document.hidden) — виджет пропадал «сам» (17.11.2026).
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
let haveLock = app.requestSingleInstanceLock();
// После обновления установщик запускает новую копию, пока старая может ещё закрываться: подождать её до 15 с, а не закрыться самой.
for (const until = Date.now() + 15_000; !haveLock && afterUpdate && Date.now() < until;) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
  haveLock = app.requestSingleInstanceLock();
}
if (!haveLock) { maidLog("уже запущена — эта копия закрывается"); app.quit(); }
app.on("second-instance", (_e, argv) => { maidLog("второй запуск:", argv.slice(1).filter((a) => a.startsWith("--")).join(" ")); showMain(); });
app.whenReady().then(() => {
  if (!haveLock) return;
  guardPermissions(session.defaultSession);
  app.setAppUserModelId("Горничная");
  loadSettings();
  tellSettingsNote();
  updatedNote = updatedFrom(settings.lastVersion ?? "", app.getVersion(), afterUpdate);
  const attempted = settings.updateAttempt;
  updatedQuietly = attempted?.silent === true && attempted.next === app.getVersion();
  if (settings.lastVersion !== app.getVersion() || attempted) {
    delete settings.updateAttempt;
    settings.lastVersion = app.getVersion();
    saveSettings();
  }
  usage = createUsage({ send: sendUsage, file: path.join(app.getPath("userData"), "usage.json"), log: maidLog });
  countUse("widget.start");
  setInterval(() => void usage.flush(), USAGE_EVERY_MS);
  crashes = createCrashes({ send: sendCrashes, file: path.join(app.getPath("userData"), "crashes.json"), appDir: path.join(__dirname, ".."), version: app.getVersion(), log: maidLog });
  setInterval(() => void crashes.flush(), CRASH_EVERY_MS);
  tray = new Tray(icon().isEmpty() ? nativeImage.createEmpty() : icon().resize({ width: 16, height: 16 }));
  tray.setToolTip("Горничная");
  tray.on("click", () => showMain());
  refreshTray();
  registerKeys();
  applyAutostart();
  if (settings.widget.show) createWidget();
  maidLog("запуск", app.getVersion(), token() ? "ключ есть" : tokenEnc ? "ключ не расшифровался" : "ключа нет");
  if (!token() && !tokenEnc) showMain(true);
  else if (process.argv.includes("--show")) showMain();
  startTracker();
  armPause(); // пауза «Не считать ближайший час» переживает перезапуск: кончилась, пока программа была закрыта, — снять
  // Не удалось поставить выпуск — при следующем запуске сообщить и повторить через 15 минут.
  if (app.isPackaged) {
    if (typeof attempted?.next === "string" && updatedFrom(app.getVersion(), attempted.next, false) !== null) updates.failedInstall(attempted.next);
    else setTimeout(() => void updates.check(), 60_000);
    setInterval(() => void updates.check(), 30 * 60_000);
  }
  watchWidget();
  setInterval(patrolWidget, 15_000);
  // Настройки виджета из учётной записи (deskprefs.js): через 3 с после запуска, потом — по опросу виджета (/api/sync), а без
  // виджета — раз в 5 минут.
  deskPrefsSoon();
  setInterval(() => deskPrefs.tick(), PREFS_CHECK_MS);
});
app.on("window-all-closed", (e) => e.preventDefault?.());
// Выход: сначала последняя пачка счётчиков (не дольше USAGE_QUIT_MS, остаток — в файл), потом выход по-настоящему.
let usageQuit = false;
app.on("before-quit", (e) => {
  if (usageQuit || !(usage?.pending() || crashes?.pending())) return;
  usageQuit = true;
  e.preventDefault();
  void Promise.all([usage?.atQuit(), crashes?.atQuit()]).finally(() => app.quit());
});
app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  counter?.save();
  usage?.save();
  crashes?.save();
});
