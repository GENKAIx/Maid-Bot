// Предохранители Electron (ревью 03.12.2026, Б-25): переключатели, зашитые в сам Горничная.exe. Ставятся при сборке — шаг afterPack
// electron-builder (desktop/package.json build.afterPack). В electron-builder 25 своего блока electronFuses нет (он появился в 26),
// пакета @electron/fuses в проекте тоже нет — поэтому здесь свой маленький переключатель по тому же формату.
//
// Формат: в exe есть метка SENTINEL, за ней байт версии (1), байт числа предохранителей и по байту на каждый: "0" — выключен,
// "1" — включён, "r" — убран из этой версии Electron. Порядок — FuseV1Options (@electron/fuses, electron/build/fuses/fuses.json5).
// Проверка — desktop/test/fuses.test.cjs; собранный exe сверяет tools/release-desktop.py check_build (FUSES_WANT там — те же значения).
const fs = require("node:fs");
const path = require("node:path");

const SENTINEL = Buffer.from("dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX", "latin1");
const ORDER = [
  "RunAsNode",
  "EnableCookieEncryption",
  "EnableNodeOptionsEnvironmentVariable",
  "EnableNodeCliInspectArguments",
  "EnableEmbeddedAsarIntegrityValidation",
  "OnlyLoadAppFromAsar",
  "LoadBrowserProcessSpecificV8Snapshot",
  "GrantFileProtocolExtraPrivileges",
  "WasmTrapHandlers",
];
/** Что ставим. Остальные — как в Electron по умолчанию. */
const WANT = {
  RunAsNode: false, // ELECTRON_RUN_AS_NODE=1 Горничная.exe -e "…" — чужой скрипт под именем программы
  EnableCookieEncryption: true, // куки на диске — зашифрованы защитой Windows, как ключ (safeStorage)
  EnableNodeOptionsEnvironmentVariable: false, // NODE_OPTIONS=--require … не подсунет свой код
  EnableNodeCliInspectArguments: false, // --inspect не открывает отладчик у установленной программы
  EnableEmbeddedAsarIntegrityValidation: true, // app.asar сверяется с отпечатком в exe (ресурс INTEGRITY/ELECTRONASAR от electron-builder)
  OnlyLoadAppFromAsar: true, // программа грузится только из app.asar, не из подложенной папки resources/app
};

/** Где в файле метки предохранителей: список смещений начала байтов предохранителей. */
function wires(buf) {
  const out = [];
  for (let i = buf.indexOf(SENTINEL); i >= 0; i = buf.indexOf(SENTINEL, i + 1)) {
    const at = i + SENTINEL.length;
    if (buf[at] !== 1) throw new Error(`предохранители: неизвестная версия формата ${buf[at]}`);
    out.push({ at: at + 2, n: buf[at + 1] });
  }
  return out;
}

/** Предохранители exe: { имя: true | false | "r" }. Метки нет — ошибка. */
function readFuses(buf) {
  const w = wires(buf);
  if (!w.length) throw new Error("предохранители: метка не найдена — это не exe Electron");
  const out = {};
  for (let k = 0; k < w[0].n; k++) {
    const c = String.fromCharCode(buf[w[0].at + k]);
    out[ORDER[k] ?? `fuse${k}`] = c === "1" ? true : c === "0" ? false : c;
  }
  return out;
}

/** Поставить предохранители want (по умолчанию WANT) в буфере exe — на месте; во всех метках (их бывает несколько). */
function setFuses(buf, want = WANT) {
  const w = wires(buf);
  if (!w.length) throw new Error("предохранители: метка не найдена — это не exe Electron");
  for (const { at, n } of w) {
    for (const [name, on] of Object.entries(want)) {
      const k = ORDER.indexOf(name);
      if (k < 0) throw new Error(`предохранители: неизвестное имя ${name}`);
      if (k >= n) throw new Error(`предохранители: в этой версии Electron нет ${name}`);
      if (buf[at + k] === 0x72) throw new Error(`предохранители: ${name} убран из этой версии Electron`); // "r"
      buf[at + k] = on ? 0x31 : 0x30;
    }
  }
  return buf;
}

/** Шаг afterPack electron-builder: exe в папке сборки (win-unpacked) — до правки ресурсов (rcedit) и упаковки в установщик. */
async function afterPack(context) {
  if (context.electronPlatformName !== "win32") throw new Error(`предохранители: сборка только для Windows, а не ${context.electronPlatformName}`);
  const exe = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const buf = setFuses(fs.readFileSync(exe));
  fs.writeFileSync(exe, buf);
  const got = readFuses(fs.readFileSync(exe));
  for (const [name, on] of Object.entries(WANT)) if (got[name] !== on) throw new Error(`предохранители: ${name} не встал`);
  console.log(`  • предохранители Electron поставлены  file=${path.basename(exe)}`);
}

module.exports = { SENTINEL, ORDER, WANT, readFuses, setFuses, afterPack };
