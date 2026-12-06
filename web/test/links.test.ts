import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { oldPath, whereAmI } from "../src/nav.ts";

// Ссылки на экраны сайта (29.11.2026, «Обзор» без вкладок в шапке): сайт (navigate, href), виджет на ПК (карточка записи
// в облачке → раздел, desktop/renderer/widget.js sectionOf) и сервер (ссылки в сообщениях бота) ведут на нынешние адреса,
// а не на прежние из oldPath — иначе каждый щелчок проходит через перенаправление.

const root = new URL("../../", import.meta.url);
// Переводы строк — к одному виду: на Windows git (core.autocrlf) кладёт файлы с CRLF, а конец функции ищется по «\n}\n».
const read = (p: string) => readFileSync(new URL(p, root), "utf8").replace(/\r\n/g, "\n");
const files = (dir: string, ext: RegExp): string[] => readdirSync(new URL(dir, root), { withFileTypes: true })
  .flatMap((d) => d.isDirectory() ? files(`${dir}${d.name}/`, ext) : ext.test(d.name) ? [`${dir}${d.name}`] : []);
/** Адрес экрана без подстановок `${…}` и хвоста; служебные (API, админка, файлы, webhook) — мимо. */
const screenPath = (raw: string) => {
  const p = raw.split("${")[0].replace(/[?#].*$/, "");
  return /^\/(api|admin|desktop|webhook|maid|assets)(\/|$)|\.[a-z0-9]+$/i.test(p) ? null : p;
};

function links(): { where: string; path: string }[] {
  const out: { where: string; path: string }[] = [];
  for (const f of files("web/src/", /\.tsx?$/)) {
    for (const m of read(f).matchAll(/\bnavigate\(\s*["`](\/[^"`]*)["`]/g)) out.push({ where: f, path: m[1] });
    for (const m of read(f).matchAll(/\bhref="(\/[^"]*)"/g)) out.push({ where: f, path: m[1] });
  }
  for (const f of files("server/src/", /\.ts$/)) for (const m of read(f).matchAll(/publicUrl\}?(\/[a-z][^"`\s]*)/g)) out.push({ where: f, path: m[1] });
  const widget = read("desktop/renderer/widget.js");
  const from = widget.indexOf("function sectionOf("), to = widget.indexOf("\n}\n", from);
  assert.ok(from >= 0 && to > from, "в widget.js не нашлась функция sectionOf целиком");
  const sec = widget.slice(from, to);
  for (const m of sec.matchAll(/["`](\/[^"`]*)["`]/g)) out.push({ where: "desktop/renderer/widget.js sectionOf", path: m[1] });
  return out.flatMap((l) => { const p = screenPath(l.path); return p === null ? [] : [{ ...l, path: p }]; });
}

test("ссылки сайта, виджета и бота — на нынешние адреса экранов", () => {
  const all = links();
  assert.ok(all.length >= 20, `нашлось мало ссылок: ${all.length}`);
  for (const { where, path } of all) {
    assert.equal(oldPath(path), null, `${where}: ${path} — прежний адрес, сейчас ${oldPath(path)}`);
    const seg = path.split("/")[1] ?? "";
    if (seg === "search" || seg === "catalog") continue;
    assert.ok(path === "/" || path === "" || whereAmI(path, true).tab !== "today", `${where}: ${path} — незнакомый адрес (откроется «Сегодня»)`);
  }
});

test("виджет: карточка денег — «Обзор → Деньги», здоровья — «Дневник → Здоровье»", () => {
  const widget = read("desktop/renderer/widget.js");
  assert.match(widget, /money: "\/stats\/money"/);
  assert.match(widget, /\? "\/health" : `\/diary\//);
  assert.deepEqual(whereAmI("/stats/money", true), { hub: "stats", tab: "stats/money" });
  assert.deepEqual(whereAmI("/health", true), { hub: "diary", tab: "health" });
});
