import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { test } from "node:test";
import { exportJson } from "../src/backup.ts";
import { SCHEMA_VERSION, Store, habitEffective, type HabitRow, type User } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import {
  GROUP_MAX, GROUP_MAX_HABITS, GroupError, createGroup, deleteGroup, editGroup, groupCount, groupFields, groupPaused, groupStreak, groupViewOf, groupViews,
  joinGroup, leaveGroup, pauseGroup, recordGroupDays, restoreGroup, resumeGroup, syncPause,
} from "../src/habitgroups.ts";
import { dueOn, habitBefore, habitsLater, habitsOfDay, rawHabit } from "../src/habits.ts";
import type { LlmCall } from "../src/llm.ts";
import { Pipeline } from "../src/pipeline.ts";
import { Scheduler } from "../src/scheduler.ts";
import { zonedToUtc } from "../src/time.ts";

// Группы привычек (шаг схемы 60): хранилище — на SQLite и на Postgres (PGlite), логика счёта, серии и паузы — habitgroups.ts.
// 2026-12-07 — понедельник.

const TZ = "Europe/Moscow";
const MON = "2026-12-07", TUE = "2026-12-08", WED = "2026-12-09", THU = "2026-12-10", FRI = "2026-12-11", SAT = "2026-12-12";

const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

async function setup(open: () => Promise<Store> = BACKENDS.sqlite) {
  const store = await open();
  const u = await store.ensureUser("100", "Тест", TZ);
  const llm: LlmCall = async () => "{}";
  return { store, u, pipe: new Pipeline(store, llm) };
}
const habit = (store: Store, u: User, title: string, extra: Partial<HabitRow> = {}) =>
  store.addHabit({ user_id: u.id, title, days: "1234567", times: "[]", start_date: "2026-11-01", end_date: null, message_id: null, ...extra });
const done = (store: Store, id: number, day: string) => store.markHabit(id, day, "done", 1);
const H = async (store: Store, id: number) => (await store.habit(id))!;
const G = async (store: Store, id: number) => (await store.habitGroup(id))!;

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: группа — создать (значения по умолчанию), прочитать, править, порядок; чужое поле — ошибка`, async () => {
    const { store, u } = await setup(open);
    const other = await store.ensureUser("200", "Другой", TZ);
    const a = await store.addHabitGroup({ user_id: u.id, title: "Утро" });
    const b = await store.addHabitGroup({ user_id: u.id, title: "Зал", color: 3, remind: "together", time: "07:30", days: "135", need: 2 });
    const alien = await store.addHabitGroup({ user_id: other.id, title: "Чужая" });
    const g = await G(store, a);
    assert.deepEqual(
      { title: g.title, color: Number(g.color), pos: Number(g.pos), show: g.show, remind: g.remind, time: g.time, win_from: g.win_from, win_to: g.win_to, late: Number(g.late), days: g.days, need: Number(g.need), streak_on: Number(g.streak_on), paused_from: g.paused_from, paused_until: g.paused_until, members: g.members, status: g.status, deleted_at: g.deleted_at },
      { title: "Утро", color: 0, pos: 0, show: "row", remind: "each", time: "", win_from: "", win_to: "", late: 1, days: "1234567", need: 0, streak_on: 1, paused_from: null, paused_until: null, members: null, status: "active", deleted_at: null },
    );
    assert.ok(g.created_at);
    assert.equal(Number((await G(store, b)).pos), 1, "новая — в конец");
    assert.deepEqual((await store.habitGroups(u.id)).map((x) => x.title), ["Утро", "Зал"]);
    assert.equal(await store.orderHabitGroups(u.id, [b, a, alien]), 2, "чужая не трогается");
    assert.deepEqual((await store.habitGroups(u.id)).map((x) => x.title), ["Зал", "Утро"]);
    assert.equal(Number((await G(store, alien)).pos), 0);

    await store.updateHabitGroup(a, { title: "Утро!", color: 5, show: "open", win_from: "06:00", win_to: "10:00", late: 0, need: 3, streak_on: 0 });
    const g2 = await G(store, a);
    assert.deepEqual([g2.title, Number(g2.color), g2.show, g2.win_from, g2.win_to, Number(g2.late), Number(g2.need), Number(g2.streak_on)], ["Утро!", 5, "open", "06:00", "10:00", 0, 3, 0]);
    await assert.rejects(() => store.updateHabitGroup(a, { user_id: 5 } as never), /bad field user_id/);
    assert.ok(await store.lockRow("habit_groups", a));

    // После «перезапуска» — то же.
    const again = await Store.over(store.driver);
    assert.equal(await again.kvGet("schema_version"), String(SCHEMA_VERSION));
    assert.deepEqual((await again.allHabitGroups(u.id)).map((x) => x.id), [a, b]);
    await store.close();
  });

  test(`${kind}: группа — корзина: удалённая не в живых, purgeTrash и wipeOldTrash стирают название и состав, wiped`, async () => {
    const { store, u } = await setup(open);
    const a = await store.addHabitGroup({ user_id: u.id, title: "Утро" });
    const b = await store.addHabitGroup({ user_id: u.id, title: "Вечер" });
    const c = await store.addHabitGroup({ user_id: u.id, title: "Зал" });
    const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
    await store.updateHabitGroup(a, { status: "deleted", members: "[{\"id\":1}]" });
    await store.updateHabitGroup(b, { status: "deleted" });
    await store.addReminder(u.id, "hgroup", a, new Date(Date.now() + 3_600_000), "🔁 Утро: 2 из 4");
    assert.deepEqual((await store.habitGroups(u.id)).map((x) => x.id), [c]);
    assert.deepEqual((await store.trashHabitGroups(u.id, since)).map((x) => x.id).sort(), [a, b]);
    assert.ok((await G(store, a)).deleted_at);
    // Вернули — из корзины, срок сброшен.
    await store.updateHabitGroup(b, { status: "active" });
    assert.equal((await G(store, b)).deleted_at, null);
    await store.updateHabitGroup(b, { status: "deleted" });

    assert.equal(await store.wiped("habit_groups", a), false);
    assert.deepEqual(await store.purgeTrash(u.id, since, { habit_groups: [a, c] }), { tasks: 0, events: 0, notes: 0, dates: 0, habits: 0, habit_groups: 1 }, "живая группа не стирается");
    const gone = await G(store, a);
    assert.deepEqual([gone.status, gone.title, gone.members], ["purged", "", null]);
    assert.equal(await store.wiped("habit_groups", a), true);
    assert.equal((await store.pendingReminders("hgroup", a)).length, 0, "ждущее письмо стёртой группы снято");
    assert.equal((await G(store, c)).title, "Зал");
    // Ночная уборка: свежая — ещё нет, старше срока — да.
    assert.equal((await store.wipeOldTrash(since)).habit_groups, 0);
    assert.equal((await store.wipeOldTrash(new Date(Date.now() + 86_400_000).toISOString())).habit_groups, 1);
    assert.equal((await G(store, b)).status, "purged");
    assert.deepEqual(await store.trashHabitGroups(u.id, since), []);
    await store.close();
  });

  test(`${kind}: привычка в группе — новые столбцы, порядок в группе, groupHabits`, async () => {
    const { store, u } = await setup(open);
    const g = await store.addHabitGroup({ user_id: u.id, title: "Утро" });
    const g2 = await store.addHabitGroup({ user_id: u.id, title: "Вечер" });
    const free = await habit(store, u, "Без группы");
    const a = await habit(store, u, "Вода", { group_id: g });
    const b = await habit(store, u, "Зарядка", { group_id: g, own_days: 1 });
    const c = await habit(store, u, "Чтение", { group_id: g2 });
    const row = (h: HabitRow) => [h.group_id == null ? null : Number(h.group_id), h.group_pos ?? null, Number(h.own_days), Number(h.own_remind)];
    assert.deepEqual(row(await H(store, free)), [null, null, 1, 1], "без группы — свои");
    assert.deepEqual(row(await H(store, a)), [g, null, 0, 0], "сразу в группе — оба правила как у группы");
    assert.deepEqual(row(await H(store, b)), [g, null, 1, 0]);
    assert.deepEqual((await store.groupHabits(g)).map((h) => h.id), [a, b], "без места — по номеру");
    assert.equal(await store.orderGroupHabits(u.id, g, [b, a, c, free]), 2, "привычки не этой группы не трогаются");
    assert.deepEqual((await store.groupHabits(g)).map((h) => h.id), [b, a]);
    assert.equal((await H(store, c)).group_pos ?? null, null);
    // В корзине (stopped) — только с all; стёртая — никогда.
    await store.updateHabit(a, { status: "stopped" });
    assert.deepEqual((await store.groupHabits(g)).map((h) => h.id), [b]);
    assert.deepEqual((await store.groupHabits(g, { all: true })).map((h) => h.id), [b, a]);
    assert.equal(Number((await H(store, a)).group_id), g, "у удалённой привычки группа остаётся");
    await store.close();
  });

  test(`${kind}: паузы привычки — поставить, строки, снять (идущие закрываются, пустые удаляются, прошлые целы)`, async () => {
    const { store, u } = await setup(open);
    const g = await store.addHabitGroup({ user_id: u.id, title: "Утро" });
    const a = await habit(store, u, "Вода", { group_id: g });
    const b = await habit(store, u, "Зарядка", { group_id: g });
    await store.addHabitPause({ user_id: u.id, habit_id: a, group_id: g, from_day: "2026-11-10", to_day: "2026-11-12" }); // прошлая
    await store.addHabitPause({ user_id: u.id, habit_id: a, group_id: g, from_day: MON, to_day: null });
    await store.addHabitPause({ user_id: u.id, habit_id: b, group_id: g, from_day: WED, to_day: "2026-12-20" });
    assert.deepEqual((await store.habitPauses(u.id)).map((p) => [Number(p.habit_id), p.from_day, p.to_day]), [[a, "2026-11-10", "2026-11-12"], [a, MON, null], [b, WED, "2026-12-20"]]);
    assert.deepEqual((await H(store, a)).pauses, [["2026-11-10", "2026-11-12"], [MON, null]]);
    assert.deepEqual((await store.activeHabits(u.id)).map((h) => h.pauses!.length), [2, 1]);
    // Сняли во вторник утром (последний день паузы — понедельник): строка Воды закрыта понедельником, строка Зарядки (с среды) — удалена.
    assert.equal(await store.endHabitPauses(u.id, { group_id: g }, MON), 2);
    assert.deepEqual((await store.habitPausesOf(a)).map((p) => [p.from_day, p.to_day]), [["2026-11-10", "2026-11-12"], [MON, MON]]);
    assert.deepEqual(await store.habitPausesOf(b), []);
    // По привычке.
    await store.addHabitPause({ user_id: u.id, habit_id: b, group_id: g, from_day: MON, to_day: null });
    assert.equal(await store.endHabitPauses(u.id, { habit_id: b }, TUE), 1);
    assert.deepEqual((await store.habitPausesOf(b)).map((p) => [p.from_day, p.to_day]), [[MON, TUE]]);
    await store.close();
  });

  test(`${kind}: итог дня группы — пишется один раз, читается диапазоном`, async () => {
    const { store, u } = await setup(open);
    const g = await store.addHabitGroup({ user_id: u.id, title: "Утро" });
    const g2 = await store.addHabitGroup({ user_id: u.id, title: "Вечер" });
    assert.equal(await store.addGroupDay({ user_id: u.id, group_id: g, day_key: MON, done: 3, total: 4, need: 3, counted: 1 }), true);
    assert.equal(await store.addGroupDay({ user_id: u.id, group_id: g, day_key: MON, done: 0, total: 4, need: 4, counted: 0 }), false, "второй раз не пишется");
    await store.addGroupDay({ user_id: u.id, group_id: g, day_key: TUE, done: 1, total: 4, need: 3, counted: 0 });
    await store.addGroupDay({ user_id: u.id, group_id: g2, day_key: MON, done: 1, total: 1, need: 1, counted: 1 });
    const rows = await store.groupDays(u.id, MON, MON);
    assert.deepEqual(rows.map((r) => [Number(r.group_id), r.day_key, Number(r.done), Number(r.total), Number(r.need), Number(r.counted)]), [[g, MON, 3, 4, 3, 1], [g2, MON, 1, 1, 1, 1]]);
    assert.deepEqual((await store.groupDays(u.id, "2026-12-01", "2026-12-31", g)).map((r) => r.day_key), [MON, TUE]);
    await store.close();
  });

  test(`${kind}: что действует — дни и время «как у группы», own, in_letter; удалённая группа — всё своё`, async () => {
    const { store, u } = await setup(open);
    const g = await store.addHabitGroup({ user_id: u.id, title: "Утро", days: "12345", remind: "together", time: "07:30" });
    const a = await habit(store, u, "Вода", { group_id: g, days: "1234567", every: 3, every_from: "2026-12-01", times: "[\"21:00\"]", quiet: 1 });
    const b = await habit(store, u, "Зарядка", { group_id: g, own_days: 1, own_remind: 1, days: "67", times: "[\"10:00\"]" });
    const h = await H(store, a);
    assert.deepEqual([h.days, h.every, h.every_from, h.times, h.quiet, h.in_letter], ["12345", 1, null, "[\"07:30\"]", 0, true]);
    assert.deepEqual(h.own, { days: "1234567", every: 3, every_from: "2026-12-01", times: "[\"21:00\"]", quiet: 1 }, "свои — как в базе");
    assert.deepEqual(h.pauses, []);
    const own = await H(store, b);
    assert.deepEqual([own.days, own.times, own.in_letter], ["67", "[\"10:00\"]", false], "свои дни и время — её");
    // Те же значения — во всех списках, одним проходом.
    for (const list of [await store.activeHabits(u.id), await store.habitsOn(u.id, MON), await store.allHabits(u.id), await store.groupHabits(g)]) {
      assert.deepEqual(list.map((x) => [x.days, x.times, x.in_letter]), [["12345", "[\"07:30\"]", true], ["67", "[\"10:00\"]", false]]);
    }
    assert.equal(dueOn(h, SAT), false, "дни группы — будни");
    assert.equal(dueOn(h, MON), true);
    // Время группы пусто — общее время (times пусто); без напоминаний; по отдельности — свои.
    await store.updateHabitGroup(g, { time: "" });
    assert.deepEqual([(await H(store, a)).times, (await H(store, a)).in_letter], ["[]", true]);
    await store.updateHabitGroup(g, { remind: "off" });
    assert.deepEqual([(await H(store, a)).times, (await H(store, a)).quiet, (await H(store, a)).in_letter], ["[\"21:00\"]", 1, false]);
    await store.updateHabit(a, { quiet: 0, own_remind: 0 });
    assert.equal((await H(store, a)).quiet, 1, "группа без напоминаний — привычка «как у группы» тихая");
    await store.updateHabitGroup(g, { remind: "each" });
    assert.deepEqual([(await H(store, a)).times, Number((await H(store, a)).quiet)], ["[\"21:00\"]", 0]);
    // Группу удалили (а group_id остался) — всё своё, флаги не действуют.
    await store.updateHabitGroup(g, { status: "deleted", remind: "together" });
    const free = await H(store, a);
    assert.deepEqual([free.days, free.every, free.every_from, free.times, free.in_letter], ["1234567", 3, "2026-12-01", "[\"21:00\"]", false]);
    // Корзина привычек — тоже через одно место.
    await store.updateHabitGroup(g, { status: "active" });
    await store.updateHabit(a, { status: "stopped" });
    const [t] = await store.trashHabits(u.id, new Date(Date.now() - 86_400_000).toISOString());
    assert.deepEqual([t.days, t.own!.days], ["12345", "1234567"]);
    await store.close();
  });

  test(`${kind}: updateHabit — запись дней или времени привычке «как у группы» делает их своими; то же, что действует, — не пишется`, async () => {
    const { store, u } = await setup(open);
    const g = await store.addHabitGroup({ user_id: u.id, title: "Утро", days: "12345", remind: "together", time: "07:30" });
    const a = await habit(store, u, "Вода", { group_id: g, days: "1234567", every: 3, every_from: "2026-12-01", times: "[\"21:00\"]", quiet: 1 });
    const flags = async () => [Number((await H(store, a)).own_days), Number((await H(store, a)).own_remind)];
    // Прислали ровно то, что и так действует (форма виджета шлёт всё разом), — значения группы привычке не записываются.
    await store.updateHabit(a, { title: "Вода!", days: "12345", times: "[\"07:30\"]", quiet: 0 });
    assert.deepEqual(await flags(), [0, 0]);
    assert.deepEqual((await H(store, a)).own, { days: "1234567", every: 3, every_from: "2026-12-01", times: "[\"21:00\"]", quiet: 1 });
    assert.equal((await H(store, a)).title, "Вода!");
    // «По пн и ср» словами — дни свои; цикла, как и было у группы, нет (свой старый цикл «раз в 3 дня» не всплывает).
    await store.updateHabit(a, { days: "13" });
    assert.deepEqual(await flags(), [1, 0]);
    let h = await H(store, a);
    assert.deepEqual([h.days, h.every, h.every_from], ["13", 1, null]);
    assert.deepEqual([h.own!.days, h.own!.every, h.own!.every_from], ["13", 1, null]);
    // «Напоминай в 9» — время своё, и «без напоминаний» из старых своих значений не всплывает.
    await store.updateHabit(a, { times: "[\"09:00\"]" });
    assert.deepEqual(await flags(), [1, 1]);
    h = await H(store, a);
    assert.deepEqual([h.times, Number(h.quiet), h.in_letter], ["[\"09:00\"]", 0, false]);
    // Явное правило — поля пишутся как есть (журнал отмены, лист привычки).
    await store.updateHabit(a, { days: "1234567", every: 3, every_from: "2026-12-01", own_days: 0, times: "[\"21:00\"]", quiet: 1, own_remind: 0 });
    assert.deepEqual(await flags(), [0, 0]);
    assert.deepEqual((await H(store, a)).own, { days: "1234567", every: 3, every_from: "2026-12-01", times: "[\"21:00\"]", quiet: 1 });
    assert.equal((await H(store, a)).days, "12345");
    // Привычка без группы — как раньше: флаги и так «свои».
    const free = await habit(store, u, "Бег");
    await store.updateHabit(free, { days: "135", times: "[\"08:00\"]", quiet: 0 });
    const f = await H(store, free);
    assert.deepEqual([f.days, f.times, Number(f.own_days), Number(f.own_remind)], ["135", "[\"08:00\"]", 1, 1]);
    await assert.rejects(() => store.updateHabit(free, { own: {} } as never), /bad field own/);
    await assert.rejects(() => store.updateHabit(free, { user_id: 7 } as never), /bad field user_id/);
    await store.close();
  });

  test(`${kind}: пауза группы — дни паузы не по расписанию, отмеченное сегодня остаётся, возврат, дата возврата сама`, async () => {
    const { store, u } = await setup(open);
    const g = await store.addHabitGroup({ user_id: u.id, title: "Утро" });
    const a = await habit(store, u, "Вода", { group_id: g });
    const b = await habit(store, u, "Зарядка", { group_id: g });
    const trashed = await habit(store, u, "В корзине", { group_id: g });
    await store.updateHabit(trashed, { status: "stopped" });
    await done(store, a, TUE);
    await store.addReminder(u.id, "hgroup", g, new Date(Date.now() + 3_600_000), "письмо группы");
    await store.addReminder(u.id, "habit", b, new Date(Date.now() + 3_600_000), "вопрос привычки");
    await pauseGroup(store, u, await G(store, g), FRI, TUE); // до пятницы: в пятницу снова идёт
    const grp = await G(store, g);
    assert.deepEqual([grp.paused_from, grp.paused_until], [TUE, FRI]);
    assert.deepEqual((await H(store, a)).pauses, [[WED, THU]], "отмечена сегодня — пауза с завтра");
    assert.deepEqual((await H(store, b)).pauses, [[TUE, THU]]);
    assert.deepEqual((await H(store, trashed)).pauses, [[TUE, THU]], "и у той, что в корзине: вернут — пауза на месте");
    assert.equal((await store.pendingReminders("hgroup", g)).length, 0, "ждущее письмо группы снято");
    assert.equal((await store.pendingReminders("habit", b)).length, 0, "ждущий вопрос привычки снят");
    // Сегодня: отмеченная Вода в списке, Зарядки нет; завтра — никого; в пятницу — обе.
    assert.deepEqual((await habitsOfDay(store, u, TUE, TUE)).map((d) => [d.habit.title, d.status]), [["Вода", "done"]]);
    assert.deepEqual(await habitsOfDay(store, u, WED, WED), []);
    assert.deepEqual((await habitsOfDay(store, u, FRI, FRI)).map((d) => d.habit.title), ["Вода", "Зарядка"]);
    assert.deepEqual((await habitsLater(store, u, WED)).map((x) => [x.title, x.next]), [["Вода", FRI], ["Зарядка", FRI]], "«не сегодня» — до дня возврата");
    assert.equal(groupPaused(grp, THU), true);
    assert.equal(groupPaused(grp, FRI), false, "день возврата наступил — сама не на паузе");
    const v = (await groupViewOf(store, u, g, { now: zonedToUtc(WED, "10:00", TZ) }))!;
    assert.deepEqual([v.paused, v.paused_until, v.due, v.next, v.closed, v.over], [true, FRI, false, FRI, false, true]);
    const back = (await groupViewOf(store, u, g, { now: zonedToUtc(FRI, "10:00", TZ) }))!;
    assert.deepEqual([back.paused, back.paused_until, back.due, back.total], [false, null, true, 2]);

    // «Вернуть сейчас» в среду: строки закрыты вторником, начатая с среды — удалена; поля группы чистые.
    await resumeGroup(store, u, await G(store, g), WED);
    assert.deepEqual([(await G(store, g)).paused_from, (await G(store, g)).paused_until], [null, null]);
    assert.deepEqual((await H(store, a)).pauses, []);
    assert.deepEqual((await H(store, b)).pauses, [[TUE, TUE]]);
    assert.deepEqual((await habitsOfDay(store, u, WED, WED)).map((d) => d.habit.title), ["Вода", "Зарядка"]);

    // «Пока не верну»: открытая строка; неверный день возврата — отказ.
    await pauseGroup(store, u, await G(store, g), null, WED);
    assert.deepEqual((await H(store, b)).pauses, [[TUE, TUE], [WED, null]]);
    const open2 = (await groupViewOf(store, u, g, { now: zonedToUtc(THU, "10:00", TZ) }))!;
    assert.deepEqual([open2.paused, open2.paused_until, open2.next], [true, null, null]);
    await assert.rejects(() => pauseGroup(store, u, { ...grp, paused_from: null, paused_until: null }, WED, WED), GroupError);
    // Сменили дату на паузе — одна открытая строка с новым концом.
    await pauseGroup(store, u, await G(store, g), "2026-12-20", THU);
    assert.deepEqual((await H(store, b)).pauses, [[TUE, TUE], [WED, WED], [THU, "2026-12-19"]]);
    await store.close();
  });

  test(`${kind}: положить в группу, перенести, вынуть — расписание не скачет; пределы`, async () => {
    const { store, u } = await setup(open);
    const morning = await store.addHabitGroup({ user_id: u.id, title: "Утро", days: "12345", remind: "together", time: "07:30" });
    const evening = await store.addHabitGroup({ user_id: u.id, title: "Вечер", days: "1234567" });
    const same = await habit(store, u, "Вода", { days: "12345" });            // дни как у группы, времени нет → всё как у группы
    const wide = await habit(store, u, "Зарядка", { days: "1234567", times: "[\"06:50\"]" }); // свои дни шире, своё время
    const cyc = await habit(store, u, "Пылесос", { every: 2, quiet: 1 });     // цикл и «без напоминаний» → свои
    for (const id of [same, wide, cyc]) await joinGroup(store, u, await H(store, id), await G(store, morning), MON);
    const flags = async (id: number) => { const h = await H(store, id); return [Number(h.own_days), Number(h.own_remind), Number(h.group_pos)]; };
    assert.deepEqual(await flags(same), [0, 0, 0]);
    assert.deepEqual(await flags(wide), [1, 1, 1], "расписание не потеряно: дни и время свои");
    assert.deepEqual(await flags(cyc), [1, 1, 2]);
    assert.deepEqual([(await H(store, wide)).days, (await H(store, wide)).times, (await H(store, cyc)).every, Number((await H(store, cyc)).quiet)], ["1234567", "[\"06:50\"]", 2, 1]);
    assert.equal((await H(store, same)).in_letter, true);
    assert.equal((await H(store, wide)).in_letter, false, "своё время — спрашивается отдельно, в письмо группы не входит");

    // «Свои» шире дней группы: суббота — день Зарядки, и группа в субботу в расписании (одна привычка).
    assert.deepEqual((await habitsOfDay(store, u, SAT, SAT)).map((d) => d.habit.title), ["Зарядка"]);
    const sat = (await groupViewOf(store, u, morning, { now: zonedToUtc(SAT, "08:00", TZ) }))!;
    assert.deepEqual([sat.due, sat.total, sat.members], [true, 1, [same, wide, cyc]]);

    // Перенос «Воды» (дни брала у «Утра» — будни) в «Вечер» (каждый день): будни записаны ей как свои, отметки и серия целы.
    await done(store, same, MON);
    await done(store, same, TUE);
    await store.addGroupDay({ user_id: u.id, group_id: morning, day_key: MON, done: 1, total: 3, need: 3, counted: 0 });
    const before = (await habitsOfDay(store, u, TUE, TUE)).find((d) => d.habit.id === same)!;
    await joinGroup(store, u, await H(store, same), await G(store, evening), TUE);
    const moved = await H(store, same);
    assert.deepEqual([Number(moved.group_id), moved.days, moved.own!.days, Number(moved.own_days), Number(moved.own_remind), Number(moved.group_pos)], [evening, "12345", "12345", 1, 0, 0]);
    assert.equal(dueOn(moved, SAT), false, "по выходным не появилась");
    const after = (await habitsOfDay(store, u, TUE, TUE)).find((d) => d.habit.id === same)!;
    assert.deepEqual([after.status, after.streak, after.doneDays], [before.status, before.streak, before.doneDays]);
    assert.equal(after.streak, 2);
    assert.deepEqual((await store.groupDays(u.id, MON, MON)).map((r) => [Number(r.group_id), Number(r.total)]), [[morning, 3]], "прошлые итоги групп не меняются");
    assert.deepEqual((await store.groupHabits(morning)).map((h) => [h.id, Number(h.group_pos)]), [[wide, 1], [cyc, 2]], "порядок оставшихся тот же");
    // Сегодняшний счёт пересчитан у обеих.
    const views = await groupViews(store, u, { now: zonedToUtc(TUE, "12:00", TZ) });
    assert.deepEqual(views.map((v) => [v.title, v.total, v.done]), [["Утро", 1, 0], ["Вечер", 1, 1]]);

    // Вынуть: действующие дни и время записываются как свои.
    await store.updateHabit(same, { own_days: 0 }); // теперь дни «Вечера» — каждый день
    await store.updateHabitGroup(evening, { remind: "together", time: "21:15" });
    const inGroup = await H(store, same);
    assert.deepEqual([inGroup.days, inGroup.times], ["1234567", "[\"21:15\"]"]);
    assert.equal(await leaveGroup(store, u, inGroup, TUE), true);
    const out = await H(store, same);
    assert.deepEqual([out.group_id ?? null, out.group_pos ?? null, Number(out.own_days), Number(out.own_remind), out.days, out.times, out.in_letter], [null, null, 1, 1, "1234567", "[\"21:15\"]", false]);
    assert.deepEqual(out.own, { days: "1234567", every: 1, every_from: null, times: "[\"21:15\"]", quiet: 0 });
    assert.equal(await leaveGroup(store, u, out, TUE), false, "не в группе — нечего вынимать");

    // Пределы: 12 привычек в группе, 20 групп; удалённая группа не принимает.
    for (let i = 0; i < GROUP_MAX_HABITS; i++) await habit(store, u, `п${i}`, { group_id: evening });
    await assert.rejects(() => H(store, same).then(async (h) => joinGroup(store, u, h, await G(store, evening), TUE)), (e: GroupError) => e.code === "limit_habits");
    for (let i = 2; i < GROUP_MAX; i++) await createGroup(store, u, { title: `г${i}` });
    await assert.rejects(() => createGroup(store, u, { title: "лишняя" }), (e: GroupError) => e.code === "limit_groups");
    await store.updateHabitGroup(morning, { status: "deleted" });
    await assert.rejects(() => H(store, same).then(async (h) => joinGroup(store, u, h, await G(store, morning), TUE)), (e: GroupError) => e.code === "gone");
    await store.close();
  });

  test(`${kind}: копия данных — привычки как в базе (свои значения, без значений группы), живые группы, паузы и итоги`, async () => {
    const { store, u } = await setup(open);
    const g = await store.addHabitGroup({ user_id: u.id, title: "Утро", days: "12345", remind: "together", time: "07:30" });
    const dead = await store.addHabitGroup({ user_id: u.id, title: "Удалённая" });
    await store.updateHabitGroup(dead, { status: "deleted", members: "[]" });
    const a = await habit(store, u, "Вода", { group_id: g, days: "1234567", times: "[\"21:00\"]" });
    await store.addHabitPause({ user_id: u.id, habit_id: a, group_id: g, from_day: MON, to_day: TUE });
    await store.addGroupDay({ user_id: u.id, group_id: g, day_key: MON, done: 1, total: 1, need: 1, counted: 1 });
    await store.addGroupDay({ user_id: u.id, group_id: dead, day_key: MON, done: 1, total: 1, need: 1, counted: 1 });
    const copy = JSON.parse(JSON.stringify(await exportJson(store, u.id)));
    const h = copy.habits[0];
    assert.deepEqual([h.days, h.times, Number(h.group_id), Number(h.own_days), Number(h.own_remind)], ["1234567", "[\"21:00\"]", g, 0, 0]);
    for (const k of ["own", "pauses", "in_letter"]) assert.equal(k in h, false, `${k} — не столбец, в копию не идёт`);
    assert.deepEqual(copy.habit_groups.map((x: { title: string }) => x.title), ["Утро"]);
    assert.equal("members" in copy.habit_groups[0], false);
    assert.deepEqual(copy.habit_pauses.map((p: { from_day: string; to_day: string }) => [p.from_day, p.to_day]), [[MON, TUE]]);
    assert.deepEqual(copy.habit_group_days.map((d: { group_id: number }) => Number(d.group_id)), [g]);
    await store.close();
  });
}

test("счёт группы: порог «достаточно N» при разном total, пропуск и «отмечено не всё» сделанным не считаются", () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1 }) as HabitRow);
  const marks = (...st: (string | null)[]) => new Map(st.flatMap((s, i) => (s ? [[i + 1, { status: s as "done" }] as const] : [])));
  const c = (need: number, total: number, ...st: (string | null)[]) => {
    const r = groupCount({ need }, rows(total), marks(...st));
    return [r.total, r.done, r.marked, r.need, r.closed, r.over, r.left];
  };
  assert.deepEqual(c(0, 4, "done", "done", "done", null), [4, 3, 3, 4, false, false, [4]], "порога нет — нужны все");
  assert.deepEqual(c(0, 4, "done", "done", "done", "done"), [4, 4, 4, 4, true, true, []]);
  assert.deepEqual(c(3, 4, "done", "done", "done", null), [4, 3, 3, 3, true, true, [4]], "по порогу засчитана, хотя одна не отмечена");
  assert.deepEqual(c(3, 3, "done", "done", null), [3, 2, 2, 3, false, false, [3]], "сегодня по расписанию три — нужны все три");
  assert.deepEqual(c(3, 2, "done", "done"), [2, 2, 2, 2, true, true, []], "нужно min(N, сколько сегодня)");
  assert.deepEqual(c(3, 4, "done", "done", "skipped", "skipped"), [4, 2, 4, 3, false, true, []], "пропуск — не «сделано»: не засчитана, но спрашивать больше не о чем");
  assert.deepEqual(c(1, 2, "part", null), [2, 0, 0, 1, false, false, [1, 2]], "отмечено не всё (×N) — не сделано и не закрыто");
  assert.deepEqual(c(2, 0), [0, 0, 0, 0, false, true, []], "никого по расписанию — не засчитана");
});

test("серия группы: дни подряд с counted, дни без записи пропускаются, сегодня не рвёт", () => {
  const rows = [[MON, 1], [TUE, 1], [WED, 1], [THU, 0], [FRI, 1]].map(([day_key, counted]) => ({ day_key: String(day_key), counted: Number(counted) }));
  assert.equal(groupStreak(rows, THU, false), 3, "к четвергу: пн, вт, ср; несделанный четверг не рвёт");
  assert.equal(groupStreak(rows, THU, true), 4);
  assert.equal(groupStreak(rows, FRI, false), 0, "четверг не засчитан — серия оборвана");
  assert.equal(groupStreak(rows, SAT, false), 1);
  assert.equal(groupStreak(rows, "2026-12-14", true), 2, "суббота и воскресенье без записи (не её дни) — пропускаются");
  assert.equal(groupStreak([], MON, false), 0);
});

test("поля группы: проверка и приведение (название, цвет, окно, дни, порог)", () => {
  assert.deepEqual(groupFields({ title: "  Утро ", days: "5311", late: 0, streak_on: 1, need: 3, color: 5, time: "", win_from: "06:00", win_to: "10:00" }),
    { title: "Утро", days: "135", late: 0, streak_on: 1, need: 3, color: 5, time: "", win_from: "06:00", win_to: "10:00" });
  for (const bad of [{ title: "" }, { title: "я".repeat(41) }, { color: 6 }, { show: "x" }, { remind: "x" }, { time: "7:30" }, { days: "8" }, { days: "" }, { need: 13 }, { need: -1 },
    { win_from: "10:00", win_to: "06:00" }, { win_from: "23:00", win_to: "01:00" }, { win_from: "06:00" }]) {
    assert.throws(() => groupFields(bad as never), GroupError, JSON.stringify(bad));
  }
  assert.deepEqual(groupFields({ win_to: "11:00" }, { win_from: "06:00", win_to: "10:00" }), { win_to: "11:00" }, "половина окна сверяется с тем, что есть");
  assert.deepEqual(groupFields({ win_from: "", win_to: "" }, { win_from: "06:00", win_to: "10:00" }), { win_from: "", win_to: "" });
});

test("habitEffective: строка без группы и без own_days в старом виде — как была", () => {
  const raw = { id: 1, user_id: 1, title: "Бег", days: "135", times: "[]", start_date: MON, end_date: null, status: "active", message_id: null } as HabitRow;
  const h = habitEffective(raw, undefined);
  assert.deepEqual([h.days, h.times, h.in_letter, h.pauses], ["135", "[]", false, []]);
  assert.deepEqual(h.own, { days: "135", every: 1, every_from: null, times: "[]", quiet: 0 });
  assert.deepEqual(rawHabit(h), { ...raw, every: 1, every_from: null, quiet: 0 }, "без дописанного Store: own, pauses, in_letter");
});

test("неделя из ревью: будни, достаточно 3 из 4 — итоги дней в полночь, серия группы и серия «Зарядки»", async () => {
  const { store, u } = await setup();
  const g = await store.addHabitGroup({ user_id: u.id, title: "Утро", days: "12345", need: 3 });
  const water = await habit(store, u, "Вода", { group_id: g });
  const gym = await habit(store, u, "Зарядка", { group_id: g });
  const vit = await habit(store, u, "Витамины", { group_id: g });
  const plan = await habit(store, u, "План дня", { group_id: g, own_days: 1, days: "135" }); // свои дни: без вторника и четверга
  await store.updateHabitGroup(g, { status: "active" });
  // created_at группы — сегодня (настоящие часы): итог пишется только за дни, когда группа уже была. Сдвигаем в прошлое.
  await store.driver.run("UPDATE habit_groups SET created_at = ? WHERE id = ?", ["2026-11-01T00:00:00.000Z", g]);
  // Серия до недели — 12 дней (записанные итоги).
  for (let i = 0; i < 12; i++) await store.addGroupDay({ user_id: u.id, group_id: g, day_key: `2026-11-${String(i + 10).padStart(2, "0")}`, done: 4, total: 4, need: 3, counted: 1 });
  const week: [string, number[]][] = [
    [MON, [water, gym, vit, plan]], // 4 из 4
    [TUE, [water, gym, vit]],       // 3 из 3 (плана дня во вторник нет)
    [WED, [water, vit, plan]],      // 3 из 4, без зарядки — по порогу
    [THU, [water, gym]],            // 2 из 3 — нет: при трёх нужны все три
    [FRI, [water, gym, vit, plan]], // 4 из 4
  ];
  const seen: [number, number, number, boolean, number][] = [];
  for (const [day, ids] of week) {
    for (const id of ids) await done(store, id, day);
    const v = (await groupViewOf(store, u, g, { now: zonedToUtc(day, "22:00", TZ) }))!;
    seen.push([v.done, v.total, v.need_today, v.closed, v.streak]);
    // Полночь: итог за этот день.
    assert.equal(await recordGroupDays(store, u, day, day === FRI ? SAT : week[week.findIndex(([d]) => d === day) + 1][0]), 1);
  }
  assert.deepEqual(seen, [[4, 4, 3, true, 13], [3, 3, 3, true, 14], [3, 4, 3, true, 15], [2, 3, 3, false, 15], [4, 4, 3, true, 1]]);
  assert.deepEqual((await store.groupDays(u.id, MON, FRI)).map((r) => [Number(r.done), Number(r.total), Number(r.need), Number(r.counted)]),
    [[4, 4, 3, 1], [3, 3, 3, 1], [3, 4, 3, 1], [2, 3, 3, 0], [4, 4, 3, 1]]);
  // Суббота — не день группы: записи нет, серия стоит.
  assert.equal(await recordGroupDays(store, u, SAT, "2026-12-13"), 0);
  const sun = (await groupViewOf(store, u, g, { now: zonedToUtc("2026-12-13", "10:00", TZ) }))!;
  assert.deepEqual([sun.due, sun.streak, sun.next], [false, 1, "2026-12-14"]);
  // Серия «Зарядки» к пятнице — два дня (чт, пт): в среду она не сделана, хотя «Утро» в среду засчитано.
  const fri = await habitsOfDay(store, u, FRI, FRI);
  assert.equal(fri.find((d) => d.habit.id === gym)!.streak, 2, "среда без зарядки — серия привычки рвётся, порог группы её не спасает");
  assert.equal(fri.find((d) => d.habit.id === water)!.streak, 5);

  // Итог не пересчитывается задним числом: сменили порог, вынули привычку, сняли отметку — записи прошлых дней те же, серия та же.
  await editGroup(store, u, await G(store, g), { need: 0 }, SAT);
  await leaveGroup(store, u, await H(store, gym), SAT);
  await store.deleteMark((await store.marksOf(u.id, FRI, FRI)).find((m) => m.habit_id === water)!.id);
  for (const [day] of week) assert.equal(await recordGroupDays(store, u, day, SAT), 0, "повтор ничего не пишет");
  assert.deepEqual((await store.groupDays(u.id, MON, FRI)).map((r) => [Number(r.done), Number(r.total), Number(r.need), Number(r.counted)]),
    [[4, 4, 3, 1], [3, 3, 3, 1], [3, 4, 3, 1], [2, 3, 3, 0], [4, 4, 3, 1]]);
  assert.equal((await groupViewOf(store, u, g, { now: zonedToUtc(SAT, "10:00", TZ) }))!.streak, 1);
  // Серию выключили — в ответе 0.
  await editGroup(store, u, await G(store, g), { streak_on: 0 }, SAT);
  assert.equal((await groupViewOf(store, u, g, { now: zonedToUtc(SAT, "10:00", TZ) }))!.streak, 0);
  await store.close();
});

test("строка группы: час (at), окно (open_now), ближайший день (next), пустая группа", async () => {
  const { store, u } = await setup();
  assert.deepEqual(await groupViews(store, u), [], "групп нет — пусто");
  const g = await store.addHabitGroup({ user_id: u.id, title: "Утро", days: "135", win_from: "06:00", win_to: "10:00" });
  const empty = await store.addHabitGroup({ user_id: u.id, title: "Пусто" });
  const a = await habit(store, u, "Вода", { group_id: g, own_remind: 1, times: "[\"09:00\",\"07:15\"]" });
  const b = await habit(store, u, "Зарядка", { group_id: g, own_remind: 1, times: "[\"06:40\"]" });
  const c = await habit(store, u, "Витамины", { group_id: g }); // времени нет — общее (12:00)
  const quiet = await habit(store, u, "Тихая", { group_id: g, own_remind: 1, quiet: 1 });
  const view = async (day: string, time: string) => (await groupViews(store, u, { now: zonedToUtc(day, time, TZ) })).find((x) => x.id === g)!;
  let v = await view(MON, "07:00");
  assert.deepEqual([v.at, v.open_now, v.due, v.total, v.left, v.next], ["06:40", true, true, 4, [a, b, c, quiet], null]);
  assert.equal((await view(MON, "10:00")).open_now, false, "окно кончилось");
  assert.equal((await view(MON, "05:59")).open_now, false);
  // Отметили Зарядку — час строки переходит к самому раннему из оставшихся.
  await done(store, b, MON);
  v = await view(MON, "07:00");
  assert.deepEqual([v.at, v.done, v.marked, v.left], ["07:15", 1, 1, [a, c, quiet]]);
  await done(store, a, MON);
  assert.equal((await view(MON, "07:00")).at, "12:00", "осталась привычка без своего времени — общее время вопросов");
  await done(store, c, MON);
  assert.equal((await view(MON, "07:00")).at, null, "осталась только «без напоминаний» — часа нет, не выдумываем");
  await done(store, quiet, MON);
  v = await view(MON, "07:00");
  assert.deepEqual([v.closed, v.over, v.open_now, v.streak], [true, true, false, 1], "всё сделано — окно больше не раскрывает");
  // Вторник — не её день: бледная строка с ближайшим днём.
  v = await view(TUE, "07:00");
  assert.deepEqual([v.due, v.total, v.closed, v.over, v.open_now, v.next, v.left], [false, 0, false, true, false, WED, []]);
  // Одним письмом — время группы, нет его — общее.
  await store.updateHabitGroup(g, { remind: "together", time: "07:30" });
  assert.equal((await view(WED, "07:00")).at, "07:30");
  await store.updateHabitGroup(g, { time: "" });
  assert.equal((await view(WED, "07:00")).at, "12:00");
  // Пустая группа: не в расписании, ближайшего дня нет. Завершённая привычка в «из M» не входит.
  const e = (await groupViews(store, u, { now: zonedToUtc(MON, "07:00", TZ) })).find((x) => x.id === empty)!;
  assert.deepEqual([e.due, e.members, e.next, e.at], [false, [], null, null]);
  await store.updateHabit(quiet, { end_date: MON, finished_at: zonedToUtc(MON, "08:00", TZ).toISOString() });
  assert.deepEqual((await view(WED, "07:00")).members, [a, b, c]);
  await store.close();
});

test("пауза: серия привычки перешагивает дни паузы, минус в полночь не ставится, итог дня группы на паузе не пишется", async () => {
  const { store, u } = await setup();
  const g = await store.addHabitGroup({ user_id: u.id, title: "Утро" });
  const idle = await store.addHabitGroup({ user_id: u.id, title: "Вечер" });
  await store.driver.run("UPDATE habit_groups SET created_at = ?", ["2026-11-01T00:00:00.000Z"]);
  const a = await habit(store, u, "Вода", { group_id: g, quiet: 1, own_remind: 1 });
  const other = await habit(store, u, "Чтение", { group_id: idle, quiet: 1, own_remind: 1 });
  const free = await habit(store, u, "Бег", { quiet: 1 });
  for (const d of ["2026-12-04", "2026-12-05", "2026-12-06"]) await done(store, a, d);
  // Пауза с понедельника до четверга (вернётся в четверг).
  await pauseGroup(store, u, await G(store, g), THU, MON);
  const sent: string[] = [];
  const sch = new Scheduler(store, null, async (_u, text) => void sent.push(text));
  // Полночь вторника: минус за понедельник — только тем, у кого он был по расписанию.
  await sch.tick(zonedToUtc(TUE, "00:05", TZ));
  const mon = await store.marksOf(u.id, MON, MON);
  assert.deepEqual(mon.map((m) => [m.habit_id, m.status]).sort(), [[other, "skipped"], [free, "skipped"]].sort(), "привычке на паузе минус не ставится");
  // Итог понедельника: группа на паузе — записи нет; обычная — есть, и второй такт её не дублирует.
  await sch.tick(zonedToUtc(TUE, "00:06", TZ));
  assert.deepEqual((await store.groupDays(u.id, MON, MON)).map((r) => [Number(r.group_id), Number(r.done), Number(r.total), Number(r.counted)]), [[idle, 0, 1, 0]]);
  // Четверг: вернулась сама. Отметили — серия перешагнула пн, вт, ср.
  await done(store, a, THU);
  const d = (await habitsOfDay(store, u, THU, THU)).find((x) => x.habit.id === a)!;
  assert.equal(d.streak, 4, "3 дня до паузы + четверг");
  assert.equal(d.yesterday, null, "вчера (пауза) — не по расписанию, спасать нечего");
  // До отметки в четверг серия тоже не рвалась бы: проверим на пятнице без отметки.
  assert.equal((await habitsOfDay(store, u, FRI, FRI)).find((x) => x.habit.id === a)!.streak, 4);
  await store.close();
});

test("отмена (pipeline.undo): состав, пауза, правка и удаление группы возвращаются; значения группы привычке не записываются", async () => {
  const { store, u, pipe } = await setup();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
  let g = 0;
  const made = await pipe.manual(u, "＋ Утро", async (log) => { g = await createGroup(store, u, { title: "Утро", days: "12345", remind: "together", time: "07:30" }, log); });
  const a = await habit(store, u, "Вода", { days: "1234567", times: "[\"21:00\"]", quiet: 1 });
  const b = await habit(store, u, "Зарядка", { days: "12345" });

  // Положили в группу — отменили: снова без группы, со своими значениями.
  const joined = await pipe.manual(u, "Вода → Утро", async (log) => joinGroup(store, u, await H(store, a), await G(store, g), today, { own_days: 0, own_remind: 0, log }));
  assert.deepEqual([Number((await H(store, a)).group_id), (await H(store, a)).days], [g, "12345"]);
  await pipe.undo(u, joined);
  let h = await H(store, a);
  assert.deepEqual([h.group_id ?? null, h.days, h.times, Number(h.quiet), Number(h.own_days), Number(h.own_remind)], [null, "1234567", "[\"21:00\"]", 1, 1, 1]);

  // Привычка «как у группы»: переименовали мышью (журнал — habitBefore) и отменили — её свои дни и время в базе те же.
  await joinGroup(store, u, await H(store, a), await G(store, g), today, { own_days: 0, own_remind: 0 });
  await joinGroup(store, u, await H(store, b), await G(store, g), today);
  const snap = habitBefore(await H(store, a));
  assert.deepEqual([snap.days, snap.times, snap.quiet, snap.group_id, snap.own_days, snap.own_remind], ["1234567", "[\"21:00\"]", 1, g, 0, 0], "в журнал идут свои значения, не группы");
  const renamed = await pipe.manual(u, "✎ Вода", async (log) => {
    await log("habits", a, habitBefore(await H(store, a)));
    await store.updateHabit(a, { title: "Вода 2 л" });
  });
  await pipe.undo(u, renamed);
  h = await H(store, a);
  assert.deepEqual([h.title, h.days, h.own, Number(h.own_days), Number(h.own_remind)], ["Вода", "12345", { days: "1234567", every: 1, every_from: null, times: "[\"21:00\"]", quiet: 1 }, 0, 0]);

  // Пауза — отмена: строк паузы нет, группа не на паузе.
  const paused = await pipe.manual(u, "⏸ Утро", async (log) => pauseGroup(store, u, await G(store, g), null, today, log));
  assert.equal((await H(store, a)).pauses!.length, 1);
  await pipe.undo(u, paused);
  assert.deepEqual([(await G(store, g)).paused_from, (await H(store, a)).pauses, (await H(store, b)).pauses], [null, [], []]);

  // Правка полей — отмена.
  const edited = await pipe.manual(u, "✎ Утро", async (log) => void (await editGroup(store, u, await G(store, g), { title: "Утро!", need: 1, color: 2, days: "12345" }, today, log)));
  assert.deepEqual([(await G(store, g)).title, Number((await G(store, g)).need)], ["Утро!", 1]);
  await pipe.undo(u, edited);
  assert.deepEqual([(await G(store, g)).title, Number((await G(store, g)).need), Number((await G(store, g)).color)], ["Утро", 0, 0]);
  assert.equal(await editGroup(store, u, await G(store, g), { title: "Утро", days: "54321" }, today), null, "ничего не поменялось — не пишем");

  // Удалили группу: привычки — «без группы» со своими днями и временем, группа в корзине с составом. Отмена — всё как было.
  const removed = await pipe.manual(u, "🗑 Утро", async (log) => deleteGroup(store, u, await G(store, g), today, log));
  h = await H(store, a);
  assert.deepEqual([h.group_id ?? null, h.days, h.times, Number(h.quiet), Number(h.own_days), Number(h.own_remind)], [null, "1234567", "[\"21:00\"]", 1, 1, 1]);
  assert.deepEqual([(await G(store, g)).status, JSON.parse((await G(store, g)).members!)], ["deleted", [{ id: a, pos: 0, own_days: 0, own_remind: 0, live: 1 }, { id: b, pos: 1, own_days: 0, own_remind: 0, live: 1 }]]);
  assert.deepEqual(await groupViews(store, u), []);
  await pipe.undo(u, removed);
  assert.equal((await G(store, g)).status, "active");
  assert.deepEqual((await store.groupHabits(g)).map((x) => [x.id, x.days, Number(x.own_days), Number(x.own_remind)]), [[a, "12345", 0, 0], [b, "12345", 0, 0]]);

  // «Вернуть» из корзины: состав — те, что живы и всё ещё без группы.
  const other = await createGroup(store, u, { title: "Вечер" });
  await deleteGroup(store, u, await G(store, g), today);
  await joinGroup(store, u, await H(store, b), await G(store, other), today); // Зарядку за это время положили в другую группу
  assert.deepEqual(await restoreGroup(store, u, await G(store, g), today), { back: 1, ungrouped: [] });
  assert.deepEqual([(await G(store, g)).status, (await G(store, g)).members], ["active", null]);
  assert.deepEqual((await store.groupHabits(g)).map((x) => [x.id, Number(x.own_days), Number(x.own_remind), x.days]), [[a, 0, 0, "12345"]]);
  assert.equal(Number((await H(store, b)).group_id), other);
  await assert.rejects(() => G(store, g).then((x) => restoreGroup(store, u, x, today)), GroupError, "живую не «возвращают»");

  // Удаление с keepSchedule — действующие дни и время записаны как свои.
  await deleteGroup(store, u, await G(store, g), today, undefined, { keepSchedule: true });
  h = await H(store, a);
  assert.deepEqual([h.group_id ?? null, h.days, h.times, Number(h.quiet)], [null, "12345", "[\"07:30\"]", 0]);

  // Отмена создания группы — в корзину.
  await pipe.undo(u, made);
  assert.equal((await G(store, g)).status, "deleted");
  await store.close();
});

test("привычка вошла в группу на паузе — получает паузу; вышла — пауза закрывается; новая сразу в группе — syncPause", async () => {
  const { store, u } = await setup();
  const g = await store.addHabitGroup({ user_id: u.id, title: "Утро" });
  await pauseGroup(store, u, await G(store, g), null, MON);
  const a = await habit(store, u, "Вода");
  await joinGroup(store, u, await H(store, a), await G(store, g), TUE);
  assert.deepEqual((await H(store, a)).pauses, [[TUE, null]]);
  assert.equal(dueOn(await H(store, a), WED), false);
  await leaveGroup(store, u, await H(store, a), THU);
  assert.deepEqual((await H(store, a)).pauses, [[TUE, WED]], "закрыта вчерашним днём");
  assert.equal(dueOn(await H(store, a), THU), true);
  const fresh = await habit(store, u, "Зарядка", { group_id: g });
  assert.equal(dueOn(await H(store, fresh), THU), true, "строки паузы ещё нет");
  await syncPause(store, u.id, fresh, THU);
  await syncPause(store, u.id, fresh, THU);
  assert.deepEqual((await H(store, fresh)).pauses, [[THU, null]], "сколько раз ни позови — одна строка");
  await store.close();
});

test("правка дней группы: у привычек «как у группы» минусы полуночи на днях, которые теперь не их, уходят (и возвращаются отменой)", async () => {
  const { store, u, pipe } = await setup();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
  const g = await store.addHabitGroup({ user_id: u.id, title: "Утро" });
  const a = await habit(store, u, "Вода", { group_id: g });
  const own = await habit(store, u, "Зарядка", { group_id: g, own_days: 1 });
  // Минусы полуночи за прошлую субботу (2026-11-28) у обеих.
  await store.markHabit(a, "2026-11-28", "skipped", null);
  await store.markHabit(own, "2026-11-28", "skipped", null);
  const edited = await pipe.manual(u, "✎ Утро", async (log) => void (await editGroup(store, u, await G(store, g), { days: "12345" }, today, log)));
  assert.deepEqual((await store.marksOf(u.id, "2026-11-28", "2026-11-28")).map((m) => m.habit_id), [own], "у «своих дней» минус на месте");
  await pipe.undo(u, edited);
  assert.equal((await store.marksOf(u.id, "2026-11-28", "2026-11-28")).length, 2);
  assert.equal((await G(store, g)).days, "1234567");
  await store.close();
});

test("без групп всё как было: строки привычек, список дня, полночь; запросов о группах — по одному на список", async () => {
  const { store, u } = await setup();
  const a = await habit(store, u, "Бег", { days: "135", times: "[\"08:00\"]" });
  const h = await H(store, a);
  assert.deepEqual([h.days, h.times, h.every, h.quiet, h.group_id ?? null, Number(h.own_days), Number(h.own_remind), h.pauses, h.in_letter], ["135", "[\"08:00\"]", 1, 0, null, 1, 1, [], false]);
  assert.deepEqual(h.own, { days: "135", every: 1, every_from: null, times: "[\"08:00\"]", quiet: 0 });
  const snap = habitBefore(h);
  assert.deepEqual([snap.days, snap.times, snap.quiet, snap.every, snap.every_from, snap.group_id, snap.own_days, snap.own_remind], ["135", "[\"08:00\"]", 0, 1, null, null, 1, 1]);
  assert.deepEqual((await habitsOfDay(store, u, MON, MON)).map((d) => [d.habit.title, d.times]), [["Бег", ["08:00"]]]);
  assert.deepEqual(await habitsOfDay(store, u, TUE, TUE), []);
  assert.equal(await recordGroupDays(store, u, MON, TUE), 0);
  // Сколько запросов делает список: привычки + группы (пауз не читаем, пока групп у человека не было).
  const d = store.driver as unknown as { all: (sql: string, args: unknown[]) => Promise<unknown[]> };
  const real = d.all.bind(d);
  const seen: string[] = [];
  d.all = (sql, args) => { seen.push(sql); return real(sql, args); };
  await store.activeHabits(u.id);
  assert.equal(seen.length, 2, seen.join("\n"));
  await store.addHabitGroup({ user_id: u.id, title: "Утро" });
  for (let i = 0; i < 5; i++) await habit(store, u, `п${i}`);
  seen.length = 0;
  await store.habitsOn(u.id, MON);
  assert.equal(seen.length, 3, "привычки, группы, паузы — по одному запросу, сколько бы ни было привычек");
  d.all = real;
  await store.close();
});
