import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import zlib from "node:zlib";
import { createApi, staticCacheControl } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { clearCompressedCache, compressedCacheStats, pickEncoding, sendBody } from "../src/compress.ts";
import { Store } from "../src/db.ts";
import { Pipeline } from "../src/pipeline.ts";

// Пачка 7 ревью: сжатие ответов (С-09) и кэш картинок Рины и эмодзи с ETag/304 (С-08).

type Raw = { status: number; headers: http.IncomingHttpHeaders; body: Buffer };
/** Запрос без автоматической распаковки (fetch прячет сжатие) — видно, что пришло по сети. */
function raw(base: string, p: string, headers: Record<string, string> = {}, method = "GET"): Promise<Raw> {
  return new Promise((ok, fail) => {
    const r = http.request(`${base}${p}`, { method, headers }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (c: Buffer) => parts.push(c));
      res.on("end", () => ok({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts) }));
    });
    r.on("error", fail);
    r.end();
  });
}
const unpack = (r: Raw) =>
  r.headers["content-encoding"] === "br" ? zlib.brotliDecompressSync(r.body)
  : r.headers["content-encoding"] === "gzip" ? zlib.gunzipSync(r.body) : r.body;

test("сжатие: какой способ выбрать по Accept-Encoding", () => {
  assert.equal(pickEncoding("gzip, deflate, br"), "br");
  assert.equal(pickEncoding("gzip"), "gzip");
  assert.equal(pickEncoding("br;q=0, gzip;q=0.5"), "gzip");
  assert.equal(pickEncoding("identity"), null);
  assert.equal(pickEncoding(undefined), null);
  assert.equal(pickEncoding("*"), "br");
  assert.equal(pickEncoding("*, br;q=0"), "gzip");
  assert.equal(pickEncoding("gzip;q=0"), null);
});

test("сжатие: срок кэша файлов сайта — сборка навсегда, картинки Рины и эмодзи сутки, остальное с вопросом", () => {
  assert.match(staticCacheControl("/assets/index-abc.js"), /immutable/);
  assert.equal(staticCacheControl("/maid/idle.webp"), "public, max-age=86400");
  assert.equal(staticCacheControl("/maid/look/hello-black-blue.webp"), "public, max-age=86400");
  assert.equal(staticCacheControl("/emoji/art.png"), "public, max-age=86400");
  assert.equal(staticCacheControl("/sw.js"), "no-cache");
  assert.equal(staticCacheControl("/manifest.webmanifest"), "no-cache");
});

test("сжатие: sendBody — от 1 КБ и только текст; меньше или картинка — как есть; Content-Length точный", async () => {
  const big = JSON.stringify({ rows: Array.from({ length: 300 }, (_, i) => ({ id: i, title: `дело номер ${i}` })) });
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    if (u.pathname === "/big") void sendBody(req, res, 200, { "Content-Type": "application/json; charset=utf-8", Vary: "Origin" }, big);
    else if (u.pathname === "/small") void sendBody(req, res, 200, { "Content-Type": "application/json; charset=utf-8" }, '{"ok":true}');
    else void sendBody(req, res, 200, { "Content-Type": "image/png" }, Buffer.alloc(5000, 7));
  }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const br = await raw(base, "/big", { "Accept-Encoding": "gzip, br" });
    assert.equal(br.headers["content-encoding"], "br");
    assert.equal(Number(br.headers["content-length"]), br.body.length);
    assert.ok(br.body.length * 3 < Buffer.byteLength(big), `сжалось: ${br.body.length} из ${Buffer.byteLength(big)}`);
    assert.equal(unpack(br).toString("utf8"), big);
    assert.equal(br.headers.vary, "Origin, Accept-Encoding");
    const gz = await raw(base, "/big", { "Accept-Encoding": "gzip" });
    assert.equal(gz.headers["content-encoding"], "gzip");
    assert.equal(unpack(gz).toString("utf8"), big);
    const plain = await raw(base, "/big");
    assert.equal(plain.headers["content-encoding"], undefined);
    assert.equal(plain.body.toString("utf8"), big);
    assert.equal(Number(plain.headers["content-length"]), Buffer.byteLength(big));
    const small = await raw(base, "/small", { "Accept-Encoding": "br" });
    assert.equal(small.headers["content-encoding"], undefined);
    assert.equal(small.body.toString(), '{"ok":true}');
    const png = await raw(base, "/png", { "Accept-Encoding": "br" });
    assert.equal(png.headers["content-encoding"], undefined);
    assert.equal(png.headers.vary, undefined);
    assert.equal(png.body.length, 5000);
    // Выключено переменной (перед сервером прокси, который жмёт сам) — как есть.
    process.env.HTTP_COMPRESS = "0";
    try {
      const off = await raw(base, "/big", { "Accept-Encoding": "br" });
      assert.equal(off.headers["content-encoding"], undefined);
      assert.equal(off.body.toString("utf8"), big);
    } finally {
      delete process.env.HTTP_COMPRESS;
    }
  } finally {
    server.close();
  }
});

test("сжатие и кэш файлов сайта: js сжат и запомнен, картинка Рины — как есть, с ETag и 304; файл заменили — новый", async () => {
  clearCompressedCache();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maid-web-"));
  fs.mkdirSync(path.join(dir, "assets"));
  fs.mkdirSync(path.join(dir, "maid"));
  fs.mkdirSync(path.join(dir, "emoji"));
  fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><title>Горничная</title>${"<p>текст</p>".repeat(200)}`);
  const js = `console.log(${JSON.stringify("горничная ".repeat(1000))});`;
  fs.writeFileSync(path.join(dir, "assets", "app-abc.js"), js);
  const webp = Buffer.concat([Buffer.from("RIFF\0\0\0\0WEBPVP8 "), Buffer.alloc(4000, 1)]);
  fs.writeFileSync(path.join(dir, "maid", "idle.webp"), webp);
  fs.writeFileSync(path.join(dir, "emoji", "art.png"), Buffer.alloc(3000, 2));
  fs.writeFileSync(path.join(dir, "sw.js"), `// sw\n${"self.x = 1;\n".repeat(200)}`);
  const store = await Store.open(":memory:");
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}"), webDir: dir }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const a = await raw(base, "/assets/app-abc.js", { "Accept-Encoding": "gzip, deflate, br" });
    assert.equal(a.status, 200);
    assert.equal(a.headers["content-encoding"], "br");
    assert.equal(a.headers.vary, "Accept-Encoding");
    assert.match(a.headers["cache-control"] ?? "", /immutable/);
    assert.equal(unpack(a).toString("utf8"), js);
    assert.ok(a.body.length * 10 < Buffer.byteLength(js));
    assert.equal(compressedCacheStats().files, 1, "сжатый вариант запомнен");
    const again = await raw(base, "/assets/app-abc.js", { "Accept-Encoding": "br" });
    assert.deepEqual(again.body, a.body);
    assert.equal(compressedCacheStats().files, 1, "второй раз — из памяти, не сжимается заново");
    const gz = await raw(base, "/assets/app-abc.js", { "Accept-Encoding": "gzip" });
    assert.equal(unpack(gz).toString("utf8"), js);
    const plain = await raw(base, "/assets/app-abc.js");
    assert.equal(plain.headers["content-encoding"], undefined);
    assert.equal(plain.body.toString("utf8"), js);
    // Страница сайта — тоже сжата, политика безопасности на месте.
    const page = await raw(base, "/diary", { "Accept-Encoding": "br" });
    assert.equal(page.headers["content-encoding"], "br");
    assert.match(String(page.headers["content-security-policy"]), /default-src 'self'/);
    assert.match(unpack(page).toString("utf8"), /Горничная/);

    // Картинка Рины: не сжимается (webp уже сжат), тип верный, ETag и Last-Modified, сутки без вопроса.
    const m = await raw(base, "/maid/idle.webp", { "Accept-Encoding": "gzip, br" });
    assert.equal(m.status, 200);
    assert.equal(m.headers["content-type"], "image/webp");
    assert.equal(m.headers["content-encoding"], undefined);
    assert.equal(m.headers["cache-control"], "public, max-age=86400");
    assert.deepEqual(m.body, webp);
    const etag = String(m.headers.etag);
    assert.match(etag, /^W\/"/);
    assert.ok(m.headers["last-modified"]);
    // Повторный вопрос с меткой — 304 без тела; с датой — тоже 304.
    const nm = await raw(base, "/maid/idle.webp", { "If-None-Match": etag });
    assert.equal(nm.status, 304);
    assert.equal(nm.body.length, 0);
    assert.equal(nm.headers.etag, etag);
    const ims = await raw(base, "/maid/idle.webp", { "If-Modified-Since": String(m.headers["last-modified"]) });
    assert.equal(ims.status, 304);
    const e = await raw(base, "/emoji/art.png", { "Accept-Encoding": "br" });
    assert.equal(e.headers["content-encoding"], undefined);
    assert.equal(e.headers["cache-control"], "public, max-age=86400");
    assert.equal((await raw(base, "/emoji/art.png", { "If-None-Match": String(e.headers.etag) })).status, 304);
    // sw.js — каждый раз вопрос, но ответ «не изменилось» без тела.
    const sw = await raw(base, "/sw.js", { "Accept-Encoding": "gzip" });
    assert.equal(sw.headers["cache-control"], "no-cache");
    assert.equal(sw.headers["content-encoding"], "gzip");
    assert.equal((await raw(base, "/sw.js", { "If-None-Match": String(sw.headers.etag) })).status, 304);

    // Позу перерисовали (выкладка заменила файл) — старая метка не подходит, приходит новый файл.
    const webp2 = Buffer.concat([webp, Buffer.alloc(100, 3)]);
    fs.writeFileSync(path.join(dir, "maid", "idle.webp"), webp2);
    const fresh = await raw(base, "/maid/idle.webp", { "If-None-Match": etag });
    assert.equal(fresh.status, 200);
    assert.deepEqual(fresh.body, webp2);
    assert.notEqual(fresh.headers.etag, etag);
    // Новая сборка с тем же именем файла — новый сжатый вариант, а не старый из памяти.
    const js2 = js.replace("console.log", "console.info");
    fs.writeFileSync(path.join(dir, "assets", "app-abc.js"), js2);
    fs.utimesSync(path.join(dir, "assets", "app-abc.js"), new Date(), new Date(Date.now() + 5000));
    assert.equal(unpack(await raw(base, "/assets/app-abc.js", { "Accept-Encoding": "br" })).toString("utf8"), js2);
    assert.equal(compressedCacheStats().files, 3, "br нового js вместо старого, gzip js и gzip sw.js — не копятся");
  } finally {
    server.close();
    await store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("сжатие ответов API: большой JSON со входом сжат, заголовок версии синхронизации на месте", async () => {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: "Europe/Moscow" });
  for (let i = 0; i < 30; i++) await store.addTask({ user_id: u.id, title: `Дело номер ${i}: разобрать полку`, priority: "normal", category: "", due_date: null, notes: "", message_id: null });
  const server = createApi({ store, pipeline: new Pipeline(store, async () => "{}") }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const login = await fetch(`${base}/api/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login: "owner", password: "secret-pass-1" }) });
    const { token } = (await login.json()) as { token: string };
    const auth = { Authorization: `Bearer ${token}` };
    const plain = await raw(base, "/api/today", auth);
    assert.equal(plain.status, 200);
    assert.ok(plain.body.length >= 1024, `ответ «сегодня» ${plain.body.length} байт`);
    assert.ok(plain.headers["x-maid-sync"]);
    const br = await raw(base, "/api/today", { ...auth, "Accept-Encoding": "gzip, deflate, br" });
    assert.equal(br.headers["content-encoding"], "br");
    assert.equal(br.headers.vary, "Accept-Encoding");
    assert.ok(br.headers["x-maid-sync"]);
    assert.ok(br.body.length < plain.body.length);
    assert.deepEqual(JSON.parse(unpack(br).toString("utf8")), JSON.parse(plain.body.toString("utf8")));
    // fetch (Node, браузер, Electron) распаковывает сам — для клиента ничего не меняется.
    const viaFetch = await fetch(`${base}/api/today`, { headers: auth });
    assert.deepEqual(await viaFetch.json(), JSON.parse(plain.body.toString("utf8")));
    // Ошибка — как раньше, JSON с текстом.
    const err = await raw(base, "/api/nothing", { ...auth, "Accept-Encoding": "br" });
    assert.equal(err.status, 404);
    assert.match(err.body.toString("utf8"), /нет такого адреса/);
  } finally {
    server.close();
    await store.close();
  }
});
