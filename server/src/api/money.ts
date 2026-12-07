import { z } from "zod";
import { METRICS } from "../parse.ts";
import { moneyTotals } from "../report.ts";
import { addDays, isDayKey, shortDay } from "../time.ts";
import { readJson, parseBody, Day } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";
import { metricsWithSleep } from "../sleepday.ts";

// Деньги и показатели: деньги, показатели за период, вес и шаги за день, шаги с айфона.

/** Деньги и показатели за период, вес и шаги за день, шаги с айфона. */
export async function moneyRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, q, m, u, today } = r;
  const { store, pipeline } = c;
  // Деньги и показатели за период.
  if (m === "GET" && p === "/api/money") {
    const rows = await store.moneyRange(u.id, q("from") ?? addDays(today, -30), q("to") ?? today);
    return { rows, totals: moneyTotals(rows) };
  }
  if (m === "GET" && p === "/api/metrics") {
    return {
      known: METRICS,
      keys: await store.metricKeys(u.id),
      rows: await metricsWithSleep(store, u.id, q("from") ?? addDays(today, -30), q("to") ?? today, q("key")),
    };
  }
  // Вес и шаги за день с сайта («+» в «Обзоре → Шаги и вес»): одно значение на день — прежние за этот день (с айфона, из сообщения)
  // уходят в удалённые, вместо них одна запись. «Отменить» (POST /api/undo, номер в undo) возвращает прежние и убирает новую.
  if (m === "POST" && p === "/api/metrics/day") {
    const b = parseBody(z.object({
      key: z.enum(["weight", "steps"]),
      value: z.number(),
      day: z.string().refine((d) => isDayKey(d) && d <= today, "день — не позже сегодня").optional(),
    }).refine((x) => (x.key === "weight" ? x.value >= 20 && x.value <= 400 : Number.isInteger(x.value) && x.value >= 0 && x.value <= 200_000),
      "вес — от 20 до 400 кг, шаги — целое от 0 до 200 000"), await readJson(req));
    const day = b.day ?? today;
    const value = b.key === "weight" ? Math.round(b.value * 10) / 10 : b.value;
    const what = b.key === "weight" ? `Вес ${String(value).replace(".", ",")} кг` : `Шаги ${value.toLocaleString("ru-RU")}`;
    const undo = await pipeline.manual(u, `${what}, ${shortDay(day)}`, async (log) => {
      for (const x of await store.metricsRange(u.id, day, day, b.key)) { await log("metrics", x.id, { deleted: 0 }); await store.setMetricDeleted(x.id, true); }
      const id = await store.addMetric({
        user_id: u.id, day_key: day, key: b.key, label: b.key === "weight" ? "Вес" : "Шаги", value, unit: b.key === "weight" ? "кг" : "",
        note: "", source: "manual", message_id: null,
      });
      await log("metrics", id, undefined);
    });
    return { day, key: b.key, value, undo };
  }
  // Шаги с айфона (Быстрые команды): {steps, day?}. Одно значение на день — повтор заменяет.
  if (m === "POST" && p === "/api/steps") {
    const b = parseBody(z.object({ steps: z.coerce.number().int().min(0).max(200_000), day: Day.optional() }), await readJson(req));
    const day = b.day ?? today;
    await store.setDayMetric({ user_id: u.id, day_key: day, key: "steps", label: "Шаги", value: b.steps, unit: "", source: "iphone" });
    return { day, steps: b.steps };
  }
  return NEXT;
}
