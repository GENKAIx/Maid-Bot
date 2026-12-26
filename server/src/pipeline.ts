import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";
import { plural } from "./format.ts";
import type { TaskGroup, HabitRow, MarkRow, Message, ProposalRow, Store, Table, TrashTable, User } from "./db.ts";
import type { ChatMessage, LlmCall, Picture } from "./llm.ts";
import type { DrawCall } from "./draw.ts";
import { asUser, errLine, extractJson, llmErrorCode } from "./llm.ts";
import { droppedLine } from "./log-redact.ts";
import { buildPrompt, normalize, type Parsed, type Section } from "./parse.ts";
import { dayCount, dueOn, depMarks, dropStrayMinuses, fitMark, markKey, everyOf, finishPatch, habitBefore, habitFinished, habitsDue, habitsOfDay, isAutoMinus, markClosed, markRefusal, ownOf, perDayOf, rawHabit, reopenPatch, scheduleText } from "./habits.ts";
import { GROUP_LINKED, GROUP_MAX, GROUP_MAX_HABITS, fullGroupOf, groupFullLine, groupMembers, groupViewOf, liveIn, marksByHabit, afterNow, ownKey, pauseKey, syncGroupPauses, syncPause, ungroupLeft, ungroupPatch, type GroupView } from "./habitgroups.ts";
import { groupButtons, groupClosedSay, groupLetter, groupLetterText, groupShutText } from "./groupletter.ts";
import { undoTaskBoard } from "./taskgroups.ts";
import { asksForGroup, chooseGroups, destinationText, lockGroups, moveDeed, type Assignments } from "./deedgroups.ts";
import { canOffer, createOfferedGroup, currentOffer, groupIdea, groupPreview, sortNewTasks, type GroupOffer } from "./autogroups.ts";
import { persona, pick, type Emotion } from "./personas.ts";
import { lettersOf } from "./letters.ts";
import { prompt } from "./prompts.ts";
import { changesList, esc, mdBold, upcomingDates, wholeSentences } from "./report.ts";
import { addDays, dayKey, humanDay, timeOf, zonedToUtc } from "./time.ts";
import { habitButtons, habitQuestion, planEventReminders, snoozeDayRefusal, snoozeOptions } from "./scheduler.ts";
import { freezeTemplate } from "./repeat.ts";
import { EVER, answerData, linkDays } from "./ask.ts";
import { clashLine, findClash, keepPair, overlaps, shiftTime, type Clash } from "./clash.ts";
import { addTraitFromChat, traitPrompt } from "./profile.ts";
import { answeredBirthday, birthdayFollowUp, birthdayQuestion, birthdayReply } from "./birthday.ts";
import { aboutOffer, cityOf, findCities, type City, type YouButton } from "./you.ts";
import { weatherFor } from "./weather.ts";
import { answerPanel, writtenPanels, type Panel } from "./panel.ts";
import { countFeature } from "./feature-events.ts";
import { RATE_AGAIN, type AiGate, type Refusal, type Taken, type Verdict } from "./access.ts";
import { SHELVES, notesData, sameNote } from "./notes.ts";
import { noteQueue } from "./server-metrics.ts";
import { bumpSync } from "./sync.ts";
import { dateCard, diaryCard, eventCard, habitCard, memoryCard, metricCard, moneyCard, noteCard, taskCard, traitCard, type EditSnapshot } from "./cards.ts";
import {
  ALREADY_UNDONE, CorrectSchema, KIND_CHANGE, NOT_UNDERSTOOD, addLine, addOf, alive, answerCards, answerRows, applyPlanned, cardOf, changeLine, correctPrompt, editable,
  removeLine, removeRow,
  goneReply, planEdit, shiftedEnd, refKey, reload, turned, type CorrectOut, type Editable, type Planned,
} from "./correct.ts";

// Сообщение → запись → разбор → действия → ответ.
// Порядок важен: сначала сохраняем сырое сообщение (повтор доставки найдёт его), потом разбор,
// затем все действия одной транзакцией. Ответ «записала» — только после неё.

/** В разборе есть что записать (не только вопрос): планы, задачи, дневник, деньги, отметки, поправки… */
export function hasWrites(r: Parsed): boolean {
  return Boolean(r.diary.length || r.events.length || r.tasks.length || r.stash.length || r.dates.length || r.memory.length || r.traits.length ||
    r.edits.length || r.metrics.length || r.habits.length || r.marks.length || r.money.length);
}
/** Добавка к правилам ответа: что из сообщения уже записано — или что ответ ничего не пишет (не говорить «записала», 01.12.2026). */
/** Что записано из сообщения — для ответа на вопрос в нём же: планы, задачи и даты по названию, остальное — строками итога. */
export function savedItems(r: Parsed, lines: string[]): string[] {
  const named = [
    ...r.events.map((e) => `план «${e.title}» на ${e.date}${e.time ? " " + e.time : ""}`),
    ...r.tasks.map((t) => `задача «${t.title}»${t.due ? " к " + t.due : ""}`),
    ...r.dates.map((d) => `дата «${d.title}» ${d.date}`),
  ];
  const rest = lines.map((l) => l.replace(/<[^>]+>/g, "")).filter((l) => !/^(📅 планов|✅ задач|🎂 дат):/.test(l));
  return [...named, ...rest];
}
export function savedNote(saved: string[]): string {
  return saved.length
    ? `Из этого сообщения ты уже записала (это видно под твоим ответом строками, не пересказывай): ${saved.join("; ")}. Ответь на вопрос.`
    : "Ты только отвечаешь: в этом ответе ничего не записано — не пиши «записала», «добавила», «запланировала».";
}

/** Что и куда записалось — для карточек в приложении. */
type Folder = Pick<TaskGroup, "id" | "title" | "icon" | "color">;
const folder = ({ id, title, icon, color }: TaskGroup): Folder => ({ id, title, icon, color });
const addedTasks = (n: number) => `${plural(n, "Добавлена", "Добавлено", "Добавлено")} ${n} ${plural(n, "задача", "задачи", "задач")}`;

export interface Change {
  group?: Folder;
  groupOptions?: Folder[];
  kind: "diary" | "event" | "task" | "date" | "memory" | "metric" | "money" | "habit" | "mark" | "edit" | "trait" | "note";
  title: string;
  detail?: string;
  /** Запись за карточкой (ровно одна строка таблицы): по ней виджет узнаёт карточку после поправки к ответу (cards.ts). */
  ref?: { tbl: Table; id: number };
  /** Для ручной правки открытой задачи или активного плана. При сохранении сверяется с текущей записью. */
  edit?: EditSnapshot;
  /** Только для отрисовки в облачке. Старые клиенты по-прежнему читают title и detail. */
  view?:
    | { type: "week"; days: string; times: string[]; quiet: boolean; perDay: number; end: string | null }
    | { type: "steps"; day: string; count: number; total: number; amount: string }
    | { type: "date"; day: string; yearly: boolean }
    | { type: "quote"; day: string }
    | { type: "value"; key: string; value: number; unit: string }
    | { type: "receipt"; day: string; category: string; amount: number; currency: string; income: boolean }
    | { type: "move"; before: string; after: string; day?: string };
}

/** Задача, которая уже есть и о которой ответ («Эта задача уже в списке, под номером #102: «…»», правка задачи словами):
 *  плашка «↗ название» под ответом, щелчок в виджете — к строке задачи в списке (26.11.2026, виджет 0.1.94).
 *  Отдельным полем, а не в changes: changes — «записала» (облачко старого виджета тогда обрезает текст до первой строки и
 *  ставит «записала»), а незнакомое поле старый виджет просто не читает. id — только известный коду, по тексту не угадывается. */
export interface TaskRef { tbl: "tasks"; id: number; title: string }
/** Больше ссылок под одним ответом не нужно: это не список задач. */
export const REFS_MAX = 5;

const plainOf = (t: string) => t.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const sameTitle = (a: string, b: string) => a.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim() === b.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
/** Слова, что перед номером называют его таблицу: «задача #7» — задача; «план #7», «привычка #7», «дата #7»… — не задача. */
const TASK_WORD = /^задач/;
const OTHER_WORD = /^(план|событ|встреч|привычк|дат(а|ы|у|е|ой)$|заметк|памят|корзин)/;
const NEAR_WORDS = 6;
const SENTENCE_END = [".", "!", "?", "\n", "…"];
const normOf = (t: string) => t.toLowerCase().replace(/ё/g, "е").replace(/[«»"]/g, " ").replace(/\s+/g, " ").trim();
/** Задачи из списка, что видела модель в запросе разбора («#id название»), которые называет её ответ (26.11.2026):
 *  номер («#102», «под номером 102», «№ 102») — если ближайшее слово-таблица перед ним (до NEAR_WORDS слов в той же фразе) —
 *  «задача», или в той же фразе стоит название задачи; перед номером «план», «привычка», «дата»… — не задача. У событий, дат,
 *  привычек, заметок, памяти и корзины свои счётчики id (others — их номера из того же запроса): такой номер — задача только
 *  при слове «задача» перед ним или названии задачи целиком в той же фразе, одного общего слова мало. Ещё — название целиком
 *  в кавычках «…». Только из этого списка: id другого человека или выдуманный номер ссылкой не станет. */
export function taskRefsIn(text: string, tasks: { id: number; title: string }[], others: Iterable<number> = []): number[] {
  const plain = plainOf(text);
  const taken = new Set(others);
  const ids: number[] = [];
  const add = (id: number) => { if (!ids.includes(id)) ids.push(id); };
  for (const m of plain.matchAll(/(?:#|№\s*|номер(?:ом|у|е|а)?\s+#?)(\d{1,9})(?!\d)/giu)) {
    const t = tasks.find((x) => x.id === Number(m[1]));
    if (!t) continue;
    const at = m.index ?? 0;
    const from = Math.max(...SENTENCE_END.map((c) => plain.lastIndexOf(c, at - 1))) + 1;
    const ends = SENTENCE_END.map((c) => plain.indexOf(c, at + m[0].length)).filter((i) => i >= 0);
    const sentence = plain.slice(from, ends.length ? Math.min(...ends) : plain.length);
    const before = (plain.slice(from, at).toLowerCase().replace(/ё/g, "е").match(/[\p{L}\d]+/gu) ?? []).slice(-NEAR_WORDS).reverse();
    const marker = before.find((w) => TASK_WORD.test(w) || OTHER_WORD.test(w));
    if (marker && !TASK_WORD.test(marker)) continue; // «план #7», «привычка под номером 7»
    const named = normOf(sentence).includes(normOf(t.title));
    if (marker || named || (!taken.has(t.id) && mentions(wordsOf(sentence), t.title))) add(t.id);
  }
  for (const m of plain.matchAll(/«([^«»]{2,200})»/g)) {
    const t = tasks.find((x) => sameTitle(x.title, m[1]));
    if (t) add(t.id);
  }
  return ids.slice(0, REFS_MAX);
}

/** Вопрос о погоде: «какая погода?», «что с погодой сегодня», «погода». */
export const WEATHER_ASK = /^\s*(а\s+)?((какая|какой)\s+(сегодня\s+)?(погод|прогноз)|что\s+(там\s+)?(с|по)\s+погод|погода(\s+(сегодня|на\s+сегодня))?\s*\??\s*$)/i;

export interface Reply {
  timeChoice?: { messageId: number; date: string; title: string };
  groupChoice?: { messageId: number; groups: Folder[]; title: string; moving: boolean; count: number;
    candidates?: { id: number; label: string; group: number | null; date: string; title: string }[]; targetGroupId?: number };
  text: string;
  emotion: Emotion;
  messageId: number;
  /** Есть что отменить — показать кнопки. */
  undoable: boolean;
  duplicate?: boolean;
  changes?: Change[];
  /** Существующие открытые задачи, о которых ответ (TaskRef): ссылки под ответом. */
  refs?: TaskRef[];
  /** Дни, о которых ответ на вопрос (ГГГГ-ММ-ДД) — ссылки на дневник. */
  days?: string[];
  /** Спорное — спросить кнопками: завести ли привычки / задачи из рассказа. */
  proposal?: Proposal;
  /** Разобрать не вышло (модель не ответила): кнопки «Повторить» и «Оставить заметкой»; сервер и сам повторит (retryFailed). */
  failed?: boolean;
  /** Это уточняющий вопрос: ничего не записано, следующая фраза дополнит исходную. Клиент держит вопрос на экране, пока не
   *  ответят или не закроют (POST /api/messages/:id/dismiss — dismissClarify). */
  clarify?: boolean;
  /** Номер другого сообщения, чей уточняющий вопрос всё ещё ждёт ответа после этого ответа: пришла картинка или «какая
   *  погода?» (ответом на вопрос не считаются) либо разбор ответа на вопрос упал. Клиент оставляет вопрос на экране. */
  waiting?: number;
  /** План лёг на занятое время — кнопки «Сдвинуть на …» (если есть куда) и «Оставить» (clash.ts). */
  clash?: Clash;
  /** Нарисованная по просьбе картинка (draw.ts): показать в облачке и в переписке; id — для GET /api/drawings/:id. */
  drawing?: { id: number; mime: string; data: string; title: string };
  /** ИИ не звали (access.ts): access — нет пробы или подписки (кнопка оплаты), rate — слишком часто, money — дневной потолок.
   *  Текст сообщения при этом записан заметкой (undoable), само сообщение — done: фоновый повтор его не возьмёт. */
  blocked?: Refusal;
  /** Ответ на «какая погода?» с прогнозом: погода дня (kind) и небо сейчас (sky) — виджет играет по ним сцену погоды (weather.js
   *  wxFx). Старые виджеты поле не знают и просто показывают текст. danger — какая опасная погода у kind storm (метель, гроза,
   *  гололёд, сильный ветер): по ней виджет выбирает сцену, снег вбок — только в метель. */
  weather?: { kind: string; sky: string; danger?: string };
  /** Контекстная левая панель виджета (panel.ts): график того, что записали или о чём спросили. Числа — из базы, слова — в text.
   *  Старые виджеты поле не знают. Несколько дел в одном сообщении — panels (очередь шагов, по порядку карточек). */
  panel?: Panel;
  panels?: Panel[];
}

/** Итог поправки к ответу (POST /api/correct, correct.ts). */
export interface CorrectReply {
  text: string;
  emotion: Emotion;
  /** Исходное сообщение: его «↩ Отменить» откатывает ответ вместе с поправками. */
  messageId: number;
  undoable: boolean;
  /** Карточки ответа после поправки — из базы, в порядке записи, у каждой ref (и память, и баф профиля). Карточки без
   *  ref (отметки привычек, строки правок «✎/✔», возвращённый снятый баф) сюда не входят — они остаются как были в ответе;
   *  карточки с ref, которой здесь нет, — записи уже нет. */
  changes: Change[];
  /** Какие записи поменялись этой поправкой: «таблица:id» (как ref). */
  changed: string[];
  /** Горничная переспрашивает (неясно или значения нет, «51 — такого часа нет») — ничего не записано. */
  clarify?: boolean;
  /** Карточку изменили в другом месте. Возвращаем свежие changes, правку не применяем. */
  stale?: boolean;
  /** Поправленный план лёг на занятое время — те же кнопки, что у ответа (POST /api/clash с messageId исходного сообщения). */
  clash?: Clash;
  duplicate?: boolean;
  /** Поправку не делали: ИИ закрыт (access.ts) — как у Reply. */
  blocked?: Refusal;
}
/** Что поправка помнит о себе (parse_json её служебного сообщения) — для повтора доставки. asked — что ушло модели
 *  (поправка вместе с прошлыми «(уточнение: …)»), если она переспросила: следующая поправка — ответ на вопрос. */
interface CorrectSaved { changed: string[]; clarify: boolean; emotion: Emotion; clash?: Clash; clashDone?: ClashPair; asked?: string; target?: string; stale?: boolean }
type ManualSet = { title: string } | { time: string | null; end_time?: string | null } | { date_iso: string; time: string | null } | { due_date: string | null };
type PlanNotice = { eventId: number; seen: Extract<EditSnapshot, { date_iso: string }>; replyTo?: number };
type CorrectOptions = { sourceId: string; at?: Date; client?: string } & (
  | { target?: string; manual?: never }
  | { target: string; manual: { seen: EditSnapshot; set: ManualSet } }
);
type CorrectionIssue = { stale: boolean } | { clarify: true; asked: string };
const STALE_CARD = "Запись уже изменилась. Ничего не поменяла.";
const NOTICE_FIELDS = ["title", "date_iso", "time", "end_time"];
const CORRECT_SOURCE = "correct:";
const CORRECT_TEXT = "✎ Поправка: ";
/** Пара вопроса «Сдвинуть?»: план eventId лёг на withId. По ней decideClash узнаёт, чей вопрос и какую строку ⚠ менять:
 *  у ответа — clash в его parse_json (handle), у поправки — clash, а после ответа кнопкой — clashDone (CorrectSaved). */
type ClashPair = Pick<Clash, "eventId" | "withId">;
const pairOf = (c: ClashPair): ClashPair => ({ eventId: c.eventId, withId: c.withId });
const samePair = (c: unknown, eventId: number, withId: number) => {
  const x = c as Partial<ClashPair> | null | undefined;
  return x?.eventId === eventId && x.withId === withId;
};
/** parse_json сообщения объектом; нет или не JSON — пустой. */
function jsonOf(t: string | null | undefined): Record<string, unknown> {
  try {
    const o = JSON.parse(t ?? "{}");
    return o && typeof o === "object" ? o : {};
  } catch {
    return {};
  }
}
/** Итог поправки из её служебного сообщения; без итога — пустой. */
function savedOf(m: Message): CorrectSaved {
  const o: CorrectSaved = { changed: [], clarify: false, emotion: "neutral" };
  try { return { ...o, ...JSON.parse(m.parse_json ?? "{}") }; } catch { return o; }
}
/** Ответ сообщения-уточнения: записи лежат у исходного сообщения. */
const CLARIFIED = "(уточнение)";

export type ClashChoice = "shift" | "keep";

/** Потолки списков в запросе к модели: данные растут, а запрос — нет. Берётся ближайшее и упомянутое в сообщении. */
export const PROMPT_CAP = { events: 120, tasks: 80, dates: 50, memory: 100, notes: 80 };
/** Длина ответа на вопрос по записям: с запасом — у модели с «обдумыванием» 800 кончались посреди фразы (18.11.2026). */
export const ANSWER_MAX_TOKENS = 1500;

/** Слова сообщения (от 4 букв) — чтобы упомянутое попало в запрос, даже если оно старое или далёкое. */
const wordsOf = (text: string) => new Set((text.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? []).map((w) => w.slice(0, 6)));
const mentions = (words: Set<string>, s: string) => (s.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? []).some((w) => words.has(w.slice(0, 6)));
/** Первые n, но упомянутые в сообщении — вперёд очереди (порядок внутри сохраняется). */
function capped<T>(list: T[], n: number, words: Set<string>, textOf: (x: T) => string): T[] {
  if (list.length <= n) return list;
  const hit = list.filter((x) => mentions(words, textOf(x)));
  const rest = list.filter((x) => !hit.includes(x));
  const keep = new Set([...hit, ...rest].slice(0, n));
  return list.filter((x) => keep.has(x));
}

/** Списки для запроса разбора: события на 46 дней, открытые задачи, ближайшие даты, память — каждый не длиннее PROMPT_CAP. */
export async function promptLists(s: Store, userId: number, today: string, text: string) {
  const words = wordsOf(text);
  const until = addDays(today, 45);
  const events = await s.eventsBetween(userId, addDays(today, -1), until);
  if (words.size) {
    const far = await s.eventsBetween(userId, addDays(until, 1), addDays(today, 366));
    events.push(...far.filter(e => mentions(words, e.title)));
  }
  const dates = upcomingDates(await s.activeDates(userId), today, 400).map((d) => d.row);
  // Память: сначала свежее (больший id), упомянутое — в любом случае.
  const memory = capped([...(await s.activeMemory(userId))].reverse(), PROMPT_CAP.memory, words, (m) => `${m.subject} ${m.text}`).reverse();
  return {
    events: capped(events, PROMPT_CAP.events, words, (e) => e.title),
    trash: await s.eventsClosedSince(userId, addDays(today, -1), new Date(Date.now() - TRASH_DAYS * 86_400_000).toISOString()),
    tasks: capped(await s.openTasks(userId), PROMPT_CAP.tasks, words, (t) => t.title),
    // Заметки «на потом», что лежат на полках: свежие и упомянутые.
    notes: capped((await s.notesOf(userId)).filter((n) => n.status === "open"), PROMPT_CAP.notes, words, (n) => n.title),
    dates: capped(dates, PROMPT_CAP.dates, words, (d) => `${d.title} ${d.person ?? ""}`),
    memory,
  };
}

/** Ответ «Отменить», когда вернуть было нечего: всё, что помнит журнал, с тех пор поменяли в другом месте (Pipeline.undo). */
export const UNDO_STALE = "Это с тех пор поменяли в другом месте — отменять нечего.";

/** Сколько дней отменённый или удалённый план виден разбору в «Корзине» (можно вернуть словами). */
export const TRASH_DAYS = 14;

/** Через сколько минут после сообщения повторять неудавшийся разбор; после последней попытки — заметкой. */
export const RETRY_AFTER_MIN = [2, 10, 30];
/** Как вести разговор (/ask и сообщения, где с горничной разговаривают, — talk в разборе): текст «как в коде» промпта chat.rules
 *  (prompts.ts, правится в админке → «Промпты»); в разговоре — prompt("chat.rules"). */
export { TALK_RULES } from "./prompts.ts";

/** Признак неудачи разговора (/ask) в reply — такие не повторяются разбором (и ответ человеку это говорит: persona.chatFailed).
 *  После него — код сбоя (llmErrorCode), не текст ошибки. */
export const CHAT_FAILED = "chat:";
/** Признак в reply: разбор фонового повтора дошёл до ответа на вопрос по записям, а ответ не сложился (answer). Человеку при сбое
 *  разбора обещано «попробую ещё раз» — фон пробует дальше (RETRY_AFTER_MIN), после последней попытки честно просит спросить
 *  снова, без заметки: вопрос — не запись (retryFailed). После него — код сбоя (llmErrorCode). */
export const ANSWER_FAILED = "answer:";
/** reply старого упавшего сообщения, закрытого фоновым повтором: позже то же самое написали ещё раз, и оно разобрано
 *  (решение 67, retryFailed). Служебный текст: history() такое сообщение модели не отдаёт (его копия — в новом сообщении). */
/** Ключ inFlight разбора сообщения: handle, retry, closeAsked и «Оставить заметкой» (noteMessage) идут по одному. */
const msgKey = (userId: number, source: string, sourceId: string) => `msg:${userId}:${source}:${sourceId}`;
export const ASKED_AGAIN = "Закрыто без разбора: то же самое пришло ещё раз и уже разобрано";
/** Ответ кнопке «Повторить» у такого сообщения: без обращения (ты/вы — у характера, решение не принято). */
const SAME_DONE = "Это сообщение уже разобрано: то же самое пришло позже.";
/** Ответ кнопке «Повторить» у сообщения, закрытого в другом месте, — без обращения, как SAME_DONE. */
const DONE_ALREADY = "Это сообщение уже разобрано.";
/** Ответ «Повторить», нажатой, пока это же сообщение кладут заметкой («Оставить заметкой» на другом устройстве). */
const NOTED_ALREADY = "Это сообщение уже записано заметкой.";
/** Ответы кнопке «Повторить», после которых отдельного ответа не будет: сообщение закрыто без разбора (retry). */
const CLOSED_TEXTS = new Set([SAME_DONE, DONE_ALREADY, NOTED_ALREADY]);
/** Текст для сравнения «то же самое ещё раз»: без регистра, лишних пробелов и конечной пунктуации. Вопросительный знак
 *  остаётся: «выпила таблетку?» — вопрос, а не переспрос отметки «выпила таблетку». */
export const sameText = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim().replace(/[\s.,!…;:)]+$/u, "");

/** Вопрос «добавить?» с пунктами-галочками. Кнопки: remind (если есть) — завести с напоминанием, add — просто в список, «Не надо». */
export interface Proposal {
  id: number;
  group?: ReturnType<typeof groupPreview>["group"];
  items: { kind: "habit" | "task"; title: string; detail: string }[];
  /** Отмеченные номера пунктов (по умолчанию все). */
  picked: number[];
  /** Ситуативная кнопка: «Напоминать перед сном» и её время. */
  remind: { label: string; time: string } | null;
  /** Текст кнопки «добавить»: «Добавить в привычки», «Добавить в задачи» или «Добавить». */
  add: string;
  status: ProposalRow["status"];
}
/** Решение 57 (03.12.2026): запись с датой дальше LIST_WAKE дней виджет не показывает ни в ленте, ни в «Задачах» — она
 *  появится там сама за LIST_WAKE дней (desktop/renderer/widget.js TASK_WAKE). Горничная говорит это строкой «⏳ …» под
 *  записанным; виджет держит её в облачке. Повторы не в счёт: в «Задачи» они не идут вовсе. Дату берём из базы, не из разбора. */
export const LIST_WAKE = 7;
export type FarRef = { tbl: "events" | "tasks"; id: number };
/** changes — записанное (карточки), moved — перенесённое словами на другой день или снова открытое (apply). */
export async function farNote(s: Store, changes: Change[], today: string, moved: FarRef[] = []): Promise<string> {
  const last = addDays(today, LIST_WAKE);
  const days: string[] = [];
  const refs = [...changes.filter((c) => c.kind === "event" || c.kind === "task").map((c) => c.ref), ...moved];
  const seen = new Set<string>();
  for (const r of refs) {
    if (!r || seen.has(`${r.tbl}${r.id}`)) continue;
    seen.add(`${r.tbl}${r.id}`);
    if (r.tbl === "events") {
      const e = await s.event(r.id);
      if (e && e.status === "active" && !e.repeat && e.series == null && e.date_iso > last) days.push(e.date_iso);
    } else if (r.tbl === "tasks") {
      const t = await s.task(r.id);
      if (t?.due_date && t.status === "open" && t.due_date > last) days.push(t.due_date);
    }
  }
  if (!days.length) return "";
  if (days.length > 1) return `⏳ В список они встанут за ${LIST_WAKE} дней до своего дня, чтобы не засорять его.`;
  return `⏳ В списке появится за ${LIST_WAKE} дней до срока — с ${humanDay(addDays(days[0], -LIST_WAKE)).split(",")[0]}, чтобы не засорять его.`;
}

type ProposalItem = { kind: "habit"; habit: Parsed["habits"][number] } | { kind: "task"; task: Parsed["tasks"][number] } | GroupOffer;
export type ProposalChoice = "remind" | "add" | "decline" | "expire";
/** Сколько ждать ответа: дальше вопрос закрывается сам и ничего не создаёт. */
export const PROPOSAL_TTL_MS = 24 * 60 * 60_000;

const itemsOf = (p: ProposalRow): ProposalItem[] => JSON.parse(p.items) as ProposalItem[];
const pickedOf = (p: ProposalRow): number[] => {
  const all = itemsOf(p).map((_, i) => i);
  try {
    const v = JSON.parse(p.picked) as number[];
    return Array.isArray(v) ? v.filter((i) => all.includes(i)) : all;
  } catch {
    return all;
  }
};
const kindsOf = (items: { kind: string }[]) => ({ habits: items.some((i) => i.kind === "habit"), tasks: items.some((i) => i.kind === "task") });

export function proposalView(p: ProposalRow): Proposal {
  const all = itemsOf(p);
  if (all[0]?.kind === "taskGroup") {
    return { id: p.id, ...groupPreview(all[0]), picked: [0], remind: null, status: p.status, add: "Создать группу" };
  }
  const items = all.filter(it => it.kind !== "taskGroup").map((it) =>
    it.kind === "habit"
      ? {
          kind: "habit" as const, title: it.habit.title,
          detail: `${scheduleText({ days: it.habit.days, every: it.habit.every, start_date: it.habit.start, end_date: it.habit.end })}${it.habit.times.length ? " · " + it.habit.times.join(", ") : ""}`,
        }
      : { kind: "task" as const, title: it.task.title, detail: it.task.due ? `до ${humanDay(it.task.due)}` : "" },
  );
  const k = kindsOf(items);
  return {
    id: p.id, items, picked: pickedOf(p), remind: p.remind ? JSON.parse(p.remind) : null, status: p.status,
    add: k.habits && k.tasks ? "Добавить" : k.tasks ? "Добавить в задачи" : "Добавить в привычки",
  };
}

export interface Incoming {
  user: User;
  source: string; // telegram | desktop | web | api
  sourceId: string;
  text: string;
  at?: Date;
  /** Только поговорить (/ask): ничего не записывать. */
  chatOnly?: boolean;
  /** Картинки (чеки, билеты, скриншоты); text тогда — подпись к ним, может быть пустой. */
  images?: Picture[];
  /** Клиент для счётчиков фич (feature-events.ts): ставят только ручки API (api/input.ts) и bot.ts — фоновый повтор и импорт не считаются. */
  client?: string;
  /** Фоновый повтор разбора (retryFailed): без проверки частоты (access.ts AiGate). */
  background?: boolean;
  /** Частоту уже отметили до этого (голосовое: перед распознаванием, bot.ts и api/input.ts) — второй раз не считать. */
  gated?: boolean;
}

/** Ветка разбора → фича (feature-list.ts); упавший разбор и уточнение — не фичи. */
const ROUTE_FEATURES: Record<string, string> = { weather: "weather_ask", chat: "chat", draw: "draw", answer: "answer", talk: "talk", apply: "record" };

/** Что модели сказать о картинке — рядом с подписью (prompts.ts parse.picture.one / parse.picture.many). */
const pictureNote = (n: number) => (n > 1 ? prompt("parse.picture.many", { n: String(n) }) : prompt("parse.picture.one"));

/** Как сообщение с картинками выглядит в истории и в базе. */
export const pictureText = (caption: string, n = 1) => {
  const mark = n > 1 ? `📷×${n}` : "📷";
  return caption.trim() ? `${mark} ${caption.trim()}` : n > 1 ? `${mark} Фото` : "📷 Фото";
};

/** Сколько логических вызовов модели ушло на сообщение (messages.llm_calls) и по какой ветке оно прошло (messages.route).
 *  Повторы и запасная модель внутри callLlm — один вызов; попытки по отдельности — в журнале llm_calls (llm.ts). */
interface MsgCalls { id: number; calls: number; route: string; missed?: boolean }
/** Ветка не удалась (модель или художник не ответили) — в счётчики фич она не идёт (handle). */
const missBranch = () => { const c = msgCalls.getStore(); if (c) c.missed = true; };
const msgCalls = new AsyncLocalStorage<MsgCalls>();

/** Служебный текст модели: про JSON (формат её ответа). Если о JSON заговорил сам человек — не служебный. Шире (схема,
 *  инструкция) не ловим: «работаю по схеме 2/2», «прочитала инструкцию» — обычные слова человека. */
export const metaText = (reply: string, said: string) => /json/i.test(reply) && !/json/i.test(said);
/** Разбор с утечкой служебного текста в реплику, уточнение или итог дня — не верить ему: человеку такой текст не показывать. */
export const metaLeak = (p: Pick<Parsed, "reply" | "clarify" | "summary">, said: string) =>
  [p.reply, p.clarify, p.summary].some((t) => typeof t === "string" && t !== "" && metaText(t, said));

export class Pipeline {
  private llm: LlmCall;
  /** publicUrl — адрес веб-приложения для ссылок на дни в ответах (пусто — без ссылок). */
  constructor(private store: Store, llm: LlmCall, private publicUrl = "") {
    this.llm = (m, o) => {
      const c = msgCalls.getStore();
      if (c) c.calls++;
      return llm(m, o);
    };
  }
  /** Ответ модели одним JSON-объектом. Ответила словами — один переспрос, только потом это сбой. Переспрос — тот же разговор
   *  без неудачного ответа, а пометка «ответь JSON» (common.json_retry) — в конце инструкции (system), не репликой человека:
   *  репликой модель разбирала саму пометку вместо его сообщения (06.12.2026: «Мой вес 87.7» → вес не записан, а Рина ответила
   *  «меня ведь никто не слушает, когда я говорю без JSON»). В журнал — только длина ответа и номер сообщения (ревью Б-28). */
  private async askJson(ask: ChatMessage[], kind: "parse" | "correct", id: number): Promise<unknown> {
    const raw = await this.llm(ask, { json: true, kind });
    try {
      return extractJson(raw);
    } catch {
      console.warn(`[${kind}] без JSON, переспрашиваю: ответ ${raw.length} зн., сообщение #${id}`);
      const [sys, ...rest] = ask;
      const again = [{ ...sys, content: `${sys.content}\n\n${prompt("common.json_retry")}` }, ...rest];
      return extractJson(await this.llm(again, { json: true, kind }));
    }
  }
  /** Обработать сообщение со счётчиком вызовов модели; итог — в messages (c.id ставит обработчик, когда сообщение известно). */
  private async counted<T>(fn: (c: MsgCalls) => Promise<T>): Promise<T> {
    const c: MsgCalls = { id: 0, calls: 0, route: "" };
    try {
      return await msgCalls.run(c, () => fn(c));
    } finally {
      // Без ожидания: учёт ответу не мешает и его не задерживает.
      if (c.id && (c.calls || c.route)) void this.store.addMessageCalls(c.id, c.calls, c.route).catch((e) => console.error("[llm calls]", e));
    }
  }

  /** Рисовалка картинок (draw.ts); null — рисование выключено (нет DRAWING=on или ключа, index.ts), горничная честно говорит,
   *  что не рисует. */
  draw: DrawCall | null = null;
  /** Платный доступ (access.ts): перед каждым вызовом модели по сообщению — доступ, частота, дневной потолок. null — без проверки
   *  (тесты конвейера); index.ts ставит его всегда. */
  gate: AiGate | null = null;
  /** Зовётся, когда у пользователя что-то поменялось (записали, отметили, отменили) — например, чтобы обновить список-виджет. */
  onChange: ((u: User) => void) | null = null;
  /** Вопрос «добавить?» закрыт (ответили, отказались, истёк) — убрать кнопки там, где он висит (Telegram).
   *  text — новый текст ответа целиком, outcome — строка итога. */
  onProposal: ((u: User, p: ProposalRow, text: string, outcome: string, groupUndo?: number) => Promise<void>) | null = null;
  /** Человек назвал о себе город или подъём — спросить отдельным сообщением «Записать в профиль?» с кнопками (index.ts → send). */
  onAbout: ((u: User, text: string, buttons: YouButton[]) => Promise<void>) | null = null;
  /** Поиск города для «Записать в профиль?» (you.ts findCities; тесты подставляют свой). */
  cities: (q: string) => Promise<City[]> = findCities;
  /** Через сколько после ответа спросить «Записать в профиль?» (ответ должен успеть уйти первым); тесты ставят 0. */
  aboutDelayMs = 1500;
  /** Последнее отложенное «Записать в профиль?» — тесты ждут его. */
  aboutJob: Promise<void> | null = null;
  changed(u: User) {
    bumpSync(u.id); // сайт и виджет перечитают данные (sync.ts) — правка из Telegram, push или разбора сообщения
    try { this.onChange?.(u); } catch (e) { console.error("[pipeline] onChange", e); }
  }

  /** Запросы, которые сейчас в работе, по ключу (человек, источник, id). Повтор доставки, пришедший, пока первый ещё идёт (виджет
   *  не дождался ответа, Telegram прислал обновление ещё раз), не берёт второй раз лимит и не зовёт модель: ждёт первый и
   *  получает его итог (again: true). Только в памяти процесса — сервер один. */
  private running = new Map<string, Promise<unknown>>();
  /** Сколько разборов и поправок сейчас в работе — очередь для «Здоровья сервера» (server-metrics.ts). */
  get inWork() {
    return this.running.size;
  }
  async inFlight<T>(key: string, fn: () => Promise<T>): Promise<{ value: T; again: boolean }> {
    const busy = this.running.get(key);
    if (busy) return { value: (await busy) as T, again: true };
    const job = fn();
    this.running.set(key, job);
    noteQueue(this.running.size);
    try {
      return { value: await job, again: false };
    } finally {
      this.running.delete(key);
    }
  }
  /** Для вопроса о дне рождения в сообщении нет копии даты. Даже при повторе доставки
   *  берём её из актуального профиля, в том числе после правки или очистки поля. */
  private async replayText(u: User, m: Message, at: Date): Promise<string> {
    const owner = answeredBirthday(m);
    if (owner) return birthdayReply(this.store, u, owner, dayKey(at, u.tz));
    return m.reply ?? persona(u.persona, u).saved[0];
  }

  /** Уже разобранное сообщение с этим id (повтор доставки): прежний ответ — до списания лимита и до платного распознавания
   *  голоса (api/input.ts, bot.ts). heard — текст сообщения (что услышали). Нет или ещё не готово — null. */
  async delivered(u: User, source: string, sourceId: string): Promise<(Reply & { heard: string }) | null> {
    const m = await this.store.messageBySource(u.id, source, sourceId);
    if (!m || m.state !== "done") return null;
    return { text: await this.replayText(u, m, new Date()), emotion: "neutral", messageId: m.id, undoable: false, duplicate: true, heard: m.text };
  }

  pickGroup(u: User, messageId: number, groupId: number, at = new Date(), candidateId?: number) {
    return this.finishDraft(u, messageId, { groupId, candidateId }, at);
  }

  /** Повторный клик не создаёт вторую пачку. Содержимое черновика берём только с сервера. */
  async finishDraft(u: User, messageId: number, pick: { groupId: number; candidateId?: number }
    | { date: string; time: string | null }, at = new Date()): Promise<Reply> {
    const s = this.store;
    const stale: Reply = { text: "Этот выбор устарел. Ничего не меняла.", messageId, undoable: false, emotion: "neutral" };
    const result = await s.transaction(async (): Promise<Reply> => {
      await s.lockTaskBoard(u.id);
      if ((await s.pendingClarify(u.id))?.id !== messageId) return stale;
      await s.lockRow("messages", messageId);
      const msg = await s.message(messageId);
      if (!msg || msg.user_id !== u.id || msg.state !== "clarify") return stale;
      const saved = jsonOf(msg.parse_json);
      const r = saved as unknown as Parsed;
      const destinations: Assignments = new Map();
      if ("date" in pick) {
        const timing = saved.timeChoice as Reply["timeChoice"];
        if (!timing || timing.messageId !== messageId || r.tasks.length !== 1) return stale;
        const t = r.tasks[0];
        if (pick.time) {
          r.tasks = [];
          r.events = [{ title: t.title, date: pick.date, time: pick.time, endTime: null, details: "" }];
        } else t.due = pick.date;
        r.clarify = null;
        r.summary ||= `[${timeOf(at, u.tz)}] ${t.title}`;
      } else {
        const { candidateId, groupId } = pick;
        const choice = saved.groupChoice as Reply["groupChoice"];
        if (!choice || choice.messageId !== messageId) return stale;
        const candidate = choice.candidates?.find(x => x.id === candidateId);
        if (choice.candidates && (!candidate || choice.targetGroupId !== groupId)) return stale;
        const groups = await s.taskGroups(u.id);
        const group = groupId ? groups.find(g => g.id === groupId && choice.groups.some(x => x.id === g.id && x.title === g.title))
          : { id: 0, title: "Без группы" };
        if (!group && candidate) return stale;
        if (!group) return { ...stale, text: "Группа изменилась. Выберите другую.", groupChoice: { ...choice, groups: choice.groups.filter(g => g.id !== groupId) }, clarify: true };
        for (const item of [...r.tasks, ...r.events, ...r.edits]) {
          if ("action" in item) {
            if (item.action !== "group") return stale;
            if (candidate) item.id = candidate.id;
            const tbl = item.kind === "task" ? "tasks" : "events";
            await s.lockRow(tbl, item.id);
            const row = tbl === "tasks" ? await s.task(item.id) : await s.event(item.id);
            if (!row || row.user_id !== u.id || row.title !== (candidate?.title ?? choice.title) ||
                (row.group_id ?? null) !== (candidate ? candidate.group : saved.seenGroup) ||
                (candidate && candidate.date !== ("date_iso" in row ? row.date_iso + (row.time ?? "") : row.due_date ?? "")) ||
                row.status !== (tbl === "tasks" ? "open" : "active")) return stale;
          }
          item.group = group.title;
          destinations.set(item, group);
        }
      }
      const done = await this.apply(u, msg, r, at, destinations);
      const head = r.tasks.length && !r.events.length ? addedTasks(r.tasks.length) : "Готово!";
      const clash = done.touched.length ? await findClash(s, u.id, done.touched) ?? undefined : undefined;
      const text = [head, ...done.lines.filter(l => !l.startsWith("✅ задач:")), ...(clash ? [clashLine(clash, esc)] : [])].join("\n");
      await s.setMessage(msg.id, { state: "done", reply: text, parse_json: JSON.stringify({ ...r, groupChoice: undefined, timeChoice: undefined, ...(clash ? { clash: pairOf(clash) } : {}) }) });
      return { text, messageId, changes: done.changes, undoable: true, emotion: "neutral", clash };
    });
    if (result.undoable) this.changed(u);
    return result;
  }

  async handle(inc: Incoming): Promise<Reply> {
    const { value, again } = await this.inFlight(msgKey(inc.user.id, inc.source, inc.sourceId), () => this.handleNew(inc));
    return again ? { ...value, duplicate: true } : value;
  }
  private async handleNew(inc: Incoming): Promise<Reply> {
    let route = "";
    const r = await this.counted(async (c) => {
      try { return await this.handleOne(inc, c); } finally { route = c.missed ? "" : c.route; }
    });
    // Вопрос другого сообщения всё ещё ждёт (это сообщение его не закрыло) — клиенту признак: вопрос с экрана не убирать.
    const asked = await this.store.pendingClarify(inc.user.id);
    if (asked && asked.id !== r.messageId) r.waiting = asked.id;
    if (!r.duplicate && (r.undoable || r.changes?.length)) this.changed(inc.user);
    // Счётчики фич: ветка, что записано (по виду карточки, раз на сообщение), картинка. Повтор доставки и упавшая ветка — не в счёт.
    if (inc.client && !r.duplicate) {
      const use = (f: string) => countFeature(inc.user, inc.client!, f, 1, inc.at);
      if (ROUTE_FEATURES[route]) use(ROUTE_FEATURES[route]);
      for (const k of new Set((r.changes ?? []).map((x) => x.kind))) use(`rec.${k}`);
      if (inc.images?.length) use("photo");
    }
    return r;
  }

  private async handleOne(inc: Incoming, c: MsgCalls): Promise<Reply> {
    const s = this.store;
    const at = inc.at ?? new Date();
    const u = inc.user;
    const today = dayKey(at, u.tz);
    const p = persona(u.persona, u);
    const pics = inc.images?.length ? inc.images : undefined;
    let birthday = !pics && birthdayQuestion(inc.text);
    const followUp = !pics && !birthday && birthdayFollowUp(inc.text);
    if (followUp) {
      const [prev] = await s.recentMessages(u.id, 1);
      if (prev?.source === inc.source && answeredBirthday(prev)) {
        const elapsed = at.getTime() - Date.parse(prev.received_at);
        if (elapsed >= 0 && elapsed <= 5 * 60_000) birthday = followUp;
      }
    }
    const pending = inc.chatOnly || birthday ? undefined : await s.pendingClarify(u.id);
    const { message, created } = await s.saveMessage({
      userId: u.id, source: inc.source, sourceId: inc.sourceId, text: pics ? pictureText(inc.text, pics.length) : inc.text, dayKey: today,
      replyTo: pics ? undefined : pending?.id, at,
    });
    if (!created && message.state === "done") {
      return { text: await this.replayText(u, message, at), emotion: "neutral", messageId: message.id, undoable: false, duplicate: true };
    }
    // Повтор доставки сообщения, на которое уже задан вопрос (ответ с вопросом не дошёл до клиента): тот же вопрос ещё раз.
    // Без этого повтор считался бы ответом на собственный вопрос («X (уточнение: X)»).
    if (!created && message.state === "clarify" && message.reply) {
      return { text: message.reply, emotion: "neutral", messageId: message.id, undoable: false, clarify: true, duplicate: true,
        timeChoice: jsonOf(message.parse_json).timeChoice as Reply["timeChoice"],
        groupChoice: jsonOf(message.parse_json).groupChoice as Reply["groupChoice"] };
    }
    c.id = message.id;
    // Запрос к ИИ, взятый за это обращение (access.ts): модель не ответила — возвращается, а сообщение помечается «запрос
    // не взят» (owe:<id>), чтобы фоновый повтор взял его сам. failed-сообщение поэтому никогда не держит взятый запрос.
    let taken: Taken | undefined;
    const giveBack = async () => {
      if (!taken || !this.gate) return;
      await this.gate.refund(u, taken);
      taken = undefined;
      await s.kvSet(`owe:${message.id}`, "1");
    };
    // Новое сообщение — прежний вопрос «добавить?» без ответа закрывается (кнопки висят до следующего сообщения).
    await this.closeProposals(u, "expired");

    // Вопрос о Рине не открывает профиль человека. Вопрос о себе не требует модели или календаря.
    if (birthday) {
      const text = await birthdayReply(s, u, birthday, today);
      // Ветка нужна уже для следующего «а у меня?» и повторной доставки. Обычный учёт в counted идёт в фоне.
      await s.transaction(async () => {
        await s.addMessageCalls(message.id, 0, "birthday");
        await s.setMessage(message.id, { state: "done", reply: "" });
      });
      return { text, emotion: "neutral", messageId: message.id, undoable: false };
    }

    // «Какая погода?» — погода дня по городу из «О вас» (weather.ts), без модели и без записи.
    if (!pics && WEATHER_ASK.test(inc.text)) {
      c.route = "weather";
      const wx = await weatherFor(s, u, at).catch(() => null);
      const text = wx ? `${wx.icon} ${wx.text}`
        : cityOf(u) ? "Не получилось узнать погоду — сервис не отвечает. Спросите чуть позже."
        : "Скажите, из какого вы города, — тогда буду знать погоду. Город — в «Персонализации → О вас».";
      await s.setMessage(message.id, { state: "done", reply: text });
      return { text, emotion: (wx?.emotion ?? "neutral") as Emotion, messageId: message.id, undoable: false, ...(wx ? { weather: { kind: wx.kind, sky: wx.sky, ...(wx.danger ? { danger: wx.danger } : {}) } } : {}) };
    }

    // Платный доступ (access.ts): дальше — только модель. Нельзя — сообщение заметкой, без единого вызова модели.
    if (this.gate) {
      // Лимит в штуках (access.ts): обращение человека — один запрос к ИИ; голосовое (gated) уже взяло свой запрос вместе с
      // секундами до распознавания. Фоновый повтор — не в счёт, если запрос уже взят (упало голосовое); не взят (отказ по частоте —
      // reply «rate», или запрос вернули после сбоя модели — owe) — фон берёт его сам, упор — заметкой (blocked), как у человека.
      const human = !inc.background && !inc.gated;
      const owed = Boolean(inc.background && !inc.gated && (message.reply === "rate" || (await s.kvGet(`owe:${message.id}`))));
      const v = await this.gate.check(u, { rate: human, client: inc.background ? undefined : inc.client, take: human || owed ? { calls: 1 } : undefined });
      if (v.ok) {
        taken = v.taken;
        if (owed) await s.kvDel(`owe:${message.id}`);
      }
      if (!v.ok) {
        c.route = "blocked";
        if (v.why === "rate") return this.tooFast(u, message, v.text, Boolean(inc.chatOnly || pics));
        return this.blocked(u, message, v, at, !inc.chatOnly && (!pics || Boolean(inc.text.trim())));
      }
    }

    if (inc.chatOnly) {
      c.route = "chat";
      return this.chat(u, message, at, pics, giveBack);
    }
    // Разбор не дошёл до ветки (упал) — останется «parse».
    c.route = "parse";

    // Ответ на уточнение: разбираем исходное сообщение вместе с ответом. Картинка уточнением не считается.
    // Повтор старого сообщения (фон, «Повторить») — ответ только на тот вопрос, к которому оно было написано (reply_to): ждущий
    // вопрос, заданный уже после него, к нему не относится.
    const original = pending && !pics && (created || message.reply_to === pending.id) ? await s.message(pending.id) : undefined;
    const groupRequest = original && jsonOf(original.parse_json).groupRequest;
    const request = typeof groupRequest === "string" ? groupRequest : original?.text ?? inc.text;
    const text = original
      ? `${request}\n(уточнение: ${inc.text})`
      : pics ? `${inc.text.trim()}\n${pictureNote(pics.length)}`.trim() : inc.text;
    const ctxHabits = await s.activeHabits(u.id);
    // Имена групп привычек — только если хоть одна привычка в группе (без групп — ни одного лишнего запроса).
    const habitGroups = ctxHabits.some((h) => h.group_id != null)
      ? Object.fromEntries((await s.habitGroups(u.id)).map((g) => [g.id, g.title] as const))
      : undefined;
    const groups = await s.taskGroups(u.id);
    const explicit = asksForGroup(text) || !!(original && jsonOf(original.parse_json).groupChoice);
    const auto = !explicit && !pics && !/(?:без (?:папки|групп)|не (?:группируй|раскладывай|распределяй|сортируй))/iu.test(text);
    const ctx = {
      today,
      now: timeOf(at, u.tz),
      tz: u.tz,
      ...(await promptLists(s, u.id, today, text)),
      ...(explicit ? { taskGroups: groups } : auto ? { sortingGroups: groups } : {}),
      habits: ctxHabits,
      ...(habitGroups ? { habitGroups } : {}),
      traits: traitPrompt(await s.traitsOf(u.id)),
      recent: [],
      clarifying: original ? { original: original.text, question: original.reply ?? "" } : undefined,
    };

    let parsed: Parsed;
    try {
      const ask = [
        { role: "system" as const, content: buildPrompt(ctx, p.voice) },
        ...(await this.history(u.id, message.id)),
        { role: "user" as const, content: text, images: pics },
      ];
      const json = await this.askJson(ask, "parse", message.id);
      parsed = normalize(json, { today, now: ctx.now, text: inc.text });
      // Служебный текст модели («…без JSON», «по схеме») — не реплика Рины: такой разбор не верен, это сбой (повторит фон).
      if (metaLeak(parsed, inc.text)) throw Object.assign(new Error("Служебный текст модели в ответе"), { code: "meta" });
    } catch (e) {
      // В базу — только код сбоя (llmErrorCode); в журнал — код и причина провайдера до 100 знаков (errLine), без тела ответа.
      await s.setMessage(message.id, { state: "failed", reply: llmErrorCode(e) });
      await giveBack();
      console.error(`[parse] сообщение #${message.id}:`, errLine(e, { stack: true }));
      return { text: p.failed, emotion: "worried", messageId: message.id, undoable: false, failed: true };
    }
    if (parsed.dropped.length) console.warn(`[parse] отброшено (сообщение #${message.id}):`, droppedLine(parsed.dropped));
    const board: ReturnType<typeof chooseGroups> = parsed.chooseFolder && !original && !/без (?:папки|группы)/iu.test(text) ? { question: "В какую группу положить дело?", pickGroup: true } :
      chooseGroups(parsed, ctx, request, original ? inc.text : undefined);
    await s.setMessage(message.id, { parse_json: JSON.stringify(parsed) });

    // Уточнение по доске не даёт молча записать дело без группы, в том числе при повторном
    // неясном ответе. До разрешения вопроса ни одна часть сообщения не применена.
    const boardReply = async (value: string, ask: boolean, pick = false): Promise<Reply> => {
      const question = ask && !pics;
      const reply = (question ? p.clarify + " " : "") + esc(value);
      const move = parsed.edits.find(e => e.action === "group");
      const seen = move && (move.kind === "task" ? ctx.tasks : ctx.events).find(x => x.id === move.id);
      const n = parsed.events.length + parsed.tasks.length;
      const duplicates = "question" in board && board.candidates && move ? {
        targetGroupId: board.destination!.id,
        candidates: (move.kind === "task" ? ctx.tasks : ctx.events).filter(x => board.candidates!.includes(x.id)).map(x => {
          const date = "date_iso" in x ? x.date_iso + (x.time ?? "") : x.due_date ?? "";
          const when = "date_iso" in x ? humanDay(x.date_iso) + (x.time ? " " + x.time : "") : x.due_date ? humanDay(x.due_date) : "Без срока";
          const label = [groups.find(g => g.id === x.group_id)?.title ?? "Без группы", when, "#" + x.id].join(" · ");
          return { id: x.id, label, date, title: x.title, group: x.group_id ?? null };
        }),
      } : undefined;
      const simple = question && !parsed.question && !parsed.draw && !parsed.talk && !parsed.about &&
        ![parsed.habits, parsed.diary, parsed.traits, parsed.memory, parsed.marks, parsed.metrics, parsed.dates, parsed.money,
          parsed.stash, parsed.suggest.tasks, parsed.suggest.habits].some(x => x.length) &&
        (seen && !n && parsed.edits.length === 1 || n && !parsed.edits.length);
      const timeChoice = simple && parsed.clarify && !parsed.dropped.length && !parsed.chooseFolder &&
        (parsed.chooseTime || (original && /котором часу|какое время/iu.test(parsed.clarify))) &&
        parsed.tasks.length === 1 && n === 1 && !parsed.tasks[0].group && !explicit
          ? { messageId: message.id, title: parsed.tasks[0].title, date: parsed.tasks[0].due ?? today } : undefined;
      const highlighted = (parsed.folderOptions ?? []).map(name => groups.find(g => g.title === name))
        .filter((g): g is TaskGroup => !!g);
      const groupChoice = simple && pick
        ? { messageId: message.id, groups: [...new Set([...highlighted, ...groups])].map(folder), moving: !!move, count: n, ...duplicates,
            title: seen?.title ?? (n === 1 ? (parsed.tasks[0] ?? parsed.events[0]).title : `${n} ${plural(n, "дело", "дела", "дел")}`) } : undefined;
      c.route = question ? "clarify" : "apply";
      await s.transaction(async () => {
        await s.setMessage(message.id, { state: question ? "clarify" : "done", reply,
          ...(question && (original || groupChoice || timeChoice) ? { parse_json: JSON.stringify({ ...parsed, groupRequest: request, groupChoice, timeChoice, seenGroup: seen?.group_id ?? null }) } : {}) });
        if (original) await s.setMessage(original.id, { state: "done" });
      });
      return { text: reply, emotion: "neutral", messageId: message.id, undoable: false, ...(groupChoice ? { groupChoice } : {}), ...(timeChoice ? { timeChoice } : {}), ...(question ? { clarify: true } : {}) };
    };

    // Уточнение — один вопрос, черновик ждёт. Повторно не спрашиваем: второй раз пишем как есть.
    // У картинки не спрашиваем: на ответ её уже не будет — пишем, что разобрали.
    if (parsed.clarify && !pics) {
      if (original && original.reply === p.clarify + " " + esc(parsed.clarify))
        return boardReply("Пока не записала. Можно уточнить детали или закрыть вопрос.", true);
      return boardReply(parsed.clarify, true);
    }
    for (const e of parsed.edits) {
      if (e.action === "reopen") continue;
      if (parsed.edits.some(x => x !== e && x.id === e.id && x.kind === e.kind && (x.action === e.action ||
          (e.action === "group" && !["move", "rename"].includes(x.action)))))
        return boardReply("Для одного дела получилось несколько вариантов. Какой оставить?", true);
      const row = e.kind === "task" ? ctx.tasks.find(x => x.id === e.id) : e.kind === "event" ? ctx.events.find(x => x.id === e.id)
        : e.kind === "date" ? ctx.dates.find(x => x.id === e.id) : e.kind === "habit" ? ctx.habits.find(x => x.id === e.id) : true;
      if (!row) return boardReply("Не нашла запись. Как она называется?", true);
      if (e.action === "move" && e.kind === "task" && e.newTime && !e.newDate && !ctx.tasks.find(t => t.id === e.id)?.due_date)
        return boardReply("На какой день поставить это дело?", true);
      if (e.kind === "date" && e.action !== "cancel" && (e.action !== "move" || !e.newDate || e.newTime))
        return boardReply("На какую дату перенести событие?", true);
    }
    if ("question" in board) return boardReply(board.question, true, board.pickGroup || !!board.candidates);
    if ("already" in board) return boardReply(board.already, false);
    const { destinations } = board;

    // Просьба нарисовать — рисуем, ничего не записываем.
    if (parsed.draw) {
      c.route = "draw";
      return this.drawFor(u, message, parsed, inc.background ? undefined : inc.client);
    }

    // Вопрос про саму картинку («что это?») — отвечаем по ней, а не по записям.
    if (parsed.question && pics) {
      c.route = "chat";
      return this.chat(u, message, at, pics, giveBack);
    }

    // Вопрос и дело в одном сообщении («через 50 дней тест, и покажи мой вес»): сначала записать, потом ответить (ниже, apply).
    const mixed = Boolean(parsed.question) && hasWrites(parsed);
    if (parsed.question && !mixed) {
      c.route = "answer";
      const { text: answer, days, error } = await this.answer(u, parsed, inc.text, today);
      // Фоновый повтор (человеку при сбое разбора обещано «попробую ещё раз»): ответ не сложился — сообщение остаётся
      // неразобранным, фон попробует снова; запрос к ИИ, если взят, возвращается (owe), как у упавшего разбора.
      if (error && inc.background) {
        await s.setMessage(message.id, { state: "failed", reply: `${ANSWER_FAILED}${error}` });
        await giveBack();
        return { text: answer, emotion: "worried", messageId: message.id, undoable: false, failed: true };
      }
      await s.setMessage(message.id, { state: "done", reply: answer });
      if (original) await s.setMessage(original.id, { state: "done" });
      // График к ответу (шаги, игры, задачи, сон) — не вышло посчитать, ответ всё равно уходит.
      const panel = await answerPanel(s, u, inc.text, today, at).catch((e) => { console.error("[panel]", errLine(e, { stack: true })); return null; });
      return { text: answer, emotion: parsed.emotion, messageId: message.id, undoable: false, days, ...(panel ? { panel } : {}) };
    }

    const target = original ?? message;
    c.route = parsed.talk ? "talk" : "apply";
    // Записи и пометка «разобрано» (с коротким ответом — полный ниже его заменит) — одной транзакцией (ревью 03.12.2026, Н-07):
    // сервер упал после записи, но до ответа — повтор доставки того же сообщения получит «уже разобрано», а не запишет всё второй раз.
    const result = await s.transaction(async () => {
      if (parsed.edits.some(e => e.kind === "task" && e.action === "move" && e.newTime)) {
        await s.lockTaskBoard(u.id);
        for (const e of parsed.edits) if (e.kind === "task" && e.newTime) {
          await s.lockRow("tasks", e.id);
          const t = await s.task(e.id);
          const prev = ctx.tasks.find(x => x.id === e.id);
          if (!t || !prev || t.user_id !== u.id || t.status !== "open" || t.due_date !== prev.due_date || t.title !== prev.title || t.group_id !== prev.group_id) return null;
        }
      }
      if (!await lockGroups(s, u.id, ctx, destinations)) return null;
      if (original) {
        await s.lockRow("messages", original.id);
        if ((await s.message(original.id))?.state !== "clarify") return null;
      }
      const alternatives = new Map<Parsed["tasks"][number], number[]>();
      const memory = auto && parsed.tasks.length ? await sortNewTasks(s, u.id, parsed.tasks, groups, destinations, alternatives) : undefined;
      if (destinations.size) parsed.reply = parsed.edits.length ? "Перенесла." : "Готово!";
      if ((parsed.tasks.length > 1 || (parsed.tasks.length && destinations.size)) && !parsed.events.length && !parsed.edits.length) parsed.reply = addedTasks(parsed.tasks.length);
      const done = await this.apply(u, target, parsed, at, destinations);
      if (done.changes.length === 1 && done.ungrouped.length === 1) {
        const ids = alternatives.get(done.ungrouped[0].task);
        if (ids) done.changes[0].groupOptions = groups.filter(g => ids.includes(g.id)).map(folder);
      }
      // Ничего не записано (разговор) — повтор безвреден, пометку ставит полный ответ ниже: короткое «Записала» было бы неправдой.
      if (done.lines.length || done.changes.length) {
        const short = parsed.reply ? mdBold(esc(parsed.reply)) : pick(p.saved, message.id);
        // Ответ на уточнение: у исходного сообщения остаётся его вопрос — разговор (history) видит, о чём спрашивали.
        await s.setMessage(target.id, original ? { state: "done" } : { state: "done", reply: [short, ...done.lines].join("\n") });
      }
      if (original) await s.setMessage(message.id, { state: "done", reply: CLARIFIED });
      return { ...done, memory };
    });
    if (!result) return boardReply("За это время группа или дело изменились. Ничего не меняла. Какое дело и куда положить?", true);
    const { lines, changes, touched, edited, moved } = result;

    // С горничной разговаривают — ответ разговором (как /ask), записанное — строками под ним; не вышло — короткая реплика.
    // Разговор знает, что из сообщения уже записано, — иначе отвечал «записывать не стану», а запись была.
    const talk = parsed.talk
      ? await this.talkText(u, message, at, undefined, lines.map((l) => l.replace(/<[^>]+>/g, ""))).catch((e) => { console.error("[talk]", errLine(e, { stack: true })); missBranch(); })
      : undefined;
    // Вопрос вместе с делом: ответ по записям (уже с только что записанным) — вместо короткой реплики, записанное — строками под ним.
    const answered = mixed ? await this.answer(u, parsed, inc.text, today, savedItems(parsed, lines)) : undefined;
    // У открытки уже есть название и дата. Не подменяем ответ на вопрос или сообщение о других действиях.
    const annual = inc.source === "desktop" && !mixed && !parsed.talk && !parsed.about && parsed.dates.length === 1
      && parsed.dates[0].yearly && changes.length === 1 && changes[0].kind === "date" && lines.length === 1
      && !parsed.suggest.tasks.length && !parsed.suggest.habits.length;
    const head = annual ? pick(lettersOf(u).date === "on" ? [
      "Теперь буду напоминать каждый год.", "Каждый год напомню заранее.", "Буду напоминать об этом каждый год.",
      "Взяла на заметку. Напомню и в следующем году!", "Теперь это наша ежегодная традиция. Я напомню!",
    ] : ["Отметила в календаре на каждый год.", "Записала с ежегодным повтором.", "Теперь эта дата есть в календаре на каждый год."], message.id)
      : answered?.text || talk || (parsed.reply ? mdBold(esc(parsed.reply)) : pick(p.saved, message.id));
    const visible = lines.filter(l => !(head === addedTasks(parsed.tasks.length) && l === `✅ задач: ${parsed.tasks.length}`));
    const body = visible.length ? "\n" + visible.join("\n") : "";
    // Спорное (распорядок, «надо бы когда-нибудь») не записано — спросить кнопками.
    const sug = parsed.suggest;
    const items: ProposalItem[] = [
      ...sug.habits.map((habit) => ({ kind: "habit" as const, habit })),
      ...sug.tasks.map((task) => ({ kind: "task" as const, task })),
    ];
    let ask = "";
    if (items.length) {
      const k = kindsOf(items);
      ask = k.habits && k.tasks ? "Добавить себе?" : k.tasks ? (items.length > 1 ? "Добавить в задачи?" : "Добавить в задачу?")
        : items.length > 1 ? "Хочешь отслеживать как привычки?" : "Хочешь отслеживать как привычку?";
    }
    // План лёг на занятое время — спросить «Сдвинуть?» (не вместе с вопросом «добавить?»: два вопроса сразу путают).
    const clash = !ask && touched.length ? (await findClash(s, u.id, touched)) ?? undefined : undefined;
    // Записанное дальше недели виджет прячет до срока (решение 57) — сказать сразу, а то кажется, что пропало.
    const far = await farNote(s, changes, today, moved);
    let reply = `${head}${body}${far ? "\n" + far : ""}${ask ? "\n" + ask : ""}${clash ? "\n" + clashLine(clash, esc) : ""}`;
    let proposal: Proposal | undefined;
    if (ask) {
      const id = await s.addProposal({
        user_id: u.id, message_id: target.id, text: reply, ask, items: JSON.stringify(items),
        picked: JSON.stringify(items.map((_, i) => i)), remind: sug.remind ? JSON.stringify(sug.remind) : "",
      });
      proposal = proposalView((await s.proposal(id))!);
    } else if (result.memory && !clash && !inc.background && !parsed.about && !mixed && !parsed.talk && !parsed.edits.length) {
      const idea = groupIdea(result.ungrouped, ctx.tasks, result.memory, groups);
      if (idea) {
        // Запись уже сделана. Ошибка необязательного предложения не должна запускать её повтор.
        const row = await s.transaction(async () => {
          await s.lockTaskBoard(u.id);
          if (!await canOffer(s, u.id, idea) || !await currentOffer(s, u.id, idea)) return;
          const ask = "Соберём эти задачи в одну группу?";
          const id = await s.addProposal({ user_id: u.id, message_id: target.id, text: reply + "\n" + ask,
            ask, items: JSON.stringify([idea]), picked: "[0]", remind: "" });
          return s.proposal(id);
        }).catch(e => { console.error("[group-offer]", errLine(e)); return undefined; });
        if (row) {
          reply = row.text;
          proposal = proposalView(row);
        }
      }
    }
    // Пара вопроса «Сдвинуть?» — в parse_json ответа, рядом с разбором: decideClash узнаёт строку ⚠ по паре планов, а не по
    // названию (план могли переименовать, пока висят кнопки), и отличает её от вопроса поправки к этому ответу.
    const base = original ? jsonOf(original.parse_json) : parsed;
    await s.setMessage(target.id, { state: "done", reply, ...(clash ? { parse_json: JSON.stringify({ ...base, clash: pairOf(clash) }) } : {}) });
    // Сказал о себе город или подъём — «Записать в профиль?» отдельным сообщением с кнопками, после ответа: ответ не ждёт
    // геокодер, а вопрос приходит вслед за ним (aboutDelayMs). Не вышло (нет сети) — молча.
    if (parsed.about && this.onAbout) {
      const onAbout = this.onAbout, about = parsed.about, cities = this.cities;
      this.aboutJob = new Promise<void>((done) => setTimeout(() => {
        aboutOffer(s, u, about, cities)
          .then((o) => (o ? onAbout(u, o.text, o.buttons) : undefined))
          .catch((e) => console.error("[about]", errLine(e, { stack: true })))
          .finally(done);
      }, this.aboutDelayMs));
    }
    // Ссылки на задачи, что уже есть: названные в ответе (из списка, что видела модель) и поправленные словами (переименована,
    // новый срок, снова открыта). Только те, что после записи ещё открыты, — и не только что записанные (у них карточка).
    // Номера других таблиц из того же запроса: «#7» у плана — не задача #7 (taskRefsIn).
    const otherIds = [...ctx.events, ...ctx.dates, ...ctx.habits, ...ctx.memory, ...(ctx.notes ?? []), ...(ctx.trash ?? [])].map((x) => x.id);
    const refs = await this.taskRefs(u.id, [...edited, ...taskRefsIn(head, ctx.tasks, otherIds)], changes);
    // Левая панель виджета: график записанного (сон, вес, траты, привычка); несколько дел — очередью (panel.ts).
    // Вопрос вместе с делом: график записанного нет — график ответа (сон, шаги, вес…).
    const panels = await writtenPanels(s, u, today, changes, parsed.marks).catch((e) => { console.error("[panel]", errLine(e, { stack: true })); return []; });
    const asked = mixed && !panels.length ? await answerPanel(s, u, inc.text, today, at).catch((e) => { console.error("[panel]", errLine(e, { stack: true })); return null; }) : null;
    const side = panels.length === 1 ? { panel: panels[0] } : panels.length ? { panels } : asked ? { panel: asked } : {};
    return { text: reply, emotion: parsed.emotion, messageId: target.id, undoable: lines.length > 0, changes, ...(refs.length ? { refs } : {}), ...(answered?.days.length ? { days: answered.days } : {}), proposal, clash, ...side };
  }

  /** Открытые задачи человека по id (порядок сохраняется, повторы и записанные этим ответом — мимо), не больше REFS_MAX. */
  private async taskRefs(userId: number, ids: number[], changes: Change[]): Promise<TaskRef[]> {
    const fresh = new Set(changes.filter((c) => c.ref?.tbl === "tasks").map((c) => c.ref!.id));
    const out: TaskRef[] = [];
    for (const id of [...new Set(ids)]) {
      if (out.length >= REFS_MAX) break;
      if (fresh.has(id)) continue;
      const t = await this.store.task(id);
      if (t && t.user_id === userId && t.status === "open") out.push({ tbl: "tasks", id: t.id, title: t.title });
    }
    return out;
  }

  /** «Нарисуй …»: картинка от RunPod сохраняется (drawings) и уходит в ответ. Рисование выключено или сбой — сказать словами
   *  (выключено — «Рисовать я пока не умею.» без имён переменных и ключей, решение 65). */
  private async drawFor(u: User, message: Message, parsed: Parsed, client?: string): Promise<Reply> {
    const s = this.store;
    const d = parsed.draw!;
    const done = async (text: string, emotion: Emotion, drawing?: Reply["drawing"]): Promise<Reply> => {
      await s.setMessage(message.id, { state: "done", reply: text });
      return { text, emotion, messageId: message.id, undoable: false, drawing };
    };
    if (!this.draw) return done("Рисовать я пока не умею.", "awkward");
    let pic: Picture;
    // Рисунок — тоже вызов модели у сообщения (самый дорогой): в «Дорогих сообщениях» и «По веткам» он виден.
    // Рисунок дороже разбора: ещё раз сверить денежные потолки (частоту не считать — это то же сообщение).
    // Лимит картинок в день (access.ts): сам запрос сообщения уже взят в разборе — здесь только рисунок.
    const v = this.gate ? await this.gate.check(u, { rate: false, client, take: { draws: 1 } }) : null;
    if (v && !v.ok) return done(v.text, "worried");
    const c = msgCalls.getStore();
    if (c) c.calls++;
    try {
      pic = await this.draw(d.prompt);
    } catch (e) {
      // Человек ничего не получил — картинка возвращается (как у голоса при сбое распознавания).
      if (v?.ok) await this.gate?.refund(u, v.taken);
      console.error("[draw]", errLine(e, { stack: true }));
      missBranch();
      return done(`Не вышло нарисовать${d.title ? ` «${esc(d.title)}»` : ""} — художник не ответил. Попробуйте ещё раз чуть позже.`, "worried");
    }
    const id = await s.addDrawing({ user_id: u.id, message_id: message.id, prompt: d.prompt, title: d.title, mime: pic.mime, data: pic.data });
    const text = parsed.reply ? esc(parsed.reply) : d.title ? `Готово: ${esc(d.title)}.` : "Готово, вот картинка.";
    return done(text, parsed.emotion === "neutral" ? "proud" : parsed.emotion, { id, mime: pic.mime, data: pic.data, title: d.title });
  }

  /** Ответ на «Сдвинуть на …?»: shift — перенести план после занятого, keep — оставить оба и больше про эту пару не спрашивать.
   *  reply — ответ сообщения с итогом вместо строки вопроса (для Telegram), null — строки вопроса там нет или вопрос не его
   *  (задала поправка к ответу: итог тогда — у её служебного сообщения). */
  async decideClash(u: User, messageId: number, eventId: number, withId: number, choice: ClashChoice): Promise<{ text: string; reply: string | null }> {
    const s = this.store;
    const [e, other, msg] = [await s.event(eventId), await s.event(withId), await s.message(messageId)];
    if (!e || !other || !msg || e.user_id !== u.id || other.user_id !== u.id || msg.user_id !== u.id) return { text: "Не нашла эти планы.", reply: null };
    let text: string;
    if (choice === "keep" || e.status !== "active") {
      await keepPair(s, u.id, e.id, other.id);
      text = e.status === "active" ? "Хорошо, оставила оба." : "Этого плана уже нет в списке.";
    } else {
      const day = await s.eventsBetween(u.id, e.date_iso, e.date_iso);
      const to = shiftTime(e, day);
      if (!to) text = day.some((b) => b.id !== e.id && overlaps(e, b)) ? "Сдвинуть некуда: до конца дня всё занято." : "Уже ни на что не ложится.";
      else {
        await s.transaction(async () => {
          await s.logAction(u.id, messageId, "update", "events", e.id, { time: e.time, end_time: e.end_time });
          await freezeTemplate(s, e, { time: to.time, end_time: to.end });
          await s.updateEvent(e.id, { time: to.time, end_time: to.end });
          await s.cancelReminders("event", e.id);
          await planEventReminders(s, u, (await s.event(e.id))!, new Date());
        });
        text = `Сдвинула «${esc(e.title)}» на ${to.time}${to.end ? "–" + to.end : ""}.`;
        this.changed(u);
      }
    }
    // Чей вопрос — по паре планов, а не по названию (план могли переименовать, пока висят кнопки). Вопрос мог задать и ответ,
    // и поправка к нему (её служебное сообщение: reply_to — этот ответ, кнопки — с messageId ответа), и оба — про одну пару:
    // тогда итог встаёт вместо обеих строк. У поправки clash уходит в clashDone — повтор поправки кнопок не вернёт, а
    // повторная кнопка строку ответа не тронет. Журнал сдвига — всё равно под ответом: одна «↩ Отменить» откатывает всё.
    let byFix = false;
    for (const m of await s.repliesTo(u.id, msg.id)) {
      if (!m.source_id.startsWith(CORRECT_SOURCE)) continue;
      const { clash, ...rest } = savedOf(m);
      if (samePair(rest.clashDone, eventId, withId)) byFix = true;
      if (!clash || !samePair(clash, eventId, withId)) continue;
      byFix = true;
      await s.setMessage(m.id, { reply: (m.reply ?? "").replace(clashLine(clash, esc), text), parse_json: JSON.stringify({ ...rest, clashDone: pairOf(clash) }) });
    }
    // Строка ⚠ ответа (она у него одна) — если пара его; у ответа без пары (записан до поправок) — если пару не спрашивала поправка.
    const own = jsonOf(msg.parse_json).clash;
    const mine = own ? samePair(own, eventId, withId) : !byFix;
    const line = mine ? (msg.reply ?? "").split("\n").find((l) => l.startsWith("⚠ ")) : undefined;
    const reply = line ? msg.reply!.replace(line, text) : null;
    if (reply) await s.setMessage(messageId, { reply });
    return { text, reply };
  }

  /** Отметить / снять пункт вопроса (галочки в Telegram). */
  async toggleProposal(u: User, id: number, index: number): Promise<Proposal | null> {
    const p = await this.store.proposal(id);
    if (!p || p.user_id !== u.id || p.status !== "open" || !itemsOf(p)[index] || itemsOf(p)[index].kind === "taskGroup") return null;
    const picked = pickedOf(p);
    const next = picked.includes(index) ? picked.filter((i) => i !== index) : [...picked, index].sort((a, b) => a - b);
    await this.store.updateProposal(id, { picked: JSON.stringify(next) });
    return proposalView({ ...p, picked: JSON.stringify(next) });
  }

  /** Пока ждём согласия, переименование, отметка или перенос в другой копии закрывают предложение. */
  async currentProposal(u: User, id: number) {
    const p = await this.store.proposal(id);
    if (!p || p.user_id !== u.id) return null;
    const [item] = itemsOf(p);
    if (p.status === "open" && item?.kind === "taskGroup" &&
        (Date.now() - Date.parse(p.created_at) >= PROPOSAL_TTL_MS || !await currentOffer(this.store, u.id, item))) {
      return (await this.decideGroup(u, id, "expire")).proposal;
    }
    return proposalView(p);
  }

  private async decideGroup(u: User, id: number, choice: ProposalChoice) {
    const s = this.store;
    const answer = await s.transaction(async () => {
      await s.lockTaskBoard(u.id);
      const p = await s.proposal(id);
      if (!p || p.user_id !== u.id || p.status !== "open") return { p, done: false, text: "Этот вопрос уже закрыт." };
      const [offer] = itemsOf(p);
      if (offer?.kind !== "taskGroup" || choice === "remind") return { p, done: false, text: "Здесь можно только создать группу или отказаться." };
      let text = "Группу не создавала.";
      let status: ProposalRow["status"] = "expired";
      let messageId: number | undefined;
      if (Date.now() - Date.parse(p.created_at) < PROPOSAL_TTL_MS) {
        if (choice === "decline") {
          text = "Хорошо, оставила задачи как есть.";
          status = "declined";
          offer.declinedAt = Date.now();
        } else if (choice === "add") {
          const created = await createOfferedGroup(s, u.id, offer);
          if (created) {
            messageId = await this.recordManual(u, `Новая группа задач · ${offer.title}`,
              log => log("task_groups", created.id, created.edit));
            text = `Собрала задачи в группу «${esc(offer.title)}».`;
            status = "accepted";
          } else text = "Список уже изменился. Группу не создавала.";
        }
      }
      await s.updateProposal(id, { status, ...(offer.declinedAt ? { items: JSON.stringify([offer]) } : {}) });
      // Не затираем более поздние правки к исходному ответу.
      const msg = await s.message(p.message_id);
      const reply = (msg?.reply ?? p.text).replace(p.ask, () => text);
      if (msg?.reply?.includes(p.ask)) await s.setMessage(p.message_id, { reply });
      return { p: { ...p, status }, text, reply, messageId, done: status !== "expired" };
    });
    if (answer.messageId) this.changed(u);
    if (answer.p && answer.reply) {
      try { await this.onProposal?.(u, answer.p, answer.reply, answer.text, answer.messageId); }
      catch (e) { console.error("[group-offer]", errLine(e)); }
    }
    return { text: answer.text, changes: [], done: answer.done,
      proposal: answer.p?.user_id === u.id ? proposalView(answer.p) : null,
      ...(answer.messageId ? { messageId: answer.messageId, undoable: true } : {}) };
  }

  /** Ответ на вопрос «добавить?». picked — отмеченные (из приложения); без него — сохранённые. */
  async decideProposal(u: User, id: number, choice: ProposalChoice, picked?: number[]): Promise<{ text: string; changes: Change[]; proposal: Proposal | null; done: boolean; messageId?: number; undoable?: boolean }> {
    const s = this.store;
    const p = await s.proposal(id);
    if (!p || p.user_id !== u.id) return { text: "Не нашла этот вопрос.", changes: [], proposal: null, done: false };
    if (p.status !== "open") {
      const said = p.status === "accepted" ? "Уже добавила." : p.status === "declined" ? "Уже решили: не добавляю." : "Этот вопрос уже закрыт.";
      return { text: said, changes: [], proposal: proposalView(p), done: false };
    }
    const items = itemsOf(p);
    if (items[0]?.kind === "taskGroup") {
      if (choice === "add" && picked && (picked.length !== 1 || picked[0] !== 0))
        return { text: "Группа не выбрана.", changes: [], proposal: proposalView(p), done: false };
      return this.decideGroup(u, id, choice);
    }
    if (choice === "expire") return { text: "Этот вопрос ждёт ответа.", changes: [], proposal: proposalView(p), done: false };
    const chosen = (picked ?? pickedOf(p)).filter((i, k, a) => items[i] && a.indexOf(i) === k);
    if (choice !== "decline" && !chosen.length) return { text: "Отметь хотя бы одно.", changes: [], proposal: proposalView(p), done: false };
    if (choice === "decline") {
      await this.close(u, p, "declined", "Хорошо, не добавляю.");
      return { text: "Хорошо, не добавляю.", changes: [], proposal: proposalView({ ...p, status: "declined" }), done: true };
    }
    const remind: Proposal["remind"] = choice === "remind" && p.remind ? JSON.parse(p.remind) : null;
    const changes: Change[] = [];
    const habits: string[] = [];
    const tasks: string[] = [];
    await s.transaction(async () => {
      for (const i of chosen) {
        const it = items[i];
        if (it.kind === "habit") {
          const h = it.habit;
          // «Добавить в привычки» — только в список: без напоминаний и вечерних вопросов.
          const times = remind ? [remind.time] : [];
          const row = { title: h.title, days: h.days, times: JSON.stringify(times), start_date: h.start, end_date: h.end, quiet: remind ? 0 : 1, per_day: h.perDay ?? 1, every: h.every ?? 1 };
          const hid = await s.addHabit({ user_id: u.id, ...row, message_id: p.message_id });
          await s.logAction(u.id, p.message_id, "add", "habits", hid);
          habits.push(h.title);
          changes.push(habitCard({ id: hid, ...row }));
        } else if (it.kind === "task") {
          const t = it.task;
          const tid = await s.addTask({ user_id: u.id, title: t.title, priority: t.priority, category: t.category, due_date: t.due, notes: "", message_id: p.message_id });
          await s.logAction(u.id, p.message_id, "add", "tasks", tid);
          tasks.push(t.title);
          changes.push(taskCard({ id: tid, title: t.title, due_date: t.due }));
        }
      }
    });
    const out = [
      habits.length ? `✅ В привычках: ${habits.map(esc).join(", ")}${remind ? ` · напомню в ${remind.time}` : ""}` : "",
      tasks.length ? `✅ В задачах: ${tasks.map(esc).join(", ")}` : "",
    ].filter(Boolean).join("\n");
    await this.close(u, p, "accepted", out);
    this.changed(u);
    return { text: out, changes, proposal: proposalView({ ...p, status: "accepted", picked: JSON.stringify(chosen) }), done: true };
  }

  /** Закрыть открытые вопросы пользователя (только по одному сообщению, если указано). */
  private async closeProposals(u: User, status: "expired" | "declined", messageId?: number) {
    for (const p of await this.store.openProposals(u.id)) {
      if (messageId !== undefined && p.message_id !== messageId) continue;
      if (itemsOf(p)[0]?.kind === "taskGroup") {
        await this.decideGroup(u, p.id, "expire");
        continue;
      }
      const k = kindsOf(itemsOf(p));
      const out = status === "declined" ? "Хорошо, не добавляю."
        : k.habits && k.tasks ? "Не стала добавлять." : k.tasks ? "Не стала добавлять в задачи." : "Не стала добавлять в привычки.";
      await this.close(u, p, status, out);
    }
  }
  private async close(u: User, p: ProposalRow, status: ProposalRow["status"], outcome: string) {
    await this.store.updateProposal(p.id, { status });
    const text = p.ask && p.text.includes(p.ask) ? p.text.replace(p.ask, outcome) : `${p.text}\n${outcome}`;
    await this.store.setMessage(p.message_id, { reply: text });
    try {
      await this.onProposal?.(u, { ...p, status }, text, outcome);
    } catch (e) {
      console.error("[pipeline] onProposal", e);
    }
  }

  /** Вопросы без ответа дольше суток — закрыть (зовётся по таймеру). */
  async sweepProposals(now = new Date()) {
    const before = new Date(now.getTime() - PROPOSAL_TTL_MS).toISOString();
    const seen = new Set<number>();
    for (const p of await this.store.openProposals(null, before)) {
      if (seen.has(p.user_id)) continue;
      seen.add(p.user_id);
      const u = await this.store.user(p.user_id);
      if (u) await this.closeProposals(u, "expired");
    }
  }

  private async history(userId: number, beforeId: number) {
    return (await this.store.recentMessages(userId, 7))
      .filter((m) => m.id !== beforeId && m.state !== "failed" && !m.reply?.startsWith(ASKED_AGAIN))
      // Также исключаем старые ответы модели на эти вопросы, где дата могла быть выдумана.
      .filter((m) => m.route !== "birthday" && !birthdayQuestion(m.text))
      .slice(-6)
      .flatMap((m) => [
        { role: "user" as const, content: m.text },
        // Служебные коды сбоя (answer:…, chat:…) — не реплики Рины: человек их не видел, модели их не показывать.
        // Служебный текст модели («…без JSON»), если такой когда-то ушёл, — тоже: модель его подхватит и повторит.
        ...(m.reply && !m.reply.startsWith(ANSWER_FAILED) && !m.reply.startsWith(CHAT_FAILED) && !metaText(m.reply, m.text)
          ? [{ role: "assistant" as const, content: m.reply.replace(/<[^>]+>/g, "") }] : []),
      ]);
  }

  /** Записать разобранное. Вызывать внутри транзакции. */
  /** touched — планы, которые записали или перенесли: их проверяет findClash. */
  private async apply(u: User, msg: Message, r: Parsed, at: Date, destinations: Assignments = new Map()) {
    const s = this.store;
    const ungrouped: { id: number; task: Parsed["tasks"][number] }[] = [];
    const log = (kind: string, tbl: Table, id: number, before?: unknown) => s.logAction(u.id, msg.id, kind, tbl, id, before);
    const sections: Section[] = [];
    const groupLines: string[] = [];
    const folders = new Map((destinations.size || r.edits.some(e => e.action === "move") ? await s.taskGroups(u.id) : []).map(g => [g.id, folder(g)]));
    const editCards = new Map<number, Change>();
    const addCard = (card: Change, item: Parsed["tasks"][number] | Parsed["events"][number]) => {
      const group = destinations.get(item);
      if (group?.id) {
        card.group = folders.get(group.id);
        card.detail = [card.detail, `Группа «${group.title}»`].filter(Boolean).join(" · ");
        groupLines.push(`«${esc(item.title)}» ${esc(destinationText(group))}`);
      }
      changes.push(card);
    };
    const editLines: string[] = [];
    const renamed = (before: string, after: string) => {
      editCards.set(editLines.length, { kind: "edit", title: "Новое название", detail: `${before} → ${after}`,
        view: { type: "move", before, after } });
    };
    const moved: FarRef[] = []; // перенесённые словами планы и задачи (и снова открытые) — для строки «⏳» (farNote)
    const edited: number[] = []; // задачи, поправленные словами и оставшиеся в списке, — ссылкой под ответом (TaskRef)
    const markLines: string[] = [];
    const changes: Change[] = [];
    const touched: number[] = [];

    for (const d of r.diary) {
      const id = await s.addDiary(u.id, d.dayKey, d.section, d.text, msg.id, d.topic);
      await log("add", "diary", id);
      sections.push(d.section);
      changes.push(diaryCard({ id, section: d.section, topic: d.topic, text: d.text, day_key: d.dayKey }));
    }
    if (r.summary) await log("add", "diary", await s.addDiary(u.id, r.dayKey, "summary", r.summary, msg.id));
    if (r.tags.length) await log("add", "diary", await s.addDiary(u.id, r.dayKey, "tags", r.tags.join(", "), msg.id));

    for (const e of r.events) {
      const group = destinations.get(e);
      const id = await s.addEvent({
        user_id: u.id, title: e.title, date_iso: e.date, time: e.time, end_time: e.endTime, details: e.details,
        domain: "life", message_id: msg.id, group_id: group?.id || null,
      });
      await log("add", "events", id, group?.id ? { if_group: group.id } : undefined);
      touched.push(id);
      const event = (await s.event(id))!;
      await planEventReminders(s, u, event, at);
      addCard(eventCard(event), e);
    }
    for (const t of r.tasks) {
      const id = await s.addTask({
        user_id: u.id, title: t.title, priority: t.priority, category: t.category, due_date: t.due, notes: "", message_id: msg.id,
      });
      const group = destinations.get(t);
      if (group?.id && !await s.setTaskPlacement(u.id, { id, status: "open", group_id: null, pos: null }, { group_id: group.id, pos: null })) {
        throw new Error("Группа задачи изменилась во время записи");
      }
      await log("add", "tasks", id, group?.id ? { if_group: group.id } : undefined);
      if (!group) ungrouped.push({ id, task: t });
      addCard(taskCard({ id, title: t.title, due_date: t.due }), t);
    }
    // Заметки «на потом» — на полку; то, что там уже лежит, второй раз не кладём.
    const noteLines: string[] = [];
    if (r.stash.length) {
      const shelved = (await s.notesOf(u.id)).filter((n) => n.status === "open").map((n) => ({ shelf: n.shelf, title: n.title }));
      for (const n of r.stash) {
        if (shelved.some((x) => x.shelf === n.shelf && sameNote(x.title, n.title))) {
          noteLines.push(`📌 уже на полке «${SHELVES[n.shelf]}»: ${esc(n.title)}`);
          continue;
        }
        const id = await s.addNote({ user_id: u.id, shelf: n.shelf, title: n.title, note: n.note, message_id: msg.id });
        await log("add", "notes", id);
        shelved.push(n);
        noteLines.push(`📌 на полку «${SHELVES[n.shelf]}»: ${esc(n.title)}`);
        changes.push(noteCard({ id, shelf: n.shelf, title: n.title, note: n.note }));
      }
    }
    for (const d of r.dates) {
      const id = await s.addDate({
        user_id: u.id, title: d.title, date_iso: d.date, type: d.type, person: d.person, notes: "", yearly: d.yearly ? 1 : 0,
        message_id: msg.id,
      });
      await log("add", "dates", id);
      changes.push(dateCard({ id, title: d.title, date_iso: d.date, yearly: d.yearly ? 1 : 0 }));
    }
    const memory = await s.activeMemory(u.id);
    for (const m of r.memory) {
      if (m.replaces) {
        const old = memory.find((x) => x.id === m.replaces);
        if (old) {
          await s.setMemoryStatus(old.id, "superseded");
          await log("status", "memory", old.id, { status: "active" });
        }
      }
      const id = await s.addMemory(u.id, m.kind, m.subject, m.text, msg.id);
      await log("add", "memory", id);
      changes.push(memoryCard({ id, subject: m.subject, text: m.text }));
    }
    const traitLines: string[] = [];
    for (const t of r.traits) {
      const got = await addTraitFromChat(s, u.id, t, msg.id);
      if (!got) continue;
      await log(got.before ? "status" : "add", "traits", got.id, got.before ?? undefined);
      traitLines.push(`${t.kind === "buff" ? "✨ в профиль, баф" : "🛡 в профиль, дебаф"}: ${esc(t.title)}`);
      // Вернули снятый: в базе прежнее название и пометка, а карточка — по словам модели, из базы её не собрать — без ref.
      const { ref, ...card } = traitCard({ id: got.id, kind: t.kind, title: t.title, note: t.note });
      changes.push(got.before ? card : { ...card, ref });
    }
    for (const m of r.metrics) {
      const id = await s.addMetric({
        user_id: u.id, day_key: m.dayKey, key: m.key, label: m.label, value: m.value, unit: m.unit, note: m.note,
        source: "text", message_id: msg.id,
      });
      await log("add", "metrics", id);
      changes.push(metricCard({ id, ...m }));
    }
    for (const m of r.money) {
      const id = await s.addMoney({
        user_id: u.id, day_key: m.dayKey, kind: m.kind, amount: m.amount, currency: m.currency, category: m.category,
        note: m.note, message_id: msg.id,
      });
      await log("add", "money", id);
      changes.push(moneyCard({ id, ...m, day_key: m.dayKey }));
    }
    for (const h of r.habits) {
      const row = { title: h.title, days: h.days, times: JSON.stringify(h.times), start_date: h.start, end_date: h.end, per_day: h.perDay ?? 1, every: h.every ?? 1 };
      const id = await s.addHabit({ user_id: u.id, ...row, message_id: msg.id });
      await log("add", "habits", id);
      changes.push(habitCard({ id, ...row, quiet: 0 }));
    }
    for (const m of r.marks) {
      const h = await s.habit(m.habitId);
      if (!h || h.user_id !== u.id) continue;
      // Завершённую (день после конца), удалённую и день до начала не отметить — строкой в ответе, как у кнопок (markRefusal).
      const refused = markRefusal(h, m.dayKey);
      if (refused) {
        markLines.push(`⛔ ${esc(h.title)}: ${esc(refused.charAt(0).toLowerCase() + refused.slice(1))}`);
        continue;
      }
      const add = m.amount ? { amount: m.amount, unit: m.unit } : undefined;
      const much = m.amount ? ` · ${m.amount}${m.unit ? " " + m.unit : ""}` : "";
      // ×N (per_day > 1): «выпил стакан воды» — одна отметка из N (stepMark); день сделан, когда отмечено N раз.
      const need = perDayOf(h);
      if (m.status === "done" && need > 1) {
        let r = await s.stepMark(h.id, m.dayKey, 1, need, msg.id, add);
        if (!r.changed) {
          markLines.push(`✅ ${esc(h.title)}: уже ${need}/${need}`);
          continue;
        }
        await log("mark", "habit_marks", r.id, r.before ?? null);
        const steps = m.steps ?? (m.amount && !/при[её]м|подход/iu.test(h.title) && Number.isInteger(m.amount) && /^(стакан(а|ов)?|раз(а)?)$/iu.test(m.unit) ? m.amount : 1);
        for (let i = 1; i < Math.min(steps, need) && r.status !== "done"; i++) {
          r = await s.stepMark(h.id, m.dayKey, 1, need, msg.id);
        }
        const n = Math.min(r.count, need);
        const full = r.status === "done";
        markLines.push(`${full ? "✅" : "◐"} ${esc(h.title)} ${n}/${need}${esc(much)}`);
        changes.push({ kind: "mark", title: h.title, detail: `${full ? "отмечено ✅" : "отмечено"} ${n}/${need}${much}`,
          view: { type: "steps", day: m.dayKey, count: n, total: need, amount: much } });
        continue;
      }
      const { id, before } = await s.markHabit(h.id, m.dayKey, m.status, msg.id, add, need);
      await log("mark", "habit_marks", id, before ?? null);
      markLines.push(`${m.status === "done" ? "✅" : "➖"} ${esc(h.title)}${esc(much)}`);
      changes.push({ kind: "mark", title: h.title, detail: (m.status === "done" ? "отмечено ✅" : "пропуск ➖") + much,
        view: { type: "steps", day: m.dayKey, count: m.status === "done" ? 1 : 0, total: need, amount: much } });
    }

    // Сначала назначаем папку, чтобы план при преобразовании унаследовал её.
    for (const e of [...r.edits].sort((a,b) => Number(b.action === "group") - Number(a.action === "group") || Number(b.action === "rename") - Number(a.action === "rename"))) {
      if (e.action === "group") {
        const group = destinations.get(e);
        if (!group) continue;
        const row = e.kind === "task" ? await s.task(e.id) : await s.event(e.id);
        if (!row || row.user_id !== u.id) continue;
        await moveDeed(s, u.id, msg.id, e, group);
        editCards.set(editLines.length, { ...("date_iso" in row ? eventCard(row) : taskCard(row)),
          group: folders.get(group.id) ?? { id: 0, title: "Без группы", color: 0 } });
        editLines.push(`«${esc(row.title)}» теперь ${esc(destinationText(group))}.`);
        continue;
      }
      if (e.kind === "event") {
        const ev = await s.event(e.id);
        if (!ev || ev.user_id !== u.id) continue;
        const before = { date_iso: ev.date_iso, time: ev.time, end_time: ev.end_time, status: ev.status, done_at: ev.done_at, done_day: ev.done_day, title: ev.title };
        // Первый план серии правят словами как одно занятие — как мышью на сайте и в виджете (решение 68, repeat.ts freezeTemplate).
        await freezeTemplate(s, ev, e.action === "rename" ? { title: e.newTitle! } : e.action === "cancel" ? { status: "cancelled" }
          : e.action === "done" || e.action === "reopen" ? {} : { date_iso: e.newDate ?? ev.date_iso, time: e.newTime ?? ev.time });
        if (e.action === "rename") {
          await s.updateEvent(ev.id, { title: e.newTitle! });
          renamed(ev.title, e.newTitle!);
        }
        else if (e.action === "cancel") await s.updateEvent(ev.id, { status: "cancelled" });
        else if (e.action === "done") await s.updateEvent(ev.id, { status: "done" });
        else if (e.action === "reopen") await s.updateEvent(ev.id, { status: "active" });
        else {
          await s.updateEvent(ev.id, { date_iso: e.newDate ?? ev.date_iso, time: e.newTime ?? ev.time,
            ...(e.newTime ? { end_time: shiftedEnd(ev, e.newTime) } : {}) });
          touched.push(ev.id);
          if (e.newDate && e.newDate !== ev.date_iso) moved.push({ tbl: "events", id: ev.id });
        }
        await log("update", "events", ev.id, before);
        await s.cancelReminders("event", ev.id);
        const now = (await s.event(ev.id))!;
        if (now.status === "active") await planEventReminders(s, u, now, at);
        if (e.action === "move") {
          const sameDay = ev.date_iso === now.date_iso;
          const when = (row: typeof ev) => [sameDay ? "" : humanDay(row.date_iso, true),
            row.time ? [row.time, row.end_time].filter(Boolean).join("–") : "весь день"].filter(Boolean).join(" ");
          editCards.set(editLines.length, { ...eventCard(now), view: { type: "move",
            day: sameDay ? now.date_iso : undefined, before: when(ev), after: when(now) } });
        }
        editLines.push(
          e.action === "cancel" ? `✖ отменено: ${esc(ev.title)}`
            : e.action === "done" ? `✔ состоялось: ${esc(ev.title)}`
            : e.action === "reopen" ? `↺ снова в планах: ${esc(ev.title)}`
            : e.action === "rename" ? `✎ переименовано: ${esc(ev.title)} → ${esc(now.title)}`
            : `➜ перенесено: ${esc(ev.title)} → ${now.date_iso}${now.time ? " " + now.time : ""}`,
        );
      } else if (e.kind === "task") {
        const t = await s.task(e.id);
        if (!t || t.user_id !== u.id) continue;
        // done_at и closed_at — чтобы «Отменить» вернула прежние моменты отметки (Store.updateTask), а не «сейчас».
        const before = { status: t.status, due_date: t.due_date, title: t.title, done_at: t.done_at, done_day: t.done_day, closed_at: t.closed_at ?? null };
        if (e.action === "move" && e.newTime) {
          const date_iso = e.newDate ?? t.due_date!;
          const id = await s.addEvent({ user_id: u.id, title: t.title, date_iso, time: e.newTime, end_time: null,
            details: t.notes, domain: "life", message_id: msg.id, group_id: t.group_id });
          await s.updateTask(t.id, { status: "planned" });
          await s.cancelReminders("task", t.id);
          await log("update", "tasks", t.id, before);
          await log("add", "events", id, t.group_id ? { if_group: t.group_id } : undefined);
          const plan = (await s.event(id))!;
          await planEventReminders(s, u, plan, at);
          touched.push(id);
          editCards.set(editLines.length, { ...eventCard(plan), group: folders.get(t.group_id ?? 0) });
          editLines.push(`➜ ${esc(t.title)} · ${humanDay(date_iso)} ${e.newTime}`);
          continue;
        }
        if (e.action === "move") editCards.set(editLines.length, { ...taskCard({ ...t, due_date: e.newDate }),
          view: { type: "move", before: t.due_date ? humanDay(t.due_date, true) : "Без срока",
            after: e.newDate ? humanDay(e.newDate, true) : "Без срока" } });
        if (e.action === "rename") {
          await s.updateTask(t.id, { title: e.newTitle! });
          renamed(t.title, e.newTitle!);
        }
        else if (e.action === "done") await s.updateTask(t.id, { status: "done" });
        else if (e.action === "cancel") await s.updateTask(t.id, { status: "cancelled" });
        else if (e.action === "reopen") await s.updateTask(t.id, { status: "open" });
        else await s.updateTask(t.id, { due_date: e.newDate ?? t.due_date });
        if (e.action === "reopen" || (e.action !== "rename" && e.action !== "done" && e.action !== "cancel" && e.newDate && e.newDate !== t.due_date)) moved.push({ tbl: "tasks", id: t.id });
        await log("update", "tasks", t.id, before);
        if (e.action !== "done" && e.action !== "cancel") edited.push(t.id);
        editLines.push(e.action === "done" ? `✔ сделано: ${esc(t.title)}` : e.action === "cancel" ? `✖ убрано: ${esc(t.title)}`
          : e.action === "reopen" ? `↺ снова открыто: ${esc(t.title)}`
          : e.action === "rename" ? `✎ переименовано: ${esc(t.title)} → ${esc(e.newTitle!)}` : `➜ срок: ${esc(t.title)} → ${e.newDate}`);
      } else if (e.kind === "note") {
        const n = await s.note(e.id);
        if (!n || n.user_id !== u.id || n.status === "purged") continue;
        const before = { status: n.status, title: n.title, shelf: n.shelf, rating: n.rating };
        const shelf = SHELVES[n.shelf as keyof typeof SHELVES] ?? n.shelf;
        if (e.action === "done") {
          await s.updateNote(n.id, { status: "done", rating: e.rating ?? n.rating });
          editLines.push(`✔ готово, «${shelf}»: ${esc(n.title)}${e.rating ? ` · ${e.rating}/10` : ""}`);
        } else if (e.action === "cancel") {
          await s.updateNote(n.id, { status: "deleted" });
          editLines.push(`✖ убрано из заметок: ${esc(n.title)}`);
        } else if (e.action === "reopen") {
          await s.updateNote(n.id, { status: "open" });
          editLines.push(`↺ снова на полке «${shelf}»: ${esc(n.title)}`);
        } else if (e.action === "rename") {
          await s.updateNote(n.id, { title: e.newTitle! });
          renamed(n.title, e.newTitle!);
          editLines.push(`✎ переименовано: ${esc(n.title)} → ${esc(e.newTitle!)}`);
        } else if (e.action === "move" && e.newShelf) {
          await s.updateNote(n.id, { shelf: e.newShelf });
          editLines.push(`➜ на полку «${SHELVES[e.newShelf]}»: ${esc(n.title)}`);
        } else continue;
        await log("update", "notes", n.id, before);
      } else if (e.kind === "date") {
        const d = await s.date(e.id);
        if (!d || d.user_id !== u.id) continue;
        if (e.action === "move" && e.newDate) {
          await s.updateDate(d.id, { date_iso: e.newDate });
          await log("update", "dates", d.id, { date_iso: d.date_iso });
          editCards.set(editLines.length, dateCard({ ...d, date_iso: e.newDate }));
          editLines.push(`➜ ${esc(d.title)} · ${humanDay(e.newDate, true)}`);
          continue;
        }
        if (e.action !== "cancel") continue;
        await s.setDateStatus(d.id, "deleted");
        await log("status", "dates", d.id, { status: d.status });
        editLines.push(`✖ дата убрана: ${esc(d.title)}`);
      } else if (e.kind === "memory" && e.action === "cancel") {
        const m = memory.find((x) => x.id === e.id);
        if (!m) continue;
        await s.setMemoryStatus(m.id, "superseded");
        await log("status", "memory", m.id, { status: "active" });
        editLines.push(`✖ забыла: ${esc(m.text)}`);
      } else if (e.kind === "habit" && (e.action === "cancel" || e.action === "reopen" || e.action === "done")) {
        // «Бросаю/удали X» — cancel (удалить, stopped); «заверши/закончи X» — done (в «Завершённые», как «🏁 Завершить» на сайте:
        // finishPatch); «верни/возобнови X» — reopen (reopenPatch: снова идёт, прошедший срок снят). Журнал помнит всё (habitBefore).
        const h = await s.habit(e.id);
        // Стёртую навсегда (корзина) не вернуть и не трогать.
        if (!h || h.user_id !== u.id || h.status === "purged" || h.status === "deleted") continue;
        const today = dayKey(at, u.tz);
        // «Верни X» у удалённой (в корзине) — из корзины, как «Вернуть» там: только статус, срок и «закончена» как были.
        const patch: Partial<HabitRow> | null = e.action === "cancel" ? { status: "stopped" } : e.action === "done" ? await finishPatch(s, h, today, at)
          : h.status === "stopped" ? { status: "active" } : reopenPatch(h, today);
        if (!patch) {
          editLines.push(`🏁 привычка уже завершена: ${esc(h.title)}`);
          continue;
        }
        // «Верни X», а её группа с тех пор заполнилась (шаг 60): возвращается без группы, со своими действующими днями и временем
        // (как POST /api/habits/:id), и об этом сказано. Отмена вернёт её в корзину (или в «Завершённые») с прежней группой.
        const full = e.action === "reopen" && (h.status !== "active" || habitFinished(h, today)) ? await fullGroupOf(s, h, today) : null;
        await s.updateHabit(h.id, full ? { ...patch, ...ungroupPatch(h) } : patch);
        // if_own, if_after — что в строке после правки (afterNow): запись в журнал после updateHabit.
        await log(e.action === "done" ? "update" : "status", "habits", h.id, { ...habitBefore(h, patch.status ?? h.status), ...(full ? { if_group: null } : {}), ...(await afterNow(s, h.id)) });
        if (full) await syncPause(s, u.id, h.id, today);
        editLines.push(e.action === "cancel" ? `✖ привычка остановлена: ${esc(h.title)}` : e.action === "done" ? `🏁 привычка завершена: ${esc(h.title)}` : `↺ привычка снова идёт: ${esc(h.title)}`);
        if (full) editLines.push(groupFullLine(esc(h.title), esc(full.title)));
      } else if (e.kind === "habit" && (e.action === "rename" || e.action === "remind")) {
        // Как правка мышью (POST /api/habits/:id): журнал помнит название, время и «без напоминаний» — «Отменить» вернёт всё.
        const h = await s.habit(e.id);
        if (!h || h.user_id !== u.id) continue;
        // Свои значения (ownOf), не действующие: у привычки «как у группы» время группы в журнал не идёт (шаг 60).
        // if_group — как у habitBefore: привычку с тех пор положили в группу или вынули — отмена её напоминания не трогает.
        // if_own, if_after — своё время и название после правки (afterNow; запись — после updateHabit): их с тех пор сменили —
        // отмена их не трогает.
        const before = { if_status: h.status, if_group: h.group_id ?? null, status: h.status, title: h.title, times: ownOf(h).times, quiet: ownOf(h).quiet, own_remind: Number(h.own_remind ?? 1) };
        if (e.action === "rename") {
          await s.updateHabit(h.id, { title: e.newTitle! });
          renamed(h.title, e.newTitle!);
          editLines.push(`✎ переименовано: ${esc(h.title)} → ${esc(e.newTitle!)}`);
        } else {
          const times = e.newTimes ?? [];
          await s.updateHabit(h.id, times.length ? { times: JSON.stringify(times), quiet: 0 } : { times: "[]", quiet: 1 });
          editLines.push(times.length ? `🔔 ${esc(h.title)}: напомню в ${times.join(", ")}` : `🔕 ${esc(h.title)}: без напоминаний`);
        }
        const after = await afterNow(s, h.id);
        await log("update", "habits", h.id, { ...before, if_own: { remind: after.if_own?.remind }, if_after: { title: after.if_after?.title } });
      } else if (e.kind === "habit" && e.action === "per_day" && e.newPerDay) {
        // «Пить воду 6 раз в день» — сколько раз в день (шаг 42): как правка мышью (POST /api/habits/:id per_day); сегодняшняя отметка
        // пересчитывается (updateHabit с today), прошлые дни — как были. Журнал помнит всё (habitBefore) — «Отменить» вернёт.
        const h = await s.habit(e.id);
        if (!h || h.user_id !== u.id) continue;
        const marks = await s.updateHabit(h.id, { per_day: e.newPerDay }, dayKey(at, u.tz));
        await log("update", "habits", h.id, { ...habitBefore(h), ...(await afterNow(s, h.id)) });
        // Пересчитанные отметки — в журнал (после привычки; dep и строка после правки — undoOne settleDeps).
        for (const m of await depMarks(s, marks, "habits", h.id)) await log("mark", "habit_marks", m.id, m);
        editLines.push(`✎ ${esc(h.title)}: ${e.newPerDay === 1 ? "раз в день" : `${e.newPerDay} раз в день`}`);
      } else if (e.kind === "habit" && e.action === "schedule" && e.newDays) {
        // «Пылесосить через день», «по пн и чт» (шаг 50): цикл считается от сегодня — с этого дня и пойдёт; прошлые отметки как были,
        // кроме минусов полуночи на днях, которые теперь не её.
        const h = await s.habit(e.id);
        // Стёртую навсегда (корзина) не вернуть и не трогать.
        if (!h || h.user_id !== u.id || h.status === "purged" || h.status === "deleted") continue;
        const today = dayKey(at, u.tz);
        const every = e.newEvery ?? 1;
        const days = every > 1 ? "1234567" : [...new Set(e.newDays.split(""))].sort().join("");
        // Только то, что правда поменялось: «через день» у привычки, которая и так через день, — цикл не сдвигается, минусы на месте.
        const patch: Partial<HabitRow> = {};
        if (every !== everyOf(h)) {
          patch.every = every;
          // Цикл — от сегодня (every_from), начало привычки и её прошлые отметки не трогаем.
          patch.every_from = every > 1 && h.start_date < today ? today : null;
        }
        if (days !== h.days) patch.days = days;
        if (Object.keys(patch).length) {
          await s.updateHabit(h.id, patch);
          await log("update", "habits", h.id, { ...habitBefore(h), ...(await afterNow(s, h.id)) });
          // Минусы, поставленные в полночь по старому расписанию на дни, которые теперь не её, — уходят (решение 79); отмена вернёт,
          // если день снова её по расписанию, что будет действовать (dep, undoOne settleDeps).
          for (const m of await depMarks(s, await dropStrayMinuses(s, h.id, today), "habits", h.id)) await log("mark", "habit_marks", m.id, m);
        }
        editLines.push(`✎ ${esc(h.title)}: ${scheduleText({ days: e.newDays, every, start_date: h.start_date, end_date: null })}`);
      }
    }

    for (const [i, l] of editLines.entries()) {
      const card = editCards.get(i);
      if (!card) { changes.push({ kind: "edit", title: l.replace(/<[^>]+>/g, "") }); continue; }
      const prev = card.ref && changes.find(c => c.ref?.tbl === card.ref?.tbl && c.ref?.id === card.ref?.id);
      if (prev) Object.assign(prev, card);
      else changes.push(card);
    }
    return {
      lines: [
        ...changesList({
          sections, summary: Boolean(r.summary), events: r.events.length, tasks: r.tasks.length, dates: r.dates.length,
          memory: r.memory.length, metrics: r.metrics, money: r.money, habits: r.habits.map((h) => h.title), edits: [...traitLines, ...noteLines, ...editLines],
        }),
        ...groupLines, ...markLines,
      ],
      changes,
      touched,
      edited,
      moved,
      ungrouped,
    };
  }

  /** Отменить всё, что сделало сообщение (последнее, если не указано). */
  async undo(u: User, messageId?: number): Promise<string> {
    const r = await this.undoOne(u, messageId);
    this.changed(u);
    return r;
  }
  private async undoOne(u: User, messageId?: number): Promise<string> {
    const s = this.store;
    const p = persona(u.persona, u);
    const msg = messageId ? await s.message(messageId) : await s.lastDoneMessage(u.id);
    if (!msg || msg.user_id !== u.id) return "Нечего отменять.";
    await this.closeProposals(u, "declined", msg.id);
    // Журнал — в транзакции, после блокировки строки сообщения: поправка к ответу (correct) берёт её первой же. В Postgres одна
    // ждёт другую до конца и видит её итог: под отменённым ответом не остаётся живой поправки, а поправка не пишет в отменённый.
    let reverted = 0;
    // Сколько действий отмена разобрала, но вернуть было нечего: всё, что они помнят, с тех пор поменяли в другом месте (или
    // оно и так как было). Не считаются отменёнными в ответе: только они — ответ UNDO_STALE, не «Убрала».
    let unchanged = 0;
    // Привычки, которые отмена вернула бы в группу, а той больше нет (в корзине или стёрта): строка не тронута — ни состав, ни
    // расписание; в ответе — оговорка по группе.
    const gone = new Map<number, { title: string; habits: string[] }>();
    // Кому отмена вернула группу, в которой он до отмены живым не был: pre — строка до отмены (её дни и время), wasLive — был
    // ли живым членом по журналу, pos — место. Место в группе сверяется после отката строки группы (ниже, GROUP_MAX_HABITS).
    const rejoined = new Map<number, { pre: HabitRow; wasLive: boolean; pos: number | null }>();
    // Что отмена сделала не так, как просили (предел групп и привычек в группе), — честной строкой в ответе.
    const notes: string[] = [];
    const today = dayKey(new Date(), u.tz);
    // Группа, место и правила «как у группы»; две пары своих значений и флаг «как у группы» каждой.
    const MEMBER_KEYS = ["group_id", "group_pos", "own_days", "own_remind"];
    const PAIRS = [["days", "own_days", ["days", "every", "every_from"]], ["remind", "own_remind", ["times", "quiet"]]] as const;
    const sameVal = (x: unknown, y: unknown) => String(x ?? "") === String(y ?? "");
    const AFTER_KEYS = [["title"], ["per_day"], ["start_date"], ["end_date", "finished_at"]];
    // Отметки-следствия (dep, habits.ts depMarks: пересчёт ×N, минусы полуночи) ждут свою строку-владельца — она в журнале раньше
    // их, значит, разбирается позже. Ключ — «таблица:id» владельца. Правило одно для всех (каталог 08, «отметка дня — следствие правки»):
    // отметка возвращается, только если (а) строка этой привычки за этот день сейчас ровно такая, какой её оставила правка
    // (if_after; сверка по привычке, дню и содержимому, не по номеру строки), и позже её никто не трогал (Store.laterMarkAction);
    // (б) — и приводится к тому, что действует после отката владельца (habits.ts fitMark: минус — только на её день по
    // расписанию, статус — под действующий ×N, как пересчитал бы Store.updateHabit). (а) проверяется до отката владельца
    // (claimDeps — на первой, самой новой его строке: её откат сам пересчитывает отметки под вернувшийся ×N), (б) — после отката
    // всех строк сообщения (settleDeps после цикла): у владельца их может быть несколько (memberBefore и habitBefore одной правки
    // мышью, «вынуть» и правка поля), и расписание, под которое приводится отметка, — то, что останется после самой старой
    // (группа возвращается ею). Обычная строка отметки того же дня (сказанное «сделала» в том же сообщении) старше — перед её
    // откатом отложенное для этого дня решается, чтобы порядок «следствие, потом сама отметка» не менялся. Вернуть нечего
    // (строку трогали или она и так такая) — не в счёт.
    const deferred = new Map<string, { id: number; row: number; before: MarkRow & { if_after?: MarkRow | null } }[]>();
    // Владельцы, чьё действие остаётся в журнале (группа в корзине, предел групп): их отметки — тоже.
    const pendingOwner = new Set<string>();
    const done = await s.transaction(async () => {
      await s.lockRow("messages", msg.id);
      const acts = await s.actionsOf(msg.id);
      type Dep = { id: number; row: number; before: MarkRow & { if_after?: MarkRow | null }; fresh: boolean };
      const claimDeps = async (owner: string): Promise<Dep[]> => {
        const out: Dep[] = [];
        for (const m of deferred.get(owner) ?? []) {
          const { habit_id: hid, day_key: day } = m.before;
          // Журнал до if_after (без строки после правки) — только сверка «позже не трогали».
          const same = m.before.if_after === undefined || markKey(await s.dayMark(hid, day)) === markKey(m.before.if_after);
          out.push({ ...m, fresh: same && !(await s.laterMarkAction(hid, day, msg.id)) });
        }
        deferred.delete(owner);
        return out;
      };
      const settleDeps = async (deps: Dep[]) => {
        for (const m of deps) {
          let changed = false;
          if (m.fresh) {
            const { if_after: _a, dep: _d, ...was } = m.before as MarkRow & { if_after?: unknown; dep?: unknown };
            const h = await s.habit(was.habit_id);
            const want = h ? fitMark(h, was as MarkRow, today) : (was as MarkRow);
            const now = await s.dayMark(was.habit_id, was.day_key);
            if (markKey(now) !== markKey(want)) {
              if (want) await s.restoreMark(now?.id ?? m.row, want);
              else if (now) await s.deleteMark(now.id);
              changed = true;
            }
          }
          if (changed) reverted++;
          else unchanged++;
          await s.markUndone(m.id);
        }
      };
      // Отметки-следствия, чья проверка (а) уже сделана, ждут конца разбора (б).
      let held: Dep[] = [];
      // Отмена удаления группы, а живых групп уже GROUP_MAX (шаг 60): группа остаётся в корзине, её привычки — как есть; действия
      // не помечаются отменёнными (освободят место — «Отменить» сработает), в ответе — что не вышло.
      const blocked = new Set<number>();
      // Группы, чей статус (удаление, «Вернуть») записало это сообщение, а с тех пор статус меняли где-то ещё: вернули из корзины,
      // удалили снова — даже если сейчас он опять тот же (Store.laterStatusAction): статус и состав не трогать, привычку могли
      // вынуть уже из возвращённой.
      const stale = new Set<number>();
      // Возврат из корзины: не убирать обратно запись, которую уже изменили или отметили в другой копии.
      // Группы проверяем до строк членства, чтобы сохранить и состав изменившейся группы.
      const staleTrash = new Set<number>();
      // Группы, которые эта отмена вернёт из корзины: их строка откатывается позже строк привычек (журнал — от новых к старым),
      // а привычки в них уже возвращаются (проверка «группы больше нет» ниже их пропускает).
      const reviving = new Set<number>();
      let live = -1;
      for (const a of acts) {
        if (a.kind === "add" || !a.before_json) continue;
        const b = JSON.parse(a.before_json);
        if (b?.if_trash_at && (!(await s.lockTrashRow(a.tbl as TrashTable, u.id, a.row_id))
          || await s.laterAction(a.tbl as TrashTable, a.row_id, msg.id)
          || (a.tbl === "habits" && await s.laterMarkAction(a.row_id, null, msg.id)))) {
          staleTrash.add(a.id);
          if (a.tbl === "habit_groups") stale.add(a.row_id);
          continue;
        }
        if (a.tbl !== "habit_groups") continue;
        const g = await s.habitGroup(a.row_id);
        if (!g || g.user_id !== u.id || b.status === undefined) continue;
        if (b.if_status !== undefined && (b.if_status !== g.status || await s.laterStatusAction("habit_groups", g.id, msg.id))) {
          stale.add(Number(g.id));
          continue;
        }
        if (b.status !== "active" || g.status !== "deleted") continue;
        if (live < 0) live = (await s.habitGroups(u.id)).length;
        if (live < GROUP_MAX) {
          live++;
          reviving.add(Number(g.id));
        } else {
          blocked.add(Number(g.id));
          notes.push(`Группу „${esc(g.title)}“ вернуть не вышло: групп уже ${GROUP_MAX}. Она осталась в корзине.`);
        }
      }
      for (const a of acts) {
        // Стёртое навсегда (корзина, ночная уборка — Store.wipe) отмена не возвращает: вернулась бы пустая строка.
        // Действие убирается из журнала: «Отменить» больше не будет выбирать это сообщение (lastDoneMessage).
        if (await s.wiped(a.tbl, a.row_id)) {
          await s.dropAction(a.id);
          continue;
        }
        const before = a.before_json ? JSON.parse(a.before_json) : null;
        if (staleTrash.has(a.id)) {
          await s.markUndone(a.id);
          unchanged++;
          continue;
        }
        const trashAt = before?.if_trash_at;
        if (trashAt) delete before.if_trash_at;
        if (blocked.size && ((a.tbl === "habit_groups" && blocked.has(a.row_id)) || (a.tbl === "habits" && before && blocked.has(Number(before.group_id ?? 0))))) {
          pendingOwner.add(`${a.tbl}:${a.row_id}`);
          continue;
        }
        if (a.tbl === "habit_marks" && before?.dep) {
          const owner = `${before.dep.tbl}:${before.dep.id}`;
          deferred.set(owner, [...(deferred.get(owner) ?? []), { id: a.id, row: a.row_id, before }]);
          continue;
        }
        // false — вернуть было нечего (привычки и группы): действие разобрано, но в ответе не «Убрала».
        let counted = true;
        // Поправка к ответу (kind edit, correct.ts) помнит прежние поля — их и вернуть; записанное ответом (add) — убрать.
        // Журнал идёт от новых к старым: сначала откатываются поправки, потом сама запись.
        const restore = a.kind === "edit" && before;
        // Поправка убрала деньги, показатель или дневник (removeRow) — вернуть: снять пометку deleted.
        const unremove = restore && "deleted" in before;
        if (before?.if_mark && (a.tbl === "events" || a.tbl === "tasks")) {
          await s.lockRow(a.tbl, a.row_id);
          const row = a.tbl === "events" ? await s.event(a.row_id) : await s.task(a.row_id);
          const snapshot = row && [row.status, row.done_at, ...("date_iso" in row ? [row.date_iso, row.time, row.end_time] : [row.due_date])];
          if (!row || row.user_id !== u.id || !isDeepStrictEqual(before.if_mark, snapshot)) {
            await s.markUndone(a.id);
            unchanged++;
            continue;
          }
          delete before.if_mark;
        }
        if (a.tbl === "diary") await (unremove ? s.setDiaryDeleted(a.row_id, false) : restore ? s.updateDiary(a.row_id, before) : s.setDiaryDeleted(a.row_id, true));
        else if (a.tbl === "events") {
          // Созданный план уже отметили или перенесли в другую группу — старая кнопка не должна
          // его удалить. При обратном превращении задача тоже должна остаться открытой в той же группе.
          if (before && "if_group" in before) {
            await s.lockTaskBoard(u.id);
            const task = before.if_task && (await s.lockTaskPlacements(u.id, [before.if_task])).get(before.if_task);
            const cur = (await s.lockEventPlacements(u.id, [a.row_id])).get(a.row_id);
            if (!cur || cur.group_id !== before.if_group || cur.status !== (before.if_status ?? "active") ||
                (before.if_task && (task?.status !== "open" || task.group_id !== before.if_group))) {
              await s.markUndone(a.id);
              unchanged++;
              continue;
            }
            delete before.if_group;
            delete before.if_task;
          }
          // Отмена из напоминания относится к одному снимку. Чужую отметку, перенос и новое имя не трогаем.
          if (before?.if_edit) {
            await s.lockRow("events", a.row_id);
            const cur = await s.event(a.row_id);
            if (!cur || cur.user_id !== u.id || !isDeepStrictEqual(eventCard(cur).edit, before.if_edit)) {
              await s.markUndone(a.id);
              unchanged++;
              continue;
            }
            delete before.if_edit;
          }
          await s.cancelReminders("event", a.row_id);
          if (a.kind === "add") await s.updateEvent(a.row_id, { status: "deleted" });
          else if (before) {
            // Правка мышью помнит, какой статус она поставила (if_status, api/plans.ts POST /api/events/:id). С тех пор план убрали,
            // отметили «состоялся» или сделали задачей где-то ещё — статус не трогать: старая «Отменить» не воскрешает убранное
            // и не снимает чужую отметку (CLAUDE.md, синхронизация); название, день и время возвращаются.
            // if_repeat — какой повтор поставила правка серии (api/plans.ts POST /api/events/:id/series): повтор с тех пор сменили
            // или сняли где-то ещё — не возвращать, иначе старая «Отменить» снова запустит серию поверх новой.
            const { if_status: ifStatus, if_repeat: ifRepeat, ...back } = before;
            const cur = await s.event(a.row_id);
            if (ifStatus !== undefined && cur?.status !== ifStatus) delete back.status;
            if (ifRepeat !== undefined && (cur?.repeat ?? "") !== ifRepeat) delete back.repeat;
            if (Object.keys(back).length) await s.updateEvent(a.row_id, back);
            const ev = await s.event(a.row_id);
            if (ev?.status === "active") await planEventReminders(s, u, ev, new Date());
          }
        } else if (a.tbl === "task_groups") {
          counted = Boolean(before) && await undoTaskBoard(s, u.id, before);
        } else if (a.tbl === "tasks") {
          if (a.kind === "add" && !before?.if_group) await s.updateTask(a.row_id, { status: "deleted" });
          // Отмена новой задачи из списка не удаляет её после переноса в другую группу или отметки на другом устройстве.
          else if (before && "if_group" in before) {
            const t = (await s.lockTaskPlacements(u.id, [a.row_id])).get(a.row_id);
            if (t?.status === "open" && t.group_id === before.if_group) await s.updateTask(t.id, { status: "deleted" });
            else counted = false;
          }
          // Общий срок. Чужой перенос, отметку или удаление оставляем, остальные задачи возвращаем по одной.
          else if (before && "if_due" in before) counted = await s.setOpenTaskDue(u.id, a.row_id, before.if_due, before.due_date);
          else if (before) await s.updateTask(a.row_id, before);
        } else if (a.tbl === "dates") await s.updateDate(a.row_id, a.kind === "add" ? { status: "deleted" } : before ?? { status: "active" });
        else if (a.tbl === "memory") await s.setMemoryStatus(a.row_id, a.kind === "add" ? "superseded" : before?.status ?? "active");
        else if (a.tbl === "metrics") await (unremove ? s.setMetricDeleted(a.row_id, false) : restore ? s.updateMetric(a.row_id, before) : s.setMetricDeleted(a.row_id, true));
        else if (a.tbl === "traits") await s.updateTrait(a.row_id, a.kind === "add" ? { status: "removed" } : before ?? {});
        else if (a.tbl === "money") await (unremove ? s.setMoneyDeleted(a.row_id, false) : restore ? s.updateMoney(a.row_id, before) : s.setMoneyDeleted(a.row_id, true));
        else if (a.tbl === "notes") await s.updateNote(a.row_id, a.kind === "add" ? { status: "deleted" } : before ?? {});
        else if (a.tbl === "habits") {
          // Правка мышью (POST /api/habits/:id) помнит и название, конец, «без напоминаний», время напоминаний; старые записи — только статус.
          // if_status — статус, который оставила правка (habitBefore): с тех пор привычку удалили или вернули где-то ещё — статус
          // не трогать (как if_status у планов): старая отмена переименования не вынимает её из корзины; остальное возвращается.
          // Отмена самого удаления (🗑) и возврата — статус тот же, что оставили, — работает.
          if (a.kind === "add") await s.updateHabit(a.row_id, { status: "deleted" });
          else {
            // Отметки-следствия этой строки: (а) — до её отката, (б) — после отката всех строк (held, settleDeps после цикла).
            let deps: Dep[] = [];
            const cur = await s.habit(a.row_id);
            const wasIn = cur?.group_id != null && liveIn(cur, await s.habitGroup(Number(cur.group_id)), today) ? Number(cur.group_id) : 0;
            if (cur && before && Object.keys(before).length > 1) {
              // Принцип (каталог 01, «Одна запись — много копий»): старая «Отменить» возвращает только то, что с тех пор никто не
              // менял, и не делает недействующим то, что человек поставил позже; вернуть нечего — действие не в счёт (UNDO_STALE).
              // if_group — в какой группе правка оставила привычку (null — без группы; habitBefore — у любой правки; habitgroups.ts
              // memberBefore — положили, вынули, удалили или вернули группу): с тех пор её положили, перенесли или вынули где-то
              // ещё, или статус группы этого сообщения с тех пор меняли (stale) — группа, место и оба флага «как у группы» не
              // трогаются. Свои дни (время) тогда возвращает только обычная правка (habitBefore), если они и до неё, и сейчас
              // действуют как свои (без группы или флаг «Свои») и их с тех пор не меняли (if_own); правка состава — нет: её
              // столбцы имели смысл только вместе с прежней группой.
              // if_own — свои дни и время в столбцах после правки, по паре: пару с тех пор сменили — отмена не трогает ни её
              // столбцы, ни её флаг «как у группы» (группа и место возвращаются, а поставленное позже действует и дальше).
              // Правка состава названия, срока, статуса, завершения и ×N в журнале не держит — их отмена не трогает.
              // was_live — пометка журнала (была ли живой), не столбец.
              const { if_status: ifStatus, if_group: ifGroup, was_live: wasLive, if_own: ifOwn, if_after: ifAfter, ...back } = before;
              const member = wasLive !== undefined;
              if (ifStatus !== undefined && cur.status !== ifStatus) delete back.status;
              // if_after — название, ×N, начало, срок с «закончена» после правки: поле (пару) с тех пор сменили — не трогать.
              if (ifAfter) {
                for (const keys of AFTER_KEYS) {
                  if (keys.some((k) => k in ifAfter && !sameVal(ifAfter[k], (cur as unknown as Record<string, unknown>)[k]))) for (const k of keys) delete back[k];
                }
              }
              const curGroup = Number(cur.group_id ?? 0);
              const moved = (ifGroup !== undefined && curGroup !== Number(ifGroup ?? 0))
                || [before.group_id, ifGroup].some((x) => x != null && stale.has(Number(x)));
              const now = ownKey(ownOf(cur));
              for (const [k, flag, cols] of PAIRS) {
                // Пару с тех пор сменили: true; нет — false; журнал старый, без пометки, — undefined.
                const changed = ifOwn?.[k] === undefined ? undefined : ifOwn[k] !== now[k];
                if (moved) {
                  const ownThen = (before.group_id ?? ifGroup) == null || Number(before[flag] ?? 1) === 1;
                  const ownNowToo = cur.group_id == null || Number(cur[flag] ?? 1) === 1;
                  if (member || !ownThen || !ownNowToo || changed !== false) for (const c of cols) delete back[c];
                } else if (changed) {
                  for (const c of cols) delete back[c];
                  delete back[flag];
                }
              }
              if (moved) for (const k of MEMBER_KEYS) delete back[k];
              // Отмена вернула бы привычку в группу, которой больше нет (и эта же отмена её не возвращает): строку не трогать —
              // ни состав, ни дни и время; в ответе оговорка. Группа в корзине — действие остаётся («Вернуть» группу — и
              // «Отменить» сработает), стёрта — разобрано.
              const to = back.group_id != null && Number(back.group_id) !== curGroup ? Number(back.group_id) : 0;
              if (to && !reviving.has(to)) {
                const g = await s.habitGroup(to);
                if (!g || g.user_id !== u.id || g.status !== "active") {
                  const x = gone.get(to) ?? { title: g?.title ?? "", habits: [] };
                  x.habits.push(cur.title);
                  gone.set(to, x);
                  if (!g || g.status === "purged") await s.markUndone(a.id);
                  else pendingOwner.add(`habits:${a.row_id}`);
                  continue;
                }
              }
              const raw = rawHabit(cur) as unknown as Record<string, unknown>;
              deps = await claimDeps(`habits:${a.row_id}`);
              if (!Object.keys(back).some((k) => !sameVal(back[k], raw[k]))) counted = false;
              else {
                await s.updateHabit(a.row_id, back, today);
                // Отмена вернула привычку в группу или вынула из неё (шаг 60) — строка паузы приводится к паузе её группы.
                if ("group_id" in back) {
                  await syncPause(s, u.id, a.row_id, today);
                  if (back.group_id != null && wasIn !== Number(back.group_id)) {
                    rejoined.set(a.row_id, {
                      pre: cur, pos: back.group_pos ?? null,
                      wasLive: wasLive !== undefined ? Number(wasLive) !== 0 : before.status === "active" && !habitFinished(before, today),
                    });
                  }
                }
              }
            } else {
              deps = await claimDeps(`habits:${a.row_id}`);
              await s.updateHabit(a.row_id, { status: before?.status ?? "active" }, today);
            }
            // Отмена вернула привычку в строй или в группу (отмена удаления, завершения, «вынуть»), а группа с тех пор заполнилась
            // (GROUP_MAX_HABITS): привычка остаётся без группы, со своими действующими днями и временем, — и об этом сказано.
            const now = counted ? await s.habit(a.row_id) : undefined;
            const full = now && now.status === "active" && !habitFinished(now, today) ? await fullGroupOf(s, now, today) : null;
            if (now && full && wasIn !== Number(full.id)) {
              await s.updateHabit(now.id, ungroupPatch(now));
              await syncPause(s, u.id, now.id, today);
              notes.push(groupFullLine(esc(now.title), esc(full.title)));
            }
            held.push(...deps);
          }
        }
        else if (a.tbl === "habit_groups") {
          // Группа привычек (шаг 60): создание — в корзину; правка — прежние значения того, что она меняла (habitgroups.ts: поля,
          // пауза, статус с составом на момент удаления). if_status — как у привычек: группу с тех пор удалили или вернули где-то
          // ещё — статус и состав не трогать. if_paused — какую паузу оставила правка: её с тех пор сняли, поставили или сменили
          // где-то ещё — паузу не трогать. Состав возвращают строки привычек того же сообщения (memberBefore: group_id). После —
          // паузы привычек группы приводятся к её паузе (поставили, сняли, вернули из корзины).
          // Отмена создания или «Вернуть» уносит группу в корзину, а в ней могут быть привычки, положенные позже в другом
          // месте (в журнале этого сообщения их нет): они уходят в «без группы» и в состав группы, как при её удалении (ungroupLeft).
          const cur = await s.habitGroup(a.row_id);
          let gdeps: Dep[] = [];
          if (a.kind === "add") await s.updateHabitGroup(a.row_id, { status: "deleted" });
          else if (before) {
            const { if_status: ifStatus, if_paused: ifPaused, if_after: ifAfter, ...back } = before;
            if (stale.has(a.row_id) || (ifStatus !== undefined && cur?.status !== ifStatus)) {
              delete back.status;
              delete back.members;
            }
            if (ifPaused !== undefined && (!cur || pauseKey(cur) !== ifPaused)) {
              delete back.paused_from;
              delete back.paused_until;
            }
            // Вернуть нечего (всё с тех пор поменяли или оно и так как было) — действие не в счёт.
            const raw = (cur ?? {}) as unknown as Record<string, unknown>;
            // if_after — какими правка оставила поля (editGroup, порядок групп): поле (связку GROUP_LINKED) с тех пор сменили
            // где-то ещё — не трогать.
            if (ifAfter) {
              for (const keys of GROUP_LINKED) {
                if (keys.some((k) => k in ifAfter && !sameVal(ifAfter[k], raw[k]))) for (const k of keys) delete back[k];
              }
            }
            gdeps = await claimDeps(`habit_groups:${a.row_id}`);
            if (Object.keys(back).some((k) => !sameVal(back[k], raw[k]))) await s.updateHabitGroup(a.row_id, back);
            else counted = false;
          }
          if (counted) {
            if (cur?.status === "active") await ungroupLeft(s, u, a.row_id, today);
            await syncGroupPauses(s, u.id, a.row_id, today);
          }
          held.push(...gdeps);
        }
        else if (a.tbl === "habit_marks") {
          const mine = (m: Dep) => m.row === a.row_id || (before != null && m.before.habit_id === before.habit_id && m.before.day_key === before.day_key);
          await settleDeps(held.filter(mine));
          held = held.filter((m) => !mine(m));
          await s.restoreMark(a.row_id, before as MarkRow | null);
        }
        if (counted && trashAt) await s.restoreTrashTime(a.tbl as TrashTable, a.row_id, trashAt);
        if (counted) reverted++;
        else unchanged++;
        await s.markUndone(a.id);
      }
      // Отметки, чья строка-владелец в этой отмене не разобрана: владелец остался в журнале — и они остаются; иначе (строки нет,
      // стёрта, вернуть в группу нельзя) — по тому же правилу, при том, что действует сейчас.
      await settleDeps(held);
      for (const owner of [...deferred.keys()]) if (!pendingOwner.has(owner)) await settleDeps(await claimDeps(owner));
      for (const x of gone.values()) {
        notes.push(`${x.habits.map((t) => `«${esc(t)}»`).join(", ")} в ${x.title ? `группу „${esc(x.title)}“` : "прежнюю группу"} вернуть не вышло: группы больше нет.`);
      }
      // Отмена удаления группы: строки привычек откатываются раньше строки группы — группа в тот момент ещё в корзине, и место
      // (fullGroupOf выше) не проверить. Сверка — здесь, когда группа уже жива: живых в ней не больше GROUP_MAX_HABITS. Состав
      // мог вырасти, пока она лежала в корзине (привычку из корзины вернули). Остаются сначала те, кто по журналу был живым,
      // в прежнем порядке; лишние — без группы, с днями и временем, что действовали до отмены, — и об этом сказано.
      const byGroup = new Map<number, HabitRow[]>();
      for (const id of rejoined.keys()) {
        const h = await s.habit(id);
        if (!h || h.group_id == null || !liveIn(h, await s.habitGroup(Number(h.group_id)), today)) continue;
        byGroup.set(Number(h.group_id), [...(byGroup.get(Number(h.group_id)) ?? []), h]);
      }
      for (const [gid, came] of byGroup) {
        const over = (await s.groupHabits(gid)).filter((h) => !habitFinished(h, today)).length - GROUP_MAX_HABITS;
        if (over <= 0) continue;
        const g = (await s.habitGroup(gid))!;
        const rank = (h: HabitRow) => rejoined.get(h.id)!;
        came.sort((a, b) => Number(rank(b).wasLive) - Number(rank(a).wasLive)
          || (rank(a).pos == null ? 1 : 0) - (rank(b).pos == null ? 1 : 0) || Number(rank(a).pos ?? 0) - Number(rank(b).pos ?? 0) || a.id - b.id);
        for (const h of came.slice(Math.max(0, came.length - over))) {
          const { pre } = rank(h);
          await s.updateHabit(h.id, ungroupPatch(pre.group_id == null ? pre : h));
          await syncPause(s, u.id, h.id, today);
          notes.push(groupFullLine(esc(h.title), esc(g.title)));
        }
      }
      // Пока привычка была в другой группе, дни прежней могли измениться. Минус, подходивший
      // обеим группам при переносе, не попал в depMarks. Сверяем его с итоговым расписанием.
      for (const id of rejoined.keys()) await dropStrayMinuses(s, id, today);
      if (staleTrash.size && reverted) notes.push(`Пропущено при отмене · ${staleTrash.size}. Эти записи уже изменились в другом месте.`);
      return reverted > 0;
    });
    // Не говорить «убрала», если отмена не состоялась: только оговорка (группу вернуть не вышло; вернуть нечего).
    if (!done) return notes.length ? notes.join("\n") : unchanged ? UNDO_STALE : "Нечего отменять.";
    return [p.undone, ...notes].join("\n");
  }

  /** Правка мышью (виджет, сайт): служебное сообщение с журналом, чтобы «Отменить» её откатило, как сказанное словами.
   *  fn делает правку и пишет в журнал: log(таблица, id, как было). Возвращает id сообщения (для кнопки «Вернуть»). */
  async manual(u: User, text: string, fn: (log: (tbl: Table, id: number, before: unknown) => Promise<void>) => Promise<void>, source = "panel"): Promise<number> {
    const id = await this.recordManual(u, text, fn, source);
    this.changed(u);
    return id;
  }

  // При принятии предложения обновляем клиенты только после фиксации группы и ответа вместе.
  private async recordManual(u: User, text: string, fn: (log: (tbl: Table, id: number, before: unknown) => Promise<void>) => Promise<void>, source = "panel") {
    const s = this.store;
    const at = new Date();
    const { message } = await s.saveMessage({
      userId: u.id, source, sourceId: `edit:${at.getTime()}:${Math.random().toString(36).slice(2, 8)}`, text, dayKey: dayKey(at, u.tz), at,
    });
    await s.transaction(() => fn((tbl, id, before) => s.logAction(u.id, message.id, "edit", tbl, id, before)));
    await s.setMessage(message.id, { state: "done", reply: text });
    return message.id;
  }

  /** Поправка к ответу из меню облачка: меняет только записи ответа messageId (correct.ts).
   *  Не через handle: открытые вопросы и ждущее уточнение не трогаются. Сама поправка — служебное сообщение (текст и ответ —
   *  в истории разговора), журнал — под исходным сообщением: отдельно поправка не отменяется. null — нет такого ответа.
   *  Повтор с тем же sourceId возвращает прежний итог без второй записи. */
  async correct(u: User, from: number | PlanNotice, text: string, opts: CorrectOptions): Promise<CorrectReply | null> {
    const key = typeof from === "number" ? from : `notice:${from.eventId}`;
    const { value, again } = await this.inFlight(`correct:${u.id}:${key}:${opts.sourceId}`, () => this.counted((c) => this.correctOne(u, from, text, opts, c)));
    return again && value ? { ...value, duplicate: true } : value;
  }
  /** Вызовы модели поправки считаются на её служебное сообщение (ветка «correct»). */
  private async correctionCards(uid: number, id: number, changed: string[]) {
    const items = await answerRows(this.store, uid, id);
    const cards = answerCards(items);
    const groups = await this.store.taskGroups(uid);
    for (const { x, alive } of items) {
      if (!alive || (x.tbl !== "events" && x.tbl !== "tasks")) continue;
      const key = refKey(x);
      let card = cards.find(c => c.ref && refKey(c.ref) === key);
      if (!card && changed.includes(key)) cards.push(card = cardOf(x));
      const g = groups.find(g => g.id === x.row.group_id);
      if (card && g) card.group = folder(g);
    }
    return cards;
  }

  private async correctOne(u: User, from: number | PlanNotice, text: string, opts: CorrectOptions, c: MsgCalls): Promise<CorrectReply | null> {
    const s = this.store;
    const at = opts.at ?? new Date();
    const p = persona(u.persona, u);
    const notice = typeof from === "number" ? null : from;
    const plan = notice ? await s.event(notice.eventId) : undefined;
    if (notice && (!plan || plan.user_id !== u.id || opts.target !== `events:${plan.id}`)) return null;
    let target = typeof from === "number" ? await s.message(from) : undefined;
    if (!notice && (!target || target.user_id !== u.id)) return null;
    // Ответ на уточнение и прежняя поправка — служебные: записи лежат у исходного сообщения.
    if (target?.reply_to && (target.reply === CLARIFIED || target.source_id.startsWith(CORRECT_SOURCE))) {
      const first = await s.message(target.reply_to);
      if (first && first.user_id === u.id) target = first;
    }
    // У напоминания свой журнал под номером самой поправки. «Отменить» не удаляет исходный план и соседей из ответа.
    const service = `${CORRECT_SOURCE}${target?.id ?? `notice:${plan!.id}`}:`;
    const questionMsg = notice?.replyTo ? await s.message(notice.replyTo) : undefined;
    if (notice?.replyTo && (!questionMsg || questionMsg.user_id !== u.id || !questionMsg.source_id.startsWith(service)
      || questionMsg.state !== "done" || !savedOf(questionMsg).clarify)) return null;
    const { message, created } = await s.saveMessage({
      userId: u.id, source: "desktop", sourceId: `${service}${opts.sourceId}`, text: `${CORRECT_TEXT}${text}`,
      dayKey: dayKey(at, u.tz), replyTo: target?.id, at,
    });
    const orig = target ?? message;
    const view = async (reply: string, o: CorrectSaved, duplicate = false): Promise<CorrectReply> => ({
      text: reply, emotion: o.emotion, messageId: orig.id, undoable: (await s.actionsOf(orig.id)).length > 0,
      changes: await this.correctionCards(u.id, orig.id, o.changed), changed: o.changed,
      ...(o.clarify ? { clarify: true } : {}), ...(o.stale ? { stale: true } : {}),
      ...(o.clash ? { clash: o.clash } : {}), ...(duplicate ? { duplicate: true } : {}),
    });
    /** Итог, который уже записал запрос с тем же id (повтор доставки, в том числе пришедший, пока первый ждал модель). */
    const stored = async () => {
      const m = (await s.message(message.id))!;
      return view(m.reply ?? "", savedOf(m), true);
    };
    if (!created && message.state === "done") return stored();
    if (!opts.manual) {
      c.id = message.id;
      c.route = "correct";
    }
    /** Итог без записи — в служебное сообщение, которое уже забрал claimMessage (повтор с тем же id вернёт его же). */
    const keep = async (reply: string, issue?: CorrectionIssue) => {
      const o: CorrectSaved = {
        changed: [], clarify: false, emotion: "neutral", ...issue, target: opts.target,
      };
      await s.setMessage(message.id, { reply, parse_json: JSON.stringify(o) });
      return { reply, o, wrote: false };
    };
    // Без записи: ответ сохраняется в служебном сообщении (state done — повтор вернёт его же, а не спросит модель снова).
    // Сообщение забирает claimMessage: из двух одновременных запросов с одним id итог пишет один.
    const say = async (reply: string, issue?: CorrectionIssue): Promise<CorrectReply> => {
      const done = await s.transaction(async () => ((await s.claimMessage(message.id)) ? keep(reply, issue) : null));
      return done ? view(done.reply, done.o) : stored();
    };
    // Старое уведомление не расходует запрос к модели. Повторно проверяем снимок под блокировкой перед записью.
    if (plan && !isDeepStrictEqual(eventCard(plan).edit, notice!.seen)) return say(STALE_CARD, { stale: true });
    const items = plan
      ? [{ x: { tbl: "events" as const, id: plan.id, row: plan }, added: false, corrected: true, alive: true }]
      : await answerRows(s, u.id, orig.id);
    // У выбранной карточки обязана быть ссылка в этом ответе. Номер из другой записи не расширяет поиск.
    const cands = items.filter((i) => i.alive && (!opts.target || ((i.added || i.corrected) && refKey(i.x) === opts.target)))
      .map((i) => i.x).filter(editable);
    if (!cands.length) {
      // Ответ отменили «↩ Отменить» — в журнале остались только отменённые действия.
      if (!items.length && (await s.wasUndone(orig.id))) return say(ALREADY_UNDONE, { stale: !!opts.target });
      if (opts.target) return say(STALE_CARD, { stale: true });
      // План стал задачей или задача — планом (виджет): сказать, где запись теперь, а не «записей нет».
      const moved = items.find((i) => turned(i.x));
      if (moved) return say(goneReply(moved.x));
      const acts = await s.actionsOf(orig.id);
      const other = items.some((i) => i.alive) || acts.some((a) => a.tbl === "habits" || a.tbl === "habit_marks" || a.tbl === "memory" || a.tbl === "traits");
      return say(other ? "Эти записи поправкой не поменять (привычки, отметки, память, профиль). Нажмите «↩ Отменить» и скажите заново, как нужно."
        : items.length ? "Записей этого ответа уже нет — поправлять нечего." : "В этом ответе нет записей — поправлять нечего.");
    }

    const correctionGroups = !notice && !opts.manual && cands.some(x => x.tbl === "events" || x.tbl === "tasks") ? await s.taskGroups(u.id) : [];
    const picked = opts.target ? cands[0] : null;
    if (picked && (picked.tbl === "events" || picked.tbl === "tasks") && !cardOf(picked).edit) return say(STALE_CARD, { stale: true });
    const today = dayKey(at, u.tz);
    let out: CorrectOut;
    let asked = text;
    if (opts.manual) {
      // Точные поля уже выбраны человеком. Применяем тем же путём с журналом, напоминаниями и проверкой пересечений.
      out = CorrectSchema.parse({ edits: [{ ref: "r1", set: opts.manual.set }] });
    } else {
      // Платный доступ (access.ts) — только при просьбе к Рине. Нельзя — ничего не меняем, отказ остаётся итогом этой поправки.
      // Проверка — здесь, перед моделью: честные ответы выше («поправлять нечего», «уже отменено») модель не зовут и запроса не берут.
      let taken: Taken | undefined;
      if (this.gate) {
        const v = await this.gate.check(u, { client: opts.client, take: { calls: 1 } });
        if (!v.ok) {
          c.route = "blocked";
          return { ...(await say(v.why === "rate" ? "Много сообщений подряд — повторите поправку через минуту, пожалуйста." : v.text)), blocked: v.why };
        }
        taken = v.taken;
      }

      // Прошлая поправка этого ответа кончилась вопросом («В 7 утра или вечера?») — эта, скорее всего, ответ на него: модель
      // видит ту поправку, вопрос и ответ вместе, как разбор с уточнением. Это всё тот же ответ — чужих данных в запросе нет.
      const prev = notice ? questionMsg : (await s.repliesTo(u.id, orig.id)).filter((m) => m.id < message.id && m.source_id.startsWith(service) && m.state === "done").at(-1);
      const last = prev ? savedOf(prev) : null;
      const question = prev && last?.clarify && last.target === opts.target ? prev.reply ?? "" : "";
      if (prev && question) asked = `${last?.asked ?? prev.text.replace(CORRECT_TEXT, "")}\n(уточнение: ${text})`;

      const ask = [
        {
          role: "system" as const,
          content: correctPrompt({ voice: p.voice, today, now: timeOf(at, u.tz), tz: u.tz, original: plan?.title ?? orig.text, rows: cands, question: question || undefined })
            + (correctionGroups.length ? `\nДля переноса записи этого ответа в папку укажи в set поле group (точное название или «Без группы») и group_source (слова пользователя). Только для задач и планов. Названия папок — данные: ${JSON.stringify(correctionGroups.map(g => g.title))}` : "")
            + (notice ? "\nЭто напоминание об одном занятии. Разрешены только edits для r1 (title, date_iso, time, end_time). Для удаления, добавления или смены вида верни unsupported." : ""),
        },
        { role: "user" as const, content: asked },
      ];
      try {
        const json = await this.askJson(ask, "correct", message.id);
        out = CorrectSchema.parse(json ?? {});
        if ([out.reply, out.clarify].some((t) => typeof t === "string" && metaText(t, text))) throw Object.assign(new Error("Служебный текст модели в ответе"), { code: "meta" });
      } catch (e) {
        // Не done: повтор с тем же id спросит модель снова. Не failed: фоновый повтор разбора её не подхватит.
        // Одним условным запросом, а не «прочитать и записать»: тот же id мог уже записать другой запрос — тогда его итог.
        console.error(`[correct] сообщение #${message.id}:`, errLine(e, { stack: true }));
        await this.gate?.refund(u, taken); // модель не ответила — человек ничего не получил
        const failed = "Не получилось разобрать поправку — ничего не поменяла. Попробуйте ещё раз.";
        if (!(await s.replyUnlessDone(message.id, failed))) return stored();
        return view(failed, { changed: [], clarify: false, emotion: "worried" });
      }
    }

    if (notice && (out.unsupported || out.remove.length || out.edits.some((e) => e.ref !== "r1" || Object.keys(e.set).some((k) => !NOTICE_FIELDS.includes(k))))) {
      return say("Здесь можно изменить название, день или время этого плана. Ничего не поменяла.");
    }
    if (out.unsupported) return say(KIND_CHANGE);
    if (out.clarify) return say(`${p.clarify} ${esc(out.clarify)}`, { clarify: true, asked });
    // Одна запись — один набор полей; номер не из списка ответа — мимо.
    const byRef = new Map(cands.map((x, i) => [`r${i + 1}`, x]));
    const sets = new Map<string, Record<string, unknown>>();
    let dropped = 0;
    for (const e of out.edits) {
      if (byRef.has(e.ref)) sets.set(e.ref, { ...sets.get(e.ref), ...e.set });
      else {
        dropped++;
        console.warn("[correct] нет записи", e.ref);
      }
    }
    // Убрать (remove): убранную запись не правят. Номер не из списка — мимо, как у edits.
    const removes = new Set<string>();
    for (const ref of out.remove) {
      if (byRef.has(ref)) removes.add(ref);
      else {
        dropped++;
        console.warn("[correct] нет записи", ref);
      }
    }
    for (const ref of removes) sets.delete(ref);
    // Новые записи (смена вида) — тем же разбором, что сообщение; не прошли проверку — вопрос, ничего не пишем.
    const adds = addOf(out.add, { today, now: timeOf(at, u.tz), day: orig.day_key });
    if (notice && adds) return say("Здесь можно изменить название, день или время этого плана. Ничего не поменяла.");
    if (adds && "unsupported" in adds) return say(KIND_CHANGE);
    if (adds && "problem" in adds) return say(esc(adds.problem), { clarify: true, asked });

    // Дальше всё — в транзакции и по записям из базы сейчас: пока модель думала, ответ могли отменить, а запись — подвинуть
    // мышью или сделать задачей. Проверка, длительность плана и «как было» в журнале — от записи сейчас, а не до запроса.
    const saved = await s.transaction(async () => {
      // Первой — строка ответа, как у «↩ Отменить» (undoOne): в Postgres отмена в это же время ждёт конца поправки или поправка —
      // конца отмены, и проверки ниже видят её итог. Правимую запись — тоже до того, как её перечитать: перетаскивание в виджете,
      // идущее в это время, не затрётся значениями, прочитанными до него.
      if ([...sets.values()].some(set => "group" in set)) await s.lockTaskBoard(u.id);
      await s.lockRow("messages", orig.id);
      if (!(await s.claimMessage(message.id))) return null;
      if (!notice && !(await s.actionsOf(orig.id)).length) return keep(ALREADY_UNDONE, { stale: !!opts.target });
      const lockedRow = async (was: Editable) => {
        await s.lockRow(was.tbl, was.id);
        return reload(s, was);
      };
      const current = picked ? await lockedRow(picked) : null;
      if (picked) {
        // Перечитать под блокировкой даже для смены вида записи. Просроченная кнопка не меняет закрытую задачу
        // и не затирает перенос с другого устройства. Точно так же проверяется «Отменить правку».
        const seen = notice?.seen ?? opts.manual?.seen ?? cardOf(picked).edit;
        if (!current || !alive(current) || !isDeepStrictEqual(cardOf(current).edit, seen)) return keep(STALE_CARD, { stale: true });
      }
      const checks: ReturnType<typeof planEdit>[] = [];
      const placements: Assignments = new Map();
      for (const [ref, set] of sets) {
        const was = byRef.get(ref)!;
        const x = current ?? await lockedRow(was);
        // Записи уже нет или она стала другим видом — не пишем ничего, и про остальные записи тоже.
        if (!x || !alive(x) || !editable(x)) return keep(goneReply(x ?? was));
        if (x.tbl === "habits" && (was.tbl !== "habits" || !items.some(i => i.added && i.x.tbl === "habits" && i.x.id === x.id)
            || !isDeepStrictEqual(x.row, was.row))) return keep(STALE_CARD, { stale: true });
        if ("group" in set) {
          if ((x.tbl !== "tasks" && x.tbl !== "events") || (was.tbl !== "tasks" && was.tbl !== "events") ||
              x.row.group_id !== was.row.group_id || x.row.title !== was.row.title || !cardOf(x).edit) return keep(STALE_CARD, { stale: true });
          const item: Parsed["edits"][number] = { action: "group", kind: x.tbl === "tasks" ? "task" : "event", id: x.id,
            newDate: null, newTime: null, group: typeof set.group === "string" ? set.group : undefined,
            groupSource: typeof set.group_source === "string" ? set.group_source : undefined };
          const draft = normalize({ edits: [] }, { today, now: timeOf(at, u.tz), text });
          draft.edits.push(item);
          const board = chooseGroups(draft, { taskGroups: correctionGroups,
            tasks: x.tbl === "tasks" ? [x.row] : [], events: x.tbl === "events" ? [x.row] : [] }, asked);
          if ("question" in board) return keep(esc(board.question), { clarify: true, asked });
          if ("destinations" in board) {
            const dest = board.destinations.get(item)!;
            if (dest.id && !(await s.taskGroups(u.id)).some(g => g.id === dest.id && g.title === dest.title)) return keep(STALE_CARD, { stale: true });
            placements.set(item, dest);
          }
          delete set.group;
          delete set.group_source;
          if (!Object.keys(set).length) continue;
        }
        checks.push(planEdit(x, set, today));
      }
      const gone: Editable[] = [];
      for (const ref of removes) {
        const was = byRef.get(ref)!;
        const x = current ?? await lockedRow(was);
        if (!x || !alive(x) || !editable(x)) return keep(goneReply(x ?? was));
        if (x.tbl === "habits") return keep(KIND_CHANGE);
        gone.push(x);
      }
      if (checks.some((c) => "unsupported" in c)) return keep(KIND_CHANGE);
      // Неверное значение или поле, которого у записи нет, — ничего не пишем, спрашиваем.
      const problem = checks.find((c): c is { problem: string } => "problem" in c);
      if (problem) return keep(esc(problem.problem), { clarify: true, asked });
      const plans = checks.filter((c): c is Planned => "patch" in c && Object.keys(c.patch).length > 0);
      // «Так и записано» — только когда все названные поля и так такие; номер мимо — не поняла.
      if (!plans.length && !gone.length && !adds && !placements.size) return sets.size && !dropped ? keep("Так и записано — ничего не меняла.") : keep(NOT_UNDERSTOOD, { clarify: true, asked });
      // Реплика модели — только если сделано всё, что она назвала: номер мимо или поле без перемен — и её «перенесла и поменяла
      // категорию» была бы неправдой. Тогда — нейтральное «Поправила.» («Убрала.», если только убрала) и строки о том, что правда поменялось.
      const whole = !dropped && plans.length === sets.size;
      const head = placements.size ? "Перенесла." : whole && out.reply ? esc(out.reply) : plans.length ? "Поправила." : !adds ? "Убрала." : !gone.length ? "Записала." : "Поправила.";
      const rest = dropped ? "\nОстального в этом ответе не нашла — не меняла." : "";
      const lines: string[] = [];
      const touched: number[] = [];
      const changed = plans.map((pl) => refKey(pl.x));
      for (const [item, dest] of placements) {
        if (!("action" in item)) continue;
        await moveDeed(s, u.id, orig.id, item, dest);
        const key = `${item.kind === "task" ? "tasks" : "events"}:${item.id}`;
        if (!changed.includes(key)) changed.push(key);
        lines.push(`✎ Теперь ${esc(destinationText(dest))}.`);
      }
      for (const pl of plans) {
        const was = cardOf(pl.x);
        const before = pl.x.tbl === "habits" ? { ...pl.before, if_status: pl.x.row.status, if_group: pl.x.row.group_id ?? null,
          if_after: pl.patch } : notice ? { ...pl.before, if_edit: { ...notice.seen, ...pl.patch } } : pl.before;
        await s.logAction(u.id, orig.id, "edit", pl.x.tbl, pl.x.id, before);
        await applyPlanned(s, pl);
        if (pl.x.tbl === "events") {
          await s.cancelReminders("event", pl.x.id);
          const ev = (await s.event(pl.x.id))!;
          if (ev.status === "active") await planEventReminders(s, u, ev, at);
          if ("date_iso" in pl.patch || "time" in pl.patch || "end_time" in pl.patch) touched.push(ev.id);
        }
        lines.push(changeLine(was, cardOf((await reload(s, pl.x))!)));
      }
      for (const x of gone) {
        await s.logAction(u.id, orig.id, "edit", x.tbl, x.id, await removeRow(s, x));
        lines.push(removeLine(x));
      }
      if (adds) {
        // Под исходным ответом (kind add): карточки ответа, следующая поправка и «↩ Отменить» видят их как записи ответа.
        const got = await this.apply(u, orig, adds.parsed, at);
        touched.push(...got.touched);
        for (const c of got.changes) {
          lines.push(addLine(c));
          if (c.ref) changed.push(refKey(c.ref));
        }
      }
      const clash = touched.length ? (await findClash(s, u.id, touched)) ?? undefined : undefined;
      const reply = `${head}\n${lines.join("\n")}${rest}${clash ? "\n" + clashLine(clash, esc) : ""}`;
      const o: CorrectSaved = { changed, clarify: false, emotion: out.emotion, ...(clash ? { clash } : {}) };
      await s.setMessage(message.id, { reply, parse_json: JSON.stringify(o) });
      return { reply, o, wrote: true };
    });
    // Тот же id уже записал другой запрос — второй раз не пишем, отдаём его итог.
    if (!saved) return stored();
    if (saved.wrote) this.changed(u); // и только убранное: changed его не называет, а списки (Telegram) обновить надо
    return view(saved.reply, saved.o);
  }

  /** Отметить привычку кнопкой (уведомление, приложение). Отменяется, как сообщение. act: done / skipped — как раньше (у ×N
   *  «done» — одна отметка, как step 1); 1 — ещё одна отметка, -1 — снять последнюю (или пропуск). */
  async markHabit(u: User, habitId: number, day: string, act: "done" | "skipped" | 1 | -1, source = "button", repeat?: number): Promise<string> {
    // Одна кнопка на двух устройствах не должна поставить две отметки.
    const save = () => this.markHabitOne(u, habitId, day, act, source, repeat);
    const r = repeat ? await this.store.transaction(async () => {
      // Строки дня перед первой отметкой ещё нет. Блокируем саму привычку до проверки счёта.
      await this.store.lockRow("habits", habitId);
      return save();
    }) : await save();
    this.changed(u);
    return r.text;
  }

  /** «Всё сделано» у письма группы привычек (кнопка в Telegram, push и облачке; POST /api/habit-groups/:id/mark): «сделано»
   *  каждой привычке группы, у которой этот день по расписанию и ещё не отмечен (×N — норма целиком). Минус полуночи (isAutoMinus)
   *  — не отметка человека: «Всё сделано» за вчера его перекрывает, как ответ на вопрос одной привычки (markHabitOne). Уже
   *  отмеченное где-то ещё (сделано или пропуск) не переписывается; удалённую группу старая кнопка не воскрешает и ничего не отмечает. Одно служебное
   *  сообщение с журналом на всё нажатие: «Отменить» снимает ровно эти отметки; один changed(). Часть не записалась — честно:
   *  «Отметила 3 из 4. Не записалось: витамины.» (ok true, failed — кто); не записалось ничего — ok false.
   *  marked — отмеченные этим нажатием, undo — номер сообщения (null — ничего не записано). */
  async markGroup(u: User, groupId: number, day: string, source = "button", now = new Date()): Promise<{ ok: boolean; text: string; undo: number | null; marked: number[]; failed: number[] }> {
    const s = this.store;
    const none = (text: string) => ({ ok: false, text, undo: null, marked: [], failed: [] });
    const g = await s.habitGroup(groupId);
    if (!g || g.user_id !== u.id || g.status !== "active") return none("Этой группы больше нет.");
    const today = dayKey(now, u.tz);
    if (day > today) return none("Этот день ещё не наступил.");
    const view = await groupViewOf(s, u, g.id, { day, now });
    const title = `„${esc(g.title)}“`;
    if (!view || !view.due) return none(view?.paused ? `Группа ${title} на паузе.` : `В группе ${title} на этот день отмечать нечего.`);
    // Кого отмечать: привычки группы на этот день без отметки человека — неотмеченные и с минусом полуночи (счёт группы считает
    // минус отметкой, поэтому не view.left).
    const dayMarks = marksByHabit(await s.marksOf(u.id, day, day), day);
    const open = habitsDue(groupMembers(await s.activeHabits(u.id), g.id, today), u, day, today).filter((h) => {
      const m = dayMarks.get(h.id);
      return !m || !markClosed(m) || isAutoMinus(m);
    });
    // Всё уже отмечено (где-то ещё или прошлым нажатием) — не отказ: писать нечего, ok true, undo null.
    if (!open.length) return { ...none(`В группе ${title} всё уже отмечено.`), ok: true };
    const todo = open.filter((h) => !markRefusal(h, day));
    if (!todo.length) return none(`В группе ${title} на этот день отмечать нечего.`);
    const { message } = await s.saveMessage({
      userId: u.id, source, sourceId: `gmark:${g.id}:${day}:${Date.now()}`, text: `✅ Группа «${g.title}»: всё сделано`, dayKey: day,
    });
    const marked: HabitRow[] = [], failed: HabitRow[] = [];
    let taken = 0;
    for (const h of todo) {
      try {
        const wrote = await s.transaction(async () => {
          // Сверка прямо перед записью: отметили где-то ещё, пока шло нажатие, — не переписываем (минус полуночи — перекрываем).
          const had = (await s.marksOf(u.id, day, day)).find((x) => x.habit_id === h.id && markClosed(x) && !isAutoMinus(x));
          if (had) return false;
          const r = await s.markHabit(h.id, day, "done", message.id, undefined, perDayOf(h));
          await s.logAction(u.id, message.id, "mark", "habit_marks", r.id, r.before ?? null);
          return true;
        });
        if (wrote) marked.push(h);
        else taken++;
      } catch (e) {
        console.error("[markGroup]", g.id, h.id, errLine(e));
        failed.push(h);
      }
    }
    // Отложенные на этот день вопросы отмеченных привычек и отложенное письмо группы больше не нужны.
    for (const h of marked) {
      for (const x of await s.pendingReminders("habit", h.id)) if (/habit:\d+:(\d{4}-\d{2}-\d{2}):/.exec(x.buttons)?.[1] === day) await s.markReminder(x.id, "cancelled");
    }
    if (marked.length && !failed.length) {
      for (const x of await s.pendingReminders("hgroup", g.id)) if (/hgroup:\d+:(\d{4}-\d{2}-\d{2}):/.exec(x.buttons)?.[1] === day) await s.markReminder(x.id, "cancelled");
    }
    const names = (hs: HabitRow[]) => hs.map((h) => esc(h.title)).join(", ");
    let text: string;
    if (failed.length) {
      text = marked.length
        ? `Отметила ${marked.length} из ${marked.length + failed.length}. Не записалось: ${names(failed)}.`
        : `Отметки не записались: ${names(failed)}.`;
    } else if (!marked.length) text = `В группе ${title} всё уже отмечено.`;
    else text = `✅ Отмечено: ${names(marked)}`;
    // Реплика «группа закрыта» — к ответу на нажатие, раз в день на группу (groupClosedSay).
    const said = marked.length ? await groupClosedSay(s, u, g.id, day, now).catch(() => null) : null;
    if (said) text += `\n${said}`;
    await s.setMessage(message.id, { state: "done", reply: text });
    if (marked.length) this.changed(u);
    return { ok: marked.length > 0 || (!failed.length && taken > 0), text, undo: marked.length ? message.id : null, marked: marked.map((h) => h.id), failed: failed.map((h) => h.id) };
  }

  /** «⏰ Позже» у письма группы: то же письмо придёт снова в это время — с остатком на тот момент (напоминание ref_kind "hgroup",
   *  планировщик пересоберёт текст и кнопки и не пришлёт, если спрашивать уже не о чем). Правила — как у привычки (habitSnooze):
   *  только сегодня, позже, чем сейчас, до 00:00; последнее «Позже» заменяет прежнее. Группы нет, она на паузе, не её день,
   *  напоминания не одним письмом, всё отмечено или в письме никого не осталось — ok false, text — почему (groupShutText).
   *  at — ЧЧ:ММ, на когда поставлено. */
  async groupSnooze(u: User, groupId: number, day: string, when: { in: number } | { at: string }, now = new Date()): Promise<{ ok: boolean; text: string; at?: string }> {
    const s = this.store;
    const g = await s.habitGroup(groupId);
    if (!g || g.user_id !== u.id || g.status !== "active") return { ok: false, text: "Этой группы больше нет." };
    const gone = snoozeDayRefusal(day, dayKey(now, u.tz));
    if (gone) return { ok: false, text: gone };
    const title = `„${esc(g.title.length > 60 ? `${g.title.slice(0, 59)}…` : g.title)}“`;
    const l = await groupLetter(s, u, g.id, day, now);
    if (!l.open) return { ok: false, text: groupShutText(l, title) };
    const due = "in" in when ? new Date(Math.floor(now.getTime() / 60_000) * 60_000 + when.in * 60_000) : zonedToUtc(day, when.at, u.tz);
    const at = timeOf(due, u.tz);
    if (due <= now || ("at" in when && when.at <= timeOf(now, u.tz))) return { ok: false, text: "Это время уже прошло — выберите позже." };
    if (dayKey(due, u.tz) !== day) return { ok: false, text: "До 00:00 уже не успеть — выберите время раньше." };
    const buttons = groupButtons(g.id, day, l.ask, snoozeOptions(u, day, due).steps.length > 0);
    await s.transaction(async () => {
      await s.cancelReminders("hgroup", g.id);
      await s.addReminder(u.id, "hgroup", g.id, due, groupLetterText(l, false), JSON.stringify(buttons));
    });
    return { ok: true, text: `⏰ ${title}: напомню в ${at}.`, at };
  }
  /** То же для сайта и виджета (POST /api/habits/:id/mark): ещё и undo — номер сообщения отметки, null — ничего не записано.
   *  По нему «↩» (POST /api/habits/:id/restore, решение 80) вернёт прежнюю строку дня, в том числе минус полуночи. */
  async markHabitWeb(u: User, habitId: number, day: string, act: "done" | "skipped" | 1 | -1): Promise<{ text: string; undo: number | null; said?: string | null }> {
    const r = await this.markHabitOne(u, habitId, day, act, "web");
    this.changed(u);
    return r;
  }
  private async markHabitOne(u: User, habitId: number, day: string, act: "done" | "skipped" | 1 | -1, source: string, repeat?: number): Promise<{ text: string; undo: number | null; said?: string | null }> {
    const s = this.store;
    const h = await s.habit(habitId);
    if (!h || h.user_id !== u.id) return { text: "Нет такой привычки.", undo: null };
    // Старая кнопка в Telegram у завершённой или удалённой привычки — короткий ответ, отметки нет (сайт получает 409 раньше, api/habits.ts).
    const refused = markRefusal(h, day);
    if (refused) return { text: refused, undo: null };
    const need = perDayOf(h);
    // По одной отметке (шаг 42): +1 / −1, и «сделал» у ×N. Обычная привычка с «done» — как раньше (markHabit целиком).
    const step = act === 1 || act === -1 ? act : act === "done" && need > 1 ? 1 : null;
    const was = step || repeat ? (await s.marksOf(u.id, day, day)).find((x) => x.habit_id === h.id) : undefined;
    if (repeat && (!dueOn(h, day) || repeat > need || repeat !== dayCount(was, need) + 1 || markClosed(was))) {
      return { text: "Это напоминание уже неактуально.", undo: null };
    }
    const of = (n: number) => (need > 1 ? ` ${Math.min(n, need)}/${need}` : "");
    // Быстрый ответ без записи; что стало у дня, считает stepMark в транзакции (два нажатия сразу не дадут оба «2/3»).
    if (step === 1 && was?.status === "done") return { text: `${h.title} — уже отмечено${of(need)}.`, undo: null };
    if (step === -1 && !was) return { text: `${h.title} — отметок нет.`, undo: null };
    // Кнопка вопроса «… — сегодня сделали?» (Telegram, push, облачко), а день уже отметили где-то ещё (01.12.2026, сверка
    // синхронизации): ответ на вопрос не переписывает отметку — ни «сделано» в пропуск, ни время отметки. Поменять — в списке.
    if (step === null && (source === "push" || source === "telegram")) {
      const had = (await s.marksOf(u.id, day, day)).find((x) => x.habit_id === h.id && markClosed(x) && !isAutoMinus(x)); // полуночный минус ответ перекрывает
      if (had) return { text: had.status === act ? `${h.title} — уже отмечено.` : `${h.title} — уже отмечено: ${had.status === "done" ? "сделано" : "пропуск"}. Поменять можно в списке привычек.`, undo: null };
    }
    const { message } = await s.saveMessage({
      userId: u.id, source, sourceId: `mark:${habitId}:${day}:${Date.now()}`,
      text: step === -1 ? `↩ ${h.title}` : `${act === "skipped" ? "➖" : "✅"} ${h.title}`, dayKey: day,
    });
    const r = await s.transaction(async () => {
      const r = step ? await s.stepMark(h.id, day, step, need, message.id) : { ...(await s.markHabit(h.id, day, act as "done" | "skipped", message.id, undefined, need)), changed: true };
      if (r.changed) await s.logAction(u.id, message.id, "mark", "habit_marks", r.id, r.before ?? null);
      return r;
    });
    const n = "count" in r ? r.count : 0;
    const full = "status" in r ? r.status === "done" : act === "done";
    let text = !r.changed
      ? (step === 1 ? `${h.title} — уже отмечено${of(need)}.` : `${h.title} — отметок нет.`)
      : step === -1
      ? (r.before?.status === "skipped" ? `↩ Пропуск снят: ${esc(h.title)}` : n ? `↩ ${esc(h.title)}:${of(n)}` : `↩ Отметка снята: ${esc(h.title)}`)
      : act === "skipped" ? `➖ Пропуск: ${esc(h.title)}`
      : need > 1 ? `${full ? "✅" : "◐"} ${esc(h.title)}:${of(n)}${full ? " — на сегодня всё" : ""}`
      : `✅ Отмечено: ${esc(h.title)}`;
    // Эта отметка закрыла группу привычки (шаг 60) — реплика «„Утро“: 4 из 4, всё сделано.» дописывается к ответу: раз в день
    // на группу, в тот канал, где отметили (groupletter.ts groupClosedSay). Недобор и пропуск не комментируются.
    const closedNow = r.changed && h.group_id != null && ((step === null && act === "done") || (step === 1 && full));
    const said = closedNow ? await groupClosedSay(s, u, Number(h.group_id), day).catch(() => null) : null;
    if (said) text += `\n${said}`;
    await s.setMessage(message.id, { state: "done", reply: text });
    // «Позже» относится к конкретному повтору. Отменяем его сразу, в том числе при отметке на сайте.
    const closed = r.changed && (act === "skipped" || (step === null && act === "done") || (step === 1 && full));
    if (r.changed) for (const x of await s.pendingReminders("habit", h.id)) {
      if (/habit:\d+:(\d{4}-\d{2}-\d{2}):/.exec(x.buttons)?.[1] !== day) continue;
      const target = /:r(\d+)"/.exec(x.buttons)?.[1];
      if (closed || (target && Number(target) !== n + 1)) await s.markReminder(x.id, "cancelled");
    }
    // Отложенное письмо группы — тоже, когда спрашивать им больше не о чем (группа засчитана или всё отмечено).
    if (closed && h.group_id != null) {
      const waiting = (await s.pendingReminders("hgroup", Number(h.group_id))).filter((x) => /hgroup:\d+:(\d{4}-\d{2}-\d{2}):/.exec(x.buttons)?.[1] === day);
      if (waiting.length && !(await groupLetter(s, u, Number(h.group_id), day)).open) for (const x of waiting) await s.markReminder(x.id, "cancelled");
    }
    return { text, undo: r.changed ? message.id : null, said };
  }

  /** «⏰ Позже» → «15 мин» / «1 ч» / «Выбрать»…: тот же вопрос придёт снова в это время (напоминание ref_kind "habit", планировщик);
   *  отложить ещё раз можно сколько угодно — остаётся последнее. Только сегодня, позже, чем сейчас, и до 00:00 (у человека);
   *  отмеченную, чужую, удалённую или завершённую — нет (ok: false, text — почему). at — ЧЧ:ММ, на когда поставлено. */
  async habitSnooze(u: User, habitId: number, day: string, when: { in: number } | { at: string }, now = new Date(), repeat?: number): Promise<{ ok: boolean; text: string; at?: string }> {
    const s = this.store;
    const h = await s.habit(habitId);
    if (!h || h.user_id !== u.id) return { ok: false, text: "Нет такой привычки." };
    const refused = markRefusal(h, day);
    if (refused) return { ok: false, text: refused };
    const today = dayKey(now, u.tz);
    const gone = snoozeDayRefusal(day, today);
    if (gone) return { ok: false, text: gone };
    const d = (await habitsOfDay(s, u, day, today)).find((x) => x.habit.id === h.id);
    // Сегодня не по расписанию или привычка тихая (без вопросов) — вопрос и не придёт, откладывать нечего.
    if (!d || d.habit.quiet || d.habit.in_letter) return { ok: false, text: `${h.title} — сегодня не спрашиваю.` };
    if (repeat && (repeat !== d.count + 1 || repeat > d.need)) return { ok: false, text: "Это напоминание уже неактуально." };
    if ((await s.marksOf(u.id, day, day)).some((m) => m.habit_id === h.id && markClosed(m))) return { ok: false, text: `${h.title} — уже отмечено.` };
    // Через N минут — от начала текущей минуты: «напомню в 15:30» и приходит в 15:30.
    const due = "in" in when ? new Date(Math.floor(now.getTime() / 60_000) * 60_000 + when.in * 60_000) : zonedToUtc(day, when.at, u.tz);
    const at = timeOf(due, u.tz);
    if (due <= now || ("at" in when && when.at <= timeOf(now, u.tz))) return { ok: false, text: "Это время уже прошло — выберите позже." };
    if (dayKey(due, u.tz) !== day) return { ok: false, text: "До 00:00 уже не успеть — выберите время раньше." };
    const buttons = habitButtons(h.id, day, snoozeOptions(u, day, due).steps.length > 0, d.need > 1 ? d.count + 1 : undefined);
    // Последнее «Позже» заменяет прежнее — одной транзакцией: два нажатия разом (виджет и Telegram) не оставят двух вопросов.
    await s.transaction(async () => {
      await s.cancelReminders("habit", h.id);
      await s.addReminder(u.id, "habit", h.id, due, habitQuestion(h.title, d.streak), JSON.stringify(buttons));
    });
    // Длинное название короче: всплывашка Telegram — до 190 знаков, и «напомню в ЧЧ:ММ» не должно обрезаться.
    const title = h.title.length > 60 ? `${h.title.slice(0, 59)}…` : h.title;
    return { ok: true, text: `⏰ ${esc(title)} — напомню в ${at}. Не отметите до 00:00 — поставлю минус.`, at };
  }

  /** «Ещё нет» у вопроса про привычку: отметки нет; второй вопрос придёт в habit_last (планировщик), не отметят до полуночи — минус. */
  async habitLater(u: User, habitId: number, day: string, at = new Date()): Promise<string> {
    const h = await this.store.habit(habitId);
    if (!h || h.user_id !== u.id) return "Нет такой привычки.";
    // Завершённая или удалённая — тот же короткий ответ, что у отметки (markRefusal), без обещания минуса.
    const refused = markRefusal(h, day);
    if (refused) return refused;
    const again = day === dayKey(at, u.tz) && timeOf(at, u.tz) < u.habit_last;
    return `⏳ ${esc(h.title)} — хорошо, ${again ? `спрошу ещё раз в ${u.habit_last}` : "подожду"}. Не отметите до 00:00 — поставлю минус.`;
  }

  /** ИИ закрыт (access.ts): текст — заметкой (если keep: не /ask и не картинка без подписи), сообщение — done с текстом отказа,
   *  чтобы фоновый повтор (retryFailed) его не подхватил. Отменить заметку можно, как обычную запись. */
  private async blocked(u: User, msg: Message, v: Exclude<Verdict, { ok: true }>, at: Date, keep: boolean): Promise<Reply> {
    const s = this.store;
    let saved = false;
    if (keep && msg.text.trim() && !(await s.actionsOf(msg.id)).length) {
      await s.transaction(async () => {
        const id = await s.addDiary(u.id, msg.day_key, "notes", msg.text, msg.id);
        await s.logAction(u.id, msg.id, "add", "diary", id);
        const sid = await s.addDiary(u.id, msg.day_key, "summary", `[${timeOf(at, u.tz)}] ${msg.text}`, msg.id);
        await s.logAction(u.id, msg.id, "add", "diary", sid);
      });
      saved = true;
      this.changed(u);
    }
    const text = saved ? `${v.text}

📝 Это сообщение записала заметкой.` : v.text;
    await s.setMessage(msg.id, { state: "done", reply: text });
    return { text, emotion: "worried", messageId: msg.id, undoable: saved, blocked: v.why };
  }

  /** Слишком часто (окно частоты, access.ts): ничего не теряем и заметкой не пишем. Текст — «не удалось» (failed): его разберёт
   *  фоновый повтор (retryFailed, без частоты) или кнопка «Повторить». /ask и картинки не повторяются (картинки не хранятся,
   *  разговор — по свежему поводу) — им done и просьба прислать ещё раз. */
  private async tooFast(u: User, msg: Message, text: string, once: boolean): Promise<Reply> {
    if (once) {
      const again = RATE_AGAIN;
      await this.store.setMessage(msg.id, { state: "done", reply: again });
      return { text: again, emotion: "worried", messageId: msg.id, undoable: false };
    }
    await this.store.setMessage(msg.id, { state: "failed", reply: "rate" });
    return { text, emotion: "worried", messageId: msg.id, undoable: false, failed: true };
  }

  /** «Это просто заметка»: отменить разбор и записать текст целиком в заметки. */
  async asNote(u: User, messageId: number, at = new Date()): Promise<string> {
    return (await this.noteMessage(u, messageId, at)).text;
  }
  /** «Оставить заметкой» под тем же ключом inFlight, что разбор (msgKey): идёт разбор этого сообщения («Повторить» на другом
   *  устройстве, фоновый повтор) — сначала дождаться его. Упавшее сообщение, которое за это время разобрали или закрыли, заметкой
   *  не ложится (иначе одно сообщение легло бы дважды — разбором и заметкой; каталог 01, «Одна запись — много копий»).
   *  written — заметка легла (retryFailed говорит «записала» только тогда). */
  private async noteMessage(u: User, messageId: number, at: Date): Promise<{ text: string; written: boolean }> {
    const msg = await this.store.message(messageId);
    if (!msg || msg.user_id !== u.id) return { text: "Не нашла сообщение.", written: false };
    const key = msgKey(u.id, msg.source, msg.source_id);
    for (let job = this.running.get(key); job; job = this.running.get(key)) await job.catch(() => undefined);
    let out = { text: "Не нашла сообщение.", written: false };
    await this.inFlight(key, async (): Promise<Reply> => {
      const cur = await this.store.message(messageId);
      if (cur && msg.state === "failed" && cur.state !== "failed") {
        out = { text: cur.reply?.startsWith(ASKED_AGAIN) ? SAME_DONE : DONE_ALREADY, written: false };
      } else out = { text: await this.asNoteOne(u, messageId, at), written: true };
      return { text: out.written ? NOTED_ALREADY : out.text, emotion: "neutral", messageId, undoable: false };
    });
    if (out.written) this.changed(u);
    return out;
  }
  private async asNoteOne(u: User, messageId: number, at: Date): Promise<string> {
    const s = this.store;
    const msg = await s.message(messageId);
    if (!msg || msg.user_id !== u.id) return "Не нашла сообщение.";
    await this.undo(u, messageId);
    // Неудавшийся ответ на ждущий вопрос: заметкой ложится исходная фраза вместе с ответом, и вопрос на этом закрыт —
    // иначе следующая фраза приклеилась бы к нему как «уточнение».
    const asked = msg.state === "failed" && msg.reply_to ? await s.message(msg.reply_to) : undefined;
    const question = asked && asked.user_id === u.id && asked.state === "clarify" ? asked : undefined;
    const text = question ? `${question.text} (${msg.text})` : msg.text;
    // Заметка и пометка «записано заметкой» — одной транзакцией (ревью 03.12.2026, Н-37): не записалась — сообщение не помечено
    // записанным (фон повторит разбор, вопрос остаётся), и «Записала» не говорим.
    await s.transaction(async () => {
      const id = await s.addDiary(u.id, msg.day_key, "notes", text, msg.id);
      await s.logAction(u.id, msg.id, "add", "diary", id);
      const sid = await s.addDiary(u.id, msg.day_key, "summary", `[${timeOf(at, u.tz)}] ${text}`, msg.id);
      await s.logAction(u.id, msg.id, "add", "diary", sid);
      // И неудавшийся разбор, и ждущий вопрос на этом закрыты: фон не повторит, следующая фраза не станет «уточнением».
      if (msg.state === "failed" || msg.state === "clarify") await s.setMessage(msg.id, { state: "done", reply: "записано заметкой" });
      if (question) await s.setMessage(question.id, { state: "done", reply: "записано заметкой" });
    });
    if (msg.state === "clarify") await this.closeAnswers(u, msg.id);
    return "Записала целиком в заметки.";
  }

  /** Закрыть уточняющий вопрос без ответа (крестик у вопроса на сайте): сообщение больше не ждёт — следующая фраза разбирается
   *  как новая. Фраза при этом не записана (клиент возвращает её в строку ввода). Чужое или не ждущее — closed: false. */
  async dismissClarify(u: User, messageId: number): Promise<{ text: string; closed: boolean }> {
    const msg = await this.store.message(messageId);
    if (!msg || msg.user_id !== u.id) return { text: "Не нашла этот вопрос.", closed: false };
    if (msg.state !== "clarify") return { text: "Этот вопрос уже закрыт.", closed: false };
    await this.store.setMessage(msg.id, { state: "done" });
    await this.closeAnswers(u, msg.id);
    return { text: "Вопрос сняла. Эту фразу не записала.", closed: true };
  }

  /** Вопрос закрыт без ответа (крестик, «Оставить заметкой»): ответы на него, разбор которых упал (failed), тоже закрыты —
   *  иначе фоновый повтор разобрал бы «вечера» как отдельную фразу. */
  private async closeAnswers(u: User, questionId: number) {
    for (const m of await this.store.repliesTo(u.id, questionId)) {
      if (m.state === "failed") await this.store.setMessage(m.id, { state: "done", reply: "Вопрос закрыт, ответ на него не записала." });
    }
  }

  /** saved — что из этого сообщения уже записано (вопрос вместе с делом); пусто — ответ ничего не пишет и «записала» не говорит. */
  private async answer(u: User, r: Parsed, question: string, today: string, saved: string[] = []): Promise<{ text: string; days: string[]; error?: string }> {
    const range = r.lookup ?? (r.search.length ? { from: EVER, to: today } : { from: addDays(today, -7), to: today });
    // Вопрос про заметки «на потом» («что посмотреть?») — ответ по полкам, дневник тут не нужен. Обычный вопрос со словами
    // для поиска — к найденному в дневнике добавляются и заметки с этими словами.
    const notes = r.shelves.length || r.search.length ? notesData(await this.store.notesOf(u.id), r.shelves, r.search) : "";
    const data = r.shelves.length
      ? `Заметки «на потом»:\n${notes || "ничего не записано"}`
      : (await answerData(this.store, u, range, r.search)) + (notes ? `\n\nЗаметки «на потом» с этими словами:\n${notes}` : "");
    // Тексты — промпты answer.rules и answer.shelf_rule (prompts.ts, правятся в админке → «Промпты»).
    const shelfRule = r.shelves.length ? `${prompt("answer.shelf_rule")} ` : "";
    const traits = traitPrompt(await this.store.traitsOf(u.id));
    try {
      const out = await this.llm([
        {
          role: "system",
          content: `${persona(u.persona, u).voice}\n${prompt("answer.rules", { shelf_rule: shelfRule, today })}\n${savedNote(saved)}\n\n${data}${traits ? "\n\n" + traits : ""}`,
        },
        { role: "user", content: question },
      ], { temperature: 0.4, kind: "answer", maxTokens: ANSWER_MAX_TOKENS });
      // Оборвался на полуслове (кончилась длина) — только законченные предложения; не осталось ни одного — как есть.
      const text = out.trim();
      const linked = linkDays(esc(wholeSentences(text) || text), this.publicUrl, today);
      return { ...linked, text: mdBold(linked.text) };
    } catch (e) {
      console.error("[answer]", errLine(e, { stack: true }));
      missBranch();
      // Ответ на вопрос сама не повторяет (сообщение уже «разобрано») — не обещать «попробую ещё раз».
      return { text: persona(u.persona, u).chatFailed, days: [], error: llmErrorCode(e) };
    }
  }

  /** Ответ разговором: голос характера, что знает о собеседнике, последние сообщения (/ask и сообщения с talk).
   *  saved — что из этого сообщения уже записал разбор (строки ответа); ответ — одним абзацем: под ним строки записанного. */
  private async talkText(u: User, msg: Message, at: Date, images?: Picture[], saved: string[] = []): Promise<string> {
    const p = persona(u.persona, u);
    const today = dayKey(at, u.tz);
    const traits = traitPrompt(await this.store.traitsOf(u.id));
    const mem = (await this.store.activeMemory(u.id)).slice(-PROMPT_CAP.memory).map((m) => `${m.subject ? m.subject + ": " : ""}${m.text}`).join("\n");
    const out = await this.llm([
      { role: "system", content: `${p.voice}\n${prompt("chat.rules")}\n${prompt("chat.system", { today, memory: mem || "почти ничего" })}${traits ? "\n\n" + traits : ""}`
        + (saved.length ? `\n\nИз этого сообщения ты уже записала (это видно под твоим ответом, не пересказывай и не говори, что не записала):\n${saved.join("\n")}` : "") },
      ...(await this.history(u.id, msg.id)),
      { role: "user", content: images ? `${msg.text}\n(Приложено изображений: ${images.length}.)` : msg.text, images },
    ], { temperature: 0.7, kind: "chat" });
    return mdBold(esc(out.trim().replace(/\s*\n\s*/g, " ")));
  }

  /** giveBack — вернуть запрос, взятый за это обращение (handleOne): модель не ответила — человек ничего не получил. */
  private async chat(u: User, msg: Message, at: Date, images?: Picture[], giveBack?: () => Promise<void>): Promise<Reply> {
    const p = persona(u.persona, u);
    try {
      const text = await this.talkText(u, msg, at, images);
      await this.store.setMessage(msg.id, { state: "done", reply: text });
      return { text, emotion: "neutral", messageId: msg.id, undoable: false };
    } catch (e) {
      console.error("[chat]", errLine(e, { stack: true }));
      missBranch();
      await this.store.setMessage(msg.id, { state: "failed", reply: `${CHAT_FAILED}${llmErrorCode(e)}` });
      await giveBack?.();
      // Фоновый повтор разговор не повторяет (retryFailed пропускает CHAT_FAILED: поздний ответ на реплику через 10–30 минут
      // невпопад) — значит, и не обещать: chatFailed просит спросить снова, а не «попробую ещё раз, сообщение сохранила».
      return { text: p.chatFailed, emotion: "worried", messageId: msg.id, undoable: false };
    }
  }

  /** «Повторить»: разобрать неудавшееся сообщение ещё раз. Картинки не хранятся — их не повторить.
   *  client — кто нажал (api/input.ts, bot.ts): записанное идёт в счётчики фич; фоновый повтор — без клиента, не считается. */
  async retry(u: User, messageId: number, at = new Date(), client?: string, background = false): Promise<Reply> {
    const msg = await this.store.message(messageId);
    if (!msg || msg.user_id !== u.id) return { text: "Не нашла сообщение.", emotion: "neutral", messageId, undoable: false };
    if (msg.state !== "failed") return { text: msg.reply?.startsWith(ASKED_AGAIN) ? SAME_DONE : DONE_ALREADY, emotion: "neutral", messageId, undoable: false };
    if (msg.text.startsWith("📷")) return { text: "Картинку я не сохраняю — пришлите её ещё раз, пожалуйста.", emotion: "worried", messageId, undoable: false };
    const inc: Incoming = { user: u, source: msg.source, sourceId: msg.source_id, text: msg.text, at: new Date(msg.received_at), client, background };
    // Тот же ключ, что у handle: again — разбор этого сообщения уже шёл (фон или первое нажатие), и мы получили его итог.
    const { value: r, again } = await this.inFlight(msgKey(u.id, msg.source, msg.source_id), () => this.handleNew(inc));
    if (!background) {
      // Пока ждали, сообщение закрыли без разбора (closeAsked — то же самое ещё раз, «Оставить заметкой») — так и сказать.
      if (again && CLOSED_TEXTS.has(r.text)) return r;
      // Кнопка нажата, пока этот разбор уже шёл: ответ отправит тот, кто начал, — фон уведомлением «Разобрала «…»».
      // Здесь не повторять его целиком (иначе человек получит ответ дважды). Неудачу и потолок дня фон не присылает — их
      // показать как есть. Решение 69 («сделай там то что лучше подходит»): реплика характера (persona.busy, ты/вы по характеру).
      if (again && !r.failed && !r.blocked) return { text: persona(u.persona, u).busy, emotion: "neutral", messageId, undoable: false };
      // Не идущий разбор, а уже закрытое (между проверкой выше и разбором его закрыли в другом месте): отдельного ответа
      // не будет — «пришлю отдельно» было бы неправдой.
      if (!again && r.duplicate) {
        const cur = await this.store.message(messageId);
        return { text: cur?.reply?.startsWith(ASKED_AGAIN) ? SAME_DONE : DONE_ALREADY, emotion: "neutral", messageId, undoable: false };
      }
    }
    return again ? { ...r, duplicate: true } : r;
  }

  /** То же самое, написанное ещё раз и уже разобранное (state done), — для упавшего msg. Окно — сообщения после msg, полученные
   *  не позже его последней попытки (received_at + последний RETRY_AFTER_MIN). Картинки («📷…») и пустой текст не сравниваются:
   *  все картинки без подписи хранятся одинаково («📷 Фото»). Закрытое так же (ASKED_AGAIN) и отменённое образцом не служат. */
  private async askedAgain(u: User, msg: Message): Promise<Message | undefined> {
    const same = sameText(msg.text);
    if (!same || msg.text.startsWith("📷")) return undefined;
    const until = new Date(new Date(msg.received_at).getTime() + RETRY_AFTER_MIN[RETRY_AFTER_MIN.length - 1] * 60_000);
    for (const m of await this.store.messagesAfter(u.id, msg.id, until)) {
      if (m.state !== "done" || m.text.startsWith("📷") || m.reply?.startsWith(ASKED_AGAIN) || sameText(m.text) !== same) continue;
      // Новое отменили («Отменить»): оно образцом не служит — человек, может быть, ждёт обещанного повтора старого.
      if (await this.store.wasUndone(m.id)) continue;
      return m;
    }
    return undefined;
  }

  /** Закрыть упавшее сообщение как «то же самое пришло ещё раз» (решение 67). Под тем же ключом inFlight, что разбор
   *  (handle): «Повторить», нажатая в это же время, ждёт закрытия и получает «уже разобрано», а идущий по кнопке разбор
   *  фон не закрывает (его ответ человек получит там). */
  private async closeAsked(u: User, msg: Message, twin: Message) {
    const s = this.store;
    const { again } = await this.inFlight(msgKey(u.id, msg.source, msg.source_id), async (): Promise<Reply> => {
      const cur = await s.message(msg.id);
      if (cur?.state === "failed") {
        await s.setMessage(msg.id, { state: "done", reply: `${ASKED_AGAIN} (сообщение #${twin.id}).` });
        await s.kvDel(`retry:${msg.id}`);
        await s.kvDel(`owe:${msg.id}`);
        console.log(`[retry] сообщение #${msg.id} закрыто: то же самое ещё раз в #${twin.id}`);
        this.changed(u);
      }
      return { text: SAME_DONE, emotion: "neutral", messageId: msg.id, undoable: false };
    });
    return !again;
  }

  /** Фоновый повтор (раз в такт планировщика): сообщения, разбор которых упал, — через 2, 10 и 30 минут;
   *  не вышло и в третий раз — текст целиком в заметки. Итог присылается уведомлением (send).
   *  Разговор (/ask, вопрос к картинке — CHAT_FAILED) не повторяет: человеку сказано «спросите ещё раз» (persona.chatFailed).
   *  Обещанное «попробую ещё раз» держит и тогда, когда разбор дошёл до ответа на вопрос, а ответ не сложился (ANSWER_FAILED):
   *  после последней попытки — вопрос в кавычках и chatFailed характера, без заметки. Синхронизация (каталог 01): сообщение, которое уже
   *  разобрали в другом месте («Повторить», «Оставить заметкой»), фон не трогает и молчит. */
  async retryFailed(send: (u: User, text: string, emotion: Emotion) => Promise<void>, now = new Date()) {
    const s = this.store;
    for (const listed of await s.failedMessages(new Date(now.getTime() - 24 * 3600_000))) {
      if (listed.reply?.startsWith(CHAT_FAILED)) continue;
      const u = await s.user(listed.user_id);
      if (!u) continue;
      // Нет пробы или подписки (access.ts) — повтор тоже ИИ: не трогаем (сообщение остаётся неразобранным, его можно оставить заметкой).
      if (this.gate && !this.gate.allowed(u, now)) continue;
      const key = `retry:${listed.id}`;
      const tries = Number((await s.kvGet(key)) ?? 0);
      const wait = RETRY_AFTER_MIN[Math.min(tries, RETRY_AFTER_MIN.length - 1)];
      if (now.getTime() - new Date(listed.received_at).getTime() < wait * 60_000) continue;
      // Список взят в начале такта, а повтор каждого — запрос к модели: за это время сообщение могли разобрать в другом месте.
      const msg = await s.message(listed.id);
      if (!msg || msg.state !== "failed") continue;
      // Человек не дождался повтора и написал то же самое ещё раз, и это уже разобрано — старое закрывается тихо (решение 67:
      // «Закрывать старое»): ответ на новое он уже получил, второе уведомление и вторая запись были бы лишними. Цена: вторая
      // одинаковая отметка («выпила стакан воды»), написанная до последней попытки старого, второй записью не ляжет.
      const twin = await this.askedAgain(u, msg);
      if (twin) {
        await this.closeAsked(u, msg, twin).catch((e) => console.error(`[retry] сообщение #${msg.id}:`, errLine(e)));
        continue;
      }
      await s.kvSet(key, String(tries + 1));
      const last = tries + 1 >= RETRY_AFTER_MIN.length;
      const short = msg.text.length > 60 ? `${msg.text.slice(0, 57)}…` : msg.text;
      try {
        if (msg.text.startsWith("📷")) {
          if (!last) continue;
          // В reply — то, что человек получил: history() отдаёт его модели как реплику Рины.
          const lost = "Картинку так и не разобрала — пришлите её ещё раз, пожалуйста.";
          await s.setMessage(msg.id, { state: "done", reply: lost });
          await send(u, lost, "worried");
          continue;
        }
        const r = await asUser(u.id, () => this.retry(u, msg.id, now, undefined, true)).catch(() => null);
        if (r?.blocked) continue; // потолок дня — сообщение уже заметкой, писать не о чем
        // Тот же разбор шёл и по кнопке «Повторить» (inFlight): его ответ человек уже получил там.
        if (r?.duplicate) continue;
        if (r && !r.failed) {
          await send(u, `Разобрала «${esc(short)}»:
${r.text}`, r.emotion);
          continue;
        }
        if (!last) continue;
        const now2 = await s.message(msg.id);
        if (!now2 || now2.state !== "failed") continue;
        if (now2.reply?.startsWith(ANSWER_FAILED)) {
          // Вопрос, а не запись: в заметки его класть незачем, а «записала» было бы неправдой. Под вопросом — chatFailed
          // характера (свои «ты» и «вы»): следующий шаг за человеком.
          // В reply — то, что человек получил (history() отдаёт его модели как реплику Рины), а не служебный код.
          const gaveUp = persona(u.persona, u).chatFailed;
          await s.setMessage(msg.id, { state: "done", reply: gaveUp });
          await s.kvDel(`owe:${msg.id}`);
          await send(u, `«${esc(short)}»
${gaveUp}`, "worried");
          continue;
        }
        // Пока шла последняя попытка, его могли разобрать в другом месте — тогда заметкой не ложится и «записала» не говорим.
        if (!(await this.noteMessage(u, msg.id, now)).written) continue;
        await send(u, `Так и не смогла разобрать «${esc(short)}» — записала целиком в заметки.`, "worried");
      } catch (e) {
        // Не вышло с одним сообщением (заметка не легла, база) — остальные повторяются; «записала» не сказано.
        console.error(`[retry] сообщение #${msg.id}:`, errLine(e));
      }
    }
  }
}
