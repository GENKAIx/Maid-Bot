import { appKey, appsWithoutGames, sumByApp } from "./appnames";
import { statRows } from "./pcday";

// «Обзор → Компьютер» (01.12.2026, ревью docs/review/ревью-обзора-компьютер-2026-12-01.html, вариант З): время за ПК по
// четырём видам — работа, другое, развлечения, игры. Вид программы: что человек выбрал сам (users.app_kinds, шаг 47),
// иначе игра — если трекер записал её в игры, работа и развлечения — по короткому списку ниже, остальное — «другое».
// Экран — screens/PcCard.tsx.

export type Kind = "work" | "other" | "fun" | "game";
/** Порядок видов везде один: в столбиках снизу вверх, в кольце по часовой, в сводке и списках сверху вниз. */
export const KINDS: Kind[] = ["work", "other", "fun", "game"];
export const KIND_TITLE: Record<Kind, string> = { work: "Работа", other: "Другое", fun: "Развлечения", game: "Игры" };
/** Пункт выбора у строки списка. */
export const KIND_OPTION: Record<Kind, string> = { work: "работа", other: "другое", fun: "развлечение", game: "игра" };
export const KIND_SUB: Record<Kind, string> = { work: "код, макеты, документы", other: "общение, браузер, система", fun: "видео, музыка, стримы", game: "" };
/** Цвета видов — токены styles.css (решение 49 в docs/ДИЗАЙН.md): холодные — дела, тёплые — отдых. */
export const KIND_COLOR: Record<Kind, string> = { work: "var(--c-work)", other: "var(--c-other)", fun: "var(--c-fun)", game: "var(--c-game)" };

export type KindMap = Record<string, Kind>;

/** Работа по умолчанию (ключ — appKey): редакторы кода, движки, графика, офис, заметки, терминал. */
const WORK = new Set([
  "claude", "code", "cursor", "devenv", "rider64", "idea64", "pycharm64", "webstorm64", "sublimetext", "notepad", "windowsterminal",
  "powershell", "pwsh", "cmd", "unity", "unityhub", "blender", "godot", "figma", "photoshop", "illustrator", "aftereffects",
  "premiere", "adobepremierepro", "resolve", "krita", "aseprite", "winword", "excel", "powerpnt", "onenote", "obsidian", "notion",
  "githubdesktop", "gitkraken", "postman", "docker", "dockerdesktop",
]);
/** Развлечения по умолчанию: проигрыватели, музыка и сайты, которые программа на ПК с 0.1.117 узнаёт по заголовку окна браузера
 *  (desktop/src/activity.js, SITES) и пишет отдельной строкой. */
const FUN = new Set([
  "vlc", "potplayermini64", "potplayermini", "mpchc64", "mpchc", "mpv", "spotify", "yandexmusic", "netflix", "kinopoisk",
  "youtube", "twitch", "кинопоиск", "rutube", "vkвидео", "okko",
]);

/** users.app_kinds (JSON) → список; испорченное или пустое — пустой список. */
export function parseKinds(s: string | null | undefined): KindMap {
  if (!s) return {};
  try {
    const o = JSON.parse(s) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(o).filter((e): e is [string, Kind] => KINDS.includes(e[1] as Kind)));
  } catch {
    return {};
  }
}

/** Вид программы name: выбор человека, иначе по трекеру и спискам. inGames — трекер записал её в игры. */
export function kindOf(name: string, inGames: boolean, map: KindMap): Kind {
  const k = appKey(name);
  return map[k] ?? (inGames ? "game" : WORK.has(k) ? "work" : FUN.has(k) ? "fun" : "other");
}

/** Похоже на игру, которой нет в списке игр трекера: Unreal-сборки «…-Win64-Shipping» и самые известные клиенты.
 *  Показывается подсказкой «похоже на игру → в игры», пока человек сам не выбрал вид. */
const GAMEISH = new Set(["fortnite", "robloxplayerbeta", "minecraft", "javaw", "eldenring", "gta5", "rocketleague", "overwatch", "r5apex", "osu"]);
export function looksLikeGame(name: string) {
  return /-win64-shipping(\.exe)?$/i.test(name) || GAMEISH.has(appKey(name)) || /^fortnite/i.test(name);
}

/** Строка трекера за день (ActivityRow). */
interface Row {
  day_key: string; active_sec: number; apps: { name: string; sec: number }[]; games: { name: string; sec: number }[];
  hours?: { name: string; h: number[] }[];
}
export type KindSums = Record<Kind, number> & { total: number };
const zero = (): KindSums => ({ work: 0, other: 0, fun: 0, game: 0, total: 0 });

/** Программа в списке: имя для показа, секунды за дни, вид, записана ли трекером в игры, выбран ли вид человеком. */
export interface KindApp { name: string; sec: number; kind: Kind; inGames: boolean; chosen: boolean }

/** Время по видам за дни days (до last — то же правило «Обзора», statRows): sums — суммы, n — дней с данными, apps — программы.
 *  «За ПК» дня — active_sec трекера, но не меньше суммы программ и игр (дни прежнего трекера) и не больше суток; что в списках
 *  не попало (программы короче минуты, сверх 30), — «другое». */
export function kindStats(activity: Row[], days: string[], last: string, map: KindMap) {
  const want = new Set(days);
  const rows = statRows(activity, last).filter((r) => want.has(r.day_key));
  const byDay = new Map<string, Row[]>();
  for (const r of rows) byDay.set(r.day_key, [...(byDay.get(r.day_key) ?? []), r]);
  const sums = zero();
  const perDay = new Map<string, KindSums>();
  for (const [d, rs] of byDay) {
    const s = sumKinds(rs, map);
    if (s.total <= 0) continue;
    perDay.set(d, s);
    for (const k of KINDS) sums[k] += s[k];
    sums.total += s.total;
  }
  return { sums, n: perDay.size, perDay, apps: appList(rows.filter((r) => perDay.has(r.day_key)), map) };
}

/** Сводка и списки делят секунды на одни и те же дни с данными, даже если игра запускалась один раз. */
export function pcSummary(view: ReturnType<typeof kindStats>, mode: "average" | "total") {
  const { sums, apps, n } = view;
  if (mode === "total" || n <= 1) return { sums, apps };
  const daily = { ...sums, total: sums.total / n };
  for (const kind of KINDS) daily[kind] /= n;
  return { sums: daily, apps: apps.map(a => ({ ...a, sec: a.sec / n })) };
}

function sumKinds(rs: Row[], map: KindMap): KindSums {
  const s = zero();
  for (const a of appList(rs, map)) s[a.kind] += a.sec;
  const listed = KINDS.reduce((x, k) => x + s[k], 0);
  const active = rs.reduce((x, r) => x + r.active_sec, 0);
  s.other += Math.max(0, active - listed);
  s.total = KINDS.reduce((x, k) => x + s[k], 0);
  if (s.total > 86400) { const f = 86400 / s.total; for (const k of KINDS) s[k] *= f; s.total = 86400; }
  return s;
}

/** Программы и игры строк rs одной строкой на программу (sumByApp, игры прежнего трекера не дублируются — appsWithoutGames). */
export function appList(rs: Row[], map: KindMap): KindApp[] {
  const games = sumByApp(rs.flatMap((r) => r.games));
  const apps = sumByApp(appsWithoutGames(rs));
  const out: KindApp[] = [];
  for (const [name, sec] of games) out.push({ name, sec, inGames: true, kind: kindOf(name, true, map), chosen: appKey(name) in map });
  for (const [name, sec] of apps) out.push({ name, sec, inGames: false, kind: kindOf(name, false, map), chosen: appKey(name) in map });
  return out.sort((a, b) => b.sec - a.sec);
}

/** Новый список видов после выбора kind у программы name: вид «по умолчанию» из списка убирается — список не растёт зря. */
export function setKind(map: KindMap, name: string, inGames: boolean, kind: Kind): KindMap {
  const k = appKey(name);
  const { [k]: _, ...rest } = map;
  return kindOf(name, inGames, rest) === kind ? rest : { ...rest, [k]: kind };
}

/** Часы суток (роза, 01.12.2026): секунды по видам в каждом часе 0–23, в среднем за день — только по дням, где программа на ПК
 *  прислала часы (с 0.1.117). n — таких дней, days — они сами; busy — час, когда больше всего за ПК; gameHour — час, когда больше всего игр (-1 — игр
 *  нет). Вид программы — как в списках (kindOf; игра — если в этот день трекер записал её в игры). */
export function hourStats(activity: Row[], days: string[], last: string, map: KindMap) {
  const want = new Set(days);
  const h = Array.from({ length: 24 }, zero);
  const withHours = new Set<string>();
  for (const r of statRows(activity, last)) {
    if (!want.has(r.day_key) || !r.hours?.length) continue;
    withHours.add(r.day_key);
    const games = new Set(r.games.map((g) => appKey(g.name)));
    for (const a of r.hours) {
      const kind = kindOf(a.name, games.has(appKey(a.name)), map);
      a.h.forEach((sec, i) => { if (i < 24 && sec > 0) { h[i][kind] += sec; h[i].total += sec; } });
    }
  }
  const n = withHours.size;
  if (n > 1) for (const x of h) for (const q of [...KINDS, "total"] as const) x[q] /= n;
  for (const x of h) if (x.total > 3600) { const f = 3600 / x.total; for (const q of KINDS) x[q] *= f; x.total = 3600; }
  const top = (q: Kind | "total") => h.reduce((b, x, i) => (x[q] > h[b][q] ? i : b), 0);
  const busy = n ? top("total") : -1;
  const g = top("game");
  return { n, days: [...withHours].sort(), h, busy, gameHour: n && h[g].game > 0 ? g : -1 };
}

/** Виды для сводки «Компьютера»: сверху тот, на который ушло больше времени; равные — в общем порядке KINDS (решение 71). */
export const kindsByTime = (sums: KindSums): Kind[] => [...KINDS].sort((x, y) => sums[y] - sums[x]);

/** «15:00–16:00» — час i. */
export const hourSpan = (i: number) => `${String(i).padStart(2, "0")}:00–${String((i + 1) % 24).padStart(2, "0")}:00`;
