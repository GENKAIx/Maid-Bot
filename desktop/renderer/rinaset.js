// Набор Рины (30.11.2026, «Редактор Рины» в админке): позы, секунды, звуки и шансы реакций и наборы фраз. Значения по
// умолчанию — rina-default.js (RINA_DEFAULT, «как в коде»); опубликованный в админке набор приходит с сервера и сливается
// с ним по ключам (rinaMerge) — каждое поле проверяется, неверное или незнакомое берётся из умолчания, лишнее отбрасывается.
// RINA — слитый набор (события и фразы); объекты RINA.events и RINA.phrases живут всё время (LINES в lines.js — это
// RINA.phrases), новый набор переписывает их содержимое.
// Сервер называет тег действующей версии в /api/today (rina: «<версия>:<хэш>»); тег другой — widget.js load() зовёт rinaSync:
// GET /api/rina → rinaApply. Последний набор помнится в localStorage «maid.rina» = { tag, body } и берётся при запуске, так что
// без связи она ведёт себя по последнему набору. Старый сервер без поля rina — набор по умолчанию (или прежний из памяти).
// Грузится после rina-default.js и до lines.js; react / say / play / moodUntil / state — из widget.js, берутся при вызове.

const RINA_KEY = "maid.rina";
const RINA_SOUNDS = ["auto", "none", ...RINA_DEFAULT.meta.sounds.map((s) => `file:${s}`)];
const RINA_DAYS = ["good", "bad"];
const RINA = { events: {}, phrases: {} };
let rinaTag = ""; // тег набора, который сейчас действует («» — умолчание, ничего не приходило)

const rinaCopy = (x) => JSON.parse(JSON.stringify(x));
const rinaObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const rinaPose0 = (n) => typeof n === "string" && RINA_DEFAULT.meta.poses.includes(n);

// Шаг события из тела: картинки, которых нет в этой программе (или с неверным шансом), выпадают; не осталось ни одной —
// шаг умолчания. Секунды — 0,5…1800, иначе из умолчания; у полей из meta.fixed (forget — один показ) всегда умолчание.
function rinaStep(s, def, fixed) {
  if (!rinaObj(s) || !Array.isArray(s.pics)) return rinaCopy(def);
  const pics = s.pics.filter((p) => rinaObj(p) && rinaPose0(p.name) && Number.isFinite(p.chance) && p.chance > 0)
    .slice(0, 8).map((p) => ({ name: p.name, chance: p.chance }));
  if (!pics.length) return rinaCopy(def);
  const sec = !fixed.includes("sec") && Number.isFinite(s.sec) && s.sec >= 0.5 && s.sec <= 1800 ? s.sec : def.sec;
  return { pics, sec };
}
// Событие: знакомое программе — по полям; вид base и bubble — только картинки одного шага (секунды и звук держит код),
// у base — без «выключено». chance — только у событий с броском кубика (meta.chance).
function rinaEvent(id, e) {
  const def = RINA_DEFAULT.events[id];
  const meta = RINA_DEFAULT.meta.events[id] ?? {};
  const fixed = Array.isArray(meta.fixed) ? meta.fixed : [];
  const out = rinaCopy(def);
  if (!rinaObj(e)) return out;
  if (typeof e.on === "boolean" && meta.kind !== "base" && !fixed.includes("on")) out.on = e.on;
  const many = meta.kind === "react" ? 3 : 1;
  if (Array.isArray(e.steps) && e.steps.length >= 1 && e.steps.length <= many && !fixed.includes("steps")) {
    out.steps = e.steps.map((s, i) => {
      const d = def.steps[i] ?? def.steps[def.steps.length - 1];
      const st = rinaStep(s, d, meta.kind === "react" ? fixed : [...fixed, "sec"]);
      return fixed.includes("pics") ? { pics: rinaCopy(d.pics), sec: st.sec } : st;
    });
  }
  if (meta.kind === "react" && RINA_SOUNDS.includes(e.sound) && !fixed.includes("sound")) out.sound = e.sound;
  if (meta.chance && Number.isFinite(e.chance) && e.chance >= 0 && e.chance <= 1 && !fixed.includes("chance")) out.chance = e.chance;
  return out;
}
// Фраза: t — непустая строка до 200 знаков, m — поза из meta.poses или нет, h — [с, до) целыми 0…24, day — good / bad. Неверная — выпадает.
function rinaPhrase(p) {
  if (!rinaObj(p) || typeof p.t !== "string" || !p.t.trim() || p.t.length > 200) return null;
  if (p.m !== undefined && !rinaPose0(p.m)) return null;
  if (p.h !== undefined && !(Array.isArray(p.h) && p.h.length === 2 && p.h.every((x) => Number.isInteger(x) && x >= 0 && x <= 24))) return null;
  if (p.day !== undefined && !RINA_DAYS.includes(p.day)) return null;
  const out = {};
  if (p.m !== undefined) out.m = p.m;
  if (p.h !== undefined) out.h = [p.h[0], p.h[1]];
  if (p.day !== undefined) out.day = p.day;
  out.t = p.t;
  return out;
}
/** Слить тело набора с умолчанием: { events, phrases } — полный набор, всё, чего программа не знает, отброшено. */
function rinaMerge(body) {
  const b = rinaObj(body) ? body : {};
  const ev = rinaObj(b.events) ? b.events : {};
  const ph = rinaObj(b.phrases) ? b.phrases : {};
  const events = {};
  for (const id of Object.keys(RINA_DEFAULT.events)) events[id] = rinaEvent(id, Object.hasOwn(ev, id) ? ev[id] : null);
  // Прежний опубликованный утренний сценарий может содержать свой звук и несколько шагов.
  // Его чай заменяем только при явном добавлении bg_polish в набор.
  if (rinaObj(ev.bg_chores_morning) && !Object.hasOwn(ev, "bg_polish")) events.bg_polish.on = false;
  const phrases = {};
  for (const key of Object.keys(RINA_DEFAULT.phrases)) {
    const set = Object.hasOwn(ph, key) && Array.isArray(ph[key]) ? ph[key].map(rinaPhrase).filter((p) => {
      if (!p || !key.startsWith("soft")) return !!p;
      if (key === "softAck") return Array.from(p.t).length <= 16 && !/[\[\]{}<>\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(p.t);
      const vars = RINA_DEFAULT.meta.phrases[key].vars;
      return vars.every((k) => p.t.includes(`{${k}}`)) && !/[{}]/.test(p.t.replace(/\{(\w+)\}/g, (tag, k) => vars.includes(k) ? "" : tag));
    }) : [];
    phrases[key] = set.length ? set : rinaCopy(RINA_DEFAULT.phrases[key]);
  }
  return { events, phrases };
}
// Переписать содержимое RINA (сами объекты остаются — на них ссылается LINES).
function rinaPut(m) {
  for (const k of Object.keys(RINA.events)) delete RINA.events[k];
  for (const k of Object.keys(RINA.phrases)) delete RINA.phrases[k];
  Object.assign(RINA.events, m.events);
  Object.assign(RINA.phrases, m.phrases);
}
/** Применить набор с сервера (тело версии и её тег) и запомнить его до следующего запуска. */
function rinaApply(body, tag = "") {
  rinaPut(rinaMerge(body));
  rinaTag = String(tag ?? "");
  try { localStorage.setItem(RINA_KEY, JSON.stringify({ tag: rinaTag, body: rinaObj(body) ? body : null })); } catch {}
  return true;
}
// При запуске — последний набор из памяти; памяти нет или она испорчена — умолчание.
(function rinaBoot() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(RINA_KEY) ?? "null"); } catch { saved = null; }
  rinaPut(rinaMerge(rinaObj(saved) ? saved.body : null));
  rinaTag = rinaObj(saved) && typeof saved.tag === "string" ? saved.tag : "";
})();

// Сервер назвал тег набора (/api/today.rina). Другой — взять набор (GET /api/rina); не вышло — повтор не чаще раза в минуту.
let rinaBusy = false;
let rinaFailAt = 0;
async function rinaSync(tag) {
  if (typeof tag !== "string" || !tag || tag === rinaTag || rinaBusy || Date.now() - rinaFailAt < 60_000) return false;
  // Версия 0 («ничего не опубликовано») — свой набор программы, а не умолчание сервера: сервер выкладывается раньше
  // программы, и его rina-default.js может быть уже новее кода виджета.
  if (tag.startsWith("0:")) return rinaApply(null, tag);
  rinaBusy = true;
  try {
    const r = await maid.api("GET", "/api/rina");
    if (!rinaObj(r) || !rinaObj(r.body)) throw new Error("набор Рины: пустой ответ");
    rinaApply(r.body, typeof r.tag === "string" && r.tag ? r.tag : tag);
    rinaFailAt = 0;
    return true;
  } catch {
    rinaFailAt = Date.now();
    return false;
  } finally {
    rinaBusy = false;
  }
}

// --- проиграть ---
/** Событие, если оно есть и включено; иначе null. */
const rinaOn = (id) => (RINA.events[id]?.on ? RINA.events[id] : null);
/** Картинка шага — взвешенный выбор по шансам. */
function rinaPickStep(st) {
  const pics = st?.pics ?? [];
  if (!pics.length) return undefined;
  let r = Math.random() * pics.reduce((a, p) => a + p.chance, 0);
  for (const p of pics) if ((r -= p.chance) < 0) return p.name;
  return pics[pics.length - 1].name;
}
/** Картинка первого шага события (включено оно или нет); незнакомое событие — undefined. */
const rinaPick = (id) => rinaPickStep(RINA.events[id]?.steps[0]);
/** Поза к облачку (bubble-событие или первый шаг react-события): выключено — undefined, облачко без своей позы. */
const rinaPose = (id) => (rinaOn(id) ? rinaPick(id) : undefined);
/** Поза облачка от события: выключено — false (облачко без позы, и поза по эмоции тоже не берётся). */
const rinaMood = (id) => (rinaOn(id) ? rinaPick(id) : false);
/** Бросок кубика события (фон, «вы закончили?»): выключено — никогда. */
const rinaRoll = (id) => { const e = rinaOn(id); return !!e && Math.random() < (e.chance ?? 1); };
/** Сколько мс держится шаг i события (по набору, включено оно или нет). */
const rinaStepMs = (id, i = 0) => Math.round((RINA.events[id]?.steps[i]?.sec ?? 0) * 1000);
/** Звук-файл события («file:oops» → «oops»), иначе «». */
const rinaFile = (id) => (RINA.events[id]?.sound?.startsWith("file:") ? RINA.events[id].sound.slice(5) : "");

// Основа (base_*): пока основа та же, картинка та же — выбирается заново, только когда основа сменилась (иначе при двух
// вариантах она моргала бы на каждом settle). «Думает» и «спит» выбираются в setState (widget.js) — каждый раз заново.
let baseEv = "", basePic = "";
// Реакция, сон и раздумья обходят basePick. При возвращении из них ожидание выбираем заново.
function leaveIdle() {
  if (baseEv === "base_idle") baseEv = "";
}
function basePick(id, fallback) {
  if (!RINA.events[id]) return fallback;
  if (id !== baseEv || !basePic) { baseEv = id; basePic = rinaPick(id) ?? fallback; }
  return basePic;
}

/** Проиграть react-событие: шаги цепочкой (каждый держится свои секунды), звук по набору: «auto» — звук позы (moodSound),
 *  «none» — тихо, «file:…» — файл в начале. Выключено — ничего (она остаётся в основе). Цепочку обрывает любая другая
 *  реакция или «думает»; stop() — своя проверка перед следующим шагом. pose — уже выбранная картинка первого шага (тычки:
 *  та же, что у облачка), file: false — файл уже сыгран. Возвращает картинку первого шага или null. */
function reactEv(id, { stop = null, pose = null, file = true } = {}) {
  const e = rinaOn(id);
  if (!e) return null;
  const quiet = e.sound !== "auto";
  // Файл вместо звука позы — окно тишины поз сдвигается, как раньше (play + moodSound).
  if (file && rinaFile(id)) { play(rinaFile(id)); moodSoundAt = Date.now(); }
  const run = (i, n) => {
    const ms = Math.round(e.steps[i].sec * 1000);
    if (i + 1 >= e.steps.length) return void react(n, ms, quiet);
    // Таймер цепочки ставится раньше таймера реакции (react) — при равной задержке срабатывает первым. Шаг «наш», если
    // после него никто не реагировал: moodUntil тот же (или уже обнулён концом шага) и она не думает.
    let until = 0;
    setTimeout(() => {
      const ours = moodUntil === until || (moodUntil === 0 && state !== "think" && Date.now() >= until - 50);
      if (ours && !stop?.()) run(i + 1, rinaPickStep(e.steps[i + 1]));
    }, ms);
    react(n, ms, quiet);
    until = moodUntil;
  };
  const first = pose ?? rinaPickStep(e.steps[0]);
  run(0, first);
  return first;
}
