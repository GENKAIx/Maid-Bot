import assert from "node:assert/strict";
import { test } from "node:test";
import { FW_REACH, FW_SHOTS, FW_TOTAL, fwAim, fwBloom, fwComet, fwOrigin, salute } from "../src/fireworks.ts";

// Салют на сайте (fireworks.ts, 05.12.2026): математика частиц без DOM.

test("откуда салют: середина элемента; нет его, пустой или вне окна — середина экрана", () => {
  assert.deepEqual(fwOrigin({ left: 100, top: 200, width: 40, height: 20 }, 1000, 800), { x: 120, y: 210 });
  assert.deepEqual(fwOrigin(null, 1000, 800), { x: 500, y: 400 });
  assert.deepEqual(fwOrigin({ left: 0, top: 0, width: 0, height: 0 }, 1000, 800), { x: 500, y: 400 });
  assert.deepEqual(fwOrigin({ left: 100, top: -300, width: 40, height: 20 }, 1000, 800), { x: 500, y: 400 });
});

test("точка залпа — над источником и не ближе FW_REACH к краям; узкое окно — по центру", () => {
  assert.deepEqual(fwAim({ x: 500, y: 500 }, 1000, 800), { x: 500, y: 360 });
  assert.deepEqual(fwAim({ x: 10, y: 50 }, 1000, 800), { x: FW_REACH, y: FW_REACH });
  assert.deepEqual(fwAim({ x: 990, y: 790 }, 1000, 800, 50, 50), { x: 1000 - FW_REACH, y: 700 });
  assert.equal(fwAim({ x: 10, y: 400 }, 150, 800).x, 75);
});

test("«цветок»: n искр ровным кругом, разлёт в пределах 0,7…1,1 радиуса", () => {
  const b = fwBloom(8, 80, () => 0);
  assert.equal(b.length, 8);
  for (const [i, p] of b.entries()) {
    assert.ok(Math.abs(p.a - (i / 8) * Math.PI * 2) < 1e-9);
    assert.ok(Math.abs(Math.hypot(p.dx, p.dy) - 56) < 1e-9);
  }
  for (const p of fwBloom(30, 80)) {
    const d = Math.hypot(p.dx, p.dy);
    assert.ok(d >= 56 - 1e-9 && d <= 88 + 1e-9);
    assert.ok(p.k >= 0.7 && p.k <= 1.3);
  }
});

test("комета: из источника по дуге в точку залпа", () => {
  const k = fwComet({ x: 100, y: 500 }, { x: 300, y: 100 }, 20);
  assert.deepEqual(k[0], { dx: 0, dy: 0, at: 0 });
  assert.deepEqual(k[1], { dx: 60, dy: -180, at: 0.35 });
  assert.deepEqual(k[2], { dx: 200, dy: -400, at: 1 });
});

test("залпы укладываются в общий срок; без DOM салют ничего не делает", () => {
  assert.ok(FW_SHOTS.every(([at]) => at + 1200 <= FW_TOTAL));
  assert.doesNotThrow(() => salute(null));
});
