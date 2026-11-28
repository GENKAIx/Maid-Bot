// Тень карточки и панели не должна срезаться краем окна (style.css) — без Electron и браузера.
// 29.11.2026, жалоба владельца: справа от свёрнутой карточки была видна прямая вертикальная линия вместо плавного спада.
// Окно виджета прозрачное, от карточки до его правого края всего 8 px, а тень «0 10px 30px» расходилась в стороны на 30 px:
// у края окна от неё оставалось ~10 % — её и срезало ровной линией. Здесь для каждого слоя тени считается, сколько её
// остаётся на краю окна сбоку: сигма размытия = blur / 2, до края = отступ + (−spread) − |сдвиг по x|,
// доля = прозрачность × (1 − Ф(расстояние / сигма)). Больше 2 % — видно глазом на светлых обоях.
const fs = require("fs");
const path = require("path");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const css = fs.readFileSync(path.join(__dirname, "..", "renderer", "style.css"), "utf8");

const LIMIT = 0.02;
// Ф — функция нормального распределения (приближение Абрамовица — Стигана, точность 1e-7).
const phi = (z) => {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804 * Math.exp(-z * z / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
};
// Слои одной записи box-shadow: запятые внутри rgba() слои не делят.
const layers = (value) => value.split(/,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean).map((raw) => {
  const inset = /\binset\b/.test(raw);
  const color = raw.match(/rgba?\([^)]*\)|color-mix\(.*\)|#[0-9a-f]{3,8}/i)?.[0] ?? "";
  const nums = raw.replace(color, "").replace("inset", "").trim().split(/\s+/).map((v) => parseFloat(v));
  const [x = 0, y = 0, blur = 0, spread = 0] = nums;
  const a = color.match(/rgba\([^)]*,\s*([\d.]+)\s*\)/);
  return { raw, inset, x, y, blur, spread, alpha: a ? Number(a[1]) : 1, black: /rgba\(\s*0\s*,\s*0\s*,\s*0\s*,/.test(color) };
});
// Доля слоя тени на краю окна, до которого от края блока gap пикселей.
const atEdge = (l, gap) => {
  const dist = gap - l.spread - Math.abs(l.x);
  if (l.blur === 0) return dist > 0 ? 0 : l.alpha;
  return l.alpha * (1 - phi(dist / (l.blur / 2)));
};
// То же у нижнего края окна: сдвиг тени вниз (y) приближает её к краю.
const atBottom = (l, gap) => {
  const dist = gap - l.spread - l.y;
  if (l.blur === 0) return dist > 0 ? 0 : l.alpha;
  return l.alpha * (1 - phi(dist / (l.blur / 2)));
};
// Все правила с точно таким селектором (их тела подряд).
const rule = (sel) => {
  const out = [];
  for (let at = css.indexOf(`\n${sel} {`); at >= 0; at = css.indexOf(`\n${sel} {`, at + 1)) {
    const open = css.indexOf("{", at);
    out.push(css.slice(open + 1, css.indexOf("}", open)));
  }
  return out.length ? out.join("\n") : null;
};
const shadowOf = (body) => body?.match(/box-shadow:\s*([^;]+);/)?.[1] ?? null;

// Отступ блока от правого края окна.
const sideGap = (sel) => {
  const m = rule(sel)?.match(/margin:\s*0\s+(\d+)px\s+\d+px\s*;/);
  return m ? Number(m[1]) : null;
};
const gapW = sideGap(".w"), gapMini = sideGap(".mini");
// Отступ панели от нижнего края окна (третье число margin). У свёрнутой карточки под ней запас 30–76 px (.stage.folded::after).
const lowW = Number(rule(".w")?.match(/margin:\s*0\s+\d+px\s+(\d+)px\s*;/)?.[1] ?? NaN);
check(Number.isFinite(lowW), "у .w не нашёлся нижний отступ (margin: 0 Npx Npx)");
check(gapW !== null, "у .w не нашёлся боковой отступ (margin: 0 Npx Npx)");
check(gapMini !== null, "у .mini не нашёлся боковой отступ (margin: 0 Npx Npx)");
const drawerRight = rule(".stage.folded .plan-clock")?.match(/right:\s*(\d+)px/);
check(drawerRight, "у выдвижных «Планов» свёрнутого вида не нашёлся right");
const gapClock = drawerRight ? Number(drawerRight[1]) : null;

const audit = (name, value, gap, only = () => true, low = null) => {
  check(value, `${name}: нет box-shadow`);
  if (!value || gap === null) return;
  for (const l of layers(value)) {
    if (l.inset || !only(l)) continue;
    const share = atEdge(l, gap);
    check(share <= LIMIT, `${name}: слой «${l.raw}» у края окна (${gap} px) ещё ${(share * 100).toFixed(1)} % — срежется линией`);
    if (low === null) continue;
    const down = atBottom(l, low);
    check(down <= LIMIT, `${name}: слой «${l.raw}» у нижнего края окна (${low} px) ещё ${(down * 100).toFixed(1)} % — срежется линией`);
  }
};

audit("свёрнутая карточка .mini", shadowOf(rule(".mini")), gapMini);
// Сверка 29.11.2026: под развёрнутой панелью до низа окна те же 8 px — тень «0 14px 22px -14px» обрывалась там с ~12 %.
audit("панель .w", shadowOf(rule(".w")), gapW, () => true, lowW);
audit("«Планы» .plan-clock", shadowOf(rule(".plan-clock")), gapClock);
// Свечение «идёт сейчас» на свёрнутой карточке на время анимации заменяет её тень.
audit("свечение liveGlowMini", css.match(/@keyframes liveGlowMini\s*\{\s*50%\s*\{\s*box-shadow:\s*([^;]+);/)?.[1] ?? null, gapMini);
// Салют и иней добавляют панели своё свечение, но её обычная (чёрная) тень в них должна быть той же, не срезанной.
// И цветное свечение салюта (было 0 0 34px — срезалось справа и снизу): наружу — не шире запаса окна, остальное — внутрь (inset).
audit("панель в салюте .w.hp-lit", shadowOf(rule(".w.hp-lit")), gapW, () => true, lowW);
audit("панель в золотом салюте .w.hp-goldw", shadowOf(rule(".w.hp-goldw")), gapW, () => true, lowW);
audit("панель в инее .w.wx-frost", shadowOf(rule(".w.wx-frost")), gapW, () => true, lowW);
for (const sel of [".w.hp-lit", ".w.hp-goldw"]) check(layers(shadowOf(rule(sel)) ?? "").some((l) => l.inset && !l.black), `${sel}: свечения внутрь панели (inset) нет`);

// Сам расчёт: прежняя тень «0 10px 30px .35» в 8 px от края давала ~10 %.
const oldLow = atBottom(layers("0 14px 22px -14px rgba(0, 0, 0, .5)")[0], 8);
check(oldLow > 0.11 && oldLow < 0.13, `расчёт: прежняя тень панели внизу должна давать ~12 %, вышло ${(oldLow * 100).toFixed(1)} %`);
const old = atEdge(layers("0 10px 30px rgba(0, 0, 0, .35)")[0], 8);
check(old > 0.09 && old < 0.12, `расчёт: прежняя тень должна давать ~10 %, вышло ${(old * 100).toFixed(1)} %`);

console.log(bad ? `widget-shadow-edge: ${bad} из ${n} не прошло` : `widget-shadow-edge: ${n} проверок, всё в порядке`);
process.exit(bad ? 1 : 0);
