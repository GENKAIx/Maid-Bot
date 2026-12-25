// Для тестов обновления старых баз, которые начинают с текущей схемы и возвращают её на нужный шаг.
// Откатываем последние шаги в одном месте, включая индексы на удаляемых столбцах SQLite.
export const DROP_AFTER_64 = `
ALTER TABLE events DROP COLUMN done_at;
ALTER TABLE events DROP COLUMN done_day;
ALTER TABLE tasks DROP COLUMN done_day;
ALTER TABLE users DROP COLUMN ungrouped_icon;
ALTER TABLE habit_groups DROP COLUMN icon;
ALTER TABLE task_groups DROP COLUMN icon;
`;
export const DROP_AFTER_63 = `
${DROP_AFTER_64}
DROP INDEX events_by_group;
ALTER TABLE events DROP COLUMN group_id;
`;
export const DROP_AFTER_61 = `
${DROP_AFTER_63}
DROP INDEX tasks_by_group;
ALTER TABLE tasks DROP COLUMN group_id;
DROP TABLE task_groups;
ALTER TABLE notices DROP COLUMN event_id;
ALTER TABLE notices DROP COLUMN event_date;
`;
