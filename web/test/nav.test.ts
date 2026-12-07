import assert from "node:assert/strict";
import { test } from "node:test";
import { hubs, NAV_TABS, navCount, oldPath, settingsTab, settingsTabs, STAT_SECTIONS, statSection, whereAmI, YOU_FIELDS } from "../src/nav.ts";

// Меню сайта (web/src/App.tsx). 27.11.2026 (дизайн v2): пять разделов (Сегодня, Планы, Дневник, Обзор, Рина) и Настройки,
// экраны — вкладки своего раздела; шторки «Ещё» нет. Поиск — Ctrl+K и «/» (на телефоне — лупа в шапке), Каталог — ссылкой внизу «Возможностей».
// 29.11.2026: «Деньги» — раздел статистики (/stats/money); «Здоровье» — четвёртая вкладка «Дневника» (адрес прежний, /health).
// 30.11.2026: разделы «Обзора» — вкладки шапки, как у «Планов»; строки разделов на экране нет.
// 06.12.2026 (решение 75): «Сегодня» — первая вкладка «Планов», адрес прежний (/); разделов четыре и Настройки.
// 06.12.2026 (решение 77): «Задачи» — вкладка «Планов» после «Недели» (/plans/tasks); подробная статистика (/plans/tasks/stats) — не вкладка.

test("разделы меню: четыре главных и Настройки, «Сегодня» — первая вкладка «Планов», у «Обзора» — его разделы", () => {
  assert.deepEqual(hubs(false).map((h) => h.title), ["Планы", "Дневник", "Обзор", "Рина", "Настройки"]);
  const tabs = (id: string, desk = false) => hubs(desk).find((h) => h.id === id)!.tabs.map((t) => t.title);
  assert.deepEqual(tabs("plans"), ["Сегодня", "Неделя", "Задачи", "Привычки", "Даты"]);
  assert.equal(hubs(false)[0].tabs.find((t) => t.title === "Задачи")!.path, "/plans/tasks");
  assert.equal(hubs(false)[0].path, "/", "«Планы» открываются на «Сегодня»");
  assert.deepEqual(tabs("diary"), ["Дни", "Заметки", "История", "Здоровье"]);
  assert.deepEqual(tabs("stats"), ["Компьютер", "Сон", "Шаги и спорт", "Оценка дня", "Деньги"]);
  assert.deepEqual(hubs(false).find((h) => h.id === "stats")!.tabs.map((t) => t.path), ["/stats/pc", "/stats/sleep", "/stats/body", "/stats/rating", "/stats/money"]);
  assert.equal(hubs(false).find((h) => h.id === "stats")!.path, "/stats");
  assert.deepEqual(tabs("rina"), ["Персонализация", "Профиль", "Альбом", "Возможности"]);
  assert.deepEqual(tabs("settings", true), ["Виджет", "Программа", "Корзина"]);
  assert.deepEqual(tabs("settings", false), ["Программа", "Корзина"]);
});

test("каждый экран сайта — в своём разделе меню; вкладки ведут на экраны", () => {
  const all = hubs(true).flatMap((h) => h.tabs);
  for (const t of NAV_TABS) {
    const at = whereAmI(t.path, true);
    assert.ok(at.hub, `экрана ${t.id} нет в меню`);
    const hub = hubs(true).find((h) => h.id === at.hub)!;
    assert.ok(hub.tabs.length === 0 || hub.tabs.some((x) => x.key === at.tab), `экран ${t.id}: вкладки ${at.tab} нет в разделе ${hub.id}`);
    assert.equal(oldPath(t.path), null, `экран ${t.id} стоит на прежнем адресе`);
  }
  for (const t of all) assert.equal(whereAmI(t.path, true).tab, t.key, `вкладка ${t.title} не подсвечивается по своему адресу`);
  const keys = all.map((t) => t.key);
  assert.equal(new Set(keys).size, keys.length, "вкладка в двух разделах");
});

test("где я: раздел и вкладка по адресу", () => {
  const at = (p: string, desk = false) => whereAmI(p, desk);
  assert.deepEqual(at("/"), { hub: "plans", tab: "today" });
  assert.deepEqual(at("/plans"), { hub: "plans", tab: "plans" });
  assert.deepEqual(at("/plans/dates"), { hub: "plans", tab: "plans/dates" });
  assert.deepEqual(at("/plans/tasks"), { hub: "plans", tab: "plans/tasks" });
  assert.deepEqual(at("/plans/tasks/stats"), { hub: "plans", tab: "plans/tasks" }, "«Подробная статистика» задач — не вкладка, подсвечены «Задачи»");
  assert.deepEqual(at("/plans/непонятно"), { hub: "plans", tab: "plans" });
  assert.deepEqual(at("/habits/2026-11"), { hub: "plans", tab: "habits" });
  assert.deepEqual(at("/habits/history"), { hub: "plans", tab: "habits" }, "«История привычек» — не вкладка, подсвечены «Привычки»");
  assert.deepEqual(at("/diary/2026-11-08"), { hub: "diary", tab: "diary" });
  assert.deepEqual(at("/notes"), { hub: "diary", tab: "notes" });
  assert.deepEqual(at("/history/tasks"), { hub: "diary", tab: "history" });
  assert.deepEqual(at("/stats"), { hub: "stats", tab: "stats/pc" }, "голый /stats экран переводит на запомненный раздел");
  assert.deepEqual(at("/stats/money"), { hub: "stats", tab: "stats/money" });
  assert.deepEqual(at("/stats/sleep"), { hub: "stats", tab: "stats/sleep" });
  assert.deepEqual(at("/stats/непонятно"), { hub: "stats", tab: "stats/pc" });
  assert.deepEqual(at("/health"), { hub: "diary", tab: "health" });
  assert.deepEqual(at("/persona"), { hub: "rina", tab: "persona" });
  assert.deepEqual(at("/features"), { hub: "rina", tab: "features" });
  assert.deepEqual(at("/features/tasks"), { hub: "rina", tab: "features" }, "раздел «Возможностей» — отбор на том же экране, не вкладка");
  assert.deepEqual(at("/features/непонятно"), { hub: "rina", tab: "features" });
  assert.deepEqual(at("/trash"), { hub: "settings", tab: "trash" });
  assert.deepEqual(at("/settings"), { hub: "settings", tab: "settings/app" });
  assert.deepEqual(at("/settings", true), { hub: "settings", tab: "settings/widget" });
  assert.deepEqual(at("/settings/widget"), { hub: "settings", tab: "settings/app" }, "виджет вне программы — Программа");
  assert.deepEqual(at("/search/кофе"), { hub: null, tab: null });
  assert.deepEqual(at("/catalog"), { hub: null, tab: null });
  assert.deepEqual(at("/непонятно"), { hub: "plans", tab: "today" });
});

test("счётчик Персонализации: «N/7» по заполненному «О вас», у других вкладок — нет", () => {
  assert.equal(YOU_FIELDS, 7);
  assert.equal(navCount("persona", 0), "0/7");
  assert.equal(navCount("persona", 3), "3/7");
  assert.equal(navCount("persona", 9), "7/7", "больше 7 не бывает");
  assert.equal(navCount("persona", null), null, "пока не знаем — без счётчика");
  assert.equal(navCount("profile", 3), null);
});

test("вкладки настроек: Виджет (только в программе на ПК), Программа; Персонализации среди них нет", () => {
  assert.deepEqual(settingsTabs(true).map((t) => t.title), ["Виджет", "Программа"]);
  assert.deepEqual(settingsTabs(false).map((t) => t.title), ["Программа"]);
});

test("вкладка по адресу: без вкладки и с незнакомой — первая; Виджет вне программы — Программа", () => {
  assert.equal(settingsTab(undefined, true), "widget");
  assert.equal(settingsTab(undefined, false), "app");
  assert.equal(settingsTab("app", true), "app");
  assert.equal(settingsTab("widget", true), "widget");
  assert.equal(settingsTab("widget", false), "app");
  assert.equal(settingsTab("persona", true), "widget");
});

test("разделы статистики: «Деньги» — последней; раздел — из адреса, без него — запомненный, иначе первый", () => {
  assert.deepEqual(STAT_SECTIONS.map((t) => t.title), ["Компьютер", "Сон", "Шаги и спорт", "Оценка дня", "Деньги"]);
  assert.deepEqual(STAT_SECTIONS.map((t) => t.id), ["pc", "sleep", "body", "rating", "money"]);
  assert.equal(statSection("money", "sleep"), "money");
  assert.equal(statSection(undefined, "sleep"), "sleep");
  assert.equal(statSection("непонятно", "body"), "body");
  assert.equal(statSection(undefined, null), "pc");
  assert.equal(statSection(undefined, "мусор"), "pc");
});

test("старые адреса: Персонализация — /persona (была вкладкой «Настроек»), виджет на ПК открывает /widget", () => {
  assert.equal(oldPath("/maid"), "/persona");
  assert.equal(oldPath("/settings/maid"), "/persona");
  assert.equal(oldPath("/settings/persona"), "/persona");
  assert.equal(oldPath("/settings/persona/"), "/persona");
  assert.equal(oldPath("/widget"), "/settings/widget");
  // 29.11.2026: «Деньги» — раздел «Обзора»; «Здоровье» осталось на своём адресе (теперь во вкладках «Дневника»).
  assert.equal(oldPath("/money"), "/stats/money");
  assert.equal(oldPath("/money/"), "/stats/money");
  assert.equal(oldPath("/health"), null);
  assert.equal(oldPath("/stats"), null);
  assert.equal(oldPath("/stats/money"), null);
  assert.equal(oldPath("/persona"), null);
  assert.equal(oldPath("/settings"), null);
  assert.equal(oldPath("/catalog"), null);
  assert.equal(oldPath("/"), null);
});
