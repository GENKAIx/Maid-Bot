// Настройки виджета на сайте (screens/Widget.tsx) и программа на ПК другой версии. Сайт отдаёт сервер, и он обновляется раньше
// программы: прежняя программа может не знать нового значения и считать значением по умолчанию другое.
import type { WidgetPrefs } from "./screens/Widget";

/** «Погода в шапке» у программы 0.1.103 и раньше: значение по умолчанию — «До полудня», и сайту она его не присылает, пока его
 *  не выбрали. Программа новее присылает значение всегда (desktop/src/main.js widgetPrefs), по умолчанию — «Нет». */
export const CHIP_BEFORE = "noon";

/** Что с «Погодой в шапке» на самом деле в виджете — по ответу программы. */
export function shownChip(answer: WidgetPrefs | null | undefined): NonNullable<WidgetPrefs["weatherChip"]> {
  return answer?.weatherChip ?? CHIP_BEFORE;
}

/** Какие из отправленных настроек программа не приняла: в её ответе их нет или значение другое. Проверка значений в программе
 *  (main.js WIDGET_PREFS) незнакомое молча выбрасывает и отвечает как обычно — без этой сверки сайт показывал бы выбор, которого
 *  в виджете нет. */
export function refusedPrefs(patch: WidgetPrefs, answer: WidgetPrefs): string[] {
  const got = answer as Record<string, unknown>;
  return Object.entries(patch).filter(([k, v]) => {
    if (k !== "sections") return JSON.stringify(got[k]) !== JSON.stringify(v);
    const sections = (got.sections ?? {}) as Record<string, unknown>;
    return Object.entries(v as Record<string, boolean>).some(([name, on]) => sections[name] !== on);
  }).map(([k]) => k);
}
