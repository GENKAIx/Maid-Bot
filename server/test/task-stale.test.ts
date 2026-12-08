import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store, type TaskRow } from "../src/db.ts";
import { Pipeline } from "../src/pipeline.ts";
import { AGE_LIM, STALE, ageLevel, staleOf } from "../src/taskstale.ts";
import { addDays, dayKey, zonedToUtc } from "../src/time.ts";

// Уборка списка (решение 87): отбор давних задач (taskstale.ts), GET /api/tasks/stale, /api/today.stale_n, «Оставить» (kept),
// и сверка с другими копиями: старая карточка с if_status не переписывает то, что сделали в другом месте.

const TZ = "Europe/Moscow";
const TODAY = "2026-12-08";
const NOW = zonedToUtc(TODAY, "14:20", TZ);
let seq = 0;
/** Задача, добавленная age дней назад (12:00 по Москве), со сроком due (дни от сегодня; null — без срока). */
function row(age: number, due: number | null, o: Partial<TaskRow> = {}): TaskRow {
  return {
    id: ++seq, user_id: 1, title: `Задача ${seq}`, priority: "normal", category: "", notes: "", status: "open", message_id: null,
    created_at: zonedToUtc(addDays(TODAY, -age), "12:00", TZ).toISOString(), done_at: null,
    due_date: due === null ? null : addDays(TODAY, due), ...o,
  };
}
const ids = (rows: TaskRow[]) => staleOf(rows, TODAY, TZ, NOW).map((c) => c.id);

test("отбор: пороги просрочки, возраста и «срок далеко»", () => {
  const over6 = row(40, -6), over7 = row(40, -7);
  const age13 = row(13, null), age14 = row(14, null);
  const far61 = row(61, 31), far60 = row(60, 31), near = row(90, 30);
  const fresh = row(10, -20); // просрочена давно, но добавлена 10 дней назад — не давняя
  const today = row(50, 0), tomorrow = row(50, 1);
  const done = row(50, null, { status: "done" });
  const got = ids([over6, over7, age13, age14, far61, far60, near, fresh, today, tomorrow, done]);
  assert.deepEqual(new Set(got), new Set([over7.id, age14.id, far61.id]));
  const c = staleOf([over7, age14, far61], TODAY, TZ, NOW);
  assert.deepEqual(c.map((x) => [x.why, x.hang, x.hang_days]), [["far", "add", 61], ["old", "add", 14], ["over", "over", 7]]);
  assert.deepEqual([STALE.over, STALE.add, STALE.keptDays, STALE.batch, STALE.entryMin], [7, 14, 30, 10, 5]);
});

test("«Оставить»: 29 дней назад — не берём, 31 — снова в отборе", () => {
  const at = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
  const k29 = row(40, null, { kept_at: at(29) }), k31 = row(40, null, { kept_at: at(31) }), bad = row(40, null, { kept_at: "кривая" });
  assert.deepEqual(ids([k29, k31, bad]).sort((a, b) => a - b), [k31.id, bad.id]);
});

test("порядок: красные, жёлтые, обычные; внутри — от самых давних; важность не влияет; равные — по id", () => {
  const red = row(80, -37, { priority: "low" }); // «Просрочена на 37 дн.» — красная
  const yellow = row(41, null, { priority: "high" }); // «Добавлена 41 день назад» — жёлтая
  const plain = row(20, null, { priority: "high" });
  const red2 = row(90, null); // «Добавлена 90 дней назад» — красная, дней больше
  const twinA = row(20, null), twinB = row(20, null);
  const c = staleOf([plain, twinB, yellow, red, twinA, red2], TODAY, TZ, NOW);
  assert.deepEqual(c.map((x) => x.id), [red2.id, red.id, yellow.id, plain.id, twinA.id, twinB.id]);
  assert.deepEqual(c.map((x) => x.level), ["old", "old", "mid", "", "", ""]);
  // Пороги цвета: просрочка 13/14/29/30, добавлена 29/30/59/60.
  assert.deepEqual([13, 14, 29, 30].map((d) => ageLevel("over", d)), ["", "mid", "mid", "old"]);
  assert.deepEqual([29, 30, 59, 60].map((d) => ageLevel("add", d)), ["", "mid", "mid", "old"]);
  assert.deepEqual(AGE_LIM, { over: [14, 30], add: [30, 60] });
});

test("пояс: добавлена в 23:30 UTC — по Москве это уже следующий день", () => {
  const t = row(0, null, { created_at: `${addDays(TODAY, -15)}T23:30:00.000Z` }); // 02:30 МСК — 14 дней назад
  const c = staleOf([t], TODAY, TZ, NOW);
  assert.equal(c[0]?.added_day, addDays(TODAY, -14));
  assert.equal(c[0]?.hang_days, 14);
  const t2 = row(0, null, { created_at: `${addDays(TODAY, -14)}T23:30:00.000Z` }); // 13 дней назад по Москве — ещё свежая
  assert.deepEqual(staleOf([t2], TODAY, TZ, NOW), []);
});

test("ручка: GET /api/tasks/stale (limit, total), /api/today.stale_n, «Оставить» и «отметили в другом месте»", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  const today = dayKey(new Date(), TZ);
  const add = (title: string, age: number, due: string | null = null, user_id = u.id) => store.addTask({
    user_id, title, priority: "normal", category: "", due_date: due, notes: "", message_id: null,
    created_at: zonedToUtc(addDays(today, -age), "12:00", TZ).toISOString(),
  });
  const made: number[] = [];
  for (let i = 0; i < 12; i++) made.push(await add(`Давняя ${i}`, 20 + i));
  await add("Свежая", 3);
  await add("Чужая давняя", 90, null, (await store.ensureUser("200", "Чужой", TZ)).id);

  const pipe = new Pipeline(store, async () => "{}");
  let changed = 0;
  pipe.onChange = () => changed++;
  const server = createApi({ store, pipeline: pipe }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let token = "";
  const req = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, {
      method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, json: (await r.json()) as Record<string, unknown> & { tasks?: { id: number; added_day: string }[] } };
  };
  try {
    token = (await req("POST", "/api/login", { login: "owner", password: "secret-pass-1", label: "test" })).json.token as string;
    const before = changed;
    const s = await req("GET", "/api/tasks/stale");
    assert.equal(s.status, 200);
    assert.equal(s.json.total, 12);
    assert.equal(s.json.today, today);
    assert.deepEqual(s.json.lim, AGE_LIM);
    assert.equal(s.json.tasks!.length, 10, "по умолчанию 10 за заход");
    assert.equal(s.json.tasks![0].id, made[11], "первой — самая давняя");
    assert.equal((await req("GET", "/api/tasks/stale?limit=3")).json.tasks!.length, 3);
    assert.equal((await req("GET", "/api/tasks/stale?limit=0")).status, 400);
    assert.equal((await req("GET", "/api/tasks/stale?limit=51")).status, 400);
    assert.equal(changed, before, "отбор только читает — версия данных не меняется");
    const day = await req("GET", "/api/today");
    assert.equal(day.json.stale_n, 12, "stale_n = total");

    // «Оставить» с if_status — уходит из отбора; в /api/today у задачи виден kept_at.
    const kept = made[11];
    const k = await req("POST", `/api/tasks/${kept}`, { kept: true, if_status: "open" });
    assert.equal(k.status, 200);
    assert.ok(k.json.kept_at, "kept_at записан");
    assert.equal(k.json.status, "open", "«Оставить» задачу не закрывает");
    assert.equal((await req("GET", "/api/tasks/stale")).json.total, 11);
    assert.ok(((await req("GET", "/api/today")).json.tasks as unknown as { id: number; kept_at: string | null }[]).find((t) => t.id === kept)!.kept_at);
    // /api/undo после «Оставить» — kept_at снова null, задача снова в отборе.
    const back = await req("POST", "/api/undo", { messageId: k.json.undo });
    assert.equal(back.status, 200);
    assert.equal((await store.task(kept))!.kept_at ?? null, null);
    assert.equal((await req("GET", "/api/tasks/stale")).json.total, 12);
    // {kept:false} снимает отметку.
    await req("POST", `/api/tasks/${kept}`, { kept: true });
    assert.equal((await req("GET", "/api/tasks/stale")).json.total, 11);
    const unkept = await req("POST", `/api/tasks/${kept}`, { kept: false, if_status: "open" });
    assert.equal(unkept.status, 200);
    assert.equal((await req("GET", "/api/tasks/stale")).json.total, 12);
    // В журнале отмены снятие отметки — не «📌 Оставлена в списке».
    assert.equal((await store.message(k.json.undo as number))!.text.startsWith("📌 Оставлена в списке"), true);
    assert.ok(!(await store.message(unkept.json.undo as number))!.text.includes("Оставлена"), "{kept:false} подписан как «Оставлена»");

    // Отметили в другом месте: задачу удалили на сайте — карточка виджета (if_status open) получает 409 и ничего не меняет.
    const gone = made[10];
    assert.equal((await req("POST", `/api/tasks/${gone}`, { status: "deleted" })).status, 200);
    assert.equal((await req("POST", `/api/tasks/${gone}`, { kept: true, if_status: "open" })).status, 409);
    assert.equal((await req("POST", `/api/tasks/${gone}`, { status: "done", if_status: "open" })).status, 409);
    assert.equal((await store.task(gone))!.status, "deleted", "старая карточка не «воскресила» задачу сделанной");
    assert.equal((await store.task(gone))!.kept_at ?? null, null);
    // «↩» уборки: вернуть из корзины — {status:"open", if_status:"deleted"}.
    assert.equal((await req("POST", `/api/tasks/${gone}`, { status: "open", if_status: "deleted" })).status, 200);
    assert.equal((await store.task(gone))!.status, "open");
    // Вернули уже в другом месте — вторая «↩» получает 409.
    assert.equal((await req("POST", `/api/tasks/${gone}`, { status: "open", if_status: "deleted" })).status, 409);
    // Перенос из уборки (if_status open) — близкий срок, задача выходит из отбора.
    assert.equal((await req("POST", `/api/tasks/${gone}`, { due_date: addDays(today, 1), if_status: "open" })).status, 200);
    assert.ok(!(await req("GET", "/api/tasks/stale")).json.tasks!.some((t) => t.id === gone));
    // Перенос из уборки далеко (дальше farDue): тело виджета с kept — задача не возвращается в отбор сразу как «far».
    const farT = await add("Давняя дальняя", 90);
    assert.ok((await req("GET", "/api/tasks/stale")).json.tasks!.some((t) => t.id === farT));
    assert.equal((await req("POST", `/api/tasks/${farT}`, { due_date: addDays(today, 90), kept: true, if_status: "open" })).status, 200);
    assert.ok((await store.task(farT))!.kept_at, "перенос из уборки не пометил задачу");
    assert.ok(!(await req("GET", "/api/tasks/stale")).json.tasks!.some((t) => t.id === farT), "перенесённая далеко снова в уборке");
    // Пустое тело — 400 с понятной причиной.
    const empty = await req("POST", `/api/tasks/${gone}`, { if_status: "open" });
    assert.equal(empty.status, 400);
  } finally {
    server.close();
    await store.close();
  }
});
