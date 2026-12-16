// Проверка и скачивание не означают, что уже можно перезапускать программу.
// electron-updater выбирает выпуск по stagingPercentage. Даже скачанный выпуск
// повторно проверяем перед тихой установкой: за время ожидания его могли остановить.
const { app } = require("electron");
const { createHash } = require("node:crypto");
const { createReadStream } = require("node:fs");

const RETRY_MS = 15 * 60_000;
const WAIT_MS = 30_000;

function failure(e, phase) {
  const m = String(e?.message ?? e);
  if (/ENOSPC|EACCES|EPERM/.test(m)) return { code: "storage", error: "Не удалось записать обновление на диск." };
  if (/404|Cannot find latest\.yml|ENOENT/i.test(m)) return { code: "missing", error: "На сервере пока нет этой версии программы." };
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|net::|getaddrinfo/i.test(m)) return { code: "network", error: "Сервер не отвечает. Проверьте интернет." };
  const error = phase === "download" ? "Не удалось скачать обновление."
    : phase === "install" ? "Не удалось установить обновление." : "Не удалось проверить обновления.";
  return { code: phase, error };
}

// Обычный установщик из нашего канала. Сверяем и файл, который мог долго ждать в кэше.
function installer(info) {
  const f = info.files?.[0];
  if (!/^\d+\.\d+\.\d+$/.test(info.version) || info.files?.length !== 1 || info.packages ||
      f?.url !== "Gornichnaya-Setup-" + info.version + ".exe" || !/^[A-Za-z0-9+/]{86}==$/.test(f.sha512)) {
    throw new Error("Неизвестный формат установщика");
  }
  return f.sha512;
}
async function verifyFile(file, sha512) {
  const hash = createHash("sha512");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (hash.digest("base64") !== sha512) throw new Error("Изменился установщик");
}

function createUpdates({ feed, onState, beforeInstall, closeWindows = async () => {}, log, automatic = () => false, canInstall = async () => false, recover = () => {} }) {
  /** @type {{version: string, status: string, next?: string, percent?: number, error?: string, code?: string}} */
  let state = { version: app.getVersion(), status: app.isPackaged ? "idle" : "dev" };
  let updater = null;
  let timer = null;
  let active = false;
  let manual = false;
  let token = null;
  let cached = null;
  let installing = false;

  function view() {
    const auto = automatic();
    return { ...state, auto, silent: auto && !manual };
  }
  function set(status, extra = {}) {
    state = { version: state.version, status, ...extra };
    onState(view());
  }
  function schedule(fn, ms) {
    clearTimeout(timer);
    timer = setTimeout(fn, ms);
  }
  function fail(e, phase) {
    const why = failure(e, phase);
    log("обновление:", why.code);
    manual = false;
    if (phase === "install") {
      cached = null;
      if (installing) recover();
      installing = false;
    }
    set("error", { next: state.next, ...why });
    schedule(() => check(), RETRY_MS);
  }
  function load() {
    if (updater) return updater;
    ({ autoUpdater: updater } = require("electron-updater"));
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false; // не обходить выключатель и ожидание при обычном выходе
    updater.disableWebInstaller = true;
    updater.disableDifferentialDownload = true;
    updater.logger = { info() {}, warn: (m) => log("обновление:", m), error: (m) => log("обновление:", m), debug() {} };
    updater.on("download-progress", ({ percent }) => {
      if (state.status !== "downloading" || !Number.isFinite(percent)) return;
      const n = Math.min(100, Math.max(0, Math.round(percent)));
      if (state.percent !== n) set("downloading", { next: state.next, percent: n });
    });
    updater.on("error", (e) => {
      // Проверка и скачивание также отклоняют Promise. У quitAndInstall только событие.
      if (installing) fail(e, "install");
    });
    return updater;
  }

  function wait(next) {
    if (!automatic()) return set("available", { next });
    set("waiting", { next, percent: 100 });
    schedule(tryIdle, WAIT_MS);
  }
  async function tryIdle() {
    if (active || state.status !== "waiting" || !automatic()) return;
    let idle = false;
    try { idle = await canInstall(); } catch { /* не уверены — ждём */ }
    if (active || state.status !== "waiting" || !automatic()) return;
    if (idle) return check(true);
    schedule(tryIdle, WAIT_MS);
  }

  async function check(idle = false) {
    if (state.status === "dev" || installing || active) return view();
    active = true;
    clearTimeout(timer);
    let phase = "check";
    const source = feed();
    try {
      set("checking", { next: state.next });
      const u = load();
      u.setFeedURL({ provider: "generic", url: source });
      const result = await u.checkForUpdates();
      if (source !== feed()) throw new Error("Сменился сервер");
      if (!result?.isUpdateAvailable) {
        cached = null;
        set("latest");
        return view();
      }
      const next = result.updateInfo.version;
      if (!manual && !automatic()) {
        set("available", { next });
        return view();
      }
      const sha512 = installer(result.updateInfo);
      if (cached?.sha512 !== sha512 || cached.next !== next || cached.source !== source) {
        cached = null;
        phase = "download";
        token = result.cancellationToken;
        set("downloading", { next, percent: 0 });
        const [file] = await u.downloadUpdate(token);
        token = null;
        cached = { next, sha512, source, file };
        idle = false; // пока файл качался, за ПК уже могли вернуться
      }
      if (!manual && (!idle || !automatic())) {
        wait(next);
        return view();
      }
      phase = "install";
      try {
        await verifyFile(cached.file, sha512);
      } catch (e) {
        // В том же процессе electron-updater считает уже скачанный файл проверенным.
        // Через 15 минут нужен новый файл, а не та же испорченная копия.
        await u.downloadedUpdateHelper?.clear();
        throw e;
      }
      if (source !== feed()) throw new Error("Сменился сервер");
      const ready = await beforeInstall(next, !manual, () => source === feed() && (manual || automatic()));
      if (ready === false) {
        wait(next);
      } else {
        installing = true;
        set("ready", { next, percent: 100 });
        await closeWindows();
        log("обновление: ставлю", next);
        u.quitAndInstall(true, true);
      }
    } catch (e) {
      if (phase === "download" && token?.cancelled) {
        if (automatic()) schedule(() => check(), 0);
        set("available", { next: state.next });
      } else fail(e, phase);
    } finally {
      token = null;
      active = false;
      if (!installing) manual = false;
    }
    return view();
  }

  function install() {
    if (installing || state.status === "dev" || state.status === "downloading") return view();
    manual = true;
    return check();
  }

  function preferenceChanged() {
    if (!automatic() && !manual && !installing) {
      token?.cancel();
      if (state.status === "waiting") {
        clearTimeout(timer);
        set("available", { next: state.next });
      } else onState(view());
    } else if (automatic() && ["available", "error", "idle"].includes(state.status)) {
      void check();
    } else onState(view());
    return view();
  }

  function failedInstall(next) {
    state = { ...state, next };
    fail(new Error("Версия не изменилась"), "install");
  }
  return { state: view, check: () => check(), install, preferenceChanged, failedInstall };
}

module.exports = { createUpdates };
