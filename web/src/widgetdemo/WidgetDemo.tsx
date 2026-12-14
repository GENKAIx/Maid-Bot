// Живая копия виджета для экрана «Возможности» (вариант В, 07.12.2026): проигрывает пример возможности на копии настоящего
// виджета — печать фразы, ответ Рины, списки, левая панель, меню правой кнопки, курсор, искры и опыт.
// Вид — как у программы (desktop/renderer) и копии «Настройки → Виджет»: те же классы .wv-* из web/src/styles.css,
// добавленное — demo.css. Сценарии — demos.ts, шаги — engine.ts (без DOM, проверяются тестом), отрисовка — DemoView.tsx.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import alarm from "./alarm.png";
import "./demo.css";
import { DemoView, STAGE } from "./DemoView";
import { applyStep, finalState, play, script, type DemoState } from "./engine";
import { fitScale } from "./look";

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** demo — ключ сценария (demos.ts) или null для спокойного вида; смена demo или runKey запускает пример заново.
 *  При prefers-reduced-motion сразу показывается итог. hold — «держать итог»: пример не играет, копия стоит на итоге
 *  (карточка витрины, которая сейчас не играющая; hold включили на ходу — таймеры снимаются).
 *  onState: idle — спокойный вид, playing — идёт, done — доиграл или стоит на итоге. */
export function WidgetDemo({ demo, runKey, hold = false, onState }: { demo: string | null; runKey: number; hold?: boolean; onState?: (s: "idle" | "playing" | "done") => void }) {
  const [s, setS] = useState<DemoState>(() => script(null).start);
  const [solo, setSolo] = useState(false);
  const [still, setStill] = useState(reduced);
  const desk = useRef<HTMLDivElement>(null), win = useRef<HTMLDivElement>(null);
  const tell = useRef(onState);
  tell.current = onState;

  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia("(prefers-reduced-motion: reduce)"), on = () => setStill(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);

  // Пример: сбросить прежний (его таймеры снимаются) и сыграть новый. После размонтирования ни один шаг не сработает.
  useEffect(() => {
    const sc = script(demo);
    if (!demo || !sc.steps.length) { setS(sc.start); tell.current?.("idle"); return; }
    if (still || hold) { setS(finalState(demo)); tell.current?.("done"); return; }
    setS(sc.start);
    tell.current?.("playing");
    return play(sc, (step) => setS((prev) => applyStep(prev, step)), () => tell.current?.("done"));
  }, [demo, runKey, still, hold]);

  // Масштаб: сцена целиком вписывается в ширину места и, пока не мельче MIN_SCALE, в высоту окна. Места меньше, чем на широкую
  // сцену при MIN_SCALE, — узкий вид: одна панель, левая выезжает поверх неё и за край не вылезает.
  useLayoutEffect(() => {
    const fit = () => {
      const d = desk.current, w = win.current;
      if (!d || !w || !d.clientWidth) return;
      const cw = d.clientWidth, { narrow, scale: sc } = fitScale(cw, innerHeight, STAGE);
      setSolo(narrow);
      const { w: W, h: H } = narrow ? STAGE.solo : STAGE.wide;
      w.style.height = `${H}px`;
      w.style.transform = `scale(${sc})`;
      w.style.left = `${Math.max(0, (cw - W * sc) / 2)}px`;
      d.style.height = `${Math.round(H * sc)}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    if (desk.current) ro.observe(desk.current);
    addEventListener("resize", fit);
    return () => { ro.disconnect(); removeEventListener("resize", fit); };
  }, []);

  return (
    <div className="wv-desk wd" ref={desk} role="img" aria-label="Пример на копии виджета">
      <DemoView s={s} solo={solo} still={still || hold} alarm={alarm} winRef={win} />
    </div>
  );
}
