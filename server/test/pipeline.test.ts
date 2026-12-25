import assert from "node:assert/strict";
import { test } from "node:test";
import { recordActivity } from "../src/activity.ts";
import { Store } from "../src/db.ts";
import type { ChatMessage, LlmCall } from "../src/llm.ts";
import { normalize } from "../src/parse.ts";
import { Pipeline, savedNote } from "../src/pipeline.ts";
import { mdBold, upcomingDates } from "../src/report.ts";
import { Scheduler } from "../src/scheduler.ts";
import { addDays, nextYearly, zonedToUtc } from "../src/time.ts";

// Всё без сети: LLM — подставная функция, отвечающая заготовленным JSON.

const TZ = "Europe/Moscow";
const AT = zonedToUtc("2026-11-08", "14:30", TZ); // суббота, 14:30 по Москве

async function setup(answers: (unknown | Error)[]) {
  const store = await Store.open(":memory:");
  const u = (await store.ensureUser("100", "Тест", TZ));
  const calls: ChatMessage[][] = [];
  const llm: LlmCall = async (messages) => {
    calls.push(messages);
    const a = answers.shift();
    if (a instanceof Error) throw a;
    return JSON.stringify(a ?? {});
  };
  return { store, u, calls, pipe: new Pipeline(store, llm) };
}
const msg = (text: string, id: string) => ({ source: "telegram", sourceId: id, text, at: AT });

test("одно сообщение — дневник и план сразу, с напоминанием за час", async () => {
  const { store, u, pipe } = await setup([{
    diary: [{ section: "food", text: "овсянка с бананом" }],
    summary: "[14:30] Съел овсянку, завтра в 15 встреча с Петей",
    events: [{ title: "Встреча с Петей", date_iso: "2026-11-09", time: "15:00" }],
  }]);
  const r = await pipe.handle({ user: u, ...msg("Съел овсянку, завтра в 15 встреча с Петей", "1") });
  assert.equal((await store.diaryOf(u.id, "2026-11-08")).filter((d) => d.section === "food").length, 1);
  const evs = (await store.eventsBetween(u.id, "2026-11-09", "2026-11-09"));
  assert.equal(evs.length, 1);
  assert.equal(evs[0].time, "15:00");
  const rem = (await store.pendingReminders("event", evs[0].id));
  // По умолчанию — за час и в момент начала (настройка «Когда напоминать о событиях»).
  assert.deepEqual(rem.map((r) => r.due_at).sort(), [zonedToUtc("2026-11-09", "14:00", TZ).toISOString(), zonedToUtc("2026-11-09", "15:00", TZ).toISOString()]);
  assert.ok(r.undoable);
  assert.match(r.text, /Еда/);
  assert.match(r.text, /планов: 1/);
  // Карточки «что куда записалось» для приложения.
  assert.deepEqual(r.changes?.map((c) => [c.kind, c.title]), [["diary", "Еда"], ["event", "Встреча с Петей"]]);
  assert.match(r.changes![1].detail ?? "", /9 ноября.*15:00/);
});

test("повторная доставка не дублирует записи и не зовёт модель", async () => {
  const { store, u, pipe, calls } = await setup([{ diary: [{ section: "sport", text: "пробежка 5 км" }], summary: "x" }]);
  await pipe.handle({ user: u, ...msg("пробежал 5 км", "7") });
  const again = await pipe.handle({ user: u, ...msg("пробежал 5 км", "7") });
  assert.equal(again.duplicate, true);
  assert.equal(calls.length, 1);
  assert.equal((await store.diaryOf(u.id, "2026-11-08")).filter((d) => d.section === "sport").length, 1);
});

test("«вчера» — во вчерашний день, дневник из будущего отбрасывается", async () => {
  const { store, u, pipe } = await setup([{
    date_iso: "2026-11-07",
    diary: [{ section: "sleep", text: "лёг в 2:00" }, { section: "mood", text: "отлично", day_iso: "2026-11-20" }],
    summary: "[14:30] вчера лёг в 2",
  }]);
  await pipe.handle({ user: u, ...msg("вчера лёг в 2", "2") });
  assert.equal((await store.diaryOf(u.id, "2026-11-07")).filter((d) => d.section === "sleep").length, 1);
  // Будущая дата раздела не принята — запись легла в день сообщения (2026-11-07), а не в 20-е.
  assert.equal((await store.diaryOf(u.id, "2026-11-20")).length, 0);
  assert.equal((await store.diaryOf(u.id, "2026-11-07")).filter((d) => d.section === "mood").length, 1);
});

test("отмена убирает всё, что сделало сообщение, и снимает напоминания", async () => {
  const { store, u, pipe } = await setup([{
    diary: [{ section: "notes", text: "купил лампочку" }],
    summary: "[14:30] купил лампочку",
    events: [{ title: "Стоматолог", date_iso: "2026-11-10", time: "10:00" }],
    tasks: [{ title: "Вкрутить лампочку" }],
  }]);
  const r = await pipe.handle({ user: u, ...msg("купил лампочку, во вторник в 10 стоматолог, вкрутить", "3") });
  const ev = (await store.eventsBetween(u.id, "2026-11-10", "2026-11-10"))[0];
  (await pipe.undo(u, r.messageId));
  assert.equal((await store.diaryOf(u.id, "2026-11-08")).length, 0);
  assert.equal((await store.eventsBetween(u.id, "2026-11-10", "2026-11-10")).length, 0);
  assert.equal((await store.openTasks(u.id)).length, 0);
  assert.equal((await store.pendingReminders("event", ev.id)).length, 0);
  assert.equal((await pipe.undo(u, r.messageId)), "Нечего отменять.");
});

test("неясное время — один вопрос, ответ дописывает исходное сообщение", async () => {
  const { store, u, pipe, calls } = await setup([
    { clarify: "В 7 утра или вечера?" },
    { events: [{ title: "Тренировка", date_iso: "2026-11-09", time: "19:00" }], summary: "[14:30] завтра в 7 тренировка" },
  ]);
  const q = await pipe.handle({ user: u, ...msg("завтра в 7 тренировка", "4") });
  assert.match(q.text, /утра или вечера/);
  assert.equal((await store.eventsBetween(u.id, "2026-11-09", "2026-11-09")).length, 0);
  await pipe.handle({ user: u, ...msg("вечера", "5") });
  const evs = (await store.eventsBetween(u.id, "2026-11-09", "2026-11-09"));
  assert.equal(evs.length, 1);
  assert.equal(evs[0].time, "19:00");
  assert.equal(evs[0].message_id, (await store.message(evs[0].message_id!))?.id);
  assert.match(calls[1].at(-1)!.content, /завтра в 7 тренировка[\s\S]*уточнение: вечера/);
  assert.equal((await store.pendingClarify(u.id)), undefined);
});

test("правка по номеру: перенос плана переставляет напоминание", async () => {
  const { store, u, pipe } = await setup([
    { events: [{ title: "Созвон", date_iso: "2026-11-09", time: "12:00" }], summary: "s" },
    { edits: [{ action: "move", kind: "event", id: 1, new_date: "2026-11-11", new_time: "16:00" }], summary: "s" },
  ]);
  await pipe.handle({ user: u, ...msg("завтра в 12 созвон", "10") });
  const moved = await pipe.handle({ user: u, ...msg("созвон перенесли на среду 16:00", "11") });
  const view = moved.changes?.[0].view;
  assert.ok(view?.type === "move" && view.before.endsWith("12:00") && view.after.endsWith("16:00"));
  const ev = (await store.event(1))!;
  assert.equal(ev.date_iso, "2026-11-11");
  assert.equal(ev.time, "16:00");
  const rem = (await store.pendingReminders("event", 1));
  assert.deepEqual(rem.map((r) => r.due_at).sort(), [zonedToUtc("2026-11-11", "15:00", TZ).toISOString(), zonedToUtc("2026-11-11", "16:00", TZ).toISOString()]);
});

test("ошибка модели — сообщение сохраняется, повтор доставки дообрабатывает", async () => {
  const { store, u, pipe } = await setup([new Error("сеть"), { diary: [{ section: "health", text: "болит голова" }], summary: "s" }]);
  const r1 = await pipe.handle({ user: u, ...msg("болит голова", "20") });
  assert.equal((await store.message(r1.messageId))?.state, "failed");
  await pipe.handle({ user: u, ...msg("болит голова", "20") });
  assert.equal((await store.message(r1.messageId))?.state, "done");
  assert.equal((await store.diaryOf(u.id, "2026-11-08")).filter((d) => d.section === "health").length, 1);
});

test("облачко: ежегодная открытка, выключенные письма, разовая дата и неделя привычки", async () => {
  const date = { title: "День рождения Ани", date_iso: "2001-03-12", type: "birthday" };
  const { u, pipe } = await setup([
    { dates: [date], reply: "Записала день рождения Ани." },
    { dates: [{ ...date, title: "День рождения Коли" }] },
    { dates: [{ ...date, title: "Выставка", date_iso: "2027-03-12", type: "other", yearly: false }], reply: "Будет выставка." },
    { habits: [{ title: "Читать", days: "135", times: ["22:30"] }] },
  ]);
  const send = (text: string, id: string, user = u) => pipe.handle({ ...msg(text, id), source: "desktop", user });
  const annual = await send("12 марта день рождения Ани", "one");
  assert.deepEqual(annual.changes?.[0].view, { type: "date", day: "2001-03-12", yearly: true });
  assert.match(annual.text.split("\n")[0], /напом/i);
  assert.doesNotMatch(annual.text.split("\n")[0], /Ани/);
  const quiet = await send("12 марта день рождения Коли", "two", { ...u, letters: "date:off" });
  assert.doesNotMatch(quiet.text, /напом/i);
  const once = await send("12 марта выставка", "three");
  assert.equal(once.text.split("\n")[0], "Будет выставка.");
  assert.deepEqual(once.changes?.[0].view, { type: "date", day: "2027-03-12", yearly: false });
  const week = await send("Читать по пн ср пт", "four");
  assert.deepEqual(week.changes?.[0].view, { type: "week", days: "135", times: ["22:30"], quiet: false, perDay: 1, end: null });
});

test("годовая дата повторяется и напоминает за 7 дней один раз", async () => {
  const { store, u, pipe } = await setup([{ dates: [{ title: "ДР мамы", date_iso: "1965-11-15", type: "birthday" }], summary: "s" }]);
  await pipe.handle({ user: u, ...msg("у мамы день рождения 15 ноября 1965", "30") });
  const up = upcomingDates((await store.activeDates(u.id)), "2026-11-08");
  assert.equal(up[0].on, "2026-11-15");
  assert.equal(up[0].inDays, 7);
  assert.equal(up[0].age, 61);
  assert.equal(nextYearly("2024-02-29", "2027-01-01"), "2027-02-28");

  const sent: string[] = [];
  const sch = new Scheduler(store, null, async (_u, text) => void sent.push(text));
  const morning = zonedToUtc("2026-11-08", "09:05", TZ);
  await sch.tick(morning);
  await sch.tick(morning);
  assert.equal(sent.filter((t) => t.startsWith("🎂") && t.includes("ДР мамы")).length, 1);
  assert.equal(sent.filter((t) => t.includes("Доброе утро")).length, 1);
});

test("напоминание за час приходит один раз; опоздавшие после простоя — одним письмом «Не успела напомнить вовремя»", async () => {
  const { store, u, pipe } = await setup([
    { events: [{ title: "Врач", date_iso: "2026-11-08", time: "16:00" }], summary: "s" },
    { events: [{ title: "Кино", date_iso: "2026-11-08", time: "18:00" }], summary: "s" },
  ]);
  await pipe.handle({ user: u, ...msg("в 16 врач", "40") });
  await pipe.handle({ user: u, ...msg("в 18 кино", "41") });
  const sent: string[] = [];
  const sch = new Scheduler(store, null, async (_u, text) => void sent.push(text));
  await sch.tick(zonedToUtc("2026-11-08", "15:01", TZ));
  await sch.tick(zonedToUtc("2026-11-08", "15:02", TZ));
  assert.equal(sent.filter((t) => t.includes("Врач")).length, 1);
  await sch.tick(zonedToUtc("2026-11-08", "19:30", TZ)); // сервер спал с 15:02 до 19:30 — опоздали больше чем на час и «за час», и «в момент»
  // Сами «⏰ Через 1 ч» и «⏰ Пора» не приходят, вместо них — одно письмо со строкой плана (ревью 03.12.2026, Н-02).
  // «⏰ Пора» о враче в 16:00 тоже опоздало — оба плана одним письмом.
  assert.deepEqual(sent.filter((t) => t.includes("Кино")), ["⏰ Не успела напомнить вовремя:\n16:00 — Врач\n18:00 — Кино"]);
  await sch.tick(zonedToUtc("2026-11-08", "19:31", TZ));
  assert.equal(sent.filter((t) => t.includes("Кино")).length, 1, "второй раз — нет");
});

test("игры: первое уведомление на 2 ч, дальше каждые 2 ч, каждое один раз", async () => {
  const { store, u } = await setup([]);
  const sent: string[] = [];
  const send = async (_u: unknown, text: string) => void sent.push(text);
  const day = (sec: number) => ({ day: "2026-11-08", source: "pc", active_sec: sec, afk_sec: 0, apps: [], games: [{ name: "dota2", sec }] });
  await recordActivity(store, u, day(1800), send);
  await recordActivity(store, u, day(3700), send);
  await recordActivity(store, u, day(3900), send);
  await recordActivity(store, u, day(7300), send);
  await recordActivity(store, u, day(9000), send);
  await recordActivity(store, u, day(14500), send);
  await recordActivity(store, u, day(14600), send);
  assert.deepEqual(sent.map((t) => t.match(/(\d+) ч/)?.[1]), ["2", "4"]);
});

test("код не верит модели: неверная дата плана — вопрос, «7» — не время, игры не в дневник", () => {
  const p = normalize(
    {
      diary: [{ section: "games", text: "3 часа доты" }, { section: "food", text: "суп" }],
      events: [{ title: "Встреча", date_iso: "2026-13-40", time: "15:00" }, { title: "Звонок", date_iso: "2026-11-09", time: "7" }],
    },
    { today: "2026-11-08", now: "14:30", text: "..." },
  );
  assert.deepEqual(p.diary.map((d) => d.section), ["food"]);
  assert.equal(p.events.length, 1);
  assert.equal(p.events[0].time, null);
  assert.match(p.clarify ?? "", /Встреча/);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});

test("дело со временем в названии — план с напоминанием, а не задача", () => {
  const p = normalize(
    {
      tasks: [
        { title: "Озон в 20:00" },
        { title: "Забрать посылку 9.30" },
        { title: "Сдать отчёт к 18:00", due_date: "2026-11-10" },
        { title: "Купить лампочку" },
        { title: "Позвонить в 7" },
      ],
    },
    { today: "2026-11-08", now: "14:30", text: "..." },
  );
  assert.deepEqual(p.events.map((e) => [e.title, e.date, e.time]), [
    ["Озон", "2026-11-08", "20:00"],
    ["Забрать посылку", "2026-11-09", "09:30"],
    ["Сдать отчёт", "2026-11-10", "18:00"],
  ]);
  assert.deepEqual(p.tasks.map((t) => t.title), ["Купить лампочку", "Позвонить в 7"]);
});

// 02.12.2026 (жалоба друга): «добавь задачу доделать черновик комиксов в 19:00» — модель вернула и план с временем, и задачу
// с тем же делом; на виджете оно было дважды. Дело со временем — только план: задача с тем же названием из того же сообщения
// отбрасывается (окончания слов не важны: «комикса» = «комиксов»), прочие задачи остаются.
test("задача и план об одном деле в одном сообщении — остаётся только план", () => {
  const p = normalize(
    {
      events: [{ title: "Доделать черновик комиксов", date_iso: "2026-12-01", time: "19:00" }],
      tasks: [{ title: "Доделать черновик комикса" }, { title: "Проработать диалоги" }, { title: "доделать черновик комиксов!" }],
    },
    { today: "2026-12-01", now: "06:16", text: "добавь задачу доделать черновик комиксов в 19:00 и проработать диалоги" },
  );
  assert.deepEqual(p.events.map((e) => [e.title, e.time]), [["Доделать черновик комиксов", "19:00"]]);
  assert.deepEqual(p.tasks.map((t) => t.title), ["Проработать диалоги"]);
});

test("вопрос по записям: поиск за всё время, точные суммы денег, ссылки на дни", async () => {
  const { store, u, calls } = await setup([]);
  await store.addDiary(u.id, "2026-03-14", "health", "кололо сердце после бега", null, "heart");
  await store.addDiary(u.id, "2026-10-02", "health", "Сердце снова шалило вечером", null, "heart");
  await store.addDiary(u.id, "2026-10-05", "health", "болела голова", null, "head");
  for (const [d, a, c] of [["2026-10-03", 500, "еда"], ["2026-10-20", 1250.5, "еда"], ["2026-10-21", 3000, "такси"], ["2026-11-01", 999, "еда"]] as const) {
    await store.addMoney({ user_id: u.id, day_key: d, kind: "expense", amount: a, currency: "RUB", category: c, note: "", message_id: null });
  }
  const answers: unknown[] = [
    { question: "когда болело сердце?", search: ["сердц"], lookup: null },
    "Сердце болело 2026-03-14 и 2026-10-02.",
    { question: "сколько потратил на еду в октябре?", lookup: { from: "2026-10-01", to: "2026-10-31" } },
    "На еду в октябре ушло 1 750,5 RUB.",
  ];
  const llm: LlmCall = async (m) => { calls.push(m); const a = answers.shift(); return typeof a === "string" ? a : JSON.stringify(a); };
  const pipe = new Pipeline(store, llm, "http://maid.test");

  const r = await pipe.handle({ user: u, ...msg("когда болело сердце?", "q1") });
  const data = calls[1][0].content;
  assert.match(data, /2026-03-14 .*кололо сердце/);
  assert.match(data, /2026-10-02 .*Сердце снова/);
  assert.doesNotMatch(data, /болела голова/);
  assert.deepEqual(r.days, ["2026-03-14", "2026-10-02"]);
  assert.match(r.text, /Сердце болело 14 марта и 2 октября\./);
  assert.match(r.text, /<a href="http:\/\/maid\.test\/diary\/2026-10-02">2 октября<\/a>/);

  await pipe.handle({ user: u, ...msg("сколько потратил на еду в октябре?", "q2") });
  const totals = calls[3][0].content;
  assert.match(totals, /Расход всего 4[\s ]750,5 RUB; по категориям: такси 3[\s ]000, еда 1[\s ]750,5/);
});

test("«Это просто заметка» заменяет разбор записью целиком", async () => {
  const { store, u, pipe } = await setup([{ tasks: [{ title: "Позвонить" }], summary: "s" }]);
  const r = await pipe.handle({ user: u, ...msg("надо бы позвонить, но это просто мысль", "50") });
  (await pipe.asNote(u, r.messageId, AT));
  assert.equal((await store.openTasks(u.id)).length, 0);
  const notes = (await store.diaryOf(u.id, "2026-11-08")).filter((d) => d.section === "notes");
  assert.equal(notes[0]?.text, "надо бы позвонить, но это просто мысль");
});

test("рассказ о распорядке — дневник сразу, привычки только по кнопке", async () => {
  const { store, u, pipe } = await setup([
    {
      diary: [{ section: "notes", text: "перед сном читаю и чищу зубы" }],
      summary: "[14:30] Перед сном читаю и чищу зубы",
      suggest_habits: [{ title: "Читать перед сном", days: "1234567", times: [] }, { title: "Чистить зубы", days: "1234567", times: [] }],
      suggest_remind: { label: "Напоминать перед сном", time: "22:30" },
    },
    {
      diary: [{ section: "notes", text: "по утрам кофе" }],
      summary: "[14:31] По утрам пью кофе",
      suggest_habits: [{ title: "Кофе утром", days: "1234567", times: [] }],
    },
    { summary: "[14:32] просто так" },
  ]);
  const closed: string[] = [];
  pipe.onProposal = async (_u, _p, _text, outcome) => void closed.push(outcome);
  const r = await pipe.handle({ user: u, ...msg("Перед сном я читаю и чищу зубы", "p1") });
  assert.equal((await store.activeHabits(u.id)).length, 0);
  assert.match(r.text, /Хочешь отслеживать как привычки\?/);
  assert.deepEqual(r.proposal?.items.map((i) => i.title), ["Читать перед сном", "Чистить зубы"]);
  assert.equal(r.proposal?.remind?.time, "22:30");
  // Снять галочку со второго — добавится только первый, с напоминанием.
  await pipe.toggleProposal(u, r.proposal!.id, 1);
  const ok = await pipe.decideProposal(u, r.proposal!.id, "remind");
  assert.ok(ok.done);
  const hs = await store.activeHabits(u.id);
  assert.deepEqual(hs.map((h) => [h.title, h.times, h.quiet]), [["Читать перед сном", '["22:30"]', 0]]);
  assert.match(closed[0], /напомню в 22:30/);
  // Повторный ответ ничего не создаёт.
  assert.equal((await pipe.decideProposal(u, r.proposal!.id, "add")).done, false);
  // «Отменить» сообщения убирает и добавленную по кнопке привычку.
  await pipe.undo(u, r.messageId);
  assert.equal((await store.activeHabits(u.id)).length, 0);

  // Не ответил, а написал дальше — вопрос закрывается и ничего не создаёт.
  const r2 = await pipe.handle({ user: u, ...msg("По утрам пью кофе", "p2") });
  assert.match(r2.text, /как привычку\?/);
  await pipe.handle({ user: u, ...msg("просто так", "p3") });
  assert.equal((await store.proposal(r2.proposal!.id))?.status, "expired");
  assert.equal(closed.at(-1), "Не стала добавлять в привычки.");
  assert.match((await store.message(r2.messageId))?.reply ?? "", /Не стала добавлять в привычки\.$/);
  assert.equal((await store.activeHabits(u.id)).length, 0);
});

test("«Добавить в привычки» — в список без напоминаний; вопрос истекает через сутки", async () => {
  const { store, u, pipe } = await setup([
    { summary: "[14:30] вечером гуляю", suggest_habits: [{ title: "Прогулка", days: "1234567", times: ["20:00"] }] },
    { summary: "[14:31] надо бы как-нибудь", suggest_tasks: [{ title: "Разобрать балкон" }] },
  ]);
  const r = await pipe.handle({ user: u, ...msg("Вечером я гуляю", "q1") });
  await pipe.decideProposal(u, r.proposal!.id, "add");
  const [h] = await store.activeHabits(u.id);
  assert.deepEqual([h.title, h.times, h.quiet], ["Прогулка", "[]", 1]);
  const r2 = await pipe.handle({ user: u, ...msg("Надо бы как-нибудь разобрать балкон", "q2") });
  assert.equal(r2.proposal?.add, "Добавить в задачи");
  await pipe.sweepProposals(new Date(Date.now() + 25 * 60 * 60_000));
  assert.equal((await store.proposal(r2.proposal!.id))?.status, "expired");
  assert.equal((await store.openTasks(u.id)).length, 0);
});

test("сбой разбора: кнопки, фоновый повтор через 2 мин, после трёх неудач — заметкой", async () => {
  const { store, u, pipe } = await setup([
    new Error("модель упала"),
    { reply: "Записала.", diary: [{ section: "notes", text: "Купила молоко" }] },
    new Error("1"), new Error("2"), new Error("3"), new Error("4"),
  ]);
  const sent: string[] = [];
  const send = async (_u: unknown, text: string) => void sent.push(text);
  const r = await pipe.handle({ user: u, ...msg("Купила молоко", "f1") });
  assert.equal(r.failed, true);
  // Рано — не трогает.
  await pipe.retryFailed(send, new Date(AT.getTime() + 60_000));
  assert.equal(sent.length, 0);
  await pipe.retryFailed(send, new Date(AT.getTime() + 3 * 60_000));
  assert.equal((await store.message(r.messageId))!.state, "done");
  assert.match(sent[0], /Разобрала «Купила молоко»/);

  // Второе сообщение не разбирается никак: 2, 10, 30 мин — и в заметки.
  const r2 = await pipe.handle({ user: u, ...msg("Странный текст", "f2") });
  assert.equal(r2.failed, true);
  for (const min of [3, 11, 31]) await pipe.retryFailed(send, new Date(AT.getTime() + min * 60_000));
  assert.equal((await store.message(r2.messageId))!.state, "done");
  assert.match(sent.at(-1)!, /записала целиком в заметки/);
  const notes = await store.diaryOf(u.id, "2026-11-08");
  assert.ok(notes.some((d) => d.section === "notes" && d.text === "Странный текст"));
  // Больше не повторяет.
  const before = sent.length;
  await pipe.retryFailed(send, new Date(AT.getTime() + 60 * 60_000));
  assert.equal(sent.length, before);
});

test("запрос к модели: списки с потолком, упомянутое — даже за потолком", async () => {
  const { promptLists, PROMPT_CAP } = await import("../src/pipeline.ts");
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("101", "Т", TZ);
  for (let i = 0; i < PROMPT_CAP.tasks + 20; i++) {
    await store.addTask({ user_id: u.id, title: i === PROMPT_CAP.tasks + 10 ? "Починить велосипед" : `Задача ${i}`, priority: "normal", category: "", due_date: null, notes: "", message_id: null });
  }
  const l = await promptLists(store, u.id, "2026-11-08", "забрал велосипед из ремонта");
  assert.equal(l.tasks.length, PROMPT_CAP.tasks);
  assert.ok(l.tasks.some((t) => t.title === "Починить велосипед"));
});

test("отметки «уже отправлено» старше 60 дней удаляются, прочее в kv — нет", async () => {
  const store = await Store.open(":memory:");
  await store.kvSet("habit:1:2026-08-01:09:00", "2026-08-01T06:00:00.000Z");
  await store.kvSet("morning:1:2026-11-01", "2026-11-01T06:00:00.000Z");
  await store.kvSet("schema_version", "5");
  await store.kvSet("llm:2026-01", "{}");
  await store.pruneOnce(new Date("2026-09-10T00:00:00Z"));
  assert.equal(await store.kvGet("habit:1:2026-08-01:09:00"), undefined);
  assert.ok(await store.kvGet("morning:1:2026-11-01"));
  assert.equal(await store.kvGet("schema_version"), "5");
  assert.ok(await store.kvGet("llm:2026-01"));
});

test("переименовать задачу словами — rename с new_title, отменяется", async () => {
  const { store, u, pipe } = await setup([]);
  const t = await store.addTask({ user_id: u.id, title: "врач", priority: "normal", category: "", due_date: null, notes: "", message_id: null });
  const p2 = new Pipeline(store, async () => JSON.stringify({ edits: [{ action: "rename", kind: "task", id: t, new_title: "стоматолог" }] }));
  const r = await p2.handle({ user: u, ...msg("переименуй врач в стоматолог", "rn1") });
  assert.equal((await store.task(t))!.title, "стоматолог");
  assert.match(r.text, /переименовано/);
  assert.deepEqual(r.changes?.[0].view, { type: "move", before: "врач", after: "стоматолог" });
  await pipe.undo(u);
  assert.equal((await store.task(t))!.title, "врач");
});

test("«верни план из корзины» — модель видит корзину, а ответ словами переспрашивается", async () => {
  const store = await Store.open(":memory:");
  const u = await store.ensureUser("100", "Тест", TZ);
  const ev = (status: string) => store.addEvent({ user_id: u.id, title: "Тест", date_iso: "2026-11-09", time: "12:00", end_time: null, details: "", domain: "", message_id: null, status });
  const gone = await ev("deleted");
  await ev("cancelled");
  const calls: ChatMessage[][] = [];
  const answers = ["Сейчас верну план «Тест» из корзины!", JSON.stringify({ summary: "s", edits: [{ action: "reopen", kind: "event", id: gone }] })];
  const llm: LlmCall = async (m) => { calls.push(m); return answers.shift() ?? "{}"; };
  const pipe = new Pipeline(store, llm);
  const r = await pipe.handle({ user: u, ...msg("верни ближайший план с тестом из корзины", "bin1") });
  assert.ok(calls[0][0].content.includes(`Корзина (отменённые и удалённые планы):`) && calls[0][0].content.includes(`#${gone} 2026-11-09 12:00 — Тест (удалено)`));
  assert.equal(calls.length, 2);
  assert.equal(r.failed, undefined);
  assert.match(r.text, /снова в планах: Тест/);
  assert.equal((await store.event(gone))!.status, "active");
});

test("эмоция awkward («сболтнул лишнее») доходит до ответа; незнакомая эмоция — neutral", async () => {
  const { u, pipe } = await setup([
    { reply: "Я ничего не слышала.", emotion: "awkward" },
    { reply: "Хорошо.", emotion: "вспышка" },
  ]);
  const a = await pipe.handle({ user: u, ...msg("Вчера напился и написал бывшей. Забудь.", "aw1") });
  assert.equal(a.emotion, "awkward");
  const b = await pipe.handle({ user: u, ...msg("Ладно", "aw2") });
  assert.equal(b.emotion, "neutral");
});

test("дело и вопрос в одном сообщении: сначала записать, потом ответить; без записи — не «записала»", async () => {
  const { store, u, calls } = await setup([]);
  await store.addMetric({ user_id: u.id, day_key: "2026-11-07", key: "weight", label: "Вес", value: 81.5, unit: "кг", note: "", source: "text", message_id: null });
  const answers: unknown[] = [
    { events: [{ title: "Тест", date_iso: "2026-12-28", time: null }], question: "покажи мой вес", lookup: { from: "2026-11-01", to: "2026-11-08" }, reply: "Записала." },
    "Вес **81,5 кг** — 7 ноября.",
    { question: "покажи мой вес", lookup: { from: "2026-11-01", to: "2026-11-08" } },
    "Вес 81,5 кг.",
  ];
  const llm: LlmCall = async (m) => { calls.push(m); const a = answers.shift(); return typeof a === "string" ? a : JSON.stringify(a); };
  const pipe = new Pipeline(store, llm);

  const r = await pipe.handle({ user: u, ...msg("через 50 дней сделать тест, и покажи мой вес", "mx1") });
  assert.equal((await store.eventsBetween(u.id, "2026-12-28", "2026-12-28")).length, 1, "дело записано");
  assert.match(r.text, /^Вес <b>81,5 кг<\/b> — 7 ноября\./, "голова ответа — ответ на вопрос, звёздочки — в <b>");
  assert.match(r.text, /\n📅 планов: 1/, "записанное — строкой под ответом");
  assert.ok(r.undoable);
  const sys1 = String(calls[1][0].content);
  assert.match(sys1, /уже записала .*план «Тест» на 2026-12-28\./);
  assert.equal(r.panel?.key, "metric:weight", "график ответа о весе");
  assert.equal(r.panel?.answer, true);

  // Только вопрос — в подсказке запрет говорить «записала».
  await pipe.handle({ user: u, ...msg("покажи мой вес", "mx2") });
  assert.ok(String(calls[3][0].content).includes(savedNote([])));
  assert.match(savedNote([]), /не пиши «записала»/);
});

test("mdBold: **жирный** → <b>, непарные звёздочки убираются", () => {
  assert.equal(mdBold("до **20 января 2027** осталось"), "до <b>20 января 2027</b> осталось");
  assert.equal(mdBold("**a** и **b**"), "<b>a</b> и <b>b</b>");
  assert.equal(mdBold("хвост **без пары"), "хвост без пары");
  assert.equal(mdBold("2 * 3"), "2 * 3");
});
