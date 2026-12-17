import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { ALBUM_CARDS } from "../album";
import { api, ApiError, get } from "../api";
import type { RinaAdminData, RinaDraftSaved, RinaVersionBody, RinaVersionRow } from "../admin";
import { Icon } from "../icons";
import { navigate } from "../router";
import { RinaSaver } from "../rinaSaver";
import {
  ACK_MAX, applyEdit, bodyOf, draftChanges, editable, eventOf, eventRows, MAX_PICS, MAX_STEPS, PHRASE_YELLOW, phraseLevel, phrasesOf, picPercent, poseUses,
  phrasePreview, problemPlace, RINA_TABS, rinaTabOf, rinaTabPath, soundText, visibleLen,
  type RinaBody, type RinaDefaults, type RinaEdit, type RinaEvent, type RinaPhrase, type RinaPlace, type RinaProblem, type RinaTab,
} from "../rina";
import { Note, Reason, useSection, type ActNote } from "./AdminManage";
import { PhrasePreview } from "./AdminPhrasePreview";
import { AdminLost, Loading } from "./AdminSections";

// Редактор Рины (30.11.2026; макет docs/design/редактор-рины/, контракт этапов 1+2): позы, звуки и фразы Рины в программе на ПК.
// Один общий черновик на сервере (server/src/rina.ts): правка сохраняется сама через ~800 мс (web/src/rinaSaver.ts), «Опубликовать» с причиной делает
// новую версию — её берёт программа (rinaset.js), «История» возвращает любую версию в черновик, «как в коде» — версия 0.
// Вкладки по адресу /admin/rina/<вкладка>: «Реакции» (события и их картинки, секунды, звук, шанс), «Фразы» (наборы LINES),
// «Альбом» (позы и где каждая используется). Проверка — сервера (problems), клик по проблеме ведёт к месту.
// Фразы Рины — четвёртое исключение из правила «в админке без текстов»: это тексты владельца для программы, а не данные людей.

const dt = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const vText = (v: number) => (v > 0 ? `v${v}` : "как в коде (v0)");
const POSE_NAMES: Record<string, string> = Object.fromEntries(ALBUM_CARDS.map((c) => [c.id, c.name]));
const poseName = (id: string) => POSE_NAMES[id] ?? id;
const AUTOSAVE_MS = 800;

/** api.ts знает только GET/POST/DELETE; fetch шлёт любой метод — черновик сохраняется PUT, как в контракте ручек. */
const put = <T,>(path: string, body: unknown) => api<T>("PUT" as "POST", path, body);
type Sent<T> = { ok: T } | { err: string; status: number; data: Record<string, unknown> };

/** Раздел «Редактор Рины»: вкладка — по адресу, «назад» в браузере переключает вкладки. */
export function AdminRina() {
  const [tab, setTab] = useState<RinaTab>(() => rinaTabOf(window.location.pathname));
  useEffect(() => {
    const on = () => setTab(rinaTabOf(window.location.pathname));
    addEventListener("popstate", on);
    return () => removeEventListener("popstate", on);
  }, []);
  const s = useSection<RinaAdminData>("/api/admin/rina");
  if (!s.data) return <Loading err={s.err} />;
  return <RinaEditor key={s.tick} data={s.data} tab={tab} onTab={(t) => navigate(rinaTabPath(t))} onReload={s.onChanged} />;
}

/** Редактор по готовым данным GET /api/admin/rina (тест рисует его без сети). pub — опубликованное тело, если уже известно. */
export function RinaEditor({ data, tab, onTab, onReload, pub: pubStart = null, start = {} }: {
  data: RinaAdminData; tab: RinaTab; onTab: (t: RinaTab) => void; onReload: () => void; pub?: RinaBody | null;
  /** Открыть сразу группу и событие (тест, будущие ссылки). */
  start?: { group?: string; sel?: string };
}) {
  const lost = useContext(AdminLost);
  const [view, setView] = useState(data);
  const def = view.defaults;
  const [draft, setDraft] = useState(data.draft.body);
  const [problems, setProblems] = useState(data.problems);
  const [differs, setDiffers] = useState(data.differs);
  const [save, setSave] = useState<{ state: "saved" | "dirty" | "saving" | "error"; err?: string }>({ state: "saved" });
  const [conflict, setConflict] = useState(false);
  const [pub, setPub] = useState<RinaBody | null>(pubStart ?? (data.published ? null : bodyOf(data.defaults)));
  const [panel, setPanel] = useState<null | "check" | "publish" | "history">(null);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState<ActNote>(null);
  const [busy, setBusy] = useState(false);
  // Выбор на вкладках: группа и событие «Реакций», набор и фраза «Фраз».
  const [group, setGroup] = useState(start.group ?? def.meta.groups[0]?.id ?? "");
  const [sel, setSel] = useState<string | null>(start.sel ?? null);
  const [q, setQ] = useState("");
  const [set, setSet] = useState(Object.keys(def.meta.phrases)[0] ?? "");
  const [focus, setFocus] = useState<number | null>(null);

  // Автосохранение (rinaSaver.ts): правка → таймер ~800 мс → PUT { body, rev }; отправки по одной, каждая с rev предыдущей;
  // 409 — черновик изменили в другом окне: дальше не сохраняем, пока не загрузят заново. Пока идут «Опубликовать» и «Вернуть»,
  // правка заперта (busy): иначе ответ сервера затёр бы набранное, а таймер получил бы ложный 409.
  const lostRef = useRef(lost);
  lostRef.current = lost;
  const [saver] = useState(() => new RinaSaver<RinaBody, Omit<RinaDraftSaved, "rev">>(data.draft.body, data.draft.rev, {
    delay: AUTOSAVE_MS,
    put: (body, rev) => put<RinaDraftSaved>("/api/admin/rina/draft", { body, rev }),
    onState: setSave,
    onSaved: (r) => { setProblems(r.problems); setDiffers(r.differs); },
    onError: (e) => {
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 403) lostRef.current();
      if (status === 409) setConflict(true);
    },
  }));

  const call = async <T,>(fn: () => Promise<T>): Promise<Sent<T>> => {
    try {
      return { ok: await fn() };
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 403) lost();
      if (status === 409) { saver.stuck = true; setConflict(true); }
      return { err: (e as Error).message || "не вышло", status, data: e instanceof ApiError ? e.data : {} };
    }
  };
  const take = (d: RinaAdminData) => {
    saver.take(d.draft.body, d.draft.rev);
    // Свежий черновик с сервера (загрузка, публикация, возврат) снимает блокировку после 409: данные уже не чужие.
    saver.stuck = false;
    setConflict(false);
    setView(d);
    setDraft(d.draft.body);
    setProblems(d.problems);
    setDiffers(d.differs);
  };
  const flush = () => saver.flush();
  const edit = (e: RinaEdit) => {
    const next = applyEdit(saver.body, e, def);
    if (saver.edit(next)) setDraft(next);
  };
  // Ушли в другой раздел админки, не дождавшись таймера, — дождаться отправки в пути и сохранить остаток с её rev.
  useEffect(() => () => void saver.leave(), [saver]);
  // Закрывают вкладку, жмут F5 или уходят по внешней ссылке: размонтирования не будет — браузер спросит, а правка уйдёт сразу.
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (!saver.pending) return;
      void saver.flush();
      e.preventDefault();
      e.returnValue = "";
    };
    addEventListener("beforeunload", before);
    return () => removeEventListener("beforeunload", before);
  }, [saver]);
  // Опубликованное тело — для пометок «изменено в черновике»; не публиковали — версия 0 из умолчания.
  const pubVersion = view.published?.version ?? 0;
  useEffect(() => {
    if (!pubVersion) return setPub(bodyOf(def));
    let alive = true;
    get<RinaVersionBody>(`/api/admin/rina/versions/${pubVersion}`).then((r) => alive && setPub(r.body)).catch(() => alive && setPub(null));
    return () => { alive = false; };
  }, [pubVersion, def]);

  const changes = useMemo(() => (pub ? draftChanges(draft, pub, def) : { events: new Set<string>(), phrases: new Set<string>() }), [draft, pub, def]);
  const red = problems.filter((p) => p.level === "red").length;
  const yellow = problems.length - red;

  const goPlace = (place: RinaPlace) => {
    if (!place) return;
    if (place.tab === "reactions") {
      setQ("");
      setGroup(def.meta.events[place.id]?.group ?? group);
      setSel(place.id);
    } else {
      setSet(place.key);
      setFocus(place.i);
    }
    if (place.tab !== tab) onTab(place.tab);
  };

  const publish = async () => {
    if (reason.trim().length < 3) return setNote({ ok: false, text: "Напишите причину — хотя бы 3 знака." });
    setBusy(true);
    const x = await saver.exclusive(true, (rev) => call(() => api<RinaAdminData>("POST", "/api/admin/rina/publish", { reason: reason.trim(), rev })));
    setBusy(false);
    if (!("ok" in x)) return setNote({ ok: false, text: "Черновик не сохранился — опубликовать нельзя." });
    const r = x.ok;
    if ("err" in r) {
      // 400 несёт только красные проблемы — жёлтые замечания оставляем прежние.
      if (Array.isArray(r.data.problems)) setProblems([...(r.data.problems as RinaProblem[]), ...problems.filter((p) => p.level === "yellow")]);
      return setNote({ ok: false, text: r.err });
    }
    take(r.ok);
    setReason("");
    setPanel(null);
    setNote({ ok: true, text: `Опубликована версия ${vText(r.ok.published?.version ?? 0)}: программа на ПК возьмёт её при следующей проверке. Записано в журнал админа.` });
  };
  const restore = async (version: number) => {
    setBusy(true);
    const x = await saver.exclusive(false, () => call(() => api<RinaAdminData>("POST", "/api/admin/rina/restore", { version })));
    setBusy(false);
    if (!("ok" in x)) return setNote({ ok: false, text: "не вышло" });
    const r = x.ok;
    if ("err" in r) return setNote({ ok: false, text: r.err });
    take(r.ok);
    setPanel(null);
    setNote({ ok: true, text: `${version > 0 ? `Версия v${version}` : "Набор «как в коде»"} — в черновике. До программы дойдёт после публикации. Записано в журнал админа.` });
  };

  return (
    <div className="adm-re">
      <p className="adm-muted">
        Позы, звуки и фразы Рины в программе на ПК. Правки копятся в общем черновике и сохраняются сами; до программы доходит только
        опубликованная версия — с новой версии программы, которая умеет брать набор с сервера. «Как в коде» — набор из самой программы.
      </p>
      <nav className="adm-seg-ctl adm-re-tabs" aria-label="Вкладки редактора">
        {RINA_TABS.map((t) => (
          <button key={t.id} className={t.id === tab ? "on" : ""} aria-current={t.id === tab ? "page" : undefined} onClick={() => onTab(t.id)}>{t.title}</button>
        ))}
      </nav>
      {tab === "reactions" ? (
        <Reactions def={def} draft={draft} problems={problems} changed={changes.events} pub={pub} group={group} setGroup={(g) => { setGroup(g); setQ(""); }}
          q={q} setQ={setQ} sel={sel} setSel={setSel} edit={edit} locked={conflict || busy} />
      ) : tab === "phrases" ? (
        <Phrases def={def} draft={draft} problems={problems} changed={changes.phrases} pub={pub} set={set} setSet={(k) => { setSet(k); setFocus(null); }}
          focus={focus} edit={edit} locked={conflict || busy} />
      ) : (
        <Album def={def} draft={draft} onPlace={goPlace} />
      )}

      <div className={`adm-re-bar${differs || save.state !== "saved" ? " ch" : ""}`} role="region" aria-label="Черновик">
        <div className="adm-re-bar-row">
          <div className="adm-re-bar-st">
            <b>{differs ? "Черновик отличается от опубликованного" : "Черновик совпадает с опубликованным"}</b>
            <span className="adm-muted adm-small">
              Действует {vText(pubVersion)}{view.published ? ` от ${dt(view.published.at)}` : ""} · <SaveText save={save} />
            </span>
          </div>
          <button className={`adm-btn small${panel === "check" ? " on" : ""}`} onClick={() => setPanel(panel === "check" ? null : "check")}>
            Проверка{red > 0 && <span className="adm-re-n bad">{red}</span>}{yellow > 0 && <span className="adm-re-n warn">{yellow}</span>}
          </button>
          <button className="adm-btn small primary" disabled={busy || conflict || (!differs && save.state === "saved")}
            onClick={() => setPanel(panel === "publish" ? null : "publish")}>Опубликовать…</button>
          <button className={`adm-btn small${panel === "history" ? " on" : ""}`} onClick={() => setPanel(panel === "history" ? null : "history")}>История</button>
          <button className="adm-btn small" disabled={busy || (!differs && save.state === "saved")} onClick={() => void restore(pubVersion)}
            title="Вернуть в черновик действующую версию">Сбросить черновик</button>
          {save.state === "error" && !conflict && <button className="adm-btn small" disabled={busy} onClick={() => void flush()}>Сохранить ещё раз</button>}
        </div>
        {conflict && (
          <div className="adm-re-conflict" role="alert">
            <span>Черновик изменили в другом окне — эта правка не сохранится. Загрузите черновик заново и повторите её.</span>
            <button className="adm-btn small primary" onClick={onReload}>Загрузить заново</button>
          </div>
        )}
        {panel === "check" && <ProblemList problems={problems} def={def} onPlace={(p) => goPlace(problemPlace(p.path))} />}
        {panel === "publish" && (
          <div className="adm-re-pane">
            {red > 0
              ? <p className="adm-err" role="alert">Есть красные проблемы ({red}) — опубликовать нельзя. Откройте «Проверку» и исправьте.</p>
              : <p className="adm-muted adm-small">Новая версия начнёт действовать сразу; программа на ПК возьмёт её при следующей проверке.{yellow > 0 ? ` Жёлтых замечаний: ${yellow} — публиковать можно.` : ""}</p>}
            <Reason value={reason} onChange={setReason} />
            <div className="adm-row">
              <button className="adm-btn primary" disabled={busy || red > 0 || reason.trim().length < 3} onClick={() => void publish()}>Опубликовать</button>
              <button className="adm-btn" disabled={busy} onClick={() => setPanel(null)}>Отмена</button>
            </div>
          </div>
        )}
        {panel === "history" && <History versions={view.versions} current={pubVersion} busy={busy} onRestore={(v) => void restore(v)} />}
        <Note note={note} />
      </div>
    </div>
  );
}

function SaveText({ save }: { save: { state: string; err?: string } }) {
  if (save.state === "saving") return <span>сохраняю…</span>;
  if (save.state === "dirty") return <span>есть несохранённая правка</span>;
  if (save.state === "error") return <span className="adm-err">не сохранилось: {save.err}</span>;
  return <span>черновик сохранён</span>;
}

/** Проверка сервера: красное мешает публикации, жёлтое — нет; клик ведёт к месту. */
export function ProblemList({ problems, def, onPlace }: { problems: RinaProblem[]; def: RinaDefaults; onPlace: (p: RinaProblem) => void }) {
  if (!problems.length) return <p className="adm-muted adm-small adm-re-pane">Проблем нет.</p>;
  const where = (p: RinaProblem) => {
    const place = problemPlace(p.path);
    if (place?.tab === "reactions") return def.meta.events[place.id]?.title ?? place.id;
    if (place?.tab === "phrases") return `${def.meta.phrases[place.key]?.title ?? place.key}${place.i !== null ? `, фраза ${place.i + 1}` : ""}`;
    return p.path;
  };
  const sorted = [...problems].sort((a, b) => (a.level === b.level ? 0 : a.level === "red" ? -1 : 1));
  return (
    <ul className="adm-re-probs adm-re-pane">
      {sorted.map((p, i) => (
        <li key={i}>
          <button className={`adm-re-prob ${p.level}`} disabled={!problemPlace(p.path)} onClick={() => onPlace(p)}>
            <span className={`adm-al-st ${p.level === "red" ? "bad" : "warn"}`}>{p.level === "red" ? "нельзя" : "замечание"}</span>
            <b>{where(p)}</b> <span>{p.text}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Версии: новые сверху и «как в коде»; любую — в черновик. */
export function History({ versions, current, busy, onRestore }: { versions: RinaVersionRow[]; current: number; busy: boolean; onRestore: (v: number) => void }) {
  const rows: RinaVersionRow[] = [...versions, { version: 0, at: "", reason: "", source: "code", from_version: null }];
  return (
    <div className="adm-scroll adm-re-pane">
      <table className="adm-table">
        <thead><tr><th>Версия</th><th>Когда</th><th>Откуда</th><th>Причина</th><th /></tr></thead>
        <tbody>{rows.map((v) => (
          <tr key={v.version}>
            <td className="adm-num">{vText(v.version)}{v.version === current && <div><span className="adm-al-st ok">действует</span></div>}</td>
            <td className="adm-num">{v.at ? dt(v.at) : "—"}</td>
            <td>{v.version === 0 ? <span className="adm-muted">набор из программы</span> : v.source === "restore" ? `возврат ${vText(v.from_version ?? 0)}` : "публикация"}</td>
            <td className="adm-al-text">{v.reason || <span className="adm-muted">—</span>}</td>
            <td><button className="adm-btn small" disabled={busy} onClick={() => onRestore(v.version)}>Вернуть в черновик</button></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

// ——— Общие мелочи.
const Thumb = ({ name, size = 30 }: { name: string; size?: number }) =>
  name in POSE_NAMES
    ? <img className="adm-re-th" src={`/maid/${name}.webp`} alt="" width={size} height={Math.round(size * 192 / 180)} loading="lazy" title={`${poseName(name)} (${name})`} />
    : <span className="adm-re-th miss" style={{ width: size, height: Math.round(size * 192 / 180) }} title={`нет такой позы: ${name}`}>?</span>;

/** Число с полем-строкой: пока набирают «0.» или стёрли всё, значение в черновике не трогаем. */
function NumInput({ value, onChange, min, max, label, disabled }: {
  value: number; onChange: (v: number) => void; min: number; max: number; label: string; disabled?: boolean;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => { if (Number(text.replace(",", ".")) !== value) setText(String(value)); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const bad = !Number.isFinite(Number(text.replace(",", "."))) || text.trim() === "" || Number(text.replace(",", ".")) < min || Number(text.replace(",", ".")) > max;
  return (
    <input className={`adm-tf-reason adm-re-num${bad ? " err" : ""}`} inputMode="decimal" aria-label={label} aria-invalid={bad} value={text} disabled={disabled}
      onChange={(e) => {
        setText(e.target.value);
        const v = Number(e.target.value.replace(",", "."));
        if (e.target.value.trim() !== "" && Number.isFinite(v)) onChange(v);
      }} />
  );
}

/** Выбор позы по миниатюре. */
function PosePicker({ poses, cur, onPick, onClose }: { poses: string[]; cur?: string; onPick: (n: string) => void; onClose: () => void }) {
  return (
    <div className="adm-re-picker" role="listbox" aria-label="Поза">
      <div className="adm-re-picker-h"><span className="adm-muted adm-small">Выберите позу</span>
        <button className="adm-x" aria-label="Закрыть выбор позы" onClick={onClose}><Icon name="close" size={16} /></button></div>
      <div className="adm-re-picker-grid">
        {poses.map((p) => (
          <button key={p} role="option" aria-selected={p === cur} className={p === cur ? "on" : ""} title={`${poseName(p)} (${p})`} onClick={() => onPick(p)}>
            <Thumb name={p} size={40} /><span>{poseName(p)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const ChangedMark = () => <span className="adm-re-ch" title="Изменено в черновике, ещё не опубликовано">изменено</span>;

// ——— «Реакции».
function Reactions({ def, draft, problems, changed, pub, group, setGroup, q, setQ, sel, setSel, edit, locked }: {
  def: RinaDefaults; draft: RinaBody; problems: RinaProblem[]; changed: Set<string>; pub: RinaBody | null;
  group: string; setGroup: (g: string) => void; q: string; setQ: (v: string) => void; sel: string | null; setSel: (id: string | null) => void;
  edit: (e: RinaEdit) => void; locked: boolean;
}) {
  const rows = eventRows(def, group, q);
  const count = (g: string) => Object.values(def.meta.events).filter((m) => m.group === g).length;
  const selMeta = sel ? def.meta.events[sel] : undefined;
  const selEv = sel ? eventOf(draft, def, sel) : undefined;
  return (
    <div className="adm-re-react">
      <div className="adm-re-groups" role="tablist" aria-label="Группы событий">
        {def.meta.groups.map((g) => (
          <button key={g.id} role="tab" aria-selected={!q && g.id === group} className={!q && g.id === group ? "on" : ""} onClick={() => setGroup(g.id)}>
            {g.title} <span className="adm-num adm-muted">{count(g.id)}</span>
            {Object.entries(def.meta.events).some(([id, m]) => m.group === g.id && changed.has(id)) && <i className="adm-re-dot" title="Есть изменения" />}
          </button>
        ))}
      </div>
      <input className="adm-tf-reason adm-re-q" type="search" placeholder="Поиск по названию события" aria-label="Поиск по названию" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className={`adm-re-split${selMeta && selEv ? " open" : ""}`}>
        <div className="adm-panel adm-scroll adm-re-tablebox">
          {rows.length === 0 ? <p className="adm-muted">Ничего не нашлось.</p> : (
            <table className="adm-table adm-re-table">
              <thead><tr><th>Вкл.</th><th>Событие</th><th>Картинки</th><th className="num">Сек</th><th>Звук</th><th className="num">Шанс</th></tr></thead>
              <tbody>{rows.map(({ id, meta }) => {
                const ev = eventOf(draft, def, id);
                if (!ev) return null;
                const bad = problems.some((p) => p.level === "red" && problemPlace(p.path)?.tab === "reactions" && (problemPlace(p.path) as { id: string }).id === id);
                return (
                  <tr key={id} className={`click${sel === id ? " on" : ""}${ev.on || meta.kind === "base" ? "" : " off"}`} onClick={() => setSel(id)}>
                    <td onClick={(e) => e.stopPropagation()}>
                      {editable(meta, "on")
                        ? <input type="checkbox" aria-label={`«${meta.title}» включено`} checked={ev.on} disabled={locked} onChange={(e) => edit({ op: "on", id, on: e.target.checked })} />
                        : <span className="adm-muted adm-small">основа</span>}
                    </td>
                    <td>
                      <span className="adm-re-title">{meta.title}</span>{changed.has(id) && <> <ChangedMark /></>}
                      {bad && <> <span className="adm-al-st bad">ошибка</span></>}
                      {q && <div className="adm-muted adm-small">{def.meta.groups.find((g) => g.id === meta.group)?.title}</div>}
                    </td>
                    <td><Pics ev={ev} /></td>
                    <td className="num adm-num">{editable(meta, "sec") ? ev.steps.map((s) => s.sec).join(" → ") : <span className="adm-muted">—</span>}</td>
                    <td className="adm-small">{editable(meta, "sound") ? soundText(ev.sound) : <span className="adm-muted">—</span>}</td>
                    <td className="num adm-num">{meta.chance && ev.chance !== undefined ? `${Math.round(ev.chance * 100)}%` : <span className="adm-muted">—</span>}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          )}
        </div>
        {sel && selMeta && selEv && (
          <EventCard key={sel} id={sel} meta={selMeta} ev={selEv} def={def} pubEv={pub ? eventOf(pub, def, sel) : undefined} changed={changed.has(sel)}
            problems={problems.filter((p) => { const pl = problemPlace(p.path); return pl?.tab === "reactions" && pl.id === sel; })}
            edit={edit} locked={locked} onClose={() => setSel(null)} />
        )}
      </div>
    </div>
  );
}

/** Картинки события миниатюрами: шаги через стрелку. */
function Pics({ ev }: { ev: RinaEvent }) {
  return (
    <span className="adm-re-pics">
      {ev.steps.map((s, i) => (
        <span key={i} className="adm-re-step">
          {i > 0 && <i className="adm-re-then" aria-label="потом" />}
          {s.pics.map((p, j) => <Thumb key={j} name={p.name} />)}
        </span>
      ))}
    </span>
  );
}

export function EventCard({ id, meta, ev, def, pubEv, changed, problems, edit, locked, onClose }: {
  id: string; meta: RinaDefaults["meta"]["events"][string]; ev: RinaEvent; def: RinaDefaults; pubEv?: RinaEvent; changed: boolean;
  problems: RinaProblem[]; edit: (e: RinaEdit) => void; locked: boolean; onClose: () => void;
}) {
  const [pick, setPick] = useState<{ step: number; pic: number | null } | null>(null);
  const canSteps = editable(meta, "steps");
  const offText = meta.kind === "bubble" ? "облачко говорит без своей позы" : "Рина на это событие не реагирует, остаётся в основе";
  return (
    <aside className="adm-re-card" aria-label={`Правка: ${meta.title}`}>
      <div className="adm-card-head"><b>{meta.title}</b><button className="adm-x" aria-label="Закрыть правку" onClick={onClose}><Icon name="close" size={16} /></button></div>
      <p className="adm-muted adm-small">{meta.where}</p>
      <p className="adm-muted adm-small adm-num">{id} · {meta.src}</p>
      {changed && (
        <div className="adm-row">
          <ChangedMark />
          {pubEv && <button className="adm-btn small" disabled={locked} onClick={() => edit({ op: "event-set", id, to: pubEv })}>Вернуть как опубликовано</button>}
        </div>
      )}
      {editable(meta, "on") && (
        <label className="adm-re-on">
          <input type="checkbox" checked={ev.on} disabled={locked} onChange={(e) => edit({ op: "on", id, on: e.target.checked })} />
          <span>{ev.on ? "Включено" : <>Выключено — {offText}</>}</span>
        </label>
      )}
      {ev.steps.map((s, i) => (
        <div key={i} className="adm-re-stp">
          <div className="adm-re-stp-h">
            <b>{ev.steps.length > 1 ? `${i === 0 ? "Сначала" : "Потом"} · шаг ${i + 1}` : meta.kind === "base" ? "Основа" : "Картинка"}</b>
            {canSteps && ev.steps.length > 1 && <button className="adm-btn small" disabled={locked} onClick={() => edit({ op: "step-del", id, step: i })}>Убрать шаг</button>}
          </div>
          {s.pics.map((p, j) => (
            <div key={j} className="adm-re-pic">
              <button className="adm-re-pk" disabled={locked} onClick={() => setPick({ step: i, pic: j })} aria-label={`Сменить позу «${poseName(p.name)}»`}><Thumb name={p.name} size={36} /></button>
              <span className="adm-re-pn">{poseName(p.name)}<small className="adm-num">{p.name}</small></span>
              {s.pics.length > 1 && (
                <>
                  <NumInput value={p.chance} min={0} max={1000} label={`Вес позы «${poseName(p.name)}»`} disabled={locked}
                    onChange={(v) => edit({ op: "pic-chance", id, step: i, pic: j, chance: v })} />
                  <span className="adm-num adm-small adm-re-pct">{picPercent(s.pics, j)}%</span>
                  <button className="adm-x" disabled={locked} aria-label={`Убрать позу «${poseName(p.name)}»`} onClick={() => edit({ op: "pic-del", id, step: i, pic: j })}><Icon name="close" size={15} /></button>
                </>
              )}
            </div>
          ))}
          {pick?.step === i && (
            <PosePicker poses={def.meta.poses} cur={pick.pic !== null ? s.pics[pick.pic]?.name : undefined} onClose={() => setPick(null)}
              onPick={(n) => { edit(pick.pic !== null ? { op: "pic", id, step: i, pic: pick.pic, name: n } : { op: "pic-add", id, step: i, name: n }); setPick(null); }} />
          )}
          <div className="adm-row">
            <button className="adm-btn small" disabled={locked || s.pics.length >= MAX_PICS} onClick={() => setPick({ step: i, pic: null })}>Добавить вариант</button>
            {s.pics.length > 1 && <span className="adm-muted adm-small">Вариант выбирается случайно по весу.</span>}
          </div>
          {editable(meta, "sec")
            ? <label className="adm-re-field">Держать <NumInput value={s.sec} min={0.5} max={1800} label={`Секунды шага ${i + 1}`} disabled={locked}
                onChange={(v) => edit({ op: "sec", id, step: i, sec: v })} /> с</label>
            : meta.kind === "react" && meta.fixed?.includes("sec") ? <span className="adm-muted adm-small">Длина — один показ анимации, не правится.</span> : null}
        </div>
      ))}
      {canSteps && ev.steps.length < MAX_STEPS && <button className="adm-btn small" disabled={locked} onClick={() => edit({ op: "step-add", id })}>Добавить шаг «потом»</button>}
      {meta.kind === "bubble" && <p className="adm-muted adm-small">Поза к облачку: держится, пока висит облачко. Звук и секунды здесь не правятся.</p>}
      {meta.kind === "base" && <p className="adm-muted adm-small">Основа: Рина в ней, пока длится состояние. Выключить нельзя.</p>}
      {editable(meta, "sound") && (
        <label className="adm-re-field">Звук
          <select className="adm-tf-reason" value={ev.sound} disabled={locked} onChange={(e) => edit({ op: "sound", id, sound: e.target.value })}>
            <option value="auto">по картинке</option>
            <option value="none">без звука</option>
            {def.meta.sounds.map((f) => <option key={f} value={`file:${f}`}>файл «{f}»</option>)}
          </select>
        </label>
      )}
      {editable(meta, "chance") && (
        <label className="adm-re-field">Шанс <NumInput value={Math.round((ev.chance ?? 0) * 1000) / 10} min={0} max={100} label="Шанс, %" disabled={locked}
          onChange={(v) => edit({ op: "chance", id, chance: Math.round(v * 10) / 1000 })} /> % за проверку</label>
      )}
      {problems.length > 0 && (
        <ul className="adm-re-inline">{problems.map((p, k) => <li key={k} className={p.level === "red" ? "adm-err" : "adm-re-warn"}>{p.text}</li>)}</ul>
      )}
    </aside>
  );
}

// ——— «Фразы».
function Phrases({ def, draft, problems, changed, pub, set, setSet, focus, edit, locked }: {
  def: RinaDefaults; draft: RinaBody; problems: RinaProblem[]; changed: Set<string>; pub: RinaBody | null; set: string; setSet: (k: string) => void;
  focus: number | null; edit: (e: RinaEdit) => void; locked: boolean;
}) {
  const [q, setQ] = useState("");
  const [softOnly, setSoftOnly] = useState(false);
  const sets = Object.keys(def.meta.phrases);
  const firstSoft = sets.find((k) => k.startsWith("soft"));
  const soft = set.startsWith("soft");
  const query = q.trim().toLowerCase();
  const keys = sets.filter((k) => (!softOnly || k.startsWith("soft")) &&
    (!query || def.meta.phrases[k].title.toLowerCase().includes(query) || k.toLowerCase().includes(query)));
  const m = def.meta.phrases[set];
  const list = phrasesOf(draft, def, set);
  const [picked, pick] = useState(focus ?? 0);
  const [run, replay] = useState(0);
  const current = Math.min(picked, list.length - 1);
  const probs = problems.filter((p) => { const pl = problemPlace(p.path); return pl?.tab === "phrases" && pl.key === set; });
  useEffect(() => {
    pick(focus ?? 0);
    if (!soft) setSoftOnly(false);
    if (focus !== null) document.getElementById(`adm-re-ph-${focus}`)?.scrollIntoView({ block: "center" });
  }, [focus, set, soft]);
  return (
    <div className="adm-re-phr">
      <aside className="adm-re-sets">
        {firstSoft && <div className="adm-seg-ctl" role="group" aria-label="Наборы фраз">
          <button type="button" className={!softOnly ? "on" : ""} aria-pressed={!softOnly} onClick={() => { setSoftOnly(false); setQ(""); }}>Все</button>
          <button type="button" className={softOnly ? "on" : ""} aria-pressed={softOnly} onClick={() => {
            setSoftOnly(true); setQ(""); if (!soft) setSet(firstSoft);
          }}>Напоминания</button>
        </div>}
        <input className="adm-tf-reason" type="search" placeholder="Поиск набора" aria-label="Поиск набора" value={q} onChange={(e) => setQ(e.target.value)} />
        <nav>{keys.map((k) => (
          <button key={k} className={k === set ? "on" : ""} aria-current={k === set ? "true" : undefined} onClick={() => setSet(k)}>
            <span>{def.meta.phrases[k].title}</span>
            <span className="adm-num adm-muted">{phrasesOf(draft, def, k).length}</span>
            {changed.has(k) && <i className="adm-re-dot" title="Есть изменения" />}
          </button>
        ))}</nav>
      </aside>
      {m ? (
        <section className="adm-panel adm-re-set">
          <h2 className="adm-h2">{m.title} <span className="adm-muted adm-small adm-num">{set}</span> {changed.has(set) && <ChangedMark />}</h2>
          <p className="adm-muted adm-small">{m.where}</p>
          {set !== "softAck" && (
            <p className="adm-muted adm-small">
              {m.vars.length ? <>{soft ? "В каждую фразу добавьте " : "Программа подставит значения вместо "}
                {m.vars.map((v) => <span key={v} className="adm-chip adm-num">{`{${v}}`}</span>)}. </> : "Подстановок нет. "}
              Слово «хозяин» программа меняет на обращение человека. {soft
                ? <>Жёлтым маркером можно выделить <span className="adm-num">{m.vars.includes("title") ? "[маркер]{title}[/]" : "[маркер]слово[/]"}</span>.</>
                : "Разметка слов: [крик]слово[/]."}
            </p>
          )}
          {changed.has(set) && pub && <div><button className="adm-btn small" disabled={locked} onClick={() => edit({ op: "phrases-set", key: set, to: phrasesOf(pub, def, set) })}>Вернуть набор как опубликовано</button></div>}
          {probs.filter((p) => problemPlace(p.path)?.tab === "phrases" && (problemPlace(p.path) as { i: number | null }).i === null).map((p, k) => (
            <p key={k} className={p.level === "red" ? "adm-err" : "adm-re-warn"}>{p.text}</p>
          ))}
          <div className="adm-re-edit">
            {list[current] && <PhrasePreview speech={phrasePreview(draft, def, set, list[current])} index={current} group={set} run={run} replay={() => replay(run + 1)} />}
            <ol className="adm-re-lines">
              {list.map((ph, i) => (
                <PhraseRow key={i} i={i} ph={ph} ack={set === "softAck"} poses={m.pose === false ? null : def.meta.poses} focus={current === i} locked={locked} only={list.length <= 1}
                  problems={probs.filter((p) => { const pl = problemPlace(p.path); return pl?.tab === "phrases" && pl.i === i; })}
                  onFocus={() => pick(i)} onPreview={() => { pick(i); replay(run + 1); }}
                  onPatch={(patch) => { pick(i); edit({ op: "phrase", key: set, i, patch }); }}
                  onDel={() => { pick(i < current ? current - 1 : Math.min(current, list.length - 2)); edit({ op: "phrase-del", key: set, i }); }} />
              ))}
            </ol>
          </div>
          <div><button className="adm-btn small" disabled={locked} onClick={() => {
            pick(list.length);
            edit({ op: "phrase-add", key: set });
            requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(`#adm-re-ph-${list.length} textarea`)?.focus());
          }}>Добавить фразу</button></div>
        </section>
      ) : <p className="adm-muted">Выберите набор.</p>}
    </div>
  );
}

export function PhraseRow({ i, ph, poses, focus, locked, only, problems, onPatch, onDel, onFocus, onPreview, ack }: {
  i: number; ph: RinaPhrase; poses: string[] | null; focus: boolean; locked: boolean; only: boolean; problems: RinaProblem[];
  ack?: boolean;
  onPatch: (p: Partial<RinaPhrase>) => void; onDel: () => void;
  onFocus?: () => void; onPreview?: () => void;
}) {
  const n = ack ? Array.from(ph.t).length : visibleLen(ph.t);
  const level = ack && (n > ACK_MAX || /[\[\]{}<>\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(ph.t)) ? "red" : phraseLevel(ph.t);
  return (
    <li id={`adm-re-ph-${i}`} className={`adm-re-line${focus ? " hl" : ""}`}>
      <div className="adm-re-line-t">
        <textarea className={`adm-tf-reason${level === "red" ? " err" : ""}`} rows={2} aria-label={`Фраза ${i + 1}`} value={ph.t} disabled={locked}
          onFocus={onFocus} onChange={(e) => onPatch({ t: e.target.value })} />
        <span className={`adm-num adm-small adm-re-cnt ${level}`} title={ack ? "Длина подписи на кнопке" : "Видимых знаков без разметки. Больше 90 длинно для облачка, максимум 200"}>
          {n} / {ack ? ACK_MAX : PHRASE_YELLOW}
        </span>
      </div>
      <div className="adm-re-line-m">
        <button type="button" className="adm-btn small adm-re-play" aria-label={`Фраза ${i + 1} в облачке`} aria-controls="adm-re-preview"
          aria-pressed={focus} disabled={!ph.t.trim()} onClick={onPreview}><Icon name="play" size={14} /> В облачке</button>
        {poses && <label className="adm-re-field">Поза
          {ph.m && <Thumb name={ph.m} size={24} />}
          <select className="adm-tf-reason" value={ph.m ?? ""} disabled={locked} onChange={(e) => onPatch({ m: e.target.value || undefined })}>
            <option value="">— без позы</option>
            {poses.map((p) => <option key={p} value={p}>{poseName(p)} ({p})</option>)}
          </select>
        </label>}
        <label className="adm-re-field">
          <input type="checkbox" checked={Boolean(ph.h)} disabled={locked} onChange={(e) => onPatch({ h: e.target.checked ? [9, 18] : undefined })} /> Часы
          {ph.h && (
            <>
              <NumInput value={ph.h[0]} min={0} max={24} label="С часа" disabled={locked} onChange={(v) => onPatch({ h: [Math.round(v), ph.h![1]] })} />
              –
              <NumInput value={ph.h[1]} min={0} max={24} label="До часа" disabled={locked} onChange={(v) => onPatch({ h: [ph.h![0], Math.round(v)] })} />
            </>
          )}
        </label>
        <label className="adm-re-field">День
          <select className="adm-tf-reason" value={ph.day ?? ""} disabled={locked} onChange={(e) => onPatch({ day: (e.target.value || undefined) as RinaPhrase["day"] })}>
            <option value="">любой</option>
            <option value="good">хороший</option>
            <option value="bad">плохой</option>
          </select>
        </label>
        <button className="adm-btn small danger" disabled={locked || only} title={only ? "Последнюю фразу набора не убрать" : undefined} onClick={onDel}>Убрать</button>
      </div>
      {problems.length > 0 && <ul className="adm-re-inline">{problems.map((p, k) => <li key={k} className={p.level === "red" ? "adm-err" : "adm-re-warn"}>{p.text}</li>)}</ul>}
    </li>
  );
}

// ——— «Альбом»: только чтение.
export function Album({ def, draft, onPlace }: { def: RinaDefaults; draft: RinaBody; onPlace: (p: RinaPlace) => void }) {
  const uses = poseUses(draft, def);
  return (
    <div className="adm-re-album">
      {def.meta.poses.map((p) => {
        const u = uses[p];
        const none = !u.events.length && !u.phrases.length;
        return (
          <section key={p} className={`adm-re-pose${none ? " none" : ""}`}>
            <Thumb name={p} size={90} />
            <div className="adm-re-pose-b">
              <b>{poseName(p)}</b> <span className="adm-muted adm-small adm-num">{p}</span>
              {none && <div className="adm-muted adm-small">Нигде не используется</div>}
              {u.events.length > 0 && (
                <div className="adm-small"><span className="adm-muted">События: </span>
                  {u.events.map((e, k) => <span key={e.id}>{k > 0 && ", "}<a className="adm-re-a" href={rinaTabPath("reactions")}
                    onClick={(ev) => { ev.preventDefault(); onPlace({ tab: "reactions", id: e.id }); }}>{e.title}</a></span>)}
                </div>
              )}
              {u.phrases.length > 0 && (
                <div className="adm-small"><span className="adm-muted">Фразы: </span>
                  {u.phrases.map((f, k) => <span key={f.key}>{k > 0 && ", "}<a className="adm-re-a" href={rinaTabPath("phrases")}
                    onClick={(ev) => { ev.preventDefault(); onPlace({ tab: "phrases", key: f.key, i: null }); }}>{f.title}</a> <span className="adm-num adm-muted">×{f.n}</span></span>)}
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
