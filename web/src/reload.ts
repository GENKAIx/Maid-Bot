// Перечитывание экрана без мигания (каталог 01, «Одна запись — много копий»; ДИЗАЙН 4.6, строка «Перечитывание»).
// Экран грузит данные «чего-то» (период «Обзора», день Дневника) и перечитывает их, когда растёт version (запись в строке ввода,
// в виджете ПК, в Telegram — App.tsx onChanged). Крутилка — только пока данных для этого «чего-то» ещё нет: первый показ, другой
// период или день. Перечитали то же самое — прежние данные остаются на экране до ответа и тихо заменяются: карточки не
// пересоздаются, анимация появления (.reveal) не играет заново, выбранный столбик не сбрасывается. До 08.12.2026 Stats, Money и
// Diary обнуляли данные на каждое перечитывание — полная версия программы «промигивала» после записи из виджета.
// Перечитывание того же не удалось — прежние данные остаются, но не молча навсегда: через RELOAD_RETRY_MS запрос повторяется
// один раз (версия к этому времени уже «увидена» опросом sync.ts, и сам он экран больше не перечитает); не вышло и тогда — fail.

export interface LoadSteps<T> {
  /** Другое «что» (или первый показ) — убрать прежние данные: экран покажет крутилку. */
  blank: () => void;
  /** Пришёл ответ на последний запрос. */
  done: (data: T) => void;
  /** Не загрузилось (ответ на последний запрос). */
  fail?: (e: Error) => void;
}

/**
 * Загрузчик экрана: одна штука на экран (useRef(reloader()).current). Вызов — из эффекта с зависимостями «что» + version:
 * key — «что» показывается (период, день). Возвращает отмену для эффекта: ответ на отменённый запрос не применяется.
 */
export const RELOAD_RETRY_MS = 4000;

export function reloader(retryMs = RELOAD_RETRY_MS) {
  let shown: string | null = null;
  return function load<T>(key: string, get: () => Promise<T>, on: LoadSteps<T>): () => void {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const again = key === shown; // перечитываем то, что уже на экране
    if (!again) { shown = key; on.blank(); }
    const ok = (d: T) => { if (alive) on.done(d); };
    const bad = (e: unknown) => { if (alive) on.fail?.(e as Error); };
    get().then(ok, (e) => {
      if (!alive) return;
      if (!again) return bad(e);
      timer = setTimeout(() => { if (alive) get().then(ok, bad); }, retryMs);
    });
    return () => { alive = false; if (timer !== undefined) clearTimeout(timer); };
  };
}
