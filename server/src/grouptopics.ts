import type { GroupIcon } from "./groupicons.ts";

const words = (s: string) => s.toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// Имена и синонимы совпадают целиком. В самой задаче ищем только характерные слова:
// «купить» не означает «Покупки», «домой» не означает «Дела по дому».
function topic(name: string, icon: GroupIcon, color: number, aliases: string[], clue?: RegExp) {
  return { name, icon, color, aliases: [name, ...aliases].map(words),
    clue: clue && new RegExp(`(?:^| )(?:${clue.source})(?: |$)`, "u") };
}

// Цвета групп задач: серый, сиреневый, бирюзовый, персиковый, розовый, голубой.
const topics = [
  topic("Новый год", "gift", 4, ["НГ", "К Новому году", "Новогодние дела"],
    /нов(?:ый год|ого года|ому году|ым годом|ом году)|новогодн[а-я]+|гирлянд[а-я]*|елк[ауи]|елочн[а-я]+|дед[ау]? мороз[ау]?/),
  topic("Здоровье", "heart", 2, ["Медицина", "Моё здоровье"],
    /стоматолог[а-я]*|(?:терапевт|дерматолог|невролог|окулист|кардиолог|педиатр|аллерголог|врач|медосмотр)[ау]?|поликлиник[а-я]+|прививк[а-я]+|диспансеризаци[а-я]+|сдать (?:анализы?|кровь)|анализы? крови|узи|мрт|лекарств[а-я]*|аптек[ауеи]/),
  topic("Тренировки", "dumbbell", 3, ["Спорт", "Фитнес"],
    /тренировк[а-я]*|спортзал[аеу]?|фитнес[ау]?|пробежк[ауи]|плавани[еяю]|йог[ауи]|тренажерн[а-я]+ зал[аеу]?/),
  topic("Дела по дому", "home", 1, ["Дом", "Домашние дела", "Для дома", "Уборка", "Быт"],
    /пропылесосить|постирать|протереть пыль|(?:вынести|выкинуть) мусор|(?:помыть|вымыть) (?:все )?(?:окна|посуду|полы?|батареи|ванну|раковину)|убрать (?:квартиру|комнату|кухню)|убраться дома/),
  topic("Steam", "gamepad", 5, ["Стим", "Steam Приложения", "Игры Steam"], /steam|стим[аеу]?/),
  topic("Книги", "book", 5, ["Чтение", "Библиотека"], /(?:аудио)?книг(?:[ауеи]|ой|ами|ам|ах)?|библиотек[ауеи]/),
  topic("Подарки", "gift", 4, ["Подарок"], /подарок|подарк[а-я]+/),
  topic("Музыка", "music", 1, [], /гитар[ауеы]|фортепиано|пианино|вокал[ауе]?/),
  topic("Сад", "leaf", 2, ["Растения", "Огород"], /полить цветы|рассад[ауеы]|саженц[а-я]+|грядк[ауеи]/),
  topic("Разработка", "code", 5, ["Код", "Программирование"], /github|gitlab|пул реквест|репозитори[а-я]+|коммит[а-я]*/),
  topic("Учёба", "book", 1, ["Обучение", "Университет"], /экзамен[ауые]?|курсовую|лекци[а-я]+|семинар[ауые]?/),
  topic("Саморазвитие", "book", 5, ["Личное развитие"]),
  topic("Работа", "briefcase", 5, ["Офис", "Рабочие дела"], /планерк[ауие]|совещани[еяю]|созвон с командой/),
  topic("Покупки", "shopping", 3, ["Список покупок", "Шопинг"], /список покупок|закупиться продуктами/),
  topic("Рисование", "palette", 4, ["Творчество", "Иллюстрации"], /акварел[ьи]|мольберт[ае]?|холст[аыу]?/),
  topic("Дизайн", "palette", 1, [], /figma|фигм[ауеы]/),
  topic("Игры", "gamepad", 1, ["Видеоигры"], /поиграть в|игровую приставку/),
  topic("Отдых", "coffee", 3, ["Перерыв", "Кофе", "Кафе"]),
  topic("Сон", "moon", 1, ["Вечер", "Ночь"], /лечь спать/),
  topic("Семья", "heart", 4, ["Близкие", "Родные"]),
  topic("Хобби", "star", 1, ["Увлечения", "Избранное"]),
];
const byName = new Map(topics.flatMap(t => t.aliases.map(alias => [alias, t] as const)));

function identify(text: string) {
  const named = byName.get(text);
  if (named) return named;
  const hits = topics.filter(t => t.clue?.test(text));
  return hits.length === 1 ? hits[0] : null;
}

export function topicOf(title: string): string | null {
  return identify(words(title))?.name ?? null;
}

export function lookForGroup(title: string): { icon: GroupIcon; color: number } {
  const match = identify(words(title));
  return match ? { icon: match.icon, color: match.color } : { icon: "folder", color: 0 };
}

export function groupAffinity(title: string, groupTitle: string): boolean {
  const name = words(groupTitle);
  if (!name || name === "без группы") return false;
  const text = words(title);
  const known = byName.get(name);
  if (known) return identify(text) === known;
  // Для произвольного проекта вроде «BOOBASUKI» требуется имя целиком, а не
  // вхождение части слова. Не считаем совпадением короткие слова и глаголы.
  return /\p{L}{5}/u.test(name) && !/^[а-я]+(?:ть|ться)$/u.test(name) && ` ${text} `.includes(` ${name} `);
}
