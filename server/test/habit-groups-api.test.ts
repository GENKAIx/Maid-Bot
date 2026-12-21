import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { exportJson } from "../src/backup.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { featureOfApi } from "../src/feature-list.ts";
import { isoWeekday } from "../src/habits.ts";
import { Pipeline, TRASH_DAYS } from "../src/pipeline.ts";
import { addDays, dayKey } from "../src/time.ts";

// Группы привычек, ручки (шаг 60): POST /api/habit-groups, /:id (поля, пауза, удаление, «Вернуть», if_status), /order, /:id/order;
// членство через POST /api/habits/:id и POST /api/habits; GET /api/habits (groups, cells) и GET /api/today (habit_groups);
// корзина; отмена каждой правки; версия sync; копия данных и удаление аккаунта.

const TZ = "Europe/Moscow";
const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function api(store: Store) {
  const u0 = await store.ensureUser("100", "Тест", TZ);
  await store.updateUser(u0.id, { login: "owner", password_hash: await hashPassword("secret-pass-1") });
  const pipeline = new Pipeline(store, async () => "{}");
  const server = createApi({ store, pipeline }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let token = "";
  const call = async (method: "GET" | "POST", path: string, body?: unknown) => {
    const r = await fetch(base + path, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, json: (await r.json()) as J, sync: r.headers.get("X-Maid-Sync") };
  };
  token = (await call("POST", "/api/login", { login: "owner", password: "secret-pass-1", label: "test" })).json.token;
  const u = (await store.user(u0.id))!;
  const today = dayKey(new Date(), TZ);
  const habit = (title: string, extra: J = {}) =>
    store.addHabit({ user_id: u.id, title, days: "1234567", times: "[]", start_date: addDays(today, -10), end_date: null, message_id: null, ...extra });
  const groups = async () => (await call("GET", "/api/today")).json.habit_groups as J[];
  return { u, pipeline, call, today, habit, groups, close: () => new Promise<void>((ok) => server.close(() => ok())) };
}
/** Дни недели без сегодняшнего («не её день»). */
const notToday = (today: string) => "1234567".replace(String(isoWeekday(today)), "");

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: POST /api/habit-groups — значения по умолчанию, проверка полей, сразу с привычками, предел 20, отмена`, async () => {
    const store = await open();
    const { u, pipeline, call, habit, groups, close } = await api(store);
    try {
      const made = await call("POST", "/api/habit-groups", { title: "  Утро  " });
      assert.equal(made.status, 200);
      const g = made.json;
      assert.deepEqual(
        [g.title, g.color, g.show, g.remind, g.time, g.win_from, g.win_to, g.late, g.days, g.need, g.streak_on, g.paused, g.status, g.pos],
        ["Утро", 0, "row", "each", "", "", "", true, "1234567", 0, true, false, "active", 0],
      );
      assert.deepEqual([g.members, g.due, g.total, typeof g.undo], [[], false, 0, "number"]);
      // Неверные поля — 400, ничего не заведено.
      for (const bad of [
        { title: "" }, { title: "я".repeat(41) }, { title: "А", color: 6 }, { title: "А", color: -1 }, { title: "А", need: 13 }, { title: "А", need: -1 },
        { title: "А", win_from: "09:00", win_to: "08:00" }, { title: "А", win_from: "09:00", win_to: "09:00" }, { title: "А", win_from: "09:00" },
        { title: "А", time: "25:00" }, { title: "А", days: "18" }, { title: "А", remind: "loud" }, { title: "А", show: "big" }, {},
      ]) assert.equal((await call("POST", "/api/habit-groups", bad)).status, 400, JSON.stringify(bad));
      assert.equal((await groups()).length, 1);
      // Все поля сразу и привычки: порядок — как в теле; чужая или несуществующая привычка — 404, группа не заводится.
      const a = await habit("Вода"), b = await habit("Зарядка", { days: "135" });
      const full = await call("POST", "/api/habit-groups", {
        title: "Зал", color: 5, show: "open", remind: "together", time: "07:30", win_from: "07:00", win_to: "09:00", late: false, days: "135", need: 1, streak_on: false, habits: [b, a],
      });
      assert.equal(full.status, 200);
      assert.deepEqual(
        [full.json.color, full.json.show, full.json.remind, full.json.time, full.json.win_from, full.json.win_to, full.json.late, full.json.days, full.json.need, full.json.streak_on, full.json.pos],
        [5, "open", "together", "07:30", "07:00", "09:00", false, "135", 1, false, 1],
      );
      assert.deepEqual(full.json.members, [b, a]);
      // «Зарядка» шла по тем же дням и без своего времени — «как у группы»; «Вода» каждый день — дни свои.
      assert.deepEqual([(await store.habit(b))!.own_days, (await store.habit(b))!.own_remind, (await store.habit(a))!.own_days, (await store.habit(a))!.own_remind], [0, 0, 1, 0]);
      assert.equal((await call("POST", "/api/habit-groups", { title: "Чужое", habits: [99999] })).status, 404);
      assert.equal((await call("POST", "/api/habit-groups", { title: "Дубль", habits: [a, a] })).status, 400);
      assert.equal((await groups()).length, 2);
      // Отмена создания: привычки снова без группы, группы в живых нет.
      await pipeline.undo(u, full.json.undo);
      assert.deepEqual((await groups()).map((x) => x.id), [g.id]);
      assert.deepEqual([(await store.habit(a))!.group_id ?? null, (await store.habit(b))!.group_id ?? null], [null, null]);
      assert.equal((await store.habit(b))!.days, "135");
      // Предел: 20 живых групп, 21-я — 409 с текстом.
      for (let i = 1; i < 20; i++) assert.equal((await call("POST", "/api/habit-groups", { title: `Г${i}` })).status, 200);
      const over = await call("POST", "/api/habit-groups", { title: "Лишняя" });
      assert.equal(over.status, 409);
      assert.match(over.json.error, /Групп уже 20/);
      assert.equal((await store.habitGroups(u.id)).length, 20);
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: POST /api/habit-groups/:id — правка полей, пустая правка, чужая и стёртая — 404, версия sync, отмена`, async () => {
    const store = await open();
    const { u, pipeline, call, today, habit, close } = await api(store);
    try {
      const g = (await call("POST", "/api/habit-groups", { title: "Утро" })).json;
      const before = (await call("GET", "/api/sync")).json;
      const ed = await call("POST", `/api/habit-groups/${g.id}`, { title: "Утро 2", color: 3, remind: "together", time: "08:00", win_from: "07:00", win_to: "10:00", need: 2, late: false, streak_on: false, show: "open", days: "12345" });
      assert.equal(ed.status, 200);
      assert.deepEqual(
        [ed.json.title, ed.json.color, ed.json.remind, ed.json.time, ed.json.win_from, ed.json.win_to, ed.json.need, ed.json.late, ed.json.streak_on, ed.json.show, ed.json.days, ed.json.status],
        ["Утро 2", 3, "together", "08:00", "07:00", "10:00", 2, false, false, "open", "12345", "active"],
      );
      assert.ok(ed.sync && ed.sync !== "0", "правка отдаёт новую версию данных");
      assert.notDeepEqual((await call("GET", "/api/sync")).json, before, "версия sync поменялась");
      // То же самое ещё раз — ничего не пишется, undo null.
      const same = await call("POST", `/api/habit-groups/${g.id}`, { title: "Утро 2", color: 3 });
      assert.deepEqual([same.status, same.json.undo], [200, null]);
      // Окно проверяется целиком: только конец раньше уже стоящего начала — 400.
      assert.equal((await call("POST", `/api/habit-groups/${g.id}`, { win_to: "06:00" })).status, 400);
      assert.equal((await call("POST", `/api/habit-groups/${g.id}`, { title: "я".repeat(41) })).status, 400);
      assert.equal((await call("POST", `/api/habit-groups/${g.id}`, {})).status, 400);
      // Окно снимается парой пустых строк.
      assert.deepEqual([(await call("POST", `/api/habit-groups/${g.id}`, { win_from: "", win_to: "" })).json.win_from], [""]);
      // Отмена правки возвращает прежние поля.
      await pipeline.undo(u, ed.json.undo);
      const back = (await store.habitGroup(g.id))!;
      assert.deepEqual([back.title, Number(back.color), back.remind, back.time, back.days, Number(back.need), Number(back.late), back.show], ["Утро", 0, "each", "", "1234567", 0, 1, "row"]);
      // Чужая группа и несуществующая — 404.
      const other = await store.ensureUser("200", "Другой", TZ);
      const foreign = await store.addHabitGroup({ user_id: other.id, title: "Чужая" });
      for (const path of [`/api/habit-groups/${foreign}`, "/api/habit-groups/99999"]) assert.equal((await call("POST", path, { title: "Х" })).status, 404);
      assert.equal((await store.habitGroup(foreign))!.title, "Чужая");
      // Чужую привычку в свою группу и свою привычку в чужую группу — 404.
      const mine = await habit("Вода");
      assert.equal((await call("POST", `/api/habits/${mine}`, { group_id: foreign })).status, 404);
      assert.equal((await store.habit(mine))!.group_id ?? null, null);
      void today;
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: пауза группы — до даты, «пока не верну», вернуть сейчас; отмена паузы и возврата`, async () => {
    const store = await open();
    const { u, pipeline, call, today, habit, groups, close } = await api(store);
    try {
      const a = await habit("Вода"), b = await habit("Зарядка");
      const g = (await call("POST", "/api/habit-groups", { title: "Утро", habits: [a, b] })).json;
      assert.deepEqual([g.due, g.total], [true, 2]);
      const till = addDays(today, 5);
      // День возврата — позже сегодняшнего.
      for (const until of [today, addDays(today, -1), "завтра"]) assert.equal((await call("POST", `/api/habit-groups/${g.id}`, { pause: { until } })).status, 400);
      const p1 = await call("POST", `/api/habit-groups/${g.id}`, { pause: { until: till } });
      assert.deepEqual([p1.status, p1.json.paused, p1.json.paused_until, p1.json.due, p1.json.next], [200, true, till, false, till]);
      // Привычки группы сегодня не по расписанию: в списке дня их нет, в habits_later — с днём возврата (чьи они — members группы).
      let t = (await call("GET", "/api/today")).json;
      assert.deepEqual(t.habits.map((h: J) => h.id), []);
      assert.deepEqual(t.habits_later.map((h: J) => [h.id, h.next]), [[a, till], [b, till]]);
      assert.deepEqual(t.habit_groups[0].members, [a, b]);
      // Та же пауза ещё раз — ничего; «пока не верну» — новая запись.
      assert.equal((await call("POST", `/api/habit-groups/${g.id}`, { pause: { until: till } })).json.undo, null);
      const p2 = await call("POST", `/api/habit-groups/${g.id}`, { pause: { until: null } });
      assert.deepEqual([p2.json.paused, p2.json.paused_until, p2.json.next], [true, null, null]);
      assert.deepEqual((await store.habit(a))!.pauses, [[today, null]]);
      // Отмена «пока не верну» — снова до даты.
      await pipeline.undo(u, p2.json.undo);
      assert.deepEqual([(await groups())[0].paused_until, (await store.habit(a))!.pauses], [till, [[today, addDays(till, -1)]]]);
      // Вернуть сейчас: привычки снова в списке дня; повтор — ничего.
      const r = await call("POST", `/api/habit-groups/${g.id}`, { pause: false });
      assert.deepEqual([r.json.paused, r.json.due, r.json.total], [false, true, 2]);
      assert.equal((await call("POST", `/api/habit-groups/${g.id}`, { pause: false })).json.undo, null);
      t = (await call("GET", "/api/today")).json;
      assert.deepEqual(t.habits.map((h: J) => h.id), [a, b]);
      assert.deepEqual((await store.habit(a))!.pauses, []);
      // Отмена возврата — группа снова на паузе; отмена самой паузы — не на паузе.
      await pipeline.undo(u, r.json.undo);
      assert.equal((await groups())[0].paused, true);
      await pipeline.undo(u, p1.json.undo);
      assert.deepEqual([(await groups())[0].paused, (await store.habit(b))!.pauses], [false, []]);
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: удаление группы — привычки остаются со своими днями и временем; корзина, «Вернуть» (живые и свободные), отмена, purge`, async () => {
    const store = await open();
    const { u, pipeline, call, today, habit, close } = await api(store);
    try {
      const [a, b, c, d] = [await habit("Вода"), await habit("Зарядка", { days: "135", times: '["07:10"]' }), await habit("Витамины"), await habit("План дня")];
      const g = (await call("POST", "/api/habit-groups", { title: "Утро", color: 2, days: "12345", need: 3, remind: "together", time: "07:30" })).json;
      for (const id of [a, b, c, d]) assert.equal((await call("POST", `/api/habits/${id}`, { group_id: g.id, ...(id === a ? { own_days: false } : {}) })).status, 200);
      assert.equal((await call("POST", `/api/habit-groups/${g.id}/order`, { ids: [d, c, b, a] })).status, 200);
      // «Вода» — как у группы (будни, письмо группы), её свои дни (каждый день) лежат в базе.
      let h = (await store.habit(a))!;
      assert.deepEqual([h.days, h.own!.days, h.own_days, h.own_remind, h.in_letter], ["12345", "1234567", 0, 0, true]);

      // Удаление вместе с другими полями — 400.
      assert.equal((await call("POST", `/api/habit-groups/${g.id}`, { status: "deleted", title: "Х" })).status, 400);
      const del = await call("POST", `/api/habit-groups/${g.id}`, { status: "deleted" });
      assert.deepEqual([del.status, del.json.status, del.json.id, del.json.title, del.json.habits], [200, "deleted", g.id, "Утро", 4]);
      assert.ok(del.json.deleted_at);
      // Привычки остались, без группы, со своими днями и временем.
      h = (await store.habit(a))!;
      assert.deepEqual([h.status, h.group_id ?? null, h.days, h.own_days, h.own_remind, h.in_letter], ["active", null, "1234567", 1, 1, false]);
      assert.deepEqual([(await store.habit(b))!.days, (await store.habit(b))!.times], ["135", '["07:10"]']);
      let trash = (await call("GET", "/api/trash")).json;
      assert.deepEqual(trash.habit_groups, [{ id: g.id, title: "Утро", color: 2, habits: 4, deleted_at: del.json.deleted_at }]);
      assert.deepEqual((await call("GET", "/api/today")).json.habit_groups, []);
      assert.deepEqual((await call("GET", "/api/habits")).json.groups, []);
      // Повтор удаления — ничего; правка группы в корзине — 409, она не воскресает; устаревшая копия (if_status active) — 409.
      assert.equal((await call("POST", `/api/habit-groups/${g.id}`, { status: "deleted" })).json.undo, null);
      for (const body of [{ title: "Новое" }, { pause: { until: addDays(today, 3) } }, { title: "Новое", if_status: "active" }, { status: "active", if_status: "active" }]) {
        assert.equal((await call("POST", `/api/habit-groups/${g.id}`, body)).status, 409, JSON.stringify(body));
      }
      assert.equal((await call("POST", `/api/habit-groups/${g.id}/order`, { ids: [a] })).status, 404);
      assert.equal((await call("POST", `/api/habits/${a}`, { group_id: g.id })).status, 404);
      assert.deepEqual([(await store.habitGroup(g.id))!.status, (await store.habitGroup(g.id))!.title], ["deleted", "Утро"]);

      // Отмена удаления: состав, порядок, правила «как у группы» и настройки — как были.
      await pipeline.undo(u, del.json.undo);
      let live = (await call("GET", "/api/today")).json.habit_groups[0];
      assert.deepEqual([live.id, live.members, live.need, live.color, live.remind, live.time, live.days], [g.id, [d, c, b, a], 3, 2, "together", "07:30", "12345"]);
      h = (await store.habit(a))!;
      assert.deepEqual([h.days, h.own_days, h.own_remind, h.in_letter], ["12345", 0, 0, true]);
      assert.deepEqual((await call("GET", "/api/trash")).json.habit_groups, []);

      // Снова удалили; пока группа в корзине: «Витамины» ушли в другую группу, «План дня» стёрт навсегда, «Зарядку» удалили.
      const del2 = await call("POST", `/api/habit-groups/${g.id}`, { status: "deleted", if_status: "active" });
      assert.equal(del2.status, 200);
      const g2 = (await call("POST", "/api/habit-groups", { title: "Вечер", habits: [c] })).json;
      await call("POST", `/api/habits/${d}`, { status: "stopped" });
      await call("POST", "/api/trash/purge", { habits: [d] });
      await call("POST", `/api/habits/${b}`, { status: "stopped" });
      // «Вернуть»: устаревшая копия корзины (if_status deleted) подходит; вернулись только живые и свободные — «Зарядка» (в корзине,
      // но жива) и «Вода», в прежнем порядке; «Витамины» остались в «Вечере».
      const back = await call("POST", `/api/habit-groups/${g.id}`, { status: "active", if_status: "deleted" });
      assert.deepEqual([back.status, back.json.status, back.json.members, back.json.need, back.json.title], [200, "active", [a], 3, "Утро"]);
      assert.deepEqual([(await store.habit(b))!.group_id, (await store.habit(c))!.group_id, (await store.habit(d))!.group_id ?? null], [g.id, g2.id, null]);
      assert.deepEqual([(await store.habit(a))!.own_days, (await store.habit(a))!.days], [0, "12345"]);
      // «Зарядку» вернули из корзины — она снова в группе, после «Воды»? Нет: на своём прежнем месте — перед ней.
      await call("POST", `/api/habits/${b}`, { status: "active" });
      live = (await call("GET", "/api/today")).json.habit_groups.find((x: J) => x.id === g.id);
      assert.deepEqual(live.members, [b, a]);
      // Отмена «Вернуть» — группа снова в корзине с прежним составом в памяти, привычки без группы.
      await pipeline.undo(u, back.json.undo);
      assert.deepEqual([(await store.habitGroup(g.id))!.status, (await store.habit(a))!.group_id ?? null, (await store.habit(b))!.group_id ?? null], ["deleted", null, null]);
      trash = (await call("GET", "/api/trash")).json;
      assert.deepEqual(trash.habit_groups.map((x: J) => [x.id, x.habits]), [[g.id, 4]]);

      // «Удалить навсегда»: из корзины ушла, название стёрто, вернуть и править нельзя (404), отмена удаления её не возвращает.
      const purged = await call("POST", "/api/trash/purge", { habit_groups: [g.id, g2.id, 99999] });
      assert.deepEqual([purged.status, purged.json.habit_groups], [200, 1]);
      assert.deepEqual((await call("GET", "/api/trash")).json.habit_groups, []);
      assert.deepEqual([(await store.habitGroup(g.id))!.status, (await store.habitGroup(g.id))!.title, (await store.habitGroup(g.id))!.members ?? null], ["purged", "", null]);
      assert.equal((await call("POST", `/api/habit-groups/${g.id}`, { status: "active" })).status, 404);
      // Старая отмена удаления: группа стёрта — в неё никого не кладёт; «Витамины» с тех пор в «Вечере» — там и остаются.
      await pipeline.undo(u, del2.json.undo);
      assert.equal((await store.habitGroup(g.id))!.status, "purged");
      assert.deepEqual([(await store.habit(a))!.group_id ?? null, (await store.habit(b))!.group_id ?? null, (await store.habit(c))!.group_id], [null, null, g2.id]);
      assert.deepEqual([(await store.habit(a))!.own_days, (await store.habit(a))!.days], [1, "1234567"]);
      assert.equal((await store.habitGroup(g2.id))!.status, "active", "живую группу «Удалить навсегда» не трогает");
      // Давняя корзина (старше TRASH_DAYS) не показывается.
      const del3 = await call("POST", `/api/habit-groups/${g2.id}`, { status: "deleted" });
      assert.equal(del3.status, 200);
      await store.driver.run("UPDATE habit_groups SET deleted_at = ? WHERE id = ?", [new Date(Date.now() - (TRASH_DAYS + 1) * 86_400_000).toISOString(), g2.id]);
      assert.deepEqual((await call("GET", "/api/trash")).json.habit_groups, []);
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: порядок групп и порядок привычек в группе — чужие пропускаются, не названные следом, отмена`, async () => {
    const store = await open();
    const { u, pipeline, call, habit, groups, close } = await api(store);
    try {
      const ids: number[] = [];
      for (const t of ["А", "Б", "В"]) ids.push((await call("POST", "/api/habit-groups", { title: t })).json.id);
      const [g1, g2, g3] = ids;
      const other = await store.ensureUser("200", "Другой", TZ);
      const foreign = await store.addHabitGroup({ user_id: other.id, title: "Чужая" });
      const o = await call("POST", "/api/habit-groups/order", { ids: [g3, foreign, g1] });
      assert.deepEqual([o.status, o.json.ok, o.json.ordered, typeof o.json.undo], [200, true, 2, "number"]);
      assert.deepEqual((await groups()).map((g) => [g.id, g.pos]), [[g3, 0], [g1, 1], [g2, 2]]);
      assert.equal(Number((await store.habitGroup(foreign))!.pos), 0, "чужая группа на месте");
      // Тот же порядок — ничего не пишется; повторы и пустой список — 400.
      assert.equal((await call("POST", "/api/habit-groups/order", { ids: [g3, g1, g2] })).json.undo, null);
      assert.equal((await call("POST", "/api/habit-groups/order", { ids: [g1, g1] })).status, 400);
      assert.equal((await call("POST", "/api/habit-groups/order", { ids: [] })).status, 400);
      await pipeline.undo(u, o.json.undo);
      assert.deepEqual((await groups()).map((g) => g.id), [g1, g2, g3]);

      // Привычки в группе.
      const [a, b, c] = [await habit("Вода"), await habit("Зарядка"), await habit("Витамины")];
      const stray = await habit("Без группы");
      for (const id of [a, b, c]) await call("POST", `/api/habits/${id}`, { group_id: g1 });
      const members = async (gid = g1) => (await groups()).find((g) => g.id === gid)!.members;
      assert.deepEqual(await members(), [a, b, c]);
      const ho = await call("POST", `/api/habit-groups/${g1}/order`, { ids: [c, stray, 99999, a] });
      assert.deepEqual([ho.status, ho.json.ordered], [200, 2]);
      assert.deepEqual(await members(), [c, a, b]);
      assert.equal((await store.habit(stray))!.group_pos ?? null, null);
      assert.equal((await call("POST", `/api/habit-groups/${g1}/order`, { ids: [c, a, b] })).json.undo, null);
      assert.equal((await call("POST", `/api/habit-groups/${foreign}/order`, { ids: [a] })).status, 404);
      assert.equal((await call("POST", `/api/habit-groups/${g1}/order`, { ids: [a, a] })).status, 400);
      // «Воду» с тех пор перенесли в другую группу: отмена порядка возвращает места остальным, её место в новой группе не трогает.
      await call("POST", `/api/habits/${a}`, { group_id: g2 });
      await pipeline.undo(u, ho.json.undo);
      assert.deepEqual([await members(), await members(g2)], [[b, c], [a]]);
      assert.deepEqual([(await store.habit(a))!.group_id, (await store.habit(a))!.group_pos], [g2, 0]);
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: членство через POST /api/habits/:id — положить, «Свои / Как у группы», перенести, вынуть, предел 12; отмена каждой правки`, async () => {
    const store = await open();
    const { u, pipeline, call, today, habit, groups, close } = await api(store);
    try {
      const g = (await call("POST", "/api/habit-groups", { title: "Зал", days: "135", remind: "off" })).json;
      const g2 = (await call("POST", "/api/habit-groups", { title: "Вечер", days: "1234567" })).json;
      const a = await habit("Бег", { days: "246", times: '["18:00"]' });
      // Положили: расписание не скачет — дни и время остаются своими (у группы другие дни, у привычки своё время).
      const j = await call("POST", `/api/habits/${a}`, { group_id: g.id });
      assert.deepEqual([j.status, j.json.group_id, j.json.group_pos, j.json.own_days, j.json.own_remind, j.json.days, j.json.times, j.json.quiet, j.json.in_letter],
        [200, g.id, 0, 1, 1, "246", '["18:00"]', 0, false]);
      assert.deepEqual(j.json.own, { days: "246", every: 1, every_from: null, times: '["18:00"]', quiet: 0 });
      // Повтор — ничего. own_* у привычки без группы и «как у группы» вместе со своими днями — 400.
      assert.equal((await call("POST", `/api/habits/${a}`, { group_id: g.id })).json.undo, null);
      const free = await habit("Вода");
      assert.equal((await call("POST", `/api/habits/${free}`, { own_days: false })).status, 400);
      assert.equal((await call("POST", `/api/habits/${a}`, { own_days: false, days: "12" })).status, 400);
      assert.equal((await call("POST", `/api/habits/${a}`, { own_remind: false, times: ["09:00"] })).status, 400);
      assert.equal((await call("POST", `/api/habits/${a}`, { group_id: null, own_days: false })).status, 400);
      // «Как у группы»: действуют дни группы и её «без напоминаний», свои значения лежат в own.
      const asG = await call("POST", `/api/habits/${a}`, { own_days: false, own_remind: false });
      assert.deepEqual([asG.json.days, asG.json.quiet, asG.json.own_days, asG.json.own_remind, asG.json.own.days, asG.json.own.times, asG.json.own.quiet], ["135", 1, 0, 0, "246", '["18:00"]', 0]);
      // Отмена — снова свои.
      await pipeline.undo(u, asG.json.undo);
      assert.deepEqual([(await store.habit(a))!.days, (await store.habit(a))!.own_days, (await store.habit(a))!.own_remind], ["246", 1, 1]);
      await call("POST", `/api/habits/${a}`, { own_days: false, own_remind: false });
      // «Свои» с теми же днями, что у группы: записываются привычке (а не «и так совпадает»).
      const mine = await call("POST", `/api/habits/${a}`, { own_days: true, days: "135" });
      assert.deepEqual([mine.json.own_days, mine.json.days, mine.json.own.days, mine.json.own_remind], [1, "135", "135", 0]);
      await pipeline.undo(u, mine.json.undo);
      assert.deepEqual([(await store.habit(a))!.own_days, (await store.habit(a))!.own!.days], [0, "246"]);
      // Правка дней без own_days у привычки «как у группы» делает дни своими (не пропадает молча).
      const silent = await call("POST", `/api/habits/${a}`, { days: "7" });
      assert.deepEqual([silent.json.own_days, silent.json.days], [1, "7"]);
      await pipeline.undo(u, silent.json.undo);
      assert.deepEqual([(await store.habit(a))!.own_days, (await store.habit(a))!.days, (await store.habit(a))!.own!.days], [0, "135", "246"]);

      // Перенос в другую группу: дни, взятые у прежней, записываются как свои (у новой другие) — расписание не скачет.
      const mv = await call("POST", `/api/habits/${a}`, { group_id: g2.id });
      assert.deepEqual([mv.json.group_id, mv.json.days, mv.json.own_days, mv.json.own.days], [g2.id, "135", 1, "135"]);
      assert.deepEqual((await groups()).map((x) => x.members), [[], [a]]);
      await pipeline.undo(u, mv.json.undo);
      assert.deepEqual([(await store.habit(a))!.group_id, (await store.habit(a))!.own_days, (await store.habit(a))!.own!.days], [g.id, 0, "246"]);
      // Вынуть: действующие дни и «без напоминаний» группы записываются ей как свои, оба правила — «свои».
      const out = await call("POST", `/api/habits/${a}`, { group_id: null });
      assert.deepEqual([out.json.group_id, out.json.group_pos, out.json.days, out.json.quiet, out.json.own_days, out.json.own_remind, out.json.own.days], [null, null, "135", 1, 1, 1, "135"]);
      assert.equal((await call("POST", `/api/habits/${a}`, { group_id: null })).json.undo, null);
      await pipeline.undo(u, out.json.undo);
      const back = (await store.habit(a))!;
      assert.deepEqual([back.group_id, back.own_days, back.own_remind, back.own!.days, back.own!.times, back.own!.quiet], [g.id, 0, 0, "246", '["18:00"]', 0]);
      // Положить и переименовать одним запросом — одна запись отмены на всё.
      const both = await call("POST", `/api/habits/${free}`, { group_id: g2.id, title: "Вода 2" });
      assert.deepEqual([both.json.group_id, both.json.title, both.json.own_days], [g2.id, "Вода 2", 0]);
      await pipeline.undo(u, both.json.undo);
      assert.deepEqual([(await store.habit(free))!.group_id ?? null, (await store.habit(free))!.title], [null, "Вода"]);

      // Предел: 12 привычек в группе, 13-я — 409 и остаётся где была.
      for (let i = 0; i < 12; i++) assert.equal((await call("POST", "/api/habits", { title: `П${i}`, group_id: g2.id })).status, 200);
      const full = await call("POST", `/api/habits/${free}`, { group_id: g2.id });
      assert.equal(full.status, 409);
      assert.match(full.json.error, /уже 12 привычек/);
      assert.equal((await call("POST", "/api/habits", { title: "Лишняя", group_id: g2.id })).status, 409);
      assert.equal((await store.habit(free))!.group_id ?? null, null);
      assert.equal((await store.activeHabits(u.id)).filter((h) => h.title === "Лишняя").length, 0);
      void today;
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: POST /api/habits с group_id — наследует оба правила; свои дни и время — свои; группа на паузе; отмена`, async () => {
    const store = await open();
    const { u, pipeline, call, today, groups, close } = await api(store);
    try {
      const g = (await call("POST", "/api/habit-groups", { title: "Зал", days: "135", remind: "together", time: "19:00" })).json;
      const n1 = await call("POST", "/api/habits", { title: "Жим", group_id: g.id });
      assert.deepEqual([n1.status, n1.json.group_id, n1.json.group_pos, n1.json.own_days, n1.json.own_remind, n1.json.days, n1.json.times, n1.json.in_letter],
        [200, g.id, 0, 0, 0, "135", '["19:00"]', true]);
      // Те же дни, что у группы, — «как у группы»; другие дни или своё время — «свои».
      const n2 = await call("POST", "/api/habits", { title: "Присед", group_id: g.id, days: "135" });
      const n3 = await call("POST", "/api/habits", { title: "Растяжка", group_id: g.id, days: "7", times: ["08:00"] });
      const n4 = await call("POST", "/api/habits", { title: "Бассейн", group_id: g.id, every: 3, own_remind: true });
      assert.deepEqual([n2.json.own_days, n2.json.own_remind, n2.json.group_pos], [0, 0, 1]);
      assert.deepEqual([n3.json.own_days, n3.json.own_remind, n3.json.days, n3.json.times, n3.json.in_letter, n3.json.group_pos], [1, 1, "7", '["08:00"]', false, 2]);
      assert.deepEqual([n4.json.own_days, n4.json.own_remind, n4.json.every, n4.json.in_letter], [1, 1, 3, false]);
      assert.deepEqual((await groups())[0].members, [n1.json.id, n2.json.id, n3.json.id, n4.json.id]);
      // own_* без группы — 400; чужая или удалённая группа — 404, привычка не заводится.
      assert.equal((await call("POST", "/api/habits", { title: "Х", own_days: false })).status, 400);
      assert.equal((await call("POST", "/api/habits", { title: "Х", group_id: 99999 })).status, 404);
      assert.equal((await store.activeHabits(u.id)).length, 4);
      // Отмена создания — привычки в группе нет.
      await pipeline.undo(u, n4.json.undo);
      assert.deepEqual((await groups())[0].members, [n1.json.id, n2.json.id, n3.json.id]);
      // Группа на паузе: новая привычка сразу на паузе.
      await call("POST", `/api/habit-groups/${g.id}`, { pause: { until: null } });
      const n5 = await call("POST", "/api/habits", { title: "Планка", group_id: g.id });
      assert.deepEqual(n5.json.pauses, [[today, null]]);
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: GET /api/today и GET /api/habits — группа со счётом, порог, удалённая и завершённая привычка выпадают из M и возвращаются`, async () => {
    const store = await open();
    const { u, call, today, habit, close } = await api(store);
    try {
      const [a, b, c, d] = [await habit("Вода"), await habit("Зарядка"), await habit("Витамины"), await habit("План дня")];
      const g = (await call("POST", "/api/habit-groups", { title: "Утро", need: 3, habits: [a, b, c, d] })).json;
      const view = async () => (await call("GET", "/api/today")).json.habit_groups[0] as J;
      await call("POST", `/api/habits/${a}/mark`, { status: "done" });
      await call("POST", `/api/habits/${b}/mark`, { status: "skipped" });
      let v = await view();
      assert.deepEqual([v.due, v.total, v.done, v.marked, v.need_today, v.closed, v.over, v.left, v.members], [true, 4, 1, 2, 3, false, false, [c, d], [a, b, c, d]]);
      // У привычек дня — группа и «в письме группы» (здесь «по отдельности» — нет).
      const t = (await call("GET", "/api/today")).json;
      assert.deepEqual(t.habits.map((h: J) => [h.id, h.group_id, h.in_letter]), [[a, g.id, false], [b, g.id, false], [c, g.id, false], [d, g.id, false]]);
      // «Одним письмом»: привычки «как у группы» — в письме.
      await call("POST", `/api/habit-groups/${g.id}`, { remind: "together", time: "07:30" });
      assert.deepEqual((await call("GET", "/api/today")).json.habits.map((h: J) => [h.in_letter, h.times]), Array(4).fill([true, ["07:30"]]));
      assert.equal((await view()).at, "07:30");

      // Удалили «План дня»: из 3; порог 3 — нужно min(3, 3). Завершили «Витамины»: из 2, нужно 2.
      await call("POST", `/api/habits/${d}`, { status: "stopped" });
      v = await view();
      assert.deepEqual([v.total, v.need_today, v.members, v.left], [3, 3, [a, b, c], [c]]);
      await call("POST", `/api/habits/${c}`, { finish: true });
      v = await view();
      assert.deepEqual([v.total, v.need_today, v.members, v.left, v.over, v.closed], [2, 2, [a, b], [], true, false]);
      // Вернули обе — снова в группе, на своих местах.
      await call("POST", `/api/habits/${d}`, { status: "active" });
      await call("POST", `/api/habits/${c}`, { reopen: true });
      v = await view();
      assert.deepEqual([v.total, v.need_today, v.members], [4, 3, [a, b, c, d]]);
      assert.deepEqual([(await store.habit(d))!.group_id, (await store.habit(c))!.group_id], [g.id, g.id]);
      // Добрали до порога — группа засчитана.
      await call("POST", `/api/habits/${c}/mark`, { status: "done" });
      await call("POST", `/api/habits/${d}/mark`, { status: "done" });
      v = await view();
      assert.deepEqual([v.done, v.closed, v.over, v.streak], [3, true, true, 1]);

      // Сетка: группа с клетками того же промежутка; прошлое — из записанных итогов, сегодня — живьём, без записи — rest.
      await store.addGroupDay({ user_id: u.id, group_id: g.id, day_key: addDays(today, -1), done: 4, total: 4, need: 3, counted: 1 });
      await store.addGroupDay({ user_id: u.id, group_id: g.id, day_key: addDays(today, -2), done: 1, total: 4, need: 3, counted: 0 });
      await store.addGroupDay({ user_id: u.id, group_id: g.id, day_key: addDays(today, -3), done: 0, total: 4, need: 3, counted: 0 });
      const grid = (await call("GET", `/api/habits?from=${addDays(today, -4)}&to=${addDays(today, 1)}`)).json;
      assert.equal(grid.groups.length, 1);
      assert.deepEqual([grid.groups[0].id, grid.groups[0].streak, grid.groups[0].members], [g.id, 2, [a, b, c, d]]);
      assert.deepEqual(grid.groups[0].cells, [
        { day: addDays(today, -4), state: "rest", done: 0, total: 0 },
        { day: addDays(today, -3), state: "none", done: 0, total: 4 },
        { day: addDays(today, -2), state: "part", done: 1, total: 4 },
        { day: addDays(today, -1), state: "done", done: 4, total: 4 },
        { day: today, state: "done", done: 3, total: 4 },
        { day: addDays(today, 1), state: "none", done: 0, total: 4 },
      ]);
      const row = grid.habits.find((h: J) => h.id === a);
      assert.deepEqual([row.group_id, row.group_pos, row.own_days, row.own_remind, row.in_letter, row.week], [g.id, 0, 0, 0, true, "1234567"]);
      assert.deepEqual(row.own, { days: "1234567", every: 1, every_from: null, times: "[]", quiet: 0 });
      // Месяц (без from/to): клетки — весь месяц.
      const month = (await call("GET", "/api/habits")).json;
      assert.equal(month.groups[0].cells.length, month.habits[0].days.length);
      assert.equal(month.groups[0].cells[0].day, `${today.slice(0, 7)}-01`);

      // Не её день: due false и next; её привычки — в habits_later.
      await call("POST", `/api/habit-groups/${g.id}`, { days: notToday(today) });
      const off = (await call("GET", "/api/today")).json;
      assert.deepEqual([off.habit_groups[0].due, off.habit_groups[0].next, off.habit_groups[0].over, off.habit_groups[0].closed], [false, addDays(today, 1), true, false]);
      assert.deepEqual(off.habits.map((h: J) => h.id), []);
      assert.deepEqual(off.habits_later.map((h: J) => h.id), [a, b, c, d]);
      const offGrid = (await call("GET", `/api/habits?from=${today}&to=${today}`)).json;
      assert.deepEqual(offGrid.groups[0].cells, [{ day: today, state: "rest", done: 0, total: 0 }]);

      // Для общего плюса виджет исключает участников даже у группы, у которой сегодня выходной.
      const walk = await habit("Прогулка", { days: notToday(today) });
      const swim = await habit("Плавание", { days: notToday(today) });
      const ungroupedLater = async () => {
        const view = (await call("GET", "/api/today")).json;
        const members = new Set(view.habit_groups.flatMap((group: J) => group.members));
        return view.habits_later.map((h: J) => h.id).filter((id: number) => !members.has(id));
      };
      assert.deepEqual(await ungroupedLater(), [walk, swim]);
      await call("POST", `/api/habits/${walk}`, { finish: true });
      assert.deepEqual(await ungroupedLater(), [swim]);
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: без групп /api/today и /api/habits — как раньше, плюс пустые поля групп`, async () => {
    const store = await open();
    const { call, today, habit, close } = await api(store);
    try {
      const a = await habit("Вода"), later = await habit("Бег", { days: notToday(today) });
      const t = (await call("GET", "/api/today")).json;
      assert.deepEqual(t.habit_groups, []);
      // Поля привычки дня — прежние и два новых пустых.
      assert.deepEqual(Object.keys(t.habits[0]).sort(), [
        "at_day", "at_time", "count", "course", "done", "end", "group_id", "id", "in_letter", "need", "planned", "quiet", "start", "status", "streak", "times", "title", "yesterday",
      ]);
      assert.deepEqual([t.habits.length, t.habits[0].id, t.habits[0].group_id, t.habits[0].in_letter, t.habits[0].times, t.habits[0].status], [1, a, null, false, [], null]);
      assert.deepEqual(t.habits_later, [{ id: later, title: "Бег", times: [], next: addDays(today, 1) }]);
      const day = (await call("GET", `/api/day?day=${today}`)).json;
      if (day.habits) assert.deepEqual(day.habits.map((h: J) => [h.id, h.group_id, h.in_letter]), [[a, null, false]]);
      const grid = (await call("GET", "/api/habits")).json;
      assert.deepEqual(Object.keys(grid).sort(), ["ask", "finished", "group_icons", "groups", "habits", "month", "today"]);
      assert.equal(grid.group_icons, true);
      assert.deepEqual(grid.groups, []);
      const row = grid.habits.find((h: J) => h.id === a);
      assert.deepEqual([row.group_id ?? null, row.group_pos ?? null, row.own_days, row.own_remind, row.in_letter, row.week, row.times, row.pauses], [null, null, 1, 1, false, "1234567", [], []]);
      assert.deepEqual(row.own, { days: "1234567", every: 1, every_from: null, times: "[]", quiet: 0 });
      // Создание и правка привычки без групп — как были: правила «свои».
      const made = (await call("POST", "/api/habits", { title: "Чтение", days: "135", times: ["21:00"] })).json;
      assert.deepEqual([made.days, made.times, made.group_id ?? null, made.own_days, made.own_remind], ["135", '["21:00"]', null, 1, 1]);
      const ed = (await call("POST", `/api/habits/${made.id}`, { days: "24", quiet: true })).json;
      assert.deepEqual([ed.days, ed.quiet, ed.own_days, ed.own_remind, ed.group_id ?? null], ["24", 1, 1, 1, null]);
      assert.deepEqual((await call("GET", "/api/trash")).json.habit_groups, []);
    } finally {
      await close();
      await store.close();
    }
  });

  test(`${kind}: копия данных и удаление аккаунта — живые группы в копии (удалённые — нет), привычки как в базе; аккаунт уносит всё`, async () => {
    const store = await open();
    const { u, call, today, habit, close } = await api(store);
    try {
      const a = await habit("Вода", { days: "246", times: '["09:00"]' });
      const g = (await call("POST", "/api/habit-groups", { title: "Утро", days: "135", remind: "off" })).json;
      const gone = (await call("POST", "/api/habit-groups", { title: "Удалённая" })).json;
      await call("POST", `/api/habits/${a}`, { group_id: g.id, own_days: false, own_remind: false });
      await call("POST", `/api/habit-groups/${g.id}`, { pause: { until: addDays(today, 3) } });
      await call("POST", `/api/habit-groups/${gone.id}`, { status: "deleted" });
      await store.addGroupDay({ user_id: u.id, group_id: g.id, day_key: addDays(today, -1), done: 1, total: 1, need: 1, counted: 1 });
      await store.addGroupDay({ user_id: u.id, group_id: gone.id, day_key: addDays(today, -1), done: 0, total: 1, need: 1, counted: 0 });
      const copy = (await exportJson(store, u.id)) as J;
      assert.deepEqual(copy.habit_groups.map((x: J) => [x.id, x.title, x.days, x.remind, x.status, "members" in x]), [[g.id, "Утро", "135", "off", "active", false]]);
      // Привычка — как в базе: свои дни и время, а не значения группы; правила — флагами; без дописанного (own, pauses, in_letter).
      const h = copy.habits.find((x: J) => x.id === a);
      assert.deepEqual([h.days, h.times, Number(h.quiet), h.group_id, h.own_days, h.own_remind, "own" in h, "pauses" in h, "in_letter" in h], ["246", '["09:00"]', 0, g.id, 0, 0, false, false, false]);
      assert.deepEqual(copy.habit_pauses.map((p: J) => [Number(p.habit_id), Number(p.group_id), p.from_day, p.to_day]), [[a, g.id, today, addDays(today, 2)]]);
      assert.deepEqual(copy.habit_group_days.map((d: J) => Number(d.group_id)), [g.id]);
      // Копия по ручке — то же.
      const viaApi = (await call("GET", "/api/backup")).json;
      assert.deepEqual(viaApi.habit_groups.map((x: J) => x.id), [g.id]);

      // Удаление аккаунта: групп, пауз и итогов не остаётся.
      await store.deleteAccount(u.id);
      for (const tbl of ["habit_groups", "habit_pauses", "habit_group_days", "habits"]) {
        const rows = await store.driver.all<{ n: number }>(`SELECT COUNT(*) AS n FROM ${tbl} WHERE user_id = ?`, [u.id]);
        assert.equal(Number(rows[0].n), 0, tbl);
      }
    } finally {
      await close();
      await store.close();
    }
  });
}

test("счётчик фич: ручки групп привычек", () => {
  assert.equal(featureOfApi("POST", "/api/habit-groups"), "hgroup.add");
  assert.equal(featureOfApi("POST", "/api/habit-groups/12"), "hgroup.edit");
  assert.equal(featureOfApi("POST", "/api/habit-groups/order"), "hgroup.order");
  assert.equal(featureOfApi("POST", "/api/habit-groups/12/order"), "hgroup.habits");
  assert.equal(featureOfApi("POST", "/api/habits/12"), "habit.edit");
});
