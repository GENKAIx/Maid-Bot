// Реплики горничной без повторов: у каждого случая (тычок, обида, дневная дремота…) много вариантов, часть — только утром,
// ночью, в хороший или плохой день. line(ключ) берёт случайную из подходящих сейчас, кроме недавних: недавние — ~60 %
// подходящих, помнятся между запусками (localStorage «maid.lines»), так что одна фраза не звучит дважды подряд и редко
// повторяется скоро. В тексте {имя} подставляется из vars: line("eveningLeft", { n: "2 задачи" }) → «…ещё 2 задачи…».
// Пометки варианта: h — часы [с, до) (ночь через полночь: [22, 5]), day — "good" / "bad" (dayMood из fun.js), m — эмоция.
// Наборы фраз — в rina-default.js (RINA_DEFAULT.phrases, «как в коде»); правятся в админке («Редактор Рины» → «Фразы»),
// опубликованный набор приходит с сервера (rinaset.js). LINES — это RINA.phrases: тот же объект, новый набор переписывает его.
const LINES = RINA.phrases;

const LINES_KEY = "maid.lines";
let linesRecent = {};
try { linesRecent = JSON.parse(localStorage.getItem(LINES_KEY) ?? "{}") ?? {}; } catch { linesRecent = {}; }

function lineFits(v, hour) {
  if (v.h) {
    const [a, b] = v.h;
    if (a < b ? hour < a || hour >= b : hour < a && hour >= b) return false;
  }
  if (v.day && (typeof dayMood === "undefined" || dayMood !== v.day)) return false;
  return true;
}
// Обращение из «Персонализации → О вас» (20.11.2026): сервер шлёт в /api/today слово call — «хозяин», «хозяйка» или имя;
// widget.js ставит его setLineCall на каждом опросе. В репликах «хозяин» (только слово целиком, как обращение; «хозяина» и
// другие падежи не трогаем) заменяется им, заглавная остаётся заглавной — как callAs на сервере (server/src/you.ts).
let lineCall = "хозяин";
function setLineCall(word) {
  lineCall = typeof word === "string" && word.trim() ? word.trim() : "хозяин";
}
function lineCallIn(text) {
  if (lineCall === "хозяин") return text;
  return text.replace(/(^|[^А-Яа-яЁё])([Хх])озяин(?![А-Яа-яЁё])/g, (_, pre, h) => pre + (h === "Х" ? lineCall[0].toUpperCase() + lineCall.slice(1) : lineCall));
}
// В памяти храним шаблоны, а не названия личных дел.
function chooseLine(key) {
  const all = LINES[key] ?? [];
  const hour = new Date().getHours();
  const fit = all.filter((v) => lineFits(v, hour));
  const pool = fit.length ? fit : all;
  if (!pool.length) return { t: "", m: "neutral" };
  const recent = linesRecent[key] ?? [];
  const keep = Math.min(pool.length - 1, Math.ceil(pool.length * 0.6));
  const fresh = pool.filter((v) => !recent.slice(-keep).includes(v.t));
  const from = fresh.length ? fresh : pool;
  const v = from[Math.floor(Math.random() * from.length)];
  linesRecent[key] = [...recent.filter((t) => t !== v.t), v.t].slice(-Math.max(1, all.length - 1));
  try { localStorage.setItem(LINES_KEY, JSON.stringify(linesRecent)); } catch {}
  return v;
}
// Вариант целиком ({ t, m }) — для тычков, где нужна и эмоция.
function lineItem(key, vars = {}) {
  const v = chooseLine(key);
  if (!v.t) return v;
  // Реплика со словами с характером («[крик]…[/]», wordfx.js) получает невидимый знак в начале: по нему say() понимает, что
  // пометки в тексте — свои, и разбирает их. Квадратные скобки в подставленных значениях пометкой стать не должны.
  const own = /\[\/\]/.test(v.t) ? WORDFX_OWN : "";
  return { m: v.m ?? "neutral", t: own + lineCallIn(v.t).replace(/\{(\w+)\}/g, (_, k) => (own ? String(vars[k] ?? "").replace(/[\[\]]/g, "") : vars[k] ?? "")) };
}
function line(key, vars) {
  return lineItem(key, vars).t;
}

// Подстановки в напоминаниях — буквальный текст. Если в названии свои скобки, сохраняем их
// и снимаем эффект с шаблона ДО подстановки. Название не становится разметкой Рины.
function softLine(key, title, time, taskMark = null) {
  const template = lineCallIn(chooseLine(key).t);
  if (taskMark) {
    // Позицию берём из шаблона, даже если то же слово встречается во вступлении.
    const plain = wordfxStrip(template);
    taskMark.start = plain.indexOf("{title}");
    return plain.replaceAll("{title}", () => title).replaceAll(WORDFX_OWN, "");
  }
  const marked = template.includes("[/]") && !/[\[\]<>]/.test(title) && !(template.includes("{title}") && /[\r\n]/.test(title));
  const body = (marked ? template : wordfxStrip(template)).replace(/\{(title|time)\}/g,
    (_, k) => k === "time" ? time : title).replaceAll(WORDFX_OWN, "");
  return marked ? WORDFX_OWN + body : body;
}

// Короткий ответ только на явный щелчок. Вторая реплика без кнопок, звука и новой записи.
function softReaction(answer) {
  if (answer.serious) return;
  const thanks = /спасиб|благодар/i.test(answer.text);
  if (Math.random() >= (thanks ? 2 / 3 : 1 / 3)) return;
  return lineItem(thanks ? "softThanks" : "softReply");
}
