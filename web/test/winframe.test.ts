import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BARE_BAR, barHeight, barLook, hasOwnFrame, hexColor, initWinFrame, syncWinBar, WIN_BUTTONS } from "../src/winframe.ts";

// Главное окно программы без полосы Windows (29.11.2026, макет docs/design/шапка-окна; desktop/src/main.js «шапка главного окна»):
// шапка раздела — верх окна, справа на ней родные кнопки окна (138 px), слева сверху — значок программы. В браузере и в прежней
// программе (с полосой Windows) сайт выглядит как раньше: всё новое висит на классе html.win-own, а его ставит только winframe.ts.

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const css = read("../src/styles.css"), admin = read("../src/admin.css"), app = read("../src/App.tsx"), main = read("../src/main.tsx");

test("новую программу сайт узнаёт по titleBar моста, а не по «это программа»", () => {
  assert.equal(hasOwnFrame(undefined), false); // браузер
  assert.equal(hasOwnFrame({ widget: () => null } as never), false); // прежняя программа: мост есть, полоса Windows на месте
  assert.equal(hasOwnFrame({ titleBar: () => null }), true);
  assert.equal(hasOwnFrame({ titleBar: true } as never), false);
});

test("цвет шапки для кнопок окна: из getComputedStyle в #rrggbb", () => {
  assert.equal(hexColor("rgb(21, 18, 31)"), "#15121f");
  assert.equal(hexColor("rgba(244, 243, 248, 1)"), "#f4f3f8");
  assert.equal(hexColor("rgb(244 243 248)"), "#f4f3f8");
  assert.equal(hexColor("#ECE9F5"), "#ece9f5");
  assert.equal(hexColor("rgba(0, 0, 0, 0)"), null); // прозрачный — не цвет шапки
  assert.equal(hexColor("transparent"), null);
  assert.equal(hexColor(""), null);
});

test("вид кнопок окна: цвета и высота шапки; мусор — ничего не слать", () => {
  assert.deepEqual(barLook("rgb(21, 18, 31)", "rgb(236, 233, 245)", 55.4), { color: "#15121f", symbolColor: "#ece9f5", height: 55 });
  assert.equal(barLook("rgba(0, 0, 0, 0)", "rgb(236, 233, 245)", 55), null);
  assert.equal(barLook("rgb(21, 18, 31)", "rgb(236, 233, 245)", 0), null); // шапка ещё не нарисована
  assert.equal(barLook("rgb(21, 18, 31)", "rgb(236, 233, 245)", NaN), null);
  assert.equal(barLook("rgb(21, 18, 31)", "rgb(236, 233, 245)", 300), null);
  assert.equal(WIN_BUTTONS, 138);
  // Высота кнопок — вся шапка: она в одну строку, поиск стоит по её середине.
  assert.equal(barHeight(11, 34), 56);
  assert.equal(barHeight(10, 34), 54);
  assert.equal(BARE_BAR, 32);
});

test("стили: всё про окно без полосы — только под html.win-own; в браузере ничего не меняется", () => {
  for (const [name, text] of [["styles.css", css], ["admin.css", admin]] as const) {
    const lines = text.split("\n").filter((l) => l.includes("-webkit-app-region"));
    for (const l of lines) assert.match(l.trim(), /^(html\.win-own |\.win-strip )/, `${name}: ${l.trim().slice(0, 80)}`);
  }
  for (const l of css.split("\n").filter((x) => /\.rail-head|\.rail-app|\.win-strip/.test(x)))
    assert.match(l.trim(), /^(html\.win-own |\.win-strip )/, l.trim().slice(0, 80));
  const rule = (sel: string) => { const m = ("\n" + css).split("\n" + sel + " {")[1]; return m ? m.slice(0, m.indexOf("}")) : ""; };
  // Шапка: тащит окно, справа 138 px под кнопки окна и 12 px воздуха; ссылки и вкладки нажимаются.
  assert.match(rule("html.win-own .top"), /padding-right: 150px/);
  assert.match(rule("html.win-own .top"), /-webkit-app-region: drag/);
  assert.match(rule("html.win-own .top a, html.win-own .top-tabs"), /-webkit-app-region: no-drag/);
  // Верх боковой панели со значком тоже тащит окно.
  assert.match(rule("html.win-own .rail-head"), /-webkit-app-region: drag/);
  // Экраны без шапки (вход, админка): полоса сверху левее кнопок окна — со своим местом: экран стоит и прокручивается под
  // ней, а не уезжает под полосу и под кнопки окна (иначе ссылка у верха окна тащила бы окно вместо нажатия).
  assert.match(rule("html.win-own .login"), /position: fixed; inset: 32px 0 0; min-height: 0; overflow-y: auto/);
  assert.match(("\n" + admin).split("\nhtml.win-own .admin {")[1] ?? "", /^ position: fixed; inset: 32px 0 0; min-height: 0; overflow-y: auto; \}/);
  assert.match(admin, /@media \(min-width: 761px\) \{ html\.win-own \.adm-side \{ height: calc\(100vh - 32px\); \} \}/);
  assert.match(rule(".win-strip"), /position: fixed/);
  assert.match(rule(".win-strip"), /right: 138px/);
  assert.match(rule(".win-strip"), /height: 32px/);
  assert.match(rule(".win-strip"), /-webkit-app-region: drag/);
  // Узкое окно программы: поиск — значком. Порог 940: в «Рине» (4 вкладки и счётчик) полный поиск рядом с кнопками окна
  // помещается с 934 px (76 + 32 + 43 + 14 + 460 + 14 + 145 + 150).
  assert.match(css, /@media \(max-width: 940px\) \{\n  html\.win-own \.top-find \{ padding: 7px; \}\n  html\.win-own \.top-find span, html\.win-own \.top-find kbd \{ display: none; \}/);
  // Самое узкое окно (760 px — минимум окна, desktop/src/main.js MAIN_MIN_W; правила телефона max-width: 760px на нём ещё
  // срабатывают): в программе — не раскладка телефона, а та же колонка слева со значком программы (макет, «Самая узкая»):
  // меню не уходит вниз, шапка в одну строку, вкладки листаются, шестерёнки в шапке нет.
  const at = css.indexOf("html.win-own .app {"), block = css.slice(at, css.indexOf("\n}\n", at));
  assert.ok(at > css.indexOf(".rail-me, .rail .spacer, .rail-gear { display: none; }"), "после правил телефона");
  assert.equal(css.lastIndexOf("@media (max-width: 760px) {\n", at), css.lastIndexOf("@media", at));
  for (const line of ["html.win-own .app { grid-template-columns: 76px 1fr; grid-template-rows: none; }", "html.win-own .rail { order: 0; flex-direction: column;",
    "html.win-own .rail-app { display: inline; }", "html.win-own .rail .spacer { display: block; }", "html.win-own .rail-gear { display: flex; }",
    "html.win-own .top { flex-wrap: nowrap; }", "html.win-own .top-tabs { order: 0; flex-basis: auto; }", "html.win-own .top-gear { display: none; }"])
    assert.ok(block.includes(line), line);
  assert.doesNotMatch(css, /html\.win-own \.rail-head \{ display: none; \}/);
  // Окно на весь экран в админке (.adm-live-shade) не должно тащить окно за полосу под собой.
  assert.match(admin, /html\.win-own \.adm-live-shade \{ -webkit-app-region: no-drag; \}/);
});

test("каркас: значок программы и перенос объявлений — только в новой программе", () => {
  assert.match(main, /initWinFrame\(\);/);
  assert.match(app, /const own = ownFrame\(\);/);
  // Браузер и прежняя программа — Рина, как раньше; новая программа — значок программы в тащащей окно шапке панели.
  assert.match(app, /own\s*\? <div className="rail-head">[^\n]*src="\/app-icon\.webp"[^\n]*<\/div>\s*: <img className="rail-me" src="\/maid\/idle\.webp" alt="" width=\{44\} height=\{44\} \/>/);
  // Объявления: в браузере — над шапкой, как раньше; в программе — под ней, чтобы кнопки окна не закрыли текст и крестик.
  const news = [...app.matchAll(/\{(!?)own && <NewsBar \/>\}/g)].map((m) => [m[1], m.index!] as const);
  const top = app.indexOf('<header className="top">'), end = app.indexOf("</header>");
  assert.equal(news.length, 2);
  assert.ok(news[0][0] === "!" && news[0][1] < top, "в браузере объявления над шапкой");
  assert.ok(news[1][0] === "" && news[1][1] > end, "в программе объявления под шапкой");
  // Экраны без шапки: полоса, за которую окно тащится.
  assert.equal([...app.matchAll(/\{own && <div className="win-strip" \/>\}/g)].length, 2, "вход и админка");
  assert.match(app, /useEffect\(syncWinBar\);/);
});

test("значок программы слева сверху — кнопка «Показать виджет»: ставит виджет рядом с главным окном", () => {
  // Кнопка (с клавиатуры — Tab и Enter/Пробел), подсказка и имя для чтения с экрана; щелчок не тащит окно.
  assert.match(app, /<button type="button" className="rail-widget" title="Показать виджет" aria-label="Показать виджет" onClick=\{showWidget\}><img className="rail-me rail-app"/);
  assert.match(app, /const showWidget = \(\) => void desktop\(\)\?\.widgetBeside\?\.\(\)/);
  const rule = (sel: string) => { const m = ("\n" + css).split("\n" + sel + " {")[1]; return m ? m.slice(0, m.indexOf("}")) : ""; };
  assert.match(rule("html.win-own .rail-widget"), /-webkit-app-region: no-drag/);
  assert.match(rule("html.win-own .rail-widget"), /padding: 0/);
  assert.match(rule("html.win-own .rail-widget:hover"), /box-shadow/);
  assert.match(rule("html.win-own .rail-widget:focus-visible"), /outline: 2px solid var\(--accent\)/);
  // Раздел «Виджет» открыт — его переключатель «Виджет на рабочем столе» узнаёт, что виджет показан.
  assert.match(app, /new CustomEvent\("maid:widget-shown"\)/);
  assert.match(read("../src/screens/Widget.tsx"), /addEventListener\("maid:widget-shown", on\)/);
});

// Связка «сайт → кнопки окна» вживую: syncWinBar на поддельной странице. Что лежит сверху — тем и красятся кнопки.
interface FakeEl { style: { backgroundColor: string; color: string }; box?: { top: number; height: number }; kids?: Record<string, FakeEl> }
function fakePage(bridge: boolean) {
  const sent: unknown[] = [], page: Record<string, FakeEl | undefined> = {}, classes = new Set<string>(), watch: (() => void)[] = [];
  const el = (bg: string, color: string, extra: Partial<FakeEl> = {}): FakeEl => ({ style: { backgroundColor: bg, color }, ...extra });
  const wrapKid = (e: FakeEl | undefined) => e && { getBoundingClientRect: () => e.box };
  const wrap = (e: FakeEl | undefined) => e && { ...e, querySelector: (s: string) => wrapKid(e.kids?.[s]), getBoundingClientRect: () => e.box ?? { top: 0, height: 0 } };
  const body = el("rgb(21, 18, 31)", "rgb(236, 233, 245)");
  const g = globalThis as Record<string, unknown>;
  g.window = { maidDesktop: bridge ? { titleBar: async (l: unknown) => { sent.push(l); return l; } } : { widget: async () => ({}) } };
  g.document = { body, documentElement: { classList: { add: (c: string) => classes.add(c) } }, querySelector: (s: string) => wrap(page[s]) ?? null };
  g.getComputedStyle = (e: FakeEl) => e.style;
  g.MutationObserver = class { constructor(cb: () => void) { watch.push(cb); } observe() {} };
  g.addEventListener = (_n: string, cb: () => void) => watch.push(cb);
  return { sent, page, el, classes, watch };
}
type Page = ReturnType<typeof fakePage>;
const topBar = (p: Page, bg: string, color: string, tabs: boolean) => p.el(bg, color, { box: { top: 0, height: 57 },
  kids: { ".top-find": p.el("", "", { box: { top: 11, height: 34 } }), ...(tabs ? { ".top-tabs": p.el("", "", { box: { top: 10, height: 36 } }) } : {}) } });

test("syncWinBar: шапка раздела, смена темы, повтор без перемен, прозрачный фон, админка, вход", () => {
  const p = fakePage(true);
  initWinFrame();
  assert.ok(p.classes.has("win-own"));
  assert.equal(p.watch.length, 2, "следит за темой и шириной окна");
  // Раздел с вкладками, тёмная тема: фон и текст шапки, высота — вся шапка.
  p.page[".top"] = topBar(p, "rgb(21, 18, 31)", "rgb(236, 233, 245)", true);
  syncWinBar();
  assert.deepEqual(p.sent, [{ color: "#15121f", symbolColor: "#ece9f5", height: 56 }]);
  // Отрисовка без перемен — второй раз не шлём.
  syncWinBar(); syncWinBar();
  assert.equal(p.sent.length, 1);
  // Тема сменилась (data-theme) — наблюдатель зовёт сверку, кнопки перекрашиваются.
  p.page[".top"] = topBar(p, "rgb(244, 243, 248)", "rgb(29, 24, 48)", true);
  p.watch[0]();
  assert.deepEqual(p.sent.at(-1), { color: "#f4f3f8", symbolColor: "#1d1830", height: 56 });
  // Экран без вкладок (Поиск, Каталог) — та же шапка.
  p.page[".top"] = topBar(p, "rgb(244, 243, 248)", "rgb(29, 24, 48)", false);
  syncWinBar();
  assert.equal(p.sent.length, 2, "вид тот же — не шлём");
  // Фон шапки стал прозрачным — сказать нечего: мусор не шлём, прежний вид остаётся.
  p.page[".top"] = topBar(p, "rgba(0, 0, 0, 0)", "rgb(29, 24, 48)", true);
  syncWinBar();
  assert.equal(p.sent.length, 2);
  // Админка: шапки нет — узкая полоса в цвет админки, а не страницы.
  p.page[".top"] = undefined;
  p.page[".admin"] = p.el("rgb(15, 17, 20)", "rgb(230, 232, 235)");
  syncWinBar();
  assert.deepEqual(p.sent.at(-1), { color: "#0f1114", symbolColor: "#e6e8eb", height: 32 });
  // Вход: ни шапки, ни админки — цвет страницы.
  p.page[".admin"] = undefined;
  syncWinBar();
  assert.deepEqual(p.sent.at(-1), { color: "#15121f", symbolColor: "#ece9f5", height: 32 });
  assert.equal(p.sent.length, 4);
});

test("syncWinBar: в браузере и в прежней программе (моста titleBar нет) — ничего не делает", () => {
  const p = fakePage(false);
  p.page[".top"] = topBar(p, "rgb(1, 2, 3)", "rgb(4, 5, 6)", true);
  initWinFrame();
  syncWinBar();
  assert.equal(p.classes.size, 0);
  assert.equal(p.watch.length, 0);
  assert.equal(p.sent.length, 0);
});
