import { useEffect, useMemo, useState } from "react";
import { get } from "../api";
import { prettyName } from "../appnames";
import { Card } from "../components";
import { dur } from "../format";
import { DAY_SEC } from "../pcday";
import { KIND_COLOR, KIND_TITLE, kindsByTime, kindStats, parseKinds, type KindMap } from "../pckinds";
import { navigate } from "../router";
import type { ActivityRow } from "../types";
import { AppIcon } from "./PcCard";

// «Дневник → день», карточка «Компьютер» (06.12.2026, владелец: «эту часть можно сделать красивее»): тот же язык, что у
// «Обзор → Компьютер» (решение 49) — крупное время за ПК и доля суток, полоса долей по видам и подписи видов по убыванию
// времени (решение 71), ниже — самые долгие программы со значками и полосками цвета их вида. Вид программы — выбор человека
// (users.app_kinds), иначе по трекеру и спискам (pckinds.ts): Fortnite и др. «-Win64-Shipping» — в играх, если человек так
// выбрал в «Обзоре». Менять вид и «не считать» — в «Обзоре», сюда ведёт ссылка.

/** Сколько программ показывать в дне. */
export const DAY_PC_APPS = 5;

export function DayPc({ activity, day }: { activity: ActivityRow[]; day: string }) {
  const [map, setMap] = useState<KindMap>({});
  const [icons, setIcons] = useState<Record<string, string>>({});
  useEffect(() => {
    get<{ app_kinds?: string }>("/api/me").then((m) => setMap(parseKinds(m.app_kinds))).catch(() => { /* виды по умолчанию */ });
    get<Record<string, string>>("/api/icons").then(setIcons).catch(() => { /* буквы вместо значков */ });
  }, []);
  const st = useMemo(() => kindStats(activity, [day], day, map), [activity, day, map]);
  if (!st.n) return null;
  const { sums } = st;
  const pct = (v: number) => Math.round((v / sums.total) * 100);
  const kinds = kindsByTime(sums).filter((q) => sums[q] >= 60);
  const apps = st.apps.slice(0, DAY_PC_APPS);
  const max = apps[0]?.sec || 1;
  return (
    <Card title="Компьютер" className="reveal day-pc"
      action={<button type="button" className="link small" onClick={() => navigate("/stats/pc")}>В обзор →</button>}>
      <div className="pc-total"><b>{dur(sums.total)}</b><span>за ПК · {Math.round((sums.total / DAY_SEC) * 100)}% суток</span></div>
      <div className="pc-share" aria-hidden="true">
        {kinds.map((q) => <i key={q} style={{ width: `${pct(sums[q])}%`, background: KIND_COLOR[q] }} />)}
      </div>
      <ul className="day-pc-kinds">
        {kinds.map((q) => <li key={q}><i className="pc-dot" style={{ background: KIND_COLOR[q] }} />{KIND_TITLE[q]} <b>{dur(sums[q])}</b></li>)}
      </ul>
      <ul className="pc-apps day-pc-apps">
        {apps.map((a) => (
          <li key={a.name}>
            <AppIcon name={a.name} icons={icons} />
            <span className="pc-app">
              <span className="app-name">{prettyName(a.name)}</span>
              <span className="app-bar"><i style={{ width: `${(a.sec / max) * 100}%`, background: KIND_COLOR[a.kind] }} /></span>
            </span>
            <span className="app-time">{dur(a.sec)}</span>
          </li>
        ))}
      </ul>
      {st.apps.length > DAY_PC_APPS && <p className="muted small day-pc-more">и ещё {st.apps.length - DAY_PC_APPS} — в обзоре</p>}
    </Card>
  );
}
