import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Синхронизация экранов с формами и уведомлений устройства (01.12.2026): «Настройки» и «Персонализация» перечитываются, когда
// данные поменяли где-то ещё, но не пока курсор в поле (remote.ts); решённые уведомления push закрываются (push.ts closeSettled).

test("remote: «вводят» — курсор в поле ввода, списке или редактируемом блоке", async () => {
  const { typing } = await import("../src/remote.ts");
  assert.equal(typing({ activeElement: { tagName: "INPUT" } as Element }), true);
  assert.equal(typing({ activeElement: { tagName: "SELECT" } as Element }), true);
  assert.equal(typing({ activeElement: { tagName: "DIV", isContentEditable: true } as unknown as Element }), true);
  assert.equal(typing({ activeElement: { tagName: "BUTTON" } as Element }), false);
  assert.equal(typing({ activeElement: null }), false);
});

test("remote: «Настройки», «Характер» и «О вас» перечитываются по версии данных", () => {
  const read = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
  for (const f of ["screens/Settings.tsx", "screens/MaidSettings.tsx", "screens/AboutYou.tsx"]) assert.match(read(f), /useRemoteReload\(version, /, `${f} не перечитывается`);
  const app = read("App.tsx");
  assert.match(app, /<Persona version=\{version\}/);
  assert.match(app, /<SettingsTabs tab=\{arg\} version=\{version\}/);
  assert.match(app, /closeSettled\(\)/, "сайт не закрывает решённые уведомления");
});

test("push: решённые уведомления закрываются, остальные и «maid-ack» — нет", async () => {
  const closed: string[] = [];
  const note = (tag: string) => ({ tag, close: () => closed.push(tag) });
  let asked: string[] = [];
  Object.assign(globalThis, {
    window: { PushManager: function () {}, Notification: function () {} },
    localStorage: { getItem: () => "tok-123", removeItem() {}, setItem() {} },
    fetch: async (_p: string, o: { body: string }) => {
      asked = JSON.parse(o.body).tags;
      const body = { settled: ["maid-plan:17:00 — Крем"] };
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
    },
  });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
    userAgent: "", serviceWorker: { getRegistration: async () => ({ getNotifications: async () => [note("maid-plan:17:00 — Крем"), note("maid-habit:1:2026-12-01"), note("maid-ack"), note("other")] }) },
  } });
  const { closeSettled } = await import("../src/push.ts");
  assert.equal(await closeSettled(), 1);
  assert.deepEqual(asked, ["maid-plan:17:00 — Крем", "maid-habit:1:2026-12-01"], "спросили не о своих уведомлениях");
  assert.deepEqual(closed, ["maid-plan:17:00 — Крем"]);
});
