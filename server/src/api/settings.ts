import { z } from "zod";
import { sendBody } from "../compress.ts";
import { PERSONAS } from "../personas.ts";
import { countPersona } from "../feature-events.ts";
import type { User } from "../db.ts";
import { MAID_EYES, MAID_HAIR } from "../look.ts";
import { BACKUP_EVERY, backupName, exportJson } from "../backup.ts";
import { remindText } from "../scheduler.ts";
import { isEveningTime, isTime } from "../time.ts";
import { ADDRESSES, askShown, findCities, saveYou, youView } from "../you.ts";
import { cancelSelfDelete, requestSelfDelete, SelfDeleteError } from "../self-delete.ts";
import { LESS, LETTER_MODES, LETTERS, letterPatch, lettersOf, runLess, type LetterKind, type LetterMode } from "../letters.ts";
import { HttpError, readJson, parseBody } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";

// Настройки и «О вас»: /api/settings, /api/you, «Реже такое», город, выгрузка, удаление аккаунта.

/** Настройки, «О вас», кнопки облачка, подсказки города, выгрузка, удаление аккаунта. */
export async function settingsRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, res, p, q, m, u, client } = r;
  const { deps, store, replanEvents, runYou } = c;
  if (m === "POST" && p === "/api/settings") {
    const Time = z.string().refine(isTime, "время ЧЧ:ММ");
    const b = parseBody(z.object({
      name: z.string().trim().max(80).optional(),
      persona: z.string().refine((x) => x in PERSONAS, "нет такого характера").optional(),
      morning_time: Time.optional(), tomorrow_time: Time.optional(),
      // Итог — за этот день, поэтому до полуночи (12:00–23:59): в 00:15 был бы итог только что наступившего дня.
      evening_time: z.string().refine(isEveningTime, "вечерний итог — с 12:00 до 23:59").optional(),
      // Привычки без своего времени: первый вопрос и второй (если не ответили); второй — позже первого, в полночь минус.
      habit_first: Time.optional(), habit_last: Time.optional(),
      event_lead_min: z.coerce.number().int().min(5).max(24 * 60).optional(),
      // «day,60,5,0» — когда напоминать о планах (remindPlan), «off» — никогда.
      event_reminders: z.string().max(200).regex(/^(off|((day|\d{1,5})(,(day|\d{1,5}))*))$/, "day, минуты через запятую или off").optional(),
      game_alerts: z.coerce.number().int().min(0).max(1).optional(),
      game_first_min: z.coerce.number().int().min(15).max(24 * 60).optional(),
      game_every_min: z.coerce.number().int().min(15).max(24 * 60).optional(),
      // «Перекрасить Рину» (look.ts): только id из look.js виджета; Рина узнаёт свой цвет со следующего промпта.
      maid_hair: z.enum(MAID_HAIR, { message: "нет такого цвета" }).optional(),
      maid_eyes: z.enum(MAID_EYES, { message: "нет такого цвета" }).optional(),
      // Прежнее поле настройки дождя: явная правка меняет настройку писем о плохой погоде.
      weather_rain: z.coerce.number().int().min(0).max(1).optional(),
      // Тихие часы (решение 29, you.ts quietNow): ночью, от отбоя до подъёма из «О вас», Рина молчит, кроме планов со временем.
      quiet_hours: z.coerce.number().int().min(0).max(1).optional(),
      // Цели тела (шаг 45, «Обзор → Шаги и вес»): шагов в день и вес (null — убрать цель).
      steps_goal: z.coerce.number().int().min(1000).max(100_000).optional(),
      weight_goal: z.number().min(20).max(400).transform((v) => Math.round(v * 10) / 10).nullable().optional(),
      // Вид программ (шаг 47, «Обзор → Компьютер»): весь список целиком, ключ — appKey программы (web/src/pckinds.ts).
      app_kinds: z.record(z.string().min(1).max(80), z.enum(["work", "other", "fun", "game"]))
        .refine((r) => Object.keys(r).length <= 500, "не больше 500 программ").transform((r) => JSON.stringify(r)).optional(),
      // Экскурсия виджета началась (шаг 49): дальше виджет на любом ПК её сам не начинает.
      tour_seen: z.coerce.number().int().min(0).max(1).optional(),
      // Копия записей в Telegram (шаг 53, backup.ts): никогда, раз в неделю (в ночь на понедельник), каждый день.
      backup_every: z.enum(BACKUP_EVERY, { message: "never, week или day" }).optional(),
      // Что Рина присылает (letters.ts, И-01): только названные виды; «раз в неделю» — только там, где он есть (WEEKLY).
      letters: z.partialRecord(z.enum(LETTERS), z.enum(LETTER_MODES as [LetterMode, ...LetterMode[]])).optional(),
      // Настройка писем о плохой погоде (ранее — утренняя фраза виджета).
      weather_morning: z.coerce.number().int().min(0).max(1).optional(),
      // Перенос «погоды утром», выключенной на ПК прежней версии (weather.js wxMorningMove): выключает, только если в учётной
      // записи её ещё никто не трогал (ни сайт, ни другой ПК) — иначе новый выбор на сайте не перезаписывается.
      weather_morning_move: z.literal(0).optional(),
    }), await readJson(req));
    if (b.event_reminders !== undefined) b.event_reminders = remindText(b.event_reminders);
    const { letters: lettersIn, weather_morning_move: wmMove, ...rest } = b;
    const wmKey = `wxmorning:${u.id}`;
    if (rest.weather_morning === undefined && rest.weather_rain !== undefined) rest.weather_morning = rest.weather_rain;
    if (rest.weather_morning !== undefined || lettersIn?.rain !== undefined) await store.kvSet(wmKey, "1");
    else if (wmMove !== undefined && !(await store.kvGet(wmKey))) {
      rest.weather_morning = 0;
      await store.kvSet(wmKey, "1");
    }
    // Виды по одному поверх уже собранного: игры и погода пишутся в свои поля (game_alerts, weather_morning).
    let lu: User = { ...u, ...rest } as User;
    for (const [k, mode] of Object.entries(lettersIn ?? {}) as [LetterKind, LetterMode][]) lu = { ...lu, ...letterPatch(lu, k, mode) };
    if (lettersIn?.rain !== undefined) rest.weather_morning = lu.weather_morning;
    const lp = lettersIn ? { letters: lu.letters, game_alerts: lu.game_alerts } : {};
    if ((b.habit_last ?? u.habit_last) <= (b.habit_first ?? u.habit_first)) throw new HttpError(400, "второй вопрос про привычки — позже первого");
    await store.updateUser(u.id, { ...rest, ...lp });
    // Выбрали другой характер — счётчик первого запуска (onboarding.persona, feature-events.ts).
    if (b.persona !== undefined && b.persona !== u.persona) await countPersona(store, u, client);
    const fresh = (await store.user(u.id))!;
    // Сменили, когда напоминать, — напоминания о будущих планах перекладываются заново.
    if (["event_reminders", "event_lead_min", "morning_time"].some((k) => k in b && b[k as keyof typeof b] !== u[k as keyof User])) await replanEvents(fresh);
    const { password_hash: _, ...me } = fresh;
    return { ...me, letters: lettersOf(fresh) };
  }
  // «Персонализация → О вас»: обращение, город, часовой пояс, подъём, отбой, день рождения, рост (you.ts).
  if (m === "GET" && p === "/api/you") return youView(store, u);
  if (m === "POST" && p === "/api/you") {
    const CityIn = z.object({
      name: z.string().trim().min(1).max(80), region: z.string().max(80).default(""), country: z.string().max(60).default(""),
      lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), tz: z.string().max(64),
    });
    const b = parseBody(z.object({
      address: z.enum(ADDRESSES, { message: "нет такого обращения" }).nullable().optional(),
      name: z.string().max(80).optional(),
      city: CityIn.nullable().optional(),
      tz: z.string().max(64).nullable().optional(),
      wake: z.union([z.number().int(), z.string().max(5)]).nullable().optional(), // «06:30» или час числом (старый виджет)
      bed: z.string().max(5).nullable().optional(),
      birthday: z.string().max(10).optional(),
      height: z.number().nullable().optional(),
    }), await readJson(req));
    let r;
    try { r = await saveYou(store, u, b); } catch (e) { throw new HttpError(400, (e as Error).message); }
    const fresh = (await store.user(u.id))!;
    // Другой часовой пояс — у напоминаний о будущих планах другое время.
    if (r.tzChanged) await replanEvents(fresh);
    return youView(store, fresh);
  }
  // Вопрос облачка показан (виджет) — следующий не раньше чем через 3 дня; ответ кнопкой — как кнопка уведомления.
  if (m === "POST" && p === "/api/you/ask") {
    const b = parseBody(z.object({ field: z.string().max(20) }), await readJson(req));
    return { ok: await askShown(store, u, b.field) };
  }
  // «Реже такое» в облачке виджета (letters.ts, И-01): те же less:…, что кнопки в Telegram и push (runButton).
  if (m === "POST" && p === "/api/letters/less") {
    const b = parseBody(z.object({ data: z.string().max(64).regex(LESS, "неизвестная кнопка") }), await readJson(req));
    try {
      return await runLess(store, u, b.data);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
  }
  if (m === "POST" && p === "/api/you/button") {
    const b = parseBody(z.object({ data: z.string().max(64) }), await readJson(req));
    return { text: await runYou(u, b.data) };
  }
  // Подсказки города: ?q=Каз → до 6 городов с регионом и поясом. Сеть не ответила — 502, на сайте «поиск не отвечает».
  if (m === "GET" && p === "/api/city") {
    try { return await (deps.cities ?? findCities)(q("q") ?? ""); } catch (e) { throw new HttpError(502, (e as Error).message); }
  }
  if (m === "GET" && p === "/api/backup") {
    const data = await exportJson(store, u.id);
    await sendBody(req, res, 200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${backupName(u.login)}"`,
    }, JSON.stringify(data));
    return undefined;
  }
  // Удалить свой аккаунт (ревью Б-20, self-delete.ts): просьба с отсрочкой (confirm: true — вопрос на сайте пройден), отмена до
  // срока. Ответ — delete_at (когда сотрётся; null — не назначено) и текст для плашки. Письмо — в ленту, push и Telegram.
  if (m === "POST" && (p === "/api/account/delete" || p === "/api/account/delete/cancel")) {
    const say = deps.billing ? (x: User, text: string) => deps.billing!.notify(x, text, false).then(() => {}) : undefined;
    const sd = { store, say };
    try {
      if (p.endsWith("/cancel")) return await cancelSelfDelete(sd, u, { tell: true });
      parseBody(z.object({ confirm: z.literal(true, { message: "подтвердите удаление" }) }), await readJson(req));
      return await requestSelfDelete(sd, u, { tell: true });
    } catch (e) {
      if (e instanceof SelfDeleteError) throw new HttpError(e.status, e.message);
      throw e;
    }
  }
  return NEXT;
}
