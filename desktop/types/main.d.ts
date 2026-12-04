// Типы для проверки main-процесса (desktop/typecheck.cjs, К-02). В программу не входят — только для TypeScript.
// Поля, которые main.js сам вешает на окна (BrowserWindow) — electron.d.ts о них не знает.
declare namespace Electron {
  interface BrowserWindow {
    /** Главное окно открыто на локальной странице (без сервера), а не на сайте — main.js showMain. */
    isLocal?: boolean;
    /** Сайт ответил 5xx — main.js siteWait показывает страницу ожидания. */
    siteBad?: any;
    /** Назначенный повтор загрузки сайта: { timer, … } — main.js siteWait. */
    retry?: any;
  }
}
