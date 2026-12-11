import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { afterEach, test } from "node:test";
import { createApi } from "../src/api.ts";
import { hashPassword } from "../src/auth.ts";
import { Store } from "../src/db.ts";
import type { LlmCall } from "../src/llm.ts";
import { morningText } from "../src/morning.ts";
import { Pipeline, WEATHER_ASK } from "../src/pipeline.ts";
import { Scheduler } from "../src/scheduler.ts";
import { zonedToUtc } from "../src/time.ts";
import { badWeatherLetter, dayWeather, forgetForecasts, weatherFor, weatherNet, weatherPhrase, type Hour } from "../src/weather.ts";

// Погода по городу из «О вас», ответ на запрос и письмо о плохой погоде по оставшемуся прогнозу дня.

const DAY = "2026-11-21";
const TZ = "Europe/Moscow";
const KAZAN = { name: "Казань", region: "Татарстан", country: "Россия", lat: 55.79, lon: 49.12, tz: TZ };

/** Сутки прогноза: base — каждый час, over(h) — свои поля для часа. */
function day(base: Partial<Hour>, over: (h: number) => Partial<Hour> = () => ({})): Hour[] {
  return Array.from({ length: 24 }, (_, h) => ({ h, t: 3, p: 0, pp: 0, code: 3, wind: 3, ...base, ...over(h) }));
}
const RAIN_EVENING = day({}, (h) => (h >= 17 ? { p: 1.2, pp: 90, code: 63 } : {}));
/** Подменить сеть: ответ Open-Meteo из часов. */
function serve(hours: Hour[] | null) {
  let n = 0;
  weatherNet.fetch = (async () => {
    n++;
    if (!hours) throw new Error("нет сети");
    return new Response(JSON.stringify({ hourly: {
      time: hours.map((x) => `${DAY}T${String(x.h).padStart(2, "0")}:00`), temperature_2m: hours.map((x) => x.t), precipitation: hours.map((x) => x.p),
      precipitation_probability: hours.map((x) => x.pp), weather_code: hours.map((x) => x.code), wind_speed_10m: hours.map((x) => x.wind),
    } }));
  }) as typeof fetch;
  return () => n;
}
const realFetch = weatherNet.fetch;
afterEach(() => { forgetForecasts(); weatherNet.fetch = realFetch; });

test("дождь с 17:00: фраза о погоде, без планов", () => {
  const w = dayWeather(RAIN_EVENING, 7);
  assert.equal(w.kind, "rain");
  assert.deepEqual([w.from, w.to], [17, 24]);
  assert.deepEqual(w.parts.map((p) => p.hot), [false, true, true], "дождь с 17:00 задевает конец дня и вечер");
  const s = weatherPhrase(w, 7);
  assert.equal(s.text, "С пяти вечера дождь. Если соберётесь выйти — зонт пригодится.");
  assert.equal(s.pose, "remind");
});

test("ясно, мороз, метель, первый снег — свои фразы и позы", () => {
  const clear = dayWeather(day({ t: 2, code: 0 }, (h) => (h >= 12 && h < 17 ? { t: 6 } : {})), 7);
  assert.equal(clear.kind, "clear");
  assert.equal(weatherPhrase(clear, 7).pose, "happy");
  const frost = dayWeather(day({ t: -18, code: 0 }), 7);
  assert.equal(frost.kind, "frost");
  assert.equal(weatherPhrase(frost, 7).text, "Сегодня мороз до −18°. Одевайтесь теплее.");
  const storm = dayWeather(day({ t: -4 }, (h) => (h >= 12 ? { p: 2, pp: 90, code: 75, wind: 18 } : {})), 7);
  assert.equal(storm.kind, "storm");
  assert.equal(storm.danger, "метель");
  const ss = weatherPhrase(storm, 7);
  assert.match(ss.text, /^С обеда метель, ветер до 18 м\/с\./);
  assert.equal(ss.pose, "worried");
  const snow = dayWeather(day({ t: -1, p: 0.5, pp: 80, code: 71 }), 7);
  assert.match(weatherPhrase(snow, 7, true).text, /^Первый снег! ❄ Снег, −1°\. Одевайтесь теплее\.$/);
  assert.equal(weatherPhrase(snow, 7, true).pose, "excited");
  const fog = dayWeather(day({}, (h) => (h >= 18 ? { code: 45 } : {})), 7);
  assert.equal(fog.kind, "fog");
  assert.equal(weatherPhrase(fog, 7).text, "С шести вечера туман. На дороге осторожнее.");
});

test("вопрос о погоде распознаётся отдельно от записи дела", () => {
  for (const q of ["какая погода?", "Какая сегодня погода", "а что с погодой", "погода", "Погода на сегодня?"]) assert.ok(WEATHER_ASK.test(q), q);
  for (const q of ["погода была ужасная, промок", "купить зонт от погоды"]) assert.ok(!WEATHER_ASK.test(q), q);
});

async function owner(withCity = true, withPlans = true) {
  const store = await Store.open(":memory:");
  const u = await store.createUser({ login: "owner", passwordHash: await hashPassword("secret-pass-1"), tz: TZ });
  if (withCity) await store.updateUser(u.id, { city: JSON.stringify(KAZAN) });
  const e = { user_id: u.id, end_time: null, details: "", domain: "", message_id: null };
  if (withPlans) {
    await store.addEvent({ ...e, title: "Пробежка", date_iso: DAY, time: "08:00" });
    await store.addEvent({ ...e, title: "Шиномонтаж", date_iso: DAY, time: "18:00" });
  }
  return { store, u: (await store.user(u.id))! };
}

test("погода дня: город из «О вас», один запрос на город, нет города или сети — null; первый снег — один день за сезон", async () => {
  const n = serve(RAIN_EVENING);
  const { store, u } = await owner();
  const at = zonedToUtc(DAY, "07:10", TZ);
  const w = await weatherFor(store, u, at);
  assert.equal(w?.city, "Казань");
  assert.deepEqual([w?.plan, w?.task_id, w?.hit, w?.move], [null, null, "", false]);
  assert.equal(w?.text, "С пяти вечера дождь. Если соберётесь выйти — зонт пригодится.");
  // Облачко погоды в виджете: шесть часов с текущего, окно дождя, ветер.
  assert.deepEqual(w!.strip.map((x) => x.h), [7, 8, 9, 10, 11, 12]);
  assert.ok(w!.strip.every((x) => !x.wet && /°$/.test(x.t)), "утром сухо");
  assert.deepEqual(w!.span, { from: 17, to: 24 });
  assert.equal(typeof w!.wind, "number");
  await weatherFor(store, u, at);
  assert.equal(n(), 1, "второй раз — из памяти");
  assert.equal(await weatherFor(store, { ...u, city: "" }, at), null);
  forgetForecasts();
  serve(null);
  assert.equal(await weatherFor(store, u, at), null, "сеть молчит — без погоды");
  serve(day({ t: -1, p: 0.5, pp: 80, code: 71 }));
  assert.match((await weatherFor(store, u, at))!.text, /^Первый снег!/);
  assert.match((await weatherFor(store, u, zonedToUtc(DAY, "09:00", TZ)))!.text, /^Первый снег!/, "весь первый день");
  forgetForecasts();
  const next = "2026-11-22";
  weatherNet.fetch = (async () => new Response(JSON.stringify({ hourly: {
    time: Array.from({ length: 24 }, (_, h) => `${next}T${String(h).padStart(2, "0")}:00`), temperature_2m: Array(24).fill(-1),
    precipitation: Array(24).fill(0.5), precipitation_probability: Array(24).fill(80), weather_code: Array(24).fill(71), wind_speed_10m: Array(24).fill(2),
  } }))) as typeof fetch;
  assert.doesNotMatch((await weatherFor(store, u, zonedToUtc(next, "07:10", TZ)))!.text, /Первый снег/, "на другой день — просто снег");
});

test("утренний список содержит дела, погода отсылается отдельно и не передаётся модели", async () => {
  const calls = serve(RAIN_EVENING);
  const { store, u } = await owner();
  let asked = "";
  const llm: LlmCall = async (m) => ((asked = String(m[1].content)), JSON.stringify({ fact: "", wish: "Спокойного дня.", weather: "Ливень, +3°" }));
  const text = await morningText(store, llm, u, DAY);
  assert.match(asked, /Планы на сегодня: .*Шиномонтаж/);
  assert.doesNotMatch(asked, /Погода \(факты\)/);
  assert.doesNotMatch(text, /Ливень|🌧/);
  assert.match(text, /Шиномонтаж/);
  assert.match(text, /Спокойного дня/);
  assert.equal(calls(), 0, "прогноз не запрашивали для утреннего списка");
  await store.close();
});

test("письмо о плохой погоде приходит без планов, после тихих часов и один раз в день", async () => {
  const calls = serve(day({ code: 0 }));
  const { store, u } = await owner(true, false);
  await store.updateUser(u.id, { quiet_hours: 1, wake: 7 * 60, bed: "23:00", morning_time: "23:59", tomorrow_time: "23:58", evening_time: "23:57" });
  const letters: string[] = [];
  const scheduler = () => new Scheduler(store, null, async (owner, text, emotion, buttons, kind) => {
    if (kind !== "weather") return;
    assert.equal(buttons, undefined);
    await store.addNotice(owner.id, text, emotion, "", kind);
    letters.push(text);
  });

  const sch = scheduler();
  await sch.tick(zonedToUtc(DAY, "06:20", TZ));
  assert.equal(letters.length, 0, "в тихие часы");
  assert.equal(calls(), 0, "в тихие часы прогноз не проверяется");
  await sch.tick(zonedToUtc(DAY, "07:05", TZ));
  assert.equal(letters.length, 0, "ясный прогноз не создаёт письмо");
  forgetForecasts();
  serve(RAIN_EVENING);
  await sch.tick(zonedToUtc(DAY, "07:10", TZ));
  await sch.tick(zonedToUtc(DAY, "07:20", TZ));
  await scheduler().tick(zonedToUtc(DAY, "08:20", TZ));
  assert.deepEqual(letters, ["С пяти вечера дождь. Если соберётесь выйти — зонт пригодится."]);
  assert.equal((await store.noticesAll(u.id, 100)).filter((row) => row.kind === "weather").length, 1);
  await store.close();
});

test("ясно, пасмурно, осадки прошли или пользователь выключил письма — предупреждения нет", async () => {
  const { store, u } = await owner();
  const at = zonedToUtc(DAY, "10:00", TZ);
  for (const hours of [day({ code: 0 }), day({}), day({}, (h) => (h < 8 ? { p: 1, pp: 90, code: 63 } : {}))]) {
    forgetForecasts();
    serve(hours);
    assert.equal(await badWeatherLetter(u, KAZAN, at), null);
  }
  forgetForecasts();
  serve(day({ p: 1, pp: 90, code: 63 }).slice(0, 12));
  assert.equal(await badWeatherLetter(u, KAZAN, zonedToUtc(DAY, "18:00", TZ)), null);
  forgetForecasts();
  const requests = serve(RAIN_EVENING);
  await store.updateUser(u.id, { weather_morning: 0, weather_rain: 1, morning_time: "23:59", tomorrow_time: "23:58", evening_time: "23:57" });
  const sent: string[] = [];
  await new Scheduler(store, null, async (_owner, _text, _emotion, _buttons, kind) => { if (kind) sent.push(kind); }).tick(at);
  assert.ok(!sent.includes("weather"));
  assert.equal(requests(), 0);
  await store.close();
});

test("API: /api/weather, «Перенести на завтра» и обратно, «какая погода?» в чате без модели", async () => {
  serve(day({ p: 1, pp: 90, code: 63 }));
  const { store, u } = await owner();
  let llmCalls = 0;
  const pipeline = new Pipeline(store, async () => ((llmCalls++), "{}"));
  const server = createApi({ store, pipeline }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, body?: unknown, token?: string) => {
    const r = await fetch(base + path, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
  };
  try {
    const { json: { token } } = await call("/api/login", { login: "owner", password: "secret-pass-1" });
    const w = (await call("/api/weather", undefined, token)).json.weather;
    assert.equal(w.kind, "rain");
    assert.equal(w.icon, "🌧");
    assert.equal(w.parts.length, 3);
    assert.deepEqual([w.plan, w.hit, w.move], [null, "", false]);
    const today = (await import("../src/time.ts")).dayKey(new Date(), TZ);
    const e = { id: await store.addEvent({ user_id: u.id, end_time: null, details: "", domain: "", message_id: null, title: "Шиномонтаж", date_iso: today, time: "23:30" }) };
    const moved = await call("/api/weather/move", { eventId: e.id }, token);
    assert.equal(moved.status, 200, JSON.stringify(moved.json));
    assert.notEqual(moved.json.date, today);
    assert.equal((await call("/api/weather/move", { eventId: e.id }, token)).status, 404, "уже не сегодня");
    assert.equal((await call("/api/weather/move", { eventId: e.id, back: true }, token)).json.date, today, "↩ Отменить");
    const r = await pipeline.handle({ user: u, source: "web", sourceId: "w1", text: "какая погода?" });
    assert.doesNotMatch(r.text, /Пробежка|Шиномонтаж|Перенести/i);
    assert.match(r.text, /^🌧 /);
    assert.deepEqual(r.weather, { kind: "rain", sky: "rain" }, "признак погоды — виджет играет по нему сцену");
    assert.equal(llmCalls, 0, "без модели");
    const r2 = await pipeline.handle({ user: { ...u, city: "" }, source: "web", sourceId: "w2", text: "Погода?" });
    assert.match(r2.text, /из какого вы города/);
    assert.equal(r2.weather, undefined, "без прогноза — без сцены");
  } finally {
    server.close();
  }
});

test("«какая погода?» в грозу: признак погоды с danger — виджет играет дождь, а не метель", async () => {
  serve(day({ t: 26, p: 2, pp: 90, code: 95, wind: 5 }));
  const { store, u } = await owner();
  const pipeline = new Pipeline(store, async () => "{}");
  const r = await pipeline.handle({ user: u, source: "web", sourceId: "g1", text: "какая погода?" });
  assert.deepEqual(r.weather, { kind: "storm", sky: "rain", danger: "гроза" });
});
