import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { guardReset, ScreenFailed, ScreenGuard } from "../src/ScreenGuard.tsx";

// Страховка экрана (ревью Д-14): упал экран — плашка «Этот экран не открылся» с «Повторить» и «На Сегодня», а не чёрное окно;
// переход на другой адрес сбрасывает сбой. Меню и строка ввода вне страховки (App.tsx оборачивает только .content).

test("страховка: сбой отрисовки — состояние «упал», плашка с двумя кнопками и role=alert", () => {
  assert.deepEqual(ScreenGuard.getDerivedStateFromError(), { failed: true });
  const html = renderToStaticMarkup(createElement(ScreenFailed, { onRetry: () => {}, onHome: () => {} }));
  assert.match(html, /role="alert"/);
  assert.match(html, /Этот экран не открылся/);
  assert.match(html, />Повторить</);
  assert.match(html, />На Сегодня</);
  // Работающий экран страховка не трогает.
  assert.equal(renderToStaticMarkup(createElement(ScreenGuard, { resetKey: "/" }, createElement("p", null, "экран"))), "<p>экран</p>");
});

test("страховка: другой адрес сбрасывает сбой, тот же — нет", () => {
  assert.equal(guardReset(true, "/settings/widget", "/notes"), true);
  assert.equal(guardReset(true, "/settings/widget", "/settings/program"), true, "вкладка того же раздела — тоже другой экран");
  assert.equal(guardReset(true, "/notes", "/notes"), false);
  assert.equal(guardReset(false, "/notes", "/history"), false);
});
