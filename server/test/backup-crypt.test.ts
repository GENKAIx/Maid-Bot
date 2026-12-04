import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import zlib from "node:zlib";
import {
  BackupCryptError, ENC_ALG, headerOf, insideProject, isSealed, keyIdOf, makeKeyPair, newKeyFile, openedName, openFile, openSealed,
  privateKeyOf, publicKeyOf, seal,
} from "../src/backup-crypt.ts";

// Шифрование копий базы (ревью Б-13, решение 62): закрыть открытым ключом → открыть закрытым; подменённый, обрезанный файл и
// чужой ключ — не открываются; что принимается как BACKUP_PUBLIC_KEY; закрытый ключ — не в папку проекта; команды backup-key.
// Ключи — только временные (2048 бит ради скорости), во временных папках.

const pair = makeKeyPair(2048);
const pub = publicKeyOf(pair.publicLine)!;
const priv = privateKeyOf(pair.privatePem);
const DATA = Buffer.concat([Buffer.from("SQLite format 3\0", "latin1"), crypto.randomBytes(5000)]);
const AT = new Date("2026-12-04T01:00:00Z");
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "maid-crypt-"));
const SERVER = path.resolve(import.meta.dirname, "..");
const ROOT = path.resolve(SERVER, "..");
const broken = (fn: () => unknown, re: RegExp) =>
  assert.throws(fn, (e: Error) => e instanceof BackupCryptError && re.test(e.message) ? true : assert.fail(`${e.constructor.name}: ${e.message}`));

test("закрыть открытым ключом → открыть закрытым: то же самое; в заголовке без ключа — номер ключа, что внутри, когда", () => {
  const box = seal(DATA, pub, "maid-2026-12-04.sqlite.gz", AT);
  assert.ok(isSealed(box));
  assert.equal(box.subarray(0, 7).toString("latin1"), "MAIDENC");
  assert.equal(box[7], 1, "версия формата");
  assert.ok(!box.includes(DATA.subarray(0, 64)), "внутри не видно открытого текста");
  const { head } = headerOf(box);
  assert.equal(head.alg, ENC_ALG);
  assert.equal(head.kid, pair.kid);
  assert.equal(head.kid, keyIdOf(priv), "номер ключа одинаков у открытого и закрытого");
  assert.equal(head.name, "maid-2026-12-04.sqlite.gz");
  assert.equal(head.at, AT.toISOString());
  const out = openSealed(box, priv);
  assert.deepEqual(out.data, DATA);
  // Каждый раз свой ключ файла: две копии одного и того же различаются.
  assert.notDeepEqual(seal(DATA, pub, "x", AT), box);
  assert.ok(!isSealed(DATA));
});

test("подменённый байт (тело, заголовок, метка), обрезанный файл, другая версия, чужой ключ — не открываются", () => {
  const box = seal(DATA, pub, "maid-2026-12-04.sqlite.gz", AT);
  const { aadLen } = headerOf(box);
  const flip = (i: number) => { const b = Buffer.from(box); b[i] ^= 1; return b; };
  broken(() => openSealed(flip(aadLen + 100), priv), /проверка целости не прошла/);
  broken(() => openSealed(flip(box.length - 1), priv), /проверка целости не прошла/);
  // Заголовок: другое имя внутри — JSON читается, но метка GCM не сходится.
  const renamed = Buffer.from(box);
  const at = renamed.indexOf("maid-2026-12-04", 0, "utf8");
  renamed.write("maid-2026-12-05", at, "utf8");
  broken(() => openSealed(renamed, priv), /проверка целости не прошла/);
  broken(() => openSealed(box.subarray(0, box.length - 20), priv), /повреждена|целости/);
  broken(() => openSealed(box.subarray(0, 30), priv), /повреждена/);
  const v2 = Buffer.from(box);
  v2[7] = 2;
  broken(() => openSealed(v2, priv), /версии 2/);
  broken(() => openSealed(DATA, priv), /нет метки MAIDENC/);
  const other = privateKeyOf(makeKeyPair(2048).privatePem);
  broken(() => openSealed(box, other), new RegExp(`закрыта другим ключом \\(номер ${pair.kid}\\)`));
});

test("BACKUP_PUBLIC_KEY: пусто — без шифрования; строка base64 и PEM принимаются; закрытый ключ, мусор, короткий и не RSA — отказ", () => {
  assert.equal(publicKeyOf(""), null);
  assert.equal(publicKeyOf("   "), null);
  assert.equal(publicKeyOf(undefined), null);
  const pem = crypto.createPublicKey(priv).export({ type: "spki", format: "pem" }).toString();
  assert.equal(publicKeyOf(pem)!.kid, pair.kid);
  assert.equal(publicKeyOf(pem.replace(/\n/g, "\\n"))!.kid, pair.kid, "PEM одной строкой с \\n буквами (как в .env)");
  broken(() => publicKeyOf(pair.privatePem), /ЗАКРЫТЫЙ ключ/);
  broken(() => publicKeyOf("не ключ"), /не читается/);
  const short = crypto.generateKeyPairSync("rsa", { modulusLength: 1024 }).publicKey.export({ type: "spki", format: "der" }).toString("base64");
  broken(() => publicKeyOf(short), /короче 2048/);
  const ec = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ type: "spki", format: "der" }).toString("base64");
  broken(() => publicKeyOf(ec), /не RSA/);
  broken(() => privateKeyOf("мусор"), /не читается как закрытый ключ/);
});

test("закрытый ключ — не в папку проекта и не поверх файла; расшифровка — сжатое распаковывается, готовый файл не перезаписывается", () => {
  const dir = tmpDir();
  try {
    assert.ok(insideProject(path.join(ROOT, "server", "k.pem")));
    assert.ok(!insideProject(path.join(dir, "k.pem")));
    broken(() => newKeyFile(path.join(ROOT, "secrets", "k.pem")), /не в папку проекта/);
    assert.ok(!fs.existsSync(path.join(ROOT, "secrets", "k.pem")));
    const file = path.join(dir, "keys", "maid-backup.pem");
    const r = newKeyFile(file, 2048);
    assert.match(fs.readFileSync(file, "utf8"), /^-----BEGIN PRIVATE KEY-----/);
    if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(publicKeyOf(r.publicLine)!.kid, r.kid);
    broken(() => newKeyFile(file, 2048), /уже есть/);

    const src = path.join(dir, "maid-2026-12-04.sqlite.gz.enc");
    fs.writeFileSync(src, seal(zlib.gzipSync(DATA), pub, "maid-2026-12-04.sqlite.gz", AT));
    assert.equal(openedName(src), "maid-2026-12-04.sqlite");
    const out = path.join(dir, openedName(src));
    const o = openFile(src, pair.privatePem, out);
    assert.equal(o.bytes, DATA.length);
    assert.deepEqual(fs.readFileSync(out), DATA);
    broken(() => openFile(src, pair.privatePem, out), /уже есть/);
    assert.deepEqual(fs.readFileSync(out), DATA, "прежний файл не тронут");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("команды backup-key: public печатает строку для .env, open берёт ключ из stdin, new в папку проекта не пишет", () => {
  const dir = tmpDir();
  const cli = (args: string[], input?: string) =>
    spawnSync(process.execPath, ["--import", "tsx", "src/backup-crypt.ts", ...args], { cwd: SERVER, encoding: "utf8", input, timeout: 60_000 });
  try {
    const keyFile = path.join(dir, "k.pem");
    fs.writeFileSync(keyFile, pair.privatePem);
    const p = cli(["public", keyFile]);
    assert.equal(p.status, 0, p.stderr);
    assert.ok(p.stdout.includes(`BACKUP_PUBLIC_KEY=${pair.publicLine}`));
    assert.ok(p.stdout.includes(pair.kid));
    assert.ok(!p.stdout.includes("PRIVATE"), "закрытый ключ не печатается");

    const src = path.join(dir, "maid-2026-12-04.sqlite.gz.enc");
    fs.writeFileSync(src, seal(zlib.gzipSync(DATA), pub, "maid-2026-12-04.sqlite.gz", AT));
    const o = cli(["open", src, "-"], pair.privatePem);
    assert.equal(o.status, 0, o.stderr);
    assert.match(o.stdout, /Расшифровано: .*maid-2026-12-04\.sqlite .*удалите этот файл/);
    assert.deepEqual(fs.readFileSync(path.join(dir, "maid-2026-12-04.sqlite")), DATA);
    const again = cli(["open", src, "-", path.join(dir, "x.sqlite")], makeKeyPair(2048).privatePem);
    assert.equal(again.status, 1);
    assert.match(again.stderr, /Не вышло: копия закрыта другим ключом/);
    assert.ok(!fs.existsSync(path.join(dir, "x.sqlite")));

    const n = cli(["new", path.join(ROOT, "k.pem")]);
    assert.equal(n.status, 1);
    assert.match(n.stderr, /не в папку проекта/);
    assert.ok(!fs.existsSync(path.join(ROOT, "k.pem")));
    assert.equal(cli([]).status, 2, "без команды — подсказка");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
