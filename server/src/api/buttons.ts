import type { User } from "../db.ts";
import { NOTICES_KEEP } from "../notices.ts";
import { Push } from "../push.ts";
import { decideTrait } from "../profile.ts";
import { GROUP_DATA } from "../groupletter.ts";
import { HABIT_DATA, RATE, rateDay, snooze, type Button } from "../scheduler.ts";
import { isTime } from "../time.ts";
import { youButton } from "../you.ts";
import { LESS, runLess } from "../letters.ts";
import { HttpError } from "./http.ts";
import type { ApiCtx } from "./ctx.ts";

// Кнопки уведомлений и облачка (push/act, /api/you/button, /api/letters/less) — то же, что callback бота.

/** Кнопка «you:…» (вопрос Рины о вас, «Записать в профиль?»): ответ; сменился пояс — напоминания заново. */
export async function runYou(c: ApiCtx, u: User, data: string): Promise<string> {
  const { store, replanEvents } = c;
  let r;
  try { r = await youButton(store, u, data); } catch (e) { throw new HttpError(400, (e as Error).message); }
  if (r.tzChanged) await replanEvents((await store.user(u.id))!);
  return r.text;
}

/** Кнопка из уведомления (push): отметка привычки или «отложить» — то же, что callback в боте. Ответ — текст или текст
 *  с кнопками (у «Реже такое» — «↩ Отменить»: push/act подписывает их и сервис-воркер показывает в ответном уведомлении). */
export async function runButton(c: ApiCtx, u: User, data: string, all: string[]): Promise<string | { text: string; buttons?: Button[] }> {
  const { store, pipeline } = c;
  // «🔕 Не присылать» / «Раз в неделю» / «↩ Отменить» под письмом Рины (letters.ts, И-01) — то же, что в боте и в облачке виджета.
  if (LESS.test(data)) {
    try {
      const r = await runLess(store, u, data);
      return { text: r.text, buttons: r.buttons };
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
  }
  const habit = data.match(HABIT_DATA);
  const repeat = Number(habit?.[4]) || undefined;
  // «⏰ Позже» из уведомления, показанного до 28.11.2026 (подпись живёт 36 ч): в push выбора времени нет — откладываем на те же
  // 30 минут, что новая кнопка «⏰ Через 30 мин» (s30). Раньше тут был только текст habitLater, и вопрос не откладывался.
  if (habit?.[3] === "later") return (await pipeline.habitSnooze(u, Number(habit[1]), habit[2], { in: Push.snoozeMinutes }, undefined, repeat)).text;
  if (habit && (habit[3] === "done" || habit[3] === "skipped")) return pipeline.markHabit(u, Number(habit[1]), habit[2], habit[3], "push", repeat);
  // Шаг «Позже»: в push это «⏰ Через 30 мин» (s30; под полночь — s15, push.ts buttons); s<мин> / t<ЧЧММ> понимаем так же, как бот.
  const step = habit?.slice(1);
  if (step && /^[st]\d+$/.test(step[2])) {
    const when = step[2][0] === "s" ? { in: Number(step[2].slice(1)) } : { at: `${step[2].slice(1, 3)}:${step[2].slice(3)}` };
    if ("at" in when && !isTime(when.at)) throw new HttpError(400, "неизвестная кнопка");
    return (await pipeline.habitSnooze(u, Number(step[0]), step[1], when, undefined, repeat)).text;
  }
  // Письмо группы привычек (groupletter.ts): «Всё сделано» — отметить все неотмеченные (pipeline.markGroup: чужую отметку не
  // переписывает, удалённую группу не воскрешает); отложить — «⏰ Через 30 мин» (s30 / s15, push.ts buttons), later — те же 30 минут.
  const grp = data.match(GROUP_DATA);
  if (grp) {
    const gid = Number(grp[1]), act = grp[3];
    if (act === "all") return (await pipeline.markGroup(u, gid, grp[2], "push")).text;
    if (act === "later") return (await pipeline.groupSnooze(u, gid, grp[2], { in: Push.snoozeMinutes })).text;
    if (/^[st]\d+$/.test(act)) {
      const when = act[0] === "s" ? { in: Number(act.slice(1)) } : { at: `${act.slice(1, 3)}:${act.slice(3)}` };
      if ("at" in when && !isTime(when.at)) throw new HttpError(400, "неизвестная кнопка");
      return (await pipeline.groupSnooze(u, gid, grp[2], when)).text;
    }
    throw new HttpError(400, "неизвестная кнопка");
  }
  const trait = data.match(/^trait:(\d+):(yes|no)$/);
  if (trait) return decideTrait(store, u, Number(trait[1]), trait[2] === "yes");
  const rate = data.match(RATE);
  if (rate) return rateDay(store, u, rate[1], Number(rate[2]));
  if (data.startsWith("you:")) return runYou(c, u, data);
  if (data === "snooze") {
    const rest = all.filter((d) => d !== "snooze");
    // Вопрос про привычку с общей «snooze» — только из уведомлений, показанных до 28.11.2026 (теперь у него свой шаг s30).
    if (rest.some((d) => HABIT_DATA.test(d))) {
      const buttons: Button[] = rest.map((d) => {
        const h = d.match(HABIT_DATA);
        return { text: h ? (h[3] === "done" ? "✅ Да" : h[3] === "later" ? "⏰ Позже" : "✖ Нет") : d, data: d };
      });
      const first = buttons[0]?.data.match(HABIT_DATA);
      const title = first ? (await store.habit(Number(first[1])))?.title : undefined;
      await snooze(store, u, title ? `🔁 Напоминаю: ${title}` : "🔔 Напоминаю", buttons, Push.snoozeMinutes);
      return `Напомню через ${Push.snoozeMinutes} мин.`;
    }
    // Остальные письма (закономерность — trait:… и любые другие): в подписи push лежат только data кнопок, поэтому текст письма
    // и подписи кнопок берём из самого письма в ленте (notices) — последнего с тем же набором кнопок. Письма уже нет
    // (лента хранит NOTICES_KEEP последних) — честно говорим, что отложить не вышло, а не шлём пустое «Напоминаю».
    const letter = (await store.noticesAll(u.id, NOTICES_KEEP)).find((n) => {
      try {
        const b = n.buttons ? (JSON.parse(n.buttons) as Button[]) : [];
        return b.length === rest.length && b.every((x, i) => x.data === rest[i]);
      } catch {
        return false;
      }
    });
    if (!letter) throw new HttpError(404, "Это письмо уже не найти — отложить не получилось. Оно осталось в «Истории» на сайте.");
    await snooze(store, u, letter.text, JSON.parse(letter.buttons) as Button[], Push.snoozeMinutes);
    return `Напомню через ${Push.snoozeMinutes} мин.`;
  }
  throw new HttpError(400, "неизвестная кнопка");
}
