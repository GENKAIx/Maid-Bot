import { Component, type ErrorInfo, type ReactNode } from "react";
import { navigate } from "./router";

// Страховка экрана (ревью Д-14): экран упал при отрисовке — вместо чёрного окна плашка «Этот экран не открылся» с «Повторить»
// и «На Сегодня»; меню, шапка и строка ввода остаются (App.tsx оборачивает только .content). Переход на другой адрес сбрасывает
// сбой (resetKey — путь): следующий экран рисуется заново. Правила — docs/ДИЗАЙН.md 4.6, «Экран упал».

/** Сбросить ли сбой: адрес сменился. */
export const guardReset = (failed: boolean, prevKey: string, key: string): boolean => failed && prevKey !== key;

/** Плашка упавшего экрана. */
export function ScreenFailed({ onRetry, onHome }: { onRetry: () => void; onHome: () => void }) {
  return (
    <div className="screen-failed" role="alert">
      <p className="screen-failed-title">Этот экран не открылся</p>
      <p className="screen-failed-text">Остальные разделы работают. Можно попробовать ещё раз или перейти на «Сегодня».</p>
      <div className="screen-failed-actions">
        <button type="button" className="primary" onClick={onRetry}>Повторить</button>
        <button type="button" onClick={onHome}>На Сегодня</button>
      </div>
    </div>
  );
}

export class ScreenGuard extends Component<{ resetKey: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Только в консоль браузера (для разработки): на сервер сбои сайта не уходят.
    console.error("[экран] не открылся:", error, info.componentStack);
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (guardReset(this.state.failed, prev.resetKey, this.props.resetKey)) this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <ScreenFailed
        onRetry={() => this.setState({ failed: false })}
        onHome={() => { this.setState({ failed: false }); navigate("/"); }}
      />
    );
  }
}
