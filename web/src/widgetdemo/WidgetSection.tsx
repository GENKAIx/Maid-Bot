import { type ReactNode, useEffect, useRef, useState } from "react";

type Kind = "habits" | "tasks";
type Count = { done: number; total: number };

// Смена состава и показ готового состояния не равны выполнению последнего дела.
export function collapseDelay(kind: Kind, before: Count, now: Count, afterGroup: boolean) {
  if (!now.total || before.total !== now.total || before.done >= now.done || now.done !== now.total) return null;
  return kind === "tasks" ? 1170 : afterGroup ? 1320 : 880;
}

/** В настройках заголовок можно нажать. В «Возможностях» проигрывается тот же переход без кнопок. */
export function WidgetSection({ kind, done, total, afterGroup = false, interactive, still, bump, children }: Count & {
  kind: Kind; afterGroup?: boolean; interactive?: boolean; still?: boolean; bump?: number;
  children: ReactNode | ((peek: boolean) => ReactNode);
}) {
  const [fold, setFold] = useState<"open" | "manual" | "auto" | "peek">("open");
  const previous = useRef({ done, total });
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const timer = useRef<number>();
  const stop = () => window.clearTimeout(timer.current);
  const full = total > 0 && done === total;
  const folded = still ? full : fold === "manual" || fold === "auto";
  useEffect(() => stop, []);
  useEffect(() => {
    const delay = collapseDelay(kind, previous.current, { done, total }, afterGroup);
    previous.current = { done, total };
    if (!full || still) {
      stop();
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
  const title = <>{kind === "habits" ? "Привычки" : "Задачи"} · <span key={bump} className={bump ? "wd-bump" : undefined}>{done}/{total}</span></>;
  return <>
    <h4 className="wv-section-head" data-full={full || undefined} data-folded={folded}>
      {interactive ? <button type="button" ref={toggle} aria-expanded={!folded} onClick={() => {
        stop();
        // Как на ПК, повторное открытие готового раздела показывает и скрытые отметки.
        setFold(folded ? (full ? "peek" : "open") : "manual");
      }}>{title}</button> : title}
    </h4>
    <div className="wv-section-body" ref={panel} aria-hidden={folded} onClickCapture={stop}>
      <div>{typeof children === "function" ? children(full && fold === "peek") : children}</div>
    </div>
  </>;
}
