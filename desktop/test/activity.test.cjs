// Свой трекер ПК (activity.js: createTracker, foreground) — без Electron, с подменой времени, простоя и окна:
// время программ — пока человек за ПК; простой до 3 мин — программе, дольше и замок экрана — «отошёл»; сон ПК не считается;
// полночь — новый день, старый записан; перезапуск продолжает день из файла; игры по списку; файлы старше 7 дней удаляются.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { addMissingGames, createTracker, foreground, isSkipped, localDay, siteOf } = require("../src/activity.js");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maid-act-"));
const st = { t: new Date(2026, 10, 14, 10, 0, 0).getTime(), idle: 0, locked: false, app: { name: "chrome", path: "C:\\chrome.exe" } };
const make = () => createTracker({ dir, now: () => st.t, idle: () => ({ sec: st.idle, locked: st.locked }), fg: () => st.app });
// n замеров по 5 с; idleGrows — простой растёт вместе со временем
const run = (tr, steps, { idleGrows = false } = {}) => { for (let i = 0; i < steps; i++) { st.t += 5000; if (idleGrows) st.idle += 5; tr.tick(); } };
const sec = (sum, name) => [...sum.apps, ...sum.games].find((x) => x.name === name)?.sec ?? 0;
const day = () => localDay(new Date(st.t));

try {
  const old = path.join(dir, "2026-11-01.json");
  fs.writeFileSync(old, "{}");
  let tr = make();
  tr.tick(); // первый замер — точка отсчёта
  check(!fs.existsSync(old), "день старше 7 дней не удалён");
  run(tr, 24); // 2 мин в chrome
  check(sec(tr.summary(day()), "chrome") === 120, `chrome: ${sec(tr.summary(day()), "chrome")} вместо 120`);

  // Читает 2 минуты, не трогая мышь (простой < 3 мин), потом шевельнул — время chrome.
  st.idle = 0;
  run(tr, 24, { idleGrows: true });
  st.idle = 0;
  run(tr, 1);
  check(sec(tr.summary(day()), "chrome") === 245, `читал 2 мин: chrome ${sec(tr.summary(day()), "chrome")} вместо 245`);

  // Ушёл на 10 минут: с 10-й секунды простоя всё — «отошёл» (первые 5 с — ещё chrome), вернулся — снова chrome.
  st.idle = 0;
  run(tr, 120, { idleGrows: true });
  st.idle = 0;
  run(tr, 1);
  let s = tr.summary(day());
  check(sec(s, "chrome") === 255, `ушёл: chrome ${sec(s, "chrome")} вместо 255`);
  check(s.afk_sec === 595, `ушёл: afk ${s.afk_sec} вместо 595`);

  // Замок экрана — «отошёл», даже если мышь только что трогали.
  st.locked = true;
  run(tr, 12);
  st.locked = false;
  check(tr.summary(day()).afk_sec === 655, "замок экрана не стал «отошёл»");

  // Сон ПК: следующий замер через 2 часа — промежуток не считается.
  st.t += 2 * 3600_000;
  tr.tick();
  s = tr.summary(day());
  check(sec(s, "chrome") === 255 && s.afk_sec === 655, "сон ПК посчитан");

  // Игра по списку, значок — путь к exe.
  st.app = { name: "dota2", path: "D:\\dota2.exe" };
  run(tr, 24);
  s = tr.summary(day(), ["dota2.exe"]);
  check(s.games.length === 1 && s.games[0].name === "dota2" && s.games[0].sec === 120 && !s.apps.some((x) => x.name === "dota2"), "игра не в играх");
  check(tr.paths(day()).get("dota2") === "D:\\dota2.exe", "путь к exe игры не запомнен");
  check(s.active_sec === 375, `active_sec ${s.active_sec} вместо 375`);

  // Меньше минуты — не идёт; окна нет — «?».
  st.app = { name: "notepad", path: "" };
  run(tr, 6);
  check(sec(tr.summary(day()), "notepad") === 0, "программа меньше минуты попала в итог");

  // Перезапуск программы: день продолжается из файла.
  tr.save();
  const before = tr.summary(day(), ["dota2.exe"]);
  tr = make();
  tr.tick();
  run(tr, 12);
  check(sec(tr.summary(day()), "notepad") === 90 && sec(tr.summary(day()), "chrome") === 255, "после перезапуска день не продолжился из файла");
  check(JSON.stringify(before.games) === JSON.stringify(tr.summary(day(), ["dota2.exe"]).games), "после перезапуска игры потерялись");

  // Полночь: старый день записан и читается, новый — с нуля.
  const yesterday = day();
  st.t = new Date(2026, 10, 15, 0, 0, 2).getTime() - 5000;
  tr.tick();
  st.app = { name: "chrome", path: "C:\\chrome.exe" };
  run(tr, 15);
  check(sec(tr.summary(day()), "chrome") === 75, `новый день: chrome ${sec(tr.summary(day()), "chrome")} вместо 75`);
  check(sec(tr.summary(yesterday), "chrome") === 255, "вчерашний день после полуночи не читается");

  // Окно не узнать (ошибка) — время идёт в «?», трекер не падает.
  const tr2 = createTracker({ dir, now: () => st.t, idle: () => ({ sec: 0, locked: false }), fg: () => { throw new Error("нет"); } });
  tr2.tick();
  st.t += 5000 * 13;
  tr2.tick();
  check(true, "ошибка окна уронила трекер");

  // Настоящий Windows: программа на переднем плане читается без исключения.
  if (process.platform === "win32") {
    const f = foreground();
    check(f === null || (typeof f.name === "string" && f.name.length > 0), `foreground: ${JSON.stringify(f)}`);
  }
} catch (e) {
  check(false, `тест оборвался: ${e?.stack ?? e}`);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
// 0.1.117 (01.12.2026): время по часам суток и сайты из списка по заголовку окна браузера (заголовок не хранится).
{
  const d2 = fs.mkdtempSync(path.join(os.tmpdir(), "maid-act-h-"));
  try {
    const s2 = { t: new Date(2026, 10, 20, 9, 58, 0).getTime(), app: { name: "Code", path: "C:\code.exe" } };
    const tr = createTracker({ dir: d2, now: () => s2.t, idle: () => ({ sec: 0, locked: false }), fg: () => s2.app });
    tr.tick();
    for (let i = 0; i < 48; i++) { s2.t += 5000; tr.tick(); } // 9:58–10:02 — по 2 мин в 9 и 10 часов
    s2.app = { name: "chrome", path: "C:\chrome.exe", site: "YouTube" };
    for (let i = 0; i < 24; i++) { s2.t += 5000; tr.tick(); }
    const sum = tr.summary(localDay(new Date(s2.t)));
    const code = sum.hours.find((x) => x.name === "Code");
    check(code && code.h.length === 24 && code.h[9] === 120 && code.h[10] === 120, `часы Code: ${JSON.stringify(code?.h)}`);
    const yt = sum.hours.find((x) => x.name === "YouTube");
    check(sum.apps.some((x) => x.name === "YouTube" && x.sec === 120) && yt?.h[10] === 120, `YouTube отдельной строкой: ${JSON.stringify(sum.apps)}`);
    check(!sum.apps.some((x) => x.name === "chrome") && !tr.paths(localDay(new Date(s2.t))).has("YouTube"), "сайт посчитан браузером или со значком браузера");
    tr.save();
    const raw = fs.readFileSync(path.join(d2, `${localDay(new Date(s2.t))}.json`), "utf8");
    check(JSON.parse(raw).hours?.Code?.[9] === 120, "часы не записаны в файл дня");
  } finally {
    fs.rmSync(d2, { recursive: true, force: true });
  }
  check(siteOf("chrome", "Лучшие моменты - YouTube - Google Chrome") === "YouTube", "YouTube в Chrome не узнан");
  check(siteOf("msedge", "Стрим — Twitch") === "Twitch", "Twitch в Edge не узнан");
  check(siteOf("chrome", "Почта — Google Chrome") === null, "обычная страница стала сайтом");
  check(siteOf("Code", "youtube.ts — Visual Studio Code") === null, "не браузер стал сайтом");
  // В регулярке Okko вместо \b стоял управляющий байт 0x08 — Okko не узнавался никогда.
  check(siteOf("chrome", "Фильм — Okko - Google Chrome") === "Okko", "Okko в Chrome не узнан");
  check(siteOf("chrome", "okkolo — Google Chrome") === null, "okko внутри слова стал сайтом");
}
// 15.11.2026: Hearthstone и Deadlock не были в списке игр — новый трекер писал их в программы. Сохранённый список дополняется
// (без повторов, без учёта регистра и .exe), а потом не трогается.
{
  const was = ["dota2.exe", "hearthstone"];
  const now = typeof addMissingGames === "function" ? addMissingGames(was) : was;
  check(now.some((g) => /^deadlock(\.exe)?$/i.test(g)) && now.filter((g) => /^hearthstone/i.test(g)).length === 1, `список игр не дополнен: ${now}`);
  check(was.length === 2 && now[0] === "dota2.exe", "сохранённый список испорчен");
}
// Пачка 9 ревью, И-03: «Не считать эту программу» и пауза «Не считать ближайший час». Исключённая программа с этой минуты не
// считается (ни время, ни путь к значку — на диск не пишутся и в итог для сервера не идут), прежние минуты дня остаются; браузер в
// списке — не считаются и его сайты. Пауза — время никому (и не «отошёл»); снялась — считает дальше.
{
  const d3 = fs.mkdtempSync(path.join(os.tmpdir(), "maid-act-s-"));
  try {
    const s3 = { t: new Date(2026, 11, 4, 14, 0, 0).getTime(), idle: 0, app: { name: "Secret", path: "C:\secret.exe" }, skip: [], paused: false };
    const tr = createTracker({ dir: d3, now: () => s3.t, idle: () => ({ sec: s3.idle, locked: false }), fg: () => s3.app, skip: () => s3.skip, paused: () => s3.paused });
    const go = (k) => { for (let i = 0; i < k; i++) { s3.t += 5000; tr.tick(); } };
    const today = () => localDay(new Date(s3.t));
    tr.tick();
    go(24); // 2 мин — до исключения
    s3.skip = ["secret.EXE"]; // имя как в списке программ, регистр и .exe не важны
    go(120); // ещё 10 мин — не считаются
    let sum = tr.summary(today());
    check(sec(sum, "Secret") === 120, `исключённая: ${sec(sum, "Secret")} вместо прежних 120`);
    check(sum.active_sec === 120, `время за ПК выросло за счёт исключённой: ${sum.active_sec}`);
    // Новая программа, исключённая с самого начала: ни строки, ни пути к значку — ни в итоге, ни в файле дня.
    s3.app = { name: "Hidden", path: "C:\hidden.exe" };
    s3.skip = ["secret.exe", "Hidden"];
    go(24);
    tr.save();
    const file = fs.readFileSync(path.join(d3, `${today()}.json`), "utf8");
    check(!file.includes("Hidden") && !file.includes("hidden.exe"), `исключённая программа записана на диск: ${file}`);
    sum = tr.summary(today());
    check(![...sum.apps, ...sum.games].some((x) => x.name === "Hidden") && !sum.hours.some((x) => x.name === "Hidden"), "исключённая ушла бы на сервер");
    // Простой копился у обычной программы, потом перешли в исключённую — простой своей программе, исключённой ничего.
    s3.app = { name: "Code", path: "C:\code.exe" };
    go(12); // 1 мин Code
    s3.idle = 30;
    go(6); // 30 с простоя в Code
    s3.idle = 0;
    s3.app = { name: "Hidden", path: "C:\hidden.exe" };
    go(12);
    check(sec(tr.summary(today()), "Code") === 90 && sec(tr.summary(today()), "Hidden") === 0, `простой перед исключённой: Code ${sec(tr.summary(today()), "Code")}`);
    // Браузер в списке — и сайты в нём не считаются.
    s3.skip = ["chrome"];
    s3.app = { name: "chrome", path: "C:\chrome.exe", site: "YouTube" };
    go(24);
    check(sec(tr.summary(today()), "YouTube") === 0, "сайт в исключённом браузере посчитан");
    // Вернули в счёт — считает снова.
    s3.skip = [];
    go(24);
    check(sec(tr.summary(today()), "YouTube") === 120, "вернули в счёт — не считает");
    // Пауза: время никому, «отошёл» тоже не растёт; снялась — считает дальше.
    const afk = tr.summary(today()).afk_sec;
    s3.app = { name: "Code", path: "C:\code.exe" };
    s3.paused = true;
    go(120);
    check(sec(tr.summary(today()), "Code") === 90 && tr.summary(today()).afk_sec === afk, "пауза: время посчитано");
    s3.paused = false;
    go(12);
    check(sec(tr.summary(today()), "Code") === 150, `после паузы: Code ${sec(tr.summary(today()), "Code")} вместо 150`);
  } finally {
    fs.rmSync(d3, { recursive: true, force: true });
  }
  check(isSkipped(["chrome", undefined], ["Chrome.exe"]) && !isSkipped(["Code"], []) && !isSkipped(["Code"], ["Codex"]), "isSkipped");
}
console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
