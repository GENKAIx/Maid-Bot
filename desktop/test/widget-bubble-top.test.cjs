// Облачко у верха экрана (fitBubble из widget.js) на поддельном окне, без Electron и браузера.
// 15.11.2026: виджет подвинули к верху экрана — прозрачный верх окна разрешено уводить за край (main.js, widgetBounds),
// а с ним уходил и верх высокого облачка: текст обрезался. Облачко должно опускаться ровно на ушедшее и возвращаться,
// когда окно снова ниже.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const src = fs.readFileSync(path.join(__dirname, "..", "renderer", "widget.js"), "utf8");
const fn = (name) => src.match(new RegExp(String.raw`\nfunction ${name}\([^]*?\n\}\r?\n`))?.[0] ?? (check(false, `в widget.js нет ${name}`), "");
const m = [`${src.match(/\nconst BUBBLE_UP_GAP = .*/)?.[0] ?? ""}\n${src.match(/\nlet bubbleSideY = .*/)?.[0] ?? ""}\n${fn("placeBubble")}\n${fn("bubbleCramped")}\n${fn("fitBubble")}`];

// Облачко: низ закреплён (в окне на 340 px), высота 300; сдвиг --drop опускает его (как CSS translate),
// --room — потолок высоты (max-height): облачко укорачивается сверху.
const props = new Map();
const classes = new Set();
let base = 340, tall = 300;
// Ряд (#stage): bubble-side — облачко сбоку от панели (CSS .stage.bubble-side): верх на 8 px ниже верха панели, растёт вниз.
const stageCls = new Set(["stage"]);
const stage = { classList: { contains: (c) => stageCls.has(c), add: (c) => stageCls.add(c), remove: (c) => stageCls.delete(c), toggle: (c, on) => (on ? stageCls.add(c) : stageCls.delete(c)) } };
const high = () => { const room = parseFloat(props.get("--room")); return Math.min(tall, Number.isFinite(room) ? room : Infinity); };
const bubble = {
  // toggle, dataset — для #bubbleText: fitBubble ставит ему fxb (слова с характером, wordfx.js); здесь его нет
  classList: { contains: (c) => classes.has(c), toggle: () => {} },
  dataset: {}, get offsetHeight() { return high(); },
  style: { getPropertyValue: (k) => props.get(k) ?? "", setProperty: (k, v) => props.set(k, v), removeProperty: (k) => props.delete(k) },
  getBoundingClientRect: () => {
    if (stageCls.has("bubble-side")) { const top = (line ?? base + 70) + 8; return { top, bottom: top + high() }; }
    const bottom = base + (parseFloat(props.get("--drop")) || 0);
    return { bottom, top: bottom - high() };
  },
};
// Ряд горничной (#perch): всё, что ниже верха панели, срезано (style.css, .perch clip-path) — линия среза на 70 px ниже
// обычного низа облачка (его отступ снизу). В режиме «вниз» и без горничной среза нет (clip = "none").
let clip = "inset(-400px -400px 26px -400px)", line = null; // line — линия среза в окне; null — base + 70
const perch = { getBoundingClientRect: () => ({ bottom: (line ?? base + 70) + 26 }) };
const ctx = {
  $: (q) => (q === "#perch" ? perch : q === "#stage" ? stage : bubble), screenY: 500, screen: { availTop: 0 }, innerHeight: 760, Math, parseFloat, Number, Infinity,
  getComputedStyle: () => ({ clipPath: clip, marginBottom: "-26px" }),
};
vm.createContext(ctx);
const drop = () => parseFloat(props.get("--drop")) || 0;
const onScreenTop = () => ctx.screenY + bubble.getBoundingClientRect().top - ctx.screen.availTop;
try {
  vm.runInContext(`${m[0]}\nthis.placeBubble = placeBubble; this.fitBubble = fitBubble;`, ctx);
  tall = 240; // облачко, которому между верхом экрана и панелью места хватает
  ctx.fitBubble();
  check(drop() === 0, `окно посреди экрана — облачко сдвинуто: ${drop()}`);

  ctx.screenY = -120; // верх окна за краем экрана: верх облачка на −20
  ctx.fitBubble();
  check(onScreenTop() >= 0 && onScreenTop() <= 8, `облачко за верхом экрана: верх на ${onScreenTop()}`);
  ctx.fitBubble(); // повторная проверка не копит сдвиг
  check(onScreenTop() >= 0 && onScreenTop() <= 8, `сдвиг накопился: верх на ${onScreenTop()}`);

  ctx.screen.availTop = 40; // панель задач сверху
  ctx.fitBubble();
  check(onScreenTop() >= 0 && onScreenTop() <= 8, `облачко под верхней панелью задач: ${onScreenTop()}`);

  ctx.screen.availTop = 0;
  ctx.screenY = 500; // окно отпустили ниже — облачко на своём месте
  ctx.fitBubble();
  check(drop() === 0, `облачко не вернулось: ${drop()}`);

  // 16.11.2026: свёрнутый виджет внизу экрана, под карточкой выдвинуты «Планы на день» — облачко поднялось выше верха окна
  // (верх в окне на −120) и срезалось. Окно на экране целиком: облачко укорачивается (текст листается), верх — в окне.
  ctx.screenY = 300;
  tall = 300;
  base = 180; // низ облачка в окне: высота 300 — верх на −120
  ctx.fitBubble();
  const r = bubble.getBoundingClientRect();
  check(r.top >= 0 && r.top <= 8, `облачко за верхом окна: верх в окне на ${r.top}`);
  check(drop() === 0, `облачко сдвинулось вниз, а не укоротилось: ${drop()}`);
  base = 340; // планы спрятали — облачко снова во весь рост
  ctx.fitBubble();
  check(bubble.getBoundingClientRect().top === 40, `облачко не выросло обратно: верх на ${bubble.getBoundingClientRect().top}`);

  // 29.11.2026: развёрнутый виджет у верха экрана, длинная сводка (облачко 272 px). Над панелью — только голова горничной
  // (верх экрана в окне на 188, верх панели на 372): облачко опускалось на 162 px и уходило под срез ряда горничной — конец
  // текста и кнопки пропадали. Потом его укорачивали до полоски в 180 px между верхом экрана и панелью — сводка читалась
  // окошком в 5 строк из 11, а при «горничной слева» (облачко 124 px шириной) на втором шаге «Позже» текста не было совсем
  // (сверка 29.11.2026). Теперь облачко, которому в полоске тесно, встаёт сбоку от панели и растёт вниз — во весь рост.
  const cut = 372;
  const side = () => stageCls.has("bubble-side");
  const newSay = () => { stageCls.delete("bubble-side"); props.delete("--room"); ctx.placeBubble(); ctx.fitBubble(); ctx.fitBubble(); }; // как say()
  line = cut; base = 302; tall = 272;
  props.clear();
  ctx.screenY = -188;
  newSay();
  let q = bubble.getBoundingClientRect();
  check(side(), "высокое облачко у верха экрана не встало сбоку от панели");
  check(q.bottom - q.top === 272, `высокое облачко у верха экрана укорочено: ${q.bottom - q.top} из 272`);
  check(q.top >= cut && q.top <= cut + 12 && drop() === 0, `облачко сбоку: верх ${q.top} (верх панели ${cut}), сдвиг ${drop()}`);
  check(parseFloat(props.get("--room")) === 760 - q.top - 8, `потолок высоты сбоку — до низа окна: ${props.get("--room")}`);
  ctx.fitBubble(); // повторная проверка ничего не меняет
  check(side() && bubble.getBoundingClientRect().top === q.top, "облачко сбоку от панели дрожит");
  tall = 700; // выше окна — укорачивается до низа окна (текст листается)
  ctx.fitBubble();
  q = bubble.getBoundingClientRect();
  check(side() && q.bottom <= 760 - 8, `очень высокое облачко сбоку ушло за низ окна: ${q.bottom}`);

  // То же облачко сменило шаг и стало ниже (ряд «Позже» → поле времени): окно не двигали — остаётся сбоку, не прыгает к голове.
  tall = 140;
  ctx.placeBubble();
  ctx.fitBubble();
  check(side(), "облачко сменило шаг — и перепрыгнуло от панели к голове");

  // Новая короткая реплика там же: у головы, опускается сколько нужно и не укорачивается.
  newSay();
  q = bubble.getBoundingClientRect();
  check(!side(), "короткое облачко у верха экрана ушло от головы");
  check(q.bottom - q.top === 140, `короткое облачко у верха экрана укоротилось: ${q.bottom - q.top}`);
  check(onScreenTop() >= 0 && onScreenTop() <= 8 && q.bottom <= cut, `короткое облачко у верха экрана: верх ${onScreenTop()}, низ ${q.bottom}`);
  tall = 176; // ровно столько, сколько есть между верхом экрана (плюс 4 px) и панелью, — ещё у головы
  newSay();
  check(!side() && bubble.getBoundingClientRect().bottom <= cut, "облачко ровно в размер полоски — должно остаться у головы");
  tall = 181;
  newSay();
  check(side(), "облачко на 1 px выше полоски — должно встать сбоку");

  tall = 272; // длинное сбоку; окно отпустили на середину экрана — облачко возвращается к голове во весь рост (fitBubble сам)
  newSay();
  check(side(), "длинное облачко перед сдвигом окна — сбоку");
  ctx.screenY = 300;
  ctx.fitBubble();
  ctx.fitBubble();
  q = bubble.getBoundingClientRect();
  check(!side() && drop() === 0 && q.bottom - q.top === 272, `облачко не вернулось к голове после верха экрана: сбоку ${side()}, сдвиг ${drop()}, высота ${q.bottom - q.top}`);
  ctx.screenY = -188; // и обратно к верху — снова сбоку
  ctx.fitBubble();
  check(side(), "окно вернули к верху экрана — облачко не встало сбоку");

  stageCls.add("folded"); // свёрнутая карточка — как было (у самого верха её ведёт режим «вниз»)
  newSay();
  check(!side(), "свёрнутый вид: облачко сбоку от панели, которой нет");
  stageCls.delete("folded");
  ctx.screenY = 300;
  newSay();

  clip = "none"; // режим «вниз» и виджет без горничной: среза нет — облачко опускается на всё ушедшее, как раньше
  props.clear();
  ctx.screenY = -188;
  newSay();
  q = bubble.getBoundingClientRect();
  check(!side(), "виджет без горничной: облачко сбоку");
  check(onScreenTop() >= 0 && onScreenTop() <= 8 && q.bottom - q.top === 272, `без среза: верх ${onScreenTop()}, высота ${q.bottom - q.top}`);
  clip = "inset(-400px -400px 26px -400px)";

  tall = 272; // облачко сбоку спрятали — пометка с ряда снимается (срез ряда горничной возвращается на место)
  newSay();
  check(side(), "длинное облачко перед тем, как его спрятали, — сбоку");
  classes.add("hidden");
  ctx.fitBubble();
  check(!side(), "облачко спрятано, а ряд всё ещё помечен bubble-side");
  ctx.screenY = -300;
  ctx.fitBubble();
  check(drop() === 0 && !side(), "спрятанное облачко двигается");

  // Стили: сбоку от панели, срез переходит на фигурку; новая реплика выбирает место заново.
  const css = fs.readFileSync(path.join(__dirname, "..", "renderer", "style.css"), "utf8");
  check(/\n\.stage\.bubble-side \.bubble \{ position: absolute; top: calc\(100% - var\(--peek, 26px\) \+ 8px\); right: 340px; margin: 0; \}/.test(css), "стили: облачко сбоку от панели");
  check(/\n\.stage\.bubble-side \.perch \{ clip-path: none; \}/.test(css) && /\n\.stage\.bubble-side \.maid \{ clip-path: inset\(/.test(css), "стили: срез ряда переходит на фигурку");
  check(/\$\("#stage"\)\.classList\.remove\("bubble-side"\);[^\n]*\n  placeBubble\(\);\n  fitBubble\(\);\n  if \(tw\) runType/.test(src.replace(/\r\n/g, "\n")), "say: новая реплика выбирает место заново");
} catch (e) {
  check(false, `тест оборвался: ${e?.stack ?? e}`);
}
console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
