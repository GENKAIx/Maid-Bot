import { Dates } from "./Dates";
import { Tasks } from "./Tasks";
import { TaskStats } from "./TaskStats";
import { WeekGrid } from "./WeekGrid";

// Планы: «Неделя» — шкала времени (screens/WeekGrid.tsx, решение 76, 06.12.2026), «Задачи» (screens/Tasks.tsx, решение 77) —
// по адресу /plans/tasks, их «Подробная статистика» (screens/TaskStats.tsx) — /plans/tasks/stats, «Даты» (screens/Dates.tsx) —
// /plans/dates. Вкладки «Сегодня», «Неделя», «Задачи», «Привычки», «Даты» — в шапке раздела «Планы» (App.tsx, nav.ts hubs).

export function Plans({ tab, sub, version, onChanged }: { tab?: string; sub?: string; version: number; onChanged: () => void }) {
  if (tab === "dates") return (
    <div className="screen">
      <h2 className="screen-title">Важные даты</h2>
      <Dates version={version} onChanged={onChanged} />
    </div>
  );
  if (tab === "tasks") return sub === "stats" ? <TaskStats version={version} /> : <Tasks version={version} onChanged={onChanged} />;
  return <WeekGrid version={version} onChanged={onChanged} />;
}
