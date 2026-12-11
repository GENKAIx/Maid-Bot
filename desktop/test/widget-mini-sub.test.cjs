// Подгонка второй строки свёрнутого виджета: прогресс, завтрашний план и статус связи.
const vm = require("node:vm");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { widgetSrc } = require("./helpers/widget-src.cjs");

const widget = widgetSrc();

test("показывает прогноз, пока хватает места, и возвращает счёт после сбоя связи", () => {
  const declaration = widget.match(/\nlet miniLines = .*/)?.[0];
  const fn = widget.match(/\nfunction fitMiniSub\([^]*?\n\}/)?.[0];
  assert.ok(declaration && fn);
  const el = { textContent: "", clientWidth: 136, classes: new Set(), classList: {
    toggle: (c, on) => on ? el.classes.add(c) : el.classes.delete(c),
  }, get scrollWidth() { return Math.round(this.textContent.length * 6.6); } };
  const ctx = { $: () => el, netParts: () => ctx.net ?? null };
  vm.runInNewContext(declaration + fn + "\nthis.fit = (lines) => { miniLines = lines; fitMiniSub(); };", ctx);

  const full = "6 из 8 · завтра 10:00 · Созвон";
  const progress = "6 из 8";
  const lines = [full, progress];
  ctx.fit(lines);
  assert.equal(el.textContent, progress);
  el.clientWidth = 250;
  ctx.fit(lines);
  assert.equal(el.textContent, full);
  el.clientWidth = 136;
  ctx.net = { head: "Нет связи", at: "22:05" };
  ctx.fit(lines);
  assert.equal(el.textContent, "Нет связи · 22:05");
  assert.ok(el.classes.has("net"));
  el.clientWidth = 65;
  ctx.fit(lines);
  assert.equal(el.textContent, "Нет связи");
  el.clientWidth = 250;
  ctx.fit(lines);
  assert.equal(el.textContent, "Нет связи · данные на 22:05");
  ctx.net = null;
  ctx.fit(lines);
  assert.equal(el.textContent, full);
  assert.ok(!el.classes.has("net"));
  ctx.fit([]);
  assert.equal(el.textContent, "");
  el.clientWidth = 0;
  ctx.fit(lines);
  assert.equal(el.textContent, full);
});

test("подгоняет строку после обновления, сворачивания и загрузки шрифта", () => {
  const fold = widget.match(/\nfunction setCollapsed\([^]*?\n\}/)?.[0] ?? "";
  const mini = widget.match(/\nfunction renderMini\([^]*?\n\}/)?.[0] ?? "";
  assert.match(fold, /fitMiniSub\(\)/);
  assert.match(widget, /^document\.fonts\?\.ready\.then\(fitMiniSub\);$/m);
  assert.match(mini, /miniLines = view\.lines;\s*fitMiniSub\(\)/);
});
