import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { CATALOG_DIR, readCatalog } from "../src/catalog.ts";
import { config } from "../src/config.ts";
import { Store } from "../src/db.ts";
import { Pipeline } from "../src/pipeline.ts";

// Справочник для разработки — только админу (ревью И-06, 04.12.2026): главы web/src/catalog/NN-имя.md в сборку сайта не входят,
// сайт берёт их через GET /api/admin/catalog — не админу 404 (как вся админка), админу без кода 403, с кодом — главы.

const OWNER = "1001", FRIEND = "2002";

test("справочник: не админу 404, админу без кода 403, с кодом — главы с шапкой", async () => {
  config.allowedChatIds.splice(0, Infinity, OWNER, FRIEND);
  config.adminChatIds.splice(0, Infinity);
  const store = await Store.open(":memory:");
  await store.createUser({ login: "owner", passwordHash: await hashPassword("owner-pass-1"), tz: "Europe/Moscow", chatId: OWNER });
  await store.createUser({ login: "friend", passwordHash: await hashPassword("friend-pass-1"), tz: "Europe/Moscow", chatId: FRIEND });
  const codes: string[] = [];
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}"), adminCode: async (_u, t) => void codes.push(t.match(/\d{6}/)![0]) }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (p: string, token: string, body?: unknown) => {
    const r = await fetch(base + p, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json().catch(() => ({}))) as { chapters?: { name: string; text: string }[] } };
  };
  const login = async (l: string, pw: string) => (await (await fetch(base + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ login: l, password: pw }) })).json()).token as string;
  try {
    const owner = await login("owner", "owner-pass-1"), friend = await login("friend", "friend-pass-1");
    const f = await call("/api/admin/catalog", friend);
    assert.equal(f.status, 404, "не админу — как будто адреса нет");
    assert.equal(f.body.chapters, undefined);
    assert.equal((await call("/api/admin/catalog", owner)).status, 403, "админу без кода — нет");
    assert.equal((await call("/api/admin/code", owner, {})).status, 200);
    assert.equal((await call("/api/admin/confirm", owner, { code: codes[0] })).status, 200);
    const ok = await call("/api/admin/catalog", owner);
    assert.equal(ok.status, 200);
    const names = ok.body.chapters!.map((c) => c.name);
    assert.ok(names.includes("01-ustroystvo") && names.includes("08-dannye"), names.join(","));
    assert.deepEqual(names, [...names].sort(), "по порядку");
    assert.ok(names.every((n) => /^\d+-/.test(n)), "только главы NN-имя, без прочих файлов папки");
    assert.match(ok.body.chapters![0].text, /^---\r?\ntitle:/, "с шапкой главы как есть");
  } finally {
    server.close();
    await store.close();
  }
});

test("справочник: папка — web/src/catalog; чужие файлы (не NN-имя.md) не берутся, нет папки — пусто", async () => {
  assert.equal(path.relative(path.resolve(import.meta.dirname, "../../web/src/catalog"), CATALOG_DIR), "");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maid-catalog-"));
  try {
    fs.writeFileSync(path.join(dir, "02-b.md"), "второй");
    fs.writeFileSync(path.join(dir, "01-a.md"), "первый");
    fs.writeFileSync(path.join(dir, "m9.json"), "{}");
    fs.writeFileSync(path.join(dir, "README.md"), "нет");
    assert.deepEqual(await readCatalog(dir), [{ name: "01-a", text: "первый" }, { name: "02-b", text: "второй" }]);
    assert.deepEqual(await readCatalog(path.join(dir, "нет")), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("справочник: в образе Docker главы лежат рядом с сервером (иначе на боевом сервере справочник пуст)", () => {
  const docker = fs.readFileSync(path.resolve(import.meta.dirname, "../../Dockerfile"), "utf8");
  const check = docker.split(/^FROM \S+ AS check\s*$/im)[1]?.split(/^(?:FROM|RUN) /im)[0] ?? "";
  assert.match(check, /^COPY Dockerfile \.[/]?\s*$/m, "этап проверки должен получить Dockerfile для этого теста");
  const last = docker.slice(docker.lastIndexOf("\nFROM "));
  assert.match(last, /^COPY web\/src\/catalog\/\*\.md web\/src\/catalog\/$/m);
});
