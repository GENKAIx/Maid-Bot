// Салют на сайте (05.12.2026, решение владельца: «🏁 Завершить» привычку вручную). Перенос салюта виджета
// (desktop/renderer/habitparty.js hpSaluteFrom, hpSalvo, hpBloom, hpComet): от кнопки взлетают кометы, над ней — три залпа
// «цветком», искры провисают и гаснут. Слой position: fixed поверх всего (--z-overlay), сквозь него щёлкается, за ~2,4 с
// всё убирается само. Цвета — токены сайта (зелёный «сделано», фиолетовый, золото). «Меньше движения» — без салюта.
// Математика частиц — чистые функции ниже (тесты web/test/fireworks.test.ts без DOM).

export type Pt = { x: number; y: number };
type Rand = () => number;

/** Искры не подходят к краю окна ближе этого (разлёт залпа ~90 px). */
export const FW_REACH = 96;
/** Сколько длится салют целиком, мс: кометы, три залпа, гаснущие искры. */
export const FW_TOTAL = 2400;
/** Когда рвутся залпы (мс от начала) и куда сдвинуты от главной точки: [мс, dx, dy]. */
export const FW_SHOTS: [number, number, number][] = [[620, 0, 0], [900, 70, -22], [1160, -64, 16]];

/** Откуда салют: середина элемента; нет элемента или он вне окна — середина экрана. */
export function fwOrigin(rect: { left: number; top: number; width: number; height: number } | null, vw: number, vh: number): Pt {
  if (!rect || (!rect.width && !rect.height)) return { x: vw / 2, y: vh / 2 };
  const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
  if (x < 0 || y < 0 || x > vw || y > vh) return { x: vw / 2, y: vh / 2 };
  return { x, y };
}

/** Точка залпа: над источником на 140 px, не ближе FW_REACH к краям окна (на узком окне — по центру). */
export function fwAim(from: Pt, vw: number, vh: number, dx = 0, dy = 0): Pt {
  const clamp = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
  return { x: clamp(from.x + dx, FW_REACH, vw - FW_REACH), y: clamp(from.y - 140 + dy, FW_REACH, vh - FW_REACH) };
}

/** Искры «цветка»: n точек ровным кругом (с дрожью), каждая улетает на r·(0,7…1,1). */
export function fwBloom(n: number, r: number, rand: Rand = Math.random): { a: number; dx: number; dy: number; k: number }[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + rand() * 0.3;
    const d = r * (0.7 + rand() * 0.4);
    return { a, dx: Math.cos(a) * d, dy: Math.sin(a) * d, k: 0.7 + rand() * 0.6 };
  });
}

/** Ключевые кадры кометы: от источника по дуге (bend — сдвиг вбок в середине пути) к точке залпа. */
export function fwComet(from: Pt, to: Pt, bend: number): { dx: number; dy: number; at: number }[] {
  const dx = to.x - from.x, dy = to.y - from.y;
  return [{ dx: 0, dy: 0, at: 0 }, { dx: dx * 0.2 + bend, dy: dy * 0.45, at: 0.35 }, { dx, dy, at: 1 }];
}

const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const move = (dx: number, dy: number, s: number, rot = "") => `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px))${rot} scale(${s})`;

/** Салют от элемента (кнопка «Завершить») или из середины экрана. «Меньше движения» и нет DOM — ничего. */
export function salute(anchor?: Element | null): void {
  if (typeof document === "undefined" || !document.body || still()) return;
  const vw = innerWidth, vh = innerHeight;
  const from = fwOrigin(anchor?.isConnected ? anchor.getBoundingClientRect() : null, vw, vh);
  const css = getComputedStyle(document.documentElement);
  const tok = (name: string, alt: string) => css.getPropertyValue(name).trim() || alt;
  const green = tok("--habit-done", "#2fa86e"), accent = tok("--accent", "#6b3fd4"), gold = tok("--habit-gold", "#a87a00"), orange = tok("--orange", "#e98a2e");
  const sets = [[green, accent, gold], [accent, orange, green], [gold, green, accent]];

  const layer = document.createElement("div");
  layer.className = "fw-layer";
  layer.setAttribute("aria-hidden", "true");
  document.body.append(layer);
  const dot = (cls: string, p: Pt, color: string) => {
    const e = document.createElement("i");
    e.className = cls;
    Object.assign(e.style, { left: `${p.x}px`, top: `${p.y}px`, background: color });
    layer.append(e);
    return e;
  };
  const gone = (e: HTMLElement, a: Animation) => { a.onfinish = () => e.remove(); };

  // Кометы: шесть от источника к главной точке залпа.
  const to = fwAim(from, vw, vh);
  for (let i = 0; i < 6; i++) {
    const c = sets[0][i % 3];
    const e = dot("fw-comet", from, c);
    e.style.boxShadow = `0 0 9px 2px ${c}`;
    const k = fwComet(from, to, (Math.random() - 0.5) * 110);
    gone(e, e.animate([
      { transform: move(0, 0, 0.4), opacity: 0 },
      { transform: move(k[1].dx, k[1].dy, 1.2), opacity: 1, offset: k[1].at },
      { transform: move(k[2].dx, k[2].dy, 0.6), opacity: 1 },
    ], { duration: 520 + Math.random() * 120, delay: i * 45, easing: "cubic-bezier(.5, 0, .6, 1)", fill: "both" }));
  }
  // Три залпа: вспышка и два «цветка» — круглые искры и короткие штрихи.
  FW_SHOTS.forEach(([at, dx, dy], s) => window.setTimeout(() => {
    if (!layer.isConnected) return;
    const p = fwAim(from, vw, vh, dx, dy);
    const orb = dot("fw-orb", p, "transparent");
    orb.style.background = `radial-gradient(circle, ${sets[s][2]}, transparent 70%)`;
    gone(orb, orb.animate([{ transform: move(0, 0, 0.3), opacity: 0.9 }, { transform: move(0, 0, 3.4), opacity: 0 }], { duration: 500, easing: "ease-out", fill: "forwards" }));
    const burst = (n: number, r: number, size: number, life: number, drop: number, streak: boolean, cols: string[]) => {
      fwBloom(n, r).forEach((b, i) => {
        const c = cols[i % cols.length], sz = size * b.k;
        const e = dot("fw-spark", p, c);
        Object.assign(e.style, { width: `${streak ? sz * 0.45 : sz}px`, height: `${streak ? sz * 2.6 : sz}px`, borderRadius: `${sz}px`, boxShadow: `0 0 ${sz * 1.6}px ${sz * 0.3}px ${c}` });
        const rot = streak ? ` rotate(${(b.a + Math.PI / 2).toFixed(2)}rad)` : "";
        gone(e, e.animate([
          { transform: move(0, 0, 0.3, rot), opacity: 1, easing: "cubic-bezier(.1, .8, .3, 1)" },
          { transform: move(b.dx * 0.92, b.dy * 0.92, 1, rot), opacity: 1, offset: 0.45, easing: "ease-in" },
          { transform: move(b.dx, b.dy + drop, 0.2, rot), opacity: 0 },
        ], { duration: life * (0.8 + Math.random() * 0.4), fill: "forwards" }));
      });
    };
    burst(22, 82, 5.5, 1000, 26, false, sets[s]);
    burst(10, 46, 5, 700, 8, true, [gold, sets[s][0]]);
  }, at));
  // Страховка: слой уходит целиком, даже если какая-то анимация не дошла до конца (вкладку свернули).
  window.setTimeout(() => layer.remove(), FW_TOTAL + 400);
}
