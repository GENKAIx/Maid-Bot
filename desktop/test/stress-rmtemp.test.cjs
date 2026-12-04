// Уборка временной папки стенда (stress/harness.cjs rmTemp, Н-48): Windows держит только что записанный файл ещё миг
// (ENOTEMPTY / EBUSY / EPERM) — повторы, а не вышло — папка остаётся в %TEMP%, строка в журнал, тест не падает.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { rmTemp } = require("./stress/harness.cjs");

test("rmTemp: стирает папку, повторяет с паузой", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maid-rmtemp-"));
  fs.writeFileSync(path.join(dir, "maid.log"), "x");
  const real = fs.rmSync, seen = [];
  fs.rmSync = (p, o) => { seen.push(o); return real(p, o); };
  try { assert.equal(rmTemp(dir), true); } finally { fs.rmSync = real; }
  assert.equal(fs.existsSync(dir), false);
  assert.ok(seen[0].maxRetries >= 5 && seen[0].retryDelay >= 50, "повторы с паузой");
});

test("rmTemp: папку не отдали (ENOTEMPTY, EBUSY, EPERM) — не бросает, пишет в журнал", () => {
  const real = fs.rmSync, write = process.stderr.write, log = [];
  process.stderr.write = (s) => { log.push(String(s)); return true; };
  try {
    for (const code of ["ENOTEMPTY", "EBUSY", "EPERM"]) {
      fs.rmSync = () => { throw Object.assign(new Error(code), { code }); };
      assert.equal(rmTemp(path.join(os.tmpdir(), "maid-stress-busy")), false);
    }
  } finally { fs.rmSync = real; process.stderr.write = write; }
  assert.equal(log.length, 3);
  assert.match(log[0], /не стёрлась временная папка .*maid-stress-busy: ENOTEMPTY/);
});
