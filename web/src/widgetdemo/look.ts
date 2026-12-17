// Как выглядит настоящий виджет (desktop/renderer/widget.js и style.css) — общее для двух копий виджета на сайте:
// «Настройки → Виджет» (screens/Widget.tsx, WidgetPreview) и «Возможности» (widgetdemo/WidgetDemo.tsx). Числа сверяет
// web/test/widget-settings.test.ts. Цвет: [акцент, цвет галочек]; горничная: ширина в px; текст: zoom списков.
export const WIDGET_ACCENT: Record<"violet" | "blue" | "green" | "pink" | "amber", [string, string]> = { violet: ["#b79cff", "#4fd09a"], blue: ["#8ab8ff", "#5ec8f0"], green: ["#7fd9a8", "#4fd09a"], pink: ["#ff9cc8", "#ff7eb3"], amber: ["#ffc46b", "#f2b84b"] };
export const MAID_W = { s: 160, m: 196, l: 236 };
export const TEXT_ZOOM = { s: 0.9, m: 1, l: 1.12 };
/** Дневная дремота и первая шутка napJoke из набора программы на ПК. */
export const EX_NAP = { pose: "snooze", wake: "shy", joke: "Я просто прикрыла глаза на пару минут…" };

/** Примеры из набора Рины. В копиях показываем заранее выбранный ответ, чтобы повтор сцены был предсказуемым. */
export function reminderExample(label: "Привычка" | "Задача", item: { t: string; time?: string }, answer: "Хорошо" | "Окей" | "Спасибо", highlight = false) {
  const marker = highlight && label === "Привычка" && item.time ? item.t : undefined;
  const text = label === "Задача" ? `В списке дел есть «${item.t}». Пусть будет под рукой.`
    : marker ? `У вас сегодня ${marker} в ${item.time}. Надеюсь, вы не забыли.`
    : item.time ? `Я на секундочку. В ${item.time} у вас «${item.t}».`
    : `Сегодня в списке есть и «${item.t}».`;
  const reply = answer === "Спасибо" ? { text: "Рада стараться!", pose: "bow" } : null;
  return { label, text, acts: [answer], close: false, reply, marker };
}

// Примеры идут в порядке времени. Цвет каждого плана остаётся с ним при смене ближайшего (clock.js, ARC_COLORS).
export const EX_PLANS = [
  { time: "11:30", title: "Врач", color: "#6fb6ff" },
  { time: "14:30", title: "Созвон", color: "#ffa25c" },
  { time: "16:00", title: "Забрать посылку", color: "#7fe0b0" },
  { time: "19:00", title: "Йога", color: "#ff7fa6" },
  { time: "21:00", title: "Позвонить маме", color: "#ffd45c" },
];

/** В обоих размерах первые два дела идут вместе, следующие остаются по отдельности. */
export const EX_SAME_TIME = [
  { time: "20:00", title: "Созвон с Тимуром", color: "#6fb6ff" },
  { time: "20:00", title: "Отправить макеты", color: "#51dbb1" },
  { time: "21:00", title: "Прогулка с собакой", color: "#ffa25c" },
  { time: "22:30", title: "Читать книгу", color: "#b69cff" },
];

/** Мельче этого широкая сцена копии на «Возможностях» не сжимается: дальше текст 10,5 px нечитаем — включается узкий вид. */
export const MIN_SCALE = 0.8;
/** Сколько высоты окна занято не сценой: шапка сайта, поля, заголовок и подпись карточки, строка ввода сайта. */
export const CHROME = 270;
/** Масштаб копии: сцена целиком вписывается в ширину места cw и, пока не мельче MIN_SCALE, в высоту окна innerH. Места меньше,
 *  чем на широкую сцену при MIN_SCALE, — узкий вид. Узкая сцена по ширине предела не имеет: место уже её ширины × 0,8 даёт
 *  масштаб мельче 0,8 (экран уже 360 px). */
export function fitScale(cw: number, innerH: number, stage: { wide: { w: number; h: number }; solo: { w: number; h: number } }): { narrow: boolean; scale: number } {
  const narrow = cw < stage.wide.w * MIN_SCALE;
  const { w, h } = narrow ? stage.solo : stage.wide;
  return { narrow, scale: Math.min(1, cw / w, Math.max(MIN_SCALE, (innerH - CHROME) / h)) };
}

// Как печатает виджет (desktop/renderer/bubble.js, planType/runType): знаков в секунду, паузы после знаков, «бип» на каждую третью букву.
export const TYPE_CPS = { slow: 22, normal: 35, fast: 60 };

/** Когда (мс от начала) появляется каждая буква облачка: старт 120 мс, шаг по скорости, пауза 260 мс после «.!?…» и 120 мс после «,;:». */
export function typeTimes(chars: string[], speed: keyof typeof TYPE_CPS = "normal"): number[] {
  const out: number[] = [];
  let t = 120;
  for (const ch of chars) {
    out.push(t);
    t += 1000 / TYPE_CPS[speed] + (/[.!?…]/.test(ch) ? 260 : /[,;:]/.test(ch) ? 120 : 0);
  }
  return out;
}
