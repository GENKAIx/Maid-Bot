import { type ReactNode, useEffect, useId, useRef, useState } from "react";

type Kind = "plans" | "habits" | "tasks";
type Count = { done: number; total: number };

// Смена состава и показ готового состояния не равны выполнению последнего дела.
export function collapseDelay(kind: Kind, before: Count, now: Count, afterGroup: boolean) {
  if (kind === "plans" || !now.total || before.total !== now.total || before.done >= now.done || now.done !== now.total) return null;
  return kind === "tasks" ? 1170 : afterGroup ? 1320 : 880;
}

/** В настройках заголовок можно нажать. В «Возможностях» проигрывается тот же переход без кнопок. */
export function WidgetSection({ kind, done, total, grouped, afterGroup = false, interactive, still, bump, children }: Count & {
  kind: Kind; grouped?: boolean; afterGroup?: boolean; interactive?: boolean; still?: boolean; bump?: number;
  children: ReactNode | ((peek: boolean) => ReactNode);
}) {
  const [fold, setFold] = useState<"open" | "manual" | "auto">("open");
  // После просмотра скрытых отметок оставляем строки на месте, пока раздел закрывается.
  const [peek, setPeek] = useState(false);
  const previous = useRef({ done, total });
  const panelId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const timer = useRef<number>();
  const stop = () => window.clearTimeout(timer.current);
  const full = total > 0 && done === total;
  const folded = still ? full : fold !== "open";
  useEffect(() => stop, []);
  useEffect(() => {
    const delay = collapseDelay(kind, previous.current, { done, total }, afterGroup);
    previous.current = { done, total };
    if (!full || still) {
      stop();
      setPeek(false);
      setFold((f) => f === "manual" ? f : "open");
      return;
    }
    if (delay === null || fold !== "open") return;
    const close = () => {
      if (panel.current?.contains(document.activeElement)) toggle.current?.focus({ preventScroll: true });
      setFold("auto");
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) close();
    else timer.current = window.setTimeout(close, delay);
  }, [kind, done, total, full, afterGroup, fold, still]);
  useEffect(() => { if (panel.current) panel.current.inert = folded; }, [folded]);
  const count = kind === "tasks" && grouped ? full ? "Всё готово" : `Осталось ${total - done}` : `${done}/${total}`;
  const title = <>
    <svg className="wv-section-chevron" aria-hidden="true" viewBox="0 0 24 24"><path d="m5 9 7 7 7-7" /></svg>
    {kind === "plans" ? "Планы" : kind === "habits" ? "Привычки" : "Задачи"}
    {kind !== "plans" && <span key={bump} className={bump ? "wd-bump" : undefined}>{count}</span>}
  </>;
  return <>
    <h4 className="wv-section-head" data-still={still || undefined} data-full={full || undefined} data-folded={folded}>
      {interactive ? <button type="button" ref={toggle} aria-expanded={!folded} aria-controls={panelId} onClick={() => {
        stop();
        // Как на ПК, повторное открытие готового раздела показывает и скрытые отметки.
        if (folded) setPeek(full);
        setFold(folded ? "open" : "manual");
      }}>{title}</button> : title}
    </h4>
    <div className="wv-section-body" id={panelId} ref={panel} aria-hidden={folded} onClickCapture={stop}>
      <div>{typeof children === "function" ? children(full && peek) : children}</div>
    </div>
  </>;
}
