import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { markFor, Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import { dueOn, isAutoMinus, isoWeekday, perDayOf, rawHabit, strayMinus } from "../src/habits.ts";
import { PERSONAS } from "../src/personas.ts";
import { Pipeline, UNDO_STALE } from "../src/pipeline.ts";
import { addDays, dayKey } from "../src/time.ts";

// Группы привычек (шаг 60), пятая перепроверка 09.12.2026: старая «Отменить» записи привычки (обычной правки — habitBefore — и
// правки состава — memberBefore) возвращает только то, что с тех пор никто не менял, и никогда не делает недействующим то, что
// человек поставил позже; вернуть нечего — ответ не «Убрала», а честная оговорка (каталог 01, «Одна запись — много копий»).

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
  /** Группа, оба флага, свои дни и время в столбцах, действующие дни и время. */
  const state = async (id: number) => {
    const h = await H(id);
    return [h.group_id ?? null, Number(h.own_days), Number(h.own_remind), h.own!.days, h.own!.times, h.days, h.times];
  };
  return { u, pipeline, call, post, today, habit, H, G, state, close: () => new Promise<void>((ok) => server.close(() => ok())) };
}

const UNDONE = PERSONAS.strict.undone;

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: отмена «вынуть» и удаления группы — дни и время, поставленные позже, остаются действующими («Свои»); группа и место возвращаются`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, post, habit, state } = x;
    try {
      const g = (await post("/api/habit-groups", { title: "Утро", days: "135", remind: "together", time: "07:30" })).id as number;
      // «Вынуть» → в другом месте дни 246 и время 21:00 → старая отмена: снова в группе, 246 и 21:00 действуют.
      const a = await habit("Вода");
      await post(`/api/habits/${a}`, { group_id: g, own_days: false, own_remind: false });
      const out = (await post(`/api/habits/${a}`, { group_id: null })).undo as number;
      await post(`/api/habits/${a}`, { days: "246", times: ["21:00"] });
      assert.equal(await pipeline.undo(u, out), UNDONE);
      assert.deepEqual(await state(a), [g, 1, 1, "246", '["21:00"]', "246", '["21:00"]'], "отмена «вынуть» сделала недействующими дни и время, поставленные позже");

      // Удалили группу → в другом месте дни 246 и время 21:00 → старая отмена удаления: снова в группе, 246 и 21:00 действуют.
      const b = await habit("Зарядка");
      await post(`/api/habits/${b}`, { group_id: g, own_days: false, own_remind: false });
      const removed = (await post(`/api/habit-groups/${g}`, { status: "deleted" })).undo as number;
      await post(`/api/habits/${b}`, { days: "246", times: ["21:00"] });
      assert.equal(await pipeline.undo(u, removed), UNDONE);
      assert.deepEqual(await state(b), [g, 1, 1, "246", '["21:00"]', "246", '["21:00"]'], "отмена удаления группы сделала недействующими дни и время, поставленные позже");
      // Остальные (их не трогали) — снова «как у группы».
      assert.deepEqual(await state(a), [g, 1, 1, "246", '["21:00"]', "246", '["21:00"]']);

      // Сменили только время — дни снова «как у группы», время своё.
      const c = await habit("План");
      await post(`/api/habits/${c}`, { group_id: g, own_days: false, own_remind: false });
      const removed2 = (await post(`/api/habit-groups/${g}`, { status: "deleted" })).undo as number;
      await post(`/api/habits/${c}`, { times: ["21:00"] });
      assert.equal(await pipeline.undo(u, removed2), UNDONE);
      assert.deepEqual(await state(c), [g, 0, 1, "1234567", '["21:00"]', "135", '["21:00"]']);
    } finally {
      await x.close();
      await store.close();
    }
  });

  test(`${kind}: отмена правки дней или времени, а привычку с тех пор положили в группу или её группу удалили — свои значения возвращаются; вернуть нечего — не «Убрала»`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, post, habit, state } = x;
    try {
      const g = (await post("/api/habit-groups", { title: "Утро", days: "135", remind: "together", time: "07:30" })).id as number;
      // (а) Без группы, время 08:00 → 09:00 (X) → положили в группу со своими значениями → отмена X: 08:00.
      const a = await habit("Вода", { times: '["08:00"]' });
      const timed = (await post(`/api/habits/${a}`, { times: ["09:00"] })).undo as number;
      await post(`/api/habits/${a}`, { group_id: g, own_days: true, own_remind: true });
      assert.equal(await pipeline.undo(u, timed), UNDONE);
      assert.deepEqual(await state(a), [g, 1, 1, "1234567", '["08:00"]', "1234567", '["08:00"]'], "отмена правки времени ничего не вернула");

      // (б) В группе со своими днями 12 → 67 (X) → группу удалили → отмена X: дни 12.
      const b = await habit("Зарядка", { days: "12" });
      await post(`/api/habits/${b}`, { group_id: g, own_days: true, own_remind: false });
      const dayed = (await post(`/api/habits/${b}`, { days: "67" })).undo as number;
      await post(`/api/habit-groups/${g}`, { status: "deleted" });
      assert.equal(await pipeline.undo(u, dayed), UNDONE);
      assert.deepEqual((await state(b)).slice(0, 4), [null, 1, 1, "12"], "отмена правки дней ничего не вернула");

      // (в) Время 08:00 → 09:00 (X) → положили в группу «как у группы» → отмена X: вернуть нечего (время сейчас группы).
      const g2 = (await post("/api/habit-groups", { title: "Вечер", days: "135", remind: "together", time: "21:00" })).id as number;
      const c = await habit("План", { times: '["08:00"]' });
      const timed2 = (await post(`/api/habits/${c}`, { times: ["09:00"] })).undo as number;
      await post(`/api/habits/${c}`, { group_id: g2, own_days: false, own_remind: false });
      const before = await state(c);
      assert.equal(await pipeline.undo(u, timed2), UNDO_STALE, "сказано «Убрала», хотя вернуть было нечего");
      assert.deepEqual(await state(c), before);
      // Действие разобрано: «Отменить» больше не выбирает это сообщение.
      assert.equal((await store.actionsOf(timed2)).length, 0);

      // (г) Дни 67 (X) → в другом месте 246 → отмена X: дни 246 целы, вернуть нечего.
      const d = await habit("Чтение", { days: "12" });
      const dayed2 = (await post(`/api/habits/${d}`, { days: "67" })).undo as number;
      await post(`/api/habits/${d}`, { days: "246" });
      assert.equal(await pipeline.undo(u, dayed2), UNDO_STALE);
      assert.equal((await state(d))[5], "246", "старая отмена затёрла дни, поставленные позже");
    } finally {
      await x.close();
      await store.close();
    }
  });

  test(`${kind}: отмена «вынуть» и переноса, когда прежней группы уже нет: строка не тронута (ни состав, ни расписание), ответ это говорит`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, post, habit, state, G } = x;
    try {
      const g1 = (await post("/api/habit-groups", { title: "Утро", days: "12", remind: "together", time: "10:00" })).id as number;
      const g2 = (await post("/api/habit-groups", { title: "Вечер", days: "246", remind: "together", time: "21:00" })).id as number;
      const NOTE = (t: string, g: string) => `«${t}» в группу „${g}“ вернуть не вышло: группы больше нет.`;

      // Вынули (записались действующие 12 / 10:00) → своё 135 / 07:30 → группу удалили → старая отмена «вынуть».
      const a = await habit("Вода");
      await post(`/api/habits/${a}`, { group_id: g1, own_days: false, own_remind: false });
      const out = (await post(`/api/habits/${a}`, { group_id: null })).undo as number;
      await post(`/api/habits/${a}`, { days: "135", times: ["07:30"] });
      const b = await habit("Зарядка");
      await post(`/api/habits/${b}`, { group_id: g1, own_days: false, own_remind: false });
      const moved = (await post(`/api/habits/${b}`, { group_id: g2, own_days: false, own_remind: false })).undo as number;
      await post(`/api/habit-groups/${g1}`, { status: "deleted" });
      const pa = await state(a), pb = await state(b);
      assert.equal(await pipeline.undo(u, out), NOTE("Вода", "Утро"));
      assert.deepEqual(await state(a), pa, "отмена молча поменяла расписание");
      assert.deepEqual(pa.slice(5), ["135", '["07:30"]']);

      // Перенос G1 → G2, G1 удалили → старая отмена переноса: привычка остаётся в живой G2, как была.
      assert.equal(await pipeline.undo(u, moved), NOTE("Зарядка", "Утро"));
      assert.deepEqual(await state(b), pb, "отмена вынула привычку из живой группы");
      assert.equal(pb[0], g2);

      // Группу вернули из корзины — та же «Отменить» срабатывает.
      await post(`/api/habit-groups/${g1}`, { status: "active" });
      assert.equal((await G(g1)).status, "active");
      assert.equal(await pipeline.undo(u, moved), UNDONE);
      assert.equal((await state(b))[0], g1);
    } finally {
      await x.close();
      await store.close();
    }
  });

  test(`${kind}: старая «Отменить» удаления группы, а группу с тех пор вернули, привычку вынули и группу удалили снова: состав и статус не трогаются`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, post, habit, H, G } = x;
    try {
      const g = (await post("/api/habit-groups", { title: "Утро" })).id as number;
      const a = await habit("Вода"), b = await habit("Зарядка");
      for (const id of [a, b]) await post(`/api/habits/${id}`, { group_id: g });
      const first = (await post(`/api/habit-groups/${g}`, { status: "deleted" })).undo as number;
      await post(`/api/habit-groups/${g}`, { status: "active" });
      await post(`/api/habits/${a}`, { group_id: null });
      const second = (await post(`/api/habit-groups/${g}`, { status: "deleted" })).undo as number;
      assert.equal(await pipeline.undo(u, first), UNDO_STALE, "старая отмена сказала «Убрала»");
      assert.deepEqual([(await G(g)).status, (await H(a)).group_id ?? null, (await H(b)).group_id ?? null], ["deleted", null, null],
        "старая отмена вернула группу или привычку, вынутую позже");
      // Своя (последняя) отмена — возвращает группу с тем составом, что был при втором удалении.
      assert.equal(await pipeline.undo(u, second), UNDONE);
      assert.deepEqual([(await G(g)).status, (await H(a)).group_id ?? null, Number((await H(b)).group_id)], ["active", null, g]);

      // То же со старой «Отменить» возврата из корзины: группу с тех пор удалили и вернули снова — не трогать.
      const g2 = (await post("/api/habit-groups", { title: "Вечер" })).id as number;
      const c = await habit("План");
      await post(`/api/habits/${c}`, { group_id: g2 });
      await post(`/api/habit-groups/${g2}`, { status: "deleted" });
      const back1 = (await post(`/api/habit-groups/${g2}`, { status: "active" })).undo as number;
      await post(`/api/habit-groups/${g2}`, { status: "deleted" });
      await post(`/api/habit-groups/${g2}`, { status: "active" });
      assert.equal(await pipeline.undo(u, back1), UNDO_STALE);
      assert.deepEqual([(await G(g2)).status, Number((await H(c)).group_id)], ["active", g2], "старая отмена «Вернуть» снова удалила группу");
    } finally {
      await x.close();
      await store.close();
    }
  });

  // Матрица: правка X → позже в другом месте правка L → старая «Отменить» X. Что поставила L, после отмены действует как
  // было (название, статус, завершение, действующие дни и время, группа); привычка не оказывается в удалённой группе; ответ
  // «Убрала» — тогда и только тогда, когда отмена что-то поменяла.
  test(`${kind}: матрица «правка → правка в другом месте → старая „Отменить“» — поставленное позже цело и действует, «Убрала» только когда что-то вернули`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, call, habit, H, G } = x;
    type Ctx = { h: number; g1: number; g2: number; g3: number };
    const ok = async (path: string, body: unknown) => {
      const r = await call("POST", path, body);
      return r.status === 200 ? r.json : null;
    };
    const inGroup = async (c: Ctx) => (await H(c.h)).group_id != null;
    const XS: Record<string, (c: Ctx) => Promise<J | null>> = {
      rename: (c) => ok(`/api/habits/${c.h}`, { title: "Новое" }),
      times: (c) => ok(`/api/habits/${c.h}`, { times: ["09:00"] }),
      days: (c) => ok(`/api/habits/${c.h}`, { days: "67" }),
      join: (c) => ok(`/api/habits/${c.h}`, { group_id: c.g2, own_days: false, own_remind: false }),
      joinOwn: (c) => ok(`/api/habits/${c.h}`, { group_id: c.g2, own_days: true, own_remind: true }),
      leave: async (c) => ((await inGroup(c)) ? ok(`/api/habits/${c.h}`, { group_id: null }) : null),
      deleteG1: async (c) => (Number((await H(c.h)).group_id) === c.g1 ? ok(`/api/habit-groups/${c.g1}`, { status: "deleted" }) : null),
      trash: (c) => ok(`/api/habits/${c.h}`, { status: "stopped" }),
      finish: (c) => ok(`/api/habits/${c.h}`, { finish: true }),
      // ×N (было ×2): сегодня две отметки из трёх (part); вниз — позавчерашняя 1/2 становится «сделано». Правка группы — название
      // и дни (у «как у группы» меняются действующие дни, минус полуночи вчера может уйти).
      perDay: (c) => ok(`/api/habits/${c.h}`, { per_day: 3 }),
      perDayDown: (c) => ok(`/api/habits/${c.h}`, { per_day: 1 }),
      editG1: async (c) => ((await G(c.g1)).status === "active" ? ok(`/api/habit-groups/${c.g1}`, { title: "Утро X", days: "246" }) : null),
    };
    const LS: Record<string, { run: (c: Ctx) => Promise<J | null>; holds: (c: Ctx) => Promise<boolean> }> = {
      rename: { run: (c) => ok(`/api/habits/${c.h}`, { title: "Позже" }), holds: async (c) => (await H(c.h)).title === "Позже" },
      days: { run: (c) => ok(`/api/habits/${c.h}`, { days: "246" }), holds: async (c) => (await H(c.h)).days === "246" },
      times: { run: (c) => ok(`/api/habits/${c.h}`, { times: ["22:00"] }), holds: async (c) => (await H(c.h)).times === '["22:00"]' },
      trash: { run: (c) => ok(`/api/habits/${c.h}`, { status: "stopped" }), holds: async (c) => (await H(c.h)).status === "stopped" },
      finish: { run: (c) => ok(`/api/habits/${c.h}`, { finish: true }), holds: async (c) => Boolean((await H(c.h)).finished_at) },
      join: {
        run: (c) => ok(`/api/habits/${c.h}`, { group_id: c.g3, own_days: false, own_remind: false }),
        holds: async (c) => Number((await H(c.h)).group_id) === c.g3 && (await H(c.h)).days === "7",
      },
      leave: { run: async (c) => ((await inGroup(c)) ? ok(`/api/habits/${c.h}`, { group_id: null }) : null), holds: async (c) => (await H(c.h)).group_id == null },
      deleteG1: {
        run: async (c) => ((await G(c.g1)).status === "active" ? ok(`/api/habit-groups/${c.g1}`, { status: "deleted" }) : null),
        holds: async (c) => (await G(c.g1)).status === "deleted" && Number((await H(c.h)).group_id ?? 0) !== c.g1,
      },
      restoreG1: {
        run: async (c) => ((await G(c.g1)).status === "deleted" ? ok(`/api/habit-groups/${c.g1}`, { status: "active" }) : null),
        holds: async (c) => (await G(c.g1)).status === "active",
      },
      perDay: { run: (c) => ok(`/api/habits/${c.h}`, { per_day: 4 }), holds: async (c) => Number((await H(c.h)).per_day) === 4 },
      // ×N вернули, как было до X (прошлые дни при этом не понижаются).
      perDayBack: { run: (c) => ok(`/api/habits/${c.h}`, { per_day: 2 }), holds: async (c) => Number((await H(c.h)).per_day) === 2 },
      // Сняли сегодняшнюю отметку целиком (−1, пока есть); сняли и поставили «пропуск» (новая строка дня); сняли позавчерашнюю;
      // отметили вчера (поверх минуса полуночи).
      unmark: { run: (c) => unmark(c.h, x.today), holds: async (c) => !(await markOn(c.h, x.today)) },
      reskip: {
        run: async (c) => ((await unmark(c.h, x.today)) ? ok(`/api/habits/${c.h}/mark`, { status: "skipped" }) : null),
        holds: async (c) => (await markOn(c.h, x.today))?.status === "skipped",
      },
      unmarkPast: { run: (c) => unmark(c.h, addDays(x.today, -2)), holds: async (c) => !(await markOn(c.h, addDays(x.today, -2))) },
      markYday: {
        run: (c) => ok(`/api/habits/${c.h}/mark`, { step: 1, day: addDays(x.today, -1) }),
        holds: async (c) => { const m = await markOn(c.h, addDays(x.today, -1)); return !!m && m.status !== "skipped"; },
      },
      editG1: {
        run: async (c) => ((await G(c.g1)).status === "active" ? ok(`/api/habit-groups/${c.g1}`, { title: "Позже", days: "357" }) : null),
        holds: async (c) => (await G(c.g1)).title === "Позже" && (await G(c.g1)).days === "357",
      },
      deleteRestoreG1: {
        run: async (c) => {
          if ((await G(c.g1)).status !== "active") return null;
          await ok(`/api/habit-groups/${c.g1}`, { status: "deleted" });
          return ok(`/api/habit-groups/${c.g1}`, { status: "active" });
        },
        holds: async (c) => (await G(c.g1)).status === "active",
      },
    };
    const marksOf = async (h: number) => (await store.marksOf(u.id, addDays(x.today, -10), x.today)).filter((m) => m.habit_id === h);
    const markOn = async (h: number, day: string) => (await marksOf(h)).find((m) => m.day_key === day);
    /** Снять отметку дня целиком (−1, пока строка есть); снимать нечего или не дали — null. */
    const unmark = async (h: number, day: string) => {
      let r: J | null = null;
      for (let i = 0; i < 12 && (await markOn(h, day)); i++) if (!(r = await ok(`/api/habits/${h}/mark`, { step: -1, day }))) return null;
      return r;
    };
    const snap = async (c: Ctx) => {
      const { deleted_at: _d, ...row } = rawHabit(await H(c.h)) as J;
      const gs = await Promise.all([c.g1, c.g2, c.g3].map(async (id) => {
        const g = await G(id);
        return [g.status, g.members ?? null, g.title, g.days, g.remind, g.time, g.win_from, g.win_to, g.need, g.color];
      }));
      const ms = (await marksOf(c.h)).map((m) => [m.day_key, m.status, Number(m.count), m.stamps, m.message_id ?? null]);
      return JSON.stringify([row, gs, ms]);
    };
    /** Отметка каждого дня сходится с тем, что действует: статус — под действующий ×N, как пересчитал бы Store.updateHabit (markFor:
     *  с сегодня — по числу отметок, прошлое «сделано» не понижается); минус полуночи — только на её день по расписанию. */
    const marksFit = async (h: number) => {
      const hb = await H(h);
      const bad = (await marksOf(h)).filter((m) => (isAutoMinus(m) ? strayMinus(hb, m) : m.status !== markFor(m, perDayOf(hb), x.today)));
      return bad.map((m) => `${m.day_key} ${m.status} ${m.count}/${perDayOf(hb)}`).join(", ");
    };
    let n = 0, ran = 0;
    try {
      for (const init of ["lone", "inG1", "inG1own"]) {
        for (const [xName, xDo] of Object.entries(XS)) {
          for (const [lName, l] of Object.entries(LS)) {
            n++;
            const g1 = (await ok("/api/habit-groups", { title: `Утро ${n}`, days: "135", remind: "together", time: "07:30" }))!.id as number;
            const g2 = (await ok("/api/habit-groups", { title: `День ${n}`, days: "12345", remind: "together", time: "12:00" }))!.id as number;
            const g3 = (await ok("/api/habit-groups", { title: `Вечер ${n}`, days: "7", remind: "together", time: "21:00" }))!.id as number;
            const h = await habit(`П${n}`, { days: "1234567", times: '["08:00"]', per_day: 2 });
            const c: Ctx = { h, g1, g2, g3 };
            if (init === "inG1") await ok(`/api/habits/${h}`, { group_id: g1, own_days: false, own_remind: false });
            if (init === "inG1own") await ok(`/api/habits/${h}`, { group_id: g1, own_days: true, own_remind: true });
            // ×2. Сегодня «сделано» (две отметки), позавчера 1/2, три дня назад 2/2, вчера — минус полуночи, если вчера её день:
            // правки ×N и расписания пересчитывают их.
            for (let i = 0; i < 2; i++) await ok(`/api/habits/${h}/mark`, { step: 1 });
            await store.stepMark(h, addDays(x.today, -2), 1, 2, null);
            await store.markHabit(h, addDays(x.today, -3), "done", null, undefined, 2);
            if (dueOn(await H(h), addDays(x.today, -1))) await store.markHabit(h, addDays(x.today, -1), "skipped", null);
            assert.equal(await marksFit(h), "", "начальные отметки не сходятся");
            const xr = await xDo(c);
            const mid = await snap(c);
            const lr = xr?.undo ? await l.run(c) : null;
            const where = `${init} · X=${xName} · L=${lName}`;
            // L ничего не поменяла (удалить удалённую) — не «правка позже»: такой случай не в счёт.
            if (xr?.undo && lr && (await snap(c)) !== mid) {
              ran++;
              assert.ok(await l.holds(c), `${where}: L не сработала`);
              const pre = await snap(c);
              const said = await pipeline.undo(u, xr.undo);
              const post = await snap(c);
              assert.ok(await l.holds(c), `${where}: старая отмена переписала поставленное позже`);
              assert.equal(await marksFit(h), "", `${where}: отметки не сходятся с ×N и расписанием`);
              const hg = (await H(h)).group_id;
              if (hg != null) assert.equal((await G(Number(hg))).status, "active", `${where}: привычка в удалённой группе`);
              if (pre === post) assert.ok(!said.startsWith(UNDONE), `${where}: «Убрала», хотя ничего не поменялось (${said})`);
              else assert.ok(said.startsWith(UNDONE), `${where}: отмена поменяла строку, а ответ «${said}»`);
            }
            for (const id of [g1, g2, g3]) await store.updateHabitGroup(id, { status: "deleted" });
          }
        }
      }
      assert.ok(ran > 380, `сценариев прошло мало: ${ran} из ${n}`);
    } finally {
      await x.close();
      await store.close();
    }
  });

  test(`${kind}: старая отмена правки ×N, а ×N с тех пор сменили — ×N и отметки дня как есть, «вернуть нечего»; отметку, поставленную позже, не переписывает`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, post, habit, H, today } = x;
    const mark = async (h: number) => {
      const m = (await store.marksOf(u.id, today, today)).find((r) => r.habit_id === h);
      return m ? [m.status, Number(m.count)] : null;
    };
    try {
      // Без группы, сегодня «сделано» → ×3 (part 1) → в другом месте ×2 (part 1) → старая отмена ×3: ×2, part 1.
      const a = await habit("Вода");
      await post(`/api/habits/${a}/mark`, { status: "done" });
      const m1 = (await post(`/api/habits/${a}`, { per_day: 3 })).undo as number;
      await post(`/api/habits/${a}`, { per_day: 2 });
      assert.equal(await pipeline.undo(u, m1), UNDO_STALE);
      assert.deepEqual([Number((await H(a)).per_day), await mark(a)], [2, ["part", 1]], "отмена вернула отметку под старое ×N");

      // ×3 (part 1) → в другом месте ещё одна отметка (part 2) → отмена ×3: ×1, «сделано» с двумя отметками (не одна).
      const b = await habit("Зарядка");
      await post(`/api/habits/${b}/mark`, { status: "done" });
      const m2 = (await post(`/api/habits/${b}`, { per_day: 3 })).undo as number;
      await post(`/api/habits/${b}/mark`, { step: 1 });
      assert.equal(await pipeline.undo(u, m2), UNDONE);
      assert.deepEqual([Number((await H(b)).per_day), await mark(b)], [1, ["done", 2]], "отмена переписала отметку, поставленную позже");

      // То же словами («воду 3 раза в день» — правка per_day в разборе): ×3 → в другом месте ×2 → старая отмена фразы.
      const c = await habit("Сок");
      await post(`/api/habits/${c}/mark`, { status: "done" });
      const said = new Pipeline(store, async () => JSON.stringify({ edits: [{ action: "per_day", kind: "habit", id: c, new_per_day: 3 }] }));
      const r = await said.handle({ user: u, source: "telegram", sourceId: "pd1", text: "сок 3 раза в день", at: new Date() });
      assert.deepEqual([Number((await H(c)).per_day), await mark(c)], [3, ["part", 1]]);
      await post(`/api/habits/${c}`, { per_day: 2 });
      // Фраза сама пишет дневник — его отмена убирает («Убрала»); ×N и отметка — как их оставила правка в другом месте.
      assert.equal(await said.undo(u, r.messageId), UNDONE);
      assert.deepEqual([Number((await H(c)).per_day), await mark(c)], [2, ["part", 1]], "отмена фразы вернула отметку под старое ×N");
    } finally {
      await x.close();
      await store.close();
    }
  });

  test(`${kind}: старая отмена смены дней (привычки и группы), а дни с тех пор сменили — минус полуночи на дне, который не её, не возвращается`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, post, habit, H, G, today } = x;
    const yday = addDays(today, -1), wd = String(isoWeekday(yday));
    const without = (n: number) => [1, 2, 3, 4, 5, 6, 7].filter((d) => String(d) !== wd).slice(n, n + 3).join("");
    const minus = async (h: number) => (await store.marksOf(u.id, yday, yday)).some((m) => m.habit_id === h);
    try {
      // Привычка: вчера минус → дни без вчерашнего (X, минус снят) → в другом месте другие дни без вчерашнего → отмена X.
      const a = await habit("Вода");
      await store.markHabit(a, yday, "skipped", null);
      const m1 = (await post(`/api/habits/${a}`, { days: without(0) })).undo as number;
      assert.equal(await minus(a), false);
      await post(`/api/habits/${a}`, { days: without(3) });
      assert.equal(await pipeline.undo(u, m1), UNDO_STALE);
      assert.deepEqual([(await H(a)).days, await minus(a)], [without(3), false], "минус вернулся на день, который не её");

      // Группа: привычка «как у группы», вчера минус → дни группы без вчерашнего (X) → в другом месте другие → отмена X.
      const g = (await post("/api/habit-groups", { title: "Утро" })).id as number;
      const b = await habit("Зарядка");
      await post(`/api/habits/${b}`, { group_id: g, own_days: false, own_remind: false });
      await store.markHabit(b, yday, "skipped", null);
      const m2 = (await post(`/api/habit-groups/${g}`, { days: without(0) })).undo as number;
      assert.equal(await minus(b), false);
      await post(`/api/habit-groups/${g}`, { days: without(3) });
      assert.equal(await pipeline.undo(u, m2), UNDO_STALE);
      assert.deepEqual([(await G(g)).days, await minus(b)], [without(3), false], "минус вернулся на день, который не её");

      // Своя отмена (дни с тех пор не меняли) — минус возвращается, как раньше.
      const m3 = (await post(`/api/habit-groups/${g}`, { days: "1234567" })).undo as number;
      await store.markHabit(b, yday, "skipped", null);
      const m4 = (await post(`/api/habit-groups/${g}`, { days: without(2) })).undo as number;
      assert.equal(await minus(b), false);
      assert.equal(await pipeline.undo(u, m4), UNDONE);
      assert.deepEqual([(await G(g)).days, await minus(b)], ["1234567", true]);
      assert.ok(m3);

      // Перенос сохранил вчерашний минус в обеих группах. Пока привычки не было, расписание
      // первой группы изменилось. После возврата уходит только автоматический пропуск.
      const other = (await post("/api/habit-groups", { title: "Вечер", days: "1234567" })).id as number;
      const moved = (await post(`/api/habits/${b}`, { group_id: other, own_days: false })).undo as number;
      await post(`/api/habit-groups/${g}`, { days: without(0) });
      assert.equal(await minus(b), true);
      const manualDay = addDays(today, -8);
      await post(`/api/habits/${b}/mark`, { day: manualDay, status: "skipped" });
      assert.equal(await pipeline.undo(u, moved), UNDONE);
      const back = await H(b);
      assert.deepEqual([Number(back.group_id), back.days, await minus(b)], [g, without(0), false]);
      assert.equal((await store.dayMark(b, manualDay))?.status, "skipped");
    } finally {
      await x.close();
      await store.close();
    }
  });

  // Одна правка мышью пишет у привычки две строки (memberBefore, потом habitBefore) и минус полуночи — следствие: минус решается
  // после отката обеих (группу возвращает более старая memberBefore), иначе расписание ещё «чужое» и минус теряется.
  test(`${kind}: отмена «положить в группу» / «вынуть» вместе с правкой названия — минус полуночи возвращается`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, post, habit, H, today } = x;
    const yday = addDays(today, -1), wd = String(isoWeekday(yday));
    const without = [1, 2, 3, 4, 5, 6, 7].filter((d) => String(d) !== wd).join("");
    const minus = async (h: number) => (await store.marksOf(u.id, yday, yday)).find((m) => m.habit_id === h)?.status ?? null;
    try {
      // Положить в группу без вчерашнего дня («как у группы») — с названием и без.
      for (const title of ["A2", undefined]) {
        const g = (await post("/api/habit-groups", { title: `Без вчера ${title ?? "-"}`, days: without })).id as number;
        const a = await habit(`A ${title ?? "-"}`);
        await store.markHabit(a, yday, "skipped", null);
        const m = (await post(`/api/habits/${a}`, { group_id: g, own_days: false, ...(title ? { title } : {}) })).undo as number;
        assert.equal(await minus(a), null, "минус снят: вчера не её день");
        assert.equal(await pipeline.undo(u, m), UNDONE);
        const h = await H(a);
        assert.deepEqual([h.title, h.group_id ?? null, h.days, await minus(a)], [`A ${title ?? "-"}`, null, "1234567", "skipped"], `title=${title}: минус потерян`);
      }
      // Вынуть из группы (все дни), дать свои дни без вчерашнего и переименовать одним запросом: три строки у привычки
      // (memberBefore, habitBefore, минус) — минус возвращается, когда привычка уже снова в группе.
      const g = (await post("/api/habit-groups", { title: "Все дни" })).id as number;
      const b = await habit("B");
      await post(`/api/habits/${b}`, { group_id: g, own_days: false, own_remind: false });
      await store.markHabit(b, yday, "skipped", null);
      const m = (await post(`/api/habits/${b}`, { group_id: null, days: without, title: "B2" })).undo as number;
      assert.deepEqual([(await H(b)).days, await minus(b)], [without, null], "вынули: вчера не её день, минус снят");
      assert.equal(await pipeline.undo(u, m), UNDONE);
      const h = await H(b);
      assert.deepEqual([h.title, Number(h.group_id), h.days, await minus(b)], ["B", g, "1234567", "skipped"], "вынуть + название: минус потерян");
    } finally {
      await x.close();
      await store.close();
    }
  });

  // Одно сообщение словами: «сделала» (обычная строка отметки — старше) и ×N (строка привычки и пересчёт отметки дня — dep, новее).
  // Отмена: следствие того же дня решается до отката обычной отметки — иначе отметка, снятая её откатом, воскресла бы.
  test(`${kind}: отмена фразы «сделала» вместе с ×N — отметка и ×N как до сообщения, снятая отметка не воскресает`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, habit, H, today } = x;
    const mark = async (h: number) => {
      const m = (await store.marksOf(u.id, today, today)).find((r) => r.habit_id === h);
      return m ? [m.status, Number(m.count)] : null;
    };
    try {
      const a = await habit("Вода");
      const said = new Pipeline(store, async () => JSON.stringify({
        habit_marks: [{ habit_id: a, status: "done" }],
        edits: [{ action: "per_day", kind: "habit", id: a, new_per_day: 3 }],
        summary: "s",
      }));
      const r = await said.handle({ user: u, source: "telegram", sourceId: "mark-pd", text: "выпила воды, и теперь 3 раза в день", at: new Date() });
      assert.deepEqual([Number((await H(a)).per_day), await mark(a)], [3, ["part", 1]]);
      const acts = await store.actionsOf(r.messageId);
      const marks = acts.filter((t) => t.tbl === "habit_marks");
      assert.ok(marks.some((t) => !JSON.parse(t.before_json ?? "null")?.dep) && marks.some((t) => JSON.parse(t.before_json ?? "null")?.dep), "в журнале и обычная отметка, и следствие");
      assert.equal(await said.undo(u, r.messageId), UNDONE);
      assert.deepEqual([Number((await H(a)).per_day), await mark(a)], [1, null], "снятая отметка воскресла");
    } finally {
      await x.close();
      await store.close();
    }
  });

  // Отметки-следствия (dep: пересчёт ×N, минусы полуночи) — одно правило (каталог 08): возвращается, только если строку дня с тех
  // пор не трогали (сверка по содержимому, не по номеру строки), и приводится к тому, что действует после отмены.
  test(`${kind}: отметки-следствия — не тронутые возвращаются под действующий ×N и расписание, тронутые (снятые, переотмеченные) — нет`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, post, habit, H, G, today } = x;
    const d = (n: number) => addDays(today, -n);
    const mark = async (h: number, day: string) => {
      const m = (await store.marksOf(u.id, day, day)).find((r) => r.habit_id === h);
      return m ? [m.status, Number(m.count)] : null;
    };
    const wd = String(isoWeekday(d(1)));
    const without = (n: number) => [1, 2, 3, 4, 5, 6, 7].filter((k) => String(k) !== wd).slice(n, n + 3).join("");
    try {
      // (1) ×2, позавчера 1/2 → ×1 (позавчера «сделано») → в другом месте ×2 (прошлое не понижается) → старая отмена ×1:
      // позавчера снова 1/2 (строку не трогали, part под ×2 — как надо).
      const a = await habit("Вода", { per_day: 2 });
      await store.stepMark(a, d(2), 1, 2, null);
      const m1 = (await post(`/api/habits/${a}`, { per_day: 1 })).undo as number;
      assert.deepEqual(await mark(a, d(2)), ["done", 1]);
      await post(`/api/habits/${a}`, { per_day: 2 });
      assert.deepEqual(await mark(a, d(2)), ["done", 1]);
      assert.equal(await pipeline.undo(u, m1), UNDONE);
      assert.deepEqual([Number((await H(a)).per_day), await mark(a, d(2))], [2, ["part", 1]], "позавчера осталось «сделано» при 1 из 2");

      // (1') Вчера минус полуночи → дни без вчера (минус снят) → в другом месте дни вернули → старая отмена: минус на месте.
      const b = await habit("Зарядка");
      await store.markHabit(b, d(1), "skipped", null);
      const m2 = (await post(`/api/habits/${b}`, { days: without(0) })).undo as number;
      assert.equal(await mark(b, d(1)), null);
      await post(`/api/habits/${b}`, { days: "1234567" });
      assert.equal(await pipeline.undo(u, m2), UNDONE);
      assert.deepEqual([(await H(b)).days, await mark(b, d(1))], ["1234567", ["skipped", 0]], "минус полуночи потерян");

      // (2) Сегодня «сделано» → ×3 (1/3) → в другом месте сняли → старая отмена ×3: ×1, отметки нет (не воскресла).
      const c = await habit("Сок");
      await post(`/api/habits/${c}/mark`, { status: "done" });
      const m3 = (await post(`/api/habits/${c}`, { per_day: 3 })).undo as number;
      await post(`/api/habits/${c}/mark`, { step: -1 });
      assert.equal(await mark(c, today), null);
      assert.equal(await pipeline.undo(u, m3), UNDONE);
      assert.deepEqual([Number((await H(c)).per_day), await mark(c, today)], [1, null], "снятая отметка воскресла");

      // (3) То же, а после снятия — «пропуск» (новая строка дня, в Postgres — с новым номером): старая отмена его не переписывает.
      const e = await habit("Чтение");
      await post(`/api/habits/${e}/mark`, { status: "done" });
      const m4 = (await post(`/api/habits/${e}`, { per_day: 3 })).undo as number;
      await post(`/api/habits/${e}/mark`, { step: -1 });
      await post(`/api/habits/${e}/mark`, { status: "skipped" });
      assert.equal(await pipeline.undo(u, m4), UNDONE);
      assert.deepEqual([Number((await H(e)).per_day), await mark(e, today)], [1, ["skipped", 0]], "«сделано» поверх пропуска");

      // (4) Группа (все дни), привычка «как у группы», вчера минус → дни группы без вчера (минус снят) → в другом месте привычку
      // вынули и дали свои дни без вчера / дали свои дни без вчера в группе → старая отмена дней группы: дни группы вернулись,
      // минуса нет — вчера по её расписанию не её.
      for (const how of ["leave", "own"]) {
        const g = (await post("/api/habit-groups", { title: `Утро ${how}` })).id as number;
        const h = await habit(`Йога ${how}`);
        await post(`/api/habits/${h}`, { group_id: g, own_days: false, own_remind: false });
        await store.markHabit(h, d(1), "skipped", null);
        const m5 = (await post(`/api/habit-groups/${g}`, { days: without(0) })).undo as number;
        assert.equal(await mark(h, d(1)), null);
        if (how === "leave") await post(`/api/habits/${h}`, { group_id: null });
        await post(`/api/habits/${h}`, { days: without(3) });
        assert.equal(await pipeline.undo(u, m5), UNDONE);
        assert.deepEqual([(await G(g)).days, (await H(h)).days, await mark(h, d(1))], ["1234567", without(3), null], `${how}: минус на дне, который не её`);
      }

      // (5) Отметку сняли отменой её же сообщения — оно раньше правки ×N, «позже» в журнале ничего нет (Store.laterMarkAction):
      // строка дня не та, какой её оставила правка (её нет), — старая отмена ×3 отметку не воскрешает.
      const k = await habit("Растяжка");
      const mk = (await post(`/api/habits/${k}/mark`, { status: "done" })).undo as number;
      const m7 = (await post(`/api/habits/${k}`, { per_day: 3 })).undo as number;
      assert.equal(await pipeline.undo(u, mk), UNDONE);
      assert.equal(await mark(k, today), null);
      assert.equal(await pipeline.undo(u, m7), UNDONE);
      assert.deepEqual([Number((await H(k)).per_day), await mark(k, today)], [1, null], "снятая отметка воскресла");

      // Ничего не тронуто и ничего не вернуть: ×1 → ×3 (сегодня 1/3) → в другом месте ×5 (1/5) → старая отмена ×3: UNDO_STALE.
      const f = await habit("Бег");
      await post(`/api/habits/${f}/mark`, { status: "done" });
      const m6 = (await post(`/api/habits/${f}`, { per_day: 3 })).undo as number;
      await post(`/api/habits/${f}`, { per_day: 5 });
      assert.equal(await pipeline.undo(u, m6), UNDO_STALE);
      assert.deepEqual([Number((await H(f)).per_day), await mark(f, today)], [5, ["part", 1]]);
    } finally {
      await x.close();
      await store.close();
    }
  });

  test(`${kind}: старая отмена правки группы не затирает поля, поставленные позже; окно и «напоминать» со временем — связки`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, post, G } = x;
    const pick = async (id: number, keys: string[]) => {
      const g = (await G(id)) as unknown as J;
      return keys.map((k) => g[k]);
    };
    try {
      const g = (await post("/api/habit-groups", { title: "Утро", days: "135", remind: "together", time: "07:30", win_from: "08:00", win_to: "10:00" })).id as number;
      // Всё, что поменяла X, с тех пор сменили — вернуть нечего.
      const m1 = (await post(`/api/habit-groups/${g}`, { title: "Утро2", days: "246" })).undo as number;
      await post(`/api/habit-groups/${g}`, { title: "Утро3", days: "357" });
      assert.equal(await pipeline.undo(u, m1), UNDO_STALE);
      assert.deepEqual(await pick(g, ["title", "days"]), ["Утро3", "357"], "старая отмена затёрла поставленное позже");

      // Часть сменили — остальное возвращается.
      const m2 = (await post(`/api/habit-groups/${g}`, { title: "Утро4", color: 3 })).undo as number;
      await post(`/api/habit-groups/${g}`, { title: "Утро5" });
      assert.equal(await pipeline.undo(u, m2), UNDONE);
      assert.deepEqual(await pick(g, ["title", "color"]), ["Утро5", 0]);

      // Окно — пара: X сдвинула начало, позже сдвинули конец — начало не возвращается.
      const m3 = (await post(`/api/habit-groups/${g}`, { win_from: "07:00" })).undo as number;
      await post(`/api/habit-groups/${g}`, { win_to: "11:00" });
      assert.equal(await pipeline.undo(u, m3), UNDO_STALE);
      assert.deepEqual(await pick(g, ["win_from", "win_to"]), ["07:00", "11:00"]);

      // «Напоминать» и время — пара: X сменила время, позже — режим.
      const m4 = (await post(`/api/habit-groups/${g}`, { time: "08:00" })).undo as number;
      await post(`/api/habit-groups/${g}`, { remind: "each" });
      assert.equal(await pipeline.undo(u, m4), UNDO_STALE);
      assert.deepEqual(await pick(g, ["remind", "time"]), ["each", "08:00"]);

      // Порядок групп: X поставила c, a, b — позже b, c, a — старая отмена порядок не трогает.
      const a = g;
      const b = (await post("/api/habit-groups", { title: "День" })).id as number;
      const c = (await post("/api/habit-groups", { title: "Вечер" })).id as number;
      const m5 = (await post("/api/habit-groups/order", { ids: [c, a, b] })).undo as number;
      await post("/api/habit-groups/order", { ids: [b, c, a] });
      assert.equal(await pipeline.undo(u, m5), UNDO_STALE);
      assert.deepEqual([Number((await G(b)).pos), Number((await G(c)).pos), Number((await G(a)).pos)], [0, 1, 2]);

      // Своя отмена (ничего не меняли) — всё как было.
      const m6 = (await post(`/api/habit-groups/${g}`, { title: "Утро6", days: "1", win_from: "06:00", remind: "together", time: "09:00" })).undo as number;
      assert.equal(await pipeline.undo(u, m6), UNDONE);
      assert.deepEqual(await pick(g, ["title", "days", "win_from", "win_to", "remind", "time"]), ["Утро5", "357", "07:00", "11:00", "each", "08:00"]);
    } finally {
      await x.close();
      await store.close();
    }
  });

  // Привычка без группы, одна правка, в другом месте ничего не меняли: отмена ведёт себя ровно как до групп (HEAD до шага 60:
  // строка — как до правки целиком, отметки — как были, ответ «Убрала»).
  test(`${kind}: привычка без группы — отмена единственной правки возвращает строку и отметки целиком, как до групп`, async () => {
    const store = await open();
    const x = await api(store);
    const { u, pipeline, call, habit, H, today } = x;
    const d = (n: number) => addDays(today, -n);
    const snap = async (h: number) => {
      const { deleted_at: _d, ...row } = rawHabit(await H(h)) as J;
      const ms = (await store.marksOf(u.id, d(30), addDays(today, 30))).filter((m) => m.habit_id === h)
        .map((m) => [m.day_key, m.status, Number(m.count), m.stamps, m.at, m.message_id ?? null, m.amount ?? null, m.unit ?? ""]);
      return JSON.stringify([row, ms]);
    };
    const EDITS: Record<string, J> = {
      rename: { title: "Новое" }, times: { times: ["09:00"] }, quiet: { quiet: true }, days: { days: "135" }, every: { every: 2 },
      start: { start_date: d(20) }, end: { end_date: addDays(today, 5) }, perDayUp: { per_day: 3 }, perDayDown: { per_day: 1 },
      finish: { finish: true }, trash: { status: "stopped" }, all: { title: "Всё", days: "246", times: ["21:00"], per_day: 4 },
    };
    let n = 0;
    try {
      for (const [name, body] of Object.entries(EDITS)) {
        const h = await habit(`П${++n}`, { times: '["08:00"]', per_day: 2 });
        await call("POST", `/api/habits/${h}/mark`, { step: 1 });
        await store.markHabit(h, d(1), "skipped", null);
        await store.stepMark(h, d(2), 1, 2, null);
        await store.markHabit(h, d(3), "done", null, undefined, 2);
        const pre = await snap(h);
        const r = await call("POST", `/api/habits/${h}`, body);
        assert.equal(r.status, 200, name);
        assert.notEqual(await snap(h), pre, `${name}: правка ничего не поменяла`);
        assert.equal(await pipeline.undo(u, r.json.undo), UNDONE, name);
        assert.equal(await snap(h), pre, `${name}: отмена вернула не всё`);
      }
      // «Вернуть» завершённую — тоже.
      const h = await habit("Финиш", { per_day: 2 });
      await call("POST", `/api/habits/${h}`, { finish: true });
      const pre = await snap(h);
      const r = await call("POST", `/api/habits/${h}`, { reopen: true });
      assert.equal(await pipeline.undo(u, r.json.undo), UNDONE);
      assert.equal(await snap(h), pre);
    } finally {
      await x.close();
      await store.close();
    }
  });
}
