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

interface Opts { running?: boolean; env?: "none" | "600"; check?: (root: string) => void; stubs?: string[] }

async function deploy(env: Record<string, string>, opts: Opts = {}): Promise<Run> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maid-deploy-"));
  const bin = path.join(root, "bin"), state = path.join(root, "state"), data = path.join(root, "data");
  for (const d of [bin, state, data, path.join(root, "maid", ".git"), path.join(root, "maid", "deploy")]) fs.mkdirSync(d, { recursive: true });
  put(path.join(DEPLOY, "deploy.sh"), path.join(root, "deploy.sh"));
  put(path.join(DEPLOY, "deploy.sh"), path.join(root, "maid", "deploy", "deploy.sh"));
  put(path.join(DEPLOY, "db-copy.cjs"), path.join(root, "maid", "deploy", "db-copy.cjs"));
  put(path.join(STUBS, "restore.sh"), path.join(root, "maid", "deploy", "restore.sh"));
  put(path.join(DEPLOY, "..", "Dockerfile"), path.join(root, "maid", "Dockerfile"));
  fs.writeFileSync(path.join(root, "maid", ".env.example"), "LLM_API_KEY=\n");
  if (opts.env !== "none") fs.writeFileSync(path.join(root, "maid", ".env"), "", opts.env === "600" ? { mode: 0o600 } : {});
  for (const name of ["docker", "git", "curl", "sleep", "chmod", ...(opts.stubs ?? [])]) put(path.join(STUBS, name), path.join(bin, name));
  if (opts.running !== false) fs.writeFileSync(path.join(state, "cid"), "old\n");
  const s = await Store.open(path.join(data, "maid.sqlite"));
  await s.ensureUser("1", "Тест", "Europe/Moscow");
  await s.close();
  try {
    const r = spawnSync(BASH!, ["-c", 'PATH="$(cygpath -u "$STUBS" 2>/dev/null || echo "$STUBS"):$PATH"; exec bash "$MAID_ROOT/deploy.sh"'], {
      env: { ...process.env, STUBS: fwd(bin), STATE: fwd(state), DATA: fwd(data), MAID_ROOT: fwd(root), MAID_WAIT_TRIES: "2", MAID_CI_TRIES: "1", ...env },
      encoding: "utf8", timeout: 60_000,
    });
    opts.check?.(root);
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
    assert.equal(at(calls, /^runuser /), -1, "не от root — своим именем");
    // Б-52: ключи приложения — 600 до сборки; свежий Caddy и свежая основа образа (FROM в Dockerfile, один раз) — до сборки;
    // сама сборка — без --pull (без реестра она упала бы и с основой в кэше).
    const chmod = at(calls, /^chmod 600 maid\/\.env$/), pull = at(calls, /^compose pull caddy$/), base = at(calls, /^pull -q node:22-alpine$/);
    assert.ok(chmod >= 0 && pull > chmod && base > pull && build > base, calls.join("\n"));
    assert.equal(calls.filter((c) => /^pull /.test(c)).length, 1, "основа одна — node:22-alpine; стадия «build» — не образ");
    assert.doesNotMatch(calls[build], /--pull/);
  });

test("deploy.sh (Б-52): нет maid/.env — создаётся из образца сразу с правами 600, выкладка не идёт", { skip }, async () => {
  let mode = -1, text = "";
  const r = await deploy({ STUB_CI_JSON: ci("completed", "success") }, {
    env: "none",
    check: (root) => { const f = path.join(root, "maid", ".env"); mode = fs.statSync(f).mode & 0o777; text = fs.readFileSync(f, "utf8"); },
  });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /Создан .*maid\/\.env \(права 600\) — впишите ключи/);
  assert.equal(text, "LLM_API_KEY=\n");
  assert.ok(at(r.calls, /^chmod 600 maid\/\.env$/) >= 0, r.calls.join("\n"));
  if (process.platform !== "win32") assert.equal(mode, 0o600, "права файла ключей");
  assert.equal(at(r.calls, /^compose (pull|build|up)/), -1);
});

test("deploy.sh (Б-52): права на ключи не поставить (файл не свой) — предупреждение, выкладка идёт; уже 600 — chmod не нужен",
  { skip }, async () => {
    const r = await deploy({ STUB_CI_JSON: ci("completed", "success"), STUB_CHMOD_FAIL: "1" });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /ВНИМАНИЕ: не вышло поставить права 600 на .*maid\/\.env/);
    assert.ok(at(r.calls, /^compose up -d --remove-orphans$/) >= 0);
    if (process.platform !== "win32") {  // на NTFS (Git Bash) права 600 не выразить — только на Linux
      const ok = await deploy({ STUB_CI_JSON: ci("completed", "success") }, { env: "600" });
      assert.equal(ok.code, 0, ok.out);
      assert.equal(at(ok.calls, /^chmod /), -1, ok.calls.join("\n"));
    }
  });

test("deploy.sh (Б-52): свежий Caddy не скачался (реестр недоступен) — предупреждение, выкладка идёт на прежнем", { skip }, async () => {
  const r = await deploy({ STUB_CI_JSON: ci("completed", "success"), STUB_PULL_RC: "1" });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /свежий образ Caddy не скачался — остаётся прежний/);
  assert.ok(at(r.calls, /^compose build /) > at(r.calls, /^compose pull caddy$/));
});

test("deploy.sh (Б-52): основа образа не скачалась (Docker Hub лежит) — предупреждение, сборка на прежней из кэша, выкладка идёт",
  { skip }, async () => {
    const r = await deploy({ STUB_CI_JSON: ci("completed", "success"), STUB_PULL_RC: "1", STUB_BASE_PULL_RC: "1" });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /свежая основа образа node:22-alpine не скачалась — собираю на прежней из кэша/);
    const build = at(r.calls, /^compose build /);
    assert.ok(build > at(r.calls, /^pull -q node:22-alpine$/), r.calls.join("\n"));
    assert.doesNotMatch(r.calls[build], /--pull/);
    assert.ok(at(r.calls, /^compose up -d --remove-orphans$/) > build);
  });

test("deploy.sh (Б-14): от root, а код — пользователя выкладки (harden-ssh.sh prepare) — выкладка идёт его именем, до git pull",
  { skip }, async () => {
    const r = await deploy({ STUB_CI_JSON: ci("completed", "success"), STUB_UID: "0" }, { stubs: ["id", "runuser"] });
    assert.equal(r.code, 0, r.out);
    const as = at(r.calls, /^runuser -u \S+ -- bash \S+\/deploy\.sh$/), pull = at(r.calls, /^git -C maid pull/);
    assert.ok(as >= 0 && pull > as, r.calls.join("\n"));
    assert.equal(r.calls.filter((c) => /^runuser /.test(c)).length, 1);
    assert.match(r.out, /Запущено от root, а \S+\/maid — пользователя \S+ \(deploy\/harden-ssh\.sh\): выкладываю от его имени/);
    assert.ok(at(r.calls, /^compose up -d --remove-orphans$/) > pull);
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

// Б-13: зашифрованная копия (.sqlite.gz.enc) — ключ только через stdin («-»), расшифровка в контейнере во временный файл тома,
// проверка и подмена — с него, временный файл стирается; без «-» — отказ до любых действий. Сжатая (.sqlite.gz) — распаковка.
test("restore.sh: зашифрованная копия — ключ через stdin во временный файл тома, проверка с него, временный стирается; без ключа — отказ", { skip }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maid-restore-"));
  try {
    const bin = path.join(root, "bin"), state = path.join(root, "state");
    for (const d of [bin, state]) fs.mkdirSync(d);
    for (const name of ["docker", "sleep"]) put(path.join(STUBS, name), path.join(bin, name));
    put(path.join(DEPLOY, "restore.sh"), path.join(root, "restore.sh"));
    fs.writeFileSync(path.join(root, "copy.sqlite.gz.enc"), "MAIDENC");
    fs.writeFileSync(path.join(root, "copy.sqlite.gz"), "");
    const KEY = "-----BEGIN PRIVATE KEY-----\nтестовый ключ\n-----END PRIVATE KEY-----\n";
    const run = (args: string[], input = "") => {
      fs.rmSync(path.join(state, "calls.log"), { force: true });
      fs.rmSync(path.join(state, "stdin"), { force: true });
      const r = spawnSync(BASH!, ["-c", 'PATH="$(cygpath -u "$STUBS" 2>/dev/null || echo "$STUBS"):$PATH"; cd "$MAID_ROOT" && exec bash restore.sh "$@"', "sh", ...args], {
        env: { ...process.env, STUBS: fwd(bin), STATE: fwd(state), DATA: fwd(root), MAID_ROOT: fwd(root) }, encoding: "utf8", timeout: 30_000, input,
      });
      const calls = fs.existsSync(path.join(state, "calls.log")) ? fs.readFileSync(path.join(state, "calls.log"), "utf8") : "";
      const stdin = fs.existsSync(path.join(state, "stdin")) ? fs.readFileSync(path.join(state, "stdin"), "utf8") : null;
      return { code: r.status, out: `${r.stdout}${r.stderr}`, calls, stdin };
    };

    const enc = run(["copy.sqlite.gz.enc", "-"], KEY);
    assert.equal(enc.code, 0, enc.out);
    const lines = enc.calls.trim().split("\n");
    const open = lines.findIndex((l) => /--entrypoint node maid --import tsx server\/src\/backup-crypt\.ts open \/restore\.enc - \/data\/\.restore-\d{8}-\d{6}\.sqlite$/.test(l));
    assert.ok(open >= 0, enc.calls);
    assert.match(lines[open], /-v \S*copy\.sqlite\.gz\.enc:\/restore\.enc:ro/);
    assert.equal(enc.stdin, KEY, "ключ — на stdin расшифровки, не файлом");
    const tmp = lines[open].match(/(\/data\/\.restore-\d{8}-\d{6}\.sqlite)$/)![1];
    const check = lines.findIndex((l) => l.endsWith(`server/src/snapshot.ts check ${tmp}`));
    assert.ok(check > open, "проверка — расшифрованного файла, после расшифровки");
    assert.doesNotMatch(lines[check], / -v /, "временный файл — в томе базы, без подключения с машины");
    assert.match(enc.calls, new RegExp(`cp '${tmp.replace(/\./g, "\\.")}' /data/maid\\.sqlite`));
    assert.equal(lines.at(-1), `compose run --rm --no-deps -T --entrypoint rm maid -f ${tmp}`, "временный файл стирается в конце");
    assert.ok(!enc.calls.includes("PRIVATE KEY"), "ключа нет в аргументах");

    const gz = run(["copy.sqlite.gz"]);
    assert.equal(gz.code, 0, gz.out);
    assert.match(gz.calls, /-v \S*copy\.sqlite\.gz:\/restore\.gz:ro --entrypoint sh maid -c gunzip -c '\/restore\.gz' > '\/data\/\.restore-\d{8}-\d{6}\.sqlite'/);
    assert.equal(gz.stdin, null);

    const nokey = run(["copy.sqlite.gz.enc"]);
    assert.equal(nokey.code, 2);
    assert.match(nokey.out, /Копия зашифрована: нужен закрытый ключ через stdin/);
    assert.equal(nokey.calls, "", "без ключа — ничего не запускается");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// deploy/harden-ssh.sh (Б-14) сухим прогоном: sshd, systemctl, systemd-run, id, getent, sleep и шаги prepare (useradd, passwd,
// install, usermod, chown, git) — заглушки, папка настроек sshd и /srv — временные (MAID_SSHD_DIR, MAID_ROOT). Пользователь
// выкладки — владелец временных файлов (stat %U), чтобы отметка проверки с ПК и файлы /srv были «его»; user — другое имя (чужие файлы).
interface Harden { code: number | null; out: string; calls: string; conf: string | null; keys: string | null; timer: string | null;
  confAfterTimer?: string | null }
interface HardenOpts { mark?: boolean; include?: boolean; prevConf?: string; user?: string; runTimer?: boolean }

function harden(step: string, env: Record<string, string>, opts: HardenOpts = {}): Harden {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maid-harden-"));
  try {
    const bin = path.join(root, "bin"), state = path.join(root, "state"), home = path.join(root, "home"), sshd = path.join(root, "ssh");
    const srv = path.join(root, "srv");
    for (const d of [bin, state, home, path.join(sshd, "sshd_config.d"), path.join(srv, "maid", ".git"), path.join(srv, "desktop-release")]) {
      fs.mkdirSync(d, { recursive: true });
    }
    for (const name of ["sshd", "systemctl", "systemd-run", "id", "getent", "sleep", "useradd", "passwd", "install", "usermod", "chown",
      "chmod", "git", "docker"]) put(path.join(STUBS, name), path.join(bin, name));
    put(path.join(DEPLOY, "harden-ssh.sh"), path.join(root, "harden-ssh.sh"));
    fs.writeFileSync(path.join(sshd, "sshd_config"), `${opts.include === false ? "" : "Include /etc/ssh/sshd_config.d/*.conf\n"}PermitRootLogin yes\n`);
    if (opts.prevConf !== undefined) fs.writeFileSync(path.join(sshd, "sshd_config.d", "10-maid.conf"), opts.prevConf);
    fs.writeFileSync(path.join(state, "calls.log"), "");
    fs.writeFileSync(path.join(srv, "maid", ".env"), "LLM_API_KEY=\n");
    fs.writeFileSync(path.join(srv, "deploy.sh"), "");
    fs.writeFileSync(path.join(root, "root_keys"), "# ключи root\nssh-ed25519 AAAA1 pc\n\nssh-ed25519 AAAA2 phone\n");
    if (opts.mark !== false) fs.writeFileSync(path.join(home, ".maid-ssh-ok"), "2026-12-04T10:00:00Z 10.0.0.2 50000 10.0.0.1 22\n");
    const envAll = { ...process.env, STUBS: fwd(bin), STATE: fwd(state), ROOT: fwd(root), STUB_HOME: fwd(home), MAID_SSHD_DIR: fwd(sshd),
      MAID_ROOT: fwd(srv), MAID_DEPLOY_KEYS: fwd(path.join(root, "root_keys")), MAID_CONFIRM_MIN: "1", MAID_WAIT_MIN: "1",
      SSH_CONNECTION: "", FORCE_USER: opts.user ?? "", ...env };
    // Домашняя папка — путём без «C:» (getent отдаёт её через двоеточия).
    const pre = 'PATH="$(cygpath -u "$STUBS" 2>/dev/null || echo "$STUBS"):$PATH"; U="$(stat -c %U "$STATE/calls.log")"; ' +
      'export STUB_HOME="$(cygpath -u "$STUB_HOME" 2>/dev/null || echo "$STUB_HOME")"; export MAID_DEPLOY_USER="${FORCE_USER:-$U}"; ';
    const r = spawnSync(BASH!, ["-c", `${pre}exec bash "$ROOT/harden-ssh.sh" "$1"`, "sh", step], { env: envAll, encoding: "utf8", timeout: 60_000 });
    const conf = path.join(sshd, "sshd_config.d", "10-maid.conf"), keys = path.join(home, ".ssh", "authorized_keys");
    const timerCmd = path.join(state, "timer.cmd");
    const read = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null);
    const out: Harden = { code: r.status, out: `${r.stdout}${r.stderr}`, calls: fs.readFileSync(path.join(state, "calls.log"), "utf8"),
      conf: read(conf), keys: read(keys), timer: read(timerCmd) };
    // Таймер страховки «дожил» (сессия оборвалась): его команда — тем же bash, с теми же заглушками.
    if (opts.runTimer && out.timer !== null) {
      const t = spawnSync(BASH!, ["-c", `${pre}bash -c "$(cat "$STATE/timer.cmd")"`], { env: envAll, encoding: "utf8", timeout: 30_000 });
      assert.equal(t.status, 0, `${t.stdout}${t.stderr}`);
      out.confAfterTimer = read(conf);
    }
    return out;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
// Имя владельца файлов должно годиться в имя пользователя Linux (на Windows — имя учётной записи; не годится — пропуск).
const owner = BASH ? spawnSync(BASH, ["-c", 'f="$(mktemp)"; stat -c %U "$f"; rm -f "$f"'], { encoding: "utf8" }).stdout.trim() : "";
const skipHarden = skip || (/^[a-z_][a-z0-9_-]*$/.test(owner) ? false : `имя владельца файлов «${owner}» не годится в имя пользователя`);

test("harden-ssh.sh lock: вход пользователем выкладки проверен с ПК — запрет root и пароля, sshd -t до применения, reload (не restart)",
  { skip: skipHarden }, () => {
    const r = harden("lock", { STUB_CONFIRM: "1" });
    assert.equal(r.code, 0, r.out);
    assert.match(r.conf ?? "", /^PermitRootLogin no$/m);
    assert.match(r.conf ?? "", /^PasswordAuthentication no$/m);
    assert.match(r.conf ?? "", /^KbdInteractiveAuthentication no$/m);
    const t = r.calls.indexOf("sshd -t\n"), reload = r.calls.indexOf("systemctl reload ssh");
    assert.ok(t >= 0 && reload > t, r.calls);
    assert.doesNotMatch(r.calls, /systemctl (restart|stop) sshd?\b/, "открытые сессии не рвутся");
    assert.match(r.out, /НЕ закрывайте эту сессию/);
    assert.match(r.out, new RegExp(`Готово: вход только пользователем ${owner} по ключу`));
    // Таймер страховки — до применения, на минуту позже ожидания в сессии; проверка пришла — таймер снят.
    const timer = r.calls.indexOf("systemd-run --quiet --unit=maid-ssh-rollback --on-active=2min /bin/bash -c");
    const stop = r.calls.lastIndexOf("systemctl stop maid-ssh-rollback.timer");
    assert.ok(timer >= 0 && reload > timer && stop > reload, r.calls);
  });

test("harden-ssh.sh lock: проверки с ПК после запрета не было — сам возвращает вход как был", { skip: skipHarden }, () => {
  const r = harden("lock", {});
  assert.equal(r.code, 1, r.out);
  assert.equal(r.conf, null, "10-maid.conf убран");
  assert.equal(r.calls.match(/systemctl reload ssh/g)?.length, 2, r.calls);
  assert.ok(r.calls.lastIndexOf("systemctl stop maid-ssh-rollback.timer") > r.calls.indexOf("systemctl reload ssh"), "таймер снят, отката два раза нет");
  assert.match(r.out, /Проверки с ПК за 1 мин не было — возвращаю вход как был/);
});

test("harden-ssh.sh lock: вход уже закрывали раньше, проверки нет — откат возвращает прежний 10-maid.conf, а не открывает root", { skip: skipHarden }, () => {
  const prev = "# прежний\nPermitRootLogin no\nPasswordAuthentication no\n";
  const r = harden("lock", {}, { prevConf: prev });
  assert.equal(r.code, 1, r.out);
  assert.equal(r.conf, prev);
  assert.match(r.out, /Вход как был до этого запуска: прежний .*10-maid\.conf на месте/);
  // Ручной undo — убирает совсем (вход как до harden-ssh.sh).
  const u = harden("undo", {}, { prevConf: prev });
  assert.equal(u.code, 0, u.out);
  assert.equal(u.conf, null);
});

test("harden-ssh.sh lock: сессия root оборвалась (SIGHUP), пока скрипт ждал, — таймер systemd сам возвращает вход; проверка была — оставляет",
  { skip: skipHarden }, () => {
    const prev = "# прежний\nPermitRootLogin prohibit-password\n";
    const cut = harden("lock", { STUB_SLEEP_HUP: "1" }, { prevConf: prev, runTimer: true });
    assert.notEqual(cut.code, 0, cut.out);
    assert.doesNotMatch(cut.out, /возвращаю вход как был/, "скрипт сам откатить не успел");
    assert.match(cut.conf ?? "", /^PermitRootLogin no$/m, "до таймера — вход закрыт");
    assert.equal(cut.confAfterTimer, prev, "таймер вернул прежнюю настройку");
    const fresh = harden("lock", { STUB_SLEEP_HUP: "1" }, { runTimer: true });
    assert.equal(fresh.confAfterTimer, null, "прежней не было — файл убран");
    const ok = harden("lock", { STUB_SLEEP_HUP: "1", STUB_CONFIRM: "1" }, { runTimer: true });
    assert.match(ok.confAfterTimer ?? "", /^PermitRootLogin no$/m, "проверка с ПК пришла — таймер ничего не трогает");
  });

test("harden-ssh.sh lock: без проверки входа, не от root, sshd -t против, настройку перебивает другой файл, нет Include — ничего не меняет",
  { skip: skipHarden }, () => {
    const cases: [Harden, RegExp][] = [
      [harden("lock", {}, { mark: false }), /вход пользователем .* ещё не проверен/],
      [harden("lock", { STUB_UID: "1000" }), /запускайте от root/],
      [harden("lock", { STUB_SSHD_T: "1" }), /sshd -t не принял настройку — ничего не поменяно/],
      [harden("lock", { STUB_SSHD_OVERRIDE: "1" }), /перебивает настройку .*permitrootlogin yes/],
      [harden("lock", {}, { include: false }), /не читает sshd_config\.d/],
    ];
    for (const [r, why] of cases) {
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, why);
      assert.equal(r.conf, null, r.out);
      assert.doesNotMatch(r.calls, /systemctl reload|systemd-run/, r.out);
    }
  });

test("harden-ssh.sh check: только пользователем выкладки и только по SSH с ПК", { skip: skipHarden }, () => {
  assert.match(harden("check", {}).out, /check — от пользователя выкладки .* не от root/);
  const local = harden("check", { STUB_UID: "1000" });
  assert.equal(local.code, 1);
  assert.match(local.out, /check — по SSH с ПК, а не из этой сессии/);
  assert.match(harden("что-то", {}).out, /неизвестный шаг «что-то»/);
});

const PC = { STUB_UID: "1000", SSH_CONNECTION: "10.0.0.2 50000 10.0.0.1 22", STUB_GROUPS: "maid docker" };

test("harden-ssh.sh check: по SSH с ПК, docker, /srv, ключи и git доступны — отметка проверки; без группы docker — отказ", { skip: skipHarden }, () => {
  const r = harden("check", PC, { mark: false });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /по ключу работает: docker, .*, ключи приложения, git — доступны/);
  assert.match(r.calls, /^compose -f \S+\/docker-compose\.yml ps$/m, "docker (заглушка пишет вызов без имени)");
  assert.match(r.calls, /^git -C \S+\/maid status --porcelain$/m);
  const no = harden("check", { ...PC, STUB_GROUPS: "maid" }, { mark: false });
  assert.equal(no.code, 1);
  assert.match(no.out, /нет группы docker \(prepare не прошёл\?\)/);
});

test("harden-ssh.sh check: в /srv файлы не пользователя выкладки (выкладка от root после prepare) — отказ с подсказкой prepare",
  { skip: skipHarden }, () => {
    const r = harden("check", PC, { user: "maid" });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /в \S+ есть файлы не пользователя maid \(например, \S+\) — выкладка от root\? От root: bash .*harden-ssh\.sh prepare/);
  });

test("harden-ssh.sh prepare: пользователь без пароля, ключи root (без дублей), группа docker, /srv и код — его, git — safe.directory; вход не трогает",
  { skip: skipHarden }, () => {
    const r = harden("prepare", { STUB_NO_USER: "1" });
    assert.equal(r.code, 0, r.out);
    const u = owner, c = r.calls;
    const steps = [/^useradd --create-home --shell \/bin\/bash (\S+)$/m, /^passwd -l (\S+)$/m, /^install -d -m 700 -o (\S+) -g \S+ \S+\/\.ssh$/m,
      /^chown (\S+):\S+ \S+\/\.ssh\/authorized_keys$/m, /^usermod -aG docker (\S+)$/m, /^chown (\S+):\S+ \S+\/srv$/m,
      /^chown -R (\S+):\S+ \S+\/srv\/maid$/m, /^chown -R (\S+):\S+ \S+\/srv\/deploy\.sh$/m, /^chown -R (\S+):\S+ \S+\/srv\/desktop-release$/m];
    let last = -1;
    for (const re of steps) {
      const m = re.exec(c);
      assert.ok(m && m.index > last, `${re}\n${c}`);
      assert.equal(m[1], u);
      last = m.index;
    }
    assert.match(c, /^chmod 600 \S+\/srv\/maid\/\.env$/m);
    assert.match(c, /^git config --system --add safe\.directory \S+\/srv\/maid$/m);
    assert.equal(r.keys, "ssh-ed25519 AAAA1 pc\nssh-ed25519 AAAA2 phone\n", "ключи root без комментариев и пустых строк");
    assert.match(r.out, /Ключи для входа: добавлено 2/);
    assert.match(r.out, /Вход root пока НЕ закрыт/);
    assert.equal(r.conf, null);
    assert.doesNotMatch(c, /sshd|systemctl|systemd-run/);
    // Пользователь уже есть — не создаётся; не от root — отказ до любых шагов.
    const again = harden("prepare", {});
    assert.match(again.out, /Пользователь \S+ уже есть/);
    assert.doesNotMatch(again.calls, /^useradd/m);
    const notRoot = harden("prepare", { STUB_UID: "1000" });
    assert.equal(notRoot.code, 1);
    assert.match(notRoot.out, /запускайте от root \(шаг «prepare»\)/);
    assert.equal(notRoot.calls, "");
  });

test("harden-ssh.sh без шага: prepare → ждёт проверки с ПК → lock; проверки нет — вход root не тронут", { skip: skipHarden }, () => {
  const r = harden("all", { STUB_SLEEP_CHECK: "1", STUB_CONFIRM: "1" }, { mark: false });
  assert.equal(r.code, 0, r.out);
  const usermod = r.calls.indexOf("usermod -aG docker"), t = r.calls.indexOf("sshd -t\n");
  assert.ok(usermod >= 0 && t > usermod, r.calls);
  assert.match(r.out, /Проверка с ПК прошла\.[\s\S]*Готово: вход только пользователем/);
  assert.match(r.conf ?? "", /^PermitRootLogin no$/m);
  const none = harden("all", {}, { mark: false });
  assert.equal(none.code, 1, none.out);
  assert.match(none.out, /проверки с ПК за 1 мин не было — вход root не трогала/);
  assert.match(none.calls, /^usermod -aG docker/m, "prepare прошёл");
  assert.equal(none.conf, null);
  assert.doesNotMatch(none.calls, /sshd|systemctl reload|systemd-run/);
});

// Б-13, Б-20: deploy/pull-backup.ps1 (копия базы на ПК). ssh и scp — заглушки .cmd в PATH (без сети). Срок 30 дней соблюдается и
// тогда, когда сервер недоступен (чистка до скачивания); зашифрованная копия сохраняется как .sqlite.gz.enc.
const PS = process.platform === "win32" ? "powershell.exe" : null;
const skipPs = !fs.existsSync(path.join(DEPLOY, "pull-backup.ps1")) ? "нет deploy/pull-backup.ps1" : !PS ? "нет Windows PowerShell" : false;
test("pull-backup.ps1: копии старше 30 дней стираются даже без сервера; зашифрованная копия — .sqlite.gz.enc с проверкой MAIDENC",
  { skip: skipPs }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maid-pull-"));
  try {
    const bin = path.join(root, "bin"), dest = path.join(root, "dest");
    for (const d of [bin, dest]) fs.mkdirSync(d);
    const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
    const oldEnc = `maid-${day(45)}.sqlite.gz.enc`, oldPlain = `maid-${day(31)}.sqlite`, fresh = `maid-${day(3)}.sqlite.gz.enc`;
    for (const f of [oldEnc, oldPlain, fresh, "чужой.txt"]) fs.writeFileSync(path.join(dest, f), "x");
    const run = (ok: boolean) => {
      fs.writeFileSync(path.join(bin, "ssh.cmd"), ok ? "@echo enc\r\n@exit /b 0\r\n" : "@exit /b 255\r\n");
      fs.writeFileSync(path.join(root, "enc.bin"), "MAIDENC\x01данные");
      fs.writeFileSync(path.join(bin, "scp.cmd"), `@setlocal\r\n@for %%a in (%*) do @set "last=%%~a"\r\n@copy /y "${path.join(root, "enc.bin")}" "%last%" >nul\r\n@exit /b 0\r\n`);
      return spawnSync(PS!, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(DEPLOY, "pull-backup.ps1"),
        "-Dest", dest, "-Server", "u@example.invalid", "-Key", path.join(root, "k")], {
        env: { ...process.env, PATH: `${bin};${process.env.PATH}` }, encoding: "utf8", timeout: 60_000,
      });
    };
    const down = run(false);
    assert.notEqual(down.status, 0, "сервер недоступен — ошибка");
    assert.deepEqual(fs.readdirSync(dest).sort(), [fresh, "чужой.txt"].sort(), "старые стёрты до скачивания");
    const up = run(true);
    assert.equal(up.status, 0, `${up.stdout}${up.stderr}`);
    const today = fs.readdirSync(dest).filter((f) => f.endsWith(".sqlite.gz.enc") && f !== fresh);
    assert.equal(today.length, 1, fs.readdirSync(dest).join(","));
    assert.equal(fs.readFileSync(path.join(dest, today[0]), "latin1").slice(0, 7), "MAIDENC");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
