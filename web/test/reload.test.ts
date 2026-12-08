import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { reloader } from "../src/reload.ts";

// Перечитывание без мигания (web/src/reload.ts, 08.12.2026): после записи (строка ввода, виджет ПК, Telegram) экран перечитывает
// те же данные — прежние остаются до ответа, крутилки нет; другой период или день — крутилка. До правки «Обзор», «Деньги» и
// день Дневника обнуляли данные на каждое перечитывание: полная версия программы «промигивала» после записи из виджета.

const tick = () => new Promise((r) => setTimeout(r, 0));

test("reload: тот же период перечитан — данные не убираются, ответ тихо заменяет прежний", async () => {
  const load = reloader(0);
  const log: string[] = [];
  const steps = { blank: () => log.push("blank"), done: (d: string) => log.push(`done ${d}`), fail: (e: Error) => log.push(`fail ${e.message}`) };
  load("11-01|11-30", async () => "ноябрь", steps);
  await tick();
  assert.deepEqual(log, ["blank", "done ноябрь"], "первый показ — крутилка, потом данные");
  log.length = 0;
  load("11-01|11-30", async () => "ноябрь+запись", steps); // version + 1
  await tick();
  assert.deepEqual(log, ["done ноябрь+запись"], "перечитывание того же периода убрало данные — экран мигнёт крутилкой");
  log.length = 0;
  load("12-01|12-31", async () => "декабрь", steps);
  await tick();
  assert.deepEqual(log, ["blank", "done декабрь"], "другой период показал данные прошлого как свои");
  log.length = 0;
  load("12-01|12-31", async () => { throw new Error("нет связи"); }, steps);
  await tick();
  assert.deepEqual(log, [], "сбой перечитывания убрал данные (или сдался без повтора)");
  await tick(); await tick();
  assert.deepEqual(log, ["fail нет связи"], "повтор тоже не удался — ошибка дошла до экрана");
});

test("reload: перечитывание не удалось — один повтор, данные с новой записью всё же приходят", async () => {
  const load = reloader(0);
  const log: string[] = [];
  const steps = { blank: () => log.push("blank"), done: (d: string) => log.push(`done ${d}`), fail: (e: Error) => log.push(`fail ${e.message}`) };
  load("k", async () => "старое", steps);
  await tick();
  log.length = 0;
  let n = 0;
  load("k", async () => { if (n++ === 0) throw new Error("сервер 502"); return "с записью"; }, steps);
  await tick(); await tick(); await tick();
  assert.deepEqual(log, ["done с записью"], "сбой перечитывания оставил старые данные молча, без повтора");
  assert.equal(n, 2);
  log.length = 0;
  load("нов", async () => { throw new Error("нет"); }, steps);
  await tick(); await tick();
  assert.deepEqual(log, ["blank", "fail нет"], "первый показ без данных — ошибка сразу, без повтора");
});

test("reload: отменили до повтора — повтора нет", async () => {
  const load = reloader(0);
  let n = 0;
  load("k", async () => "x", { blank: () => {}, done: () => {} });
  await tick();
  const cancel = load("k", async () => { n++; throw new Error("x"); }, { blank: () => {}, done: () => {} });
  await tick();
  cancel();
  await tick(); await tick();
  assert.equal(n, 1);
});

test("reload: ответ на отменённый запрос не применяется", async () => {
  const load = reloader();
  const got: string[] = [];
  let first!: (v: string) => void;
  const cancel = load("a", () => new Promise<string>((r) => { first = r; }), { blank: () => {}, done: (d) => got.push(d) });
  cancel(); // version выросла ещё раз, пока ждали
  load("a", async () => "свежее", { blank: () => {}, done: (d) => got.push(d) });
  first("старое");
  await tick();
  assert.deepEqual(got, ["свежее"]);
});

test("reload: «Обзор», «Деньги» и день Дневника не обнуляют данные на перечитывание по version", () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "screens");
  for (const [file, data] of [["Stats.tsx", "setActivity"], ["Money.tsx", "setRows"], ["Diary.tsx", "setData"]]) {
    const src = fs.readFileSync(path.join(dir, file), "utf8");
    assert.match(src, /reloader\(\)/, `${file}: данные грузятся не через reloader`);
    // Обнулить можно только в blank (другой период или день), не первой строкой эффекта с version.
    const bare = src.split("\n").filter((l) => l.includes(`${data}(null)`) && !/blank:/.test(l));
    assert.deepEqual(bare, [], `${file}: ${data}(null) вне blank — экран мигнёт крутилкой после каждой записи`);
  }
});
