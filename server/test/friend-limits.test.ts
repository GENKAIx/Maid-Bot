import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { test } from "node:test";
import { AiGate, DRAWS_CAP_TEXT, OFF_TEXT, quotaDay, refusalText, todayView } from "../src/access.ts";
import { Store } from "../src/db.ts";
import { PgDriver } from "../src/driver.ts";
import type { LlmCall } from "../src/llm.ts";
import { Pipeline } from "../src/pipeline.ts";
import { applyTariffs, checkTariffPatch, loadTariffs, overrideTariffs, tariffDefaults, tariffs, tariffsView, type TariffValues } from "../src/tariffs.ts";
import * as web from "../../web/src/tariffs.ts";

// Решение 62 (04.12.2026, пачка 5 ревью, Б-06): друзья и владелец платят нулём, но со страховкой на утёкший вход или
// зациклившийся скрипт — частота ИИ как у всех, щедрый потолок $ в день (friendDayUsd) и картинок в день (friendDraws). Запросы и
// голос у них не считаются. Упор — тот же понятный ответ, что у остальных. Числа меняются в админке «Тарифы».

const BACKENDS: Record<string, () => Promise<Store>> = {
  sqlite: () => Store.open(":memory:"),
  postgres: async () => {
    const pg = new PGlite();
    return Store.over(new PgDriver(pg, (fn) => pg.transaction((tx) => fn(tx)), () => pg.close()));
  },
};
const OWNER = "900";
const TZ = "Europe/Moscow";
const DAY = 86_400_000;

async function fresh(p: Partial<TariffValues> = {}, open = BACKENDS.sqlite) {
  const store = await open();
  await loadTariffs(store);
  overrideTariffs(p);
  return store;
}
/** Друг и владелец (у владельца в базе может стоять любой план — решает chat_id). */
async function people(store: Store) {
  const f = await store.createUser({ login: "fr", passwordHash: "x", tz: TZ, plan: "friend" });
  const o = await store.createUser({ login: "ow", passwordHash: "x", tz: TZ, chatId: OWNER, plan: "trial", accessUntil: new Date(Date.now() + DAY).toISOString() });
  return [f, o];
}

test("по умолчанию: щедрые числа, обычной жизнью не достать — выше, чем у подписки", () => {
  const d = tariffDefaults({});
  assert.equal(d.friendDayUsd, 5);
  assert.equal(d.friendDraws, 50);
  assert.ok(d.friendDayUsd > d.paidDayUsd && d.friendDraws > d.paidDraws);
});

test("частота как у всех: из 1000 вызовов подряд у друга и владельца проходят aiBurst (раньше — все 1000)", async () => {
  const store = await fresh({ aiBurst: 10, aiWindowMs: 60_000 });
  let t = Date.parse("2026-12-04T12:00:00Z");
  const gate = new AiGate(store, { owners: () => [OWNER], clock: () => new Date(t) });
  for (const u of await people(store)) {
    let ok = 0;
    for (let i = 0; i < 1000; i++) if ((await gate.check(u, { take: { calls: 1 } })).ok) ok++;
    assert.equal(ok, 10, u.login ?? "");
    const v = await gate.check(u);
    assert.equal(v.ok ? "" : v.why, "rate");
    assert.equal(v.ok ? "" : v.reason, "burst");
    assert.equal(v.ok ? "" : v.text, refusalText("rate", gate.access(u)), "тот же текст, что у остальных");
    assert.equal((await gate.check(u, { rate: false })).ok, true, "фоновый повтор — без частоты, как у всех");
  }
  t += 60_000;
  assert.equal((await gate.check((await store.userByLogin("fr"))!)).ok, true, "окно прошло");
  await store.close();
});

for (const [kind, open] of Object.entries(BACKENDS)) {
  test(`${kind}: картинки — до friendDraws (возврат при сбое), запросы и голос не считаются, деньги — до friendDayUsd`, async () => {
    const store = await fresh({ aiBurst: 1000, friendDraws: 2, friendDayUsd: 1, trialCalls: 0, trialDraws: 0, trialVoiceMin: 0 }, open);
    try {
      const gate = new AiGate(store, { owners: () => [OWNER] });
      for (const u of await people(store)) {
        const day = () => store.quotaOf(u.id, quotaDay(u, new Date()));
        // Художник не ответил — картинка возвращается.
        const first = await gate.check(u, { take: { calls: 1, draws: 1 } });
        assert.ok(first.ok);
        assert.deepEqual(first.ok && first.taken?.items, [["draws", 1]], "взята только картинка");
        await gate.refund(u, first.ok ? first.taken : undefined);
        assert.deepEqual(await day(), { calls: 0, draws: 0, voice_sec: 0 });
        for (let i = 0; i < 2; i++) assert.equal((await gate.check(u, { take: { calls: 1, draws: 1, voiceSec: 120 } })).ok, true, u.login ?? "");
        assert.deepEqual(await day(), { calls: 0, draws: 2, voice_sec: 0 }, "запросы и голос не считаются (у пробы лимиты 0 — друга это не касается)");
        const no = await gate.check(u, { take: { calls: 1, draws: 1 } });
        assert.equal(no.ok ? "" : no.reason, "draws_cap");
        assert.equal(no.ok ? "" : no.why, "money");
        assert.equal(no.ok ? "" : no.text, DRAWS_CAP_TEXT, "та же фраза, что у остальных");
        assert.deepEqual(await day(), { calls: 0, draws: 2, voice_sec: 0 }, "отказ ничего не взял");
        assert.equal((await gate.check(u, { take: { calls: 1, voiceSec: 600 } })).ok, true, "без картинки — дальше как обычно");
        assert.equal(await todayView(store, u, gate.access(u)), null, "на сайте остатка нет — тарифа у друга нет");
        // Деньги: расход дня (UTC) дошёл до friendDayUsd — отказ, как дневной потолок у остальных.
        await store.addUsage(new Date(), { kind: "chat", model: "m", input: 1, output: 1, cost: 0.99, userId: u.id });
        assert.equal((await gate.check(u, { take: { calls: 1 } })).ok, true, "$0.99 из $1");
        await store.addUsage(new Date(), { kind: "draw", model: "m", input: 0, output: 0, cost: null, userId: u.id }); // без цены — по оценке $0.03
        const rich = await gate.check(u, { take: { calls: 1 } });
        assert.equal(rich.ok ? "" : rich.reason, "day_cap");
        assert.equal(rich.ok ? "" : rich.text, refusalText("money", gate.access(u)));
      }
    } finally {
      await store.close();
    }
  });
}

test("картинок 0 — рисовать друзьям нельзя: честный текст, а не «продолжу завтра»", async () => {
  const store = await fresh({ aiBurst: 1000, friendDraws: 0 });
  const gate = new AiGate(store, { owners: () => [OWNER] });
  for (const u of await people(store)) {
    const v = await gate.check(u, { take: { calls: 1, draws: 1 } });
    assert.equal(v.ok ? "" : v.text, OFF_TEXT);
    assert.equal((await gate.check(u, { take: { calls: 1 } })).ok, true);
  }
  await store.close();
});

test("конвейер: друг просит нарисовать сверх friendDraws — художника не зовут, ответ «картинки кончились», переписка идёт", async () => {
  const store = await fresh({ aiBurst: 1000, friendDraws: 1 });
  const answer = { draw: { prompt: "a cat", title: "Кот" }, reply: "Рисую!" };
  const pipe = new Pipeline(store, (async () => JSON.stringify(answer)) as LlmCall);
  pipe.gate = new AiGate(store, { owners: () => [OWNER] });
  let drawn = 0;
  pipe.draw = async () => (drawn++, { mime: "image/png", data: "eA==" });
  const [f] = await people(store);
  const at = new Date();
  const r1 = await pipe.handle({ user: f, source: "telegram", sourceId: "1", text: "нарисуй кота", at, client: "telegram" });
  assert.ok(r1.drawing);
  const r2 = await pipe.handle({ user: f, source: "telegram", sourceId: "2", text: "нарисуй ещё кота", at, client: "telegram" });
  assert.equal(r2.drawing, undefined);
  assert.equal(r2.text, DRAWS_CAP_TEXT);
  assert.equal(drawn, 1);
  assert.deepEqual(await store.quotaOf(f.id, quotaDay(f, at)), { calls: 0, draws: 1, voice_sec: 0 });
  await store.close();
});

test("«Тарифы»: числа друзей меняются с причиной и историей; проверка на сайте — копия серверной; в цены единиц друзья не идут", async () => {
  const store = await fresh();
  try {
    const r = await applyTariffs(store, 1, { friendDayUsd: 2.5, friendDraws: 30 }, "страховка друзей");
    assert.deepEqual(r.changes.map((c) => c.key).sort(), ["friendDayUsd", "friendDraws"]);
    assert.equal(tariffs().friendDraws, 30);
    for (const patch of [{ friendDayUsd: 0 }, { friendDayUsd: 101 }, { friendDraws: -1 }, { friendDraws: 1.5 }]) {
      await assert.rejects(applyTariffs(store, 1, patch, "причина"), (e: Error & { status?: number }) => e.status === 400, JSON.stringify(patch));
      assert.deepEqual(web.checkTariffPatch(patch), checkTariffPatch(patch), JSON.stringify(patch));
    }
    assert.ok(web.PART_KEYS.plans.includes("friendDayUsd") && web.PART_KEYS.plans.includes("friendDraws"), "поля — в разделе «Тарифы»");
    // Картинки друга лежат в ai_quota, а его запросы — нет: в средние цены единиц они не идут (иначе цена запроса завышена).
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const [f] = await people(store);
    await store.takeQuota(f.id, today, "draws", 3, 100);
    await store.addUsage(now, { kind: "chat", model: "m", input: 1, output: 1, cost: 2, userId: f.id });
    await store.addUsage(now, { kind: "draw", model: "m", input: 0, output: 0, cost: 0.12, userId: f.id });
    const v = await tariffsView(store, now);
    assert.deepEqual(v.unit_prices, { call_usd: null, draw_usd: null, voice_min_usd: null });
  } finally {
    await store.close();
  }
});
