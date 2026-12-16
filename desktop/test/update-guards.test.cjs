const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { canAutoInstall, systemReady } = require("../src/update-guards.js");

function windowFor(context = {}) {
  const document = { readyState: "complete", querySelector: () => null, ...context.document };
  return {
    webContents: {
      isLoadingMainFrame: () => false, isCrashed: () => false, isDestroyed: () => false,
      executeJavaScript: async (code) => vm.runInNewContext(code, { ...context, document }),
    },
    isDestroyed: () => false, isVisible: () => false, isMinimized: () => false,
  };
}
function idlePc() {
  return {
    powerMonitor: { getSystemIdleTime: () => 300 },
    widget: windowFor({ widgetCanRestart: () => true }),
    settings: { widget: { show: true } },
    busy: () => false, ready: () => true,
  };
}

test("Перезапуск только после пяти минут простоя и при работающем виджете либо отключённом показе", async () => {
  const p = idlePc();
  for (const n of [0, 299, NaN, Infinity, undefined]) {
    p.powerMonitor.getSystemIdleTime = () => n;
    assert.equal(await canAutoInstall(p), false);
  }
  p.powerMonitor.getSystemIdleTime = () => 300;
  assert.equal(await canAutoInstall(p), true);
  assert.equal(await canAutoInstall({ ...p, busy: () => true }), false);
  p.widget = null;
  assert.equal(await canAutoInstall(p), false);
  p.settings.widget.show = false;
  assert.equal(await canAutoInstall(p), true);
});

test("Не прерываем игру, презентацию, полный экран. Без согласия или на паузе не запрашиваем имя окна", () => {
  let probes = 0;
  const game = ({ withSite }) => { assert.equal(withSite, false); probes++; return { name: "Dota2" }; };
  const tracker = { enabled: true, games: ["dota2.exe"] };
  for (const state of [null, 0, 2, 3, 4, 6, 7, 42]) assert.equal(systemReady(tracker, () => state, game), false);
  assert.equal(systemReady(tracker, () => 1, game), true);
  assert.equal(systemReady({ ...tracker, enabled: false }, () => 5, game), true);
  assert.equal(systemReady({ ...tracker, pauseUntil: Date.now() + 60000 }, () => 5, game), true);
  assert.equal(probes, 0);
  assert.equal(systemReady(tracker, () => 5, game), false);
  assert.equal(probes, 1);
  assert.equal(systemReady(tracker, () => 5, () => ({ name: "editor" })), true);
  assert.equal(systemReady(tracker, () => 5, () => ({ name: "?" })), false);
  assert.equal(systemReady(tracker, () => 5, () => null), false);
});

test("За время опроса окон могла вернуться активность или начаться игра", async () => {
  const p = idlePc();
  let ready = true;
  p.ready = () => ready;
  p.widget.webContents.executeJavaScript = async () => { ready = false; return true; };
  assert.equal(await canAutoInstall(p), false);
  ready = true;
  p.widget.webContents.executeJavaScript = async () => { p.powerMonitor.getSystemIdleTime = () => 1; return true; };
  assert.equal(await canAutoInstall(p), false);
  p.powerMonitor.getSystemIdleTime = () => 305;
  p.widget.webContents.executeJavaScript = async () => { p.widget.webContents.isLoadingMainFrame = () => true; return true; };
  assert.equal(await canAutoInstall(p), false);
});

test("Не закрываем зависшее окно, ошибку и неизвестный ответ проверяем позже", async () => {
  const p = idlePc();
  for (const check of [() => { throw Error("окно закрыто"); }, () => Promise.reject(Error("reload")), () => "true", () => null]) {
    p.widget.webContents.executeJavaScript = check;
    assert.equal(await canAutoInstall(p), false);
  }
  p.widget.webContents.executeJavaScript = () => new Promise(() => {});
  assert.equal(await canAutoInstall(p), false);
  p.widget = windowFor({ widgetCanRestart: () => true });
  assert.equal(await canAutoInstall(p), true);
});

test("Черновики, отправка и микрофон защищены и после сворачивания, крестика и ухода из быстрой записи", async () => {
  const p = idlePc();
  const quickInput = { disabled: false };
  p.quick = windowFor({ document: { querySelector: (s) => s === "#t" ? quickInput : null } });
  p.quick.isVisible = () => true;
  assert.equal(await canAutoInstall(p), false);
  p.quick.isVisible = () => false;
  quickInput.disabled = true;
  assert.equal(await canAutoInstall(p), false);
  quickInput.disabled = false;
  const field = { value: "" };
  let busy = "";
  p.mainWin = windowFor({ document: { querySelector: (s) =>
    s === "#root > *" ? {} : s === ".composer textarea" ? field : busy && s.includes(busy) ? {} : null } });
  p.mainWin.isVisible = () => true;
  assert.equal(await canAutoInstall(p), false);
  p.mainWin.isMinimized = () => true;
  assert.equal(await canAutoInstall(p), true);
  field.value = "неотправленная запись";
  assert.equal(await canAutoInstall(p), false);
  p.mainWin.isVisible = () => false;
  assert.equal(await canAutoInstall(p), false);
  field.value = "";
  for (busy of ["[role=dialog]", ".composer.recording", ".composer .mic:disabled", ".composer .pics", "[data-update-busy", ".adm-tf-draft", ".toast.ask"]) {
    assert.equal(await canAutoInstall(p), false, busy);
  }
  busy = "";
  assert.equal(await canAutoInstall(p), true);
});

test("Локальная форма настроек без сети защищает ввод и запись голоса", async () => {
  const p = idlePc();
  const login = { value: "", defaultValue: "" }, voice = { on: false };
  const server = { value: "https://example.test", defaultValue: "https://example.test" };
  p.mainWin = windowFor({ Voice: voice, document: {
    querySelector: (s) => s === "#composer" ? {} : null, querySelectorAll: () => [login, server],
  } });
  p.mainWin.isLocal = true;
  assert.equal(await canAutoInstall(p), true);
  login.value = "draft";
  assert.equal(await canAutoInstall(p), false);
  login.value = "";
  voice.on = true;
  assert.equal(await canAutoInstall(p), false);
});

test("Виджет не отдаёт готовность во время напоминания, черновика, голосового сообщения и несохранённых операций", async () => {
  const source = fs.readFileSync(path.join(__dirname, "../renderer/widget.js"), "utf8");
  const code = source.match(/function widgetCanRestart\(\) \{[^]*?\n\}/)[0];
  const p = idlePc();
  const idle = {
    state: "sleep", touring: false, ubOn: () => false, widgetPranks: { active: false }, ibAlarmOn: () => false,
    document: { querySelector: () => null }, $: () => ({ value: "", classList: { contains: () => true } }),
    Voice: { on: false }, chatInput: { value: "" }, pictures: [], pumping: false, failFlushing: false, failQueue: [],
    outbox: [], obOnDisk: (m) => m.saved, hgSending: false, taskBinBusy: false, miniSaving: false, miniRateBusy: false,
    habitPending: new Map(),
  };
  const check = (patch) => {
    p.widget = windowFor({ widgetCanRestart: vm.runInNewContext(`(${code})`, { ...idle, ...patch }) });
    return canAutoInstall(p);
  };
  assert.equal(await check({}), true);
  for (const patch of [
    { Voice: { on: true } }, { chatInput: { value: "текст" } }, { pictures: [{}] }, { state: "think" },
    { ibAlarmOn: () => true }, { ubOn: () => true }, { widgetPranks: { active: true } }, { touring: true },
    { failQueue: [() => {}] }, { outbox: [{ state: "later" }] }, { outbox: [{ state: "sending", saved: true }] },
    { habitPending: new Map([[1, { n: 1 }]]) },
  ]) assert.equal(await check(patch), false);
  for (const open of ["#bubble", "#modePanel", "#planClock", "#chatHist", "#miniInput", "#amendInput", "#rlLogin", "#rlPass", "#rlServer"]) {
    const $ = (id) => ({ value: id === open ? "текст" : "", classList: { contains: () => id !== open } });
    assert.equal(await check({ $ }), false, open);
  }
  assert.equal(await check({ outbox: [{ state: "later", saved: true }] }), true);
});
