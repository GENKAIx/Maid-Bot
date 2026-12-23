import crypto from "node:crypto";
import { z } from "zod";
import { refKey } from "../correct.ts";
import { countFeature } from "../feature-events.ts";
import { isTime } from "../time.ts";
import { isOpusMime, transcribe, VOICE_MAX_BYTES, voiceSeconds } from "../voice.ts";
import { errLine, IMAGE_MAX_BYTES, IMAGE_MAX_COUNT, IMAGE_TYPES, IMAGES_MAX_BYTES, llmErrorCode } from "../llm.ts";
import { RATE_AGAIN } from "../access.ts";
import { Day, HttpError, readJson, parseBody } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";

// Ввод и голос: запись, голосовое, вопросы «добавить?», повтор сообщения, «Сдвинуть?», отмена, поправка.

// Меняем ровно одно поле одной карточки. Вместе с началом можно вернуть и конец после отмены «на весь день».
const positiveId = z.number().int().positive();
const editTime = z.string().refine(isTime, "время ЧЧ:ММ").nullable();
const rename = z.strictObject({ title: z.string().trim().min(1).max(200) });
const eventSeen = z.strictObject({ title: z.string(), date_iso: Day, time: editTime, end_time: editTime });
const noticeBase = { id: z.string().min(1).max(80), seen: eventSeen };
const noticeBody = z.union([
  z.strictObject({ ...noticeBase, set: z.union([rename, z.strictObject({ date_iso: Day, time: editTime })]) })
    .refine((b) => !("time" in b.set) || !b.seen.time || !!b.set.time, "укажите новое время плана"),
  z.strictObject({ ...noticeBase, text: z.string().trim().min(1).max(500), replyTo: positiveId.optional() }),
]);
const manualBase = { messageId: positiveId, id: z.string().min(1).max(80) };
const manualBody = z.union([
  z.strictObject({
    ...manualBase, ref: z.strictObject({ tbl: z.literal("events"), id: positiveId }),
    seen: eventSeen,
    set: z.union([rename, z.strictObject({ time: editTime, end_time: editTime.optional() }).refine((s) => !s.end_time || !!s.time, "нужно начало")]),
  }),
  z.strictObject({
    ...manualBase, ref: z.strictObject({ tbl: z.literal("tasks"), id: positiveId }),
    seen: z.strictObject({ title: z.string(), due_date: Day.nullable() }),
    set: z.union([rename, z.strictObject({ due_date: Day.nullable() })]),
  }),
]);

/** Запись и голос, вопросы «добавить?», повтор и «просто заметка», «Сдвинуть?», отмена, поправка. */
export async function inputRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, m, u, client } = r;
  const { store, pipeline, refuse } = c;
  if (m === "POST" && p === "/api/input/time") {
    const b = parseBody(z.strictObject({ messageId: positiveId, date: Day, time: z.string().refine(isTime).nullable() }), await readJson(req));
    return pipeline.finishDraft(u, b.messageId, { date: b.date, time: b.time });
  }
  if (m === "POST" && p === "/api/input/group") {
    const b = parseBody(z.strictObject({ messageId: positiveId, groupId: z.number().int().nonnegative(), candidateId: positiveId.optional() }), await readJson(req));
    return pipeline.pickGroup(u, b.messageId, b.groupId, new Date(), b.candidateId);
  }
  if (m === "POST" && p === "/api/input") {
    // images — картинки (чеки, билеты…) в base64, до IMAGE_MAX_COUNT; image — одна (старые клиенты); text тогда — подпись, может быть пустой.
    const pic = z.object({ data: z.string().min(1), mime: z.enum(IMAGE_TYPES as [string, ...string[]]) });
    const b = parseBody(
      z.object({
        text: z.string().trim().max(4000).default(""),
        id: z.string().max(80).optional(),
        ask: z.boolean().optional(),
        image: pic.optional(),
        images: z.array(pic).max(IMAGE_MAX_COUNT).optional(),
      }),
      await readJson(req, Math.ceil(IMAGES_MAX_BYTES * 1.4) + 20_000),
    );
    const images = [...(b.images ?? []), ...(b.image ? [b.image] : [])];
    if (!b.text && !images.length) throw new HttpError(400, "пустое сообщение");
    if (images.length > IMAGE_MAX_COUNT) throw new HttpError(400, `не больше ${IMAGE_MAX_COUNT} картинок`);
    const sizes = images.map((i) => Buffer.byteLength(i.data, "base64"));
    if (sizes.some((n) => n > IMAGE_MAX_BYTES) || sizes.reduce((a, n) => a + n, 0) > IMAGES_MAX_BYTES) throw new HttpError(413, "слишком большая картинка");
    const r = await pipeline.handle({ user: u, source: "desktop", sourceId: b.id ?? crypto.randomUUID(), text: b.text, chatOnly: b.ask, images: images.length ? images : undefined, client });
    // ИИ закрыт — текст уже записан заметкой (pipeline.ts blocked): клиенту — 402/429 с номером сообщения.
    if (r.blocked) return refuse(u, r.blocked, r.text, { messageId: r.messageId, saved: r.undoable });
    return r;
  }
  // Голосовое сообщение: аудио в base64 → текст → как обычная запись. heard — что услышали.
  if (m === "POST" && p === "/api/voice") {
    const b = parseBody(
      z.object({
        audio: z.string().min(1), mime: z.string().max(80).default("audio/webm"), id: z.string().max(80).optional(),
        // Длительность записи в секундах (сайт присылает с 24.11.2026; виджет 0.1.92 — нет: тогда по размеру, voice.ts voiceSeconds).
        sec: z.number().min(0).max(3600).optional(),
      }),
      await readJson(req, Math.ceil(VOICE_MAX_BYTES * 1.4)),
    );
    const audio = Buffer.from(b.audio, "base64");
    if (audio.length > VOICE_MAX_BYTES) throw new HttpError(413, "слишком длинная запись");
    // Повтор доставки (виджет не дождался ответа и шлёт тот же id): уже разобранное — прежний ответ, без второго списания и без
    // второго платного распознавания; ещё идёт — ждём его итог (pipeline.inFlight).
    const sourceId = b.id ?? crypto.randomUUID();
    const known = await pipeline.delivered(u, "desktop", sourceId);
    if (known) return known;
    const { value, again } = await pipeline.inFlight(`voice:${u.id}:desktop:${sourceId}`, async () => {
      // Распознавание — тоже ИИ (и платное, даже если услышали тишину): доступ, частота и потолок — до него. Частота отмечена здесь,
      // разбор ниже второй раз её не считает (gated). saved: false — голос нигде не записан (виджет оставит его в очереди).
      // Лимит в штуках (access.ts): голосовое — один запрос к ИИ и его секунды; сбой распознавания — взятое возвращается.
      const v = await pipeline.gate?.check(u, { client, take: { calls: 1, voiceSec: voiceSeconds(audio.length, b.sec, isOpusMime(b.mime)) } });
      if (v && !v.ok) return refuse(u, v.why, v.why === "rate" ? RATE_AGAIN : v.text, { saved: false });
      // Клиенту — своя фраза и код сбоя, не текст ошибки: в нём бывает тело ответа провайдера (оно — только в журнале сервера).
      const heard = await transcribe(audio, b.mime).catch(async (e) => {
        if (v?.ok) await pipeline.gate?.refund(u, v.taken);
        console.error("[voice]", errLine(e));
        const code = llmErrorCode(e);
        throw new HttpError(502, code === "no_key" ? "распознавание речи не настроено на сервере" : `не получилось распознать голос (${code}), попробуйте ещё раз`);
      });
      // Слов нет — чаще всего записалась тишина: микрофон выключен (на наушниках) или выбран не тот.
      if (!heard) throw new HttpError(422, "Ничего не услышала. Проверьте свой микрофон — может, он выключен на наушниках или выбран не тот.");
      const r = await pipeline.handle({ user: u, source: "desktop", sourceId, text: heard.slice(0, 4000), client, gated: true });
      if (r.blocked) return refuse(u, r.blocked, r.text, { messageId: r.messageId, saved: r.undoable, heard });
      return { ...r, heard };
    });
    return again ? { ...value, duplicate: true } : value;
  }
  // Вопрос «добавить?» или «создать группу?». Для группы отличаем таймер (expire) от отказа.
  // GET проверяет состав и ответ с другого устройства, чтобы вовремя убрать кнопки.
  const prop = p.match(/^\/api\/proposals\/(\d+)$/);
  if (prop && m === "GET") {
    const proposal = await pipeline.currentProposal(u, Number(prop[1]));
    if (!proposal) throw new HttpError(404, "нет вопроса");
    return proposal;
  }
  if (prop && m === "POST") {
    const b = parseBody(z.object({ action: z.enum(["remind", "add", "decline", "expire"]), picked: z.array(z.number().int().min(0)).max(20).optional() }), await readJson(req));
    return pipeline.decideProposal(u, Number(prop[1]), b.action, b.picked);
  }
  const again = p.match(/^\/api\/messages\/(\d+)\/(retry|note|dismiss)$/);
  if (again && m === "POST") {
    // Крестик у уточняющего вопроса: сообщение больше не ждёт ответа (иначе следующая фраза приклеилась бы к старой).
    if (again[2] === "dismiss") return pipeline.dismissClarify(u, Number(again[1]));
    if (again[2] === "retry") {
      const r = await pipeline.retry(u, Number(again[1]), new Date(), client);
      if (r.blocked) return refuse(u, r.blocked, r.text, { messageId: r.messageId, saved: r.undoable });
      return r;
    }
    return { text: await pipeline.asNote(u, Number(again[1])) };
  }
  // Ответ на «Сдвинуть на …?» (план лёг на занятое время) — те же shift / keep, что у кнопок Telegram.
  if (m === "POST" && p === "/api/clash") {
    const b = parseBody(
      z.object({ messageId: z.number().int(), eventId: z.number().int(), withId: z.number().int(), action: z.enum(["shift", "keep"]) }),
      await readJson(req),
    );
    return pipeline.decideClash(u, b.messageId, b.eventId, b.withId, b.action);
  }
  if (m === "POST" && p === "/api/undo") {
    const b = parseBody(z.object({ messageId: z.number().int().optional() }), await readJson(req));
    return { text: await pipeline.undo(u, b.messageId) };
  }
  // Напоминание — про одно занятие, у которого может и не быть исходного ответа (создано вручную, копия повтора).
  const notice = p.match(/^\/api\/events\/([1-9]\d*)\/notice$/);
  if (m === "POST" && notice) {
    const b = parseBody(noticeBody, await readJson(req));
    const eventId = Number(notice[1]);
    if (!Number.isSafeInteger(eventId)) throw new HttpError(400, "неверный номер плана");
    const text = "text" in b ? b.text : "title" in b.set ? `название «${b.set.title}»` : [b.set.date_iso, b.set.time].filter(Boolean).join(" ");
    const r = await pipeline.correct(u, { eventId, seen: b.seen, replyTo: "text" in b ? b.replyTo : undefined }, text, {
      sourceId: b.id, client, target: `events:${eventId}`, ...("set" in b ? { manual: { seen: b.seen, set: b.set } } : {}),
    });
    if (!r) throw new HttpError(404, "нет такого плана или уточнения");
    if (r.blocked) return refuse(u, r.blocked, r.text, { messageId: r.messageId });
    if (!r.duplicate && !r.stale) countFeature(u, client, "set" in b ? "correct.manual" : "correct");
    return r;
  }
  // Ручная поправка из меню облачка. Текст только для истории, без запроса к модели.
  if (m === "POST" && p === "/api/correct/manual") {
    const { messageId, id, ref, set, seen } = parseBody(manualBody, await readJson(req));
    const text = "title" in set ? `название «${set.title}»` : "time" in set ? set.time ?? "на весь день" : set.due_date ?? "без срока";
    const r = await pipeline.correct(u, messageId, text, { sourceId: id, target: refKey(ref), manual: { set, seen } });
    if (!r) throw new HttpError(404, "нет такого ответа");
    return r;
  }
  // Поправка словами меняет только записи ответа messageId. Если выбрана карточка (target), модель получает только её.
  if (m === "POST" && p === "/api/correct") {
    const b = parseBody(
      z.object({
        messageId: z.number().int(), text: z.string().trim().min(1).max(500), id: z.string().min(1).max(80).optional(),
        target: z.string().regex(/^(events|tasks|money|metrics|diary|notes|dates|habits):[1-9]\d*$/).optional(),
      }),
      await readJson(req),
    );
    const r = await pipeline.correct(u, b.messageId, b.text, { sourceId: b.id ?? crypto.randomUUID(), client, target: b.target });
    if (!r) throw new HttpError(404, "нет такого ответа");
    if (r.blocked) return refuse(u, r.blocked, r.text, { messageId: r.messageId });
    return r;
  }
  return NEXT;
}
