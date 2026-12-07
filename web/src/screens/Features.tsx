import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { NoteBar, useNote } from "../components";
import { BACK_TEXT, OFFER_GONE, OFFER_TEXT } from "../compose";
import { offer, takeBack } from "../Composer";
import {
  ALL, countText, featureSection, FEATURE_ROWS, markParts, matchCount, placesText, SECTIONS, sectionPath, shownSections, START_ROWS,
  type FeatureRow,
} from "../features";
import { Icon } from "../icons";
import { navigate } from "../router";
import { track } from "../usage";
import { WidgetDemo } from "../widgetdemo/WidgetDemo";

// «Рина → Возможности» (решение владельца 07.12.2026, вариант В ревью docs/review/ревью-возможности-2026-12-07.html).
// Сверху поле «Найти возможность» и ряд разделов (отбор одного списка, адрес /features/<раздел>; это не вкладки), на «Всё»
// без поиска — блок «С чего начать» (семь строк с номерами), ниже разделы со строками: название, польза, фраза
// «Скажите Рине: …» (щелчок ставит её в общую строку ввода, отправляет человек), где это и «Показать пример» / «Открыть».
// Справа — карточка «Так это выглядит» с копией виджета (widgetdemo/WidgetDemo.tsx), которая проигрывает пример строки;
// до 900 px карточка раскрывается под открытой строкой. Сам пример не запускается: только по кнопке; при «меньше движения»
// копия сразу показывает итог. Список — features.ts, к серверу экран не ходит, записи человека не меняются.

/** Узкое окно: карточка с копией виджета — под открытой строкой (перелом двухколоночных экранов, 900 px). */
const NARROW = "(max-width: 900px)";
function useNarrow() {
  const [narrow, setNarrow] = useState(() => typeof matchMedia === "function" && matchMedia(NARROW).matches);
  useEffect(() => {
    const m = matchMedia(NARROW);
    const on = () => setNarrow(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return narrow;
}

/** Найденное в строке — подсвечено. */
function Hl({ s, q }: { s: string; q: string }) {
  const [a, hit, b] = markParts(s, q);
  return hit ? <>{a}<mark>{hit}</mark>{b}</> : <>{s}</>;
}

type Demo = "idle" | "playing" | "done";

/** Карточка «Так это выглядит»: название примера, «Повторить», копия виджета и подпись. */
function Preview({ row, runKey, onAgain, inRow = false }: { row: FeatureRow | null; runKey: number; onAgain: () => void; inRow?: boolean }) {
  const [state, setState] = useState<Demo>("idle");
  return (
    <div className={`ft-pv${inRow ? " in-row" : ""}`}>
      <div className="ft-pv-head">
        {!inRow && <h3>Так это выглядит</h3>}
        <span className={row ? "ft-pv-title" : "ft-pv-title idle"}>{row ? row.title : "Нажмите «Показать пример» у возможности слева."}</span>
        {row && <button type="button" className="link ft-again" onClick={onAgain}><Icon name="repeat" size={16} />Повторить</button>}
      </div>
      <WidgetDemo demo={row?.demo ?? null} runKey={runKey} onState={setState} />
      {/* Итог словами — для тех, кто пример не видит или смотрит без движения. */}
      <p className="ft-pv-res" role="status">{row?.res && state === "done" ? `Итог: ${row.res}` : ""}</p>
      <p className="ft-pv-note">Пример условный: слова Рины и числа в программе другие, ваши записи не меняются.</p>
    </div>
  );
}

function Row({ r, k, num, q, open, narrow, runKey, onPlay, onAgain, onSay, onGo }: {
  r: FeatureRow; k: string; num?: number; q: string; open: boolean; narrow: boolean; runKey: number;
  onPlay: (k: string) => void; onAgain: () => void; onSay: (r: FeatureRow) => void; onGo: (r: FeatureRow) => void;
}) {
  return (
    <div className={`ft-row${open ? " open" : ""}`} data-row={k}>
      <div className="ft-row-main">
        <div className="ft-row-head">
          {num !== undefined && <span className="ft-num" aria-hidden="true">{num}</span>}
          <b><Hl s={r.title} q={q} /></b>
          {r.pc && <span className="chip">в программе на компьютере</span>}
        </div>
        <div className="ft-text"><Hl s={r.text} q={q} /></div>
        {r.say && (
          <div className="ft-say">
            <span>Скажите Рине:</span>
            <button type="button" className="ft-phrase" onClick={() => onSay(r)} aria-label={`Подставить в строку ввода: ${r.say}`}><Hl s={r.say} q={q} /></button>
          </div>
        )}
        <span className="ft-where">{r.where ? <>Где: <b><Hl s={r.where} q={q} /></b></> : placesText(r)}</span>
      </div>
      <div className="ft-row-side">
        {r.demo && (
          <button type="button" className="ft-btn" aria-pressed={open} aria-label={`Показать пример: ${r.title}`} onClick={() => onPlay(k)}>
            <Icon name="play" size={16} />Показать пример
          </button>
        )}
        {r.go && (
          <a className="ft-go" href={r.go} aria-label={`Открыть: ${r.where}`} onClick={(e) => { e.preventDefault(); onGo(r); }}>
            Открыть<Icon name="arrow-right" size={16} />
          </a>
        )}
      </div>
      {open && narrow && <Preview row={r} runKey={runKey} onAgain={onAgain} inRow />}
    </div>
  );
}

export function Features({ admin = false, section }: { admin?: boolean; section?: string }) {
  const sec = featureSection(section);
  const [q, setQ] = useState("");
  // Открытый пример: ключ строки («top-<id>» в блоке «С чего начать», иначе id) и номер запуска — «Повторить» растит его.
  const [open, setOpen] = useState<string | null>(null);
  const [runKey, setRunKey] = useState(0);
  const [note, say] = useNote();
  const placed = useRef("");
  // Фразу отправили, стёрли или поправили — плашка с «Отменить» снимается: рядом с новой записью она читалась бы как её отмена.
  const shown = useRef(note);
  shown.current = note;
  useEffect(() => {
    const gone = () => { if (shown.current?.undo) say(null); };
    window.addEventListener(OFFER_GONE, gone);
    return () => window.removeEventListener(OFFER_GONE, gone);
  }, [say]);
  const narrow = useNarrow();
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const edge = useRef<HTMLElement>(null);
  const side = useRef<HTMLElement>(null);
  const [stuck, setStuck] = useState(false);

  const query = q.trim();
  const openRow = open ? FEATURE_ROWS.find((r) => r.id === open.replace(/^top-/, "")) ?? null : null;
  const list = shownSections(sec, query);
  const start = sec === ALL && !query;
  const scroller = () => root.current?.closest<HTMLElement>(".content") ?? null;

  // Полоса поиска и разделов прилипла к верху — под ней появляется черта.
  useEffect(() => {
    const el = edge.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setStuck(!e.isIntersecting), { root: scroller() });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Карточка справа выше области прокрутки (невысокое окно) — прилипает не верхом, а низом: её верх уходит вверх ровно на
  // нехватку, и строка ввода копии виджета не остаётся под краем навсегда.
  useLayoutEffect(() => {
    const el = side.current, box = scroller();
    if (!el || !box || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      const cs = getComputedStyle(box);
      const room = box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      el.style.top = `${Math.min(0, Math.round(room - el.offsetHeight))}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    ro.observe(box);
    return () => ro.disconnect();
  }, [narrow]);

  // Узкое окно: карточка открытой строки встаёт под полосу разделов — копия виджета высокая, ей нужен весь экран (название
  // строки повторено в шапке карточки). Полоса на это время не прилипает (styles.css .ft.playing) и места не занимает.
  useLayoutEffect(() => {
    if (!open || !narrow) return;
    const box = scroller(), card = root.current?.querySelector<HTMLElement>(`[data-row="${open}"] .ft-pv`);
    if (!box || !card) return;
    const held = bar.current && getComputedStyle(bar.current).position === "sticky" ? bar.current.offsetHeight : 0;
    box.scrollTop += card.getBoundingClientRect().top - box.getBoundingClientRect().top - held - 6;
  }, [open, narrow]);

  // Телефон: ряд разделов — лента; выбранный раздел встаёт на вид (и при входе по адресу /features/<раздел>).
  useEffect(() => {
    const box = bar.current?.querySelector<HTMLElement>(".ft-secs"), on = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!box || !on || box.scrollWidth <= box.clientWidth) return;
    box.scrollLeft += on.getBoundingClientRect().left - box.getBoundingClientRect().left - (box.clientWidth - on.offsetWidth) / 2;
  }, [sec]);

  const close = () => setOpen(null);
  const pick = (id: string) => {
    close();
    navigate(sectionPath(id), true);
    const box = scroller();
    if (box) box.scrollTop = 0;
  };
  const find = (v: string) => {
    // Начали искать — ищем во всех разделах; пример закрывается (его строка может уйти из списка).
    if (!query && v.trim() && sec !== ALL) navigate(sectionPath(ALL), true);
    setQ(v);
    close();
  };
  const play = (k: string) => {
    // В узком окне повторный щелчок по открытой строке сворачивает карточку.
    if (open === k && narrow) return close();
    track("site.feature_demo");
    setOpen(k);
    setRunKey((n) => n + 1);
  };
  const again = () => setRunKey((n) => n + 1);
  const phrase = (r: FeatureRow) => {
    const got = offer(r.say!);
    if (got === "placed") { track("site.feature_say"); placed.current = r.say!; }
    say({ text: OFFER_TEXT[got], undo: got === "placed" ? 1 : undefined });
  };
  // «Отменить»: что вышло, говорит строка ввода (убрана / фразу правили / её там уже нет).
  const unsay = () => say({ text: BACK_TEXT[takeBack(placed.current)] });
  const go = (r: FeatureRow) => { track("site.feature_open"); navigate(r.go!); };

  const row = (r: FeatureRow, num?: number) => {
    const k = num !== undefined ? `top-${r.id}` : r.id;
    return <Row key={k} r={r} k={k} num={num} q={query} open={open === k} narrow={narrow} runKey={runKey} onPlay={play} onAgain={again} onSay={phrase} onGo={go} />;
  };

  return (
    <div className={`screen ft${open && narrow ? " playing" : ""}`} ref={root}>
      <div className="ft-main">
        <h2 className="screen-title">Возможности</h2>
        <p className="muted ft-lead">Всё, что умеет Рина. Сверху семь возможностей, с которых удобно начать, ниже полный список по разделам.</p>
        <i className="ft-edge" ref={edge} aria-hidden="true" />
        <div className={`ft-bar${stuck ? " stuck" : ""}`} ref={bar}>
          <label className="ft-find">
            <Icon name="search" size={16} />
            <input type="search" value={q} onChange={(e) => find(e.target.value)} placeholder="Найти возможность" aria-label="Найти возможность" />
            {query && <button type="button" className="ghost ft-clear" onClick={() => setQ("")} aria-label="Очистить поиск"><Icon name="close" size={16} /></button>}
          </label>
          {/* Отбор одного списка, не вкладки: чипы с aria-pressed (образец — «История»). */}
          <div className="ft-secs" role="group" aria-label="Раздел">
            {[{ id: ALL, title: "Всё" }, ...SECTIONS].map((s) => (
              <button type="button" key={s.id} className={`chip-btn ${sec === s.id ? "on" : ""}`} aria-pressed={sec === s.id} onClick={() => pick(s.id)}>
                {s.title}{query && <small>{matchCount(s.id, query)}</small>}
              </button>
            ))}
          </div>
          {note && <NoteBar note={note} onUndo={unsay} onClose={() => say(null)} className="ft-note" />}
        </div>

        {start && (
          <section className="ft-sec ft-start" aria-label="С чего начать">
            <div className="ft-sec-head"><h3>С чего начать</h3><small>Семь возможностей, которые стоит попробовать первыми</small></div>
            <div className="ft-rows">{START_ROWS.map((r) => row(r, r.top))}</div>
          </section>
        )}
        {list.map((s) => (
          <section className="ft-sec" key={s.id} id={`ft-${s.id}`} aria-label={s.title}>
            <div className="ft-sec-head"><h3>{s.title}</h3><small>{countText(s.rows.length)}</small></div>
            <p className="ft-sec-lead">{s.lead}</p>
            <div className="ft-rows">{s.rows.map((r) => row(r))}</div>
          </section>
        ))}
        {!list.length && (sec === ALL ? (
          <div className="ft-none">
            <p>По запросу «{query}» ничего не нашлось. Попробуйте другое слово или напишите Рине своими словами.</p>
            <button type="button" onClick={() => setQ("")}>Очистить</button>
          </div>
        ) : (
          <div className="ft-none">
            <p>В этом разделе по запросу «{query}» ничего нет.</p>
            <button type="button" onClick={() => pick(ALL)}>Искать во всех разделах</button>
          </div>
        ))}
        {/* Справочник для разработки — не в меню (19.11.2026), только отсюда и по адресу /catalog; ссылка — только админу
            (ревью И-06, как пункт «Админка»), главы сервер отдаёт только админу с кодом. */}
        {admin && <p className="muted small ft-catalog">Как всё устроено внутри — <a href="/catalog" onClick={(e) => { e.preventDefault(); navigate("/catalog"); }}>каталог для разработки</a>.</p>}
      </div>
      {!narrow && <aside className="ft-side" ref={side}><Preview row={openRow} runKey={runKey} onAgain={again} /></aside>}
    </div>
  );
}
