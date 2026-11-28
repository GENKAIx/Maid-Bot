import assert from "node:assert/strict";
import { test } from "node:test";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import type { ChatMessage, LlmCall } from "../src/llm.ts";
import { STOIC, stoicOfDay } from "../src/morning.ts";
import { Scheduler } from "../src/scheduler.ts";
import { zonedToUtc } from "../src/time.ts";

// Утро (15.11.2026): дата и строка про день от модели, все планы на сегодня, задачи только на сегодня (и просроченные),
// напутствие горничной её словами по мысли стоиков дня — без цитаты и подписи. Привычки, «Скоро», дневник и прочее — в полной
// сводке «сегодня», не утром.

const DAY = "2026-11-15";
const TZ = "Europe/Moscow";

async function morning(llm: LlmCall | null) {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: TZ });
  const ev = { user_id: u.id, end_time: null, details: "", domain: "", message_id: null };
  await store.addEvent({ ...ev, title: "Поездка к родителям", date_iso: DAY, time: "11:15" });
  await store.addEvent({ ...ev, title: "Купить воды", date_iso: DAY, time: "16:00" });
  await store.addEvent({ ...ev, title: "Кино завтра", date_iso: "2026-11-16", time: "19:00" });
  const task = { user_id: u.id, priority: "normal", category: "", notes: "", message_id: null };
  await store.addTask({ ...task, title: "Задача на сегодня", due_date: DAY });
  await store.addTask({ ...task, title: "Старая задача", due_date: "2026-11-12" });
  await store.addTask({ ...task, title: "Задача на среду", due_date: "2026-11-18" });
  await store.addTask({ ...task, title: "Задача без срока", due_date: null });
  await store.addHabit({ user_id: u.id, title: "Пить воду", days: "1234567", times: "[]", start_date: "2026-11-01", end_date: null, message_id: null });
  const sent: string[] = [];
  const sch = new Scheduler(store, llm, async (_u, text) => void sent.push(text));
  await sch.tick(zonedToUtc(DAY, "09:05", TZ));
  return sent.filter((t) => t.includes("Доброе утро"));
}

test("утро: дата, строка про день, планы, задачи на сегодня, мысль стоиков — по порядку", async () => {
  let asked: ChatMessage[] = [];
  const [text] = await morning(async (m) => ((asked = m), JSON.stringify({ fact: "Сегодня День философии — самое время подумать.\n", wish: "Не трать силы на пробки — едь спокойно, хозяин." })));
  assert.ok(text, "утро не пришло");
  const at = (s: string) => text.indexOf(s);
  for (const s of ["15 ноября", "День философии", "Планы", "Поездка к родителям", "Купить воды", "Задачи", "Задача на сегодня", "Старая задача"])
    assert.ok(at(s) >= 0, `в утре нет «${s}»:\n${text}`);
  assert.ok(at("15 ноября") < at("День философии") && at("День философии") < at("Планы") && at("Планы") < at("Задачи"), text);
  assert.ok(text.endsWith("💭 Не трать силы на пробки — едь спокойно, хозяин."), `напутствие горничной не в конце:\n${text}`);
  for (const who of ["Марк Аврелий", "Сенека", "Эпиктет"]) assert.ok(!text.includes(who), `в утре подпись философа:\n${text}`);
  for (const s of ["Кино завтра", "Задача на среду", "Задача без срока", "Привычки", "Скоро"]) assert.ok(at(s) < 0, `в утре лишнее «${s}»:\n${text}`);
  assert.match(String(asked[0]?.content), /15 ноября/);
  assert.match(String(asked[0]?.content), /уверен/);
  assert.match(String(asked[0]?.content), /Не цитируй, не называй/);
  assert.ok(String(asked[1]?.content).includes(stoicOfDay(DAY).text) && String(asked[1]?.content).includes("Поездка к родителям"), "модели не дали мысль дня и планы");
});

test("утро без модели, при её ошибке или не-JSON — без строки про день, напутствие — мысль дня без подписи", async () => {
  for (const llm of [null, (async () => { throw new Error("сеть"); }) as LlmCall, (async () => "не json") as LlmCall]) {
    const [text] = await morning(llm);
    assert.ok(text?.includes("Поездка к родителям") && text.endsWith(`💭 ${stoicOfDay(DAY).text}`), text);
  }
});

test("мысль стоиков: своя каждый день, подписи — Марк Аврелий, Сенека, Эпиктет, повтор не раньше чем через два месяца", () => {
  assert.ok(STOIC.length >= 60);
  assert.ok(STOIC.every((q) => ["Марк Аврелий", "Сенека", "Эпиктет"].includes(q.who) && q.text.length <= 200));
  const days = Array.from({ length: 60 }, (_, i) => stoicOfDay(new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10)).text);
  assert.equal(new Set(days).size, 60);
});

// 29.11.2026: утром 27.11 строка про день пришла оборванной («…здравого смысла. Список нуж») — модели не хватило длины ответа.
test("утро: строка про день оборвана на полуслове — остаются законченные предложения, напутствие — мысль дня", async () => {
  const [text] = await morning(async () => JSON.stringify({ fact: "Сегодня Чёрная пятница: день, когда корзины наполняются быстрее, чем остаётся здравого смысла. Список нуж" }));
  assert.ok(text?.includes("чем остаётся здравого смысла.\n"), text);
  assert.ok(!text.includes("Список нуж"), `обрывок попал в утро:\n${text}`);
  assert.ok(text.endsWith(`💭 ${stoicOfDay(DAY).text}`), text);
});

test("утро: оборвано единственное предложение — строки нет совсем; целая строка с «!» или эмодзи в конце остаётся", async () => {
  const [cut] = await morning(async () => JSON.stringify({ fact: "Сегодня День философии, и это пов" }));
  assert.ok(cut && !cut.includes("День философии") && cut.endsWith(`💭 ${stoicOfDay(DAY).text}`), cut);
  // Провайдер сказал «length» (кончился maxTokens): оборвана последняя строка ответа — напутствие; строка про день целая.
  const [len] = await morning(async (_m, opts) => ((opts!.meta!.finish = "length"), JSON.stringify({ fact: "Сегодня День моржа", wish: "Едь спокойно и не тра" })));
  assert.ok(len?.includes("Сегодня День моржа\n") && len.endsWith(`💭 ${stoicOfDay(DAY).text}`), len);
  const [whole] = await morning(async () => JSON.stringify({ fact: "Сегодня День философии — думаем! 🤔", wish: "Едь спокойно, хозяин 😌" }));
  assert.ok(whole?.includes("Сегодня День философии — думаем! 🤔\n") && whole.endsWith("💭 Едь спокойно, хозяин 😌"), whole);
});

// Сверка 29.11.2026: оборванность определялась по знаку в конце — целая строка без точки пропадала, от напутствия оставалось начало.
test("утро: целый ответ без точки в конце идёт как есть — оборванным считается только оборванный ответ", async () => {
  const whole = { fact: "Сегодня День моржа", wish: "Сначала кофе. Потом всё остальное — по порядку" };
  for (const finish of ["stop", ""]) {
    const [text] = await morning(async (_m, opts) => ((opts!.meta!.finish = finish), JSON.stringify(whole)));
    assert.ok(text?.includes("Сегодня День моржа\n"), `finish «${finish}»:\n${text}`);
    assert.ok(text.endsWith("💭 Сначала кофе. Потом всё остальное — по порядку"), `finish «${finish}»:\n${text}`);
  }
  // Модель договорила («stop»), но напутствие не написала — строка про день всё равно целая.
  const [alone] = await morning(async (_m, opts) => ((opts!.meta!.finish = "stop"), JSON.stringify({ fact: "Сегодня День моржа" })));
  assert.ok(alone?.includes("Сегодня День моржа\n") && alone.endsWith(`💭 ${stoicOfDay(DAY).text}`), alone);
});

test("утро: чем кончился ответ, llm.ts берёт из finish_reason провайдера", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/llm.ts", import.meta.url), "utf8");
  assert.match(src, /opts\.meta\.finish = data\.choices\?\.\[0\]\?\.finish_reason/);
});

test("утро: строка длиннее предела режется до целого предложения, а не посреди фразы", async () => {
  const first = "Сегодня День философии — самое время подумать.";
  const [text] = await morning(async () => JSON.stringify({ fact: `${first} ${"Очень длинное продолжение без конца ".repeat(10)}`, wish: "Едь спокойно." }));
  assert.ok(text?.includes(`${first}\n`), text);
  assert.ok(!text.includes("продолжение"), text);
});

test("утро: запрос к модели идёт с запасом длины — у модели с «обдумыванием» 500 кончались посреди фразы", async () => {
  let max = 0;
  await morning(async (_m, opts) => ((max = opts?.maxTokens ?? 0), JSON.stringify({ fact: "Факт.", wish: "Совет." })));
  assert.ok(max >= 1500, `maxTokens ${max}`);
});
