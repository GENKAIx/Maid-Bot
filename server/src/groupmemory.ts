import type { Store } from "./db.ts";
import type { TaskBoardEdit } from "./taskgroups.ts";

/** Последние ручные переносы и переносы по прямой просьбе. Своих копий названий не храним:
 *  переименование, удаление и отмена видны при следующем чтении того же журнала. */
export type GroupMemory = { title: string; groupId: number | null }[];

export async function groupMemory(store: Store, uid: number): Promise<GroupMemory> {
  const moved = new Map<number, number | null>();
  const seen = new Set<number>();
  for (const row of await store.recentTaskBoardEdits(uid)) {
    let edit: TaskBoardEdit;
    try { edit = JSON.parse(row.before_json); } catch { continue; }
    if (!Array.isArray(edit?.tasks) || !Array.isArray(edit.groups)) continue;
    for (const change of edit.tasks) {
      const { before, after } = change ?? {};
      if (!after || !before || !Number.isSafeInteger(after.id) || before.id !== after.id ||
          before.group_id === after.group_id || seen.has(after.id)) continue;
      seen.add(after.id);
      // Создание и расформирование не учат Рину раскладке. Более ранний перенос этой
      // задачи тоже устарел, даже если в итоге она снова оказалась в «Без группы».
      if (!edit.groups.length) moved.set(after.id, after.group_id);
      if (moved.size >= 80) break;
    }
    if (moved.size >= 80) break;
  }
  const live = new Map((await store.movedTaskTitles(uid, [...moved.keys()])).map(t => [t.id, t]));
  const memory: GroupMemory = [];
  for (const [id, groupId] of moved) {
    const task = live.get(id);
    if (task && task.group_id === groupId && task.title.trim()) memory.push({ title: task.title, groupId });
    if (memory.length === 20) break;
  }
  return memory;
}

const words = (s: string) => s.toLowerCase().replace(/ё/g, "е").match(/[\p{L}\p{N}]+/gu) ?? [];
// «Купить» и «заказать» не связывают разные покупки. Приближённое совпадение
// допускаем по предмету задачи («корм для кота» и «корм коту»).
const skip = /^(?:.*(?:ть|ти|ться|тись)|для|или|это|мне|еще|раз|надо|нужно|снова|сегодня|завтра|утром|вечером|потом|купи|закажи|сделай|запиши|оплати|позвони|проверь|забери|добавь)$/u;
function terms(s: string) {
  return new Set(words(s).filter(w => w.length >= 3 && !skip.test(w)).map(w =>
    w.replace(/(?<=.{3})(?:иями|ями|ами|ого|ему|ыми|ими|ую|ая|ия|ий|ый|ое|ие|ые|ой|ом|ов|ей|ам|ях|ах|[аяоыуюие])$/u, "")));
}

/** null — явный выбор «Без группы». undefined — нет однозначного примера. */
export function preferredGroup(memory: GroupMemory, title: string): number | null | undefined {
  const key = words(title).join(" ");
  if (!key) return;
  const exact = memory.find(m => words(m.title).join(" ") === key);
  if (exact) return exact.groupId;
  const query = terms(title);
  if (!query.size) return;
  const choices = new Set<number | null>();
  for (const m of memory) {
    const candidate = terms(m.title);
    const common = [...query].filter(w => candidate.has(w));
    const total = Math.max(query.size, candidate.size);
    if (total === 1 ? common[0]?.length >= 4 : common.length >= 2 && common.length * 3 >= total * 2)
      choices.add(m.groupId);
  }
  if (choices.size === 1) return [...choices][0];
}
