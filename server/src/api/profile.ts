import { z } from "zod";
import { ALBUM, albumOf, albumSee } from "../album.ts";
import { decideTrait, profileView, saveProfile, sameTrait, steamAvatar, traitCategory, traitView, AVATAR_MAX } from "../profile.ts";
import { RATE_MAX, rateDay } from "../scheduler.ts";
import { HttpError, readJson, parseBody } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";

// Профиль: уровень и характеристики, аватар Steam, альбом реакций, оценка дня, закономерности, рисунки.

/** Профиль, Steam, альбом, оценка дня, закономерности, рисунки. */
export async function profileRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, m, u, today } = r;
  const { store } = c;
  // Профиль как в RPG: уровень за дела, характеристики, дебафы и бафы, найденные закономерности.
  if (m === "GET" && p === "/api/profile") return profileView(store, u, today);
  if (m === "POST" && p === "/api/profile") {
    const b = parseBody(z.object({
      title: z.string().trim().max(40).optional(), height: z.number().nullable().optional(), birthday: z.string().max(10).optional(), avatar: z.string().max(AVATAR_MAX * 1.4).optional(),
    }), await readJson(req, 700_000));
    try { await saveProfile(store, u.id, b); } catch (e) { throw new HttpError(400, (e as Error).message); }
    return profileView(store, u, today);
  }
  // Аватар из Steam: ссылка на профиль → его картинка 184×184 становится аватаром (ключ API не нужен).
  if (m === "POST" && p === "/api/profile/steam") {
    const b = parseBody(z.object({ link: z.string().trim().min(2).max(200) }), await readJson(req, 4_000));
    try {
      const s = await steamAvatar(b.link);
      await saveProfile(store, u.id, { avatar: s.avatar, steam: s.steam });
    } catch (e) { throw new HttpError(400, (e as Error).message); }
    return profileView(store, u, today);
  }
  // Альбом реакций: что из анимаций горничной уже видели (виджет шлёт имя при первом показе, сайт рисует альбом).
  if (m === "GET" && p === "/api/album") return { seen: await albumOf(store, u.id), total: ALBUM.length };
  if (m === "POST" && p === "/api/album") {
    const b = parseBody(z.object({ moods: z.array(z.enum(ALBUM)).min(1).max(ALBUM.length) }), await readJson(req));
    return albumSee(store, u.id, b.moods);
  }
  // Оценка дня — звезда (от 1 до 10) под вечерним итогом в виджете.
  if (m === "POST" && p === "/api/rate") {
    const b = parseBody(z.object({
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      value: z.number().int().min(1).max(RATE_MAX),
    }), await readJson(req));
    return { text: await rateDay(store, u, b.day, b.value) };
  }
  if (m === "POST" && p === "/api/traits") {
    const b = parseBody(z.object({
      kind: z.enum(["debuff", "buff"]).default("debuff"), category: z.string().max(20).optional(),
      title: z.string().trim().min(1).max(60), note: z.string().trim().max(200).default(""),
    }), await readJson(req));
    const had = sameTrait(await store.traitsOf(u.id), b.title);
    if (had && had.status === "active") throw new HttpError(409, "такой уже есть");
    if (had) await store.updateTrait(had.id, { status: "active", kind: b.kind, category: traitCategory(b.category), note: b.note || had.note });
    else await store.addTrait({ user_id: u.id, kind: b.kind, category: traitCategory(b.category), title: b.title, note: b.note, source: "user", status: "active", evidence: "[]", message_id: null });
    return profileView(store, u, today);
  }
  // Нарисованная картинка (pipeline.drawFor): виджет хранит в переписке только id и догружает её отсюда.
  const drawingRow = p.match(/^\/api\/drawings\/(\d+)$/);
  if (m === "GET" && drawingRow) {
    const d = await store.drawing(Number(drawingRow[1]));
    if (!d || d.user_id !== u.id) throw new HttpError(404, "нет такой картинки");
    // Картинка файлом (шаг 55), а файла нет (стёрт, папка не подключена) — тоже «нет», а не пустая картинка.
    if (!d.data) throw new HttpError(404, "картинка не найдена");
    return { id: d.id, mime: d.mime, data: d.data, title: d.title, prompt: d.prompt };
  }
  const traitRow = p.match(/^\/api\/traits\/(\d+)$/);
  if (m === "POST" && traitRow) {
    const b = parseBody(z.object({
      status: z.enum(["active", "declined", "removed"]).optional(), title: z.string().trim().min(1).max(60).optional(), note: z.string().trim().max(200).optional(),
    }), await readJson(req));
    const t = await store.trait(Number(traitRow[1]));
    if (!t || t.user_id !== u.id) throw new HttpError(404, "нет такой черты");
    if (t.status === "suggested" && (b.status === "active" || b.status === "declined")) {
      return { text: await decideTrait(store, u, t.id, b.status === "active"), profile: await profileView(store, u, today) };
    }
    await store.updateTrait(t.id, { status: b.status, title: b.title, note: b.note });
    return { text: "", profile: await profileView(store, u, today), trait: traitView({ ...t, ...b } as typeof t) };
  }
  return NEXT;
}
