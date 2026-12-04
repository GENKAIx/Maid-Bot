// Копия базы «перед выкладкой» и номер схемы (Б-16). deploy/deploy.sh запускает этот файл в ЕЩЁ РАБОТАЮЩЕМ старом контейнере,
// передавая его через stdin (в старом образе файла может не быть), — копия снимается старым кодом до того, как новая версия
// пройдёт шаги схемы:
//   docker compose exec -T --user node maid node --no-warnings - /data/maid.sqlite /data/snapshots/pre-deploy-….sqlite < db-copy.cjs
// Без второго аргумента — только номер схемы (откат в deploy.sh: поменялась ли схема). Сервер приложения не нужен: только node:sqlite.
// Вывод (stdout) — номер схемы базы (0 — базы нет); сообщения — в stderr. Не удалась копия — код 1, временный файл удалён.
// Хранятся последние KEEP копий с тем же началом имени (pre-deploy-); ночная чистка (snapshot.ts, maid-ГГГГ-ММ-ДД) их не трогает.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const KEEP = 5;
const [dbFile, out] = process.argv.slice(2);
if (!dbFile) {
  console.error("db-copy: укажите файл базы");
  process.exit(2);
}
if (!fs.existsSync(dbFile)) {
  console.error(`db-copy: базы ${dbFile} нет — копировать нечего`);
  console.log("0");
  process.exit(0);
}
const db = new DatabaseSync(dbFile);
try {
  db.exec("PRAGMA busy_timeout = 5000");
  const hasKv = db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'kv'").get();
  const row = hasKv ? db.prepare("SELECT value FROM kv WHERE key = 'schema_version'").get() : undefined;
  const version = row ? String(row.value) : "0";
  if (out) {
    const tmp = `${out}.tmp`;
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.rmSync(tmp, { force: true });
    try {
      db.prepare("VACUUM INTO ?").run(tmp);
      const check = new DatabaseSync(tmp, { readOnly: true });
      try {
        const ok = check.prepare("PRAGMA integrity_check").get().integrity_check;
        if (ok !== "ok") throw new Error(`копия не прошла проверку: ${ok}`);
      } finally {
        check.close();
      }
      fs.renameSync(tmp, out);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    const prefix = path.basename(out).replace(/\d{8}-\d{6}.*$/, "");
    if (prefix) {
      const dir = path.dirname(out);
      const mine = fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith(".sqlite")).sort();
      for (const f of mine.slice(0, -KEEP)) fs.rmSync(path.join(dir, f), { force: true });
    }
    console.error(`db-copy: копия ${path.basename(out)} (схема ${version})`);
  }
  console.log(version);
} finally {
  db.close();
}
