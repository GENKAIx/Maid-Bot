import assert from "node:assert/strict";
import { test } from "node:test";
import { Alerts } from "../src/alerts.ts";
import { Store } from "../src/db.ts";
import {
  changeRelease, crashVerdict, readRelease, RELEASE_CRASH_ABS_MIN_USERS, RELEASE_CRASH_ABS_SHARE, RELEASE_CRASH_MIN_PREV, releaseFor, servedYml,
} from "../src/releases.ts";
import { dayKey } from "../src/time.ts";

// Ревью К-08 (04.12.2026): автопауза при малом числе людей. Раньше сравнение с прошлой версией шло, только если на ней было не меньше
// 20 человек и на новой упало не меньше 3, — при нескольких людях автопауза молчала всегда. Запасное правило малой базы: упало не меньше
// 2 человек и не меньше половины людей новой версии (crashVerdict).

const NOW = new Date("2026-12-04T12:00:00Z");
const DAY = dayKey(NOW, "Europe/Moscow");
const yml = (v: string) => `version: ${v}\nfiles:\n  - url: Gornichnaya-Setup-${v}.exe\npath: Gornichnaya-Setup-${v}.exe\n`;
async function people(store: Store, version: string, n: number, crashed: number, from: number) {
  for (let i = 0; i < n; i++) await store.markDesktopDay(from + i, DAY, version, i < crashed ? 1 : 0);
}
const alertsOf = async (store: Store, sent: string[]) => {
  const a = new Alerts(store, { notify: async (t) => (sent.push(t), 1), publicUrl: "https://maid.test" });
  await store.once(`digest:${NOW.toISOString().slice(0, 10)}`); // без сводки новичков
  return async (at = NOW) => (await a.check(at, true))!.find((x) => x.id === "release_crash")!;
};

test("автопауза, малая база: решение crashVerdict — сравнение, запасное правило, «прошлая была не лучше»", () => {
  assert.equal(RELEASE_CRASH_ABS_MIN_USERS, 2);
  assert.equal(RELEASE_CRASH_ABS_SHARE, 0.5);
  const few = { version: "0.1.133", active: 4, crashed: 0 };
  assert.ok(few.active < RELEASE_CRASH_MIN_PREV);
  // На прошлой 4 человека — сравнивать нельзя; на новой упали 2 из 3 — пауза по запасному правилу.
  assert.deepEqual(crashVerdict({ active: 3, crashed: 2 }, few, 2), { hit: true, by: "small", x: null, why: "few_prev" });
  // Один упавший — не повод (может быть чужой сбой у одного человека).
  assert.equal(crashVerdict({ active: 1, crashed: 1 }, few, 2).hit, false);
  // Двое из пяти — меньше половины — не пауза.
  assert.equal(crashVerdict({ active: 5, crashed: 2 }, few, 2).hit, false);
  // Прошлой нет в данных вовсе.
  assert.equal(crashVerdict({ active: 2, crashed: 2 }, null, 2).by, "small");
  // Сравнение работает (на прошлой 20+), но на новой упали только двое из трёх — раньше молчало (меньше 3 человек), теперь пауза.
  const big = { version: "0.1.133", active: 25, crashed: 1 };
  assert.deepEqual(crashVerdict({ active: 3, crashed: 2 }, big, 2).by, "small");
  // На прошлой падала такая же доля — новая не хуже, не пауза.
  assert.equal(crashVerdict({ active: 4, crashed: 2 }, { version: "0.1.133", active: 30, crashed: 15 }, 2).hit, false);
  // Малая база и на прошлой (сравнение ratio не работает, few_prev), но прошлая падала так же или сильнее — не пауза (ревью пачки 3).
  assert.deepEqual(crashVerdict({ active: 3, crashed: 2 }, { version: "0.1.133", active: 4, crashed: 3 }, 2),
    { hit: false, by: null, x: null, why: "few_prev" });
  assert.equal(crashVerdict({ active: 10, crashed: 5 }, { version: "0.1.133", active: 19, crashed: 15 }, 2).hit, false);
  // Прошлая падала, но новая хуже в t раз и больше — пауза: 1 из 4 (25%) против 2 из 3 (67%).
  assert.equal(crashVerdict({ active: 3, crashed: 2 }, { version: "0.1.133", active: 4, crashed: 1 }, 2).by, "small");
  // Прошлая не шлёт падений (старше CRASH_FIRST_VERSION) — её доля ничего не значит, сравнивать не с чем — пауза.
  assert.equal(crashVerdict({ active: 3, crashed: 2 }, { version: "0.1.10", active: 4, crashed: 4 }, 2).by, "small");
  // Обычное сравнение — как раньше.
  assert.deepEqual(crashVerdict({ active: 10, crashed: 3 }, { version: "0.1.93", active: 20, crashed: 1 }, 2).by, "ratio");
});

test("автопауза, малая база: на прошлой 4 человека, новая падает у 2 из 3 — пауза, письмо, журнал; у 1 из 3 — молчит", async () => {
  const store = await Store.open(":memory:");
  try {
    const sent: string[] = [];
    const check = await alertsOf(store, sent);
    await releaseFor(store, yml("0.1.133"), NOW);
    await releaseFor(store, yml("0.1.134"), NOW);
    await people(store, "0.1.133", 4, 0, 100);
    await people(store, "0.1.134", 3, 1, 200);
    let c = await check();
    assert.deepEqual([c.value, c.hit], [null, false], "один упавший — молчит");
    assert.equal((await readRelease(store))!.paused, false);
    await store.markDesktopDay(201, DAY, "0.1.134", 1); // второй
    c = await check(new Date(NOW.getTime() + 60_000));
    assert.equal(c.hit, true);
    assert.equal(c.value, null, "«во сколько раз» тут не считается");
    const r = (await readRelease(store))!;
    assert.equal(r.paused, true);
    assert.ok(r.auto_paused_at);
    assert.equal(await servedYml(store, yml("0.1.134"), NOW), yml("0.1.134") + "stagingPercentage: 0\n");
    assert.match(sent.at(-1)!, /0\.1\.134 падает у 66,7% людей \(2 из 3\)/);
    assert.match(sent.at(-1)!, /правило малой базы/);
    assert.match(sent.at(-1)!, /поставлен на паузу/);
    const log = (await store.adminLog(5)).find((x) => x.action === "release_autopause")!;
    assert.equal(log.user_id, 0);
    assert.match(log.reason, /2 из 3/);
    // Продолжили вручную — сама больше не встаёт (раз на версию), как у обычного правила.
    await changeRelease(store, 1, { version: "0.1.134", paused: false, reason: "падение у тестера" }, NOW);
    await check(new Date(NOW.getTime() + 400 * 60_000));
    assert.equal((await readRelease(store))!.paused, false);
  } finally {
    await store.close();
  }
});
