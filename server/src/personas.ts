import { lookNames, type MaidLook } from "./look.ts";
import { fill, prompt, promptSpec } from "./prompts.ts";
import { addressRule, callAs } from "./you.ts";

// Характеры горничной. Голос задаёт промпт; короткие фразы — для ответов без LLM.
// 27.11.2026: тексты голосов, карточка Рины и общие правила правятся в админке → «Промпты» (persona.strict / kind / sassy / chill,
// persona.rina, persona.house_rules; тексты «как в коде» — в prompts.ts). Константы ниже — эти тексты «как в коде»; persona()
// берёт действующие версии через prompt().

export const EMOTIONS = ["neutral", "happy", "proud", "worried", "stern", "sleepy", "surprised", "sad", "teasing", "awkward", "deadpan"] as const;
export type Emotion = (typeof EMOTIONS)[number];

export interface Persona {
  id: string;
  name: string;
  /** Как говорить «как в коде» (промпт persona.<id>); в промпты идёт действующая версия — persona().voice. */
  voice: string;
  saved: string[];
  undone: string;
  clarify: string;
  failed: string;
  /** Разговор или ответ на вопрос не получился (модель не ответила). Не «попробую ещё раз»: такие сообщения сама не повторяет
   *  (pipeline.ts CHAT_FAILED, retryFailed) — честно просит спросить снова (ревью пачки 7, 04.12.2026). */
  chatFailed: string;
  /** «Повторить» нажата, пока это сообщение уже разбирается (фоновый повтор или первое нажатие): полный ответ придёт
   *  отдельно — уведомлением «Разобрала «…»» или на первое нажатие (pipeline.ts retry). Без «записала»: итог ещё не сказан
   *  (решение 69, 05.12.2026). */
  busy: string;
  /** Вопрос под вечерним итогом, перед оценкой дня (звёзды в виджете, числа в Telegram). */
  rate: string;
  /** Первая строка облачка «Завтра» (report.ts, tomorrowText). */
  tomorrow: string;
  /** Группа привычек закрыта этой отметкой, сделаны все привычки дня (groupletter.ts groupClosedLine; раз в день на группу,
   *  дописывается к ответу на отметку). title — уже экранировано; streak — серия группы с сегодняшним днём (0 — серия выключена):
   *  от 2 — «13-й день подряд». Без похвалы через силу и без слов о потерянной серии. */
  groupDone: (title: string, done: number, total: number, streak: number) => string;
  /** То же, но группа засчитана по порогу («достаточно N»), а сделаны не все. */
  groupCounted: (title: string, done: number, total: number) => string;
}

/** «„Утро“: 4 из 4» — начало реплики о закрытой группе, общее для характеров. */
const groupHead = (title: string, done: number, total: number) => `„${title}“: ${done} из ${total}`;

/** Текст «как в коде» промпта id (prompts.ts). */
const def = (id: string): string => promptSpec(id)!.def;

export const PERSONAS: Record<string, Persona> = {
  strict: {
    id: "strict",
    name: "Строгая, но заботливая",
    voice: def("persona.strict"),
    saved: ["Записала.", "Внесла.", "Готово, записано."],
    undone: "Убрала, как будто и не было.",
    clarify: "Уточните, пожалуйста:",
    failed: "Не получилось записать. Попробую ещё раз чуть позже — сообщение я сохранила.",
    chatFailed: "Не получилось ответить: связь с моделью подвела. Спросите ещё раз чуть позже.",
    busy: "Это сообщение я уже разбираю. Ответ пришлю отдельно.",
    rate: "На сколько оцениваете этот день?",
    tomorrow: "Хозяин, вот ваши планы на завтра.",
    groupDone: (t, d, n, s) => `${groupHead(t, d, n)}, всё сделано.${s >= 2 ? ` ${s}-й день подряд.` : ""}`,
    groupCounted: (t, d, n) => `${groupHead(t, d, n)}, группа засчитана.`,
  },
  kind: {
    id: "kind",
    name: "Добрая",
    voice: def("persona.kind"),
    saved: ["Записала! 🌸", "Всё сохранила.", "Есть, записано."],
    undone: "Хорошо, убрала.",
    clarify: "Подскажи, пожалуйста:",
    failed: "Ой, не вышло записать. Сообщение у меня — попробую ещё раз.",
    chatFailed: "Ой, не получилось ответить — связь подвела. Спроси ещё раз чуть позже?",
    busy: "Уже разбираю это сообщение! Ответ пришлю отдельно 🌸",
    rate: "А на сколько оценишь этот день?",
    tomorrow: "Хозяин, вот что у тебя завтра 🌸",
    groupDone: (t, d, n, s) => `${groupHead(t, d, n)}, всё сделано 🌸${s >= 2 ? ` Уже ${s}-й день подряд.` : ""}`,
    groupCounted: (t, d, n) => `${groupHead(t, d, n)}, группа засчитана 🌸`,
  },
  sassy: {
    id: "sassy",
    name: "Дерзкая",
    voice: def("persona.sassy"),
    saved: ["Записала. Не благодари.", "Внесла, так уж и быть.", "Есть. Куда бы ты без меня."],
    undone: "Ладно, стёрла. Передумывать — твоё любимое.",
    clarify: "Так, а поконкретнее?",
    failed: "Сервис капризничает. Сообщение не потеряла, дожму позже.",
    chatFailed: "Сервис капризничает, ответ не сложился. Спроси ещё раз попозже.",
    busy: "Да разбираю уже. Ответ пришлю отдельно, не торопи.",
    rate: "Ну и на сколько тянет этот день?",
    tomorrow: "Хозяин, завтра у тебя вот что. Не проспи.",
    groupDone: (t, d, n, s) => `${groupHead(t, d, n)}, всё сделано. Так и запишу.${s >= 2 ? ` ${s}-й день подряд, между прочим.` : ""}`,
    groupCounted: (t, d, n) => `${groupHead(t, d, n)}, группа засчитана. Так и запишу.`,
  },
  chill: {
    id: "chill",
    name: "Расслабленная",
    voice: def("persona.chill"),
    saved: ["Записала, норм.", "Ага, есть.", "Сохранила."],
    undone: "Окей, убрала.",
    clarify: "Слушай, уточни:",
    failed: "Чё-то не записалось. Сообщение у меня, попробую ещё.",
    chatFailed: "Чё-то не ответилось. Спроси ещё разок попозже.",
    busy: "Уже разбираю, ответ кину отдельно.",
    rate: "На сколько оценишь этот день?",
    tomorrow: "Хозяин, глянь, что завтра:",
    groupDone: (t, d, n, s) => `${groupHead(t, d, n)}, всё сделано, норм.${s >= 2 ? ` ${s}-й день подряд.` : ""}`,
    groupCounted: (t, d, n) => `${groupHead(t, d, n)}, группа засчитана, норм.`,
  },
};

/** Кто она — одна на все характеры (характер меняет только манеру речи). Дописывается к голосу в каждом промпте (persona()).
 * 17.11.2026: без карточки на «какого цвета у тебя глаза» отвечала «у меня нет глаз, я горничная из дневника».
 * 20.11.2026, «Перекрасить Рину»: цвет волос и глаз — из настройки хозяина (look.ts); без неё — свои цвета, текст как был (RINA).
 * 27.11.2026: текст — промпт persona.rina ({{hair}}, {{eyes}}), правится в админке. */
export const rina = (look?: MaidLook): string => prompt("persona.rina", lookNames(look));
/** Карточка «как в коде» со своими цветами (тёмно-красные волосы, фиолетовые глаза). */
export const RINA = fill(def("persona.rina"), lookNames());

/** Общие правила для всех характеров — дописываются к голосу в каждом промпте (persona()).
 * Интимное: модель без прямого указания перестраховывалась — вырезала из записи и читала нотации («больше не говорите»).
 * Политика: горничная её не обсуждает (решение владельца 14.11.2026).
 * 27.11.2026: текст «как в коде» промпта persona.house_rules; в голос идёт действующая версия. */
export const HOUSE_RULES = def("persona.house_rules");

/** Характер по id и внешность хозяйской настройки (обычно сам пользователь: persona(u.persona, u)); без неё — свои цвета.
 *  20.11.2026, «О вас»: обращение (you.ts) — строкой в голос и в готовую фразу «Хозяин, вот ваши планы на завтра». */
export const persona = (id: string | undefined, who?: MaidLook & { address?: string; name?: string }): Persona => {
  const p = PERSONAS[id ?? ""] ?? PERSONAS.strict;
  const rule = addressRule(who);
  const voice = prompt(`persona.${Object.hasOwn(PERSONAS, p.id ?? "") ? p.id : "strict"}`);
  return { ...p, voice: `${voice} ${rina(who)} ${prompt("persona.house_rules")}${rule ? ` ${rule}` : ""}`, tomorrow: callAs(p.tomorrow, who) };
};

export function pick<T>(list: T[], seed: number): T {
  return list[Math.abs(seed) % list.length];
}
