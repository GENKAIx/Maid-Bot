import type { BarLook } from "../winframe";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { get, post } from "../api";
import { Card, Empty, LoadError, NoteBar, Spinner, useNote } from "../components";
import { navigate } from "../router";
import { refusedPrefs, shownChip } from "../widgetprefs";

// Виджет на рабочем столе: что на панели, горничная, задачи, сроки самонажатия кнопок. С 27.11.2026 — по дизайну v2: группы
// карточками слева, справа (на узком экране — сверху) живая копия «Так это выглядит»: облачко печатает с выбранной скоростью и
// звуком, панель под ним — в выбранном цвете, размере текста, непрозрачности и с включёнными разделами; «Ещё реплику» — другая фраза.
// Настройки живут в программе на ПК
// (desktop/src/preload-app.js → main.js «app:widget-*»), сайт их только показывает и меняет; в браузере и на телефоне раздела нет.

export interface WidgetPrefs {
  show?: boolean; opacity?: number; side?: "left" | "right" | "none"; size?: "s" | "m" | "l";
  sections?: { next?: boolean; habits?: boolean; tasks?: boolean };
  plans?: "list" | "off"; dateLead?: "0" | "1" | "3" | "7"; doneTasks?: "keep" | "hide"; laterTasks?: "hide" | "show";
  proposalWait?: number; clashWait?: number; mute?: boolean; typing?: "sound" | "quiet" | "off"; typeSpeed?: "slow" | "normal" | "fast";
  accent?: Accent; textSize?: "s" | "m" | "l"; taskCount?: number; nextCount?: 1 | 3 | 5; doneHabits?: "dim" | "hide";
  napAfter?: 0 | 5 | 15 | 30 | 60; napNight?: boolean; napRecap?: boolean; napFold?: boolean; popSound?: Pop;
  xpBar?: "always" | "event" | "off"; fx?: "quiet" | "normal" | "festive";
  weatherMorning?: boolean; weatherChip?: "noon" | "day" | "off";
  /** Громкость звуков виджета, % (0…150, по умолчанию 50; 100 — как было до настройки; desktop/renderer/course.js sfxLevel). */
  volume?: number;
}
type Pop = "bubble" | "chime" | "off";
/** Общее программы на ПК (раньше — только в меню значка у часов). */
export interface General { autostart: boolean; canAutostart: boolean; keys: { quick: string; grab: string }; error?: string }
type Accent = "violet" | "blue" | "green" | "pink" | "amber";
interface Bridge {
  widget(): Promise<WidgetPrefs | null>;
  saveWidget(patch: WidgetPrefs): Promise<WidgetPrefs | null>;
  resetWidget(): Promise<void>;
  // В старых версиях программы этого нет — тогда раздела «Программа» на странице нет.
  general?(): Promise<General | null>;
  saveGeneral?(patch: { autostart?: boolean; keys?: Partial<General["keys"]> }): Promise<General | null>;
  // Обновление программы (desktop/src/updates.js); в старых версиях нет — строки «Версия программы» тогда нет.
  update?(): Promise<Upd | null>;
  checkUpdate?(): Promise<Upd | null>;
  installUpdate?(): Promise<Upd | null>;
  onUpdate?(cb: (s: Upd) => void): () => void;
  // Войти в тестовый аккаунт ключом из админки («Тестовые аккаунты», screens/AdminTests.tsx; desktop/src/preload-app.js →
  // main.js settings:enter-test): программа откладывает свой ключ и ставит тестовый. В старых версиях нет — там «Показать ключ».
  enterTest?(token: string): Promise<{ ok: boolean; error?: string } | null>;
  // Окно программы без полосы Windows (web/src/winframe.ts): цвет и высота родных кнопок окна. В прежних версиях нет —
  // там полоса Windows на месте, и сайт выглядит как в браузере.
  titleBar?(look: BarLook): Promise<BarLook | null>;
  // Значок программы слева сверху (App.tsx): показать виджет рядом с главным окном; выключенный — включить.
  widgetBeside?(): Promise<boolean | null>;
  // [Тест] громкости: виджет по очереди играет свои звуки (main.js app:widget-sound-test). В прежних версиях нет — тогда нет и
  // строки «Громкость»: прежняя программа громкость не знает.
  soundTest?(): Promise<{ ok: boolean; reason?: "mute" | "hidden" } | null>;
}
interface Upd { version: string; status: "idle" | "checking" | "latest" | "available" | "downloading" | "ready" | "error" | "dev"; next?: string; percent?: number; error?: string }
/** Подсказка под «Версия программы» по состоянию обновления. */
function updHint(u: Upd): string {
  const v = `Сейчас ${u.version}`;
  switch (u.status) {
    case "checking": return `${v} · проверяем…`;
    case "latest": return `${v} — это последняя версия`;
    case "available": return `${v} · есть новая ${u.next}`;
    case "downloading": return `Скачиваем ${u.next ?? "новую версию"}… ${Math.round(u.percent ?? 0)} %`;
    case "ready": return "Ставим новую версию — программа перезапустится сама";
    case "error": return `${v} · ${u.error ?? "не получилось проверить"}`;
    case "dev": return `${v} · обновляется только установленная программа`;
    default: return v;
  }
}
declare global {
  interface Window { maidDesktop?: Bridge }
}
export const desktop = () => window.maidDesktop;

/** Обновление программы на ПК — первая карточка «Настроек». В браузере и в старых версиях программы её нет. */
export function UpdateCard() {
  const bridge = desktop();
  const [upd, setUpd] = useState<Upd | null>(null);
  useEffect(() => {
    if (!bridge?.update) return;
    void bridge.update().then((u) => {
      setUpd(u);
      if (u && (u.status === "idle" || u.status === "error")) void bridge.checkUpdate?.().catch(() => null);
    }).catch(() => null);
    return bridge.onUpdate?.(setUpd);
  }, [bridge]);
  if (!bridge || !upd) return null;
  const busy = upd.status === "checking" || upd.status === "downloading" || upd.status === "ready";
  return (
    <Card title="Программа на компьютере" className="reveal">
      <div className="row">
        <span className="grow">{updHint(upd)}</span>
        {upd.status === "dev" ? null : upd.status === "available"
          ? <button className="primary" onClick={() => void bridge.installUpdate?.()}>Обновить до {upd.next}</button>
          : <button disabled={busy} onClick={() => void bridge.checkUpdate?.()}>Проверить</button>}
      </div>
    </Card>
  );
}

// Те же значения по умолчанию, что у виджета (desktop/renderer/widget.js, cfg).
const DEFAULTS: Required<WidgetPrefs> = {
  show: true, opacity: 0.92, side: "right", size: "m", sections: { next: true, habits: true, tasks: true },
  plans: "list", dateLead: "1", doneTasks: "keep", laterTasks: "hide", proposalWait: 12, clashWait: 10, mute: false, typing: "sound", typeSpeed: "normal",
  accent: "violet", textSize: "m", taskCount: 100, nextCount: 3, doneHabits: "dim",
  napAfter: 15, napNight: true, napRecap: true, napFold: true, popSound: "bubble", xpBar: "always", fx: "normal",
  weatherMorning: true, weatherChip: "off", volume: 50,
};
const ACCENTS: [Accent, string][] = [["violet", "Сиреневый"], ["blue", "Голубой"], ["green", "Мятный"], ["pink", "Розовый"], ["amber", "Янтарный"]];
const SECTIONS: [keyof NonNullable<WidgetPrefs["sections"]>, string][] = [["next", "Ближайший план"], ["habits", "Привычки"], ["tasks", "Задачи"]];

/** Настройки, как они действуют в виджете: ответ программы поверх значений по умолчанию. */
function fromProgram(w: WidgetPrefs | null | undefined): Required<WidgetPrefs> {
  return { ...DEFAULTS, ...w, sections: { ...DEFAULTS.sections, ...w?.sections }, weatherChip: shownChip(w) };
}

function Segment<T extends string | number>({ value, options, onPick, label }: { value: T; options: [T, string][]; onPick: (v: T) => void; label: string }) {
  return (
    <div className="segment" role="radiogroup" aria-label={label}>
      {options.map(([v, name]) => (
        <button key={String(v)} role="radio" aria-checked={value === v} className={value === v ? "on" : ""} onClick={() => onPick(v)}>{name}</button>
      ))}
    </div>
  );
}

/** Строка настройки, как в Discord: название и пояснение слева, короткий переключатель справа, варианты — под строкой. */
function Setting({ title, hint, side, children }: { title: string; hint?: string; side?: ReactNode; children?: ReactNode }) {
  return (
    <div className="wp-set">
      <div className="wp-set-head"><div className="wp-set-text"><b>{title}</b>{hint && <span>{hint}</span>}</div>{side}</div>
      {children && <div className="wp-set-body">{children}</div>}
    </div>
  );
}
function Toggle({ on, set, label }: { on: boolean; set: (on: boolean) => void; label: string }) {
  return <button role="switch" aria-checked={on} aria-label={label} className={`wp-toggle${on ? " on" : ""}`} onClick={() => set(!on)}><i /></button>;
}

/** Число задач в списке виджета: сохраняется по Enter или уходу с поля; не число от 1 до 500 — возвращается прежнее. */
function TaskCount({ value, onSave }: { value: number; onSave: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Number(text);
    if (Number.isInteger(n) && n >= 1 && n <= 500) { if (n !== value) onSave(n); } else setText(String(value));
  };
  return (
    <input className="wp-num" type="number" min={1} max={500} step={1} inputMode="numeric" value={text} aria-label="Сколько задач видно"
      onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
  );
}

/** Сочетание клавиш Electron («Control+Alt+Space») — по-человечески: «Ctrl + Alt + Пробел». */
const KEY_NAMES: Record<string, string> = { Control: "Ctrl", Super: "Win", Space: "Пробел", Up: "↑", Down: "↓", Left: "←", Right: "→", Delete: "Del", Backspace: "⌫" };
const keyLabel = (k: string) => k.split("+").map((x) => KEY_NAMES[x] ?? x).join(" + ");
/** Нажатие → строка Electron; одни модификаторы — null (ждём основную клавишу). */
function keyOf(e: KeyboardEvent): string | null {
  const c = e.code;
  const main = /^Key[A-Z]$/.test(c) ? c.slice(3) : /^Digit\d$/.test(c) ? c.slice(5) : /^F\d{1,2}$/.test(c) ? c
    : ({ Space: "Space", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", Home: "Home", End: "End", PageUp: "PageUp",
      PageDown: "PageDown", Insert: "Insert", Delete: "Delete", Backspace: "Backspace", Tab: "Tab", Enter: "Enter" } as Record<string, string>)[c];
  if (!main) return null;
  return [e.ctrlKey && "Control", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super", main].filter(Boolean).join("+");
}
/** Кнопка с сочетанием: щёлкнули — ждёт нажатия, Esc — отмена. */
function KeyPicker({ value, onPick, label }: { value: string; onPick: (key: string) => void; label: string }) {
  const [wait, setWait] = useState(false);
  useEffect(() => {
    if (!wait) return;
    const down = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey) return setWait(false);
      const k = keyOf(e);
      if (!k) return;
      setWait(false);
      if (k !== value) onPick(k);
    };
    const off = () => setWait(false);
    addEventListener("keydown", down, true);
    addEventListener("blur", off);
    return () => { removeEventListener("keydown", down, true); removeEventListener("blur", off); };
  }, [wait, value, onPick]);
  return (
    <button className={`wp-key${wait ? " wait" : ""}`} aria-label={`${label}: ${keyLabel(value)}. Изменить`} onClick={() => setWait((w) => !w)} onBlur={() => setWait(false)}>
      {wait ? "Нажмите сочетание… (Esc — отмена)" : value.split("+").map((x, i) => <kbd key={i}>{KEY_NAMES[x] ?? x}</kbd>)}
    </button>
  );
}

/** Выбор карточками: у каждого варианта — маленькая копия того, как это выглядит в виджете. */
function Cards<T extends string | number>({ value, options, onPick, label }: { value: T; options: [T, string, ReactNode][]; onPick: (v: T) => void; label: string }) {
  return (
    <div className={`done-modes cols-${options.length}`} role="radiogroup" aria-label={label}>
      {options.map(([v, name, pic]) => (
        <button key={String(v)} role="radio" aria-checked={value === v} className={`dm${value === v ? " on" : ""}`} onClick={() => onPick(v)}>
          <div className="dm-mini">{pic}</div>
          <span>{name}</span>
        </button>
      ))}
    </div>
  );
}
const Row = ({ t, did }: { t: string; did?: boolean }) => (did ? <p className="did"><i>✓</i><s>{t}</s></p> : <p><i></i>{t}</p>);
const PLANS: [string, string][] = [["10:00", "Врач"], ["14:30", "Созвон"], ["Завтра", "Спорт"], ["Сб", "Дача"], ["Вс", "Кино"]];

/** Горничная над панелью: где стоит и какого размера. */
function Perch({ side, size = "m", plans }: { side: "left" | "right" | "none"; size?: "s" | "m" | "l"; plans?: boolean }) {
  return (
    <div className={`wm-stage side-${side}`}>
      {plans && <div className="wm-plans"><p><em>10:00</em> Врач</p><p><em>14:30</em> Созвон</p></div>}
      {side !== "none" && <img className={`wm-maid size-${size}`} src="/maid/idle.webp" alt="" />}
      <div className="wm-panel"><b>12:40</b><p><i></i>Купить хлеб</p></div>
    </div>
  );
}

/** Выбор списком: каждый вариант — своя строка с пояснением. */
function Choices<T extends string>({ value, options, onPick, label }: { value: T; options: [T, string, string][]; onPick: (v: T) => void; label: string }) {
  return (
    <div className="wp-choices" role="radiogroup" aria-label={label}>
      {options.map(([v, name, hint]) => (
        <button key={v} role="radio" aria-checked={value === v} className={value === v ? "on" : ""} onClick={() => onPick(v)}>
          <i /><b>{name}</b><span>{hint}</span>
        </button>
      ))}
    </div>
  );
}

// Как печатает виджет (desktop/renderer/widget.js, planType/runType): знаков в секунду, паузы после знаков, «бип» на каждую третью букву.
const TYPE_CPS = { slow: 22, normal: 35, fast: 60 };
// Реплики облачка в «Так это выглядит»; «Ещё реплику» — следующая по кругу.
const SAYS = [
  "Записала: купить хлеб завтра к 10:00. Не забудь пакет!",
  "Доброе утро! В 10:00 врач, а хлеб ещё не куплен.",
  "Зарядка шестой день подряд — так держать!",
  "В 14:30 созвон. Напомню за 15 минут.",
];
const SAY_AT = (speed: keyof typeof TYPE_CPS, say: string) => {
  let t = 0;
  return [...say].map((ch) => { const now = t; t += 1000 / TYPE_CPS[speed] + (/[.!?…]/.test(ch) ? 260 : /[,;:]/.test(ch) ? 120 : 0); return now; });
};

let actx: AudioContext | null = null;
let level = 1; // громкость примера — как у виджета (volume, квадратная шкала, course.js sfxLevel); ставит Widget
/** Выход звуков примера: через узел громкости, как у виджета (course.js sfxOut). */
function out(ctx: AudioContext): AudioNode {
  const g = ctx.createGain();
  g.gain.value = level;
  g.connect(ctx.destination);
  return g;
}
/** Громкость (0…150 %) → множитель звука, как у виджета (desktop/renderer/course.js sfxLevel). */
export const volumeLevel = (v: number) => Math.pow(Math.max(0, Math.min(150, v)) / 100, 2);
/** Что сайт говорит после [Тест] громкости: по ответу программы и громкости. */
export function soundTestNote(r: { ok: boolean; reason?: string } | null, volume: number): string {
  if (!r) return "Не получилось: перезапустите программу «Горничная».";
  if (r.reason === "mute") return "Звуки виджета выключены — включите «Звуки» выше, тогда будет слышно.";
  if (r.reason === "hidden") return "Виджета нет на экране — включите «Виджет на рабочем столе», тогда проверим звук.";
  if (!r.ok) return "Не получилось: перезапустите программу «Горничная».";
  return volume === 0
    ? "Громкость на нуле — виджет играет, но не слышно."
    : "Слушайте виджет: облачко, печать, отметка, звоночек, «ой», «Пора», отправка, радость Рины, опыт.";
}
/** Тот же «бип», что у виджета при печати (desktop/renderer/widget.js, typeBlip). */
// Звук появления облачка (настройка «popSound»): «пузырёк» — короткий тон снизу вверх, «колокольчик» — два чистых тона.
// Тот же синтез, что у виджета (desktop/renderer/moodsound.js, bubbleTone).
function bubbleTone(ctx: AudioContext, dest: AudioNode, kind: Pop) {
  const t = ctx.currentTime + 0.005;
  const tone = (at: number, f0: number, f1: number, vol: number, len: number) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(f0, t + at);
    o.frequency.exponentialRampToValueAtTime(f1, t + at + Math.min(len, 0.09));
    g.gain.setValueAtTime(0.0001, t + at);
    g.gain.exponentialRampToValueAtTime(vol, t + at + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + at + len);
    o.connect(g).connect(dest);
    o.start(t + at);
    o.stop(t + at + len + 0.05);
  };
  if (kind === "chime") {
    tone(0, 1318.5, 1318.5, 0.09, 0.55);
    tone(0.07, 1975.5, 1975.5, 0.07, 0.6);
  } else {
    tone(0, 380, 920, 0.22, 0.13);
    tone(0, 570, 1380, 0.06, 0.1);
  }
}
function pop(kind: Pop) {
  if (kind === "off") return;
  try {
    actx ??= new AudioContext();
    bubbleTone(actx, out(actx), kind);
  } catch { /* без звука */ }
}
function blip(base: number) {
  try {
    actx ??= new AudioContext();
    const t = actx.currentTime + 0.002;
    const o = actx.createOscillator(), f = actx.createBiquadFilter(), g = actx.createGain();
    o.type = "square";
    o.frequency.setValueAtTime(base * (0.9 + Math.random() * 0.22), t);
    f.type = "lowpass";
    f.frequency.value = 2200;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.045, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
    o.connect(f).connect(g).connect(out(actx));
    o.start(t);
    o.stop(t + 0.07);
  } catch { /* без звука */ }
}

/** Живая копия облачка виджета: пусто → облачко появляется → текст печатается (или сразу целиком) → висит → пропадает, по кругу. */
function SayPreview({ say, mode, speed, side, mute, ping, popSound }: { say: string; mode: "sound" | "quiet" | "off"; speed: "slow" | "normal" | "fast"; side: "left" | "right"; mute: boolean; ping: number; popSound: Pop }) {
  const [t, setT] = useState(0);
  const [hover, setHover] = useState(false);
  const [loudTill, setLoudTill] = useState(0); // после выбора — один показ со звуком
  const lastBeep = useRef(0);
  useEffect(() => {
    const t0 = performance.now();
    const id = setInterval(() => setT(performance.now() - t0), 16);
    return () => clearInterval(id);
  }, [mode, speed, ping]);
  const at = SAY_AT(speed, say);
  const typed = mode !== "off";
  const GAP = 900, POP = 200;
  const total = typed ? at[at.length - 1] + 60 : 0;
  const cycle = GAP + POP + total + 2600 + 300;
  const c = t % cycle;
  const since = c - GAP - POP; // от конца появления облачка
  const up = c >= GAP && c < cycle - 300;
  const shown = !typed ? say.length : since < 0 ? 0 : at.filter((x) => x <= since).length;
  const letters = [...say].slice(0, shown).filter((ch) => /\S/.test(ch)).length;
  const beep = mode === "sound" && since >= 0 && shown < say.length ? Math.floor((letters + 2) / 3) : -1;
  // Звук — как у виджета (typeBlip): короткий «бип» на каждую третью букву. Слышно при наведении и один круг после выбора.
  useEffect(() => { if (ping) setLoudTill(performance.now() + cycle); }, [ping]); // eslint-disable-line react-hooks/exhaustive-deps
  const audible = hover || performance.now() < loudTill;
  const loud = !mute && mode === "sound" && audible;
  // Облачко появилось — его звук (как say в виджете), тоже при наведении и один круг после выбора.
  const round = `${ping}:${mode}:${speed}:${Math.floor(t / cycle)}`; // выбор начинает круг заново — и снова со звуком
  const popped = useRef("");
  useEffect(() => {
    if (!up || popped.current === round) return;
    popped.current = round;
    if (!mute && audible) pop(popSound);
  }, [up, round]); // eslint-disable-line react-hooks/exhaustive-deps
  const sounds = !mute && (mode === "sound" || popSound !== "off");
  useEffect(() => {
    if (beep <= 0 || beep === lastBeep.current) { if (beep <= 0) lastBeep.current = 0; return; }
    lastBeep.current = beep;
    if (loud) blip(640);
  }, [beep, loud]);
  return (
    <div className={`wp-say side-${side}`} onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}>
      <div className="wp-say-hint">{mode !== "sound" && popSound === "off" ? "" : mute ? "🔇 звуки выключены" : sounds && audible ? "🔊 со звуком" : "🔈 наведите — будет слышно"}</div>
      <div className={`wp-say-bubble${up ? " up" : ""}${c >= cycle - 300 ? " out" : ""}`} key={Math.floor(t / cycle)}>
        {[...say].map((ch, i) => <span key={i} className={i < shown ? "on" : ""}>{ch}</span>)}
      </div>
      {mode === "sound" && beep > 0 && <div className="wp-say-beep" key={beep}>♪</div>}
      <img className="wp-say-maid" src="/maid/idle.webp" alt="" />
    </div>
  );
}

/** Живая копия панели виджета для «Так это выглядит»: цвет, размер текста, непрозрачность, какие разделы видны, сколько ближайших планов. */
function PanelPreview({ p, opacity }: { p: Required<WidgetPrefs>; opacity: number }) {
  const day = new Date().toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
  const s = p.sections;
  const empty = s.next === false && s.habits === false && s.tasks === false;
  return (
    <div className={`wp-mini acc-${p.accent} ts-${p.textSize}`} style={{ "--wop": `${Math.round(opacity * 100)}%` } as CSSProperties}>
      <b className="wp-mini-head">Сегодня · {day}</b>
      {s.next !== false && PLANS.slice(0, p.nextCount).map(([when, what], i) => <p key={what} className={`nx${i ? " ahead" : ""}`}><em>{when}</em>{what}</p>)}
      {s.habits !== false && <p className="hb"><i />Зарядка · 6 дней подряд</p>}
      {s.tasks !== false && <>
        <p><i />Купить хлеб</p>
        <p><i />Оплатить свет</p>
        {p.doneTasks === "keep" && <p className="did"><i>✓</i><s>Пить Аевит</s></p>}
      </>}
      {empty && <p className="wp-mini-empty">Разделы выключены — на панели только часы</p>}
    </div>
  );
}

/** Живая копия облачка с самонажатием (desktop/renderer/widget.js: startProposal, startAuto): облачко появляется, кнопка
 *  заполняется за выбранные секунды, пока курсор на облачке — стоит; дошла — «Не надо» закрывает облачко, «Оставить» вспыхивает,
 *  нажимается и горничная отвечает. По кругу. */
function AutoPreview({ kind, wait, side, ping }: { kind: "add" | "clash"; wait: number; side: "left" | "right"; ping: number }) {
  const [t, setT] = useState(0);
  const [hover, setHover] = useState(false);
  const clock = useRef({ t: 0, last: 0, hover: false });
  clock.current.hover = hover;
  const GAP = 800, POP = 250, FILL = wait * 1000, PRESS = 380, REPLY = 1800, FADE = 300;
  const cycle = GAP + POP + FILL + (kind === "clash" ? PRESS + REPLY : 0) + FADE;
  useEffect(() => {
    const c = clock.current;
    c.t = 0;
    c.last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      const dt = now - c.last;
      c.last = now;
      const at = c.t % cycle;
      // Как в виджете: пока курсор на облачке, время кнопки стоит.
      if (!(c.hover && at >= GAP + POP && at < GAP + POP + FILL)) c.t += dt;
      setT(c.t);
    }, 16);
    return () => clearInterval(id);
  }, [kind, wait, ping, cycle]);
  const c = t % cycle;
  const since = c - GAP - POP;
  const up = c >= GAP && c < cycle - FADE;
  const filled = Math.max(0, Math.min(1, since / FILL));
  const pressed = kind === "clash" && since >= FILL && since < FILL + PRESS;
  const replied = kind === "clash" && since >= FILL + PRESS;
  const left = Math.max(0, Math.ceil((FILL - Math.max(0, since)) / 1000));
  const holding = hover && since >= 0 && since < FILL;
  return (
    <div className={`wp-say wp-ask side-${side}`} onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}>
      <div className="wp-say-hint">{!up || since < 0 ? "" : holding ? "⏸ курсор на облачке — ждёт" : since < FILL ? `нажмёт сама через ${left} с · наведите — пауза` : kind === "add" ? "нажала «Не надо» — облачко закрылось" : "нажала «Оставить»"}</div>
      <div className={`wp-say-bubble rich${up ? " up" : ""}${c >= cycle - FADE ? " out" : ""}`} key={Math.floor(t / cycle)}>
        {replied ? <p>Хорошо, оставила оба.</p> : kind === "add" ? <>
          <div className="wp-ask-list">
            <label><i>✓</i><span><b>Купить хлеб</b><em>завтра к 10:00</em></span></label>
            <label><i>✓</i><span><b>Позвонить маме</b><em>сегодня вечером</em></span></label>
          </div>
          <p>Добавить в планы?</p>
          <div className="wp-ask-acts">
            <button tabIndex={-1} className="yes">✅ Добавить</button>
            <button tabIndex={-1} className="no"><span className="bar" style={{ transform: `scaleX(${filled})` }} />Не надо</button>
          </div>
        </> : <>
          <p>В 14:30 уже «Созвон». Сдвинуть «Врач» на 15:00?</p>
          <div className="wp-ask-acts">
            <button tabIndex={-1}>➜ Сдвинуть на 15:00</button>
            <button tabIndex={-1} className={`auto${pressed ? " pressed" : ""}`}><span className="fill" style={{ transform: `scaleX(${filled})` }} />Оставить</button>
          </div>
        </>}
      </div>
      <img className="wp-say-maid" src="/maid/idle.webp" alt="" />
    </div>
  );
}

export function Widget() {
  const bridge = desktop();
  const [p, setP] = useState<Required<WidgetPrefs> | null>(null);
  const [opacity, setOpacity] = useState(DEFAULTS.opacity);
  // Итог и сбой сохранения — плашка: сбой красный (role="alert"), итог обычный (role="status").
  const [msg, say] = useNote();
  const [error, setError] = useState("");
  const [again, setAgain] = useState(0);
  const [ping, setPing] = useState(0); // выбрали что-то про облачко — показать его ещё раз со звуком
  const [ask, setAsk] = useState<"add" | "clash">("add"); // какой пример самонажатия показать
  const [gen, setGen] = useState<General | null>(null);
  const [line, setLine] = useState(0); // какая реплика в «Так это выглядит»
  // «Предупредить о дожде за час» — настройка сервера (users.weather_rain), одна на все устройства; город — из «О вас».
  const [wx, setWx] = useState<{ rain: boolean; city: boolean } | null>(null);
  const [volume, setVolume] = useState(DEFAULTS.volume); // ползунок «Громкость» до отпускания (сохраняется, как «Непрозрачность», по отпусканию)
  const [heard, setHeard] = useState(""); // что сказал [Тест] громкости — строкой под ползунком

  // Виджет показали значком программы в шапке окна (App.tsx showWidget) — переключатель «Виджет на рабочем столе» это видит.
  useEffect(() => {
    const on = () => setP((x) => (x ? { ...x, show: true } : x));
    addEventListener("maid:widget-shown", on);
    return () => removeEventListener("maid:widget-shown", on);
  }, []);
  useEffect(() => {
    if (!bridge) return;
    // Программа не ответила — причина и «Повторить» вместо вечной крутилки.
    bridge.widget().then((w) => {
      const all = fromProgram(w);
      setP(all);
      setOpacity(all.opacity);
      setVolume(all.volume);
      setError("");
    }).catch((e) => setError((e as Error)?.message || "программа «Горничная» не ответила"));
    void bridge.general?.().then(setGen).catch(() => null);
    void get<{ weather_rain?: number; city?: string }>("/api/me").then((m) => setWx({ rain: Boolean(m.weather_rain), city: Boolean(m.city) })).catch(() => null);
  }, [bridge, again]);

  if (!bridge) return <Empty>Виджет — это программа «Горничная» на компьютере. Его настройки — в ней: раздел «Виджет» слева.</Empty>;
  if (error && !p) return <LoadError error={error} onRetry={() => { setError(""); setAgain((n) => n + 1); }} />;
  if (!p) return <Spinner />;
  const fail = (text: string) => say({ text, bad: true });
  level = p.mute ? 0 : volumeLevel(volume);

  async function save(patch: WidgetPrefs) {
    setP((x) => ({ ...x!, ...patch, sections: { ...x!.sections, ...patch.sections } }));
    const r = await bridge!.saveWidget(patch).catch(() => null);
    if (!r) return fail("Не сохранилось: перезапустите программу «Горничная».");
    // Сайт новее программы: незнакомое значение она молча не приняла — вернуть на экран то, что в виджете на самом деле.
    const refused = refusedPrefs(patch, r);
    if (!refused.length) return;
    const real = fromProgram(r);
    setP((x) => ({ ...x!, ...Object.fromEntries(refused.map((k) => [k, real[k as keyof WidgetPrefs]])) }));
    fail("Не сохранилось: в этой версии программы «Горничная» такой настройки ещё нет — обновите её.");
  }
  // [Тест]: сначала сохранить громкость с ползунка (если ещё не ушла), потом виджет играет круг звуков. Звуки выключены — не играет.
  async function testSound() {
    if (p!.mute) return setHeard(soundTestNote({ ok: false, reason: "mute" }, volume));
    if (volume !== p!.volume) await save({ volume });
    setHeard(soundTestNote(await bridge!.soundTest!().catch(() => null), volume));
  }
  async function saveRain(rain: boolean) {
    setWx((x) => x && { ...x, rain });
    const r = await post<{ weather_rain?: number }>("/api/settings", { weather_rain: rain ? 1 : 0 }).catch(() => null);
    if (!r) { setWx((x) => x && { ...x, rain: !rain }); fail("Не сохранилось: нет связи с сервером."); }
  }
  async function saveGen(patch: { autostart?: boolean; keys?: Partial<General["keys"]> }) {
    const r = await bridge!.saveGeneral?.(patch).catch(() => null);
    if (!r) return fail("Не сохранилось: перезапустите программу «Горничная».");
    setGen(r);
    say(r.error ? { text: r.error, bad: true } : null);
  }

  return (
    <div className="screen wp">
      <aside className="wp-aside">
        <div className="wp-aside-head">
          <h3>Так это выглядит</h3>
          <button onClick={() => { setLine((n) => n + 1); setPing((n) => n + 1); }}>Ещё реплику</button>
        </div>
        <SayPreview say={SAYS[line % SAYS.length]} mode={p.typing} speed={p.typeSpeed} side={p.side === "left" ? "left" : "right"} mute={p.mute} ping={ping} popSound={p.popSound} />
        <PanelPreview p={p} opacity={opacity} />
      </aside>
      <div className="wp-main">
      <p className="muted small">Всё сохраняется само. Панель с горничной на рабочем столе этого компьютера; на других устройствах — свои настройки.</p>
      {msg && <NoteBar note={msg} onClose={() => say(null)} />}
      <div className="wp-list">
        <section className="card wp-sec reveal">
          <h3>Окно</h3>
          <Setting title="Виджет на рабочем столе" hint={p.show !== false ? "Включён. Пропал с экрана — «Показать снова»" : "Выключен — панели с горничной на экране нет"}
            side={<Toggle label="Виджет на рабочем столе" on={p.show !== false} set={(show) => save({ show })} />} />
          {p.show !== false && <Setting title="Не видно виджета" hint="Вернуть его на экран поверх окон"
            side={<button onClick={() => { void save({ show: true }); say({ text: "Виджет снова на экране." }); }}>Показать снова</button>} />}
          <Setting title="Непрозрачность панели" hint="Насколько сквозь панель видно рабочий стол" side={<b className="wp-val">{Math.round(opacity * 100)}%</b>}>
            <input type="range" min={0.4} max={1} step={0.02} value={opacity} aria-label="Непрозрачность панели" onChange={(e) => setOpacity(Number(e.target.value))}
              onPointerUp={() => save({ opacity })} onKeyUp={() => save({ opacity })} />
          </Setting>
          <Setting title="Положение на экране" hint="Если виджет потерялся или ушёл за край"
            side={<button onClick={() => { void bridge.resetWidget(); say({ text: "Виджет вернулся в правый нижний угол." }); }}>Вернуть в угол</button>} />
        </section>

        <section className="card wp-sec reveal">
          <h3>Горничная</h3>
          <Setting title="Где стоит">
            <Cards label="Где стоит" value={p.side} onPick={(side) => save({ side })}
              options={(["left", "right", "none"] as const).map((v) => [v, { left: "Слева", right: "Справа", none: "Скрыть" }[v], <Perch side={v} size={p.size} />])} />
          </Setting>
          {p.side !== "none" && <Setting title="Размер">
            <Cards label="Размер" value={p.size} onPick={(size) => save({ size })}
              options={(["s", "m", "l"] as const).map((v) => [v, { s: "Меньше", m: "Обычная", l: "Больше" }[v], <Perch side={p.side} size={v} />])} />
          </Setting>}
        </section>

        <section className="card wp-sec reveal">
          <h3>Что на панели</h3>
          {SECTIONS.map(([k, name]) => (
            <Setting key={k} title={name} side={<Toggle label={name} on={p.sections[k] !== false} set={(on) => save({ sections: { [k]: on } })} />} />
          ))}
          <Setting title="Ближайшие планы" hint="Сколько строк над задачами">
            <Cards label="Ближайшие планы" value={p.nextCount} onPick={(nextCount) => save({ nextCount })}
              options={([1, 3, 5] as const).map((n) => [n, `${n} ${n === 1 ? "строка" : n === 3 ? "строки" : "строк"}`,
                <div className="wm-next">{PLANS.slice(0, n).map(([when, what], i) => <p key={what} className={`nx${i > 1 ? " ahead" : ""}`}><em>{when}</em>· {what}</p>)}</div>])} />
          </Setting>
          <Setting title="Планы дня рядом с горничной">
            <Cards label="Планы дня" value={p.plans} onPick={(plans) => save({ plans })} options={[
              ["list", "Список", <Perch side={p.side === "none" ? "right" : p.side} size="s" plans />],
              ["off", "Нет", <Perch side={p.side === "none" ? "right" : p.side} size="s" />],
            ]} />
          </Setting>
          <Setting title="Важные даты" hint="За сколько показывать заранее"
            side={<Segment label="Важные даты" value={p.dateLead} onPick={(dateLead) => save({ dateLead })} options={[["0", "В тот день"], ["1", "1 день"], ["3", "3 дня"], ["7", "Неделю"]]} />} />
        </section>

        <section className="card wp-sec reveal">
          <h3>Вид панели</h3>
          <Setting title="Цвет">
            <Cards label="Цвет" value={p.accent} onPick={(accent) => save({ accent })}
              options={ACCENTS.map(([v, name]) => [v, name,
                <div className={`wm-acc acc-${v}`}><b><em>1/3</em></b><Row t="Хлеб" /><Row t="Вода" did /></div>])} />
          </Setting>
          <Setting title="Размер текста">
            <Cards label="Размер текста" value={p.textSize} onPick={(textSize) => save({ textSize })}
              options={(["s", "m", "l"] as const).map((v) => [v, { s: "Мельче", m: "Обычный", l: "Крупнее" }[v],
                <div className={`wm-ts ts-${v}`}><p className="nx"><em>14:30</em>· Созвон</p><Row t="Купить хлеб" /><Row t="Оплатить свет" /></div>])} />
          </Setting>
          <Setting title="Опыт и уровень в шапке" hint={p.xpBar === "off"
            ? "Полосы и «ур. N» в шапке нет, «+10 ✦» после галочки не летит; опыт всё равно копится"
            : p.xpBar === "event"
            ? "Полоса и «ур. N» появляются на несколько секунд после галочки и при наведении на шапку"
            : "Тонкая полоса под часами и «ур. N» видны всегда; после галочки в полосу летит «+10 ✦»"}
            side={<Segment label="Опыт и уровень в шапке" value={p.xpBar} onPick={(xpBar) => save({ xpBar })} options={[["always", "Всегда"], ["event", "По событию"], ["off", "Нет"]]} />} />
        </section>

        <section className="card wp-sec reveal">
          <h3>Задачи</h3>
          <Setting title="Сколько задач видно" hint="От 1 до 500. Больше — кнопка «Ещё» в конце списка"
            side={<TaskCount value={p.taskCount ?? 100} onSave={(taskCount) => save({ taskCount })} />} />
          <Setting title="Сделанные задачи">
            <Cards label="Сделанные задачи" value={p.doneTasks} onPick={(doneTasks) => save({ doneTasks })} options={[
              ["keep", "Остаются зачёркнутыми", <><b>Задачи</b><p><i></i>Купить хлеб</p><p className="did"><i>✓</i><s>Пить Аевит</s></p></>],
              ["hide", "Улетают, счётчик сделанного", <><b>Задачи <em>1/2</em></b><p><i></i>Купить хлеб</p><p className="go"><i>✓</i><span>Пить Аевит</span></p></>],
            ]} />
          </Setting>
          <Setting title="Дальние задачи" hint="Срок дальше недели">
            <Cards label="Дальние задачи" value={p.laterTasks} onPick={(laterTasks) => save({ laterTasks })} options={[
              ["hide", "Скрывать до срока", <><b>Задачи</b><Row t="Купить хлеб" /><Row t="Оплатить свет" /></>],
              ["show", "Показывать все", <><b>Задачи</b><Row t="Купить хлеб" /><Row t="Оплатить свет" /><p><i></i>Сдать отчёт<span className="wm-due">20 нояб</span></p></>],
            ]} />
          </Setting>
          <Setting title="Отмеченные сегодня привычки"
            hint={p.doneHabits === "hide" ? "Снять ошибочную отметку можно на сайте: «Сегодня» → «Каждый день»." : undefined}>
            <Cards label="Отмеченные привычки" value={p.doneHabits} onPick={(doneHabits) => save({ doneHabits })} options={[
              ["dim", "Внизу бледным", <><b>Задачи</b><Row t="Зарядка" /><Row t="Купить хлеб" /><Row t="Пить воду" did /></>],
              ["hide", "Не показывать", <><b>Задачи</b><Row t="Зарядка" /><Row t="Купить хлеб" /></>],
            ]} />
          </Setting>
        </section>

        <section className="card wp-sec reveal">
          <h3>Облачко</h3>
          <Setting title="Звуки" hint="Все звуки виджета"
            side={<Toggle label="Звуки" on={!p.mute} set={(on) => { void save({ mute: !on }); setPing((n) => n + 1); setHeard(""); }} />} />
          {bridge.soundTest && <Setting title="Громкость" hint="Все звуки виджета; «Тест» сыграет их по очереди" side={<b className="wp-val">{volume}%</b>}>
            <div className="wp-vol">
              <input type="range" min={0} max={150} step={5} value={volume} aria-label="Громкость звуков виджета" onChange={(e) => setVolume(Number(e.target.value))}
                onPointerUp={() => save({ volume })} onKeyUp={() => save({ volume })} />
              <button onClick={() => void testSound()}>Тест</button>
            </div>
            {heard && <p className="muted small wp-foot" role="status">{heard}</p>}
          </Setting>}
          <Setting title="Звук облачка" hint="Когда облачко появляется"
            side={<Segment label="Звук облачка" value={p.popSound} onPick={(popSound) => { void save({ popSound }); setPing((n) => n + 1); }} options={[["bubble", "Пузырёк"], ["chime", "Колокольчик"], ["off", "Без звука"]]} />} />
          <Setting title="Текст в облачке">
            <Choices label="Текст в облачке" value={p.typing} onPick={(typing) => { void save({ typing }); setPing((n) => n + 1); }}
              options={[["sound", "Печатает со звуком", "по буквам, с тихим «бип»"], ["quiet", "Печатает тихо", "по буквам, без звука"], ["off", "Сразу целиком", "весь ответ разом"]]} />
          </Setting>
          {p.typing !== "off" && <Setting title="Скорость печати">
            <Choices label="Скорость печати" value={p.typeSpeed} onPick={(typeSpeed) => { void save({ typeSpeed }); setPing((n) => n + 1); }}
              options={[["slow", "Медленно", "22 буквы в секунду"], ["normal", "Обычно", "35 букв в секунду"], ["fast", "Быстро", "60 букв в секунду"]]} />
          </Setting>}
          <Setting title="Эффекты" hint="Слова с характером, превращения облачка, походка букв">
            <Choices label="Эффекты" value={p.fx} onPick={(fx) => { void save({ fx }); setPing((n) => n + 1); }}
              options={[["quiet", "Тихо", "без эффектов, ровный текст"], ["normal", "Обычно", "не чаще одной реплики из трёх"], ["festive", "Празднично", "в каждой подходящей реплике"]]} />
          </Setting>
        </section>

        <section className="card wp-sec reveal">
          <h3>Если не ответить</h3>
          <Setting title="Так это выглядит" hint="Кнопка заполняется полосой; пока курсор на облачке — ждёт"
            side={<Segment label="Пример" value={ask} onPick={(v) => { setAsk(v); setPing((n) => n + 1); }} options={[["add", "«Добавить?»"], ["clash", "Занятое время"]]} />}>
            <AutoPreview kind={ask} wait={ask === "add" ? p.proposalWait : p.clashWait} side={p.side === "left" ? "left" : "right"} ping={ping} />
          </Setting>
          <Setting title="Вопрос «добавить?»" hint="Сама жмёт «Не надо» через"
            side={<Segment label="«Не надо» через" value={p.proposalWait} onPick={(proposalWait) => { void save({ proposalWait }); setAsk("add"); setPing((n) => n + 1); }} options={[[6, "6 с"], [12, "12 с"], [20, "20 с"], [30, "30 с"]]} />} />
          <Setting title="План на занятое время" hint="Сама жмёт «Оставить» через"
            side={<Segment label="«Оставить» через" value={p.clashWait} onPick={(clashWait) => { void save({ clashWait }); setAsk("clash"); setPing((n) => n + 1); }} options={[[5, "5 с"], [10, "10 с"], [20, "20 с"], [30, "30 с"]]} />} />
        </section>

        <section className="card wp-sec reveal">
          <h3>Сон</h3>
          <Setting title="Засыпает, если вас нет" hint={p.napAfter ? "Компьютер не трогали — дремлет и молчит, уведомления копит в ящике" : "Не спит, даже если вы ушли"}
            side={<Segment label="Засыпает через" value={p.napAfter} onPick={(napAfter) => save({ napAfter })} options={[[5, "5 мин"], [15, "15 мин"], [30, "30 мин"], [60, "Час"], [0, "Не засыпать"]]} />} />
          {p.napAfter !== 0 && <>
            <Setting title="Ночью засыпает быстрее" hint="После отбоя — уже через 3 минуты"
              side={<Toggle label="Ночью засыпает быстрее" on={p.napNight} set={(napNight) => save({ napNight })} />} />
            {/* Подъём и отбой с 20.11.2026 — в «Персонализации → О вас», одни на все компьютеры (виджет берёт их с сервера). */}
            <Setting title="Подъём и отбой" hint="Теперь в «Персонализации → О вас» — одни на все компьютеры"
              side={<button type="button" className="link" onClick={() => navigate("/persona")}>Открыть</button>} />
            <Setting title="Сворачивать панель во сне" hint="Засыпая, сворачивает панель в карточку, проснувшись — разворачивает"
              side={<Toggle label="Сворачивать панель во сне" on={p.napFold} set={(napFold) => save({ napFold })} />} />
            <Setting title="Рассказывать, что было" hint="Проснувшись, пересказывает, что пришло, пока вас не было"
              side={<Toggle label="Рассказывать, что было" on={p.napRecap} set={(napRecap) => save({ napRecap })} />} />
          </>}
        </section>

        <section className="card wp-sec reveal">
          <h3>Погода</h3>
          {wx && !wx.city && <Setting title="Город не указан" hint="Погода — по городу из «Персонализации → О вас»"
            side={<button type="button" className="link" onClick={() => navigate("/persona")}>Указать</button>} />}
          <Setting title="Говорить о погоде утром" hint="Первая фраза после подъёма — погода и дело, которое она задевает"
            side={<Toggle label="Говорить о погоде утром" on={p.weatherMorning} set={(weatherMorning) => save({ weatherMorning })} />} />
          <Setting title="Погода в шапке" hint={p.weatherChip === "off"
            ? "Плашки нет, дата в шапке целиком: «29 ноября, Вс»"
            : "Значок и температура рядом с датой; дата при этом короче: «29 нояб., Вс»"}
            side={<Segment label="Погода в шапке" value={p.weatherChip} onPick={(weatherChip) => save({ weatherChip })} options={[["off", "Нет"], ["noon", "До полудня"], ["day", "Весь день"]]} />} />
          {wx && <Setting title="Предупредить о дожде за час" hint="Если план на улице попадает под дождь — сообщение за час. На всех устройствах"
            side={<Toggle label="Предупредить о дожде за час" on={wx.rain} set={(rain) => void saveRain(rain)} />} />}
        </section>

        {gen && <section className="card wp-sec reveal">
          <h3>Программа</h3>
          <Setting title="Запускать с Windows" hint={gen.canAutostart ? "Горничная появляется сама, когда вы включаете компьютер" : "Работает в установленной программе"}
            side={<Toggle label="Запускать с Windows" on={gen.autostart} set={(autostart) => void saveGen({ autostart })} />} />
          <Setting title="Быстрая запись" hint="Окошко, чтобы написать горничной из любой программы"
            side={<KeyPicker label="Быстрая запись" value={gen.keys.quick} onPick={(quick) => void saveGen({ keys: { quick } })} />} />
          <Setting title="Взять или отпустить виджет" hint="Виджет ловит мышь — его можно двигать и нажимать"
            side={<KeyPicker label="Взять или отпустить виджет" value={gen.keys.grab} onPick={(grab) => void saveGen({ keys: { grab } })} />} />
        </section>}
      </div>
      </div>
    </div>
  );
}
