// Настоящие updates.js, проверка SHA-512 и таймеры под контролем теста, без запуска установщика.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { EventEmitter } = require("node:events");
const { createUpdateReporter } = require("../src/update-status.js");

function fixture() {
  const events = new EventEmitter();
  const timers = new Map(), states = [];
  const release = (version) => ({
    version, files: [{ url: "Gornichnaya-Setup-" + version + ".exe", sha512: crypto.createHash("sha512").update(fs.readFileSync(__filename)).digest("base64") }],
  });
  const a = {
    events, timers, states, release, offer: release("0.1.163"), enabled: true, idle: false, safe: true,
    downloads: 0, installs: [], checks: 0, before: [], recovered: 0,
    async fire(ms) {
      assert.equal(timers.size, 1);
      const [fn, delay] = [...timers][0];
      assert.equal(delay, ms);
      timers.delete(fn);
      await fn();
    },
  };
  Object.assign(events, {
    setFeedURL() {},
    async checkForUpdates() {
      a.checks++;
      if (a.failure) { events.emit("error", a.failure); throw a.failure; }
      return { isUpdateAvailable: !!a.offer, updateInfo: a.offer, cancellationToken: { cancel() { this.cancelled = true; } } };
    },
    async downloadUpdate(token) {
      a.downloads++;
      events.emit("download-progress", { percent: 22.7 });
      if (a.download) await a.download(token);
      return [__filename];
    },
    quitAndInstall(...args) {
      a.installs.push(args);
      if (a.broken) events.emit("error", new Error("NSIS"));
    },
  });
  const m = { exports: {} };
  const loader = (key) => key === "electron" ? { app: { getVersion: () => "0.1.162", isPackaged: true } }
    : key === "electron-updater" ? { autoUpdater: events } : require(key);
  new Function("require", "module", "setTimeout", "clearTimeout", fs.readFileSync(path.join(__dirname, "../src/updates.js"), "utf8"))(
    loader, m, (fn, delay) => { timers.set(fn, delay); return fn; }, (fn) => timers.delete(fn),
  );
  a.u = m.exports.createUpdates({
    automatic: () => a.enabled, feed: () => "https://unit.example/desktop/", onState: (s) => states.push(s),
    canInstall: async () => a.idle, log() {}, recover() { a.recovered++; },
    beforeInstall: async (target, silent, allowed) => {
      a.before.push([target, silent]);
      return allowed() && (!silent || a.safe);
    },
  });
  return a;
}

test("в фоне только скачивание, перед установкой новая проверка канала и повторная проверка занятости", async () => {
  const a = fixture();
  await Promise.all([a.u.check(), a.u.check()]);
  assert.equal(a.events.autoInstallOnAppQuit, false);
  assert.equal(a.events.autoDownload, false);
  assert.equal(a.u.state().status, "waiting");
  assert.ok(a.states.every((s) => s.silent));
  assert.ok(a.states.some((s) => s.percent === 23));
  await a.fire(30000);
  assert.equal(a.checks, 1);
  a.idle = true;
  a.safe = false;
  await a.fire(30000);
  assert.equal(a.checks, 2);
  assert.deepEqual(a.installs, []);
  a.safe = true;
  await a.fire(30000);
  assert.equal(a.downloads, 1);
  assert.deepEqual(a.before.at(-1), ["0.1.163", true]);
  assert.deepEqual(a.installs, [[true, true]]);
  assert.equal(a.u.state().status, "ready");
  await a.u.install();
  assert.equal(a.installs.length, 1);
});

test("остановленный выпуск не ставится, новая версия заменяет уже скачанную", async () => {
  const a = fixture();
  await a.u.check();
  a.idle = true;
  a.offer = a.release("0.1.164");
  await a.fire(30000);
  assert.equal(a.downloads, 2);
  assert.equal(a.u.state().next, "0.1.164");
  a.offer = null;
  await a.fire(30000);
  assert.equal(a.timers.size, 0);
  assert.equal(a.u.state().status, "latest");
  assert.equal(a.u.state().next, undefined);
  assert.deepEqual(a.installs, []);
});

test("выключатель отменяет загрузку и ожидание, ручная установка остаётся", async () => {
  const a = fixture();
  a.download = (token) => {
    a.enabled = false;
    a.u.preferenceChanged();
    assert.ok(token.cancelled);
    throw new Error("cancelled");
  };
  await a.u.check();
  assert.equal(a.u.state().status, "available");
  assert.equal(a.timers.size, 0);
  a.download = null;
  await a.u.check();
  assert.equal(a.downloads, 1);
  a.enabled = true;
  await a.u.check();
  a.enabled = false;
  a.u.preferenceChanged();
  assert.equal(a.timers.size, 0);
  assert.equal(a.u.state().status, "available");
  assert.equal(a.u.state().silent, false);
  await a.u.install();
  assert.equal(a.downloads, 2);
  assert.deepEqual(a.before, [["0.1.163", false]]);
  assert.deepEqual(a.installs, [[true, true]]);
});

test("сбой проверки не забывает известную версию, скачивание после ошибки повторяется", async () => {
  const a = fixture();
  a.enabled = false;
  await a.u.check();
  a.failure = new Error("net::ERR_CONNECTION_REFUSED");
  await a.u.check();
  assert.equal(a.u.state().next, "0.1.163");
  assert.equal(a.u.state().code, "network");
  a.failure = null;
  a.enabled = true;
  a.download = () => { throw new Error("ENOSPC"); };
  await a.fire(900000);
  assert.equal(a.u.state().code, "storage");
  a.download = null;
  await a.fire(900000);
  assert.equal(a.u.state().status, "waiting");
  assert.equal(a.downloads, 2);
});

test("при неверном адресе файла или несовпадении суммы нет запуска, отказ установщика возвращает окно", async () => {
  const a = fixture();
  a.offer.files[0].url = "https://example.net/file.exe";
  await a.u.check();
  assert.equal(a.downloads, 0);
  a.offer = a.release("0.1.163");
  a.offer.files[0].sha512 = Buffer.alloc(64).toString("base64");
  await a.u.install();
  assert.equal(a.u.state().code, "install");
  assert.deepEqual(a.before, []);
  a.offer = a.release("0.1.163");
  a.broken = true;
  await a.u.install();
  assert.equal(a.recovered, 1);
  assert.equal(a.u.state().status, "error");
  a.broken = false;
  await a.fire(900000);
  assert.equal(a.u.state().status, "waiting");
});

test("для администратора только коды ошибок, состояния идут по порядку, без потока процентов", async () => {
  const sent = [];
  let release;
  const report = createUpdateReporter(async (body) => {
    sent.push(body);
    if (sent.length === 1) await new Promise((resolve) => { release = resolve; });
  });
  const base = { auto: true, status: "downloading", next: "0.1.163", version: "0.1.162" };
  const first = report({ ...base, percent: 0 });
  for (let percent = 1; percent <= 59; percent++) await report({ ...base, percent });
  release();
  await first;
  assert.deepEqual(sent.map((s) => s.percent), [0, 50]);
  await report({ ...base, status: "error", code: "missing", error: "private details" });
  assert.deepEqual(sent.at(-1), { status: "error", next: "0.1.163", auto: true, error: "missing" });
});

// Настоящий NsisUpdater читает формат latest.yml, применяет stagingPercentage,
// складывает файл в кэш и возвращает путь. Сеть и запуск EXE заменены заглушками.
test("настоящий electron-updater: поэтапный выпуск, скачивание, пауза, установка из кэша", async (t) => {
  const { NsisUpdater } = require("electron-updater/out/NsisUpdater.js");
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "maid-update-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const config = path.join(dir, "app-update.yml");
  fs.writeFileSync(config, "updaterCacheDirName: test-cache\n");
  const u = new NsisUpdater(null, {
    isPackaged: true, baseCachePath: dir, userDataPath: dir, appUpdateConfigPath: config,
    name: "test", version: "0.1.162", whenReady: async () => {}, onQuit() {},
  });
  const bytes = Buffer.from("data only");
  const sha512 = crypto.createHash("sha512").update(bytes).digest("base64");
  const url = "Gornichnaya-Setup-0.1.163.exe";
  let percent = 100, hits = 0, install = null, timer;
  u.httpExecutor = {
    request: async () => JSON.stringify({ version: "0.1.163", path: url, files: [{ url, sha512, size: bytes.length }], sha512, stagingPercentage: percent }),
    download: async (from, file, options) => {
      assert.equal(from.pathname, "/desktop/" + url);
      assert.equal(options.sha512, sha512);
      hits++;
      fs.writeFileSync(file, bytes);
      return file;
    },
  };
  u.quitAndInstall = (...args) => { install = args; };
  const mod = { exports: {} };
  const load = (m) => m === "electron" ? { app: { getVersion: () => "0.1.162", isPackaged: true } }
    : m === "electron-updater" ? { autoUpdater: u } : require(m);
  new Function("require", "module", "setTimeout", "clearTimeout", fs.readFileSync(path.join(__dirname, "../src/updates.js"), "utf8"))(
    load, mod, (fn) => { timer = fn; }, () => { timer = null; },
  );
  const updates = mod.exports.createUpdates({
    automatic: () => true, feed: () => "https://unit.example/desktop/", canInstall: async () => true,
    onState() {}, beforeInstall: async () => true, log() {},
  });
  await updates.check();
  assert.equal(updates.state().status, "waiting", updates.state().error);
  assert.equal(install, null);
  percent = 0;
  await timer();
  assert.equal(updates.state().status, "latest");
  assert.equal(install, null);
  percent = 100;
  await updates.check();
  await timer();
  assert.equal(hits, 1);
  assert.deepEqual(install, [true, true]);
});
