// Настройки виджета в учётной записи (пачка 9 ревью, И-02, решение 64): вид и поведение виджета, горячие клавиши и список игр
// хранятся на сервере и сами приходят на новый ПК после входа. Место окна, высота панели, монитор, автозапуск, адрес сервера, вход
// и согласие на учёт времени — только на своём ПК (desktop/src/main.js, каталог 05, «Настройки виджета в учётной записи»).
// Хранение — kv deskprefs:<id> (без шага схемы): { rev, at, prefs, revs }. rev растёт с каждой принятой правкой, revs[ключ] — при
// какой rev ключ меняли последний раз. Программа шлёт правку с base — rev, которую видела последней: ключ, который на сервере
// меняли позже base (на другом ПК), не перезаписывается (kept) — правка, сделанная без связи, не затирает более новую.
import { z } from "zod";
import type { Store } from "./db.ts";

const oneOf = <T extends string>(...v: [T, ...T[]]) => z.enum(v);
const secs = z.number().int().min(3).max(60);
// Сочетание клавиш — строка Electron, как KEY_OK в main.js; пустая — выключено.
const KEY = z.string().max(60).regex(/^$|^((Control|Alt|Shift|Super)\+){1,3}([A-Z0-9]|F([1-9]|1[0-9]|2[0-4])|Space|Up|Down|Left|Right|Home|End|PageUp|PageDown|Insert|Delete|Backspace|Tab|Enter)$|^F([1-9]|1[0-9]|2[0-4])$/);
/** Сколько программ в списке игр и длина имени (имя .exe; с запасом). */
export const DESK_GAMES_MAX = 400;
export const DESK_GAME_LEN = 200;

/** Известные ключи и их типы — копия WIDGET_PREFS из desktop/src/main.js (без show — виджет на экране этого ПК, и weatherMorning —
 *  «погода утром» переезжает в «Персонализацию», И-05), плюс keys (горячие клавиши), games (список игр учёта времени) и skip
 *  («Не считать», И-03).
 *  Неизвестный ключ или не тот тип — 400: произвольный JSON не принимается. */
export const DeskPrefs = z.object({
  opacity: z.number().min(0.4).max(1),
  side: oneOf("left", "right", "none"),
  size: oneOf("s", "m", "l"),
  plans: oneOf("list", "off"),
  dateLead: oneOf("0", "1", "3", "7"),
  doneTasks: oneOf("keep", "hide"),
  laterTasks: oneOf("hide", "show"),
  taskReminder: z.boolean(),
  proposalWait: secs,
  clashWait: secs,
  mute: z.boolean(),
  typing: oneOf("sound", "quiet", "off"),
  typeSpeed: oneOf("slow", "normal", "fast"),
  accent: oneOf("violet", "blue", "green", "pink", "amber"),
  textSize: oneOf("s", "m", "l"),
  taskCount: z.number().int().min(1).max(500),
  doneHabits: oneOf("dim", "hide"),
  napDay: z.boolean(),
  // Старые ПК продолжают присылать настройки сна по бездействию.
  napAfter: z.union([z.literal(0), z.literal(5), z.literal(15), z.literal(30), z.literal(60)]),
  napNight: z.boolean(),
  napRecap: z.boolean(),
  napFold: z.boolean(),
  popSound: oneOf("bubble", "chime", "off"),
  volume: z.number().int().min(0).max(150),
  fx: oneOf("quiet", "normal", "festive"),
  xpBar: oneOf("always", "event", "off"),
  weatherChip: oneOf("noon", "day", "off"),
  sections: z.object({ next: z.boolean(), habits: z.boolean(), tasks: z.boolean() }).partial().strict(),
  keys: z.object({ quick: KEY, grab: KEY }).partial().strict(),
  games: z.array(z.string().trim().min(1).max(DESK_GAME_LEN)).max(DESK_GAMES_MAX),
  // «Не считать» учёта времени (пачка 9 ревью, И-03): имена программ и сайтов, как в списке «Обзор → Компьютер».
  skip: z.array(z.string().trim().min(1).max(DESK_GAME_LEN)).max(DESK_GAMES_MAX),
}).partial().strict();
export type DeskPrefsT = z.infer<typeof DeskPrefs>;
// bases — своя base у ключа: какую правку сервера ПК видел, когда этот ключ поменяли у себя (правка без связи: пока она ждала,
// ПК успел взять с сервера другие ключи и знает более позднюю rev, но не про этот ключ).
const Rev = z.number().int().min(0);
export const DeskPrefsBody = z.object({ base: Rev, bases: z.record(z.string().max(40), Rev).optional(), prefs: DeskPrefs }).strict();
/** Наибольший размер тела запроса, байт: 400 имён по 200 знаков с запасом. */
export const DESK_PREFS_BODY_MAX = 120_000;

type Saved = { rev: number; at: string | null; prefs: DeskPrefsT; revs: Record<string, number> };
const key = (userId: number) => `deskprefs:${userId}`;
// Номер правки — в памяти (на каждый Store свой): GET /api/sync отдаёт его каждые 5 с, без чтения базы.
const revs = new WeakMap<Store, Map<number, number>>();
const revCache = (store: Store) => { let m = revs.get(store); if (!m) revs.set(store, (m = new Map())); return m; };

async function load(store: Store, userId: number): Promise<Saved> {
  let s: Partial<Saved> = {};
  try { s = JSON.parse((await store.kvGet(key(userId))) ?? "{}") ?? {}; } catch { /* испорчено — как пусто */ }
  const ok = DeskPrefs.safeParse(s.prefs ?? {});
  const out: Saved = { rev: Number.isInteger(s.rev) ? Number(s.rev) : 0, at: typeof s.at === "string" ? s.at : null, prefs: ok.success ? ok.data : {}, revs: s.revs && typeof s.revs === "object" ? s.revs : {} };
  revCache(store).set(userId, out.rev);
  return out;
}
const view = (userId: number, s: Saved) => ({ user: userId, rev: s.rev, at: s.at, prefs: s.prefs });

/** Номер последней правки настроек виджета (0 — их на сервере ещё нет): для GET /api/sync. */
export async function deskPrefsRev(store: Store, userId: number): Promise<number> {
  return revCache(store).get(userId) ?? (await load(store, userId)).rev;
}
/** GET /api/desktop/prefs. */
export async function deskPrefsGet(store: Store, userId: number) {
  return view(userId, await load(store, userId));
}

// Правки одного человека — по очереди (прочитать, сложить, записать), иначе две программы разом потеряли бы одну из правок.
const queue = new Map<number, Promise<unknown>>();
/** POST /api/desktop/prefs: принять известные ключи. Ключ, который на сервере меняли после base, остаётся серверным (kept). */
export function deskPrefsSet(store: Store, userId: number, body: z.infer<typeof DeskPrefsBody>, now = new Date()) {
  const run = (queue.get(userId) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const s = await load(store, userId);
    const applied: string[] = [], kept: string[] = [];
    const next: Record<string, unknown> = { ...s.prefs };
    for (const [k, v] of Object.entries(body.prefs)) {
      if (v === undefined) continue;
      if ((s.revs[k] ?? 0) > (body.bases?.[k] ?? body.base)) { kept.push(k); continue; }
      const val = k === "sections" || k === "keys" ? { ...(next[k] as object | undefined), ...(v as object) } : v;
      if (JSON.stringify(val) === JSON.stringify(next[k])) continue;
      next[k] = val;
      applied.push(k);
    }
    if (applied.length) {
      s.rev += 1;
      s.at = now.toISOString();
      s.prefs = next as DeskPrefsT;
      for (const k of applied) s.revs[k] = s.rev;
      await store.kvSet(key(userId), JSON.stringify(s));
      revCache(store).set(userId, s.rev);
    }
    return { ...view(userId, s), kept };
  });
  queue.set(userId, run);
  void run.finally(() => { if (queue.get(userId) === run) queue.delete(userId); }).catch(() => {});
  return run;
}
