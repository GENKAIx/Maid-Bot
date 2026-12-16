import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { UpdateRows } from "../src/screens/Widget.tsx";

type Props = ComponentProps<typeof UpdateRows>;
const show = (upd: Props["upd"], extra: Partial<Props> = {}) => renderToStaticMarkup(createElement(UpdateRows, {
  upd, saving: false, problem: "", run: () => {}, change: () => {}, ...extra,
}));

test("Настройки ПК: тихая установка ждёт паузы, ручные проверка и установка остаются доступны", () => {
  const html = show({ version: "0.1.1", next: "0.1.2", auto: true, status: "waiting" });
  assert.match(html, /role="switch" aria-checked="true" aria-label="Автоматически обновлять программу"/);
  for (const t of ["0.1.2 скачана", "Проверить", "Установить сейчас", "5 минут", "черновик"]) assert.ok(html.includes(t), t);
  assert.doesNotMatch(html, /disabled/);
  const busy = show({ version: "0.1.1", next: "0.1.2", auto: true, status: "downloading", percent: 13 });
  assert.match(busy, /13 %/);
  assert.doesNotMatch(busy, /Установить сейчас|Обновить до/);
  assert.match(busy, /<button [^>]+disabled=""[^>]*>Проверить/);
  assert.doesNotMatch(busy, /role="switch"[^>]*disabled/, "фоновое скачивание можно выключить");
});

test("Старый клиент и выключенное автообновление сохраняют обычную установку", () => {
  const available = { version: "0.1.1", next: "0.1.2", status: "available" } as const;
  for (const html of [show(available), show({ ...available, auto: true }, { change: undefined })]) {
    assert.doesNotMatch(html, /role="switch"/);
    assert.match(html, /Обновить до 0.1.2/);
  }
  const html = show({ ...available, auto: false }, { problem: "Не удалось сохранить настройку." });
  assert.match(html, /aria-checked="false"/);
  assert.match(html, /role="alert"/);
  assert.match(html, /Не удалось сохранить настройку/);
  assert.match(html, /Обновить до 0.1.2/);
});

test("Мост настроек передаёт флаг и защищает только изменённые текстовые поля", () => {
  const events: Record<string, (e: unknown) => void> = {};
  const calls: unknown[] = [];
  const changed: unknown[] = [];
  let bridge!: { setAutoUpdate: (enabled: boolean) => void };
  const source = readFileSync(new URL("../../desktop/src/preload-app.js", import.meta.url), "utf8");
  runInNewContext(source, {
    window: { addEventListener: (key: string, handler: typeof events[string]) => { events[key] = handler; } },
    document: { hidden: true, querySelectorAll: () => changed },
    require: () => ({
      contextBridge: { exposeInMainWorld: (_: string, api: typeof bridge) => { bridge = api; } },
      ipcRenderer: { invoke: (...args: unknown[]) => calls.push(args) },
    }),
  });
  bridge.setAutoUpdate(false);
  const target = { value: "Старый текст", defaultValue: "Старый текст", type: "textarea", matches: () => true, closest: () => null, dataset: {} as Record<string, string> };
  events.focusin({ target, type: "focusin" });
  assert.equal(target.dataset.updateBusy, undefined);
  target.value = target.defaultValue = "Изменение";
  events.input({ target, type: "input" });
  assert.equal(target.dataset.updateBusy, "true");
  target.value = "Старый текст";
  events.input({ target, type: "input" });
  assert.equal(target.dataset.updateBusy, undefined);
  target.type = "checkbox";
  events.input({ target, type: "input" });
  assert.equal(target.dataset.updateBusy, undefined);
  target.type = "password";
  events.input({ target, type: "input" });
  assert.equal(target.dataset.updateBusy, "true");
  target.value = "";
  changed.push(target);
  events.visibilitychange({});
  assert.equal(target.dataset.updateBusy, undefined, "поле очищено при отправке");
  assert.deepEqual(calls, [["app:update-auto", false]], "текст остаётся в окне");
});
