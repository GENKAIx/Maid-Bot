// Верхняя лента виджета, вариант В. Исполняем сборку строк из panel.js с фиксированными локальными часами.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const test = require("node:test");
const { RENDERER } = require("./helpers/widget-src.cjs");
const read = (file) => fs.readFileSync(path.join(RENDERER, file), "utf8");
const panel = read("panel.js");
const clock = read("clock.js");
const css = read("style.css");
const day = "2026-12-13", tomorrow = "2026-12-14";
const plan = (id, time, date_iso = day) => ({ id, title: "Звонок", date_iso, time });

function feed() {
  let now;
  const ctx = vm.createContext({
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    },
    sec: { next: true }, doneNow: new Set(), planAcks: {}, napping: false, $: () => ({ dataset: {} }),
  });
  const fn = (s, name) => s.match(new RegExp(`\\nfunction ${name}\\([^]*?\\n\\}`))[0];
  const line = (s, name) => s.match(new RegExp(`\\n(?:const|let) ${name} = .*`))[0];
  const start = panel.indexOf("  const today = data.events.filter(");
  const end = panel.indexOf("  const hol = holChip(", start);
  assert.ok(start > 0 && end > start);
  vm.runInContext([
    line(read("common.js"), "esc"),
    ...["ARC_COLORS", "clockColors", "feedColors", "WD_SHORT", "wdOf"].map((n) => line(clock, n)),
    ...["daysFrom", "syncFeedColors", "colorOf"].map((n) => fn(clock, n)),
    ...["HERO_FAR", "NEXT_WINDOW", "heatSeen", "heroFlash", "HERO_FLASH", "HEAT_SMOLDER", "ackKey"].map((n) => line(panel, n)),
    ...["planStart", "minutesUntil", "dayLoose", "feedDay", "planHeat", "missedPlan"].map((n) => fn(panel, n)),
    `function draw(data) {${panel.slice(start, end)}\nreturn nextHtml; }`,
  ].join("\n"), ctx);
  return {
    at(time, events, upcoming = [], tasks = []) {
      now = +new Date(day + "T" + time);
      return ctx.draw({ day, events, upcoming, tasks });
    },
    color: ctx.colorOf,
    openClock: () => vm.runInContext("clockColors = new Map([[2, ARC_COLORS[5]]]);", ctx),
  };
}
const dot = (html) => {
  const colors = [...html.matchAll(/data-c="(#[0-9a-f]{6})"/g)];
  assert.equal(colors.length, 1, "цветная точка только у ближайшего плана");
  return colors[0][1];
};

test("порядок строк, другие дни одной плашкой, у пропущенного и следующих планов только контур", () => {
  const ctx = feed();
  const events = [plan(1, "19:00"), plan(2, "21:00"), plan(3, "21:30"), plan(4, null)];
  const later = [plan(5, "09:30", tomorrow), plan(6, "21:00", tomorrow)];
  const html = ctx.at("20:48", events, later, [{ id: 8, due_date: day, title: "Купить чай" }]);
  assert.deepEqual([...html.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1]), ["1", "2", "3", "4", "t8", "5"]);
  assert.equal((html.match(/class="nx-rows"/g) ?? []).length, 1);
  assert.equal((html.match(/class="nx-dot nx-ring"/g) ?? []).length, 5);
  assert.doesNotMatch(html, /nx-day|<button|прошёл|nx-in|hero-bar/);
  assert.match(html, /nx-missed"[^>]+><i class="nx-dot nx-ring"><\/i><span class="nx-title">Звонок<\/span><b class="nx-t">19:00<\/b>/);
  assert.match(html, /hero-dot"[^>]+><\/i><span class="hero-tx"><span class="hero-txt">Звонок<\/span><span class="hero-when">через 12 мин<\/span><\/span><b class="hero-tm">21:00<\/b>/);
  assert.match(html, /nx-title">Звонок<\/span><b class="nx-t">21:30<\/b>/);
  assert.match(html, /data-day="2026-12-14" data-id="5">[^]*?<b class="nx-t nx-date">Завтра 09:30<\/b>/);
  assert.equal(dot(html), ctx.color(events[1]));
  const untimed = ctx.at("20:48", [plan(4, null)]);
  assert.doesNotMatch(untimed, /data-c|nx-hero|nx-t"|—/);
  assert.match(untimed, /nx-loose.*nx-ring.*Звонок/);
  assert.match(ctx.at("20:48", []), /class="next-add" data-addplan/);
});

test("цвет не зависит от одинаковых названий, открытия часов и отметки предыдущего плана", () => {
  const ctx = feed();
  const a = plan(1, "21:00"), b = plan(2, "21:30"), c = plan(3, "22:15");
  const first = dot(ctx.at("20:48", [a, b, c]));
  const second = ctx.color(b), third = ctx.color(c);
  assert.notEqual(first, second);
  assert.notEqual(second, third);
  const middle = plan(4, "21:20");
  assert.equal(dot(ctx.at("20:48", [a, middle, b, c])), first);
  assert.notEqual(ctx.color(middle), first);
  assert.notEqual(ctx.color(middle), second);
  assert.equal(ctx.color(b), second);
  assert.equal(ctx.color(c), third);
  ctx.openClock();
  assert.equal(ctx.color(b), second);
  const soon = ctx.at("20:51", [a, b, c]);
  assert.match(soon, /nx-hero soon/);
  assert.equal(dot(soon), first);
  const live = ctx.at("21:00", [a, b, c]);
  assert.match(live, /nx-hero live.*hero-when">сейчас/);
  assert.equal(dot(live), first);
  assert.equal(dot(ctx.at("21:15", [b, c])), second);
  assert.equal(dot(ctx.at("22:05", [b, c])), third);
  assert.equal(dot(ctx.at("22:05", [c])), third);
  assert.match(panel, /setProperty\("--plan-color", d\.dataset\.c\)/);
  assert.match(css, /\.nx-dot \{[^}]*background: var\(--plan-color/);
  assert.doesNotMatch(css, /\.nx-hero\.live \.hero-dot \{[^}]*background/);
  assert.match(panel, /reactEv\("plan_burn"\)/);
});

test("план за полночь обозначен и в компактном, и в крупном виде", () => {
  const ctx = feed();
  const later = [plan(8, "00:20", tomorrow)];
  const far = ctx.at("20:00", [], later);
  assert.match(far, /nx-lead.*nx-label">Звонок.*nx-in">через 4 ч.*nx-t nx-date">Завтра 00:20/);
  assert.match(css, /\.nx-lead \.nx-title \{[^}]*white-space: normal;/);
  assert.match(css, /\.nx-label \{[^}]*overflow-wrap: anywhere;/);
  const close = ctx.at("22:20", [], later);
  assert.match(close, /nx-hero far.*hero-when">Завтра · через 2 ч.*hero-tm">00:20/);
  assert.equal(dot(close), dot(far));
  assert.match(css, /\.nx-hero\.far \.hero-when \{ color: var\(--muted\)/);
});

test("второстепенные планы занимают до двух строк с кольцом и временем у первой", () => {
  const long = "Согласовать иллюстрации для новой главы дневника";
  const html = feed().at("11:15", [plan(1, "11:45"), { ...plan(2, "18:00"), title: long }, { ...plan(3, null), title: long }]);
  assert.equal(html.split('class="nx-title">' + long + '</span>').length - 1, 2);
  assert.match(css, /\.nx-row \{[^}]*align-items: start;[^}]*--dot-y: 12px;/);
  assert.match(css, /\.nx-row:not\(\.nx-lead, \.nx-task\) \.nx-title \{[^}]*-webkit-line-clamp: 2;[^}]*overflow-wrap: anywhere;/);
  assert.match(css, /\.nx-task \.nx-title \{[^}]*white-space: nowrap;/);
  assert.match(read("../../web/src/styles.css"), /\.wv-row:not\(\.wv-hero\) > span \{[^}]*-webkit-line-clamp: 2;/);
});

test("ближайший план в виджете и превью сохраняет полное название и крупный час справа", () => {
  const title = "Сделать анимацию с Риной и подготовить материалы к завтрашней встрече";
  const html = feed().at("20:48", [{ ...plan(1, "21:00"), title }]);
  assert.ok(html.includes('class="hero-txt">' + title + '</span>'));
  assert.match(css, /\.nx-row \{[^}]*grid-template-columns: 20px minmax\(0, 1fr\) max-content;/);
  assert.doesNotMatch(css, /\.nx-hero \{[^}]*grid-template-columns/);
  assert.match(css, /\.nx-hero \{[^}]*--dot-y: 15px; --dot-r: 5px;/);
  assert.match(css, /\.hero-dot \{ width: 10px; height: 10px;/);
  assert.match(css, /\.hero-tm \{ font-size: 18px;/);
  assert.match(css, /\.hero-txt \{[^}]*font-size: 15px;/);
  assert.match(css, /\.hero-txt \{[^}]*overflow-wrap: anywhere;/);
  assert.doesNotMatch(css, /\.hero-txt \{[^}]*(?:ellipsis|nowrap|line-clamp)/);
  assert.match(css, /\.nx-row \+ \.nx-row::before \{ top: 0; bottom: calc\(100% - var\(--dot-y\) \+ var\(--dot-r\)\)/);
  const site = read("../../web/src/screens/Widget.tsx");
  const siteCss = read("../../web/src/styles.css");
  assert.match(site, /<PlanRows plans=\{EX_PLANS\} sub="через 50 мин"/);
  assert.match(siteCss, /\.wv-row \{[^}]*grid-template-columns: 20px minmax\(0, 1fr\) max-content;/);
  assert.doesNotMatch(siteCss, /\.wv-row\.wv-hero \{[^}]*grid-template-columns/);
});
