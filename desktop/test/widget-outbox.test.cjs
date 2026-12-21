// Очередь отправки виджета и опрос сервера (ревью 03.12.2026, пачка 2: Н-15, Н-21, Н-20) — настоящий код widget.js в маленьком
// контексте, без Electron и браузера.
// Н-15: сообщение уходит из очереди только при успехе или когда сервер сам сказал, что записал его заметкой. Сбой сервера (5xx),
//   отказ (4xx), «нет связи» — остаётся «не отправлено» с причиной в плашке и «Повторить»; «вход устарел» — ждёт нового входа и
//   уходит после него. Повтор — с тем же номером запроса (id сообщения). Плашка с причиной не зависит от облачка.
// Н-21: голос и картинки — в IndexedDB (переживают перезапуск); «сохранено на этом компьютере» — только если это правда.
// Н-20: опрос дня и писем — следующий только когда вернулся прошлый; неудачи — 5 → 10 → 30 → 60 с; вход устарел — стоп до входа;
//   ночная анимация не меняет частоту опроса.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const widget = widgetSrc().replace(/\r\n/g, "\n");
// Подъём очереди после запуска (obHydrate().then…) остался в widget.js, а сам чат — в chat.js (К-03): в блок — и его, в конец,
// как было в одном файле.
const obBoot = widget.match(/^obHydrate\(\)\.catch\(.*$/m)?.[0] ?? "";
check(obBoot, "нет подъёма очереди obHydrate().then…");
const chat = widget.match(/\nconst obTy = .*/)[0] + "\n" +
  widget.slice(widget.indexOf("// --- чат с горничной ---"), widget.indexOf("// Последние ответы горничной")) + obBoot + "\n";
check(chat.length > 1000, "в widget.js нет блока «чат с горничной»");
// Ждём не по часам, а пока всё уляжется (под нагрузкой полного прогона 60 мс не хватало на цепочку «открыть IndexedDB →
// прочитать → записать», и проверка смотрела раньше времени): подделка IndexedDB считает свои отложенные шаги (idbPending),
// idle() ждёт, пока их нет и очередь микрозадач пуста (pump, then у obTx — всё на промисах). Свои таймеры виджета (pump через
// 1,5 с после запуска, фокус поля) тут не ждём — как и раньше.
let idbPending = 0;
const turn = () => new Promise((r) => setImmediate(r));
async function idle(limitMs = 20_000) {
  const end = Date.now() + limitMs;
  for (let calm = 0; calm < 3;) {
    await turn();
    if (idbPending) { calm = 0; await new Promise((r) => setTimeout(r, 1)); } else calm++;
    if (Date.now() > end) throw new Error(`idle: IndexedDB не затихла за ${limitMs} мс (${idbPending} шагов)`);
  }
}
const ipcErr = (m) => new Error(`Error invoking remote method 'api': Error: ${m}`);

// --- подделки хранилищ: localStorage и IndexedDB, общие между «запусками» виджета ---
function fakeLs({ limit = Infinity } = {}) {
  const m = new Map();
  return {
    m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { if (String(v).length > limit) throw new Error("QuotaExceededError"); m.set(k, String(v)); },
    removeItem: (k) => m.delete(k),
  };
}
function fakeIdb(disk, opts = {}) {
  const later = (f) => { idbPending++; setTimeout(() => { idbPending--; f(); }, 1); };
  return {
    open(name) {
      const req = {};
      later(() => {
        if (opts.openFail) { req.error = new Error("не открылась"); return req.onerror?.(); }
        const fresh = !disk.has(name);
        if (fresh) disk.set(name, new Map());
        const stores = disk.get(name);
        const db = {
          objectStoreNames: { contains: (s) => stores.has(s) },
          createObjectStore: (s) => stores.set(s, new Map()),
          transaction(s) {
            const data = stores.get(s);
            const ops = [];
            const tx = {};
            const q = (fn) => { const r = {}; ops.push(() => { r.result = fn(); }); return r; };
            tx.objectStore = () => ({
              put: (v, k) => q(() => { if (opts.putFail) throw new Error("QuotaExceededError"); data.set(k, structuredClone(v)); }),
              get: (k) => q(() => structuredClone(data.get(k))),
              delete: (k) => q(() => { data.delete(k); }),
              getAllKeys: () => q(() => [...data.keys()]),
            });
            later(() => { try { for (const o of ops) o(); tx.oncomplete?.(); } catch (e) { tx.error = e; tx.onerror?.(); } });
            return tx;
          },
        };
        req.result = db;
        if (fresh) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}
const bodiesOf = (disk) => disk.get("maid-outbox")?.get("bodies") ?? new Map();

/** Один «запуск» виджета: блок чата из widget.js с заглушками вокруг. answer(call) — ответ сервера (бросить — ошибка). */
function boot({ ls = fakeLs(), disk = new Map(), idb = {}, answer = async () => ({ text: "Записала." }) } = {}) {
  const els = {};
  const el = (id) => (els[id] ??= { id, innerHTML: "", value: "", classList: { toggle() {}, contains: () => false }, addEventListener() {}, focus() {} });
  const ctx = {
    $: el, localStorage: ls, indexedDB: idb === null ? undefined : fakeIdb(disk, idb), window: { addEventListener() {} },
    setInterval: () => 0, setTimeout, clearTimeout, crypto, structuredClone, console,
    said: [], calls: [], renders: 0, opened: 0, changed: 0,
  };
  ctx.maid = { api: async (method, p, body, opts) => { ctx.calls.push({ method, path: p, body, opts }); return ctx.answer({ method, path: p, body, opts }); }, changed: () => { ctx.changed++; }, openPay: async () => "" };
  ctx.answer = answer;
  vm.createContext(ctx);
  vm.runInContext(`
    var loadFail = "", lastJson = "x", collapsed = false, amendFlying = false, pictures = [], data = null;
    const say = (text, o) => said.push({ text, o });
    const noop = () => {};
    const setState = noop, play = noop, remember = noop, wxFx = noop, afterTyping = noop, lpOpen = noop, sleepAskMount = noop, hideBubble = noop,
      reactEv = noop, setPictures = noop, fitChat = noop, syncSend = noop;
    const render = () => { renders++; }, openForMessage = () => { opened++; };
    const restState = () => "idle", heardMood = () => null, failedButtons = () => [], clashButtons = () => [];
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    ${chat}
    this.T = { get outbox() { return outbox; }, pump, enqueue, retryOutbox, obRelogin, saveOutbox, drawOutbox, get loadFail() { return loadFail; }, set data(v) { data = v; } };`, ctx);
  ctx.queue = () => els["#chatQueue"].innerHTML;
  return ctx;
}
const voice = (sec) => ({ audio: "A".repeat(Math.round(sec * 5_333)), mime: "audio/webm" }); // 32 кбит/с в base64 — ~5,3 тыс. знаков на секунду

(async () => {
  {
    // У свёрнутой карточки нет плашки очереди. Повтор из облачка относится только к этому голосовому.
    let fail = true;
    const w = boot({ answer: async () => { if (fail) throw ipcErr("нет связи с сервером"); return { text: "Записала.", heard: "купить хлеб" }; } });
    await idle();
    w.collapsed = true;
    for (const id of ["mini-first", "mini-second"]) {
      w.T.enqueue("/api/voice", { ...voice(2), id }, "Голосовое сообщение", true);
      await idle();
    }
    const o = w.said.at(-1).o;
    check(w.opened === 0 && o.stay && o.buttons[0].text === "Повторить", "карточка: при сбое сети можно повторить без раскрытия");
    fail = false;
    o.buttons[0].run();
    await idle();
    check(w.calls.length === 3 && w.calls.at(-1).body.id === "mini-second" && w.T.outbox[0].id === "mini-first", "повтор голосового не отправляет другие записи");
    check(w.opened === 0 && w.said.at(-1).o.stay && w.said.at(-1).o.heard === "купить хлеб", "карточка: ответ без раскрытия");
  }
  // --- Н-15 ---
  {
    const w = boot();
    await idle();
    w.T.enqueue("/api/input", { text: "купить хлеб", id: "11111111-aaaa" }, "купить хлеб");
    await idle();
    check(w.calls.length === 1 && w.calls[0].opts?.key === "11111111-aaaa", `успех: номер запроса — id сообщения (${JSON.stringify(w.calls[0]?.opts)})`);
    check(w.T.outbox.length === 0 && JSON.parse(w.localStorage.getItem("maid.outbox")).length === 0, "успех: из очереди убрано");
  }
  {
    // 500 (main.js: KEEP_MARK + «сервер 500»): остаётся с причиной, «Повторить» — тот же номер, без дубля.
    let fail = true;
    const w = boot({ answer: async () => { if (fail) throw ipcErr("⁤сервер 500"); return { text: "Записала." }; } });
    await idle();
    w.T.enqueue("/api/input", { text: "позвонить маме в 18:00", id: "22222222-bbbb" }, "позвонить маме в 18:00");
    await idle();
    const m = w.T.outbox[0];
    check(w.T.outbox.length === 1 && m.state === "failed" && m.why === "сбой на сервере", `500: осталось «не отправлено» (${JSON.stringify(m && { state: m.state, why: m.why })})`);
    check(/role="alert"/.test(w.queue()) && w.queue().includes("Не отправилось: сбой на сервере.") && w.queue().includes("Повторить"), `500: плашка с причиной и «Повторить»: ${w.queue()}`);
    check(!w.queue().includes("Отправить, когда появится связь"), "500: «когда появится связь» — только у обрыва");
    check(JSON.parse(w.localStorage.getItem("maid.outbox"))[0]?.body?.text === "позвонить маме в 18:00", "500: сообщение и на диске");
    check(w.said.at(-1).o.kind === "error" && w.opened >= 1, "500: облачко ошибки, свёрнутый виджет разворачивается к плашке");
    fail = false;
    w.T.retryOutbox(false);
    await idle();
    check(w.calls.length === 2 && w.calls[1].opts?.key === "22222222-bbbb" && w.calls[1].body.id === "22222222-bbbb", "повтор — с тем же номером и id");
    check(w.T.outbox.length === 0 && !w.queue().includes("Не отправилось"), "повтор прошёл — очередь пуста, плашки нет");
  }
  {
    // Настоящий сервер на 500 отдаёт JSON {error: "ошибка сервера"} (api.ts) — в плашке его слова.
    const w = boot({ answer: async () => { throw ipcErr("⁤ошибка сервера"); } });
    await idle();
    w.T.enqueue("/api/input", { text: "x", id: "22222222-cccc" }, "x");
    await idle();
    check(w.T.outbox[0]?.state === "failed" && w.queue().includes("Не отправилось: ошибка сервера."), `500 настоящего сервера: ${w.queue()}`);
  }
  {
    // 502 с JSON сервера (голос не распознался): слова сервера — в плашке.
    const w = boot({ answer: async () => { throw ipcErr("⁤не получилось распознать голос, попробуйте ещё раз"); } });
    await idle();
    w.T.enqueue("/api/voice", { ...voice(3), id: "33333333-cccc" }, "🎙 Голосовое сообщение");
    await idle();
    check(w.T.outbox[0]?.state === "failed" && w.queue().includes("Не отправилось: не получилось распознать голос, попробуйте ещё раз."), `голос 502: осталось с причиной: ${w.queue()}`);
  }
  {
    // 401: всё, что ждёт, — ждёт входа (один запрос, без потока 401), форма входа; вошли — уходят сами, с теми же номерами.
    let stale = true;
    const w = boot({ answer: async () => { if (stale) throw ipcErr("вход устарел — войдите снова"); return { text: "Записала." }; } });
    await idle();
    w.T.enqueue("/api/input", { text: "купить хлеб завтра", id: "44444444-dddd" }, "купить хлеб завтра");
    w.T.enqueue("/api/input", { text: "вынести мусор", id: "55555555-eeee" }, "вынести мусор");
    await idle();
    check(w.calls.length === 1, `401: дальше по очереди не шлёт (${w.calls.length} запросов)`);
    check(w.T.outbox.length === 2 && w.T.outbox.every((x) => x.state === "login"), `401: оба ждут входа (${w.T.outbox.map((x) => x.state)})`);
    check(/^вход устарел/.test(w.T.loadFail) && w.renders === 1, "401: вместо списка — форма входа");
    check(w.queue().includes("Не отправилось: вход устарел. Сообщения уйдут сами, когда вы войдёте снова.") && !w.queue().includes("Повторить"), `401: плашка: ${w.queue()}`);
    check(/вход устарел/i.test(w.said.at(-1).text) && /придержала/.test(w.said.at(-1).text), "401: облачко — вход устарел, сообщение придержано");
    check(/войдите снова/.test(w.said.at(-1).text) && !/ — /.test(w.said.at(-1).text), `401: характер не задан (strict) — на «вы», без тире-вставок: ${w.said.at(-1).text}`);
    check(JSON.parse(w.localStorage.getItem("maid.outbox")).every((x) => x.state === "login"), "401: «ждёт входа» — и на диске");
    stale = false;
    w.T.obRelogin();
    await idle();
    check(w.calls.slice(1).map((c) => c.opts?.key).join() === "44444444-dddd,55555555-eeee", `вошли: ушли по порядку с теми же номерами (${w.calls.map((c) => c.opts?.key)})`);
    check(w.T.outbox.length === 0, "вошли: очередь пуста");
  }
  {
    // Нет связи: как раньше — «не отправлено» и «Отправить, когда появится связь».
    const w = boot({ answer: async () => { throw ipcErr("нет связи с сервером"); } });
    await idle();
    w.T.enqueue("/api/input", { text: "a", id: "66666666-ffff" }, "a");
    await idle();
    check(w.T.outbox[0]?.state === "failed" && w.queue().includes("Не отправилось: нет связи с сервером.") && w.queue().includes("Отправить, когда появится связь"), `нет связи: ${w.queue()}`);
  }
  {
    // «Отправить, когда появится связь»: фоновые повторы (раз в 20 с, событие online) свёрнутый виджет не раскрывают.
    const w = boot({ answer: async () => { throw ipcErr("нет связи с сервером"); } });
    await idle();
    w.T.enqueue("/api/input", { text: "a", id: "67676767-aaaa" }, "a");
    await idle();
    check(w.opened === 1, "нет связи: виджет раскрылся к плашке");
    w.T.retryOutbox(true);
    await idle();
    const was = w.opened;
    check(w.T.outbox[0].state === "later", "ждёт связи");
    for (let i = 0; i < 3; i++) { w.T.retryOutbox(null); await idle(); }
    check(w.opened === was && w.T.outbox[0].state === "later", `фоновые повторы не раскрывают виджет (${was} → ${w.opened})`);
  }
  {
    // Вход устарел, а вошли в другой аккаунт: ждавшие входа сами не уходят — «Не отправилось: вошли в другой аккаунт», «Повторить»
    // отправляет уже в нынешний. Вошли в тот же — уходят сами.
    let stale = true;
    const w = boot({ answer: async () => { if (stale) throw ipcErr("вход устарел — войдите снова"); return { text: "Записала." }; } });
    await idle();
    w.T.obRelogin(7); // load: аккаунт 7
    w.T.data = { persona: "kind" };
    w.T.enqueue("/api/input", { text: "позвонить маме в 18:00", id: "acacacac-0001" }, "позвонить маме в 18:00");
    await idle();
    check(w.T.outbox[0]?.state === "login" && w.T.outbox[0].acct === 7, "401: ждёт входа, аккаунт запомнен");
    check(/войди снова/.test(w.said.at(-1).text) && !/ — /.test(w.said.at(-1).text), `характер на «ты» — Рина на «ты»: ${w.said.at(-1).text}`);
    stale = false;
    w.T.obRelogin(8); // вошли под другим логином
    await idle();
    check(w.calls.length === 1 && w.T.outbox[0]?.state === "failed" && w.queue().includes("Не отправилось: вошли в другой аккаунт."), `другой аккаунт: само не ушло (${w.calls.length}): ${w.queue()}`);
    w.T.retryOutbox(false);
    await idle();
    check(w.calls.length === 2 && w.T.outbox.length === 0, "«Повторить» — ушло в нынешний аккаунт");
    // Тот же аккаунт после входа — уходит само.
    stale = true;
    w.T.enqueue("/api/input", { text: "b", id: "acacacac-0002" }, "b");
    await idle();
    stale = false;
    w.T.obRelogin(8);
    await idle();
    check(w.calls.length === 4 && w.T.outbox.length === 0, `тот же аккаунт — ушло само (${w.calls.length})`);
  }
  {
    // Отказ 4xx без метки: тоже не выбрасывается (текст не теряется), причина — словами сервера; разные причины — у строк.
    let err = "слишком большая картинка";
    const w = boot({ answer: async () => { throw ipcErr(err); } });
    await idle();
    w.T.enqueue("/api/input", { text: "чек", images: [{ data: "x", mime: "image/jpeg" }], id: "77777777-0000" }, "📷 чек");
    await idle();
    check(w.T.outbox[0]?.state === "failed" && w.queue().includes("Не отправилось: слишком большая картинка."), `413: ${w.queue()}`);
    err = "⁤Много сообщений подряд — пришлите это ещё раз через минуту, пожалуйста.";
    w.T.enqueue("/api/input", { text: "b", id: "88888888-0000" }, "b");
    await idle();
    check(w.queue().includes("Не отправилось.") && w.queue().includes("слишком большая картинка</span>") && w.queue().includes("много сообщений подряд"), `разные причины — у строк: ${w.queue()}`);
  }
  {
    // Сервер записал текст заметкой (лимит дня, 429 с saved) — дошло: из очереди убрать.
    const w = boot({ answer: async () => { throw ipcErr("На сегодня лимит разбора исчерпан — завтра продолжу как обычно.\n\n📝 Это сообщение записала заметкой."); } });
    await idle();
    w.T.enqueue("/api/input", { text: "c", id: "99999999-0000" }, "c");
    await idle();
    check(w.T.outbox.length === 0 && w.changed === 1, "записано заметкой — из очереди убрано, данные перечитаны");
  }
  // Свёрнутый виджет не сворачивается обратно, пока висит плашка (refoldLater).
  check(/if \(outbox\.some\(\(x\) => x\.state === "failed" \|\| x\.state === "login"\)\) return \(refoldTimer = setTimeout\(again, 1500\)\);/.test(widget), "refoldLater ждёт, пока висит «Не отправилось»");
  check(/obRelogin\(fresh\?\.account \?\? null\);[^\n]*\n\s*pollResume\(\);/.test(widget.match(/\nasync function load\([^)]*\) \{[^]*?\n\}/)?.[0] ?? ""), "load прошёл — ждавшие входа уходят, опрос снова идёт");

  // --- Н-21 ---
  {
    // Голосовое на 2 минуты (~640 тыс. знаков), связи нет → закрыли виджет → открыли: сообщение на месте, целиком.
    const ls = fakeLs({ limit: 200_000 }), disk = new Map();
    let up = false;
    const answer = async () => { if (!up) throw ipcErr("нет связи с сервером"); return { text: "Записала.", heard: "привет" }; };
    const w1 = boot({ ls, disk, answer });
    await idle();
    const v = voice(120);
    w1.T.enqueue("/api/voice", { ...v, id: "aaaaaaaa-1111" }, "🎙 Голосовое сообщение");
    w1.T.enqueue("/api/input", { text: "короткое", id: "bbbbbbbb-2222" }, "короткое");
    await idle();
    const row = JSON.parse(ls.getItem("maid.outbox"));
    check(row.length === 2 && row[0].body === null && row[0].heavy === true && ls.getItem("maid.outbox").length < 2000, `в localStorage — строка без тела (${ls.getItem("maid.outbox").length} знаков)`);
    check(bodiesOf(disk).get("aaaaaaaa-1111")?.audio?.length === v.audio.length, "тело голоса — в IndexedDB");
    check(w1.queue().includes("Сообщения (2) сохранены на этом компьютере."), `плашка — правда: ${w1.queue()}`);
    // Перезапуск.
    const w2 = boot({ ls, disk, answer });
    await idle();
    const back = w2.T.outbox.find((x) => x.id === "aaaaaaaa-1111");
    check(w2.T.outbox.length === 2 && back?.body?.audio === v.audio && back.state === "failed", `после перезапуска голос на месте (${w2.T.outbox.length}, ${back?.body?.audio?.length})`);
    check(w2.queue().includes("Сообщения (2) сохранены на этом компьютере."), "после перезапуска — та же плашка");
    up = true;
    w2.T.retryOutbox(false);
    await idle();
    check(w2.calls.filter((c) => c.path === "/api/voice").length === 1 && w2.calls.find((c) => c.path === "/api/voice").body.audio === v.audio && w2.calls.find((c) => c.path === "/api/voice").opts.key === "aaaaaaaa-1111", "ушло тем же голосом и номером");
    check(w2.T.outbox.length === 0 && bodiesOf(disk).size === 0 && ls.getItem("maid.outbox") === "[]", `ушло — IndexedDB и список чисты (${bodiesOf(disk).size})`);
  }
  {
    // IndexedDB нет — честно: «только в памяти программы».
    const w = boot({ idb: null, answer: async () => { throw ipcErr("нет связи с сервером"); } });
    await idle();
    w.T.enqueue("/api/voice", { ...voice(80), id: "cccccccc-3333" }, "🎙 Голосовое сообщение");
    await idle();
    check(!w.queue().includes("сохранено на этом компьютере") && w.queue().includes("Сообщение пока только в памяти программы: не закрывайте её, пока оно не уйдёт.") && w.queue().includes(">только в памяти<"), `без IndexedDB — честная надпись: ${w.queue()}`);
    w.T.enqueue("/api/input", { text: "текст", id: "dddddddd-4444" }, "текст");
    await idle();
    check(w.queue().includes("На этом компьютере сохранено 1 из 2."), `часть на диске — так и сказано: ${w.queue()}`);
  }
  {
    // Запись в IndexedDB не прошла (место кончилось) — тоже честно.
    const w = boot({ idb: { putFail: true }, answer: async () => { throw ipcErr("нет связи с сервером"); } });
    await idle();
    w.T.enqueue("/api/input", { text: "чек", images: [{ data: "B".repeat(450_000), mime: "image/jpeg" }], id: "eeeeeeee-5555" }, "📷 чек");
    await idle();
    check(w.queue().includes("только в памяти программы") && !w.queue().includes("сохранено на этом"), `IndexedDB отказала — честно: ${w.queue()}`);
  }
  {
    // IndexedDB отказала, а картинка небольшая (до OB_LS_MAX) — лежит целиком в списке, как до IndexedDB: переживает перезапуск.
    const ls = fakeLs(), disk = new Map();
    const w1 = boot({ ls, disk, idb: { putFail: true }, answer: async () => { throw ipcErr("нет связи с сервером"); } });
    await idle();
    w1.T.enqueue("/api/input", { text: "чек", images: [{ data: "B".repeat(120_000), mime: "image/jpeg" }], id: "eeeeeeee-6666" }, "📷 чек");
    await idle();
    check(JSON.parse(ls.getItem("maid.outbox"))[0]?.body?.images?.[0]?.data.length === 120_000, "IndexedDB отказала — картинка целиком в списке");
    check(w1.queue().includes("Сообщение сохранено на этом компьютере."), `и плашка это говорит: ${w1.queue()}`);
    const w2 = boot({ ls, disk, idb: { putFail: true } });
    await idle();
    check(w2.T.outbox.length === 1 && w2.T.outbox[0].body?.images?.[0]?.data.length === 120_000, "после перезапуска картинка на месте");
  }
  {
    // IndexedDB подтвердила запись не сразу: до подтверждения тело голоса лежит и в списке; подтвердила — из списка убрано.
    const ls = fakeLs(), disk = new Map();
    const w = boot({ ls, disk, answer: async () => { throw ipcErr("нет связи с сервером"); } });
    await idle();
    w.T.enqueue("/api/voice", { ...voice(20), id: "eeeeeeee-7777" }, "🎙");
    check(JSON.parse(ls.getItem("maid.outbox"))[0]?.body?.audio?.length > 100_000, "до подтверждения IndexedDB — тело в списке");
    await idle();
    check(JSON.parse(ls.getItem("maid.outbox"))[0]?.body === null && bodiesOf(disk).has("eeeeeeee-7777"), "подтвердила — в списке строка без тела");
  }
  {
    // IndexedDB при запуске один раз не открылась — голосовое не пропадает: остаётся в очереди и в списке, тело — в IndexedDB;
    // следующий запуск (или повтор чтения) достаёт его и отправляет.
    const ls = fakeLs(), disk = new Map();
    let up = false;
    const answer = async () => { if (!up) throw ipcErr("нет связи с сервером"); return { text: "Записала." }; };
    const w1 = boot({ ls, disk, answer });
    await idle();
    const v = voice(30);
    w1.T.enqueue("/api/voice", { ...v, id: "abababab-1111" }, "🎙 Голосовое сообщение");
    await idle();
    check(bodiesOf(disk).has("abababab-1111") && w1.queue().includes("Сообщение сохранено на этом компьютере."), "запуск 1: голос на диске");
    const w2 = boot({ ls, disk, idb: { openFail: true }, answer });
    await idle();
    check(w2.T.outbox.length === 1 && w2.T.outbox[0].unread && JSON.parse(ls.getItem("maid.outbox")).length === 1, `запуск 2 (IndexedDB не открылась): сообщение осталось (${w2.T.outbox.length}, ${ls.getItem("maid.outbox")})`);
    check(w2.queue().includes("читаю с диска"), `запуск 2: строка честно ждёт чтения: ${w2.queue()}`);
    check(bodiesOf(disk).has("abababab-1111"), "запуск 2: тело в IndexedDB не тронуто");
    const w3 = boot({ ls, disk, answer });
    await idle();
    check(w3.T.outbox.length === 1 && w3.T.outbox[0].body?.audio === v.audio && !w3.T.outbox[0].unread, "запуск 3: голос снова на месте");
    up = true;
    w3.T.retryOutbox(false);
    await idle();
    check(w3.calls.filter((c) => c.path === "/api/voice").length === 1 && w3.T.outbox.length === 0 && bodiesOf(disk).size === 0, "запуск 3: ушло, диск чист");
  }
  {
    // Старый формат (голос прямо в списке), а IndexedDB при первом запуске новой версии не пишет — копия в списке не стирается.
    const ls = fakeLs(), disk = new Map();
    ls.setItem("maid.outbox", JSON.stringify([{ id: "old-voice-2", path: "/api/voice", body: { audio: "D".repeat(60_000), mime: "audio/webm" }, label: "🎙", state: "failed" }]));
    const w1 = boot({ ls, disk, idb: { putFail: true } });
    await idle();
    check(JSON.parse(ls.getItem("maid.outbox"))[0]?.body?.audio?.length === 60_000, "старый формат, IndexedDB не пишет — голос остаётся в списке");
    const w2 = boot({ ls, disk });
    await idle();
    check(w2.T.outbox.length === 1 && w2.T.outbox[0].body?.audio?.length === 60_000 && bodiesOf(disk).has("old-voice-2"), "следующий запуск: голос на месте и переехал в IndexedDB");
  }
  {
    // localStorage переполнен — список не лёг: не «сохранено».
    const w = boot({ ls: fakeLs({ limit: 10 }), answer: async () => { throw ipcErr("нет связи с сервером"); } });
    await idle();
    w.T.enqueue("/api/input", { text: "привет", id: "ffffffff-6666" }, "привет");
    await idle();
    check(w.queue().includes("только в памяти программы"), `localStorage полон — честно: ${w.queue()}`);
  }
  {
    // Прежняя версия держала голос прямо в списке — при запуске он переезжает в IndexedDB; тело, которого нет, — не воскресает.
    const ls = fakeLs(), disk = new Map();
    ls.setItem("maid.outbox", JSON.stringify([
      { id: "old-voice-1", path: "/api/voice", body: { audio: "C".repeat(100_000), mime: "audio/webm" }, label: "🎙", state: "failed" },
      { id: "lost-voice", path: "/api/voice", body: null, heavy: true, label: "🎙", state: "failed" },
    ]));
    const w = boot({ ls, disk });
    await idle();
    const row = JSON.parse(ls.getItem("maid.outbox"));
    check(row.length === 1 && row[0].id === "old-voice-1" && row[0].body === null && bodiesOf(disk).get("old-voice-1")?.audio.length === 100_000, `старый список: голос переехал в IndexedDB, потерянное убрано (${JSON.stringify(row.map((r) => r.id))})`);
  }

  // --- Н-20: опрос ---
  check(!/setInterval\(load,|setInterval\(pollNotices,/.test(widget), "опрос — не setInterval каждые 5 с");
  check(/return \/\^вход устарел\/\.test\(loadFail\) \? "stale" : false;/.test(widget), "load: вход устарел — \"stale\"");
  check(/return \/вход устарел\/\.test\(String\(e\?\.message \?\? e\)\) \? "stale" : false;/.test(widget.match(/\nasync function pollNotices\(\) \{[^]*?\n\}\n/)?.[0] ?? ""), "pollNotices: вход устарел — \"stale\"");
  const pollSrc = widget.match(/\nconst POLL_MS = [^]*?\nfunction pollResume\(\) \{[^]*?\n\}\n/)?.[0];
  check(Boolean(pollSrc), "в widget.js нет блока опроса");
  let now = 0, tid = 0;
  const timers = new Map();
  const pc = {
    setTimeout: (fn, ms) => { timers.set(++tid, { at: now + ms, fn }); return tid; },
    clearTimeout: (id) => timers.delete(id),
    napping: false, dayCalls: [], noteCalls: [],
  };
  pc.dayAnswer = () => true;
  pc.noteAnswer = () => true;
  vm.createContext(pc);
  vm.runInContext(`function dayCheck() { dayCalls.push(now()); return dayAnswer(); } function pollNotices() { noteCalls.push(now()); return noteAnswer(); }
    ${pollSrc}; this.P = { dayPoll, noticePoll, pollResume, pollDelay };`, pc);
  pc.now = () => now;
  const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
  const advance = async (ms) => {
    const end = now + ms;
    for (;;) {
      const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      timers.delete(next[0]);
      now = next[1].at;
      next[1].fn();
      await flush();
    }
    now = end;
  };
  const { dayPoll, noticePoll, pollResume } = pc.P;
  // Медленный сервер: прошлый не вернулся — новых нет.
  let release;
  pc.dayAnswer = () => new Promise((r) => { release = r; });
  dayPoll.run();
  await flush();
  await advance(120_000);
  check(pc.dayCalls.length === 1, `медленный сервер: за 2 минуты один запрос, а не ${pc.dayCalls.length}`);
  pc.dayAnswer = () => true;
  release(true);
  await flush();
  await advance(5_000);
  check(pc.dayCalls.length === 2 && pc.dayCalls[1] === 125_000, `вернулся — следующий через 5 с (${pc.dayCalls})`);
  // Обычный шаг 5 с; неудачи подряд — 10 → 30 → 60 → 60 (POLL_MS); удача — снова 5.
  pc.dayAnswer = () => false;
  pc.dayCalls.length = 0;
  await advance(5_000); // плановый после удачи
  await advance(170_000);
  const gaps = pc.dayCalls.slice(1).map((t, i) => (t - pc.dayCalls[i]) / 1000);
  check(pc.dayCalls[0] === 130_000 && gaps.slice(0, 4).join() === "10,30,60,60", `паузы после неудач: ${gaps}`);
  pc.dayAnswer = () => true;
  pc.dayCalls.length = 0;
  await advance(60_000);
  await advance(5_000);
  check(pc.dayCalls.length >= 2 && pc.dayCalls.slice(1).every((t, i) => t - pc.dayCalls[i] === 5_000), `после удачи — снова 5 с (${pc.dayCalls})`);
  // Вход устарел — стоит до нового входа.
  pc.noteAnswer = () => "stale";
  noticePoll.run();
  await flush();
  const nc = pc.noteCalls.length;
  await advance(600_000);
  check(pc.noteCalls.length === nc && noticePoll.halted, `вход устарел: за 10 минут ни одного запроса писем (${pc.noteCalls.length - nc})`);
  pc.noteAnswer = () => true;
  pollResume();
  await advance(5_000);
  check(pc.noteCalls.length === nc + 1 && !noticePoll.halted, "вошли снова — опрос писем через 5 с");
  // Расписание не задерживает ни письма, ни обновление дня.
  pc.napping = true;
  pc.dayCalls.length = pc.noteCalls.length = 0;
  await advance(60_000);
  check(pc.dayCalls.length === 12 && pc.noteCalls.length === 12, "во сне оба опроса раз в 5 с");
  pc.napping = false;
  await advance(5_000);
  check(pc.dayCalls.length === 13 && pc.noteCalls.length === 13, "после сна без повторных опросов");
  // Опрос, ждущий ответа, второй раз не стартует.
  pc.dayAnswer = () => new Promise(() => {});
  await advance(5_000);
  const k = pc.dayCalls.length;
  dayPoll.run(); dayPoll.run();
  await flush();
  check(pc.dayCalls.length === k, "ждёт ответа — dayPoll второй запрос не шлёт");

  console.log(bad ? `widget-outbox: ${bad} из ${n} не прошли` : `widget-outbox: ${n} из ${n}`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL тест оборвался:", e); process.exit(1); });
