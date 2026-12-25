// Частоту писем меняют в персонализации. Проверяем автоматический показ каждого вида в виджете.
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");
const src = widgetSrc().replace(/\r\n/g, "\n");
const ctx = vm.createContext({
  ibDay: () => "2026-12-25", ibToday: () => "2026-12-25", ibPlanKey: () => null,
  ibShown: n => n.text, softReminder: () => false, morningParse: () => null, noticeLabel: n => n.kind,
  noticeMood: () => null, mailButtons: () => [], say: (_, opts) => { ctx.last = opts; },
});
for (const name of ["startButtons", "noticeDetails", "sayNotice"]) {
  const part = src.match(new RegExp("\\nfunction " + name + "\\([^]*?\\n\\}\\n"));
  assert.ok(part, name);
  vm.runInContext(part[0], ctx);
}
for (const kind of ["morning", "tomorrow", "evening", "date", "game", "note", "weather", "other"]) {
  ctx.sayNotice({ kind, id: 10, text: "☂ С пяти дождь" });
  assert.equal(ctx.last.buttons.length, kind === "evening" ? 1 : 0, kind);
  if (kind === "evening") assert.equal(ctx.last.buttons[0].text, "Спасибо");
}
assert.doesNotMatch(src, /\/api\/letters\/less|text: "Реже такое"/);
console.log("OK: у писем нет кнопок частоты");
