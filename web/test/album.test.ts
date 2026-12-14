import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { ALBUM } from "../../server/src/album.ts";
import { ALBUM_CARDS, albumCount, albumIndex, albumStep } from "../src/album.ts";

// Альбом реакций (web/src/album.ts, screens/Album.tsx): у каждой карточки короткое имя и картинка, без подсказок.
// Имена — те же, что шлёт виджет и принимает сервер.

test("альбом: 52 карточки с именем и картинкой, без подсказок, список совпадает с сервером", () => {
  const ids = ALBUM_CARDS.map((c) => c.id);
  assert.equal(ids.length, 52);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids, ALBUM);
  assert.deepEqual(ids.slice(42), ["snooze", "polish", "clean-2", "clean-3", "clipboard-3", "deadpan-2", "fan-1", "flower-1", "flower-3", "idle-1"]);
  assert.equal(ALBUM_CARDS.find((c) => c.id === "clean")?.name, "Смахивает пыль");
  for (const c of ALBUM_CARDS) {
    assert.ok(c.name && c.name.length <= 16, `${c.id}: нет имени или оно длинное`);
    assert.deepEqual(Object.keys(c), ["id", "name"], `${c.id}: в карточке лишнее (подсказок быть не должно)`);
    assert.ok(existsSync(new URL(`../public/maid/${c.id}.webp`, import.meta.url)), `${c.id}: нет картинки`);
  }
});

test("альбом: счёт открытых — только известные карточки", () => {
  assert.equal(albumCount({}), 0);
  const seen = Object.fromEntries(ALBUM_CARDS.slice(0, 43).map((c) => [c.id, "2026-12-10"]));
  assert.equal(albumCount(seen), 43, "старые отметки сохраняются после пополнения альбома");
  assert.equal(albumCount({ ...seen, "idle-1": "2026-12-12" }), 44);
  assert.equal(albumCount({ tea: "2026-11-16T10:00:00.000Z", forget: "2026-11-16T10:00:00.000Z", dance: "x" }), 2);
});

test("альбом: при открытии — последняя реакция, при листании — все карточки по кругу, включая силуэты", () => {
  const seen = { tea: "2026-11-16", think: "2026-11-29", unknown: "2026-12-01" };
  assert.equal(albumIndex({}, ""), 0);
  assert.equal(albumIndex(seen, ""), 1);
  const picked = albumStep(1, 1);
  assert.equal(picked, "sleep");
  assert.equal(albumIndex({ ...seen, hello: "2026-12-14" }, picked), 2);
  assert.equal(albumStep(0, -1), ALBUM_CARDS.at(-1)!.id);
  assert.equal(albumStep(ALBUM_CARDS.length - 1, 1), "idle");
});
