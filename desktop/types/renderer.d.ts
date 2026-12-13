// Типы для проверки окон программы (desktop/typecheck.cjs, К-02). В окно не грузится — только для TypeScript.
// window.maid — то, что открывает desktop/src/preload.js (contextBridge "maid"). Меняется preload — меняется и это описание:
// desktop/test/typecheck.test.cjs сверяет имена методов и каналов maid.on с preload.js.

type MaidChannel =
  | "grab" | "drag-shift" | "changed" | "tracker" | "quick-open" | "quick-leave" | "thinking" | "reply" | "opacity" | "down" | "down-shown"
  | "beside-hide" | "beside-in" | "prefs" | "tour" | "update" | "updated" | "data" | "sound-test";

interface MaidBridge {
  api(method: string, path: string, body?: any, opts?: { key?: string }): Promise<any>;
  openPay(): Promise<any>;
  settings(): Promise<any>;
  saveSettings(patch: any): Promise<any>;
  login(form: { server?: string; login?: string; password?: string }): Promise<any>;
  switchBack(): Promise<any>;
  trackNow(): Promise<any>;
  trackConsent(answer: "yes" | "no"): Promise<any>;
  idle(): Promise<any>;
  changed(): void;
  openMain(): void;
  openSection(path: string): void;
  openQuick(): void;
  hideQuick(): void;
  quickMaid(name: string): Promise<any>;
  grab(on: boolean): void;
  hover(on: boolean): void;
  alive(drawn?: any, hidden?: any): void;
  thinking(on: boolean): void;
  reply(r: any): void;
  widgetReady(): void;
  focusInput(on: boolean): void;
  regions(list: any): void;
  dragWidget(phase: string): void;
  resetWidget(): void;
  resizeWidget(phase: string, want?: number): void;
  foldState(folded: boolean, miniH?: number, head?: any): void;
  memFlash(x: number, y: number): void;
  memFlashPrep(): void;
  downReady(): void;
  besideHidden(): void;
  installUpdate(): void;
  track(name: string): void;
  crash(e: { name?: string; message?: string; stack?: string }): void;
  look: {
    asset(name: string, keep?: any): Promise<any>;
    get(set: string, name: string): Promise<any>;
    put(set: string, name: string, bytes: any): Promise<any>;
    keep(set: string): Promise<any>;
  };
  on(channel: MaidChannel, fn: (data: any) => void): void;
}

/** Набор Рины по умолчанию (renderer/rina-default.js кладёт его в window). */
declare var RINA_DEFAULT: any;
declare var maid: MaidBridge;

interface Window {
  /** Окно вспышки: щелчок из точки (x, y) — renderer/flash.js. */
  go(x: number, y: number): void;
}

// Послабления DOM. Окна берут элементы через querySelector и e.target — TypeScript видит там Element и EventTarget без
// свойств HTMLElement. Чтобы не обвешивать код приведениями типов, у Element и EventTarget здесь есть то, к чему окна
// на деле обращаются; опечатки в остальных именах проверка по-прежнему ловит.
interface Element {
  dataset: DOMStringMap;
  style: any;
  title: string;
  hidden: boolean;
  value: any;
  onclick: any;
  offsetHeight: number;
  offsetWidth: number;
  offsetTop: number;
  offsetLeft: number;
  focus(options?: FocusOptions): void;
  blur(): void;
}
interface EventTarget {
  closest(selectors: string): any;
  dataset: DOMStringMap;
  value: any;
}
interface Event {
  key?: string;
}
interface Screen {
  /** Есть в Chromium (Electron): верх рабочей области экрана. */
  availTop: number;
  availLeft: number;
}
interface ImageDecoderInit {
  /** Есть в WebCodecs и в Chromium, нет в lib.dom TypeScript 5.9 (look.js decodeFrames). */
  premultiplyAlpha?: PremultiplyAlpha;
}
