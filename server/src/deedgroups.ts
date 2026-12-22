import type { Store, TaskGroup } from "./db.ts";
import type { Parsed, ParseContext } from "./parse.ts";
import { taskGroupKey, type TaskBoardEdit } from "./taskgroups.ts";

type Item = Parsed["tasks"][number] | Parsed["events"][number] | Parsed["edits"][number];
type Board = Pick<ParseContext, "tasks" | "events" | "taskGroups">;
type Destination = Pick<TaskGroup, "id" | "title">;
export type Assignments = Map<Item, Destination>;
type Choice = { question: string } | { already: string } | { destinations: Assignments };
const without = { id: 0, title: "Без группы" }; // только внутри разбора, в БД — null
const key = (s: string) => taskGroupKey(s).replace(/ё/g, "е").replace(/^[«„“"]|[»”“"]$/gu, "");

// Только явные команды используют поле group и могут переносить прежние дела.
// Для новых задач без указания папки есть отдельная подсказка sort (autogroups.ts).
export const asksForGroup = (text: string) => /(?:^|[^\p{L}])(?:групп[ауые]|папк[ауие])(?=$|[^\p{L}])/iu.test(text);
const moveToGroup = /(?:^|\s)(?:перенеси|перемести|переложи|перекинь|перетащи)(?:те)?\s/iu;
const targetCue = /(?:^|[\s,;])(?:(?:в|во)\s+(?:группу|папку)|группа|папка)(?:\s+задач)?(?=[\s«„“":]|$)\s*:?\s*/iu;
const quotedName = /^[«„“"]([^»”“"]+)[»”“"]/u;
const noGroup = /(?:^|[\s«„“"])без\s+(?:группы|папки)(?=$|[\s»”"?!.,])/iu;
const noSorting = /(?:^|\s)не\s+(?:добавляй|клади|отправляй|помещай|переноси)(?:те)?\s+в\s+(?:групп[уы]|папк[уи])(?=$|[\s?!.,])/iu;

// Не считать группу «Дом» выбранной из-за слова «дом» в самом деле или имени
// «Дом и сад». В кавычках учитываем всё название, без кавычек проверяем конец слова.
function namedTarget(fragment: string, value: string, groups: Destination[]) {
  const quoted = fragment.match(quotedName);
  if (quoted) return key(quoted[1]) === key(value);
  const start = taskGroupKey(fragment).replace(/ё/g, "е");
  const fits = (s: string) => start.startsWith(s) && !/^[\p{L}\p{N}_-]/u.test(start.slice(s.length));
  const name = key(value);
  return fits(name) && !groups.some(g => key(g.title).length > name.length && fits(key(g.title)));
}

function options(groups: Destination[]) {
  const hints = groups.slice(0, 4).map(g => `«${g.title}»`);
  return hints.length ? `В какую группу положить дело? Есть ${hints.join(", ")}. Можно ответить «Без группы».`
    : "Пока нет групп дел. В какую группу положить дело? Можно создать её на доске или ответить «Без группы».";
}

/** Обрабатываем только явные указания. В ответ на вопрос подходит короткое имя без слова «группа». */
export function chooseGroups(r: Parsed, ctx: Board, text: string, answer?: string): Choice {
  const destinations = new Map<Item, Destination>();
  const groups = ctx.taskGroups;
  if (!groups) return r.edits.some(e => e.action === "group") ? { question: "В какую группу перенести дело?" } : { destinations };

  // В диктовке «добавь в группу» теряет короткое «в». Восстанавливаем его
  // только в начале команды, не внутри названия вроде «найти группу крови».
  const command = text.trim().replace(/^((?:рина[,\s]+)?добавь(?:те)?\s+)(?=(?:группу|папку)(?:[\s«„“":]|$))/iu, "$1в ");
  const mentioned = answer ? command + " " + answer : command;
  const parts = mentioned.split(targetCue);
  // В одной просьбе о переносе модель иногда возвращает создание. Нельзя завести второй
  // экземпляр или перенести одноимённую запись без уточнения.
  const moving = moveToGroup.test(mentioned) && (parts.length > 1 || noGroup.test(mentioned));
  if (moving && !r.edits.length && r.tasks.length + r.events.length === 1) {
    const proposed = r.tasks[0] ?? r.events[0];
    const tasks = ctx.tasks.filter(t => key(t.title) === key(proposed.title));
    const plans = ctx.events.filter(e => key(e.title) === key(proposed.title));
    if (tasks.length + plans.length === 1) {
      r.edits.push({ action: "group", kind: tasks.length ? "task" : "event", id: (tasks[0] ?? plans[0]).id,
        group: proposed.group, newDate: null, newTime: null });
      r.tasks = [];
      r.events = [];
    }
  }
  const moves = r.edits.filter(e => e.action === "group");
  const items = [...r.tasks, ...r.events, ...moves];
  if (moving && !moves.length && !r.question && !r.habits.length && !r.marks.length && !r.edits.some(e => e.kind === "habit")) {
    return { question: "Какое из существующих дел перенести? Нужно его точное название." };
  }
  if (moving && moves.some(e => {
    const row = (e.kind === "task" ? ctx.tasks : ctx.events).find(t => t.id === e.id);
    return row && [...r.tasks, ...r.events].some(t => key(t.title) === key(row.title));
  })) return { question: "Какое дело нужно перенести, а какое добавить?" };

  const last = answer?.trim().replace(/[.!?]+$/, "");
  const all = [without, ...groups];
  const short = last && all.some(g => key(g.title) === key(last)) ? last : undefined;
  const targets = parts.slice(1);
  const tail = command.split(targetCue);
  const single = items.length === 1 ? items[0] : undefined;
  let fallback = noGroup.test(text) && moves.length ? without.title : undefined;
  // Общая шапка списка действует и на пункты без group. Границу имени
  // задают кавычки, разделитель или «отдельными задачами», а не первое
  // совпавшее слово на доске. Несколько адресатов не объединяем.
  const shared = tail.length === 2 && !moves.length && !noGroup.test(text) && !noSorting.test(text) &&
    /^(?:рина[,\s]+)?(?:(?:добавь|запиши|создай)(?:те)?\s*)?$/iu.test(tail[0]) &&
    !items.some(item => !("action" in item) && targetCue.test(item.title));
  if (shared) {
    const header = tail[1].trim().replace(/[.!?]+$/, "");
    const fromList = items.find(item => item.group && namedTarget(header, item.group, groups))?.group;
    fallback = header.match(quotedName)?.[1] ?? fromList ??
      header.match(/^([^«„“"»”.,:;!?\n]+?)(?=[.,:;!?\n]|\s+отдельными\s+задачами)/iu)?.[1].trim();
  }
  if (!fallback && single && !single.group && tail.length === 2 && ("action" in single ||
      (!targetCue.test(single.title) && /(?:^|\s)(?:добавь|запиши|создай)(?:те)?\s/iu.test(text)))) {
    // Бывает, что в расшифровке группа идёт первой, а модель вернула только название дела.
    // Отделяем его только при точном совпадении. «Написать в группу класса» остаётся названием.
    let name = tail[1].replace(/[.!?]+$/, "").trim();
    if (!("action" in single) && taskGroupKey(name).endsWith(" " + taskGroupKey(single.title))) {
      name = taskGroupKey(name).slice(0, -taskGroupKey(single.title).length).replace(/[,.:\s]+$/, "");
    }
    if (!name) return { question: options(groups) };
    if (command === text.trim() || groups.some(g => key(g.title) === key(name))) fallback = name;
  }
  const changed: string[] = [];
  for (const item of items) {
    const edit = "action" in item;
    if (!edit && !short && ((!targets.length && noGroup.test(text)) || noSorting.test(text))) continue;
    const value = short && (single || shared) ? short : item.group || fallback;
    if (!value && !edit) continue;
    if (!value) return { question: options(groups) };
    const exact = all.filter(g => taskGroupKey(g.title) === taskGroupKey(value));
    const matches = exact.length ? exact : all.filter(g => key(g.title) === key(value));
    if (matches.length !== 1) {
      const close = groups.filter(g => key(g.title).includes(key(value)));
      return { question: options(close.length ? close : groups) };
    }
    const group = matches[0];
    const explicit = group.id ? targets.some(fragment => namedTarget(fragment, value, groups)) : noGroup.test(mentioned);
    if (!explicit && (!short || key(short) !== key(value))) return { question: options(groups) };
    if (edit) {
      const rows = item.kind === "task" ? ctx.tasks : ctx.events;
      const seen = rows.find(t => t.id === item.id);
      if (!seen || r.edits.some(other => other !== item && other.kind === item.kind && other.id === item.id)) {
        return { question: "Какое открытое дело перенести? Нужно одно название." };
      }
      const same = rows.filter(t => key(t.title) === key(seen.title));
      if (same.length > 1 && !new RegExp(`#${item.id}(?!\\d)`).test(mentioned)) {
        return { question: `Есть несколько дел «${seen.title}». Какое перенести? ${same.slice(0, 4).map(t =>
          `#${t.id} ${groups.find(g => g.id === t.group_id)?.title ?? without.title}${"date_iso" in t ? " " + t.date_iso + " " + (t.time ?? "") : t.due_date ? " " + t.due_date : ""}`).join(", ")}.` };
      }
      if ((seen.group_id ?? null) === (group.id || null)) changed.push(`«${seen.title}» уже ${destinationText(group)}.`);
    }
    destinations.set(item, group);
  }
  if (changed.length && changed.length === items.length && r.edits.length === moves.length && !r.question &&
      ![r.diary, r.habits, r.marks, r.money, r.dates, r.memory, r.metrics, r.stash, r.traits, r.suggest.tasks, r.suggest.habits].some(list => list.length)) {
    return { already: changed.join("\n") };
  }
  return { destinations };
}

export const destinationText = (g: Destination) => g.id ? `в группе «${g.title}»` : "без группы";

/** Выполняется до любой записи, в той же транзакции. Проверяем, что пока модель
 * разбирала фразу, группу не заменили, а дело не переименовали, не закрыли и не переместили. */
export async function lockGroups(store: Store, uid: number, ctx: Board, destinations: Assignments) {
  if (!destinations.size) return true;
  await store.lockTaskBoard(uid);
  const current = new Map((await store.taskGroups(uid)).map(g => [g.id, g.title]));
  for (const [item, group] of destinations) {
    if (group.id && current.get(group.id) !== group.title) return false;
    if (!("action" in item)) continue;
    const event = item.kind === "event";
    const seen = (event ? ctx.events : ctx.tasks).find(t => t.id === item.id);
    await store.lockRow(event ? "events" : "tasks", item.id);
    const row = event ? await store.event(item.id) : await store.task(item.id);
    if (!seen || !row || row.user_id !== uid || row.title !== seen.title || row.group_id !== seen.group_id ||
        row.status !== (event ? "active" : "open")) return false;
  }
  return true;
}

export async function moveDeed(store: Store, uid: number, messageId: number, item: Parsed["edits"][number], group: Destination) {
  const group_id = group.id || null;
  const edit: TaskBoardEdit = { groups: [], tasks: [] };
  if (item.kind === "event") {
    const before = (await store.lockEventPlacements(uid, [item.id])).get(item.id)!;
    if (before.group_id === group_id) return;
    if (!await store.setEventGroup(uid, before, group_id)) throw new Error("План изменился при переносе");
    edit.events = [{ before, after: { ...before, group_id } }];
  } else {
    const before = (await store.lockTaskPlacements(uid, [item.id])).get(item.id)!;
    if (before.group_id === group_id) return;
    const after = { ...before, group_id };
    if (!await store.setTaskPlacement(uid, before, after)) throw new Error("Задача изменилась при переносе");
    edit.tasks.push({ before, after });
  }
  const old = edit.events?.[0]?.before ?? edit.tasks[0].before;
  await store.logAction(uid, messageId, "update", "task_groups", group_id ?? old.group_id!, edit);
}
