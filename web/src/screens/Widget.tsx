import type { BarLook } from "../winframe";
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { get, post } from "../api";
import { Card, Empty, LoadError, NoteBar, Spinner, useNote } from "../components";
import { navigate } from "../router";
import { refusedPrefs, shownChip } from "../widgetprefs";

// Виджет на рабочем столе: что на панели, горничная, задачи, сроки самонажатия кнопок. С 01.12.2026 (ревью
// docs/review/ревью-настроек-виджета-2026-12-01.html, вариант А): группы карточками слева, в них каждая настройка — одна строка
// с коротким переключателем (пояснение варианта — мелко под ним), без больших картинок у вариантов. Справа (на узком экране —
// сверху, липко) — копия настоящего виджета «Так это выглядит» с примером дел: любая настройка меняет её сразу, наведение на
// вариант — примерка, выбор и кнопки над виджетом проигрывают сцену (отметка задачи, вопрос «добавить?», сон…).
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
  // «Пройти экскурсию» (02.12.2026): виджет на экран и экскурсия по нему (main.js app:widget-tour). В прежних версиях нет — нет и строки.
  tour?(): Promise<{ ok: boolean } | null>;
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

/** Вариант переключателя: значение, коротко (на кнопке), полное название и пояснение — в подсказке при наведении и над копией виджета
 *  при примерке. Подписей под переключателем нет (просьба владельца 01.12.2026). */
type Opt<T> = [T, string, string?, string?];
/** Примерка: мышь над вариантом — виджет в «Так это выглядит» показывает его (text — что примеряем), ушла — null. */
type OnPeek<T> = (v: T | null, text?: string) => void;

function Segment<T extends string | number>({ value, options, onPick, label, peek, onPeek }:
  { value: T; options: Opt<T>[]; onPick: (v: T) => void; label: string; peek?: T | null; onPeek?: OnPeek<T> }) {
  return (
    <div className="wp-segw">
      <div className="segment" role="radiogroup" aria-label={label} onPointerLeave={() => onPeek?.(null)}>
        {options.map(([v, name, full, sub]) => (
          <button key={String(v)} role="radio" aria-checked={value === v} className={value === v ? "on" : peek === v ? "peek" : ""}
            title={full || sub ? `${full || name}${sub ? ` — ${sub}` : ""}` : undefined}
            onPointerEnter={(e) => { if (e.pointerType === "mouse") onPeek?.(v, full || name); }} onClick={() => onPick(v)}>{name}</button>
        ))}
      </div>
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

/** «Цвет»: пять кружков цветов виджета, под ними только название (выбранного или того, над которым мышь). */
function Swatches({ value, onPick, peek, onPeek }: { value: Accent; onPick: (v: Accent) => void; peek: Accent | null; onPeek: OnPeek<Accent> }) {
  const name = ACCENTS.find(([v]) => v === (peek ?? value))?.[1];
  return (
    <div className="wp-segw">
      <div className="wp-sw" role="radiogroup" aria-label="Цвет" onPointerLeave={() => onPeek(null)}>
        {ACCENTS.map(([v, n]) => (
          <button key={v} role="radio" aria-checked={value === v} aria-label={n} title={n} className={peek === v ? "peek" : ""}
            style={{ "--c": WIDGET_ACCENT[v][0] } as CSSProperties} onPointerEnter={(e) => { if (e.pointerType === "mouse") onPeek(v, n); }} onClick={() => onPick(v)} />
        ))}
      </div>
      <div className="wp-cap"><em>{name}</em></div>
    </div>
  );
}

// Как выглядит настоящий виджет (desktop/renderer/widget.js и style.css) — «Так это выглядит» обязан совпадать с ним;
// числа сверяет web/test/widget-settings.test.ts. Цвет: [акцент, цвет галочек]; горничная: ширина в px; текст: zoom списков.
export const WIDGET_ACCENT: Record<Accent, [string, string]> = { violet: ["#b79cff", "#4fd09a"], blue: ["#8ab8ff", "#5ec8f0"], green: ["#7fd9a8", "#4fd09a"], pink: ["#ff9cc8", "#ff7eb3"], amber: ["#ffc46b", "#f2b84b"] };
export const MAID_W = { s: 160, m: 196, l: 236 };
export const TEXT_ZOOM = { s: 0.9, m: 1, l: 1.12 };

// Как печатает виджет (desktop/renderer/widget.js, planType/runType): знаков в секунду, паузы после знаков, «бип» на каждую третью букву.
const TYPE_CPS = { slow: 22, normal: 35, fast: 60 };
// Реплики облачка в «Так это выглядит»; «Ещё реплику» — следующая по кругу. {слово} — слово с характером («Эффекты»).
const SAYS = [
  "Доброе утро! В 11:30 врач, а хлеб ещё не куплен.",
  "Зарядка шестой день подряд — так {держать!}",
  "В 14:30 созвон. Напомню за 15 минут.",
  "Оплатить свет — {завтра}. Сделаем сегодня?",
];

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

// ===== «Так это выглядит»: копия настоящего виджета (01.12.2026, ревью docs/review/ревью-настроек-виджета-2026-12-01.html) =====
// Тот же вид, что у desktop/renderer (панель 324 px, часы, важные даты, ближайшие планы, привычки, задачи, строка ввода, Рина
// с облачком, панель «Планы дня» слева), с примером дел, уменьшенный под колонку. Любая настройка меняет его сразу; сцены
// (отметить задачу, вопрос «добавить?», сон…) играют при выборе, при наведении на вариант и по кнопкам над виджетом.

export type SceneName = "none" | "say" | "fx" | "tick" | "habit" | "later" | "pins" | "xp" | "plans" | "add" | "clash" | "sleep";
interface Scene { name: SceneName; id: number; loud: boolean }
/** Кнопки сцен над виджетом. */
const SCENES: [SceneName, string][] = [["say", "Ещё реплику"], ["tick", "Отметить задачу"], ["add", "Вопрос «добавить?»"], ["sleep", "Уснуть"], ["plans", "Планы дня"]];

const EX_PLANS: [string, string, string][] = [["11:30", "Врач", "#b79cff"], ["14:30", "Созвон", "#3987e5"], ["16:00", "Забрать посылку", "#c98500"], ["19:00", "Йога", "#199e70"], ["21:00", "Позвонить маме", "#d55181"]];
const EX_DATES = [{ when: "Завтра", what: "День рождения мамы 🎂", days: 1 }, { when: "Через 5 дней", what: "Годовщина свадьбы", days: 5 }];
const EX_HABITS = [{ id: "h1", t: "Зарядка" }, { id: "h2", t: "Пить воду", n: 5, need: 8 }, { id: "h3", t: "Витамины", done: true }];
const EX_TASKS: { t: string; due?: string; near?: boolean; later?: boolean }[] = [{ t: "Купить хлеб" }, { t: "Оплатить свет", due: "завтра", near: true },
  { t: "Записаться к стоматологу" }, { t: "Вернуть книгу в библиотеку" }, { t: "Помыть окна", due: "пт" }];
const EX_DONE = "Пить Аевит";

const HABIT_TICK = <svg viewBox="0 0 18 18" aria-hidden="true"><circle className="bg" cx="9" cy="9" r="8" /><path className="fg" d="M5.5 9.2l2.3 2.3 4.6-4.8" /></svg>;
/** Привычка «несколько раз в день»: кольцо из need долей, отмеченные — зелёные (как HABIT_RING в widget.js). */
function HabitRing({ n, need }: { n: number; need: number }) {
  const r = 8, c = 2 * Math.PI * r, seg = c / need;
  return (
    <svg viewBox="0 0 18 18" aria-hidden="true" style={{ transform: "rotate(-90deg)" }}>
      {Array.from({ length: need }, (_, i) => <circle key={i} cx="9" cy="9" r={r} className={i < n ? "on" : "off"} strokeDasharray={`${seg - 1.6} ${c - seg + 1.6}`} strokeDashoffset={-i * seg} />)}
    </svg>
  );
}

/** Облачко с репликой: печатает по буквам с выбранной скоростью («бип» на каждую третью) или сразу целиком; {слово} — эффект. */
function SayBubble({ text, mode, speed, loud, onBeep }: { text: string; mode: "sound" | "quiet" | "off"; speed: "slow" | "normal" | "fast"; loud: boolean; onBeep: () => void }) {
  const parts = useMemo(() => {
    const out: { fx: boolean; ch: string[] }[] = [];
    for (const piece of text.split(/(\{[^}]*\})/)) if (piece) out.push({ fx: piece.startsWith("{"), ch: [...piece.replace(/[{}]/g, "")] });
    return out;
  }, [text]);
  const all = parts.flatMap((p) => p.ch);
  const [n, setN] = useState(mode === "off" ? all.length : 0);
  useEffect(() => {
    if (mode === "off") return;
    const ids: number[] = [];
    let t = 120, letters = 0;
    all.forEach((ch, k) => {
      ids.push(window.setTimeout(() => {
        setN(k + 1);
        if (/\S/.test(ch) && ++letters % 3 === 0 && mode === "sound") { onBeep(); if (loud) blip(640); }
      }, t));
      t += 1000 / TYPE_CPS[speed] + (/[.!?…]/.test(ch) ? 260 : /[,;:]/.test(ch) ? 120 : 0);
    });
    return () => ids.forEach(clearTimeout);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  let k = 0;
  return <>{parts.map((p, i) => {
    const chars = p.ch.map((ch, j) => <span key={j} className={k++ < n ? "on" : ""} style={p.fx ? { "--i": j } as CSSProperties : undefined}>{ch}</span>);
    return p.fx ? <span key={i} className="wv-fx">{chars}</span> : <span key={i}>{chars}</span>;
  })}</>;
}

/** Облачко с самонажатием (widget.js startProposal / startAuto): кнопка заполняется за wait секунд, курсор на облачке — пауза. */
function AskBubble({ kind, wait, onEnd }: { kind: "add" | "clash"; wait: number; onEnd: () => void }) {
  const [t, setT] = useState(0);
  const [hover, setHover] = useState(false);
  const hold = useRef(false);
  hold.current = hover;
  useEffect(() => {
    let last = performance.now(), acc = 0, raf = 0;
    const step = () => {
      const now = performance.now();
      if (!hold.current) acc += now - last;
      last = now;
      setT(acc);
      if (acc >= wait * 1000) return onEnd();
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const filled = Math.min(1, t / (wait * 1000));
  const done = filled >= 1;
  const hint = done ? (kind === "add" ? "нажала «Не надо» — облачко закрылось" : "нажала «Оставить»")
    : hover ? "⏸ курсор на облачке — ждёт" : `нажмёт сама через ${Math.max(1, Math.ceil(wait - t / 1000))} с · наведите — пауза`;
  return (
    <div onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}>
      {kind === "add" ? <>
        <div className="wv-ask-list">
          <label><i>✓</i><span><b>Купить хлеб</b><em>завтра к 10:00</em></span></label>
          <label><i>✓</i><span><b>Позвонить маме</b><em>сегодня вечером</em></span></label>
        </div>
        Добавить в планы?
        <div className="wv-acts"><span className="yes">✅ Добавить</span><span className={done ? "pressed" : ""}><i style={{ transform: `scaleX(${filled})` }} />Не надо</span></div>
      </> : <>
        В 14:30 уже «Созвон». Сдвинуть «Стрижку» на 15:00?
        <div className="wv-acts"><span>➜ Сдвинуть на 15:00</span><span className={done ? "pressed" : ""}><i style={{ transform: `scaleX(${filled})` }} />Оставить</span></div>
      </>}
      <div className="wv-ask-hint">{hint}</div>
    </div>
  );
}

type Bub = { key: number; kind: "say"; text: string; loud: boolean } | { key: number; kind: "add" | "clash"; wait: number };
const ST0 = { tick: "" as "" | "check" | "leave" | "fill" | "fly", ticked: false, habit: "" as "" | "check" | "leave", habitTicked: false,
  arrive: "" as "" | "done" | "count" | "habit" | "later" | "pins", xpShow: false, fly: 0, sleeping: false, folded: false, plans: false, happy: false };

/** Живой виджет: p — что показать (выбранное или примеряемое), scene — какую сцену проиграть. */
function WidgetPreview({ p, opacity, scene, big }: { p: Required<WidgetPrefs>; opacity: number; scene: Scene; big: boolean }) {
  const [st, setSt] = useState(ST0);
  const [bub, setBub] = useState<Bub | null>(null);
  const [beep, setBeep] = useState(0);
  const desk = useRef<HTMLDivElement>(null), win = useRef<HTMLDivElement>(null), panel = useRef<HTMLDivElement>(null), bubble = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);
  const line = useRef(0);
  const later = (ms: number, f: () => void) => { timers.current.push(window.setTimeout(f, ms)); };
  const set = (patch: Partial<typeof ST0>) => setSt((s) => ({ ...s, ...patch }));
  const say = (text: string, loud: boolean) => {
    setBub({ key: Date.now() + Math.random(), kind: "say", text, loud });
    if (loud && !p.mute) pop(p.popSound);
  };
  const xp = () => {
    if (p.xpBar === "off") return;
    set({ fly: Date.now(), xpShow: true });
    later(3200, () => set({ xpShow: false }));
  };

  // Сцена: сбросить прежнюю и проиграть новую.
  useEffect(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setSt(ST0);
    const loud = scene.loud;
    const tasksOn = p.sections.tasks !== false, habitsOn = p.sections.habits !== false;
    switch (scene.name) {
      case "say": say(SAYS[line.current++ % SAYS.length], loud); break;
      case "fx": say(SAYS[1], loud); break;
      case "tick":
        if (!tasksOn) { say("Задачи на панели выключены — отмечать нечего.", loud); break; }
        later(350, () => { set({ tick: p.doneTasks === "hide" ? "fill" : "check" }); xp(); });
        if (p.doneTasks === "hide") { later(1950, () => set({ tick: "fly" })); later(2350, () => set({ tick: "", ticked: true, arrive: "count" })); }
        else { later(1100, () => set({ tick: "leave" })); later(1400, () => set({ tick: "", ticked: true, arrive: "done" })); }
        later(3000, () => { set({ happy: true }); say("Хлеб — есть! Молодец.", loud); });
        later(7500, () => setSt(ST0));
        break;
      case "habit":
        if (!habitsOn) { say("Привычки на панели выключены.", loud); break; }
        later(350, () => { set({ habit: "check" }); xp(); });
        later(1100, () => set({ habit: "leave" }));
        later(1400, () => set({ habit: "", habitTicked: true, arrive: "habit" }));
        later(6000, () => setSt(ST0));
        break;
      case "later":
        if (p.laterTasks === "show") { set({ arrive: "later" }); say("«Сдать отчёт» — срок не скоро, но пусть будет на виду.", loud); }
        else say("Дальние задачи прячу до срока — всплывут за неделю.", loud);
        break;
      case "pins":
        set({ arrive: "pins" });
        say(EX_DATES.some((d) => d.days <= Number(p.dateLead)) ? "Завтра день рождения мамы — подарок есть?" : "Важные даты — значком 🎂 в шапке, ярко — в тот же день.", loud);
        break;
      case "xp": if (p.xpBar === "off") say("Опыт копится, просто без полосы.", loud); else xp(); break;
      case "plans":
        if (p.plans === "off") { say("Панель планов слева не выезжает — она выключена.", loud); break; }
        set({ plans: true });
        later(6000, () => set({ plans: false }));
        break;
      case "add": case "clash":
        setBub({ key: Date.now(), kind: scene.name, wait: scene.name === "add" ? p.proposalWait : p.clashWait });
        if (loud && !p.mute) pop(p.popSound);
        break;
      case "sleep":
        if (!p.napAfter) { say("Не засыпаю — даже если вы ушли.", loud); break; }
        setBub(null);
        set({ sleeping: true, folded: p.napFold });
        later(4200, () => setSt(ST0));
        later(4600, () => say(p.napRecap ? "Пока вас не было: напоминание про врача, и посылка ждёт с 16:00." : "Я тут!", loud));
        break;
    }
    return () => { timers.current.forEach(clearTimeout); timers.current = []; };
  }, [scene.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Масштаб: окно виджета 620 px — под ширину колонки и высоту экрана. На узком — без пустого левого края.
  useLayoutEffect(() => {
    const fit = () => {
      const d = desk.current, w = win.current;
      if (!d || !w) return;
      const narrow = matchMedia("(max-width: 900px)").matches;
      const x0 = narrow ? 140 : 0, vis = 620 - x0;
      const maxH = narrow ? (big ? innerHeight * 0.78 : Math.min(300, innerHeight * 0.36)) : Math.max(320, innerHeight - 190);
      const maid = p.side === "none" ? 0 : MAID_W[p.size] * 427 / 400 - 26;
      const bubH = bub ? bubble.current?.offsetHeight ?? 120 : 120;
      const H = Math.max(560, (panel.current?.offsetHeight ?? 420) + 20 + Math.max(maid, 70 + Math.max(120, bubH)));
      const s = Math.min(d.clientWidth / vis, maxH / H, 1);
      w.style.height = `${H}px`;
      w.style.transform = `scale(${s})`;
      w.style.left = `${Math.max(0, (d.clientWidth - vis * s) / 2) - x0 * s}px`;
      d.style.height = `${Math.round(H * s)}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    if (desk.current) ro.observe(desk.current);
    if (bubble.current) ro.observe(bubble.current);
    addEventListener("resize", fit);
    return () => { ro.disconnect(); removeEventListener("resize", fit); };
  });

  const s = p.sections, [a1, a2] = WIDGET_ACCENT[p.accent];
  const now = new Date();
  const wd = now.toLocaleDateString("ru-RU", { weekday: "short" }).replace(/^./, (c) => c.toUpperCase());
  const chip = p.weatherChip !== "off"; // пример — до полудня, поэтому и «До полудня» плашку видно
  // Как в программе (решение 52): дата целиком, под ней значки погоды и праздников; праздник в срок «Важные даты» — ярко «🎂 завтра».
  const day = `${now.toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}, ${wd}`;
  const holHot = EX_DATES[0].days <= Number(p.dateLead);
  const hol = holHot ? (EX_DATES[0].days === 1 ? "завтра" : `через ${EX_DATES[0].days} дн.`) : String(EX_DATES.length);
  const habits = EX_HABITS.map((h) => ({ ...h, done: h.done || (h.id === "h1" && st.habitTicked) }));
  const hDone = habits.filter((h) => h.done);
  const hList = [...habits.filter((h) => !h.done), ...(p.doneHabits === "hide" ? [] : hDone)];
  const farDue = new Date(now.getTime() + 20 * 864e5).toLocaleDateString("ru-RU", { day: "numeric", month: "short" }).replace(".", "");
  const open = [...EX_TASKS.filter((_, i) => !(i === 0 && st.ticked)), ...(p.laterTasks === "show" ? [{ t: "Сдать отчёт", due: farDue, later: true }] : [])];
  const done = [...(st.ticked ? [EX_TASKS[0].t] : []), EX_DONE];
  const shownTasks = open.slice(0, p.taskCount), more = open.length - shownTasks.length;
  const hide = p.doneTasks === "hide";
  const week = Array.from({ length: 7 }, (_, i) => { const d = new Date(now); d.setDate(now.getDate() - ((now.getDay() + 6) % 7) + i); return d; });
  const face = st.sleeping ? "sleep" : st.happy ? "happy" : "idle";
  return (
    <div className="wv-desk" ref={desk} aria-label="Пример виджета на рабочем столе">
      {p.show === false && <div className="wv-off">Виджет выключен — на рабочем столе его нет.<br />Включите «Виджет на рабочем столе».</div>}
      <div ref={win} className={`wv-win${p.side === "left" ? " side-left" : ""}${p.side === "none" ? " no-maid" : ""}${st.folded ? " folded" : ""}${st.sleeping ? " sleeping" : ""}${p.show === false ? " off" : ""}`}
        style={{ "--accent": a1, "--accent-2": a2, "--wop": opacity, "--maid-w": `${MAID_W[p.size]}px` } as CSSProperties}>
        <div className={`wv-pc${st.plans ? " on" : ""}`}>
          <div className="wv-pc-head"><b>Планы дня</b><span>{wd}, {now.toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}</span></div>
          <div className="wv-pc-days">{week.map((d, i) => <i key={i} className={d.toDateString() === now.toDateString() ? "on" : ""}>{["пн", "вт", "ср", "чт", "пт", "сб", "вс"][i]}<br />{d.getDate()}</i>)}</div>
          <ul>{EX_PLANS.map(([t, w, c], i) => <li key={t} className={i === 0 ? "now" : ""} style={{ "--c": c } as CSSProperties}><b>{t}</b>{w}</li>)}</ul>
        </div>
        <div className="wv-col">
          <div className="wv-perch">
            {bub && <div ref={bubble} key={bub.key} className={`wv-bubble fx-${p.fx}${bub.kind === "say" && p.fx === "festive" && bub.text.includes("{") ? " glow" : ""}`}>
              {bub.kind === "say"
                ? <SayBubble text={bub.text} mode={p.typing} speed={p.typeSpeed} loud={bub.loud && !p.mute} onBeep={() => setBeep((b) => b + 1)} />
                : <AskBubble kind={bub.kind} wait={bub.wait} onEnd={() => bub.kind === "add" ? later(900, () => setBub(null)) : later(400, () => say("Хорошо, оставила оба.", false))} />}
              {beep > 0 && bub.kind === "say" && p.typing === "sound" && <span className="wv-beep" key={beep}>♪</span>}
            </div>}
            <div className="wv-maid"><img src={`/maid/${face}.webp`} alt="" /><span className="wv-zz">z</span><span className="wv-zz b">z</span></div>
          </div>
          <div ref={panel} className={`wv-w${p.xpBar === "event" ? " xp-event" : p.xpBar === "off" ? " xp-off" : ""}${st.xpShow ? " xp-show" : ""}`}>
            <div className="wv-head">
              <span className="wv-clock">10:40</span>
              <span className="wv-date"><span className="wv-day">{day}</span><span className="wv-chips">{chip && <span className="wv-wx">🌧 +2°</span>}<span className={`wv-hol${holHot ? " hot" : ""}${st.arrive === "pins" ? " arrive" : ""}`}>🎂 {hol}</span></span></span>
              <span className="wv-gear"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 12h12" /></svg></span>
              <span className="wv-gear"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M14 4h6v6M20 4l-8 8M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" /></svg></span>
              <span className="wv-xp-tag">ур. 7</span><i className="wv-xp-bar"><b style={{ width: st.fly ? "68%" : "62%" }} /></i>
              {st.fly > 0 && <span className="wv-xp-fly" key={st.fly}>+10 ✦</span>}
            </div>
            <div className="wv-zoom" style={{ zoom: TEXT_ZOOM[p.textSize] }}>
              {s.next !== false && <div className="wv-next">
                <div className="wv-rows">
                <div className="wv-row wv-hero"><i /><b>11:30</b><span><span>Врач</span><em>через 50 мин</em></span></div>
                {p.nextCount > 1 && <>{EX_PLANS.slice(1, p.nextCount).map(([t, w, c]) => <div key={t} className="wv-row" style={{ "--c": c } as CSSProperties}><i /><b>{t}</b><span>{w}</span></div>)}</>}</div>
                <div className="wv-later">Дальше: завтра · 08:00 Спорт</div>
              </div>}
              {s.habits !== false && <>
                <h4>Привычки · {hDone.length}/{habits.length}</h4>
                <ul className="wv-list">{hList.map((h) => {
                  const cls = h.done ? "hdone" : h.id === "h1" && st.habit === "leave" ? "leave" : "";
                  const checked = h.done || (h.id === "h1" && st.habit !== "");
                  return (
                    <li key={h.id} className={`${cls}${h.id === "h1" && st.arrive === "habit" ? " arrive" : ""}`}>
                      <span className={`wv-mark${checked ? " done" : h.need ? " multi" : ""}`}>{checked ? HABIT_TICK : h.need ? <HabitRing n={h.n} need={h.need} /> : null}</span>
                      <span className="t">{h.t}{h.need && <span className="wv-n">{h.n}/{h.need}</span>}</span>
                    </li>
                  );
                })}</ul>
              </>}
              {s.tasks !== false && <>
                <h4>Задачи{hide ? <span className={`wv-count${st.arrive === "count" ? " bump" : ""}`}>{done.length}/{done.length + open.length}</span> : open.length > 3 ? ` · ${open.length}` : ""}</h4>
                <ul className="wv-list">
                  {shownTasks.map((t, i) => {
                    const first = i === 0 && !st.ticked && st.tick !== "";
                    return (
                      <li key={t.t} className={`${first ? st.tick : ""}${t.later && st.arrive === "later" ? " arrive" : ""}`}>
                        <i className={`wv-check${first ? " done" : ""}`}>{first ? "✓" : ""}</i><span className="t">{t.t}</span>
                        {t.due && <span className={`wv-due${t.near ? " near" : ""}`}>{t.due}</span>}
                      </li>
                    );
                  })}
                  {!hide && done.map((t, i) => <li key={t} className={`did${i === 0 && st.arrive === "done" ? " arrive" : ""}`}><i className="wv-check done">✓</i><span className="t">{t}</span></li>)}
                </ul>
                {more > 0 && <span className="wv-more">Ещё {more}</span>}
              </>}
              {s.next === false && s.habits === false && s.tasks === false && <p className="wv-empty">Разделы выключены — на панели только часы</p>}
            </div>
            <div className="wv-spacer" />
            <div className="wv-chat">
              <div className="wv-field">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
                <span>Скажи горничной…</span>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
              </div>
              <span className="wv-mic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg></span>
            </div>
          </div>
          <div className="wv-mini"><span className="mc">10:40</span><span className="mt">{open.length} задач<small>11:30 Врач · через 50 мин</small></span><span className="ring">{open.length}</span></div>
        </div>
      </div>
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
  // Сцена на виджете в «Так это выглядит»: выбор, наведение и кнопки над виджетом проигрывают её заново.
  const [scene, setScene] = useState<Scene>({ name: "say", id: 0, loud: false });
  // Примерка: мышь над вариантом — виджет показывает его, не сохраняя; note — что примеряем (над виджетом).
  const [peek, setPeek] = useState<{ k: keyof WidgetPrefs; v: unknown; note: string } | null>(null);
  const peekWait = useRef(0);
  const [pvMin, setPvMin] = useState(false); // на узком экране: виджет свёрнут в строку
  const [pvBig, setPvBig] = useState(false); // на узком экране: виджет крупнее
  const [gen, setGen] = useState<General | null>(null);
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
  const play = (name: SceneName, loud = true) => { clearTimeout(peekWait.current); setPeek(null); setScene((s) => ({ name, id: s.id + 1, loud })); };
  /** Примерка варианта k: мышь над ним — через 150 мс виджет показывает его и играет сцену; ушла — через 200 мс назад. */
  function peekOf<K extends keyof WidgetPrefs>(k: K, title: string, demo: SceneName) {
    return {
      peek: (peek?.k === k ? peek.v : null) as Required<WidgetPrefs>[K] | null,
      onPeek: (v: Required<WidgetPrefs>[K] | null, text?: string) => {
        clearTimeout(peekWait.current);
        peekWait.current = window.setTimeout(() => {
          if (v === null || v === p![k]) {
            if (peek) { setPeek(null); setScene((s) => ({ name: "none", id: s.id + 1, loud: false })); }
            return;
          }
          setPeek({ k, v, note: `${title} — ${text ?? String(v)}` });
          setScene((s) => ({ name: demo, id: s.id + 1, loud: false }));
        }, v === null ? 200 : 150);
      },
    };
  }
  const shown = (peek ? { ...p, [peek.k]: peek.v } : p) as Required<WidgetPrefs>;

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
      <aside className={`wp-aside${pvMin ? " min" : ""}`}>
        <div className="wp-aside-head">
          <h3>Так это выглядит</h3>
          <span className="wp-peek" role="status">{peek ? `Примеряем: ${peek.note}` : ""}</span>
          <button className="wp-pv-btn" onClick={() => setPvBig((b) => !b)}>{pvBig ? "Мельче" : "Крупнее"}</button>
          <button className="wp-pv-btn" aria-expanded={!pvMin} onClick={() => setPvMin((m) => !m)}>{pvMin ? "Развернуть" : "Свернуть"}</button>
        </div>
        <div className="wp-scenes">{SCENES.map(([n, l]) => <button key={n} onClick={() => play(n)}>{l}</button>)}</div>
        <WidgetPreview p={shown} opacity={peek ? shown.opacity : opacity} scene={scene} big={pvBig} />
      </aside>
      <div className="wp-main">
      {msg && <NoteBar note={msg} onClose={() => say(null)} />}
      <div className="wp-list">
        <section className="card wp-sec reveal">
          <h3>Окно</h3>
          <Setting title="Виджет на рабочем столе" hint={p.show !== false ? "Включён. Пропал с экрана — «Показать снова»" : "Выключен — панели с горничной на экране нет"}
            side={<Toggle label="Виджет на рабочем столе" on={p.show !== false} set={(show) => save({ show })} />} />
          {p.show !== false && <Setting title="Не видно виджета" hint="Вернуть его на экран поверх окон"
            side={<button onClick={() => { void save({ show: true }); say({ text: "Виджет снова на экране." }); }}>Показать снова</button>} />}
          {bridge.tour && <Setting title="Экскурсия по виджету" hint="Горничная заново покажет, где что на панели"
            side={<button onClick={() => { void bridge.tour!().then((r) => say(r?.ok ? { text: "Экскурсия началась — смотрите на виджет." } : { text: "Не получилось: перезапустите программу «Горничная».", bad: true })).catch(() => say({ text: "Не получилось: перезапустите программу «Горничная».", bad: true })); }}>Пройти экскурсию</button>} />}
          <Setting title="Непрозрачность панели" hint="Насколько сквозь панель видно рабочий стол"
            side={<div className="wp-range"><input type="range" min={0.4} max={1} step={0.02} value={opacity} aria-label="Непрозрачность панели" onChange={(e) => setOpacity(Number(e.target.value))}
              onPointerUp={() => save({ opacity })} onKeyUp={() => save({ opacity })} /><b className="wp-val">{Math.round(opacity * 100)}%</b></div>} />
          <Setting title="Положение на экране" hint="Если виджет потерялся или ушёл за край"
            side={<button onClick={() => { void bridge.resetWidget(); say({ text: "Виджет вернулся в правый нижний угол." }); }}>Вернуть в угол</button>} />
        </section>

        <section className="card wp-sec reveal">
          <h3>Горничная</h3>
          <Setting title="Где стоит" side={<Segment label="Где стоит" value={p.side} onPick={(side) => { void save({ side }); play("say"); }} {...peekOf("side", "Где стоит", "say")}
            options={[["left", "Слева"], ["right", "Справа"], ["none", "Скрыть"]]} />} />
          {p.side !== "none" && <Setting title="Размер" side={<Segment label="Размер" value={p.size} onPick={(size) => { void save({ size }); play("say"); }} {...peekOf("size", "Размер", "say")}
            options={[["s", "Меньше"], ["m", "Обычная"], ["l", "Больше"]]} />} />}
        </section>

        <section className="card wp-sec reveal">
          <h3>Что на панели</h3>
          {SECTIONS.map(([k, name]) => (
            <Setting key={k} title={name} side={<Toggle label={name} on={p.sections[k] !== false} set={(on) => save({ sections: { [k]: on } })} />} />
          ))}
          <Setting title="Ближайшие планы" hint="Сколько строк над задачами"
            side={<Segment label="Ближайшие планы" value={p.nextCount} onPick={(nextCount) => save({ nextCount })} {...peekOf("nextCount", "Ближайшие планы", "none")}
              options={[[1, "1 строка"], [3, "3 строки"], [5, "5 строк"]]} />} />
          <Setting title="Планы дня рядом с горничной" hint="Выезжают слева, когда планы меняются или их смотрят"
            side={<Segment label="Планы дня" value={p.plans} onPick={(plans) => { void save({ plans }); play("plans"); }} {...peekOf("plans", "Планы дня", "plans")}
              options={[["list", "Список"], ["off", "Нет"]]} />} />
          <Setting title="Важные даты" hint="За сколько дней значок 🎂 в шапке зажигается"
            side={<Segment label="Важные даты" value={p.dateLead} onPick={(dateLead) => { void save({ dateLead }); play("pins"); }} {...peekOf("dateLead", "Важные даты", "pins")}
              options={[["0", "В тот день"], ["1", "1 день"], ["3", "3 дня"], ["7", "Неделю"]]} />} />
        </section>

        <section className="card wp-sec reveal">
          <h3>Вид панели</h3>
          <Setting title="Цвет" side={<Swatches value={p.accent} onPick={(accent) => { void save({ accent }); play("none"); }} {...peekOf("accent", "Цвет", "none")} />} />
          <Setting title="Размер текста" side={<Segment label="Размер текста" value={p.textSize} onPick={(textSize) => { void save({ textSize }); play("none"); }} {...peekOf("textSize", "Размер текста", "none")}
            options={[["s", "Мельче"], ["m", "Обычный"], ["l", "Крупнее"]]} />} />
          <Setting title="Опыт и уровень в шапке" hint={p.xpBar === "off"
            ? "Полосы и «ур. N» в шапке нет, «+10 ✦» после галочки не летит; опыт всё равно копится"
            : p.xpBar === "event"
            ? "Полоса и «ур. N» появляются на несколько секунд после галочки и при наведении на шапку"
            : "Тонкая полоса под часами и «ур. N» видны всегда; после галочки в полосу летит «+10 ✦»"}
            side={<Segment label="Опыт и уровень в шапке" value={p.xpBar} onPick={(xpBar) => { void save({ xpBar }); play("xp"); }} {...peekOf("xpBar", "Опыт в шапке", "xp")}
              options={[["always", "Всегда"], ["event", "По событию"], ["off", "Нет"]]} />} />
        </section>

        <section className="card wp-sec reveal">
          <h3>Задачи</h3>
          <Setting title="Сколько задач видно" hint="От 1 до 500. Больше — кнопка «Ещё» в конце списка"
            side={<TaskCount value={p.taskCount ?? 100} onSave={(taskCount) => save({ taskCount })} />} />
          <Setting title="Сделанные задачи"
            side={<Segment label="Сделанные задачи" value={p.doneTasks} onPick={(doneTasks) => { void save({ doneTasks }); play("tick"); }} {...peekOf("doneTasks", "Сделанные задачи", "tick")}
              options={[["keep", "Остаются", "Остаются в списке бледными"], ["hide", "Улетают", "Улетают, счётчик сделанного"]]} />} />
          <Setting title="Дальние задачи" hint="Срок дальше недели"
            side={<Segment label="Дальние задачи" value={p.laterTasks} onPick={(laterTasks) => { void save({ laterTasks }); play("later"); }} {...peekOf("laterTasks", "Дальние задачи", "later")}
              options={[["hide", "Скрывать", "Скрывать до срока"], ["show", "Все", "Показывать все"]]} />} />
          <Setting title="Отмеченные сегодня привычки"
            hint={p.doneHabits === "hide" ? "Снять ошибочную отметку можно на сайте: «Сегодня» → «Каждый день»." : undefined}
            side={<Segment label="Отмеченные привычки" value={p.doneHabits} onPick={(doneHabits) => { void save({ doneHabits }); play("habit"); }} {...peekOf("doneHabits", "Отмеченные привычки", "habit")}
              options={[["dim", "Бледным", "Внизу бледным"], ["hide", "Не показывать"]]} />} />
        </section>

        <section className="card wp-sec reveal">
          <h3>Облачко</h3>
          <Setting title="Звуки" hint="Все звуки виджета"
            side={<Toggle label="Звуки" on={!p.mute} set={(on) => { void save({ mute: !on }); play("say"); setHeard(""); }} />} />
          {bridge.soundTest && <Setting title="Громкость" hint="Все звуки виджета; «Тест» сыграет их по очереди"
            side={<div className="wp-range">
              <input type="range" min={0} max={150} step={5} value={volume} aria-label="Громкость звуков виджета" onChange={(e) => setVolume(Number(e.target.value))}
                onPointerUp={() => save({ volume })} onKeyUp={() => save({ volume })} />
              <b className="wp-val">{volume}%</b>
              <button onClick={() => void testSound()}>Тест</button>
            </div>}>
            {heard && <p className="muted small wp-foot" role="status">{heard}</p>}
          </Setting>}
          <Setting title="Звук облачка" hint="Когда облачко появляется"
            side={<Segment label="Звук облачка" value={p.popSound} onPick={(popSound) => { void save({ popSound }); play("say"); }} {...peekOf("popSound", "Звук облачка", "say")}
              options={[["bubble", "Пузырёк"], ["chime", "Колокольчик"], ["off", "Без звука"]]} />} />
          <Setting title="Текст в облачке"
            side={<Segment label="Текст в облачке" value={p.typing} onPick={(typing) => { void save({ typing }); play("say"); }} {...peekOf("typing", "Текст в облачке", "say")}
              options={[["sound", "Со звуком", "Печатает со звуком", "по буквам, с тихим «бип»"], ["quiet", "Тихо", "Печатает тихо", "по буквам, без звука"], ["off", "Целиком", "Сразу целиком", "весь ответ разом"]]} />} />
          {p.typing !== "off" && <Setting title="Скорость печати"
            side={<Segment label="Скорость печати" value={p.typeSpeed} onPick={(typeSpeed) => { void save({ typeSpeed }); play("say"); }} {...peekOf("typeSpeed", "Скорость печати", "say")}
              options={[["slow", "Медленно", "", "22 буквы в секунду"], ["normal", "Обычно", "", "35 букв в секунду"], ["fast", "Быстро", "", "60 букв в секунду"]]} />} />}
          <Setting title="Эффекты" hint="Слова с характером, превращения облачка, походка букв"
            side={<Segment label="Эффекты" value={p.fx} onPick={(fx) => { void save({ fx }); play("fx"); }} {...peekOf("fx", "Эффекты", "fx")}
              options={[["quiet", "Тихо", "", "без эффектов, ровный текст"], ["normal", "Обычно", "", "не чаще одной реплики из трёх"], ["festive", "Празднично", "", "в каждой подходящей реплике"]]} />} />
        </section>

        <section className="card wp-sec reveal">
          <h3>Если не ответить</h3>
          <Setting title="Вопрос «добавить?»" hint="Сама жмёт «Не надо» через; ▶ — показать на виджете"
            side={<div className="wp-side"><button className="wp-play" aria-label="Показать вопрос «добавить?» на виджете" onClick={() => play("add")}>▶</button>
              <Segment label="«Не надо» через" value={p.proposalWait} onPick={(proposalWait) => { void save({ proposalWait }); play("add"); }} {...peekOf("proposalWait", "«Не надо» через", "add")}
                options={[[6, "6 с"], [12, "12 с"], [20, "20 с"], [30, "30 с"]]} /></div>} />
          <Setting title="План на занятое время" hint="Сама жмёт «Оставить» через; ▶ — показать на виджете"
            side={<div className="wp-side"><button className="wp-play" aria-label="Показать план на занятое время на виджете" onClick={() => play("clash")}>▶</button>
              <Segment label="«Оставить» через" value={p.clashWait} onPick={(clashWait) => { void save({ clashWait }); play("clash"); }} {...peekOf("clashWait", "«Оставить» через", "clash")}
                options={[[5, "5 с"], [10, "10 с"], [20, "20 с"], [30, "30 с"]]} /></div>} />
        </section>

        <section className="card wp-sec reveal">
          <h3>Сон</h3>
          <Setting title="Засыпает, если вас нет" hint={p.napAfter ? "Компьютер не трогали — дремлет и молчит, уведомления копит в ящике" : "Не спит, даже если вы ушли"}
            side={<Segment label="Засыпает через" value={p.napAfter} onPick={(napAfter) => { void save({ napAfter }); play("sleep"); }} {...peekOf("napAfter", "Засыпает через", "sleep")}
              options={[[5, "5 мин"], [15, "15 мин"], [30, "30 мин"], [60, "Час"], [0, "Не засыпать"]]} />} />
          {p.napAfter !== 0 && <>
            <Setting title="Ночью засыпает быстрее" hint="После отбоя — уже через 3 минуты"
              side={<Toggle label="Ночью засыпает быстрее" on={p.napNight} set={(napNight) => save({ napNight })} />} />
            {/* Подъём и отбой с 20.11.2026 — в «Персонализации → О вас», одни на все компьютеры (виджет берёт их с сервера). */}
            <Setting title="Подъём и отбой" hint="Теперь в «Персонализации → О вас» — одни на все компьютеры"
              side={<button type="button" className="link" onClick={() => navigate("/persona")}>Открыть</button>} />
            <Setting title="Сворачивать панель во сне" hint="Засыпая, сворачивает панель в карточку, проснувшись — разворачивает"
              side={<Toggle label="Сворачивать панель во сне" on={p.napFold} set={(napFold) => { void save({ napFold }); play("sleep"); }} />} />
            <Setting title="Рассказывать, что было" hint="Проснувшись, пересказывает, что пришло, пока вас не было"
              side={<Toggle label="Рассказывать, что было" on={p.napRecap} set={(napRecap) => { void save({ napRecap }); play("sleep"); }} />} />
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
