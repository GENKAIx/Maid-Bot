import { useEffect, useState } from "react";
import { get } from "../api";
import { ALBUM_CARDS, albumCount, albumIndex, albumStep } from "../album";
import { Empty, Spinner } from "../components";
import { humanDay, todayKey } from "../format";
import { Icon } from "../icons";

// Реакции, которые уже показал виджет на ПК, открыты и подписаны. Остальные — силуэты «?»
// без подсказок. Отметки шлёт виджет (desktop/renderer/album.js → /api/album), сайт только читает.

type Album = { seen: Record<string, string>; total: number };

export function Album({ version }: { version: number }) {
  const [album, setAlbum] = useState<Album | null>(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState("");

  useEffect(() => {
    let alive = true;
    get<Album>("/api/album").then((a) => {
      if (alive) { setAlbum(a); setError(""); }
    }).catch((e) => alive && setError((e as Error).message));
    return () => { alive = false; };
  }, [version]);

  if (error) return <Empty>Не загрузилось: {error}</Empty>;
  if (!album) return <Spinner />;

  const open = albumCount(album.seen);
  const all = ALBUM_CARDS.length;
  const index = albumIndex(album.seen, picked);
  const card = ALBUM_CARDS[index];
  const seenAt = album.seen[card.id];
  const firstDay = seenAt && todayKey(new Date(seenAt));

  return (
    <div className="alb">
      <header className="alb-head">
        <div>
          <h2 className="screen-title">Альбом</h2>
          <p className="alb-lead">Карточка открывается при первом показе реакции в виджете на ПК.</p>
        </div>
        <div className="alb-count" aria-label={`Открыто ${open} из ${all}`}>
          <b>{open}</b><span>из {all}</span>
          <i><i style={{ width: `${(open / all) * 100}%` }} /></i>
        </div>
      </header>

      <div className="alb-layout">
        <section className={`alb-show ${seenAt ? "" : "lock"}`} aria-label="Просмотр реакции">
          <div className="alb-number">№ {String(index + 1).padStart(2, "0")}<Icon name="adm-spark" size={18} /></div>
          <div className="alb-art">
            <img key={card.id} src={`/maid/${card.id}.webp`} alt="" width={180} height={192} />
          </div>
          <div className="alb-caption" aria-live="polite" aria-atomic="true">
            <h3>{seenAt ? card.name : "Ещё не открыта"}</h3>
            <small>{seenAt ? `Первый показ · ${firstDay === todayKey() ? "сегодня" : humanDay(firstDay, firstDay.slice(0, 4) !== todayKey().slice(0, 4))}` : `Карточка № ${index + 1}`}</small>
          </div>
          <div className="alb-controls">
            <button type="button" className="ghost" aria-label="Предыдущая реакция" onClick={() => setPicked(albumStep(index, -1))}><Icon name="chevron-left" size={17} /></button>
            <button type="button" className="ghost" aria-label="Следующая реакция" onClick={() => setPicked(albumStep(index, 1))}><Icon name="chevron-right" size={17} /></button>
          </div>
        </section>
        <div className="alb-grid">
          {ALBUM_CARDS.map((c, i) => {
            const seen = Boolean(album.seen[c.id]);
            return (
              <button type="button" key={c.id} className={`alb-card ${seen ? "" : "lock"} ${i === index ? "on" : ""}`}
                onClick={() => setPicked(c.id)} aria-pressed={i === index} aria-label={seen ? c.name : `Карточка № ${i + 1}, ещё не открыта`}>
                <img src={`/maid/${c.id}.webp`} alt="" width={77} height={82} loading="lazy" />
                <span>{seen ? c.name : "?"}</span>
              </button>
            );
          })}
        </div>
      </div>
      {open === all && <p className="alb-done">Альбом собран целиком.</p>}
    </div>
  );
}
