// «Планы → Неделя» (screens/WeekGrid.tsx, шкала времени, решение 76): колонки дней равной ширины, длинное название плана
// обрезается многоточием (styles.css .wg-b, .wg-allday), а целиком — в подсказке: время, название и подробности (ревью Д-13).

export function weekHint(e: { time?: string | null; end_time?: string | null; title: string; details?: string | null }): string {
  const when = e.time ? (e.end_time ? `${e.time}–${e.end_time}` : e.time) : "";
  const head = [when, e.title].filter(Boolean).join(" ");
  return e.details ? `${head}\n${e.details}` : head;
}
