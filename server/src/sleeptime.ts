// Время отбоя и подъёма из записей о сне («лёг в 1:30, встал в 9:00», «спал с 2 до 9») — для «полос ночей» левой панели
// виджета (panel.ts, решение владельца 01.12.2026). Те же правила, что у шкалы сна сайта (web/src/sleep.tsx parseSleep, span):
// там, где сон — в часах от 18:00 накануне до 18:00 дня записи. Время берётся только из записи — не выдумывается.

export interface SleepTime { bed?: number; wake?: number; hours?: number }

const T = String.raw`(\d{1,2})(?:[:.](\d{2}))?`;
const at = (h: string, m?: string) => {
  const v = Number(h) + (m ? Number(m) / 60 : 0);
  return v >= 0 && v <= 24 ? v % 24 : undefined;
};

/** Время отбоя, подъёма и часы сна из текста записи (часы суток 0..24). */
export function parseSleep(text: string): SleepTime {
  const t = text.toLowerCase().replace(/ё/g, "е");
  const out: SleepTime = {};
  const range = t.match(new RegExp(String.raw`(?:^|\s)с\s*${T}\s*(?:ч\S*\s*)?(?:утра|ночи|вечера)?\s*до\s*${T}`)) ?? t.match(new RegExp(String.raw`${T}\s*[–—-]\s*${T}`));
  if (range) {
    out.bed = at(range[1], range[2]);
    out.wake = at(range[3], range[4]);
  }
  const bed = t.match(new RegExp(String.raw`(?:лег\S*|уснул\S*|заснул\S*|отбой|в кровать|спать в)\D{0,14}?${T}`));
  if (bed) out.bed = at(bed[1], bed[2]);
  const wake = t.match(new RegExp(String.raw`(?:проснул\S*|встал\S*|подъем\S*|поднялс\S*)\D{0,14}?${T}`));
  if (wake) out.wake = at(wake[1], wake[2]);
  return out;
}

/** Начало шкалы ночей: 18:00 накануне. */
export const NIGHT_START = 18;
const off = (h: number) => (h - NIGHT_START + 24) % 24;

/** Ночь на шкале 0..24 часа от 18:00: [отбой, подъём] или null, если времени нет. hours — часы сна (из записи или показателя). */
export function nightSpan(d: SleepTime): [number, number] | null {
  if (d.bed !== undefined && d.wake !== undefined) {
    const a = off(d.bed);
    return [a, Math.min(24, a + (((d.wake - d.bed + 24) % 24) || 24))];
  }
  if (!d.hours) return null;
  if (d.bed !== undefined) return [off(d.bed), Math.min(24, off(d.bed) + d.hours)];
  if (d.wake !== undefined) return [Math.max(0, off(d.wake) - d.hours), off(d.wake) || 24];
  return null;
}
