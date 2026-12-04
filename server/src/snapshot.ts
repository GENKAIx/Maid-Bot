import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { ENC_EXT, ENC_MAGIC, publicKeyOf, seal, type BackupKey } from "./backup-crypt.ts";
import { Store, type DbCopyRow } from "./db.ts";
import { dayKey, timeOf } from "./time.ts";

// Ночной снимок всей базы — один файл SQLite со всем (сообщения, журнал отмены, напоминания, настройки), в отличие от
// JSON-копии в Telegram. Лежит рядом с базой в snapshots/: maid-ГГГГ-ММ-ДД.sqlite за последние SNAPSHOT_KEEP дней и
// latest.sqlite — его забирает с сервера deploy/pull-backup.ps1, поднимает обратно deploy/restore.sh.
// Этап 4 «Тарифы и управление» (24.11.2026, DbCopies ниже): снимок снимается в 04:00 по поясу владельца, сжатый (gzip) уходит
// владельцу в Telegram — «второе место», не тот же сервер; каждая копия и проверка восстановления — строка db_copies (шаг 34),
// раздел админки «Копии базы». Неудача (не снялась, не влезла в 50 МБ бота, Telegram не принял) — оповещение (alerts.ts, правило
// backup). Postgres (DATABASE_URL): снимков нет — копии делает провайдер базы, строка «пропущено» с этой пометкой.
// Нагрузка: VACUUM INTO в node:sqlite синхронный — на время копии сервер не отвечает (порядка секунды на 50–100 МБ на SSD), так же
// PRAGMA integrity_check при проверке; база горничной — десятки МБ, поэтому ночью это допустимо. Чтение файла и сжатие (zlib.gzip)
// идут в пуле потоков и сервер не держат.
// Копии «перед обновлением» (Н-13, Б-16): pre-upgrade-… снимает сам сервер перед непройденными шагами схемы (takeUpgradeSnapshot),
// pre-deploy-… — deploy/deploy.sh в ещё работающем старом контейнере (deploy/db-copy.cjs). Ночная чистка по счёту их не трогает.
// Шифрование (ревью Б-13, решение 62, 04.12.2026; backup-crypt.ts): задан BACKUP_PUBLIC_KEY — всё, что уходит с сервера (файл в
// Telegram, snapshots/latest.sqlite.gz.enc для pull-backup.ps1), закрыто открытым ключом, открытого latest.sqlite нет; прочитать
// копию может только закрытый ключ владельца, на сервере его нет. Снимки на диске сервера (ночные, перед обновлением и выкладкой)
// остаются открытыми: они лежат рядом с самой базой под той же защитой, и по ним откатывается выкладка. Ключа нет — копии как
// раньше, но в подписи, в строке копии и в разделе «Копии базы» — «копия не зашифрована: задайте BACKUP_PUBLIC_KEY». Ключ задан,
// но не читается — с сервера ничего не уходит (problem → оповещение), пока ключ не поправят.
// Срок (ревью Б-20): из копий на сервере данные уходят не позже чем через COPY_KEEP_DAYS дней — каждую ночь стираются снимки,
// копии перед обновлением и выкладкой и прежние базы после restore.sh (maid.sqlite.before-restore-…) старше срока (pruneOldCopies).
// Файл в Telegram админа бот убирает сам через сутки с небольшим (index.ts → password.ts SecretMessages, kind dbcopy,
// DB_COPY_MSG_KEEP_MS = 30 ч): к этому времени пришла следующая, а Telegram даёт удалять только сообщения моложе 48 часов.

export const SNAPSHOT_KEEP = 14;
/** Копии базы на сервере и на ПК (pull-backup.ps1) старше стольких дней стираются: срок, после которого удалённый аккаунт уходит
 *  из копий (ревью Б-20, правила сервиса billing.ts TERMS_TEXT). */
export const COPY_KEEP_DAYS = 30;
/** Подсказка, как включить шифрование копий (подпись, строка копии, раздел «Копии базы», журнал при запуске). */
export const NO_KEY_NOTE = "копия не зашифрована: задайте BACKUP_PUBLIC_KEY (npm --workspace server run backup-key -- new <файл вне проекта>)";
/** Ночная копия — с этого времени по поясу владельца (раз в его сутки). */
export const DB_COPY_AT = "04:00";
/** Самый большой файл, который бот может отправить (sendDocument): 50 МБ. */
export const TG_FILE_MAX = 50 * 1024 * 1024;
/** Допуск сверки копии с живой базой: копия до суток давности — разница не больше доли или числа (что больше). */
export const VERIFY_TOLERANCE = { share: 0.1, users: 3, messages: 50 };

const gzip = promisify(zlib.gzip);
const SNAP_RE = /^maid-\d{4}-\d{2}-\d{2}\.sqlite$/;
/** Копий «перед обновлением схемы» (takeUpgradeSnapshot) хранится столько последних; «перед выкладкой» (deploy/db-copy.cjs) — столько же. */
export const UPGRADE_KEEP = 5;
const UPGRADE_RE = /^pre-upgrade-\d{8}-\d{6}-v\d+-v\d+\.sqlite$/;
/** Копии, которые стираются по сроку COPY_KEEP_DAYS (pruneOldCopies): время — из имени (ГГГГММДД[-ЧЧММСС]), иначе — дата файла. */
const AGED_RE = /^(?:maid-(\d{4})-(\d{2})-(\d{2})\.sqlite|pre-(?:upgrade|deploy)-(\d{8}-\d{6})\b.*\.sqlite|latest\.sqlite(?:\.gz\.enc)?|\.verify-\d+\.sqlite.*)$/;
const RESTORED_RE = /\.before-restore-(\d{8}-\d{6})$/;
/** ГГГГММДД-ЧЧММСС (UTC) → мс; не разобралось — NaN (тогда — дата файла). */
const stampMs = (s: string) => Date.parse(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(9, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z`);
/** Открытая копия для pull-backup.ps1 (ключа нет) и зашифрованная (ключ есть). */
export const LATEST_PLAIN = "latest.sqlite";
export const LATEST_ENC = `latest.sqlite.gz${ENC_EXT}`;
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0).replace(".", ",")} МБ`;

/** Проверить файл базы: открывается, целый, в нём есть пользователи. Ошибка — текст, иначе null. */
export function checkSnapshot(file: string): string | null {
  try {
    // Зашифрованная или сжатая копия — не база: сказать, что с ней делать (deploy/restore.sh принимает их сам).
    const fd = fs.openSync(file, "r");
    const head = Buffer.alloc(8);
    try { fs.readSync(fd, head, 0, 8, 0); } finally { fs.closeSync(fd); }
    if (head.subarray(0, ENC_MAGIC.length).toString("latin1") === ENC_MAGIC) return "копия зашифрована — откройте её закрытым ключом (backup-key open) или передайте ключ deploy/restore.sh";
    if (head[0] === 0x1f && head[1] === 0x8b) return "копия сжата (gzip) — сначала распакуйте её";
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const ok = (db.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check;
      if (ok !== "ok") return `повреждён: ${ok}`;
      db.prepare("SELECT count(*) AS n FROM users").get();
      return null;
    } finally {
      db.close();
    }
  } catch (e) {
    return (e as Error).message;
  }
}

/** VACUUM INTO во временный файл рядом, проверка, переименование в file. Сбой — временного файла не остаётся, бросает. */
async function vacuumTo(store: Store, file: string) {
  const tmp = `${file}.tmp`;
  fs.rmSync(tmp, { force: true });
  try {
    await store.raw("VACUUM INTO ?", tmp);
    const bad = checkSnapshot(tmp);
    if (bad) throw new Error(`снимок не прошёл проверку: ${bad}`);
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** Снять снимок в dir (только SQLite; у Postgres свои копии — вернёт null). Возвращает путь к снимку дня. */
export async function takeSnapshot(store: Store, dir: string, now = new Date(), keep = SNAPSHOT_KEEP): Promise<string | null> {
  if (store.driver.dialect !== "sqlite") return null;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `maid-${now.toISOString().slice(0, 10)}.sqlite`);
  const latestTmp = path.join(dir, "latest.sqlite.tmp");
  try {
    await vacuumTo(store, file);
    fs.copyFileSync(file, latestTmp);
    fs.renameSync(latestTmp, path.join(dir, "latest.sqlite"));
  } finally {
    // Сбой на любом шаге (диск полон, SQLITE_FULL) — недописанные временные файлы не держат место до следующей ночи.
    fs.rmSync(latestTmp, { force: true });
  }
  const old = fs.readdirSync(dir).filter((f) => SNAP_RE.test(f)).sort().slice(0, -keep);
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  return file;
}

/** Стереть копии базы старше days дней (ревью Б-20, срок COPY_KEEP_DAYS): в папке снимков — ночные (maid-ГГГГ-ММ-ДД), перед
 *  обновлением и выкладкой (pre-upgrade-…, pre-deploy-…), latest и забытые временные файлы проверки; рядом с базой — прежние базы
 *  после restore.sh (maid.sqlite.before-restore-…). Время — из имени, иначе дата файла. Вернуть, сколько стёрто. */
export function pruneOldCopies(dir: string | null, dbFile: string | null | undefined, now = new Date(), days = COPY_KEEP_DAYS): number {
  const edge = now.getTime() - days * 86_400_000;
  let n = 0;
  const sweep = (d: string, pick: (f: string) => number | null) => {
    if (!fs.existsSync(d)) return;
    for (const f of fs.readdirSync(d)) {
      const file = path.join(d, f);
      let at: number | null;
      try {
        at = pick(f);
        if (at === null) continue;
        if (Number.isNaN(at)) at = fs.statSync(file).mtime.getTime();
        if (at >= edge || !fs.statSync(file).isFile()) continue;
        fs.rmSync(file, { force: true });
        n++;
      } catch (e) {
        console.error("[snapshot] чистка по сроку", (e as Error).message);
      }
    }
  };
  if (dir) {
    sweep(dir, (f) => {
      const m = f.match(AGED_RE);
      if (!m) return null;
      // Ночной снимок maid-ГГГГ-ММ-ДД снят в этот день (по UTC — не раньше его начала).
      if (m[1]) return Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
      return m[4] ? stampMs(m[4]) : NaN;
    });
  }
  if (dbFile && dbFile !== ":memory:") {
    const base = path.basename(dbFile);
    sweep(path.dirname(dbFile), (f) => {
      if (!f.startsWith(base)) return null;
      const m = f.match(RESTORED_RE);
      return m ? stampMs(m[1]) : null;
    });
  }
  return n;
}

/** Время в имени копии: ГГГГММДД-ЧЧММСС по UTC — имена сортируются по времени. */
const stampOf = (d: Date) => d.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");

/** Копия перед шагами схемы (Н-13, Store.open → beforeMigrate): snapshots/pre-upgrade-<время UTC>-v<было>-v<станет>.sqlite.
 *  Отдельное имя: ночная копия её не перезапишет, а её чистка (SNAP_RE) не тронет; своих хранится последние UPGRADE_KEEP.
 *  Postgres — null (копии делает провайдер, на Render — его Backups). Не удалась — бросает: обновление схемы не начинается. */
export async function takeUpgradeSnapshot(store: Store, dir: string, from: number, to: number, now = new Date(), keep = UPGRADE_KEEP): Promise<string | null> {
  if (store.driver.dialect !== "sqlite") return null;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `pre-upgrade-${stampOf(now)}-v${from}-v${to}.sqlite`);
  await vacuumTo(store, file);
  const old = fs.readdirSync(dir).filter((f) => UPGRADE_RE.test(f)).sort().slice(0, -keep);
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  return file;
}

/** Размер файла базы SQLite вместе с журналом WAL, байты; нет файла (Postgres, :memory:) — null. */
export function dbFileBytes(file: string | null | undefined): number | null {
  if (!file || file === ":memory:") return null;
  try {
    const wal = fs.existsSync(`${file}-wal`) ? fs.statSync(`${file}-wal`).size : 0;
    return fs.statSync(file).size + wal;
  } catch {
    return null;
  }
}

export interface DbCopyDeps {
  /** Папка снимков (snapshots/ рядом с базой); null — снимать некуда. */
  dir: string | null;
  /** Отправить файл владельцу в Telegram; вернуть, скольким ушло. Нет бота — не задано (копия только на сервере). */
  send?: (name: string, data: Buffer, caption: string) => Promise<number>;
  /** Потолок файла для Telegram (тесты ставят маленький). */
  maxSendBytes?: number;
  /** Файл живой базы — размер в разделе «Копии базы»; рядом с ним — прежние базы после restore.sh (чистка по сроку). */
  dbFile?: string | null;
  keep?: number;
  /** Открытый ключ шифрования копий — строка BACKUP_PUBLIC_KEY из .env (backup-crypt.ts). Пусто — копии без шифрования
   *  (с предупреждением); задан, но не читается — копия с сервера не уходит. */
  publicKey?: string;
}

/** Отправить каждому получателю отдельно: сбой у одного (бот заблокирован, 403) не мешает остальным. Вернуть, скольким ушло;
 *  не ушло никому, хотя пробовали, — бросить последнюю ошибку (в db_copies — «Telegram не принял файл»). */
export async function sendEach<T>(to: T[], fn: (x: T) => Promise<unknown>): Promise<number> {
  let n = 0;
  let err: unknown = null;
  for (const x of to) {
    try {
      await fn(x);
      n++;
    } catch (e) {
      err = e;
      console.error("[snapshot] отправка", (e as Error).message);
    }
  }
  if (!n && err) throw err;
  return n;
}

/** Копия уже снимается или проверяется (кнопка во время ночной) — 409 в админке. */
export class DbCopyBusy extends Error {}

type CopyResult = Omit<DbCopyRow, "id">;

/** Ночная копия базы, отправка владельцу и проверка восстановления (этап 4): одно место для планировщика и админки. */
export class DbCopies {
  private busy = false;
  private key: BackupKey | null = null;
  /** Ключ задан, но не читается — почему (без самого ключа). */
  readonly keyProblem: string = "";
  constructor(private store: Store, private o: DbCopyDeps) {
    try {
      this.key = publicKeyOf(o.publicKey);
    } catch (e) {
      this.keyProblem = (e as Error).message;
    }
  }

  /** Шифрование копий: on — ключ есть; off — ключа нет (копии открытые); bad — ключ задан, но не читается (копии не уходят). */
  get encryption(): "on" | "off" | "bad" {
    return this.keyProblem ? "bad" : this.key ? "on" : "off";
  }

  get mode(): "sqlite" | "postgres" | "off" {
    return this.store.driver.dialect !== "sqlite" ? "postgres" : this.o.dir ? "sqlite" : "off";
  }
  get maxSendBytes() {
    return this.o.maxSendBytes ?? TG_FILE_MAX;
  }

  /** Пора ли ночной копии: после DB_COPY_AT по поясу владельца, раз в его сутки (store.once snapshot:<день>). */
  async due(now: Date, tz: string): Promise<boolean> {
    // Идёт ручная копия или проверка — отметку дня не тратим: копия снимется на следующем такте, когда освободится.
    if (this.busy) return false;
    return timeOf(now, tz) >= DB_COPY_AT && (await this.store.once(`snapshot:${dayKey(now, tz)}`));
  }

  private async lock<T>(fn: () => Promise<T>): Promise<T> {
    if (this.busy) throw new DbCopyBusy("копия или проверка уже идёт — подождите минуту");
    this.busy = true;
    try {
      return await fn();
    } finally {
      this.busy = false;
    }
  }

  /** Снять копию, сжать, отправить владельцу. Не бросает (кроме «уже идёт»): итог — строка db_copies. by — кто (0 — расписание). */
  run(now = new Date(), by = 0): Promise<CopyResult> {
    return this.lock(async () => {
      const t0 = Date.now();
      const row: CopyResult = { at: now.toISOString(), kind: "copy", status: "ok", file: "", bytes: 0, gz_bytes: 0, sent: 0, problem: "", note: "", by_user: by, ms: 0 };
      if (this.mode === "postgres") Object.assign(row, { status: "skip", note: "Postgres: копии базы делает провайдер (снимки и восстановление — в его панели)" });
      else if (this.mode === "off") Object.assign(row, { status: "skip", note: "нет папки для снимков (база не в файле)" });
      else {
        try {
          const file = (await takeSnapshot(this.store, this.o.dir!, now, this.o.keep ?? SNAPSHOT_KEEP))!;
          row.file = path.basename(file);
          row.bytes = fs.statSync(file).size;
          const gz = await gzip(await fs.promises.readFile(file));
          row.gz_bytes = gz.length;
          const dir = this.o.dir!;
          const notes: string[] = [];
          // Что уходит с сервера (Telegram и pull-backup.ps1): с ключом — только зашифрованное, открытого latest.sqlite нет.
          let out: { name: string; data: Buffer; caption: string } | null = null;
          if (this.keyProblem) {
            for (const f of [LATEST_PLAIN, LATEST_ENC]) fs.rmSync(path.join(dir, f), { force: true });
            row.problem = `копия не ушла с сервера: ${this.keyProblem}`;
          } else if (this.key) {
            const enc = seal(gz, this.key, `${row.file}.gz`, now);
            const tmp = path.join(dir, `${LATEST_ENC}.tmp`);
            try {
              await fs.promises.writeFile(tmp, enc);
              fs.renameSync(tmp, path.join(dir, LATEST_ENC));
            } finally {
              fs.rmSync(tmp, { force: true });
            }
            fs.rmSync(path.join(dir, LATEST_PLAIN), { force: true });
            notes.push(`зашифрована, ключ ${this.key.kid}`);
            out = {
              name: `${row.file}.gz${ENC_EXT}`, data: enc,
              caption: `Копия базы горничной ${row.file.slice(5, 15)}: ${mb(row.bytes)}, сжатая и зашифрованная ${mb(enc.length)}, ключ ${this.key.kid}. ` +
                "Открыть — только закрытым ключом владельца (backup-key open), поднять — deploy/restore.sh с этим ключом.",
            };
          } else {
            fs.rmSync(path.join(dir, LATEST_ENC), { force: true });
            notes.push(NO_KEY_NOTE);
            console.warn(`[snapshot] ${NO_KEY_NOTE}`);
            out = {
              name: `${row.file}.gz`, data: gz,
              caption: `⚠️ Копия НЕ зашифрована: задайте BACKUP_PUBLIC_KEY (backup-key new). Копия базы горничной ${row.file.slice(5, 15)}: ` +
                `${mb(row.bytes)}, сжатая ${mb(gz.length)}. Внутри все записи людей — не пересылайте и не выкладывайте. Поднять: gunzip, затем deploy/restore.sh.`,
            };
          }
          // Ключ не читается (out нет) — дальше ничего не уходит.
          if (out && !this.o.send) notes.push("бот выключен — копия только на сервере");
          else if (out && out.data.length > this.maxSendBytes) row.problem = `не влезает в Telegram: сжатая ${mb(out.data.length)}, а бот отправляет до ${mb(this.maxSendBytes)}`;
          else if (out && this.o.send) {
            try {
              row.sent = (await this.o.send(out.name, out.data, out.caption)) > 0 ? 1 : 0;
              if (!row.sent) row.problem = "некому отправить: у владельца нет Telegram";
            } catch (e) {
              row.problem = `Telegram не принял файл: ${(e as Error).message.slice(0, 120)}`;
            }
          }
          row.note = notes.join("; ");
        } catch (e) {
          Object.assign(row, { status: "fail", problem: `копия не снялась: ${(e as Error).message.slice(0, 160)}` });
        }
      }
      // Срок копий (Б-20): старше COPY_KEEP_DAYS — стереть, даже если копия этой ночью не снялась.
      if (this.mode === "sqlite") {
        const gone = pruneOldCopies(this.o.dir, this.o.dbFile, now);
        if (gone) row.note = [row.note, `стёрто копий старше ${COPY_KEEP_DAYS} дней: ${gone}`].filter(Boolean).join("; ");
      }
      row.ms = Date.now() - t0;
      await this.store.addDbCopy(row);
      return row;
    });
  }

  /** Самая свежая локальная копия: снимок дня, иначе latest.sqlite. */
  latestFile(): string | null {
    if (!this.o.dir || !fs.existsSync(this.o.dir)) return null;
    const days = fs.readdirSync(this.o.dir).filter((f) => SNAP_RE.test(f)).sort();
    const f = days.at(-1) ?? (fs.existsSync(path.join(this.o.dir, "latest.sqlite")) ? "latest.sqlite" : null);
    return f ? path.join(this.o.dir, f) : null;
  }

  /** Проверить восстановление: последнюю копию — во временный файл рядом, проверка целостности, открыть как базу (миграции),
   *  сверить число людей и сообщений с живой базой, временный файл удалить. Настоящую базу не трогает. Итог — строка db_copies. */
  verify(now = new Date(), by = 0): Promise<CopyResult> {
    return this.lock(async () => {
      const t0 = Date.now();
      const row: CopyResult = { at: now.toISOString(), kind: "verify", status: "ok", file: "", bytes: 0, gz_bytes: 0, sent: 0, problem: "", note: "", by_user: by, ms: 0 };
      const src = this.mode === "sqlite" ? this.latestFile() : null;
      if (this.mode !== "sqlite") {
        Object.assign(row, { status: "skip", note: this.mode === "postgres" ? "Postgres: восстановление проверяется у провайдера базы" : "нет папки для снимков" });
      } else if (!src) Object.assign(row, { status: "fail", problem: "локальных копий нет — сначала сделайте копию" });
      else {
        row.file = path.basename(src);
        row.bytes = fs.statSync(src).size;
        const tmp = path.join(this.o.dir!, `.verify-${now.getTime()}.sqlite`);
        try {
          await fs.promises.copyFile(src, tmp);
          const bad = checkSnapshot(tmp);
          if (bad) Object.assign(row, { status: "fail", problem: `копия не поднимается: ${bad.slice(0, 160)}` });
          else {
            const back = await Store.open(tmp);
            let copy: { users: number; messages: number };
            try {
              copy = await back.rowCounts();
            } finally {
              await back.close();
            }
            const live = await this.store.rowCounts();
            row.note = `в копии людей ${copy.users} (сейчас ${live.users}), сообщений ${copy.messages} (сейчас ${live.messages})`;
            const far = (a: number, b: number, min: number) => Math.abs(a - b) > Math.max(min, Math.ceil(b * VERIFY_TOLERANCE.share));
            if (far(copy.users, live.users, VERIFY_TOLERANCE.users) || far(copy.messages, live.messages, VERIFY_TOLERANCE.messages)) {
              Object.assign(row, { status: "warn", problem: "числа в копии сильно расходятся с живой базой — копия старая или неполная" });
            }
          }
        } catch (e) {
          Object.assign(row, { status: "fail", problem: `копия не поднимается: ${(e as Error).message.slice(0, 160)}` });
        } finally {
          for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`, `${tmp}-journal`]) fs.rmSync(f, { force: true });
        }
      }
      row.ms = Date.now() - t0;
      await this.store.addDbCopy(row);
      return row;
    });
  }

  /** Раздел «Копии базы»: как хранится, локальные снимки (имя файла, размер, когда), последние копии и проверки. Без путей сервера. */
  async view() {
    const dir = this.o.dir;
    const local = dir && fs.existsSync(dir)
      ? fs.readdirSync(dir).filter((f) => SNAP_RE.test(f)).sort().reverse().map((f) => {
        const st = fs.statSync(path.join(dir, f));
        return { file: f, bytes: st.size, at: st.mtime.toISOString() };
      })
      : [];
    const strip = ({ id: _, ...r }: DbCopyRow) => r;
    return {
      mode: this.mode, at: DB_COPY_AT, keep: this.o.keep ?? SNAPSHOT_KEEP, telegram: Boolean(this.o.send), max_send_bytes: this.maxSendBytes,
      // Шифрование того, что уходит с сервера (Б-13): on | off | bad, номер ключа и почему не читается; срок копий в днях (Б-20).
      encryption: this.encryption, key_id: this.key?.kid ?? null, key_problem: this.keyProblem, keep_days: COPY_KEEP_DAYS,
      db_bytes: this.mode === "sqlite" ? dbFileBytes(this.o.dbFile) : null,
      local,
      copies: (await this.store.dbCopies("copy", 14)).map(strip),
      verifies: (await this.store.dbCopies("verify", 10)).map(strip),
    };
  }
}

// Из командной строки: node --import tsx server/src/snapshot.ts check <файл> — проверить снимок (deploy/restore.sh);
// node --import tsx server/src/snapshot.ts take — снять снимок сейчас.
// pathToFileURL: «file:///» + путь давал на Linux «file:////app/…» — проверка restore.sh молча ничего не делала (04.12.2026).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === "check") {
    const bad = checkSnapshot(arg);
    console.log(bad ? `Снимок не годится: ${bad}` : "Снимок цел.");
    process.exit(bad ? 1 : 0);
  } else if (cmd === "take") {
    const { config } = await import("./config.ts");
    const dir = path.join(path.dirname(config.dbFile), "snapshots");
    const store = await Store.open(config.databaseUrl || config.dbFile, { beforeMigrate: (s, from, to) => takeUpgradeSnapshot(s, dir, from, to) });
    try {
      console.log((await takeSnapshot(store, dir)) ?? "Снимки — только для SQLite.");
    } finally {
      await store.close();
    }
  } else {
    console.log("check <файл> | take");
    process.exit(2);
  }
}
