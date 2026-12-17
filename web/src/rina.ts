// «Редактор Рины» админки (30.11.2026) без React: формат набора (desktop/renderer/rina-default.js — единственный источник
// значений «как в коде»), вкладка по адресу, где используется поза, видимые знаки фразы, правка черновика, переход к месту
// проблемы. Главная проверка — на сервере (server/src/rina.ts checkRina): экран показывает её problems из ответов, здесь —
// только счёт для подсказок рядом с полем. Тест — web/test/rina.test.ts.

/** Картинка шага: поза из meta.poses и вес — выбор взвешенный, шанс = вес / сумма весов шага. */
export interface RinaPic { name: string; chance: number }
/** Шаг реакции: 1..8 картинок, sec — сколько держать (0.5..1800). */
export interface RinaStep { pics: RinaPic[]; sec: number }
/** Событие: on — включено; sound — "auto" (по картинке), "none", "file:<имя>"; chance — только у событий с броском кубика (0..1). */
export interface RinaEvent { on: boolean; steps: RinaStep[]; sound: string; chance?: number }
/** Фраза набора LINES: t — текст (до 200, с разметкой [крик]…[/] и подстановками {n}), m — поза, h — часы [с, до), day — день. */
export interface RinaPhrase { t: string; m?: string; h?: [number, number]; day?: "good" | "bad" }
/** Тело версии — полный набор (не разница): то, что публикуется и что получает программа на ПК. */
export interface RinaBody { v: number; events: Record<string, RinaEvent>; phrases: Record<string, RinaPhrase[]> }
export type RinaKind = "react" | "bubble" | "base";
export interface RinaEventMeta {
  group: string; title: string; where: string; src: string; kind: RinaKind;
  /** true — у события правится chance; fixed — поля, которые не правятся (например ["sec"] у forget). */
  chance?: boolean; fixed?: string[];
}
export interface RinaMeta {
  groups: { id: string; title: string }[];
  events: Record<string, RinaEventMeta>;
  phrases: Record<string, { title: string; where: string; vars: string[]; pose?: false }>; // pose: false — программа позу фразы не читает
  poses: string[];
  sounds: string[];
}
/** RINA_DEFAULT целиком — версия 0 «как в коде» плюс подписи (meta не публикуется). */
export type RinaDefaults = RinaBody & { meta: RinaMeta };
export interface RinaProblem { level: "red" | "yellow"; path: string; text: string }

// ——— Вкладки: /admin/rina/<вкладка>, голый /admin/rina — «Реакции».
export type RinaTab = "reactions" | "phrases" | "album";
export const RINA_TABS: { id: RinaTab; title: string }[] = [
  { id: "reactions", title: "Реакции" },
  { id: "phrases", title: "Фразы" },
  { id: "album", title: "Альбом" },
];
/** Вкладка из адреса; незнакомая и пустая — «Реакции». */
export function rinaTabOf(path: string): RinaTab {
  const m = /^\/admin\/rina\/([a-z]+)\/?$/.exec(path);
  return RINA_TABS.find((t) => t.id === m?.[1])?.id ?? "reactions";
}
export const rinaTabPath = (t: RinaTab) => `/admin/rina/${t}`;

// ——— Подписи.
export const PHRASE_YELLOW = 90;
export const PHRASE_MAX = 200;
export const ACK_MAX = 16;
export const MAX_STEPS = 3;
export const MAX_PICS = 8;

/** Звук события по-человечески. */
export function soundText(s: string): string {
  if (s === "auto") return "по картинке";
  if (s === "none") return "без звука";
  if (s.startsWith("file:")) return `файл «${s.slice(5)}»`;
  return s;
}
/** Доля картинки в шаге, в процентах (вес / сумма весов); сумма 0 — 0. */
export function picPercent(pics: readonly RinaPic[], j: number): number {
  const sum = pics.reduce((a, p) => a + (p.chance > 0 ? p.chance : 0), 0);
  return sum > 0 && pics[j]?.chance > 0 ? Math.round((pics[j].chance / sum) * 100) : 0;
}
/** Можно ли править поле события (по kind и fixed). */
export function editable(meta: RinaEventMeta, field: "on" | "pics" | "steps" | "sec" | "sound" | "chance"): boolean {
  if (meta.fixed?.includes(field)) return false;
  switch (field) {
    case "pics": return true;
    case "on": return meta.kind !== "base";
    case "chance": return Boolean(meta.chance);
    default: return meta.kind === "react";
  }
}

// ——— Видимые знаки фразы: без разметки слов [крик]…[/] (wordfx.js), подстановки {n} считаются как написаны. Как visibleText
// в server/src/rina.ts: всё в квадратных скобках — разметка.
export function visibleText(t: string): string {
  return t.replace(/\[[^[\]]*\]/g, "");
}
export const visibleLen = (t: string) => Array.from(visibleText(t)).length;
/** Счётчик под фразой: пустая или длиннее 200 — красное, видимых больше 90 — жёлтое. */
export function phraseLevel(t: string): "ok" | "yellow" | "red" {
  if (!t.trim() || t.length > PHRASE_MAX) return "red";
  return visibleLen(t) > PHRASE_YELLOW ? "yellow" : "ok";
}

// ——— Событие и набор в черновике: чего нет в теле — берётся из умолчания (как сливает программа, rinaset.js).
export const eventOf = (body: RinaBody, def: RinaBody, id: string): RinaEvent | undefined => body.events[id] ?? def.events[id];
export const phrasesOf = (body: RinaBody, def: RinaBody, key: string): RinaPhrase[] => body.phrases[key] ?? def.phrases[key] ?? [];

// Примеры для редактора. Значения из дел человека сюда не попадают. Как в lines.js,
// за разметку отвечает сама реплика, а не значения подстановок.
const PHRASE_EXAMPLES: Record<string, Record<string, string>> = {
  alarmLeft: { n: "2", m: "5" }, uborkaOffer: { n: "11 давних задач" }, updated: { v: "1.2.3" },
  eveningLeft: { n: "2 задачи" }, habitsAll: { n: "5" }, habitsSalute: { n: "7", what: "неделя подряд" },
  softHabitTime: { title: "Плавание", time: "20:00" }, softHabitTimeTy: { title: "Плавание", time: "20:00" },
  softHabit: { title: "Зарядка" }, softYesterday: { title: "Растяжка" },
  softTask: { title: "Забрать заказ" }, softTaskPast: { title: "Забрать заказ" },
};
const SOFT_LABELS: Record<string, string> = {
  softHabitTime: "Привычка", softHabitTimeTy: "Привычка", softHabit: "Привычка", softYesterday: "Привычка",
  softTask: "Задача", softTasks: "Задачи", softTaskPast: "Задача", softGroup: "Утро", softGroupYesterday: "Утро", softAck: "Привычка",
};
// Когда своей позы у фразы нет, показываем один пример первого шага события из черновика.
const PHRASE_EVENTS: Record<string, string> = {
  pokeMore: "poke_more", annoyed7: "poke_annoyed", annoyed8: "poke_annoyed", annoyed9: "poke_annoyed",
  sulkStart: "poke_sulk_start", sulk: "poke_sulk", pet: "poke_pet", forgive: "poke_forgive",
  uborkaEmpty: "task_uborka_empty", uborkaKept: "task_uborka_kept", uborkaDone: "task_uborka_clean", uborkaMoved: "task_uborka_ok",
  courseDone: "party_course_say", updated: "misc_updated", habitsAll: "party_wave", habitsSalute: "party_salute_say",
  flame7: "party_flame7", flame30: "party_flame30", flame100: "party_flame100",
};
export function phrasePreview(draft: RinaBody, def: RinaDefaults, key: string, ph: RinaPhrase) {
  // Для подписи меняется сама кнопка, а рядом остаётся первая реплика из черновика.
  const label = SOFT_LABELS[key];
  const ack = key === "softAck" ? ph.t : phrasesOf(draft, def, "softAck")[0]?.t;
  const sample = key === "softAck" ? "softHabitTime" : key;
  const template = key === "softAck" ? phrasesOf(draft, def, sample)[0]?.t || "{title} в {time}" : ph.t;
  const vars = PHRASE_EXAMPLES[sample] ?? {};
  const example = template.replace(/\{(\w+)\}/g, (_, k) => Object.hasOwn(vars, k) ? vars[k] : "");
  const group = key === "softGroup" || key === "softGroupYesterday";
  const list = group ? "\nУмыться\nКрем для рук" : key === "softTasks" ? "\nЗабрать заказ\nКупить чай" : "";
  const text = ph.t.trim() ? example + list : "";
  const event = eventOf(draft, def, label ? "notice_buttons" : PHRASE_EVENTS[key]);
  const mood = def.meta.phrases[key]?.pose !== false ? ph.m ?? "neutral"
    : event ? event.on && event.steps[0]?.pics.find((p) => p.chance > 0)?.name
    : key === "pokeThink" ? "think" : undefined;
  const emotion = key === "courseDone" ? "proud" : key === "updated" || key === "back" ? "happy" : "neutral";
  return { kind: "say" as const, text, own: template.includes("[/]"), emotion, mood, pin: true,
    ...(label ? { label, ack: ack?.trim() || "Хорошо" } : {}) };
}

/** Сравнение без учёта порядка ключей (сервер и сайт могут собрать объект по-разному). */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => sameJson(x, (b as unknown[])[i]));
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
/** Что в черновике отличается от опубликованного: события и наборы фраз (для пометки «изменено в черновике»). */
export function draftChanges(draft: RinaBody, pub: RinaBody, def: RinaDefaults): { events: Set<string>; phrases: Set<string> } {
  const events = new Set<string>();
  const phrases = new Set<string>();
  for (const id of Object.keys(def.meta.events)) if (!sameJson(eventOf(draft, def, id), eventOf(pub, def, id))) events.add(id);
  for (const key of Object.keys(def.meta.phrases)) if (!sameJson(phrasesOf(draft, def, key), phrasesOf(pub, def, key))) phrases.add(key);
  return { events, phrases };
}

// ——— «Альбом»: где используется поза — события (любой шаг) и фразы (m) черновика.
export interface PoseUse { events: { id: string; title: string }[]; phrases: { key: string; title: string; n: number }[] }
export function poseUses(draft: RinaBody, def: RinaDefaults): Record<string, PoseUse> {
  const out: Record<string, PoseUse> = {};
  const use = (pose: string) => (out[pose] ??= { events: [], phrases: [] });
  for (const p of def.meta.poses) use(p);
  for (const [id, m] of Object.entries(def.meta.events)) {
    const ev = eventOf(draft, def, id);
    if (!ev) continue;
    for (const name of new Set(ev.steps.flatMap((s) => s.pics.map((p) => p.name)))) use(name).events.push({ id, title: m.title });
  }
  for (const [key, m] of Object.entries(def.meta.phrases)) {
    if (m.pose === false) continue; // поза фраз этого набора не показывается — не считать
    const count: Record<string, number> = {};
    for (const ph of phrasesOf(draft, def, key)) if (ph.m) count[ph.m] = (count[ph.m] ?? 0) + 1;
    for (const [pose, n] of Object.entries(count)) use(pose).phrases.push({ key, title: m.title, n });
  }
  return out;
}

// ——— Список событий вкладки «Реакции»: группа или поиск по названию (поиск — по всем группам).
export function eventRows(def: RinaDefaults, group: string, q: string): { id: string; meta: RinaEventMeta }[] {
  const s = q.trim().toLowerCase();
  return Object.entries(def.meta.events)
    .filter(([id, m]) => (s ? m.title.toLowerCase().includes(s) || id.includes(s) : m.group === group))
    .map(([id, meta]) => ({ id, meta }));
}

// ——— Переход к месту проблемы: путь сервера «events.x.steps.0.pics.1.name», «phrases.poke.3.t».
export type RinaPlace = { tab: "reactions"; id: string } | { tab: "phrases"; key: string; i: number | null } | null;
export function problemPlace(path: string): RinaPlace {
  const [root, id, n] = path.split(".");
  if (root === "events" && id) return { tab: "reactions", id };
  if (root === "phrases" && id) return { tab: "phrases", key: id, i: n !== undefined && /^\d+$/.test(n) ? Number(n) : null };
  return null;
}

// ——— Правка черновика: новое тело, старое не меняется (React сравнивает по ссылке). Негодная правка — тело как было.
export type RinaEdit =
  | { op: "on"; id: string; on: boolean }
  | { op: "chance"; id: string; chance: number }
  | { op: "sound"; id: string; sound: string }
  | { op: "sec"; id: string; step: number; sec: number }
  | { op: "step-add"; id: string }
  | { op: "step-del"; id: string; step: number }
  | { op: "pic"; id: string; step: number; pic: number; name: string }
  | { op: "pic-chance"; id: string; step: number; pic: number; chance: number }
  | { op: "pic-add"; id: string; step: number; name: string }
  | { op: "pic-del"; id: string; step: number; pic: number }
  | { op: "event-set"; id: string; to: RinaEvent }
  /** Поле со значением undefined убирается (поза «—», «в любые часы», «любой день»). */
  | { op: "phrase"; key: string; i: number; patch: Partial<RinaPhrase> }
  | { op: "phrase-add"; key: string }
  | { op: "phrase-del"; key: string; i: number }
  | { op: "phrases-set"; key: string; to: RinaPhrase[] };

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

export function applyEdit(body: RinaBody, e: RinaEdit, def: RinaBody): RinaBody {
  if ("key" in e) {
    if (!(e.key in body.phrases) && !(e.key in def.phrases)) return body;
    const list = clone(phrasesOf(body, def, e.key));
    if (e.op === "phrases-set") return { ...body, phrases: { ...body.phrases, [e.key]: clone(e.to) } };
    if (e.op === "phrase-add") list.push({ t: "" });
    else if (e.op === "phrase-del") {
      if (list.length <= 1 || !list[e.i]) return body;
      list.splice(e.i, 1);
    } else {
      const ph = list[e.i];
      if (!ph) return body;
      const next: Record<string, unknown> = { ...ph };
      for (const [k, v] of Object.entries(e.patch)) {
        if (v === undefined) delete next[k];
        else next[k] = v;
      }
      list[e.i] = next as unknown as RinaPhrase;
    }
    return { ...body, phrases: { ...body.phrases, [e.key]: list } };
  }
  const cur = eventOf(body, def, e.id);
  if (!cur) return body;
  const ev = clone(cur);
  const step = "step" in e ? ev.steps[e.step] : undefined;
  if ("step" in e && !step) return body;
  switch (e.op) {
    case "on": ev.on = e.on; break;
    case "chance": ev.chance = e.chance; break;
    case "sound": ev.sound = e.sound; break;
    case "sec": step!.sec = e.sec; break;
    case "step-add":
      if (ev.steps.length >= MAX_STEPS) return body;
      ev.steps.push(clone(ev.steps[ev.steps.length - 1] ?? { pics: [{ name: "neutral", chance: 1 }], sec: 3 }));
      break;
    case "step-del":
      if (ev.steps.length <= 1) return body;
      ev.steps.splice(e.step, 1);
      break;
    case "pic":
      if (!step!.pics[e.pic]) return body;
      step!.pics[e.pic].name = e.name;
      break;
    case "pic-chance":
      if (!step!.pics[e.pic]) return body;
      step!.pics[e.pic].chance = e.chance;
      break;
    case "pic-add":
      if (step!.pics.length >= MAX_PICS) return body;
      step!.pics.push({ name: e.name, chance: 1 });
      break;
    case "pic-del":
      if (step!.pics.length <= 1 || !step!.pics[e.pic]) return body;
      step!.pics.splice(e.pic, 1);
      break;
    case "event-set": return { ...body, events: { ...body.events, [e.id]: clone(e.to) } };
  }
  return { ...body, events: { ...body.events, [e.id]: ev } };
}

/** Тело без meta — версия 0 «как в коде» (то, что сервер кладёт в черновик по «как в коде»). */
export const bodyOf = (d: RinaBody): RinaBody => ({ v: d.v, events: d.events, phrases: d.phrases });
