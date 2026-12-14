import { useEffect, useRef, useState } from "react";
import { get, post } from "../api";
import { AskSheet, LoadError, NoteBar, Spinner, useNote } from "../components";
import { MONTHS_GEN, shortDay } from "../format";
import { Icon } from "../icons";
import { failNote } from "../notice";
import { type TrashKind, daysWord, deletedWhen, purgeBody, trashDays, trashGroupSub, trashKey } from "../trash";
import { backText } from "../habitview";
import type { EventRow, HabitUngrouped, NoteRow, TaskRow, TrashHabit, TrashHabitGroup } from "../types";
import "./trash.css";

// Сначала ближайшие сроки. Массовый выбор относится только к видимым строкам, перед отправкой — проверка состава.

type Trash = {
  days: number;
  tasks: (TaskRow & { closed_at: string | null })[];
  events: (EventRow & { updated_at: string })[];
  notes: NoteRow[];
  dates?: { id: number; title: string; date_iso: string; closed_at: string | null }[];
  habits?: TrashHabit[];
  habit_groups?: TrashHabitGroup[];
};
type Kind = TrashKind;
type Item = { kind: Kind; id: number; title: string; sub: string; at: string | null };
type RestoreResult = { restored: { kind: Kind; id: number }[]; stale: number; groupLimit: number; ungrouped: HabitUngrouped[]; undo: number | null };
type Ask = { mode: "restore" | "purge" | "clear"; keys: string[] };

// Значка задач в наборе нет (icons.tsx) — у «Задач», как и у «Привычек», квадрат с галочкой.
const GROUPS: [Kind, string, string][] = [["event", "Планы", "plans"], ["task", "Задачи", "habits"], ["habit", "Привычки", "habits"], ["habitGroup", "Группы привычек", "habits"], ["note", "Заметки", "notes"], ["date", "Даты", "plans"]];

export function Trash({ version, onChanged }: { version: number; onChanged: () => void }) {
  const [trash, setTrash] = useState<Trash | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [now, setNow] = useState(Date.now);
  const [onlySoon, setOnlySoon] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [again, setAgain] = useState(0);
  // Сбой «Вернуть» или «Удалить навсегда» — своя плашка над списком; список остаётся (error — только про загрузку).
  const [note, say] = useNote();

  useEffect(() => {
    let alive = true;
    get<Trash>("/api/trash").then((t) => { if (alive) { setTrash(t); setNow(Date.now()); setError(""); } }).catch((e) => alive && setError((e as Error).message));
    return () => { alive = false; };
  }, [version, again]);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick, 60_000);
    window.addEventListener("focus", tick);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", tick); };
  }, []);

  async function run(what: string, send: () => Promise<void>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setAsk(null);
    say(null);
    try {
      await send();
    } catch (e) {
      say(failNote(what, e));
    } finally {
      // Даже при потере ответа сервер мог уже принять запрос.
      sending.current = false;
      setBusy(false);
      onChanged();
    }
  }

  function restore(rows: Item[]) {
    void run("Не получилось вернуть записи", async () => {
      const items = rows.map(({ kind, id, at }) => ({ kind, id, at }));
      const r = await post<RestoreResult>("/api/trash/restore", { items });
      const n = r.restored.length;
      const text = rows.length === 1 && n ? `«${rows[0].title}» — возвращено` : `Возвращено записей · ${n} из ${rows.length}`;
      const warnings = [
        r.stale ? `Записи уже изменились или удалены · ${r.stale}` : "",
        r.groupLimit ? `Достигнут лимит групп. Осталось в корзине · ${r.groupLimit}` : "",
      ].filter(Boolean);
      const restored = new Set(r.restored.map(y => y.kind + y.id));
      const removed = new Set(rows.filter(x => restored.has(x.kind + x.id)).map(trashKey));
      setSelected(prev => prev.filter(k => !removed.has(k)));
      say({ text: backText([text, ...warnings].join(". "), r), undo: r.undo ?? undefined, bad: !n });
    });
  }

  function undo(id: number) {
    void run("Не получилось отменить возврат", async () => {
      const result = await post<{ text: string }>("/api/undo", { messageId: id });
      say({ text: result.text });
    });
  }

  const retry = () => { setError(""); setAgain((n) => n + 1); };
  if (error && !trash) return <LoadError error={error} onRetry={retry} />;
  if (!trash) return <Spinner />;

  const items: Item[] = [
    ...trash.events.map((e): Item => ({ kind: "event", id: e.id, at: e.updated_at,
      title: `${e.title}${e.time ? `, ${e.time}` : ""}`,
      sub: `план на ${shortDay(e.date_iso)} · ${e.status === "deleted" ? "удалён" : "отменён"} ${deletedWhen(e.updated_at)}` })),
    ...trash.tasks.map((t): Item => ({ kind: "task", id: t.id, at: t.closed_at, title: t.title,
      sub: `задача${t.due_date ? ` до ${shortDay(t.due_date)}` : ""} · ${t.status === "deleted" ? "удалена" : "отменена"} ${deletedWhen(t.closed_at)}` })),
    ...trash.notes.map((n): Item => ({ kind: "note", id: n.id, at: n.closed_at, title: n.title,
      sub: `заметка${n.note ? ` · ${n.note}` : ""} · удалена ${deletedWhen(n.closed_at)}` })),
    ...(trash.dates ?? []).map((d): Item => ({ kind: "date", id: d.id, at: d.closed_at, title: d.title,
      sub: `дата ${Number(d.date_iso.slice(8, 10))} ${MONTHS_GEN[Number(d.date_iso.slice(5, 7)) - 1]} · удалена ${deletedWhen(d.closed_at)}` })),
    ...(trash.habits ?? []).map((h): Item => ({ kind: "habit", id: h.id, at: h.deleted_at, title: h.title,
      sub: `привычка · удалена ${deletedWhen(h.deleted_at)}` })),
    ...(trash.habit_groups ?? []).map((g): Item => ({ kind: "habitGroup", id: g.id, at: g.deleted_at, title: g.title,
      sub: `${trashGroupSub(g.habits)} · удалена ${deletedWhen(g.deleted_at)}` })),
  ];
  const { total, urgentCount, groups } = trashDays(items, trash.days, now, onlySoon);
  const visible = groups.flatMap(group => group.rows);
  const selection = new Set(selected);
  const picked = visible.filter(x => selection.has(trashKey(x)));
  const allPicked = visible.length > 0 && picked.length === visible.length;
  const keys = new Set(ask?.keys);
  const preview = visible.filter(x => keys.has(trashKey(x)));
  const changed = preview.length !== keys.size || (ask?.mode === "clear" && preview.length !== total);

  function answer() {
    if (!ask || changed || !preview.length) return;
    if (ask.mode === "restore") return restore(preview);
    const all = ask.mode === "clear";
    const body = all ? { all: true } : purgeBody(preview[0].kind, preview[0].id);
    void run("Не получилось удалить навсегда", async () => {
      await post("/api/trash/purge", body);
      setSelected(prev => prev.filter(k => !keys.has(k)));
    });
  }

  return (
    <div className="screen trash" aria-busy={busy}>
      <div className="trash-top">
        <h2 className="screen-title">Корзина</h2>
        {total > 0 && !onlySoon && (
          <button type="button" className="link trash-clear" disabled={busy}
            onClick={() => setAsk({ mode: "clear", keys: visible.map(trashKey) })}>Очистить всё</button>
        )}
      </div>
      <div className="trash-top">
        <div className="trash-count"><b className="num">{total}</b>
          <div>{total ? "в корзине" : "Корзина пуста"}
            <p className="muted small">Записи хранятся {trash.days} {daysWord(trash.days)}</p>
          </div>
        </div>
        {(total > 0 || onlySoon) && (
          <div className="segment" role="group" aria-label="Срок до удаления">
            {["Все", `До трёх дней · ${urgentCount}`].map((label, i) => (
              <button type="button" key={i} className={onlySoon === !!i ? "on" : ""} aria-pressed={onlySoon === !!i} disabled={busy}
                onClick={() => { if (onlySoon !== !!i) { setOnlySoon(!!i); setSelected([]); } }}>{label}</button>
            ))}
          </div>
        )}
      </div>
      {error && <LoadError error={error} onRetry={retry} />}
      {note && <NoteBar note={note} className="note-stick-top" onUndo={undo} onClose={() => say(null)} />}
      {visible.length > 0 ? (
        <div className={`trash-tools${picked.length && !note ? " selected" : ""}`}>
          <button type="button" className="link" disabled={busy} onClick={() => setSelected(allPicked ? [] : visible.map(trashKey))}>
            <Icon name="habits" size={17} />{allPicked ? "Снять выбор" : "Выбрать все"}
          </button>
          {picked.length > 0 ? (
            <>
              {!allPicked && <button type="button" className="link" disabled={busy} onClick={() => setSelected([])}>Сбросить</button>}
              <button type="button" className="primary" disabled={busy}
                onClick={() => setAsk({ mode: "restore", keys: picked.map(trashKey) })}>Вернуть · {picked.length}</button>
            </>
          ) : <span className="muted small">Можно вернуть несколько записей</span>}
        </div>
      ) : total > 0 ? <p className="muted">В ближайшие три дня ничего не удалится.</p> : (
        <div className="trash-say">
          <img src="/maid/idle.webp" alt="" width={56} height={56} />
          <p>Здесь появятся удалённые записи, например задачи и планы.</p>
        </div>
      )}
      {groups.map(group => (
        <section key={group.day} className="card trash-group reveal">
          <h3 className={group.urgent ? "soon" : ""}>
            <span>{group.label} · {group.rows.length}</span><span className="muted small">Удаление</span>
          </h3>
          {group.rows.map(x => {
            const key = trashKey(x);
            const checked = selection.has(key);
            return (
              <div key={key} className="trash-row">
                <label className="trash-pick">
                  <input type="checkbox" checked={checked} disabled={busy} aria-label={`Выбрать «${x.title}»`}
                    onChange={() => setSelected(prev => checked ? prev.filter(k => k !== key) : prev.concat(key))} />
                  <span className="trash-ico"><Icon name={GROUPS.find(g => g[0] === x.kind)![2]} size={18} /></span>
                  <span className="trash-text"><b>{x.title}</b><span>{x.sub}</span></span>
                </label>
                <div className="trash-acts">
                  <button type="button" className="link" disabled={busy} aria-label={`Вернуть «${x.title}»`} onClick={() => restore([x])}>Вернуть</button>
                  <button type="button" className="ghost trash-forever" disabled={busy} title="Удалить навсегда"
                    aria-label={`Удалить навсегда «${x.title}»`} onClick={() => setAsk({ mode: "purge", keys: [key] })}><Icon name="close" size={16} /></button>
                </div>
              </div>
            );
          })}
        </section>
      ))}
      {ask && (
        <AskSheet
          title={ask.mode === "restore" ? "Вернуть в разделы?" : ask.mode === "clear" ? "Очистить всю корзину?" : "Удалить навсегда?"}
          text={<>
            {changed && <p role="alert">Состав корзины изменился. Проверьте выбор заново.</p>}
            {ask.mode !== "restore" && <p>Вернуть удалённое будет нельзя.</p>}
            <ul className="trash-preview">{preview.map(x => (
              <li key={trashKey(x)}><b>{x.title}</b><span>{GROUPS.find(g => g[0] === x.kind)![1]}</span></li>
            ))}</ul>
          </>}
          yes={changed ? "К выбору" : ask.mode === "restore" ? `Вернуть · ${preview.length}` : ask.mode === "clear" ? "Очистить всё" : "Удалить навсегда"}
          busy={busy}
          onYes={changed ? () => setAsk(null) : answer}
          onClose={() => setAsk(null)}
        />
      )}
    </div>
  );
}
