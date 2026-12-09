import { useEffect, useState } from "react";
import { get, post } from "../api";
import { Card, Empty, LoadError, NoteBar, Spinner, undoNote, useNote } from "../components";
import { Segment } from "../charts";
import { todayKey } from "../format";
import { type HistoryBy, HISTORY_SORT_KEY, habitParam, historyDates, historyTally, readSort, sortHistory } from "../habithistory";
import { failNote } from "../notice";
import { navigate } from "../router";
import { finishEffects } from "../habitview";
import type { HabitFinished, HabitMonth, HabitUngrouped } from "../types";
import { HabitStatsPanel } from "./HabitStats";

// «История привычек» (05.12.2026, решение владельца): отдельная страница /habits/history вместо карточки «Завершённые» под сеткой;
// в меню подсвечена вкладка «Планы → Привычки» (nav.ts whereAmI). Строка — название, «создана … · завершена …», итог за срок,
// «Статистика» (панель под строкой) и «Вернуть» (привычка снова идёт, без конца срока) с «Отменить». Порядок — по завершению
// или по созданию, сначала новые или старые (запоминается в браузере). «?h=12» — раскрыть статистику этой привычки и прокрутить к ней.

const readSaved = () => { try { return readSort(localStorage.getItem(HISTORY_SORT_KEY)); } catch { return readSort(null); } };

export function HabitHistory({ version, onChanged }: { version: number; onChanged: () => void }) {
  const [data, setData] = useState<HabitMonth | null>(null);
  const [error, setError] = useState("");
  const [again, setAgain] = useState(0);
  const [sort, setSort] = useState(readSaved);
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [want, setWant] = useState(() => habitParam(location.search));
  const [note, say] = useNote();

  // Завершённые приходят с любым месяцем — берём текущий, как экран «Привычки».
  useEffect(() => {
    let alive = true;
    get<HabitMonth>(`/api/habits?month=${todayKey().slice(0, 7)}`)
      .then((d) => { if (alive) { setData(d); setError(""); } })
      .catch((e) => alive && setError((e as Error).message));
    return () => { alive = false; };
  }, [version, again]);

  // «?h=12»: раскрыть статистику и прокрутить к строке; адрес — снова чистый. Такой нет (вернули, удалили) — просто список.
  useEffect(() => {
    if (!data || want == null) return;
    setWant(null);
    history.replaceState(null, "", location.pathname);
    if (!data.finished?.some((f) => f.id === want)) return;
    setOpen(want);
    requestAnimationFrame(() => document.querySelector(`[data-habit-row="${want}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }));
  }, [data, want]);

  function pick(next: typeof sort) {
    setSort(next);
    try { localStorage.setItem(HISTORY_SORT_KEY, JSON.stringify(next)); } catch { /* браузер не даёт хранить — не страшно */ }
  }

  async function reopen(f: HabitFinished) {
    if (busy !== null) return;
    setBusy(f.id);
    say(null);
    try {
      const r = await post<{ undo: number | null; ungrouped?: HabitUngrouped }>(`/api/habits/${f.id}`, { reopen: true });
      if (open === f.id) setOpen(null);
      // Группа уже полна — привычка вернулась без группы: finishEffects допишет строку сервера (ungrouped.text).
      const fx = finishEffects("reopen", f.title, r);
      say({ text: fx.text, ...(fx.undo ? { undo: fx.undo } : {}) });
      onChanged();
    } catch (e) {
      say(failNote(`Не получилось вернуть «${f.title}»`, e));
    } finally {
      setBusy(null);
    }
  }

  const retry = () => { setError(""); setAgain((n) => n + 1); };
  const back = (
    <a className="hh-back" href="/habits" onClick={(e) => { e.preventDefault(); navigate("/habits"); }}>← Привычки</a>
  );
  if (error && !data) return <div className="screen hh">{back}<LoadError error={error} onRetry={retry} /></div>;
  if (!data) return <Spinner />;

  const list = sortHistory(data.finished ?? [], sort);

  return (
    <div className="screen hh">
      <div className="hh-head">
        {back}
        <h2 className="screen-title">История привычек</h2>
      </div>
      {error && <LoadError error={error} onRetry={retry} />}
      {note && <NoteBar note={note} className="note-stick-top" onUndo={(id) => void undoNote(id, say, onChanged)} onClose={() => say(null)} />}
      {list.length === 0 ? (
        <Card className="reveal"><Empty>Завершённых привычек пока нет.</Empty></Card>
      ) : (
        <>
          <div className="hh-sort" role="group" aria-label="Порядок">
            <Segment<HistoryBy> value={sort.by} onChange={(by) => pick({ ...sort, by })}
              options={[{ id: "end", title: "По завершению" }, { id: "created", title: "По созданию" }]} />
            <button type="button" className="ghost hh-dir" aria-pressed={sort.newest} onClick={() => pick({ ...sort, newest: !sort.newest })}
              title="Сменить порядок">{sort.newest ? "Сначала новые" : "Сначала старые"}</button>
          </div>
          <Card className="reveal hg-done hh-card">
            <ul className="hg-done-list hh-list">
              {list.map((f) => {
                const on = open === f.id;
                return (
                  <li key={f.id} className="hg-done-row hh-row" data-habit-row={f.id}>
                    <div className="hg-done-head">
                      <span className="hg-done-text hh-text">
                        <b>{f.title}</b>
                        <span className="muted small hh-dates">{historyDates(f)}</span>
                        <span className="hh-tally">{historyTally(f)}</span>
                      </span>
                      <span className="hg-done-tools">
                        <button type="button" className={`hg-bell ${on ? "on" : ""}`} aria-expanded={on} onClick={() => setOpen(on ? null : f.id)}
                          title="Статистика привычки за её срок">{on ? "Скрыть" : "Статистика"}</button>
                        <button type="button" className="hg-bell" disabled={busy === f.id} onClick={() => void reopen(f)}
                          title="Вернуть в сетку: привычка снова идёт, без конца срока" aria-label={`Вернуть: ${f.title}`}>Вернуть</button>
                      </span>
                    </div>
                    {on && <HabitStatsPanel key={`d${f.id}`} id={f.id} version={version} finished />}
                  </li>
                );
              })}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}
