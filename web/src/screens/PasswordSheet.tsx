import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { post } from "../api";
import { currentSubscription } from "../push";
import { blankPassword, passwordProblem, passwordReady, PASSWORD_MAX, type PasswordForm } from "../password";

// «Сменить пароль» (ревью Б-09, 04.12.2026) в «Настройках → Вход и устройства»: лист справа (на телефоне — снизу), как окно
// «Изменить привычку» (решение 61). Старый пароль, новый и ещё раз новый; POST /api/password. Удачно — остальные входы и
// push-подписки других браузеров закрыты, этот вход и подписка этого браузера остаются; неверный старый — 403 (не 401: на 401 сайт выходит), лист остаётся с введённым и причиной.

export function PasswordSheet({ onDone, onClose }: { onDone: (closed: number) => void; onClose: () => void }) {
  const [f, setF] = useState<PasswordForm>(blankPassword());
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState("");
  const box = useRef<HTMLElement>(null);
  const set = (patch: Partial<PasswordForm>) => { setF((x) => ({ ...x, ...patch })); setFail(""); };
  const problem = passwordProblem(f);
  const ready = passwordReady(f);

  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLInputElement>("input")?.focus();
    return () => was?.focus?.();
  }, []);
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); if (!busy) onClose(); return; }
    if (e.key !== "Tab" || !box.current) return;
    const all = [...box.current.querySelectorAll<HTMLElement>("input, button:not([disabled])")];
    if (!all.length) return;
    const [first, last] = [all[0], all[all.length - 1]];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  async function save() {
    if (!ready || busy) return;
    setBusy(true);
    setFail("");
    try {
      // Push-подписка этого браузера остаётся, остальные сервер убирает (браузер постороннего больше ничего не получит).
      const endpoint = (await currentSubscription().catch(() => null))?.endpoint;
      const r = await post<{ closed: number }>("/api/password", { old: f.old, password: f.next, ...(endpoint ? { endpoint } : {}) });
      onDone(r.closed ?? 0);
    } catch (e) {
      // Не сменили — так и говорим, лист остаётся с введённым.
      setFail(`Пароль не изменён: ${(e as Error).message}`);
      setBusy(false);
    }
  }

  return (
    <div className="sheet-scrim" onClick={() => !busy && onClose()}>
      <aside ref={box} className="sheet he" role="dialog" aria-modal="true" aria-labelledby="pw-t" onKeyDown={keys} onClick={(e) => e.stopPropagation()}>
        <h4 id="pw-t">Сменить пароль</h4>
        <p className="sheet-text">Пароль для сайта и программы на ПК. Остальные входы закроются: на других устройствах и в виджете на айфоне
          придётся войти заново. Здесь вход останется, записи тоже.</p>
        <form className="he-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <label className="he-field">
            <span className="he-l">Старый пароль</span>
            <input type="password" value={f.old} maxLength={PASSWORD_MAX} autoComplete="current-password" onChange={(e) => set({ old: e.target.value })} />
          </label>
          <label className="he-field">
            <span className="he-l">Новый пароль</span>
            <input type="password" value={f.next} maxLength={PASSWORD_MAX} autoComplete="new-password" onChange={(e) => set({ next: e.target.value })} />
          </label>
          <label className="he-field">
            <span className="he-l">Новый пароль ещё раз</span>
            <input type="password" value={f.again} maxLength={PASSWORD_MAX} autoComplete="new-password" onChange={(e) => set({ again: e.target.value })} />
          </label>
          {(problem || fail) && <p className={`he-msg small ${fail ? "bad" : ""}`} role={fail ? "alert" : "status"}>{fail || problem}</p>}
          <p className="he-msg small">Забыли старый? Напишите горничной в Telegram /password, и она пришлёт новый пароль.</p>
          <div className="sheet-acts">
            <button type="button" className="sheet-no" disabled={busy} onClick={onClose}>Не надо</button>
            <button type="submit" className="primary" disabled={busy || !ready}>{busy ? "…" : "Сменить пароль"}</button>
          </div>
        </form>
      </aside>
    </div>
  );
}
