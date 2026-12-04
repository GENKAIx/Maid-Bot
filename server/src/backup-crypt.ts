import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import zlib from "node:zlib";

// Шифрование копий базы, которые уходят с сервера (ревью Б-13, решение 62 в ДИЗАЙН.md, 04.12.2026): ночная копия всей базы
// владельцу в Telegram и та же копия, которую забирает на ПК deploy/pull-backup.ps1. На сервере — только открытый ключ
// (BACKUP_PUBLIC_KEY в .env): сам сервер свои копии прочитать не может. Закрытый ключ — только у владельца (файл вне папки
// проекта; лучше — в менеджере паролей и на флешке). Потерян закрытый ключ — копии, закрытые им, не открыть никому.
// Каждый файл — свой случайный ключ AES-256-GCM (шифрует и проверяет целость), а сам этот ключ закрыт открытым ключом
// RSA-OAEP-SHA256. Только node:crypto, без сторонних пакетов. Формат MAIDENC, версия 1:
//   7 байт   «MAIDENC», 1 байт — номер версии формата (1)
//   4 байта  длина заголовка (big-endian)
//   заголовок — JSON: alg, kid (номер ключа — первые 16 знаков SHA-256 открытого ключа: каким ключом закрыто), key (ключ файла,
//            закрытый RSA, base64), iv (12 байт, base64), name (что внутри: maid-ГГГГ-ММ-ДД.sqlite.gz), at (когда закрыто)
//   шифротекст
//   16 байт  метка GCM
// Всё до шифротекста (метка формата, длина, заголовок) — дополнительные данные GCM: подменили хоть байт — файл не откроется.
// Команды (из корня проекта: npm --workspace server run backup-key -- <команда>):
//   new <файл>                 — новая пара ключей: закрытый — в этот файл (вне папки проекта), строка BACKUP_PUBLIC_KEY=… — для .env
//   public <файл ключа>         — строка BACKUP_PUBLIC_KEY=… для уже созданного закрытого ключа
//   open <копия.enc> <файл ключа | -> [куда]  — расшифровать («-» — ключ из stdin: так его передаёт deploy/restore.sh, не кладя
//                                на диск сервера); сжатое внутри распаковывается: maid-ГГГГ-ММ-ДД.sqlite.gz.enc → maid-ГГГГ-ММ-ДД.sqlite

export const ENC_MAGIC = "MAIDENC";
export const ENC_VERSION = 1;
export const ENC_ALG = "RSA-OAEP-SHA256+AES-256-GCM";
/** Окончание имени зашифрованной копии. */
export const ENC_EXT = ".enc";
/** Длина ключа RSA новой пары (new). */
export const KEY_BITS = 4096;
/** Короче — ключ не принимается. */
export const MIN_KEY_BITS = 2048;
const PREFIX = ENC_MAGIC.length + 1 + 4;
const TAG = 16;
const HEAD_MAX = 64 * 1024;
const OAEP = { padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" } as const;
/** Корень проекта: закрытый ключ туда класть нельзя (ушёл бы в git вместе с папкой). */
const ROOT = path.resolve(import.meta.dirname, "..", "..");

/** Открытый ключ для шифрования и его номер. */
export interface BackupKey {
  key: crypto.KeyObject;
  kid: string;
}
export interface EncHeader {
  alg: string;
  kid: string;
  key: string;
  iv: string;
  name: string;
  at: string;
}
/** Ошибка ключа или копии — текст для человека (без содержимого ключа). */
export class BackupCryptError extends Error {}

/** Номер ключа: первые 16 знаков SHA-256 открытого ключа (DER SPKI) — по нему видно, каким ключом закрыта копия. */
export function keyIdOf(k: crypto.KeyObject): string {
  const pub = k.type === "private" ? crypto.createPublicKey(k) : k;
  return crypto.createHash("sha256").update(pub.export({ type: "spki", format: "der" })).digest("hex").slice(0, 16);
}

function checkRsa(k: crypto.KeyObject) {
  if (k.asymmetricKeyType !== "rsa") throw new BackupCryptError("ключ не RSA — создайте пару командой backup-key new");
  if ((k.asymmetricKeyDetails?.modulusLength ?? 0) < MIN_KEY_BITS) throw new BackupCryptError(`ключ RSA короче ${MIN_KEY_BITS} бит — создайте новую пару`);
}

/** Открытый ключ из строки .env (BACKUP_PUBLIC_KEY): base64 DER (SPKI) одной строкой, как печатает new, или PEM («\n» можно
 *  буквами). Пусто — null (шифрования нет). Не читается, не RSA, короче MIN_KEY_BITS или это закрытый ключ — бросает. */
export function publicKeyOf(text: string | null | undefined): BackupKey | null {
  const t = (text ?? "").trim();
  if (!t) return null;
  if (/PRIVATE KEY/.test(t)) throw new BackupCryptError("в BACKUP_PUBLIC_KEY вписан ЗАКРЫТЫЙ ключ — уберите его с сервера, нужен открытый (backup-key public)");
  let key: crypto.KeyObject;
  try {
    key = t.includes("-----BEGIN")
      ? crypto.createPublicKey(t.replace(/\\n/g, "\n"))
      : crypto.createPublicKey({ key: Buffer.from(t.replace(/\s+/g, ""), "base64"), format: "der", type: "spki" });
  } catch {
    throw new BackupCryptError("BACKUP_PUBLIC_KEY не читается как открытый ключ — впишите строку, которую напечатала команда backup-key new");
  }
  checkRsa(key);
  return { key, kid: keyIdOf(key) };
}

/** Закрытый ключ из файла (PEM). Не читается или не RSA — бросает. */
export function privateKeyOf(pem: string | Buffer): crypto.KeyObject {
  let key: crypto.KeyObject;
  try {
    key = crypto.createPrivateKey(pem);
  } catch {
    throw new BackupCryptError("файл не читается как закрытый ключ (нужен файл, который создала команда backup-key new)");
  }
  checkRsa(key);
  return key;
}

/** Зашифровать данные открытым ключом (формат MAIDENC 1). name — что внутри (видно без ключа, в заголовке). */
export function seal(data: Buffer, k: BackupKey, name: string, at = new Date()): Buffer {
  const fileKey = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const head: EncHeader = {
    alg: ENC_ALG, kid: k.kid, key: crypto.publicEncrypt({ key: k.key, ...OAEP }, fileKey).toString("base64"), iv: iv.toString("base64"),
    name, at: at.toISOString(),
  };
  const hb = Buffer.from(JSON.stringify(head), "utf8");
  const prefix = Buffer.alloc(PREFIX);
  prefix.write(ENC_MAGIC, 0, "latin1");
  prefix.writeUInt8(ENC_VERSION, ENC_MAGIC.length);
  prefix.writeUInt32BE(hb.length, ENC_MAGIC.length + 1);
  const aad = Buffer.concat([prefix, hb]);
  const c = crypto.createCipheriv("aes-256-gcm", fileKey, iv);
  c.setAAD(aad);
  const body = Buffer.concat([c.update(data), c.final()]);
  fileKey.fill(0);
  return Buffer.concat([aad, body, c.getAuthTag()]);
}

/** Зашифрованная копия горничной (начинается с метки формата)? */
export function isSealed(data: Buffer): boolean {
  return data.length >= PREFIX && data.subarray(0, ENC_MAGIC.length).toString("latin1") === ENC_MAGIC;
}

/** Заголовок копии (без ключа: номер ключа, что внутри, когда закрыто). Не наш формат или испорчен — бросает. */
export function headerOf(data: Buffer): { head: EncHeader; aadLen: number } {
  if (!isSealed(data)) throw new BackupCryptError("это не зашифрованная копия горничной (нет метки MAIDENC)");
  const v = data.readUInt8(ENC_MAGIC.length);
  if (v !== ENC_VERSION) throw new BackupCryptError(`копия в формате версии ${v}, а эта программа знает версию ${ENC_VERSION} — обновите программу`);
  const len = data.readUInt32BE(ENC_MAGIC.length + 1);
  if (len < 2 || len > HEAD_MAX || PREFIX + len + TAG > data.length) throw new BackupCryptError("копия повреждена: заголовок не читается");
  let head: EncHeader;
  try {
    head = JSON.parse(data.subarray(PREFIX, PREFIX + len).toString("utf8")) as EncHeader;
  } catch {
    throw new BackupCryptError("копия повреждена: заголовок не читается");
  }
  if (!head || head.alg !== ENC_ALG || typeof head.key !== "string" || typeof head.iv !== "string" || typeof head.kid !== "string") {
    throw new BackupCryptError("копия повреждена: заголовок не тот");
  }
  return { head, aadLen: PREFIX + len };
}

/** Расшифровать копию закрытым ключом. Не тот ключ, испорченный или подменённый файл — бросает, ничего не отдав. */
export function openSealed(data: Buffer, priv: crypto.KeyObject): { data: Buffer; head: EncHeader } {
  const { head, aadLen } = headerOf(data);
  const kid = keyIdOf(priv);
  if (head.kid !== kid) throw new BackupCryptError(`копия закрыта другим ключом (номер ${head.kid}), а этот ключ — ${kid}`);
  let fileKey: Buffer;
  try {
    fileKey = crypto.privateDecrypt({ key: priv, ...OAEP }, Buffer.from(head.key, "base64"));
  } catch {
    throw new BackupCryptError("ключ не подходит к копии или копия повреждена");
  }
  const iv = Buffer.from(head.iv, "base64");
  if (fileKey.length !== 32 || iv.length !== 12) throw new BackupCryptError("копия повреждена: заголовок не тот");
  const d = crypto.createDecipheriv("aes-256-gcm", fileKey, iv);
  d.setAAD(data.subarray(0, aadLen));
  d.setAuthTag(data.subarray(data.length - TAG));
  try {
    return { data: Buffer.concat([d.update(data.subarray(aadLen, data.length - TAG)), d.final()]), head };
  } catch {
    throw new BackupCryptError("копия повреждена или подменена: проверка целости не прошла");
  } finally {
    fileKey.fill(0);
  }
}

/** Новая пара ключей: закрытый — PEM (PKCS#8), открытый — base64 DER одной строкой для .env. */
export function makeKeyPair(bits = KEY_BITS): { privatePem: string; publicLine: string; kid: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: bits });
  return {
    privatePem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicLine: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    kid: keyIdOf(publicKey),
  };
}

/** Файл внутри папки проекта (закрытый ключ туда нельзя). */
export function insideProject(file: string, root = ROOT): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(file));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Имя расшифрованной копии: без .enc и .gz (maid-2026-12-04.sqlite.gz.enc → maid-2026-12-04.sqlite). */
export function openedName(file: string): string {
  return path.basename(file).replace(/\.enc$/i, "").replace(/\.gz$/i, "") || "maid-copy.sqlite";
}

/** Расшифровать файл копии ключом (PEM) и записать в out (сжатое внутри — распаковать). out уже есть — бросает, не перезаписывая. */
export function openFile(src: string, keyPem: string | Buffer, out: string): { out: string; bytes: number; head: EncHeader } {
  const priv = privateKeyOf(keyPem);
  const { data, head } = openSealed(fs.readFileSync(src), priv);
  const plain = data.length > 2 && data[0] === 0x1f && data[1] === 0x8b ? zlib.gunzipSync(data) : data;
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  try {
    fs.writeFileSync(out, plain, { flag: "wx", mode: 0o600 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new BackupCryptError(`${out} уже есть — не перезаписываю: удалите его или укажите другое имя`);
    throw e;
  }
  return { out, bytes: plain.length, head };
}

/** Создать пару: закрытый ключ — в file (не в папке проекта, не поверх существующего файла). */
export function newKeyFile(file: string, bits = KEY_BITS, root = ROOT): { kid: string; publicLine: string } {
  if (insideProject(file, root)) throw new BackupCryptError("закрытый ключ — не в папку проекта (он ушёл бы в git): укажите путь вне неё");
  const pair = makeKeyPair(bits);
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  try {
    fs.writeFileSync(file, pair.privatePem, { flag: "wx", mode: 0o600 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new BackupCryptError(`${file} уже есть — не перезаписываю (там может быть ключ от прежних копий)`);
    throw e;
  }
  return { kid: pair.kid, publicLine: pair.publicLine };
}

const USAGE = `Ключи шифрования копий базы (npm --workspace server run backup-key -- <команда>):
  new <файл>                         новая пара: закрытый ключ — в файл (вне папки проекта), строка для .env сервера — на экран
  public <файл ключа>                строка BACKUP_PUBLIC_KEY=… для этого закрытого ключа
  open <копия.enc> <файл ключа|-> [куда]   расшифровать копию («-» — ключ из stdin); сжатое внутри распаковывается`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, a, b, c] = process.argv.slice(2);
  try {
    if (cmd === "new" && a) {
      const r = newKeyFile(a);
      console.log(`Готово, номер ключа ${r.kid}.\n` +
        `1) Закрытый ключ — в файле ${path.resolve(a)}. Без него копии не открыть: сохраните его в менеджер паролей и на флешку,\n` +
        `   на сервер и в Telegram не кладите.\n` +
        `2) Допишите в .env сервера строку ниже (это открытый ключ, им можно только закрыть копию) и перезапустите сервер:\n` +
        `BACKUP_PUBLIC_KEY=${r.publicLine}`);
    } else if (cmd === "public" && a) {
      const priv = privateKeyOf(fs.readFileSync(a));
      const pub = crypto.createPublicKey(priv);
      console.log(`Номер ключа ${keyIdOf(pub)}.\nBACKUP_PUBLIC_KEY=${pub.export({ type: "spki", format: "der" }).toString("base64")}`);
    } else if (cmd === "open" && a && b) {
      const key = b === "-" ? fs.readFileSync(0) : fs.readFileSync(b);
      const r = openFile(a, key, c || path.join(path.dirname(path.resolve(a)), openedName(a)));
      console.log(`Расшифровано: ${r.out} (${(r.bytes / 1024 / 1024).toFixed(1)} МБ, копия от ${r.head.at.slice(0, 10)}). ` +
        "Внутри все записи людей — когда закончите, удалите этот файл.");
    } else {
      console.log(USAGE);
      process.exit(2);
    }
  } catch (e) {
    console.error(e instanceof BackupCryptError ? `Не вышло: ${e.message}` : e);
    process.exit(1);
  }
}
