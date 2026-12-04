import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { z } from "zod";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { Pipeline } from "../src/pipeline.ts";

// Ревью Б-12 (zod 3 — «исчерпание памяти», GHSA-mrhx-c7xc-m3w5): слишком длинный список проверялся поэлементно, на каждый
// неверный элемент — своя ошибка, и ответ 400 на тело в 1 МБ весил 21 МБ. С zod 4.6.7 список длиннее max() отсекается сразу:
// одна ошибка, короткий ответ.

test("zod не ниже 4.6.7 (исправлена уязвимость длинных списков)", () => {
  const { version } = createRequire(import.meta.url)("zod/package.json") as { version: string };
  const [maj, min, patch] = version.split(".").map(Number);
  assert.ok(maj > 4 || (maj === 4 && (min > 6 || (min === 6 && patch >= 7))), `zod ${version}`);
});

test("список длиннее max() — одна ошибка, без проверки каждого элемента", () => {
  const r = z.array(z.number().int().positive()).max(2000).safeParse(new Array(100_000).fill(0));
  assert.equal(r.success, false);
  assert.equal(r.error!.issues.length, 1);
});

test("POST /api/tasks/order с огромным списком — короткий 400", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", "UTC");
  await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}") }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const login = await fetch(`${base}/api/login`, { method: "POST", body: JSON.stringify({ login: "owner", password: "secret-pass-1" }) });
    const { token } = (await login.json()) as { token: string };
    // ~1 МБ: 499 000 нулей — каждый не проходит positive(), и список в 250 раз длиннее разрешённого.
    const body = `{"ids":[${new Array(499_000).fill("0").join(",")}]}`;
    const t0 = Date.now();
    const r = await fetch(`${base}/api/tasks/order`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body });
    const text = await r.text();
    assert.equal(r.status, 400);
    assert.ok(text.length < 2_000, `ответ ${text.length} символов`);
    assert.ok(Date.now() - t0 < 5_000, "разбор не тянется секундами");
  } finally {
    server.close();
    await store.close();
  }
});
