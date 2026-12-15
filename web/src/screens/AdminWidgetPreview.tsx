import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { ApiError, post } from "../api";
import { PREVIEW_H, PREVIEW_SLOW, PREVIEW_URL, PREVIEW_W, type PreviewPlay } from "../showcase";
import { AdminLost } from "./AdminSections";

/** Пропуск к файлам виджета (POST /api/admin/preview → cookie): "" — ещё нет, "ok", иначе текст ошибки. */
export function usePreviewPass(): string {
  const [state, setState] = useState("");
  const lost = useContext(AdminLost);
  useEffect(() => {
    let alive = true;
    post<{ until: string }>("/api/admin/preview").then(() => alive && setState("ok")).catch((e) => {
      if (!alive) return;
      if (e instanceof ApiError && e.status === 403) lost();
      else setState((e as Error).message || "не получилось");
    });
    return () => { alive = false; };
  }, [lost]);
  return state;
}

/** Сам iframe: ждёт «готов» от control.js, потом шлёт скорость, звук и что проиграть; перестал быть играющим — «стоп». */
export function WidgetFrame({ title, order, active, slow, sound, interactive, phrase, onKey, onStarted }: {
  title: string; order: { n: number; play: PreviewPlay } | null; active: boolean; slow: boolean; sound: boolean; interactive?: boolean;
  phrase?: boolean; onKey?: (key: string) => void; onStarted?: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const keyTo = useRef(onKey);
  keyTo.current = onKey;
  const startedTo = useRef(onStarted);
  startedTo.current = onStarted;
  const [ready, setReady] = useState(false);
  const send = useCallback((msg: Record<string, unknown>) => frame.current?.contentWindow?.postMessage({ maidPreview: 1, ...msg }, location.origin), []);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.origin !== location.origin || e.data?.maidPreview !== 1) return;
      if (e.data.ev === "ready") setReady(true);
      // Клавиша, нажатая в виджете (фокус в iframe): control.js пересылает Esc, ← и →.
      if (e.data.ev === "key" && typeof e.data.key === "string") keyTo.current?.(e.data.key);
    };
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, []);
  useEffect(() => { if (ready) send({ cmd: "speed", k: slow ? PREVIEW_SLOW : 1 }); }, [ready, slow, send]);
  useEffect(() => { if (ready) send({ cmd: "mute", on: !sound }); }, [ready, sound, send]);
  // play уходит только после ready; ушёл — сообщаем наверх: отсюда считается конец показа.
  useEffect(() => { if (ready && order) { send({ cmd: "play", play: order.play }); startedTo.current?.(); } }, [ready, order, send]);
  const was = useRef(false);
  useEffect(() => {
    if (ready && was.current && !active) send({ cmd: "stop" });
    was.current = active;
  }, [ready, active, send]);
  return <iframe ref={frame} src={phrase ? PREVIEW_URL + "#phrase" : PREVIEW_URL} title={title}
    tabIndex={interactive ? undefined : -1} className={interactive ? "on" : ""} width={PREVIEW_W} height={PREVIEW_H} />;
}
