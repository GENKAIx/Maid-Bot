import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SECTIONS } from "../src/features.ts";
import { blankForm, formBody, formOf, pickGroup, type HabitForm } from "../src/habitform.ts";
import {
  GROUP_COLOR_NAMES, blankGroup, daysWords, deletedNote, foldText, groupBody, groupCellTitle, groupColor, groupCountText, groupDaysHint, groupFormOf,
  groupFromSearch, groupProblem, groupRemindHint, groupSub, groupSum, groupTally, joinedNote, leftNote, letterText, memberSub, moveId, needDefault, needOf,
  needStep, parseFold, pauseBody, pauseWords, pausedNote, resumedNote, shortTime, splitByGroup, toggleFold,
} from "../src/habitgroup.ts";
import { purgeBody, restoreCall, trashGroupSub } from "../src/trash.ts";
import type { HabitGroup } from "../src/types.ts";
import { finalState, script } from "../src/widgetdemo/engine.ts";

// Группы привычек на сайте (шаг 60, модель «В · Набор»): форма листа «Группа» и тело «только отличия», подписи, порог, порядок,
// раскладка по группам; лист привычки — «Как у группы · Свои» шлёт признак, а не значение группы; корзина; токены и разметка.

const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
/** Группа, как её отдаёт сервер (GroupView). */
const G: HabitGroup = {
  id: 7, title: "Утро", color: 1, pos: 0, show: "row", remind: "together", time: "07:30", win_from: "07:00", win_to: "10:00", late: true, days: "12345", need: 3,
  streak_on: true, paused: false, paused_until: null, due: true, total: 4, done: 2, marked: 2, need_today: 3, closed: false, over: false, streak: 12, next: null,
  at: "07:30", open_now: false, members: [3, 1, 2, 4], left: [2, 4],
};

test("форма группы: новая — по отдельности, строкой, все дни; из группы и обратно без изменений — пустое тело", () => {
  assert.deepEqual(blankGroup(), { title: "", color: 0, show: "row", remind: "each", time: "", winOn: false, winFrom: "12:00", winTo: "14:00", late: true, days: "1234567", need: 0, streakOn: true });
  const f = groupFormOf(G);
  assert.deepEqual(f, { title: "Утро", color: 1, icon: "folder", show: "row", remind: "together", time: "07:30", winOn: true, winFrom: "07:00", winTo: "10:00", late: true, days: "12345", need: 3, streakOn: true });
  assert.deepEqual(groupBody(f, f), {});
  // Окна нет — поля окна в форме запасные, на сервер уходят пустые.
  const none = groupFormOf({ ...G, win_from: "", win_to: "" });
  assert.equal(none.winOn, false);
  assert.deepEqual(groupBody(none, none), {});
});

test("поле значка отправляется только при изменении, в том числе при возврате к папке", () => {
  const before = groupFormOf(G);
  const after = groupFormOf({ ...G, icon: "heart" });
  assert.ok(!("icon" in groupBody(before)));
  assert.equal(groupBody(after).icon, "heart");
  assert.deepEqual(groupBody(after, before), { icon: "heart", if_icon: "folder" });
  assert.deepEqual(groupBody(before, after), { icon: "folder", if_icon: "heart" });
  assert.deepEqual(groupBody({ ...after, color: 2 }, after), { color: 2 });
});

test("тело запроса: новая — всё и habits; правка — только отличия; окно меняется целиком", () => {
  const n = { ...blankGroup(), title: "  Зал " };
  assert.deepEqual(groupBody(n, undefined, [5, 2]), {
    title: "Зал", color: 0, show: "row", remind: "each", time: "", win_from: "", win_to: "", late: true, days: "1234567", need: 0, streak_on: true, habits: [5, 2],
  });
  assert.ok(!("habits" in groupBody(n)), "никого не выбрали — habits не шлём");
  const f = groupFormOf(G);
  assert.deepEqual(groupBody({ ...f, title: "Утро!", color: 2 }, f), { title: "Утро!", color: 2 });
  assert.deepEqual(groupBody({ ...f, remind: "off", late: false, streakOn: false, show: "open" }, f), { remind: "off", late: false, streak_on: false, show: "open" });
  assert.deepEqual(groupBody({ ...f, days: "531" }, f), { days: "135" });
  assert.deepEqual(groupBody({ ...f, need: 0 }, f), { need: 0 });
  assert.deepEqual(groupBody({ ...f, time: "" }, f), { time: "" }, "пусто — общее время");
  assert.deepEqual(groupBody({ ...f, winTo: "11:00" }, f), { win_from: "07:00", win_to: "11:00" });
  assert.deepEqual(groupBody({ ...f, winOn: false }, f), { win_from: "", win_to: "" });
});

test("ошибки формы словами: название, длина, дни, время, окно не через полночь", () => {
  const f = groupFormOf(G);
  assert.equal(groupProblem(f), null);
  assert.equal(groupProblem({ ...f, title: "  " }), "Как назвать группу?");
  assert.equal(groupProblem({ ...f, title: "я".repeat(41) }), "Название — не длиннее 40 знаков");
  assert.equal(groupProblem({ ...f, days: "" }), "Выберите хотя бы один день");
  assert.equal(groupProblem({ ...f, time: "7:3" }), "Время письма — ЧЧ:ММ");
  assert.equal(groupProblem({ ...f, time: "" }), null, "пустое время письма — общее время");
  assert.equal(groupProblem({ ...f, remind: "each", time: "7:3" }), null, "время не спрашивается, пока письмо не одно");
  assert.equal(groupProblem({ ...f, winFrom: "22:00", winTo: "01:00" }), "Окно времени: начало раньше конца, через полночь нельзя");
  assert.equal(groupProblem({ ...f, winFrom: "" }), "Окно времени — с ЧЧ:ММ до ЧЧ:ММ");
  assert.equal(groupProblem({ ...f, winOn: false, winFrom: "" }), null);
});

test("порог: N от 1 до M − 1, иначе «сделаны все»; шаг не выходит за пределы; меньше двух привычек — порога нет", () => {
  assert.equal(needOf(3, 4), 3);
  assert.equal(needOf(4, 4), 0);
  assert.equal(needOf(9, 4), 0);
  assert.equal(needOf(0, 4), 0);
  assert.equal(needDefault(4), 3);
  assert.equal(needDefault(1), 0);
  assert.equal(needStep(3, 1, 4), 3);
  assert.equal(needStep(3, -1, 4), 2);
  assert.equal(needStep(1, -1, 4), 1);
  assert.equal(needStep(0, -1, 4), 2, "порога не было — от «на одну меньше»");
});

test("порядок «выше / ниже»: сосед меняется местами, край — null", () => {
  assert.deepEqual(moveId([3, 1, 2], 1, -1), [1, 3, 2]);
  assert.deepEqual(moveId([3, 1, 2], 1, 1), [3, 2, 1]);
  assert.equal(moveId([3, 1, 2], 3, -1), null);
  assert.equal(moveId([3, 1, 2], 2, 1), null);
  assert.equal(moveId([3, 1, 2], 9, 1), null);
});

test("подписи: дни, строка листа «по будням · 7–10 · одно письмо в 7:30 · достаточно 3 из 4», пауза", () => {
  assert.equal(daysWords("1234567"), "каждый день");
  assert.equal(daysWords("12345"), "по будням");
  assert.equal(daysWords("67"), "по выходным");
  assert.equal(daysWords("531"), "пн ср пт");
  assert.equal(shortTime("07:30"), "7:30");
  const f = groupFormOf(G);
  assert.equal(groupSum(f, 4), "по будням · 7–10 · одно письмо в 7:30 · достаточно 3 из 4");
  assert.equal(groupSum(f, 4, { paused: true }), "по будням · 7–10 · одно письмо в 7:30 · достаточно 3 из 4 · на паузе");
  assert.equal(groupSum(f, 3), "по будням · 7–10 · одно письмо в 7:30", "порог не меньше числа привычек — «сделаны все»");
  assert.equal(groupSum({ ...f, time: "", winOn: false }, 4, { first: "12:00" }), "по будням · одно письмо в 12:00 · достаточно 3 из 4");
  assert.equal(groupSum({ ...f, winFrom: "07:30", winTo: "10:15" }, 0), "по будням · 7:30–10:15 · одно письмо в 7:30");
  assert.equal(groupSum({ ...blankGroup() }, 0), "каждый день · вопросы по отдельности");
  assert.equal(groupSum({ ...blankGroup(), remind: "off" }, 2), "каждый день · без напоминаний");
  assert.equal(pauseWords("2026-12-20"), "на паузе до 20 декабря");
  assert.equal(pauseWords(null), "на паузе");
});

test("«Так напишет Рина»: как первое письмо сервера — имена со строчной, порог и серия только когда есть", () => {
  const names = ["Вода", "Зарядка", "Витамины", "План дня"];
  assert.equal(letterText("Утро", names, { need: 3, streak: 12 }), "🔁 Утро — 4 привычки: вода, зарядка, витамины, план дня. Достаточно 3 из 4. (серия 12 🔥)");
  assert.equal(letterText("Утро", names), "🔁 Утро — 4 привычки: вода, зарядка, витамины, план дня.");
  assert.equal(letterText("Утро", names, { need: 4, streak: 1 }), "🔁 Утро — 4 привычки: вода, зарядка, витамины, план дня.", "порог = все и серия в один день — не пишутся");
  // В письмо входят не все (у одной своё время): счёт порога — по всей группе.
  assert.equal(letterText("Утро", ["Вода", "English", "ЛФК"], { need: 3, total: 4 }), "🔁 Утро — 3 привычки: вода, English, ЛФК. Достаточно 3 из 4.");
  assert.equal(letterText("Зал", ["Жим"]), "🔁 Зал — 1 привычка: жим.");
  assert.equal(letterText("Зал", []), "В группе пока нет привычек.");
});

test("строка группы в сетке: «сегодня 2 из 4 · серия 12 · по будням», не её день, пауза, пусто; счёт и клетки", () => {
  assert.equal(groupSub(G), "сегодня 2 из 4 · серия 12 · по будням");
  assert.equal(groupSub({ ...G, due: false }), "сегодня не её день · серия 12 · по будням");
  assert.equal(groupSub({ ...G, streak_on: false, streak: 0 }), "сегодня 2 из 4 · по будням");
  assert.equal(groupSub({ ...G, paused: true, paused_until: "2026-12-20", due: false }), "на паузе до 20 декабря · серия 12");
  assert.equal(groupSub({ ...G, paused: true, paused_until: null, due: false, streak: 0 }), "на паузе");
  assert.equal(groupSub({ ...G, members: [], due: false, total: 0, done: 0, streak: 0 }), "пусто · по будням");
  assert.equal(groupCountText(G), "2/4 · достаточно 3");
  assert.equal(groupCountText({ ...G, done: 3, closed: true }), "3/4", "порог набран — без «достаточно»");
  assert.equal(groupCountText({ ...G, need_today: 4 }), "2/4");
  const cells = [
    { day: "2026-12-07", state: "done" as const, done: 3, total: 4 }, { day: "2026-12-08", state: "part" as const, done: 1, total: 4 },
    { day: "2026-12-09", state: "none" as const, done: 0, total: 4 }, { day: "2026-12-10", state: "none" as const, done: 0, total: 4 },
    { day: "2026-12-06", state: "rest" as const, done: 0, total: 0 },
  ];
  assert.deepEqual(groupTally(cells, "2026-12-09"), { done: 1, due: 3 }, "дни после сегодня и «не её день» в итог не идут");
  assert.equal(groupCellTitle(cells[0]), "засчитана: 3 из 4");
  assert.equal(groupCellTitle(cells[1]), "1 из 4");
  assert.equal(groupCellTitle(cells[4]), "не её день");
});

test("привычка в группе: «как у группы», «свои дни: пн ср пт», своё время; у группы «по отдельности» — время вопроса", () => {
  assert.equal(memberSub({ week: "12345", times: ["07:30"], own_days: 0, own_remind: 0 }, G), "как у группы");
  assert.equal(memberSub({ week: "135", times: ["07:30"], own_days: 1, own_remind: 0 }, G), "свои дни: пн ср пт");
  assert.equal(memberSub({ week: "12345", times: ["07:40"], own_days: 0, own_remind: 1 }, G), "7:40");
  assert.equal(memberSub({ week: "1234567", every: 2, times: [], quiet: 1, own_days: 1, own_remind: 1 }, G), "свои дни: через день · без напоминаний");
  assert.equal(memberSub({ week: "12345", times: ["07:40"], own_days: 0, own_remind: 0 }, { remind: "each" }), "7:40");
  assert.equal(groupDaysHint(G), "по будням");
  assert.equal(groupRemindHint(G, "12:00"), "одним письмом в 7:30");
  assert.equal(groupRemindHint({ remind: "together", time: "" }, "12:00"), "одним письмом в 12:00");
  assert.equal(groupRemindHint({ remind: "each", time: "" }, "12:00"), "по отдельности, в своё время");
  assert.equal(groupRemindHint({ remind: "off", time: "" }, "12:00"), "без напоминаний");
});

test("раскладка: группы по порядку сервера, внутри — порядок человека (members); остальные и привычки удалённой группы — «Без группы»", () => {
  const habits = [{ id: 1, group_id: 7 }, { id: 2, group_id: 7 }, { id: 3, group_id: 7 }, { id: 5, group_id: null }, { id: 6, group_id: 99 }];
  const s = splitByGroup(habits, [G, { ...G, id: 8, members: [] }]);
  assert.deepEqual(s.groups.map((x) => [x.g.id, x.rows.map((h) => h.id)]), [[7, [3, 1, 2]], [8, []]], "привычки 4 нет в сетке (завершена) — её строки нет");
  assert.deepEqual(s.free.map((h) => h.id), [5, 6]);
  assert.deepEqual(splitByGroup(habits, []).free.length, 5, "групп нет — сетка прежняя");
});

test("адрес ?g=7, свёрнутые группы, тело паузы, плашки листа — дословно из макета", () => {
  assert.equal(groupFromSearch("?g=7"), 7);
  assert.equal(groupFromSearch("?h=3&g=12"), 12);
  assert.equal(groupFromSearch("?g=abc"), null);
  assert.equal(groupFromSearch("?g=-1"), null);
  assert.equal(groupFromSearch(""), null);
  assert.deepEqual([...parseFold("3,7,x,0")], [3, 7]);
  assert.deepEqual([...parseFold(null)], []);
  assert.equal(foldText(toggleFold(parseFold("3,7"), 5)), "3,5,7");
  assert.equal(foldText(toggleFold(parseFold("3,7"), 3)), "7");
  assert.deepEqual(pauseBody("2026-12-20", "2026-12-09"), { pause: { until: "2026-12-20" } });
  assert.deepEqual(pauseBody(null, "2026-12-09"), { pause: { until: null } }, "«пока не верну»");
  assert.equal(pauseBody("2026-12-09", "2026-12-09"), null, "день возврата — позже сегодняшнего");
  assert.equal(pauseBody("завтра", "2026-12-09"), null);
  assert.equal(pausedNote("Зал", "2026-12-20"), "Группа «Зал» на паузе до 20 декабря.");
  assert.equal(pausedNote("Зал", null), "Группа «Зал» на паузе.");
  assert.equal(resumedNote("Зал"), "Группа «Зал» снова в расписании.");
  assert.equal(deletedNote("Утро"), "Группа «Утро» — в корзине, привычки на месте");
  assert.equal(joinedNote("Вода", "Утро"), "«Вода» — в группе «Утро»");
  assert.equal(leftNote("Вода"), "«Вода» — без группы, дни и время остались");
  assert.equal(groupColor(3), "var(--hgrp-3)");
  assert.equal(groupColor(0), undefined);
  assert.equal(groupColor(9), undefined);
  assert.deepEqual(GROUP_COLOR_NAMES, ["Без цвета", "Золотой", "Бирюзовый", "Сиреневый", "Розовый", "Зелёный"]);
});

// ── лист привычки: «Как у группы · Свои» ──

/** Привычка в группе «как у группы»: сервер отдаёт действующие значения (дни и время группы) и рядом свои (own). */
const H = {
  title: "Вода", week: "12345", every: 1, start_date: "2026-12-01", end_date: null, times: ["07:30"], quiet: 0, per_day: 1,
  group_id: 7, own_days: 0, own_remind: 0, own: { days: "1234567", every: 1, every_from: null, times: "[]", quiet: 0 },
};
const FG = { id: 7, days: "12345", remind: "together" as const, time: "07:30" };

test("форма привычки в группе держит свои значения, а не значения группы; без изменений — пустое тело", () => {
  const f = formOf(H);
  assert.equal(f.group, 7);
  assert.equal(f.ownDays, false);
  assert.equal(f.ownRemind, false);
  assert.equal(f.days, "1234567", "свои дни из own, а не дни группы");
  assert.deepEqual(f.times, [], "своё время из own, а не время письма группы");
  assert.deepEqual(formBody(f, f), {});
  // Название сменили — дни и время группы привычке не записываются.
  assert.deepEqual(formBody({ ...f, title: "Вода утром" }, f), { title: "Вода утром" });
  // Без группы — как раньше: оба признака true, группы в теле нет.
  const free = formOf({ ...H, group_id: null, own: undefined });
  assert.equal(free.group, null);
  assert.ok(free.ownDays && free.ownRemind);
  assert.equal(free.days, "12345");
});

test("«Свои» и «Как у группы»: шлётся признак; значения — только при «Свои»", () => {
  const f = formOf(H);
  // «Свои» у дней, дни не трогали: признак и свои дни (сервер сверит их со своими днями привычки).
  assert.deepEqual(formBody({ ...f, ownDays: true }, f), { own_days: true, every: 1, days: "1234567" });
  assert.deepEqual(formBody({ ...f, ownDays: true, days: "135" }, f), { own_days: true, every: 1, days: "135" });
  assert.deepEqual(formBody({ ...f, ownRemind: true, times: ["08:00"] }, f), { own_remind: true, times: ["08:00"], quiet: false });
  // Обратно «Как у группы»: только признак, ни дней, ни времени (сервер такое тело с днями не примет).
  const own = formOf({ ...H, own_days: 1, own_remind: 1, week: "135", times: ["08:00"], own: { days: "135", every: 1, every_from: null, times: "[\"08:00\"]", quiet: 0 } });
  assert.deepEqual(own.times, ["08:00"]);
  assert.deepEqual(formBody({ ...own, ownDays: false }, own), { own_days: false });
  assert.deepEqual(formBody({ ...own, ownRemind: false }, own), { own_remind: false });
  assert.deepEqual(formBody({ ...own, ownDays: false, ownRemind: false, days: "1" }, own), { own_days: false, own_remind: false }, "спрятанные поля не уходят");
  // «Свои» остались «Свои», сменили дни — как у привычки без группы.
  assert.deepEqual(formBody({ ...own, days: "24" }, own), { every: 1, days: "24" });
});

test("поле «Группа»: вынуть — действующее становится своим и уходит явно; положить — правило сервера; новая наследует", () => {
  const f = formOf(H);
  // Вынули из группы «как у группы»: в форме — дни и время группы, они и уходят (расписание не скачет).
  const out = { ...f, ...pickGroup(f, null, f, FG) };
  assert.equal(out.group, null);
  assert.equal(out.days, "12345");
  assert.deepEqual(out.times, ["07:30"]);
  assert.deepEqual(formBody(out, f), { group_id: null, every: 1, days: "12345", times: ["07:30"], quiet: false });
  // У группы «без напоминаний» вынутая привычка остаётся без напоминаний.
  assert.equal({ ...f, ...pickGroup(f, null, f, { ...FG, remind: "off" }) }.remind, false);
  // Свободную привычку кладут в группу: те же дни и нет своего времени — «как у группы»; иначе «Свои».
  const free = formOf({ ...H, group_id: null, own: undefined, week: "12345", times: [] });
  const same = { ...free, ...pickGroup(free, FG, free, null) };
  assert.deepEqual([same.group, same.ownDays, same.ownRemind], [7, false, false]);
  assert.deepEqual(formBody(same, free), { group_id: 7, own_days: false, own_remind: false });
  const other = formOf({ ...H, group_id: null, own: undefined, week: "135", times: ["09:00"] });
  const kept = { ...other, ...pickGroup(other, FG, other, null) };
  assert.deepEqual([kept.ownDays, kept.ownRemind], [true, true]);
  assert.deepEqual(formBody(kept, other), { group_id: 7, own_days: true, own_remind: true, every: 1, days: "135", times: ["09:00"], quiet: false });
  // Из группы в группу: дни прежней группы становятся своими, если у новой другие; напоминания «как у группы» остаются.
  const moved = { ...f, ...pickGroup(f, { id: 8, days: "67", remind: "each", time: "" }, f, FG) };
  assert.deepEqual([moved.group, moved.ownDays, moved.ownRemind, moved.days], [8, true, false, "12345"]);
  assert.deepEqual(formBody(moved, f), { group_id: 8, own_days: true, own_remind: false, every: 1, days: "12345" });
  assert.deepEqual(pickGroup(f, FG, f, FG), {}, "та же группа — ничего не меняется");
  // Новая привычка сразу в группе: дни не трогали — наследует оба правила, дни и время в теле не идут.
  const fresh = { ...blankForm("2026-12-09"), title: "Зарядка" };
  const inG = { ...fresh, ...pickGroup(fresh, FG, fresh, null, true) };
  assert.deepEqual([inG.ownDays, inG.ownRemind], [false, false]);
  assert.deepEqual(formBody(inG), { title: "Зарядка", start_date: "2026-12-09", end_date: null, per_day: 1, group_id: 7, own_days: false, own_remind: false });
  const touched = { ...fresh, days: "135", times: ["08:00"] };
  assert.deepEqual(formBody({ ...touched, ...pickGroup(touched, FG, fresh, null, true) }), {
    title: "Зарядка", start_date: "2026-12-09", end_date: null, per_day: 1, every: 1, days: "135", times: ["08:00"], quiet: false, group_id: 7, own_days: true, own_remind: true,
  });
});

test("поле «Группа»: щелчки по чипам — не членство; в группу и обратно, из группы и обратно — тело пустое", () => {
  const G8 = { id: 8, days: "67", remind: "each" as const, time: "" };
  /** Цепочка щелчков, как в листе: исходная форма и группа из базы одни и те же на всю цепочку. */
  const clicks = (start: HabitForm, home: typeof FG | null, path: ((typeof FG) | typeof G8 | null)[], fresh = false) =>
    path.reduce((f, to) => ({ ...f, ...pickGroup(f, to, start, home, fresh) }), start);

  // А. Привычка без группы, своего времени нет: «Утро» и обратно — группа с письмом, «без напоминаний», с другими днями.
  for (const g of [FG, { ...FG, remind: "off" as const }, { ...FG, days: "135" }]) {
    for (const week of ["12345", "135", "1234567"]) {
      const free = formOf({ ...H, group_id: null, own: undefined, week, times: [] });
      const round = clicks(free, null, [g, null]);
      assert.deepEqual(round, free, `без группы → ${g.remind}/${g.days} → без группы, дни ${week}`);
      assert.deepEqual(formBody(round, free), {});
    }
  }
  // Со своим временем и циклом — то же.
  const cyc = formOf({ ...H, group_id: null, own: undefined, every: 3, every_from: "2026-12-02", times: ["09:00"] });
  assert.deepEqual(clicks(cyc, null, [FG, null]), cyc);
  // Через две группы и обратно; вторая группа считается от исходного, а не от первой: дни первой своими не становятся.
  const free = formOf({ ...H, group_id: null, own: undefined, week: "1234567", times: [] });
  const viaTwo = clicks(free, null, [FG, G8]);
  assert.deepEqual([viaTwo.group, viaTwo.days, viaTwo.times, viaTwo.remind], [8, "1234567", [], true]);
  assert.deepEqual(formBody(viaTwo, free), { group_id: 8, own_days: true, own_remind: false, every: 1, days: "1234567" });
  assert.deepEqual(formBody(clicks(free, null, [FG, G8, null]), free), {});
  // Правка, не связанная с группой, круговой путь переживает — и только она уходит.
  const renamed = clicks({ ...free, title: "Вода 2л" }, null, []);
  const kept = [FG, null].reduce<HabitForm>((f, to) => ({ ...f, ...pickGroup(f, to, free, null) }), renamed);
  assert.deepEqual(formBody(kept, free), { title: "Вода 2л" });
  // Свои дни, поправленные до щелчков, тоже остаются.
  const days = [FG, null].reduce<HabitForm>((f, to) => ({ ...f, ...pickGroup(f, to, free, null) }), { ...free, days: "24" });
  assert.deepEqual(formBody(days, free), { every: 1, days: "24" });

  // Б. Привычка в «Утро», всё «как у группы»: «Без группы» и снова «Утро» — как было, из письма группы не выпадает.
  const f = formOf(H);
  const away = clicks(f, FG, [null]);
  assert.deepEqual(away.times, ["07:30"], "на шаге «без группы» действующее стало своим");
  const home = clicks(f, FG, [null, FG]);
  assert.deepEqual(home, f);
  assert.deepEqual(formBody(home, f), {});
  assert.deepEqual(formBody(clicks(f, FG, [G8, FG]), f), {});
  assert.deepEqual(formBody(clicks(f, FG, [null, G8, null, FG]), f), {});
  // Группа «без напоминаний»: вынули и вернули — привычка не стала «без напоминаний» со своим признаком.
  const off = { ...FG, remind: "off" as const };
  assert.deepEqual(formBody(clicks(f, off, [null, off]), f), {});
  // Из исходной группы через «Без группы» в другую — то же, что сразу в другую (отсчёт от базы).
  assert.deepEqual(clicks(f, FG, [null, G8]), clicks(f, FG, [G8]));
  assert.deepEqual(formBody(clicks(f, FG, [null, G8]), f), { group_id: 8, own_days: true, own_remind: false, every: 1, days: "12345" });
  // …и через другую группу в «Без группы» — то же, что сразу вынуть: своими становятся значения группы из базы.
  assert.deepEqual(clicks(f, FG, [G8, null]), clicks(f, FG, [null]));
  // В группе со своими днями и временем: вынули и вернули — свои остались своими.
  const own = formOf({ ...H, own_days: 1, own_remind: 1, week: "135", times: ["08:00"], own: { days: "135", every: 1, every_from: null, times: "[\"08:00\"]", quiet: 0 } });
  assert.deepEqual(clicks(own, FG, [null, FG]), own);

  // Новая привычка: группа и обратно — дни формы не заменяются днями группы, тело как у привычки без группы.
  const fresh = { ...blankForm("2026-12-09"), title: "Зарядка" };
  assert.deepEqual(clicks(fresh, null, [FG, null], true), fresh);
  assert.deepEqual(clicks(fresh, null, [{ ...FG, remind: "off" as const }, null], true), fresh);
});

test("поле «Группа»: правки человека между щелчками по чипам не теряются; откатывается только подставленное", () => {
  const G8 = { id: 8, days: "67", remind: "each" as const, time: "" };
  type To = typeof FG | typeof G8 | null;
  /** Шаг — щелчок по чипу (группа или null) либо правка человека (функция). */
  const walk = (start: HabitForm, home: typeof FG | null, steps: (To | ((f: HabitForm) => Partial<HabitForm>))[]) =>
    steps.reduce<HabitForm>((f, s) => ({ ...f, ...(typeof s === "function" ? s(f) : pickGroup(f, s, start, home)) }), start);
  const f = formOf(H); // в группе 7, всё «как у группы»: дни 12345, письмо 07:30; свои (спрятанные) — каждый день, без времени
  const edit = () => ({ days: "135", times: ["09:00"] });

  // (а) «Без группы» → правим подставленные дни и время → другая группа: обе правки уходят.
  const a = walk(f, FG, [null, edit, G8]);
  assert.deepEqual([a.group, a.days, a.times, a.ownDays, a.ownRemind], [8, "135", ["09:00"], true, true]);
  assert.deepEqual(formBody(a, f), { group_id: 8, own_days: true, own_remind: true, every: 1, days: "135", times: ["09:00"], quiet: false });
  // (б) …или обратно в свою группу: правки — «Свои», «Сохранить» не гаснет.
  const b = walk(f, FG, [null, edit, FG]);
  assert.deepEqual([b.group, b.days, b.times, b.ownDays, b.ownRemind], [7, "135", ["09:00"], true, true]);
  assert.deepEqual(formBody(b, f), { own_days: true, own_remind: true, every: 1, days: "135", times: ["09:00"], quiet: false });
  // Правили только время — дни остаются «как у группы», подставленные дни своими не стали.
  const onlyTime = walk(f, FG, [null, () => ({ times: ["09:00"] }), FG]);
  assert.deepEqual([onlyTime.ownDays, onlyTime.days, onlyTime.ownRemind], [false, f.days, true]);
  assert.deepEqual(formBody(onlyTime, f), { own_remind: true, times: ["09:00"], quiet: false });
  // (в) В своей группе переключили на «Свои» и выбрали дни → «Без группы» → обратно: и «Свои», и дни на месте.
  const c = walk(f, FG, [() => ({ ownDays: true, days: "24" }), null, FG]);
  assert.deepEqual([c.ownDays, c.days, c.ownRemind], [true, "24", false]);
  assert.deepEqual(formBody(c, f), { own_days: true, every: 1, days: "24" });
  // Только сегмент «Свои», без правки дней — тоже остаётся.
  assert.deepEqual(formBody(walk(f, FG, [() => ({ ownDays: true }), null, FG]), f), { own_days: true, every: 1, days: "1234567" });
  // (г) «Свои» напоминания и время 08:00 → «Без группы» → другая группа: время на месте.
  const d = walk(f, FG, [() => ({ ownRemind: true, times: ["08:00"] }), null, G8]);
  assert.deepEqual([d.times, d.ownRemind, d.days, d.ownDays], [["08:00"], true, "12345", true]);
  assert.deepEqual(formBody(d, f), { group_id: 8, own_days: true, own_remind: true, every: 1, days: "12345", times: ["08:00"], quiet: false });
  // «Свои» и время, поставленные в чужой группе, переживают «Без группы» и возврат в любую группу.
  const e = walk(f, FG, [G8, () => ({ ownRemind: true, times: ["08:00"] }), null]);
  assert.deepEqual(e.times, ["08:00"], "время группы поверх своего не подставляется");
  assert.deepEqual(walk(e, FG, [G8]).ownRemind, true);
  assert.deepEqual(formBody(walk(f, FG, [G8, () => ({ ownRemind: true, times: ["08:00"] }), null, FG]), f), { own_remind: true, times: ["08:00"], quiet: false });
  // Сколько ни щёлкай после правки — она в теле.
  const many = walk(f, FG, [null, edit, G8, null, FG, G8, FG, null, FG]);
  assert.deepEqual(formBody(many, f), formBody(b, f));
  assert.deepEqual(formBody(walk(f, FG, [null, edit, FG, null, G8, null, G8]), f), formBody(a, f));
  // В своей группе руками вернули «Как у группы» после своих правок — уходит только признак; вынули — действует группа.
  const own = formOf({ ...H, own_days: 1, own_remind: 1, week: "135", times: ["08:00"], own: { days: "135", every: 1, every_from: null, times: "[\"08:00\"]", quiet: 0 } });
  const like = walk(own, FG, [() => ({ ownDays: false }), null, FG]);
  assert.deepEqual(formBody(like, own), { own_days: false });
  assert.equal(walk(own, FG, [() => ({ ownDays: false }), null]).days, "12345");
  assert.deepEqual(like.days, "135", "свои дни под «Как у группы» целы");

  // Без правок человека: любой путь с возвратом — форма как при открытии и пустое тело; «A → без группы → B» = «A → B».
  const paths: To[][] = [[null], [G8], [null, G8], [G8, null], [null, G8, null], [G8, null, G8], [null, FG, G8, FG, null]];
  for (const start of [f, own, formOf({ ...H, own_days: 1 }), formOf({ ...H, own_remind: 1, times: ["08:00"], own: { ...H.own, times: "[\"08:00\"]" } })]) {
    for (const p of paths) {
      const round = walk(start, FG, [...p, FG]);
      assert.deepEqual(round, start, `путь ${p.map((x) => x?.id ?? 0).join("→")}`);
      assert.deepEqual(formBody(round, start), {});
    }
    assert.deepEqual(walk(start, FG, [null, G8]), walk(start, FG, [G8]));
    assert.deepEqual(walk(start, FG, [G8, null]), walk(start, FG, [null]));
  }
  // Служебная память в тело не идёт и при открытии пуста.
  assert.equal(f.auto, null);
  assert.equal(blankForm("2026-12-09").auto, null);
  assert.ok(walk(f, FG, [null]).auto);
  assert.ok(!("auto" in formBody(walk(f, FG, [null]), f)) && !("auto" in formBody(walk(blankForm("2026-12-09"), null, [FG]))));
  // Тело не нарушает правил сервера (api/habits.ts): own_days false — без days / every, own_remind false — без times / quiet.
  for (const steps of [[null, edit, G8], [null, edit, FG], [G8, edit, null, FG], [() => ({ ownDays: true, days: "24" }), G8, () => ({ ownDays: false }), null, G8]] as Parameters<typeof walk>[2][]) {
    const body = formBody(walk(f, FG, steps), f);
    if (body.own_days === false) assert.ok(!("days" in body) && !("every" in body));
    if (body.own_remind === false) assert.ok(!("times" in body) && !("quiet" in body));
    if (body.group_id === null) assert.ok(body.own_days === undefined && body.own_remind === undefined);
  }
  // Сегмент, переключённый руками в чужой группе, помнится за ней.
  const back8 = walk(f, FG, [G8, () => ({ ownDays: false }), null, G8]);
  assert.equal(back8.ownDays, false);
});

test("поле «Группа»: группа «по отдельности» — поменянные напоминания уходят как «Свои», а не теряются", () => {
  const EACH = { id: 8, days: "67", remind: "each" as const, time: "" };
  const src = (over: object) => formOf({ ...H, group_id: null, own: undefined, week: "67", ...over });
  // Тихая привычка без группы → включили «Напоминать» → чип группы «по отдельности»: при «как у группы» там действуют столбцы
  // самой привычки, на сервере осталось бы quiet = 1.
  const quiet = src({ times: [], quiet: 1 });
  const on = { ...quiet, remind: true };
  const a = { ...on, ...pickGroup(on, EACH, quiet, null) };
  assert.equal(a.ownRemind, true, "в листе — «Свои»: поля видны");
  assert.deepEqual(formBody(a, quiet, EACH), { group_id: 8, own_days: false, own_remind: true, times: [], quiet: false });
  // Время 09:00 → убрали время → чип: без «Свои» время осталось бы на сервере.
  const timed = src({ times: ["09:00"] });
  const cut = { ...timed, times: [] };
  const b = { ...cut, ...pickGroup(cut, EACH, timed, null) };
  assert.deepEqual(formBody(b, timed, EACH), { group_id: 8, own_days: false, own_remind: true, times: [], quiet: false });
  // …и через группу с письмом (там «как у группы») в группу «по отдельности»: правка помнится, хотя сделана два щелчка назад.
  const via = [FG, EACH].reduce<HabitForm>((f, g) => ({ ...f, ...pickGroup(f, g, quiet, null) }), on);
  assert.deepEqual(formBody(via, quiet, EACH).own_remind, true);
  assert.equal(formBody(via, quiet, EACH).quiet, false);
  // Не трогали — «как у группы», как и раньше (правило сервера): тихая остаётся со своим признаком, без времени — наследует.
  assert.deepEqual(formBody({ ...quiet, ...pickGroup(quiet, EACH, quiet, null) }, quiet, EACH), { group_id: 8, own_days: false, own_remind: true, quiet: true });
  const plain = src({ times: [] });
  assert.deepEqual(formBody({ ...plain, ...pickGroup(plain, EACH, plain, null) }, plain, EACH), { group_id: 8, own_days: false, own_remind: false });
  // Сегмент «Как у группы» руками поверх своей правки в такой группе: в ней это те же «свои» напоминания — правка уходит.
  const seg = { ...a, ownRemind: false };
  assert.deepEqual(formBody(seg, quiet, EACH), { group_id: 8, own_days: false, own_remind: true, times: [], quiet: false });
  assert.deepEqual(formBody(seg, quiet, FG).own_remind, false, "у группы с письмом «Как у группы» — письмо группы");
  // Привычка уже в такой группе, «как у группы»: «Свои» → время → обратно «Как у группы» — время не теряется.
  const inEach = formOf({ ...H, group_id: 8, own: { ...H.own, days: "67" } });
  assert.deepEqual(formBody({ ...inEach, times: ["08:00"] }, inEach, EACH), { own_remind: true, times: ["08:00"], quiet: false });
  assert.deepEqual(formBody(inEach, inEach, EACH), {});
  // Новая привычка: время задали, чип «по отдельности», сегмент «Как у группы» — время уходит.
  const fresh = { ...blankForm("2026-12-09"), title: "Зарядка", times: ["08:00"] };
  const nw = { ...fresh, ...pickGroup(fresh, EACH, blankForm("2026-12-09"), null, true), ownRemind: false };
  assert.deepEqual([formBody(nw, undefined, EACH).own_remind, formBody(nw, undefined, EACH).times], [true, ["08:00"]]);
});

test("тихая привычка со временем в базе: включили «Напоминать» и убрали время — время уходит пустым", () => {
  // ПКМ «без напоминаний» время в базе не стирает: форма сверяет своё время с ним, а не с пустым списком.
  const q = formOf({ ...H, group_id: null, own: undefined, times: ["08:00"], quiet: 1 });
  assert.deepEqual(q.times, ["08:00"]);
  assert.deepEqual(formBody(q, q), {});
  assert.deepEqual(formBody({ ...q, remind: true }, q), { quiet: false });
  assert.deepEqual(formBody({ ...q, remind: true, times: [] }, q), { times: [], quiet: false });
  assert.deepEqual(formBody({ ...q, times: ["09:00"] }, q), {}, "галка снята — время спрятано и не уходит");
});

test("поле «Группа»: смена группы чипом не стирает спрятанное своё время у «без напоминаний» (уходит только quiet: true)", () => {
  const OFF = { id: 9, days: "135", remind: "off" as const, time: "" };
  // В группе «без напоминаний», напоминания «как у группы», своё время 10:10 → «Без группы»: на сервере 10:10 остаётся
  // (как на голом POST {group_id: null}), а не стирается times: [].
  const inOff = formOf({ ...H, group_id: 9, own_days: 0, own_remind: 0, own: { days: "135", every: 1, every_from: null, times: '["10:10"]', quiet: 0 } });
  const out = { ...inOff, ...pickGroup(inOff, null, inOff, OFF) };
  assert.deepEqual([out.remind, out.times], [false, ["10:10"]]);
  assert.deepEqual(formBody(out, inOff, null), { group_id: null, every: 1, days: "135", quiet: true });
  // Тихая со временем 06:45 в базе, без группы → чип группы: время не уходит пустым.
  const q = formOf({ ...H, group_id: null, own: undefined, times: ["06:45"], quiet: 1 });
  for (const g of [FG, OFF, { id: 8, days: "67", remind: "each" as const, time: "" }]) {
    const b = formBody({ ...q, ...pickGroup(q, g, q, null) }, q, g);
    assert.equal(b.quiet, true);
    assert.ok(!("times" in b), `группа ${g.id}: ${JSON.stringify(b)}`);
  }
  // Время поменяли, потом сняли галку — правка уходит как раньше.
  assert.deepEqual(formBody({ ...q, times: ["09:00"], ...pickGroup({ ...q, times: ["09:00"] }, FG, q, null) }, q, FG).times, []);
});

test("поле «Группа»: последнее слово — за более поздним действием; правка после сегмента сбрасывает запомненное «Как у группы»", () => {
  const G8 = { id: 8, days: "67", remind: "each" as const, time: "" };
  type Step = typeof FG | typeof G8 | null | ((f: HabitForm) => Partial<HabitForm>);
  const walk = (start: HabitForm, home: typeof FG | null, steps: Step[]) =>
    steps.reduce<HabitForm>((f, s) => ({ ...f, ...(typeof s === "function" ? s(f) : pickGroup(f, s, start, home)) }), start);
  // В группе 7 со своими днями 135 → чип G8 → сегмент дней «Как у группы» → «Без группы» → дни 35 → снова G8.
  const own = formOf({ ...H, own_days: 1, own_remind: 1, week: "135", times: ["08:00"], own: { days: "135", every: 1, every_from: null, times: "[\"08:00\"]", quiet: 0 } });
  const b = walk(own, FG, [G8, () => ({ ownDays: false }), null, () => ({ days: "35" }), G8]);
  assert.deepEqual([b.group, b.ownDays, b.days], [8, true, "35"]);
  assert.deepEqual(formBody(b, own, G8), { group_id: 8, own_days: true, own_remind: true, every: 1, days: "35", times: ["08:00"], quiet: false });
  // Без правки после сегмента «Как у группы» помнится, как и раньше.
  assert.equal(walk(own, FG, [G8, () => ({ ownDays: false }), null, G8]).ownDays, false);
  // Правка, потом сегмент (в одной группе, между двумя щелчками): последнее слово — сегмент.
  const seg = walk(own, FG, [G8, () => ({ days: "35" }), () => ({ ownDays: false }), null, G8]);
  assert.equal(seg.ownDays, false);
  assert.equal(walk(own, FG, [G8, () => ({ days: "35" }), () => ({ ownDays: false }), null]).days, "35", "а сами дни — его: вне группы стоят они");
  // …и когда «Как у группы» там уже стояло: «Свои» → правка → снова «Как у группы» — помнится последнее.
  const again = walk(own, FG, [G8, () => ({ ownDays: false }), null, G8, () => ({ ownDays: true }), () => ({ days: "5" }), () => ({ ownDays: false }), null, G8]);
  assert.deepEqual([again.ownDays, walk(again, FG, []).days], [false, "5"]);
  // То же для напоминаний: сегмент «Как у группы» в группе с письмом → «Без группы» → своё время → снова группа.
  const G9 = { id: 9, days: "135", remind: "together" as const, time: "06:00" };
  const r = walk(own, FG, [G9, () => ({ ownRemind: false }), null, () => ({ times: ["21:00"] }), G9]);
  assert.deepEqual([r.ownRemind, r.times], [true, ["21:00"]]);
  assert.deepEqual(formBody(r, own, G9), { group_id: 9, own_days: false, own_remind: true, times: ["21:00"], quiet: false });
  // …и в исходной группе: «Как у группы» руками, потом правка вне группы — в ней снова «Свои» с новыми днями.
  const h = walk(own, FG, [() => ({ ownDays: false }), null, () => ({ days: "24" }), FG]);
  assert.deepEqual([h.ownDays, h.days], [true, "24"]);
  assert.deepEqual(formBody(h, own, FG), { every: 1, days: "24" });
  // Запомненное «Свои» правка не трогает.
  const keep = walk(formOf(H), FG, [G8, () => ({ ownRemind: true }), null, () => ({ days: "24" }), G8]);
  assert.equal(keep.ownRemind, true);
});

// ── корзина, список возможностей, вид ──

test("корзина: группа привычек — свой вид; «Вернуть» и «удалить навсегда» идут в ручки групп", () => {
  assert.deepEqual(purgeBody("habitGroup", 7), { habit_groups: [7] });
  assert.deepEqual(restoreCall("habitGroup", 7), { url: "/api/habit-groups/7", body: { status: "active" } });
  assert.deepEqual(restoreCall("habit", 7), { url: "/api/habits/7", body: { status: "active" } }, "привычка — как была");
  assert.equal(trashGroupSub(4), "группа привычек · 4 привычки");
  assert.equal(trashGroupSub(1), "группа привычек · 1 привычка");
  assert.equal(trashGroupSub(12), "группа привычек · 12 привычек");
  assert.equal(trashGroupSub(0), "группа привычек · пустая");
  const tsx = read("screens/Trash.tsx");
  assert.match(tsx, /\["habitGroup", "Группы привычек", "habits"\]/);
  assert.match(tsx, /trash\.habit_groups \?\? \[\]/, "старый сервер — поля нет");
});

test("«Возможности»: у групп и привычек без группы есть отдельные примеры в копии виджета", () => {
  const habits = SECTIONS.find((s) => s.id === "habits")!;
  assert.ok(habits.rows.length <= 11);
  assert.equal(habits.rows.find((r) => r.id === "habit-other-days")?.demo, "habits10");
  const row = habits.rows.find((r) => r.id === "habit-groups")!;
  assert.equal(row.go, "/habits");
  assert.equal(row.demo, "habits7");
  assert.match(row.where!, /«\+ Группа»/);
  assert.deepEqual(row.on, ["site", "widget", "telegram"]);
  // Пример: строка группы раскрывается, две отметки закрывают группу и продлевают серию, Рина говорит одну строку.
  const sc = script("habits7");
  assert.equal(sc.start.group?.open, false);
  assert.equal(sc.start.group?.rows.filter((h) => h.done).length, 1);
  assert.equal(sc.start.group?.streak, 5);
  const end = finalState("habits7");
  assert.equal(end.group?.open, false);
  assert.ok(end.group?.rows.every((h) => h.done));
  assert.equal(end.group?.streak, 6);
  assert.equal(end.bubble?.text, "„Вечер“: 3 из 3, всё сделано.");
  assert.equal(finalState("habits0").group, null, "в остальных примерах групп нет");
});

test("цвета групп — свои токены --hgrp-1..5 в обеих темах; в правилах экранов сырых цветов нет", () => {
  const css = read("styles.css");
  assert.match(css, /--hgrp-1: #8a6600; --hgrp-2: #12808c; --hgrp-3: #5a4fd0; --hgrp-4: #a04bb5; --hgrp-5: #3f7a20;/, "светлая");
  const dark = css.slice(css.indexOf(':root[data-theme="dark"]'));
  assert.match(dark.slice(0, dark.indexOf("}")), /--hgrp-1: #e0b34a; --hgrp-2: #4fb7c9; --hgrp-3: #8f8cf0; --hgrp-4: #d98bc8; --hgrp-5: #7fc46b;/, "тёмная");
  // Виджет всегда тёмный: его копии берут тёмную пару при любой теме сайта.
  assert.match(css, /\.wv-win \{[^}]*--hgrp-1: #e0b34a;[^}]*\}/);
  const rules = css.split("\n").filter((l) => /^\.(hg-g|hg-gbtn|hg-gdot|hg-tune|hg-gsub|hg-gempty|hgs|hgt|he-inh|he-own|wv-grow|wv-gmeta|wv-chev|wv-mem|wv-later)\b/.test(l) || /^\.hg-cell\.hg-gc|^\.hg-title\.hg-in|^\.wv-list li\.wv-(grow|mem|later)/.test(l));
  assert.ok(rules.length > 40, `правил групп: ${rules.length}`);
  for (const l of rules) assert.doesNotMatch(l, /#[0-9a-f]{3,8}\b|rgba?\(/i, l);
  // Красного и «не выполнено» у групп нет.
  for (const l of rules) assert.doesNotMatch(l, /--red|--bad|--error|--habit-skip/, l);
  assert.match(css, /\.hg-cell\.hg-gc\[data-s="done"\] \{ background: var\(--gc, var\(--habit-done\)\); \}/);
  assert.match(css, /\.hg-title\.hg-in \{[^}]*box-shadow: inset 3px 0 0 var\(--gc, var\(--grey\)\); \}/, "линия цвета группы слева у её привычек");
});

test("телефон: лист «Группа» снизу, «выше / ниже / вынуть» и остальные цели — от 44 px", () => {
  const css = read("styles.css");
  const at = css.indexOf("  .sheet.hgs { max-height: 92vh; }");
  assert.ok(at > 0);
  const media = css.slice(css.lastIndexOf("@media", at), css.indexOf("\n}\n", at));
  assert.match(media, /^@media \(max-width: 760px\) \{/);
  assert.match(media, /\.sheet \{ height: auto; max-height: 85vh;[^}]*border-radius: 18px 18px 0 0;/, "лист — снизу");
  assert.match(media, /\.hgs-mem button \{ width: 44px; height: 44px; \}/);
  assert.match(media, /\.hgs-step button \{ width: 44px; height: 44px; \}/);
  assert.match(media, /\.hgs-add button, \.hgs-rc \.segment button, \.hgs \.he-days \.chip-btn, \.hgs-rc > button, \.hgs-pause button, \.hgs-foot button \{ min-height: 44px; \}/);
  assert.match(media, /\.he-own button \{ min-height: 44px; \}/);
  assert.match(media, /\.hgt-head \{ min-height: 44px; \}/);
  assert.match(css, /@media \(max-width: 720px\) \{\n  \.hg-gbtn \{[^}]*\}\n  \.hg-tune \{ width: 44px; height: 44px; \}/);
});

test("экраны: сетка с группами, лист «Группа», лист привычки, «Каждый день» — разметка и тексты из макета", () => {
  const grid = read("screens/Habits.tsx");
  assert.match(grid, /groupFromSearch\(location\.search\)/);
  assert.match(grid, /data-group-row=\{g\.id\}/);
  assert.match(grid, /setGroupEdit\(id\);\s*setFlashGroup\(id\);/, "?g= открывает лист группы");
  assert.match(grid, />\+ Группа<\/button>/);
  assert.match(grid, />\+ Привычка<\/button>/);
  assert.match(grid, />Без группы<\/p>/);
  assert.match(grid, /В группе пока пусто\. Добавьте привычку в листе справа\./);
  assert.match(grid, /aria-label=\{`Настроить группу «\$\{g\.title\}»`\}/);
  assert.match(grid, /data\.groups \?\? \[\]/, "старый сервер — групп нет, сетка прежняя");
  assert.match(grid, /groups\.some\(\(g\) => g\.id === h\.group_id\) \? \{ group_id: h\.group_id, own_days: h\.own_days, own_remind: h\.own_remind, own: h\.own \}/, "листу привычки — свои значения");

  const sheet = read("screens/HabitGroupEdit.tsx");
  for (const t of [">Вид<", ">Напоминания<", ">Правила<", "Название", "Цвет", "Привычки группы", "В виджете", "Строкой", "Раскрыта по умолчанию", "Одним письмом", "По отдельности",
    "Без напоминаний", "Во сколько", "Окно времени", "В окне группа раскрыта в виджете сама.", "Второй вопрос вечером", "Одно письмо с остатком в общее вечернее время.",
    "Так напишет Рина", "Вопрос о каждой привычке в её время, как сейчас.", "Рина о группе не спрашивает. Отмечать можно.", "Группа засчитана, когда", "Сделаны все",
    "Достаточно", "нужно хотя бы две привычки", "Серия группы", "Пауза", "Отпуск, болезнь.", "Рина о группе молчит, серии стоят.", "Поставить на паузу…", "Вернуть сейчас",
    "До даты", "Пока не верну", "Удалить группу", "привычки останутся", "Пусто", "Вынуть из группы", "Выше", "Ниже"]) assert.ok(sheet.includes(t), `в листе нет «${t}»`);
  assert.match(sheet, /status: "deleted", if_status: "active"/, "удаление — со сверкой: старая копия не трогает то, что поменяли в другом месте");
  assert.match(sheet, /\{ \.\.\.body, if_status: "active" \}/);
  assert.match(sheet, /\{ pause: false, if_status: "active" \}/);
  assert.match(sheet, /onUndo=\{\(id\) => void undoNote\(id, say, onChanged\)\}/, "плашка листа — с «Отменить»");
  assert.doesNotMatch(sheet, /confirm\(/, "без «Вы уверены?»: действие сразу, отмена плашкой");

  const edit = read("screens/HabitEdit.tsx");
  assert.match(edit, />Группа<\/span>/);
  assert.match(edit, />Без группы<\/button>/);
  assert.match(edit, />Как у группы<\/button>/);
  assert.match(edit, />Свои<\/button>/);
  assert.match(edit, /\{!ownDays && group && <span className="he-inh">\{groupDaysHint\(group\)\}<\/span>\}/, "значение группы — серым");
  assert.match(edit, /\{!ownRemind && group && <span className="he-inh">\{groupRemindHint\(group, ask\.first\)\}<\/span>\}/);

  const today = read("screens/Today.tsx");
  assert.match(today, /<Daily habits=\{d\.habits\} groups=\{d\.habit_groups\} day=\{d\.day\} onChanged=\{onChanged\} \/>/);
  assert.match(today, /<GroupIcon icon=\{g\.icon\} open=\{open\} \/><b>\{g\.title\}<\/b>\{count && <span className="hgt-n">\{count\}<\/span>\}/, "счёт — в подзаголовке: свёрнутая группа его не прячет");
  assert.match(today, /\{open && <ul className="list habit-list hgt-list">/);

  // Тексты листа и сетки — без эмодзи (письмо Рины в «Так напишет Рина» собирает habitgroup.ts, как сервер).
  for (const [name, raw] of [["HabitGroupEdit", sheet], ["HabitEdit", edit]] as const) {
    const src = raw.replace(/^\s*\/\/.*$/gm, "");
    const texts = [...src.matchAll(/>([^<>{}\n]*[а-яё][^<>{}\n]*)</gi)].map((m) => m[1]).concat([...src.matchAll(/"([^"\n]*[а-яё][^"\n]*)"/gi)].map((m) => m[1]));
    assert.ok(texts.length > 10, name);
    for (const t of texts) {
      assert.doesNotMatch(t, /\p{Extended_Pictographic}/u, `${name}, эмодзи: ${t}`);
      assert.doesNotMatch(t, /(^|[^а-яё«])(ты|тебя|тебе|твой|твоя|твои)([^а-яё»]|$)/i, `${name}, на «ты»: ${t}`);
    }
  }
});

test("обе копии виджета показывают строку группы общей частью GroupRow (решение 81)", () => {
  const parts = read("widgetdemo/parts.tsx"), widget = read("screens/Widget.tsx"), demo = read("widgetdemo/DemoView.tsx");
  assert.match(parts, /export function GroupRow\(/);
  assert.match(widget, /<GroupRow g=\{group\} toggleRef=\{groupToggle\}/);
  assert.match(widget, /done=\{hDone\.length \+ group\.done\} total=\{habits\.length \+ group\.total\} afterGroup=\{group\.celebrating\}/, "привычки группы — в счёте поштучно");
  assert.match(demo, /\{s\.group && <GroupRow /);
  assert.match(parts, /wd-habit wv-mem/, "привычки группы на линии дня");
  assert.match(widget, /clearTimeout\(timer\)/, "смена сцены или отмена снимают таймер");
});

test("листы рисуются: «Группа» (живая, на паузе, новая) и привычка в группе с «Как у группы»", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { HabitGroupSheet } = await import("../src/screens/HabitGroupEdit.tsx");
  const { HabitEditSheet } = await import("../src/screens/HabitEdit.tsx");
  const no = () => {};
  const members = [{ id: 3, title: "Вода", times: [], own_days: 0, own_remind: 0 }, { id: 1, title: "Зарядка", times: [], own_days: 0, own_remind: 0 },
    { id: 2, title: "Витамины", times: [], own_days: 1, own_remind: 0 }, { id: 4, title: "План дня", times: ["09:00"], own_days: 0, own_remind: 1 }];
  const base = { members, free: [{ id: 9, title: "Английский", times: [] }], today: "2026-12-09", ask: { first: "12:00", last: "23:00" }, onSaved: no, onChanged: no, onClose: no };
  const live = renderToStaticMarkup(createElement(HabitGroupSheet, { ...base, group: G }));
  assert.doesNotMatch(live, /group-icon-picker/, "старый сервер не принимает значки");
  const withIcons = renderToStaticMarkup(createElement(HabitGroupSheet, { ...base, groupIcons: true, group: { ...G, icon: "star" } }));
  assert.match(withIcons, /class="group-icon-picker".*aria-label="Звезда"[^>]*aria-pressed="true"/);
  assert.match(live, /Группа <span class="hgs-name" style="--gc:var\(--hgrp-1\)">«Утро»<\/span>/);
  assert.match(live, /по будням · 7–10 · одно письмо в 7:30 · достаточно 3 из 4/);
  // В письмо входят привычки с напоминаниями «как у группы»; «План дня» со своим временем спрашивается отдельно.
  assert.match(live, /🔁 Утро — 3 привычки: вода, зарядка, витамины\. Достаточно 3 из 4\. \(серия 12 🔥\)/);
  assert.match(live, /<span class="hgs-own">свои дни<\/span>/);
  assert.match(live, /\+ Английский/);
  assert.match(live, /Отпуск, болезнь\./);
  assert.match(live, /Поставить на паузу…/);
  assert.match(live, /<button type="submit" class="primary" disabled="">Сохранить<\/button>/, "ничего не меняли — «Сохранить» серая");
  assert.equal((live.match(/aria-label="Выше: /g) ?? []).length, 4);
  const paused = renderToStaticMarkup(createElement(HabitGroupSheet, { ...base, group: { ...G, paused: true, paused_until: "2026-12-20", due: false } }));
  assert.match(paused, /До 20 декабря\. Рина о группе молчит, серии стоят\./);
  assert.match(paused, /Вернуть сейчас/);
  assert.match(paused, /· на паузе<\/p>/);
  const fresh = renderToStaticMarkup(createElement(HabitGroupSheet, { ...base, members: [] }));
  assert.match(fresh, /Новая группа/);
  assert.match(fresh, /каждый день · вопросы по отдельности/);
  assert.match(fresh, />Пусто</);
  assert.match(fresh, /нужно хотя бы две привычки/);
  assert.ok(!fresh.includes("Удалить группу") && !fresh.includes("Так напишет Рина") && !fresh.includes(">Пауза<"), "у новой — ни удаления, ни паузы, ни письма");

  const edit = renderToStaticMarkup(createElement(HabitEditSheet, { habit: H, id: 3, today: "2026-12-09", ask: { first: "12:00", last: "23:00" }, groups: [G], onSaved: no, onClose: no }));
  assert.match(edit, /<span class="he-inh">по будням<\/span>/);
  assert.match(edit, /<span class="he-inh">одним письмом в 7:30<\/span>/);
  assert.ok(!edit.includes("По дням недели") && !edit.includes("Напоминать и спрашивать вечером"), "свои поля при «Как у группы» спрятаны");
  assert.match(edit, /data-icon="folder" color="var\(--hgrp-1\)"/, "значок цвета группы на чипе");
  const plain = renderToStaticMarkup(createElement(HabitEditSheet, { habit: { ...H, group_id: null, own: undefined }, id: 3, today: "2026-12-09", ask: { first: "12:00", last: "23:00" }, onSaved: no, onClose: no }));
  assert.ok(!plain.includes(">Группа<") && !plain.includes("Как у группы") && plain.includes("По дням недели"), "групп нет — лист привычки прежний");
});
