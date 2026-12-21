// Записываем через обработчики свёрнутого виджета. Разворачивания карточки в окружении нет.
const test = require("node:test");
const assert = require("node:assert/strict");
const { micPage } = require("./helpers/widget-mic.cjs");
const { RENDERER } = require("./helpers/widget-src.cjs");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const tick = () => new Promise(setImmediate);
function mini(options = {}) {
  const sent = [], said = [];
  const Voice = {
    on: false, seconds: 1, hushed: false,
    async start(limit) { this.on = true; this.limit = limit; },
    async stop() { this.on = false; return { mime: "audio/webm", audio: "AAAA" }; },
    async cancel() { this.on = false; },
    clock: () => "0:01", wave(canvas) { this.canvas = canvas; },
    ...options,
  };
  const ctx = micPage({ Voice, collapsed: true, enqueue: (...args) => sent.push(args), say: (...args) => said.push(args) });
  const { $ } = ctx;
  const click = (id = "#miniMic") => {
    $(id).handlers.click({ preventDefault() {} });
    return tick();
  };
  const press = (key) => {
    ctx.document.handlers.keydown({ key, target: $("#miniMic"), preventDefault() {} });
    return tick();
  };
  return { ctx, $, sent, said, click, press, Voice };
}

test("голосовое в карточке → таймер, волна и отправка без потери черновика", async () => {
  const { ctx, $, click, sent, Voice } = mini();
  $("#miniInput").value = "черновик";
  await click();
  assert.ok($("#miniAsk").classList.contains("recording"));
  assert.equal($("#micBar").parentElement, $("#miniAsk"));
  assert.equal($(".rec-time").textContent, "0:01");
  assert.equal(Voice.canvas, $(".rec-wave"));
  assert.equal($("#miniMic")["aria-label"], "Отправить запись");
  await click();
  assert.equal(sent.length, 1);
  const [path, body, , compact] = sent[0];
  assert.equal(path, "/api/voice");
  assert.deepEqual({ ...body }, { id: "id", audio: "AAAA", mime: "audio/webm" });
  assert.ok(compact && ctx.collapsed);
  assert.equal($("#miniInput").value, "черновик");
  assert.equal($("#miniMic")["aria-label"], "Записать голосом");
  assert.ok(!$("#miniAsk").classList.contains("recording"));
});

test("общая полоса при смене размера, отмена корзиной или Esc, отправка Enter и по лимиту", async () => {
  const { ctx, $, click, press, sent, Voice } = mini();
  await click();
  ctx.collapsed = false;
  ctx.placeMicBar();
  assert.equal($("#micBar").parentElement, $("#chat"));
  ctx.collapsed = true;
  ctx.placeMicBar();
  assert.equal($("#micBar").parentElement, $("#miniAsk"));
  await click(".rec-trash");
  assert.ok(!Voice.on);
  await click();
  await press("Escape");
  assert.equal(sent.length, 0);
  assert.ok(!Voice.on);
  await click();
  await press("Enter");
  await click();
  await Voice.limit();
  assert.equal(sent.length, 2);
  assert.ok(sent.every((args) => args[3]));
});

test("пока пользователь даёт доступ, повторный клик не запрашивает второй поток, Esc отменяет", async () => {
  let resolve, attempts = 0;
  const { click, press, sent, Voice } = mini({
    async start() { attempts++; await new Promise((done) => { resolve = done; }); this.on = true; },
  });
  await click();
  await click();
  await press("Escape");
  resolve();
  await tick();
  assert.equal(attempts, 1);
  assert.equal(sent.length, 0);
  assert.ok(!Voice.on);
});

test("повторные клики и Enter, пока читается запись, не запускают новый захват и не дублируют отправку", async () => {
  let release, starts = 0;
  const { click, press, sent, Voice } = mini({
    async start() { starts++; this.on = true; },
    async stop() { this.on = false; return new Promise((done) => { release = done; }); },
  });
  await click();
  await click();
  await Promise.all(Array.from({ length: 10 }, (_, i) => i % 2 ? press("Enter") : click()));
  release({ audio: "AAAA", mime: "audio/webm" });
  await tick();
  assert.equal(starts, 1);
  assert.equal(sent.length, 1);
  assert.ok(!Voice.on);
});

test("отказ в доступе и тишина сообщаются в облачке без отправки", async () => {
  const { click, sent, said } = mini({
    async start() { throw new Error("доступ запрещён"); },
  });
  await click();
  assert.match(said[0][0], /Нет доступа/);
  assert.ok(said[0][1].stay && !sent.length);
  const silent = mini({ async stop() { this.on = false; return { silent: true }; } });
  await silent.click();
  await silent.click();
  assert.ok(silent.said[0][1].stay && !silent.sent.length);
});

test("при сбое запуска MediaRecorder микрофон сразу освобождается", async () => {
  let stopped = 0;
  const stream = { getTracks: () => [{ stop() { stopped++; } }] };
  const source = fs.readFileSync(path.join(RENDERER, "voice.js"), "utf8");
  const voice = vm.runInNewContext(source + "\nVoice", {
    navigator: { mediaDevices: { getUserMedia: async () => stream } },
    MediaRecorder: class {
      static isTypeSupported() { return true; }
      start() { throw new Error("Сбой записи"); }
    },
  });
  await assert.rejects(voice.start(), /Сбой записи/);
  assert.equal(stopped, 1);
  assert.ok(!voice.on);
});
