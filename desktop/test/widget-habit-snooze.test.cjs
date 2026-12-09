// «⏰ Позже» у вопроса о привычке в облачке виджета (widget.js: habitSnoozeStep и его помощники) без Electron и браузера.
// 27.11.2026: вместо «⏳ Ещё нет» — «⏰ Позже»; она меняет кнопки облачка на «15 мин · 30 мин · 1 ч · 2 ч · Выбрать · ←»
// (только то, что успевает до 00:00), «Выбрать» — поле времени с «Ок» и «←». Выбрали — POST /api/habits/:id/snooze
// {day, in} или {day, at}, короткий ответ сервера. Старый сервер без /snooze — прежний ответ «спрошу ещё раз» (…/mark later).
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const widget = widgetSrc().replace(/\r\n/g, "\n");
const fn = (name) => widget.match(new RegExp(`\\n(?:async )?function ${name}\\([^]*?\\n\\}\\n`))?.[0] ?? (check(false, `в widget.js нет ${name}`), "");
const label = widget.match(/\nconst HABIT_SNOOZE_LABEL = [^\n]*\n/)?.[0] ?? (check(false, "нет HABIT_SNOOZE_LABEL"), "");
const NAMES = ["habitSnoozeNow", "habitSnoozeSteps", "habitSnoozeHtml", "habitSnoozePickHtml", "habitSnoozeCheck", "habitSnoozeBody", "habitSnoozeAsk", "habitSnoozeStep"];
// Отказы письма группы по словам (habitgroup.js): списки слов и две функции — нужны второму шагу «Позже» у группы.
const hgRefusals = widget.match(/\nconst HG_TIME_REFUSALS = [^]*?\nconst HG_TIME_REFUSAL_RE = [^\n]*\n/)?.[0] ?? (check(false, "нет HG_REFUSALS"), "");
const src = label + hgRefusals + [...NAMES, "hgStale", "hgSnoozeTimeBad"].map(fn).join("\n") + `\nthis.f = { ${NAMES.join(", ")} };`;
const T = (h, m) => h * 60 + m;

// --- поддельный ряд кнопок облачка: разбирает ровно ту разметку, что пишет виджет ---
const cls = (s = "") => { const set = new Set(s.split(/\s+/).filter(Boolean)); return { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c), toggle: (c, on) => (on ?? !set.has(c)) ? set.add(c) : set.delete(c) }; };
const attr = (a, k) => a.match(new RegExp(`${k}="([^"]*)"`))?.[1];
function parse(html) {
  const out = [];
  for (const m of html.matchAll(/<(button|span)([^>]*)>([^]*?)<\/\1>|<input([^>]*)>/g)) {
    const a = m[2] ?? m[4];
    const el = { tag: m[1] ?? "input", className: attr(a, "class") ?? "", dataset: {}, textContent: m[3] ?? "", value: attr(a, "value") ?? "", min: attr(a, "min"), max: attr(a, "max"), type: attr(a, "type"), parentNode: null, onclick: null, focus() { el.focused = true; } };
    for (const [, k, v] of a.matchAll(/data-(\w+)="([^"]*)"/g)) el.dataset[k] = v;
    el.classList = cls(el.className);
    out.push(el);
  }
  return out;
}
const matches = (el, sel) => sel.startsWith(".") ? el.classList.contains(sel.slice(1))
  : sel === "button[data-s]" ? el.tag === "button" && el.dataset.s !== undefined
  : sel === '[data-i="close"]' ? el.dataset.i === "close" : false;
function makeActs(html) {
  const acts = { kids: [], classList: cls() };
  const own = (k) => { for (const x of acts.kids) if (!k.includes(x)) x.parentNode = null; acts.kids = k; for (const x of k) x.parentNode = acts; };
  Object.defineProperty(acts, "childNodes", { get: () => acts.kids });
  Object.defineProperty(acts, "innerHTML", { set: (h) => own(parse(h)) });
  acts.querySelector = (s) => acts.kids.find((x) => matches(x, s)) ?? null;
  acts.querySelectorAll = (s) => acts.kids.filter((x) => matches(x, s));
  acts.insertBefore = (node, ref) => { const k = acts.kids.filter((x) => x !== node); const i = ref ? k.indexOf(ref) : -1; k.splice(i < 0 ? k.length : i, 0, node); own(k); };
  acts.appendChild = (node) => acts.insertBefore(node, null);
  acts.replaceChildren = (...k) => own(k);
  acts.contains = (x) => acts.kids.includes(x);
  acts.innerHTML = html;
  return acts;
}
const FIRST = `<button data-i="0">✅ Да</button><button data-i="1">⏰ Позже</button><button data-i="2">✖ Нет</button><button class="ghost life" data-i="close">✕</button>`;
const texts = (acts) => acts.kids.filter((x) => !x.classList.contains("snooze-err")).map((x) => x.tag === "input" ? "[время]" : x.dataset.i === "close" ? "✕" : x.textContent).filter((t) => t !== "");
const errOf = (acts) => acts.querySelector(".snooze-err")?.textContent ?? "";
const btn = (acts, t) => acts.kids.find((x) => x.tag === "button" && x.textContent === t);
const tick = () => new Promise((r) => setImmediate(r));

// --- окружение облачка ---
let clock = Date.parse("2026-11-27T12:00:00Z");
const bubble = { dataset: { ask: "h:5:2026-11-27" }, classList: cls() };
// Текст облачка (#bubbleText): вопрос сервера; на втором шаге «Позже» — название привычки и «Через сколько напомнить повторно?».
const QUESTION = "🔁 Зарядка — сегодня сделали? (серия 4 🔥)";
const ASK = "Через сколько напомнить повторно?";
const unesc = (h) => h.replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const tx = { innerHTML: QUESTION, dataset: {}, classList: cls(), querySelectorAll: () => [], get textContent() { return unesc(tx.innerHTML); } };
let stops = 0;
const calls = [], said = [], read = [];
let reply = {}; // путь → ответ или Error
const ctx = {
  Math, Number, String, JSON, Error, setTimeout, setInterval: () => 1, clearInterval: () => {}, grabbed: false,
  Date: class extends Date { static now() { return clock; } },
  $: (s) => (s === "#bubble" ? bubble : s === "#bubbleText" ? tx : null),
  data: { habits: [{ id: 5, title: "Зарядка" }] },
  typing: null,
  stopType: () => stops++,
  esc: (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]),
  maid: {
    api: async (method, p, body) => {
      calls.push({ method, p, body });
      const r = reply[`${method} ${p.replace(/\?.*$/, "")}`];
      if (r instanceof Error) throw r;
      return typeof r === "function" ? r(body) : r ?? { text: "Готово" };
    },
    changed: () => calls.push({ changed: true }),
    focusInput: (on) => calls.push({ focus: on }),
  },
  say: (t, o) => said.push({ t, o }),
  inboxRead: (id) => read.push(id),
  errText: (e) => String(e?.message ?? e),
  placeBubble() {}, fitBubble() {},
  play: (s) => calls.push({ play: s }),
};
vm.createContext(ctx);

(async () => {
  try {
    vm.runInContext(src, ctx);
    const f = ctx.f;

    // Минуты «сейчас»: время сервера плюс прошедшие целые минуты.
    check(f.habitSnoozeNow({ now: "15:10" }, 0) === T(15, 10), "сейчас 15:10");
    check(f.habitSnoozeNow({ now: "15:10" }, 125_000) === T(15, 12), "прошло 2 мин 5 с — 15:12");
    check(f.habitSnoozeNow({ now: "мусор" }, 0) === null && f.habitSnoozeNow(null, 0) === null, "неверное время сервера");

    // Что успевает до 00:00 (сервер прислал раньше — облачко могло провисеть).
    const ALL = { steps: [15, 30, 60, 120] };
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    check(same(f.habitSnoozeSteps(ALL, T(15, 10)), [15, 30, 60, 120]), "15:10 — все четыре");
    check(same(f.habitSnoozeSteps(ALL, T(22, 0)), [15, 30, 60]), "22:00 — без «2 ч»");
    check(same(f.habitSnoozeSteps(ALL, T(23, 0)), [15, 30]), "23:00 — 15 и 30 мин");
    check(same(f.habitSnoozeSteps(ALL, T(23, 44)), [15]), "23:44 — только 15 мин");
    check(same(f.habitSnoozeSteps(ALL, T(23, 45)), []), "23:45 — ничего (00:00 — уже завтра)");
    check(same(f.habitSnoozeSteps(ALL, null), []) && same(f.habitSnoozeSteps({ steps: [15, "x", -5] }, T(12, 0)), [15]), "мусор в шагах");

    // Кнопки второго шага.
    const row = f.habitSnoozeHtml([15, 30, 60, 120]);
    check(same(parse(row).map((x) => x.textContent), ["15 мин", "30 мин", "1 ч", "2 ч", "Выбрать", "←"]), `подписи второго шага: ${row}`);
    check(same(parse(row).map((x) => x.dataset.s), ["15", "30", "60", "120", "pick", "back"]), "данные второго шага");
    check(!/2 ч/.test(f.habitSnoozeHtml([15, 30])), "лишняя «2 ч»");

    // Поле времени.
    const pick = parse(f.habitSnoozePickHtml(T(23, 10)));
    check(pick[0].type === "time" && pick[0].min === "23:11" && pick[0].max === "23:59" && pick[0].value === "23:45", `поле времени: ${JSON.stringify(pick[0])}`);
    check(same(pick.map((x) => x.textContent), ["", "Ок", "←", ""]) && pick[3].classList.contains("snooze-err"), "Ок, ← и строка ошибки");
    check(parse(f.habitSnoozePickHtml(T(23, 50)))[0].value === "23:59", "поздно — предложено 23:59, а не завтра");
    check(parse(f.habitSnoozePickHtml(T(9, 0)))[0].value === "09:30", "утром — через полчаса");
    check(/Выберите/.test(f.habitSnoozeCheck("", T(12, 0))), "пустое время");
    check(/прошло/.test(f.habitSnoozeCheck("11:59", T(12, 0))) && /прошло/.test(f.habitSnoozeCheck("12:00", T(12, 0))), "прошедшее время");
    check(/00:00/.test(f.habitSnoozeCheck("00:30", T(23, 0))), "после полуночи — про 00:00");
    check(f.habitSnoozeCheck("23:30", T(23, 0)) === "", "23:30 в 23:00 — можно");
    check(same(f.habitSnoozeBody("2026-11-27", 30), { day: "2026-11-27", in: 30 }) && same(f.habitSnoozeBody("2026-11-27", "21:30"), { day: "2026-11-27", at: "21:30" }), "тела запроса");

    const DAY = "2026-11-27";
    const start = async (opt, html = FIRST) => {
      const acts = makeActs(html);
      calls.length = said.length = read.length = 0;
      bubble.dataset.ask = `h:5:${DAY}`;
      tx.innerHTML = QUESTION;
      tx.dataset = { fx: "", gait: "happy", fits: "1" };
      tx.classList = cls("fxb");
      stops = 0;
      reply = { "GET /api/habits/5/snooze": opt, "POST /api/habits/5/snooze": (b) => ({ text: `⏰ Зарядка — напомню в ${b.at ?? "+" + b.in}.` }), "POST /api/habits/5/mark": { text: "⏳ Зарядка — хорошо, спрошу ещё раз в 23:00." } };
      const first = [...acts.kids];
      await f.habitSnoozeStep(acts, { id: 5, day: DAY, notice: 41 });
      return { acts, first };
    };
    const posts = () => calls.filter((c) => c.method === "POST");

    // «Позже» в 22:50: сервер прислал все четыре, «2 ч» уже не успевает — виджет её прячет. ✕ остаётся справа.
    let { acts, first } = await start({ steps: [15, 30, 60, 120], hours: ["23:00"], now: "22:50" });
    check(calls[0]?.method === "GET" && calls[0].p === `/api/habits/5/snooze?day=${DAY}`, `спросила варианты: ${JSON.stringify(calls[0])}`);
    check(same(texts(acts), ["15 мин", "30 мин", "1 ч", "Выбрать", "←", "✕"]), `второй шаг: ${texts(acts)}`);
    check(!said.length && !read.length && bubble.dataset.ask === `h:5:${DAY}`, "«Позже» — ещё не ответ: облачко ждёт, оповещение не прочитано");
    check(!acts.classList.contains("busy"), "ряд остался бледным");
    // ← — первый ряд, те же кнопки (с теми же обработчиками).
    btn(acts, "←").onclick();
    check(acts.kids.length === first.length && acts.kids.every((x, i) => x === first[i]), "← не вернул первый ряд");

    // 30 мин → {day, in: 30}; ответ сервера, оповещение прочитано, вопрос снят.
    ({ acts } = await start({ steps: [15, 30, 60, 120], hours: [], now: "15:10" }));
    btn(acts, "30 мин").onclick();
    await tick();
    check(same(posts().map((c) => [c.p, c.body]), [["/api/habits/5/snooze", { day: DAY, in: 30 }]]), `отложить на 30 мин: ${JSON.stringify(posts())}`);
    check(said.length === 1 && /напомню/.test(said[0].t) && said[0].o.mood === "bow" && said[0].o.ms === 5000, `ответ: ${JSON.stringify(said)}`);
    check(read[0] === 41 && bubble.dataset.ask === "" && calls.some((c) => c.changed), "после ответа: прочитано, вопрос снят, данные обновлены");
    // Пока облачко висело, прошло 20 минут: в 23:30 «30 мин» уже за полночь — POST не уходит, ряд пересобран.
    ({ acts } = await start({ steps: [15, 30, 60, 120], hours: [], now: "23:10" }));
    const thirty = btn(acts, "30 мин");
    clock += 20 * 60_000;
    thirty.onclick();
    await tick();
    check(!posts().length && same(texts(acts), ["15 мин", "Выбрать", "←", "✕"]), `шаг за полночь ушёл на сервер или ряд не пересобран: ${texts(acts)}`);
    check(/не успеть/.test(errOf(acts)), "шаг за полночь — не сказано почему");
    clock -= 20 * 60_000;
    // В 23:40 открыли «Выбрать», в 23:45 нажали «←» (или Esc): шагов не осталось — ничего не отправлено, ряд «Выбрать · ←» и почему.
    for (const how of ["←", "Esc"]) {
      ({ acts } = await start({ steps: [15], hours: [], now: "23:40" }));
      btn(acts, "Выбрать").onclick();
      clock += 5 * 60_000;
      if (how === "←") btn(acts, "←").onclick();
      else acts.querySelector(".snooze-time").onkeydown({ key: "Escape", stopPropagation() {} });
      await tick();
      check(!posts().length && !said.length, `${how} в 23:45 отправил ответ: ${JSON.stringify(posts())}`);
      check(same(texts(acts), ["Выбрать", "←", "✕"]) && /не успеть/.test(errOf(acts)), `${how} в 23:45: ${texts(acts)} / ${errOf(acts)}`);
      // «←» ещё раз — первый ряд, тоже без запроса.
      btn(acts, "←").onclick();
      check(!posts().length && same(texts(acts), ["✅ Да", "⏰ Позже", "✖ Нет", "✕"]), `второе ← в 23:45: ${texts(acts)}`);
      clock -= 5 * 60_000;
    }
    // «15 мин» в 23:45 (облачко висело с 23:40): POST не уходит, ряд без шагов и почему.
    ({ acts } = await start({ steps: [15], hours: [], now: "23:40" }));
    const fifteen = btn(acts, "15 мин");
    clock += 5 * 60_000;
    fifteen.onclick();
    await tick();
    check(!posts().length && !said.length && same(texts(acts), ["Выбрать", "←", "✕"]) && /не успеть/.test(errOf(acts)), `15 мин в 23:45: ${texts(acts)}`);
    clock -= 5 * 60_000;
    // Esc на кнопке второго шага (не в поле) — назад, к первому ряду.
    ({ acts, first } = await start({ steps: [15, 30], hours: [], now: "12:00" }));
    btn(acts, "30 мин").onkeydown({ key: "Escape", stopPropagation() {} });
    check(acts.kids.every((x, i) => x === first[i]), "Esc на кнопке шага не вернул первый ряд");

    // Выбрать → поле времени, ← — обратно ко второму шагу; прошедшее время — ошибка в облачке, без запроса; 23:30 — {day, at}.
    ({ acts } = await start({ steps: [15, 30, 60, 120], hours: ["23:00"], now: "22:50" }));
    btn(acts, "Выбрать").onclick();
    let inp = acts.querySelector(".snooze-time");
    check(inp && inp.focused && same(texts(acts), ["[время]", "Ок", "←", "✕"]), `шаг «Выбрать»: ${texts(acts)}`);
    const focus = () => calls.filter((c) => "focus" in c).map((c) => c.focus);
    check(same(focus(), [true]), `поле не взяло клавиатуру окна: ${focus()}`);
    inp.onblur({ relatedTarget: btn(acts, "Ок") });
    check(same(focus(), [true]), "фокус перешёл на «Ок» — клавиатуру отпускать рано");
    inp.onblur({ relatedTarget: null });
    check(same(focus(), [true, false]), `фокус ушёл из облачка — клавиатура не отпущена: ${focus()}`);
    inp.onmousedown();
    check(same(focus(), [true, false, true]), "щелчок по полю не вернул клавиатуру");
    btn(acts, "←").onclick();
    check(same(focus(), [true, false, true]), "клавиатура отпущена дважды");
    check(same(texts(acts), ["15 мин", "30 мин", "1 ч", "Выбрать", "←", "✕"]), "← из поля времени — не ко второму шагу");
    btn(acts, "Выбрать").onclick();
    inp = acts.querySelector(".snooze-time");
    inp.value = "22:00";
    btn(acts, "Ок").onclick();
    await tick();
    check(!posts().length && /прошло/.test(acts.querySelector(".snooze-err").textContent), "прошедшее время ушло на сервер или нет ошибки");
    check(acts.kids.at(-1).classList.contains("snooze-err") && acts.kids.at(-2).dataset.i === "close", "строка ошибки — под рядом, ✕ — в ряду");
    inp.oninput();
    check(acts.querySelector(".snooze-err").textContent === "", "ошибка не стёрлась при правке времени");
    inp.value = "23:30";
    inp.onkeydown({ key: "Enter" });
    await tick();
    check(same(posts().map((c) => c.body), [{ day: DAY, at: "23:30" }]), `Enter в поле → {day, at}: ${JSON.stringify(posts())}`);
    check(said.length === 1 && /23:30/.test(said[0].t), "ответ на «Выбрать»");

    // Сервер не принял время (часы разошлись) — остаться в поле и сказать почему.
    ({ acts } = await start({ steps: [15, 30, 60, 120], hours: ["23:00"], now: "22:50" }));
    reply["POST /api/habits/5/snooze"] = new Error("Это время уже прошло — выберите позже.");
    btn(acts, "Выбрать").onclick();
    acts.querySelector(".snooze-time").value = "22:55";
    btn(acts, "Ок").onclick();
    await tick();
    check(!said.length && /прошло/.test(acts.querySelector(".snooze-err").textContent), "отказ сервера по времени — не в облачке");
    // Иной отказ (отметили в другом месте) — ответом.
    reply["POST /api/habits/5/snooze"] = new Error("Зарядка — уже отмечено.");
    acts.querySelector(".snooze-time").value = "23:20";
    btn(acts, "Ок").onclick();
    await tick();
    check(said.length === 1 && /отмечено/.test(said[0].t), "отказ «уже отмечено» не сказан");

    // --- «⏰ Позже» у письма группы: отказы приходят без кода (IPC), узнаются по словам целиком (habitgroup.js) ---
    {
      const GP = "/api/habit-groups/3/snooze";
      const startG = async (opt, title = "Свободное время") => {
        const a = makeActs(FIRST);
        calls.length = said.length = read.length = 0;
        tx.innerHTML = QUESTION;
        reply = { [`GET ${GP}`]: opt, [`POST ${GP}`]: { text: "⏰ напомню" } };
        await f.habitSnoozeStep(a, { id: 0, day: DAY, notice: 77, group: { id: 3, title } });
        return a;
      };
      const changed = () => calls.filter((c) => c.changed).length;
      const OPT = { steps: [15, 30, 60, 120], hours: ["23:00"], now: "22:50" };
      // отказ по правилу, а в названии группы — «время»: это ответ, а не ошибка поля времени; данные перечитаны
      let a = await startG(OPT);
      check(calls[0]?.p === `${GP}?day=${DAY}`, `«Позже» группы спрашивает варианты по адресу группы: ${JSON.stringify(calls[0])}`);
      reply[`POST ${GP}`] = new Error("В группе „Свободное время“ всё уже отмечено.");
      btn(a, "15 мин").onclick();
      await tick();
      check(said.length === 1 && said[0].t === "В группе „Свободное время“ всё уже отмечено." && !a.querySelector(".snooze-time") && changed() === 1 && !read.length,
        `отказ группы по правилу — ответом (слово «время» в названии не ведёт в поле времени), данные перечитаны: ${JSON.stringify({ said: said.map((x) => x.t), changed: changed() })}`);
      // время не подошло — остаться в поле времени, без ответа и без перечитывания
      a = await startG(OPT);
      reply[`POST ${GP}`] = new Error("Это время уже прошло — выберите позже.");
      btn(a, "Выбрать").onclick();
      a.querySelector(".snooze-time").value = "22:55";
      btn(a, "Ок").onclick();
      await tick();
      check(!said.length && /прошло/.test(errOf(a)) && changed() === 0, "группа: время не подошло — строкой в поле времени, не облачком");
      // нет связи — ответом, данные не трогаем
      a = await startG(OPT);
      reply[`POST ${GP}`] = new Error("нет связи с сервером");
      btn(a, "30 мин").onclick();
      await tick();
      check(said.length === 1 && changed() === 0, "группа: нет связи — сказано, данные не перечитываются");
      // отказ уже на первом запросе (группу удалили в другом месте) — слова сервера и перечитать
      await startG(new Error("Этой группы больше нет."));
      check(said.length === 1 && said[0].t === "Этой группы больше нет." && changed() === 1 && !posts().length, `группы больше нет (GET): слова сервера, данные перечитаны: ${JSON.stringify(calls)}`);
      await startG(new Error("нет связи с сервером"));
      check(said.length === 1 && changed() === 0, "группа: нет связи на первом запросе — без перечитывания");
    }

    // Старый сервер (нет /snooze) — прежний ответ «спрошу ещё раз».
    await start(new Error("нет такого адреса"));
    check(same(posts().map((c) => [c.p, c.body]), [["/api/habits/5/mark", { status: "later", day: DAY }]]) && /спрошу/.test(said[0]?.t), `старый сервер: ${JSON.stringify(calls)}`);
    check(read[0] === 41 && bubble.dataset.ask === "", "старый ответ — оповещение прочитано, вопрос снят");
    // До полуночи не успеть даже 15 минут — тоже прежний ответ.
    await start({ steps: [], hours: [], now: "23:50" });
    check(posts().length === 1 && posts()[0].p === "/api/habits/5/mark", "в 23:50 — не прежний ответ");
    // Отмечено / завершена / вчерашний день / нет связи — сказать как есть, без «спрошу ещё раз».
    for (const why of ["Зарядка — уже отмечено.", "Эта привычка уже завершена.", "Этот день уже закончился — отложить нельзя.", "Нет связи с сервером"]) {
      await start(new Error(why));
      check(!posts().length && said.length === 1 && said[0].t === why, `${why} — ушло на /mark later или не сказано: ${JSON.stringify(said)}`);
    }
    // Ответ POST пришёл, когда облачко уже другое (новое уведомление), — не затирать его.
    {
      ({ acts } = await start({ steps: [15, 30], hours: [], now: "12:00" }));
      let open;
      reply["POST /api/habits/5/snooze"] = () => new Promise((r) => (open = r));
      btn(acts, "30 мин").onclick();
      acts.innerHTML = `<button data-i="0">Новое</button>`;
      open({ text: "⏰ Зарядка — напомню в 12:30." });
      await tick();
      await tick();
      check(!said.length && read[0] === 41 && calls.some((c) => c.changed), `ответ затёр новое облачко: ${JSON.stringify(said)}`);
    }
    // Облачко сменилось, пока сервер думал, — второй шаг не рисуется поверх нового.
    {
      const a = makeActs(FIRST);
      calls.length = said.length = 0;
      let open;
      reply["GET /api/habits/5/snooze"] = () => new Promise((r) => (open = r));
      const run = f.habitSnoozeStep(a, { id: 5, day: DAY, notice: 41 });
      check(a.classList.contains("busy"), "пока ждёт сервер — ряд не бледный");
      a.innerHTML = `<button data-i="0">Другое</button>`;
      await tick();
      open({ steps: [15], hours: [], now: "12:00" });
      await run;
      check(same(texts(a), ["Другое"]) && !said.length, "второй шаг поверх другого облачка");
    }

    // --- текст облачка на втором шаге (29.11.2026): название привычки, потом «Через сколько напомнить повторно?» ---
    const asked = (title) => { const t = tx.textContent; const i = t.indexOf(title), j = t.indexOf(ASK); return i >= 0 && j > i && !/сегодня сделали/.test(t); };
    check(/Зарядка/.test(f.habitSnoozeAsk("Зарядка")) && f.habitSnoozeAsk("Зарядка").includes(ASK), `текст второго шага: ${f.habitSnoozeAsk("Зарядка")}`);
    check(f.habitSnoozeAsk("") === ASK, `без названия — один вопрос: ${f.habitSnoozeAsk("")}`);
    check(/&lt;b&gt; &amp; Ко/.test(f.habitSnoozeAsk("<b> & Ко")) && !/<b> &/.test(f.habitSnoozeAsk("<b> & Ко")), "название с < и & не экранировано");
    ({ acts, first } = await start({ steps: [15, 30, 60, 120], hours: [], now: "15:10" }));
    check(asked("Зарядка"), `после «Позже» в облачке не «название + вопрос»: ${tx.textContent}`);
    check(stops >= 1, "печать прежнего текста не остановлена");
    check(!tx.dataset.gait && !tx.dataset.fits && !tx.dataset.fx && !tx.classList.contains("fxb"), `признаки прежнего текста не сброшены: ${JSON.stringify(tx.dataset)}`);
    // «Выбрать» — текст тот же; «←» из поля — тот же; «←» с ряда шагов — снова вопрос, как был.
    btn(acts, "Выбрать").onclick();
    check(asked("Зарядка"), `в поле времени текст другой: ${tx.textContent}`);
    btn(acts, "←").onclick();
    check(asked("Зарядка"), `← из поля времени сменил текст: ${tx.textContent}`);
    btn(acts, "←").onclick();
    check(tx.innerHTML === QUESTION, `← с ряда шагов не вернул вопрос: ${tx.innerHTML}`);
    check(tx.dataset.fits === "1" && tx.dataset.fx === "" && !tx.dataset.gait, `признаки вопроса не вернулись (походка букв заново не играет): ${JSON.stringify(tx.dataset)}`);
    check(acts.kids.every((x, i) => x === first[i]), "← вернул текст, но не кнопки");
    // Привычки нет в данных виджета — название из самого вопроса; с знаками < & — экранируется.
    ctx.data = { habits: [] };
    ({ acts } = await start({ steps: [15, 30], hours: [], now: "12:00" }));
    check(asked("Зарядка"), `название не взято из вопроса: ${tx.textContent}`);
    ctx.data = null;
    {
      const a = makeActs(FIRST);
      tx.innerHTML = "🔁 Чай &lt;зелёный&gt; &amp; мёд — сегодня сделали?";
      reply["GET /api/habits/5/snooze"] = { steps: [15], hours: [], now: "12:00" };
      await f.habitSnoozeStep(a, { id: 5, day: DAY, notice: 41 });
      check(tx.innerHTML.includes("Чай &lt;зелёный&gt; &amp; мёд") && asked("Чай <зелёный> & мёд"), `название с < и &: ${tx.innerHTML}`);
      // Текст не про привычку (название не найти) — один вопрос.
      const a2 = makeActs(FIRST);
      tx.innerHTML = "Что-то другое";
      await f.habitSnoozeStep(a2, { id: 5, day: DAY, notice: 41 });
      check(tx.textContent === ASK, `без названия: ${tx.textContent}`);
    }
    ctx.data = { habits: [{ id: 5, title: "Зарядка" }] };
    // Второй шаг не показан (старый сервер, до 00:00 не успеть, отказ) — текст вопроса не трогали.
    for (const opt of [new Error("нет такого адреса"), { steps: [], hours: [], now: "23:50" }, new Error("Этот день уже закончился — отложить нельзя.")]) {
      await start(opt);
      check(tx.innerHTML === QUESTION && stops === 0, `второго шага нет, а текст сменился: ${tx.innerHTML}`);
    }
    // Пока сервер думает — вопрос на месте.
    {
      const a = makeActs(FIRST);
      tx.innerHTML = QUESTION;
      let open;
      reply["GET /api/habits/5/snooze"] = () => new Promise((r) => (open = r));
      const run = f.habitSnoozeStep(a, { id: 5, day: DAY, notice: 41 });
      await tick();
      check(tx.innerHTML === QUESTION, "текст сменился до ответа сервера");
      open({ steps: [15], hours: [], now: "12:00" });
      await run;
      check(asked("Зарядка"), "после ответа сервера текст не сменился");
    }
  } catch (e) {
    check(false, `тест оборвался: ${e?.stack ?? e}`);
  }

  // В облачке: «Позже» ведёт во второй шаг (а не сразу на сервер), остальные ответы о привычке — как раньше.
  const sayFn = widget.match(/\nfunction say\([^]*?\n\}\n/)?.[0] ?? "";
  check(/:later\$\/\.exec\(buttons\[Number\(btn\.dataset\.i\)\]/.test(sayFn) && /if \(lm\) return habitSnoozeStep\(acts,/.test(sayFn), "«Позже» в облачке не ведёт во второй шаг");
  check(/\(done\|skipped\)\$\/\)/.test(sayFn) && !/\(done\|skipped\|later\)/.test(sayFn), "later всё ещё уходит сразу на /mark");
  const css = fs.readFileSync(path.join(__dirname, "..", "renderer", "style.css"), "utf8");
  check(/\.bubble-actions input\.snooze-time \{[^}]*width: auto/.test(css), "поле времени во всю ширину облачка");
  check(/\.bubble-actions \.snooze-err \{[^}]*flex-basis: 100%/.test(css) && /\.bubble-actions\.busy > :not\(\[data-i="close"\]\) \{[^}]*pointer-events: none/.test(css), "нет стилей ошибки или ожидания (✕ должен оставаться живым)");

  console.log(`${n - bad}/${n}`);
  process.exit(bad ? 1 : 0);
})();
