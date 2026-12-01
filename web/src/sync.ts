// Синхронизация сайта с правками в других местах (виджет ПК, Telegram, телефон, другая вкладка).
// Сервер отдаёт версию данных человека (server/src/sync.ts): в заголовке X-Maid-Sync каждого ответа API и GET /api/sync.
// Сайт помнит последнюю виденную; пришла другая не после своей правки — кто-то правил где-то ещё: экран перечитывается
// (App.tsx, onChanged). Пока страница видна — спрашиваем раз в SYNC_POLL_MS. В главном окне программы на ПК виджет ещё и
// говорит сразу (window.maidDesktop.onDataChanged), а своя правка сайта сразу будит виджет (maidDesktop.dataChanged).

export const SYNC_POLL_MS = 5000;
let seen = "";
const listeners = new Set<() => void>();
let timer = 0;

/** Перечитать экран — один раз на пачку сигналов (правка в Telegram часто приходит несколькими записями). */
function fire() {
  clearTimeout(timer);
  timer = window.setTimeout(() => { for (const f of listeners) f(); }, 150);
}

/** Версия из ответа сервера. own — ответ на свою правку (POST/DELETE): это мы сами, перечитывать не надо. */
export function noteSync(v: string | null, own: boolean) {
  if (!v) return;
  if (!seen || own) { seen = v; return; }
  if (v === seen) return;
  seen = v;
  fire();
}

/** Своя правка прошла: в программе на ПК — разбудить виджет (он перечитает данные сразу, а не через 5 с). */
export function ownChange() {
  try { (window as { maidDesktop?: { dataChanged?: () => void } }).maidDesktop?.dataChanged?.(); } catch { /* старая программа */ }
}

/** Подписка на правки где-то ещё; возвращает отписку. Пока есть подписчик — опрос версии, пока страница видна. */
export function onRemoteChange(fn: () => void, poll: () => Promise<unknown>): () => void {
  listeners.add(fn);
  const tick = () => { if (document.visibilityState === "visible") poll().catch(() => {}); };
  const id = window.setInterval(tick, SYNC_POLL_MS);
  const md = (window as { maidDesktop?: { onDataChanged?: (f: () => void) => (() => void) | void } }).maidDesktop;
  let off: (() => void) | void;
  try { off = md?.onDataChanged?.(() => fire()); } catch { off = undefined; }
  return () => { listeners.delete(fn); clearInterval(id); if (typeof off === "function") off(); };
}

/** Для тестов: забыть виденную версию. */
export function resetSync() { seen = ""; clearTimeout(timer); }
