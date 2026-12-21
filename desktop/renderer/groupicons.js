// Один словарь для обычного скрипта виджета и импортирующей его веб-версии.
// От сервера приходит только ключ. Пути SVG никогда не берём из данных группы.
globalThis.MAID_GROUP_ICONS = Object.freeze({
  folder: { label: "Папка", path: "M2 7q0-2 2-2h6l2 3h8q2 0 2 2v8q0 2-2 2H4q-2 0-2-2Z",
    open: "M3 18V6q0-2 2-2h4l3 3h7q2 0 2 2v2M3 18l3-7h17l-3 8q-.3 1-2 1H5q-2 0-2-2Z" },
  star: { label: "Звезда", path: "M12 2l3 6.4 7 1-5 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5-5 7-1z" },
  heart: { label: "Сердце", path: "M12 21 3.7 12.5C-1 7 6 0 12 6.2 18 0 25 7 20.3 12.5Z" },
  home: { label: "Дом", path: "M2 11 12 3l10 8M4 10v11h6v-7h4v7h6V10" },
  gift: { label: "Подарок", path: "M3 8h18v5H3zM5 13v8h14v-8M12 8v13M12 8C4 8 4 3 7 3q3 0 5 5 2-5 5-5c3 0 3 5-5 5" },
  briefcase: { label: "Работа", path: "M4 7h16q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V9q0-2 2-2M8 7V4h8v3M2 12q10 4 20 0M12 13v3" },
  book: { label: "Книга", path: "M12 6Q8 3 2 5v15q6-2 10 1 4-3 10-1V5q-6-2-10 1v15" },
  gamepad: { label: "Игры", path: "M8 6h8q4 0 5 5l1 6q0 5-5 0l-2-2H9l-2 2q-5 5-5 0l1-6q1-5 5-5ZM6 11h4m-2-2v4m7-1h.3m2-2h.3" },
  dumbbell: { label: "Спорт", path: "M2 10v4m20-4v4M5 7h3v10H5q-1 0-1-1V8q0-1 1-1ZM19 7h-3v10h3q1 0 1-1V8q0-1-1-1ZM8 12h8" },
  leaf: { label: "Лист", path: "M6 18C-2 4 13 7 20 3c1 10-2 20-14 15ZM3 21l12-11" },
  coffee: { label: "Кофе", path: "M3 9h14v6q0 5-5 5H8q-5 0-5-5ZM17 10h2a3 3 0 0 1 0 6h-2M6 3v2m4-2v2m4-2v2" },
  moon: { label: "Луна", path: "M21 14A9.4 9.4 0 0 1 10 3a9.3 9.3 0 1 0 11 11Z" },
  music: { label: "Музыка", path: "M9 18V6l12-3v12M9 10l12-3M9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M21 15a3 3 0 1 1-6 0 3 3 0 1 1 6 0" },
  palette: { label: "Творчество", path: "M12 3a9 9 0 1 0 0 18q3 0 2-3c-1-3 0-4 3-4q4 0 4-4c0-4-4-7-9-7ZM7 11h.3M10 7.5h.3M15 8h.3M8 15h.3" },
  shopping: { label: "Покупки", path: "M4 8h16l1 13H3ZM8 10V7a4 4 0 1 1 8 0v3" },
  code: { label: "Код", path: "m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16" },
});
