import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import zlib from "node:zlib";
import { isSealed, makeKeyPair, openSealed, privateKeyOf } from "../src/backup-crypt.ts";
import { Store } from "../src/db.ts";
import { checkSnapshot, COPY_KEEP_DAYS, DbCopies, LATEST_ENC, LATEST_PLAIN, NO_KEY_NOTE, pruneOldCopies } from "../src/snapshot.ts";

// Ночная копия всей базы (ревью Б-13, Б-20; решение 62): с ключом BACKUP_PUBLIC_KEY с сервера уходит только зашифрованное
// (Telegram и latest для pull-backup.ps1), без ключа — как раньше, но с предупреждением; ключ не читается — не уходит ничего
// (оповещение); копии старше COPY_KEEP_DAYS стираются.

const TZ = "Europe/Moscow";
const pair = makeKeyPair(2048);
type Sent = { name: string; data: Buffer; caption: string };

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maid-copy-"));
  const dbFile = path.join(dir, "maid.sqlite");
  const store = await Store.open(dbFile);
  const u = await store.ensureUser("100", "Тест", TZ);
  await store.addTask({ user_id: u.id, title: "Купить хлеб", priority: "normal", category: "", due_date: null, notes: "", message_id: null });
  const sent: Sent[] = [];
  const send = async (name: string, data: Buffer, caption: string) => (sent.push({ name, data, caption }), 1);
  const snaps = path.join(dir, "snapshots");
  const done = async () => {
    await store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { dir, dbFile, store, sent, send, snaps, done };
}

test("ключ задан: в Telegram и для ПК — только зашифрованное, закрытым ключом открывается целая база; открытого latest нет", async () => {
  const t = await setup();
  try {
    const copies = new DbCopies(t.store, { dir: t.snaps, dbFile: t.dbFile, send: t.send, publicKey: pair.publicLine });
    assert.equal(copies.encryption, "on");
    const r = await copies.run(new Date(Date.UTC(2026, 11, 4, 1)));
    assert.equal(r.status, "ok");
    assert.equal(r.problem, "");
    assert.equal(r.sent, 1);
    assert.match(r.note, new RegExp(`зашифрована, ключ ${pair.kid}`));
    assert.equal(t.sent[0].name, "maid-2026-12-04.sqlite.gz.enc");
    assert.ok(isSealed(t.sent[0].data));
    assert.match(t.sent[0].caption, new RegExp(`ключ ${pair.kid}`));
    assert.doesNotMatch(t.sent[0].caption, /НЕ зашифрована/);
    const files = fs.readdirSync(t.snaps);
    assert.ok(files.includes(LATEST_ENC));
    assert.ok(!files.includes(LATEST_PLAIN), "открытой копии для ПК нет");
    assert.deepEqual(fs.readFileSync(path.join(t.snaps, LATEST_ENC)), t.sent[0].data);
    assert.match(checkSnapshot(path.join(t.snaps, LATEST_ENC))!, /зашифрована/);

    // Владелец: закрытым ключом → распаковать → целая база с записями.
    const { data, head } = openSealed(t.sent[0].data, privateKeyOf(pair.privatePem));
    assert.equal(head.name, "maid-2026-12-04.sqlite.gz");
    const back = path.join(t.dir, "opened.sqlite");
    fs.writeFileSync(back, zlib.gunzipSync(data));
    assert.equal(checkSnapshot(back), null);
    const s2 = await Store.open(back);
    try {
      assert.equal((await s2.allTasks((await s2.users())[0].id))[0].title, "Купить хлеб");
    } finally {
      await s2.close();
    }
    const v = await copies.view();
    assert.equal(v.encryption, "on");
    assert.equal(v.key_id, pair.kid);
    assert.equal(v.key_problem, "");
    assert.equal(v.keep_days, COPY_KEEP_DAYS);
    // Проверка восстановления идёт по снимку дня на сервере (он не шифруется).
    assert.equal((await copies.verify(new Date(Date.UTC(2026, 11, 4, 2)))).status, "ok");
  } finally {
    await t.done();
  }
});

test("ключа нет: копия уходит как раньше, но подпись, строка копии, раздел и журнал говорят «не зашифрована»; старый latest.enc стёрт", async () => {
  const t = await setup();
  const warns: string[] = [];
  const quiet = console.warn;
  console.warn = (...a: unknown[]) => void warns.push(a.join(" "));
  try {
    fs.mkdirSync(t.snaps, { recursive: true });
    fs.writeFileSync(path.join(t.snaps, LATEST_ENC), "MAIDENC прежняя");
    const copies = new DbCopies(t.store, { dir: t.snaps, dbFile: t.dbFile, send: t.send });
    assert.equal(copies.encryption, "off");
    const r = await copies.run(new Date(Date.UTC(2026, 11, 4, 1)));
    assert.equal(r.status, "ok");
    assert.equal(r.problem, "", "без ключа — не сбой и не оповещение");
    assert.ok(r.note.includes(NO_KEY_NOTE));
    assert.equal(t.sent[0].name, "maid-2026-12-04.sqlite.gz");
    assert.match(t.sent[0].caption, /^⚠️ Копия НЕ зашифрована: задайте BACKUP_PUBLIC_KEY/);
    assert.equal(checkSnapshot(path.join(t.snaps, LATEST_PLAIN)), null);
    assert.ok(!fs.existsSync(path.join(t.snaps, LATEST_ENC)), "прежняя зашифрованная не выдаётся за свежую");
    assert.ok(warns.some((w) => w.includes("не зашифрована")), warns.join("\n"));
    const v = await copies.view();
    assert.equal(v.encryption, "off");
    assert.equal(v.key_id, null);
  } finally {
    console.warn = quiet;
    await t.done();
  }
});

test("ключ задан, но не читается (вписан закрытый, мусор): с сервера не уходит ничего, в строке копии — причина для оповещения", async () => {
  for (const bad of [pair.privatePem, "не ключ"]) {
    const t = await setup();
    try {
      fs.mkdirSync(t.snaps, { recursive: true });
      fs.writeFileSync(path.join(t.snaps, LATEST_PLAIN), "прежняя");
      const copies = new DbCopies(t.store, { dir: t.snaps, dbFile: t.dbFile, send: t.send, publicKey: bad });
      assert.equal(copies.encryption, "bad");
      const r = await copies.run(new Date(Date.UTC(2026, 11, 4, 1)));
      assert.equal(t.sent.length, 0, "в Telegram ничего");
      assert.equal(r.sent, 0);
      assert.match(r.problem, /^копия не ушла с сервера: /);
      const files = fs.readdirSync(t.snaps);
      assert.ok(!files.includes(LATEST_PLAIN) && !files.includes(LATEST_ENC), "и для ПК ничего");
      assert.ok(files.includes("maid-2026-12-04.sqlite"), "снимок на сервере есть");
      const v = await copies.view();
      assert.equal(v.encryption, "bad");
      assert.ok(v.key_problem);
      assert.ok(!JSON.stringify(v).includes("BEGIN") && !JSON.stringify(v).includes(pair.privatePem.slice(40, 80)), "ключа в разделе нет");
      assert.ok(!r.problem.includes("BEGIN"));
    } finally {
      await t.done();
    }
  }
});

test("срок 30 дней: старые ночные, перед обновлением и выкладкой, latest, временные и прежние базы после restore.sh стираются", async () => {
  const t = await setup();
  try {
    const now = new Date(Date.UTC(2026, 11, 4, 1));
    const old = new Date(Date.UTC(2026, 9, 1, 12));
    fs.mkdirSync(t.snaps, { recursive: true });
    const put = (dir: string, f: string, mtime?: Date) => {
      fs.writeFileSync(path.join(dir, f), "x");
      if (mtime) fs.utimesSync(path.join(dir, f), mtime, mtime);
    };
    const gone = ["maid-2026-10-01.sqlite", "pre-upgrade-20261001-100000-v50-v51.sqlite", "pre-deploy-20261002-100000-abc.sqlite"];
    const kept = ["maid-2026-11-20.sqlite", "pre-deploy-20261120-100000-abc.sqlite", "заметка.txt"];
    for (const f of [...gone, ...kept]) put(t.snaps, f, f === "заметка.txt" ? old : undefined);
    put(t.snaps, LATEST_PLAIN, old);
    put(t.snaps, ".verify-1700000000000.sqlite", old);
    put(t.snaps, LATEST_ENC);
    const restored = ["maid.sqlite.before-restore-20261001-120000", "maid.sqlite-wal.before-restore-20261001-120000"];
    for (const f of restored) put(t.dir, f);
    put(t.dir, "maid.sqlite.before-restore-20261201-120000");
    put(t.dir, "other.sqlite.before-restore-20261001-120000");

    assert.equal(pruneOldCopies(t.snaps, t.dbFile, now), gone.length + 2 + restored.length);
    const snaps = fs.readdirSync(t.snaps).sort();
    assert.deepEqual(snaps, [LATEST_ENC, ...kept].sort());
    const near = fs.readdirSync(t.dir).sort();
    for (const f of restored) assert.ok(!near.includes(f), f);
    assert.ok(near.includes("maid.sqlite") && near.includes("maid.sqlite.before-restore-20261201-120000") && near.includes("other.sqlite.before-restore-20261001-120000"));

    // Ночная копия чистит сама и пишет, сколько стёрто.
    put(t.snaps, "maid-2026-10-02.sqlite");
    const r = await new DbCopies(t.store, { dir: t.snaps, dbFile: t.dbFile, send: t.send, publicKey: pair.publicLine }).run(now);
    assert.match(r.note, new RegExp(`стёрто копий старше ${COPY_KEEP_DAYS} дней: 1`));
    assert.ok(!fs.existsSync(path.join(t.snaps, "maid-2026-10-02.sqlite")));
  } finally {
    await t.done();
  }
});
