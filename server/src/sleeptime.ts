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

/** Ночь на шкале от 18:00 накануне: [отбой, подъём] или null, если времени нет. hours — часы сна (из записи или показателя).
 *  Подъём после 18:00 дня записи (дневной сон 17:00–20:30) — за 24, не обрезается: сайт и виджет продолжают такую полосу с левого края строки
 *  (08.12.2026; раньше конец обрезался на 18:00, и полоса выходила на час без подписи). */
export function nightSpan(d: SleepTime): [number, number] | null {
  if (d.bed !== undefined && d.wake !== undefined) {
    const a = off(d.bed);
    return [a, a + (((d.wake - d.bed + 24) % 24) || 24)];
  }
  if (!d.hours) return null;
  if (d.bed !== undefined) return [off(d.bed), off(d.bed) + d.hours];
  if (d.wake !== undefined) return [Math.max(0, off(d.wake) - d.hours), off(d.wake) || 24];
  return null;
}

// --- Несколько отрезков сна за день (07.12.2026, каталог 08 «Сон: отрезки») ---
// Отрезок — одна запись «сон» дневника (ночной сон, дневной сон — отдельными записями; у каждой своё время или свои часы).
// Сон за сутки — сумма отрезков. Часы отрезка: из времени («лёг в 1, встал в 9», «с 14 до 16»), из текста («поспал 2 часа»)
// или из показателя sleep_hours того же сообщения. Новой таблицы нет: прежние записи читаются так же, без переноса.

/** Часы сна, названные словами: «спал 7 часов», «поспал днём 2 ч», «вздремнул 1,5 часа». */
export function sleepHoursOf(text: string): number | undefined {
  const t = text.toLowerCase().replace(/ё/g, "е");
  const m = t.match(/(?:спал\S*|сон|поспал\S*|вздремнул\S*|дремал\S*)\D{0,12}?(\d{1,2}(?:[.,]\d+)?)\s*(?:ч|час)/);
  const v = m ? Number(m[1].replace(",", ".")) : NaN;
  return v > 0 && v <= 24 ? v : undefined;
}

export interface SleepSeg {
  /** Запись дневника (раздел «сон»); null — часы есть только показателем (sleep_hours без записи). */
  id: number | null;
  /** Строка sleep_hours, если отрезок — только показатель (id null): по ней его правят и убирают. */
  metric?: number;
  /** Другие записи, склеенные в этот отрезок («лёг в 2» и отдельно «встал в 10»): правка и перенос берут и их. */
  also?: number[];
  message_id: number | null;
  text: string;
  bed?: number;
  wake?: number;
  /** Часы отрезка (0 — неизвестно). */
  hours: number;
  /** Место на шкале 0..24 от 18:00 накануне (nightSpan), если время известно. */
  a?: number;
  b?: number;
}
export interface SleepDay { day: string; hours: number; segs: SleepSeg[] }

type DiaryLike = { id: number; day_key: string; section: string; text: string; message_id: number | null };
type MetricLike = { id: number; day_key: string; key: string; value: number; message_id: number | null };
const r2 = (v: number) => Math.round(v * 100) / 100;
const lenOf = (bed: number, wake: number) => ((wake - bed + 24) % 24) || 24;

/** Отрезки сна одного дня: записи «сон» (по порядку записи) и показатели sleep_hours этого дня.
 *  - «лёг в 2» и отдельно «встал в 10» (старые записи одной ночи двумя сообщениями) — один отрезок;
 *  - показатель с тем же сообщением, что у записи, — часы этой записи (не второй отрезок);
 *  - показатель без своей записи — отрезок «только часы»; без сообщения (ручной, перенос из Excel) — только если часов больше нет;
 *  - отрезок «только часы», равный другому отрезку дня, и пересекающиеся по времени — один и тот же сон, не складываются. */
export function daySleep(day: string, diary: DiaryLike[], metrics: MetricLike[]): SleepDay {
  let segs: SleepSeg[] = diary.filter((r) => r.section === "sleep" && r.day_key === day).map((r) => {
    const p = parseSleep(r.text);
    const hours = p.bed !== undefined && p.wake !== undefined ? lenOf(p.bed, p.wake) : sleepHoursOf(r.text) ?? 0;
    return { id: r.id, message_id: r.message_id, text: r.text, ...(p.bed !== undefined ? { bed: p.bed } : {}), ...(p.wake !== undefined ? { wake: p.wake } : {}), hours };
  });
  // Одинокий отбой + одинокий подъём — одна ночь.
  const lone = (s: SleepSeg, k: "bed" | "wake") => s[k] !== undefined && s[k === "bed" ? "wake" : "bed"] === undefined && !s.hours;
  for (;;) {
    const b = segs.find((s) => lone(s, "bed")), w = segs.find((s) => lone(s, "wake"));
    if (!b || !w) break;
    b.wake = w.wake;
    b.hours = lenOf(b.bed!, b.wake!);
    b.text = `${b.text}. ${w.text}`;
    b.also = [...(b.also ?? []), w.id!];
    segs = segs.filter((s) => s !== w);
  }
  const ms = metrics.filter((m) => m.key === "sleep_hours" && m.day_key === day && m.value > 0);
  const used = new Set<number>();
  for (const m of ms) {
    if (m.message_id == null) continue;
    const own = segs.find((s) => s.message_id === m.message_id);
    if (own) { used.add(m.id); if (!own.hours) own.hours = m.value; continue; }
    if (segs.some((s) => s.id === null && s.message_id === m.message_id)) { used.add(m.id); continue; }
    segs.push({ id: null, metric: m.id, message_id: m.message_id, text: "", hours: m.value });
    used.add(m.id);
  }
  const loose = ms.filter((m) => !used.has(m.id) && m.message_id == null);
  if (loose.length && !segs.some((s) => s.hours)) {
    const v = loose.at(-1)!.value;
    const free = segs.find((s) => !s.hours);
    if (free) free.hours = v;
    else segs.push({ id: null, metric: loose.at(-1)!.id, message_id: null, text: "", hours: v });
  }
  // Отбой или подъём без часов и рядом часы без времени («спал 7 ч» и «лёг в 1:00» разными записями) — одна ночь.
  for (;;) {
    const half = segs.find((s) => (s.bed === undefined) !== (s.wake === undefined) && !s.hours);
    const bare = segs.find((s) => s.bed === undefined && s.wake === undefined && s.hours > 0);
    if (!half || !bare) break;
    half.hours = bare.hours;
    if (bare.id !== null) { half.text = `${half.text}. ${bare.text}`; half.also = [...(half.also ?? []), bare.id]; }
    else if (bare.metric) half.metric = bare.metric;
    segs = segs.filter((s) => s !== bare);
  }
  for (const s of segs) {
    s.hours = r2(s.hours);
    const sp = s.hours || (s.bed !== undefined && s.wake !== undefined) ? nightSpan({ bed: s.bed, wake: s.wake, hours: s.hours }) : null;
    if (sp) { s.a = r2(sp[0]); s.b = r2(sp[1]); }
  }
  // Пересекающиеся по времени — один сон (объединение), «только часы», равные другому отрезку, — повтор того же сна.
  const timed = segs.filter((s) => s.a !== undefined).sort((x, y) => x.a! - y.a!);
  const keep: SleepSeg[] = [];
  for (const s of timed) {
    const prev = keep.at(-1);
    if (prev && s.a! < prev.b!) {
      if (s.id !== null) prev.also = [...(prev.also ?? []), s.id, ...(s.also ?? [])];
      prev.b = Math.max(prev.b!, s.b!);
      prev.hours = r2(prev.b! - prev.a!);
      prev.wake = (prev.b! + NIGHT_START) % 24;
      continue;
    }
    keep.push(s);
  }
  const rest = segs.filter((s) => s.a === undefined && !(s.hours && keep.some((k) => Math.abs(k.hours - s.hours) <= 0.25)));
  const out = [...keep, ...rest.filter((s) => s.hours || s.id !== null)];
  return { day, hours: r2(out.reduce((t, s) => t + s.hours, 0)), segs: out };
}

/** Сон по дням (только дни, где он есть): записи и показатели за период. */
export function sleepDays(diary: DiaryLike[], metrics: MetricLike[]): SleepDay[] {
  const days = new Set<string>();
  for (const r of diary) if (r.section === "sleep") days.add(r.day_key);
  for (const m of metrics) if (m.key === "sleep_hours" && m.value > 0) days.add(m.day_key);
  return [...days].sort().map((d) => daySleep(d, diary, metrics)).filter((d) => d.segs.length);
}
