import { useEffect, useRef, useState } from "react";
import { NoteBar, useNote } from "../components";
import { Icon } from "../icons";
import { failNote } from "../notice";
import { editDeskList, gameInput, hasList, inList, loadDeskPrefs, NO_PC, withName, withoutName, type DeskList, type DeskPrefsView } from "../pcskip";
import { desktop, type TrackerState } from "./Widget";

// «Настройки → Программа», группа «Время за компьютером» (пачка 9 ревью, И-03, решение 64; раньше выключатель и список игр были
// только на запасной странице программы, desktop/renderer/app.js).
//  - Выключатель «Считать время за компьютером» — у каждого ПК свой и это ответ на вопрос о согласии (решение 62): в окне программы
//    сайт передаёт его через мост (maidDesktop.saveTracker → main.js app:tracker-set, ответ пишет только main, в settings.json этого
//    ПК). В браузере выключателя нет — строка, где он.
//  - Пауза «Не считать ближайший час» — та же, что в меню значка у часов; идёт — видно до скольки, «Считать снова» снимает.
//  - Список игр и «Не считаются» — в учётной записи (pcskip.ts), правятся и из браузера; программа на ПК подхватывает сама.

/** Что уходит на сервер — те же слова, что в вопросе виджета и на странице программы (решение 62), безлично. */
export const TRACK_WHAT = "На сервер уходят названия программ, их значки, минуты в них по часам дня и время простоя, из браузера только сайты вроде YouTube. Заголовки окон и файлы не уходят. Названия и минуты попадают в итог дня, его пишет ИИ-сервис.";
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });

/** Подпись под выключателем. */
export function trackHint(t: TrackerState | null, inApp: boolean): string {
  if (!inApp || !t) return "Включается в программе «Горничная» на компьютере, у каждого компьютера отдельно";
  if (!t.enabled) return "Выключено: программа ничего не считает и не пишет на диск";
  return t.pauseUntil ? `На паузе до ${hhmm(t.pauseUntil)}` : "Включено на этом компьютере";
}

export function PcTracking() {
  const bridge = desktop();
  const canTrack = Boolean(bridge?.tracker && bridge.saveTracker);
  const [tr, setTr] = useState<TrackerState | null>(null);
  const [prefs, setPrefs] = useState<DeskPrefsView | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [game, setGame] = useState("");
  const [note, say] = useNote();
  const undo = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!canTrack) return;
    void bridge!.tracker!().then(setTr).catch(() => null);
    return bridge!.onTracker?.(setTr);
  }, [bridge, canTrack]);
  const load = () => loadDeskPrefs().then((v) => { setPrefs(v); setLoadErr(""); }).catch((e) => setLoadErr((e as Error).message));
  useEffect(() => { void load(); }, []);

  async function saveTracker(patch: { enabled?: boolean; pause?: boolean }) {
    setBusy(true);
    const r = await bridge!.saveTracker!(patch).catch(() => null);
    setBusy(false);
    if (!r) return say({ text: "Не сохранилось: перезапустите программу «Горничная».", bad: true });
    setTr(r);
    if (r.error || r.saveError) return say({ text: (r.error ?? r.saveError)!, bad: true });
    if (patch.enabled !== undefined) say({ text: r.enabled ? "Время за компьютером считается." : "Время за компьютером больше не считается." });
    else say({ text: r.pauseUntil ? `Время не считается до ${hhmm(r.pauseUntil)}.` : "Время снова считается." });
  }
  /** Поменять список в учётной записи; again — что сделать по «Отменить». */
  async function editList(key: DeskList, fn: (l: string[]) => string[], done: string, again?: () => void) {
    setBusy(true);
    try {
      setPrefs(await editDeskList(key, fn));
      undo.current = again ?? null;
      say({ text: done, ...(again ? { undo: 0 } : {}) });
      return true;
    } catch (e) {
      say(failNote("Не сохранилось", e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const addGame = async () => {
    const g = gameInput(game);
    if (!g) return say({ text: "Нужно имя программы, например dota2.exe, без пути к папке.", bad: true });
    if (inList(prefs?.prefs.games, g)) return say({ text: `${g} уже в играх.` });
    if (await editList("games", (l) => withName(l, g), `${g} — теперь игра.`, () => void editList("games", (l) => withoutName(l, g), `${g} больше не игра.`))) setGame("");
  };
  const dropGame = (g: string) => void editList("games", (l) => withoutName(l, g), `${g} больше не игра.`, () => void editList("games", (l) => withName(l, g), `${g} снова игра.`));
  const unskip = (n: string) => void editList("skip", (l) => withoutName(l, n), `${n} снова считается.`, () => void editList("skip", (l) => withName(l, n), `${n} не считается.`));

  const games = prefs?.prefs.games ?? [];
  const skip = prefs?.prefs.skip ?? [];
  const noPc = NO_PC[0].toUpperCase() + NO_PC.slice(1) + ".";
  return (
    <div className="card set-card pc-track">
      <div className="set-row">
        <div className="set-row-text"><b>Считать время за компьютером</b><span>{trackHint(tr, canTrack)}</span></div>
        {canTrack && tr && (
          <div className="set-row-side">
            <button role="switch" aria-checked={tr.enabled} aria-label="Считать время за компьютером" className={`wp-toggle${tr.enabled ? " on" : ""}`}
              disabled={busy} onClick={() => void saveTracker({ enabled: !tr.enabled })}><i /></button>
          </div>
        )}
      </div>
      <p className="muted small pc-track-what">{TRACK_WHAT}</p>
      {canTrack && tr?.enabled && (
        <div className="set-row">
          <div className="set-row-text"><b>Пауза</b><span>{tr.pauseUntil ? `Время не считается до ${hhmm(tr.pauseUntil)}` : "Час без учёта, потом счёт идёт сам. То же — в меню значка у часов"}</span></div>
          <div className="set-row-side">
            {tr.pauseUntil
              ? <button type="button" disabled={busy} onClick={() => void saveTracker({ pause: false })}>Считать снова</button>
              : <button type="button" disabled={busy} onClick={() => void saveTracker({ pause: true })}>Не считать час</button>}
          </div>
        </div>
      )}
      {loadErr && <NoteBar note={{ text: `Не загрузилось: ${loadErr}`, bad: true }} onRetry={() => void load()} />}
      {prefs && (
        <>
          <div className="set-row pc-track-list">
            <div className="set-row-text"><b>Игры</b><span>Время в этих программах идёт в «Игры» обзора</span></div>
            {hasList(prefs, "games") ? (
              <>
                <ul className="chips pc-names" aria-label="Игры">
                  {games.map((g) => (
                    <li key={g} className="chip"><b>{g}</b>
                      <button type="button" className="ghost" disabled={busy} aria-label={`Убрать из игр: ${g}`} onClick={() => dropGame(g)}><Icon name="close" size={12} /></button>
                    </li>
                  ))}
                </ul>
                <form className="pc-add" onSubmit={(e) => { e.preventDefault(); void addGame(); }}>
                  <input value={game} maxLength={200} placeholder="Имя программы, например hades.exe" aria-label="Добавить игру" onChange={(e) => setGame(e.target.value)} />
                  <button type="submit" disabled={busy || !game.trim()}>Добавить</button>
                </form>
              </>
            ) : <p className="muted small">{noPc}</p>}
          </div>
          <div className="set-row pc-track-list">
            <div className="set-row-text"><b>Не считаются</b><span>Время в них с момента исключения не считается и не уходит на сервер. Уже посчитанное остаётся</span></div>
            {!hasList(prefs, "skip") ? <p className="muted small">{noPc}</p>
              : skip.length ? (
                <ul className="pc-skip-list">
                  {skip.map((n) => (
                    <li key={n}><span>{n}</span><button type="button" disabled={busy} onClick={() => unskip(n)}>Считать снова</button></li>
                  ))}
                </ul>
              ) : <p className="muted small">Пусто. Исключить программу можно в «Обзор → Компьютер»: у её строки выбрать «не считать».</p>}
          </div>
        </>
      )}
      {note && <NoteBar note={note} onUndo={() => { const f = undo.current; undo.current = null; say(null); f?.(); }} onClose={() => say(null)} />}
    </div>
  );
}
