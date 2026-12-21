import type { BarLook } from "../winframe";
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Card, Empty, LoadError, NoteBar, Spinner, useNote } from "../components";
import { todayKey } from "../format";
import { navigate } from "../router";
import { refusedPrefs, shownChip } from "../widgetprefs";
import { EX_NAP, EX_PLANS, EX_SAME_TIME, MAID_W, reminderExample, TEXT_ZOOM, TYPE_CPS, WIDGET_ACCENT } from "../widgetdemo/look";
import { changeGroup, exampleGroup, GROUP_HOLD_MS, otherHabits } from "../widgetdemo/group";
import { CourseMeter, type GroupLook, GroupRow, HABIT_TICK, HEAD_GEARS, HabitRing, HabitTime, ICON_HISTORY, ICON_MIC, ICON_PLUS, LaterHabits, MiniWidget, PlanRows, WidgetFlame } from "../widgetdemo/parts";
import { WidgetSection } from "../widgetdemo/WidgetSection";
import { TaskLists } from "../widgetdemo/TaskLists";
import { exampleTaskGroups } from "../widgetdemo/taskGroups";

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
  accent?: Accent; textSize?: "s" | "m" | "l"; taskCount?: number; doneHabits?: "dim" | "hide";
  taskReminder?: boolean; napDay?: boolean; popSound?: Pop;
  xpBar?: "always" | "event" | "off"; fx?: "quiet" | "normal" | "festive";
  weatherChip?: "noon" | "day" | "off";
  /** Громкость звуков виджета, % (0…150, по умолчанию 50; 100 — как было до настройки; desktop/renderer/course.js sfxLevel). */
  volume?: number;
}
type Pop = "bubble" | "chime" | "off";
/** Общее программы на ПК (раньше — только в меню значка у часов). */
// keysNote — сочетание, пришедшее из учётной записи (правили на другом ПК), здесь занято другой программой: осталось прежнее.
export interface General { autostart: boolean; canAutostart: boolean; keys: { quick: string }; error?: string; keysNote?: string }
type GeneralPatch = Partial<Pick<General, "autostart" | "keys">>;
type Accent = "violet" | "blue" | "green" | "pink" | "amber";
interface Bridge {
  widget(): Promise<WidgetPrefs | null>;
  saveWidget(patch: WidgetPrefs): Promise<WidgetPrefs | null>;
  resetWidget(): Promise<void>;
  // В старых версиях программы этого нет — тогда раздела «Программа» на странице нет.
  general?(): Promise<General | null>;
  saveGeneral?(patch: GeneralPatch): Promise<General | null>;
  // Обновление программы (desktop/src/updates.js); в старых версиях нет — строки «Версия программы» тогда нет.
  update?(): Promise<Upd | null>;
  checkUpdate?(): Promise<Upd | null>;
  installUpdate?(): Promise<Upd | null>;
  setAutoUpdate?(enabled: boolean): Promise<Upd | null>;
  onUpdate?(cb: (s: Upd) => void): () => void;
  // Настройки виджета пришли из учётной записи (правили на другом ПК) — перечитать; в прежних версиях нет. Возвращает отписку.
  onWidgetPrefs?(cb: () => void): () => void;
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
  // Учёт времени за ПК на этом компьютере (И-03, screens/PcTracking.tsx; main.js app:tracker-*): выключатель — ответ на вопрос о
  // согласии (решение 62), пауза на час. В прежних версиях нет — тогда выключатель только в программе.
  tracker?(): Promise<TrackerState | null>;
  saveTracker?(patch: { enabled?: boolean; pause?: boolean }): Promise<(TrackerState & { error?: string; saveError?: string }) | null>;
  onTracker?(cb: (s: TrackerState) => void): () => void;
}
/** Учёт времени на этом ПК: включён ли, ответ на вопрос («ask», «yes», «no»; null — программа стояла до вопроса), конец паузы. */
export interface TrackerState { enabled: boolean; consent: "ask" | "yes" | "no" | null; pauseUntil: string | null }
interface Upd {
  version: string; status: "idle" | "checking" | "latest" | "available" | "downloading" | "waiting" | "ready" | "error" | "dev";
  next?: string; percent?: number; error?: string; auto?: boolean; silent?: boolean;
}
/** Подсказка под «Версия программы» по состоянию обновления. */
function updHint(u: Upd): string {
  const v = `Сейчас ${u.version}`;
  switch (u.status) {
    case "checking": return `${v} · проверяем…`;
    case "latest": return `${v} · обновлений нет`;
    case "available": return `${v} · есть новая ${u.next}`;
    case "downloading": return `Скачиваем ${u.next ?? "новую версию"}… ${Math.round(u.percent ?? 0)} %`;
    case "waiting": return `${v} · версия ${u.next} скачана`;
    case "ready": return "Устанавливаем обновление. Программа перезапустится сама.";
    case "error": return `${v} · ${u.error ?? "не получилось проверить"}`;
    case "dev": return `${v} · обновляется только установленная программа`;
    default: return v;
  }
}
declare global {
  interface Window { maidDesktop?: Bridge }
}
export const desktop = () => window.maidDesktop;

/** «Настройки → Программа → Вход и устройства». В браузере нет карточки, в старой программе нет переключателя. */
export function UpdateCard() {
  const bridge = desktop();
  const [upd, setUpd] = useState<Upd | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!bridge?.update) return;
    let active = true;
    let received = false;
    const off = bridge.onUpdate?.((state) => { received = true; setUpd(state); });
    void bridge.update().then((u) => {
      if (!active || received) return;
      setUpd(u);
      if (u && (u.status === "idle" || u.status === "error")) void bridge.checkUpdate?.().catch(() => null);
    }).catch(() => { if (active && !received) setProblem("Не удалось узнать версию программы."); });
    return () => { active = false; off?.(); };
  }, [bridge, retry]);
  if (!bridge?.update) return null;
  if (!upd) return problem ? <LoadError error={problem} onRetry={() => { setProblem(""); setRetry((t) => t + 1); }} /> : null;
  async function changeAuto(enabled: boolean) {
    setSaving(true);
    setProblem("");
    try {
      const state = await bridge?.setAutoUpdate?.(enabled);
      if (state?.auto !== enabled) throw new Error();
      setUpd(state);
    } catch {
      setProblem("Не удалось сохранить настройку. Попробуйте ещё раз.");
    } finally { setSaving(false); }
  }
  function run(install: boolean) {
    setProblem("");
    const task = install ? bridge?.installUpdate?.() : bridge?.checkUpdate?.();
    void task?.catch(() => setProblem(install ? "Не удалось запустить обновление." : "Не удалось проверить обновления."));
  }
  return <UpdateRows upd={upd} saving={saving} problem={problem} run={run}
    change={bridge.setAutoUpdate ? (enabled) => void changeAuto(enabled) : undefined} />;
}

export function UpdateRows({ upd, saving, problem, run, change }: {
  upd: Upd; saving: boolean; problem: string; run: (install: boolean) => void; change?: (enabled: boolean) => void;
}) {
  const busy = saving || ["checking", "downloading", "ready"].includes(upd.status);
  const install = upd.status === "available" || upd.status === "waiting";
  const label = "Автоматически обновлять программу";
  return (
    <Card className="set-card">
      <div className="set-row">
        <div className="set-row-text">
          <b>Программа на компьютере</b>
          <span role={upd.status === "error" ? "alert" : "status"}>{updHint(upd)}</span>
        </div>
        {upd.status !== "dev" && <div className="set-row-side">
          <button type="button" disabled={busy} onClick={() => run(false)}>Проверить</button>
          {install && <button type="button" className="primary" disabled={busy} onClick={() => run(true)}>
            {upd.status === "waiting" ? "Установить сейчас" : `Обновить до ${upd.next}`}
          </button>}
        </div>}
      </div>
      {change && upd.auto !== undefined && upd.status !== "dev" && <div className="set-row">
        <div className="set-row-text">
          <b>{label}</b>
          <span>{upd.auto
            ? "Обновления скачиваются в фоновом режиме. Сверните главное окно, и программа перезапустится после 5 минут бездействия на этом ПК. Если есть черновик, установка подождёт."
            : "Программа проверяет обновления. Установку запускаете вы."}</span>
        </div>
        <div className="set-row-side">
          <Toggle label={label} on={upd.auto} set={change} disabled={saving || upd.status === "ready"} />
        </div>
      </div>}
      {problem && <NoteBar note={{ bad: true, text: problem }} />}
    </Card>
  );
}

// Те же значения по умолчанию, что у виджета (desktop/renderer/widget.js, cfg).
const DEFAULTS: Required<WidgetPrefs> = {
  show: true, opacity: 0.92, side: "right", size: "m", sections: { next: true, habits: true, tasks: true },
  plans: "list", dateLead: "1", doneTasks: "keep", laterTasks: "hide", proposalWait: 12, clashWait: 10, mute: false, typing: "sound", typeSpeed: "normal",
  accent: "violet", textSize: "m", taskCount: 100, doneHabits: "dim",
  taskReminder: true, napDay: true, popSound: "bubble", xpBar: "always", fx: "normal",
  weatherChip: "off", volume: 50,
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
function Toggle({ on, set, label, disabled }: { on: boolean; set: (on: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`wp-toggle${on ? " on" : ""}`} onClick={() => set(!on)}><i /></button>;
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
// Сами числа — в widgetdemo/look.ts: они общие с копией виджета на экране «Возможности» (widgetdemo/WidgetDemo.tsx).
export { MAID_W, TEXT_ZOOM, WIDGET_ACCENT };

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

export type SceneName = "none" | "say" | "fx" | "tick" | "habit" | "later" | "taskReminder" | "pins" | "xp" | "plans" | "add" | "clash" | "nap" | "mini" | "sameTime" | "taskGroups";
interface Scene { name: SceneName; id: number; loud: boolean }
/** Кнопки сцен над виджетом. */
const SCENES: [SceneName, string][] = [["say", "Ещё реплику"], ["tick", "Отметить задачу"], ["add", "Вопрос «добавить?»"], ["nap", "Вздремнуть"], ["mini", "Мини-вид"], ["plans", "Планы дня"], ["sameTime", "Одно время"], ["taskGroups", "Группы задач"]];

const EX_CLOCK = "10:40";
const EX_DATES = [{ when: "Завтра", what: "День рождения мамы 🎂", days: 1 }, { when: "Через 5 дней", what: "Годовщина свадьбы", days: 5 }];
const EX_HABITS = [{ id: "h1", t: "Зарядка", time: "11:00", streak: 8 }, { id: "h2", t: "Пить воду", n: 5, need: 8 },
  { id: "h3", t: "Витамины", time: "09:00", course: 30, days: 12 }];
const EX_TASKS: { t: string; due?: string; near?: boolean; later?: boolean }[] = [{ t: "Купить хлеб" }, { t: "Оплатить свет", due: "завтра", near: true },
  { t: "Записаться к стоматологу", due: "пт 20:00" }, { t: "Вернуть книгу в библиотеку" }, { t: "Помыть окна", due: "пт" }];
const EX_DONE = "Пить Аевит";
// «Ещё реплику» показывает разные ответы по кругу. {слово} — слово с характером («Эффекты»).
const SAYS = [
  "Доброе утро! В 11:30 врач, в 14:30 созвон.",
  "Зарядка шестой день подряд — так {держать!}",
  reminderExample("Привычка", EX_HABITS[0], "Спасибо"),
  reminderExample("Задача", EX_TASKS[0], "Хорошо"),
  reminderExample("Привычка", EX_HABITS[1], "Окей"),
];

// Отметка привычки (HABIT_TICK, HabitRing), значки шапки и строки ввода — общие с копией на «Возможностях»: widgetdemo/parts.tsx.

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
        <div className="wv-acts"><span className={done ? "pressed" : ""}><i style={{ transform: `scaleX(${filled})` }} />Оставить</span><span className="yes">➜ Сдвинуть на 15:00</span></div>
      </>}
      <div className="wv-ask-hint">{hint}</div>
    </div>
  );
}

type Bub = { key: number; kind: "say"; text: string; loud: boolean; reminder?: ReturnType<typeof reminderExample>; pose?: string } | { key: number; kind: "add" | "clash"; wait: number };
const ST0 = { tick: "" as "" | "check" | "leave" | "fill" | "fly", ticked: false, habit: "" as "" | "check" | "leave", habitTicked: false,
  arrive: "" as "" | "done" | "count" | "habit" | "later" | "pins", xpShow: false, fly: 0, nap: "" as "" | "sleep" | "wake", folded: false, plans: false, sameTime: false, happy: false };

/** Живой виджет: p — что показать (выбранное или примеряемое), scene — какую сцену проиграть. */
function WidgetPreview({ p, opacity, scene, big }: { p: Required<WidgetPrefs>; opacity: number; scene: Scene; big: boolean }) {
  const [st, setSt] = useState(ST0);
  const { sameTime } = st;
  const plans = sameTime ? EX_SAME_TIME : EX_PLANS;
  const clock = sameTime ? plans[0].time : EX_CLOCK;
  const [example, setExample] = useState(() => exampleGroup(todayKey()));
  // Отметки в копии виджета остаются в текущей сцене. Настройки и данные пользователя не меняются.
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [laterOpen, setLaterOpen] = useState(false);
  const [checkedTasks, setCheckedTasks] = useState<Record<string, boolean>>({});
  const group: GroupLook = { ...example, done: example.rows.filter((h) => h.done).length, total: example.rows.length };
  const groupToggle = useRef<HTMLButtonElement>(null);
  const interactive = p.show !== false && p.sections.habits !== false && !st.folded;
  useEffect(() => {
    if (!example.celebrating) return;
    const finish = () => {
      const toggle = groupToggle.current;
      if (toggle?.parentElement?.nextElementSibling?.contains(document.activeElement)) toggle.focus({ preventScroll: true });
      setExample((g) => changeGroup(g, "finish"));
    };
    if (!interactive || matchMedia("(prefers-reduced-motion: reduce)").matches) return finish();
    const timer = setTimeout(finish, GROUP_HOLD_MS);
    return () => clearTimeout(timer);
  }, [example.celebrating, interactive]);
  const [bub, setBub] = useState<Bub | null>(null);
  const [beep, setBeep] = useState(0);
  const desk = useRef<HTMLDivElement>(null), win = useRef<HTMLDivElement>(null), panel = useRef<HTMLDivElement>(null), bubble = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);
  const line = useRef(0);
  const later = (ms: number, f: () => void) => { timers.current.push(window.setTimeout(f, ms)); };
  const set = (patch: Partial<typeof ST0>) => setSt((s) => ({ ...s, ...patch }));
  const say = (value: string | ReturnType<typeof reminderExample>, loud: boolean, pose?: string) => {
    const body = typeof value === "string" ? { text: value, pose } : { text: value.text, reminder: value, pose: "remind" };
    setBub({ key: Date.now() + Math.random(), kind: "say", ...body, loud });
    if (loud && !p.mute) pop(p.popSound);
  };
  const acknowledge = () => {
    const reply = bub?.kind === "say" && bub.reminder?.reply;
    if (!reply) return setBub(null);
    say(reply.text, false, reply.pose);
    later(2400, () => setBub(null));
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
    setBub((prev) => prev?.kind === "say" && prev.pose ? null : prev);
    setSt(ST0);
    setExample(exampleGroup(todayKey()));
    setLaterOpen(false);
    setCounts({});
    setCheckedTasks({});
    const loud = scene.loud;
    const tasksOn = p.sections.tasks !== false, habitsOn = p.sections.habits !== false;
    switch (scene.name) {
      case "taskGroups":
        say(tasksOn ? "Щёлкните правой кнопкой по задаче, чтобы перенести её, или по группе, чтобы выбрать значок, цвет и стиль." : "Задачи на панели выключены.", false);
        break;
      case "say": say(SAYS[line.current++ % SAYS.length], loud); break;
      case "taskReminder": say(reminderExample("Задача", EX_TASKS[0], "Спасибо"), false); break;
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
      case "nap":
        setBub(null);
        set({ nap: "sleep" });
        later(8000, () => setSt((s) => s.nap === "sleep" ? { ...s, nap: "" } : s));
        break;
      case "mini":
        setBub(null);
        set({ folded: true });
        later(4200, () => setSt(ST0));
        break;
      case "sameTime":
        setBub(null);
        set({ sameTime: true, folded: p.sections.next === false });
        if (p.sections.next !== false) later(2800, () => set({ folded: true }));
        later(7000, () => setSt(ST0));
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
    if (panel.current) ro.observe(panel.current);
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
  const habits = EX_HABITS.map((h) => {
    const n = counts[h.id] ?? (h.id === "h1" && st.habitTicked ? 1 : h.n ?? 0);
    return { ...h, n, done: n >= (h.need ?? 1) };
  });
  const hDone = habits.filter((h) => h.done);
  const hList = (peek: boolean) => [...habits.filter((h) => !h.done), ...(p.doneHabits === "hide" && !peek ? [] : hDone)];
  const farDue = new Date(now.getTime() + 20 * 864e5).toLocaleDateString("ru-RU", { day: "numeric", month: "short" }).replace(".", "");
  const tasks: typeof EX_TASKS = [...EX_TASKS, ...(p.laterTasks === "show" ? [{ t: "Сдать отчёт", due: farDue, later: true }] : []), { t: EX_DONE }];
  const isDone = ({ t }: { t: string }) => checkedTasks[t] ?? (t === EX_DONE || (t === EX_TASKS[0].t && st.ticked));
  const open = tasks.filter((t) => !isDone(t));
  const done = tasks.filter(isDone);
  const shownTasks = open.slice(0, p.taskCount), more = open.length - shownTasks.length;
  const hide = p.doneTasks === "hide";
  const taskButton = (t: string, checked: boolean) => p.show && !st.folded && (
    <button type="button" className="wv-group-action" aria-label={t} aria-pressed={checked}
      disabled={t === EX_TASKS[0].t && !!st.tick} onClick={() => setCheckedTasks((prev) => ({ ...prev, [t]: !checked }))} />
  );
  const week = Array.from({ length: 7 }, (_, i) => { const d = new Date(now); d.setDate(now.getDate() - ((now.getDay() + 6) % 7) + i); return d; });
  const sleeping = st.nap === "sleep" && p.napDay && p.show && p.side !== "none";
  const talking = bub?.kind === "say" ? bub.pose : undefined;
  const face = sleeping ? EX_NAP.pose : st.nap === "wake" ? EX_NAP.wake : st.happy ? "happy" : talking ?? "idle";
  const wake = () => {
    set({ nap: "wake" });
    say(EX_NAP.joke, scene.loud);
    later(4200, () => { set({ nap: "" }); setBub(null); });
  };
  return (
    <div className="wv-desk" ref={desk} aria-label="Пример виджета на рабочем столе">
      {p.show === false && <div className="wv-off">Виджет выключен — на рабочем столе его нет.<br />Включите «Виджет на рабочем столе».</div>}
      <div ref={win} className={`wv-win${p.side === "left" ? " side-left" : ""}${p.side === "none" ? " no-maid" : ""}${st.folded ? " folded" : ""}${sleeping ? " sleeping" : ""}${p.show === false ? " off" : ""}${sameTime && p.fx !== "quiet" ? " wv-join-plans" : ""}`}
        style={{ "--accent": a1, "--accent-2": a2, "--wop": opacity, "--maid-w": `${MAID_W[p.size]}px` } as CSSProperties}>
        <div className={`wv-pc${st.plans ? " on" : ""}`}>
          <div className="wv-pc-head"><b>Планы дня</b><span>{wd}, {now.toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}</span></div>
          <div className="wv-pc-days">{week.map((d, i) => <i key={i} className={d.toDateString() === now.toDateString() ? "on" : ""}>{["пн", "вт", "ср", "чт", "пт", "сб", "вс"][i]}<br />{d.getDate()}</i>)}</div>
          <ul>{EX_PLANS.map((plan, i) => <li key={plan.time} className={i === 0 ? "now" : ""} style={{ "--c": plan.color } as CSSProperties}><b>{plan.time}</b>{plan.title}</li>)}</ul>
        </div>
        <div className="wv-col" onClickCapture={sleeping ? wake : undefined}>
          <div className="wv-perch">
            {bub && <div ref={bubble} key={bub.key} className={`wv-bubble fx-${p.fx}${bub.kind === "say" && p.fx === "festive" && bub.text.includes("{") ? " glow" : ""}`}>
              {bub.kind === "say"
                ? <>
                  {bub.reminder && <div className="wv-label">{bub.reminder.label}</div>}
                  <SayBubble text={bub.text} mode={p.typing} speed={p.typeSpeed} loud={bub.loud && !p.mute} onBeep={() => setBeep((b) => b + 1)} />
                  {bub.reminder && <div className="wv-acts"><button type="button" onClick={acknowledge}>{bub.reminder.acts[0]}</button></div>}
                </>
                : <AskBubble kind={bub.kind} wait={bub.wait} onEnd={() => bub.kind === "add" ? later(900, () => setBub(null)) : later(400, () => say("Хорошо, оставила оба.", false))} />}
              {beep > 0 && bub.kind === "say" && p.typing === "sound" && <span className="wv-beep" key={beep}>♪</span>}
            </div>}
            <div className="wv-maid">
              <img src={`/maid/${face}.webp`} alt="" /><span className="wv-zz">z</span><span className="wv-zz b">z</span>
              {sleeping && <button className="wv-wake" aria-label="Разбудить Рину" title="Разбудить Рину" />}
            </div>
          </div>
          <div ref={panel} className={`wv-w${p.xpBar === "event" ? " xp-event" : p.xpBar === "off" ? " xp-off" : ""}${st.xpShow ? " xp-show" : ""}`}>
            <div className="wv-head">
              <span className="wv-clock">{clock}</span>
              <span className="wv-date"><span className="wv-day">{day}</span><span className="wv-chips">{chip && <span className="wv-wx">🌧 +2°</span>}<span className={`wv-hol${holHot ? " hot" : ""}${st.arrive === "pins" ? " arrive" : ""}`}>🎂 {hol}</span></span></span>
              {HEAD_GEARS}
              <span className="wv-xp-tag">ур. 7</span><i className="wv-xp-bar"><b style={{ width: st.fly ? "68%" : "62%" }} /></i>
              {st.fly > 0 && <span className="wv-xp-fly" key={st.fly}>+10 ✦</span>}
            </div>
            <div className="wv-zoom" style={{ zoom: TEXT_ZOOM[p.textSize] }}>
              {s.next !== false && <PlanRows plans={plans} clock={clock} sub={sameTime ? "сейчас" : "через 50 мин"} now={sameTime}
                key={scene.id} interactive={p.show && !st.folded} />}
              {s.habits !== false && <WidgetSection key={`habits-${scene.id}`} kind="habits" interactive={interactive}
                done={hDone.length + group.done} total={habits.length + group.total} afterGroup={group.celebrating}>
                {(peek) => <ul className="wv-list">{hList(peek).map((h) => {
                  const cls = h.done ? "hdone" : h.id === "h1" && st.habit === "leave" ? "leave" : "";
                  const checked = h.done || (h.id === "h1" && st.habit !== "");
                  return (
                    <li key={h.id} className={`${cls}${h.id === "h1" && st.arrive === "habit" ? " arrive" : ""}`}>
                      <span className={`wv-mark${checked ? " done" : h.need ? " multi" : ""}`}>{checked ? HABIT_TICK : h.need ? <HabitRing n={h.n} need={h.need} /> : null}</span>
                      <span className="t">{h.t}{h.need && <span className="wv-n">{h.n}/{h.need}</span>}{h.streak && <WidgetFlame streak={h.streak + Number(h.done)} />}</span>
                      {h.course && <CourseMeter days={h.days + Number(h.done)} total={h.course} />}
                      <HabitTime time={h.time} clock={clock} />
                      {interactive && <button type="button" className="wv-group-action" aria-label={h.need ? `${h.t}, ${h.n} из ${h.need}` : h.t}
                        aria-pressed={h.done || (h.n ? "mixed" : false)} disabled={h.id === "h1" && !!st.habit}
                        onClick={() => setCounts((prev) => ({ ...prev, [h.id]: h.n + (h.done ? -1 : 1) }))} />}
                    </li>
                  );
                })}<GroupRow g={group} toggleRef={groupToggle} clock={clock}
                  onAction={interactive ? (action) => setExample((g) => changeGroup(g, action)) : undefined} />
                  <LaterHabits items={otherHabits(todayKey(now))} open={laterOpen} onToggle={interactive ? () => setLaterOpen((open) => !open) : undefined} />
                </ul>}
              </WidgetSection>}
              {s.tasks !== false && <WidgetSection key={`tasks-${scene.id}`} kind="tasks" interactive={p.show && !st.folded}
                grouped={scene.name === "taskGroups"} done={done.length} total={tasks.length}>
                {(peek) => <>
                <TaskLists groups={scene.name === "taskGroups" ? exampleTaskGroups() : undefined} interactive={p.show && !st.folded}
                  tasks={[...open, ...done].map(t => ({ ...t, done: isDone(t), hidden: isDone(t) ? hide && !peek : !shownTasks.includes(t),
                    group_id: t === EX_TASKS[1] || t === EX_TASKS[4] ? 1 : 0 }))}>
                  {(t, events) => {
                    if (t.done) return <li key={t.t} className={`did${t.t === EX_TASKS[0].t && st.arrive === "done" ? " arrive" : ""}`}><i className="wv-check done">✓</i><span className="t">{t.t}</span>{taskButton(t.t, true)}</li>;
                    const first = t.t === EX_TASKS[0].t && !st.ticked && st.tick !== "";
                    return (
                      <li key={t.t} {...events} className={`${first ? st.tick : ""}${t.later && st.arrive === "later" ? " arrive" : ""}`}>
                        <i className={`wv-check${first ? " done" : ""}`}>{first ? "✓" : ""}</i><span className="t">{t.t}</span>
                        {t.due && <span className={`wv-due${t.near ? " near" : ""}`}>{t.due}</span>}
                        {taskButton(t.t, false)}
                      </li>
                    );
                  }}
                </TaskLists>
                {scene.name !== "taskGroups" && more > 0 && <span className="wv-more">Ещё {more}</span>}
                </>}
              </WidgetSection>}
              {s.next === false && s.habits === false && s.tasks === false && <p className="wv-empty">Разделы выключены — на панели только часы</p>}
            </div>
            <div className="wv-spacer" />
            <div className="wv-chat">
              <div className="wv-field">
                {ICON_PLUS}
                <span>Скажи горничной…</span>
                {ICON_HISTORY}
              </div>
              <span className="wv-mic">{ICON_MIC}</span>
            </div>
            {/* Ручка высоты панели, как #grip виджета (ревью Д-02): полоска 36×4 внизу по центру; в копии не тянется. */}
            <span className="wv-grip" aria-hidden="true" />
          </div>
          <MiniWidget plans={plans} clock={clock} day={todayKey(now)} habitDone={hDone.length + group.done} habitTotal={habits.length + group.total} />
        </div>
      </div>
    </div>
  );
}

export function Widget() {
  const bridge = desktop();
  const [p, setP] = useState<Required<WidgetPrefs> | null>(null);
  const [canNap, setCanNap] = useState(false);
  const [canRemindTask, setCanRemindTask] = useState(false);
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
  const [volume, setVolume] = useState(DEFAULTS.volume); // ползунок «Громкость» до отпускания (сохраняется, как «Непрозрачность», по отпусканию)
  const [heard, setHeard] = useState(""); // что сказал [Тест] громкости — строкой под ползунком

  // Виджет показали значком программы в шапке окна (App.tsx showWidget) — переключатель «Виджет на рабочем столе» это видит.
  useEffect(() => {
    const on = () => setP((x) => (x ? { ...x, show: true } : x));
    addEventListener("maid:widget-shown", on);
    return () => removeEventListener("maid:widget-shown", on);
  }, []);
  // Настройки виджета хранятся в учётной записи (И-02): правку с другого ПК программа взяла — экран показывает её сразу.
  useEffect(() => bridge?.onWidgetPrefs?.(() => setAgain((n) => n + 1)), [bridge]);
  useEffect(() => {
    if (!bridge) return;
    // Программа не ответила — причина и «Повторить» вместо вечной крутилки.
    bridge.widget().then((w) => {
      const all = fromProgram(w);
      // Программа отдаёт поддерживаемые флаги даже до первого изменения настроек.
      setCanNap(typeof w?.napDay === "boolean");
      setCanRemindTask(typeof w?.taskReminder === "boolean");
      setP(all);
      setOpacity(all.opacity);
      setVolume(all.volume);
      setError("");
    }).catch((e) => setError((e as Error)?.message || "программа «Горничная» не ответила"));
    void bridge.general?.().then(setGen).catch(() => null);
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
  async function saveGen(patch: GeneralPatch) {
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
        <div className="wp-scenes">{SCENES.map(([n, l]) => n === "nap" && (!canNap || !p.napDay || !p.show || p.side === "none") ? null : <button key={n} onClick={() => play(n)}>{l}</button>)}</div>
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
          {canRemindTask && <Setting title="Задачи на сегодня" hint="В середине дня между подъёмом и отбоем Рина соберёт задачи со сроком сегодня в одно облачко."
            side={<Toggle label="Задачи на сегодня" on={p.taskReminder} set={(taskReminder) => { void save({ taskReminder }); play(taskReminder ? "taskReminder" : "none"); }} />} />}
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
          {canNap ? <>
            <Setting title="От отбоя до подъёма" hint="Рина спит в виджете. Панель не сворачивается, важные напоминания приходят как обычно. Время можно изменить в разделе «Рина → Персонализация → О вас»."
              side={<button onClick={() => navigate("/persona")}>Изменить время</button>} />
            <Setting title="Дневная дремота" hint="Иногда Рина дремлет пару минут. Щелчок по виджету разбудит её, и она отшутится."
              side={<Toggle label="Дневная дремота" on={p.napDay} set={(napDay) => { void save({ napDay }); play(napDay && p.side !== "none" ? "nap" : "none"); }} />} />
          </> : <Setting title="Сон по расписанию и дневная дремота" hint="Чтобы включить новый режим сна Рины, обновите программу на ПК." />}
        </section>

        <section className="card wp-sec reveal">
          {/* Письма о плохой погоде настраиваются в «Рина → Персонализация» для всей учётной записи. */}
          <h3>Погода</h3>
          <Setting title="Погода в шапке" hint={p.weatherChip === "off"
            ? "Плашки нет, дата в шапке целиком: «29 ноября, Вс»"
            : "Значок и температура рядом с датой; дата при этом короче: «29 нояб., Вс»"}
            side={<Segment label="Погода в шапке" value={p.weatherChip} onPick={(weatherChip) => save({ weatherChip })} options={[["off", "Нет"], ["noon", "До полудня"], ["day", "Весь день"]]} />} />
        </section>

        {gen && <section className="card wp-sec reveal">
          <h3>Программа</h3>
          <Setting title="Запускать с Windows" hint={gen.canAutostart ? "Горничная появляется сама, когда вы включаете компьютер" : "Работает в установленной программе"}
            side={<Toggle label="Запускать с Windows" on={gen.autostart} set={(autostart) => void saveGen({ autostart })} />} />
          {gen.keysNote && <p className="muted small wp-foot" role="status">{gen.keysNote}</p>}
          <Setting title="Быстрая запись" hint="Окошко, чтобы написать горничной из любой программы"
            side={<KeyPicker label="Быстрая запись" value={gen.keys.quick} onPick={(quick) => void saveGen({ keys: { quick } })} />} />
        </section>}
      </div>
      </div>
    </div>
  );
}
