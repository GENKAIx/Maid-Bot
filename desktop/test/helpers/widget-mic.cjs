// Обе формы виджета с общим таймером и записью. Реальные обработчики mic.js, заглушки только для DOM и микрофона.
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { RENDERER } = require("./widget-src.cjs");
const read = (file) => fs.readFileSync(path.join(RENDERER, file), "utf8");
const syncSend = read("chat.js").match(/\nfunction syncSend\(\) \{[^]*?\n\}/)[0];
const source = read("mic.js");

function micPage(options) {
  const nodes = new Map();
  function $(selector) {
    if (nodes.has(selector)) return nodes.get(selector);
    const classes = new Set();
    const node = {
      value: "", handlers: {},
      classList: {
        contains: (name) => classes.has(name),
        toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
      },
      setAttribute(name, val) { this[name] = val; },
      removeAttribute(name) { delete this[name]; },
      addEventListener(type, listener) { this.handlers[type] = listener; },
      prepend(el) { el.parentElement = this; },
      closest: (s) => s === selector ? node : null,
      querySelector: $,
    };
    nodes.set(selector, node);
    return node;
  }
  $("#chat").prepend($("#micBar"));
  const ctx = vm.createContext({
    $, document: $("document"), chatBox: $("#chat"), chatInput: $("#chatInput"),
    pictures: [], collapsed: false, syncMarks() {}, clearInterval() {}, setInterval() { return 1; },
    play() {}, say() {}, enqueue() {}, crypto: { randomUUID: () => "id" }, ...options,
  });
  vm.runInContext(`${syncSend}\n${source}`, ctx);
  return ctx;
}
module.exports = { micPage };
