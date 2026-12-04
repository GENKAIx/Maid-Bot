// Куда программе можно (ревью 03.12.2026, Б-03 и Б-04): на какой адрес переехать, если сервер перенаправил запрос; куда окну можно
// перейти; кому дать микрофон, уведомления и прочие разрешения. Чистые функции без Electron — main.js подставляет свой сервер из
// настроек (base), папку своих страниц (dir) и список своих адресов (SERVER_HOMES в main.js). Проверка — desktop/test/guard.test.cjs.
const path = require("node:path");
const { fileURLToPath } = require("node:url");

const origin = (u) => { try { return new URL(String(u)).origin; } catch { return null; } };
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** Сервер с адреса base просит перейти на адрес to: можно ли запомнить его как свой сервер и отправить туда ключ.
 *  Только https, и только: тот же хост (http://имя → https://имя — так Caddy уводит со старого адреса), имя sslip.io с тем же IP
 *  (http://1.2.3.4 → https://1-2-3-4.sslip.io — оно само указывает на этот IP) или адрес из своего списка homes. Остальное — чужой
 *  адрес: подменённый ответ (взломанный сервер, перехват на http) уводил бы программу навсегда, вместе с обновлениями. */
function moveOk(base, to, homes = []) {
  let b, u;
  try { b = new URL(String(base)); u = new URL(String(to)); } catch { return false; }
  if (u.protocol !== "https:" || u.origin === b.origin) return false;
  if (homes.some((h) => origin(h) === u.origin)) return true;
  if (b.protocol !== "http:") return false; // с https сам — только на свой адрес из списка
  if (u.hostname === b.hostname) return true;
  return IPV4.test(b.hostname) && [b.hostname.replace(/\./g, "-"), b.hostname].some((ip) => u.hostname === `${ip}.sslip.io`);
}

/** Своя страница программы: file: из папки dir (desktop/renderer). Чужой файл (перетащили в окно) — нет. */
function ownPage(url, dir) {
  try {
    const u = new URL(String(url));
    if (u.protocol !== "file:" || !dir) return false;
    const p = path.resolve(fileURLToPath(u)).toLowerCase();
    return p.startsWith(path.resolve(dir).toLowerCase() + path.sep);
  } catch { return false; }
}

/** Страница сайта своего сервера base. */
const onSite = (url, base) => !!base && origin(url) === base;

/** Можно ли окну перейти на url (will-navigate, will-redirect). Свои страницы — всем окнам. Сайт своего сервера и переезд на адрес,
 *  который принял бы moveOk, — только окну сайта (site: главное окно с сайтом); виджет, быстрая запись и окно настроек на сайт не
 *  уходят: у них preload с ключом программы. */
function navOk(url, { dir, base, site = false, homes = [] }) {
  if (ownPage(url, dir)) return true;
  if (!site) return false;
  return onSite(url, base) || (!!base && moveOk(base, url, homes));
}

/** Какие разрешения бывают нужны своим страницам: микрофон (голос в виджете и на сайте), уведомления сайта, запись в буфер обмена
 *  (виджет «Скопировать»), полный экран. Камеры, местоположения, чтения буфера и прочего программа не просит. */
const PERMS = new Set(["media", "notifications", "clipboard-sanitized-write", "fullscreen"]);

/** Дать ли разрешение permission странице url: только своим страницам и сайту своего сервера, только из PERMS; «media» — только звук.
 *  media — типы из запроса (details.mediaTypes, у проверки — details.mediaType). */
function permOk(permission, url, { dir, base, media = [] }) {
  if (!PERMS.has(permission)) return false;
  if (permission === "media" && media.some((t) => t !== "audio" && t !== "unknown")) return false;
  return ownPage(url, dir) || onSite(url, base);
}

/** Открыть в браузере системы можно только http и https (не file:, не tg:, не ms-settings: и т. п.). */
const outsideOk = (url) => /^https?:\/\//i.test(String(url));

module.exports = { moveOk, ownPage, onSite, navOk, permOk, outsideOk, PERMS };
