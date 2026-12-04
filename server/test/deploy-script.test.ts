import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { SCHEMA_VERSION, Store } from "../src/db.ts";

// deploy/deploy.sh (Б-16, К-09) сухим прогоном: docker, git, curl и sleep — заглушки (без сети и без сервера), копия базы —
// настоящий deploy/db-copy.cjs на временной SQLite. Нет bash (сборка образа на Alpine) или папки deploy/ — тест пропускается.

const here = path.dirname(fileURLToPath(import.meta.url));
const DEPLOY = path.resolve(here, "../../deploy");
const hasDeploy = fs.existsSync(path.join(DEPLOY, "deploy.sh"));
const gitBash = path.join(process.env.ProgramFiles ?? "C:/Program Files", "Git", "bin", "bash.exe");
const BASH = process.platform === "win32" ? (fs.existsSync(gitBash) ? gitBash : null)
  : spawnSync("bash", ["-c", "true"]).status === 0 ? "bash" : null;
const skip = !hasDeploy ? "нет папки deploy/" : !BASH ? "нет bash" : false;
const fwd = (p: string) => p.replace(/\\/g, "/");

const STUBS = path.join(here, "fixtures", "deploy");
/** Скопировать скрипт без \r (checkout на Windows с autocrlf даёт CRLF — bash на нём спотыкается). */
const put = (from: string, to: string) => fs.writeFileSync(to, fs.readFileSync(from, "utf8").replace(/\r\n/g, "\n"), { mode: 0o755 });
const ci = (status: string, conclusion: string | null) =>
  JSON.stringify({ total_count: 1, check_runs: [{ name: "check", status, conclusion }] }, null, 2);

interface Run { code: number | null; out: string; calls: string[]; snaps: string[]; data: string }

async function deploy(env: Record<string, string>, opts: { running?: boolean } = {}): Promise<Run> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maid-deploy-"));
  const bin = path.join(root, "bin"), state = path.join(root, "state"), data = path.join(root, "data");
  for (const d of [bin, state, data, path.join(root, "maid", ".git"), path.join(root, "maid", "deploy")]) fs.mkdirSync(d, { recursive: true });
  put(path.join(DEPLOY, "deploy.sh"), path.join(root, "deploy.sh"));
  put(path.join(DEPLOY, "deploy.sh"), path.join(root, "maid", "deploy", "deploy.sh"));
  put(path.join(DEPLOY, "db-copy.cjs"), path.join(root, "maid", "deploy", "db-copy.cjs"));
  put(path.join(STUBS, "restore.sh"), path.join(root, "maid", "deploy", "restore.sh"));
  fs.writeFileSync(path.join(root, "maid", ".env"), "");
  for (const name of ["docker", "git", "curl", "sleep"]) put(path.join(STUBS, name), path.join(bin, name));
  if (opts.running !== false) fs.writeFileSync(path.join(state, "cid"), "old\n");
  const s = await Store.open(path.join(data, "maid.sqlite"));
  await s.ensureUser("1", "Тест", "Europe/Moscow");
  await s.close();
  try {
    const r = spawnSync(BASH!, ["-c", 'PATH="$(cygpath -u "$STUBS" 2>/dev/null || echo "$STUBS"):$PATH"; exec bash "$MAID_ROOT/deploy.sh"'], {
      env: { ...process.env, STUBS: fwd(bin), STATE: fwd(state), DATA: fwd(data), MAID_ROOT: fwd(root), MAID_WAIT_TRIES: "2", MAID_CI_TRIES: "1", ...env },
      encoding: "utf8", timeout: 60_000,
    });
    const snaps = fs.existsSync(path.join(data, "snapshots")) ? fs.readdirSync(path.join(data, "snapshots")) : [];
    const calls = fs.readFileSync(path.join(state, "calls.log"), "utf8").trim().split("\n");
    const db = new DatabaseSync(path.join(data, "maid.sqlite"), { readOnly: true });
    const v = (db.prepare("SELECT value FROM kv WHERE key = 'schema_version'").get() as { value: string }).value;
    db.close();
    return { code: r.status, out: `${r.stdout}${r.stderr}`, calls, snaps, data: v };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
const at = (calls: string[], re: RegExp) => calls.findIndex((c) => re.test(c));

test("deploy.sh: GitHub проверки прошли — без тестов на сервере; prev до сборки, копия в старом контейнере до запуска, чистка после «здорова»",
  { skip }, async () => {
    const r = await deploy({ STUB_CI_JSON: ci("completed", "success") });
    assert.equal(r.code, 0, r.out);
    const { calls } = r;
    const tag = at(calls, /^tag sha256:old srv-maid:prev$/), build = at(calls, /^compose build .*SKIP_CHECKS=1/);
    const copy = at(calls, /^compose exec -T --user node maid node --no-warnings - \/data\/maid\.sqlite \/data\/snapshots\/pre-deploy-\d{8}-\d{6}-abc1234\.sqlite$/);
    const up = at(calls, /^compose up -d --remove-orphans$/), prune = at(calls, /^image prune -f$/);
    assert.ok(tag >= 0 && build > tag && copy > build && up > copy && prune > up, calls.join("\n"));
    assert.match(r.snaps.join(","), /^pre-deploy-\d{8}-\d{6}-abc1234\.sqlite$/);
    assert.match(r.out, /уже прошли в GitHub/);
  });

test("deploy.sh: проверки в GitHub упали — не собирает и не перезапускает", { skip }, async () => {
  const r = await deploy({ STUB_CI_JSON: ci("completed", "failure") });
  assert.equal(r.code, 1);
  assert.match(r.out, /в GitHub не прошли — сервер не обновлён/);
  assert.equal(at(r.calls, /^compose (build|up)/), -1);
});

test("deploy.sh: итог GitHub не узнать — проверки в сборке на сервере (SKIP_CHECKS=0)", { skip }, async () => {
  const r = await deploy({});
  assert.equal(r.code, 0, r.out);
  assert.ok(at(r.calls, /^compose build .*SKIP_CHECKS=0/) >= 0);
  const forced = await deploy({ STUB_CI_JSON: ci("completed", "success"), MAID_SERVER_CHECKS: "1" });
  assert.ok(at(forced.calls, /^compose build .*SKIP_CHECKS=0/) >= 0, "MAID_SERVER_CHECKS=1 — на сервере");
  assert.equal(at(forced.calls, /^curl /), -1);
});

test("deploy.sh: копия базы не снялась — новая версия не запускается", { skip }, async () => {
  const r = await deploy({ STUB_CI_JSON: ci("completed", "success"), STUB_COPY_FAIL: "1" });
  assert.equal(r.code, 1);
  assert.match(r.out, /Копия базы перед выкладкой не снялась/);
  assert.equal(at(r.calls, /^compose up/), -1);
});

test("deploy.sh: прежняя версия не работает (restarting) — её останавливают, копия отдельным запуском, выкладка идёт", { skip }, async () => {
  const r = await deploy({ STUB_CI_JSON: ci("completed", "success"), STUB_OLD_STATE: "restarting" });
  assert.equal(r.code, 0, r.out);
  const { calls } = r;
  assert.equal(at(calls, /^compose exec/), -1, "в restarting-контейнер exec не войти");
  const stop = at(calls, /^compose stop maid$/);
  const copy = at(calls, /^compose run --rm --no-deps -T --user node --entrypoint node maid --no-warnings - \/data\/maid\.sqlite \/data\/snapshots\/pre-deploy-\d{8}-\d{6}-abc1234\.sqlite$/);
  const up = at(calls, /^compose up -d --remove-orphans$/);
  assert.ok(stop >= 0 && copy > stop && up > copy, calls.join("\n"));
  assert.match(r.snaps.join(","), /^pre-deploy-\d{8}-\d{6}-abc1234\.sqlite$/);
  assert.match(r.out, /Прежняя версия не работает \(контейнер: restarting\)/);
  // Копия и так не снялась — честная причина, без «работает прежняя версия».
  const bad = await deploy({ STUB_CI_JSON: ci("completed", "success"), STUB_OLD_STATE: "restarting", STUB_COPY_FAIL: "1" });
  assert.equal(bad.code, 1);
  assert.match(bad.out, /прежняя версия и до этого не работала: restarting/);
  assert.doesNotMatch(bad.out, /работает прежняя версия/);
  assert.equal(at(bad.calls, /^compose up/), -1);
});

test("deploy.sh: новая не ожила, схема поменялась — prev обратно, копия «перед выкладкой» через restore.sh, ошибка, образы не чищены",
  { skip }, async () => {
    const r = await deploy({ STUB_CI_JSON: ci("completed", "success"), STUB_NEW_HEALTH: "starting", STUB_MIGRATES: "1" });
    assert.equal(r.code, 1, r.out);
    const { calls } = r;
    const stop = at(calls, /^compose stop maid$/), back = at(calls, /^tag srv-maid:prev srv-maid$/);
    const restore = at(calls, /^restore\.sh \/data\/snapshots\/pre-deploy-\d{8}-\d{6}-abc1234\.sqlite$/);
    assert.ok(stop > 0 && back > stop && restore > back, calls.join("\n"));
    assert.equal(at(calls, /^image prune/), -1);
    assert.match(r.out, new RegExp(`Схема базы успела поменяться \\(${SCHEMA_VERSION} → ${SCHEMA_VERSION + 1}\\)`));
    assert.match(r.out, /вернула прежнюю версию/);
  });

test("deploy.sh: новая не ожила, схема та же — просто prev, без восстановления базы", { skip }, async () => {
  const r = await deploy({ STUB_CI_JSON: ci("completed", "success"), STUB_NEW_HEALTH: "unhealthy" });
  assert.equal(r.code, 1, r.out);
  assert.ok(at(r.calls, /^tag srv-maid:prev srv-maid$/) > 0);
  assert.ok(at(r.calls, /^compose up -d maid$/) > 0);
  assert.equal(at(r.calls, /^restore\.sh/), -1);
  assert.equal(r.data, String(SCHEMA_VERSION));
});

test("deploy.sh: первая выкладка (контейнера нет) — без prev и копии", { skip }, async () => {
  const r = await deploy({ STUB_CI_JSON: ci("completed", "success") }, { running: false });
  assert.equal(r.code, 0, r.out);
  assert.equal(at(r.calls, /^tag /), -1);
  assert.equal(at(r.calls, /^compose exec/), -1);
});

test("db-copy.cjs: номер схемы, копия целая, хранятся 5 последних «перед выкладкой», ночные не трогает", { skip: hasDeploy ? false : "нет папки deploy/" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maid-dbcopy-"));
  try {
    const db = path.join(dir, "maid.sqlite");
    const s = await Store.open(db);
    await s.ensureUser("1", "Тест", "Europe/Moscow");
    const snaps = path.join(dir, "snapshots");
    fs.mkdirSync(snaps);
    fs.writeFileSync(path.join(snaps, "maid-2026-12-01.sqlite"), "ночная");
    const script = fs.readFileSync(path.join(DEPLOY, "db-copy.cjs"));
    const run = (...args: string[]) => spawnSync(process.execPath, ["--no-warnings", "-", ...args], { input: script, encoding: "utf8" });
    for (let i = 0; i < 7; i++) {
      const r = run(db, path.join(snaps, `pre-deploy-20261204-10000${i}-abc.sqlite`));
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout.trim(), String(SCHEMA_VERSION));
    }
    await s.close();
    assert.deepEqual(fs.readdirSync(snaps).sort(), ["maid-2026-12-01.sqlite", ...[2, 3, 4, 5, 6].map((i) => `pre-deploy-20261204-10000${i}-abc.sqlite`)]);
    const back = await Store.open(path.join(snaps, "pre-deploy-20261204-100006-abc.sqlite"));
    assert.equal((await back.users())[0].chat_id, "1");
    await back.close();
    assert.equal(run(path.join(dir, "нет.sqlite")).stdout.trim(), "0", "базы нет — 0, без ошибки");
    assert.notEqual(run(db, path.join(dir, "maid.sqlite", "x.sqlite")).status, 0, "копия не снялась — код ошибки");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("restore.sh: копия в томе базы (/data/…) — без подключения файла с машины; файл с машины — подключается как /restore.sqlite", { skip }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maid-restore-"));
  try {
    const bin = path.join(root, "bin"), state = path.join(root, "state");
    for (const d of [bin, state]) fs.mkdirSync(d);
    for (const name of ["docker", "sleep"]) put(path.join(STUBS, name), path.join(bin, name));
    put(path.join(DEPLOY, "restore.sh"), path.join(root, "restore.sh"));
    fs.writeFileSync(path.join(root, "copy.sqlite"), "");
    const run = (arg: string) => {
      fs.rmSync(path.join(state, "calls.log"), { force: true });
      const r = spawnSync(BASH!, ["-c", 'PATH="$(cygpath -u "$STUBS" 2>/dev/null || echo "$STUBS"):$PATH"; cd "$MAID_ROOT" && exec bash restore.sh "$1"', "sh", arg], {
        env: { ...process.env, STUBS: fwd(bin), STATE: fwd(state), DATA: fwd(root), MAID_ROOT: fwd(root) }, encoding: "utf8", timeout: 30_000,
      });
      assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
      return fs.readFileSync(path.join(state, "calls.log"), "utf8");
    };
    const inVolume = run("/data/snapshots/pre-deploy-20261204-100000-abc.sqlite");
    assert.match(inVolume, /^compose run --rm --no-deps -T --entrypoint node maid --import tsx server\/src\/snapshot\.ts check \/data\/snapshots\/pre-deploy-20261204-100000-abc\.sqlite$/m);
    assert.match(inVolume, /cp '\/data\/snapshots\/pre-deploy-20261204-100000-abc\.sqlite' \/data\/maid\.sqlite/);
    assert.doesNotMatch(inVolume, / -v /);
    const host = run("copy.sqlite");
    assert.match(host, /^compose run --rm --no-deps -T -v \S*copy\.sqlite:\/restore\.sqlite:ro --entrypoint node maid --import tsx server\/src\/snapshot\.ts check \/restore\.sqlite$/m);
    assert.match(host, /cp '\/restore\.sqlite' \/data\/maid\.sqlite/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
