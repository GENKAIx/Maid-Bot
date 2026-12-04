import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { drawDirOf, drawReadDirOf } from "../src/config.ts";
import { SCHEMA_VERSION, Store } from "../src/db.ts";
import { DRAW_NAME_RE } from "../src/drawfiles.ts";
import { PgDriver } from "../src/driver.ts";
import { Pipeline } from "../src/pipeline.ts";
import { takeSnapshot } from "../src/snapshot.ts";

// Нарисованные картинки файлами рядом с базой (шаг 55, ревью Н-14, решение 63): в базе только имя, перенос прежних, удаление
// аккаунта стирает файлы, ночная копия базы маленькая. На SQLite и на Postgres (PGlite).

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "maid-draw-"));
const pic = (bytes: number, seed = 1) => Buffer.alloc(bytes, seed).toString("base64");
const files = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => DRAW_NAME_RE.test(f)) : []);

/** База «до шага 55» и та же база после: SQLite — файл, Postgres — один PGlite. */
const BACKENDS: Record<string, () => { open: (o: { upTo?: number; drawDir?: string | null; drawReadDir?: string | null }) => Promise<Store> }> = {
  sqlite: () => {
    const file = path.join(tmp(), "maid.sqlite");
    return { open: (o) => Store.open(file, o) };
  },
  postgres: () => {
    const pg = new PGlite();
    return { open: (o) => Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), async () => {}), o) };
  },
};

test("папка картинок: у SQLite — рядом с базой, у Postgres и DRAW_DIR=db — в базе, DRAW_DIR — как задано", () => {
  const db = path.resolve("x", "data", "maid.sqlite");
  assert.equal(drawDirOf({ drawDirEnv: "", databaseUrl: "", dbFile: db }), path.join(path.dirname(db), "drawings"));
  assert.equal(drawDirOf({ drawDirEnv: "", databaseUrl: "postgres://h/db", dbFile: db }), null);
  assert.equal(drawDirOf({ drawDirEnv: "db", databaseUrl: "", dbFile: db }), null);
  assert.equal(drawDirOf({ drawDirEnv: "", databaseUrl: "", dbFile: ":memory:" }), null);
  assert.equal(drawDirOf({ drawDirEnv: path.resolve("pics"), databaseUrl: "postgres://h/db", dbFile: db }), path.resolve("pics"));
  // DRAW_DIR=db: новые — в базу, но прежние файлы читаются из папки по умолчанию (у SQLite); у Postgres её нет.
  assert.equal(drawReadDirOf({ drawDirEnv: "db", databaseUrl: "", dbFile: db }), path.join(path.dirname(db), "drawings"));
  assert.equal(drawReadDirOf({ drawDirEnv: "DB", databaseUrl: "postgres://h/db", dbFile: db }), null);
  assert.equal(drawReadDirOf({ drawDirEnv: "", databaseUrl: "", dbFile: db }), path.join(path.dirname(db), "drawings"));
  assert.equal(drawReadDirOf({ drawDirEnv: path.resolve("pics"), databaseUrl: "", dbFile: db }), path.resolve("pics"));
});

for (const [kind, make] of Object.entries(BACKENDS)) {
  test(`${kind}: новая картинка — файлом, в базе только имя; без папки — в базе, как раньше`, async () => {
    const dir = path.join(tmp(), "drawings");
    const b = make();
    const store = await b.open({ drawDir: dir });
    const u = await store.ensureUser("100", "Тест", "Europe/Moscow");
    const data = pic(5000);
    const id = await store.addDrawing({ user_id: u.id, message_id: null, prompt: "a cat", title: "Кот", mime: "image/jpeg", data });
    assert.equal(files(dir).length, 1);
    assert.match(files(dir)[0], new RegExp(`^u${u.id}-.*\\.jpg$`));
    const raw = await store.driver.all<{ data: string; file: string }>("SELECT data, file FROM drawings WHERE id = ?", [id]);
    assert.deepEqual({ ...raw[0] }, { data: "", file: files(dir)[0] });
    assert.equal((await store.drawing(id))?.data, data, "картинка не читается из файла");

    // Файл пропал — картинки нет (data пусто), а не ошибка.
    fs.rmSync(path.join(dir, files(dir)[0]));
    assert.equal((await store.drawing(id))?.data, "");
    await store.close();

    // Без папки — base64 в базе (Postgres на Render без постоянного диска).
    const plain = await make().open({});
    const v = await plain.ensureUser("100", "Тест", "Europe/Moscow");
    const id2 = await plain.addDrawing({ user_id: v.id, message_id: null, prompt: "p", title: "t", mime: "image/png", data });
    assert.deepEqual({ ...(await plain.drawing(id2)), created_at: "" }, {
      id: id2, user_id: v.id, message_id: null, prompt: "p", title: "t", mime: "image/png", data, file: "", created_at: "",
    });
    await plain.close();
  });

  test(`${kind}: прежние картинки переносятся из базы в файлы — повторный запуск и сбой посередине ничего не теряют`, async () => {
    const dir = path.join(tmp(), "drawings");
    const b = make();
    // База от прошлой версии: картинки base64 в data, столбца file ещё нет.
    const old = await b.open({ upTo: SCHEMA_VERSION - 1 });
    const u = await old.ensureUser("100", "Тест", "Europe/Moscow");
    const want: string[] = [];
    for (let i = 0; i < 45; i++) {
      want.push(pic(3000 + i, i + 1));
      await old.raw("INSERT INTO drawings (user_id, message_id, prompt, title, mime, data, created_at) VALUES (?, NULL, 'p', 't', 'image/jpeg', ?, '2026-11-01T00:00:00Z')", u.id, want[i]);
    }
    const ids = (await old.driver.all<{ id: number }>("SELECT id FROM drawings ORDER BY id", [])).map((r) => Number(r.id));
    // «Сбой посередине» прошлого запуска: файл одной картинки записан, а строка не успела — лишний файл (его уберёт чистка).
    fs.mkdirSync(dir, { recursive: true });
    const stray = `u${u.id}-abc-0123456789ab.jpg`;
    fs.writeFileSync(path.join(dir, stray), Buffer.from(want[0], "base64"));
    fs.writeFileSync(path.join(dir, `.u${u.id}-abc-0123456789ac.jpg.tmp`), "half");
    // Чужой файл в той же папке чистка не трогает.
    fs.writeFileSync(path.join(dir, "maid.sqlite"), "не картинка");

    const store = await b.open({ drawDir: dir });
    assert.equal(await store.kvGet("schema_version"), String(SCHEMA_VERSION));
    // До переноса картинки читаются из базы.
    assert.equal((await store.drawing(ids[3]))?.data, want[3]);
    assert.equal(await store.moveDrawingsToFiles(), 45);
    assert.equal(await store.moveDrawingsToFiles(), 0, "повторный перенос что-то сделал");
    for (const [i, id] of ids.entries()) assert.equal((await store.drawing(id))?.data, want[i], `картинка ${i} потерялась`);
    const left = await store.driver.all<{ n: number | string }>("SELECT COUNT(*) AS n FROM drawings WHERE data <> ''", []);
    assert.equal(Number(left[0].n), 0, "в базе остались картинки");
    assert.equal(files(dir).length, 46);

    // Чистка: свежие не трогает (файл может ждать строку), старые без строки и недописанные — стирает; картинки строк — целы.
    assert.equal(await store.sweepDrawFiles(Date.now()), 0);
    assert.equal(await store.sweepDrawFiles(Date.now() + 2 * 86_400_000), 2);
    assert.equal(files(dir).length, 45);
    assert.ok(!files(dir).includes(stray));
    assert.ok(fs.existsSync(path.join(dir, "maid.sqlite")), "чистка стёрла чужой файл");
    for (const [i, id] of ids.entries()) assert.equal((await store.drawing(id))?.data, want[i]);
    await store.close();
  });

  test(`${kind}: DRAW_DIR=db после жизни с папкой — прежние картинки не пропадают и возвращаются в базу`, async () => {
    const dir = path.join(tmp(), "drawings");
    const b = make();
    const withDir = await b.open({ drawDir: dir });
    const u = await withDir.ensureUser("100", "Тест", "Europe/Moscow");
    const want = [pic(4000, 3), pic(5000, 4), pic(6000, 5)];
    const ids: number[] = [];
    for (const data of want) ids.push(await withDir.addDrawing({ user_id: u.id, message_id: null, prompt: "p", title: "t", mime: "image/png", data }));
    assert.equal(files(dir).length, 3);
    await withDir.close();
    // Одного файла нет (стёрли руками) — строка остаётся, о ней скажет left.
    const lost = files(dir).find((f) => f.startsWith(`u${u.id}-`))!;
    const lostId = ids[want.findIndex((w) => Buffer.from(w, "base64").equals(fs.readFileSync(path.join(dir, lost))))];
    fs.rmSync(path.join(dir, lost));

    // Как index.ts при DRAW_DIR=db: пишем в базу, читаем прежние из папки по умолчанию.
    const db = await b.open({ drawDir: null, drawReadDir: dir });
    for (const [i, id] of ids.entries()) if (id !== lostId) assert.equal((await db.drawing(id))?.data, want[i], "картинка пропала до переноса");
    assert.deepEqual(await db.moveDrawingsToDb(), { moved: 2, left: 1 });
    assert.deepEqual(await db.moveDrawingsToDb(), { moved: 0, left: 1 }, "повторный перенос что-то сделал");
    assert.equal(files(dir).length, 0, "файлы перенесённых картинок не стёрты");
    for (const [i, id] of ids.entries()) if (id !== lostId) assert.equal((await db.drawing(id))?.data, want[i]);
    const raw = await db.driver.all<{ n: number | string }>("SELECT COUNT(*) AS n FROM drawings WHERE file = '' AND data <> ''", []);
    assert.equal(Number(raw[0].n), 2, "картинки не легли в базу");
    // Новая — в базу.
    const id4 = await db.addDrawing({ user_id: u.id, message_id: null, prompt: "p", title: "t", mime: "image/png", data: want[0] });
    assert.equal(files(dir).length, 0);
    assert.equal((await db.drawing(id4))?.data, want[0]);
    await db.close();

    // Папка снова включена — всё уходит в файлы обратно.
    const again = await b.open({ drawDir: dir });
    assert.equal(await again.moveDrawingsToFiles(), 3);
    assert.deepEqual(await again.moveDrawingsToDb(), { moved: 0, left: 4 }, "при папке обратный перенос не должен ничего делать");
    assert.equal((await again.drawing(id4))?.data, want[0]);
    await again.close();
  });

  test(`${kind}: удаление аккаунта, сброс тестового и хвосты удалённого стирают файлы картинок; чужие целы`, async () => {
    const dir = path.join(tmp(), "drawings");
    const store = await make().open({ drawDir: dir });
    const a = await store.ensureUser("100", "А", "Europe/Moscow");
    const keep = await store.ensureUser("200", "Б", "Europe/Moscow");
    const add = (user: number) => store.addDrawing({ user_id: user, message_id: null, prompt: "p", title: "t", mime: "image/jpeg", data: pic(100) });
    await add(a.id); await add(a.id);
    const kept = await add(keep.id);
    assert.equal(files(dir).length, 3);

    // Транзакция откатилась (строка журнала не записалась) — файлы целы.
    await assert.rejects(store.deleteAccount(a.id, async () => { throw new Error("журнал"); }));
    assert.equal(files(dir).length, 3);

    await store.deleteAccount(a.id);
    assert.equal(files(dir).length, 1);
    assert.ok(files(dir)[0].startsWith(`u${keep.id}-`));
    // Хвост: картинку дописало дело, начатое до удаления, — sweepOrphans стирает и файл.
    await add(a.id);
    assert.equal(files(dir).length, 2);
    assert.ok((await store.sweepOrphans()) > 0);
    assert.equal(files(dir).length, 1);

    // Сброс тестового аккаунта — как удаление.
    await add(keep.id);
    await store.wipeAccountData(keep.id);
    assert.equal(files(dir).length, 0);
    assert.equal(await store.drawing(kept), undefined);
    await store.close();
  });

  test(`${kind}: /api/drawings/:id отдаёт картинку из файла; файла нет — 404`, async () => {
    const dir = path.join(tmp(), "drawings");
    const store = await make().open({ drawDir: dir });
    const u = await store.ensureUser("100", "Тест", "Europe/Moscow");
    await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
    const data = pic(700);
    const id = await store.addDrawing({ user_id: u.id, message_id: null, prompt: "a cat", title: "Кот", mime: "image/jpeg", data });
    const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}") }).listen(0);
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const login = await fetch(`${base}/api/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login: "owner", password: "secret-pass-1" }) });
      const { token } = (await login.json()) as { token: string };
      const get = () => fetch(`${base}/api/drawings/${id}`, { headers: { Authorization: `Bearer ${token}` } });
      const ok = await get();
      assert.equal(ok.status, 200);
      assert.deepEqual(await ok.json(), { id, mime: "image/jpeg", data, title: "Кот", prompt: "a cat" });
      for (const f of files(dir)) fs.rmSync(path.join(dir, f));
      assert.equal((await get()).status, 404);
    } finally {
      server.close();
      await store.close();
    }
  });
}

test("sqlite: 200 картинок по 200 КБ — ночная копия базы маленькая, картинки рядом файлами", async () => {
  const root = tmp();
  const dir = path.join(root, "drawings");
  const store = await Store.open(path.join(root, "maid.sqlite"), { drawDir: dir });
  const u = await store.ensureUser("100", "Тест", "Europe/Moscow");
  for (let i = 0; i < 200; i++) await store.addDrawing({ user_id: u.id, message_id: null, prompt: "p", title: "t", mime: "image/jpeg", data: pic(200_000, i) });
  const snap = await takeSnapshot(store, path.join(root, "snapshots"), new Date("2026-12-04T01:00:00Z"));
  assert.ok(snap);
  const size = fs.statSync(snap).size;
  assert.ok(size < 1024 * 1024, `копия базы ${size} байт`);
  assert.equal(files(dir).length, 200);
  assert.ok(files(dir).reduce((s, f) => s + fs.statSync(path.join(dir, f)).size, 0) >= 200 * 200_000);
  await store.close();
});
