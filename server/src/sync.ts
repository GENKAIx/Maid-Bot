// Версия данных человека: меняется при каждой правке — откуда угодно (виджет, сайт, Telegram, push). Сайт сверяет её
// (GET /api/sync и заголовок X-Maid-Sync в каждом ответе API) и, если она сменилась не его действием, перечитывает экран
// (web/src/sync.ts). В памяти процесса: после перезапуска сервера у версии новый префикс — клиент просто перечитает один раз.
const boot = Date.now().toString(36);
const versions = new Map<number, number>();

/** Правка у человека — новая версия. */
export function bumpSync(userId: number) {
  versions.set(userId, (versions.get(userId) ?? 0) + 1);
}
/** Текущая версия данных человека: «<запуск>.<номер>». */
export function syncOf(userId: number): string {
  return `${boot}.${versions.get(userId) ?? 0}`;
}
/** Запросы, которые данные не меняют (счётчики, сбои, время за ПК, альбом Рины, подписки push), — версию не трогают. */
export const SYNC_QUIET = /^\/api\/(events\/usage|desktop\/update-status$|usage|crashes|activity|album|push\/|login|logout|sync)/;
