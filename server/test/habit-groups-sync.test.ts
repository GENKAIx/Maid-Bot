import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { GROUP_MAX, GROUP_MAX_HABITS, groupPaused } from "../src/habitgroups.ts";
import { habitFinished } from "../src/habits.ts";
import { PERSONAS } from "../src/personas.ts";
import { Pipeline } from "../src/pipeline.ts";
import { addDays, dayKey } from "../src/time.ts";

// Группы привычек (шаг 60), ревью 09.12.2026: «одна запись — много копий» у журнала отмены и пределы.
//   — старая «Отменить» обычной правки привычки не трогает группу и правила, если привычку с тех пор положили, вынули, перенесли;
//   — updateHabit не записывает привычке значение группы из второй половины пары times / quiet;
//   — журнал правки группы помнит только то, что правка меняла: старая отмена не возвращает и не снимает паузу;
//   — пределы 12 привычек в группе и 20 групп не обходятся возвратом из корзины, из «Завершённых» и отменой.

const TZ = "Europe/Moscow";
const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function api(store: Store, answers: unknown[] = []) {
  const u0 = await store.ensureUser("100", "Тест", TZ);
  await store.updateUser(u0.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  const pipeline = new Pipeline(store, async () => JSON.stringify(answers.shift() ?? {}));
  const server = createApi({ store, pipeline }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let token = "";
  const call = async (method: "GET" | "POST", path: string, body?: unknown) => {
    const r = await fetch(base + path, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, json: (await r.json()) as J };
  };
  token = (await call("POST", "/api/login", { login: "owner", password: "secret-pass-1", label: "test" })).json.token;
  const u = (await store.user(u0.id))!;
  const today = dayKey(new Date(), TZ);
  const habit = (title: string, extra: J = {}) =>
    store.addHabit({ user_id: u.id, title, days: "1234567", times: "[]", start_date: addDays(today, -10), end_date: null, message_id: null, ...extra });
  const post = async (path: string, body: unknown) => {
    const r = await call("POST", path, body);
    assert.equal(r.status, 200, `${path} ${JSON.stringify(body)} → ${r.status} ${JSON.stringify(r.json)}`);
    return r.json;
  };
  const H = async (id: number) => (await store.habit(id))!;
  const G = async (id: number) => (await store.habitGroup(id))!;
  /** Группа, место и правила привычки — одной строкой. */
  const member = async (id: number) => {
    const h = await H(id);
    return [h.group_id ?? null, Number(h.own_days), Number(h.own_remind), h.in_letter];
  };
  return { u, pipeline, answers, call, post, today, habit, H, G, member, close: () => new Promise<void>((ok) => server.close(() => ok())) };
}

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: updateHabit — половина пары times / quiet: время группы привычке не записывается, время без quiet включает напоминание`, async () => {
    const store = await open();
    const u = await store.ensureUser("100", "Тест", TZ);
    const add = (title: string, extra: J = {}) =>
      store.addHabit({ user_id: u.id, title, days: "1234567", times: "[]", start_date: "2026-11-01", end_date: null, message_id: null, ...extra });
    const raw = async (id: number) => {
      const h = (await store.habit(id))!;
      return [h.own!.times, h.own!.quiet, Number(h.own_remind)];
    };
    // (а) Группа «одним письмом» в 07:30: «без напоминаний» одной привычке — её своё время остаётся пустым.
    const together = await store.addHabitGroup({ user_id: u.id, title: "Утро", remind: "together", time: "07:30" });
    const a = await add("Вода", { group_id: together, own_days: 0, own_remind: 0 });
    assert.deepEqual([(await store.habit(a))!.times, (await store.habit(a))!.in_letter], ['["07:30"]', true]);
    await store.updateHabit(a, { quiet: 1 });
    assert.deepEqual(await raw(a), ["[]", 1, 1], "время группы записалось привычке");
    await store.updateHabit(a, { quiet: 0 });
    assert.deepEqual(await raw(a), ["[]", 0, 1], "после «с напоминаниями» у привычки застывшая копия времени группы");
    // То же, что и так действует, — ничего не пишется.
    const a2 = await add("Чай", { group_id: together, own_days: 0, own_remind: 0 });
    await store.updateHabit(a2, { quiet: 0 });
    await store.updateHabit(a2, { times: '["07:30"]' });
    assert.deepEqual(await raw(a2), ["[]", 0, 0]);

    // (б) Группа «без напоминаний»: задали время — напоминание придёт (quiet 0), даже если своё quiet было 1.
    const off = await store.addHabitGroup({ user_id: u.id, title: "Тихая", remind: "off" });
    const b = await add("Зарядка", { group_id: off, own_days: 0, own_remind: 0 });
    const b2 = await add("Растяжка", { group_id: off, own_days: 0, own_remind: 0, quiet: 1 });
    assert.equal(Number((await store.habit(b))!.quiet), 1);
    await store.updateHabit(b, { times: '["08:00"]' });
    await store.updateHabit(b2, { times: '["09:00"]' });
    assert.deepEqual([await raw(b), await raw(b2)], [['["08:00"]', 0, 1], ['["09:00"]', 0, 1]]);
    assert.deepEqual([Number((await store.habit(b))!.quiet), (await store.habit(b))!.times], [0, '["08:00"]']);
    // Только quiet у группы «без напоминаний»: своё время как было.
    const b3 = await add("План", { group_id: off, own_days: 0, own_remind: 0, times: '["21:00"]' });
    await store.updateHabit(b3, { quiet: 0 });
    assert.deepEqual(await raw(b3), ['["21:00"]', 0, 1]);
    // Пустое время без quiet — quiet не трогается.
    const b4 = await add("Сон", { group_id: together, own_days: 0, own_remind: 0, quiet: 1 });
    await store.updateHabit(b4, { times: "[]" });
    assert.deepEqual(await raw(b4), ["[]", 1, 1]);

    // Привычка без группы — как было: время без quiet «без напоминаний» не снимает.
    const lone = await add("Бег", { quiet: 1 });
    await store.updateHabit(lone, { times: '["06:00"]' });
    assert.deepEqual(await raw(lone), ['["06:00"]', 1, 1]);
    await store.close();
  });

  test(`${kind}: старая «Отменить» обычной правки — привычку с тех пор положили, вынули или перенесли: группа и правила целы, сама правка отменяется`, async () => {
    const store = await open();
    const x = await api(store, [
      { edits: [{ action: "rename", kind: "habit", id: 1, new_title: "Вода 3л" }], summary: "s" },
      { edits: [{ action: "remind", kind: "habit", id: 1, new_times: ["10:00"] }], summary: "s" },
    ]);
    const { u, pipeline, post, habit, H, member, today } = x;
    try {
      const water = await habit("Вода");
      assert.equal(water, 1);
      const morning = (await post("/api/habit-groups", { title: "Утро", remind: "together", time: "07:30", days: "135" })).id as number;
      const evening = (await post("/api/habit-groups", { title: "Вечер", remind: "together", time: "21:00", days: "12345" })).id as number;

      // (а) Переименовали без группы → положили в «Утро» «как у группы» → старая отмена переименования.
      const renamed = (await post(`/api/habits/${water}`, { title: "Вода 2л" })).undo as number;
      await post(`/api/habits/${water}`, { group_id: morning, own_days: false, own_remind: false });
      assert.deepEqual(await member(water), [morning, 0, 0, true]);
      await pipeline.undo(u, renamed);
      assert.equal((await H(water)).title, "Вода", "переименование не отменилось");
      assert.deepEqual(await member(water), [morning, 0, 0, true], "отмена переименования вынула привычку из группы");
      assert.deepEqual([(await H(water)).days, (await H(water)).times], ["135", '["07:30"]']);

      // (б) Правка в группе → вынули (действующие дни и время записаны как свои) → старая отмена правки.
      const inGroup = (await post(`/api/habits/${water}`, { title: "Вода с лимоном", per_day: 2 })).undo as number;
      await post(`/api/habits/${water}`, { group_id: null });
      const left = await H(water);
      assert.deepEqual([left.group_id ?? null, left.own, Number(left.own_days), Number(left.own_remind)],
        [null, { days: "135", every: 1, every_from: null, times: '["07:30"]', quiet: 0 }, 1, 1]);
      await pipeline.undo(u, inGroup);
      const after = await H(water);
      assert.deepEqual([after.title, Number(after.per_day)], ["Вода", 1], "правка не отменилась");
      assert.deepEqual([after.group_id ?? null, after.own, Number(after.own_days), Number(after.own_remind)],
        [null, { days: "135", every: 1, every_from: null, times: '["07:30"]', quiet: 0 }, 1, 1], "отмена вернула в группу или затёрла записанное при «вынуть»");

      // (в) Положили в «Утро» (свои правила) → перенесли в «Вечер» «как у группы» → старая отмена «положить».
      await store.updateHabit(water, { days: "1234567", times: "[]", quiet: 0 });
      const joined = (await post(`/api/habits/${water}`, { group_id: morning })).undo as number;
      await post(`/api/habits/${water}`, { group_id: evening, own_days: false, own_remind: false });
      assert.deepEqual([await member(water), (await H(water)).days, (await H(water)).times], [[evening, 0, 0, true], "12345", '["21:00"]']);
      await pipeline.undo(u, joined);
      assert.deepEqual([await member(water), (await H(water)).days, (await H(water)).times], [[evening, 0, 0, true], "12345", '["21:00"]'],
        "отмена старого «положить» переключила привычку на «Свои» в новой группе");

      // (г) Словами в чате: переименование и время (журнал без habitBefore) → положили в группу → старая отмена.
      await post(`/api/habits/${water}`, { group_id: null });
      await store.updateHabit(water, { days: "1234567", times: "[]", quiet: 0 });
      const said = await pipeline.handle({ user: u, source: "telegram", sourceId: "w1", text: "переименуй воду в вода 3л", at: new Date() });
      assert.equal((await H(water)).title, "Вода 3л");
      const timed = await pipeline.handle({ user: u, source: "telegram", sourceId: "w2", text: "напоминай про воду в 10", at: new Date() });
      assert.equal((await H(water)).times, '["10:00"]');
      await post(`/api/habits/${water}`, { group_id: evening, own_days: false, own_remind: false });
      await pipeline.undo(u, timed.messageId);
      await pipeline.undo(u, said.messageId);
      assert.equal((await H(water)).title, "Вода", "переименование словами не отменилось");
      assert.deepEqual([await member(water), (await H(water)).times], [[evening, 0, 0, true], '["21:00"]'], "старая отмена поставила привычке в группе свои напоминания");
      assert.equal((await H(water)).own!.times, '["10:00"]', "своё время привычки переписано");

      // Группу не меняли — отмена обычной правки возвращает всё, включая дни и время (как раньше).
      const lone = await habit("Бег", { days: "135", times: '["08:00"]' });
      const edited = (await post(`/api/habits/${lone}`, { title: "Бег 5 км", days: "246", times: ["09:00"] })).undo as number;
      await pipeline.undo(u, edited);
      assert.deepEqual([(await H(lone)).title, (await H(lone)).days, (await H(lone)).times], ["Бег", "135", '["08:00"]']);
      const kept = (await post(`/api/habits/${water}`, { own_days: true, days: "67" })).undo as number;
      assert.deepEqual([(await H(water)).days, Number((await H(water)).own_days)], ["67", 1]);
      await pipeline.undo(u, kept);
      assert.deepEqual([await member(water), (await H(water)).days], [[evening, 0, 0, true], "12345"]);
      void today;
    } finally {
      await x.close();
      await store.close();
    }
  });

  test(`${kind}: журнал правки группы — только изменённое: старая отмена не возвращает и не снимает паузу, не откатывает правки, сделанные позже`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, post, habit, H, G, today } = x;
    try {
      const g = (await post("/api/habit-groups", { title: "Утро" })).id as number;
      const a = await habit("Вода");
      await post(`/api/habits/${a}`, { group_id: g });
      const paused = async () => groupPaused(await G(g), today);

      // Пауза → правка цвета → «Вернуть сейчас» → отмена правки цвета: паузы нет.
      await post(`/api/habit-groups/${g}`, { pause: { until: null } });
      const colored = (await post(`/api/habit-groups/${g}`, { color: 2 })).undo as number;
      await post(`/api/habit-groups/${g}`, { pause: false });
      assert.deepEqual([await paused(), (await H(a)).pauses], [false, []]);
      await pipeline.undo(u, colored);
      assert.equal(Number((await G(g)).color), 0, "цвет не вернулся");
      assert.deepEqual([await paused(), (await G(g)).paused_from, (await H(a)).pauses], [false, null, []], "отмена правки цвета снова поставила паузу");

      // Переименовали → поставили паузу → отмена переименования: пауза на месте.
      const renamed = (await post(`/api/habit-groups/${g}`, { title: "Утро!" })).undo as number;
      const pause1 = (await post(`/api/habit-groups/${g}`, { pause: { until: null } })).undo as number;
      await pipeline.undo(u, renamed);
      assert.deepEqual([(await G(g)).title, await paused(), (await H(a)).pauses!.length], ["Утро", true, 1], "отмена переименования сняла паузу");

      // Паузу сменили где-то ещё («до даты») → старая отмена первой паузы её не снимает; отмена последней — возвращает прежнюю.
      const until = addDays(today, 5);
      const pause2 = (await post(`/api/habit-groups/${g}`, { pause: { until } })).undo as number;
      await pipeline.undo(u, pause1);
      assert.deepEqual([(await G(g)).paused_from, (await G(g)).paused_until], [today, until], "старая отмена сняла паузу, поставленную позже");
      await pipeline.undo(u, pause2);
      assert.deepEqual([(await G(g)).paused_from, (await G(g)).paused_until ?? null, await paused()], [today, null, true], "своя отмена паузы не сработала");
      // Сняли паузу → старая отмена «Вернуть сейчас» другой сессии её не ставит обратно, если паузу поставили заново.
      const resumed = (await post(`/api/habit-groups/${g}`, { pause: false })).undo as number;
      await post(`/api/habit-groups/${g}`, { pause: { until } });
      await pipeline.undo(u, resumed);
      assert.deepEqual([(await G(g)).paused_from, (await G(g)).paused_until], [today, until]);
      await post(`/api/habit-groups/${g}`, { pause: false });

      // Правка названия → позже сменили порог и дни → отмена названия их не откатывает.
      const titled = (await post(`/api/habit-groups/${g}`, { title: "Зал" })).undo as number;
      await post(`/api/habit-groups/${g}`, { need: 1, days: "135", remind: "together" });
      await pipeline.undo(u, titled);
      const row = await G(g);
      assert.deepEqual([row.title, Number(row.need), row.days, row.remind], ["Утро", 1, "135", "together"], "старая отмена откатила правки, сделанные позже");

      // Удалили → вернули из корзины где-то ещё → переименовали → старая отмена удаления ничего не переписывает.
      const removed = (await post(`/api/habit-groups/${g}`, { status: "deleted" })).undo as number;
      await post(`/api/habit-groups/${g}`, { status: "active" });
      await post(`/api/habit-groups/${g}`, { title: "Новое утро", color: 4 });
      await pipeline.undo(u, removed);
      const now = await G(g);
      assert.deepEqual([now.status, now.title, Number(now.color), now.members ?? null], ["active", "Новое утро", 4, null]);
      assert.equal(Number((await H(a)).group_id), g);
      // Своя отмена удаления — возвращает группу и состав.
      const removed2 = (await post(`/api/habit-groups/${g}`, { status: "deleted" })).undo as number;
      assert.equal((await H(a)).group_id ?? null, null);
      assert.equal(await pipeline.undo(u, removed2), PERSONAS.strict.undone);
      assert.deepEqual([(await G(g)).status, (await G(g)).title, Number((await H(a)).group_id)], ["active", "Новое утро", g]);
    } finally {
      await x.close();
      await store.close();
    }
  });

  test(`${kind}: предел 12 — возврат из корзины, из «Завершённых», словами и отменой в полную группу: привычка возвращается без группы, и об этом сказано`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, answers, call, post, habit, H, today } = x;
    try {
      const g = (await post("/api/habit-groups", { title: "Утро", days: "135", remind: "together", time: "07:30" })).id as number;
      const ids: number[] = [];
      for (let i = 0; i < GROUP_MAX_HABITS; i++) ids.push((await post("/api/habits", { title: `П${i}`, group_id: g })).id);
      const live = async () => (await store.groupHabits(g)).filter((h) => !habitFinished(h, today)).length;
      const NOTE = (t: string) => `«${t}» — без группы: в группе „Утро“ уже 12 привычек.`;
      /** Удалить (или завершить) привычку группы и занять её место новой: группа снова полна. */
      const refill = async (id: number, body: J, title: string) => {
        const undo = (await post(`/api/habits/${id}`, body)).undo as number;
        assert.equal(Number((await H(id)).group_id), g, "у удалённой и завершённой группа остаётся");
        const extra = (await post("/api/habits", { title, group_id: g })).id as number;
        assert.equal(await live(), 12);
        return { undo, extra };
      };

      // Корзина → «Вернуть»: не отказ, привычка без группы с действующими днями и временем; ответ это говорит.
      const first = await refill(ids[0], { status: "stopped" }, "Новая 1");
      const back = await call("POST", `/api/habits/${ids[0]}`, { status: "active" });
      assert.equal(back.status, 200, "«Вернуть» отказало");
      assert.deepEqual(back.json.ungrouped, { id: g, title: "Утро", text: NOTE("П0") });
      assert.deepEqual([back.json.status, back.json.group_id ?? null, back.json.own_days, back.json.own_remind, back.json.days, back.json.times, back.json.quiet],
        ["active", null, 1, 1, "135", '["07:30"]', 0]);
      assert.equal(await live(), 12, "в группе больше 12 живых привычек");
      // Отмена «Вернуть» — снова в корзине, с прежней группой и правилами.
      await pipeline.undo(u, back.json.undo);
      const trashed = await H(ids[0]);
      assert.deepEqual([trashed.status, Number(trashed.group_id), Number(trashed.own_days), Number(trashed.own_remind), trashed.own!.days, trashed.own!.times],
        ["stopped", g, 0, 0, "1234567", "[]"]);
      // Старая «Отменить» удаления (журнал) — то же правило и честный ответ.
      const said = await pipeline.undo(u, first.undo);
      assert.equal(said, `${PERSONAS.strict.undone}\n${NOTE("П0")}`);
      const h0 = await H(ids[0]);
      assert.deepEqual([h0.status, h0.group_id ?? null, Number(h0.own_days), Number(h0.own_remind), h0.days, h0.times], ["active", null, 1, 1, "135", '["07:30"]']);
      assert.equal(await live(), 12);

      // «Завершённые» → «↺ Вернуть» (reopen) и отмена завершения.
      const second = await refill(ids[1], { finish: true }, "Новая 2");
      const reopened = await call("POST", `/api/habits/${ids[1]}`, { reopen: true });
      assert.equal(reopened.status, 200);
      assert.deepEqual([reopened.json.ungrouped?.text, reopened.json.group_id ?? null, reopened.json.days, reopened.json.finished_at ?? null], [NOTE("П1"), null, "135", null]);
      assert.equal(await live(), 12);
      await pipeline.undo(u, reopened.json.undo);
      assert.deepEqual([Boolean((await H(ids[1])).finished_at), Number((await H(ids[1])).group_id)], [true, g]);
      assert.equal(await pipeline.undo(u, second.undo), `${PERSONAS.strict.undone}\n${NOTE("П1")}`);
      assert.deepEqual([(await H(ids[1])).finished_at ?? null, (await H(ids[1])).group_id ?? null, await live()], [null, null, 12]);

      // Словами: «верни привычку».
      await refill(ids[2], { status: "stopped" }, "Новая 3");
      answers.push({ edits: [{ action: "reopen", kind: "habit", id: ids[2] }], summary: "s" });
      const r = await pipeline.handle({ user: u, source: "telegram", sourceId: "v1", text: "верни привычку п2", at: new Date() });
      assert.match(r.text, /↺ привычка снова идёт: П2/);
      assert.ok(r.text.includes(NOTE("П2")), r.text);
      assert.deepEqual([(await H(ids[2])).status, (await H(ids[2])).group_id ?? null, (await H(ids[2])).days, await live()], ["active", null, "135", 12]);
      await pipeline.undo(u, r.messageId);
      assert.deepEqual([(await H(ids[2])).status, Number((await H(ids[2])).group_id)], ["stopped", g]);

      // Отмена «вынуть», когда место уже заняли, — привычка остаётся без группы.
      const out = (await post(`/api/habits/${ids[3]}`, { group_id: null })).undo as number;
      await post("/api/habits", { title: "Новая 4", group_id: g });
      assert.equal(await live(), 12);
      assert.equal(await pipeline.undo(u, out), `${PERSONAS.strict.undone}\n${NOTE("П3")}`);
      assert.deepEqual([(await H(ids[3])).group_id ?? null, await live()], [null, 12]);

      // Место есть — возврат из корзины, как и раньше, в группу.
      await post(`/api/habits/${ids[4]}`, { status: "stopped" });
      const ok = await call("POST", `/api/habits/${ids[4]}`, { status: "active" });
      assert.deepEqual([ok.status, ok.json.group_id, ok.json.ungrouped], [200, g, undefined]);
      assert.equal(await live(), 12);
      void today;
    } finally {
      await x.close();
      await store.close();
    }
  });

  test(`${kind}: предел 20 — отмена удаления группы при 20 живых: группа остаётся в корзине, отмена честно говорит, что не вышло; место освободили — срабатывает`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, call, post, habit, H, G } = x;
    try {
      const ids: number[] = [];
      for (let i = 0; i < GROUP_MAX; i++) ids.push((await post("/api/habit-groups", { title: `Г${i}` })).id);
      const a = await habit("Вода");
      await post(`/api/habits/${a}`, { group_id: ids[0] });
      const removed = (await post(`/api/habit-groups/${ids[0]}`, { status: "deleted" })).undo as number;
      await post("/api/habit-groups", { title: "Новая" });
      assert.equal((await store.habitGroups(u.id)).length, GROUP_MAX);

      const said = await pipeline.undo(u, removed);
      assert.equal(said, "Группу „Г0“ вернуть не вышло: групп уже 20. Она осталась в корзине.");
      assert.ok(!said.includes(PERSONAS.strict.undone), "сказано «убрала», хотя отмена не состоялась");
      assert.deepEqual([(await G(ids[0])).status, (await store.habitGroups(u.id)).length], ["deleted", GROUP_MAX], "групп стало больше 20");
      assert.deepEqual([(await H(a)).group_id ?? null, Number((await H(a)).own_days)], [null, 1], "привычка ушла в удалённую группу");
      assert.ok(JSON.parse((await G(ids[0])).members ?? "[]").length === 1, "состав удалённой группы потерян");
      assert.equal((await store.actionsOf(removed)).length, 2, "несостоявшаяся отмена помечена отменённой");
      // «Вернуть» из корзины при 20 — как и было, 409.
      assert.equal((await call("POST", `/api/habit-groups/${ids[0]}`, { status: "active" })).status, 409);

      // Освободили место — та же «Отменить» возвращает группу и состав.
      await post(`/api/habit-groups/${ids[1]}`, { status: "deleted" });
      assert.equal(await pipeline.undo(u, removed), PERSONAS.strict.undone);
      assert.deepEqual([(await G(ids[0])).status, Number((await H(a)).group_id), (await store.habitGroups(u.id)).length], ["active", ids[0], GROUP_MAX]);
      assert.equal(await pipeline.undo(u, removed), "Нечего отменять.");
    } finally {
      await x.close();
      await store.close();
    }
  });

  test(`${kind}: предел 12 — группу удалили и вернули (из корзины и отменой), а состав за это время вырос: в группе 12, лишняя привычка без группы, и об этом сказано`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, call, post, H, G, today } = x;
    try {
      const NOTE = (t: string, g: string) => `«${t}» — без группы: в группе „${g}“ уже 12 привычек.`;
      const live = async (g: number) => (await store.groupHabits(g)).filter((h) => !habitFinished(h, today)).map((h) => h.id);
      /** Группа из 12; одну привычку убрали (body: в корзину или в «Завершённые»), место заняла 13-я; группу удалили; привычку вернули. */
      const grown = async (title: string, away: J, back: J) => {
        const g = (await post("/api/habit-groups", { title, days: "135", remind: "together", time: "07:30" })).id as number;
        const ids: number[] = [];
        for (let i = 0; i < GROUP_MAX_HABITS; i++) ids.push((await post("/api/habits", { title: `${title[0]}${i}`, group_id: g })).id);
        await post(`/api/habits/${ids[0]}`, away);
        const extra = (await post("/api/habits", { title: `${title[0]} новая`, group_id: g })).id as number;
        assert.equal((await live(g)).length, 12);
        const removed = (await post(`/api/habit-groups/${g}`, { status: "deleted" })).undo as number;
        assert.equal(JSON.parse((await G(g)).members!).length, 13);
        assert.deepEqual(JSON.parse((await G(g)).members!).map((m: J) => m.live), [0, ...Array(12).fill(1)], "состав не помнит, кто был живым");
        const r = await post(`/api/habits/${ids[0]}`, back);
        assert.deepEqual([r.status, r.group_id ?? null, r.finished_at ?? null, r.ungrouped], ["active", null, null, undefined]);
        return { g, ids, extra, removed, stay: [...ids.slice(1), extra] };
      };

      // Привычка из корзины. (б) «Вернуть» группу из корзины: 12 живых — те, что были живыми; вернувшаяся — без группы, как была.
      const a = await grown("Утро", { status: "stopped" }, { status: "active" });
      const before = await H(a.ids[0]);
      assert.deepEqual([before.days, before.times], ["1234567", "[]"]);
      const restored = await call("POST", `/api/habit-groups/${a.g}`, { status: "active" });
      assert.equal(restored.status, 200, "«Вернуть» отказало");
      assert.deepEqual(restored.json.ungrouped, [{ id: a.ids[0], title: "У0", text: NOTE("У0", "Утро") }]);
      assert.deepEqual([restored.json.status, restored.json.members], ["active", a.stay]);
      assert.deepEqual(await live(a.g), a.stay, "в группе больше 12 живых привычек или не те");
      const left = await H(a.ids[0]);
      assert.deepEqual([left.status, left.group_id ?? null, Number(left.own_days), Number(left.own_remind), left.days, left.times], ["active", null, 1, 1, "1234567", "[]"]);
      // Отмена «Вернуть» — группа снова в корзине, состав цел (13, с тем, кто был в корзине).
      assert.equal(await pipeline.undo(u, restored.json.undo), PERSONAS.strict.undone);
      assert.deepEqual([(await G(a.g)).status, JSON.parse((await G(a.g)).members!).length, await live(a.g)], ["deleted", 13, []]);

      // (а) «Отменить» удаления группы: то же правило и честный ответ.
      assert.equal(await pipeline.undo(u, a.removed), `${PERSONAS.strict.undone}\n${NOTE("У0", "Утро")}`);
      assert.equal((await G(a.g)).status, "active");
      assert.deepEqual(await live(a.g), a.stay, "после отмены в группе больше 12 живых привычек или не те");
      const kept = await H(a.ids[0]);
      assert.deepEqual([kept.status, kept.group_id ?? null, Number(kept.own_days), Number(kept.own_remind), kept.days, kept.times, kept.pauses], ["active", null, 1, 1, "1234567", "[]", []]);

      // Привычка из «Завершённых»: оба пути оставляют в группе 12.
      const b = await grown("Вечер", { finish: true }, { reopen: true });
      const again = await call("POST", `/api/habit-groups/${b.g}`, { status: "active" });
      assert.deepEqual([again.status, again.json.ungrouped], [200, [{ id: b.ids[0], title: "В0", text: NOTE("В0", "Вечер") }]]);
      assert.deepEqual(await live(b.g), b.stay);
      assert.deepEqual([(await H(b.ids[0])).group_id ?? null, (await H(b.ids[0])).finished_at ?? null], [null, null]);
      await pipeline.undo(u, again.json.undo);
      await pipeline.undo(u, b.removed);
      assert.equal((await G(b.g)).status, "active");
      assert.deepEqual(await live(b.g), b.stay, "после отмены в группе больше 12 живых привычек");

      // Состав не вырос — «Вернуть» возвращает всех, оговорки нет.
      const c = (await post("/api/habit-groups", { title: "Зал" })).id as number;
      const one = (await post("/api/habits", { title: "Жим", group_id: c })).id as number;
      await post(`/api/habit-groups/${c}`, { status: "deleted" });
      const plain = await call("POST", `/api/habit-groups/${c}`, { status: "active" });
      assert.deepEqual([plain.status, plain.json.members, plain.json.ungrouped], [200, [one], undefined]);
    } finally {
      await x.close();
      await store.close();
    }
  });

  test(`${kind}: журнал членства — только членство: отмена удаления группы не завершает привычку, которую вернули из «Завершённых», не возвращает старое название, срок и ×N и не вынимает из корзины`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, post, H, G, today } = x;
    try {
      const g = (await post("/api/habit-groups", { title: "Утро", days: "135", remind: "together", time: "07:30" })).id as number;
      const ids: number[] = [];
      for (let i = 0; i < GROUP_MAX_HABITS; i++) ids.push((await post("/api/habits", { title: `П${i}`, group_id: g })).id);
      const live = async () => (await store.groupHabits(g)).filter((h) => !habitFinished(h, today)).map((h) => h.id);
      // Одну завершили, место заняла новая, группу удалили, завершённую вернули.
      await post(`/api/habits/${ids[0]}`, { finish: true });
      const extra = (await post("/api/habits", { title: "Новая", group_id: g })).id as number;
      const removed = (await post(`/api/habit-groups/${g}`, { status: "deleted" })).undo as number;
      const re = await post(`/api/habits/${ids[0]}`, { reopen: true });
      assert.deepEqual([re.status, re.group_id ?? null, re.finished_at ?? null, re.end_date ?? null], ["active", null, null, null]);
      // В другом месте, уже после удаления группы: переименовали, поставили срок и ×3, убрали в корзину.
      await post(`/api/habits/${ids[1]}`, { title: "Вода 2 л" });
      await post(`/api/habits/${ids[2]}`, { end_date: addDays(today, 30), per_day: 3 });

      // В журнале удаления у привычек — только членство.
      const rows = (await store.actionsOf(removed)).filter((a) => a.tbl === "habits").map((a) => JSON.parse(a.before_json!));
      assert.equal(rows.length, 13);
      for (const r of rows) assert.deepEqual(Object.keys(r).sort(), ["group_id", "group_pos", "if_group", "if_own", "own_days", "own_remind", "was_live"], "в журнале членства лишние поля");

      const said = await pipeline.undo(u, removed);
      // Возвращённая из «Завершённых» — живая, как человек оставил; места ей не хватило — без группы, и об этом сказано.
      const h0 = await H(ids[0]);
      assert.deepEqual([h0.status, h0.finished_at ?? null, h0.end_date ?? null], ["active", null, null], "отмена удаления группы снова завершила возвращённую привычку");
      assert.equal(habitFinished(h0, today), false);
      assert.equal(said, `${PERSONAS.strict.undone}\n«П0» — без группы: в группе „Утро“ уже 12 привычек.`);
      assert.deepEqual([h0.group_id ?? null, Number(h0.own_days), Number(h0.own_remind)], [null, 1, 1]);
      assert.equal((await G(g)).status, "active");
      // Остальные вернулись в группу; сделанное с ними в другом месте цело.
      const h1 = await H(ids[1]);
      assert.deepEqual([h1.title, Number(h1.group_id)], ["Вода 2 л", g], "отмена удаления группы вернула старое название");
      const h2 = await H(ids[2]);
      assert.deepEqual([h2.end_date, Number(h2.per_day), Number(h2.group_id)], [addDays(today, 30), 3, g], "отмена удаления группы сняла срок или ×N");
      assert.deepEqual(await live(), [...ids.slice(1), extra], "в группе не те живые привычки");

      // Симметрично: после удаления группы привычку убрали в корзину (и переименовали) — отмена её не воскрешает.
      const g2 = (await post("/api/habit-groups", { title: "Вечер" })).id as number;
      const t1 = (await post("/api/habits", { title: "Чтение", group_id: g2 })).id as number;
      const t2 = (await post("/api/habits", { title: "Дневник", group_id: g2 })).id as number;
      const removed2 = (await post(`/api/habit-groups/${g2}`, { status: "deleted" })).undo as number;
      await post(`/api/habits/${t1}`, { status: "stopped" });
      await post(`/api/habits/${t2}`, { title: "В корзине", status: "stopped" });
      assert.equal(await pipeline.undo(u, removed2), PERSONAS.strict.undone);
      const h3 = await H(t1), h4 = await H(t2);
      assert.deepEqual([(await G(g2)).status, h3.status, Number(h3.group_id)], ["active", "stopped", g2], "отмена удаления группы вынула привычку из корзины");
      assert.deepEqual([h4.status, h4.title, Number(h4.group_id)], ["stopped", "В корзине", g2]);
    } finally {
      await x.close();
      await store.close();
    }
  });

  test(`${kind}: журнал членства — положили, вынули, вернули группу из корзины: отмена возвращает состав, а название, завершение и статус, изменённые с тех пор, не трогает`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, post, habit, H, member, today } = x;
    try {
      const g = (await post("/api/habit-groups", { title: "Утро", days: "135" })).id as number;
      const KEYS = ["group_id", "group_pos", "if_group", "if_own", "own_days", "own_remind", "was_live"];
      const logged = async (msg: number) => (await store.actionsOf(msg)).filter((a) => a.tbl === "habits").map((a) => Object.keys(JSON.parse(a.before_json!)).sort());

      // Положили → завершили в другом месте → отмена «положить»: без группы, но всё ещё завершена, название новое.
      const a = await habit("Вода");
      const joined = (await post(`/api/habits/${a}`, { group_id: g })).undo as number;
      assert.deepEqual(await logged(joined), [KEYS]);
      await post(`/api/habits/${a}`, { title: "Вода утром" });
      await post(`/api/habits/${a}`, { finish: true });
      await pipeline.undo(u, joined);
      assert.deepEqual([(await H(a)).group_id ?? null, (await H(a)).title, Boolean((await H(a)).finished_at)], [null, "Вода утром", true]);

      // Вынули → убрали в корзину в другом месте → отмена «вынуть»: снова в группе, но из корзины не вынута.
      const b = await habit("Зарядка", { days: "135" });
      await post(`/api/habits/${b}`, { group_id: g });
      const left = (await post(`/api/habits/${b}`, { group_id: null })).undo as number;
      assert.deepEqual(await logged(left), [[...KEYS, "days", "every", "every_from", "quiet", "times"].sort()]);
      await post(`/api/habits/${b}`, { title: "Зарядка 10 мин", status: "stopped" });
      await pipeline.undo(u, left);
      assert.deepEqual([(await H(b)).status, (await H(b)).title, Number((await H(b)).group_id), Number((await H(b)).own_days)], ["stopped", "Зарядка 10 мин", g, 0]);

      // «Вернуть» группу из корзины → привычку переименовали и завершили → отмена «Вернуть»: группа в корзине, привычка как оставили.
      const c = await habit("План дня");
      await post(`/api/habits/${c}`, { group_id: g });
      await post(`/api/habit-groups/${g}`, { status: "deleted" });
      const restored = (await post(`/api/habit-groups/${g}`, { status: "active" })).undo as number;
      assert.deepEqual(await logged(restored), [KEYS, KEYS]);
      await post(`/api/habits/${c}`, { title: "План на день" });
      await post(`/api/habits/${c}`, { finish: true });
      await pipeline.undo(u, restored);
      assert.deepEqual([(await H(c)).group_id ?? null, (await H(c)).title, Boolean((await H(c)).finished_at), (await H(c)).status], [null, "План на день", true, "active"]);
      assert.deepEqual(await member(c), [null, 1, 1, false]);
      void today;
    } finally {
      await x.close();
      await store.close();
    }
  });

  test(`${kind}: отмена «вынуть» не затирает и не делает недействующими дни и время, которые привычке с тех пор поставили в другом месте; не меняли — возвращает свои прежние`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, post, habit, H } = x;
    try {
      const g = (await post("/api/habit-groups", { title: "Утро", days: "135", remind: "together", time: "07:30" })).id as number;
      // «Как у группы»: свои дни 1234567 и время пусто лежат в столбцах; «вынуть» записывает действующие 135 и 07:30.
      const a = await habit("Вода"), b = await habit("Зарядка"), c = await habit("План");
      for (const id of [a, b, c]) await post(`/api/habits/${id}`, { group_id: g, own_days: false, own_remind: false });
      const out = async (id: number) => (await post(`/api/habits/${id}`, { group_id: null })).undo as number;
      const own = async (id: number) => {
        const h = await H(id);
        return [h.group_id ?? null, Number(h.own_days), Number(h.own_remind), h.own!.days, h.own!.times];
      };

      // Ничего не меняли — отмена возвращает и группу, и свои прежние значения в столбцах.
      const ua = await out(a);
      assert.deepEqual(await own(a), [null, 1, 1, "135", '["07:30"]']);
      await pipeline.undo(u, ua);
      assert.deepEqual(await own(a), [g, 0, 0, "1234567", "[]"]);

      // Сменили дни в другом месте — отмена возвращает группу и место, новые дни целы и действуют («Свои»); время (не меняли) —
      // снова «как у группы», в столбцах прежнее.
      const ub = await out(b);
      await post(`/api/habits/${b}`, { days: "246" });
      await pipeline.undo(u, ub);
      assert.deepEqual(await own(b), [g, 1, 0, "246", "[]"], "отмена «вынуть» затёрла дни, поставленные позже, или сделала их недействующими");
      assert.deepEqual([(await H(b)).days, (await H(b)).times], ["246", '["07:30"]']);

      // Сменили время в другом месте — новое время цело и действует; дни (не меняли) — снова «как у группы».
      const uc = await out(c);
      await post(`/api/habits/${c}`, { times: ["21:00"] });
      await pipeline.undo(u, uc);
      assert.deepEqual(await own(c), [g, 0, 1, "1234567", '["21:00"]'], "отмена «вынуть» затёрла время, поставленное позже, или сделала его недействующим");
      assert.deepEqual([(await H(c)).days, (await H(c)).times], ["135", '["21:00"]']);
    } finally {
      await x.close();
      await store.close();
    }
  });

  test(`${kind}: старая «Отменить» удаления группы, а группу с тех пор вернули из корзины и привычку вынули: состав не трогается`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, post, habit, H, G } = x;
    try {
      const g = (await post("/api/habit-groups", { title: "Утро" })).id as number;
      const a = await habit("Вода"), b = await habit("Зарядка");
      for (const id of [a, b]) await post(`/api/habits/${id}`, { group_id: g });
      const removed = (await post(`/api/habit-groups/${g}`, { status: "deleted" })).undo as number;
      await post(`/api/habit-groups/${g}`, { status: "active" });
      await post(`/api/habits/${a}`, { group_id: null });
      await pipeline.undo(u, removed);
      assert.deepEqual([(await G(g)).status, (await H(a)).group_id ?? null, Number((await H(b)).group_id)], ["active", null, g], "старая отмена вернула в группу привычку, которую вынули позже");
    } finally {
      await x.close();
      await store.close();
    }
  });

  test(`${kind}: отмена создания группы и отмена «Вернуть», а в группу с тех пор положили привычку в другом месте: она без группы, со своими днями, и в составе корзины`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, call, post, habit, H, G, today } = x;
    try {
      const state = async (id: number) => {
        const h = await H(id);
        return [h.group_id ?? null, Number(h.own_days), Number(h.own_remind), h.days, h.times, h.pauses];
      };
      // Создали группу (с привычкой a), позже в другом месте положили b «как у группы» и поставили паузу; отменили создание.
      const a = await habit("Вода"), b = await habit("Зарядка");
      const made = await post("/api/habit-groups", { title: "Утро", days: "135", remind: "together", time: "07:30", habits: [a] });
      const g = made.id as number;
      await post(`/api/habits/${b}`, { group_id: g, own_days: false, own_remind: false });
      await post(`/api/habit-groups/${g}`, { pause: { until: null } });
      assert.equal(await pipeline.undo(u, made.undo), PERSONAS.strict.undone);
      assert.equal((await G(g)).status, "deleted");
      assert.deepEqual(await state(b), [null, 1, 1, "1234567", "[]", []], "привычка осталась с номером удалённой группы");
      assert.deepEqual(await state(a), [null, 1, 1, "1234567", "[]", []]);
      const list = (await call("GET", "/api/habits")).json;
      assert.deepEqual(list.habits.map((h: J) => h.group_id ?? null), [null, null]);
      // Корзина помнит её в составе; «Вернуть» возвращает в группу с прежним правилом.
      assert.deepEqual(JSON.parse((await G(g)).members!).map((m: J) => [m.id, m.own_days, m.own_remind, m.live]), [[b, 0, 0, 1]]);
      assert.deepEqual((await call("GET", "/api/trash")).json.habit_groups.map((t: J) => [t.id, t.habits]), [[g, 1]]);
      const restored = await post(`/api/habit-groups/${g}`, { status: "active", pause: false });
      assert.deepEqual(restored.members, [b]);
      assert.deepEqual((await state(b)).slice(0, 4), [g, 0, 0, "135"]);

      // Отмена «Вернуть»: c положили уже после возврата — тоже без группы и в составе (вместе с b).
      const c = await habit("План");
      await post(`/api/habits/${c}`, { group_id: g });
      assert.equal(await pipeline.undo(u, restored.undo), PERSONAS.strict.undone);
      assert.equal((await G(g)).status, "deleted");
      assert.deepEqual([(await H(b)).group_id ?? null, (await H(c)).group_id ?? null, Number((await H(c)).own_days)], [null, null, 1]);
      assert.deepEqual(JSON.parse((await G(g)).members!).map((m: J) => m.id).sort(), [b, c].sort());
      assert.deepEqual((await post(`/api/habit-groups/${g}`, { status: "active" })).members, [b, c]);
      void today;
    } finally {
      await x.close();
      await store.close();
    }
  });
}
