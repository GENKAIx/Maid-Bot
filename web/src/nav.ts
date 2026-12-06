// Экраны сайта, разделы меню и вкладки разделов без React (App.tsx, screens/SettingsTabs.tsx).
// 27.11.2026 (дизайн v2, docs/design): вместо 15 пунктов меню и шторки «Ещё» — пять разделов (Сегодня, Планы, Дневник, Обзор,
// Рина) и Настройки; экраны стали вкладками своего раздела. Адреса экранов прежние. Поиск — Ctrl+K и «/» (с 30.11.2026 кнопки в шапке на ПК нет, на телефоне — лупа).
// 29.11.2026: «Деньги» — последний раздел «Обзора» (/stats/money, прежний /money переводит туда); «Здоровье» — вкладка «Дневника» (адрес /health).
// 30.11.2026: разделы «Обзора» (STAT_SECTIONS, адрес /stats/<раздел>) — вкладки шапки, как у «Планов»; строки разделов на экране нет.
// 06.12.2026 (решение 75): «Сегодня» — первая вкладка «Планов» (адрес прежний, /), отдельного раздела нет; разделов четыре и Настройки.
// 06.12.2026 (решение 77): «Задачи» — вкладка «Планов» после «Недели» (/plans/tasks); «Подробная статистика» задач (/plans/tasks/stats)
// вкладкой не стоит — подсвечены «Задачи».

export type NavTab = { id: string; path: string; title: string; icon: string };

/** Все экраны сайта (адрес → экран — App.tsx; счётчики фич — usage.ts; карта сайта — showcase). Меню из них строит HUBS. */
export const NAV_TABS: NavTab[] = [
  { id: "today", path: "/", title: "Сегодня", icon: "today" },
  { id: "plans", path: "/plans", title: "Планы", icon: "plans" },
  { id: "habits", path: "/habits", title: "Привычки", icon: "habits" },
  { id: "diary", path: "/diary", title: "Дневник", icon: "diary" },
  { id: "profile", path: "/profile", title: "Профиль", icon: "profile" },
  { id: "persona", path: "/persona", title: "Персонализация", icon: "persona" },
  { id: "notes", path: "/notes", title: "Заметки", icon: "notes" },
  { id: "health", path: "/health", title: "Здоровье", icon: "health" },
  { id: "money", path: "/stats/money", title: "Деньги", icon: "money" },
  { id: "stats", path: "/stats", title: "Статистика", icon: "stats" },
  { id: "trash", path: "/trash", title: "Корзина", icon: "trash" },
  { id: "history", path: "/history", title: "История", icon: "history" },
  { id: "album", path: "/album", title: "Альбом", icon: "album" },
  { id: "features", path: "/features", title: "Возможности", icon: "features" },
  { id: "settings", path: "/settings", title: "Настройки", icon: "settings" },
];

export type HubId = "plans" | "diary" | "stats" | "rina" | "settings";
/** Вкладка раздела: key — какой экран открыт (см. whereAmI), path — куда ведёт. */
export type HubTab = { key: string; path: string; title: string };
export type Hub = { id: HubId; title: string; icon: string; path: string; tabs: HubTab[] };

/** Разделы меню: четыре главных (слева на ПК, внизу на телефоне) и Настройки (внизу меню на ПК, шестерёнка в шапке на телефоне).
 *  «Планы» открываются на «Сегодня» (/); у «Обзора» вкладки — его разделы (STAT_SECTIONS). «Виджет» — только в программе на ПК (desk). */
export function hubs(desk: boolean): Hub[] {
  return [
    { id: "plans", title: "Планы", icon: "plans", path: "/", tabs: [
      { key: "today", path: "/", title: "Сегодня" },
      { key: "plans", path: "/plans", title: "Неделя" },
      { key: "plans/tasks", path: "/plans/tasks", title: "Задачи" },
      { key: "habits", path: "/habits", title: "Привычки" },
      { key: "plans/dates", path: "/plans/dates", title: "Даты" },
    ] },
    { id: "diary", title: "Дневник", icon: "diary", path: "/diary", tabs: [
      { key: "diary", path: "/diary", title: "Дни" },
      { key: "notes", path: "/notes", title: "Заметки" },
      { key: "history", path: "/history", title: "История" },
      { key: "health", path: "/health", title: "Здоровье" },
    ] },
    { id: "stats", title: "Обзор", icon: "stats", path: "/stats", tabs: STAT_SECTIONS.map((t) => ({ key: `stats/${t.id}`, path: `/stats/${t.id}`, title: t.title })) },
    { id: "rina", title: "Рина", icon: "rina", path: "/persona", tabs: [
      { key: "persona", path: "/persona", title: "Персонализация" },
      { key: "profile", path: "/profile", title: "Профиль" },
      { key: "album", path: "/album", title: "Альбом" },
      { key: "features", path: "/features", title: "Возможности" },
    ] },
    { id: "settings", title: "Настройки", icon: "settings", path: "/settings", tabs: [
      ...settingsTabs(desk).map((t) => ({ key: `settings/${t.id}`, path: `/settings/${t.id}`, title: t.title })),
      { key: "trash", path: "/trash", title: "Корзина" },
    ] },
  ];
}

/** Какой раздел и какая вкладка открыты по адресу. Поиск и Каталог — вне разделов (hub null); незнакомый адрес — «Сегодня» («Планы»). */
export function whereAmI(path: string, desk: boolean): { hub: HubId | null; tab: string | null } {
  const [, a = "", b] = path.split("/");
  if (a === "search" || a === "catalog") return { hub: null, tab: null };
  // Голый /stats экран сразу переводит на запомненный раздел (Stats.tsx); до этого подсвечен раздел из адреса или первый.
  if (a === "stats") return { hub: "stats", tab: `stats/${statSection(b, null)}` };
  if (a === "plans") return { hub: "plans", tab: b === "dates" ? "plans/dates" : b === "tasks" ? "plans/tasks" : "plans" };
  if (a === "settings") return { hub: "settings", tab: `settings/${settingsTab(b || undefined, desk)}` };
  for (const h of hubs(desk)) if (h.tabs.some((t) => t.key === a)) return { hub: h.id, tab: a };
  return { hub: "plans", tab: "today" };
}

/** Разделы «Обзора» — вкладки шапки (hubs), экран — screens/Stats.tsx с общим периодом; адрес — /stats/<id>. */
export const STAT_SECTIONS = [
  { id: "pc", title: "Компьютер" },
  { id: "sleep", title: "Сон" },
  { id: "body", title: "Шаги и спорт" },
  { id: "rating", title: "Оценка дня" },
  { id: "money", title: "Деньги" },
] as const;
export type StatSection = (typeof STAT_SECTIONS)[number]["id"];

/** Открытый раздел «Обзора»: из адреса; без него (или с незнакомым) — запомненный в браузере; иначе первый. */
export function statSection(arg: string | undefined, saved: string | null): StatSection {
  const ok = (v: string | null | undefined) => STAT_SECTIONS.find((t) => t.id === v)?.id;
  return ok(arg) ?? ok(saved) ?? STAT_SECTIONS[0].id;
}

/** Сколько полей в «Персонализации → О вас» (screens/AboutYou.tsx; сервер отдаёт заполненные в /api/you → filled). */
export const YOU_FIELDS = 7;

/** Счётчик на вкладке: у Персонализации — «2/7» по заполненному «О вас»; пока не знаем — ничего. */
export function navCount(id: string, filled: number | null): string | null {
  if (id !== "persona" || filled === null) return null;
  return `${Math.min(filled, YOU_FIELDS)}/${YOU_FIELDS}`;
}

export type SettingsTabId = "widget" | "app";

/** Вкладки «Настроек»: виджет на рабочем столе (только в программе на ПК) и техническое. */
export function settingsTabs(desk: boolean): { id: SettingsTabId; title: string }[] {
  return [
    ...(desk ? [{ id: "widget" as const, title: "Виджет" }] : []),
    { id: "app", title: "Программа" },
  ];
}

/** Открытая вкладка по адресу /settings/<вкладка>; без неё и с незнакомой — первая. */
export function settingsTab(arg: string | undefined, desk: boolean): SettingsTabId {
  const tabs = settingsTabs(desk);
  return tabs.find((t) => t.id === arg)?.id ?? tabs[0].id;
}

/** Прежние адреса: виджет на ПК и старые закладки открывают /widget и /maid; /settings/maid и /settings/persona —
 *  Персонализация, пока она была вкладкой «Настроек» (19–20.11.2026); /money — «Деньги», пока они были вкладкой «Обзора»
 *  (до 29.11.2026; месяц экрана в адресе не жил, переносить нечего). */
export function oldPath(path: string): string | null {
  const moved: Record<string, string> = {
    "/maid": "/persona", "/settings/maid": "/persona", "/settings/persona": "/persona", "/widget": "/settings/widget", "/money": "/stats/money",
  };
  return moved[path.replace(/\/+$/, "")] ?? null;
}
