import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA_VERSION, SchemaTooNew, Store, type OpenOptions } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { takeSnapshot, takeUpgradeSnapshot } from "../src/snapshot.ts";

// Н-13: перед непройденными шагами схемы — копия базы «перед обновлением» (SQLite), не снялась — шагов нет; база от более новой
// версии программы не открывается (обе базы).

const OLD = SCHEMA_VERSION - 2;
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "maid-upg-"));
const versionIn = (file: string) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return (db.prepare("SELECT value FROM kv WHERE key = 'schema_version'").get() as { value: string }).value;
  } finally {
    db.close();
  }
};

/** Открыть базу заново: SQLite — тот же файл, Postgres — тот же PGlite. */
type Reopen = (o?: OpenOptions) => Promise<Store>;
type Backend = { kind: string; reopen: Reopen; done: () => Promise<void> };
const BACKENDS: Record<string, () => Backend> = {
  sqlite: () => {
    const dir = tmpDir();
    const file = path.join(dir, "maid.sqlite");
    return { kind: "sqlite", reopen: (o) => Store.open(file, o), done: async () => fs.rmSync(dir, { recursive: true, force: true }) };
  },
  postgres: () => {
    const pg = new PGlite();
    const driver = new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close());
    return { kind: "postgres", reopen: (o) => Store.over(driver, o), done: () => pg.close() };
  },
};

for (const [kind, make] of Object.entries(BACKENDS)) {
  test(`${kind}: база от более новой версии программы не открывается — понятная причина, база не тронута`, async () => {
    const b = make();
    try {
      const s = await b.reopen();
      await s.ensureUser("1", "Тест", "Europe/Moscow");
      await s.kvSet("schema_version", String(SCHEMA_VERSION + 7));
      if (b.kind === "sqlite") await s.close();
      await assert.rejects(b.reopen(), (e: Error) => {
        assert.ok(e instanceof SchemaTooNew);
        assert.match(e.message, new RegExp(`база от более новой версии программы: схема ${SCHEMA_VERSION + 7}, а эта версия знает шаги до ${SCHEMA_VERSION}`));
        return true;
      });
    } finally {
      await b.done();
    }
  });

  test(`${kind}: копия перед обновлением не снялась — ни одного шага, номер схемы прежний`, async () => {
    const b = make();
    try {
      const s = await b.reopen({ upTo: OLD });
      assert.equal(await s.kvGet("schema_version"), String(OLD));
      if (b.kind === "sqlite") await s.close();
      let asked: number[] = [];
      await assert.rejects(b.reopen({ beforeMigrate: async (_s, from, to) => { asked = [from, to]; throw new Error("диск полон"); } }),
        /копия базы перед обновлением схемы \d+ → \d+ не снялась, обновление не начато: диск полон/);
      assert.deepEqual(asked, [OLD, SCHEMA_VERSION]);
      const again = await b.reopen({ upTo: OLD });
      assert.equal(await again.kvGet("schema_version"), String(OLD), "шаги не прошли");
      // Копия удалась — шаги идут; Postgres копию не снимает (null), но обновляется.
      if (b.kind === "sqlite") await again.close();
      const dir = tmpDir();
      try {
        let file: string | null | undefined;
        const s2 = await b.reopen({ beforeMigrate: async (st, from, to) => { file = await takeUpgradeSnapshot(st, dir, from, to); } });
        assert.equal(await s2.kvGet("schema_version"), String(SCHEMA_VERSION));
        if (b.kind === "postgres") assert.equal(file, null);
        else {
          assert.ok(file && versionIn(file) === String(OLD), "в копии — база до шагов");
          await s2.close();
        }
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } finally {
      await b.done();
    }
  });
}

test("sqlite: свежая база и база без новых шагов — копию не снимаем", async () => {
  const dir = tmpDir();
  try {
    let calls = 0;
    const hook: OpenOptions = { beforeMigrate: async () => void calls++ };
    const s = await Store.open(path.join(dir, "maid.sqlite"), hook);
    await s.close();
    const s2 = await Store.open(path.join(dir, "maid.sqlite"), hook);
    await s2.close();
    assert.equal(calls, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("sqlite: копия перед обновлением — своё имя, ночная её не трогает, хранится 5 последних; папка недоступна — open падает", async () => {
  const dir = tmpDir();
  const db = path.join(dir, "maid.sqlite");
  const snaps = path.join(dir, "snapshots");
  try {
    const s = await Store.open(db, { upTo: OLD });
    const u = await s.ensureUser("100", "Тест", "Europe/Moscow");
    await s.addTask({ user_id: u.id, title: "Купить хлеб", priority: "normal", category: "", due_date: null, notes: "", message_id: null });
    for (let m = 0; m < 7; m++) await takeUpgradeSnapshot(s, snaps, OLD, SCHEMA_VERSION, new Date(Date.UTC(2026, 11, 4, 10, m, 5)));
    // Ночные копии с чисткой до 2 — «перед обновлением» остаются.
    for (let d = 1; d <= 3; d++) await takeSnapshot(s, snaps, new Date(Date.UTC(2026, 11, d, 1)), 2);
    const files = fs.readdirSync(snaps).sort();
    assert.deepEqual(files.filter((f) => f.startsWith("pre-upgrade-")), [2, 3, 4, 5, 6].map((m) => `pre-upgrade-20261204-10${String(m).padStart(2, "0")}05-v${OLD}-v${SCHEMA_VERSION}.sqlite`));
    assert.deepEqual(files.filter((f) => f.startsWith("maid-")), ["maid-2026-12-02.sqlite", "maid-2026-12-03.sqlite"]);
    await s.close();

    // Папка копий — занята файлом: копия не снимается, сервер не обновляет базу.
    const blocked = path.join(dir, "blocked");
    fs.writeFileSync(blocked, "не папка");
    await assert.rejects(Store.open(db, { beforeMigrate: (st, from, to) => takeUpgradeSnapshot(st, path.join(blocked, "snapshots"), from, to) }), /не снялась, обновление не начато/);
    assert.equal(versionIn(db), String(OLD));
    const back = await Store.open(path.join(snaps, `pre-upgrade-20261204-100605-v${OLD}-v${SCHEMA_VERSION}.sqlite`));
    try {
      assert.equal((await back.allTasks((await back.users())[0].id))[0].title, "Купить хлеб", "из копии поднимается база (и обновляется)");
    } finally {
      await back.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
