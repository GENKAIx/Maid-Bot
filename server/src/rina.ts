import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ALBUM } from "./album.ts";
import type { RinaDraftRow, Store } from "./db.ts";

// «Редактор Рины» (30.11.2026, админка → «Промпты» → «Редактор Рины»): реакции (позы, секунды, звуки, шансы) и наборы фраз
// программы на ПК правятся без выпуска. Значения «как в коде» (версия 0) — только в desktop/renderer/rina-default.js (программа
// подключает его в widget.html, сервер читает тот же файл как JSON). Владелец правит один общий черновик (rina_draft, шаг 43),
// публикация — новая версия в rina_versions (1, 2, …); действует версия с наибольшим номером, ни одной — v0. Возврат версии K —
// её тело в черновик и обычная публикация (source 'restore', from_version K): история линейная, как у тарифов.
// Программа узнаёт о новой версии по полю rina (тег) в /api/today и берёт набор с GET /api/rina (ETag, 304); сливает его с
// RINA_DEFAULT по ключам (rinaset.js) — что неверно или незнакомо этой версии программы, берётся из умолчания.
// Кэш процесса перечитывается раз в RINA_RELOAD_MS (watchRina в index.ts) и сразу после публикации на этом процессе — как prompts.ts.
// В журнал админа — только номера версий (rina_publish «v3», rina_restore «v1 → черновик»), без текстов фраз.

export const RINA_RELOAD_MS = 60_000;
/** Самое большое тело набора (черновик и версия), байт JSON. */
export const RINA_BODY_MAX = 300_000;
/** Секунды шага, где они правятся. */
export const RINA_SEC_MIN = 0.5, RINA_SEC_MAX = 1800;
/** Длина фразы: дольше 90 видимых знаков — жёлтое (не влезает в облачко), дольше 200 — красное. */
export const RINA_PHRASE_SOFT = 90, RINA_PHRASE_MAX = 200;
const RINA_ACK_MAX = 16;
export const RINA_STEPS_MAX = 3, RINA_PICS_MAX = 8;

const here = path.dirname(fileURLToPath(import.meta.url));
/** desktop/renderer/rina-default.js — от server/src два уровня вверх (и в репозитории, и в образе /app: Dockerfile копирует renderer). */
export const RINA_DEFAULT_FILE = path.resolve(here, "..", "..", "desktop", "renderer", "rina-default.js");

export interface RinaPic { name: string; chance: number }
export interface RinaStep { pics: RinaPic[]; sec: number }
export interface RinaEvent { on: boolean; steps: RinaStep[]; sound: string; chance?: number }
export interface RinaPhrase { t: string; m?: string; h?: [number, number]; day?: "good" | "bad" }
export interface RinaBody { v: number; events: Record<string, RinaEvent>; phrases: Record<string, RinaPhrase[]> }
export interface RinaEventMeta { group: string; title: string; where: string; src: string; kind: "react" | "bubble" | "base"; chance?: boolean; fixed?: string[] }
export interface RinaMeta {
  groups: { id: string; title: string }[];
  events: Record<string, RinaEventMeta>;
  phrases: Record<string, { title: string; where: string; vars: string[] }>;
  poses: string[];
  sounds: string[];
}
export interface RinaDefault extends RinaBody { meta: RinaMeta }
export interface RinaProblem { level: "red" | "yellow"; path: string; text: string }

/** Разобрать rina-default.js: после «window.RINA_DEFAULT =» — строгий JSON до последней «;». */
export function parseRinaDefault(text: string): RinaDefault {
  const at = text.indexOf("window.RINA_DEFAULT =");
  if (at < 0) throw new Error("[rina] в rina-default.js нет window.RINA_DEFAULT");
  const d = JSON.parse(text.slice(text.indexOf("{", at), text.lastIndexOf(";"))) as RinaDefault;
  if (!d || typeof d !== "object" || !d.events || !d.phrases || !d.meta) throw new Error("[rina] rina-default.js: нет events / phrases / meta");
  return d;
}

let defaults: RinaDefault | null = null;
/** Набор «как в коде» целиком, с meta (читается из файла один раз на процесс). */
export function rinaDefaults(): RinaDefault {
  return (defaults ??= parseRinaDefault(fs.readFileSync(RINA_DEFAULT_FILE, "utf8")));
}
/** Тело версии 0: RINA_DEFAULT без meta. */
export function defaultBody(): RinaBody {
  const d = rinaDefaults();
  return { v: d.v, events: d.events, phrases: d.phrases };
}

/** JSON с ключами по алфавиту (порядок в массивах — как есть): одно и то же тело — одна и та же строка и один hash. */
export function canonRina(x: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])]));
    return v;
  };
  return JSON.stringify(sort(x));
}
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
/** Тег версии: «<номер>:<sha256(body) первые 16>». */
export const rinaTagOf = (version: number, hash: string) => `${version}:${hash.slice(0, 16)}`;

// ——— Проверка набора (сервер — главная; админка показывает её итог из ответов).

const POSES = new Set<string>(ALBUM);
const isObj = (x: unknown): x is Record<string, unknown> => Boolean(x) && typeof x === "object" && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
/** Видимый текст фразы: без разметки [слово]…[/]. */
export const visibleText = (t: string) => t.replace(/\[[^[\]]*\]/g, "");
/** Разметка [эффект]слово[/]: каждой открывающей — своя закрывающая, без вложений и лишних скобок (wordfx.js). */
export function markupOk(t: string): boolean {
  let open = false;
  for (const tok of t.match(/\[[^[\]]*\]|[[\]]/g) ?? []) {
    if (tok === "[" || tok === "]" || tok === "[]") return false;
    if (tok === "[/]") {
      if (!open) return false;
      open = false;
    } else if (open) return false;
    else open = true;
  }
  return !open;
}
/** Подходит ли фраза к часу — как lineFits в lines.js: [a, b) с переходом через полночь, a = b — всегда. */
const hourFits = (h: [number, number], hour: number) => {
  const [a, b] = h;
  return !(a < b ? hour < a || hour >= b : hour < a && hour >= b);
};
/** Правится ли поле события (kind и fixed из meta). */
export function rinaEditable(m: RinaEventMeta, field: "on" | "pics" | "sec" | "sound" | "chance"): boolean {
  if (m.fixed?.includes(field)) return false;
  if (field === "pics") return true;
  if (field === "on") return m.kind !== "base";
  if (field === "chance") return m.kind === "react" && Boolean(m.chance);
  return m.kind === "react";
}

/** Проблемы набора: красное не даёт опубликовать, жёлтое подсказывает. Событий и наборов, которых нет в теле, — нет и проблем
 *  (программа берёт их из умолчания). Поля, которые у события не правятся, не проверяются (программа их не берёт). */
export function checkRina(body: unknown, def: RinaDefault = rinaDefaults()): RinaProblem[] {
  const out: RinaProblem[] = [];
  // Только свои ключи: «constructor», «__proto__» и прочее из прототипа — не события и не наборы.
  const own = <T>(o: Record<string, T>, k: string): T | undefined => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
  const red = (p: string, text: string) => out.push({ level: "red", path: p, text });
  const yellow = (p: string, text: string) => out.push({ level: "yellow", path: p, text });
  if (!isObj(body)) {
    red("", "набор — не объект");
    return out;
  }
  if (body.v !== def.v) red("v", `неизвестный формат набора (v ${JSON.stringify(body.v)}, нужен ${def.v})`);
  const sounds = new Set(["auto", "none", ...def.meta.sounds.map((s) => `file:${s}`)]);

  let events: Record<string, unknown> = {};
  if (isObj(body.events)) events = body.events;
  else red("events", "events — не объект");
  for (const [id, e] of Object.entries(events)) {
    const m = own(def.meta.events, id);
    const at = `events.${id}`;
    if (!m) { red(at, `неизвестное событие «${id}»`); continue; }
    const name = `«${m.title}»`;
    if (!isObj(e)) { red(at, `${name}: не объект`); continue; }
    if (rinaEditable(m, "on") && typeof e.on !== "boolean") red(`${at}.on`, `${name}: «включено» — да или нет`);
    if (m.kind === "base" && e.on === false) red(`${at}.on`, `${name}: основу нельзя выключить`);
    const steps = e.steps;
    const most = m.kind === "react" ? RINA_STEPS_MAX : 1;
    if (!Array.isArray(steps) || !steps.length || steps.length > most) {
      red(`${at}.steps`, `${name}: шагов должно быть ${most === 1 ? "ровно 1" : `от 1 до ${most}`}`);
    } else {
      steps.forEach((s, i) => {
        const sp = `${at}.steps.${i}`, sn = `${name}, шаг ${i + 1}`;
        if (!isObj(s)) return void red(sp, `${sn}: не объект`);
        const pics = s.pics;
        if (!Array.isArray(pics) || !pics.length || pics.length > RINA_PICS_MAX) red(`${sp}.pics`, `${sn}: картинок должно быть от 1 до ${RINA_PICS_MAX}`);
        else {
          pics.forEach((p, j) => {
            const pp = `${sp}.pics.${j}`;
            if (!isObj(p)) return void red(pp, `${sn}: картинка ${j + 1} — не объект`);
            if (typeof p.name !== "string" || !POSES.has(p.name)) red(`${pp}.name`, `${sn}: нет такой позы «${String(p.name)}»`);
            if (!isNum(p.chance) || p.chance <= 0) red(`${pp}.chance`, `${sn}: шанс картинки «${String(p.name)}» должен быть больше 0`);
          });
        }
        if (rinaEditable(m, "sec") && (!isNum(s.sec) || s.sec < RINA_SEC_MIN || s.sec > RINA_SEC_MAX)) {
          red(`${sp}.sec`, `${sn}: секунды — от ${RINA_SEC_MIN} до ${RINA_SEC_MAX}`);
        }
      });
    }
    if (rinaEditable(m, "sound") && (typeof e.sound !== "string" || !sounds.has(e.sound))) red(`${at}.sound`, `${name}: неизвестный звук «${String(e.sound)}»`);
    if (rinaEditable(m, "chance")) {
      if (!isNum(e.chance) || e.chance < 0 || e.chance > 1) red(`${at}.chance`, `${name}: шанс события — от 0 до 1`);
    } else if (e.chance !== undefined && m.kind === "react" && !m.fixed?.includes("chance")) red(`${at}.chance`, `${name}: у этого события нет шанса`);
  }
  // Группа, где выключено всё, что можно выключить (основа не в счёт).
  for (const g of def.meta.groups) {
    const ids = Object.keys(def.meta.events).filter((id) => def.meta.events[id].group === g.id && rinaEditable(def.meta.events[id], "on"));
    if (!ids.length) continue;
    const onOf = (id: string) => {
      const e = own(events, id);
      return isObj(e) && typeof e.on === "boolean" ? e.on : own(def.events, id)?.on !== false;
    };
    if (ids.every((id) => !onOf(id))) yellow(`groups.${g.id}`, `«${g.title}»: выключены все события группы`);
  }

  let phrases: Record<string, unknown> = {};
  if (isObj(body.phrases)) phrases = body.phrases;
  else red("phrases", "phrases — не объект");
  for (const [key, list] of Object.entries(phrases)) {
    const pm = own(def.meta.phrases, key);
    const at = `phrases.${key}`;
    if (!pm) { red(at, `неизвестный набор фраз «${key}»`); continue; }
    const name = `«${pm.title}»`;
    if (!Array.isArray(list) || !list.length) { red(at, `${name}: набор пуст`); continue; }
    const hours: [number, number][] = [];
    let always = false;
    list.forEach((p, i) => {
      const pp = `${at}.${i}`, pn = `${name}, фраза ${i + 1}`;
      if (!isObj(p)) return void red(pp, `${pn}: не объект`);
      const t = p.t;
      if (typeof t !== "string" || !t.trim()) red(`${pp}.t`, `${pn}: пустая`);
      else if (key === "softAck") {
        // Подпись попадает на единственную кнопку. Эффекты и подстановки доступны только в самой реплике.
        if (Array.from(t).length > RINA_ACK_MAX || /[\[\]{}<>\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(t)) {
          red(`${pp}.t`, `${pn}: напишите до ${RINA_ACK_MAX} знаков в одну строку без разметки`);
        }
      } else {
        if (t.length > RINA_PHRASE_MAX) red(`${pp}.t`, `${pn}: длиннее ${RINA_PHRASE_MAX} знаков`);
        else if (visibleText(t).length > RINA_PHRASE_SOFT) yellow(`${pp}.t`, `${pn}: длиннее ${RINA_PHRASE_SOFT} знаков — облачко будет большим`);
        if (!markupOk(t)) red(`${pp}.t`, `${pn}: разметка [эффект]…[/] не закрыта или вложена`);
        for (const v of t.matchAll(/\{([^{}]*)\}/g)) {
          if (!pm.vars.includes(v[1])) red(`${pp}.t`, `${pn}: незнакомая подстановка {${v[1]}}` + (pm.vars.length ? ` (можно: ${pm.vars.map((x) => `{${x}}`).join(", ")})` : " (здесь подстановок нет)"));
        }
        if (key.startsWith("soft")) {
          // Подстановка в названии эффекта, например [правка={title}], не заменяет видимое название.
          const visible = visibleText(t);
          for (const v of pm.vars) if (!visible.includes(`{${v}}`)) red(`${pp}.t`, `${pn}: добавьте в текст {${v}}`);
          if (/[{}]/.test(t.replace(/\{[^{}]*\}/g, ""))) red(`${pp}.t`, `${pn}: проверьте фигурные скобки в подстановках`);
        }
      }
      if (p.m !== undefined && (typeof p.m !== "string" || !POSES.has(p.m))) red(`${pp}.m`, `${pn}: нет такой позы «${String(p.m)}»`);
      if (p.h !== undefined) {
        const h = p.h;
        if (!Array.isArray(h) || h.length !== 2 || !h.every((x) => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 24)) red(`${pp}.h`, `${pn}: часы — два целых числа от 0 до 24`);
        else hours.push(h as [number, number]);
      } else always = true;
      if (p.day !== undefined && p.day !== "good" && p.day !== "bad") red(`${pp}.day`, `${pn}: день — «good» или «bad»`);
    });
    if (hours.length && !always) {
      const silent = Array.from({ length: 24 }, (_, h) => h).filter((h) => !hours.some((x) => hourFits(x, h)));
      if (silent.length) yellow(at, `${name}: в часы ${silent.join(", ")} нет фразы к часу — звучат любые из набора`);
    }
  }
  return out;
}
const hasRed = (ps: RinaProblem[]) => ps.some((p) => p.level === "red");

// ——— Кэш процесса: действующая версия.

interface Live { version: number; body: string; hash: string; tag: string; at: string | null }
let zero: Live | null = null;
function zeroLive(): Live {
  if (!zero) {
    const body = canonRina(defaultBody());
    const hash = sha(body);
    zero = { version: 0, body, hash, tag: rinaTagOf(0, hash), at: null };
  }
  return zero;
}
let live: Live | null = null;
let loadedAt = -Infinity;
let started = 0, applied = 0;

/** Действующая версия из кэша (до первого чтения базы — v0). */
export const rinaLive = (): Live => live ?? zeroLive();
/** Тег действующей версии — поле rina в /api/today. */
export const rinaTag = (): string => rinaLive().tag;

/** Только для тестов: кэш — «как в коде» (до следующего loadRina). */
export function resetRina(): void {
  live = null;
  loadedAt = -Infinity;
}

/** Действующая версия прямо из базы: наибольший номер; ни одной — v0. */
async function activeOf(store: Store): Promise<Live> {
  const r = await store.rinaLatest();
  if (!r) return zeroLive();
  return { version: r.version, body: r.body, hash: r.hash, tag: rinaTagOf(r.version, r.hash), at: r.created_at };
}

/** Перечитать сейчас; чтение, начатое раньше уже применённого, — мимо (как loadPrompts). */
export async function loadRina(store: Store, now = Date.now()): Promise<void> {
  const my = ++started;
  const a = await activeOf(store);
  if (my > applied) {
    applied = my;
    live = a;
    loadedAt = now;
  }
}
/** Перечитать, если с прошлого чтения прошло RINA_RELOAD_MS; true — перечитали. */
export async function refreshRina(store: Store, now = Date.now()): Promise<boolean> {
  if (now - loadedAt < RINA_RELOAD_MS) return false;
  await loadRina(store, now);
  return true;
}
/** Перечитывать раз в минуту (index.ts). Возвращает «остановить». */
export function watchRina(store: Store, clock: () => number = Date.now): () => void {
  const t = setInterval(() => void refreshRina(store, clock()).catch((e) => console.error("[rina]", (e as Error).message)), RINA_RELOAD_MS / 4);
  t.unref?.();
  return () => clearInterval(t);
}

/** GET /api/rina: действующий набор. */
export function rinaPublic() {
  const a = rinaLive();
  return { version: a.version, tag: a.tag, body: JSON.parse(a.body) as RinaBody };
}

// ——— Админка.

export class RinaError extends Error {
  constructor(readonly status: number, message: string, readonly extra?: Record<string, unknown>) { super(message); }
}

/** Правки на этом процессе — по одной. */
let saveLock: Promise<unknown> = Promise.resolve();
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const r = saveLock.then(fn, fn);
  saveLock = r.catch(() => {});
  return r;
}

/** Причина публикации — как в «Промптах»: 3–300 знаков, без служебных знаков. */
const needReason = (reason: unknown): string => {
  const r = typeof reason === "string" ? reason.trim() : "";
  if (r.length < 3) throw new RinaError(400, "напишите причину (хотя бы 3 знака)");
  if (r.length > 300) throw new RinaError(400, "причина — не длиннее 300 знаков");
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f‪-‮⁦-⁩]/.test(r)) throw new RinaError(400, "в причине служебные знаки");
  return r;
};
const fields = (body: unknown) => (isObj(body) ? body : {}) as Record<string, unknown>;
const MAX_VERSION = 2_147_483_647;
const needInt = (x: unknown, what: string) => {
  if (typeof x !== "number" || !Number.isSafeInteger(x) || x < 0 || x > MAX_VERSION) throw new RinaError(400, `нужен ${what}`);
  return x;
};

/** Тело из запроса: только v / events / phrases (meta и прочее — мимо); строка JSON — по алфавиту ключей. */
function bodyText(x: unknown): string {
  if (!isObj(x) || !isObj(x.events) || !isObj(x.phrases)) throw new RinaError(400, "набор — объект { v, events, phrases }");
  const text = canonRina({ v: x.v, events: x.events, phrases: x.phrases });
  if (Buffer.byteLength(text) > RINA_BODY_MAX) throw new RinaError(413, `набор больше ${RINA_BODY_MAX} байт`);
  return text;
}
/** Черновик; нет — создаётся из действующей версии (rev 1). */
async function ensureDraft(store: Store, by: number, now: Date): Promise<RinaDraftRow> {
  const d = await store.rinaDraft();
  if (d) return d;
  const a = await activeOf(store);
  await store.createRinaDraft(a.body, a.version, now.toISOString(), by);
  return (await store.rinaDraft())!;
}
const same = (a: string, b: string) => a === b || canonRina(JSON.parse(a)) === canonRina(JSON.parse(b));

/** Раздел «Редактор Рины» (GET /api/admin/rina): черновик, действующая версия, история без тел, умолчание с meta, проверка. */
export async function rinaView(store: Store, by: number, now = new Date()) {
  const d = await ensureDraft(store, by, now);
  const a = await activeOf(store);
  const draft = JSON.parse(d.body) as unknown;
  return {
    draft: { body: draft, rev: d.rev, base_version: d.base_version, updated_at: d.updated_at },
    published: a.version > 0 ? { version: a.version, tag: a.tag, at: a.at } : null,
    versions: (await store.rinaVersions()).map((v) => ({ version: v.version, at: v.created_at, reason: v.reason, source: v.source, from_version: v.from_version })),
    defaults: rinaDefaults(),
    problems: checkRina(draft),
    differs: !same(d.body, a.body),
  };
}

/** Сохранить черновик (PUT /api/admin/rina/draft { body, rev }): проверка мягкая, в журнал не пишется. Чужой rev — 409. */
export async function saveRinaDraft(store: Store, by: number, input: unknown, now = new Date()) {
  const b = fields(input);
  const rev = needInt(b.rev, "rev черновика");
  const text = bodyText(b.body);
  return locked(async () => {
    const d = await ensureDraft(store, by, now);
    const clash = (cur: number) => new RinaError(409, "черновик изменили в другом окне — загрузите заново", { rev: cur });
    if (d.rev !== rev) throw clash(d.rev);
    const next = await store.saveRinaDraft(text, d.base_version, rev, now.toISOString(), by);
    if (next === null) throw clash((await store.rinaDraft())?.rev ?? rev);
    const a = await activeOf(store);
    return { rev: next, problems: checkRina(JSON.parse(text)), differs: !same(text, a.body) };
  });
}

/** Нарушение UNIQUE: sqlite — текст ошибки, Postgres — код 23505. */
function isUniqueClash(e: unknown): boolean {
  const x = e as { code?: unknown; message?: unknown } | null;
  return x?.code === "23505" || /UNIQUE constraint|duplicate key/i.test(String(x?.message ?? ""));
}

/** Опубликовать черновик (POST /api/admin/rina/publish { reason, rev }): версия MAX+1, сразу действует. Тело черновика совпало с
 *  прежней версией (или с «как в коде») — это возврат: source 'restore', from_version — её номер. */
export async function publishRina(store: Store, by: number, input: unknown, now = new Date()) {
  const b = fields(input);
  const why = needReason(b.reason);
  const rev = needInt(b.rev, "rev черновика");
  await locked(async () => {
    const d = await ensureDraft(store, by, now);
    if (d.rev !== rev) throw new RinaError(409, "черновик изменили в другом окне — загрузите заново", { rev: d.rev });
    const problems = checkRina(JSON.parse(d.body));
    if (hasRed(problems)) throw new RinaError(400, "в черновике ошибки — опубликовать нельзя", { problems: problems.filter((p) => p.level === "red") });
    const a = await activeOf(store);
    if (same(d.body, a.body)) throw new RinaError(400, "Черновик совпадает с опубликованным");
    const text = canonRina(JSON.parse(d.body));
    const hash = sha(text);
    const from = hash === zeroLive().hash ? 0 : await store.rinaVersionByHash(hash);
    const n = await store.addRinaVersion({
      body: text, hash, at: now.toISOString(), by, reason: why, source: from === undefined ? "publish" : "restore", from_version: from ?? null,
    }).catch((e: unknown) => {
      // Другая копия сервера опубликовала версию с тем же номером одновременно (UNIQUE version).
      if (isUniqueClash(e)) throw new RinaError(409, "набор только что опубликовали — обновите страницу");
      throw e;
    });
    await store.saveRinaDraft(text, n, d.rev, now.toISOString(), by);
    await store.addAdminLog(by, "rina_publish", `v${n}`, now, why);
    await loadRina(store, now.getTime());
  });
  return rinaView(store, by, now);
}

/** Тело версии version (0 — «как в коде») строкой; нет такой — 404. */
async function versionText(store: Store, version: number): Promise<string> {
  if (version === 0) return zeroLive().body;
  const r = await store.rinaVersion(version);
  if (!r) throw new RinaError(404, `нет версии v${version}`);
  return r.body;
}

/** Вернуть версию в черновик (POST /api/admin/rina/restore { version }; 0 — «как в коде»): rev+1, журнал rina_restore. */
export async function restoreRina(store: Store, by: number, input: unknown, now = new Date()) {
  const version = needInt(fields(input).version, "номер версии");
  const text = await versionText(store, version);
  await locked(async () => {
    const a = await activeOf(store);
    for (let i = 0; i < 3; i++) {
      const d = await ensureDraft(store, by, now);
      if ((await store.saveRinaDraft(text, a.version, d.rev, now.toISOString(), by)) !== null) {
        await store.addAdminLog(by, "rina_restore", `v${version} → черновик`, now);
        return;
      }
    }
    throw new RinaError(409, "черновик изменили в другом окне — загрузите заново");
  });
  return rinaView(store, by, now);
}

/** Тело одной версии (GET /api/admin/rina/versions/<n>). */
export async function rinaVersionView(store: Store, version: number) {
  return { version, body: JSON.parse(await versionText(store, needInt(version, "номер версии"))) as RinaBody };
}
