// Опрос дня виджета через версию данных (widget.js: dayCheck, dayDue, DAY_FULL_MS, DAY_SLOT_MS; ревью С-05, 04.12.2026).
// Раньше каждые 5 с — полный /api/today. Теперь каждые 5 с — короткий GET /api/sync, а полный день — только когда версия другая
// (отметили в другом месте — по-прежнему за один ход, ~5 с), прошла минута, пересекли границу четверти часа (полночь в любом
// поясе — смена дня за один ход), данных нет, связи нет, прошлый раз не вышло или /api/sync не ответил (старый сервер).
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const widget = widgetSrc();
const block = widget.match(/\nconst DAY_FULL_MS = [^]*?\nasync function dayCheck\(\) \{[^]*?\n\}\n/)?.[0] ?? "";
check(block, "в widget.js нет dayCheck");
check(/const dayPoll = poller\(\(\) => dayCheck\(\)/.test(widget), "опрос дня идёт не через dayCheck");
check(/lastOkAt = dayFullAt = Date\.now\(\);/.test(widget), "load не запоминает, когда взял полный день");

(async () => {
  const calls = [];
  const ctx = { data: null, online: true, loadFail: "", lastOkAt: 0, Math, String, Boolean, t: 0, ver: "boot.1", syncFail: null, loadAnswer: true };
  ctx.Date = { now: () => ctx.t };
  ctx.marks = 0;
  ctx.taskChecks = 0;
  ctx.taskReminderTick = () => { ctx.taskChecks++; };
  ctx.syncMarks = () => { ctx.marks++; };
  ctx.maid = { api: async (m, p) => { calls.push(`${m} ${p}`); if (ctx.syncFail) throw new Error(ctx.syncFail); return { v: ctx.ver }; } };
  ctx.load = async (failed = null) => {
    if (failed) { calls.push(`load(${failed.message})`); ctx.online = false; ctx.loadFail = failed.message; return /вход устарел/.test(failed.message) ? "stale" : false; }
    calls.push("load");
    if (ctx.loadAnswer === true) { ctx.data = { day: "x" }; ctx.online = true; ctx.loadFail = ""; ctx.lastOkAt = ctx.full = ctx.t; }
    return ctx.loadAnswer;
  };
  vm.createContext(ctx);
  vm.runInContext(`let dayFullAt = 0;\n${block}\nthis.dayCheck = dayCheck; this.K = { DAY_FULL_MS, DAY_SLOT_MS };
    Object.defineProperty(this, "full", { get: () => dayFullAt, set: (v) => { dayFullAt = v; } });
    Object.defineProperty(this, "seen", { get: () => daySyncSeen });`, ctx);
  const { DAY_FULL_MS, DAY_SLOT_MS } = ctx.K;
  check(DAY_FULL_MS === 60_000 && DAY_SLOT_MS === 15 * 60_000, "минута и четверть часа");
  const step = async (ms = 5000) => { ctx.t += ms; calls.length = 0; const r = await ctx.dayCheck(); return { r, calls: calls.join(",") }; };
  ctx.t = DAY_SLOT_MS * 1000 + 60_000; // середина четверти часа

  // 1. Данных ещё нет — сразу полный день, без сверки версии.
  let s = await step(0);
  check(s.calls === "load" && s.r === true, `первый ход: ${s.calls}`);
  // 2. Версию ещё не видели — сверка и полный день; дальше та же версия — только сверка.
  s = await step();
  check(s.calls === "GET /api/sync,load" && ctx.seen === "boot.1", `версия впервые: ${s.calls}`);
  const ok0 = ctx.lastOkAt;
  s = await step();
  check(s.calls === "GET /api/sync" && s.r === true, `та же версия — без /api/today: ${s.calls}`);
  check(ctx.lastOkAt === ctx.t && ctx.lastOkAt > ok0, "сервер ответил — время данных свежее («данные на ЧЧ:ММ»)");
  check(ctx.marks === 1, "метки над строкой пересчитаны и без полного дня");
  check(ctx.taskChecks === 2, "задачи сверяются и после загрузки дня, и при той же версии");
  let full = 0;
  for (let i = 0; i < 12; i++) if ((await step()).calls.includes("load")) full++;
  check(full === 1, `за минуту обычной работы полный день — один раз (раз в минуту), а не 12: ${full}`);

  // 3. Отметили в другом месте — версия другая: полный день на ближайшем ходу.
  ctx.ver = "boot.2";
  s = await step();
  check(s.calls === "GET /api/sync,load" && ctx.seen === "boot.2", `правка в другом месте — сразу: ${s.calls}`);
  // Сервер перезапустился — у версии новый префикс: тоже полный.
  ctx.ver = "boot2.0";
  s = await step();
  check(s.calls.endsWith("load"), "перезапуск сервера — полный день");

  // 4. Смена дня: граница четверти часа (полночь человека в любом поясе — на ней) — полный день на первом же ходу после неё.
  ctx.t = DAY_SLOT_MS * 2000 - 2000;
  await step(0); // полный (прошла минута)
  s = await step(1000);
  check(s.calls === "GET /api/sync", `до границы — без полного: ${s.calls}`);
  s = await step(3000);
  check(s.calls === "GET /api/sync,load", `перешли границу четверти часа — полный день сразу: ${s.calls}`);

  // 5. /api/sync не ответил (старый сервер — 404, обрыв) — полный день: load сам скажет, что не так.
  ctx.syncFail = "сервер 404";
  s = await step();
  check(s.calls === "GET /api/sync,load" && s.r === true, `нет ручки версии — как раньше, полный: ${s.calls}`);
  // Сверка не дошла (нет связи) — тот же сбой сразу, без второго запроса /api/today (иначе «Нет связи» на ~10 с позже).
  ctx.syncFail = "нет связи с сервером";
  const checkedBefore = ctx.taskChecks;
  s = await step();
  check(ctx.taskChecks === checkedBefore, "задачи при недоступном сервере не показываем");
  check(s.calls === "GET /api/sync,load(нет связи с сервером)" && s.r === false, `сверка не дошла — без второго запроса: ${s.calls}`);
  ctx.syncFail = null;
  s = await step();
  check(s.calls === "load" && s.r === true && ctx.online, `следующий ход после сбоя — сразу полный день: ${s.calls}`);
  await step(); // версия снова запомнена

  // 6. Связи нет / прошлый раз не вышло — сразу load, без лишней сверки (два запроса без связи — вдвое дольше ждать).
  ctx.loadAnswer = false;
  ctx.ver = "boot2.5";
  s = await step();
  check(s.calls === "GET /api/sync,load" && s.r === false, `сбой полного: ${s.calls}`);
  check(ctx.seen !== "boot2.5", "версия не запомнена, раз день не получен");
  ctx.online = false;
  ctx.loadFail = "нет связи с сервером";
  s = await step();
  check(s.calls === "load" && s.r === false, `без связи — только load: ${s.calls}`);
  ctx.loadAnswer = true;
  s = await step();
  check(s.calls === "load" && ctx.online, `связь вернулась — полный день: ${s.calls}`);
  s = await step();
  check(s.calls === "GET /api/sync,load", `версия после сбоя ещё не запомнена — полный: ${s.calls}`);
  s = await step();
  check(s.calls === "GET /api/sync", `дальше — только сверка: ${s.calls}`);

  // 7. Вход устарел — ответ load ("stale") доходит до опроса.
  ctx.loadAnswer = "stale";
  ctx.ver = "boot2.6";
  s = await step();
  check(s.r === "stale", `вход устарел — "stale": ${s.r}`);

  console.log(bad ? `widget-daysync: ${bad} из ${n} не прошли` : `widget-daysync: ${n} из ${n}`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL тест оборвался:", e); process.exit(1); });
