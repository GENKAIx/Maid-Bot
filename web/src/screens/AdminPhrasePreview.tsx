import { useEffect, useMemo, useState } from "react";
import { Icon } from "../icons";
import type { PreviewPlay } from "../showcase";
import { usePreviewPass, WidgetFrame } from "./AdminWidgetPreview";

type Speech = Extract<PreviewPlay, { kind: "say" }>;

/** Один и тот же виджет на весь список. Смена выделенной строки и повтор играют сразу,
 *  при наборе ждём паузы. Ответ автосохранения не должен запускать печать заново. */
export function PhrasePreview({ speech, index, group, run, replay }: {
  speech: Speech; index: number; group: string; run: number; replay: () => void;
}) {
  const [attempt, retry] = useState(0);
  const { text, own, mood, emotion, label, ack } = speech;
  const order = useMemo(() => ({
    n: run, group, index, play: { kind: "say" as const, text, own, mood, emotion, label, ack, pin: true },
  }), [run, group, index, text, own, mood, emotion, label, ack]);
  const [shown, show] = useState(order);
  useEffect(() => {
    if (shown === order) return;
    if (shown.n !== run || shown.group !== group || shown.index !== index || !text.trim()) return show(order);
    const timer = setTimeout(() => show(order), 320);
    return () => clearTimeout(timer);
  }, [order, shown, run, group, index, text]);
  return (
    <aside className="adm-re-preview" id="adm-re-preview" aria-label="Предпросмотр фразы">
      <div className="adm-re-preview-head">
        <b>Виджет <span className="adm-muted">· Фраза {index + 1}</span></b>
        <button type="button" className="adm-btn small" disabled={!text.trim()} onClick={replay}>
          <Icon name="repeat" size={15} /> Повторить
        </button>
      </div>
      <PhraseStage key={attempt} order={shown} onRetry={() => retry(attempt + 1)} />
    </aside>
  );
}

function PhraseStage({ order, onRetry }: { order: { n: number; play: Speech }; onRetry: () => void }) {
  const pass = usePreviewPass();
  const [started, setStarted] = useState(false);
  const [timeout, setTimeoutReached] = useState(false);
  const active = !!order.play.text.trim();
  const failed = timeout || (pass !== "" && pass !== "ok");
  useEffect(() => {
    if (!active || started) return;
    const timer = setTimeout(() => setTimeoutReached(true), 15000);
    return () => clearTimeout(timer);
  }, [active, started]);
  const tall = !!order.play.ack || order.play.text.length > 120 || order.play.text.includes("\n");
  return (
    <div className={`adm-re-stage${tall ? " tall" : ""}`}>
      {failed ? <button type="button" className="adm-btn small" onClick={onRetry}>Не удалось загрузить. Попробовать снова</button> : (
        <>
          {(!active || !started) && <span className="adm-muted adm-small" role="status">{active ? "Загружаю виджет…" : "Введите фразу"}</span>}
          {pass === "ok" && (
            <div className="adm-re-stage-inner" style={{ visibility: started && active ? "visible" : "hidden" }}>
              <WidgetFrame phrase title="Фраза Рины в облачке" order={active ? order : null} active={active} slow={false} sound={false} onStarted={() => setStarted(true)} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
