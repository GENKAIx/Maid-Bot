// Автосохранение черновика Рины (редактор Рины, web/src/screens/AdminRina.tsx) — без React, чтобы проверять тестом.
// Правка → таймер ~800 мс → PUT { body, rev }. Отправки идут строго по одной: следующая ждёт предыдущую и берёт уже новый rev
// (иначе сервер ответит 409 на свою же правку). 409 — черновик изменили в другом окне: дальше не сохраняем (stuck).
// «Опубликовать» и «Вернуть» идут через exclusive(): пока запрос в пути, правки не принимаются, таймер не шлёт PUT.

export type SaveState = { state: "saved" | "dirty" | "saving" | "error"; err?: string };
/** Ответ PUT: новый rev; ошибка — исключение со status (409 — конфликт). */
export type RinaPut<S> = (body: unknown, rev: number) => Promise<S & { rev: number }>;

export class RinaSaver<B, S = Record<string, never>> {
  body: B;
  rev: number;
  dirty = false;
  stuck = false;
  /** Идёт «Опубликовать» или «Вернуть»: правки не принимаются. */
  locked = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inflight: Promise<boolean> | null = null;

  constructor(body: B, rev: number, private opts: {
    put: RinaPut<S>;
    delay: number;
    onState?: (s: SaveState) => void;
    onSaved?: (r: S & { rev: number }) => void;
    /** Ошибка PUT (status 409 — конфликт; тогда stuck уже стоит). */
    onError?: (e: unknown) => void;
  }) {
    this.body = body;
    this.rev = rev;
  }

  /** Есть что терять при уходе со страницы: правка ещё не ушла или отправка в пути. */
  get pending() {
    return (this.dirty && !this.stuck) || this.inflight !== null;
  }

  /** Правка: false — не принята (конфликт или идёт публикация/возврат). */
  edit(next: B): boolean {
    if (this.stuck || this.locked) return false;
    if (next === this.body) return true;
    this.body = next;
    this.dirty = true;
    this.opts.onState?.({ state: "dirty" });
    this.schedule();
    return true;
  }

  private schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.opts.delay);
  }

  /** Отправить несохранённое сейчас: дождаться отправки в пути, потом PUT с её новым rev. true — всё сохранено. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    while (this.inflight) await this.inflight;
    if (!this.dirty) return true;
    if (this.stuck) return false;
    this.dirty = false;
    this.opts.onState?.({ state: "saving" });
    const run = this.opts.put(this.body, this.rev).then(
      (r) => {
        this.rev = r.rev;
        this.opts.onSaved?.(r);
        this.opts.onState?.({ state: this.dirty ? "dirty" : "saved" });
        return true;
      },
      (e) => {
        this.dirty = true;
        if ((e as { status?: number })?.status === 409) this.stuck = true;
        this.opts.onState?.({ state: "error", err: (e as Error)?.message || "не вышло" });
        this.opts.onError?.(e);
        return false;
      },
    );
    this.inflight = run;
    const ok = await run;
    if (this.inflight === run) this.inflight = null;
    if (ok && this.dirty && !this.locked) this.schedule();
    return ok;
  }

  /**
   * «Опубликовать» / «Вернуть»: правки заперты на всё время запроса. save — сначала сохранить черновик (публикация);
   * без него несохранённое отбрасывается (возврат версии всё равно заменит черновик). op получает текущий rev.
   * Успех — take() с ответом сервера делает вызывающий.
   */
  async exclusive<T>(save: boolean, op: (rev: number) => Promise<T>): Promise<{ ok: T } | { saveFailed: true } | { err: unknown }> {
    this.locked = true;
    try {
      clearTimeout(this.timer);
      if (save) {
        if (!(await this.flush())) return { saveFailed: true };
      } else {
        while (this.inflight) await this.inflight;
        this.dirty = false;
      }
      try {
        return { ok: await op(this.rev) };
      } catch (e) {
        if ((e as { status?: number })?.status === 409) this.stuck = true;
        return { err: e };
      }
    } finally {
      this.locked = false;
    }
  }

  /** Черновик с сервера целиком (после публикации или возврата): местных правок больше нет. */
  take(body: B, rev: number) {
    clearTimeout(this.timer);
    this.dirty = false;
    this.body = body;
    this.rev = rev;
    this.opts.onState?.({ state: "saved" });
  }

  /** Ушли из раздела: таймер не ждём, отправку в пути — ждём, потом шлём остаток с её rev. */
  leave(): Promise<boolean> {
    clearTimeout(this.timer);
    return this.flush();
  }
}
