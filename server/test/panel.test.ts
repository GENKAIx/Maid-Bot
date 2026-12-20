import assert from "node:assert/strict";
import { test } from "node:test";
import { Store } from "../src/db.ts";
import type { ChatMessage, LlmCall } from "../src/llm.ts";
import { answerPanel, askTopic, fewText, gamesPanel, metricPanel, moneyPanel, summaryPanel, summaryTabOf, tasksPanel } from "../src/panel.ts";
import { Pipeline } from "../src/pipeline.ts";
import { nightSpan, parseSleep } from "../src/sleeptime.ts";
import { addDays, zonedToUtc } from "../src/time.ts";

// Контекстная левая панель виджета (panel.ts): поле panel / panels в ответе. Без сети: модель подменяется.
const TZ = "Europe/Moscow";
const DAY = "2026-11-30";
const AT = zonedToUtc(DAY, "17:50", TZ);

async function setup(answers: unknown[] = []) {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  const calls: ChatMessage[][] = [];
  const llm: LlmCall = async (messages) => { calls.push(messages); return JSON.stringify(answers.shift() ?? {}); };
  return { store, u, pipe: new Pipeline(store, llm) };
}
const sleep = (store: Store, userId: number, day: string, hours: number) =>
  store.addMetric({ user_id: userId, day_key: day, key: "sleep_hours", label: "Сон", value: hours, unit: "ч", note: "", source: "text", message_id: null });

test("сон записан — панель «Сон · 7 дней»: минуты, сегодняшний дорастает с прежнего, норма 8 ч", async () => {
  const { store, u, pipe } = await setup([{ metrics: [{ key: "sleep_hours", label: "Сон", value: 7.3333, unit: "ч" }], summary: "s" }]);
  for (let i = 1; i <= 5; i++) await sleep(store, u.id, addDays(DAY, -i), 7);
  const r = await pipe.handle({ user: u, source: "telegram", sourceId: "1", text: "спал 7 ч 20 мин", at: AT });
  assert.ok(r.panel, "есть панель");
  assert.equal(r.panels, undefined);
  const p = r.panel!;
  assert.equal(p.mode, "metric");
  assert.equal(p.key, "metric:sleep_hours");
  assert.equal(p.title, "Сон · 7 дней");
  assert.equal(p.chart?.type, "bars");
  assert.equal(p.chart?.points.length, 7);
  assert.equal(p.chart?.points.at(-1)?.v, 440);
  assert.equal(p.chart?.points[0].v, null, "в день без записи — пусто, не ноль");
  assert.equal(p.chart?.todayFrom, 0, "до записи сегодня сна не было");
  assert.deepEqual(p.chart?.goal, { v: 480, label: "норма 8 ч" });
  assert.deepEqual(p.numbers.map((n) => n.label), ["В среднем"], "у сна нет «К обычному» (решение владельца 01.12.2026)");
  assert.equal(p.full.href, "/stats/sleep");
  assert.equal(p.compact.hold_ms, 2000);
  assert.equal(p.change?.label, "Сон");
});

test("время сна из записи: «лёг в 1:10, встал в 8:30», «с 23 до 7», только подъём и часы", () => {
  assert.deepEqual(parseSleep("лёг в 1:10, встал в 8:30"), { bed: 1 + 10 / 60, wake: 8.5 });
  assert.deepEqual(parseSleep("спал с 23 до 7"), { bed: 23, wake: 7 });
  assert.deepEqual(parseSleep("спал 7 часов"), {});
  assert.deepEqual(nightSpan({ bed: 23, wake: 7 }), [5, 13], "от 18:00: 23:00 → 5, 7:00 → 13");
  assert.deepEqual(nightSpan({ wake: 9, hours: 8 }), [7, 15], "только подъём — от часов назад");
  assert.equal(nightSpan({ hours: 7 }), null, "только часы — времени нет, не выдумываем");
  assert.deepEqual(nightSpan({ bed: 17, wake: 20.5 }), [23, 26.5], "дневной 17:00–20:30 — за 18:00 не обрезается (08.12.2026)");
});

test("сон со временем — полосы ночей: a/b у дней с временем, ночь без времени — без полосы", async () => {
  const { store, u, pipe } = await setup([{ metrics: [{ key: "sleep_hours", label: "Сон", value: 7.3333, unit: "ч" }], diary: [{ section: "sleep", text: "лёг в 1:10, встал в 8:30" }], summary: "s" }]);
  for (let i = 1; i <= 5; i++) await sleep(store, u.id, addDays(DAY, -i), 7);
  await store.addDiary(u.id, addDays(DAY, -1), "sleep", "лёг в 0:50, встал в 7:50", null);
  await store.addDiary(u.id, addDays(DAY, -2), "sleep", "уснул в 1:00, проснулся в 8:00", null);
  const r = await pipe.handle({ user: u, source: "telegram", sourceId: "n1", text: "лёг в 1:10, встал в 8:30", at: AT });
  const ch = r.panel!.chart!;
  assert.equal(ch.type, "nights");
  const today = ch.points.at(-1)!;
  assert.deepEqual([today.a, today.b, today.v], [7.17, 14.5, 440], "1:10 → 7,17 ч от 18:00");
  assert.equal(ch.points[3].a, undefined, "ночь без времени — без полосы");
  assert.equal(ch.todayFrom, 0, "запись: сегодняшняя полоса вытягивается");
  assert.ok(!r.panel!.numbers.some((n) => n.label === "К обычному"), "без «К обычному»");
});

test("сон без времени сегодня — столбики часов; ответ — полосы, если время есть хотя бы у трёх ночей", async () => {
  const { store, u } = await setup();
  for (let i = 0; i <= 5; i++) await sleep(store, u.id, addDays(DAY, -i), 7);
  for (const d of [-1, -2, -3]) await store.addDiary(u.id, addDays(DAY, d), "sleep", "лёг в 0:30, встал в 7:30", null);
  assert.equal((await metricPanel(store, u, "sleep_hours", DAY)).chart?.type, "bars", "у сегодняшней ночи времени нет");
  const ans = await metricPanel(store, u, "sleep_hours", DAY, [], true);
  assert.equal(ans.chart?.type, "nights");
  assert.equal(ans.chart?.todayFrom, undefined, "ответ: полосы встают по очереди");
  await store.addDiary(u.id, addDays(DAY, -4), "sleep", "просто устал", null);
  const two = await (async () => { const x = await setup(); for (let i = 0; i <= 5; i++) await sleep(x.store, x.u.id, addDays(DAY, -i), 7); await x.store.addDiary(x.u.id, DAY, "sleep", "лёг в 1, встал в 8", null); return metricPanel(x.store, x.u, "sleep_hours", DAY, [], true); })();
  assert.equal(two.chart?.type, "bars", "в ответе одной ночи со временем мало");
});

test("сон часами без времени — вопрос о времени: обычный отбой недели, подъём = отбой + часы, прежний текст", async () => {
  const { store, u } = await setup();
  for (let i = 0; i <= 5; i++) await sleep(store, u.id, addDays(DAY, -i), 7);
  for (const [d, t] of [[-1, "лёг в 0:30, встал в 7:30"], [-2, "лёг в 23:50, встал в 7:00"], [-3, "лёг в 1:05, встал в 8:00"]] as const) await store.addDiary(u.id, addDays(DAY, d), "sleep", t, null);
  await store.addDiary(u.id, DAY, "sleep", "спал 7 ч, снился сон", null);
  const p = await metricPanel(store, u, "sleep_hours", DAY);
  assert.equal(p.chart?.type, "bars");
  assert.deepEqual(p.sleepAsk, { day: DAY, bed: "00:30", wake: "07:30", note: "спал 7 ч, снился сон" }, "середина отбоев 23:50 / 0:30 / 1:05");
  assert.equal((await metricPanel(store, u, "sleep_hours", DAY, [], true)).sleepAsk, undefined, "в ответе на вопрос — не спрашивает");
  await store.addDiary(u.id, DAY, "sleep", "лёг в 1:00", null);
  assert.equal((await metricPanel(store, u, "sleep_hours", DAY)).sleepAsk, undefined, "время у ночи есть — не спрашивает");
  // Ночей со временем нет — отбой из «О себе», иначе 23:00.
  const x = await setup();
  await sleep(x.store, x.u.id, DAY, 6.5);
  assert.deepEqual((await metricPanel(x.store, x.u, "sleep_hours", DAY)).sleepAsk, { day: DAY, bed: "23:00", wake: "05:30", note: "" });
  assert.equal((await metricPanel(x.store, { ...x.u, bed: "22:15" }, "sleep_hours", DAY)).sleepAsk?.bed, "22:15");
});

test("меньше трёх дней — одно число и «ещё N дня — и покажу 7 дней»", async () => {
  const { store, u } = await setup();
  await sleep(store, u.id, DAY, 6.5);
  const p = await metricPanel(store, u, "sleep_hours", DAY);
  assert.equal(p.chart, undefined);
  assert.deepEqual(p.numbers, [{ label: "Сегодня", v: 390, fmt: "hm" }]);
  assert.equal(p.few, fewText(1));
  assert.equal(fewText(1), "ещё 2 дня — и покажу 7 дней");
  assert.equal(fewText(2), "ещё 1 день — и покажу 7 дней");
});

test("вес — линия за 30 дней и чип за неделю; шаги без данных — пустое состояние", async () => {
  const { store, u } = await setup();
  const w = (day: string, v: number) => store.addMetric({ user_id: u.id, day_key: day, key: "weight", label: "Вес", value: v, unit: "кг", note: "", source: "text", message_id: null });
  await w(addDays(DAY, -20), 73.4); await w(addDays(DAY, -8), 72.6); await w(DAY, 71.8);
  const p = await metricPanel(store, u, "weight", DAY);
  assert.equal(p.chart?.type, "line");
  assert.equal(p.chart?.points.length, 30);
  const week = p.numbers.find((n) => n.label === "За 7 дней")!;
  assert.equal(week.v, -0.8);
  assert.equal(week.delta, "good", "вес вниз без цели — хорошо");
  const steps = await metricPanel(store, u, "steps", DAY, [], true);
  assert.match(steps.empty ?? "", /Шагов за эти дни нет/);
  assert.equal(steps.compact.hold_ms, 4000);
});

test("траты: сегодня дорастает с суммы до записи, категории за сегодня, чип против прошлых 7", async () => {
  const { store, u } = await setup();
  const m = (day: string, amount: number, category: string) => store.addMoney({ user_id: u.id, day_key: day, kind: "expense", amount, currency: "RUB", category, note: "", message_id: null });
  await m(addDays(DAY, -9), 3000, "еда");
  await m(DAY, 800, "продукты");
  const fresh = await m(DAY, 450, "кафе");
  const p = await moneyPanel(store, u, DAY, [fresh]);
  assert.equal(p.chart?.points.at(-1)?.v, 1250);
  assert.equal(p.chart?.todayFrom, 800);
  assert.deepEqual(p.cats, [{ name: "Продукты", v: 800 }, { name: "Кафе", v: 450 }]);
  const prev = p.numbers.find((n) => n.label === "К прошлым 7")!;
  assert.equal(prev.v, -1750);
  assert.equal(prev.delta, "good");
});

test("несколько дел в одном сообщении — panels по порядку карточек, план шагом очереди", async () => {
  const { u, pipe } = await setup([{
    events: [{ title: "Йога", date_iso: DAY, time: "19:00" }],
    metrics: [{ key: "sleep_hours", label: "Сон", value: 7.3333, unit: "ч" }],
    money: [{ kind: "expense", amount: 450, currency: "RUB", category: "кафе", note: "Кафе" }],
    summary: "s",
  }]);
  const r = await pipe.handle({ user: u, source: "telegram", sourceId: "2", text: "йога в 19:00, спал 7 ч 20 мин, кафе 450", at: AT });
  assert.equal(r.panel, undefined);
  const order = r.changes!.map((c) => c.kind).filter((k) => k === "event" || k === "metric" || k === "money");
  assert.deepEqual(r.panels?.map((p) => p.mode), order.map((k) => ({ event: "plans", metric: "metric", money: "money" })[k]));
  const plan = r.panels!.find((p) => p.mode === "plans")!;
  assert.equal(plan.plan?.day, DAY);
  assert.deepEqual([plan.change?.label, plan.change?.value], ["Йога", "19:00"]);
});

test("один план — без панели: «Планы» выезжают сами, как раньше", async () => {
  const { u, pipe } = await setup([{ events: [{ title: "Йога", date_iso: DAY, time: "19:00" }], summary: "s" }]);
  const r = await pipe.handle({ user: u, source: "telegram", sourceId: "3", text: "йога в 19:00", at: AT });
  assert.equal(r.panel, undefined);
  assert.equal(r.panels, undefined);
});

test("оценка дня и шаги записаны — панели нет (оценки через диалог нет, шаги — режим ответа)", async () => {
  const { u, pipe } = await setup([{ metrics: [{ key: "rating_day", label: "Оценка дня", value: 8, unit: "" }, { key: "steps", label: "Шаги", value: 9000, unit: "" }], summary: "s" }]);
  const r = await pipe.handle({ user: u, source: "telegram", sourceId: "4", text: "день на 8, 9000 шагов", at: AT });
  assert.equal(r.panel, undefined);
  assert.equal(r.panels, undefined);
});

test("привычка отмечена — серия было → стало и две недели точками", async () => {
  const { store, u, pipe } = await setup();
  const id = await store.addHabit({ user_id: u.id, title: "Зарядка", days: "1234567", times: "[]", start_date: addDays(DAY, -20), end_date: null, message_id: null, per_day: 1 } as never);
  for (let i = 1; i <= 3; i++) await store.markHabit(id, addDays(DAY, -i), "done", null);
  const answers = [{ habit_marks: [{ habit_id: id, status: "done", day_iso: null }], summary: "s" }];
  const p2 = new Pipeline(store, async () => JSON.stringify(answers.shift() ?? {}));
  void pipe;
  const r = await p2.handle({ user: u, source: "telegram", sourceId: "4", text: "сделал зарядку", at: AT });
  assert.equal(r.panel?.mode, "habit");
  assert.deepEqual(r.panel?.streak, { from: 3, to: 4, best: 4 });
  assert.equal(r.panel?.chart?.points.length, 14);
  assert.equal(r.panel?.chart?.points.at(-1)?.v, 1);
  assert.equal(r.panel?.full.href, `/habits?h=${id}`);
});

test("вопрос: тема по словам; игры и задачи — 7 дней столбиками, ответ стоит в ящике 4 с", async () => {
  assert.equal(askTopic("сколько я прошёл за неделю?"), "steps");
  assert.equal(askTopic("Сколько шагов вчера"), "steps");
  assert.equal(askTopic("сколько я играл на этой неделе?"), "games");
  assert.equal(askTopic("сколько задач я сделал?"), "tasks");
  assert.equal(askTopic("как я спал на неделе"), "sleep");
  assert.equal(askTopic("покажи мой вес"), "weight");
  assert.equal(askTopic("сколько я вешу"), "weight");
  assert.equal(askTopic("весело было"), null);
  assert.equal(askTopic("весь день гулял"), null);
  assert.equal(askTopic("когда болело сердце?"), null);
  const { store, u } = await setup();
  await store.upsertActivity({ user_id: u.id, day_key: addDays(DAY, -1), source: "pc", active_sec: 7200, afk_sec: 0, apps: [], games: [{ name: "Игра", sec: 5400 }] });
  await store.upsertActivity({ user_id: u.id, day_key: addDays(DAY, -9), source: "pc", active_sec: 7200, afk_sec: 0, apps: [], games: [{ name: "Игра", sec: 1800 }] });
  const g = await gamesPanel(store, u, DAY);
  assert.equal(g.chart?.points.at(-2)?.v, 90);
  assert.equal(g.numbers[0].v, 90);
  assert.equal(g.numbers[1].v, 60);
  assert.equal(g.numbers[1].delta, "bad", "играл больше — хуже");
  assert.equal(g.compact.hold_ms, 4000);
  const tid = await store.addTask({ user_id: u.id, title: "Отчёт", priority: "", category: "", due_date: null, notes: "", message_id: null, status: "done", done_at: AT.toISOString() });
  assert.ok(tid);
  const t = await tasksPanel(store, u, DAY, AT);
  assert.equal(t.chart?.points.at(-1)?.v, 1);
  assert.equal(t.numbers[0].v, 1);
});

test("ответ на вопрос «сколько я играл?» — поле panel в ответе", async () => {
  const { store, u, pipe } = await setup([{ question: "сколько я играл на этой неделе?", summary: "s" }, "Неделю играла умеренно."]);
  await store.upsertActivity({ user_id: u.id, day_key: DAY, source: "pc", active_sec: 3600, afk_sec: 0, apps: [], games: [{ name: "Игра", sec: 1200 }] });
  const r = await pipe.handle({ user: u, source: "telegram", sourceId: "5", text: "сколько я играл на этой неделе?", at: AT });
  assert.equal(r.panel?.key, "games");
  assert.equal(r.panel?.answer, true);
});

test("итог: день, календарные неделя и месяц, без сравнений; только то, что было", async () => {
  const { store, u } = await setup();
  // DAY — понедельник 30 ноября: неделя — один день (30-е), месяц — 1–30 ноября.
  for (let i = 1; i <= 7; i++) await sleep(store, u.id, addDays(DAY, -i), 8);
  await sleep(store, u.id, DAY, 7);
  const m = (day: string, amount: number) => store.addMoney({ user_id: u.id, day_key: day, kind: "expense", amount, currency: "RUB", category: "еда", note: "", message_id: null });
  await m(DAY, 450);
  await m(addDays(DAY, -7), 700); // прошлый понедельник
  await m("2026-10-05", 1000); // прошлый месяц, в пределах тех же 30 дней
  await store.addMetric({ user_id: u.id, day_key: DAY, key: "rating_day", label: "Оценка дня", value: 7, unit: "/10", note: "", source: "text", message_id: null });
  const p = await summaryPanel(store, u, DAY, AT);
  assert.equal(p.mode, "summary");
  assert.equal(p.summary?.tab, "day", "понедельник — вкладка «День»");
  const day = p.summary!.day;
  assert.deepEqual(day.rows.map((r) => r.key), ["sleep", "money", "rating"], "шагов, привычек, задач и игр нет — строк нет");
  const sl = day.rows[0];
  assert.equal(sl.v, 420);
  assert.equal("chip" in sl, false, "без пометок «к обычному» (решение 01.12.2026)");
  assert.equal(sl.bars.length, 7);
  assert.equal(sl.at, 6);
  const money = day.rows[1];
  assert.equal(money.v, 450);
  const week = p.summary!.week;
  assert.deepEqual([week.from, week.to], [DAY, DAY]);
  assert.deepEqual(week.rows.find((r) => r.key === "money")?.bars, [450, null, null, null, null, null, null], "дни недели впереди — пустые");
  const month = p.summary!.month;
  assert.equal(month.from, "2026-11-01");
  assert.equal(month.rows.find((r) => r.key === "sleep")?.v, Math.round((7 * 8 + 7) / 8 * 60), "сон месяца — в среднем за ночь");
  assert.equal(month.rows.find((r) => r.key === "money")?.v, 1150, "траты месяца — сумма");
  assert.equal(month.avg, true);
  assert.equal(month.rows.find((r) => r.key === "money")?.bars.length, 30);
  // Воскресенье — сначала неделя.
  assert.equal((await summaryPanel(store, u, "2026-11-29", AT)).summary?.tab, "week");
});

test("итог: по одной оценке из дневника на день, без нулей за дни без оценки и без прошлой недели", async () => {
  const { store, u } = await setup();
  const rate = (day: string, value: number) => store.addMetric({
    user_id: u.id, day_key: day, key: "rating_day", label: "Оценка дня", value, unit: "/10", note: "", source: "text", message_id: null,
  });
  const monday = "2026-11-23", friday = "2026-11-27";
  await rate(addDays(monday, -1), 2);
  assert.equal((await summaryPanel(store, u, monday, AT)).summary?.week.rows.some(r => r.key === "rating"), false);
  await rate(monday, 7);
  await rate(monday, 2);
  await rate(friday, 10);
  await rate(friday, 3);
  const summary = (await summaryPanel(store, u, friday, AT)).summary!;
  assert.equal(summary.day.rows.find(r => r.key === "rating")?.v, 10);
  const week = summary.week.rows.find(r => r.key === "rating")!;
  assert.equal(week.v, 8.5);
  assert.deepEqual(week.bars, [7, null, null, null, 10, null, null]);
});

test("итог: привычки «сделано из», вопрос «итог недели» — панель с вкладкой «Неделя»", async () => {
  const { store, u } = await setup();
  const id = await store.addHabit({ user_id: u.id, title: "Зарядка", days: "1234567", times: "[]", start_date: addDays(DAY, -10), end_date: null, message_id: null, per_day: 1 });
  await store.markHabit(id, DAY, "done", null);
  const p = await summaryPanel(store, u, DAY, AT);
  const h = p.summary!.day.rows.find((r) => r.key === "habits");
  assert.deepEqual(h && { v: h.v, of: h.of }, { v: 1, of: 1 });
  assert.equal(askTopic("итог дня"), "summary");
  assert.equal(askTopic("как прошла моя неделя?"), "summary");
  assert.equal(askTopic("итого сколько я потратил"), null, "«итого» — не итог");
  assert.equal(summaryTabOf("подведи итоги недели"), "week");
  assert.equal(summaryTabOf("итог месяца"), "month");
  const a = await answerPanel(store, u, "итог недели", DAY, AT);
  assert.equal(a?.summary?.tab, "week");
  assert.equal(a?.answer, true);
});
