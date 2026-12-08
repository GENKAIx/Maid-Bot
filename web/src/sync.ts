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
  // Сигнал виджета — сначала узнать новую версию (poll → noteSync перечитает экран, если она другая), а не перечитывать вслепую:
  // иначе ответы самого перечитывания приносили новую версию, которой сайт ещё не видел, и экран перечитывался второй раз
  // (два «промигивания» на одну запись из виджета, 08.12.2026). Версия та же (или ответ без неё) — перечитать один раз самим;
  // сервер не ответил — тоже.
  const woke = () => {
    const was = seen;
    poll().then(() => { if (seen === was) fire(); }, () => fire());
  };
  try { off = md?.onDataChanged?.(woke); } catch { off = undefined; }
  return () => { listeners.delete(fn); clearInterval(id); if (typeof off === "function") off(); };
}

// Связь (ревью Н-44). Опрос версии и любой запрос api() сообщают, дошёл ли ответ сервера (noteNet). Два обрыва подряд или событие
// браузера offline — «связи нет»: App.tsx показывает над экраном пометку «Нет связи · данные на ЧЧ:ММ» (время последнего ответа
// сервера), данные экрана остаются. Первый удачный ответ (или событие online и удачный опрос) — пометка уходит, экран перечитывается.

/** Сколько обрывов подряд — уже «связи нет». Один — бывает при пробуждении ноутбука, его api() и так повторил. */
export const NET_DOWN_AFTER = 2;
export interface NetState { down: boolean; since: Date | null }
let net: NetState = { down: false, since: null };
let misses = 0;
const netListeners = new Set<() => void>();
const setNet = (n: NetState) => { net = n; for (const f of netListeners) f(); };

/** Дошёл ли ответ сервера. ok — запомнить время, снять пометку (была — перечитать экран); нет — считать обрывы. */
export function noteNet(ok: boolean, at = new Date()) {
  if (ok) {
    misses = 0;
    const was = net.down;
    setNet({ down: false, since: at });
    if (was && typeof window !== "undefined") fire();
    return;
  }
  misses++;
  if (!net.down && misses >= NET_DOWN_AFTER) setNet({ ...net, down: true });
}

/** Браузер сказал, что сети нет: пометка сразу, без ожидания опроса. */
export function wentOffline() {
  misses = Math.max(misses, NET_DOWN_AFTER);
  if (!net.down) setNet({ ...net, down: true });
}

export const netNow = (): NetState => net;

/** Подписка на перемену связи (для useSyncExternalStore). */
export function onNet(fn: () => void): () => void {
  netListeners.add(fn);
  return () => { netListeners.delete(fn); };
}

/** Текст пометки: «Нет связи · данные на 22:05»; ответа сервера ещё не было — «Нет связи». */
export function netLabel(n: NetState): string {
  if (!n.down) return "";
  if (!n.since) return "Нет связи";
  const hm = `${String(n.since.getHours()).padStart(2, "0")}:${String(n.since.getMinutes()).padStart(2, "0")}`;
  return `Нет связи · данные на ${hm}`;
}

/** Следить за событиями браузера offline / online; online — сразу спросить сервер (poll), ответ снимет пометку. */
export function watchNet(poll: () => Promise<unknown>): () => void {
  const off = () => wentOffline();
  const on = () => { poll().catch(() => {}); };
  if (typeof navigator !== "undefined" && navigator.onLine === false) wentOffline();
  addEventListener("offline", off);
  addEventListener("online", on);
  return () => { removeEventListener("offline", off); removeEventListener("online", on); };
}

/** Для тестов: забыть виденную версию и состояние связи. */
export function resetSync() { seen = ""; clearTimeout(timer); net = { down: false, since: null }; misses = 0; }
