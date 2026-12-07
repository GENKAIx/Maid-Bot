// Подстановка фразы в общую строку ввода (Composer.tsx) без React: можно ли положить фразу и что сказать человеку.
// Правило (решение владельца 07.12.2026, «Возможности»): фраза встаёт только в свободную строку и сама не отправляется;
// набранное, приложенные картинки и идущая запись голоса не затираются. Проверка — web/test/compose.test.ts.

/** Что сейчас в строке ввода. */
export type ComposeState = { text: string; pictures: number; recording: boolean; busy: boolean };
/** placed — фраза встала; same — она там уже стоит; away — строки ввода нет. Строка занята, ничего не поменялось:
 *  taken — в ней свой текст; recording — идёт запись голоса; busy — идёт отправка (или распознаётся голосовое);
 *  pictures — приложена картинка. У каждой причины свой текст: плашка не говорит о тексте, которого нет. */
export type Offer = "placed" | "same" | "taken" | "recording" | "busy" | "pictures" | "away";

export function offerPhrase(now: ComposeState | null, phrase: string): Offer {
  if (!now) return "away";
  if (now.recording) return "recording";
  if (now.busy) return "busy";
  if (now.pictures > 0) return "pictures";
  const have = now.text.trim();
  if (!have) return "placed";
  return have === phrase.trim() ? "same" : "taken";
}

/** Что вышло у «Отменить» после подстановки: removed — в строке была ровно эта фраза, она убрана; changed — фразу правили,
 *  строка не тронута; gone — фразы в строке уже нет (отправлена, отправляется или стёрта), убирать нечего. */
export type Back = "removed" | "changed" | "gone";

export function takeBackResult(now: ComposeState | null, phrase: string): Back {
  if (!now || now.busy || !now.text.trim()) return "gone";
  return !!phrase.trim() && now.text.trim() === phrase.trim() ? "removed" : "changed";
}

/** Убрать подставленную фразу можно, пока её не правили и не отправили: в строке ровно она. */
export const canTakeBack = (now: ComposeState | null, phrase: string) => takeBackResult(now, phrase) === "removed";

/** Подставленная фраза ушла из строки (отправили, стёрли, поправили): плашка с «Отменить» больше не к месту —
 *  строка ввода шлёт экрану событие OFFER_GONE, и он её снимает. Пустая phrase — ничего не подставляли. */
export const offerLeft = (now: ComposeState | null, phrase: string) => !!phrase.trim() && !canTakeBack(now, phrase);
export const OFFER_GONE = "maid:offer-gone";

/** Что сказать человеку после щелчка по фразе. */
export const OFFER_TEXT: Record<Offer, string> = {
  placed: "Фраза в строке ввода. Отправите вы сами.",
  same: "Эта фраза уже в строке ввода. Отправите вы сами.",
  taken: "В строке ввода уже есть текст. Отправьте его или сотрите, и фраза встанет.",
  recording: "Идёт запись голоса. Отправьте её или удалите, и фраза встанет.",
  busy: "Идёт отправка. Дождитесь ответа, и фраза встанет.",
  pictures: "К сообщению приложена картинка. Отправьте её или уберите, и фраза встанет.",
  away: "Строка ввода сейчас недоступна.",
};

/** Что сказать человеку после «Отменить». */
export const BACK_TEXT: Record<Back, string> = {
  removed: "Фраза убрана из строки ввода.",
  changed: "Фразу уже изменили: строка ввода осталась как есть.",
  gone: "Фразы в строке ввода уже нет: она отправлена или стёрта.",
};
