import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RinaSaver } from "../src/rinaSaver.ts";

// Автосохранение черновика Рины (rinaSaver.ts): уход из раздела не теряет правку и не ловит ложный 409,
// «Опубликовать»/«Вернуть» запирают правку на время запроса. Сервер подменён: rev, как в server/src/rina.ts, — 409 на чужой.

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Ctl = { release: () => void };

function server(rev = 3) {
  const s = { rev, body: "v0" as unknown, puts: [] as { body: unknown; rev: number }[], hold: null as null | Promise<void> };
  const put = async (body: unknown, r: number) => {
    s.puts.push({ body, rev: r });
    if (s.hold) await s.hold;
    if (r !== s.rev) throw Object.assign(new Error("черновик изменили"), { status: 409 });
    s.body = body;
    s.rev += 1;
    return { rev: s.rev };
  };
  const gate = (): Ctl => {
    let release!: () => void;
    s.hold = new Promise<void>((r) => (release = () => { s.hold = null; r(); }));
    return { release };
  };
  return { s, put, gate };
}

test("автосохранение Рины: уход во время отправки — остаток уходит после неё с новым rev, без 409", async () => {
  const { s, put, gate } = server();
  const saver = new RinaSaver<string>("v0", 3, { put, delay: 800 });
  saver.edit("X");
  const g = gate();
  const x = saver.flush(); // PUT X в пути
  saver.edit("Y"); // правка во время отправки
  assert.ok(saver.pending);
  const left = saver.leave(); // ушли в другой раздел
  g.release();
  assert.equal(await x, true);
  assert.equal(await left, true);
  assert.equal(s.body, "Y", "последняя правка на сервере");
  assert.deepEqual(s.puts.map((p) => p.rev), [3, 4], "второй PUT — с rev после первого");
  assert.equal(saver.stuck, false);
  assert.equal(saver.pending, false);
});

test("автосохранение Рины: правка до таймера — pending (для beforeunload), leave отправляет сразу", async () => {
  const { s, put } = server();
  const saver = new RinaSaver<string>("v0", 3, { put, delay: 60_000 });
  assert.equal(saver.pending, false);
  saver.edit("A");
  assert.equal(saver.pending, true, "уход со страницы должен предупредить");
  assert.equal(await saver.leave(), true);
  assert.equal(s.body, "A");
  assert.equal(saver.pending, false);
});

test("автосохранение Рины: во время публикации правка не принимается, таймер не шлёт PUT; после — снова можно", async () => {
  const { s, put } = server();
  const states: string[] = [];
  const saver = new RinaSaver<string>("v0", 3, { put, delay: 10, onState: (x) => states.push(x.state) });
  saver.edit("A");
  let finish!: (v: { rev: number; body: string }) => void;
  const pub = saver.exclusive(true, (rev) => {
    assert.equal(rev, 4, "публикация — с rev после сохранения черновика");
    return new Promise<{ rev: number; body: string }>((r) => (finish = r));
  });
  await wait(0);
  assert.equal(s.body, "A", "черновик сохранён до публикации");
  assert.equal(saver.locked, true);
  assert.equal(saver.edit("B"), false, "правка во время публикации отклонена");
  await wait(30);
  assert.equal(s.puts.length, 1, "таймер не послал PUT во время публикации");
  finish({ rev: 5, body: "A" });
  const r = await pub;
  assert.ok("ok" in r);
  saver.take(r.ok.body, r.ok.rev);
  assert.equal(saver.locked, false);
  assert.equal(saver.stuck, false, "ложного конфликта нет");
  assert.equal(saver.edit("C"), true);
  assert.equal(saver.rev, 5);
});

test("автосохранение Рины: возврат версии ждёт отправку в пути и отбрасывает несохранённое; 409 — stuck", async () => {
  const { s, put, gate } = server();
  const saver = new RinaSaver<string>("v0", 3, { put, delay: 60_000 });
  saver.edit("A");
  const g = gate();
  void saver.flush();
  let seen = -1;
  const back = saver.exclusive(false, async (rev) => { seen = rev; return "ok"; });
  assert.equal(saver.edit("B"), false);
  g.release();
  assert.deepEqual(await back, { ok: "ok" });
  assert.equal(seen, 4, "возврат — после ответа на PUT");
  assert.equal(saver.dirty, false);
  // Чужое окно подняло rev — следующий PUT получает 409 и дальше не сохраняет.
  s.rev = 99;
  saver.edit("C");
  assert.equal(await saver.flush(), false);
  assert.equal(saver.stuck, true);
  assert.equal(saver.edit("D"), false);
});

test("редактор Рины: правка заперта на время публикации/возврата, есть beforeunload и уход через leave()", () => {
  const src = readFileSync(new URL("../src/screens/AdminRina.tsx", import.meta.url), "utf8");
  assert.equal((src.match(/locked=\{conflict \|\| busy\}/g) ?? []).length, 2);
  assert.ok(src.includes('addEventListener("beforeunload"'));
  assert.ok(src.includes("saver.leave()"));
  assert.ok(src.includes("saver.exclusive(true") && src.includes("saver.exclusive(false"));
});
