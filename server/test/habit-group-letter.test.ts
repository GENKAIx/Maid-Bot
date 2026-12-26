import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import * as webpush from "web-push";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { createBot } from "../src/bot.ts";
import { config } from "../src/config.ts";
import { Store, type User } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { featureOfApi } from "../src/feature-list.ts";
import {
  GROUP_DATA, groupButtons, groupClosedLine, groupEmptyText, groupLaterRows, groupLetter, groupLetterText, groupPickRows, groupRows, groupSettledText, groupShutText,
} from "../src/groupletter.ts";
import { deleteGroup, editGroup, pauseGroup } from "../src/habitgroups.ts";
import { isoWeekday } from "../src/habits.ts";
import { reminderKind } from "../src/notices.ts";
import { buildPrompt } from "../src/parse.ts";
import { PERSONAS } from "../src/personas.ts";
import { Pipeline } from "../src/pipeline.ts";
import { Push } from "../src/push.ts";
import { QUIET_REF, Scheduler, habitDayOf, snoozeOptions, type Button } from "../src/scheduler.ts";
import { makeSend } from "../src/send.ts";
import { copyKey, copySettled } from "../src/settled.ts";
import { addDays, dayKey, zonedToUtc } from "../src/time.ts";

// Письмо группы привычек (шаг 60, «Напоминания: одним письмом»): одно письмо вместо вопроса о каждой привычке — в час группы и
// ещё раз вечером с остатком; кнопки на каждую привычку, «Всё сделано» и «⏰ Позже»; одна запись — много копий: письмо в
// Telegram, кнопка push, отложенное письмо и старая кнопка сверяются с базой; реплика «группа закрыта» — раз в день.

const TZ = "Europe/Moscow";
const DAY = "2026-11-12"; // четверг
const at = (time: string, day = DAY) => zonedToUtc(day, time, TZ);

const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

type Sent = { text: string; buttons?: Button[]; kind?: string };

/** Группа «Утро» одним письмом в 07:30: «Вода», «Зарядка», «Витамины» — как у группы; extra — ещё привычки (поля сверху). */
async function setup(open: () => Promise<Store> = BACKENDS.sqlite, o: { tz?: string; group?: Record<string, unknown>; titles?: string[] } = {}) {
  const store = await open();
  const tz = o.tz ?? TZ;
  const u0 = await store.ensureUser("100", "Тест", tz);
  await store.updateUser(u0.id, { tz, quiet_hours: 0 });
  const u = (await store.user(u0.id))!;
  const gid = await store.addHabitGroup({ user_id: u.id, title: "Утро", remind: "together", time: "07:30", ...(o.group ?? {}) });
  let pos = 0;
  const habit = (title: string, extra: Record<string, unknown> = {}) => store.addHabit({
    user_id: u.id, title, days: "1234567", times: "[]", start_date: "2026-01-01", end_date: null, message_id: null,
    group_id: gid, group_pos: pos++, own_days: 0, own_remind: 0, ...extra,
  });
  const ids: number[] = [];
  for (const t of o.titles ?? ["Вода", "Зарядка", "Витамины"]) ids.push(await habit(t));
  const sent: Sent[] = [];
  const scheduler = () => new Scheduler(store, null, async (_u, text, _e, buttons, kind) => void (buttons?.some((b) => /^(habit|hgroup):/.test(b.data)) && sent.push({ text, buttons, kind })));
  const letters = () => sent.filter((x) => x.buttons!.some((b) => b.data.startsWith("hgroup:")));
  const singles = () => sent.filter((x) => !x.buttons!.some((b) => b.data.startsWith("hgroup:")));
  return { store, u, gid, ids, habit, sent, letters, singles, sch: scheduler(), scheduler, pipe: new Pipeline(store, async () => "{}") };
}
/** Пояс, в котором сейчас около полудня: у бота и API часы настоящие, а «Позже» нужен запас до полуночи. */
function noonZone(): string {
  const off = 12 - new Date().getUTCHours();
  return off === 0 ? "Etc/GMT" : off > 0 ? `Etc/GMT-${off}` : `Etc/GMT+${-off}`;
}
const data = (bs?: Button[]) => (bs ?? []).map((b) => b.data);

test("письмо группы: тексты, кнопки и колбэки — первое, с остатком, «всё уже отмечено»; 64 байта", async () => {
  const { store, u, gid, ids } = await setup(undefined, { group: { need: 3 }, titles: ["Вода", "Зарядка", "Витамины", "План дня"] });
  for (const d of [1, 2]) await store.addGroupDay({ user_id: u.id, group_id: gid, day_key: addDays(DAY, -d), done: 3, total: 4, need: 3, counted: 1 });
  const first = await groupLetter(store, u, gid, DAY, at("07:30"));
  assert.equal(first.open, true);
  assert.equal(groupLetterText(first, true), "🔁 Утро — 4 привычки: вода, зарядка, витамины, план дня. Достаточно 3 из 4. (серия 2 🔥)");
  await store.markHabit(ids[0], DAY, "done", null);
  await store.markHabit(ids[3], DAY, "done", null);
  const rest = await groupLetter(store, u, gid, DAY, at("09:00"));
  assert.equal(groupLetterText(rest, false), "🔁 Утро: 2 из 4. Осталось: зарядка, витамины.");
  assert.equal(groupLetterText(rest, true), "🔁 Утро: 2 из 4. Осталось: зарядка, витамины.", "первое письмо, но уже что-то отмечено — с остатком");
  await store.markHabit(ids[1], DAY, "done", null);
  const over = await groupLetter(store, u, gid, DAY, at("09:00"));
  assert.deepEqual([over.open, over.why], [false, "over"], "порог 3 из 4 набран — спрашивать не о чем");
  assert.equal(groupSettledText("Утро"), "В группе „Утро“ всё уже отмечено. Больше не спрашиваю.");

  // Кнопки: по одной на неотмеченную привычку (существующий формат), «Всё сделано», «⏰ Позже».
  const bs = groupButtons(gid, DAY, rest.ask);
  assert.deepEqual(bs.map((b) => b.text), ["✅ Зарядка", "✅ Витамины", "Всё сделано", "⏰ Позже"]);
  assert.deepEqual(data(bs), [`habit:${ids[1]}:${DAY}:done`, `habit:${ids[2]}:${DAY}:done`, `hgroup:${gid}:${DAY}:all`, `hgroup:${gid}:${DAY}:later`]);
  assert.deepEqual(data(groupButtons(gid, DAY, rest.ask, false)).at(-1), `hgroup:${gid}:${DAY}:all`, "до полуночи не успеть — без «Позже»");
  assert.deepEqual(groupRows(bs).map((r) => r.length), [2, 2], "привычки по две в ряд, свои кнопки группы — отдельным рядом");
  assert.equal(habitDayOf(bs), DAY);
  assert.equal(reminderKind(bs.filter((b) => b.data.startsWith("hgroup:"))), "habit", "вид письма — привычка и по одной кнопке группы");
  // Ключ копии — группы, раньше ключа первой привычки.
  assert.equal(copyKey("🔁 Утро: 2 из 4.", bs), `hgroup:${gid}:${DAY}`);
  // Второй шаг «Позже» и сетка часов — как у привычки; всё проходит разбор и влезает в 64 байта при огромных номерах.
  const opt = snoozeOptions(u, DAY, at("15:10"));
  assert.deepEqual(groupLaterRows(gid, DAY, opt).map((r) => r.map((b) => b.text)), [["15 мин", "30 мин", "1 ч", "2 ч"], ["Выбрать", "←"]]);
  assert.equal(groupPickRows(gid, DAY, opt.hours).at(-1)![0].data, `hgroup:${gid}:${DAY}:step`);
  const big = 2 ** 31 - 1;
  for (const b of [...groupButtons(big, DAY, [{ id: big, title: "Ж".repeat(200) }]), ...groupLaterRows(big, DAY, opt).flat(), ...groupPickRows(big, DAY, opt.hours).flat()]) {
    assert.ok(Buffer.byteLength(b.data) <= 64, b.data);
    if (b.data.startsWith("hgroup:")) assert.match(b.data, GROUP_DATA);
    assert.ok(b.text.length <= 40, b.text);
  }
  await store.close();
});

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: письмо группы уходит раз в своё время; привычки «как у группы» отдельно не спрашиваются, со «своим временем» — спрашиваются`, async () => {
    const { store, u, gid, ids, habit, sent, letters, singles, sch, scheduler } = await setup(open);
    const own = await habit("План дня", { own_remind: 1, times: '["08:00"]' });
    await sch.tick(at("07:29"));
    assert.equal(sent.length, 0);
    await sch.tick(at("07:30"));
    assert.equal(letters().length, 1);
    assert.equal(letters()[0].text, "🔁 Утро — 3 привычки: вода, зарядка, витамины.", "привычка со своим временем в письмо не входит");
    assert.equal(letters()[0].kind, "habit");
    assert.deepEqual(data(letters()[0].buttons), [...ids.map((id) => `habit:${id}:${DAY}:done`), `hgroup:${gid}:${DAY}:all`, `hgroup:${gid}:${DAY}:later`]);
    assert.ok(await store.kvGet(`hgroup:${gid}:${DAY}:07:30`), "ключ «раз в день» — hgroup:, не habit:");
    // Тот же час ещё раз, и после перезапуска — письма нет.
    await sch.tick(at("07:31"));
    await scheduler().tick(at("07:40"));
    assert.equal(letters().length, 1);
    // Привычка со своим временем спрашивается сама, в своё время; общее 12:00 — никому из группы.
    await sch.tick(at("08:00"));
    assert.deepEqual(singles().map((x) => x.text), ["🔁 План дня — сегодня сделали?"]);
    assert.equal(data(singles()[0].buttons)[0], `habit:${own}:${DAY}:done`);
    await sch.tick(at("12:00"));
    assert.equal(sent.length, 2, "в общее время вопросы привычкам группы не уходят");
    // Вечерний повтор — одно письмо с остатком (счёт — по всей группе) и обычный повтор привычке со своим временем.
    await store.markHabit(ids[0], DAY, "done", null);
    await sch.tick(at("23:00"));
    assert.equal(letters().length, 2);
    assert.equal(letters()[1].text, "🔁 Утро: 1 из 4. Осталось: зарядка, витамины.");
    assert.deepEqual(data(letters()[1].buttons).slice(0, 2), [`habit:${ids[1]}:${DAY}:done`, `habit:${ids[2]}:${DAY}:done`]);
    assert.deepEqual(singles().map((x) => x.text), ["🔁 План дня — сегодня сделали?", "🔁 План дня — сегодня сделали?"]);
    await sch.tick(at("23:05"));
    assert.equal(sent.length, 4);
    assert.equal(u.habit_last, "23:00");
    await store.close();
  });

  test(`${kind}: письмо группы не уходит — over, пауза, не её день, не «одним письмом», без вечернего повтора`, async () => {
    const weekday = String(isoWeekday(DAY));
    const cases: [string, (x: Awaited<ReturnType<typeof setup>>) => Promise<void>, { letters: number; singles: number }][] = [
      ["засчитана по порогу", async (x) => { await x.store.updateHabitGroup(x.gid, { need: 1 }); await x.store.markHabit(x.ids[0], DAY, "done", null); }, { letters: 0, singles: 0 }],
      ["всё отмечено (с пропуском)", async (x) => { for (const id of x.ids) await x.store.markHabit(id, DAY, "skipped", 1); }, { letters: 0, singles: 0 }],
      ["пауза", async (x) => pauseGroup(x.store, x.u, (await x.store.habitGroup(x.gid))!, null, DAY), { letters: 0, singles: 0 }],
      ["не её день", async (x) => void (await x.store.updateHabitGroup(x.gid, { days: "1234567".replace(weekday, "") })), { letters: 0, singles: 0 }],
      ["по отдельности", async (x) => void (await x.store.updateHabitGroup(x.gid, { remind: "each" })), { letters: 0, singles: 6 }],
      ["без напоминаний", async (x) => void (await x.store.updateHabitGroup(x.gid, { remind: "off" })), { letters: 0, singles: 0 }],
      ["без вечернего повтора", async (x) => void (await x.store.updateHabitGroup(x.gid, { late: 0 })), { letters: 1, singles: 0 }],
      ["как есть", async () => {}, { letters: 2, singles: 0 }],
    ];
    for (const [name, prep, want] of cases) {
      const x = await setup(open);
      await prep(x);
      for (const t of ["07:30", "12:00", "23:00"]) await x.sch.tick(at(t));
      assert.deepEqual({ letters: x.letters().length, singles: x.singles().length }, want, name);
      await x.store.close();
    }
  });

  test(`${kind}: «Всё сделано» — только неотмеченные, чужую отметку не переписывает, одна отмена и один changed; удалённую группу не воскрешает`, async () => {
    const tz = noonZone();
    const { store, u, gid, ids, pipe } = await setup(open, { tz });
    const day = dayKey(new Date(), tz);
    let changes = 0;
    pipe.onChange = () => void changes++;
    // «Вода» отмечена пропуском где-то ещё (сайт).
    await pipe.markHabit(u, ids[0], day, "skipped", "web");
    const skippedAt = (await store.marksOf(u.id, day, day))[0].at;
    changes = 0;
    const r = await pipe.markGroup(u, gid, day, "telegram");
    assert.equal(r.ok, true);
    assert.deepEqual(r.marked, [ids[1], ids[2]]);
    assert.deepEqual(r.failed, []);
    assert.equal(r.text, "✅ Отмечено: Зарядка, Витамины", "группа не засчитана (2 из 3) — реплики закрытия нет");
    assert.equal(changes, 1, "один changed на всё нажатие");
    const marks = new Map((await store.marksOf(u.id, day, day)).map((m) => [m.habit_id, m]));
    assert.deepEqual(ids.map((id) => marks.get(id)!.status), ["skipped", "done", "done"]);
    assert.equal(marks.get(ids[0])!.at, skippedAt, "пропуск, сделанный где-то ещё, переписан");
    assert.equal((await store.actionsOf(r.undo!)).length, 2, "одна запись отмены на всё нажатие");
    // Повторное нажатие старой кнопки ничего не пишет.
    const again = await pipe.markGroup(u, gid, day, "push");
    assert.deepEqual([again.text, again.undo, again.marked], ["В группе „Утро“ всё уже отмечено.", null, []]);
    // «Отменить» снимает только отметки этого нажатия.
    await pipe.undo(u, r.undo!);
    assert.deepEqual((await store.marksOf(u.id, day, day)).map((m) => [m.habit_id, m.status]), [[ids[0], "skipped"]]);
    // Удалённая группа: старая кнопка ничего не отмечает и группу не возвращает.
    await deleteGroup(store, u, (await store.habitGroup(gid))!, day);
    const gone = await pipe.markGroup(u, gid, day, "telegram");
    assert.deepEqual([gone.ok, gone.text, gone.undo], [false, "Этой группы больше нет.", null]);
    assert.equal((await store.marksOf(u.id, day, day)).length, 1);
    assert.equal((await store.habitGroup(gid))!.status, "deleted");
    await store.close();
  });

  test(`${kind}: «Позже» — письмо приходит снова с остатком; не приходит, когда спрашивать не о чем; смена режима, пауза и удаление снимают ждущее`, async () => {
    const { store, u, gid, ids, letters, sch, pipe } = await setup(open);
    const pending = () => store.pendingReminders("hgroup", gid);
    // Отложили на 30 минут, потом на 09:00 — остаётся последнее.
    const s30 = await pipe.groupSnooze(u, gid, DAY, { in: 30 }, at("07:40"));
    assert.deepEqual([s30.ok, s30.text, s30.at], [true, "⏰ „Утро“: напомню в 08:10.", "08:10"]);
    const t9 = await pipe.groupSnooze(u, gid, DAY, { at: "09:00" }, at("07:41"));
    assert.equal(t9.at, "09:00");
    assert.deepEqual((await pending()).map((r) => new Date(r.due_at).toISOString()), [at("09:00").toISOString()]);
    assert.equal((await pending())[0].ref_kind, "hgroup");
    // За это время одну отметили — письмо уходит с остатком и с кнопками оставшихся.
    await store.markHabit(ids[1], DAY, "done", null);
    await sch.tick(at("09:00"), { users: false });
    assert.equal(letters().length, 1);
    assert.equal(letters()[0].text, "🔁 Утро: 1 из 3. Осталось: вода, витамины.");
    assert.deepEqual(data(letters()[0].buttons), [`habit:${ids[0]}:${DAY}:done`, `habit:${ids[2]}:${DAY}:done`, `hgroup:${gid}:${DAY}:all`, `hgroup:${gid}:${DAY}:later`]);
    assert.equal(letters()[0].kind, "habit");
    await sch.tick(at("09:01"), { users: false });
    assert.equal(letters().length, 1, "отложенное письмо пришло дважды");

    // Отложили, а всё уже отмечено — не уходит.
    assert.equal((await pipe.groupSnooze(u, gid, DAY, { in: 15 }, at("09:10"))).ok, true);
    await store.markHabit(ids[0], DAY, "done", null);
    await store.markHabit(ids[2], DAY, "skipped", 1);
    await sch.tick(at("09:25"), { users: false });
    assert.equal(letters().length, 1, "письмо пришло, хотя спрашивать не о чем");
    assert.equal((await pending()).length, 0);
    const settled = await pipe.groupSnooze(u, gid, DAY, { in: 15 }, at("09:30"));
    assert.deepEqual([settled.ok, settled.text], [false, "В группе „Утро“ всё уже отмечено."]);
    await store.close();

    // Отказы: вчерашний день, прошедшее время, за полночь.
    const y = await setup(open);
    assert.equal((await y.pipe.groupSnooze(y.u, y.gid, addDays(DAY, -1), { in: 15 }, at("10:00"))).text, "Этот день уже закончился — отложить нельзя.");
    assert.match((await y.pipe.groupSnooze(y.u, y.gid, DAY, { at: "09:00" }, at("10:00"))).text, /уже прошло/);
    assert.match((await y.pipe.groupSnooze(y.u, y.gid, DAY, { in: 120 }, at("23:00"))).text, /До 00:00 уже не успеть/);
    assert.equal((await y.pipe.groupSnooze({ ...y.u, id: y.u.id + 1 } as User, y.gid, DAY, { in: 15 }, at("10:00"))).text, "Этой группы больше нет.");
    // Смена режима, пауза, удаление — ждущее письмо отменяется, и к сроку ничего не приходит.
    const g = async () => (await y.store.habitGroup(y.gid))!;
    const wait = async () => { assert.equal((await y.pipe.groupSnooze(y.u, y.gid, DAY, { at: "11:00" }, at("10:00"))).ok, true); assert.equal((await y.store.pendingReminders("hgroup", y.gid)).length, 1); };
    await wait();
    await editGroup(y.store, y.u, await g(), { remind: "each" }, DAY);
    assert.equal((await y.store.pendingReminders("hgroup", y.gid)).length, 0, "смена «одним письмом» → «по отдельности»");
    await editGroup(y.store, y.u, await g(), { remind: "together" }, DAY);
    await wait();
    await pauseGroup(y.store, y.u, await g(), null, DAY);
    assert.equal((await y.store.pendingReminders("hgroup", y.gid)).length, 0, "пауза");
    await y.store.updateHabitGroup(y.gid, { paused_from: null, paused_until: null });
    await y.store.endHabitPauses(y.u.id, { group_id: y.gid }, addDays(DAY, -1));
    await wait();
    await deleteGroup(y.store, y.u, await g(), DAY);
    assert.equal((await y.store.pendingReminders("hgroup", y.gid)).length, 0, "удаление");
    await y.sch.tick(at("11:00"), { users: false });
    assert.equal(y.sent.length, 0);
    // Запись ждала мимо отмены (гонка) — планировщик сам сверяется перед отправкой: группы нет — не уходит.
    await y.store.addReminder(y.u.id, "hgroup", y.gid, at("11:30"), "🔁 Утро: 0 из 3.", JSON.stringify(groupButtons(y.gid, DAY, [{ id: y.ids[0], title: "Вода" }])));
    await y.sch.tick(at("11:30"), { users: false });
    assert.equal(y.sent.length, 0, "письмо удалённой группы ушло");
    await y.store.close();
  });
}

test("письмо группы и «Позже»: отложенное заменяет письмо в тот же час; вечерний повтор — если отложили на его время или позже", async () => {
  const a = await setup();
  await a.pipe.groupSnooze(a.u, a.gid, DAY, { at: "07:30" }, at("07:00"));
  await a.sch.tick(at("07:30"));
  assert.equal(a.letters().length, 1, "отложенное на час письма и само письмо пришли вместе");
  await a.sch.tick(at("07:31"));
  assert.equal(a.letters().length, 1);
  await a.pipe.groupSnooze(a.u, a.gid, DAY, { at: "23:10" }, at("22:00"));
  await a.sch.tick(at("23:00"));
  assert.equal(a.letters().length, 1, "вечерний повтор пришёл, хотя письмо отложено на 23:10");
  await a.sch.tick(at("23:10"));
  assert.equal(a.letters().length, 2);
  await a.store.close();
});

test("письмо группы в тихие часы ждёт подъёма: приходит с тем, что осталось, или не приходит вовсе", async () => {
  for (const all of [false, true]) {
    const x = await setup(undefined, { group: { time: "05:00" } });
    await x.store.updateUser(x.u.id, { quiet_hours: 1, bed: "23:00", wake: 7 * 60 });
    await x.sch.tick(at("05:00"));
    assert.equal(x.sent.length, 0);
    const held = await x.store.dueReminders(at("07:00"));
    assert.deepEqual(held.map((r) => r.ref_kind), [`${QUIET_REF}habit`]);
    await x.store.markHabit(x.ids[0], DAY, "done", null);
    if (all) for (const id of x.ids.slice(1)) await x.store.markHabit(id, DAY, "done", null);
    await x.sch.tick(at("07:00"), { users: false });
    assert.deepEqual(x.letters().map((l) => l.text), all ? [] : ["🔁 Утро: 1 из 3. Осталось: зарядка, витамины."]);
    if (!all) assert.equal(data(x.letters()[0].buttons).length, 4, "кнопки — только оставшихся привычек");
    await x.store.close();
  }
});

test("отдельный вопрос привычке не приходит, когда её забрало письмо группы (положили в группу после «Позже»)", async () => {
  const { store, u, gid, sent, sch, pipe } = await setup();
  const hid = await store.addHabit({ user_id: u.id, title: "Английский", days: "1234567", times: '["09:00"]', start_date: "2026-01-01", end_date: null, message_id: null });
  assert.equal((await pipe.habitSnooze(u, hid, DAY, { at: "10:00" }, at("09:05"))).ok, true);
  await store.updateHabit(hid, { group_id: gid, group_pos: 9, own_days: 0, own_remind: 0 });
  await sch.tick(at("10:00"), { users: false });
  assert.equal(sent.length, 0, "вопрос о привычке из письма группы пришёл отдельно");
  assert.equal(await copySettled(store, u, `habit:${hid}:${DAY}`), true);
  await store.close();
});

test("копия письма группы: ключ, решено ли (copySettled), метка и кнопки push, /api/push/settled, кнопка push не переписывает чужую отметку", async () => {
  const tz = noonZone();
  const { store, u, gid, ids, pipe } = await setup(undefined, { tz });
  await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  const day = dayKey(new Date(), tz);
  const keys = { ...webpush.generateVAPIDKeys(), subject: "mailto:test@example.com" };
  const push = new Push(store, keys);
  const server = createApi({ store, pipeline: pipe, push }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (path: string, body: unknown, token = "") => {
    const r = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, json: (await r.json()) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  try {
    const { token } = (await post("/api/login", { login: "owner", password: "secret-pass-1" })).json;
    const l = await groupLetter(store, u, gid, day);
    const text = groupLetterText(l, true), bs = groupButtons(gid, day, l.ask);
    const key = `hgroup:${gid}:${day}`;
    // Push: метка — ключ копии (вечернее письмо заменит утреннее), кнопок две: «Всё сделано» и отложить.
    const p = push.payload(u, text, bs);
    assert.equal(p.tag, `maid-${key}`);
    assert.equal(push.payload(u, "🔁 Утро: 1 из 3. Осталось: зарядка, витамины.", bs.slice(1)).tag, p.tag, "у письма с остатком метка та же");
    assert.deepEqual(p.actions.map((a) => a.title), ["Всё сделано", "⏰ Через 30 мин"]);
    assert.deepEqual(push.verify(p.act)?.buttons, [`hgroup:${gid}:${day}:all`, `hgroup:${gid}:${day}:s30`]);
    assert.ok(push.buttons(u, bs, zonedToUtc(day, "23:50", tz)).length === 1, "под полночь — без отложить");
    assert.ok(push.buttons(u, bs).length <= 3);

    const settled = async () => (await post("/api/push/settled", { tags: [`maid-${key}`] }, token)).json.settled as string[];
    assert.equal(await copySettled(store, u, key), false);
    assert.deepEqual(await settled(), []);
    // «Через 30 мин» из уведомления — письмо отложено.
    const later = await post("/api/push/act", { act: p.act, action: 1 });
    assert.match(later.json.text, /^⏰ „Утро“: напомню в \d\d:\d\d\.$/);
    assert.equal((await store.pendingReminders("hgroup", gid)).length, 1);
    // Одну привычку пропустили на сайте; «Всё сделано» из старого уведомления пропуск не переписывает.
    await pipe.markHabit(u, ids[0], day, "skipped", "web");
    assert.deepEqual(await settled(), [], "отмечена одна из трёх — письмо ещё нужно");
    const all = await post("/api/push/act", { act: p.act, action: 0 });
    assert.equal(all.json.text, "✅ Отмечено: Зарядка, Витамины");
    const marks = new Map((await store.marksOf(u.id, day, day)).map((m) => [m.habit_id, m.status]));
    assert.deepEqual(ids.map((id) => marks.get(id)), ["skipped", "done", "done"]);
    assert.deepEqual(await settled(), [`maid-${key}`], "всё отмечено — уведомление можно закрыть");
    assert.equal((await store.pendingReminders("hgroup", gid)).length, 0, "отложенное письмо снято, когда всё отмечено");
    assert.equal((await post("/api/push/act", { act: p.act, action: 0 })).json.text, "В группе „Утро“ всё уже отмечено.");

    // Решено и когда группа на паузе, не «одним письмом», удалена, чужая.
    await store.deleteMark((await store.marksOf(u.id, day, day)).find((m) => m.habit_id === ids[1])!.id);
    assert.equal(await copySettled(store, u, key), false);
    await store.updateHabitGroup(gid, { remind: "each" });
    assert.equal(await copySettled(store, u, key), true, "не одним письмом");
    await store.updateHabitGroup(gid, { remind: "together" });
    assert.equal(await copySettled(store, { ...u, id: u.id + 1 }, key), true, "чужая группа");
    await pauseGroup(store, u, (await store.habitGroup(gid))!, null, day);
    assert.equal(await copySettled(store, u, key), true, "пауза");
    await store.updateHabitGroup(gid, { paused_from: null, paused_until: null });
    await store.endHabitPauses(u.id, { group_id: gid }, addDays(day, -1));
    assert.equal(await copySettled(store, u, key), false);
    await deleteGroup(store, u, (await store.habitGroup(gid))!, day);
    assert.equal(await copySettled(store, u, key), true, "удалена");
    assert.equal((await post("/api/push/act", { act: p.act, action: 0 })).json.text, "Этой группы больше нет.");
    assert.equal(await copySettled(store, u, `hgroup:999999:${day}`), true, "нет такой группы");
  } finally {
    server.close();
    await store.close();
  }
});

test("общий Send: у письма группы нет «Реже такое»; в Telegram и ленту идут все кнопки, в push — две", async () => {
  const { store, u, gid, ids } = await setup();
  const got: { where: string; buttons?: Button[] }[] = [];
  const feed: string[] = [];
  const { send } = makeSend({
    store: { addNotice: async (_id: number, _t: string, _e: string, b: string) => void feed.push(b), pruneNotices: async () => undefined } as never,
    push: { send: async (_u, _t, _e, buttons) => { got.push({ where: "push", buttons }); return 1; } },
    telegram: async (_u, _t, _e, buttons) => void got.push({ where: "tg", buttons }),
  });
  const bs = groupButtons(gid, DAY, [{ id: ids[0], title: "Вода" }]);
  await send({ ...u, chat_id: "100" } as User, "🔁 Утро — 1 привычка: вода.", "neutral", bs, "note");
  assert.deepEqual(got.map((g) => g.where).sort(), ["push", "tg"]);
  assert.deepEqual(data(got.find((g) => g.where === "tg")!.buttons), data(bs), "к письму группы дописано «Реже такое»");
  assert.deepEqual(JSON.parse(feed[0]).map((b: Button) => b.data), data(bs));
  await store.close();
});

test("реплика закрытия группы: четыре характера, раз в день на группу, по порогу — «засчитана», недобор молчит; все каналы отметки", async () => {
  // Слова — по характерам.
  const v = { title: "Утро", closed: true, done: 4, total: 4, streak: 13 };
  assert.equal(groupClosedLine({ persona: "strict" }, v), "„Утро“: 4 из 4, всё сделано. 13-й день подряд.");
  assert.equal(groupClosedLine({ persona: "strict" }, { ...v, streak: 1 }), "„Утро“: 4 из 4, всё сделано.");
  assert.equal(groupClosedLine({ persona: "strict" }, { ...v, done: 3 }), "„Утро“: 3 из 4, группа засчитана.");
  assert.equal(groupClosedLine({ persona: "kind" }, { ...v, streak: 0 }), "„Утро“: 4 из 4, всё сделано 🌸");
  assert.equal(groupClosedLine({ persona: "strict" }, { ...v, closed: false, done: 2 }), null, "недобор не комментируется");
  const lines = Object.keys(PERSONAS).map((id) => [groupClosedLine({ persona: id }, v), groupClosedLine({ persona: id }, { ...v, done: 3 })]);
  assert.equal(new Set(lines.flat()).size, 8, "у каждого характера свои слова");
  for (const [done, counted] of lines) {
    assert.match(done!, /^„Утро“: 4 из 4, всё сделано/);
    assert.match(counted!, /^„Утро“: 3 из 4, группа засчитана/);
    assert.ok(!/молодец|потерян|вы |ты /i.test(`${done} ${counted}`));
  }

  const tz = noonZone();
  const day = dayKey(new Date(), tz);
  // Все сделаны: реплика — к ответу на отметку, закрывшую группу; серия группы — со вчерашним днём.
  {
    const { store, u, gid, ids, pipe } = await setup(undefined, { tz, titles: ["Вода", "Зарядка"] });
    await store.addGroupDay({ user_id: u.id, group_id: gid, day_key: addDays(day, -1), done: 2, total: 2, need: 2, counted: 1 });
    assert.equal(await pipe.markHabit(u, ids[0], day, "done", "web"), "✅ Отмечено: Вода");
    assert.equal(await pipe.markHabit(u, ids[1], day, "done", "telegram"), "✅ Отмечено: Зарядка\n„Утро“: 2 из 2, всё сделано. 2-й день подряд.");
    // Сняли отметку и поставили снова — второй раз за день не говорит.
    await pipe.markHabit(u, ids[1], day, -1, "web");
    assert.equal(await pipe.markHabit(u, ids[1], day, "done", "push"), "✅ Отмечено: Зарядка");
    await store.close();
  }
  // По порогу и в другом характере; пропуск и недобор — без реплики; «Всё сделано» — тоже с репликой, один раз.
  {
    const { store, u, gid, ids, pipe } = await setup(undefined, { tz, group: { need: 2 } });
    await store.updateUser(u.id, { persona: "kind" });
    const me = (await store.user(u.id))!;
    assert.equal(await pipe.markHabit(me, ids[0], day, "skipped", "web"), "➖ Пропуск: Вода");
    assert.equal(await pipe.markHabit(me, ids[1], day, "done", "web"), "✅ Отмечено: Зарядка", "1 из 3 при пороге 2 — молчит");
    const r = await pipe.markGroup(me, gid, day, "push");
    assert.equal(r.text, "✅ Отмечено: Витамины\n„Утро“: 2 из 3, группа засчитана 🌸");
    await pipe.undo(me, r.undo!);
    assert.equal((await pipe.markGroup(me, gid, day, "web")).text, "✅ Отмечено: Витамины", "реплика второй раз за день");
    await store.close();
  }
  // Отметка за вчера группу «закрывает» молча; ×N — реплика только когда норма набрана.
  {
    const { store, u, gid, ids, habit, pipe } = await setup(undefined, { tz, titles: ["Вода"] });
    assert.equal(await pipe.markHabit(u, ids[0], addDays(day, -1), "done", "web"), "✅ Отмечено: Вода");
    const cups = await habit("Стаканы", { per_day: 2 });
    await pipe.markHabit(u, ids[0], day, "done", "web");
    const button = async () => groupButtons(gid, day, (await groupLetter(store, u, gid, day)).ask)[0].data;
    assert.equal(await button(), `habit:${cups}:${day}:done:r1`);
    assert.equal(await pipe.markHabit(u, cups, day, 1, "web"), "◐ Стаканы: 1/2");
    await pipe.markHabit(u, cups, day, "done", "telegram", 1);
    assert.equal(await button(), `habit:${cups}:${day}:done:r2`);
    assert.equal(await pipe.markHabit(u, cups, day, 1, "web"), "✅ Стаканы: 2/2 — на сегодня всё\n„Утро“: 2 из 2, всё сделано.");
    await store.close();
  }
});

test("«Всё сделано»: часть не записалась — честный ответ и отмена только записанного", async () => {
  const tz = noonZone();
  const { store, u, gid, ids, pipe } = await setup(undefined, { tz });
  const day = dayKey(new Date(), tz);
  const real = store.markHabit.bind(store);
  store.markHabit = (async (habitId: number, ...rest: unknown[]) => {
    if (habitId === ids[2]) throw new Error("база не ответила");
    return (real as (...a: unknown[]) => unknown)(habitId, ...rest);
  }) as typeof store.markHabit;
  const err = console.error;
  console.error = () => undefined;
  try {
    const r = await pipe.markGroup(u, gid, day, "web");
    assert.equal(r.text, "Отметила 2 из 3. Не записалось: Витамины.");
    assert.deepEqual([r.ok, r.marked, r.failed], [true, [ids[0], ids[1]], [ids[2]]]);
    assert.deepEqual((await store.marksOf(u.id, day, day)).map((m) => m.habit_id).sort(), [ids[0], ids[1]].sort());
    // Не записалось ничего — не «отметила».
    const again = await pipe.markGroup(u, gid, day, "web");
    assert.deepEqual([again.ok, again.text, again.undo], [false, "Отметки не записались: Витамины.", null]);
    await pipe.undo(u, r.undo!);
    assert.equal((await store.marksOf(u.id, day, day)).length, 0);
  } finally {
    console.error = err;
    store.markHabit = real;
    await store.close();
  }
});

test("API: «Всё сделано» — отметки не записались (сбой записи): 500 с текстом, как у отметки одной привычки; отказ по правилу — 409", async () => {
  const tz = noonZone();
  const { store, u, gid, ids, pipe } = await setup(undefined, { tz, titles: ["Вода"] });
  await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  const server = createApi({ store, pipeline: pipe }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (path: string, body: unknown, token = "") => {
    const r = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, json: (await r.json()) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const real = store.markHabit.bind(store);
  const err = console.error;
  try {
    const token = (await post("/api/login", { login: "owner", password: "secret-pass-1" })).json.token;
    store.markHabit = (async () => { throw new Error("база не ответила"); }) as typeof store.markHabit;
    console.error = () => undefined;
    // Одна привычка: сбой записи — 500.
    assert.equal((await post(`/api/habits/${ids[0]}/mark`, { status: "done" }, token)).status, 500);
    // Группа: тот же код и слова о том, что не записалось.
    const all = await post(`/api/habit-groups/${gid}/mark`, {}, token);
    assert.deepEqual([all.status, all.json.error], [500, "Отметки не записались: Вода."]);
    assert.equal((await store.marksOf(u.id, dayKey(new Date(), tz), dayKey(new Date(), tz))).length, 0);
    // Отказ по правилу — по-прежнему 409.
    store.markHabit = real;
    assert.equal((await post(`/api/habit-groups/${gid}/mark`, { day: addDays(dayKey(new Date(), tz), 1) }, token)).status, 409);
  } finally {
    console.error = err;
    store.markHabit = real;
    await new Promise<void>((ok) => server.close(() => ok()));
    await store.close();
  }
});

test("API: POST /api/habit-groups/:id/mark и GET|POST /snooze; реплика закрытия в ответе /api/habits/:id/mark; счётчик фич", async () => {
  const tz = noonZone();
  const { store, u, gid, ids, pipe } = await setup(undefined, { tz, titles: ["Вода", "Зарядка"] });
  await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  const day = dayKey(new Date(), tz);
  const server = createApi({ store, pipeline: pipe }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let token = "";
  const call = async (method: "GET" | "POST", path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: (await r.json()) as Record<string, any>, sync: r.headers.get("X-Maid-Sync") }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  try {
    token = (await call("POST", "/api/login", { login: "owner", password: "secret-pass-1" })).json.token;
    // «Позже»: варианты и отложить.
    const opt = await call("GET", `/api/habit-groups/${gid}/snooze`);
    assert.equal(opt.status, 200);
    assert.deepEqual(opt.json.steps, [15, 30, 60, 120]);
    const put = await call("POST", `/api/habit-groups/${gid}/snooze`, { in: 30 });
    assert.equal(put.status, 200);
    assert.match(put.json.text, /^⏰ „Утро“: напомню в \d\d:\d\d\.$/);
    assert.match(put.json.at, /^\d\d:\d\d$/);
    assert.equal((await store.pendingReminders("hgroup", gid)).length, 1);
    assert.equal((await call("POST", `/api/habit-groups/${gid}/snooze`, {})).status, 400);
    assert.equal((await call("POST", `/api/habit-groups/${gid}/snooze`, { in: 30, day: addDays(day, -1) })).status, 409);
    assert.equal((await call("GET", `/api/habit-groups/${gid}/snooze?day=${addDays(day, -1)}`)).status, 409);
    assert.equal((await call("GET", "/api/habit-groups/999999/snooze")).status, 409);

    // Отметка одной привычки на сайте: вторая закрывает группу — реплика в ответе отдельным полем и в тексте.
    const one = await call("POST", `/api/habits/${ids[0]}/mark`, { status: "done" });
    assert.equal(one.json.group_line, undefined);
    const v0 = one.sync;
    // «Всё сделано»: отмечает оставшуюся, одна отмена, группа в ответе.
    const all = await call("POST", `/api/habit-groups/${gid}/mark`, {});
    assert.equal(all.status, 200);
    assert.equal(all.json.text, "✅ Отмечено: Зарядка\n„Утро“: 2 из 2, всё сделано.");
    assert.deepEqual([all.json.marked, all.json.failed, typeof all.json.undo], [[ids[1]], [], "number"]);
    assert.deepEqual([all.json.group.id, all.json.group.done, all.json.group.closed, all.json.group.left], [gid, 2, true, []]);
    assert.notEqual(all.sync, v0, "версия данных не сменилась");
    assert.equal((await store.pendingReminders("hgroup", gid)).length, 0, "отложенное письмо осталось ждать");
    // Ещё раз — ничего не пишет.
    const again = await call("POST", `/api/habit-groups/${gid}/mark`, {});
    assert.deepEqual([again.status, again.json.undo, again.json.marked], [200, null, []]);
    // «Позже» теперь не о чем.
    assert.equal((await call("GET", `/api/habit-groups/${gid}/snooze`)).status, 409);
    const no = await call("POST", `/api/habit-groups/${gid}/snooze`, { in: 15 });
    assert.deepEqual([no.status, no.json.error], [409, "В группе „Утро“ всё уже отмечено."]);
    // Отмена «Всё сделано» снимает только её отметку.
    await pipe.undo(u, all.json.undo);
    assert.deepEqual((await store.marksOf(u.id, day, day)).map((m) => m.habit_id), [ids[0]]);
    // Реплика закрытия за сегодня уже была — у отметки привычки поля нет; у другой группы — есть.
    const two = await call("POST", `/api/habits/${ids[1]}/mark`, { status: "done" });
    assert.equal(two.json.group_line, undefined);
    const g2 = await store.addHabitGroup({ user_id: u.id, title: "Вечер", remind: "each" });
    const h2 = await store.addHabit({ user_id: u.id, title: "Чтение", days: "1234567", times: "[]", start_date: "2026-01-01", end_date: null, message_id: null, group_id: g2, group_pos: 0, own_days: 0, own_remind: 0 });
    const three = await call("POST", `/api/habits/${h2}/mark`, { status: "done" });
    assert.equal(three.json.group_line, "„Вечер“: 1 из 1, всё сделано.");
    assert.equal(three.json.text, "✅ Отмечено: Чтение\n„Вечер“: 1 из 1, всё сделано.");
    // Чужая и удалённая группа, будущий день.
    assert.equal((await call("POST", "/api/habit-groups/999999/mark", {})).status, 409);
    assert.equal((await call("POST", `/api/habit-groups/${gid}/mark`, { day: addDays(day, 1) })).status, 409);
    await deleteGroup(store, u, (await store.habitGroup(gid))!, day);
    const gone = await call("POST", `/api/habit-groups/${gid}/mark`, {});
    assert.deepEqual([gone.status, gone.json.error], [409, "Этой группы больше нет."]);
    assert.equal(featureOfApi("POST", "/api/habit-groups/12/mark"), "hgroup.mark");
    assert.equal(featureOfApi("POST", "/api/habit-groups/12"), "hgroup.edit");
  } finally {
    await new Promise<void>((ok) => server.close(() => ok()));
    await store.close();
  }
});

test("Telegram: письмо группы правится, когда привычку отметили где-то ещё, — остаток и кнопки, потом «всё уже отмечено»; нового сообщения нет", async () => {
  config.telegramToken = "123456:test-token";
  config.allowedChatIds.splice(0, Infinity, "100");
  config.adminChatIds.splice(0, Infinity);
  const tz = noonZone();
  const { store, u, gid, ids, pipe } = await setup(undefined, { tz });
  const tg = createBot(store, pipe, () => null);
  const calls: { method: string; payload: Record<string, any> }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  tg.bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, any> }); // eslint-disable-line @typescript-eslint/no-explicit-any
    const result: unknown = method.startsWith("send") ? { message_id: 700 + calls.length, date: 0, chat: { id: 100, type: "private" }, text: "" } : true;
    return { ok: true, result } as never;
  });
  const me = (await store.user(u.id))!;
  const day = dayKey(new Date(), tz);
  // Ещё одна привычка без группы остаётся неотмеченной: «всё на сегодня сделано» (стикер бота) тут ни при чём.
  await store.addHabit({ user_id: u.id, title: "Английский", days: "1234567", times: "[]", start_date: "2026-01-01", end_date: null, message_id: null });
  const l = await groupLetter(store, me, gid, day);
  await tg.send(me, groupLetterText(l, true), "neutral", groupButtons(gid, day, l.ask));
  const first = calls.find((c) => c.method.startsWith("send"))!;
  const rows = (c: { payload: Record<string, any> }) => (c.payload.reply_markup?.inline_keyboard ?? []) as { text: string; callback_data: string }[][]; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.deepEqual(rows(first).map((r) => r.map((b) => b.text)), [["✅ Вода", "✅ Зарядка"], ["✅ Витамины"], ["Всё сделано", "⏰ Позже"]]);
  const edits = () => calls.filter((c) => c.method === "editMessageCaption" || c.method === "editMessageText");
  const textOf = (c: { payload: Record<string, any> }) => c.payload.caption ?? c.payload.text; // eslint-disable-line @typescript-eslint/no-explicit-any
  // Правка без отметок привычек группы (другая запись) письмо не трогает.
  pipe.changed(me);
  await new Promise((r) => setTimeout(r, 1300));
  assert.equal(edits().length, 0, "письмо поправили, хотя в группе ничего не поменялось");
  // Отметили одну на сайте — текст с остатком и кнопки оставшихся.
  await pipe.markHabit(me, ids[0], day, "done", "web");
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(edits().length, 1);
  assert.equal(edits()[0].payload.message_id, first.payload.message_id ?? 701);
  assert.equal(textOf(edits()[0]), "🔁 Утро: 1 из 3. Осталось: зарядка, витамины.");
  assert.deepEqual(rows(edits()[0]).flat().map((b) => b.callback_data), [`habit:${ids[1]}:${day}:done`, `habit:${ids[2]}:${day}:done`, `hgroup:${gid}:${day}:all`, `hgroup:${gid}:${day}:later`]);
  // Остальное отметили — «всё уже отмечено» без кнопок; копия забыта.
  await pipe.markHabit(me, ids[1], day, "done", "web");
  await pipe.markHabit(me, ids[2], day, "skipped", "web");
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(edits().length, 2);
  assert.equal(textOf(edits()[1]), "В группе „Утро“ всё уже отмечено. Больше не спрашиваю.");
  assert.equal(rows(edits()[1]).length, 0);
  pipe.changed(me);
  await new Promise((r) => setTimeout(r, 1300));
  assert.equal(edits().length, 2);
  assert.equal(calls.filter((c) => c.method.startsWith("send")).length, 1, "пришло новое сообщение");
  assert.equal(calls.filter((c) => c.method === "editMessageReplyMarkup").length, 0);
  pipe.onChange = null;
  await store.close();
});

test("Telegram: кнопки письма группы — привычка, «Всё сделано», «Позже» со вторым шагом; старая кнопка после удаления группы", async () => {
  config.telegramToken = "123456:test-token";
  config.allowedChatIds.splice(0, Infinity, "100");
  const tz = noonZone();
  const { store, u, gid, ids, pipe } = await setup(undefined, { tz });
  const { bot } = createBot(store, pipe, () => null);
  pipe.onChange = null;
  const calls: { method: string; payload: Record<string, any> }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, any> }); // eslint-disable-line @typescript-eslint/no-explicit-any
    const result: unknown = method === "getMe" ? { id: 1, is_bot: true, first_name: "Maid", username: "maid_test_bot", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false } : true;
    return { ok: true, result } as never;
  });
  await bot.init();
  const day = dayKey(new Date(), tz);
  let n = 0;
  const press = async (d: string, keyboard: Button[] = groupButtons(gid, day, ids.map((id) => ({ id, title: "x" })))) => {
    calls.length = 0;
    await bot.handleUpdate({
      update_id: ++n,
      callback_query: {
        id: String(n), chat_instance: "c", data: d, from: { id: 100, is_bot: false, first_name: "А" },
        message: {
          message_id: 5, date: Math.floor(Date.now() / 1000), chat: { id: 100, type: "private", first_name: "А" }, text: "🔁 Утро — 3 привычки",
          reply_markup: { inline_keyboard: [keyboard.map((b) => ({ text: b.text, callback_data: b.data }))] },
        },
      },
    } as never);
    const edit = calls.find((c) => c.method === "editMessageText" || c.method === "editMessageReplyMarkup");
    const kb = (edit?.payload.reply_markup as { inline_keyboard?: { text: string; callback_data: string }[][] } | undefined)?.inline_keyboard;
    return { popup: calls.find((c) => c.method === "answerCallbackQuery")?.payload.text as string | undefined, method: edit?.method, text: edit?.payload.text as string | undefined, rows: kb?.map((r) => r.map((b) => b.text)), data: kb?.flat().map((b) => b.callback_data) };
  };
  const key = (x: string) => `hgroup:${gid}:${day}:${x}`;
  try {
    // «Позже» → второй шаг → «Выбрать» → «←» → первый ряд (только клавиатура, текст письма не меняется).
    const later = await press(key("later"));
    assert.deepEqual([later.popup, later.method], [undefined, "editMessageReplyMarkup"]);
    assert.deepEqual(later.rows, [["15 мин", "30 мин", "1 ч", "2 ч"], ["Выбрать", "←"]]);
    assert.ok((await press(key("pick"))).data!.every((x) => GROUP_DATA.test(x)));
    assert.deepEqual((await press(key("step"))).rows?.[0], ["15 мин", "30 мин", "1 ч", "2 ч"]);
    const back = await press(key("back"));
    assert.equal(back.method, "editMessageReplyMarkup");
    assert.deepEqual(back.rows, [["✅ Вода", "✅ Зарядка"], ["✅ Витамины"], ["Всё сделано", "⏰ Позже"]]);
    // Кнопка привычки: отметка, письмо не закрывается, а правится.
    const one = await press(`habit:${ids[0]}:${day}:done`);
    assert.equal(one.popup, "✅ Отмечено: Вода");
    assert.deepEqual([one.method, one.text], ["editMessageText", "🔁 Утро: 1 из 3. Осталось: зарядка, витамины."]);
    assert.deepEqual(one.rows, [["✅ Зарядка", "✅ Витамины"], ["Всё сделано", "⏰ Позже"]]);
    // Отложить на 30 минут: клавиатура снята, напоминание ждёт.
    const s30 = await press(key("s30"));
    assert.match(s30.popup!, /^⏰ „Утро“: напомню в \d\d:\d\d\.$/);
    assert.deepEqual([s30.method, s30.rows], ["editMessageReplyMarkup", undefined]);
    assert.equal((await store.pendingReminders("hgroup", gid)).length, 1);
    assert.match((await press(key("t0000"))).popup!, /уже прошло/);
    // «Зарядку» пропустили на сайте; «Всё сделано» со старого письма отмечает только оставшееся и пишет «всё уже отмечено».
    await pipe.markHabit(u, ids[1], day, "skipped", "web");
    const all = await press(key("all"));
    assert.equal(all.popup, "✅ Отмечено: Витамины");
    assert.deepEqual([all.method, all.text, all.rows], ["editMessageText", "В группе „Утро“ всё уже отмечено. Больше не спрашиваю.", undefined]);
    assert.deepEqual((await store.marksOf(u.id, day, day)).map((m) => m.status).sort(), ["done", "done", "skipped"]);
    assert.equal((await store.pendingReminders("hgroup", gid)).length, 0);
    // Старые кнопки после этого: «Всё сделано» и «Позже» — коротко, без записи.
    assert.equal((await press(key("all"))).popup, "В группе „Утро“ всё уже отмечено.");
    assert.equal((await press(key("later"))).popup, "В группе „Утро“ всё уже отмечено. Больше не спрашиваю.");
    // Вчерашнее письмо: отложить нельзя.
    const yday = await press(`hgroup:${gid}:${addDays(day, -1)}:later`);
    assert.ok(yday.popup);
    // Группу удалили: старая кнопка ничего не отмечает и её не возвращает, клавиатура снимается.
    for (const m of await store.marksOf(u.id, day, day)) await store.deleteMark(m.id);
    await deleteGroup(store, u, (await store.habitGroup(gid))!, day);
    const gone = await press(key("all"));
    assert.deepEqual([gone.popup, gone.method, gone.rows], ["Этой группы больше нет.", "editMessageReplyMarkup", []]);
    assert.equal((await store.marksOf(u.id, day, day)).length, 0);
    assert.equal((await store.habitGroup(gid))!.status, "deleted");
    assert.equal((await press(key("later"))).popup, "О группе „Утро“ сегодня не спрашиваю.");
  } finally {
    await store.close();
  }
});

test("разбор слов: у привычки группы в контексте — имя группы; без групп строка привычки прежняя", async () => {
  const { store, u, gid } = await setup();
  const lone = await store.addHabit({ user_id: u.id, title: "Английский", days: "1234567", times: "[]", start_date: "2026-01-01", end_date: null, message_id: null });
  const habits = await store.activeHabits(u.id);
  const ctx = { today: DAY, now: "10:00", tz: TZ, events: [], tasks: [], dates: [], memory: [], habits, recent: [] };
  const withGroups = buildPrompt({ ...ctx, habitGroups: { [gid]: "Утро" } }, "голос");
  assert.match(withGroups, /Вода \([^\n]*; группа «Утро»\)/);
  assert.ok(!new RegExp(`#${lone} Английский \\([^\\n]*группа`).test(withGroups));
  assert.ok(!buildPrompt(ctx, "голос").includes("группа «"));
  await store.close();
});

test("вечерний итог: модели называются группы дня со счётом", async () => {
  const { store, u, ids } = await setup();
  await store.markHabit(ids[0], DAY, "done", null);
  let asked = "";
  const sch = new Scheduler(store, async (messages) => { asked = messages.map((m) => String(m.content)).join(" | "); return "Хороший день."; }, async () => undefined);
  const text = await sch.eveningText(u, DAY, at("21:00"));
  assert.match(asked, /Группа привычек «Утро»: 1 из 3(?!, засчитана)/);
  assert.match(text, /🔁 привычки 1 из 3/);
  for (const id of ids.slice(1)) await store.markHabit(id, DAY, "done", null);
  await sch.eveningText(u, DAY, at("21:05"));
  assert.match(asked, /Группа привычек «Утро»: 3 из 3, засчитана/);
  await store.close();
});

// ——— ревью 09.12.2026: минус полуночи и письмо, в котором никого не осталось ———

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: «Всё сделано» за вчера перекрывает минусы полуночи (как ответ на вопрос одной привычки), чужую отметку не трогает; отмена возвращает минусы`, async () => {
    const tz = noonZone();
    const { store, u, gid, ids, pipe } = await setup(open, { tz });
    const today = dayKey(new Date(), tz), yday = addDays(today, -1);
    // Полночь: всем минус (как планировщик — skipped без сообщения).
    for (const id of ids) await store.markHabit(id, yday, "skipped", null);
    const statuses = async () => {
      const marks = new Map((await store.marksOf(u.id, yday, yday)).map((m) => [m.habit_id, m]));
      return ids.map((id) => [marks.get(id)?.status ?? null, marks.get(id)?.message_id == null ? "auto" : "human"]);
    };
    // Письмо за вчера: день закрыла полночь, а не человек — не «всё уже отмечено».
    const missed = await groupLetter(store, u, gid, yday);
    assert.deepEqual([missed.open, missed.why, missed.view!.done, missed.view!.over], [false, "missed", 0, true]);
    // «Воду» человек сам отметил пропуском (сайт) — это его отметка.
    await pipe.markHabit(u, ids[0], yday, "skipped", "web");
    const r = await pipe.markGroup(u, gid, yday, "telegram");
    assert.equal(r.ok, true);
    assert.deepEqual([r.marked, r.failed, typeof r.undo], [[ids[1], ids[2]], [], "number"], "минусы полуночи остались неперекрытыми");
    assert.equal(r.text, "✅ Отмечено: Зарядка, Витамины");
    assert.deepEqual(await statuses(), [["skipped", "human"], ["done", "human"], ["done", "human"]]);
    // Теперь всё отмечено человеком — «всё уже отмечено» правда.
    const over = await groupLetter(store, u, gid, yday);
    assert.deepEqual([over.open, over.why], [false, "over"]);
    const again = await pipe.markGroup(u, gid, yday, "push");
    assert.deepEqual([again.ok, again.text, again.undo, again.marked], [true, "В группе „Утро“ всё уже отмечено.", null, []]);
    // Отмена нажатия возвращает минусы полуночи (прежние строки дня).
    await pipe.undo(u, r.undo!);
    assert.deepEqual(await statuses(), [["skipped", "human"], ["skipped", "auto"], ["skipped", "auto"]]);
    // Одиночная кнопка привычки из того же письма ведёт себя так же.
    assert.equal(await pipe.markHabit(u, ids[1], yday, "done", "telegram"), "✅ Отмечено: Зарядка");
    // Группа засчитана по порогу, остальное — минусы: это over («группа засчитана»), а не missed.
    await store.updateHabitGroup(gid, { need: 1 });
    assert.equal((await groupLetter(store, u, gid, yday)).why, "over");
    await store.close();
  });

  test(`${kind}: в письме никого не осталось, а группа не закрыта (остались привычки со своим временем) — причина empty и честный текст, не «всё уже отмечено»`, async () => {
    const tz = noonZone();
    const { store, u, gid, ids, habit, pipe } = await setup(open, { tz, titles: ["Вода", "Зарядка"] });
    const day = dayKey(new Date(), tz);
    const own = await habit("План дня", { own_remind: 1, times: '["12:00"]' });
    await pipe.markHabit(u, ids[0], day, "done", "web");
    await pipe.markHabit(u, ids[1], day, "done", "web");
    const l = await groupLetter(store, u, gid, day);
    assert.deepEqual([l.open, l.why, l.apart, l.ask, l.view!.done, l.view!.total, l.view!.over, l.view!.left], [false, "empty", true, [], 2, 3, false, [own]]);
    assert.equal(groupEmptyText(l), "🔁 Утро: 2 из 3. Об остальных спрашиваю отдельно.");
    assert.equal(groupShutText(l, "„Утро“"), "„Утро“: 2 из 3. Об остальных спрашиваю отдельно.");
    assert.equal(await copySettled(store, u, `hgroup:${gid}:${day}`), true, "копия письма (push) закрывается");
    const snooze = await pipe.groupSnooze(u, gid, day, { in: 30 });
    assert.deepEqual([snooze.ok, snooze.text], [false, "„Утро“: 2 из 3. Об остальных спрашиваю отдельно."]);
    // Оставшаяся «без напоминаний» — Рина о ней не спрашивает и не обещает.
    await store.updateHabit(own, { quiet: 1 });
    const quiet = await groupLetter(store, u, gid, day);
    assert.deepEqual([quiet.why, quiet.apart, groupEmptyText(quiet)], ["empty", false, "🔁 Утро: 2 из 3. В этом письме отмечены все."]);
    // Сняли отметку — письмо снова спрашивает; отметили всё — «всё уже отмечено».
    await pipe.markHabit(u, ids[1], day, -1, "web");
    assert.deepEqual([(await groupLetter(store, u, gid, day)).open, (await groupLetter(store, u, gid, day)).ask.map((h) => h.id)], [true, [ids[1]]]);
    await pipe.markHabit(u, ids[1], day, "done", "web");
    await pipe.markHabit(u, own, day, "done", "web");
    assert.deepEqual([(await groupLetter(store, u, gid, day)).why, (await pipe.groupSnooze(u, gid, day, { in: 30 })).text], ["over", "В группе „Утро“ всё уже отмечено."]);
    await store.close();
  });
}

test("Telegram и API: письмо без оставшихся правится на «2 из 3. Об остальных спрашиваю отдельно.» и копия помнится; вчерашнее с минусами полуночи — кнопки сняты, текста «всё уже отмечено» нет", async () => {
  config.telegramToken = "123456:test-token";
  config.allowedChatIds.splice(0, Infinity, "100");
  config.adminChatIds.splice(0, Infinity);
  const tz = noonZone();
  const { store, u, gid, ids, habit, pipe } = await setup(undefined, { tz, titles: ["Вода", "Зарядка"] });
  await store.updateUser(u.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  const tg = createBot(store, pipe, () => null);
  const calls: { method: string; payload: Record<string, any> }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  tg.bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, any> }); // eslint-disable-line @typescript-eslint/no-explicit-any
    const result: unknown = method === "getMe" ? { id: 1, is_bot: true, first_name: "Maid", username: "maid_test_bot", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false }
      : method.startsWith("send") ? { message_id: 700 + calls.length, date: 0, chat: { id: 100, type: "private" }, text: "" } : true;
    return { ok: true, result } as never;
  });
  await tg.bot.init();
  const me = (await store.user(u.id))!;
  const day = dayKey(new Date(), tz), yday = addDays(day, -1);
  const own = await habit("План дня", { own_remind: 1, times: '["12:00"]' });
  // Ещё одна привычка без группы остаётся неотмеченной: «всё на сегодня сделано» (стикер бота) тут ни при чём.
  await store.addHabit({ user_id: u.id, title: "Английский", days: "1234567", times: "[]", start_date: "2026-01-01", end_date: null, message_id: null });
  const edits = () => calls.filter((c) => c.method === "editMessageCaption" || c.method === "editMessageText");
  const textOf = (c: { payload: Record<string, any> }) => c.payload.caption ?? c.payload.text; // eslint-disable-line @typescript-eslint/no-explicit-any
  const wait = () => new Promise((r) => setTimeout(r, 1500));
  let n = 0;
  const press = async (d: string) => {
    calls.length = 0;
    await tg.bot.handleUpdate({
      update_id: ++n,
      callback_query: {
        id: String(n), chat_instance: "c", data: d, from: { id: 100, is_bot: false, first_name: "А" },
        message: { message_id: 5, date: Math.floor(Date.now() / 1000), chat: { id: 100, type: "private", first_name: "А" }, text: "🔁 Утро", reply_markup: { inline_keyboard: [[{ text: "Всё сделано", callback_data: d }]] } },
      },
    } as never);
    const edit = calls.find((c) => c.method === "editMessageText" || c.method === "editMessageReplyMarkup");
    return { popup: calls.find((c) => c.method === "answerCallbackQuery")?.payload.text as string | undefined, method: edit?.method, text: edit?.payload.text as string | undefined };
  };
  const server = createApi({ store, pipeline: pipe }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const l = await groupLetter(store, me, gid, day);
    await tg.send(me, groupLetterText(l, true), "neutral", groupButtons(gid, day, l.ask));
    // Обе привычки письма отметили на сайте: письмо — «2 из 3…» без кнопок, а не «всё уже отмечено».
    await pipe.markHabit(me, ids[0], day, "done", "web");
    await pipe.markHabit(me, ids[1], day, "done", "web");
    await wait();
    const last = edits().at(-1)!;
    assert.equal(textOf(last), "🔁 Утро: 2 из 3. Об остальных спрашиваю отдельно.");
    assert.equal((last.payload.reply_markup?.inline_keyboard ?? []).length, 0);
    assert.ok(!edits().some((c) => /всё уже отмечено/.test(textOf(c))), "письмо сказало «всё уже отмечено» при 2 из 3");
    // Ничего не поменялось — письмо не трогаем; отметили оставшуюся — теперь «всё уже отмечено» (копия письма помнилась).
    const before = edits().length;
    pipe.changed(me);
    await wait();
    assert.equal(edits().length, before);
    await pipe.markHabit(me, own, day, "done", "web");
    await wait();
    assert.equal(textOf(edits().at(-1)!), "В группе „Утро“ всё уже отмечено. Больше не спрашиваю.");
    // «Позже» на письме без оставшихся: всплывающая строка и ручка говорят то же, что письмо.
    await pipe.markHabit(me, own, day, -1, "web");
    await wait();
    const later = await press(`hgroup:${gid}:${day}:later`);
    assert.deepEqual([later.popup, later.method, later.text], ["„Утро“: 2 из 3. Об остальных спрашиваю отдельно.", "editMessageText", "🔁 Утро: 2 из 3. Об остальных спрашиваю отдельно."]);
    const token = ((await (await fetch(`${base}/api/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login: "owner", password: "secret-pass-1" }) })).json()) as { token: string }).token;
    const opt = await fetch(`${base}/api/habit-groups/${gid}/snooze`, { headers: { Authorization: `Bearer ${token}` } });
    assert.deepEqual([opt.status, ((await opt.json()) as { error: string }).error], [409, "„Утро“: 2 из 3. Об остальных спрашиваю отдельно."]);

    // Вчерашнее письмо, всем минус полуночи: кнопки снимаются, текст остаётся (как у вопроса одной привычки) — без «всё уже отмечено».
    for (const id of [...ids, own]) await store.markHabit(id, yday, "skipped", null);
    const old = await press(`hgroup:${gid}:${yday}:later`);
    assert.equal(old.method, "editMessageReplyMarkup");
    assert.ok(old.popup && !/всё уже отмечено/.test(old.popup), old.popup);
    // «Всё сделано» под ним ещё работает: минусы перекрыты, и теперь письмо честно закрыто.
    const all = await press(`hgroup:${gid}:${yday}:all`);
    assert.equal(all.popup, "✅ Отмечено: Вода, Зарядка, План дня");
    assert.deepEqual([all.method, all.text], ["editMessageText", "В группе „Утро“ всё уже отмечено. Больше не спрашиваю."]);
  } finally {
    pipe.onChange = null;
    await wait(); // отложенная правка списка в Telegram успевает до закрытия базы
    await new Promise<void>((ok) => server.close(() => ok()));
    await store.close();
  }
});
