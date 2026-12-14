// Альбом реакций (screens/Album.tsx): все анимации горничной в порядке альбома. Увиденные в виджете на ПК открыты и
// подписаны коротким названием, остальные — силуэты без подсказок: как их получить, человек догадывается сам.
// Список имён — тот же, что ALBUM на сервере (server/src/album.ts).

export interface AlbumCard {
  id: string;
  name: string;
}

export const ALBUM_CARDS: AlbumCard[] = [
  { id: "idle", name: "Ждёт" },
  { id: "think", name: "Думает" },
  { id: "sleep", name: "Спит" },
  { id: "offline", name: "Нет связи" },
  { id: "remind", name: "Колокольчик" },
  { id: "angry", name: "Недовольна" },
  { id: "clean", name: "Смахивает пыль" },
  { id: "hello", name: "Машет" },
  { id: "happy", name: "Радуется" },
  { id: "proud", name: "Гордится" },
  { id: "write", name: "Пишет" },
  { id: "done", name: "Галочка" },
  { id: "streak", name: "Серия" },
  { id: "sad", name: "Грустит" },
  { id: "worried", name: "Тревожится" },
  { id: "surprised", name: "Удивлена" },
  { id: "neutral", name: "Спокойна" },
  { id: "listen", name: "Слушает" },
  { id: "tea", name: "Пьёт чай" },
  { id: "bow", name: "Кланяется" },
  { id: "excited", name: "В восторге" },
  { id: "smitten", name: "Смущена" },
  { id: "giggle", name: "Хихикает" },
  { id: "gasp", name: "«Ой!»" },
  { id: "smug", name: "Довольна собой" },
  { id: "refuse", name: "Отказ" },
  { id: "forget", name: "Стирает память" },
  { id: "think2", name: "Задумалась" },
  { id: "analysis", name: "Изучает отчёт" },
  { id: "list", name: "Свиток" },
  { id: "present", name: "«Вот!»" },
  { id: "letter", name: "Письмо" },
  { id: "salute", name: "«Есть!»" },
  { id: "thumbsup", name: "Палец вверх" },
  { id: "wrench", name: "Починила" },
  { id: "deadpan", name: "«Ну да…»" },
  { id: "facepalm", name: "Рука на лице" },
  { id: "pout", name: "Дуется" },
  { id: "shy", name: "Засмущалась" },
  { id: "shh", name: "«Тсс»" },
  { id: "bedtime", name: "«Марш спать»" },
  { id: "blush", name: "Краснеет" },
  { id: "snooze", name: "Сопит" },
  { id: "polish", name: "Чашка чая" },
  { id: "clean-2", name: "С салфеткой" },
  { id: "clean-3", name: "Подметает" },
  { id: "clipboard-3", name: "Список проверен" },
  { id: "deadpan-2", name: "Ну и что дальше?" },
  { id: "fan-1", name: "С веером" },
  { id: "flower-1", name: "Аромат цветка" },
  { id: "flower-3", name: "Букет" },
  { id: "idle-1", name: "На связи" },
];

/** Сколько открыто из всего альбома. */
export function albumCount(seen: Record<string, string>) {
  return ALBUM_CARDS.filter((c) => seen[c.id]).length;
}

/** До первого выбора показываем последнюю открытую карточку. Неизвестные серверу/клиенту позы пропускаем. */
export function albumIndex(seen: Record<string, string>, picked: string) {
  const index = ALBUM_CARDS.findIndex((c) => c.id === picked);
  if (index >= 0) return index;
  return ALBUM_CARDS.reduce((last, c, i) => (seen[c.id] ?? "") > (seen[ALBUM_CARDS[last].id] ?? "") ? i : last, 0);
}

export function albumStep(index: number, step: -1 | 1) {
  return ALBUM_CARDS[(index + step + ALBUM_CARDS.length) % ALBUM_CARDS.length].id;
}
