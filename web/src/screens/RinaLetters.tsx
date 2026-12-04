import { useRef } from "react";
import { post } from "../api";
import { Card, NoteBar, useNote } from "../components";
import type { Note } from "../notice";

// «Что Рина присылает» (04.12.2026, ревью И-01 и И-05, решение 64): один список видов её писем в «Рина → Персонализация».
// У каждого вида выбор «Присылать / Раз в неделю / Нет» («раз в неделю» только у дат, игр и наблюдений) и прежнее время, если оно
// есть (меняется на шкале «День Рины» выше). Здесь же дождь за час и погода утром: они про человека, а не про этот компьютер.
// Сохраняется сразу, плашка с «Отменить» (решение 18). Сервер: /api/settings { letters, weather_morning } (letters.ts).
// Напоминания о планах («Пора») — не письма, у них своя карточка «Когда напоминать о событиях».

export type LetterKind = "morning" | "tomorrow" | "evening" | "habit" | "date" | "game" | "note" | "rain";
export type LetterMode = "on" | "week" | "off";
export interface LettersMe {
  morning_time: string; tomorrow_time: string; evening_time: string; habit_first: string; game_first_min: number;
  letters?: Partial<Record<LetterKind, LetterMode>>; // нет у старого сервера — карточки нет
  weather_morning?: number;
  city?: string;
}

const hours = (min: number) => (min % 60 ? `${Math.floor(min / 60)} ч ${min % 60} мин` : `${min / 60} ч`);
/** Строки списка: вид, название, когда приходит (по настройкам человека), есть ли «раз в неделю». */
export function letterRows(me: LettersMe): { k: LetterKind; name: string; when: string; week: boolean }[] {
  return [
    { k: "morning", name: "Утренний список", when: `в ${me.morning_time}`, week: false },
    { k: "habit", name: "Вопросы о привычках", when: `в ${me.habit_first} и в своё время привычки`, week: false },
    { k: "tomorrow", name: "Что завтра", when: `в ${me.tomorrow_time}, если завтра есть планы`, week: false },
    { k: "evening", name: "Итог дня", when: `в ${me.evening_time}, с оценкой дня`, week: false },
    { k: "date", name: "Важные даты", when: `с утренним списком: за неделю, за день и в день`, week: true },
    { k: "note", name: "Наблюдения", when: "закономерности в 13:00, сбежавшие задачи в воскресенье вечером", week: true },
    { k: "game", name: "Игры", when: `после ${hours(me.game_first_min)} игры`, week: true },
    { k: "rain", name: "Дождь за час", when: "если план на улице попадает под дождь", week: false },
  ];
}
const MODE_NAME: Record<LetterMode, string> = { on: "Присылать", week: "Раз в неделю", off: "Нет" };
const DONE: Record<LetterMode, string> = { on: "присылаю", week: "раз в неделю", off: "не присылаю" };

type Patch = { letters?: Partial<Record<LetterKind, LetterMode>>; weather_morning?: number };

export function RinaLetters({ me, onMe }: { me: LettersMe; onMe: (fresh: LettersMe) => void }) {
  const [note, say] = useNote();
  const undos = useRef(new Map<number, Patch>());
  const seq = useRef(0);
  if (!me.letters) return null;
  const mode = (k: LetterKind): LetterMode => me.letters?.[k] ?? "on";
  const morningWx = (me.weather_morning ?? 1) === 1;

  async function save(patch: Patch, label: string, back: Patch | null) {
    try {
      const fresh = await post<LettersMe>("/api/settings", patch);
      onMe(fresh);
      let undo: number | undefined;
      if (back) { undo = ++seq.current; undos.current.set(undo, back); }
      say({ text: `Сохранено · ${label}`, undo } satisfies Note);
    } catch (e) {
      say({ text: `Не сохранилось: ${(e as Error).message}`, bad: true });
    }
  }
  function undo(id: number) {
    const back = undos.current.get(id);
    if (!back) return;
    undos.current.delete(id);
    void save(back, "вернула как было", null);
  }
  const pick = (k: LetterKind, name: string, m: LetterMode) =>
    m !== mode(k) && save({ letters: { [k]: m } }, `${name.toLowerCase()}: ${DONE[m]}`, { letters: { [k]: mode(k) } });

  return (
    <Card title="Что Рина присылает" className="reveal rina-letters">
      <ul className="rl-list">
        {letterRows(me).map((r) => (
          <li key={r.k} className={`rl-row${mode(r.k) === "off" ? " off" : ""}`}>
            <span className="rl-text">
              <b>{r.name}</b>
              <small>{r.when}{r.k === "rain" && !me.city ? ". Нужен город в «О вас»" : ""}</small>
            </span>
            <div className="segment" role="radiogroup" aria-label={r.name}>
              {(r.week ? (["on", "week", "off"] as const) : (["on", "off"] as const)).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={mode(r.k) === m} className={mode(r.k) === m ? "on" : ""}
                  onClick={() => void pick(r.k, r.name, m)}>{MODE_NAME[m]}</button>
              ))}
            </div>
          </li>
        ))}
        <li className={`rl-row${morningWx ? "" : " off"}`}>
          <span className="rl-text">
            <b>Погода утром</b>
            <small>виджет на ПК: первая фраза после подъёма, погода и дело, которое она задевает</small>
          </span>
          <div className="segment" role="radiogroup" aria-label="Погода утром">
            {([1, 0] as const).map((v) => (
              <button key={v} type="button" role="radio" aria-checked={(morningWx ? 1 : 0) === v} className={(morningWx ? 1 : 0) === v ? "on" : ""}
                onClick={() => (morningWx ? 1 : 0) !== v && void save({ weather_morning: v }, `погода утром: ${v ? "говорю" : "не говорю"}`, { weather_morning: v ? 0 : 1 })}>
                {v ? "Говорить" : "Нет"}
              </button>
            ))}
          </div>
        </li>
      </ul>
      <p className="muted small">
        Время меняется на шкале «День Рины». Напоминания о планах настраиваются ниже, в «Когда напоминать о событиях».
        «Раз в неделю»: такое письмо приходит в обычное время, но не чаще раза в 7 дней.
      </p>
      {note && <NoteBar note={note} className="note-stick" onUndo={undo} onClose={() => say(null)} />}
    </Card>
  );
}
