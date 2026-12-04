import { get, post } from "./api";

// Учёт времени за ПК на сайте (пачка 9 ревью, И-03, решение 64). Список игр и список «Не считать» — в учётной записи рядом с
// настройками виджета (GET/POST /api/desktop/prefs, server/src/deskprefs.ts, ключи games и skip): программа на ПК подхватывает
// правку сама (desktop/src/deskprefs.js, wp в /api/sync). Экраны — screens/PcTracking.tsx («Настройки → Программа») и
// screens/PcCard.tsx («Обзор → Компьютер»: у строки программы — «Не считать»).
// Исключённая программа с этой минуты не считается и её новое время не уходит на сервер; прежние минуты остаются, какими были.

export type DeskList = "games" | "skip";
export interface DeskPrefsView { user: number; rev: number; prefs: Partial<Record<DeskList, string[]>> & Record<string, unknown>; kept?: string[] }

/** Сколько знаков в имени программы — как на сервере (deskprefs.ts DESK_GAME_LEN). */
export const NAME_MAX = 200;

/** Имя для сравнения: без регистра, пробелов по краям и «.exe» — как программа на ПК (activity.js appKey). */
export const nameKey = (n: string) => n.toLowerCase().trim().replace(/\.exe$/, "");
export const inList = (list: readonly string[] | undefined, name: string) => (list ?? []).some((x) => nameKey(x) === nameKey(name));
/** Список с именем (без повтора). */
export const withName = (list: readonly string[], name: string) => (inList(list, name) ? [...list] : [...list, name.trim()]);
/** Список без имени. */
export const withoutName = (list: readonly string[], name: string) => list.filter((x) => nameKey(x) !== nameKey(name));
/** Что ввели в поле «Добавить игру»: имя программы без пути; пусто, путь или слишком длинно — null. */
export function gameInput(text: string): string | null {
  const t = text.trim();
  if (!t || t.length > NAME_MAX || /[\\/:*?"<>|]/.test(t)) return null;
  return t;
}

/** Причина, когда списков ещё нет: программа на ПК с этой учётной записью не входила (или она старая). */
export const NO_PC = "списки появятся, когда программа «Горничная» на компьютере войдёт в эту учётную запись (нужна свежая версия)";

export const loadDeskPrefs = () => get<DeskPrefsView>("/api/desktop/prefs");

/** Есть ли уже список key в учётной записи. Списка игр нет — его не завести с сайта: иначе пустой список затёр бы список программы. */
export const hasList = (v: DeskPrefsView | null, key: DeskList) => Boolean(v && v.rev > 0 && (key === "skip" || Array.isArray(v.prefs.games)));

/** Поменять список key в учётной записи: fn получает список, какой он на сервере сейчас (а не на экране), — правка с другого ПК или
 *  вкладки не теряется. Сервер не взял (её только что меняли в другом месте) — ещё раз со свежим. */
export async function editDeskList(key: DeskList, fn: (list: string[]) => string[]): Promise<DeskPrefsView> {
  for (let i = 0; i < 2; i++) {
    const cur = await loadDeskPrefs();
    if (!hasList(cur, key)) throw new Error(NO_PC);
    const r = await post<DeskPrefsView>("/api/desktop/prefs", { base: cur.rev, prefs: { [key]: fn([...(cur.prefs[key] ?? [])]) } });
    if (!r.kept?.includes(key)) return r;
  }
  throw new Error("список только что поменяли в другом месте, попробуйте ещё раз");
}
