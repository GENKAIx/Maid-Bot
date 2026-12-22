import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { get, post } from "../api";
import { iconKey, prettyName } from "../appnames";
import { Segment } from "../charts";
import { Card, Empty, NoteBar, useNote } from "../components";
import { dur } from "../format";
import { failNote } from "../notice";
import { barLabels, DAY_SEC, statDays, type StatBucket } from "../pcday";
import { editDeskList, hasList, inList, loadDeskPrefs, withName, withoutName, type DeskPrefsView } from "../pcskip";
import {
  hourSpan, hourStats, KIND_COLOR, KIND_OPTION, KIND_SUB, KIND_TITLE, KINDS, kindsByTime, kindStats, looksLikeGame, parseKinds, pcSummary, setKind, type Kind, type KindApp,
  type KindMap, type KindSums,
} from "../pckinds";
import type { ActivityRow } from "../types";

// «Обзор → Компьютер» (01.12.2026, вариант З ревью docs/review/ревью-обзора-компьютер-2026-12-01.html, шаг 1 — на уже
// собранных данных): кольцо суток по видам (работа, другое, развлечения, игры) и сводка; ниже — столбики со шкалой в целые
// сутки: нажатый столбик выбран (ещё раз — снят; ← → — соседний, Esc — снять), роза или кольцо, сводка и списки показывают
// выбранный день. Списки — по видам, у строки выбор вида (users.app_kinds через /api/settings).
// С 01.12.2026 (шаги 2 и 3 ревью, программа на ПК 0.1.117): «Часы · Кольцо» — роза суток (24 сектора, длина — время за ПК в этом
// часе, части по видам); дни прежних версий программы — без часов, там кольцо.
// С 05.12.2026 (решение владельца): виды в сводке — по убыванию времени; полосы выбранного столбика, карточек «Чаще всего
// за ПК», «Игры обычно» и подписи «Часы есть за N дн. из M» нет.
// YouTube, Twitch и др. программа на ПК узнаёт по заголовку окна браузера и пишет отдельной строкой — вид «развлечения».
// С 04.12.2026 (пачка 9 ревью, И-03): в том же выборе у строки — «не считать». Программа на ПК с этой минуты её не считает и новое
// время не отправляет; уже посчитанные минуты остаются в обзоре с пометкой «не считается». Список — в учётной записи (pcskip.ts),
// вернуть — тем же выбором или в «Настройки → Программа». Пока программа на ПК в учётную запись не входила — пункта нет.

const pct = (v: number, of: number) => (of > 0 ? Math.round((v / of) * 100) : 0);
const WEEKDAY = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
const MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
/** «22 ноября, воскресенье» — подпись выбранного дня. */
function dayWords(d: string) {
  const [y, m, dd] = d.split("-").map(Number);
  return `${dd} ${MONTHS_GEN[m - 1]}, ${WEEKDAY[new Date(y, m - 1, dd).getDay()]}`;
}

/** «Часы · Кольцо» запоминается в этом браузере. */
const MODE_KEY = "maid.pcChart";
function savedMode(): "hours" | "ring" {
  try { return localStorage.getItem(MODE_KEY) === "ring" ? "ring" : "hours"; } catch { return "hours"; }
}

export function PcCard({ activity, bs, last, oneDay, icons, periodWord, amount, onAmount }: {
  amount: "average" | "total"; onAmount: (amount: "average" | "total") => void;
  activity: ActivityRow[]; bs: StatBucket[]; last: string; oneDay: boolean; icons: Record<string, string>;
  /** «Ноябрь», «Неделя»… — подпись средних. */ periodWord: string;
}) {
  const [map, setMap] = useState<KindMap>({});
  const [sel, setSel] = useState<string | null>(null);
  const [mode, setModeState] = useState<"hours" | "ring">(savedMode);
  const setMode = (m: "hours" | "ring") => {
    setModeState(m);
    try { localStorage.setItem(MODE_KEY, m); } catch { /* приватный режим — выбор не запомнится */ }
  };
  const [note, say] = useNote();
  const [desk, setDesk] = useState<DeskPrefsView | null>(null);
  const undo = useRef<(() => void) | null>(null);
  useEffect(() => {
    get<{ app_kinds?: string }>("/api/me").then((m) => setMap(parseKinds(m.app_kinds))).catch(() => { /* виды по умолчанию */ });
    loadDeskPrefs().then(setDesk).catch(() => { /* без списка «не считать» — пункта нет */ });
  }, []);
  const skipOn = hasList(desk, "skip");
  const skipList = desk?.prefs.skip ?? [];
  /** «Не считать» (on) или «считать снова»; again — по «Отменить». */
  const setSkip = async (a: KindApp, on: boolean, again = true) => {
    const name = prettyName(a.name);
    try {
      setDesk(await editDeskList("skip", (l) => (on ? withName(l, a.name) : withoutName(l, a.name))));
      undo.current = again ? () => void setSkip(a, !on, false) : null;
      say({ text: on ? `${name} больше не считается. Уже посчитанное остаётся.` : `${name} снова считается.`, ...(again ? { undo: 0 } : {}) });
    } catch (e) {
      say(failNote("Не получилось сохранить", e));
    }
  };
  // Другой период — выбор снимается.
  const bkeys = bs.map((b) => b.key).join(",");
  useEffect(() => setSel(null), [bkeys]);

  const all = kindStats(activity, statDays(bs, last), last, map);
  if (!all.n) return <Card title="Компьютер и игры" className="reveal wide"><Empty>Нет данных трекера</Empty></Card>;

  // Столбики: среднее за день с данными в столбике (неделя, месяц) или сам день.
  const bars = bs.map((b) => {
    const s = kindStats(activity, statDays([b], last), last, map);
    const k = s.n || 1;
    const v = Object.fromEntries([...KINDS, "total"].map((q) => [q, s.sums[q as Kind | "total"] / k])) as KindSums;
    return { b, n: s.n, v };
  });
  const withData = bars.filter((x) => x.n);
  const picked = !oneDay && sel ? bars.find((x) => x.b.key === sel && x.n) : undefined;
  const view = picked ? kindStats(activity, statDays([picked.b], last), last, map) : all;
  const { sums, apps } = pcSummary(view, amount);
  const showTotal = view.n > 1 && amount === "total";
  const perDay = view.n > 1 && amount === "average";
  const hoursAll = hourStats(activity, statDays(bs, last), last, map);
  const hours = picked ? hourStats(activity, statDays([picked.b], last), last, map) : hoursAll;
  const showRose = mode === "hours" && hours.n > 0;

  const choose = async (a: KindApp, kind: Kind) => {
    const prev = map;
    const next = setKind(map, a.name, a.inGames, kind);
    setMap(next);
    try {
      await post("/api/settings", { app_kinds: next });
      say({ text: `${prettyName(a.name)} — ${KIND_OPTION[kind]}` });
    } catch (e) {
      setMap(prev);
      say(failNote("Не получилось сохранить", e));
    }
  };
  const step = (dir: -1 | 1) => {
    const i = withData.findIndex((x) => x.b.key === sel) + dir;
    if (i >= 0 && i < withData.length) setSel(withData[i].b.key);
  };
  // Виды в сводке — сверху то, на что уходит больше всего времени (решение 71); равные — в общем порядке.
  const byTime = kindsByTime(view.sums);
  const period = picked ? (picked.b.days.length === 1 ? dayWords(picked.b.key) : picked.b.title) : periodWord;
  const head = oneDay ? "За день" : showTotal ? `${period} · всего` : perDay ? `${period} в среднем` : picked ? period : "Пока один день";

  return (
    <Card title="Компьютер и игры" className="reveal wide pc-card" action={!oneDay && (
      <div className="pc-amount">
        <span className="muted small">{all.n} дн. с данными</span>
        {all.n > 1 && <Segment value={amount} options={[{ id: "average", title: "В среднем" }, { id: "total", title: "Всего" }]} onChange={onAmount} />}
      </div>
    )}>
      <div className="pc-top">
        <div className="pc-chart">
          {hoursAll.n > 0 && (
            <Segment value={mode} options={[{ id: "hours", title: "Часы" }, { id: "ring", title: "Кольцо" }]} onChange={setMode} />
          )}
          {showRose
            ? <HourRose h={hours.h} factor={showTotal ? hours.n : 1}
                center={hours.n === 1 ? dayWords(hours.days[0]).split(",")[0] : showTotal ? "всего" : "в среднем"} />
            : <KindRing sums={view.sums} k={view.n} />}
          {mode === "hours" && hoursAll.n > 0 && !hours.n && <p className="muted small pc-nohours">В этот день часы ещё не писались — показано кольцо.</p>}
        </div>
        <div className="pc-sum">
          <div className="muted small">{head}</div>
          <div className="pc-total"><b>{dur(sums.total)}</b><span>за ПК{!showTotal && <>{perDay ? " в день" : ""} · {pct(sums.total, DAY_SEC)}% суток</>}</span></div>
          <div className="pc-share" aria-hidden="true">
            {byTime.filter((q) => view.sums[q] > 0).map((q) => <i key={q} style={{ width: `${pct(view.sums[q], view.sums.total)}%`, background: KIND_COLOR[q] }} />)}
          </div>
          <ul className="pc-kinds">
            {byTime.map((q) => (
              <li key={q}><i className="pc-dot" style={{ background: KIND_COLOR[q] }} /><span>{KIND_TITLE[q]}</span><b>{dur(sums[q])}</b><em>{pct(view.sums[q], view.sums.total)}%</em></li>
            ))}
          </ul>
        </div>
      </div>
      {!oneDay && (
        <DayBars bars={bars} sel={picked ? sel : null} onPick={(key) => setSel(sel === key ? null : key)} onStep={step} onClear={() => setSel(null)} />
      )}
      <div className="pc-lists">
        {KINDS.map((q) => <KindList key={q} kind={q} apps={apps.filter((a) => a.kind === q)} icons={icons} onKind={choose}
          skip={skipOn ? skipList : null} onSkip={(a, on) => void setSkip(a, on)} />)}
      </div>
      <p className="muted small pc-foot">{picked ? "Нажмите на выбранный столбик ещё раз, чтобы вернуться ко всему периоду." : showTotal ? "Показано суммарное время за период." : perDay ? "Среднее рассчитано по дням с данными." : ""} Вид программы меняется списком справа и сразу пересчитывает все дни.{hoursAll.n ? "" : " Часы суток программа на ПК пишет с версии 0.1.117."}</p>
      {note && <NoteBar note={note} className="note-stick" onUndo={() => { const f = undo.current; undo.current = null; say(null); f?.(); }} onClose={() => say(null)} />}
    </Card>
  );
}

/** Кольцо суток: целый круг — 24 ч, дуги видов по часовой с полуночи, пустое — не за компьютером. Центр пустой (02.12.2026:
 *  время за ПК не влезало в кольцо и повторяло крупную цифру рядом). */
function KindRing({ sums, k }: { sums: KindSums; k: number }) {
  const r = 15.9155; // длина окружности 100
  let from = 0;
  const arcs = KINDS.filter((q) => sums[q] > 0).map((q) => {
    const len = Math.min(100 - from, (sums[q] / k / DAY_SEC) * 100);
    const el = <circle key={q} className="pie-arc" cx="21" cy="21" r={r} fill="none" stroke={KIND_COLOR[q]} strokeWidth="5"
      strokeDasharray={`${len} ${100 - len}`} strokeDashoffset={25 - from} />;
    from += len;
    return el;
  });
  return (
    <svg className="pc-ring" viewBox="0 0 42 42" role="img"
      aria-label={`За компьютером ${dur(sums.total / k)} из 24 часов: ${KINDS.filter((q) => sums[q]).map((q) => `${KIND_TITLE[q].toLowerCase()} ${dur(sums[q] / k)}`).join(", ")}`}>
      <circle cx="21" cy="21" r={r} fill="none" stroke="var(--ring-bg)" strokeWidth="5" />
      {arcs}
    </svg>
  );
}

/** Роза суток: 24 сектора по часу, 0:00 снизу, 6:00 слева, 12:00 сверху, по часовой; длина сектора — время за ПК в этом часе (самый занятый час — во всю
 *  длину, как в макете: в среднем за день полного часа почти не бывает), части по видам изнутри наружу в общем порядке. */
function HourRose({ h, center, factor }: { h: KindSums[]; center: string; factor: number }) {
  const R0 = 26, R1 = 88, C = 100;
  const pt = (r: number, a: number) => `${(C - r * Math.sin(a)).toFixed(2)} ${(C + r * Math.cos(a)).toFixed(2)}`;
  const sector = (r0: number, r1: number, a0: number, a1: number) =>
    `M${pt(r0, a0)} L${pt(r1, a0)} A${r1} ${r1} 0 0 1 ${pt(r1, a1)} L${pt(r0, a1)} A${r0} ${r0} 0 0 0 ${pt(r0, a0)}Z`;
  const step = (Math.PI * 2) / 24;
  const busiest = h.reduce((b, x, i) => (x.total > h[b].total ? i : b), 0);
  const max = h[busiest].total || 1;
  return (
    <svg className="pc-rose" viewBox="-14 -14 228 228" role="img"
      aria-label={`Время за ПК по часам суток, больше всего — ${hourSpan(busiest)}: ${dur(h[busiest].total * factor)}`}>
      <circle cx={C} cy={C} r={R1} fill="none" stroke="var(--line)" strokeDasharray="2 3" />
      {h.map((x, i) => {
        const a0 = i * step + 0.03, a1 = (i + 1) * step - 0.03;
        let r = R0;
        return (
          <g key={i} className="pie-arc">
            <title>{`${hourSpan(i)}: за ПК ${dur(x.total * factor)}${KINDS.filter((q) => x[q] * factor >= 60).map((q) => `, ${KIND_TITLE[q].toLowerCase()} ${dur(x[q] * factor)}`).join("")}`}</title>
            <path d={sector(R0, R1, a0, a1)} fill="var(--ring-bg)" opacity=".45" />
            {KINDS.filter((q) => x[q] > 0).map((q) => {
              const r1 = r + (x[q] / max) * (R1 - R0);
              const d = sector(r, r1, a0, a1);
              r = r1;
              return <path key={q} d={d} fill={KIND_COLOR[q]} />;
            })}
          </g>
        );
      })}
      {[0, 3, 6, 9, 12, 15, 18, 21].map((i) => {
        const a = i * step;
        return <text key={i} className="pc-rose-l" x={C - 98 * Math.sin(a)} y={C + 98 * Math.cos(a) + 2} textAnchor="middle">{`${i}:00`}</text>;
      })}
      <text x={C} y={C + 2} textAnchor="middle" className="pc-rose-c">{center}</text>
    </svg>
  );
}

/** Столбики со шкалой в целые сутки: дорожка — 24 ч, закрашено — время за ПК по видам. Столбик — кнопка: нажатие выбирает,
 *  повторное — снимает; цифры выбранного — в сводке над столбиками (своей полосы нет, 05.12.2026). Клавиши: ← → — соседний, Esc — снять. */
function DayBars({ bars, sel, onPick, onStep, onClear }: {
  bars: { b: StatBucket; n: number; v: KindSums }[]; sel: string | null; onPick: (key: string) => void;
  onStep: (dir: -1 | 1) => void; onClear: () => void;
}) {
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!sel) return;
    if (e.key === "Escape") onClear();
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") onStep(e.key === "ArrowLeft" ? -1 : 1);
    else return;
    e.preventDefault();
  };
  const labels = barLabels(bars.map((x) => x.b.label), -1);
  const shown = bars.filter((x) => x.n);
  const avg = shown.length > 1 ? shown.reduce((s, x) => s + x.v.total, 0) / shown.length : 0;
  return (
    <div className="pc-bars" onKeyDown={keys}>
      <div className="pc-bars-area">
        {[6, 12, 18, 24].map((h) => <div key={h} className="pc-grid" style={{ bottom: `${(h / 24) * 100}%` }}><span>{h === 24 ? "сутки" : `${h} ч`}</span></div>)}
        {avg > 0 && <div className="pc-avg" style={{ bottom: `${(avg / DAY_SEC) * 100}%` }}><span>обычно {dur(avg)} · {pct(avg, DAY_SEC)}% суток</span></div>}
        {bars.map(({ b, n, v }, i) => (
          <div key={b.key} className={`pc-col${b.future ? " future" : ""}`}>
            {n ? (
              <button type="button" className={`pc-bar${sel === b.key ? " on" : sel ? " off" : ""}`} aria-pressed={sel === b.key}
                aria-label={`${b.title}: за ПК ${dur(v.total)}${b.days.length > 1 ? " в среднем за день" : ""}`} onClick={() => onPick(b.key)}>
                {KINDS.filter((q) => v[q] > 0).map((q) => <i key={q} style={{ height: `${(v[q] / DAY_SEC) * 100}%`, background: KIND_COLOR[q] }} />)}
              </button>
            ) : <span className="pc-bar empty" aria-hidden="true" />}
            <span className={`pc-lbl${sel === b.key ? " on" : ""}`}>{sel === b.key ? b.label : labels[i]}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const PALETTE = ["#6b3fd4", "#3d8fe0", "#e0566a", "#2fa86e", "#e98a2e", "#8a6f3b", "#c04fb0", "#4b9a9a"];
export function AppIcon({ name, icons }: { name: string; icons: Record<string, string> }) {
  const key = iconKey(name);
  const src = icons[key];
  if (src) return <img className="app-icon" src={src} alt="" />;
  const hue = PALETTE[[...key].reduce((s, c) => s + c.charCodeAt(0), 0) % PALETTE.length];
  return <span className="app-icon letter" style={{ background: hue }}>{(prettyName(name)[0] ?? "?").toUpperCase()}</span>;
}

function KindList({ kind, apps, icons, onKind, skip, onSkip }: {
  kind: Kind; apps: KindApp[]; icons: Record<string, string>; onKind: (a: KindApp, kind: Kind) => void;
  /** Список «Не считать»; null — его нет (программа на ПК в учётную запись не входила), пункта «не считать» тоже нет. */
  skip: string[] | null; onSkip: (a: KindApp, on: boolean) => void;
}) {
  const [more, setMore] = useState(false);
  const max = apps[0]?.sec || 1;
  const list = more ? apps : apps.slice(0, 8);
  return (
    <div>
      <h4 className="sub pc-kind-h"><i className="pc-dot" style={{ background: KIND_COLOR[kind] }} />{KIND_TITLE[kind]}{KIND_SUB[kind] && <span className="muted">{KIND_SUB[kind]}</span>}</h4>
      {list.length ? (
        <ul className="pc-apps">
          {list.map((a) => {
            const off = Boolean(skip && inList(skip, a.name));
            return (
            <li key={a.name} className={off ? "pc-off" : undefined}>
              <AppIcon name={a.name} icons={icons} />
              <span className="pc-app">
                <span className="app-name">{prettyName(a.name)}{off && <span className="muted small"> · не считается</span>}</span>
                <span className="app-bar"><i style={{ width: `${(a.sec / max) * 100}%`, background: KIND_COLOR[kind] }} /></span>
                {!a.chosen && kind !== "game" && looksLikeGame(a.name) && (
                  <button type="button" className="pc-hint" onClick={() => onKind(a, "game")}>похоже на игру → в игры</button>
                )}
              </span>
              <span className="app-time">{dur(a.sec)}</span>
              <select value={off ? "skip" : kind} aria-label={`Что это: ${prettyName(a.name)}`} onChange={(e) => {
                const v = e.target.value;
                if (v === "skip") return onSkip(a, true);
                if (off) onSkip(a, false); // выбрали вид у исключённой — снова считается
                if (v !== kind) onKind(a, v as Kind);
              }}>
                {KINDS.map((o) => <option key={o} value={o}>{KIND_OPTION[o]}</option>)}
                {skip && <option value="skip">не считать</option>}
              </select>
            </li>
            );
          })}
        </ul>
      ) : <p className="muted small">{kind === "game" ? "Игр не было" : "Пусто"}</p>}
      {apps.length > 8 && <button type="button" className="link small" onClick={() => setMore(!more)}>{more ? "Свернуть" : `Ещё ${apps.length - 8}`}</button>}
    </div>
  );
}
