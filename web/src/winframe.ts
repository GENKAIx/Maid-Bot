// Главное окно программы на ПК без полосы Windows (29.11.2026, макет docs/design/шапка-окна). Программа (desktop/src/main.js,
// «шапка главного окна») убрала системную полосу: верх окна — наша шапка раздела (.top), на её правом краю Windows рисует свои
// кнопки «свернуть / развернуть / закрыть» (138 px), а слева сверху стоит значок программы. Сайт отводит под кнопки место,
// помечает, за что окно тащится (styles.css, html.win-own), и говорит программе цвет и высоту шапки — кнопки красятся в тему.
// Такую программу сайт узнаёт по titleBar моста (preload-app.js): в браузере и в прежней программе его нет — там всё как раньше.

/** Ширина родных кнопок окна (три по 46 px) — столько правого края шапки занято. */
export const WIN_BUTTONS = 138;
/** Высота полосы сверху на экранах без шапки (вход, админка): .win-strip и кнопки окна. */
export const BARE_BAR = 32;

export interface BarLook { color: string; symbolColor: string; height: number }

export const hasOwnFrame = (bridge: { titleBar?: unknown } | undefined | null): boolean => typeof bridge?.titleBar === "function";
export const ownFrame = (): boolean => hasOwnFrame(window.maidDesktop);

/** Цвет из getComputedStyle («rgb(21, 18, 31)», «rgba(…, 1)», «#15121f») → «#15121f»; прозрачный или непонятный — null. */
export function hexColor(css: string): string | null {
  const s = css.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  const m = s.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+))?\s*\)$/);
  if (!m || (m[4] !== undefined && Number(m[4]) < 1)) return null;
  return "#" + [m[1], m[2], m[3]].map((x) => Math.min(255, Number(x)).toString(16).padStart(2, "0")).join("");
}

/** Высота кнопок окна по шапке (числа — от верха шапки): середина поиска × 2 — вся шапка в одну строку; в узком окне вкладки
 *  уходят второй строкой на всю ширину (tabsTop ниже поиска) — тогда кнопки кончаются над ними. */
export function barHeight(findTop: number, findHeight: number, tabsTop: number | null): number {
  return tabsTop !== null && tabsTop >= findTop + findHeight ? tabsTop : 2 * (findTop + findHeight / 2);
}

/** Что сказать программе о кнопках окна: фон и цвет текста шапки, её высота. Нечего сказать (шапка не нарисована) — null. */
export function barLook(bg: string, text: string, height: number): BarLook | null {
  const color = hexColor(bg), symbolColor = hexColor(text);
  if (!color || !symbolColor || !(height >= 24 && height <= 96)) return null;
  return { color, symbolColor, height: Math.round(height) };
}

let sent = "";
/** Сверить кнопки окна с тем, что на экране: шапка раздела (её первая строка), иначе админка или страница целиком. */
export function syncWinBar(): void {
  if (!ownFrame()) return;
  const top = document.querySelector<HTMLElement>(".top");
  const find = top?.querySelector<HTMLElement>(".top-find")?.getBoundingClientRect();
  const tabs = top?.querySelector<HTMLElement>(".top-tabs")?.getBoundingClientRect();
  const el = top ?? document.querySelector<HTMLElement>(".admin") ?? document.body;
  const st = getComputedStyle(el);
  const y = top?.getBoundingClientRect().top ?? 0;
  const height = find ? barHeight(find.top - y, find.height, tabs ? tabs.top - y : null) : BARE_BAR;
  const look = barLook(st.backgroundColor, st.color, height);
  const key = JSON.stringify(look);
  if (!look || key === sent) return;
  sent = key;
  void window.maidDesktop?.titleBar?.(look);
}

/** До первого кадра: пометить страницу и следить за темой и шириной окна. В браузере и прежней программе — ничего. */
export function initWinFrame(): void {
  if (!ownFrame()) return;
  document.documentElement.classList.add("win-own");
  new MutationObserver(syncWinBar).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  addEventListener("resize", syncWinBar);
  void document.fonts?.ready.then(syncWinBar);
}
