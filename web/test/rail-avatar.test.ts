import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Пачка 7 ревью (С-08): аватарка Рины 44 px в боковой панели — неподвижный первый кадр idle (несколько КБ), а не анимация 290 КБ.

test("аватарка в панели: неподвижная картинка WebP, маленькая, первый кадр idle", () => {
  const still = readFileSync(new URL("../public/maid/idle-still.webp", import.meta.url));
  assert.equal(still.subarray(0, 4).toString("latin1"), "RIFF");
  assert.equal(still.subarray(8, 12).toString("latin1"), "WEBP");
  assert.ok(!still.includes(Buffer.from("ANIM")), "не анимация");
  assert.ok(still.length < 20_000, `${still.length} байт`);
  const anim = readFileSync(new URL("../public/maid/idle.webp", import.meta.url));
  assert.ok(still.length * 20 < anim.length);
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /className="rail-me" src="\/maid\/idle-still\.webp"/);
  assert.doesNotMatch(app, /className="rail-me" src="\/maid\/idle\.webp"/);
});
