// В данных хранится только ключ из списка. Иконки рисуют сами клиенты.
export const GROUP_ICONS = [
  "folder", "star", "heart", "home", "gift", "briefcase", "book", "gamepad",
  "dumbbell", "leaf", "coffee", "moon", "music", "palette", "shopping", "code",
] as const;
export type GroupIcon = typeof GROUP_ICONS[number];

/** У прежних записей и клиентов без этого поля иконка по умолчанию — папка. */
export const customIcon = (icon?: GroupIcon) => icon && icon !== "folder" ? { icon } : {};
