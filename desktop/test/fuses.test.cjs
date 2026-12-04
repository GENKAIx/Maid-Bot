// Предохранители Electron (ревью 03.12.2026, Б-25): desktop/fuses.cjs ставит их в Горничная.exe при сборке (build.afterPack).
// Здесь — без сборки: настройки electron-builder, значения, переключатель на поддельном exe и на настоящем electron.exe из
// node_modules (копия в памяти, файл не меняется), шаг afterPack на временной папке. Собранный exe сверяет tools/release-desktop.py.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../fuses.cjs");

const ROOT = path.join(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
/** Поддельный exe: метка, версия 1, 9 предохранителей как у Electron 45 по умолчанию. */
const fakeExe = (wire = "101100011") => Buffer.concat([Buffer.from("MZ" + "\0".repeat(40)), F.SENTINEL, Buffer.from([1, wire.length]), Buffer.from(wire), Buffer.alloc(40)]);

test("package.json: шаг afterPack — fuses.cjs, программа в app.asar, сам fuses.cjs в сборку не идёт", () => {
  assert.equal(pkg.build.afterPack, "./fuses.cjs");
  assert.notEqual(pkg.build.asar, false, "OnlyLoadAppFromAsar и проверка целостности требуют app.asar");
  assert.ok(!pkg.build.files.some((f) => /fuses/.test(f)), "fuses.cjs — инструмент сборки, не часть программы");
  assert.ok(!pkg.build.electronFuses, "в electron-builder 25 блока electronFuses нет — только afterPack");
});

test("какие предохранители ставим", () => {
  assert.deepEqual(F.WANT, {
    RunAsNode: false,
    EnableCookieEncryption: true,
    EnableNodeOptionsEnvironmentVariable: false,
    EnableNodeCliInspectArguments: false,
    EnableEmbeddedAsarIntegrityValidation: true,
    OnlyLoadAppFromAsar: true,
  });
  // Скрипт выпуска сверяет собранный exe с теми же значениями (FUSES_WANT) и тем же порядком (FUSE_ORDER).
  const py = fs.readFileSync(path.join(ROOT, "..", "tools", "release-desktop.py"), "utf8");
  const block = py.slice(py.indexOf("FUSES_WANT = {"), py.indexOf("}", py.indexOf("FUSES_WANT = {")));
  for (const [name, on] of Object.entries(F.WANT)) assert.match(block, new RegExp(`"${name}": ${on ? "True" : "False"},`), `release-desktop.py: ${name}`);
  const order = py.slice(py.indexOf("FUSE_ORDER = ("), py.indexOf(")", py.indexOf("FUSE_ORDER = (")));
  assert.deepEqual([...order.matchAll(/"(\w+)"/g)].map((m) => m[1]), F.ORDER);
  assert.match(py, new RegExp(`FUSE_SENTINEL = b"${F.SENTINEL.toString("latin1")}"`));
});

test("переключатель: читает и ставит; чужой файл и неизвестное имя — ошибка", () => {
  const buf = fakeExe();
  assert.deepEqual(F.readFuses(buf), {
    RunAsNode: true, EnableCookieEncryption: false, EnableNodeOptionsEnvironmentVariable: true, EnableNodeCliInspectArguments: true,
    EnableEmbeddedAsarIntegrityValidation: false, OnlyLoadAppFromAsar: false, LoadBrowserProcessSpecificV8Snapshot: false,
    GrantFileProtocolExtraPrivileges: true, WasmTrapHandlers: true,
  });
  F.setFuses(buf);
  const got = F.readFuses(buf);
  for (const [k, v] of Object.entries(F.WANT)) assert.equal(got[k], v, k);
  assert.equal(got.GrantFileProtocolExtraPrivileges, true, "прочие — как были");
  assert.equal(got.WasmTrapHandlers, true);
  assert.throws(() => F.readFuses(Buffer.from("MZ просто файл")), /метка не найдена/);
  assert.throws(() => F.setFuses(fakeExe(), { RunAsNod: false }), /неизвестное имя/);
  assert.throws(() => F.setFuses(fakeExe("1011"), F.WANT), /нет EnableEmbeddedAsarIntegrityValidation/);
  assert.throws(() => F.setFuses(fakeExe("r01100011")), /RunAsNode убран/);
  const two = Buffer.concat([fakeExe(), fakeExe()]);
  F.setFuses(two);
  assert.equal(two.toString("latin1").split(F.SENTINEL.toString("latin1") + "\x01\x09" + "010011011").length - 1, 2, "все метки в файле");
});

test("настоящий electron.exe из node_modules: формат тот же, все шесть ставятся (копия в памяти)", { skip: !fs.existsSync(require.resolve("electron/package.json", { paths: [ROOT] }).replace("package.json", "dist/electron.exe")) && "нет electron.exe" }, () => {
  const exe = require.resolve("electron/package.json", { paths: [ROOT] }).replace("package.json", "dist/electron.exe");
  const buf = fs.readFileSync(exe);
  const was = F.readFuses(buf);
  assert.deepEqual(Object.keys(was).slice(0, F.ORDER.length), F.ORDER, "порядок предохранителей в этой версии Electron");
  F.setFuses(buf);
  const got = F.readFuses(buf);
  for (const [k, v] of Object.entries(F.WANT)) assert.equal(got[k], v, k);
});

test("шаг afterPack: ставит в exe папки сборки и проверяет; не Windows — ошибка, а не тихая сборка без предохранителей", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maid-fuses-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "Горничная.exe"), fakeExe());
  const ctx = (platform) => ({ appOutDir: dir, electronPlatformName: platform, packager: { appInfo: { productFilename: "Горничная" } } });
  const log = console.log;
  console.log = () => {};
  try { await F.afterPack(ctx("win32")); } finally { console.log = log; }
  const got = F.readFuses(fs.readFileSync(path.join(dir, "Горничная.exe")));
  for (const [k, v] of Object.entries(F.WANT)) assert.equal(got[k], v, k);
  await assert.rejects(F.afterPack(ctx("darwin")), /только для Windows/);
  fs.writeFileSync(path.join(dir, "Горничная.exe"), "MZ без меток");
  await assert.rejects(F.afterPack(ctx("win32")), /метка не найдена/);
});
