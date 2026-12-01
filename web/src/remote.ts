import { useEffect, useRef } from "react";

// Экран с формой (Настройки, Персонализация) перечитывает данные, когда их поменяли где-то ещё (версия данных — sync.ts, App.tsx
// version), но не мешает вводу: пока курсор в поле, ждём, пока с него уйдут (уход с поля сохраняет — даём сохранению
// REMOTE_AFTER_BLUR_MS), и только потом перечитываем. Первый показ экран грузит сам — хук его пропускает.

export const REMOTE_AFTER_BLUR_MS = 1000;

/** В поле ввода сейчас курсор (вводят текст или выбирают в списке)? */
export function typing(doc: Pick<Document, "activeElement"> = document): boolean {
  const el = doc.activeElement as (Element & { isContentEditable?: boolean }) | null;
  return Boolean(el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable));
}

/** version сменилась (правили где-то ещё) — reload: сразу или после ухода с поля. */
export function useRemoteReload(version: number | undefined, reload: () => void) {
  const first = useRef(true);
  const fn = useRef(reload);
  fn.current = reload;
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!typing()) return void fn.current();
    let t = 0;
    const off = () => {
      document.removeEventListener("focusout", wait, true);
      clearTimeout(t);
    };
    function wait() {
      clearTimeout(t);
      t = window.setTimeout(() => {
        if (typing()) return; // перешли в соседнее поле — ждём ухода и с него
        off();
        fn.current();
      }, REMOTE_AFTER_BLUR_MS);
    }
    document.addEventListener("focusout", wait, true);
    return off;
  }, [version]);
}
