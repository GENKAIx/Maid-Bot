// Появление рядом с главным окном (К-03, вынесено из widget.js как есть): main.js просит спрятаться (beside-hide) и
// присылает beside-in — панель выезжает из-за края главного окна, горничная поднимается (besideEnter). Грузится перед widget.js.

// --- появление рядом с главным окном ---
// Щелчок по значку программы в главном окне (main.js placeBeside; вариант 2 владельца, 30.11.2026). main сначала просит спрятать
// содержимое (beside-hide): виден — гаснет за 120 мс, окно ещё не показано — сразу; ответ beside-hidden. Окно встаёт на место
// спрятанным, и main шлёт beside-in { from, edge }: панель (свёрнутый — карточка) выезжает из-за края главного окна (edge — его x
// в окне виджета, from — с какой стороны панели он), срезанная по этому краю, будто лежала за окном; следом снизу из-за панели
// целиком поднимается горничная — тот же подскок, что при разворачивании, и мягко садится; облачко, значки оповещений и
// «Планы на день» проявляются к посадке. Всего ~0,73 с, только transform, clip-path и прозрачность.
// «Эффекты: тихо» или «меньше движения» — просто проявление за 180 мс.
let besideRun = null; // остановить идущий выезд
/** Выезд из-за края: tx0 — начальный сдвиг (панель целиком за краем), cut(tx) — срез панели при сдвиге tx (в её координатах),
 *  чтобы ни в один миг она не заходила за край; по другим сторонам срез с запасом 40 px под тень. left/right — панель на месте. */
function besideSlide(from, edge, left, right) {
  const tx0 = from === "left" ? edge - right : edge - left;
  const cut = (tx) => (from === "left" ? `inset(-40px -40px -40px ${edge - left - tx}px)` : `inset(-40px ${right + tx - edge}px -40px -40px)`);
  return { tx0, cut };
}
maid.on("beside-hide", () => {
  const st = $("#stage");
  // Щёлкнули снова посреди выезда (двойной щелчок): сначала спрятать, потом остановить выезд, — иначе в этот кадр панель, Рина
  // и облачко встали бы на место целиком. Гаснуть тогда нечему — без угасания.
  const seen = !besideRun && !document.hidden && !st.classList.contains("beside-hide");
  st.classList.add("beside-hide");
  besideRun?.();
  let told = false;
  const tell = () => { if (!told) { told = true; maid.besideHidden(); } };
  // Ответ — когда пустой кадр уже на экране (два кадра; окно без отрисовки — через 100 мс): и без угасания, чтобы окно не встало
  // на новое место (не показалось, не развернулось) с прежним кадром.
  const after = () => {
    requestAnimationFrame(() => requestAnimationFrame(tell));
    setTimeout(tell, 100);
  };
  if (!seen) return void after();
  st.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: "ease-in" }).onfinish = after;
});
maid.on("beside-in", besideEnter);
function besideEnter(o) {
  besideRun?.();
  folding?.();
  const st = $("#stage");
  const anims = [];
  const run = (el, kf, opt) => {
    const a = el.animate(kf, opt);
    anims.push(a);
    return a;
  };
  const stop = () => {
    anims.forEach((a) => a.cancel());
    if (besideRun === stop) besideRun = null;
  };
  besideRun = stop;
  if (cfg.fx === "quiet" || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    run(st, [{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
    st.classList.remove("beside-hide");
    return void setTimeout(() => besideRun === stop && stop(), 400);
  }
  // мс: панель выезжает; горничная — следом, пока панель ещё доезжает (её кривая почти вся проходит за первые 160 мс — позже
  // был бы провал, когда ничего не движется); облачко и значки — за FADE мс, начиная чуть до посадки (последние px подскока).
  const SLIDE = 380, RISE_AT = 170, RISE = 480, FADE = 140, FADE_EARLY = 60;
  const panel = collapsed ? $("#mini") : $("#w");
  const r = panel.getBoundingClientRect();
  const s = besideSlide(o?.from === "right" ? "right" : "left", Number(o?.edge) || 0, r.left, r.right);
  run(panel, [{ transform: `translateX(${s.tx0}px)`, clipPath: s.cut(s.tx0) }, { transform: "none", clipPath: s.cut(0) }],
    { duration: SLIDE, easing: "cubic-bezier(.2, .8, .2, 1)" });
  const maidEl = $("#maid");
  let landed = SLIDE;
  if (maidEl.offsetParent) {
    // Горничная начинает целиком за верхом панели (карточки) и поднимается: срез идёт по той же линии, где её низ прячется на месте.
    const m = maidEl.getBoundingClientRect();
    const hid = Math.max(0, m.bottom - r.top);
    const dy = Math.ceil(m.height - hid) + 2;
    const at = (ty, more = "") => ({ transform: `translateY(${ty}px)${more}`, clipPath: `inset(-400px -400px ${Math.max(0, hid + ty)}px -400px)` });
    maidEl.style.transformOrigin = "50% 100%";
    run(maidEl, [
      { ...at(dy), offset: 0, easing: "cubic-bezier(.2, .75, .35, 1)" },
      { ...at(-12, " scale(.98, 1.03)"), offset: 0.62, easing: "cubic-bezier(.45, 0, .35, 1)" },
      { ...at(0), offset: 1 },
    ], { duration: RISE, delay: RISE_AT, fill: "backwards" });
    landed = RISE_AT + RISE;
  }
  // Облачко и остальное над панелью — после посадки (от прозрачного к своему обычному виду); всё вместе ~0,73 с.
  const fadeAt = Math.max(SLIDE, landed - FADE_EARLY);
  for (const el of [$("#bubble"), $("#inbox"), $("#courses"), $("#planClock")]) run(el, [{ opacity: 0, offset: 0 }], { duration: FADE, delay: fadeAt, fill: "backwards" });
  st.classList.remove("beside-hide"); // в том же кадре, что начался выезд: на месте виджет не мелькает
  setTimeout(() => besideRun === stop && stop(), fadeAt + FADE + 100); // всё доехало и проявилось — выезд кончился
}

